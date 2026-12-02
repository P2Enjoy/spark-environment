"""Contrôles d'état du serveur, avant et après installation.

@spec docs/BACKLOG.md#SPK-26 · docs/DAT.md §31 (l'installation et sa
      vérification), §31.1 (une seule liste, employée deux fois), §31.2 (mesurer,
      nommer, remédier), §31.3 (lecture seule), §31.4 (ce qui doit être garanti)
      · §3.1, §8, §15, §16 · docs/BACKLOG.md#SPK-108, docs/DAT.md §56.3
      (NET-REMONTEE lit les règles effectives) · docs/BACKLOG.md#SPK-109,
      docs/DAT.md §57.4 (NET-ISOLATION lit les clés effectives des NIC) ·
      docs/BACKLOG.md#SPK-129, docs/DAT.md §51.5 (ING-UNITE, ING-CONCORDE : ce
      qui fait reprendre l'ingress après un redémarrage) ·
      docs/BACKLOG.md#SPK-169, docs/DAT.md §70.1 (STO-MIROIR, SYS-RAID : l'état
      du miroir, pas seulement son pilote) ·
      docs/BACKLOG.md#SPK-119, docs/DAT.md §46.8 (SSH-COMPTES : la configuration
      effective de chaque compte par usage) · docs/BACKLOG.md#SPK-204,
      docs/DAT.md §80.8, §80.13, §80.14 (SEC-IDS-* : les outils, les services, les
      règles et le partage de la détection d'intrusions) · docs/PROD_MIGRATIONS.md

La même série sert AVANT l'installation — pour savoir ce qui manque — et APRÈS,
pour constater que le serveur est en état. Deux listes distinctes finiraient par
diverger, et c'est l'après qui deviendrait faux, parce qu'on ne le relit qu'en
cas de doute.

**Ce module ne modifie RIEN.** C'est ce qui le rend utilisable sur un serveur en
service : on peut le lancer sans se demander ce qu'il va faire. L'installation
est un script distinct (§31.3).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass, field
from typing import Callable, NamedTuple

from . import caddy_unite, ids, pare_feu, sortie
from .translate import CLES_ISOLATION

GIO = 1024**3

#: Le remède d'un pool absent, tel que le geste d'installation le pose (§8.5 bis).
#: Une consigne de réparation qui contredit le script d'installation apprend à se
#: méfier des deux — et depuis le 2026-09-02, le pool sur fichier est retiré :
#: proposer « incus storage create … size=200GiB » créerait une disposition que
#: le produit ne prend plus en charge.
REMEDE_POOL = ("SPARK_POOL_SOURCE=/dev/…,/dev/… scripts/creer-pool.sh "
               "— une Forge exige deux supports sur deux disques (docs/DAT.md §8.5)")

#: Version d'Incus sans laquelle AUCUN conteneur Docker ne démarre dans un Spark
#: (docs/DAT.md §3.1). Ce n'est pas une préférence de version.
INCUS_MINIMUM = (6, 19)

#: Plafond retenu pour l'ARC ZFS. Au-delà, la mémoire promise aux Sparks est
#: reprise par le cache sans prévenir (docs/DAT.md §16.1).
ARC_MAXIMUM = 16 * GIO

class Reglages(NamedTuple):
    """Ce que la vérification lit au lieu de le supposer (§8.5 bis).

    Le nom du pool, celui du jeu de données et celui du bridge viennent de la
    configuration du runtime. `SPARK_POOL_FILE_SIZE` a disparu avec le pool sur
    fichier (§8.5 révisé le 2026-09-02) : plus rien ne dimensionne un pool ici.
    """

    storage_pool: str
    storage_dataset: str
    network_bridge: str


def reglages(source: dict[str, str] | None = None) -> Reglages:
    """Relit la configuration à chaque appel : un contrôle n'est pas un service.

    Importé PARESSEUSEMENT : `preflight` doit rester lançable sur un hôte où
    `sparkd` n'est pas encore installé, et le §31.3 le veut sans effet de bord.
    """
    from .config import load

    brut = dict(os.environ if source is None else source)
    config = load({**brut, "SPARKD_DRIVER": brut.get("SPARKD_DRIVER", "fake")})
    return Reglages(
        storage_pool=config.storage_pool,
        storage_dataset=config.storage_dataset,
        network_bridge=config.network_bridge,
    )


OK = "ok"
ECHEC = "echec"
#: Ne pas avoir pu mesurer n'est PAS avoir mesuré une valeur fautive. Les
#: confondre ferait « corriger » un serveur correct (§31.2).
INCONNU = "inconnu"
#: SPK-55 · §48.2 : une surface inutile n'est pas une faille ouverte. La ranger
#: avec les échecs ferait refuser l'installation d'une Forge pour un détail, et
#: un préflight qui échoue pour un détail apprend à passer outre ses échecs.
#: Signalé, donc, et NON bloquant.
AVERTISSEMENT = "avertissement"


@dataclass(frozen=True)
class Verdict:
    """Résultat d'un contrôle : ce qu'on a relevé, et quoi faire (§31.2)."""

    code: str
    titre: str
    etat: str
    releve: str
    remede: str = ""

    @property
    def bloquant(self) -> bool:
        return self.etat == ECHEC


@dataclass
class Hote:
    """Accès en LECTURE SEULE à la Forge.

    Les lectures passent toutes par ici pour que les contrôles soient éprouvables
    avec des relevés injectés, sans serveur.
    """

    executer: Callable[[list[str]], str | None]
    lire: Callable[[str], str | None]
    presence: Callable[[str], bool] = field(default=lambda binaire: bool(shutil.which(binaire)))
    #: SPK-36 · docs/CONTINGENCE.md §4 : ce que le REGISTRE déclare, pour le
    #: confronter à ce qu'Incus connaît. Une couture de plus, au même titre que
    #: `executer` et `lire` — un contrôle doit s'éprouver sans serveur.
    #:
    #: Rend `None` quand le registre est illisible : « pas mesuré » n'est pas
    #: « mesuré fautif » (§31.2), et conclure sur une absence de réponse ferait
    #: signaler comme fantômes des Sparks bien vivants.
    declarations: Callable[[], list[dict] | None] = field(
        default=lambda: _declarations_locales())
    #: SPK-129 · §51.5 : la configuration que le REGISTRE construit, pour la
    #: confronter à celle que Caddy sert. Même couture, même règle : `None`
    #: quand le registre est illisible.
    configuration_attendue: Callable[[], dict | None] = field(
        default=lambda: _configuration_attendue_locale())


def _declarations_locales(chemin: str | None = None) -> list[dict] | None:
    """Les Sparks qui DÉCLARENT une cellule, lus au registre en lecture seule.

    Le chemin par défaut est celui de la configuration du service. On n'écrit
    rien et on n'ouvre qu'en lecture : le préflight relève, il ne répare pas
    (§48.2), et un registre ouvert en écriture par un outil de diagnostic
    finirait par le modifier un jour de fatigue.
    """
    import sqlite3

    from .config import DEFAULT_DB

    fichier = chemin or os.environ.get("SPARKD_DB") or DEFAULT_DB
    if not os.path.exists(fichier):
        return None
    try:
        connexion = sqlite3.connect(f"file:{fichier}?mode=ro", uri=True, timeout=5)
        connexion.row_factory = sqlite3.Row
        try:
            return [dict(r) for r in connexion.execute(
                "SELECT name, incus_name, state, cpu_reservation, "
                "memory_reservation_bytes FROM spark WHERE incus_name IS NOT NULL")]
        finally:
            connexion.close()
    except sqlite3.Error:
        return None


def _configuration_attendue_locale(chemin: str | None = None) -> dict | None:
    """La configuration de Caddy que le registre construit, en lecture seule.

    Construite par `ingress.build_config` — le code même qui la pose : une
    seconde construction ici divergerait à la première évolution de la forme.
    """
    import sqlite3

    from . import ingress
    from .config import DEFAULT_DB

    fichier = chemin or os.environ.get("SPARKD_DB") or DEFAULT_DB
    if not os.path.exists(fichier):
        return None
    try:
        connexion = sqlite3.connect(f"file:{fichier}?mode=ro", uri=True, timeout=5)
        connexion.row_factory = sqlite3.Row
        try:
            return ingress.build_config(connexion)
        finally:
            connexion.close()
    except sqlite3.Error:
        return None


def hote_local() -> Hote:
    """Forge réelle. Aucune commande de ce module n'écrit."""

    def executer(commande: list[str]) -> str | None:
        try:
            rendu = subprocess.run(commande, capture_output=True, text=True, timeout=20)
        except (OSError, subprocess.SubprocessError):
            return None
        if rendu.returncode != 0:
            return None
        return rendu.stdout.strip()

    def lire(chemin: str) -> str | None:
        try:
            with open(chemin, encoding="utf-8") as fichier:
                return fichier.read().strip()
        except OSError:
            return None

    return Hote(executer=executer, lire=lire)


def _version(texte: str) -> tuple[int, ...] | None:
    trouve = re.search(r"(\d+)\.(\d+)", texte or "")
    return tuple(int(p) for p in trouve.groups()) if trouve else None


# --- les contrôles ----------------------------------------------------------


def incus_assez_recent(hote: Hote) -> Verdict:
    """docs/DAT.md §3.1 — condition de fonctionnement, pas préférence."""
    minimum = ".".join(str(p) for p in INCUS_MINIMUM)
    brut = hote.executer(["incus", "--version"])
    if brut is None:
        return Verdict("INC-VERSION", "Incus installé et assez récent", INCONNU,
                       "incus injoignable ou absent",
                       "Installer Incus depuis le dépôt amont Zabbly : "
                       "la version des dépôts Ubuntu (6.0) ne convient pas.")
    version = _version(brut)
    if version is None:
        return Verdict("INC-VERSION", "Incus installé et assez récent", INCONNU,
                       f"version illisible : {brut!r}", "")
    if version < INCUS_MINIMUM:
        return Verdict(
            "INC-VERSION", "Incus installé et assez récent", ECHEC,
            f"{brut} — attendu ≥ {minimum}",
            "Aucun conteneur Docker ne démarre dans un Spark sous cette version "
            "(CVE-2025-52881, docs/DAT.md §3.1). Passer au dépôt amont Zabbly.")
    return Verdict("INC-VERSION", "Incus installé et assez récent", OK, brut)


