"""La file de la sauvegarde externe : qui est demandé, quand, et ce qui se passe après un échec.

@spec docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.7 (sauvegarder d'office : les déclencheurs ; une génération à la fois, la plus
      ancienne demande d'abord ; la reprise à 5 min, 15 min, 1 h puis toutes les 6 h, remise à zéro au succès ; la file est au
      registre : un redémarrage de `sparkd` reprend) · docs/SCHEMA.md §8 bis (`backup_job`) · docs/DAT.md §67.9 (aucun message sur
      un échec isolé : c'est la destination qui bascule, pas une génération)

**Le temps est au registre.** Le calme de 10 minutes après un instantané, le délai d'une reprise : ce sont des `not_before` en base,
pas la mémoire d'un fil. Un redémarrage de `sparkd` retrouve tout, et ce qui était EN COURS — le processus est mort, l'export n'a
pas abouti — repart de zéro (les parts ne se reprennent pas : l'export n'existe pas sur le disque de `sparkd`, §67.7).

Ce module décide ; `sauvegarde_generation.executer` fait. Il se prouve sans S3 ni Incus, l'exécuteur scripté.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from . import audit, cible_sauvegarde as cible, sauvegarde_generation as gen

#: Le calme : une génération est planifiée après 10 minutes SANS nouvel instantané — plusieurs instantanés voisins partagent un
#: export (§67.7). Une constante écrite par la décision, pas un réglage (§67.13).
CALME = timedelta(minutes=10)
#: Une Forge occupée (une génération est déjà en cours) revoit le travail dans peu de temps : il ne s'est rien passé d'anormal.
RETARD_OCCUPEE = timedelta(seconds=30)
#: Les reprises : 5 min, 15 min, 1 h, puis toutes les 6 h (§67.7). Remise à zéro au succès — une nouvelle génération repart à 0.
REPRISES = (timedelta(minutes=5), timedelta(minutes=15), timedelta(hours=1))
REPRISE_LONGUE = timedelta(hours=6)


class FileError(RuntimeError):
    """`409` — le geste n'a pas d'objet : rien n'est en attente, ou c'est déjà en cours."""


def _maintenant() -> datetime:
    return datetime.now(timezone.utc)


def _iso(quand: datetime) -> str:
    return quand.strftime("%Y-%m-%dT%H:%M:%SZ")


def delai_de_reprise(tentative: int) -> timedelta:
    """Le délai avant la tentative suivante, après `tentative` échecs (1 = le premier échec)."""
    return REPRISES[tentative - 1] if 1 <= tentative <= len(REPRISES) else REPRISE_LONGUE


def _destination_saine(connection: sqlite3.Connection) -> bool:
    """Saine, ou dégradée dont la clé est confirmée : voir `cible.peut_sauvegarder`."""
    return cible.peut_sauvegarder(connection)


def _ouvert(connection: sqlite3.Connection, spark_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM backup_job WHERE spark_id = ? AND kind = 'generation' AND state IN ('en_attente', 'en_cours')",
        (spark_id,)).fetchone()


# --- demander --------------------------------------------------------------------------------------------------------------------


def demander(connection: sqlite3.Connection, spark_id: str, acteur: str | None, *, calme: bool = False,
             maintenant: datetime | None = None) -> dict:
    """Pose — ou avance — la demande de génération d'un Spark.

    `calme=False` (« Sauvegarder maintenant », la finalisation) : elle passe outre le calme, et avance une demande déjà posée.
    `calme=True` (un instantané vient d'être créé) : le calme REPART — dix minutes depuis le dernier instantané —, sauf si la
    demande attend déjà une reprise après un échec : un instantané de plus ne la fait pas repartir plus tôt.

    Au plus une demande ouverte par Spark (la base le tient) : plusieurs instantanés voisins partagent un export.
    """
    spark = connection.execute("SELECT id, name FROM spark WHERE id = ?", (spark_id,)).fetchone()
    if spark is None:
        raise gen.GenerationError(f"Le Spark « {spark_id} » est introuvable : il n'y a rien à sauvegarder.")
    if not _destination_saine(connection):
        etat = connection.execute("SELECT state FROM backup_target WHERE id = 1").fetchone()["state"]
        raise gen.GenerationError(
            f"La destination de sauvegarde n'est pas saine (état : {etat}) : aucune génération ne part tant qu'elle ne l'est pas.")
    quand = maintenant or _maintenant()
    echeance = _iso(quand + (CALME if calme else timedelta(0)))
    ouvert = _ouvert(connection, spark_id)
    if ouvert is not None:
        if ouvert["state"] == "en_cours":
            return {"generation": ouvert["generation_id"], "etat": "en_cours"}
        if calme:
            nouveau = ouvert["not_before"] if ouvert["last_error"] else echeance
        else:
            nouveau = min(ouvert["not_before"], echeance)
        connection.execute("UPDATE backup_job SET not_before = ? WHERE id = ?", (nouveau, ouvert["id"]))
        connection.execute("UPDATE backup_generation SET next_attempt_at = ? WHERE id = ?", (nouveau, ouvert["generation_id"]))
        return {"generation": ouvert["generation_id"], "etat": "planifiee"}
    ident = gen.creer_generation(connection, spark_id, spark["name"], acteur, _iso(quand), echeance)
    connection.execute(
        "INSERT INTO backup_job (kind, spark_id, generation_id, state, not_before, requested_by, requested_at) "
        "VALUES ('generation', ?, ?, 'en_attente', ?, ?, ?)", (spark_id, ident, echeance, acteur, _iso(quand)))
    return {"generation": ident, "etat": "planifiee"}


def apres_instantane(connection: sqlite3.Connection, spark_id: str, *, maintenant: datetime | None = None) -> dict | None:
    """Un instantané vient d'être créé : une génération sera planifiée après 10 minutes de calme (§67.7 a).

    `None` quand la destination n'est pas saine : `à finaliser`, `dégradée`, `désactivée` et `non configurée` ne reçoivent rien.
    """
    if not _destination_saine(connection):
        return None
    return demander(connection, spark_id, "sauvegarde", calme=True, maintenant=maintenant)


def apres_finalisation(connection: sqlite3.Connection, *, maintenant: datetime | None = None) -> list[dict]:
    """La destination vient de devenir saine : tout Spark portant un instantané qu'aucune génération ne couvre est demandé (§67.7 b).

    Un Spark SANS instantané n'est pas sauvegardé d'office — rien à retenir au sens de la demande ; un Spark dont tout est déjà
    couvert non plus. La demande n'attend pas de calme : rien ne vient de se passer.
    """
    demandes = []
    for spark in connection.execute("SELECT id, name FROM spark ORDER BY name").fetchall():
        c = gen.couverture(connection, spark["id"])
        if c["snapshots"] and c["status"] != "a_jour":
            r = demander(connection, spark["id"], "sauvegarde", calme=False, maintenant=maintenant)
            demandes.append({"spark": spark["name"], **r})
    return demandes


def reessayer_maintenant(connection: sqlite3.Connection, spark_id: str, acteur: str | None, *,
                         maintenant: datetime | None = None) -> dict:
    """« Réessayer maintenant » : avance le prochain essai d'une demande en attente (un échec n'attend plus son délai)."""
    ouvert = _ouvert(connection, spark_id)
    if ouvert is None:
        raise FileError("Il n'y a rien à réessayer : aucune sauvegarde de ce Spark n'est en attente.")
    if ouvert["state"] == "en_cours":
        raise FileError("Une sauvegarde de ce Spark est déjà en cours.")
    quand = _iso(maintenant or _maintenant())
    connection.execute("UPDATE backup_job SET not_before = ? WHERE id = ?", (quand, ouvert["id"]))
    connection.execute("UPDATE backup_generation SET next_attempt_at = ? WHERE id = ?", (quand, ouvert["generation_id"]))
    audit.record(connection, acteur, "backup.run", "ok",
                 f"Une nouvelle tentative de la sauvegarde {ouvert['generation_id']} est demandée maintenant.",
                 target_type="spark", target_id=spark_id, payload={"generation": ouvert["generation_id"]})
    return {"generation": ouvert["generation_id"], "etat": "planifiee"}


# --- servir ------------------------------------------------------------------------------------------------------------------------


def reprendre_apres_redemarrage(connection: sqlite3.Connection, *, maintenant: datetime | None = None) -> int:
    """`sparkd` repart : ce qui était EN COURS n'a pas abouti — le processus est mort. On le remet en file, et la génération
    repart de zéro : les parts ne se reprennent pas, l'export n'existe pas sur le disque de `sparkd` (§67.7)."""
    quand = _iso(maintenant or _maintenant())
    reprises = connection.execute("SELECT id, generation_id FROM backup_job WHERE state = 'en_cours'").fetchall()
    for travail in reprises:
        connection.execute("UPDATE backup_job SET state = 'en_attente', not_before = ? WHERE id = ?", (quand, travail["id"]))
        connection.execute("UPDATE backup_generation SET state = 'planifiee', step = NULL, next_attempt_at = ? "
                           "WHERE id = ? AND state = 'en_cours'", (quand, travail["generation_id"]))
    return len(reprises)


def un_pas(connection: sqlite3.Connection, incus, cle_forge: "bytes | Callable[[], bytes]", *,
           maintenant: datetime | None = None, **coutures: Any) -> dict | None:
    """Sert la plus ancienne demande échue, UNE à la fois (§67.7). Rend son résultat, ou `None` s'il n'y avait rien à faire.

    Un échec n'est jamais définitif ici : la demande repart après son délai de reprise, sur la MÊME génération — son nombre
    d'essais continue, et le délai suit (5 min, 15 min, 1 h, puis 6 h). Une génération faute de place attend sans compter un échec.
    """
    quand = maintenant or _maintenant()
    travail = connection.execute(
        "SELECT * FROM backup_job WHERE kind = 'generation' AND state = 'en_attente' AND not_before <= ? "
        "ORDER BY requested_at, id LIMIT 1", (_iso(quand),)).fetchone()
    if travail is None:
        return None
    connection.execute("UPDATE backup_job SET state = 'en_cours' WHERE id = ?", (travail["id"],))
    ident = travail["generation_id"]
    g = connection.execute("SELECT state FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    if g is not None and g["state"] == "echouee":      # une reprise : la génération repart, ses essais continuent
        connection.execute("UPDATE backup_generation SET state = 'planifiee', step = NULL, next_attempt_at = NULL WHERE id = ?", (ident,))
    try:
        resultat = gen.executer(connection, incus, cle_forge,
                                ident, **({"maintenant": (lambda: quand)} if maintenant else {}), **coutures)
    except Exception as erreur:  # noqa: BLE001 — une génération disparue, une exécution impossible : le travail échoue, il ne se perd pas
        connection.execute("UPDATE backup_job SET state = 'echoue', last_error = ? WHERE id = ?", (str(erreur)[:300], travail["id"]))
        return {"etat": "echouee", "id": ident, "cause": "interne", "message": str(erreur)}

    if resultat is None:                                # une génération est déjà en cours sur la Forge
        connection.execute("UPDATE backup_job SET state = 'en_attente', not_before = ? WHERE id = ?",
                           (_iso(quand + RETARD_OCCUPEE), travail["id"]))
        return None
    if resultat["etat"] == "validee":
        connection.execute("UPDATE backup_job SET state = 'termine', last_error = NULL WHERE id = ?", (travail["id"],))
        # Une génération qui aboutit rétablit une destination dégradée PAR SES ENVOIS, sans attendre la sonde (§67.9).
        cible.guerir_apres_generation(connection, maintenant=quand)
        # La génération a figé SA liste d'instantanés : un instantané pris PENDANT l'export ne la couvre pas. La suite est demandée.
        if travail["spark_id"] and gen.couverture(connection, travail["spark_id"])["late_snapshots"]:
            demander(connection, travail["spark_id"], "sauvegarde", calme=True, maintenant=quand)
        return resultat
    if resultat["etat"] == "planifiee":                 # faute d'espace : on attend, sans compter un échec
        echeance = connection.execute("SELECT next_attempt_at FROM backup_generation WHERE id = ?", (ident,)).fetchone()["next_attempt_at"]
        connection.execute("UPDATE backup_job SET state = 'en_attente', not_before = ?, last_error = NULL WHERE id = ?",
                           (echeance or _iso(quand + gen.ATTENTE_ESPACE), travail["id"]))
        return resultat
    # Trois échecs d'ENVOI consécutifs, tous Sparks confondus, font basculer la destination (§67.9) — pas l'échec d'un seul Spark.
    cible.basculer_apres_echecs_de_generation(connection, maintenant=quand)
    essais = connection.execute("SELECT attempts FROM backup_generation WHERE id = ?", (ident,)).fetchone()["attempts"]
    prochaine = _iso(quand + delai_de_reprise(essais))
    connection.execute("UPDATE backup_generation SET next_attempt_at = ? WHERE id = ?", (prochaine, ident))
    connection.execute("UPDATE backup_job SET state = 'en_attente', not_before = ?, last_error = ? WHERE id = ?",
                       (prochaine, resultat.get("cause"), travail["id"]))
    return resultat
