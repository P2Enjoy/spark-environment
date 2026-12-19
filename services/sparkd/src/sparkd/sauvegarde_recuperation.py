"""La récupération d'un Spark depuis la sauvegarde externe : les contrôles qui n'écrivent rien, puis le déroulé — le registre d'abord, l'import en flux, les instantanés, la fiche.

@spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (la récupération : l'identité, le choix d'un instantané, le déroulé en sept temps, chaque étape défait ce qu'elle a
      fait et laisse le S3 INTACT, le Spark rendu ARRÊTÉ, le rapport ligne par ligne, `backup.recover`), §67.4 (la clé de sauvegarde), §67.2 (le manifeste, l'empreinte),
      §14.2 (le registre d'abord), §14.3 (les états transitoires ne survivent pas au démarrage), §18 (les routes), §39 (les ports), §58 et §59 (les réseaux privés et leurs liens),
      §35 (la protection) · docs/SCHEMA.md §8 bis (`backup_recovery`, migration 030)
@spec docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.15 (l'`eth0` importé nomme l'ACL de l'ORIGINAL : posée avant l'import, remise au registre après ;
      une fiche d'avant la sortie rend un Spark NON filtré ; les règles du Spark rétablies, F10b) — pour `_creer_la_ligne`, l'étape « import »
      et `_rattacher_la_fiche`
@spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.9 (l'ancre d'une route rétablie avec elle ; une ancre déjà prise est NOMMÉE
      et non rétablie, la route l'est sans elle) — pour le contrôle des routes et l'étape F12

**Livraison A** : les contrôles, un Spark de CETTE Forge, la ligne `spark`, les instantanés et ce que le registre porte SEUL (clés SSH, environnement et ses secrets
rechiffrés avec le coffre de cette Forge, sélections, notes, projets, sondes, SLA). **Livraison B** : ce qui touche à l'extérieur — réseaux privés, routes, ports publiés,
protection —, rétabli par les fonctions du geste ordinaire, **un conflit nommé et jamais résolu**, et l'instance importée PURGÉE de la configuration réseau de l'original.
Une autre Forge du même bucket, et la clé de lecture : la C.

**Rien n'est jamais écrit au S3.** Récupérer LIT : le manifeste, l'export. Les contrôles (`apercu`) n'écrivent nulle part — ni registre, ni Incus.

**Une récupération est un travail**, pas une requête qui dure : `demander` pose la ligne `backup_recovery` (une seule en cours, tenu par la base) et rend ; `derouler` fait.
Un import se compte en Gio : le déroulé ne tient aucune transaction pendant qu'il lit le S3 ou parle à Incus.
"""

from __future__ import annotations

import io
import json
import queue
import re
import sqlite3
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from secrets import token_hex
from typing import Any

from . import addressing, audit, cgroup, cible_sauvegarde as cible, destination_s3 as s3, environnement, ingress, ports, projets, reseaux, sauvegarde_chiffrement as chiffrement
from . import sauvegarde_fiche as fiche, sortie, sshkeys, sparks
from .admission import DEFAULT_METADATA_MARGIN, Request, admit
from .db import transaction
from .incus import IncusError, InstanceAbsente

OK, AVERTISSEMENT, ECHEC, INFORMATION, NON_APPLIQUE = "ok", "avertissement", "echec", "information", "non_applique"


class RecuperationError(RuntimeError):
    """`422` pour les contrôles refusés (avec leurs lignes) ; les sous-classes disent `404` et `409`."""

    def __init__(self, message: str, lignes: list[dict] | None = None) -> None:
        super().__init__(message)
        self.lignes = lignes or []


class Introuvable(RecuperationError):
    """`404` — aucune sauvegarde validée de ce Spark, ou la génération nommée n'existe pas."""


class Occupee(RecuperationError):
    """`409` — une récupération, ou une génération, court déjà : on ne tient pas deux fois le lien et le disque."""


