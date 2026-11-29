"""Produire une génération : l'export d'un Spark, chiffré, envoyé par parts, validé par son manifeste.

@spec docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (un export complet par Spark ; le manifeste écrit EN DERNIER valide ; la
      règle de remplacement ; la suppression manifeste-d'abord), §67.3 (la disposition ; l'envoi par parts : une part annulée
      ne laisse rien), §67.4 (tout est chiffré AVANT l'envoi), §67.7 (une génération à la fois ; l'espace de travail ; les
      causes typées ; faute d'espace la génération ATTEND, ce n'est pas un échec) · docs/SCHEMA.md §8 bis

**Rien ne passe par le disque de `sparkd`.** L'export est LU en flux depuis Incus, chiffré par segments, et envoyé par parts :
la mémoire tient en une part, pas en une archive de plusieurs Gio (SPK-160 : 53 Mio de mémoire pour 3,5 Gio envoyés).

**Le manifeste valide, et il est écrit EN DERNIER.** Une génération sans manifeste n'existe pas : c'est un envoi interrompu, un
orphelin que personne ne lit. Cela remplace tout pointeur « génération courante » mutable. Si l'envoi échoue, la part en cours
est ANNULÉE (`AbortMultipartUpload`) : jamais de parts facturées sans objet.

**Un échec ne perd rien et ne se maquille pas** : la génération passe à `échouée` avec sa cause TYPÉE (`export`,
`instance_absente`, `integrite`, `envoi`, `destination`) et un message borné et caviardé. Le sort de ce qui suit — la reprise,
les délais — est l'objet de SPK-163 ; ici, une génération échouée reste échouée.

Ce module ne lance AUCUN fil : `executer` fait UNE génération, sur la connexion qu'on lui donne. Le fil qui les enchaîne, une à la
fois, est `Generateur` (en bas) — la file est la table `backup_generation`, la plus ancienne `planifiée` d'abord.
"""

from __future__ import annotations

import io
import math
import shutil
import sqlite3
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from . import audit, cible_sauvegarde as cible, destination_s3 as s3, sauvegarde_chiffrement as chiffrement
from . import sauvegarde_fiche as fiche
from .incus import IncusError, InstanceAbsente

MIO = 1024 * 1024
#: Le S3 refuse plus de 10 000 parts, et une part non finale de moins de 5 Mio (§67.3) : `max(64 Mio, ⌈taille / 9 000⌉)`.
PART_MINIMALE = 64 * MIO
PART_MAXIMALE = 5 * 1024 * MIO
MAX_PARTS_VISEES = 9000

#: Après combien de temps une génération qui attend de la place est revue (§67.7 : ce n'est pas un échec, et cela ne
#: réveille personne). Une constante écrite par la décision, pas un réglage.
ATTENTE_ESPACE = timedelta(minutes=10)

#: Où Incus écrit ses exports côté serveur (SPK-160) : c'est CET espace qu'une génération doit trouver.
DOSSIER_EXPORTS_INCUS = "/var/lib/incus/backups"


class GenerationError(RuntimeError):
    """Une demande de génération refusée. Le message dit pourquoi."""


class _Integrite(RuntimeError):
    """L'objet envoyé n'est pas celui qui a été produit : une génération qui mentirait n'est pas validée."""


def _maintenant() -> datetime:
    return datetime.now(timezone.utc)


def _iso(quand: datetime) -> str:
    return quand.strftime("%Y-%m-%dT%H:%M:%SZ")


# --- demander une génération ----------------------------------------------------------------------------------------


def planifier(connection: sqlite3.Connection, nom: str, acteur: str | None) -> str:
    """Pose une génération `planifiée` pour ce Spark, et rend son identifiant. N'exporte RIEN : c'est le fil qui s'en charge.

    Refusée tant que la destination n'est pas `saine` : `à finaliser` (clé non confirmée), `dégradée` et `désactivée` ne
    reçoivent aucune sauvegarde (§67.4, §67.6).
    """
    etat = connection.execute("SELECT state FROM backup_target WHERE id = 1").fetchone()["state"]
    if not cible.peut_sauvegarder(connection):
        raise GenerationError(
            f"La destination de sauvegarde n'est pas saine (état : {etat}) : aucune génération ne part tant qu'elle ne l'est pas.")
    spark = connection.execute("SELECT id, name FROM spark WHERE name = ?", (nom,)).fetchone()
    if spark is None:
        raise GenerationError(f"Le Spark « {nom} » est introuvable : il n'y a rien à sauvegarder.")
    return creer_generation(connection, spark["id"], spark["name"], acteur, _iso(_maintenant()), None)


