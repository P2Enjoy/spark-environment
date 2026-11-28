"""« Vérifier » une génération sauvegardée : relit le manifeste et la taille de l'objet, sans rien modifier.

@spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (cliquer sur ✓ montre la génération et « Vérifier ») · §67.10 (« Vérifier relit le
      manifeste et la taille de l'objet » ; la vérification EN PROFONDEUR — télécharger, déchiffrer, recalculer le SHA-256 — est une
      autre chose, proposée, à SPK-165) · §67.2 (le manifeste est écrit en dernier : c'est lui qui valide) · §67.4 (le manifeste est
      chiffré, lié à SA génération)

Un geste de LECTURE : il n'écrit rien au bucket ni au registre — hors la ligne de journal `backup.verify`, qui ne notifie pas (§67.9).
Cinq lignes, dans l'esprit de la batterie de la destination (`destination_s3.Verdict`) : un verdict, une cause typée, un remède.
Une ligne dont l'objet manque le dit ; ce qui dépend d'un manifeste illisible n'est pas jugé sans lui (`non exécuté`).
"""

from __future__ import annotations

import hashlib
import io
import json
import sqlite3
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from . import audit, cible_sauvegarde as cible, destination_s3 as s3, sauvegarde_chiffrement as chiffrement
from . import sauvegarde_fiche as fiche


class VerificationError(RuntimeError):
    """`404` (Spark inconnu) ou `409` (rien à vérifier, destination inutilisable) : le geste n'a pas d'objet."""


class Introuvable(VerificationError):
    """`404` — le Spark, ou la génération nommée, n'existe pas."""


class Occupee(VerificationError):
    """`409` — une vérification en profondeur de cette génération est déjà demandée ou en cours."""


def _ligne(code: str, titre: str, etat: str, *, cause: str | None = None, message: str = "", remede: str = "") -> dict:
    return {"code": code, "titre": titre, "etat": etat, "cause": cause, "message": message, "remede": remede}


def _manque(erreur: Exception) -> bool:
    """L'objet n'existe pas (et non : le S3 ne répond pas)."""
    return s3._code(erreur) in ("NoSuchKey", "404", "NotFound") if hasattr(erreur, "response") else False


