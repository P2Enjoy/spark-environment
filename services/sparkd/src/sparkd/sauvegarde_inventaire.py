"""L'inventaire de la destination : ce que le S3 porte, par Forge puis par Spark puis par génération — lu sans déchiffrer, mis en cache, daté.

@spec docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (l'inventaire se lit sur S3, se met en cache au registre, se rafraîchit à chaque ouverture
      et dit la date de sa dernière lecture ; les anciennes générations conservées, ce qu'elles portent seules, les octets retenus ; le bandeau
      « N Sparks sauvegardés ne sont pas sur cette Forge »), §67.3 (la disposition : `forges/<uid>/forge.json`, `sparks/<nom>--<id>/<génération>/`,
      le manifeste EN DERNIER), §67.5 (plusieurs Forges partagent un bucket et se LISENT) · docs/SCHEMA.md §8 bis (`backup_target.inventory`)

**Rien n'est déchiffré.** Les noms, les identifiants, les dates (`LastModified` du manifeste) et les tailles (celle de l'objet d'export) sont dans les
CLÉS et les métadonnées d'objets ; `forge.json` est en clair (§67.3) : de quoi reconnaître une Forge avant d'avoir la clé. Lire les manifestes de toutes
les générations à chaque ouverture serait coûteux et inutile ; ce que les générations de CETTE Forge portent (leurs instantanés) vient du registre.

**Une génération sans manifeste n'existe pas** (§67.2) : elle est listée, dite `incomplete`, et ni comptée, ni choisie comme « dernière ».

**Le cache est reconstruit à chaque lecture**, jamais mis à jour par morceaux : un inventaire est une photographie du bucket à `read_at`. Quand le S3
ne répond pas, la lecture échoue AVEC la dernière lecture datée — l'écran dit l'erreur et garde de quoi montrer.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from . import cible_sauvegarde as cible, destination_s3 as s3, sauvegarde_fiche as fiche, sauvegarde_generation as gen


class InventaireError(RuntimeError):
    """`502` — le S3 n'a pas répondu : la dernière lecture est rendue avec l'erreur."""


def _iso(quand: datetime) -> str:
    return quand.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


VIDE = {"read_at": None, "forges": [], "missing_here": 0, "totals": {"forges": 0, "sparks": 0, "generations": 0, "bytes": 0}}


def lu(connection: sqlite3.Connection) -> dict:
    """Le cache : la dernière lecture, datée, ou « jamais lue » (`read_at: null`). Aucune requête au S3."""
    ligne = connection.execute("SELECT inventory, inventory_at FROM backup_target WHERE id = 1").fetchone()
    if ligne is None or not ligne["inventory"]:
        return {**VIDE, "cached": True}
    return {**json.loads(ligne["inventory"]), "read_at": ligne["inventory_at"], "cached": True}


def _objets(client, bucket: str, prefixe: str):
    jeton = None
    while True:
        demande = {"Bucket": bucket, "Prefix": prefixe, **({"ContinuationToken": jeton} if jeton else {})}
        page = client.list_objects_v2(**demande)
        yield from page.get("Contents", [])
        if not page.get("IsTruncated"):
            return
        jeton = page.get("NextContinuationToken")


def _lire_forge_json(client, bucket: str, cle: str) -> dict:
    try:
        corps = json.loads(client.get_object(Bucket=bucket, Key=cle)["Body"].read().decode("utf-8"))
        return corps if isinstance(corps, dict) else {}
    except Exception:  # noqa: BLE001 — une identité illisible n'empêche pas de lister ce qu'elle porte ; elle est dite « inconnue »
        return {}


def lire(connection: sqlite3.Connection, cle_forge: bytes, *, client_factory: Callable[[s3.Reglages], Any] | None = None,
         ca_bundle: str | None = None, maintenant: datetime | None = None) -> dict:
    """Relit le bucket, compose l'inventaire, le met en cache, et le rend (`cached: false`). Lève `InventaireError` si le S3 ne répond pas."""
    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    if l["state"] not in ("saine", "degradee"):
        raise cible.EtatIncompatible(f"La destination n'est pas active (état : {l['state']}) : il n'y a rien à lire sur le S3.")
    reglages = cible._reglages(l, cle_forge)
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
    racine = f"{reglages.racine()}forges/"
    try:
        objets = list(_objets(client, reglages.bucket, racine))
        identites = {}
        for o in objets:
            rel = o["Key"][len(racine):].split("/")
            if len(rel) == 2 and rel[1] == "forge.json":
                identites[rel[0]] = _lire_forge_json(client, reglages.bucket, o["Key"])
    except Exception as erreur:  # noqa: BLE001 — une lecture qui échoue rend la DERNIÈRE lecture, datée, avec la cause
        raise InventaireError(f"L'inventaire n'a pas pu être lu : {s3.caviarder(erreur, reglages)}") from erreur

    # --- ce que le bucket porte : forge → Spark → génération → fichiers
    forges: dict[str, dict[tuple[str, str], dict[str, dict]]] = {}
    for o in objets:
        rel = o["Key"][len(racine):].split("/")
        if len(rel) != 5 or rel[1] != "sparks" or "--" not in rel[2] or rel[4] not in ("export.enc", "manifeste.enc"):
            continue                           # `.sonde/`, `forge.json`, un objet qui n'est pas de nous : ni compté ni deviné
        nom, spark_id = rel[2].rsplit("--", 1)
        g = forges.setdefault(rel[0], {}).setdefault((nom, spark_id), {}).setdefault(rel[3], {"export": None, "manifest": None})
        if rel[4] == "export.enc":
            g["export"] = int(o["Size"])
        else:
            g["manifest"] = _iso(o["LastModified"])

    uid = cible.forge_uid(connection)
    presents = {r["id"] for r in connection.execute("SELECT id FROM spark")}
    connus = {r["id"]: r["rowid"] for r in connection.execute(
        "SELECT rowid, id FROM backup_generation WHERE forge_uid = ? AND state = 'validee'", (uid,))}
    # Le résultat de la dernière vérification EN PROFONDEUR de chaque génération de cette Forge (SPK-165 : un fait de la génération, §67.10).
    profondes: dict[str, dict] = {}
    for r in connection.execute("SELECT id, deep_verified_at, deep_result FROM backup_generation WHERE forge_uid = ? AND deep_verified_at IS NOT NULL", (uid,)):
        resultat = json.loads(r["deep_result"] or "{}")
        profondes[r["id"]] = {"at": r["deep_verified_at"], "ok": bool(resultat.get("ok")), "cause": resultat.get("cause")}
    instantanes: dict[str, list[dict]] = {}
    for r in connection.execute("SELECT generation_id, snapshot_id, name, size_bytes FROM backup_generation_snapshot"):
        instantanes.setdefault(r["generation_id"], []).append({"id": r["snapshot_id"], "name": r["name"], "size_bytes": r["size_bytes"]})

    sortie_forges = []
    manquants: set[tuple[str, str]] = set()
    totaux = {"forges": 0, "sparks": 0, "generations": 0, "bytes": 0}
    for uid_f in sorted(forges, key=lambda u: (u != uid, u)):          # la nôtre d'abord
        identite = identites.get(uid_f, {})
        sparks_f = []
        for (nom, spark_id), gens in sorted(forges[uid_f].items()):
            lignes = [{"id": gid, "complete": bool(f["manifest"] and f["export"] is not None), "export_size": f["export"],
                       # POURQUOI une génération n'est pas complète : sans manifeste, elle n'existe pas (§67.2) ; sans export, son manifeste promet ce que le S3 n'a plus.
                       "incomplete_cause": None if (f["manifest"] and f["export"] is not None) else ("manifeste" if not f["manifest"] else "export"),
                       "committed_at": f["manifest"], "kept": False, "snapshots": None, "carries_alone": None, "retained_bytes": None,
                       "deep": profondes.get(gid) if uid_f == uid else None}
                      for gid, f in sorted(gens.items())]
            completes = [g for g in lignes if g["complete"]]
            derniere = None
            if completes:
                notres = [g for g in completes if uid_f == uid and g["id"] in connus]
                derniere = max(notres, key=lambda g: connus[g["id"]]) if notres else max(completes, key=lambda g: g["id"])
            retenus: dict[str, int] = {}
            if uid_f == uid:
                for g in lignes:
                    g["snapshots"] = sorted(i["name"] for i in instantanes.get(g["id"], []))
            for g in completes:
                if derniere is not None and g["id"] != derniere["id"]:
                    g["kept"] = True
                    if uid_f == uid and g["id"] in connus and derniere["id"] in connus:
                        nouvelle = {i["id"] for i in instantanes.get(derniere["id"], [])}
                        seuls = [i for i in instantanes.get(g["id"], []) if i["id"] not in nouvelle]
                        g["carries_alone"] = sorted(i["name"] for i in seuls)
                        g["retained_bytes"] = fiche.octets_retenus(instantanes.get(g["id"], []), nouvelle)
                        retenus.update({i["id"]: int(i["size_bytes"] or 0) for i in seuls})
            octets = sum(int(g["export_size"] or 0) for g in completes)
            # La couverture (à jour · en retard · jamais) n'a de sens que pour un Spark de CETTE Forge qui y est encore : ses instantanés sont au registre.
            couverture = None
            if uid_f == uid and spark_id in presents:
                c = gen.couverture(connection, spark_id)
                couverture = {"status": c["status"], "late_snapshots": c["late_snapshots"]}
            sparks_f.append({"name": nom, "spark_id": spark_id, "present": spark_id in presents, "generations": lignes,
                             "last": derniere["id"] if derniere else None, "bytes": octets,
                             "retained_bytes": sum(retenus.values()) if uid_f == uid else None, "coverage": couverture})
            totaux["generations"] += len(completes)
            totaux["bytes"] += octets
            if completes and spark_id not in presents:
                manquants.add((uid_f, spark_id))
        totaux["sparks"] += len(sparks_f)
        sortie_forges.append({"uid": uid_f, "hostname": identite.get("hostname"), "created_at": identite.get("created_at"),
                              "own": uid_f == uid, "sparks": sparks_f})
    totaux["forges"] = len(sortie_forges)

    quand = _iso(maintenant or datetime.now(timezone.utc))
    inventaire = {"forges": sortie_forges, "missing_here": len(manquants), "totals": totaux}
    connection.execute("UPDATE backup_target SET inventory = ?, inventory_at = ? WHERE id = 1",
                       (json.dumps(inventaire, separators=(",", ":")), quand))
    return {**inventaire, "read_at": quand, "cached": False}
