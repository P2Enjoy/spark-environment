"""La quarantaine d'un fichier détecté par ClamAV, et sa restauration à l'identique.

@spec docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 (le périmètre : les seules
      détections de ClamAV ; on ne déplace que ce qui a été vu — même chemin,
      même empreinte ; la fiche ; la restauration qui ne crée ni n'écrase rien ;
      la cellule arrêtée refusée ; aucune suppression définitive)

Lancé en `root` par l'hôte console, en SSH (`sudo -n …/python -m
sparkd.quarantaine mettre <rapport> <détection>`), jamais par sparkd, qui est
durci. Les deux arguments sont revalidés ici : la console n'est pas la seule
porte vers la Forge.

Le déplacement traverse des systèmes de fichiers — le disque d'une cellule est
un dataset ZFS, la quarantaine vit sur la racine — : c'est une COPIE vérifiée par
son empreinte, puis la suppression de l'original, jamais un `rename`.

Sortie : une ligne JSON sur stdout ; code 0 fait, 3 refus (conflit), 4 introuvable,
2 usage.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

from .analyse import RACINE, _CHEMIN_CELLULE

RAPPORT = re.compile(r"^\d{8}T\d{6}Z-(rapide|complete)$")
DETECTION = re.compile(r"^d\d{1,4}$")
FICHE = "fiche.json"
CONTENU = "contenu"

FAIT, USAGE, REFUS, INTROUVABLE = 0, 2, 3, 4


class Refus(Exception):
    def __init__(self, code: int, motif: str, message: str):
        super().__init__(message)
        self.code, self.motif = code, motif


def identifiant(rapport: str, detection: str) -> str:
    return f"{rapport}-{detection}"


def _sha256(chemin: Path) -> str:
    empreinte = hashlib.sha256()
    with open(chemin, "rb") as fichier:
        for bloc in iter(lambda: fichier.read(1 << 20), b""):
            empreinte.update(bloc)
    return empreinte.hexdigest()


def _cellule_montee(chemin_hote: str) -> bool | None:
    """`None` hors cellule ; sinon, le disque de la cellule est-il monté (§79.4) ?"""
    trouve = _CHEMIN_CELLULE.match(chemin_hote)
    if not trouve:
        return None
    point = chemin_hote[: chemin_hote.index(f"/containers/{trouve['nom']}") + len(f"/containers/{trouve['nom']}")]
    return os.path.ismount(point)


def _lire_detection(racine: Path, rapport: str, detection: str) -> dict:
    if not RAPPORT.match(rapport) or not DETECTION.match(detection):
        raise Refus(INTROUVABLE, "introuvable", "Rapport ou détection hors forme.")
    try:
        contenu = json.loads((racine / "rapports" / f"{rapport}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refus(INTROUVABLE, "introuvable", f"Aucun rapport « {rapport} ».") from None
    constat = next((d for d in contenu.get("detections") or [] if d.get("id") == detection), None)
    if constat is None:
        raise Refus(INTROUVABLE, "introuvable", f"Aucune détection « {detection} » dans ce rapport.")
    if constat.get("outil") != "clamav" or not constat.get("chemin_hote") or not constat.get("fichier"):
        raise Refus(REFUS, "hors_perimetre",
                    "Seul un fichier détecté par ClamAV se met en quarantaine (DAT §79.8).")
    return constat


def mettre(racine: Path, rapport: str, detection: str, *, acteur: str = "console",
           maintenant: datetime | None = None) -> dict:
    """Déplace le fichier vu par l'analyse ; refuse s'il n'est plus celui-là."""
    constat = _lire_detection(racine, rapport, detection)
    qid = identifiant(rapport, detection)
    dossier = racine / "quarantaine" / qid
    if dossier.exists():
        raise Refus(REFUS, "deja", "Ce fichier est déjà en quarantaine.")
    chemin = Path(constat["chemin_hote"])
    if _cellule_montee(str(chemin)) is False:
        raise Refus(REFUS, "cellule_arretee", "La cellule est arrêtée : son disque n'est pas monté.")
    try:
        etat = os.lstat(chemin)
    except OSError:
        raise Refus(REFUS, "absent", "Le fichier n'est plus à son chemin.") from None
    if not os.path.isfile(chemin) or os.path.islink(chemin):
        raise Refus(REFUS, "change", "Le chemin ne désigne plus un fichier ordinaire.")
    if _sha256(chemin) != constat["fichier"].get("sha256"):
        raise Refus(REFUS, "change", "Le fichier a changé depuis l'analyse : rien n'est déplacé.")
    (racine / "quarantaine").mkdir(parents=True, exist_ok=True, mode=0o700)
    dossier.mkdir(mode=0o700)
    copie = dossier / CONTENU
    shutil.copyfile(chemin, copie)
    # Vérifiée AVANT d'être fermée : une fois en mode 000, seul root la relit.
    if _sha256(copie) != constat["fichier"]["sha256"]:
        shutil.rmtree(dossier)
        raise Refus(REFUS, "copie", "La copie ne correspond pas : rien n'est déplacé.")
    os.chmod(copie, 0)
    fiche = {
        "id": qid, "rapport": rapport, "detection": detection,
        "cible": constat.get("cible"), "chemin": constat.get("chemin"), "chemin_hote": str(chemin),
        "signature": constat.get("signature"), "sha256": constat["fichier"]["sha256"],
        "taille": etat.st_size, "uid": etat.st_uid, "gid": etat.st_gid, "mode": etat.st_mode & 0o7777,
        "modifie": etat.st_mtime,
        "date": (maintenant or datetime.now(timezone.utc)).isoformat(timespec="seconds"), "acteur": acteur,
    }
    (dossier / FICHE).write_text(json.dumps(fiche, ensure_ascii=False, indent=1), encoding="utf-8")
    os.unlink(chemin)
    return fiche


