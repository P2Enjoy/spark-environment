"""Quand le contenu déposé dans un Spark a réellement changé.

@spec docs/BACKLOG.md#SPK-211 · docs/DAT.md §43.7 bis.2 (l'empreinte du contenu
      déposé : identique, différente, aucune retenue), §43.9.3 (une empreinte est
      un HMAC, jamais un hachage nu) · docs/SCHEMA.md §10 nonies (`env_delivery`)

Le dépôt du §43.2 réécrit les deux fichiers EN ENTIER à chaque application, y
compris à l'identique : au démarrage de la cellule, le fichier volatil est
reposé tel quel (§43.5.3). La date d'un fichier ne dit donc rien d'un
changement. Ce module retient, par Spark et par fichier, l'empreinte du contenu
déposé, et n'avance `changed_at` que lorsqu'elle diffère de la précédente.

L'empreinte ne quitte pas ce module : l'API ne rend que `changed_at`.
"""
from __future__ import annotations

import hashlib
import hmac
import sqlite3
from datetime import UTC, datetime

from .environnement import FICHIER_SECRETS, FICHIER_VARIABLES

#: Les deux fichiers qu'un service lit par `env_file:` (§43.5.2), sous le nom
#: que l'API leur donne. Le fichier de confort n'en est pas : aucun conteneur ne
#: le lit par `env_file:` (§43.1).
FICHIERS = {"variables": FICHIER_VARIABLES, "secrets": FICHIER_SECRETS}

#: Séparation de domaine : l'empreinte d'un FICHIER ne doit jamais pouvoir être
#: comparée à celle d'une VALEUR (§43.9.3), qui est calculée avec la même clé.
_DOMAINE = b"spark-env-delivery\x00"


def instant() -> str:
    """L'instant d'un dépôt, à la microseconde.

    La seconde ne suffit pas : une recréation lancée juste après l'écriture crée
    son conteneur dans la même seconde, et `.Created` de Docker est à la
    nanoseconde (§43.7 bis.3).
    """
    return datetime.now(UTC).isoformat(timespec="microseconds")


def empreinte(cle: bytes, contenu: str) -> str:
    """Le HMAC-SHA-256 d'un contenu rendu, en hexadécimal (§43.9.3)."""
    return hmac.new(cle, _DOMAINE + contenu.encode("utf-8"),
                    hashlib.sha256).hexdigest()


def retenir(connection: sqlite3.Connection, cle: bytes, spark_id: str,
            contenus: dict[str, str], quand: str) -> None:
    """Retient un dépôt RÉUSSI (§43.7 bis.2).

    `contenus` est ce qui vient d'être posé, par chemin ; `quand` est l'instant
    relevé AVANT le dépôt — un conteneur créé après le dépôt a donc toujours une
    création postérieure. Ne l'appeler qu'après le succès du dépôt : un dépôt
    raté ne marque rien.

    - aucune ligne : elle est créée, `changed_at` nul — on ignore ce qui a
      précédé, et un repère posé sur une ignorance marquerait toute une Forge ;
    - empreinte identique : seul `recorded_at` avance ;
    - empreinte différente : `changed_at` devient `quand`.
    """
    for chemin in FICHIERS.values():
        if chemin not in contenus:
            continue
        trace = empreinte(cle, contenus[chemin])
        rangee = connection.execute(
            "SELECT fingerprint FROM env_delivery WHERE spark_id = ? AND path = ?",
            (spark_id, chemin)).fetchone()
        if rangee is None:
            connection.execute(
                "INSERT INTO env_delivery (spark_id, path, fingerprint, changed_at,"
                " recorded_at) VALUES (?, ?, ?, NULL, ?)",
                (spark_id, chemin, trace, quand))
        elif rangee["fingerprint"] != trace:
            connection.execute(
                "UPDATE env_delivery SET fingerprint = ?, changed_at = ?,"
                " recorded_at = ? WHERE spark_id = ? AND path = ?",
                (trace, quand, quand, spark_id, chemin))
        else:
            connection.execute(
                "UPDATE env_delivery SET recorded_at = ?"
                " WHERE spark_id = ? AND path = ?",
                (quand, spark_id, chemin))


def lire(connection: sqlite3.Connection, spark_id: str) -> dict[str, dict]:
    """Ce que la description d'un Spark rend : `{variables, secrets}`.

    Chacun porte son chemin et son `changed_at` — nul quand aucun changement n'a
    été constaté, ou quand rien n'a encore été déposé. L'empreinte n'y est pas.
    """
    vus = {rangee["path"]: rangee["changed_at"] for rangee in connection.execute(
        "SELECT path, changed_at FROM env_delivery WHERE spark_id = ?",
        (spark_id,))}
    return {nature: {"path": chemin, "changed_at": vus.get(chemin)}
            for nature, chemin in FICHIERS.items()}
