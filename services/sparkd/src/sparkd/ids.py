"""Détecter les intrusions : Suricata et CrowdSec posés, configurés SANS partage, tenus à jour.

@spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (les paquets, le dépôt amont à empreinte vérifiée AVANT toute
      confiance, la question `debconf` répondue AVANT l'installation, le minuteur de mise à jour), §80.3 (Suricata en
      IDS passif sur l'interface publique), §80.13 (M1 l'interface, M2 l'unité de Suricata, M4 le dépôt et sa clé,
      M5 le partage, M6 le videur), §80.14 (décisions 1 à 6) · CLAUDE.md §11 (aucun contact avec un service tiers sans
      accord du responsable)

Ce module ne sait RIEN du réseau ni d'`apt` : il rend des fichiers, vérifie une empreinte, et ordonne à `systemctl` ce
qu'il faut — par les coutures qu'on lui passe, comme `caddy_unite` et `pare_feu`. L'exécuteur d'installation (§50) et
l'installateur du paquet (`install.py`) l'appellent ; les preuves s'en servent sans machine.

**Ce que ce module NE fait PAS, et c'est voulu** (§80.14, décision 4) : il n'active pas le videur de CrowdSec. Sans liste
blanche (SPK-206), la première fausse alerte `ssh` enfermerait l'exploitant dehors (§80.5). Le paquet l'ACTIVE pourtant, et
son unité redémarre toutes les 10 s sans clé valide : on le désactive explicitement. SPK-206 l'enregistre, le configure et
le démarre avec la liste blanche.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

#: Le dépôt amont de CrowdSec, sa clé, et la suite générique : il ne publie rien pour Ubuntu 26.04 (§80.13, M4).
CROWDSEC_BASE = "https://packagecloud.io/crowdsec/crowdsec"
CROWDSEC_CLE_URL = f"{CROWDSEC_BASE}/gpgkey"
CROWDSEC_DEPOT = f"{CROWDSEC_BASE}/any"
#: L'empreinte de la clé PRIMAIRE. Relevée le 2026-12-02 par TLS sur le dépôt lui-même — ce qui prouve que c'est celle
#: qu'il sert, pas qu'elle est la bonne : le responsable la recoupe avec la documentation de CrowdSec (§80.14, décision 2).
CROWDSEC_EMPREINTE = "6A89E3C2303A901A889971D3376ED5326E93CD0C"

PAQUETS_SURICATA = ("suricata", "suricata-update")
PAQUETS_CROWDSEC = ("crowdsec", "crowdsec-firewall-bouncer-nftables")
#: Mesuré (M5) : la postinst enrôle la machine auprès de l'API centrale et active le partage des signaux, sauf si cette
#: question vaut `false`. `DISABLE_ONLINE_API`, qu'on trouve dans la documentation du conteneur, n'y est PAS lue.
DEBCONF_CAPI = "crowdsec crowdsec/capi boolean false"

#: Les binaires que la phase `dependencies` doit trouver, et ceux que le préflight nomme s'ils manquent.
BINAIRES = ("suricata", "suricata-update", "cscli", "crowdsec-firewall-bouncer")
SERVICE_SURICATA = "suricata"
SERVICE_CROWDSEC = "crowdsec"
SERVICE_VIDEUR = "crowdsec-firewall-bouncer"

#: Chemins RELATIFS à la racine (`/` sur une Forge, un dossier jetable en preuve).
REGLES = "var/lib/suricata/rules/suricata.rules"
DROPIN_SURICATA = "etc/systemd/system/suricata.service.d/spark.conf"
CONFIG_LOCALE_PATH = "etc/crowdsec/config.yaml.local"
CLE_DEPOT = "etc/apt/keyrings/crowdsec.asc"
SOURCE_DEPOT = "etc/apt/sources.list.d/crowdsec.sources"

#: La configuration locale de CrowdSec (§80.13, M5) : aucun partage, aucune liste communautaire. Posée EN PLUS de la réponse
#: `debconf`, pour qu'une Forge que le paquet aurait déjà enrôlée ne partage rien non plus — sans la désenrôler (§80.14, 6).
CONFIG_LOCALE_CROWDSEC = """\
# Posé par sparkd (SPK-204, docs/DAT.md §80.13). Ne pas éditer : réécrit à chaque installation.
#
# Aucun partage avec le service central de CrowdSec, aucune liste communautaire : c'est un opt-in, Forge par Forge
# (docs/DAT.md §80.2, point 2 ; SPK-209), et il se donne à la console, pas ici.
api:
  server:
    online_client:
      sharing: false
      pull:
        community: false
        blocklists: false
