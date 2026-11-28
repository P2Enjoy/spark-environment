"""La purge : la SEULE voie d'effacement d'une sauvegarde externe — une génération, ou toutes celles d'un Spark.

@spec docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (la purge : confirmation dans le flux, frappe du nom du Spark, mot de passe de garde,
      journal et notification `backup.purge`), §67.2 (le manifeste est supprimé D'ABORD : une génération sans manifeste n'existe pas),
      §67.5 (une Forge n'écrit, donc n'efface, que sous son propre préfixe) · docs/DAT.md §67.9 (`backup.purge` notifie) ·
      CLAUDE.md §9 (une opération destructive nomme sa cible, vérifie, demande une validation humaine), §10 (la règle est appliquée par le serveur)

**Deux barrières, côté serveur, jamais l'écran seul.** Le mot de passe de garde (`403`) ET la frappe du NOM du Spark (`422`), comparée
exactement : la frappe du nom est une règle de l'écran (DESIGN_SYSTEM §6.23) qu'une requête directe contournerait ; ici, elle ne le peut pas.

**Une Forge ne purge que SES générations** : le registre est interrogé par l'identifiant de cette Forge, et une génération `distante` n'est jamais
trouvée. Une génération `en_cours` n'est jamais purgée (`409`) — l'export lit un disque et tient le lien : on ne tire pas le tapis sous lui.

**L'ordre est celui du remplacement (§67.2)** : le manifeste, puis l'export, puis le registre. Une génération dont le manifeste est supprimé n'existe
plus pour le produit — le registre le dit (`supprimee`) AVANT que l'export ne soit touché, de sorte qu'une panne au milieu ne laisse jamais une
génération « validée » sans manifeste. Un export qui ne peut pas être supprimé est RAPPORTÉ (`orphelins`), pas avalé.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable
from typing import Any

from . import audit, cible_sauvegarde as cible, destination_s3 as s3
from .db import transaction


class PurgeError(RuntimeError):
    """`422` — la demande est malformée ou la frappe du nom ne correspond pas."""


class NomRefuse(PurgeError):
    """`422` — le nom frappé n'est pas celui du Spark : rien n'est supprimé."""


class Introuvable(PurgeError):
    """`404` — aucune sauvegarde de ce Spark (ou de cette génération) n'est à purger depuis cette Forge."""


class Occupee(PurgeError):
    """`409` — une génération de ce Spark est en cours : on ne purge pas sous un export qui court."""


def purger(connection: sqlite3.Connection, cle_forge: bytes, spark_id: str, generation: str | None, confirm_name: str | None,
           mot: str, acteur: str | None, *, client_factory: Callable[[s3.Reglages], Any] | None = None,
           ca_bundle: str | None = None) -> dict:
    """Purge UNE génération (`generation`) ou TOUTES les générations validées du Spark `spark_id`. Rend ce qui a disparu."""
    cible.controler_mot(connection, mot)
    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    if l["state"] not in ("saine", "degradee"):
        raise cible.EtatIncompatible(f"La destination n'est pas active (état : {l['state']}) : rien ne peut être purgé tant qu'elle ne l'est pas.")
    uid = cible.forge_uid(connection)
    if not isinstance(spark_id, str) or not spark_id:
        raise Introuvable("Aucun Spark n'est désigné : il n'y a rien à purger.")

    lignes = connection.execute(
        "SELECT * FROM backup_generation WHERE spark_id = ? AND forge_uid = ? AND origin = 'locale' ORDER BY rowid", (spark_id, uid)).fetchall()
    if not lignes:
        raise Introuvable("Aucune sauvegarde de ce Spark n'est connue de cette Forge.")
    if any(g["state"] == "en_cours" for g in lignes):
        raise Occupee("Une sauvegarde de ce Spark est en cours : elle doit finir avant qu'on puisse purger.")
    validees = [g for g in lignes if g["state"] == "validee"]
    if generation is not None:
        validees = [g for g in validees if g["id"] == generation]
    nom = (validees or lignes)[-1]["spark_name"]
    reglages = cible._reglages(l, cle_forge)
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)

    # Une génération que le S3 porte et que le registre ignore (un export sans manifeste : ce que laisse une panne entre la fin de l'export et
    # l'écriture du manifeste, §67.2) se purge en la NOMMANT. Seulement sous le préfixe de CETTE Forge, et seulement pour un Spark qu'elle connaît.
    orphelines: list[str] = []
    if generation is not None and not validees:
        orphelines = _cles_de_la_generation(client, reglages, uid, nom, spark_id, generation)
        if not orphelines:
            raise Introuvable("Aucune sauvegarde de ce Spark ne correspond : il n'y a rien à purger.")
    elif not validees:
        raise Introuvable("Aucune sauvegarde validée de ce Spark ne correspond : il n'y a rien à purger.")

    if not isinstance(confirm_name, str) or confirm_name != nom:
        raise NomRefuse(f"Le nom frappé n'est pas celui du Spark (« {nom} ») : rien n'est purgé. La comparaison est exacte.")
    if orphelines:
        return _purger_les_cles(connection, client, reglages, orphelines, spark_id, nom, generation, mot, acteur)
    purgees: list[str] = []
    orphelins: list[str] = []
    octets = 0
    for g in validees:       # la plus ancienne d'abord
        # 1. LE MANIFESTE — avant tout : sans lui, la génération n'existe plus pour le produit.
        try:
            client.delete_object(Bucket=reglages.bucket, Key=g["manifest_key"])
        except Exception as erreur:  # noqa: BLE001 — l'échec s'écrit au journal et se rend, avec ce qui était déjà purgé
            _journaliser(connection, acteur, "error", f"La purge de « {nom} » s'est arrêtée à la génération {g['id']} : {s3.caviarder(erreur, reglages)}",
                         spark_id, nom, purgees, orphelins)
            raise PurgeError(f"La purge s'est arrêtée à la génération {g['id']} : le S3 a refusé de supprimer son manifeste "
                             f"({s3.caviarder(erreur, reglages)}). {len(purgees)} génération(s) déjà purgée(s).") from erreur
        # 2. LE REGISTRE — elle n'est plus valide : on le dit AVANT de toucher à l'export.
        with transaction(connection):
            cible.exiger(connection, mot)
            connection.execute("UPDATE backup_generation SET state = 'supprimee', step = NULL WHERE id = ?", (g["id"],))
        purgees.append(g["id"])
        octets += int(g["size_encrypted"] or 0)
        # 3. L'EXPORT — s'il résiste, il est rapporté : un orphelin facturé ne se cache pas.
        try:
            client.delete_object(Bucket=reglages.bucket, Key=g["export_key"])
        except Exception:  # noqa: BLE001
            orphelins.append(g["export_key"])
    _journaliser(connection, acteur, "ok", None, spark_id, nom, purgees, orphelins, octets)
    return {"spark_id": spark_id, "spark": nom, "purged": purgees, "bytes": octets, "orphans": orphelins}