def pool_de_stockage(hote: Hote, nom: str | None = None) -> Verdict:
    """Le pool doit exister, porter des quotas et compresser (docs/DAT.md §8).

    Le NOM vient de la configuration, jamais d'un défaut de fonction (§8.5 bis) :
    vérifier une installation configurée autrement rendrait sinon un verdict qui
    ne parle pas d'elle — « pool « spark » absent » sur une Forge dont le pool
    s'appelle « tank » et fonctionne.
    """
    nom = nom or reglages().storage_pool
    brut = hote.executer(["incus", "storage", "show", nom])
    if brut is None:
        return Verdict("STO-POOL", f"Pool de stockage « {nom} »", ECHEC,
                       "absent", REMEDE_POOL)
    pilote = re.search(r"^driver:\s*(\S+)", brut, re.M)
    if not pilote or pilote.group(1) != "zfs":
        return Verdict("STO-POOL", f"Pool de stockage « {nom} »", ECHEC,
                       f"pilote {pilote.group(1) if pilote else 'inconnu'}, attendu zfs",
                       "Le quota, la copie sur écriture et les instantanés "
                       "supposent ZFS (docs/DAT.md §8).")
    # SPK-28 · §8.5 RÉVISÉ le 2026-09-02 : il n'y a plus qu'une disposition, le
    # miroir ZFS natif. Un pool posé sur fichier continue de FONCTIONNER — c'est
    # le même ZFS, et le produit ne casse pas ce qui tourne —, mais il n'est plus
    # une disposition prise en charge : ni créée, ni proposée. D'où un
    # AVERTISSEMENT, et non un échec : la machine marche, sa disposition est
    # sortie du périmètre, et ce qu'elle n'apporte pas est nommé.
    source = re.search(r"^\s*source:\s*(\S+)", brut, re.M)
    sur_fichier = bool(source and source.group(1).endswith(".img"))
    releve = f"zfs, source {source.group(1) if source else 'inconnue'}"
    if sur_fichier:
        return Verdict("STO-POOL", f"Pool de stockage « {nom} »", AVERTISSEMENT,
                       releve + " — pool sur fichier : disposition retirée du "
                       "produit le 2026-09-02, corruption silencieuse NON "
                       "couverte car le miroir est géré en dessous",
                       "Le pool fonctionne et n'est pas à recréer dans l'urgence. "
                       "Une migration vers un miroir natif suppose deux supports "
                       "libres sur deux disques (docs/DAT.md §8.5).")
    return Verdict("STO-POOL", f"Pool de stockage « {nom} »", OK,
                   releve + " — miroir ZFS natif")


#: SPK-169 · §70.1 : états d'un pool qui ne sert plus — l'échec. `DEGRADED` n'y
#: est pas : un miroir qui a perdu une moitié sert encore, et sa reprise doit
#: rester possible pendant qu'on attend le disque (§48.2, même raison).
POOL_HORS_SERVICE = {"FAULTED", "UNAVAIL", "SUSPENDED", "OFFLINE", "REMOVED"}

#: Les vdevs de premier niveau qui portent une redondance.
_REDONDANT = re.compile(r"^(mirror|raidz\d?|draid\d?)(-|:|$)")

#: Les classes qui ne sont pas des données : leurs supports ne disent rien de la
#: redondance du pool.
_CLASSES_HORS_DONNEES = {"logs", "cache", "spares"}

REMEDE_MIROIR = (
    "Faire remplacer le disque par l'hébergeur, puis « zpool replace <pool> "
    "<ancien> <nouveau> » (et « mdadm --add » pour les RAID du système). La Forge "
    "sert toujours, mais la prochaine panne de disque emporte le pool "
    "(docs/DAT.md §70.1).")


def _arbre_zpool(statut: str) -> tuple[str | None, list[dict]]:
    """L'état du pool et ses vdevs de DONNÉES, lus dans `zpool status`.

    @spec docs/BACKLOG.md#SPK-169 · docs/DAT.md §70.1

    La profondeur se lit à l'indentation : la racine porte le nom du pool, ses
    vdevs sont deux espaces plus loin, leurs membres deux de plus. Une classe
    `logs`, `cache` ou `spares` au niveau de la racine ouvre une section qui n'est
    pas des données : on cesse d'y lire des vdevs.
    """
    etat = re.search(r"^\s*state:\s*(\S+)", statut, re.M)
    lignes = statut.splitlines()
    try:
        debut = next(i for i, l in enumerate(lignes)
                     if re.match(r"^\s*NAME\s+STATE\b", l))
    except StopIteration:
        return (etat.group(1) if etat else None), []
    vdevs: list[dict] = []
    racine = None
    hors_donnees = False
    for ligne in lignes[debut + 1:]:
        if not ligne.strip():
            if racine is not None:
                break
            continue
        retrait = len(ligne.expandtabs(8)) - len(ligne.expandtabs(8).lstrip())
        champs = ligne.split()
        if racine is None:
            racine = retrait
            continue
        if retrait == racine:
            hors_donnees = champs[0] in _CLASSES_HORS_DONNEES or hors_donnees
            continue
        if hors_donnees:
            continue
        membre = {"nom": champs[0], "etat": champs[1] if len(champs) > 1 else "?",
                  "erreurs": champs[2:5]}
        if retrait == racine + 2:
            vdevs.append({**membre, "membres": []})
        elif vdevs:
            vdevs[-1]["membres"].append(membre)
    return (etat.group(1) if etat else None), vdevs


def miroir_du_pool(hote: Hote, nom: str | None = None) -> Verdict:
    """Le pool tient-il la promesse du miroir (docs/DAT.md §8.5, §70.1) ?

    @spec docs/BACKLOG.md#SPK-169 · docs/DAT.md §70.1 · §31.2

    `STO-POOL` dit le PILOTE ; ce contrôle lit le POOL. Le 2026-11-18, deux
    Forges réelles tournaient sur un seul disque, `sdb5` FAULTED, avec un
    préflight à 17 sur 17.
    """
    nom = nom or reglages().storage_pool
    titre = f"Miroir du pool « {nom} »"
    montre = hote.executer(["incus", "storage", "show", nom]) or ""
    designe = re.search(r"^\s*zfs\.pool_name:\s*(\S+)", montre, re.M)
    zpool = designe.group(1) if designe else nom
    statut = hote.executer(["zpool", "status", zpool])
    if statut is None:
        return Verdict("STO-MIROIR", titre, INCONNU,
                       f"« zpool status {zpool} » illisible", "")
    etat, vdevs = _arbre_zpool(statut)
    if etat is None:
        return Verdict("STO-MIROIR", titre, INCONNU, "état du pool illisible", "")
    if etat in POOL_HORS_SERVICE:
        return Verdict("STO-MIROIR", titre, ECHEC,
                       f"{zpool} {etat} : le pool ne sert plus", REMEDE_MIROIR)

    def membres(vdev: dict) -> str:
        return ", ".join(m["nom"] for m in vdev["membres"])

    sans_redondance = [v["nom"] for v in vdevs if not _REDONDANT.match(v["nom"])]
    abimes = [
        f"{m['nom']} {m['etat']} (lecture {m['erreurs'][0]}, écriture "
        f"{m['erreurs'][1]}, somme {m['erreurs'][2]})"
        if len(m["erreurs"]) == 3 else f"{m['nom']} {m['etat']}"
        for v in vdevs for m in v["membres"] if m["etat"] != "ONLINE"]
    if etat != "ONLINE" or abimes:
        return Verdict("STO-MIROIR", titre, AVERTISSEMENT,
                       f"{zpool} {etat} — " + ("; ".join(abimes) or "membre en cause non lu"),
                       REMEDE_MIROIR)
    if sans_redondance or not vdevs:
        return Verdict("STO-MIROIR", titre, AVERTISSEMENT,
                       f"{zpool} ONLINE, aucune redondance : "
                       + (", ".join(sans_redondance) or "aucun vdev lu"),
                       "Une Forge exige un miroir sur deux disques (docs/DAT.md §8.5).")
    return Verdict("STO-MIROIR", titre, OK, f"{zpool} ONLINE — " + " ; ".join(
        f"{v['nom']} : {membres(v)}" for v in vdevs))


def raid_logiciel(hote: Hote) -> Verdict:
    """Les RAID logiciels du système (`/` et `/boot`, §8.6) ont-ils leurs membres ?

    @spec docs/BACKLOG.md#SPK-169 · docs/DAT.md §70.1 · §8.6

    `[2/1] [U_]` : deux membres attendus, un seul actif. Un membre marqué `(F)`
    est sorti. Pas de `md` du tout est l'état d'un VPS, pas une panne.
    """
    titre = "RAID logiciel du système"
    texte = hote.lire("/proc/mdstat") or ""
    tableaux = re.findall(
        r"^(md\d+)\s*:\s*\S+\s+\S+\s+([^\n]*)\n\s*[^\n]*\[(\d+)/(\d+)\]\s*\[([U_]+)\]",
        texte, re.M)
    if not tableaux:
        return Verdict("SYS-RAID", titre, OK, "aucun RAID logiciel")
    abimes = []
    for md, membres, attendus, actifs, carte in tableaux:
        if int(actifs) < int(attendus) or "_" in carte:
            sortis = [m.split("[")[0] + " sorti" for m in membres.split() if "(F)" in m]
            abimes.append(f"{md} [{attendus}/{actifs}] [{carte}]"
                          + (f" : {', '.join(sortis)}" if sortis else ""))
    releve = ", ".join(f"{md} [{a}/{b}]" for md, _, a, b, _ in tableaux)
    if abimes:
        return Verdict("SYS-RAID", titre, AVERTISSEMENT, "; ".join(abimes), REMEDE_MIROIR)
    return Verdict("SYS-RAID", titre, OK, releve)