"""

_INTERFACE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,14}")


class IdsError(RuntimeError):
    """Un refus du poseur : la cause est dite, rien n'est écrit à moitié."""


@dataclass(frozen=True)
class Changements:
    """Ce que `ecrire` a modifié : l'alignement ne redémarre que ce qui a bougé."""

    suricata: bool
    crowdsec: bool


Lecteur = Callable[[list[str]], str]
Runner = Callable[[list[str]], None]
Presence = Callable[[str], bool]


def _presence_par_defaut(binaire: str) -> bool:
    import shutil
    return shutil.which(binaire) is not None


# --- l'interface publique (M1) ---------------------------------------------------------------------------------------------


def interface_publique(lire: Lecteur) -> str | None:
    """L'interface de la route par défaut, RELEVÉE : `eno1` sur Scaleway, `enp0s2` sur le banc. Jamais supposée.

    Une route illisible rend `None` : on n'invente pas une interface.
    """
    brut = lire(["ip", "-o", "route", "get", "1.1.1.1"]) or ""
    trouve = re.search(r"\bdev (\S+)", brut)
    if not trouve or not _INTERFACE.fullmatch(trouve.group(1)):
        return None
    return trouve.group(1)


# --- ce qui s'écrit --------------------------------------------------------------------------------------------------------------


def rendre_dropin_suricata(interface: str) -> str:
    """L'unité de Suricata sur l'interface publique (M2).

    Celle d'Ubuntu capture `eth0` — qui n'existe pas — et échoue. Un `ExecStart=` vide REMET À ZÉRO celui du paquet : systemd
    refuse deux `ExecStart` sur un service qui n'est pas `oneshot`. L'interface entre dans une ligne de commande d'unité : elle
    est donc validée, jamais interpolée telle quelle.
    """
    if not _INTERFACE.fullmatch(interface or ""):
        raise IdsError(f"interface réseau invalide : {interface!r}")
    return (
        "# Posé par sparkd (SPK-204, docs/DAT.md §80.13, M1 et M2). Ne pas éditer : réécrit à chaque installation.\n"
        "# Suricata en IDS PASSIF sur l'interface de la route par défaut ; il ne coupe rien lui-même (§80.3).\n"
        "[Service]\n"
        "ExecStart=\n"
        f"ExecStart=/usr/bin/suricata -D --af-packet={interface} -c /etc/suricata/suricata.yaml "
        "--pidfile /var/run/suricata/suricata.pid\n")


def source_apt_crowdsec() -> str:
    """La source `apt` du dépôt amont : suite générique `any` (M4), signée par la clé posée plus haut."""
    return "\n".join((
        "Enabled: yes", "Types: deb", f"URIs: {CROWDSEC_DEPOT}", "Suites: any", "Components: main",
        f"Signed-By: /{CLE_DEPOT}", ""))


def _ecrire_si_change(chemin: Path, contenu: str | bytes, mode: int) -> bool:
    donnees = contenu if isinstance(contenu, bytes) else contenu.encode("utf-8")
    try:
        if chemin.read_bytes() == donnees and (chemin.stat().st_mode & 0o777) == mode:
            return False
    except OSError:
        pass
    chemin.parent.mkdir(parents=True, exist_ok=True)
    temporaire = chemin.with_name(f".{chemin.name}.tmp")
    temporaire.write_bytes(donnees)
    temporaire.chmod(mode)
    temporaire.replace(chemin)
    return True


def ecrire(racine: Path, interface: str | None, *, presence: Presence = _presence_par_defaut) -> Changements:
    """Pose l'unité de Suricata et la configuration locale de CrowdSec — seulement pour ce qui est installé.

    Une mise à jour de sparkd seule ne pose pas les paquets (seul le rejeu de l'amorce le fait) : sans eux, rien n'est écrit
    et le préflight le dit. Une interface illisible n'écrit pas l'unité de Suricata.
    """
    suricata = crowdsec = False
    if presence("suricata") and interface is not None:
        suricata = _ecrire_si_change(racine / DROPIN_SURICATA, rendre_dropin_suricata(interface), 0o644)
    if presence("cscli"):
        crowdsec = _ecrire_si_change(racine / CONFIG_LOCALE_PATH, CONFIG_LOCALE_CROWDSEC, 0o644)
    return Changements(suricata, crowdsec)


# --- le dépôt amont, sa clé (M4) ------------------------------------------------------------------------------------------------