def creer_generation(connection: sqlite3.Connection, spark_id: str, nom: str, acteur: str | None, quand: str,
                     echeance: str | None) -> str:
    """Pose une génération `planifiée` — la ligne que la file (`sauvegarde_file`) fait produire. `echeance` dit quand elle
    partira, pour que la fenêtre puisse l'annoncer. N'exporte rien ; ne vérifie pas la destination (l'appelant l'a fait)."""
    ident = fiche.nouvel_identifiant()
    connection.execute(
        "INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, origin, state, requested_at, next_attempt_at) "
        "VALUES (?, ?, ?, ?, 'locale', 'planifiee', ?, ?)",
        (ident, cible.forge_uid(connection), spark_id, nom, quand, echeance))
    audit.record(connection, acteur, "backup.run", "ok", f"Une sauvegarde de « {nom} » est demandée ({ident}).",
                 target_type="spark", target_id=spark_id, payload={"generation": ident})
    return ident


# --- l'envoi par parts ----------------------------------------------------------------------------------------------------


def taille_de_part(estimation_octets: int | None) -> int:
    """`max(64 Mio, ⌈taille chiffrée / 9 000⌉)`, arrondi au Mio, dans la limite de 5 Gio par part (§67.3)."""
    voulue = math.ceil((estimation_octets or 0) / MAX_PARTS_VISEES / MIO) * MIO
    return min(max(PART_MINIMALE, voulue), PART_MAXIMALE)


class _EnvoiParts:
    """Un objet qui reçoit des octets (`write`) et les envoie au S3 par parts. Annulable.

    L'objet n'existe pour le S3 qu'à `terminer()` (`CompleteMultipartUpload`). Une panne en route : `abandonner()` annule
    l'envoi, et les parts déjà reçues sont libérées — un envoi dont l'erreur n'est pas rattrapée les laisserait facturées
    sur le S3 (mesuré, SPK-160, DAT §67.3).
    """

    def __init__(self, client, bucket: str, cle: str, taille_part: int, debit_mbit: int = 0,
                 apres_premiere_part: Callable[[], None] | None = None,
                 progres: Callable[[int], None] | None = None) -> None:
        self._c, self._bucket, self._cle, self._taille = client, bucket, cle, taille_part
        self._debit, self._rappel, self._progres = debit_mbit, apres_premiere_part, progres
        self._tampon = bytearray()
        self._parts: list[dict] = []
        self._id = client.create_multipart_upload(Bucket=bucket, Key=cle)["UploadId"]
        self.envoyes = 0

    def write(self, octets: bytes) -> int:
        self._tampon.extend(octets)
        while len(self._tampon) >= self._taille:
            self._envoyer(bytes(self._tampon[: self._taille]))
            del self._tampon[: self._taille]
        return len(octets)

    def _envoyer(self, part: bytes) -> None:
        debut = time.monotonic()
        numero = len(self._parts) + 1
        etag = self._c.upload_part(Bucket=self._bucket, Key=self._cle, UploadId=self._id, PartNumber=numero, Body=part)["ETag"]
        self._parts.append({"ETag": etag, "PartNumber": numero})
        self.envoyes += len(part)
        if self._progres:      # les octets envoyés : ce que la fenêtre montre (§67.7) — jamais un pourcentage
            self._progres(self.envoyes)
        if numero == 1 and self._rappel:
            self._rappel()
        if self._debit:       # le plafond de débit se tient DANS l'envoi (§67.7)
            attendu = len(part) * 8 / (self._debit * 1_000_000)
            reste = attendu - (time.monotonic() - debut)
            if reste > 0:
                time.sleep(reste)

    def terminer(self) -> int:
        if self._tampon or not self._parts:
            self._envoyer(bytes(self._tampon))
            self._tampon.clear()
        self._c.complete_multipart_upload(Bucket=self._bucket, Key=self._cle, UploadId=self._id,
                                          MultipartUpload={"Parts": self._parts})
        return self.envoyes

    def abandonner(self) -> None:
        try:
            self._c.abort_multipart_upload(Bucket=self._bucket, Key=self._cle, UploadId=self._id)
        except Exception:  # noqa: BLE001 — l'échec d'origine est ce qu'on rapporte ; celui-ci se rattrape au balayage (§67.3)
            pass


