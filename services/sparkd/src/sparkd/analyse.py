"""L'analyse de sécurité de la Forge : debsums, chkrootkit et ClamAV, et son rapport.

@spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.4 (l'analyseur, son verrou, ce
      que ClamAV parcourt et ce qu'il exclut, l'attribution d'un chemin à sa
      cible), §79.5 (les trois catégories, la liste fermée des faux positifs et
      leurs preuves), §79.6 (le rapport, ses bornes, sa rotation, l'analyse en
      cours), §79.12 (les seuils confirmés par le responsable)

Ce module tourne en `root`, lancé par `spark-analyse@<instance>.service` (§79.4),
JAMAIS par sparkd : sparkd est durci et ne lit pas `/home`. Il lit tout et
n'écrit que sous `/var/lib/spark-analyse`. Il ne déplace, ne modifie et ne
supprime aucun fichier analysé : la quarantaine est un geste de l'exploitant
(§79.8), par un autre chemin.

Toutes les commandes et lectures passent par `Systeme`, pour s'éprouver sans
machine sur des sorties réelles relevées sur `spark-010` et `spark-experiment`.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

#: Les types d'analyse (§79.4). L'instance d'unité peut y ajouter `-console`.
TYPES = ("rapide", "complete")
DECLENCHEMENTS = ("minuteur", "console")

#: L'état de l'analyseur, seule écriture de l'unité (`ReadWritePaths=`).
RACINE = Path("/var/lib/spark-analyse")

#: §79.12, confirmés par le responsable le 2026-12-01.
RAPPORTS_GARDES = 30
CONSTATS_MAX = 500
CLAMAV_DELAI_S = 11 * 3600          # l'unité coupe à 12 h (`TimeoutStartSec`)
OUTIL_DELAI_S = 3600                # debsums et chkrootkit : quelques minutes mesurées

#: §79.4 : ce que ClamAV ne parcourt pas. `/var/lib/incus-lxcfs` est un système
#: de fichiers virtuel (FUSE) qui imite `/proc` pour les cellules, relevé sur
#: `spark-experiment` le 2026-12-01.
EXCLUSIONS_CLAMAV = ("/proc", "/sys", "/dev", "/run", "/var/lib/clamav",
                     "/var/lib/incus-lxcfs", str(RACINE))

#: Le disque d'une cellule, vu de la Forge : `containers/<nom>` est le point de
#: montage ZFS, `rootfs` le système de fichiers de la cellule (relevé le
#: 2026-12-01).
CONTENEURS_RACINE = Path("/var/lib/incus/storage-pools")
_CHEMIN_CELLULE = re.compile(
    r"^/var/lib/incus/storage-pools/[^/]+/containers/(?P<nom>[^/]+)(?:/rootfs(?P<chemin>/.*)?)?$")

#: §79.5, entrée 1 : la liste est FERMÉE, jamais déduite d'un motif.
BINAIRES_RUST = ("basename", "date", "dirname", "echo", "env")
PAQUET_RUST = "rust-coreutils"

#: `Checking `basename'... INFECTED` — un accent grave, puis une apostrophe.
_INFECTED = re.compile(r"^Checking [`'](?P<nom>[^`']+)'\.\.\. INFECTED$")
_PROC_STACK = re.compile(r"^/proc/(?P<pid>\d+)/stack$")
_SNIFFER = re.compile(r"PACKET SNIFFER\((?P<chemin>/[^\[\]]+)\[(?P<pid>\d+)\]\)")
_DEPUIS_PAQUET = re.compile(r"^(?P<chemin>/.+) \[From Debian package: (?P<paquet>[^\]]+)\]$")
_CLAMAV_TROUVE = re.compile(r"^(?P<chemin>/.+): (?P<signature>\S+) FOUND$")
_CLAMAV_ERREUR = re.compile(r"^(?P<chemin>/.+): (?P<motif>.+) ERROR$")
_DEBSUMS_STDERR = re.compile(
    r"^debsums: (?P<etat>changed|missing) file (?P<chemin>/.+) \(from (?P<paquet>\S+) package\)$")
#: `ClamAV 1.5.4/28198/Tue Dec  1 06:26:42 2026`
_CLAMAV_VERSION = re.compile(r"^ClamAV (?P<moteur>[^/\s]+)/(?P<base>\d+)/(?P<date>.+)$")

#: Les signatures de ClamAV qui disent « non analysé », pas « détecté » (§79.5).
_LIMITES_CLAMAV = "Heuristics.Limits.Exceeded"


class AnalyseRefusee(ValueError):
    """Une instance d'unité hors liste : rien ne tourne, rien n'est écrit."""


@dataclass
class Systeme:
    """Ce que l'analyse lit de la machine. Remplacé par des doublons dans les preuves."""

    #: (code, sortie, erreur), ou `None` si la commande n'a pas pu être lancée.
    executer: Callable[[list[str], int], tuple[int, str, str] | None]
    #: `readlink -f` : le fichier réel, ou `None`.
    resoudre: Callable[[str], str | None]
    #: L'exécutable d'un processus, ou `None` s'il a disparu.
    exe_de: Callable[[int], str | None]
    #: Les cellules montées : nom -> point de montage ; et les arrêtées.
    cellules: Callable[[], tuple[dict[str, str], list[str]]]
    #: Les métadonnées d'un fichier détecté, ou `None` s'il n'est plus là.
    decrire: Callable[[str], dict | None]
    maintenant: Callable[[], datetime] = field(
        default=lambda: datetime.now(timezone.utc))