def compression_active(hote: Hote, dataset: str | None = None) -> Verdict:
    """§8.5 bis : le jeu de données vient de la configuration, comme le pool."""
    dataset = dataset or reglages().storage_dataset
    brut = hote.executer(["zfs", "get", "-H", "-o", "value", "compression", dataset])
    if brut is None:
        return Verdict("STO-COMPRESSION", "Compression ZFS active", INCONNU,
                       "zfs injoignable", "")
    if brut in ("off", "-"):
        return Verdict("STO-COMPRESSION", "Compression ZFS active", ECHEC, brut,
                       f"zfs set compression=on {dataset}")
    return Verdict("STO-COMPRESSION", "Compression ZFS active", OK, brut)


def arc_plafonne(hote: Hote) -> Verdict:
    """docs/DAT.md §16 — un ARC non plafonné reprend la mémoire des Sparks."""
    brut = hote.lire("/sys/module/zfs/parameters/zfs_arc_max")
    if brut is None:
        return Verdict("MEM-ARC", "Plafond de l'ARC ZFS", INCONNU,
                       "zfs_arc_max illisible",
                       "Sans ce plafond, le registre surestime la mémoire "
                       "allouable (docs/DAT.md §16.2).")
    try:
        valeur = int(brut)
    except ValueError:
        return Verdict("MEM-ARC", "Plafond de l'ARC ZFS", INCONNU, brut, "")
    if valeur == 0:
        return Verdict("MEM-ARC", "Plafond de l'ARC ZFS", ECHEC,
                       "0 — ZFS applique son défaut, la moitié de la RAM",
                       f"echo {ARC_MAXIMUM} > /sys/module/zfs/parameters/zfs_arc_max "
                       "et poser la valeur dans /etc/modprobe.d/zfs.conf")
    if valeur > ARC_MAXIMUM:
        return Verdict("MEM-ARC", "Plafond de l'ARC ZFS", ECHEC,
                       f"{valeur / GIO:.1f} Gio — au-delà de {ARC_MAXIMUM / GIO:.0f} Gio",
                       "Abaisser zfs_arc_max : cette mémoire est retirée des Sparks.")
    return Verdict("MEM-ARC", "Plafond de l'ARC ZFS", OK, f"{valeur / GIO:.1f} Gio")


def paquets_coherents(hote: Hote) -> Verdict:
    """Le système de paquets est-il en état d'installer ? (docs/DAT.md §50.7.2)

    @spec docs/BACKLOG.md#SPK-84 · docs/DAT.md §50.7 (un `dpkg` incohérent est
          une panne du produit), §31.2 (« pas mesuré » n'est pas « mesuré sain »),
          §31.3 (un contrôle ne répare rien) · docs/AGENT_RUNBOOK.md §C.5

    Ce n'est pas de l'hygiène système : un `dpkg` incohérent fait échouer TOUTE
    installation, donc l'amorce d'une Forge (§50.4) comme l'amorçage de chaque
    Spark (§42). Mesuré le 2026-09-02 — `grub-pc` en `iF` sur un `/boot` en RAID
    — et le symptôme désignait à chaque fois le paquet qu'on demandait, jamais
    celui qui bloquait.

    Les `rc` ne comptent pas : c'est l'état normal d'un paquet retiré dont la
    configuration reste, et les signaler ferait crier au loup sur toute Forge.
    """
    brut = hote.executer(
        ["dpkg-query", "-W", "-f=${db:Status-Abbrev} ${binary:Package}\n"])
    if brut is None:
        return Verdict("PKG-DPKG", "Système de paquets cohérent", INCONNU,
                       "dpkg-query illisible",
                       "Sans cette lecture, on ne sait pas si une installation "
                       "aboutira — ni l'amorce d'une Forge, ni celle d'un Spark.")
    casses = []
    for ligne in brut.splitlines():
        etat, _, paquet = ligne.strip().partition(" ")
        if not paquet or etat in ("ii", "rc"):
            continue
        casses.append(f"{etat} {paquet.strip()}")
    if not casses:
        return Verdict("PKG-DPKG", "Système de paquets cohérent", OK,
                       "aucun paquet en défaut")
    return Verdict(
        "PKG-DPKG", "Système de paquets cohérent", ECHEC,
        ", ".join(casses[:6]) + (f" (+{len(casses) - 6})" if len(casses) > 6 else ""),
        "Tant que dpkg est incohérent, AUCUNE installation n'aboutit : ni "
        "l'amorce de cette Forge, ni l'amorçage d'un Spark. Reprendre par "
        "`sudo dpkg --configure -a` ; si c'est grub-pc sur un /boot en RAID, "
        "voir docs/AGENT_RUNBOOK.md §C.5.")


def bridge_prive(hote: Hote, nom: str | None = None) -> Verdict:
    nom = nom or reglages().network_bridge
    adresse = hote.executer(["incus", "network", "get", nom, "ipv4.address"])
    if not adresse:
        return Verdict("NET-BRIDGE", f"Bridge privé « {nom} »", ECHEC, "absent",
                       f"incus network create {nom} ipv4.address=10.77.0.1/24 "
                       "ipv4.nat=true")
    return Verdict("NET-BRIDGE", f"Bridge privé « {nom} »", OK, adresse)


def plage_dhcp_disjointe(hote: Hote, nom: str | None = None) -> Verdict:
    """docs/PROD_MIGRATIONS.md OP-02 — sinon dnsmasq distribue une adresse déjà promise."""
    nom = nom or reglages().network_bridge
    brut = hote.executer(["incus", "network", "get", nom, "ipv4.dhcp.ranges"])
    if not brut:
        return Verdict("NET-DHCP", "Plage DHCP disjointe du registre", ECHEC,
                       "aucune plage restreinte",
                       f"incus network set {nom} "
                       "ipv4.dhcp.ranges=10.77.0.240-10.77.0.254")
    return Verdict("NET-DHCP", "Plage DHCP disjointe du registre", OK, brut)


def caddy_administrable(hote: Hote) -> Verdict:
    """L'API d'administration doit répondre, et SUR LA BOUCLE LOCALE."""
    if not hote.presence("caddy"):
        return Verdict("ING-CADDY", "Caddy présent et administrable", ECHEC,
                       "binaire absent", "Installer Caddy.")
    reponse = hote.executer(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}",
                             "http://127.0.0.1:2019/config/"])
    if reponse is None:
        return Verdict("ING-CADDY", "Caddy présent et administrable", INCONNU,
                       "API d'administration injoignable", "")
    if reponse != "200":
        return Verdict("ING-CADDY", "Caddy présent et administrable", ECHEC,
                       f"API d'administration → HTTP {reponse}",
                       "Vérifier que Caddy écoute sur 127.0.0.1:2019.")
    return Verdict("ING-CADDY", "Caddy présent et administrable", OK,
                   "API d'administration → 200 sur 127.0.0.1:2019")


def caddy_porte_par_son_api(hote: Hote) -> Verdict:
    """SPK-129 · §51.5 — l'unité qui fait reprendre Caddy après un redémarrage.

    `ING-CADDY` établit que l'API répond MAINTENANT. Le 2026-09-14, elle
    répondait — et le redémarrage l'avait ramenée au `Caddyfile`, sans une
    route. Ce qui compte pour la reprise, c'est l'unité qui la porte.
    """
    titre = "Caddy reprend sa configuration après un redémarrage"
    releve = caddy_unite.etat(lambda commande: hote.executer(commande) or "")
    if not any(releve.values()):
        return Verdict("ING-UNITE", titre, INCONNU, "systemd illisible", "")
    decrit = (f"caddy.service : {releve['fichier'] or 'absent'} · "
              f"{caddy_unite.UNITE} : {releve['api'] or 'absent'}, "
              f"{releve['api_actif'] or 'inconnu'}")
    if caddy_unite.aligne(releve):
        return Verdict("ING-UNITE", titre, OK, decrit)
    return Verdict(
        "ING-UNITE", titre, ECHEC, decrit,
        "Mettre à jour sparkd (runbook A.2) : l'installation porte Caddy par "
        f"{caddy_unite.UNITE} et masque caddy.service (docs/DAT.md §51.5).")


def caddy_sert_le_registre(hote: Hote) -> Verdict:
    """SPK-129 · §51.5, §18.5 — la configuration VIVANTE est celle du registre.

    `applied_at` date un geste ; il ne dit pas ce que Caddy porte. Mesuré le
    2026-09-30 sur Caddy 2.6.2 : `GET /config/` rend exactement ce qu'on a
    posé, donc l'égalité stricte est le bon critère.
    """
    titre = "Caddy sert la configuration du registre"
    attendue = hote.configuration_attendue()
    if attendue is None:
        return Verdict("ING-CONCORDE", titre, INCONNU, "registre illisible", "")
    brut = hote.executer(["curl", "-s", "--max-time", "5", "http://127.0.0.1:2019/config/"])
    try:
        vivante = json.loads(brut) if brut else None
    except ValueError:
        vivante = None
    if not isinstance(vivante, dict):
        return Verdict("ING-CONCORDE", titre, INCONNU,
                       "API d'administration injoignable ou illisible", "")

    def domaines(config: dict) -> set[str]:
        serveurs = config.get("apps", {}).get("http", {}).get("servers", {})
        return {hote_ for serveur in serveurs.values()
                for route in serveur.get("routes", []) for filtre in route.get("match", [])
                for hote_ in filtre.get("host", [])}

    attendus = domaines(attendue)
    if vivante == attendue:
        return Verdict("ING-CONCORDE", titre, OK,
                       f"{len(attendus)} domaine(s) servi(s), configuration identique")
    manquants = sorted(attendus - domaines(vivante))
    en_trop = sorted(domaines(vivante) - attendus)
    ecart = "; ".join(filter(None, (
        f"absents de Caddy : {', '.join(manquants)}" if manquants else "",
        f"inconnus du registre : {', '.join(en_trop)}" if en_trop else "",
    ))) or "mêmes domaines, forme différente (build nouvelle, ou configuration posée hors du produit)"
    return Verdict(
        "ING-CONCORDE", titre, ECHEC, ecart,
        "Réappliquer depuis la page des routes, ou sur la Forge : "
        "curl -s -X POST http://127.0.0.1:9876/v1/ingress/reconcile")


#: SPK-134 · §31.6 : ce qui peut écouter sur une adresse publique.
PORTS_TCP_ADMIS = frozenset({"22", "80", "443"})
#: Le client DHCP de la Forge. Relevé le 2026-09-30 : `systemd-networkd` sur
#: `<adresse publique>%eno1:68`, et rien d'autre en UDP public.
PORTS_UDP_ADMIS = frozenset({"68"})