# --- l'espace de travail (§67.7) -----------------------------------------------------------------------------------------


def _espace_libre_par_defaut() -> int:
    dossier = DOSSIER_EXPORTS_INCUS if Path(DOSSIER_EXPORTS_INCUS).exists() else "/"
    return shutil.disk_usage(dossier).free


def _estimation_par_defaut(connection: sqlite3.Connection, incus, spark: sqlite3.Row) -> int | None:
    """Une BORNE HAUTE de ce qu'Incus écrira : l'usage du disque racine + les instantanés (§67.7 : `refer` +
    `usedbysnapshots`). `None` quand elle ne se mesure pas : on ne fait pas attendre sur une mesure inventée (§14.6)."""
    try:
        usage = int(incus.instance_state(spark["incus_name"])["disk"]["root"]["usage"])
    except Exception:  # noqa: BLE001
        return None
    instantanes = connection.execute("SELECT COALESCE(SUM(size_bytes), 0) FROM snapshot WHERE spark_id = ?", (spark["id"],)).fetchone()[0]
    return usage + int(instantanes)


# --- exécuter -------------------------------------------------------------------------------------------------------------------


def _cause(erreur: Exception) -> str:
    if isinstance(erreur, InstanceAbsente):
        return "instance_absente"
    if isinstance(erreur, IncusError):
        return "export"
    if isinstance(erreur, _Integrite):
        return "integrite"
    if isinstance(erreur, cible.CibleError):
        return "destination"
    if hasattr(erreur, "response"):
        code = s3._code(erreur)
        return "permission_ecriture" if code in ("AccessDenied", "AllAccessDisabled") else "envoi"
    # Un S3 qui ne répond pas (arrêté, injoignable, délai) lève une erreur de CONNEXION de `botocore`, pas une réponse du S3 :
    # c'est pourtant l'échec d'envoi par excellence — et ce qui doit faire basculer la destination après trois fois (§67.9).
    try:
        from botocore.exceptions import BotoCoreError

        if isinstance(erreur, BotoCoreError):
            return "envoi"
    except ImportError:  # pragma: no cover - `boto3` est une dépendance d'exécution
        pass
    return "interne"


def _journaliser(connection: sqlite3.Connection, ident: str, nom: str, spark_id: str, resultat: str, message: str,
                 payload: dict) -> None:
    with audit.acting_as("sauvegarde", audit.RUNTIME):
        audit.record(connection, "sauvegarde", "backup.generation", resultat, message, target_type="spark",
                     target_id=spark_id, payload={"generation": ident, "spark": nom, **payload})