def instance(nom: str) -> tuple[str, str]:
    """`complete-console` -> (`complete`, `console`) ; refuse toute autre forme (§79.4)."""
    type_, _, suffixe = nom.partition("-")
    if type_ not in TYPES or suffixe not in ("", "console"):
        raise AnalyseRefusee(f"instance inconnue : {nom!r}")
    return type_, ("console" if suffixe else "minuteur")


def cible_de(chemin: str) -> tuple[str, str]:
    """La cible d'un chemin de l'hôte, et le chemin tel qu'on le montre (§79.4).

    Un fichier d'une cellule se montre relatif à elle : `/home/…`, et non
    `/var/lib/incus/…/rootfs/home/…`.
    """
    trouve = _CHEMIN_CELLULE.match(chemin)
    if not trouve:
        return "forge", chemin
    return f"spark:{trouve['nom']}", trouve["chemin"] or "/"


# ---------------------------------------------------------------------------
# Les preuves de la liste fermée (§79.5)
# ---------------------------------------------------------------------------

def paquet_de(systeme: Systeme, chemin: str) -> str | None:
    """Le paquet qui possède `chemin`, d'après `dpkg -S` ; `/usr` fusionné compris."""
    for candidat in (chemin, chemin[4:] if chemin.startswith("/usr/") else None):
        if not candidat:
            continue
        vu = systeme.executer(["dpkg", "-S", candidat], 60)
        if vu is None or vu[0] != 0:
            continue
        for ligne in vu[1].splitlines():
            avant, sep, apres = ligne.partition(": ")
            if sep and apres.strip() == candidat and not avant.startswith("diversion"):
                return avant.split(",")[0].strip()
    return None


def paquet_conforme(systeme: Systeme, paquet: str) -> bool:
    """`dpkg --verify` ne trouve aucun écart hors conffile.

    Un conffile se modifie, c'est son rôle (§79.5, §79.12 point 4) ; tout autre
    écart — somme différente, fichier absent, fichier invérifiable (`?`) — fait
    tomber la preuve.
    """
    vu = systeme.executer(["dpkg", "--verify", paquet], 300)
    if vu is None:
        return False
    for ligne in vu[1].splitlines():
        if ligne.strip() and " c /" not in ligne:
            return False
    return True


def _preuve_paquet(systeme: Systeme, chemin: str, attendu: str | None = None) -> str | None:
    """« `chemin` (paquet), conforme », ou `None` si la preuve tombe."""
    paquet = paquet_de(systeme, chemin)
    if paquet is None or (attendu is not None and paquet != attendu):
        return None
    if not paquet_conforme(systeme, paquet):
        return None
    return f"{chemin} appartient à {paquet}, conforme à dpkg --verify"