def _portee(adresse_ecoute: str) -> str:
    """Classe une adresse d'écoute : « locale », « privee » ou « exposee ».

    Une première version tenait pour exposé tout ce qui n'était pas `127.0.0.1`.
    Mesuré sur la Forge cible : elle dénonçait le port 53 de `dnsmasq`, lié à
    `10.77.0.1` — le côté PRIVÉ du bridge, que les Sparks doivent joindre pour
    leur DNS — et ne reconnaissait ni `127.0.0.53%lo` ni `127.0.0.54`, qui sont
    de la boucle locale. Le contrôle était faux, pas la Forge.

    Est exposé ce qui écoute sur un joker ou sur une adresse routable. Une
    adresse de boucle locale ou de réseau privé ne l'est pas.
    """
    hote_ecoute, _, interface = adresse_ecoute.rsplit(":", 1)[0].strip("[]").partition("%")
    # SPK-134 · §31.6 : une écoute LIÉE à une interface ne reçoit que ce qui
    # arrive par elle. `0.0.0.0%sparkbr0:67` — le DHCP des Sparks — n'est donc
    # pas exposé, même sur l'adresse joker.
    if interface == "lo":
        return "locale"
    if interface and (interface == reglages().network_bridge
                      or interface.startswith(pare_feu.PREFIXE_RESEAU_PRIVE)):
        return "privee"
    if hote_ecoute in ("0.0.0.0", "*", "::", ""):
        return "exposee"
    if hote_ecoute == "::1" or hote_ecoute.startswith("127."):
        return "locale"
    if hote_ecoute.startswith(("10.", "192.168.")):
        return "privee"
    if hote_ecoute.startswith("172."):
        second = hote_ecoute.split(".")[1] if "." in hote_ecoute[4:] + "." else ""
        try:
            return "privee" if 16 <= int(second) <= 31 else "exposee"
        except ValueError:
            return "exposee"
    return "exposee"


def surface_reseau(hote: Hote) -> Verdict:
    """Seuls 22, 80 et 443 en TCP, et 68 en UDP, sont joignables (docs/DAT.md §11).

    @spec docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6 (la surface se relève
          aussi en UDP)

    Ce qui écoute sur la boucle locale ou sur le bridge privé n'est pas exposé :
    `sparkd` et l'API d'administration de Caddy sont dans ce cas, et c'est
    précisément la propriété de sécurité du produit.

    SPK-134 : l'UDP n'était pas lu. Caddy écoutait UDP/443 sur toutes les
    adresses, pour un HTTP/3 qu'il ne servait pas, et ce contrôle se disait vert
    (relevé du 2026-09-30). En UDP, seul le client DHCP (`68`) est admis public :
    sans lui, une Forge dont l'adresse vient du DHCP perdrait son bail.
    """
    titre = "Surface réseau réduite à 22, 80, 443 en TCP, et 68 en UDP"
    exposes: dict[str, set[str]] = {}
    for famille, commande in (("tcp", ["ss", "-lntH"]), ("udp", ["ss", "-lnuH"])):
        brut = hote.executer(commande)
        if brut is None:
            return Verdict("SEC-PORTS", titre, INCONNU, f"ss injoignable ({famille})", "")
        exposes[famille] = set()
        for ligne in brut.splitlines():
            colonnes = ligne.split()
            if len(colonnes) < 4:
                continue
            adresse = colonnes[3]
            if _portee(adresse) != "exposee":
                continue
            exposes[famille].add(adresse.rsplit(":", 1)[-1])

    def trie(ports: set[str]) -> list[str]:
        return sorted(ports, key=lambda p: int(p) if p.isdigit() else 0)

    intrus = ([p for p in trie(exposes["tcp"] - PORTS_TCP_ADMIS)]
              + [f"{p}/udp" for p in trie(exposes["udp"] - PORTS_UDP_ADMIS)])
    releve = (f"TCP : {', '.join(trie(exposes['tcp'])) or 'aucun'} · "
              f"UDP : {', '.join(trie(exposes['udp'])) or 'aucun'}")
    if intrus:
        return Verdict("SEC-PORTS", titre, ECHEC,
                       f"ports exposés en trop : {', '.join(intrus)} ({releve})",
                       "Aucune API d'administration ne doit être joignable depuis "
                       "le réseau (docs/DAT.md §11) ; une écoute UDP publique "
                       "nouvelle se revoit avant d'être admise (§31.6).")
    return Verdict("SEC-PORTS", titre, OK, f"exposés : {releve}")

#: Ce que la chaîne `input` de `spark_filter` accepte depuis le bridge, et rien
#: de plus (docs/DAT.md §56.3) : le résolveur, le DHCP, et les deux ports de
#: l'ingress. Le 22 hors liste est la propriété de SPK-55 ; le 80 et le 443
#: dedans, celle de SPK-108.
TCP_ATTENDUS = frozenset({53, *pare_feu.PORTS_INGRESS})
UDP_ATTENDUS = frozenset({53, 67})
TITRE_REMONTEE = "Un Spark n’atteint de sa Forge que le DNS et l’ingress"


def _analyser_spark_filter(texte: str, bridge: str) -> dict | None:
    """Lit la chaîne `input` telle que `nft list table inet spark_filter` la
    rend. Rend `None` quand la chaîne n'y est pas.

    Seules comptent les règles AVANT le premier `drop` : ce qui le suit ne
    s'applique jamais, et le compter ferait passer pour ouvert un port que rien
    n'atteint.
    """
    regles: list[str] = []
    dans_chaine = False
    for brut in texte.splitlines():
        ligne = brut.strip()
        if ligne.startswith("chain input"):
            dans_chaine = True
            continue
        if dans_chaine:
            if ligne == "}":
                break
            if f'iifname "{bridge}"' in ligne:
                regles.append(ligne)
    if not dans_chaine:
        return None
    drop = f'iifname "{bridge}" drop'
    avant_drop = regles[:regles.index(drop)] if drop in regles else regles
    tcp: set[int] = set()
    udp: set[int] = set()
    for regle in avant_drop:
        trouve = re.search(r"\b(tcp|udp) dport (\{[^}]*\}|\d+) accept\b", regle)
        if trouve:
            ports = {int(p) for p in re.findall(r"\d+", trouve.group(2))}
            (tcp if trouve.group(1) == "tcp" else udp).update(ports)
    return {
        "tcp": tcp,
        "udp": udp,
        "etabli": any("ct state established,related accept" in r for r in avant_drop),
        "drop": drop in regles,
    }


def _ports(valeurs: set[int]) -> str:
    return "{" + ", ".join(str(v) for v in sorted(valeurs)) + "}"


def remontee_vers_la_forge(hote: Hote, nom: str | None = None) -> Verdict:
    """Contrôle NET-REMONTEE : la Forge n'est ouverte aux Sparks que par son
    résolveur et son ingress.

    @spec docs/BACKLOG.md#SPK-55 · docs/DAT.md §48.1 (le sens du produit est à
          SENS UNIQUE), §48.2 (le préflight relève, il ne répare pas) ·
          docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.2 (80 et 443, et rien
          d'autre), §56.3 (le contrôle lit les RÈGLES EFFECTIVES) · §37.2, §37.3

    MESURÉ le 2026-08-20 depuis un Spark en service : `10.77.0.1:9876` et
    `10.77.0.1:2019` sont injoignables — c'est la propriété attendue — mais
    `10.77.0.1:22` RÉPOND. La cause est nue : la chaîne `input` du bridge est en
    « policy accept », et le `sshd`, lui, se lie partout.

    MESURÉ le 2026-09-17 depuis la même Forge : la table posée par SPK-55 ferme
    AUSSI l'ingress, et un Spark ne joint plus le SSO que sa Forge sert. Le
    contrôle ne lit donc plus une étiquette — elle disait « drop » et ne pouvait
    pas voir une ouverture trop large, ni une fermeture trop stricte — mais la
    chaîne elle-même. `ok` exige exactement tcp {53, 80, 443} et udp {53, 67}
    avant un `drop` final, les connexions établies acceptées en premier ; une
    table antérieure sans l'ingress est SIGNALÉE, pas refusée : elle est plus
    fermée, pas moins.

    **Ce qui ne doit PAS être fermé** est aussi important que ce qui doit l'être :
    un Spark garde son DNS — `dnsmasq` écoute sur l'adresse du bridge — et sa
    sortie internet, qui passe par le NAT du même bridge. Une règle qui fermerait
    tout rendrait chaque Spark muet : une panne, pas une protection.
    """
    nom = nom or reglages().network_bridge
    code = "NET-REMONTEE"
    remede_pose = (
        "Poser la table par l’installation ou la mise à jour de sparkd — "
        "spark-firewall.service, docs/PROD_MIGRATIONS.md OP-21 —, jamais par une "
        "règle de session, qui disparaît au redémarrage. Règles attendues : "
        + " ; ".join(pare_feu.regles(nom)))

    tables = hote.executer(["nft", "list", "tables"])
    if tables is None:
        # nft illisible — droits insuffisants, ou binaire absent. On retombe sur
        # ce que la Forge DÉCLARE, sans jamais le prendre pour une mesure : le
        # §31.2 interdit de confondre « pas mesuré » et « mesuré fautif ».
        etiquette = hote.executer(["incus", "network", "get", nom, "user.spark.input_policy"])
        politique = hote.executer(["incus", "network", "get", nom, "ipv4.firewall"])
        if etiquette is None and politique is None:
            return Verdict(code, TITRE_REMONTEE, INCONNU, f"réseau « {nom} » illisible", "")
        if (etiquette or "").strip().lower() in {"drop", "reject"}:
            return Verdict(code, TITRE_REMONTEE, INCONNU,
                           "étiquette « drop » posée, mais les règles effectives sont "
                           "illisibles (nft) — relancer avec les droits", "")
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       "aucune fermeture déclarée : l’entrée du bridge accepte tout, "
                       "le port 22 de la Forge répond depuis le réseau des Sparks",
                       remede_pose)

    if not any(ligne.strip() == "table inet spark_filter" for ligne in tables.splitlines()):
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       "aucune table inet spark_filter : l’entrée du bridge accepte tout, "
                       "le port 22 de la Forge répond depuis le réseau des Sparks",
                       remede_pose)
    texte = hote.executer(["nft", "list", "table", "inet", "spark_filter"])
    if texte is None:
        return Verdict(code, TITRE_REMONTEE, INCONNU,
                       "table inet spark_filter présente mais illisible", "")
    analyse = _analyser_spark_filter(texte, nom)
    if analyse is None:
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       "table inet spark_filter sans chaîne input : rien ne filtre",
                       remede_pose)
    if not analyse["drop"]:
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       f"aucun drop final pour « {nom} » : l’entrée du bridge accepte "
                       "tout ce que les règles ne nomment pas", remede_pose)
    if not analyse["etabli"]:
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       "les connexions établies ne sont pas acceptées avant le drop : "
                       "la Forge ne joint plus ses propres Sparks (OP-11, correction 0)",
                       remede_pose)
    trop = (analyse["tcp"] - TCP_ATTENDUS) | (analyse["udp"] - UDP_ATTENDUS)
    if trop:
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       f"spark_filter accepte {_ports(trop)} depuis le bridge, hors "
                       f"résolveur et ingress — le 22 y répondrait" if 22 in trop else
                       f"spark_filter accepte {_ports(trop)} depuis le bridge, hors "
                       "résolveur et ingress",
                       remede_pose)
    if 53 not in analyse["tcp"] or not UDP_ATTENDUS <= analyse["udp"]:
        return Verdict(code, TITRE_REMONTEE, ECHEC,
                       f"le résolveur ou le DHCP n’est pas accepté (tcp {_ports(analyse['tcp'])}, "
                       f"udp {_ports(analyse['udp'])}) : chaque Spark devient muet",
                       remede_pose)
    manquants = set(pare_feu.PORTS_INGRESS) - analyse["tcp"]
    if manquants:
        return Verdict(code, TITRE_REMONTEE, AVERTISSEMENT,
                       f"table antérieure à SPK-108 : tcp {_ports(analyse['tcp'])} — les "
                       f"cellules ne joignent pas l’ingress {_ports(manquants)}",
                       "Mettre à jour sparkd (docs/PROD_MIGRATIONS.md OP-21) : la pose "
                       "rejouée ajoute la règle et recharge spark-firewall.service")
    return Verdict(code, TITRE_REMONTEE, OK,
                   f"spark_filter : tcp {_ports(analyse['tcp'])}, udp {_ports(analyse['udp'])}, "
                   "connexions établies, drop final")