def executer(connection: sqlite3.Connection, incus, cle_forge: "bytes | Callable[[], bytes]", ident: str, *,
             client_factory: Callable[[s3.Reglages], Any] | None = None, ca_bundle: str | None = None,
             espace_libre: Callable[[], int] | None = None, estimation: Callable[[sqlite3.Row], int | None] | None = None,
             taille_part: int | None = None, maintenant: Callable[[], datetime] | None = None,
             progres: Callable[[str, int], None] | None = None) -> dict | None:
    """Produit UNE génération `planifiée`. Rend son résultat, ou `None` si la Forge est occupée (une génération est déjà en cours).

    Les paramètres nommés sont des COUTURES pour les preuves — le client S3, l'espace libre, l'estimation, la taille de part ;
    la production n'en passe aucun, hormis `progres(génération, octets envoyés)` que le fil branche pour montrer l'envoi (§67.7). Ne lève jamais pour une panne d'Incus ou du S3 : une panne est UN RÉSULTAT (la génération
    passe à `échouée`, avec sa cause), pas un incident du fil qui l'a constatée.
    """
    maintenant = maintenant or _maintenant
    ligne = connection.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    if ligne is None or ligne["state"] != "planifiee":
        raise GenerationError(f"La génération {ident} n'est pas à produire (absente, ou déjà traitée).")
    nom, spark_id = ligne["spark_name"], ligne["spark_id"]
    spark = connection.execute("SELECT * FROM spark WHERE id = ?", (spark_id,)).fetchone()

    def echouer(erreur: Exception) -> dict:
        cause = _cause(erreur)
        reglages_connus = None
        try:
            reglages_connus = cible._reglages(connection.execute("SELECT * FROM backup_target").fetchone(),
                                              cle_forge() if callable(cle_forge) else cle_forge)
        except Exception:  # noqa: BLE001
            pass
        message = s3.caviarder(erreur, reglages_connus)
        connection.execute(
            "UPDATE backup_generation SET state = 'echouee', step = NULL, error_cause = ?, error_message = ? WHERE id = ?",
            (cause, message, ident))
        _journaliser(connection, ident, nom, spark_id, "error", f"La génération {ident} de « {nom} » a échoué ({cause}).",
                     {"cause": cause})
        return {"etat": "echouee", "id": ident, "cause": cause, "message": message}

    if spark is None:
        return echouer(InstanceAbsente(f"Le Spark « {nom} » n'existe plus au registre."))

    # --- l'espace de travail : faute de place la génération ATTEND — ce n'est pas un échec, et cela ne réveille personne
    requis = (estimation or (lambda s: _estimation_par_defaut(connection, incus, s)))(spark)
    libre = (espace_libre or _espace_libre_par_defaut)()
    if requis is not None and libre < requis:
        message = (f"Pas assez d'espace pour exporter « {nom} » : {libre} octets libres, {requis} nécessaires. "
                   "La génération attend.")
        connection.execute(
            "UPDATE backup_generation SET error_cause = 'espace', error_message = ?, next_attempt_at = ? WHERE id = ?",
            (message, _iso(maintenant() + ATTENTE_ESPACE), ident))
        return {"etat": "planifiee", "id": ident, "cause": "espace", "message": message}

    # --- la place sur la Forge : UNE génération à la fois, tenue par la base
    try:
        connection.execute(
            "UPDATE backup_generation SET state = 'en_cours', step = 'preparation', started_at = ?, attempts = attempts + 1,"
            " error_cause = NULL, error_message = NULL, next_attempt_at = NULL WHERE id = ? AND state = 'planifiee'",
            (_iso(maintenant()), ident))
    except sqlite3.IntegrityError:
        return None        # une autre génération est en cours : la plus ancienne demande d'abord, une à la fois

    envoi: _EnvoiParts | None = None
    try:
        cle_f = cle_forge() if callable(cle_forge) else cle_forge
        l = connection.execute("SELECT * FROM backup_target").fetchone()
        if not cible.peut_sauvegarder(connection):
            raise cible.CibleError(f"La destination ne peut pas recevoir de sauvegarde (état : {l['state']}).")
        reglages = cible._reglages(l, cle_f)
        cle = cible._cle_de_sauvegarde(l, cle_f)
        client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
        uid = cible.forge_uid(connection)
        base = f"{reglages.prefixe_forge(uid)}sparks/{nom}--{spark_id}/{ident}/"
        cle_export, cle_manifeste = f"{base}export.enc", f"{base}manifeste.enc"

        instantanes = [{"id": r["id"], "name": r["incus_name"], "created_at": r["created_at"], "size_bytes": r["size_bytes"],
                        "stateful": bool(r["stateful"])}
                       for r in connection.execute("SELECT * FROM snapshot WHERE spark_id = ? ORDER BY created_at, rowid", (spark_id,))]
        la_fiche = fiche.construire(connection, nom, cle_f)
        infos = (incus.server_info().get("environment") or {})

        # --- l'export, lu en flux, chiffré, envoyé par parts : rien ne passe par le disque de sparkd
        connection.execute("UPDATE backup_generation SET step = 'export' WHERE id = ?", (ident,))
        with incus.export_instance(spark["incus_name"] or nom) as flux:
            envoi = _EnvoiParts(client, reglages.bucket, cle_export, taille_part or taille_de_part(requis),
                                int(l["bandwidth_limit_mbit"] or 0),
                                lambda: connection.execute("UPDATE backup_generation SET step = 'envoi' WHERE id = ?", (ident,)),
                                (lambda octets: progres(ident, octets)) if progres else None)
            resultat = chiffrement.chiffrer_flux(cle, "export", ident, flux, envoi)
            envoi.terminer()
        envoi = None

        # --- la validation : la taille relue est celle qu'on a produite, PUIS le manifeste
        connection.execute("UPDATE backup_generation SET step = 'validation' WHERE id = ?", (ident,))
        relue = client.head_object(Bucket=reglages.bucket, Key=cle_export)["ContentLength"]
        if relue != resultat["size_encrypted"]:
            client.delete_object(Bucket=reglages.bucket, Key=cle_export)
            raise _Integrite(f"La taille relue ({relue}) n'est pas celle qui a été envoyée ({resultat['size_encrypted']}).")
        manifeste = fiche.construire_manifeste(
            generation_id=ident, forge_uid=uid, hostname=(connection.execute("SELECT hostname FROM forge WHERE id = 1").fetchone() or {"hostname": "inconnue"})["hostname"],
            incus_version=str(infos.get("server_version") or "inconnue"), zfs_version=str(infos.get("storage_version") or "inconnue"),
            options={"optimized": True, "compression": "none"}, size_plain=resultat["size_plain"],
            size_encrypted=resultat["size_encrypted"], sha256=resultat["sha256"], spark_state=spark["state"],
            snapshots=instantanes, fiche=la_fiche)
        chiffre = io.BytesIO()
        chiffrement.chiffrer_flux(cle, "manifeste", ident, io.BytesIO(fiche.serialiser_manifeste(manifeste)), chiffre)
        client.put_object(Bucket=reglages.bucket, Key=cle_manifeste, Body=chiffre.getvalue())   # EN DERNIER : il valide

        quand = _iso(maintenant())
        connection.execute(
            "UPDATE backup_generation SET state = 'validee', step = NULL, committed_at = ?, export_key = ?, manifest_key = ?,"
            " size_plain = ?, size_encrypted = ?, sha256 = ?, key_id = ?, incus_version = ?, zfs_version = ?, spark_state = ?"
            " WHERE id = ?",
            (quand, cle_export, cle_manifeste, resultat["size_plain"], resultat["size_encrypted"], resultat["sha256"],
             chiffrement.identifiant_de_cle(cle), manifeste["versions"]["incus"], manifeste["versions"]["zfs"],
             spark["state"], ident))
        for i in instantanes:
            connection.execute(
                "INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, size_bytes, stateful)"
                " VALUES (?, ?, ?, ?, ?, ?)", (ident, i["id"], i["name"], i["created_at"], i["size_bytes"], int(i["stateful"])))
        _journaliser(connection, ident, nom, spark_id, "ok",
                     f"La génération {ident} de « {nom} » est validée ({resultat['size_encrypted']} octets chiffrés).",
                     {"octets": resultat["size_encrypted"], "instantanes": len(instantanes)})
    except Exception as erreur:  # noqa: BLE001 — une panne est un RÉSULTAT : la génération passe à `échouée`, avec sa cause
        if envoi is not None:
            envoi.abandonner()
        return echouer(erreur)

    remplacees = _remplacer_les_anciennes(connection, client, reglages, ident, spark_id, nom,
                                          {i["id"] for i in instantanes})
    return {"etat": "validee", "id": ident, "octets": resultat["size_encrypted"], "remplacees": remplacees}