# ---------------------------------------------------------------------------
# Les outils, et le classement de leurs constats
# ---------------------------------------------------------------------------

def _constat(outil: str, hote: str | None, motif: str, **plus) -> dict:
    cible, chemin = cible_de(hote) if hote else ("forge", None)
    return {"outil": outil, "cible": cible, "chemin": chemin, "motif": motif, **plus}


def classer_chkrootkit(sortie: str, systeme: Systeme) -> dict[str, list[dict]]:
    """Range chaque ligne de `chkrootkit -q` en détection ou en constat reconnu (§79.5).

    En mode `-q`, chkrootkit n'écrit que ce qui le suspecte. Une ligne
    `WARNING: …` ouvre un bloc dont les lignes suivantes sont les constats ; un
    bloc sans ligne est lui-même un constat. Toute ligne que la liste fermée ne
    reconnaît pas, avec sa preuve, est une détection.
    """
    detections: list[dict] = []
    reconnus: list[dict] = []
    entete: str | None = None
    lignes_du_bloc = 0

    def detection(ligne: str, motif: str, chemin: str | None = None) -> None:
        detections.append(_constat("chkrootkit", chemin, motif, ligne=ligne))

    def reconnu(ligne: str, preuve: str, chemin: str | None = None) -> None:
        reconnus.append(_constat("chkrootkit", chemin, "faux positif connu",
                                 ligne=ligne, preuve=preuve))

    def fermer_bloc() -> None:
        if entete is not None and lignes_du_bloc == 0:
            detection(entete, "avertissement de chkrootkit")

    for brute in sortie.splitlines():
        ligne = brute.strip()
        if not ligne:
            continue
        infecte = _INFECTED.match(ligne)
        if infecte:
            fermer_bloc()
            entete, lignes_du_bloc = None, 0
            nom = infecte["nom"]
            if nom in BINAIRES_RUST:
                reel = systeme.resoudre(f"/usr/bin/{nom}")
                preuve = reel and _preuve_paquet(systeme, reel, PAQUET_RUST)
                if preuve:
                    reconnu(ligne, f"/usr/bin/{nom} -> {preuve}", f"/usr/bin/{nom}")
                    continue
                detection(ligne, f"/usr/bin/{nom} n'est pas un binaire conforme de {PAQUET_RUST}",
                          f"/usr/bin/{nom}")
                continue
            detection(ligne, "binaire signalé infecté", f"/usr/bin/{nom}")
            continue
        if ligne.startswith("WARNING:"):
            fermer_bloc()
            entete, lignes_du_bloc = ligne, 0
            continue
        lignes_du_bloc += 1
        bloc = entete or ""
        if "BPFDoor" in bloc and (pile := _PROC_STACK.match(ligne)):
            exe = systeme.exe_de(int(pile["pid"]))
            if exe is None:
                detection(ligne, "processus disparu avant vérification")
                continue
            preuve = _preuve_paquet(systeme, exe)
            if preuve:
                reconnu(ligne, preuve, exe)
            else:
                detection(ligne, f"{exe} n'appartient pas à un paquet conforme", exe)
            continue
        if "ifpromisc" in bloc and (renifle := _SNIFFER.search(ligne)):
            chemin = renifle["chemin"]
            preuve = (chemin.rsplit("/", 1)[-1] == "systemd-networkd"
                      and _preuve_paquet(systeme, chemin, "systemd"))
            if preuve:
                reconnu(ligne, preuve, chemin)
            else:
                detection(ligne, "interface en écoute brute", chemin)
            continue
        if (paquet := _DEPUIS_PAQUET.match(ligne)):
            chemin = paquet["chemin"]
            if paquet_de(systeme, chemin) == paquet["paquet"].strip():
                reconnu(ligne, f"{chemin} appartient à {paquet['paquet'].strip()} (dpkg -S)",
                        chemin)
            else:
                detection(ligne, "fichier caché attribué à un paquet qui ne le possède pas",
                          chemin)
            continue
        chemin = ligne if ligne.startswith("/") else None
        detection(ligne, bloc or "sortie de chkrootkit non reconnue", chemin)
    fermer_bloc()
    return {"detections": detections, "reconnus": reconnus}