def _iso(quand: datetime | None = None) -> str:
    return (quand or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ligne(code: str, titre: str, etat: str, message: str, remede: str = "") -> dict:
    return {"code": code, "titre": titre, "etat": etat, "message": message, "remede": remede}


# --- les contrôles : rien n'est écrit -------------------------------------------------------------------------------------------------


_GRAMMAIRE_FORGE = re.compile(r"^[0-9a-f]{32}$")
_GRAMMAIRE_SPARK = re.compile(r"^[0-9a-f]{8,64}$")
_GRAMMAIRE_GENERATION = re.compile(r"^g[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$")


@dataclass
class Source:
    """D'où vient la récupération : la Forge, la génération, les clés d'objets, la clé qui ouvre — et le client S3 qui lit. **`cle` ne sort jamais de la mémoire.**"""

    forge_uid: str
    propre: bool
    generation_id: str
    manifest_key: str
    export_key: str
    cle: bytes
    cle_id: str
    cle_origine: str            # « coffre » · « saisie » · « gardée »
    client: Any
    reglages: s3.Reglages
    manifeste: dict


def _generation(connection: sqlite3.Connection, uid: str, spark_id: str, generation: str | None) -> sqlite3.Row:
    lignes = connection.execute(
        "SELECT * FROM backup_generation WHERE spark_id = ? AND forge_uid = ? AND origin = 'locale' AND state = 'validee' ORDER BY rowid DESC",
        (spark_id, uid)).fetchall()
    if generation is not None:
        lignes = [g for g in lignes if g["id"] == generation]
        if not lignes:
            raise Introuvable(f"La sauvegarde « {generation} » n'existe pas, n'est pas validée, ou n'est pas celle de ce Spark.")
    if not lignes:
        raise Introuvable("Aucune sauvegarde validée de ce Spark n'est connue de cette Forge : il n'y a rien à récupérer.")
    return lignes[0]


def _lister(client, bucket: str, prefixe: str, *, delimiteur: str | None = None):
    jeton = None
    while True:
        demande = {"Bucket": bucket, "Prefix": prefixe, **({"Delimiter": delimiteur} if delimiteur else {}), **({"ContinuationToken": jeton} if jeton else {})}
        page = client.list_objects_v2(**demande)
        yield page
        if not page.get("IsTruncated"):
            return
        jeton = page.get("NextContinuationToken")


def _chez_une_autre_forge(client, reglages: s3.Reglages, forge_uid: str, spark_id: str, generation: str | None) -> tuple[str, str, str]:
    """La génération d'un Spark écrit par UNE AUTRE Forge, retrouvée par LISTE : `(identifiant, clé du manifeste, clé de l'export)`.

    Aucune clé d'objet n'est composée d'un texte du client : `forge_uid` et `spark_id` sont validés par leur grammaire, puis le dossier est RETROUVÉ dans ce que le S3 liste.
    Une génération n'existe que si son manifeste ET son export sont là (§67.2) ; sans `generation`, la plus grande.
    """
    if not _GRAMMAIRE_FORGE.match(forge_uid or ""):
        raise RecuperationError("L'identifiant de Forge n'est pas valable : 32 caractères hexadécimaux (minuscules) sont attendus.")
    if not _GRAMMAIRE_SPARK.match(spark_id or ""):
        raise RecuperationError("L'identifiant de Spark n'est pas valable : des caractères hexadécimaux sont attendus.")
    if generation is not None and not _GRAMMAIRE_GENERATION.match(generation):
        raise RecuperationError("L'identifiant de génération n'est pas valable (gAAAAMMJJTHHMMSSZ-xxxxxx attendu).")
    base = f"{reglages.racine()}forges/{forge_uid}/sparks/"
    dossier = None
    for page in _lister(client, reglages.bucket, base, delimiteur="/"):
        for c in page.get("CommonPrefixes", []):
            nom = c["Prefix"][len(base):].rstrip("/")
            if nom.endswith(f"--{spark_id}"):
                dossier = c["Prefix"]
    if dossier is None:
        raise Introuvable("Cette Forge n'a aucune sauvegarde de ce Spark dans ce bucket : il n'y a rien à récupérer.")
    gens: dict[str, set[str]] = {}
    for page in _lister(client, reglages.bucket, dossier):
        for o in page.get("Contents", []):
            rel = o["Key"][len(dossier):].split("/")
            if len(rel) == 2 and rel[1] in ("export.enc", "manifeste.enc"):
                gens.setdefault(rel[0], set()).add(rel[1])
    completes = sorted(g for g, f in gens.items() if f == {"export.enc", "manifeste.enc"})
    if generation is not None:
        if generation not in completes:
            raise Introuvable(f"La sauvegarde « {generation} » n'est pas complète (manifeste et export) chez cette Forge, ou n'existe pas.")
        choisie = generation
    elif completes:
        choisie = completes[-1]
    else:
        raise Introuvable("Aucune sauvegarde complète de ce Spark chez cette Forge : il n'y a rien à récupérer.")
    return choisie, f"{dossier}{choisie}/manifeste.enc", f"{dossier}{choisie}/export.enc"


def _cles_candidates(connection: sqlite3.Connection, cle_forge: bytes, lue: bytes | None) -> list[tuple[bytes, str]]:
    """Les clés à essayer pour une AUTRE Forge : celle qu'on vient de taper, sinon les clés de lecture gardées. `(clé, origine)`."""
    if lue is not None:
        return [(lue, "saisie")]
    gardees = []
    for r in connection.execute("SELECT id, key_enc FROM backup_read_key ORDER BY created_at, id"):
        try:
            gardees.append((bytes.fromhex(environnement.dechiffrer(cle_forge, f"backup:read-key:{r['id']}", r["key_enc"])), "gardée"))
        except Exception:  # noqa: BLE001 — une clé gardée illisible (clé de Forge changée) n'empêche pas d'essayer les autres
            continue
    return gardees


def _passe_verif(client, reglages: s3.Reglages, cle: bytes) -> bool:
    """`cles/<id>.verif` : l'identifiant est une empreinte de la clé SEULE ; le bloc existe-t-il, et s'ouvre-t-il avec elle ? Rien d'autre n'est téléchargé."""
    try:
        bloc = client.get_object(Bucket=reglages.bucket, Key=f"{reglages.racine()}cles/{chiffrement.identifiant_de_cle(cle)}.verif")["Body"].read()
    except Exception:  # noqa: BLE001 — absent, refusé ou injoignable : cette clé n'est pas celle d'une archive de ce bucket, pour ce qu'on peut en savoir
        return False
    return chiffrement.verifier_bloc(cle, bloc)


def _ouvrir_le_manifeste(client, reglages: s3.Reglages, cle_du_manifeste: str, generation_id: str, cle: bytes) -> dict:
    brut = client.get_object(Bucket=reglages.bucket, Key=cle_du_manifeste)["Body"].read()
    clair = io.BytesIO()
    chiffrement.dechiffrer_flux(cle, "manifeste", generation_id, io.BytesIO(brut), clair)
    return fiche.lire_manifeste(clair.getvalue())


def _controler(connection: sqlite3.Connection, incus, cle_forge: bytes, spark_id: str, *, forge_uid: str | None = None, generation: str | None = None,
               snapshot: str | None = None, name: str | None = None, read_key: str | None = None, client_factory=None, ca_bundle=None,
               metadata_margin: int = DEFAULT_METADATA_MARGIN, ports_reserves: tuple[int, ...] = ()) -> tuple[dict, Source | None]:
    """Les contrôles ET, quand ils ont pu aller jusqu'au manifeste, la SOURCE (avec sa clé, en mémoire). Rien n'est écrit."""
    uid = cible.forge_uid(connection)
    propre = forge_uid is None or forge_uid == uid
    lignes: list[dict] = []
    plan: dict = {"source_spark_id": spark_id, "snapshot": snapshot, "source_forge_uid": uid if propre else forge_uid}

    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    etat = l["state"]
    if etat in ("saine", "degradee"):
        lignes.append(_ligne("R1", "Destination", OK if etat == "saine" else AVERTISSEMENT,
                             "La destination répond." if etat == "saine" else "La destination est dégradée : la lecture peut échouer.",
                             "" if etat == "saine" else "Voir l'état de la destination (onglet Sauvegarde)."))
    else:
        lignes.append(_ligne("R1", "Destination", ECHEC, f"La destination n'est pas utilisable (état : {etat}).", "Rétablir la destination (onglet Sauvegarde)."))
        return _rendre(lignes, plan), None

    reglages = cible._reglages(l, cle_forge)
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)

    # --- la génération : au registre pour cette Forge ; retrouvée par liste pour une autre
    try:
        if propre:
            g = _generation(connection, uid, spark_id, generation)
            ident, cle_manifeste, cle_export = g["id"], g["manifest_key"], g["export_key"]
        else:
            ident, cle_manifeste, cle_export = _chez_une_autre_forge(client, reglages, forge_uid, spark_id, generation)
    except RecuperationError:
        raise
    except Exception as erreur:  # noqa: BLE001 — le S3 ne répond pas
        lignes.append(_ligne("R2", "Clé", ECHEC, f"Le S3 n'a pas répondu : {s3.caviarder(erreur, None)}", "Réessayer, ou vérifier la destination."))
        return _rendre(lignes, plan), None
    plan["generation"] = ident

    # --- R2 : la clé, AVANT de lire le manifeste (§67.11)
    if propre:
        cle = cible._cle_de_sauvegarde(l, cle_forge)
        if cle is None:
            lignes.append(_ligne("R2", "Clé", ECHEC, "Cette Forge n'a pas de clé de sauvegarde au coffre.", "Configurer la destination (onglet Sauvegarde)."))
            return _rendre(lignes, plan), None
        candidates = [(cle, "coffre")]
        lignes.append(_ligne("R2", "Clé", OK, f"La clé de sauvegarde de cette Forge est au coffre (« {chiffrement.identifiant_de_cle(cle)} »)."))
    else:
        try:
            lue = chiffrement.lire_cle(read_key) if read_key else None
        except chiffrement.CleInvalide as erreur:
            lignes.append(_ligne("R2", "Clé", ECHEC, str(erreur), "Retaper la clé de sauvegarde de cette Forge : celle que la personne a gardée ailleurs."))
            return _rendre(lignes, plan), None
        candidates = _cles_candidates(connection, cle_forge, lue)
        if not candidates:
            lignes.append(_ligne("R2", "Clé", ECHEC, "La clé de sauvegarde de cette Forge n'est pas connue de celle-ci : aucune clé n'a été donnée, et aucune clé de lecture n'est gardée.",
                                 "Retaper la clé gardée ailleurs ; elle peut être gardée comme clé de lecture, avec le mot de passe de garde."))
            return _rendre(lignes, plan), None
        passent = [(c, o) for c, o in candidates if _passe_verif(client, reglages, c)]
        if not passent:
            lignes.append(_ligne("R2", "Clé", ECHEC,
                                 "Aucune archive de ce bucket n'a été chiffrée avec cette clé." if lue is not None
                                 else "Aucune des clés de lecture gardées n'est celle d'une archive de ce bucket.",
                                 "Vérifier la clé : celle de la Forge qui a écrit, pas celle de cette Forge."))
            return _rendre(lignes, plan), None
        candidates = passent
        lignes.append(_ligne("R2", "Clé", OK, f"La clé « {chiffrement.identifiant_de_cle(candidates[0][0])} » ({candidates[0][1]}) est celle d'archives de ce bucket."
                             if len(candidates) == 1 else f"{len(candidates)} clés sont celles d'archives de ce bucket ; la première qui ouvre le manifeste sert."))

    # --- R3 : le manifeste
    manifeste, retenue = None, None
    try:
        for cle, origine in candidates:
            try:
                manifeste = _ouvrir_le_manifeste(client, reglages, cle_manifeste, ident, cle)
                retenue = (cle, origine)
                break
            except (chiffrement.ErreurDechiffrement, fiche.FicheError):
                continue
    except Exception as erreur:  # noqa: BLE001 — le S3 ne répond pas
        lignes.append(_ligne("R3", "Manifeste", ECHEC, f"Le S3 n'a pas répondu : {s3.caviarder(erreur, None)}", "Réessayer, ou lancer « Vérifier » sur cette sauvegarde."))
        return _rendre(lignes, plan), None
    if manifeste is None:
        lignes.append(_ligne("R3", "Manifeste", ECHEC,
                             "Le manifeste ne s'ouvre avec la clé de sauvegarde de cette Forge : la clé a changé, ou l'objet est altéré." if propre
                             else "Le manifeste ne s'ouvre avec aucune clé connue : la clé n'est pas celle de cette génération (une Forge peut avoir changé de clé), ou l'objet est altéré.",
                             "Lancer « Vérifier » sur cette sauvegarde, puis choisir une autre génération."))
        return _rendre(lignes, plan), None
    if manifeste["generation_id"] != ident:
        lignes.append(_ligne("R3", "Manifeste", ECHEC, f"Le manifeste nomme une autre génération ({manifeste['generation_id']}) que celle demandée.", "Choisir une autre génération."))
        return _rendre(lignes, plan), None
    lignes.append(_ligne("R3", "Manifeste", OK, "Le manifeste est présent, s'ouvre avec la clé et se lit."))
    plan["key_id"] = chiffrement.identifiant_de_cle(retenue[0])
    plan["key_origin"] = retenue[1]
    source = Source(forge_uid=uid if propre else forge_uid, propre=propre, generation_id=ident, manifest_key=cle_manifeste, export_key=cle_export,
                    cle=retenue[0], cle_id=plan["key_id"], cle_origine=retenue[1], client=client, reglages=reglages, manifeste=manifeste)

    infos = (incus.server_info().get("environment") or {})
    ici = (str(infos.get("server_version") or ""), str(infos.get("storage_version") or ""))
    voulu = (manifeste["versions"].get("incus"), manifeste["versions"].get("zfs"))
    if all(ici) and (ici[0] != voulu[0] or ici[1] != voulu[1]):
        lignes.append(_ligne("R4", "Versions", AVERTISSEMENT, f"La sauvegarde a été faite avec Incus {voulu[0]} et ZFS {voulu[1]} ; cette Forge a Incus {ici[0]} et ZFS {ici[1]}.",
                             "Un export optimisé ne se restaure que sur un pool du même pilote : l'import peut échouer."))
    else:
        lignes.append(_ligne("R4", "Versions", OK, "Les versions d'Incus et de ZFS sont celles de la sauvegarde, ou non comparables."))

    instantanes = [i["name"] for i in manifeste["snapshots"]]
    if snapshot is None:
        lignes.append(_ligne("R5", "Instantané", INFORMATION, "L'état au moment de la sauvegarde, avec tous ses instantanés."))
    elif snapshot not in instantanes:
        lignes.append(_ligne("R5", "Instantané", ECHEC, f"L'instantané « {snapshot} » n'est pas dans cette sauvegarde.", f"Choisir parmi : {', '.join(instantanes) or 'aucun'}."))
    else:
        plus_recents = instantanes[instantanes.index(snapshot) + 1:]
        plan["left_on_s3"] = plus_recents
        lignes.append(_ligne("R5", "Instantané", INFORMATION if not plus_recents else AVERTISSEMENT,
                             f"La copie sera ramenée à « {snapshot} »." + (f" Les instantanés plus récents ({', '.join(plus_recents)}) ne seront PAS dans la copie : ils restent sur le S3." if plus_recents else "")))

    specification = manifeste["fiche"]["spark"]
    original = specification["name"]
    pris_par = connection.execute("SELECT id FROM spark WHERE id = ?", (spark_id,)).fetchone()
    identite = "copie" if pris_par else "reprise"
    plan["identity"] = identite
    nom = name or (original if not pris_par and not connection.execute("SELECT 1 FROM spark WHERE name = ?", (original,)).fetchone() else f"{original}-recupere")
    plan["name"] = nom
    erreur_nom = None
    if not sparks.NAME.match(nom):
        erreur_nom = f"Le nom « {nom} » est invalide : minuscules, chiffres et tirets, sans tiret aux extrémités, 63 caractères au plus."
    elif connection.execute("SELECT 1 FROM spark WHERE name = ?", (nom,)).fetchone():
        erreur_nom = f"Un Spark nommé « {nom} » existe déjà."
    else:
        try:
            if any(i.get("name") == nom for i in incus.instances()):
                erreur_nom = f"Une instance Incus nommée « {nom} » existe déjà."
        except IncusError as e:
            erreur_nom = f"Incus ne répond pas : {e}"
    lignes.append(_ligne("R6", "Nom", ECHEC if erreur_nom else OK, erreur_nom or f"Le Spark sera « {nom} ».", "Choisir un autre nom." if erreur_nom else ""))
    lignes.append(_ligne("R7", "Identité", INFORMATION,
                         "Le Spark reprend son identité d'origine : ses sauvegardes redeviennent son historique, et ses instantanés leurs coches." if identite == "reprise"
                         else "Un Spark de cette identité existe déjà : la récupération est une COPIE, avec une identité neuve et sans coche ; la MAC d'eth0 sera effacée pour que la copie démarre."))

    mode = specification["cpu_mode"]
    if mode in ("dedicated", "shared-pinned"):
        lignes.append(_ligne("R8", "Admission", ECHEC, f"Le mode CPU « {mode} » (cœurs dédiés) n'est pas encore récupérable par cette version.", "À venir : l'attribution des cœurs est à refaire par l'admission."))
    else:
        decision = admit(connection, Request(cpu_mode=mode, memory_bytes=specification["memory_reservation_bytes"], network_bps=specification["network_reservation_bps"],
                                             storage_bytes=specification["storage_bytes"], cpu_reservation=specification["cpu_reservation"],
                                             cpu_max=specification["cpu_max"], cpu_cores=specification["cpu_cores"]), metadata_margin)
        lignes.append(_ligne("R8", "Admission", OK if decision else ECHEC,
                             "Les ressources de la fiche tiennent dans ce qui reste." if decision else decision.reason,
                             "" if decision else "Libérer des ressources : un Spark dont le quota dépasse la capacité restante est refusé, pas écourté."))

    adresse_origine = specification.get("ipv4_address")
    libre = bool(adresse_origine) and addressing.is_managed(adresse_origine) and not connection.execute(
        "SELECT 1 FROM spark WHERE ipv4_address = ?", (adresse_origine,)).fetchone()
    plan["address"] = adresse_origine if libre else None
    lignes.append(_ligne("R9", "Adresse", INFORMATION, f"L'adresse d'origine ({adresse_origine}) est reprise." if libre
                         else "L'adresse d'origine n'est plus libre ou n'est pas gérée : une nouvelle sera attribuée, et le rapport la dira."))
    lignes.append(_ligne("R10", "Espace de travail", INFORMATION, "L'import se fait en flux, sans passer par le disque de sparkd ; l'espace de la cellule est celui de son pool."))
    lignes.append(_controle_de_l_exterieur(connection, manifeste["fiche"], ports_reserves))
    plan["spark"] = {k: specification[k] for k in ("name", "image", "cpu_mode", "memory_reservation_bytes", "storage_bytes")}
    plan["snapshots"] = instantanes
    return _rendre(lignes, plan), source