def empreinte_attendue(sortie_gpg: str) -> bool:
    """La sortie de `gpg --show-keys --with-colons` ne porte-t-elle QUE la clé primaire épinglée ?

    Les clés primaires sont les `fpr:` qui suivent un `pub:` ; celles des sous-clés (qui suivent un `sub:`) ne comptent pas.
    Le fichier de clé sert de `Signed-By` à `apt` : une seconde clé primaire glissée derrière la bonne serait elle aussi
    digne de confiance, donc le fichier ne doit en porter AUCUNE autre.
    """
    primaires: list[str] = []
    suivante: str | None = None
    for ligne in sortie_gpg.splitlines():
        if ligne.startswith(("pub:", "sub:")):
            suivante = ligne[:3]
        elif ligne.startswith("fpr:"):
            champs = ligne.split(":")
            if suivante == "pub" and len(champs) > 9:
                primaires.append(champs[9])
            suivante = None
    return primaires == [CROWDSEC_EMPREINTE]


def poser_depot_crowdsec(racine: Path, telecharger: Callable[[str], bytes],
                         empreintes: Callable[[Path], str]) -> bool:
    """Pose la clé ET la source du dépôt, la clé n'étant posée qu'APRÈS la vérification de son empreinte.

    `telecharger` reçoit l'adresse de la clé ; `empreintes` reçoit le chemin d'un fichier de clé et rend la sortie de
    `gpg --show-keys --with-colons`. La clé est lue sous un nom TEMPORAIRE : jamais sous son nom final avant le verdict,
    et jamais conservée si elle est refusée. Rend `True` si quelque chose a changé.
    """
    cle = racine / CLE_DEPOT
    try:
        contenu = telecharger(CROWDSEC_CLE_URL)
    except (OSError, TimeoutError) as erreur:
        raise IdsError("la clé du dépôt CrowdSec est injoignable") from erreur
    cle.parent.mkdir(parents=True, exist_ok=True)
    temporaire = cle.with_name(f".{cle.name}.tmp")
    temporaire.write_bytes(contenu)
    try:
        valide = empreinte_attendue(empreintes(temporaire))
    except BaseException:
        temporaire.unlink(missing_ok=True)
        raise
    if not valide:
        temporaire.unlink(missing_ok=True)
        raise IdsError("l'empreinte de la clé du dépôt CrowdSec est inattendue")
    change = not (cle.exists() and cle.read_bytes() == contenu)
    temporaire.replace(cle)
    cle.chmod(0o644)
    change |= _ecrire_si_change(racine / SOURCE_DEPOT, source_apt_crowdsec(), 0o644)
    return change


# --- l'alignement ----------------------------------------------------------------------------------------------------------------


def _actif(lire: Lecteur, service: str) -> bool:
    return (lire(["systemctl", "is-active", service]) or "").strip() == "active"


def aligner(runner: Runner, lire: Lecteur, racine: Path, changements: Changements, *,
            presence: Presence = _presence_par_defaut) -> None:
    """Met les services dans l'état voulu. Une Forge déjà alignée ne reçoit AUCUNE commande de redémarrage.

    - **Suricata** : les règles d'abord (M2 : l'unité livrée échoue sans `suricata.rules`), puis son démarrage — un
      redémarrage seulement si son unité a changé, un démarrage s'il est arrêté.
    - **CrowdSec** : son agent tourne (il détecte et décide, rien n'est appliqué) ; redémarré si sa configuration a changé.
    - **Le videur est DÉSACTIVÉ** (§80.14, décision 4), jamais activé ici.
    - Aucune commande de ce module ne parle à l'API centrale de CrowdSec.
    """
    if presence("suricata"):
        if not (racine / REGLES).exists() and presence("suricata-update"):
            runner(["suricata-update"])
        if changements.suricata:
            runner(["systemctl", "reset-failed", SERVICE_SURICATA])
            runner(["systemctl", "enable", SERVICE_SURICATA])
            runner(["systemctl", "restart", SERVICE_SURICATA])
        elif not _actif(lire, SERVICE_SURICATA):
            runner(["systemctl", "reset-failed", SERVICE_SURICATA])
            runner(["systemctl", "enable", "--now", SERVICE_SURICATA])
    if presence("cscli"):
        if changements.crowdsec:
            runner(["systemctl", "restart", SERVICE_CROWDSEC])
        elif not _actif(lire, SERVICE_CROWDSEC):
            runner(["systemctl", "enable", "--now", SERVICE_CROWDSEC])
    if presence(SERVICE_VIDEUR):
        runner(["systemctl", "disable", "--now", SERVICE_VIDEUR])