def classer_debsums(modifies: tuple[int, str, str] | None,
                    conffiles: tuple[int, str, str] | None) -> dict[str, list[dict]]:
    """`debsums -c` : un fichier de paquet modifié est une détection ; `-ce` : information.

    `-c` écrit les fichiers modifiés sur sa sortie, un par ligne, et les
    fichiers absents sur sa sortie d'erreur (« missing file … (from P
    package) »). Un fichier absent est une information : `dpkg` exclut souvent
    des fichiers de documentation, et rien n'a été remplacé (§79.5).
    """
    detections: list[dict] = []
    informations: list[dict] = []
    if modifies is not None:
        for ligne in modifies[1].splitlines():
            if ligne.startswith("/"):
                detections.append(_constat("debsums", ligne.strip(),
                                           "fichier de paquet modifié"))
        for ligne in modifies[2].splitlines():
            vu = _DEBSUMS_STDERR.match(ligne.strip())
            if not vu:
                continue
            if vu["etat"] == "changed":
                detections.append(_constat("debsums", vu["chemin"], "fichier de paquet modifié",
                                           paquet=vu["paquet"]))
            else:
                informations.append(_constat("debsums", vu["chemin"], "fichier de paquet absent",
                                             paquet=vu["paquet"]))
    if conffiles is not None:
        for ligne in conffiles[1].splitlines():
            if ligne.startswith("/"):
                informations.append(_constat("debsums", ligne.strip(),
                                             "fichier de configuration modifié"))
    # Un même chemin, rapporté sur les deux sorties, ne compte qu'une fois.
    vus: set[str] = set()
    uniques = []
    for constat in detections:
        if constat["chemin"] not in vus:
            vus.add(constat["chemin"])
            uniques.append(constat)
    return {"detections": uniques, "informations": informations}


def classer_clamav(sortie: str, systeme: Systeme) -> dict[str, list[dict]]:
    """Les lignes `FOUND` sont des détections ; les limites et les erreurs, des informations."""
    detections: list[dict] = []
    informations: list[dict] = []
    for brute in sortie.splitlines():
        ligne = brute.rstrip("\n")
        trouve = _CLAMAV_TROUVE.match(ligne)
        if trouve:
            signature = trouve["signature"]
            if signature.startswith(_LIMITES_CLAMAV):
                informations.append(_constat("clamav", trouve["chemin"],
                                             "non analysé : au-delà des plafonds",
                                             signature=signature))
                continue
            description = systeme.decrire(trouve["chemin"])
            detections.append(_constat("clamav", trouve["chemin"], "signature reconnue",
                                       signature=signature, chemin_hote=trouve["chemin"],
                                       fichier=description, quarantaine=None))
            continue
        erreur = _CLAMAV_ERREUR.match(ligne)
        if erreur:
            informations.append(_constat("clamav", erreur["chemin"],
                                         f"non analysé : {erreur['motif']}"))
    return {"detections": detections, "informations": informations}


def _resume_clamav(sortie: str) -> dict | None:
    """Le bilan de `clamscan` ; `None` sans bilan, ce qui veut dire qu'il n'a pas fini."""
    if "----------- SCAN SUMMARY -----------" not in sortie:
        return None
    bilan: dict[str, str] = {}
    for ligne in sortie.split("----------- SCAN SUMMARY -----------", 1)[1].splitlines():
        cle, sep, valeur = ligne.partition(":")
        if sep:
            bilan[cle.strip()] = valeur.strip()
    def entier(cle: str) -> int | None:
        try:
            return int(bilan.get(cle, ""))
        except ValueError:
            return None
    return {"fichiers": entier("Scanned files"), "infectes": entier("Infected files"),
            "repertoires": entier("Scanned directories"), "duree": bilan.get("Time")}