def _remplacer_les_anciennes(connection: sqlite3.Connection, client, reglages: s3.Reglages, ident: str, spark_id: str,
                             nom: str, nouvelle: set[str]) -> list[str]:
    """La règle de remplacement (§67.2), APRÈS la validation de la nouvelle : une ancienne n'est supprimée que si chaque
    instantané qu'elle porte figure aussi dans la nouvelle. Le manifeste part D'ABORD, l'export ensuite : une suppression
    interrompue laisse un orphelin signalé, jamais une génération qui ment. Un échec ici ne dégrade pas la nouvelle."""
    supprimees = []
    for ancienne in connection.execute(
            # Toute AUTRE génération validée de ce Spark est plus ancienne : elles sont sérielles (§67.7), et celle-ci vient
            # d'être validée. Comparer les identifiants serait fragile — deux générations dans la même seconde ne se
            # départagent que par un suffixe aléatoire.
            "SELECT id, export_key, manifest_key FROM backup_generation WHERE spark_id = ? AND state = 'validee' AND id != ?"
            " ORDER BY id", (spark_id, ident)).fetchall():
        portes = {r[0] for r in connection.execute(
            "SELECT snapshot_id FROM backup_generation_snapshot WHERE generation_id = ?", (ancienne["id"],))}
        if not fiche.ancienne_supprimable(portes, nouvelle):
            continue                       # elle porte seule un instantané : CONSERVÉE (seule la purge manuelle l'efface)
        try:
            client.delete_object(Bucket=reglages.bucket, Key=ancienne["manifest_key"])
            client.delete_object(Bucket=reglages.bucket, Key=ancienne["export_key"])
        except Exception:  # noqa: BLE001 — un orphelin possible, signalé par l'inventaire ; la nouvelle reste valide
            continue
        connection.execute("UPDATE backup_generation SET state = 'supprimee' WHERE id = ?", (ancienne["id"],))
        supprimees.append(ancienne["id"])
    return supprimees