def apercu(connection: sqlite3.Connection, incus, cle_forge: bytes, spark_id: str, *, generation: str | None = None, snapshot: str | None = None,
           name: str | None = None, forge_uid: str | None = None, read_key: str | None = None, client_factory: Callable[[s3.Reglages], Any] | None = None,
           ca_bundle: str | None = None, metadata_margin: int = DEFAULT_METADATA_MARGIN, ports_reserves: tuple[int, ...] = ()) -> dict:
    """Les CONTRÔLES (§67.11, temps 1) — rien n'est écrit, nulle part : ni registre, ni Incus, ni S3, ni journal. Rend `ok`, chaque ligne, et le plan.

    Lève `Introuvable` (404) quand il n'y a rien à récupérer. Un contrôle qui échoue n'est pas une exception : c'est une ligne `echec` — l'écran
    les montre toutes, pas seulement la première (corriger une demande pour se heurter à la suivante est une perte de temps évitable).
    """
    return _controler(connection, incus, cle_forge, spark_id, forge_uid=forge_uid, generation=generation, snapshot=snapshot, name=name, read_key=read_key,
                      client_factory=client_factory, ca_bundle=ca_bundle, metadata_margin=metadata_margin, ports_reserves=ports_reserves)[0]


def _rendre(lignes: list[dict], plan: dict) -> dict:
    return {"ok": not any(l["etat"] == ECHEC for l in lignes), "lines": lignes, "plan": plan}


# --- demander, puis dérouler ------------------------------------------------------------------------------------------------------------------


def demander(connection: sqlite3.Connection, incus, cle_forge: bytes, spark_id: str, acteur: str | None, *, generation: str | None = None,
             snapshot: str | None = None, name: str | None = None, forge_uid: str | None = None, read_key: str | None = None, keep_read_key: bool = False,
             password: str = "", client_factory=None, ca_bundle=None, metadata_margin: int = DEFAULT_METADATA_MARGIN,
             ports_reserves: tuple[int, ...] = ()) -> dict:
    """Rejoue les MÊMES contrôles que l'aperçu (l'écran n'est qu'une aide), puis pose la récupération `en_cours`. Rend `{id, plan, lines}`.

    `422` si un contrôle échoue (les lignes dans l'exception) ; `409` si une génération ou une autre récupération court — le lien et le disque sont tenus.

    **Garder la clé saisie comme clé de lecture** (`keep_read_key`) est une coche explicite qui exige le mot de passe de garde, contrôlé AVANT tout (`MotDePasseRefuse`,
    `403`) : rien n'est gardé sans lui, et rien n'est gardé si la clé ne passe pas les contrôles. La clé saisie n'est écrite NULLE PART — ni registre, ni journal.
    """
    if keep_read_key:
        cible.controler_mot(connection, password)
    verdict, source = _controler(connection, incus, cle_forge, spark_id, forge_uid=forge_uid, generation=generation, snapshot=snapshot, name=name, read_key=read_key,
                                 client_factory=client_factory, ca_bundle=ca_bundle, metadata_margin=metadata_margin, ports_reserves=ports_reserves)
    if not verdict["ok"]:
        echecs = "; ".join(l["message"] for l in verdict["lines"] if l["etat"] == ECHEC)
        raise RecuperationError(f"La récupération est refusée : {echecs}", verdict["lines"])
    if keep_read_key and (source.propre or source.cle_origine != "saisie"):
        raise RecuperationError("Il n'y a rien à garder : la clé de cette Forge est déjà au coffre, ou la clé qui a servi est déjà une clé de lecture gardée.", verdict["lines"])
    if connection.execute("SELECT 1 FROM backup_generation WHERE state = 'en_cours' LIMIT 1").fetchone():
        raise Occupee("Une sauvegarde est en cours : elle tient le lien et le disque. Attendre qu'elle finisse avant de récupérer.")
    if connection.execute("SELECT 1 FROM backup_job WHERE kind = 'verification_profonde' AND state = 'en_cours' LIMIT 1").fetchone():
        raise Occupee("Une vérification en profondeur est en cours : elle tient le lien. Attendre qu'elle finisse avant de récupérer.")
    plan = verdict["plan"]
    ident = f"r{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}-{token_hex(3)}"
    try:
        with transaction(connection):
            connection.execute(
                "INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, snapshot, state, step, requested_by, requested_at,"
                " source_forge_uid, source_key_id) VALUES (?, ?, ?, ?, ?, ?, 'en_cours', 'controles', ?, ?, ?, ?)",
                (ident, spark_id if plan["identity"] == "reprise" else "", spark_id, plan["generation"], plan["name"], snapshot, acteur, _iso(),
                 source.forge_uid, source.cle_id))
            # Le GESTE humain : il rend des accès (les clés SSH de la fiche) et pose un Spark — comme `sshkey.grant`, il est notifié (§67.9).
            audit.record(connection, acteur, "backup.recover", "ok",
                         f"La récupération de « {plan['name']} » depuis la sauvegarde {plan['generation']}"
                         f"{'' if source.propre else ' d’une autre Forge'} a été demandée"
                         f" ({'identité d’origine reprise' if plan['identity'] == 'reprise' else 'copie, identité neuve'}"
                         f"{', ramenée à l’instantané « ' + snapshot + ' »' if snapshot else ''}).",
                         target_type="spark", target_id=spark_id,
                         payload={"generation": plan["generation"], "snapshot": snapshot, "identite": plan["identity"], "nom": plan["name"],
                                  "forge": source.forge_uid, "cle": source.cle_id})
            if keep_read_key:
                _garder_la_cle(connection, cle_forge, source.cle, source.forge_uid, acteur)
    except sqlite3.IntegrityError as erreur:
        raise Occupee("Une récupération est déjà en cours : on ne tient pas deux fois le lien et le disque.") from erreur
    return {"id": ident, "plan": plan, "lines": verdict["lines"]}