def version_clamav(sortie: str | None) -> dict:
    """`clamscan --version` : moteur, numéro de la base, date des signatures."""
    trouve = _CLAMAV_VERSION.match((sortie or "").strip())
    if not trouve:
        return {"moteur": None, "signatures": None, "signatures_date": None}
    date = None
    try:
        lue = datetime.strptime(" ".join(trouve["date"].split()), "%a %b %d %H:%M:%S %Y")
        date = lue.astimezone().astimezone(timezone.utc).isoformat(timespec="seconds")
    except ValueError:
        pass
    return {"moteur": trouve["moteur"], "signatures": int(trouve["base"]),
            "signatures_date": date}


# ---------------------------------------------------------------------------
# L'analyse
# ---------------------------------------------------------------------------

def _borner(constats: list[dict]) -> tuple[list[dict], int]:
    return constats[:CONSTATS_MAX], len(constats)


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds")


def identifiant(debut: datetime, type_: str) -> str:
    return f"{debut.astimezone(timezone.utc):%Y%m%dT%H%M%SZ}-{type_}"


def _numeroter(detections: list[dict]) -> None:
    """Un `id` stable dans le rapport : la quarantaine le cite (§79.8)."""
    for rang, constat in enumerate(detections, start=1):
        constat["id"] = f"d{rang}"


def analyser(type_: str, declenchement: str, systeme: Systeme,
             phase: Callable[[str], None] = lambda _p: None,
             sautees: list[dict] | None = None) -> dict:
    """Joue les outils du type demandé et rend le rapport (§79.6). N'écrit rien."""
    debut = systeme.maintenant()
    detections: list[dict] = []
    reconnus: list[dict] = []
    informations: list[dict] = []
    erreurs: list[str] = []
    outils: dict[str, dict] = {}
    perimetre: dict = {"forge": True, "sparks_analyses": None, "sparks_non_analyses": None}
    environnement_outils = {"TMPDIR": str(RACINE / "tmp")}

    phase("debsums")
    modifies = systeme.executer(["debsums", "-c"], OUTIL_DELAI_S)
    conffiles = systeme.executer(["debsums", "-ce"], OUTIL_DELAI_S)
    if modifies is None or conffiles is None:
        erreurs.append("debsums n'a pas pu être lancé")
    else:
        classe = classer_debsums(modifies, conffiles)
        detections += classe["detections"]
        informations += classe["informations"]
    outils["debsums"] = {"lance": modifies is not None}

    phase("chkrootkit")
    vu = systeme.executer(["chkrootkit", "-q"], OUTIL_DELAI_S)
    if vu is None:
        erreurs.append("chkrootkit n'a pas pu être lancé")
    else:
        classe = classer_chkrootkit(vu[1], systeme)
        detections += classe["detections"]
        reconnus += classe["reconnus"]
        # Sa sortie d'erreur porte le bruit de ses `find` et `ps` : elle se
        # garde comme information, et ne se classe pas en détection.
        for ligne in vu[2].splitlines()[:20]:
            if ligne.strip():
                informations.append(_constat("chkrootkit", None, "sortie d'erreur",
                                             ligne=ligne.strip()))
    version = systeme.executer(["chkrootkit", "-V"], 60)
    outils["chkrootkit"] = {"lance": vu is not None,
                           "version": (version[1] + version[2]).strip() if version else None}

    if type_ == "complete":
        phase("clamav")
        montees, arretees = systeme.cellules()
        perimetre["sparks_analyses"] = sorted(montees)
        perimetre["sparks_non_analyses"] = [
            {"nom": nom, "motif": "arrêté, non analysé"} for nom in sorted(arretees)]
        version = systeme.executer(["clamscan", "--version"], 60)
        outils["clamav"] = version_clamav(version[1] if version else None)
        commande = ["clamscan", "-r", "-i", "--cross-fs=yes", "--alert-exceeds-max=yes",
                    "--max-filesize=200M", "--max-scansize=400M",
                    f"--tempdir={environnement_outils['TMPDIR']}"]
        commande += [f"--exclude-dir=^{re.escape(chemin)}" for chemin in EXCLUSIONS_CLAMAV]
        commande.append("/")
        vu = systeme.executer(commande, CLAMAV_DELAI_S)
        bilan = _resume_clamav(vu[1]) if vu else None
        if vu is None or bilan is None:
            erreurs.append("ClamAV n'a pas terminé son analyse")
        if vu is not None:
            classe = classer_clamav(vu[1], systeme)
            detections += classe["detections"]
            informations += classe["informations"]
        outils["clamav"]["bilan"] = bilan

    _numeroter(detections)
    detections, n_det = _borner(detections)
    reconnus, n_rec = _borner(reconnus)
    informations, n_inf = _borner(informations)
    fin = systeme.maintenant()
    statut = "echec" if erreurs else ("detection" if n_det else "propre")
    return {
        "version": 1, "id": identifiant(debut, type_), "type": type_,
        "declenchement": declenchement, "debut": _iso(debut), "fin": _iso(fin),
        "statut": statut, "outils": outils, "perimetre": perimetre,
        "detections": detections, "reconnus": reconnus, "informations": informations,
        "nombres": {"detections": n_det, "reconnus": n_rec, "informations": n_inf},
        "erreurs": erreurs, "sautees": sautees or [],
    }