#: Remède du contrôle SSH-X11. Il nomme le fragment que l'installation écrit
#: elle-même (`forge_install.phase_foundation`) et non le fichier principal :
#: une consigne qui contredit l'installateur apprend à se méfier des deux.
REMEDE_X11 = ("X11Forwarding no dans /etc/ssh/sshd_config.d/90-spark.conf, "
              "puis systemctl reload ssh")


def isolation_des_sparks(hote: Hote, nom: str | None = None) -> Verdict:
    """Contrôle NET-ISOLATION : chaque cellule du bridge est isolée des autres.

    @spec docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.2 (les deux étages), §57.3
          (une Forge à moitié migrée se lit comme telle), §57.4 (le contrôle lit
          les clés EFFECTIVES des NIC, jamais une étiquette) · §48.2 (le
          préflight relève, il ne répare pas)

    Deux choses, lues là où elles sont posées : les deux clés sur l'`eth0` de
    chaque instance — `incus config device get`, une par une — et le verrou
    `forward` dans `spark_filter`. Une Forge antérieure, ou à moitié migrée,
    rend un AVERTISSEMENT qui NOMME les cellules non isolées : elle n'est pas
    moins sûre qu'hier, et le remède est un geste du produit (OP-22).
    """
    nom = nom or reglages().network_bridge
    code, titre = "NET-ISOLATION", "Chaque Spark est isolé du réseau des autres"
    remede = ("Mettre à jour sparkd, puis « Isoler le parc » depuis la console "
              "(docs/PROD_MIGRATIONS.md OP-22). Un Spark protégé reste non isolé "
              "tant que sa protection n’est pas levée.")
    brut = hote.executer(["incus", "list", "--format", "csv", "-c", "n"])
    if brut is None:
        return Verdict(code, titre, INCONNU, "Incus injoignable", "")
    noms = sorted(ligne.strip() for ligne in brut.splitlines() if ligne.strip())
    non_isolees: list[str] = []
    for cellule in noms:
        for cle in CLES_ISOLATION:
            valeur = hote.executer(["incus", "config", "device", "get", cellule, "eth0", cle])
            if (valeur or "").strip().lower() != "true":
                non_isolees.append(cellule)
                break
    isolees = len(noms) - len(non_isolees)
    table = hote.executer(["nft", "list", "table", "inet", "spark_filter"])
    if table is None:
        return Verdict(code, titre, INCONNU,
                       f"{isolees} cellule(s) isolée(s) sur {len(noms)} ; verrou forward "
                       "illisible (nft) — relancer avec les droits", "")
    prive = f"{pare_feu.PREFIXE_RESEAU_PRIVE}*"
    verrou = ("chain forward" in table
              and f'iifname "{nom}" oifname "{nom}" drop' in table
              # SPK-110 · §58.3 : les réseaux privés ne mènent nulle part, et
              # n'ouvrent pas la Forge (§48.1) — même contrôle, mêmes règles.
              and f'iifname "{prive}" drop' in table
              and f'oifname "{prive}" drop' in table)
    if not non_isolees and verrou:
        return Verdict(code, titre, OK,
                       f"{len(noms)} cellule(s) isolée(s), verrou forward posé")
    releve = []
    if non_isolees:
        releve.append(f"non encore isolée(s) : {', '.join(non_isolees)}")
    if not verrou:
        releve.append("verrou forward absent de spark_filter")
    return Verdict(code, titre, AVERTISSEMENT, " ; ".join(releve), remede)


def sortie_des_sparks(hote: Hote) -> Verdict:
    """Contrôle NET-SORTIE : la sortie de chaque cellule est filtrée par ses ACL.

    @spec docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis (un Spark existant
          reste non filtré jusqu'au geste de son propriétaire : signalé, pas
          bloquant), §78.6 (le socle et l'ACL du Spark sur l'`eth0`, `reject`
          par défaut), §78.11 · §48.2 (le préflight relève, il ne répare pas)

    Lu là où c'est posé : l'ACL `spark-socle` dans Incus, et sur l'`eth0` de
    chaque instance, `security.acls` et son défaut de sortie. Une cellule non
    filtrée n'est pas moins sûre qu'hier — rien ne filtrait la sortie avant le
    §78 — : c'est un AVERTISSEMENT qui la NOMME, et le remède est un geste du
    produit, après le relevé de ce qu'elle emploie.
    """
    code, titre = "NET-SORTIE", "La sortie de chaque Spark est filtrée"
    remede = ("Pour chaque Spark nommé, ouvrir dans sa facette « Sortie » ce qu’il emploie, puis « Filtrer la sortie » "
              "(docs/DAT.md §78.11, docs/PROD_MIGRATIONS.md OP-63).")
    brut = hote.executer(["incus", "list", "--format", "csv", "-c", "n"])
    if brut is None:
        return Verdict(code, titre, INCONNU, "Incus injoignable", "")
    noms = sorted(ligne.strip() for ligne in brut.splitlines() if ligne.strip())
    socle = hote.executer(["incus", "network", "acl", "show", sortie.ACL_SOCLE])
    libres: list[str] = []
    for cellule in noms:
        acls = (hote.executer(["incus", "config", "device", "get", cellule, "eth0", "security.acls"]) or "").strip()
        defaut = (hote.executer(["incus", "config", "device", "get", cellule, "eth0",
                                 "security.acls.default.egress.action"]) or "").strip()
        if sortie.ACL_SOCLE not in [a.strip() for a in acls.split(",")] or defaut != sortie.DEFAUT_SORTIE:
            libres.append(cellule)
    filtrees = len(noms) - len(libres)
    if socle is None and filtrees:
        return Verdict(code, titre, ECHEC,
                       f"{filtrees} cellule(s) nomment l’ACL {sortie.ACL_SOCLE}, absente d’Incus",
                       "Relancer l’installation de la Forge, ou un geste de sortie sur un Spark : sparkd repose le socle.")
    if not libres:
        return Verdict(code, titre, OK, f"{len(noms)} cellule(s) à la sortie filtrée")
    return Verdict(code, titre, AVERTISSEMENT,
                   f"{filtrees} cellule(s) filtrée(s) sur {len(noms)} ; sortie libre : {', '.join(libres)}", remede)


#: SPK-198 · docs/DAT.md §79.3 : les binaires des analyses de sécurité, et leurs minuteurs.
OUTILS_ANALYSE = ("clamscan", "freshclam", "chkrootkit", "debsums")
MINUTEURS_ANALYSE = ("spark-analyse-rapide.timer", "spark-analyse-complete.timer")
SIGNATURES_ANALYSE = ("/var/lib/clamav/daily.cld", "/var/lib/clamav/daily.cvd")
SIGNATURES_PERIMEES_S = 3 * 86400
_REMEDE_AMORCE = ("Rejouer l'amorce (`sudo /opt/spark-amorce.sh`), qui installe les outils et active "
                  "`clamav-freshclam` (docs/DAT.md §79.3, docs/PROD_MIGRATIONS.md OP-64).")


def outils_d_analyse(hote: Hote) -> Verdict:
    """Contrôle SEC-ANALYSE-OUTILS : ClamAV, freshclam, chkrootkit et debsums sont installés.

    @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3 (ce que le préflight vérifie)

    Un AVERTISSEMENT, pas un échec : une mise à jour de sparkd seule ne pose
    pas les paquets (seul le rejeu de l'amorce le fait, OP-64), et un échec
    ferait refuser la mise à jour elle-même. L'analyse, elle, rend alors un
    rapport en échec qui nomme l'outil absent.
    """
    absents = [binaire for binaire in OUTILS_ANALYSE if not hote.presence(binaire)]
    titre = "Les outils d'analyse de sécurité sont installés"
    if not absents:
        return Verdict("SEC-ANALYSE-OUTILS", titre, OK, ", ".join(OUTILS_ANALYSE))
    return Verdict("SEC-ANALYSE-OUTILS", titre, AVERTISSEMENT,
                   f"absents : {', '.join(absents)}", _REMEDE_AMORCE)