# --- les clés de lecture : celles d'AUTRES Forges, gardées au coffre sur coche explicite ----------------------------------------------------------


def _garder_la_cle(connection: sqlite3.Connection, cle_forge: bytes, cle: bytes, forge_uid: str | None, acteur: str | None) -> str:
    """Garde `cle` au coffre (chiffrée, son identifiant en donnée associée) et le journalise — SANS la clé. Rend l'identifiant."""
    ident = chiffrement.identifiant_de_cle(cle)
    connection.execute("INSERT OR REPLACE INTO backup_read_key (id, key_enc, created_at, created_by) VALUES (?, ?, ?, ?)",
                       (ident, environnement.chiffrer(cle_forge, f"backup:read-key:{ident}", cle.hex()), _iso(), acteur))
    de_qui = f"de la Forge « {forge_uid} »" if forge_uid else "de ce bucket"
    audit.record(connection, acteur, "backup.read_key", "ok",
                 f"Une clé de lecture (« {ident} ») a été gardée au coffre : elle ouvre des archives {de_qui}.",
                 target_type="forge", target_id="backup", payload={"cle": ident, "forge": forge_uid})
    return ident


def ajouter_une_cle(connection: sqlite3.Connection, cle_forge: bytes, texte: str, mot: str, acteur: str | None, *, client_factory=None, ca_bundle=None) -> dict:
    """Garde une clé de lecture SANS récupérer (section *Clé*, §67.10). Gardé par le mot de passe (`MotDePasseRefuse`, `403`) ; la destination doit être active (`EtatIncompatible`,
    `409`) ; la clé doit être bien formée et passer `cles/<id>.verif` (`RecuperationError`, `422`) : une clé qui n'est celle d'aucune archive du bucket n'a rien à faire au coffre.
    Le message ne cite jamais ce qui a été tapé."""
    cible.controler_mot(connection, mot)
    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    if l["state"] not in ("saine", "degradee"):
        raise cible.EtatIncompatible(f"La destination n'est pas active (état : {l['state']}) : la clé ne peut pas être comparée aux archives du bucket.")
    try:
        cle = chiffrement.lire_cle(texte)
    except chiffrement.CleInvalide as erreur:
        raise RecuperationError(str(erreur)) from erreur
    reglages = cible._reglages(l, cle_forge)
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
    if not _passe_verif(client, reglages, cle):
        raise RecuperationError("Aucune archive de ce bucket n'a été chiffrée avec cette clé : elle n'est pas gardée.")
    with transaction(connection):
        ident = _garder_la_cle(connection, cle_forge, cle, None, acteur)
    return next(k for k in cles_de_lecture(connection) if k["id"] == ident)


def cles_de_lecture(connection: sqlite3.Connection) -> list[dict]:
    """Les clés de lecture gardées : leur identifiant, qui, quand. **Jamais la clé.**"""
    return [{"id": r["id"], "created_at": r["created_at"], "created_by": r["created_by"]}
            for r in connection.execute("SELECT id, created_at, created_by FROM backup_read_key ORDER BY created_at, id")]


def retirer_une_cle(connection: sqlite3.Connection, ident: str, mot: str, acteur: str | None) -> dict:
    """Retire une clé de lecture. Gardé par le mot de passe (`MotDePasseRefuse`, `403`) ; `Introuvable` (`404`) si elle n'est pas gardée.
    Ne notifie pas : c'est réduire un accès."""
    cible.controler_mot(connection, mot)
    with transaction(connection):
        if not connection.execute("SELECT 1 FROM backup_read_key WHERE id = ?", (ident,)).fetchone():
            raise Introuvable(f"Aucune clé de lecture « {ident} » n'est gardée.")
        connection.execute("DELETE FROM backup_read_key WHERE id = ?", (ident,))
        audit.record(connection, acteur, "backup.read_key_remove", "ok", f"La clé de lecture « {ident} » a été retirée du coffre.",
                     target_type="forge", target_id="backup", payload={"cle": ident})
    return {"removed": ident}


def lire(connection: sqlite3.Connection, ident: str) -> dict | None:
    """Une récupération, son état, son étape et son rapport. Aucun secret."""
    r = connection.execute("SELECT * FROM backup_recovery WHERE id = ?", (ident,)).fetchone()
    if r is None:
        return None
    return {"id": r["id"], "state": r["state"], "step": r["step"], "spark": r["spark_name"], "spark_id": r["spark_id"] or None,
            "source_spark_id": r["source_spark_id"], "generation": r["generation_id"], "snapshot": r["snapshot"],
            "report": json.loads(r["report"]) if r["report"] else None, "error_cause": r["error_cause"], "error_message": r["error_message"],
            "requested_by": r["requested_by"], "requested_at": r["requested_at"], "finished_at": r["finished_at"],
            "source_forge_uid": r["source_forge_uid"], "source_key_id": r["source_key_id"]}


def abandonner_celles_d_un_processus_mort(connection: sqlite3.Connection) -> int:
    """Au démarrage : une récupération `en_cours` est celle d'un processus mort — elle passe `echouee`. On la RELANCE ; un import ne se reprend pas."""
    mortes = connection.execute("SELECT id, spark_id FROM backup_recovery WHERE state = 'en_cours'").fetchall()
    message = "sparkd a redémarré pendant la récupération : elle n'a pas abouti. Supprimer le Spark à moitié récupéré, puis la relancer."
    for r in mortes:
        connection.execute("UPDATE backup_recovery SET state = 'echouee', error_cause = 'redemarrage', finished_at = ?, error_message = ? WHERE id = ?",
                           (_iso(), message, r["id"]))
        # Le Spark à moitié récupéré est `creating` : la réconciliation du démarrage le lirait « arrêté » s'il a une instance — un Spark sans sa
        # fiche, présenté comme sain. Il passe `error` AVANT elle, avec la cause.
        if r["spark_id"] and connection.execute("SELECT 1 FROM spark WHERE id = ? AND state = 'creating'", (r["spark_id"],)).fetchone():
            connection.execute("UPDATE spark SET state = 'error', last_error = ?, updated_at = ? WHERE id = ?", (message, _iso(), r["spark_id"]))
    return len(mortes)


class _Tuyau:
    """Ce que le déchiffrement ÉCRIT, l'import le LIT : un flux qui passe de la sauvegarde à Incus sans passer par un disque (§67.7)."""

    def __init__(self) -> None:
        self._file: queue.Queue = queue.Queue(maxsize=8)
        self._reste = b""
        self._fini = False
        self._abandonne = threading.Event()
        self.erreur: BaseException | None = None

    def write(self, octets: bytes) -> int:
        """Écrit un bloc. Le tuyau est BORNÉ : si plus personne ne lit (l'import a échoué), l'écriture ne reste pas pendue — elle lève."""
        while not self._abandonne.is_set():
            try:
                self._file.put(bytes(octets), timeout=0.2)
                return len(octets)
            except queue.Full:
                continue
        raise BrokenPipeError("Plus personne ne lit le flux : l'import s'est arrêté.")

    def abandonner(self) -> None:
        """Le lecteur renonce : l'écrivain, bloqué ou non, en est averti au prochain bloc."""
        self._abandonne.set()

    def fermer(self, erreur: BaseException | None = None) -> None:
        self.erreur = erreur
        while not self._abandonne.is_set():
            try:
                self._file.put(None, timeout=0.2)
                return
            except queue.Full:
                continue

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            morceaux = [self._reste]
            self._reste = b""
            while not self._fini:
                m = self._file.get()
                if m is None:
                    self._fini = True
                else:
                    morceaux.append(m)
            return b"".join(morceaux)
        while len(self._reste) < n and not self._fini:
            m = self._file.get()
            if m is None:
                self._fini = True
            else:
                self._reste += m
        sortie, self._reste = self._reste[:n], self._reste[n:]
        return sortie

    def readline(self) -> bytes:
        while b"\n" not in self._reste and not self._fini:
            m = self._file.get()
            if m is None:
                self._fini = True
            else:
                self._reste += m
        i = self._reste.find(b"\n")
        fin = len(self._reste) if i < 0 else i + 1
        sortie, self._reste = self._reste[:fin], self._reste[fin:]
        return sortie