def verifier_generation(connection: sqlite3.Connection, cle_forge: bytes, nom: str, acteur: str | None, *,
                        client_factory: Callable[[s3.Reglages], Any] | None = None, ca_bundle: str | None = None) -> dict:
    """Vérifie la dernière génération VALIDÉE du Spark `nom` : celle dont la coche est verte."""
    spark = connection.execute("SELECT id, name FROM spark WHERE name = ?", (nom,)).fetchone()
    if spark is None:
        raise VerificationError(f"Le Spark « {nom} » est introuvable.")
    g = connection.execute(
        "SELECT * FROM backup_generation WHERE spark_id = ? AND state = 'validee' ORDER BY rowid DESC LIMIT 1", (spark["id"],)).fetchone()
    if g is None:
        raise VerificationError(f"Aucune sauvegarde validée de « {nom} » : il n'y a rien à vérifier.")
    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    if l["state"] not in ("saine", "degradee"):
        raise VerificationError(f"La destination n'est pas active (état : {l['state']}) : la lire est refusé tant qu'elle ne l'est pas.")

    cle_objets = cible._cle_de_sauvegarde(l, cle_forge)
    reglages = cible._reglages(l, cle_forge)
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
    ident = g["id"]
    lignes: list[dict] = []

    # --- G1 · le manifeste : présent, ouvert par la clé de cette Forge, lisible (c'est lui qui valide, §67.2)
    manifeste: dict | None = None
    try:
        brut = client.get_object(Bucket=reglages.bucket, Key=g["manifest_key"])["Body"].read()
        clair = io.BytesIO()
        chiffrement.dechiffrer_flux(cle_objets, "manifeste", ident, io.BytesIO(brut), clair)
        manifeste = fiche.lire_manifeste(clair.getvalue())
        lignes.append(_ligne("G1", "Manifeste", s3.OK, message="Le manifeste est présent, s'ouvre avec la clé de sauvegarde et se lit."))
    except Exception as erreur:  # noqa: BLE001 — chaque cause a sa ligne ; rien n'est avalé
        if hasattr(erreur, "response") and _manque(erreur):
            lignes.append(_ligne("G1", "Manifeste", s3.ECHEC, cause="manifeste_absent",
                                 message="Le manifeste de cette sauvegarde n'est plus sur le S3 : sans lui, l'archive n'est pas valide.",
                                 remede="Relancer « Sauvegarder maintenant » : une nouvelle génération sera produite."))
        elif isinstance(erreur, (chiffrement.ErreurDechiffrement, fiche.FicheError)):
            lignes.append(_ligne("G1", "Manifeste", s3.ECHEC, cause="manifeste_illisible",
                                 message="Le manifeste ne s'ouvre pas avec la clé de sauvegarde de cette Forge : la clé a changé, ou l'objet a été remplacé ou altéré.",
                                 remede="Vérifier que la clé de sauvegarde est celle d'origine ; sinon relancer « Sauvegarder maintenant »."))
        else:
            lignes.append(_ligne("G1", "Manifeste", s3.ECHEC, cause="destination",
                                 message=f"Le S3 n'a pas répondu : {s3.caviarder(erreur, reglages)}",
                                 remede="Vérifier la destination (onglet Sauvegarde), puis recommencer."))

    # --- G2 / G3 · ce que le manifeste dit, comparé au registre — jugés seulement s'il a pu être lu
    sans = "Non exécuté : le manifeste n'a pas pu être lu (G1)."
    if manifeste is None:
        lignes.append(_ligne("G2", "Identité", s3.NON_EXECUTE, message=sans))
        lignes.append(_ligne("G3", "Instantanés", s3.NON_EXECUTE, message=sans))
    else:
        if manifeste["generation_id"] == ident:
            lignes.append(_ligne("G2", "Identité", s3.OK, message=f"Le manifeste nomme bien la génération {ident}."))
        else:
            lignes.append(_ligne("G2", "Identité", s3.ECHEC, cause="identite",
                                 message=f"Le manifeste nomme une autre génération ({manifeste['generation_id']}) que celle du registre ({ident}).",
                                 remede="Ce manifeste n'est pas celui de cette sauvegarde : relancer « Sauvegarder maintenant »."))
        du_manifeste = {i.get("name") for i in manifeste["snapshots"]}
        du_registre = {r["name"] for r in connection.execute(
            "SELECT name FROM backup_generation_snapshot WHERE generation_id = ?", (ident,))}
        if du_manifeste == du_registre:
            lignes.append(_ligne("G3", "Instantanés", s3.OK,
                                 message=f"Les {len(du_registre)} instantanés du manifeste sont ceux que le registre retient."))
        else:
            ecart = sorted(du_manifeste ^ du_registre)
            lignes.append(_ligne("G3", "Instantanés", s3.ECHEC, cause="instantanes",
                                 message=f"Le manifeste et le registre ne portent pas les mêmes instantanés : {', '.join(ecart)}.",
                                 remede="Relancer « Sauvegarder maintenant » pour une génération cohérente."))

    # --- G4 / G5 · l'objet d'export : présent, et de la taille attendue (relue, jamais déduite)
    taille_lue: int | None = None
    try:
        taille_lue = int(client.head_object(Bucket=reglages.bucket, Key=g["export_key"])["ContentLength"])
        lignes.append(_ligne("G4", "Export", s3.OK, message="L'objet d'export est présent sur le S3."))
    except Exception as erreur:  # noqa: BLE001
        if hasattr(erreur, "response") and _manque(erreur):
            lignes.append(_ligne("G4", "Export", s3.ECHEC, cause="export_absent",
                                 message="L'objet d'export de cette sauvegarde n'est plus sur le S3 : l'archive est incomplète.",
                                 remede="Relancer « Sauvegarder maintenant » : une nouvelle génération sera produite."))
        else:
            lignes.append(_ligne("G4", "Export", s3.ECHEC, cause="destination",
                                 message=f"Le S3 n'a pas répondu : {s3.caviarder(erreur, reglages)}",
                                 remede="Vérifier la destination (onglet Sauvegarde), puis recommencer."))
    if taille_lue is None:
        lignes.append(_ligne("G5", "Taille", s3.NON_EXECUTE, message="Non exécuté : l'objet d'export n'a pas pu être lu (G4)."))
    else:
        attendues = {g["size_encrypted"]} | ({int(manifeste["sizes"]["encrypted"])} if manifeste else set())
        if attendues == {taille_lue}:
            lignes.append(_ligne("G5", "Taille", s3.OK, message=f"L'objet fait {taille_lue} octets, comme enregistré."))
        else:
            lignes.append(_ligne("G5", "Taille", s3.ECHEC, cause="taille",
                                 message=f"L'objet fait {taille_lue} octets ; attendu : {', '.join(str(a) for a in sorted(attendues))}.",
                                 remede="L'objet a été remplacé ou tronqué : relancer « Sauvegarder maintenant »."))

    ok = all(x["etat"] == s3.OK for x in lignes)
    audit.record(connection, acteur, "backup.verify", "ok" if ok else "error",
                 f"La sauvegarde {ident} de « {nom} » a été vérifiée : " + ("conforme." if ok else "ÉCART constaté."),
                 target_type="spark", target_id=spark["id"],
                 payload={"generation": ident, "ok": ok, "causes": [x["cause"] for x in lignes if x["cause"]]})
    return {"spark": nom, "generation": ident, "ok": ok, "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "committed_at": g["committed_at"], "lines": lignes}


# --- la vérification EN PROFONDEUR (SPK-165, §67.10) ------------------------------------------------------------------------------


def demander_profonde(connection: sqlite3.Connection, nom: str, acteur: str | None, generation: str | None = None) -> dict:
    """Met en file une vérification en profondeur : la dernière génération validée du Spark, ou celle qu'on nomme. Une seule demande ouverte par génération.

    Un travail de la file (`backup_job`, SPK-163), servi par le même fil que les générations — **jamais en même temps qu'une génération** : deux transferts
    lourds sur un lien partagé n'ajoutent rien (§67.7). À la demande seulement : aucune reprise automatique.
    """
    spark = connection.execute("SELECT id, name FROM spark WHERE name = ?", (nom,)).fetchone()
    if spark is None:
        raise Introuvable(f"Le Spark « {nom} » est introuvable.")
    validees = connection.execute(
        "SELECT * FROM backup_generation WHERE spark_id = ? AND state = 'validee' ORDER BY rowid DESC", (spark["id"],)).fetchall()
    if generation is not None:
        validees = [g for g in validees if g["id"] == generation]
        if not validees:
            raise Introuvable(f"La sauvegarde « {generation} » de « {nom} » n'existe pas ou n'est pas validée.")
    elif not validees:
        raise VerificationError(f"Aucune sauvegarde validée de « {nom} » : il n'y a rien à vérifier.")
    etat = connection.execute("SELECT state FROM backup_target WHERE id = 1").fetchone()["state"]
    if etat not in ("saine", "degradee"):
        raise VerificationError(f"La destination n'est pas active (état : {etat}) : la lire est refusé tant qu'elle ne l'est pas.")
    ident = validees[0]["id"]
    if connection.execute("SELECT 1 FROM backup_job WHERE kind = 'verification_profonde' AND generation_id = ? AND state IN ('en_attente', 'en_cours')",
                          (ident,)).fetchone():
        raise Occupee(f"Une vérification en profondeur de la sauvegarde {ident} est déjà demandée.")
    maintenant = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    travail = connection.execute(
        "INSERT INTO backup_job (kind, spark_id, generation_id, state, not_before, requested_by, requested_at) "
        "VALUES ('verification_profonde', ?, ?, 'en_attente', ?, ?, ?)", (spark["id"], ident, maintenant, acteur, maintenant)).lastrowid
    return {"job": travail, "generation": ident, "state": "en_attente"}


class _Puits:
    """Où va le clair : nulle part. On le lit pour l'authentifier et en recalculer l'empreinte, jamais pour le garder."""

    def write(self, octets: bytes) -> int:
        return len(octets)


class _Lecteur:
    """Une lecture qui rend TOUJOURS ce qu'on demande (sauf à la fin) — un segment chiffré a une taille exacte — et compte ce qu'elle a lu."""

    def __init__(self, source, progres: Callable[[int], None] | None = None) -> None:
        self._source, self._progres = source, progres
        self.lus = 0

    def read(self, n: int = -1) -> bytes:
        if n is None or n < 0:
            brut = self._source.read()
        else:
            morceaux, restant = [], n
            while restant > 0:
                morceau = self._source.read(restant)
                if not morceau:
                    break
                morceaux.append(morceau)
                restant -= len(morceau)
            brut = b"".join(morceaux)
        self.lus += len(brut)
        if self._progres:
            self._progres(self.lus)
        return brut


def verifier_en_profondeur(connection: sqlite3.Connection, cle_forge: bytes, ident: str, acteur: str | None = None, *,
                           client_factory: Callable[[s3.Reglages], Any] | None = None, ca_bundle: str | None = None,
                           progres: Callable[[str, int], None] | None = None) -> dict:
    """Télécharge l'export en flux, le déchiffre, recalcule le SHA-256 du clair et le compare à celui du MANIFESTE. Écrit le résultat sur la génération.

    Ne restaure rien, n'écrit rien sur le S3. Ce que « Vérifier » (le manifeste et la taille) ne voit pas — un bit changé dans un objet de même taille —,
    c'est elle qui le voit. Chaque cause a son nom : `export_absent`, `manifeste` (illisible), `dechiffrement`, `empreinte`, `destination` (le S3 ne répond pas).
    """
    g = connection.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    if g is None:
        raise Introuvable(f"La sauvegarde {ident} n'existe pas.")
    l = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    cle_objets = cible._cle_de_sauvegarde(l, cle_forge)
    reglages = cible._reglages(l, cle_forge)
    resultat: dict = {"ok": False, "cause": None, "message": "", "bytes_read": 0, "sha256": None, "size_plain": None}

    def rougir(cause: str, message: str) -> dict:
        resultat.update({"ok": False, "cause": cause, "message": message})
        return resultat

    try:
        client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
        # 1. le manifeste : c'est lui qui dit quelle empreinte est la bonne (§67.2)
        try:
            brut = client.get_object(Bucket=reglages.bucket, Key=g["manifest_key"])["Body"].read()
            clair = io.BytesIO()
            chiffrement.dechiffrer_flux(cle_objets, "manifeste", ident, io.BytesIO(brut), clair)
            manifeste = fiche.lire_manifeste(clair.getvalue())
        except Exception as erreur:  # noqa: BLE001
            if hasattr(erreur, "response") and _manque(erreur):
                rougir("manifeste", "Le manifeste de cette sauvegarde n'est plus sur le S3 : sans lui, l'archive n'est pas valide.")
            elif isinstance(erreur, (chiffrement.ErreurDechiffrement, fiche.FicheError)):
                rougir("manifeste", "Le manifeste ne s'ouvre pas avec la clé de sauvegarde de cette Forge : la clé a changé, ou l'objet a été remplacé ou altéré.")
            else:
                raise
            manifeste = None
        if manifeste is not None:
            # 2. l'export : tous les octets, en flux
            try:
                corps = client.get_object(Bucket=reglages.bucket, Key=g["export_key"])["Body"]
            except Exception as erreur:  # noqa: BLE001
                if hasattr(erreur, "response") and _manque(erreur):
                    rougir("export_absent", "L'objet d'export de cette sauvegarde n'est plus sur le S3 : l'archive est incomplète.")
                    corps = None
                else:
                    raise
            if corps is not None:
                lecteur = _Lecteur(corps, (lambda n: progres(ident, n)) if progres else None)
                try:
                    vu = chiffrement.dechiffrer_flux(cle_objets, "export", ident, lecteur, _Puits())
                    resultat.update({"bytes_read": lecteur.lus, "sha256": vu["sha256"], "size_plain": vu["size_plain"]})
                    if vu["sha256"] != manifeste["sha256"] or vu["size_plain"] != int(manifeste["sizes"]["plain"]):
                        rougir("empreinte", "L'empreinte du contenu déchiffré n'est pas celle du manifeste : l'archive se déchiffre, mais ce n'est pas ce qui a été envoyé.")
                    else:
                        resultat.update({"ok": True, "cause": None, "message": "Tous les octets ont été relus, déchiffrés, et leur empreinte est celle du manifeste."})
                except chiffrement.ErreurDechiffrement:
                    resultat["bytes_read"] = lecteur.lus
                    rougir("dechiffrement", "L'export ne se déchiffre pas avec la clé de sauvegarde de cette Forge : un octet a été altéré, l'objet est tronqué ou prolongé, ou la clé a changé.")
    except Exception as erreur:  # noqa: BLE001 — le S3 qui ne répond pas, ou se coupe en route : un RÉSULTAT, pas un incident du fil
        rougir("destination", f"Le S3 n'a pas répondu : {s3.caviarder(erreur, reglages)}")

    maintenant = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    connection.execute("UPDATE backup_generation SET deep_verified_at = ?, deep_result = ? WHERE id = ?",
                       (maintenant, json.dumps(resultat, separators=(",", ":")), ident))
    audit.record(connection, acteur, "backup.verify_deep", "ok" if resultat["ok"] else "error",
                 f"La sauvegarde {ident} de « {g['spark_name']} » a été vérifiée en profondeur : " + ("conforme." if resultat["ok"] else f"ÉCART ({resultat['cause']})."),
                 target_type="spark", target_id=g["spark_id"], payload={"generation": ident, "ok": resultat["ok"], "cause": resultat["cause"], "octets": resultat["bytes_read"]})
    return resultat
