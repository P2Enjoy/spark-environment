"""La fiche d'un Spark, le manifeste d'une génération, et la règle de remplacement.

@spec docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (le format : la fiche — ce que le registre sait du Spark et qu'on
      ne déduit pas de l'instance —, le manifeste, la règle de remplacement ⊆), §67.3 (l'identifiant d'une
      génération : triable par le temps), §67.4 (les secrets d'environnement : déchiffrés ici, au moment de la fiche,
      rechiffrés par le flux de `sauvegarde_chiffrement`) · docs/SCHEMA.md §8 bis · CLAUDE.md §20 (aucun secret dans
      une trace)
@spec docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.15 (les règles de sortie du Spark voyagent avec lui, le socle reste à la Forge)
@spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.9 (l'ancre DNS d'une route voyage avec elle)

Ce module ne touche NI à Incus NI au S3 : il décrit ce qui part, et décide de ce qui se garde. Des fonctions qui lisent
le registre ou calculent sur des ensembles — donc éprouvables sans rien démarrer.

**La preuve de complétude.** `tables_non_couvertes` rend les tables du registre rattachées à un Spark qui ne sont ni
dans la fiche ni dans les exclusions MOTIVÉES. Une table ajoutée plus tard n'est ainsi pas oubliée en silence : c'est
cette preuve qui a désigné `sla` et `health_check`, apparues après la spécification du §67.2 — des RÉGLAGES du Spark,
donc dans la fiche.

**La fiche porte des secrets, et elle ne se montre jamais.** Les valeurs d'environnement secrètes y sont en clair (le
manifeste qui la porte est chiffré par la clé de sauvegarde avant de quitter la Forge) ; sa représentation, elle, n'en
laisse rien voir.
"""

from __future__ import annotations

import json
import secrets
import sqlite3
from datetime import datetime, timezone
from typing import Any

from . import environnement

FORMAT_FICHE = 1
FORMAT_MANIFESTE = 1


class FicheError(RuntimeError):
    """La fiche ou le manifeste ne peuvent pas être produits ou lus. Le message dit pourquoi, sans valeur secrète."""


#: Les tables rattachées à un Spark que la fiche COUVRE, et ce qu'elle en garde.
TABLES_DE_LA_FICHE = {
    "spark": "la ligne du Spark : ressources, mode CPU, image, quota disque, `docker_enabled`, protection, adresse",
    "spark_ssh_key": "les clés SSH autorisées : clé publique, étiquette, empreinte",
    "ingress_route": "les routes d'ingress : domaine, port cible, TLS, activée, ancre DNS",
    "published_port": "les ports publiés et leur portée",
    "private_network_member": "l'appartenance aux réseaux privés, par NOM de réseau",
    "env_entry": "les entrées d'environnement PROPRES au Spark ; les secrets en clair, dans le manifeste chiffré",
    "env_selection": "les sélections dans le catalogue de la Forge, par NOM",
    "spark_note": "les trois notes (§54)",
    "spark_project": "les projets, par NOM",
    "health_check": "les sondes de santé : leur DÉFINITION, jamais leur état ni leurs relevés (§75)",
    "sla": "la politique d'instantanés automatiques (§74)",
    # SPK-193 · docs/DAT.md §78.15 : les sorties ouvertes au Spark sont un réglage ; le socle est à la Forge et ne voyage pas.
    "egress_rule": "les règles de sortie PROPRES au Spark (§78) ; le socle, qui est à la Forge, ne voyage pas",
}

#: Les tables rattachées à un Spark que la fiche N'embarque PAS — chacune avec son MOTIF. Une exclusion sans motif
#: est une table oubliée qu'on a fait taire : la preuve exige donc un motif lisible.
EXCLUSIONS = {
    "snapshot": "les instantanés ne sont pas dans la fiche : le manifeste les liste à part, et c'est l'export lui-même qui les porte",
    "metric_sample": "l'historique de métriques n'est pas une configuration : il ne se restaure pas, il se reconstitue",
    "spark_bootstrap_observation": "l'observation d'amorçage est relevée de nouveau dans la cellule récupérée",
    "cpu_core": "l'attribution des cœurs dédiés est recalculée par l'admission de la Forge qui récupère",
    "spark_cpu_pin": "l'épinglage des cœurs est recalculé par l'admission de la Forge qui récupère",
    "backup_job": "la file des travaux de la sauvegarde est l'ORGANISATION de la sauvegarde, pas un réglage du Spark : elle ne se "
                  "restaure pas, la Forge qui récupère décide elle-même de ce qu'elle sauvegarde et quand (§67.7)",
    "backup_generation": "une génération n'est pas un réglage du Spark : elle est son ARCHIVE, et vit sans lui — sans clé "
                         "étrangère vers `spark`, pour survivre à sa destruction (§67.5)",
    # SPK-166 : la récupération est l'OPÉRATION qui relit l'archive, jamais un réglage qu'elle porte. Sans clé étrangère vers `spark` : son rapport
    # survit à la suppression du Spark à moitié récupéré qu'elle laisse en erreur.
    "backup_recovery": "une récupération est une OPÉRATION (son état, son étape, son rapport), pas un réglage du Spark : "
                       "elle relit l'archive et ne s'y inscrit jamais — sans clé étrangère vers `spark` (§67.11)",
    # @spec docs/BACKLOG.md#SPK-211 · docs/DAT.md §43.7 bis.2 · docs/SCHEMA.md §10 nonies
    "env_delivery": "l'empreinte du dernier dépôt d'environnement est un RELEVÉ de la cellule d'origine, pas un réglage : "
                    "la Forge qui récupère dépose de nouveau, et la ligne renaît sans instant (§43.7 bis.2)",
}