def derouler(connection: sqlite3.Connection, incus, cle_forge: bytes, ident: str, *, client_factory=None, ca_bundle=None,
             metadata_margin: int = DEFAULT_METADATA_MARGIN, progres: Callable[[str], None] | None = None, caddy=None,
             ports_reserves: tuple[int, ...] = (), read_key: str | None = None) -> dict:
    """Le déroulé (§67.11, temps 2 à 7). Chaque étape défait ce qu'elle a fait si elle échoue, et dit où. Rend la récupération lue.

    Ne lève pas pour une panne d'Incus ou du S3 : une panne est UN RÉSULTAT — la récupération passe `echouee`, avec sa cause et son rapport.
    """
    r = connection.execute("SELECT * FROM backup_recovery WHERE id = ?", (ident,)).fetchone()
    if r is None or r["state"] != "en_cours":
        raise Introuvable(f"La récupération {ident} n'est pas à dérouler (absente, ou déjà traitée).")
    rapport: list[dict] = []
    contexte: dict[str, Any] = {"cree": None, "importee": False, "nom": r["spark_name"]}

    def etape(nom: str) -> None:
        connection.execute("UPDATE backup_recovery SET step = ? WHERE id = ?", (nom, ident))
        if progres:
            progres(nom)

    def terminer(etat: str, cause: str | None = None, message: str | None = None) -> dict:
        connection.execute("UPDATE backup_recovery SET state = ?, step = ?, report = ?, error_cause = ?, error_message = ?, finished_at = ? WHERE id = ?",
                           (etat, "termine" if etat == "terminee" else None, json.dumps({"lines": rapport, "plan": contexte.get("plan")}, separators=(",", ":"))[:200_000],
                            cause, message, _iso(), ident))
        # L'ISSUE n'est pas un geste : c'est le runtime qui l'écrit, et il ne notifie pas (le geste l'a été, à la demande).
        audit.record(connection, r["requested_by"], "backup.recovered", "ok" if etat == "terminee" else "error",
                     (f"Le Spark « {r['spark_name']} » a été RÉCUPÉRÉ depuis la sauvegarde {r['generation_id']} (arrêté : le démarrer est un geste ordinaire)." if etat == "terminee"
                      else f"La récupération de « {r['spark_name']} » a échoué ({cause}) : {message}"),
                     target_type="spark", target_id=contexte.get("spark_id") or r["source_spark_id"],
                     payload={"generation": r["generation_id"], "snapshot": r["snapshot"], "identite": (contexte.get("plan") or {}).get("identity"),
                              "etat": etat, "cause": cause})
        return lire(connection, ident)

    def defaire(cause: str, message: str, *, garder_la_ligne: bool = True) -> dict:
        """Défait ce que les étapes ont fait : l'instance importée est supprimée ; le Spark reste en `error` avec la cause (ou la ligne est retirée)."""
        if contexte["importee"]:
            try:
                incus.delete_instance(contexte["nom"])
            except (IncusError, InstanceAbsente) as e:
                rapport.append(_ligne("D1", "Nettoyage", ECHEC, f"L'instance importée n'a pas pu être supprimée : {e}", "La supprimer à la main dans Incus."))
        spark_id = contexte.get("spark_id")
        if spark_id:
            if garder_la_ligne:
                connection.execute("UPDATE spark SET incus_name = NULL WHERE id = ?", (spark_id,))
                sparks.finish(connection, spark_id, success=False, error=message)
            else:
                with transaction(connection):
                    connection.execute("DELETE FROM spark WHERE id = ?", (spark_id,))
        return terminer("echouee", cause, message)

    try:
        # --- 2. le registre d'abord (§14.2)
        etape("registre")
        verdict, source = _controler(connection, incus, cle_forge, r["source_spark_id"], forge_uid=r["source_forge_uid"], generation=r["generation_id"],
                                     snapshot=r["snapshot"], name=r["spark_name"], read_key=read_key, client_factory=client_factory, ca_bundle=ca_bundle,
                                     metadata_margin=metadata_margin, ports_reserves=ports_reserves)
        if not verdict["ok"]:
            return terminer("echouee", "controles", "Les contrôles ne passent plus : " + "; ".join(l["message"] for l in verdict["lines"] if l["etat"] == ECHEC))
        plan = verdict["plan"]
        contexte["plan"] = plan
        manifeste, client, reglages, cle = source.manifeste, source.client, source.reglages, source.cle
        specification = manifeste["fiche"]["spark"]
        nouvel_id = r["source_spark_id"] if plan["identity"] == "reprise" else token_hex(12)
        contexte["spark_id"] = nouvel_id
        adresse = _creer_la_ligne(connection, specification, nouvel_id, plan, metadata_margin)
        rapport.append(_ligne("F1", "Spark", OK, f"Enregistré sous « {plan['name']} » ({'identité d’origine reprise' if plan['identity'] == 'reprise' else 'copie : identité neuve'}), adresse {adresse}"
                              + ("" if adresse == specification.get("ipv4_address") else " (l'adresse d'origine n'était plus libre).")))
        connection.execute("UPDATE backup_recovery SET spark_id = ? WHERE id = ?", (nouvel_id, ident))

        # --- 3. le téléchargement, le déchiffrement, l'import — en flux, l'empreinte comparée AVANT de déclarer quoi que ce soit
        etape("import")
        # SPK-193 · §78.15 : l'`eth0` exporté d'un Spark filtré nomme le socle et l'ACL de l'ORIGINAL ; Incus doit les connaître.
        try:
            contexte["acl_provisoire"] = sortie.preparer_import(connection, incus, specification.get("id") or r["source_spark_id"], nouvel_id,
                                                                manifeste["fiche"].get("egress", []))
        except IncusError as erreur:
            return defaire("reseau", f"Les ACL de sortie de l'original n'ont pas pu être posées avant l'import : {erreur}")
        corps = client.get_object(Bucket=reglages.bucket, Key=source.export_key)["Body"]
        tuyau, resultat = _Tuyau(), {}

        def dechiffrer() -> None:
            lecteur = _LecteurComplet(corps)
            try:
                resultat["vu"] = chiffrement.dechiffrer_flux(cle, "export", source.generation_id, lecteur, tuyau)
                tuyau.fermer()
            except BaseException as e:  # noqa: BLE001 — l'erreur est rendue à l'appelant, pas perdue dans le fil
                resultat["erreur"] = e
                tuyau.fermer(e)

        fil = threading.Thread(target=dechiffrer, name="sparkd-recuperation-dechiffrement", daemon=True)
        fil.start()
        try:
            incus.import_instance(plan["name"], tuyau)
            contexte["importee"] = True
        except Exception as erreur:  # noqa: BLE001
            tuyau.abandonner()          # l'import s'arrête : le fil de déchiffrement ne doit pas rester pendu à un tuyau que personne ne lit
            fil.join(timeout=5)
            # un déchiffrement qui échoue coupe le flux : c'est lui la cause, pas l'import qui a vu un flux tronqué
            _fermer(corps)
            cause_reelle = resultat.get("erreur")
            if isinstance(cause_reelle, chiffrement.ErreurDechiffrement):
                contexte["importee"] = _instance_presente(incus, plan["name"])
                return defaire("dechiffrement", "L'export ne se déchiffre pas avec la clé de sauvegarde : un octet a été altéré, l'objet est tronqué ou prolongé, ou la clé a changé. L'instance importée a été supprimée.")
            contexte["importee"] = _instance_presente(incus, plan["name"])
            return defaire("import", f"Incus a refusé l'import : {erreur}")
        fil.join()
        _fermer(corps)
        if "erreur" in resultat:
            return defaire("dechiffrement" if isinstance(resultat["erreur"], chiffrement.ErreurDechiffrement) else "destination",
                           "L'export ne se déchiffre pas avec la clé de sauvegarde : l'instance importée a été supprimée."
                           if isinstance(resultat["erreur"], chiffrement.ErreurDechiffrement) else f"Le S3 s'est coupé en cours d'import : {s3.caviarder(resultat['erreur'], reglages)}")
        vu = resultat["vu"]
        if vu["sha256"] != manifeste["sha256"] or vu["size_plain"] != int(manifeste["sizes"]["plain"]):
            return defaire("empreinte", "L'empreinte du contenu importé n'est pas celle du manifeste : l'instance importée a été supprimée.")
        rapport.append(_ligne("F2", "Import", OK, f"Le disque a été importé ({vu['size_plain']} octets) ; son empreinte est celle du manifeste."))

        # --- 4. les instantanés, et le retour à celui qu'on a choisi
        etape("instantanes")
        if r["snapshot"]:
            incus.restore_snapshot(plan["name"], r["snapshot"], force=True)
        presents = {s["name"] for s in incus.snapshots(plan["name"])}
        gardes = _rattacher_les_instantanes(connection, nouvel_id, manifeste["snapshots"], presents, reprise=plan["identity"] == "reprise")
        rapport.append(_ligne("F3", "Instantanés", OK, f"{len(gardes)} instantané(s) rattaché(s) : {', '.join(gardes) or 'aucun'}."
                              + (f" Ramené à « {r['snapshot']} » ; restent sur le S3 : {', '.join(plan.get('left_on_s3') or []) or 'aucun'}." if r["snapshot"] else "")))

        # --- 5. la configuration RÉSEAU de l'instance est celle du registre, pas celle de l'original ; puis la fiche, ligne par ligne, chacune rapportée.
        # APRÈS le retour à un instantané : restaurer rétablit la configuration et les devices de CET instantané.
        etape("fiche")
        connection.execute("UPDATE spark SET incus_name = ? WHERE id = ?", (plan["name"], nouvel_id))
        try:
            rapport.extend(_purger_la_configuration_reseau(incus, plan["name"], adresse, copie=plan["identity"] == "copie"))
        except (IncusError, InstanceAbsente) as erreur:
            return defaire("reseau", f"La configuration réseau de l'instance importée n'a pas pu être remise au registre : {erreur}")
        rapport.extend(_rattacher_la_fiche(connection, cle_forge, nouvel_id, manifeste["fiche"], r["requested_by"]))
        spark = sparks.get(connection, nouvel_id)
        try:
            phrase = sortie.apres_import(connection, incus, spark, contexte.get("acl_provisoire"))
        except (IncusError, InstanceAbsente) as erreur:
            return defaire("reseau", f"La sortie de l'instance importée n'a pas pu être remise au registre : {erreur}")
        rapport.append(_ligne("F2c", "Sortie", OK, f"L'eth0 de l'instance porte ce que le registre dit : {phrase}."))
        rapport.extend(_rattacher_l_exterieur(connection, incus, caddy, ports_reserves, spark, manifeste["fiche"], r["requested_by"]))

        # --- 6. le Spark est rendu ARRÊTÉ : le démarrer est un geste ordinaire
        sparks.finish(connection, nouvel_id, success=True)
        return terminer("terminee")
    except Exception as erreur:  # noqa: BLE001 — le déroulé rend un RÉSULTAT ; l'erreur d'une étape défait ce qu'elle a fait
        return defaire("interne", f"La récupération a échoué à l'étape « {(lire(connection, ident) or {}).get('step')} » : {erreur}",
                       garder_la_ligne=bool(contexte.get("spark_id")))