def minuteurs_d_analyse(hote: Hote) -> Verdict:
    """Contrôle SEC-ANALYSE-MINUTEURS : les deux minuteurs d'analyse sont actifs.

    @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3, §79.4
    """
    titre = "Les analyses de sécurité sont planifiées"
    brut = hote.executer(["systemctl", "show", *MINUTEURS_ANALYSE, "-p", "Id", "-p", "ActiveState"])
    if brut is None:
        return Verdict("SEC-ANALYSE-MINUTEURS", titre, INCONNU, "systemctl illisible")
    actifs = set()
    for bloc in brut.split("\n\n"):
        champs = dict(l.split("=", 1) for l in bloc.splitlines() if "=" in l)
        if champs.get("ActiveState") == "active":
            actifs.add(champs.get("Id"))
    inactifs = [m for m in MINUTEURS_ANALYSE if m not in actifs]
    if not inactifs:
        return Verdict("SEC-ANALYSE-MINUTEURS", titre, OK, ", ".join(MINUTEURS_ANALYSE) + " actifs")
    return Verdict("SEC-ANALYSE-MINUTEURS", titre, AVERTISSEMENT,
                   f"inactifs : {', '.join(inactifs)}",
                   "Réinstaller sparkd (`python -m sparkd.install`), qui pose et active les deux minuteurs "
                   "(docs/DAT.md §79.4, docs/PROD_MIGRATIONS.md OP-64).")


def signatures_d_analyse(hote: Hote, maintenant: float | None = None) -> Verdict:
    """Contrôle SEC-ANALYSE-SIGNATURES : les signatures de ClamAV ont moins de 3 jours.

    @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3, §79.12 (le seuil confirmé)

    L'âge se lit sur `daily.cld` ou `daily.cvd`, que `freshclam` réécrit à chaque
    mise à jour. Sans ClamAV, ce contrôle n'a rien à mesurer : SEC-ANALYSE-OUTILS
    le dit déjà, et « pas mesuré » n'est pas « mesuré fautif » (§31.2).
    """
    titre = "Les signatures de l'antivirus sont à jour"
    if not hote.presence("clamscan"):
        return Verdict("SEC-ANALYSE-SIGNATURES", titre, INCONNU, "ClamAV absent")
    dates = []
    for chemin in SIGNATURES_ANALYSE:
        brut = hote.executer(["stat", "-c", "%Y", chemin])
        if brut and brut.strip().isdigit():
            dates.append(int(brut.strip()))
    if not dates:
        return Verdict("SEC-ANALYSE-SIGNATURES", titre, AVERTISSEMENT,
                       "aucune base de signatures (daily.cld, daily.cvd)", _REMEDE_AMORCE)
    age = (time.time() if maintenant is None else maintenant) - max(dates)
    jours = f"{age / 86400:.1f} jour(s)"
    if age <= SIGNATURES_PERIMEES_S:
        return Verdict("SEC-ANALYSE-SIGNATURES", titre, OK, f"mises à jour il y a {jours}")
    return Verdict("SEC-ANALYSE-SIGNATURES", titre, AVERTISSEMENT,
                   f"mises à jour il y a {jours}, au-delà de 3 jours",
                   "Lire `journalctl -u clamav-freshclam` : la Forge joint-elle database.clamav.net ? "
                   "`sudo systemctl restart clamav-freshclam` relance la mise à jour (docs/DAT.md §79.3).")


#: SPK-204 · docs/DAT.md §80.8 : la détection d'intrusions. Les règles de Suricata ont moins de 3 jours (le minuteur les met à jour chaque nuit).
SERVICES_IDS = ("suricata.service", "crowdsec.service")
REGLES_PERIMEES_S = 3 * 86400
_REMEDE_AMORCE_IDS = ("Rejouer l'amorce (`sudo /opt/spark-amorce.sh`), qui installe Suricata et CrowdSec sans leurs recommandations "
                      "(docs/DAT.md §80.8, docs/PROD_MIGRATIONS.md OP-66).")


def outils_ids(hote: Hote) -> Verdict:
    """Contrôle SEC-IDS-OUTILS : Suricata, `suricata-update`, `cscli` et le videur de CrowdSec sont installés.

    @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8

    Un AVERTISSEMENT, pas un échec, pour la raison de SEC-ANALYSE-OUTILS : une mise à jour de sparkd seule ne pose pas les paquets (seul le
    rejeu de l'amorce le fait), et un échec ferait refuser la mise à jour elle-même. Le videur est contrôlé ici comme PAQUET posé ; il n'est
    pas exigé actif (§80.14, décision 4).
    """
    titre = "Les outils de détection d'intrusions sont installés"
    absents = [binaire for binaire in ids.BINAIRES if not hote.presence(binaire)]
    if not absents:
        return Verdict("SEC-IDS-OUTILS", titre, OK, ", ".join(ids.BINAIRES))
    return Verdict("SEC-IDS-OUTILS", titre, AVERTISSEMENT, f"absents : {', '.join(absents)}", _REMEDE_AMORCE_IDS)


def services_ids(hote: Hote) -> Verdict:
    """Contrôle SEC-IDS-SERVICES : Suricata et l'agent CrowdSec sont actifs. Le videur ne l'est PAS exigé (§80.14, décision 4).

    @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8, §80.14
    """
    titre = "Suricata et l'agent CrowdSec tournent"
    if not (hote.presence("suricata") and hote.presence("cscli")):
        return Verdict("SEC-IDS-SERVICES", titre, INCONNU, "Suricata ou CrowdSec non installé")
    brut = hote.executer(["systemctl", "show", *SERVICES_IDS, "-p", "Id", "-p", "ActiveState"])
    if brut is None:
        return Verdict("SEC-IDS-SERVICES", titre, INCONNU, "systemctl illisible")
    etats: dict[str, str] = {}
    for bloc in brut.split("\n\n"):
        champs = dict(l.split("=", 1) for l in bloc.splitlines() if "=" in l)
        if champs.get("Id"):
            etats[champs["Id"]] = champs.get("ActiveState", "inconnu")
    inactifs = [f"{identifiant.removesuffix('.service')} ({etats.get(identifiant, 'illisible')})"
                for identifiant in SERVICES_IDS if etats.get(identifiant) != "active"]
    if not inactifs:
        return Verdict("SEC-IDS-SERVICES", titre, OK, "suricata et crowdsec actifs")
    return Verdict("SEC-IDS-SERVICES", titre, AVERTISSEMENT, f"inactifs : {', '.join(inactifs)}",
                   "Lire `journalctl -u suricata` et `journalctl -u crowdsec`, puis réinstaller sparkd (`python -m sparkd.install`), qui "
                   "aligne les deux services (docs/DAT.md §80.8, docs/PROD_MIGRATIONS.md OP-66).")


def regles_ids(hote: Hote, maintenant: float | None = None) -> Verdict:
    """Contrôle SEC-IDS-REGLES : les règles de Suricata ont moins de 3 jours.

    @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8, §80.13 (M2 : sans `suricata.rules`, le service ne démarre pas)

    L'âge se lit sur `suricata.rules`, que `suricata-update` réécrit à chaque passage du minuteur. Sans Suricata, rien à mesurer.
    """
    titre = "Les règles de détection sont à jour"
    if not hote.presence("suricata"):
        return Verdict("SEC-IDS-REGLES", titre, INCONNU, "Suricata absent")
    brut = hote.executer(["stat", "-c", "%Y", "/" + ids.REGLES])
    if not (brut and brut.strip().isdigit()):
        return Verdict("SEC-IDS-REGLES", titre, AVERTISSEMENT, f"aucun fichier de règles (/{ids.REGLES})",
                       "Lancer `sudo suricata-update`, ou réinstaller sparkd : Suricata ne démarre pas sans règles (docs/DAT.md §80.13, M2).")
    age = (time.time() if maintenant is None else maintenant) - int(brut.strip())
    jours = f"{age / 86400:.1f} jour(s)"
    if age <= REGLES_PERIMEES_S:
        return Verdict("SEC-IDS-REGLES", titre, OK, f"mises à jour il y a {jours}")
    return Verdict("SEC-IDS-REGLES", titre, AVERTISSEMENT, f"mises à jour il y a {jours}, au-delà de 3 jours",
                   "Lire `journalctl -u spark-ids-maj` : la Forge joint-elle rules.emergingthreats.net ? "
                   "`sudo systemctl start spark-ids-maj` relance la mise à jour (docs/DAT.md §80.8).")


def partage_ids(hote: Hote) -> Verdict:
    """Contrôle SEC-IDS-PARTAGE : la Forge n'est PAS enrôlée auprès du service central de CrowdSec (aucun contact sans opt-in).

    @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.2 point 2, §80.13 (M5 : le paquet enrôle la machine à l'installation), §80.14
          (décisions 3 et 6 : le produit ne désenrôle pas une Forge déjà enrôlée, il la DIT) · CLAUDE.md §11

    Les identifiants ne sont jamais recopiés dans le relevé : seule leur présence compte.
    """
    titre = "Aucun contact avec le service central de CrowdSec"
    if not hote.presence("cscli"):
        return Verdict("SEC-IDS-PARTAGE", titre, INCONNU, "CrowdSec absent")
    identifiants = hote.lire("/etc/crowdsec/online_api_credentials.yaml")
    if identifiants is None:
        return Verdict("SEC-IDS-PARTAGE", titre, INCONNU, "identifiants en ligne illisibles")
    if not identifiants.strip():
        return Verdict("SEC-IDS-PARTAGE", titre, OK, "Forge non enrôlée : aucun contact avec le service central")
    locale = hote.lire("/etc/crowdsec/config.yaml.local") or ""
    if "sharing: false" in locale:
        return Verdict("SEC-IDS-PARTAGE", titre, AVERTISSEMENT, "Forge déjà enrôlée auprès du service central ; partage coupé",
                       "Elle a été enrôlée par une installation antérieure ; le produit ne la désenrôle pas (`cscli capi` le ferait). "
                       "Le partage est coupé par `config.yaml.local` (docs/DAT.md §80.14, décision 6).")
    return Verdict("SEC-IDS-PARTAGE", titre, AVERTISSEMENT, "Forge enrôlée auprès du service central : PARTAGE ACTIF",
                   "Les adresses des attaquants et le scénario déclenché partent au service central. Réinstaller sparkd "
                   "(`python -m sparkd.install`) pose `config.yaml.local`, qui coupe le partage (docs/DAT.md §80.13, M5).")