# --- ce que l'on dit d'une génération ---------------------------------------------------------------------------------------


#: Les états de la destination où les marques sont rendues : elle a été FINALISÉE (§67.8). Masquer la marque en cas de panne cacherait
#: justement la croix qui prévient ; `non configurée` et `à finaliser` n'ont rien pu promettre.
DESTINATIONS_A_MARQUES = frozenset({"saine", "degradee", "desactivee"})
#: Les quatre marques (§67.8). Jamais de vert par anticipation (SPK-DS-29) : seule `sauvegarde` est verte.
MARQUES = ("sauvegarde", "non_sauvegarde", "en_cours", "destination_en_panne")


def _generation_courante(connection: sqlite3.Connection, spark_id: str, derniere_id: str | None) -> dict | None:
    """Le TRAVAIL d'un Spark : sa génération la plus récente qui n'est pas validée, postérieure à la dernière validée.

    Un échec plus ancien que la dernière génération validée n'est plus le travail du Spark : elle l'a dépassé.

    **« Postérieure » se lit à l'ORDRE DE LA DEMANDE (`rowid`), jamais à l'identifiant** : un identifiant se trie à la seconde, et
    deux générations de la même seconde ne se départagent que par un suffixe ALÉATOIRE — les ordonner par identifiant désignait au
    hasard « la dernière ». Un Spark n'a qu'une demande ouverte à la fois (la base le tient) et la Forge ne produit qu'une génération à
    la fois : l'ordre d'insertion est celui des demandes, et celui des validations.
    """
    ligne = connection.execute(
        "SELECT id, state, step, requested_at, started_at, attempts, error_cause, error_message, next_attempt_at "
        "FROM backup_generation WHERE spark_id = ? AND state IN ('planifiee', 'en_cours', 'echouee') "
        "AND rowid > COALESCE((SELECT rowid FROM backup_generation WHERE id = ?), 0) "
        "ORDER BY rowid DESC LIMIT 1", (spark_id, derniere_id)).fetchone()
    return dict(ligne) if ligne else None


def _marque(instantane: dict, derniere: sqlite3.Row | None, courante: dict | None, destination: sqlite3.Row) -> tuple[str, dict]:
    """La marque d'UN instantané et son détail. Priorité : `sauvegarde` > `en_cours` > `destination_en_panne` > `non_sauvegarde`.

    Un instantané couvert reste vert même si la destination tombe ensuite : l'archive existe. Une génération en cours l'emporte sur
    la panne : elle envoie, et c'est ce qui rétablira la destination (§67.9).
    """
    if instantane["saved"]:
        return "sauvegarde", {"generation": derniere["id"], "committed_at": derniere["committed_at"],
                              "size_encrypted": derniere["size_encrypted"], "key_id": derniere["key_id"]}
    en_cours = courante is not None and courante["state"] == "en_cours"
    # Les deux horodatages n'ont pas la même forme (`…+00:00` au registre des instantanés, `…Z` à celui des générations) : on compare
    # la seconde, les dix-neuf premiers caractères — la précision de la borne, dite au DAT §67.8.
    if en_cours and courante["started_at"] and (instantane["created_at"] or "")[:19] <= courante["started_at"][:19]:
        return "en_cours", {"generation": courante["id"], "step": courante["step"], "started_at": courante["started_at"],
                            "attempts": courante["attempts"]}
    if destination["state"] == "degradee":
        return "destination_en_panne", {"cause": destination["state_cause"], "since": destination["state_since"]}
    if destination["state"] == "desactivee":
        return "non_sauvegarde", {"raison": "desactivee"}
    if courante is None:
        return "non_sauvegarde", {"raison": "non_demande"}
    if en_cours:       # pris PENDANT l'export : la génération qui court ne le couvre pas, la suivante le fera (§67.7)
        return "non_sauvegarde", {"raison": "suivant", "generation": courante["id"]}
    if courante["state"] == "echouee":
        return "non_sauvegarde", {"raison": "echec", "generation": courante["id"], "cause": courante["error_cause"],
                                  "message": courante["error_message"], "next_attempt_at": courante["next_attempt_at"],
                                  "attempts": courante["attempts"]}
    if courante["error_cause"] == "espace":
        return "non_sauvegarde", {"raison": "espace", "generation": courante["id"], "message": courante["error_message"],
                                  "next_attempt_at": courante["next_attempt_at"]}
    return "non_sauvegarde", {"raison": "planifie", "generation": courante["id"], "next_attempt_at": courante["next_attempt_at"]}