# ---------------------------------------------------------------------------
# L'écriture : verrou, analyse en cours, rapport, rotation
# ---------------------------------------------------------------------------

def _ecrire_atomique(chemin: Path, contenu: dict, mode: int = 0o640) -> None:
    temporaire = chemin.with_name(f".{chemin.name}.tmp")
    temporaire.write_text(json.dumps(contenu, ensure_ascii=False, indent=1), encoding="utf-8")
    os.chmod(temporaire, mode)
    os.replace(temporaire, chemin)


def rapports(racine: Path = RACINE) -> list[Path]:
    """Les rapports, du plus récent au plus ancien."""
    dossier = racine / "rapports"
    if not dossier.is_dir():
        return []
    return sorted((p for p in dossier.glob("*.json") if not p.name.startswith(".")),
                  reverse=True)


def faire_tourner(racine: Path = RACINE, garder: int = RAPPORTS_GARDES) -> list[Path]:
    """Ne garde que les `garder` rapports les plus récents ; rend ceux retirés."""
    retires = rapports(racine)[garder:]
    for chemin in retires:
        chemin.unlink(missing_ok=True)
    return retires


def _consigner_sautee(racine: Path, sautee: dict) -> None:
    """Une analyse sautée écrit SON fichier : deux sauts simultanés ne s'écrasent pas."""
    dossier = racine / "sautees"
    dossier.mkdir(exist_ok=True, mode=0o700)
    _ecrire_atomique(dossier / f"{sautee['a']}-{os.getpid()}.json", sautee)