def _x11_effectif(hote: Hote) -> bool | None:
    """Ce que `sshd` applique VRAIMENT, fragments et préséance compris.

    Rend `None` quand `sshd -T` n'a pas répondu — hôte sans `sshd`, binaire
    absent du chemin, ou appel sans les droits — pour que l'appelant retombe sur
    la lecture du fichier plutôt que de conclure sur un silence.
    """
    rendu = hote.executer(["sshd", "-T"])
    if rendu is None:
        return None
    valeur: bool | None = None
    for ligne in rendu.splitlines():
        mots = ligne.strip().split()
        if len(mots) >= 2 and mots[0].lower() == "x11forwarding":
            valeur = mots[1].lower() == "yes"
    return valeur


def _x11_du_fichier(hote: Hote) -> bool | None:
    """Repli : le seul `/etc/ssh/sshd_config`, sans ses fragments.

    La DERNIÈRE valeur lue fait foi alors que `sshd` retient la première. C'est
    délibérément plus SÉVÈRE : en repli on signale un fichier ambigu au lieu de
    le déclarer sain.
    """
    brut = hote.lire("/etc/ssh/sshd_config")
    if brut is None:
        return None
    actif = False
    for ligne in brut.splitlines():
        mots = ligne.strip().split()
        if len(mots) >= 2 and mots[0].lower() == "x11forwarding":
            actif = mots[1].lower() == "yes"
    return actif


def x11_sans_usage(hote: Hote) -> Verdict:
    """`X11Forwarding` est ouvert sans que le produit s'en serve (§48.2).

    @spec docs/BACKLOG.md#SPK-55, docs/BACKLOG.md#SPK-72 · docs/DAT.md §48.2

    AVERTISSEMENT et non échec, et le motif est écrit : ce n'est pas une faille
    ouverte, c'est une surface qui ne sert à rien. Refuser l'installation d'une
    Forge pour cela serait disproportionné, et un préflight qui échoue pour un
    détail apprend à passer outre ses échecs.

    **Le contrôle lit la configuration EFFECTIVE** (SPK-72, corrigé le
    2026-09-01). Il lisait `/etc/ssh/sshd_config` seul et signalait donc `yes`
    sur une Forge où `sshd -T` répond `no` : l'installation écrit sa règle dans
    `/etc/ssh/sshd_config.d/90-spark.conf`, tandis que le fichier principal garde
    le `X11Forwarding yes` de la distribution. Le contrôle ignorait précisément
    le fichier que l'installateur pose, et ne pouvait JAMAIS passer au vert sur
    une Forge correctement installée. Le coût d'un faux positif n'est pas son
    verdict : c'est qu'un préflight qui ment sur un contrôle apprend à passer
    outre les treize autres.
    """
    actif = _x11_effectif(hote)
    source = "sshd -T"
    if actif is None:
        actif = _x11_du_fichier(hote)
        source = "/etc/ssh/sshd_config, repli — sshd -T muet"
    if actif is None:
        return Verdict("SSH-X11", "X11Forwarding inutile est désactivé", INCONNU,
                       "ni sshd -T ni sshd_config n’ont répondu", "")
    if actif:
        return Verdict("SSH-X11", "X11Forwarding inutile est désactivé", AVERTISSEMENT,
                       f"X11Forwarding yes ({source}) — le produit n’ouvre "
                       "jamais de fenêtre", REMEDE_X11)
    return Verdict("SSH-X11", "X11Forwarding inutile est désactivé", OK,
                   f"désactivé ({source})")


#: SPK-119 · §46.8 : les deux comptes par usage de la Forge. Ce sont aussi les valeurs par défaut
#: des arguments nommés de `scripts/comptes-forge.sh` — une preuve échoue si les deux divergent.
COMPTE_REBOND = "spark-rebond"
COMPTE_SECOURS = "spark-secours"

#: Ce que `sshd -T -C user=<compte>,…` doit rendre pour chaque compte (§46.8). Une valeur par mot, en
#: minuscules comme `sshd -T` les écrit. Le fragment de `scripts/comptes-forge.sh` dit EXACTEMENT ceci :
#: une preuve les confronte, parce que deux descriptions du même compte finiraient par diverger.
ATTENDU_REBOND = {
    "authenticationmethods": "publickey",
    "permitopen": "*:22",
    "allowtcpforwarding": "local",
    "allowstreamlocalforwarding": "no",
    "permittty": "no",
    "x11forwarding": "no",
    "allowagentforwarding": "no",
    "permittunnel": "no",
    "forcecommand": "/usr/sbin/nologin",
}
#: Le secours ne porte AUCUN `permitopen` — `sshd -T` rend alors `any` — et garde le TCP local : fermer
#: l'un ou l'autre ferme aussi sa socket (mesuré le 2026-11-28, §46.8).
ATTENDU_SECOURS = {
    "authenticationmethods": "publickey",
    "permitopen": "any",
    "allowtcpforwarding": "local",
    "allowstreamlocalforwarding": "local",
    "permittty": "no",
    "x11forwarding": "no",
    "allowagentforwarding": "no",
    "permittunnel": "no",
    "forcecommand": "/usr/sbin/nologin",
}

REMEDE_COMPTES = ("Poser le fragment que rend `scripts/comptes-forge.sh` dans "
                  "/etc/ssh/sshd_config.d/91-spark-comptes.conf, puis `sshd -t && systemctl "
                  "reload ssh` (docs/PROD_MIGRATIONS.md OP-10)")


def _comptes_existants(hote: Hote, noms: tuple[str, ...]) -> set[str] | None:
    """Ceux de `noms` qui sont dans `/etc/passwd`, ou `None` si le fichier est illisible.

    Le nom est comparé en ENTIER (`spark-rebond-2` n'est pas `spark-rebond`).
    """
    brut = hote.lire("/etc/passwd")
    if brut is None:
        return None
    presents = {ligne.split(":", 1)[0] for ligne in brut.splitlines() if ":" in ligne}
    return {n for n in noms if n in presents}


def _sshd_du_compte(hote: Hote, compte: str) -> dict[str, str] | None:
    """La configuration EFFECTIVE d'un compte : `sshd -T -C user=…`, un mot → sa valeur.

    Le `-C` est indispensable (mesuré le 2026-11-28) : sans lui `sshd -T` n'évalue aucun `Match` et
    rend la configuration générale pour tous. `None` quand `sshd -T` n'a pas répondu.
    """
    rendu = hote.executer(["sshd", "-T", "-C", f"user={compte},host=localhost,addr=127.0.0.1"])
    if rendu is None:
        return None
    mots: dict[str, list[str]] = {}
    for ligne in rendu.splitlines():
        morceaux = ligne.strip().split(None, 1)
        if len(morceaux) == 2:
            mots.setdefault(morceaux[0].lower(), []).append(morceaux[1].strip())
    return {mot: " ".join(valeurs) for mot, valeurs in mots.items()}


def comptes_par_usage(hote: Hote) -> Verdict:
    """Les comptes de rebond et de secours portent la configuration de leur usage (§46.8).

    @spec docs/BACKLOG.md#SPK-119 · docs/DAT.md §46.8, §46.7.2, §64.3 point 9

    Lit la configuration EFFECTIVE — `sshd -T -C user=<compte>`, fragments et préséance compris —,
    jamais le fichier : c'est ce que `sshd` applique qui protège, et un `Match` écrit n'est pas un
    `Match` appliqué (SPK-72). Un compte ABSENT n'est pas un échec : tant que le lot 7 n'est pas
    déployé, les Forges n'ont pas ces comptes ; SPK-120 rendra leur absence bloquante.

    ÉCHEC quand un compte existant a dérivé, **y compris quand il est trop fermé** : un secours sans
    sa socket ne joint plus `sparkd` le jour où il faut. INCONNU quand on n'a pas pu mesurer (§31.2).
    """
    code, titre = "SSH-COMPTES", "Les comptes par usage portent la configuration de leur usage"
    attendus = {COMPTE_REBOND: ATTENDU_REBOND, COMPTE_SECOURS: ATTENDU_SECOURS}
    presents = _comptes_existants(hote, tuple(attendus))
    if presents is None:
        return Verdict(code, titre, INCONNU, "/etc/passwd illisible : les comptes n'ont pas pu être listés", "")
    if not presents:
        return Verdict(code, titre, OK,
                       f"aucun compte par usage ({COMPTE_REBOND}, {COMPTE_SECOURS}) : le modèle du "
                       "§64.3 point 9 n'est pas posé")
    releve, ecarts, muets = [], [], []
    for compte, attendu in attendus.items():
        if compte not in presents:
            releve.append(f"{compte} : absent")
            continue
        effectif = _sshd_du_compte(hote, compte)
        if effectif is None:
            muets.append(compte)
            continue
        ecart = [f"{compte} : {mot} : attendu {valeur}, effectif {effectif.get(mot, 'absent')}"
                 for mot, valeur in attendu.items() if effectif.get(mot) != valeur]
        if ecart:
            ecarts.extend(ecart)
        else:
            releve.append(f"{compte} : conforme")
    if ecarts:
        return Verdict(code, titre, ECHEC, " ; ".join(ecarts), REMEDE_COMPTES)
    if muets:
        return Verdict(code, titre, INCONNU,
                       f"sshd -T -C n'a pas répondu pour {', '.join(muets)} : configuration non mesurée", "")
    return Verdict(code, titre, OK, " ; ".join(releve))


