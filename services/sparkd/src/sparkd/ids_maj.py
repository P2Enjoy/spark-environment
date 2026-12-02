"""La mise à jour nocturne de la détection d'intrusions : les règles de Suricata, puis le hub de CrowdSec.

@spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (le minuteur `spark-ids-maj.timer` : `suricata-update` puis
      `cscli hub upgrade` ; un rechargement SEULEMENT si quelque chose a changé), §80.13 (M3 : Suricata recharge ses règles sans
      redémarrer, ses 46 Mio de règles se récupèrent en 23 s)

Lancé par `spark-ids-maj.service`. Un outil en panne ne prive pas l'autre de sa mise à jour, et l'échec est DIT (le code de
sortie, l'état écrit). Aucune écriture hors du fichier d'état : les outils posent eux-mêmes leurs règles.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from . import ids

ETAT = "var/lib/sparkd/ids-maj.json"
DELAI_S = 1800


class CommandeEchouee(RuntimeError):
    """Une commande de mise à jour a échoué : le texte de la cause."""


def _lancer(commande: list[str]) -> None:
    try:
        subprocess.run(commande, check=True, capture_output=True, text=True, timeout=DELAI_S)
    except (OSError, subprocess.SubprocessError) as erreur:
        sortie = getattr(erreur, "stderr", None) or str(erreur)
        raise CommandeEchouee(f"{' '.join(commande)} : {str(sortie).strip()[-300:]}") from erreur


def _lire(commande: list[str]) -> str:
    try:
        return subprocess.run(commande, capture_output=True, text=True, timeout=60).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def _empreinte(chemin: Path) -> str:
    try:
        return hashlib.sha256(chemin.read_bytes()).hexdigest()
    except OSError:
        return ""


def _maintenant() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def mettre_a_jour(lancer: Callable[[list[str]], None], lire: Callable[[list[str]], str], racine: Path, *,
                  presence: ids.Presence = ids._presence_par_defaut,
                  maintenant: Callable[[], str] = _maintenant) -> dict:
    """Met à jour les deux outils et rend l'état, qu'il écrit aussi. `ok` vaut `False` dès qu'un outil échoue."""
    etat: dict = {"date": maintenant(), "ok": True,
                  "suricata": {"change": False, "erreur": None}, "crowdsec": {"change": False, "erreur": None}}

    # --- Suricata : les règles, rechargées sans redémarrage ---------------------------------------------------------------
    if not presence("suricata-update"):
        etat["suricata"] = {"saute": "suricata-update absent", "change": False, "erreur": None}
    else:
        regles = racine / ids.REGLES
        avant = _empreinte(regles)
        try:
            lancer(["suricata-update"])
            if _empreinte(regles) != avant:
                lancer(["systemctl", "reload", ids.SERVICE_SURICATA])
                etat["suricata"]["change"] = True
        except CommandeEchouee as erreur:
            etat["suricata"]["erreur"] = str(erreur)
            etat["ok"] = False

    # --- CrowdSec : le hub (scénarios, analyseurs), rechargé s'il a bougé -------------------------------------------------
    if not presence("cscli"):
        etat["crowdsec"] = {"saute": "cscli absent", "change": False, "erreur": None}
    else:
        avant_hub = lire(["cscli", "hub", "list", "-o", "json"])
        try:
            lancer(["cscli", "hub", "update"])
            lancer(["cscli", "hub", "upgrade"])
            if lire(["cscli", "hub", "list", "-o", "json"]) != avant_hub:
                lancer(["systemctl", "reload", ids.SERVICE_CROWDSEC])
                etat["crowdsec"]["change"] = True
        except CommandeEchouee as erreur:
            etat["crowdsec"]["erreur"] = str(erreur)
            etat["ok"] = False

    chemin = racine / ETAT
    chemin.parent.mkdir(parents=True, exist_ok=True)
    temporaire = chemin.with_name(f".{chemin.name}.tmp")
    temporaire.write_text(json.dumps(etat, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporaire.chmod(0o644)
    temporaire.replace(chemin)
    return etat


def main(argv: list[str] | None = None, *, lancer: Callable = _lancer, lire: Callable = _lire,
         racine: Path = Path("/"), presence: ids.Presence = ids._presence_par_defaut) -> int:
    """Le point d'entrée de l'unité : 0 si tout va bien, 1 si un outil a échoué (l'unité l'inscrit au journal)."""
    etat = mettre_a_jour(lancer, lire, racine, presence=presence)
    for outil in ("suricata", "crowdsec"):
        if etat[outil].get("erreur"):
            print(f"sparkd.ids_maj : {outil} : {etat[outil]['erreur']}", file=sys.stderr)
    return 0 if etat["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