def _journaliser(connection: sqlite3.Connection, acteur: str | None, resultat: str, echec: str | None, spark_id: str, nom: str,
                 purgees: list[str], orphelins: list[str], octets: int = 0) -> None:
    message = echec or (f"Sauvegarde externe PURGÉE : {len(purgees)} génération(s) de « {nom} » ({octets} octets chiffrés) — "
                        "les points de reprise correspondants n'existent plus." + (f" {len(orphelins)} objet(s) d'export n'ont pas pu être supprimés." if orphelins else ""))
    audit.record(connection, acteur, "backup.purge", resultat, message, target_type="spark", target_id=spark_id,
                 payload={"spark": nom, "generations": purgees, "octets": octets, "orphelins": len(orphelins)})


#: Une génération est `g` + horodatage UTC compact + 6 hexadécimaux (§67.3). Tout le reste est refusé AVANT de composer un préfixe d'objet.
GENERATION = re.compile(r"^g[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$")


def _cles_de_la_generation(client, reglages: s3.Reglages, uid: str, nom: str, spark_id: str, generation: str) -> list[str]:
    """Les objets d'UNE génération sous le préfixe de CETTE Forge : le manifeste d'abord s'il existe, puis le reste. `[]` si rien."""
    if not GENERATION.match(generation):
        return []
    prefixe = f"{reglages.prefixe_forge(uid)}sparks/{nom}--{spark_id}/{generation}/"
    cles = []
    jeton = None
    while True:
        page = client.list_objects_v2(Bucket=reglages.bucket, Prefix=prefixe, **({"ContinuationToken": jeton} if jeton else {}))
        cles += [o["Key"] for o in page.get("Contents", []) if o["Key"].startswith(prefixe)]
        if not page.get("IsTruncated"):
            break
        jeton = page.get("NextContinuationToken")
    return sorted(cles, key=lambda k: (not k.endswith("manifeste.enc"), k))


def _purger_les_cles(connection: sqlite3.Connection, client, reglages: s3.Reglages, cles: list[str], spark_id: str, nom: str,
                     generation: str, mot: str, acteur: str | None) -> dict:
    """Supprime des objets que le registre ignore — le manifeste d'abord, s'il y en a un. Aucune ligne de registre à écrire : il n'en a pas."""
    octets = 0
    orphelins: list[str] = []
    for cle in cles:
        try:
            taille = client.head_object(Bucket=reglages.bucket, Key=cle)["ContentLength"]
            client.delete_object(Bucket=reglages.bucket, Key=cle)
            octets += int(taille)
        except Exception as erreur:  # noqa: BLE001
            orphelins.append(cle)
            if cle.endswith("manifeste.enc"):
                _journaliser(connection, acteur, "error", f"La purge de la génération {generation} de « {nom} » s'est arrêtée : {s3.caviarder(erreur, reglages)}",
                             spark_id, nom, [], orphelins)
                raise PurgeError(f"La purge s'est arrêtée : le S3 a refusé de supprimer le manifeste ({s3.caviarder(erreur, reglages)}).") from erreur
    with transaction(connection):
        cible.exiger(connection, mot)
    _journaliser(connection, acteur, "ok", None, spark_id, nom, [generation], orphelins, octets)
    return {"spark_id": spark_id, "spark": nom, "purged": [generation], "bytes": octets, "orphans": orphelins}