def restaurer(racine: Path, qid: str) -> dict:
    """Remet le fichier à son chemin, propriétaire, mode et date ; ne crée ni n'écrase rien."""
    if not re.match(r"^\d{8}T\d{6}Z-(rapide|complete)-d\d{1,4}$", qid):
        raise Refus(INTROUVABLE, "introuvable", "Identifiant de quarantaine hors forme.")
    dossier = racine / "quarantaine" / qid
    try:
        fiche = json.loads((dossier / FICHE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Refus(INTROUVABLE, "introuvable", f"Rien en quarantaine sous « {qid} ».") from None
    chemin = Path(fiche["chemin_hote"])
    if _cellule_montee(str(chemin)) is False:
        raise Refus(REFUS, "cellule_arretee",
                    "La cellule est arrêtée : écrire sous son point de montage écrirait à côté de son disque.")
    if os.path.lexists(chemin):
        raise Refus(REFUS, "occupe", "Un fichier occupe déjà ce chemin : rien n'est écrasé.")
    if not chemin.parent.is_dir():
        raise Refus(REFUS, "parent_absent", "Le dossier d'origine n'existe plus : rien n'est créé.")
    temporaire = chemin.with_name(f".{chemin.name}.restauration")
    # Rouvert en lecture pour son seul propriétaire, le temps de la copie : le dossier reste en 0700.
    os.chmod(dossier / CONTENU, 0o400)
    shutil.copyfile(dossier / CONTENU, temporaire)
    os.chown(temporaire, fiche["uid"], fiche["gid"])
    os.chmod(temporaire, fiche["mode"])
    os.utime(temporaire, (fiche["modifie"], fiche["modifie"]))
    if _sha256(temporaire) != fiche["sha256"]:
        os.unlink(temporaire)
        raise Refus(REFUS, "copie", "La copie restaurée ne correspond pas : rien n'est restauré.")
    os.replace(temporaire, chemin)
    shutil.rmtree(dossier)
    return fiche


def lister(racine: Path) -> list[dict]:
    """Les fiches en quarantaine, de la plus récente à la plus ancienne. Lu aussi par sparkd."""
    fiches = []
    for dossier in (racine / "quarantaine").glob("*") if (racine / "quarantaine").is_dir() else []:
        try:
            fiches.append(json.loads((dossier / FICHE).read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return sorted(fiches, key=lambda f: str(f.get("date")), reverse=True)


def main(argv: list[str] | None = None, racine: Path = RACINE) -> int:
    args = sys.argv[1:] if argv is None else argv
    try:
        if len(args) == 3 and args[0] == "mettre":
            vu = mettre(racine, args[1], args[2])
        elif len(args) == 2 and args[0] == "restaurer":
            vu = restaurer(racine, args[1])
        else:
            print(json.dumps({"ok": False, "motif": "usage",
                              "message": "Usage : python -m sparkd.quarantaine mettre <rapport> <détection> "
                                         "| restaurer <id>"}))
            return USAGE
    except Refus as refus:
        print(json.dumps({"ok": False, "motif": refus.motif, "message": str(refus)}, ensure_ascii=False))
        return refus.code
    print(json.dumps({"ok": True, "fiche": {k: vu[k] for k in ("id", "cible", "chemin", "signature")}},
                     ensure_ascii=False))
    return FAIT


if __name__ == "__main__":
    raise SystemExit(main())