class _LecteurComplet:
    """Une lecture qui rend TOUJOURS la taille demandée (sauf à la fin) : un segment chiffré a une taille exacte."""

    def __init__(self, source) -> None:
        self._source = source

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            return self._source.read()
        morceaux, restant = [], n
        while restant > 0:
            morceau = self._source.read(restant)
            if not morceau:
                break
            morceaux.append(morceau)
            restant -= len(morceau)
        return b"".join(morceaux)


def _fermer(flux) -> None:
    """Ferme le corps de la réponse S3 (rend la connexion au pool) ; une fermeture qui échoue n'a rien à dire."""
    try:
        flux.close()
    except Exception:  # noqa: BLE001, S110
        pass


def _instance_presente(incus, nom: str) -> bool:
    try:
        return any(i.get("name") == nom for i in incus.instances())
    except IncusError:
        return False


# --- 2. la ligne du registre ------------------------------------------------------------------------------------------------------------------


#: Ce que la ligne `spark` ne reprend PAS de la fiche : l'identité du Spark récupéré se décide ici, l'instance se relève de nouveau, et la protection
#: est une livraison à part (B) — un Spark récupéré n'est donc jamais protégé « à moitié ».
_A_ECARTER = frozenset({"id", "name", "state", "incus_name", "last_error", "updated_at", "ipv4_address"})


def _creer_la_ligne(connection: sqlite3.Connection, specification: dict, spark_id: str, plan: dict, metadata_margin: int) -> str:
    colonnes = {r["name"] for r in connection.execute("PRAGMA table_info(spark)")}
    with transaction(connection):
        if connection.execute("SELECT 1 FROM spark WHERE name = ? OR id = ?", (plan["name"], spark_id)).fetchone():
            raise RecuperationError(f"Le nom « {plan['name']} » ou l'identité de ce Spark vient d'être pris : la récupération est refusée.")
        decision = admit(connection, Request(cpu_mode=specification["cpu_mode"], memory_bytes=specification["memory_reservation_bytes"],
                                             network_bps=specification["network_reservation_bps"], storage_bytes=specification["storage_bytes"],
                                             cpu_reservation=specification["cpu_reservation"], cpu_max=specification["cpu_max"], cpu_cores=specification["cpu_cores"]),
                         metadata_margin)
        if not decision:
            raise RecuperationError(decision.reason)
        origine = specification.get("ipv4_address")
        libre = bool(origine) and addressing.is_managed(origine) and not connection.execute("SELECT 1 FROM spark WHERE ipv4_address = ?", (origine,)).fetchone()
        adresse = origine if libre else addressing.allocate(connection)
        valeurs = {k: v for k, v in specification.items() if k in colonnes and k not in _A_ECARTER and "protect" not in k}
        valeurs.update({"id": spark_id, "name": plan["name"], "state": "creating", "ipv4_address": adresse, "updated_at": _iso()})
        if "egress_filtered" in colonnes and "egress_filtered" not in specification:
            # SPK-193 · §78.15 : une fiche d'AVANT la sortie décrit un Spark dont rien ne filtrait la sortie ; le récupérer filtré
            # couperait ce qui marchait. Le défaut de la colonne (filtré) vaut pour un Spark NEUF, pas pour celui-là.
            valeurs["egress_filtered"] = 0
        connection.execute(f"INSERT INTO spark ({', '.join(valeurs)}) VALUES ({', '.join('?' for _ in valeurs)})", tuple(valeurs.values()))
    return adresse


# --- 4. les instantanés -----------------------------------------------------------------------------------------------------------------------