#: La ligne `spark` : ce qu'on n'embarque PAS (l'instance, son état courant et ses erreurs se relèvent de nouveau).
_SPARK_EXCLUES = frozenset({"state", "incus_name", "last_error", "updated_at"})


def tables_non_couvertes(connection: sqlite3.Connection) -> list[str]:
    """Les tables rattachées à un Spark — colonne `spark_id` OU clé étrangère vers `spark` — qui ne sont ni dans la fiche
    ni dans les exclusions. Vide = complet. C'est la preuve de complétude du §67.2."""
    connues = set(TABLES_DE_LA_FICHE) | set(EXCLUSIONS)
    manquantes = []
    for (table,) in connection.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall():
        if table in connues or table == "spark":
            continue
        colonnes = {r[1] for r in connection.execute(f'PRAGMA table_info("{table}")')}
        vers_spark = any(r[2] == "spark" for r in connection.execute(f'PRAGMA foreign_key_list("{table}")'))
        if "spark_id" in colonnes or vers_spark:
            manquantes.append(table)
    return sorted(manquantes)


class _Fiche(dict):
    """Un dictionnaire qui ne se montre pas : sa `repr` ne laisse rien lire des secrets qu'il porte."""

    def __repr__(self) -> str:
        return f"<fiche de « {self.get('spark', {}).get('name', '?')} » : {len(self)} sections, contenu masqué>"

    __str__ = __repr__


def _lignes(connection: sqlite3.Connection, sql: str, args: tuple = ()) -> list[dict]:
    return [dict(r) for r in connection.execute(sql, args).fetchall()]


def construire(connection: sqlite3.Connection, nom: str, cle_forge: bytes) -> dict:
    """La fiche d'un Spark (§67.2) : ce que le registre sait de lui et qu'on ne déduit pas de l'instance.

    Les secrets d'environnement sont DÉCHIFFRÉS ici avec le coffre de la Forge, pour être rechiffrés par le flux de la
    sauvegarde ; la fiche rendue est à manipuler comme un secret : en mémoire, vers le chiffrement, jamais écrite.
    """
    ligne = connection.execute("SELECT * FROM spark WHERE name = ?", (nom,)).fetchone()
    if ligne is None:
        raise FicheError(f"Le Spark « {nom} » est introuvable : il n'y a pas de fiche à établir.")
    spark = dict(ligne)
    sid = spark["id"]

    env = []
    for e in _lignes(connection, "SELECT name, is_secret, value, value_enc FROM env_entry "
                                 "WHERE scope = 'spark' AND spark_id = ? ORDER BY name", (sid,)):
        try:
            valeur = environnement.dechiffrer(cle_forge, e["name"], e["value_enc"]) if e["is_secret"] else e["value"]
        except Exception as erreur:  # noqa: BLE001 — une clé de Forge changée : on le dit, sans valeur ni trace
            raise FicheError(f"Le secret « {e['name']} » est illisible : la clé de la Forge a changé ou le registre "
                             "est altéré. Aucune fiche n'est établie.") from erreur
        env.append({"name": e["name"], "secret": bool(e["is_secret"]), "value": valeur})

    return _Fiche({
        "format": FORMAT_FICHE,
        "spark": {k: v for k, v in spark.items() if k not in _SPARK_EXCLUES},
        "ssh_keys": _lignes(connection,
                            "SELECT k.label, k.public_key, k.fingerprint FROM spark_ssh_key s JOIN ssh_key k "
                            "ON k.id = s.ssh_key_id WHERE s.spark_id = ? ORDER BY k.fingerprint", (sid,)),
        "routes": _lignes(connection, "SELECT domain, target_port, tls, enabled, dns_anchor FROM ingress_route "
                                      "WHERE spark_id = ? ORDER BY domain", (sid,)),
        "ports": _lignes(connection,
                         "SELECT p.public_port, p.target_port, p.protocol, p.note, p.scope, n.name AS network "
                         "FROM published_port p LEFT JOIN private_network n ON n.id = p.network_id "
                         "WHERE p.spark_id = ? ORDER BY p.public_port, p.protocol", (sid,)),
        "private_networks": _lignes(connection,
                                    "SELECT n.name AS network, m.ipv4_address FROM private_network_member m "
                                    "JOIN private_network n ON n.id = m.network_id WHERE m.spark_id = ? ORDER BY n.name",
                                    (sid,)),
        "env": env,
        "env_selections": _lignes(connection,
                                  "SELECT e.name FROM env_selection s JOIN env_entry e ON e.id = s.entry_id "
                                  "WHERE s.spark_id = ? ORDER BY e.name", (sid,)),
        "notes": _lignes(connection, "SELECT note_id, body, revision, origin FROM spark_note "
                                     "WHERE spark_id = ? ORDER BY note_id", (sid,)),
        "projects": [r["name"] for r in connection.execute(
            "SELECT p.name FROM spark_project sp JOIN project p ON p.id = sp.project_id "
            "WHERE sp.spark_id = ? ORDER BY p.name", (sid,))],
        "health_checks": _lignes(connection,
                                 "SELECT name, kind, target, expected, schedule, threshold, enabled FROM health_check "
                                 "WHERE spark_id = ? ORDER BY name", (sid,)),
        "egress": _lignes(connection, "SELECT protocol, ports, destination, label, origin FROM egress_rule "
                                      "WHERE scope = 'spark' AND spark_id = ? ORDER BY protocol, ports, destination", (sid,)),
        "sla": next(iter(_lignes(connection,
                                 "SELECT enabled, schedule, retention_days, retention_count FROM sla WHERE spark_id = ?",
                                 (sid,))), None),
    })


