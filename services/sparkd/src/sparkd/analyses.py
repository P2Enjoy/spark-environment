"""Les analyses de sécurité de la Forge, lues par sparkd sans rien écrire.

@spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.6 (`GET /v1/forge/analyses` :
      l'analyse en cours, les rapports résumés, l'état des signatures, les
      échéances des minuteurs ; `GET /v1/forge/analyses/{id}` : le rapport
      complet, `404` hors forme ou inconnu), §79.3 (des signatures de moins de
      3 jours), §79.12 (le seuil confirmé) · docs/BACKLOG.md#SPK-200 · docs/DAT.md
      §79.8 (ce qui est en quarantaine, et l'état de quarantaine de chaque
      détection d'un rapport)

L'analyseur (`sparkd.analyse`) écrit, en `root`, dans sa propre unité ; sparkd,
durci, ne fait que lire ce qu'il a écrit. Une analyse dont le fichier « en
cours » survit sans que personne tienne le verrou est une analyse INTERROMPUE
(l'unité a été tuée, la Forge a redémarré) : on le dit, on ne la montre pas
comme en cours.

Toutes les lectures passent par `Lecteur`, pour s'éprouver sans machine.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import subprocess
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from .analyse import RACINE, version_clamav
from .quarantaine import identifiant as identifiant_quarantaine, lister as lister_quarantaine

#: Ce qu'une fiche de quarantaine montre à la console : jamais le contenu, et pas les identifiants numériques.
_CHAMPS_QUARANTAINE = ("id", "rapport", "detection", "cible", "chemin", "signature", "taille", "date", "acteur")

#: §79.3, §79.12 : au-delà, les signatures sont périmées.
SIGNATURES_PERIMEES_JOURS = 3
SIGNATURES_DOSSIER = Path("/var/lib/clamav")
MINUTEURS = ("spark-analyse-rapide.timer", "spark-analyse-complete.timer")
_IDENTIFIANT = re.compile(r"^\d{8}T\d{6}Z-(rapide|complete)$")

#: Les champs d'un rapport repris dans son résumé.
_RESUME = ("id", "type", "declenchement", "debut", "fin", "statut", "nombres", "erreurs")


@dataclass
class Lecteur:
    """Accès en lecture seule à l'état de l'analyseur et à la machine."""

    racine: Path = RACINE
    #: (code, sortie, erreur), ou `None` si la commande n'a pas pu être lancée.
    executer: Callable[[list[str]], tuple[int, str, str] | None] = field(
        default=lambda commande: _executer_local(commande))
    #: Vrai si une analyse tient le verrou.
    verrou_tenu: Callable[[Path], bool] = field(default=lambda chemin: _verrou_tenu(chemin))
    #: La date de modification d'un fichier, ou `None`.
    date_de: Callable[[Path], float | None] = field(default=lambda chemin: _date_de(chemin))
    signatures: Path = SIGNATURES_DOSSIER
    maintenant: Callable[[], datetime] = field(default=lambda: datetime.now(timezone.utc))


def _executer_local(commande: list[str]) -> tuple[int, str, str] | None:
    try:
        vu = subprocess.run(commande, capture_output=True, text=True, timeout=60,
                            env={**os.environ, "LANG": "C", "LC_ALL": "C"})
    except (OSError, subprocess.SubprocessError):
        return None
    return vu.returncode, vu.stdout, vu.stderr


def _verrou_tenu(chemin: Path) -> bool:
    """Un verrou partagé refusé veut dire qu'une analyse tient le verrou exclusif."""
    try:
        with open(chemin, "r") as fichier:
            try:
                fcntl.flock(fichier, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
            fcntl.flock(fichier, fcntl.LOCK_UN)
            return False
    except OSError:
        return False


def _date_de(chemin: Path) -> float | None:
    try:
        return chemin.stat().st_mtime
    except OSError:
        return None


def _lire_json(chemin: Path) -> dict | list | None:
    try:
        return json.loads(chemin.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _iso(horodatage: float | None) -> str | None:
    if horodatage is None:
        return None
    return datetime.fromtimestamp(horodatage, timezone.utc).isoformat(timespec="seconds")


def resume(rapport: dict) -> dict:
    return {cle: rapport.get(cle) for cle in _RESUME}


def en_cours(lecteur: Lecteur) -> dict | None:
    """L'analyse en cours, ou interrompue si son fichier survit au verrou relâché."""
    vu = _lire_json(lecteur.racine / "en-cours.json")
    if not isinstance(vu, dict):
        return None
    tenu = lecteur.verrou_tenu(lecteur.racine / "verrou")
    return {"type": vu.get("type"), "declenchement": vu.get("declenchement"),
            "debut": vu.get("debut"), "phase": vu.get("phase"),
            "etat": "en_cours" if tenu else "interrompue"}


def liste(lecteur: Lecteur) -> list[dict]:
    """Les rapports résumés, du plus récent au plus ancien ; un fichier illisible est sauté."""
    dossier = lecteur.racine / "rapports"
    if not dossier.is_dir():
        return []
    resumes = []
    for chemin in sorted(dossier.glob("*.json"), reverse=True):
        if not _IDENTIFIANT.match(chemin.stem):
            continue
        vu = _lire_json(chemin)
        if isinstance(vu, dict):
            resumes.append(resume(vu))
    return resumes


def etat_signatures(lecteur: Lecteur) -> dict:
    """La version et la date des signatures, et leur âge (§79.3).

    L'âge se lit sur `daily.cld` ou `daily.cvd`, que `freshclam` réécrit à
    chaque mise à jour. Aucune des deux : ClamAV n'a pas de signatures, et le
    dit (`perimees: true`).
    """
    vu = lecteur.executer(["clamscan", "--version"])
    version = version_clamav(vu[1] if vu and vu[0] == 0 else None)
    dates = [d for d in (lecteur.date_de(lecteur.signatures / nom)
                         for nom in ("daily.cld", "daily.cvd")) if d is not None]
    mise_a_jour = max(dates) if dates else None
    age = None
    if mise_a_jour is not None:
        age = (lecteur.maintenant().timestamp() - mise_a_jour) / 86400
    return {
        "installe": vu is not None and vu[0] == 0,
        **version,
        "mise_a_jour": _iso(mise_a_jour),
        "age_jours": None if age is None else round(age, 2),
        "perimees": age is None or age > SIGNATURES_PERIMEES_JOURS,
        "seuil_jours": SIGNATURES_PERIMEES_JOURS,
    }


def minuteurs(lecteur: Lecteur) -> list[dict]:
    """Les deux minuteurs : actifs ou non, et leur prochaine échéance."""
    vu = lecteur.executer(["systemctl", "show", *MINUTEURS, "--timestamp=unix",
                           "-p", "Id", "-p", "ActiveState", "-p", "UnitFileState",
                           "-p", "NextElapseUSecRealtime", "-p", "LastTriggerUSec"])
    trouves: dict[str, dict] = {}
    if vu is not None and vu[0] == 0:
        for bloc in vu[1].strip().split("\n\n"):
            champs = dict(l.split("=", 1) for l in bloc.splitlines() if "=" in l)
            if champs.get("Id") in MINUTEURS:
                trouves[champs["Id"]] = champs

    def date(valeur: str | None) -> str | None:
        if not valeur or not valeur.startswith("@"):
            return None
        try:
            return _iso(float(valeur[1:]))
        except ValueError:
            return None

    rendus = []
    for nom in MINUTEURS:
        champs = trouves.get(nom, {})
        rendus.append({
            "nom": nom, "type": "rapide" if "rapide" in nom else "complete",
            "actif": champs.get("ActiveState") == "active",
            "installe": champs.get("UnitFileState") not in (None, "", "not-found"),
            "prochaine": date(champs.get("NextElapseUSecRealtime")),
            "derniere": date(champs.get("LastTriggerUSec")),
        })
    return rendus


def releve(lecteur: Lecteur) -> dict:
    """`GET /v1/forge/analyses` (§79.6)."""
    rapports = liste(lecteur)
    return {
        "en_cours": en_cours(lecteur),
        "dernier": rapports[0] if rapports else None,
        "rapports": rapports,
        "signatures": etat_signatures(lecteur),
        "minuteurs": minuteurs(lecteur),
        "quarantaine": [{c: f.get(c) for c in _CHAMPS_QUARANTAINE} for f in lister_quarantaine(lecteur.racine)],
    }


def rapport(lecteur: Lecteur, identifiant: str) -> dict | None:
    """`GET /v1/forge/analyses/{id}` : le rapport complet, `None` hors forme ou inconnu."""
    if not _IDENTIFIANT.match(identifiant):
        return None
    vu = _lire_json(lecteur.racine / "rapports" / f"{identifiant}.json")
    if not isinstance(vu, dict):
        return None
    # SPK-200 · §79.8 : l'état de quarantaine d'une détection est LU, jamais gardé dans le rapport.
    en_quarantaine = {f.get("id"): f for f in lister_quarantaine(lecteur.racine)}
    for constat in vu.get("detections") or []:
        fiche = en_quarantaine.get(identifiant_quarantaine(identifiant, str(constat.get("id"))))
        constat["quarantaine"] = {c: fiche.get(c) for c in ("id", "date", "acteur")} if fiche else None
    return vu