def couverture(connection: sqlite3.Connection, spark_id: str) -> dict:
    """Ce que la dernière génération VALIDÉE d'un Spark couvre (§67.8) : à jour, en retard (de N instantanés), ou jamais.

    La coche d'un instantané est DÉRIVÉE, jamais stockée sur lui : il est sauvegardé si son identifiant figure dans la
    dernière génération validée de son Spark — et une génération n'est validée que lorsque son manifeste existe (écrit en
    dernier) : **rien n'est vert avant le manifeste**. Chaque instantané porte aussi sa MARQUE (`mark`) et son détail ; elles
    valent `None` tant que la destination n'est pas finalisée (`destination.visible`).
    """
    derniere = connection.execute(
        "SELECT id, committed_at, size_encrypted, key_id FROM backup_generation WHERE spark_id = ? AND state = 'validee' "
        "ORDER BY rowid DESC LIMIT 1", (spark_id,)).fetchone()
    instantanes = [dict(r) for r in connection.execute(
        "SELECT id, incus_name AS name, created_at FROM snapshot WHERE spark_id = ? ORDER BY created_at, rowid", (spark_id,))]
    couverts = {r[0] for r in connection.execute(
        "SELECT snapshot_id FROM backup_generation_snapshot WHERE generation_id = ?", (derniere["id"],))} if derniere else set()
    for i in instantanes:
        i["saved"] = i["id"] in couverts
    retard = [i for i in instantanes if not i["saved"]]
    if derniere is None:
        statut = "jamais"
    else:
        statut = "en_retard" if retard else "a_jour"

    destination = connection.execute("SELECT state, state_cause, state_since FROM backup_target WHERE id = 1").fetchone()
    visible = destination["state"] in DESTINATIONS_A_MARQUES
    courante = _generation_courante(connection, spark_id, derniere["id"] if derniere else None)
    for i in instantanes:
        i["mark"], i["detail"] = _marque(i, derniere, courante, destination) if visible else (None, None)
    return {"status": statut, "late_snapshots": len(retard), "last_generation": derniere["id"] if derniere else None,
            "last_committed_at": derniere["committed_at"] if derniere else None, "snapshots": instantanes,
            "destination": {"state": destination["state"], "visible": visible, "cause": destination["state_cause"],
                            "since": destination["state_since"]},
            "current": courante}


def derniere_sauvegarde(connection: sqlite3.Connection, spark_id: str) -> dict | None:
    """La dernière génération VALIDÉE d'un Spark — y compris d'un Spark qui n'existe plus : une génération vit aussi longtemps que son
    archive, pas que son Spark (§67.5). `None` si rien n'a jamais été validé. Aucun secret : des noms, des dates, des tailles.

    C'est ce que le message de sortie d'une destruction nomme (§67.8), et ce que la récupération rendra (§67.11).
    """
    g = connection.execute(
        "SELECT id, spark_id, spark_name, committed_at, size_encrypted, key_id FROM backup_generation "
        "WHERE spark_id = ? AND state = 'validee' ORDER BY rowid DESC LIMIT 1", (spark_id,)).fetchone()
    if g is None:
        return None
    return {"generation": g["id"], "spark_id": g["spark_id"], "spark_name": g["spark_name"], "committed_at": g["committed_at"],
            "size_encrypted": g["size_encrypted"], "key_id": g["key_id"],
            "snapshots": [r["name"] for r in connection.execute(
                "SELECT name FROM backup_generation_snapshot WHERE generation_id = ? ORDER BY created_at, name", (g["id"],))]}