def _prendre_sautees(racine: Path) -> list[dict]:
    """Les sauts consignés JUSQU'ICI, retirés une fois pris (§79.4).

    Lus à la FIN du passage, pas au début : le minuteur de la nuit tombe
    justement pendant les heures d'une analyse complète. Trouvé par le banc le
    2026-12-01 : lus au début et effacés à la fin, ces sauts étaient perdus.
    Seuls les fichiers lus sont retirés : un saut consigné après la lecture
    attend le rapport suivant.
    """
    dossier = racine / "sautees"
    pris = []
    for chemin in sorted(dossier.glob("*.json")) if dossier.is_dir() else []:
        try:
            pris.append(json.loads(chemin.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
        chemin.unlink(missing_ok=True)
    return pris


def executer(nom_instance: str, systeme: Systeme, racine: Path = RACINE) -> int:
    """Le point d'entrée de l'unité : une analyse à la fois, un rapport écrit à la fin.

    Rend 0 quand un rapport est écrit, quel que soit son statut : une
    détection n'est pas une panne de l'unité. Rend 75 (`EX_TEMPFAIL`) quand
    une autre analyse tient le verrou ; la demande sautée est consignée et le
    rapport suivant la nomme (§79.4).
    """
    type_, declenchement = instance(nom_instance)
    (racine / "rapports").mkdir(parents=True, exist_ok=True, mode=0o700)
    (racine / "tmp").mkdir(exist_ok=True, mode=0o700)
    with open(racine / "verrou", "a+") as verrou:
        try:
            fcntl.flock(verrou, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            _consigner_sautee(racine, {"type": type_, "declenchement": declenchement,
                                       "a": _iso(systeme.maintenant())})
            print(f"spark-analyse : une analyse tourne déjà, {nom_instance} est sautée.",
                  file=sys.stderr)
            return 75
        debut = systeme.maintenant()
        en_cours = {"type": type_, "declenchement": declenchement, "debut": _iso(debut),
                    "phase": "debut", "pid": os.getpid()}

        def phase(nom: str) -> None:
            en_cours["phase"] = nom
            _ecrire_atomique(racine / "en-cours.json", en_cours)

        phase("debut")
        try:
            rapport = analyser(type_, declenchement, systeme, phase)
            rapport["sautees"] = _prendre_sautees(racine)[-CONSTATS_MAX:]
            _ecrire_atomique(racine / "rapports" / f"{rapport['id']}.json", rapport)
            faire_tourner(racine)
        finally:
            (racine / "en-cours.json").unlink(missing_ok=True)
    print(f"spark-analyse : {rapport['id']} {rapport['statut']} "
          f"({rapport['nombres']['detections']} détection(s)).")
    return 0


# ---------------------------------------------------------------------------
# La machine réelle
# ---------------------------------------------------------------------------

def _executer_local(commande: list[str], delai: int) -> tuple[int, str, str] | None:
    environnement = {**os.environ, "LANG": "C", "LC_ALL": "C",
                     "TMPDIR": str(RACINE / "tmp")}
    try:
        vu = subprocess.run(commande, capture_output=True, text=True, timeout=delai,
                            env=environnement, errors="replace")
    except (OSError, subprocess.SubprocessError):
        return None
    return vu.returncode, vu.stdout, vu.stderr


def _resoudre_local(chemin: str) -> str | None:
    try:
        return os.path.realpath(chemin, strict=True)
    except OSError:
        return None


def _exe_local(pid: int) -> str | None:
    try:
        exe = os.readlink(f"/proc/{pid}/exe")
    except OSError:
        return None
    return exe


def cellules_locales(racine: Path = CONTENEURS_RACINE) -> tuple[dict[str, str], list[str]]:
    """Les cellules montées (analysées) et les autres (arrêtées), sur tous les pools."""
    montees: dict[str, str] = {}
    arretees: list[str] = []
    for dossier in sorted(racine.glob("*/containers/*")):
        if not dossier.is_dir():
            continue
        if os.path.ismount(dossier):
            montees[dossier.name] = str(dossier)
        else:
            arretees.append(dossier.name)
    return montees, arretees


def _sha256(chemin: str) -> str:
    empreinte = hashlib.sha256()
    with open(chemin, "rb") as fichier:
        for bloc in iter(lambda: fichier.read(1 << 20), b""):
            empreinte.update(bloc)
    return empreinte.hexdigest()


def decrire_local(chemin: str) -> dict | None:
    """Ce que la quarantaine vérifiera avant de déplacer (§79.8)."""
    try:
        etat = os.lstat(chemin)
        return {"sha256": _sha256(chemin), "taille": etat.st_size, "uid": etat.st_uid,
                "gid": etat.st_gid, "mode": oct(etat.st_mode & 0o7777),
                "modifie": _iso(datetime.fromtimestamp(etat.st_mtime, timezone.utc))}
    except OSError:
        return None


def systeme_local() -> Systeme:
    return Systeme(executer=_executer_local, resoudre=_resoudre_local, exe_de=_exe_local,
                   cellules=cellules_locales, decrire=decrire_local)


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    if len(arguments) != 1 or arguments[0] in ("-h", "--help"):
        print("Usage : python -m sparkd.analyse <rapide|complete>[-console]\n"
              "Lancé par spark-analyse@<instance>.service (docs/DAT.md §79.4).",
              file=sys.stderr)
        return 0 if arguments[:1] in (["-h"], ["--help"]) else 2
    try:
        return executer(arguments[0], systeme_local())
    except AnalyseRefusee as erreur:
        print(f"spark-analyse : {erreur}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