# --- le manifeste -------------------------------------------------------------------------------------------------


def construire_manifeste(*, generation_id: str, forge_uid: str, hostname: str, incus_version: str, zfs_version: str,
                         options: dict, size_plain: int, size_encrypted: int, sha256: str, spark_state: str,
                         snapshots: list[dict], fiche: dict) -> dict:
    """Le manifeste (§67.2) : écrit EN DERNIER, il valide la génération. Il est chiffré (§67.4) avant d'être envoyé."""
    return {
        "format": FORMAT_MANIFESTE,
        "generation_id": generation_id,
        "forge": {"uid": forge_uid, "hostname": hostname},
        "versions": {"incus": incus_version, "zfs": zfs_version},
        "options": options,
        "sizes": {"plain": size_plain, "encrypted": size_encrypted},
        "sha256": sha256,
        "spark_state": spark_state,
        "snapshots": snapshots,
        "fiche": fiche,
    }


def serialiser_manifeste(manifeste: dict) -> bytes:
    """Une forme déterministe : mêmes entrées, mêmes octets — l'empreinte d'un manifeste ne dépend pas de l'ordre des clés."""
    return json.dumps(manifeste, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def lire_manifeste(octets: bytes) -> dict:
    """Relit un manifeste (déjà déchiffré). Refuse ce qui n'est pas un manifeste de CE format, sans rien deviner."""
    try:
        manifeste: Any = json.loads(octets.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as erreur:
        raise FicheError("Ce manifeste est illisible.") from erreur
    if not isinstance(manifeste, dict) or manifeste.get("format") != FORMAT_MANIFESTE:
        raise FicheError(f"Ce n'est pas un manifeste du format {FORMAT_MANIFESTE} : une autre version du produit "
                         "l'a écrit, et il ne se devine pas.")
    for cle in ("generation_id", "forge", "versions", "sizes", "sha256", "snapshots", "fiche"):
        if cle not in manifeste:
            raise FicheError(f"Le manifeste est incomplet : « {cle} » manque.")
    return manifeste


# --- l'identifiant d'une génération ---------------------------------------------------------------------------------


def nouvel_identifiant(maintenant: datetime | None = None) -> str:
    """`g` + horodatage UTC compact + 6 hexadécimaux : triable par le temps (§67.3). Le plus grand est le plus récent."""
    quand = (maintenant or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return f"g{quand.strftime('%Y%m%dT%H%M%SZ')}-{secrets.token_hex(3)}"


# --- la règle de remplacement (§67.2) -------------------------------------------------------------------------------------


def ancienne_supprimable(ancienne: set[str], nouvelle: set[str]) -> bool:
    """Une ancienne génération n'est supprimée, après la validation de la nouvelle, **que si chaque instantané qu'elle
    contient figure aussi dans la nouvelle** (comparaison sur l'identifiant du registre).

    Sinon elle est CONSERVÉE : c'est, par exemple, le cas d'une restauration locale qui détruit un instantané — le moment
    précis où le filet de sécurité servirait. Seule la purge manuelle (§67.10) l'efface alors.
    """
    return set(ancienne) <= set(nouvelle)


def portes_seuls(ancienne: set[str], nouvelle: set[str]) -> set[str]:
    """Les instantanés que l'ancienne génération est SEULE à porter — ce que la fenêtre montrera comme retenu."""
    return set(ancienne) - set(nouvelle)


def octets_retenus(snapshots_ancienne: list[dict], nouvelle: set[str]) -> int:
    """Combien d'octets sont retenus par des instantanés qui n'existent plus ici. Une taille inconnue ne compte pas :
    on ne l'invente pas (§14.6)."""
    return sum(int(s.get("size_bytes") or 0) for s in snapshots_ancienne if s["id"] not in set(nouvelle))