def lister(connection: sqlite3.Connection, spark_id: str, limite: int = 50) -> list[dict]:
    """Les générations d'un Spark, de la plus récente à la plus ancienne. Aucun secret : les clés d'objets sont des chemins."""
    return [dict(r) for r in connection.execute(
        "SELECT id, state, step, origin, requested_at, started_at, committed_at, size_plain, size_encrypted, key_id, "
        "incus_version, zfs_version, spark_state, error_cause, error_message, attempts, next_attempt_at, deep_verified_at, deep_result, "
        "(SELECT COUNT(*) FROM backup_generation_snapshot s WHERE s.generation_id = g.id) AS snapshots "
        "FROM backup_generation g WHERE spark_id = ? ORDER BY rowid DESC LIMIT ?", (spark_id, limite))]


# --- le fil : une génération à la fois ------------------------------------------------------------------------------------------

#: Le pas du fil, en secondes. Il ne décide de rien d'autre que de la rapidité avec laquelle une demande est vue : `planifier`
#: le réveille aussitôt. Une constante écrite par la décision, pas un réglage (§67.13).
PAS_GENERATEUR = 30.0
ACTEUR = "sauvegarde"


class Generateur(threading.Thread):
    """Le fil qui produit les générations, UNE à la fois — la plus ancienne demande d'abord (§67.7).

    La file est la table `backup_generation` : une demande `planifiée` est une ligne, et un redémarrage de `sparkd` la
    retrouve. Comme l'historien, le veilleur, le SLA, la santé et la sonde de la destination : un fil `daemon` à connexion
    propre, qu'une panne n'arrête pas et qui ne bloque pas l'arrêt du service. Ce qu'il fait d'un échec — la reprise, les
    délais, le rappel — est l'objet de SPK-163.
    """

    def __init__(self, *, ouvrir, incus, cle_forge, pas: float = PAS_GENERATEUR, **coutures: Any) -> None:
        super().__init__(name="sparkd-generations", daemon=True)
        self._ouvrir, self._incus, self._cle, self._coutures = ouvrir, incus, cle_forge, coutures
        self.pas = pas
        self._arret = threading.Event()
        self._reveil = threading.Event()
        self.dernier: dict | None = None
        self.erreurs = 0
        #: La progression de l'envoi de la génération EN COURS : `{identifiant: octets envoyés}`. En mémoire du fil — elle ne survit pas
        #: à un redémarrage, et ce qui était en cours repart de zéro de toute façon (§67.7) : aucune colonne, aucune migration.
        self.progression: dict[str, int] = {}

    def _noter(self, ident: str, octets: int) -> None:
        self.progression[ident] = octets

    def arreter(self) -> None:
        self._arret.set()
        self._reveil.set()

    def reveiller(self) -> None:
        """Une demande vient d'être posée : inutile d'attendre le prochain pas."""
        self._reveil.set()

    def un_pas(self, maintenant: datetime | None = None) -> dict | None:
        """Sert la plus ancienne demande échue de la FILE (`sauvegarde_file`), sur une connexion à soi. Ne lève jamais."""
        from . import sauvegarde_file as file   # import tardif : `sauvegarde_file` importe ce module

        connexion = None
        try:
            connexion = self._ouvrir()
            with audit.acting_as(ACTEUR, audit.RUNTIME):
                self.dernier = file.un_pas(connexion, self._incus, self._cle, maintenant=maintenant,
                                           **{"progres": self._noter, **self._coutures})
            return self.dernier
        except Exception:  # noqa: BLE001 — le fil survit, l'erreur est comptée
            self.erreurs += 1
            return None
        finally:
            self.progression.clear()        # une seule génération à la fois : ce pas est fini, sa progression n'a plus d'objet
            if connexion is not None:
                connexion.close()

    def run(self) -> None:
        from . import sauvegarde_file as file

        try:   # `sparkd` repart : ce qui était en cours est mort avec le processus. On le remet en file (§67.7).
            connexion = self._ouvrir()
            try:
                file.reprendre_apres_redemarrage(connexion)
            finally:
                connexion.close()
        except Exception:  # noqa: BLE001 — le fil démarre quand même ; l'erreur est comptée
            self.erreurs += 1
        while not self._arret.is_set():
            self.un_pas()
            self._reveil.wait(self.pas)
            self._reveil.clear()