def sparkd_survit_au_redemarrage(hote: Hote) -> Verdict:
    """§31.4 — le manque relevé le 2026-08-19.

    `is-active` ne suffit pas : un `sparkd` lancé à la main depuis une session
    `ssh` est « actif » et disparaît pourtant au premier redémarrage. Les Sparks
    continueraient de tourner sans que rien ne les administre, et la panne ne se
    découvrirait qu'à la première opération.
    """
    active = hote.executer(["systemctl", "is-active", "sparkd"])
    enabled = hote.executer(["systemctl", "is-enabled", "sparkd"])
    if enabled == "enabled" and active == "active":
        return Verdict("RUN-SPARKD", "sparkd survit à un redémarrage", OK,
                       "unité systemd active et activée au démarrage")
    if enabled == "enabled":
        return Verdict("RUN-SPARKD", "sparkd survit à un redémarrage", ECHEC,
                       f"unité activée au démarrage mais état « {active or 'inconnu'} »",
                       "systemctl start sparkd")
    return Verdict("RUN-SPARKD", "sparkd survit à un redémarrage", ECHEC,
                   f"aucune unité activée (is-enabled : {enabled or 'absent'}, "
                   f"is-active : {active or 'absent'})",
                   "Poser l'unité systemd : scripts/install-serveur.sh")


#: Ce qui FAIT TENIR la delegation (docs/DAT.md §32.4 ter). Nomme ici pour que
#: le remede du preflight designe le vrai mecanisme, et non l'ecriture directe
#: qu'un `daemon-reload` defait aussitot.
UNITE_DELEGATION = "spark-delegation.service"

REMEDE_DELEGATION = (f"systemctl enable --now {UNITE_DELEGATION} — l'ecriture "
                     "directe dans cgroup.subtree_control est defaite au premier "
                     "daemon-reload (mesure).")


def tranche_des_sparks(hote: Hote) -> Verdict:
    """docs/DAT.md §32.4, §32.4 ter — sinon la reservation redevient proportionnelle.

    Le piege est qu'une tranche absente ne casse RIEN de visible : les Sparks
    demarrent, tournent, et leur reservation cesse simplement d'etre absolue.
    C'est pourquoi elle se controle plutot que de se constater a l'usage.

    Le controle regarde DEUX choses, et il le faut : les controleurs presents
    maintenant, et ce qui les y maintiendra. MESURE le 2026-09-01 — des
    controleurs ecrits a la main disparaissent au premier `daemon-reload`. Une
    tranche verte sur le seul relevé du fichier serait donc verte a l'instant du
    controle et fausse une minute plus tard, ce qui est pire que rouge.
    """
    etat = hote.executer(["systemctl", "is-enabled", "spark.slice"])
    delegation = hote.executer(["systemctl", "is-enabled", UNITE_DELEGATION])
    controleurs = hote.lire("/sys/fs/cgroup/spark.slice/cgroup.subtree_control")
    if controleurs is None:
        return Verdict("RUN-SLICE", "Tranche parente des Sparks", ECHEC,
                       "/sys/fs/cgroup/spark.slice absente",
                       "Poser les unites : python -m sparkd.install")
    manquants = [c for c in ("cpu", "cpuset", "memory") if c not in controleurs.split()]
    if manquants:
        return Verdict("RUN-SLICE", "Tranche parente des Sparks", ECHEC,
                       f"controleurs delegues : {controleurs.strip()!r} — "
                       f"manque {' '.join(manquants)}",
                       "Les limites ne s'appliquent pas dans la tranche. "
                       + REMEDE_DELEGATION)
    if etat not in ("enabled", "static", "enabled-runtime"):
        return Verdict("RUN-SLICE", "Tranche parente des Sparks", ECHEC,
                       f"presente mais is-enabled = {etat or 'absent'}",
                       "Creee a la main, elle disparait au redemarrage et la "
                       "reservation redevient proportionnelle en silence.")
    if delegation not in ("enabled", "static", "enabled-runtime"):
        return Verdict("RUN-SLICE", "Tranche parente des Sparks", ECHEC,
                       f"controleurs {controleurs.strip()}, mais "
                       f"{UNITE_DELEGATION} est {delegation or 'absente'} : "
                       "rien ne les maintiendra",
                       REMEDE_DELEGATION)
    return Verdict("RUN-SLICE", "Tranche parente des Sparks", OK,
                   f"presente, controleurs {controleurs.strip()}, {etat}, "
                   f"delegation {delegation}")


def registre_sans_fantome(hote: Hote) -> Verdict:
    """Aucune ligne du registre ne déclare une cellule qui n'existe pas.

    @spec docs/BACKLOG.md#SPK-36 · docs/CONTINGENCE.md §4 (l'entrée fantôme),
          §4.2 (ce qu'elle coûte), §4.4 (ce que ce contrôle dit et ne dit pas) ·
          docs/DAT.md §32.2 (le poids suit la somme des réservations) ·
          §48.2 (le préflight relève, il ne répare pas)

    **Le défaut est SILENCIEUX, et c'est ce qui le rend durable.** Une ligne
    fantôme consomme de l'allocation réelle — l'admission compte ce que le
    registre déclare — et fait donc peser la tranche parente plus lourd qu'elle
    ne devrait. MESURÉ sur la Forge de validation : une réservation fantôme de
    1,0 CPU sur 4 faisait passer le poids de **43 à 180**, quatre fois trop.

    L'écart joue en faveur des Sparks vivants, qui obtiennent PLUS que ce qu'ils
    ont acheté. Personne ne s'en plaint, donc personne ne le voit : la Forge est
    restée mal pondérée deux jours en rendant « 0 bloquant ».

    Ce contrôle RELÈVE. Le geste reste au responsable, parce que supprimer une
    ligne détruit une déclaration d'intention, et que la bonne réponse est
    parfois de RECONSTRUIRE la cellule plutôt que d'effacer la ligne.
    """
    declarees = hote.declarations()
    # §31.2 : registre illisible, on ne SAIT PAS. Conclure ici ferait signaler
    # comme fantômes tous les Sparks d'une Forge dont on n'a pas pu lire l'état.
    if declarees is None:
        return Verdict("REG-FANTOME", "Aucune cellule déclarée n’est absente",
                       INCONNU, "registre illisible", "")

    brut = hote.executer(["incus", "list", "--format", "csv", "-c", "n"])
    if brut is None:
        return Verdict("REG-FANTOME", "Aucune cellule déclarée n’est absente",
                       INCONNU, "Incus injoignable", "")

    vivantes = {ligne.strip() for ligne in brut.splitlines() if ligne.strip()}
    fantomes = [s for s in declarees if s["incus_name"] not in vivantes]
    if not fantomes:
        return Verdict("REG-FANTOME", "Aucune cellule déclarée n’est absente", OK,
                       f"{len(declarees)} cellule(s) déclarée(s), toutes présentes")

    # Le CHIFFRE, pas seulement le nom : sans lui on ne sait pas s'il faut agir
    # aujourd'hui ou la semaine prochaine (§4.4).
    cpu = sum(float(s["cpu_reservation"] or 0) for s in fantomes)
    memoire = sum(int(s["memory_reservation_bytes"] or 0) for s in fantomes)
    noms = ", ".join(sorted(s["name"] for s in fantomes))
    return Verdict(
        "REG-FANTOME", "Aucune cellule déclarée n’est absente", ECHEC,
        f"{len(fantomes)} ligne(s) déclarent une cellule absente : {noms} — "
        f"{cpu:g} CPU et {memoire} octets comptés pour rien",
        "Supprimer le Spark par le produit — une instance déjà absente vaut "
        "suppression réussie (SPK-52) — OU le reconstruire si sa ligne doit "
        "vivre. L'allocation et le poids de la tranche suivent d'eux-mêmes. "
        "Sauvegarder le registre d'abord (docs/CONTINGENCE.md §2.3).")


CONTROLES: tuple[Callable[[Hote], Verdict], ...] = (
    incus_assez_recent,
    paquets_coherents,
    pool_de_stockage,
    # SPK-169 · §70.1 : le pool tient-il le miroir qu'il promet ?
    miroir_du_pool,
    raid_logiciel,
    compression_active,
    arc_plafonne,
    bridge_prive,
    plage_dhcp_disjointe,
    caddy_administrable,
    caddy_porte_par_son_api,
    caddy_sert_le_registre,
    surface_reseau,
    remontee_vers_la_forge,
    isolation_des_sparks,
    # SPK-193 · §78.11 : la sortie, filtrée cellule par cellule.
    sortie_des_sparks,
    x11_sans_usage,
    # SPK-119 · §46.8 : un compte par usage, et ce que `sshd` en applique vraiment.
    comptes_par_usage,
    sparkd_survit_au_redemarrage,
    tranche_des_sparks,
    registre_sans_fantome,
    # SPK-198 · §79.3 : les analyses de sécurité de la Forge.
    outils_d_analyse,
    minuteurs_d_analyse,
    signatures_d_analyse,
    # SPK-204 · §80.8 : la détection d'intrusions de la Forge.
    outils_ids,
    services_ids,
    regles_ids,
    partage_ids,
)


def verifier(hote: Hote | None = None) -> list[Verdict]:
    """Exécute toute la série. N'écrit rien (§31.3)."""
    hote = hote or hote_local()
    return [controle(hote) for controle in CONTROLES]


def rendu_texte(verdicts: list[Verdict]) -> str:
    symboles = {OK: "  ok  ", ECHEC: "ECHEC ", INCONNU: "  ?   ",
                AVERTISSEMENT: " note "}
    lignes = []
    for v in verdicts:
        lignes.append(f"[{symboles[v.etat]}] {v.code:<16} {v.titre}")
        lignes.append(f"                          relevé : {v.releve}")
        if v.etat != OK and v.remede:
            lignes.append(f"                          remède : {v.remede}")
    bloquants = [v for v in verdicts if v.bloquant]
    lignes.append("")
    lignes.append(
        f"{len(verdicts)} contrôles — {len(bloquants)} bloquant(s), "
        f"{sum(1 for v in verdicts if v.etat == AVERTISSEMENT)} signalé(s), "
        f"{sum(1 for v in verdicts if v.etat == INCONNU)} non mesuré(s)."
    )
    return "\n".join(lignes)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    verdicts = verifier()
    if "--json" in argv:
        print(json.dumps([v.__dict__ for v in verdicts], ensure_ascii=False, indent=2))
    else:
        print(rendu_texte(verdicts))
    return 1 if any(v.bloquant for v in verdicts) else 0


if __name__ == "__main__":
    raise SystemExit(main())