def _rattacher_les_instantanes(connection: sqlite3.Connection, spark_id: str, du_manifeste: list[dict], presents: set[str], *, reprise: bool) -> list[str]:
    """Les instantanés que l'instance porte vraiment APRÈS l'import (et le retour éventuel), rattachés au registre depuis le manifeste.

    Une identité REPRISE garde les identifiants d'origine : les générations existantes les portent, donc leurs coches reviennent. Une COPIE reçoit des
    identifiants neufs et repart sans coche.
    """
    gardes = []
    with transaction(connection):
        for i in du_manifeste:
            if i["name"] not in presents:
                continue
            origine = "sla" if re.match(r"^SLA_[0-9]{8}-[0-9]{6}$", i["name"]) else "manual"
            connection.execute(
                "INSERT INTO snapshot (id, spark_id, incus_name, created_at, size_bytes, stateful, origin) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (i["id"] if reprise else token_hex(12), spark_id, i["name"], i["created_at"], i.get("size_bytes"), int(bool(i.get("stateful"))), origine))
            gardes.append(i["name"])
    return gardes


# --- 5. la fiche, ligne par ligne -------------------------------------------------------------------------------------------------------------


def _rattacher_la_fiche(connection: sqlite3.Connection, cle_forge: bytes, spark_id: str, la_fiche: dict, acteur: str | None) -> list[dict]:
    """Ce que le registre porte SEUL, rattaché ligne par ligne ; chaque ligne dit ce qui est rétabli, ce qui est rapporté et pourquoi."""
    lignes: list[dict] = []

    # clés SSH : par empreinte — une clé déjà enregistrée est ACCORDÉE, une absente est réinscrite
    rapportes, accordees, reinscrites = [], 0, 0
    for k in la_fiche.get("ssh_keys", []):
        existante = connection.execute("SELECT label FROM ssh_key WHERE fingerprint = ?", (k["fingerprint"],)).fetchone()
        try:
            if existante:
                label = existante["label"]
            else:
                label = k["label"]
                if connection.execute("SELECT 1 FROM ssh_key WHERE label = ?", (label,)).fetchone():
                    label = f"{label}-{k['fingerprint'][-8:]}"
                sshkeys.register(connection, label, k["public_key"], acteur)
                reinscrites += 1
            sshkeys.grant(connection, spark_id, label, acteur)
            accordees += 1
        except sshkeys.SshKeyError as e:
            rapportes.append(f"{k['label']} : {e}")
    lignes.append(_ligne("F4", "Clés SSH", AVERTISSEMENT if rapportes else OK,
                         f"{accordees} clé(s) accordée(s) dont {reinscrites} réinscrite(s) par empreinte." + (f" Non rétablies : {'; '.join(rapportes)}" if rapportes else "")))

    # environnement : les secrets sont RECHIFFRÉS avec le coffre de CETTE Forge
    posees = 0
    for e in la_fiche.get("env", []):
        environnement.poser(connection, cle_forge, "spark", spark_id, e["name"], e["value"], secret=bool(e["secret"]), actor=acteur)
        posees += 1
    secrets = sum(1 for e in la_fiche.get("env", []) if e["secret"])
    lignes.append(_ligne("F5", "Environnement", OK, f"{posees} entrée(s) posée(s) dont {secrets} secret(s) rechiffré(s) avec le coffre de cette Forge."))

    absentes = []
    cochees = 0
    for s in la_fiche.get("env_selections", []):
        try:
            environnement.cocher(connection, spark_id, s["name"], acteur)
            cochees += 1
        except environnement.EnvError:
            absentes.append(s["name"])
    lignes.append(_ligne("F6", "Sélections du catalogue", AVERTISSEMENT if absentes else OK,
                         f"{cochees} sélection(s) rétablie(s)." + (f" Rapportées, car l'entrée n'est plus au catalogue de cette Forge : {', '.join(absentes)}." if absentes else "")))

    for n in la_fiche.get("notes", []):
        connection.execute("INSERT OR REPLACE INTO spark_note (spark_id, note_id, body, revision, origin, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                           (spark_id, n["note_id"], n["body"], n["revision"], n["origin"], _iso()))
    lignes.append(_ligne("F7", "Notes", OK, f"{len(la_fiche.get('notes', []))} note(s) rétablie(s) avec leur révision."))

    crees, rattaches = [], 0
    for nom in la_fiche.get("projects", []):
        p = connection.execute("SELECT id FROM project WHERE name = ?", (nom,)).fetchone()
        if p is None:
            p = {"id": projets.create(connection, nom)["id"]}
            crees.append(nom)
        connection.execute("INSERT OR IGNORE INTO spark_project (spark_id, project_id) VALUES (?, ?)", (spark_id, p["id"]))
        rattaches += 1
    lignes.append(_ligne("F8", "Projets", INFORMATION if crees else OK,
                         f"{rattaches} projet(s) rattaché(s)." + (f" Créés, car ils n'existaient pas sur cette Forge : {', '.join(crees)}." if crees else "")))

    for h in la_fiche.get("health_checks", []):
        connection.execute(
            "INSERT OR IGNORE INTO health_check (id, spark_id, name, kind, target, expected, schedule, threshold, enabled, state, created_at, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)",
            (token_hex(12), spark_id, h["name"], h["kind"], h["target"], h["expected"], h["schedule"], h["threshold"], h["enabled"], _iso(), _iso()))
    lignes.append(_ligne("F9", "Sondes de santé", OK, f"{len(la_fiche.get('health_checks', []))} sonde(s) rétablie(s) — leur DÉFINITION : ni état ni relevés ne se restaurent."))

    sla = la_fiche.get("sla")
    if sla:
        from . import cron
        prochaine = _iso(cron.analyser(sla["schedule"]).prochaine(datetime.now(timezone.utc))) if sla["enabled"] else None
        connection.execute("INSERT OR REPLACE INTO sla (spark_id, enabled, schedule, retention_days, retention_count, next_run_at, created_at, updated_at)"
                           " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                           (spark_id, sla["enabled"], sla["schedule"], sla["retention_days"], sla["retention_count"], prochaine, _iso(), _iso()))
    lignes.append(_ligne("F10", "SLA des instantanés", OK if sla else INFORMATION, "La politique est rétablie ; sa prochaine prise est recalculée." if sla else "Ce Spark n'avait pas de SLA."))

    for e in la_fiche.get("egress", []):
        connection.execute(
            "INSERT OR IGNORE INTO egress_rule (id, scope, spark_id, protocol, ports, destination, label, origin, created_at)"
            " VALUES (?, 'spark', ?, ?, ?, ?, ?, ?, ?)",
            (token_hex(8), spark_id, e["protocol"], e["ports"], e["destination"], e.get("label") or "", e.get("origin") or "console", _iso()))
    lignes.append(_ligne("F10b", "Sorties", OK if la_fiche.get("egress") else INFORMATION,
                         f"{len(la_fiche['egress'])} règle(s) de sortie propre(s) au Spark rétablie(s)." if la_fiche.get("egress")
                         else "Aucune règle de sortie propre au Spark : le socle de cette Forge s'applique."))

    return lignes


# --- 5 bis. l'extérieur : réseaux privés, routes, ports, protection (livraison B) ----------------------------------------------------------------


def _conflits(connection: sqlite3.Connection, la_fiche: dict, reserves: tuple[int, ...]) -> dict:
    """Ce que la fiche porte à l'extérieur du Spark, et ce qui s'y OPPOSE aujourd'hui — en lecture seule, chaque conflit NOMMÉ.

    Les mêmes règles que les fonctions du geste ordinaire (`ingress.declare`, `ports.publish`, `reseaux.attach`) : un domaine routé ailleurs, un port publié ailleurs dans
    sa portée ou tenu par un service, un réseau absent de cette Forge. Le déroulé, lui, n'en croit pas cette lecture : il appelle ces fonctions et rapporte ce qu'elles disent.
    """
    reseaux_absents: list[str] = []
    for nom in sorted({m["network"] for m in la_fiche.get("private_networks", [])} | {p["network"] for p in la_fiche.get("ports", []) if p.get("network")}):
        if not connection.execute("SELECT 1 FROM private_network WHERE name = ?", (nom,)).fetchone():
            reseaux_absents.append(nom)
    routes = []
    for r in la_fiche.get("routes", []):
        tenu = connection.execute("SELECT s.name FROM ingress_route r JOIN spark s ON s.id = r.spark_id WHERE r.domain = ?", (r["domain"].strip().lower(),)).fetchone()
        if tenu:
            routes.append(f"le domaine « {r['domain']} » est déjà routé vers le Spark « {tenu['name']} »")
        elif r.get("dns_anchor"):
            # SPK-214 · §82.9 : dit AVANT le geste, comme un domaine pris. La route sera rétablie, sans son ancre.
            prise = connection.execute("SELECT domain FROM ingress_route WHERE dns_anchor = ? OR domain = ?",
                                       (r["dns_anchor"], r["dns_anchor"])).fetchone()
            if prise:
                routes.append(f"l'ancre DNS « {r['dns_anchor']} » de « {r['domain']} » est déjà prise par « {prise['domain']} » : "
                              "la route sera rétablie sans ancre")
    liens = []
    for p in la_fiche.get("ports", []):
        reseau = p.get("network")
        if reseau and reseau in reseaux_absents:
            liens.append(f"le port {p['public_port']} ne peut pas être rétabli : le réseau « {reseau} » n'existe pas sur cette Forge")
            continue
        raison = ports.reserved(reserves, in_network=bool(reseau)).get(int(p["public_port"]))
        if raison:
            liens.append(f"le port {p['public_port']} est tenu par {raison}")
            continue
        portee = connection.execute("SELECT id FROM private_network WHERE name = ?", (reseau,)).fetchone()["id"] if reseau else ports.INTERNET
        tenu = connection.execute("SELECT s.name FROM published_port p JOIN spark s ON s.id = p.spark_id WHERE p.public_port = ? AND p.scope = ?",
                                  (p["public_port"], portee)).fetchone()
        if tenu:
            liens.append(f"le port {p['public_port']} est déjà publié vers le Spark « {tenu['name']} »")
    return {"reseaux_absents": reseaux_absents, "routes": routes, "ports": liens,
            "n_reseaux": len(la_fiche.get("private_networks", [])), "n_routes": len(la_fiche.get("routes", [])), "n_ports": len(la_fiche.get("ports", []))}


def _controle_de_l_exterieur(connection: sqlite3.Connection, la_fiche: dict, reserves: tuple[int, ...]) -> dict:
    """R10 — ce que la fiche rétablira à l'extérieur et ce qu'elle laissera, chaque conflit nommé. Un AVERTISSEMENT, jamais un refus : la récupération reste possible."""
    c = _conflits(connection, la_fiche, reserves)
    if not (c["n_reseaux"] or c["n_routes"] or c["n_ports"]):
        return _ligne("R11", "Réseau et exposition", INFORMATION, "La fiche ne porte ni réseau privé, ni route, ni port publié.")
    resume = f"{c['n_routes']} route(s), {c['n_ports']} port(s) publié(s) et {c['n_reseaux']} réseau(x) privé(s)"
    opposes = [f"le réseau « {n} » n'existe pas sur cette Forge" for n in c["reseaux_absents"] if any(m["network"] == n for m in la_fiche.get("private_networks", []))]
    opposes += c["routes"] + c["ports"]
    if not opposes:
        return _ligne("R11", "Réseau et exposition", OK, f"La fiche porte {resume} : rien ne s'oppose à leur rétablissement.")
    return _ligne("R11", "Réseau et exposition", AVERTISSEMENT,
                  f"La fiche porte {resume}. Ne seront PAS rétablis — rien n'est écrasé, rien n'est créé — : {' ; '.join(opposes)}.",
                  "Libérer le domaine ou le port, ou créer le réseau, avant de récupérer ; sinon la récupération les rapporte et le reste est rétabli.")


def _purger_la_configuration_reseau(incus, nom: str, adresse: str | None, *, copie: bool) -> list[dict]:
    """L'instance importée porte la configuration de l'original — proxys `pub-*` et `lnk-*`, NIC des réseaux privés, `ipv4.address` d'`eth0`, MAC, et les chemins de cgroup de
    `raw.lxc` (qui portent le NOM de l'original). Elle ne doit porter que ce que le REGISTRE dit : on retire tout cela, on pose l'adresse du registre, et ce que la fiche rétablit se repose ensuite par les fonctions ordinaires.

    Lève `IncusError` / `InstanceAbsente` : une cellule dont on ne sait pas ce qu'elle écoute ne doit pas rester (l'appelant défait l'import).
    """
    instance = next((i for i in incus.instances() if i.get("name") == nom), None)
    if instance is None:
        raise InstanceAbsente(f"L'instance « {nom} » n'est plus là.")
    devices = dict(instance.get("devices") or {})
    interfaces = [d for d, v in devices.items() if v.get("type") == "nic" and d != "eth0"]
    proxys = [d for d in devices if d.startswith(("pub-", "lnk-"))]
    for d in interfaces:
        incus.remove_device(nom, d)
    incus.set_publication_devices(nom, {})
    faits = [f"{len(proxys)} port(s) publié(s) de l'original retiré(s)", f"{len(interfaces)} interface(s) de réseau privé retirée(s)"]
    if copie:
        incus.unset_instance_config(nom, ["volatile.eth0.hwaddr"])      # Incus 7.6 : la MAC conservée par l'import est refusée à côté de l'original
        faits.append("MAC d'eth0 effacée (la copie démarre à côté de l'original)")
    if adresse and (devices.get("eth0") or {}).get("ipv4.address") != adresse:
        incus.update_device_config(nom, "eth0", {"ipv4.address": adresse})
        faits.append(f"eth0 posé sur l'adresse du registre ({adresse})")
    # `raw.lxc` NOMME les cgroups de la cellule, et l'export emporte ceux de l'ORIGINAL : sous un autre nom, la copie viserait les siens et ne démarrerait pas
    # (`Failed to create monitor cgroup … File exists`, mesuré sur Incus 7.6 réel).
    raw = (instance.get("config") or {}).get("raw.lxc")
    if raw and cgroup.rebaser_raw_lxc(raw, nom) != raw:
        incus.update_instance_config(nom, {"raw.lxc": cgroup.rebaser_raw_lxc(raw, nom)})
        faits.append(f"cgroups de la cellule posés sous le nom {nom}")
    return [_ligne("F2b", "Réseau de l'instance", OK, "L'instance importée ne porte plus que ce que le registre dit : " + " ; ".join(faits) + ".")]


def _rattacher_l_exterieur(connection: sqlite3.Connection, incus, caddy, reserves: tuple[int, ...], spark: dict, la_fiche: dict, acteur: str | None) -> list[dict]:
    """Réseaux privés (F11), routes (F12), ports publiés (F13), protection (F14) — dans l'ordre des dépendances, chacun par la fonction du geste ORDINAIRE.

    Un conflit est NOMMÉ et la ligne n'est pas écrite : rien n'est écrasé chez un autre Spark, aucun réseau n'est créé. Une route ou un port enregistré mais que Caddy
    ou Incus refuse est un AVERTISSEMENT (`applied_at` reste vide : l'écart est visible, §18.5) — une route ne défait pas un Spark entier.
    """
    lignes: list[dict] = []

    # F11 — réseaux privés : attachés si le réseau de ce nom existe ; sinon rapportés, JAMAIS créés
    posees, ecarts = [], []
    for m in la_fiche.get("private_networks", []):
        nom = m["network"]
        if not connection.execute("SELECT 1 FROM private_network WHERE name = ?", (nom,)).fetchone():
            ecarts.append(f"le réseau « {nom} » n'existe pas sur cette Forge (jamais créé par une récupération : un réseau est un objet de la Forge, avec son adressage)")
            continue
        try:
            adhesion = reseaux.attach(connection, incus, nom, spark)
        except reseaux.ReseauError as erreur:
            ecarts.append(f"« {nom} » : {erreur}")
            continue
        posees.append(f"« {nom} » ({adhesion['ipv4_address']}" + ("" if adhesion["ipv4_address"] == m.get("ipv4_address") else f" ; l'ancienne, {m.get('ipv4_address')}, n'est pas reprise") + ")")
    if not la_fiche.get("private_networks"):
        lignes.append(_ligne("F11", "Réseaux privés", INFORMATION, "Aucune adhésion à un réseau privé dans la fiche."))
    else:
        lignes.append(_ligne("F11", "Réseaux privés", AVERTISSEMENT if ecarts else OK,
                             f"{len(posees)} adhésion(s) rétablie(s)" + (f" : {', '.join(posees)}" if posees else "") + "." + (f" Non rétablie(s) : {' ; '.join(ecarts)}." if ecarts else "")))

    # F12 — routes : `ingress.declare`, puis UNE réconciliation de Caddy
    ecrites, desactivees, conflits = 0, 0, []
    for route in la_fiche.get("routes", []):
        try:
            # SPK-214 · §82.9 : l'ancre revient avec la route. Une fiche d'avant SPK-214 n'en porte pas.
            ingress.declare(connection, spark["id"], route["domain"], int(route["target_port"]), bool(route["tls"]), acteur,
                            dns_anchor=route.get("dns_anchor"))
        except ingress.IngressError as erreur:
            if not route.get("dns_anchor") or connection.execute(
                    "SELECT 1 FROM ingress_route WHERE domain = ?", (route["domain"].strip().lower(),)).fetchone():
                conflits.append(str(erreur))
                continue
            # L'ancre est prise, le domaine ne l'est pas : la route est rétablie SANS ancre, et le conflit est nommé —
            # l'écran la dira « sans ancre » (§82.5), jamais correcte.
            try:
                ingress.declare(connection, spark["id"], route["domain"], int(route["target_port"]), bool(route["tls"]), acteur)
            except ingress.IngressError as seconde:
                conflits.append(str(seconde))
                continue
            conflits.append(f"« {route['domain']} » rétablie sans son ancre DNS : {erreur}")
        ecrites += 1
        if not route["enabled"]:
            connection.execute("UPDATE ingress_route SET enabled = 0 WHERE domain = ?", (route["domain"].strip().lower(),))
            desactivees += 1
    non_appliquee = None
    if ecrites:
        try:
            if caddy is None:
                raise ingress.IngressError("aucun Caddy n'est relié à ce déroulé")
            ingress.reconcile(connection, caddy)
        except ingress.IngressError as erreur:
            non_appliquee = str(erreur)
    if not la_fiche.get("routes"):
        lignes.append(_ligne("F12", "Routes", INFORMATION, "Aucune route dans la fiche."))
    else:
        texte = (f"{ecrites} route(s) rétablie(s)" + (f" dont {desactivees} désactivée(s)" if desactivees else "") + "." if non_appliquee is None
                 else f"{ecrites} route(s) enregistrée(s) mais non appliquée(s) : {non_appliquee}. Elles restent visibles « non appliquées » : « Réappliquer » les pose.")
        if conflits:
            texte += f" Non rétablie(s), en conflit : {' ; '.join(conflits)}"
        lignes.append(_ligne("F12", "Routes", AVERTISSEMENT if (conflits or non_appliquee) else OK, texte))

    # F13 — ports publiés : `ports.publish` (internet, ou lien dans un réseau privé), puis UNE application des devices
    ecrits, conflits = 0, []
    for p in la_fiche.get("ports", []):
        reseau = None
        if p.get("network"):
            try:
                reseau = reseaux.by_name(connection, p["network"])
            except reseaux.ReseauError:
                conflits.append(f"Le port {p['public_port']} : le réseau « {p['network']} » n'existe pas sur cette Forge.")
                continue
        try:
            ports.publish(connection, incus, spark, int(p["public_port"]), int(p["target_port"]), str(p["protocol"]), str(p.get("note") or ""), acteur,
                          extra_reserved=reserves, network=reseau)
        except ports.PortError as erreur:
            conflits.append(str(erreur))
            continue
        ecrits += 1
    non_appliquee = None
    if ecrits:
        try:
            if ports.apply_devices(connection, incus, spark["name"], spark["id"]) is not None:
                ports.mark_applied(connection, spark["id"])
        except ports.PortError as erreur:
            non_appliquee = str(erreur)
    if not la_fiche.get("ports"):
        lignes.append(_ligne("F13", "Ports publiés", INFORMATION, "Aucun port publié dans la fiche."))
    else:
        texte = (f"{ecrits} port(s) rétabli(s)." if non_appliquee is None
                 else f"{ecrits} port(s) enregistré(s) mais non appliqué(s) : {non_appliquee}")
        if conflits:
            texte += f" Non rétabli(s), en conflit : {' '.join(conflits)}"
        lignes.append(_ligne("F13", "Ports publiés", AVERTISSEMENT if (conflits or non_appliquee) else OK, texte))

    # F14 — la protection, EN DERNIER : posée avant, elle ferait refuser au registre ce que la récupération y écrit. Restituée TELLE QUELLE (proposé, §67.12).
    fiche_spark = la_fiche.get("spark") or {}
    if fiche_spark.get("protected_at"):
        connection.execute("UPDATE spark SET protected_at = ?, protection_hash = ?, protection_salt = ?, protection_params = ?, updated_at = ? WHERE id = ?",
                           (fiche_spark["protected_at"], fiche_spark["protection_hash"], fiche_spark["protection_salt"], fiche_spark["protection_params"], _iso(), spark["id"]))
        lignes.append(_ligne("F14", "Protection", OK, "La protection est restituée telle quelle : le mot de passe d'origine la lève, aucun autre. (Proposition non arbitrée du §67.12 : à confirmer.)"))
    else:
        lignes.append(_ligne("F14", "Protection", INFORMATION, "Ce Spark n'était pas protégé."))
    return lignes
