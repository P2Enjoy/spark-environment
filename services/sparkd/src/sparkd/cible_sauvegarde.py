"""La destination de la sauvegarde externe : l'état, les gestes gardés, la clé, la sonde.

@spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (configurer, vérifier, rester vérifiée : les cinq
      états, le mot de passe de garde, la sonde horaire), §67.4 (la clé de sauvegarde : montrée une
      fois, retapée, conservée au coffre, réaffichée avec le mot de passe), §67.5 (le modèle),
      §67.9 (`backup.configure`, `backup.disable`, `backup.key_reveal` notifient) · §47.3.3 (le garde)
      · docs/SCHEMA.md §8 bis · CLAUDE.md §10 (la règle est appliquée côté serveur), §20 (aucun secret
      dans un journal ni une réponse)

La batterie V1–V12 est `destination_s3` ; le chiffrement et la clé sont `sauvegarde_chiffrement`. Ce
module est ce qui les tient ensemble au registre : quel est l'état de la destination, qui a le droit d'y
toucher, ce que l'on garde — et ce que l'on ne rend jamais.

**Rien n'est enregistré avant d'avoir été vérifié.** Une destination qui ne passe pas V1–V9 n'écrit pas au
registre : le rapport est rendu, la ligne reste ce qu'elle était. C'est le §67.6 — « saisie → rapport →
clé » : on ne propose pas une clé à garder pour une destination qui ne marche pas.

**Aucun secret ne sort.** La clé secrète et la clé de sauvegarde sont scellées par le coffre de la Forge
(`environnement.chiffrer`) dans des colonnes à elles ; l'identifiant d'accès est rendu masqué ; la clé de
sauvegarde ne se montre que deux fois — à sa génération, et sur demande avec le mot de passe de garde
(journalisé, notifié : c'est le seul geste qui la rend).
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from hashlib import scrypt
from secrets import compare_digest, token_hex
from urllib.parse import urlsplit

from . import audit, destination_s3 as s3, environnement, sauvegarde_chiffrement as chiffrement
from .db import transaction
from .protection import DEFAULT_PARAMS

#: La cadence de la sonde (§67.6) : une constante écrite par la décision, pas un réglage. L'écran affiche
#: l'échéance qui en découle.
SONDE_INTERVALLE = timedelta(hours=1)

ETATS = ("non_configuree", "a_finaliser", "saine", "degradee", "desactivee")

#: Les liaisons du chiffré à sa colonne (donnée associée) : un chiffré déplacé ne se déchiffre pas.
NOM_SECRET = "backup:secret_access_key"
NOM_CLE = "backup:key"

#: Ce qu'un appelant a le droit de poser à la configuration, et RIEN d'autre : accepter un champ inconnu
#: en silence laisserait croire qu'il a été pris.
CHAMPS = ("endpoint_url", "region", "bucket", "prefix", "addressing", "access_key_id", "secret_access_key")
CHAMPS_REQUIS = ("endpoint_url", "region", "bucket", "access_key_id")


class CibleError(RuntimeError):
    """`422` — la demande est refusée, et le message dit pourquoi."""


class MotDePasseRefuse(CibleError):
    """`403` — le garde du §67.6 n'a pas reconnu le mot de passe."""


class EtatIncompatible(CibleError):
    """`409` — le geste n'a pas de sens dans l'état où est la destination."""


class DestinationRefusee(CibleError):
    """`422` — la batterie a échoué : le rapport est joint, et rien n'a été enregistré."""

    def __init__(self, rapport: s3.Rapport) -> None:
        cause = rapport.cause or "inconnue"
        super().__init__(f"La destination ne passe pas la vérification ({cause}) : rien n'est enregistré.")
        self.rapport = rapport


def _maintenant() -> datetime:
    return datetime.now(timezone.utc)


def _iso(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def _ligne(connection: sqlite3.Connection) -> sqlite3.Row:
    ligne = connection.execute("SELECT * FROM backup_target WHERE id = 1").fetchone()
    if ligne is None:  # pragma: no cover - la migration 025 la pose
        raise CibleError("La ligne de la destination de sauvegarde est absente du registre.")
    return ligne


def forge_uid(connection: sqlite3.Connection) -> str:
    """L'identifiant stable de cette Forge, ou celui qu'on lui pose si la ligne `forge` n'existe pas encore."""
    ligne = connection.execute("SELECT uid FROM forge WHERE id = 1").fetchone()
    return ligne["uid"] if ligne and ligne["uid"] else "forge-non-relevee"


# --- le garde du §67.6 : le même mécanisme que les canaux (§47.3.3), un mot de passe à soi -----------------------


def _derive(mot: str, sel: str, params: dict) -> str:
    return scrypt(mot.encode("utf-8"), salt=bytes.fromhex(sel), n=int(params["n"]), r=int(params["r"]),
                  p=int(params["p"]), dklen=int(params["dklen"])).hex()


def exiger(connection: sqlite3.Connection, mot: str) -> None:
    """Le garde. **Le premier usage POSE le mot de passe** au lieu de refuser (§47.3.3).

    Un garde qu'il faut armer par un geste séparé ne l'est jamais. Le motif du §67.6 est celui du §47.3.3
    retourné : une destination est un CANAL DE SORTIE de tous les disques de la Forge — qui la redirige
    vers un bucket qu'il contrôle exfiltre tout.
    """
    l = _ligne(connection)
    if l["guard_hash"] is None:
        if not mot:
            raise MotDePasseRefuse(
                "Aucun mot de passe n'est encore fixé pour la sauvegarde externe. Celui que vous donnez ici "
                "sera le mot de passe, et il sera exigé pour toute modification ultérieure.")
        sel, params = token_hex(16), dict(DEFAULT_PARAMS)
        connection.execute(
            "UPDATE backup_target SET guard_hash = ?, guard_salt = ?, guard_params = ?, guard_set_at = ?"
            " WHERE id = 1", (_derive(mot, sel, params), sel, json.dumps(params), _iso(_maintenant())))
        return
    if not mot or not compare_digest(_derive(mot, l["guard_salt"], json.loads(l["guard_params"])), l["guard_hash"]):
        raise MotDePasseRefuse("Mot de passe refusé : la sauvegarde externe n'est pas modifiée.")


def controler_mot(connection: sqlite3.Connection, mot: str) -> None:
    """Le garde, EN LECTURE : refuse un mauvais mot de passe sans rien écrire, ne pose rien.

    Les gestes qui touchent le réseau (la batterie dure des secondes) contrôlent le mot de passe ici d'abord,
    font leur réseau HORS de toute transaction, puis ouvrent une transaction COURTE qui rappelle `exiger` —
    le registre n'est pas tenu en écriture pendant que le S3 répond, et le premier usage ne pose le mot de
    passe qu'avec le reste de l'écriture.
    """
    l = _ligne(connection)
    if l["guard_hash"] is None:
        if not mot:
            raise MotDePasseRefuse(
                "Aucun mot de passe n'est encore fixé pour la sauvegarde externe. Celui que vous donnez ici "
                "sera le mot de passe, et il sera exigé pour toute modification ultérieure.")
        return
    if not mot or not compare_digest(_derive(mot, l["guard_salt"], json.loads(l["guard_params"])), l["guard_hash"]):
        raise MotDePasseRefuse("Mot de passe refusé : la sauvegarde externe n'est pas modifiée.")


# --- lecture : jamais un secret ---------------------------------------------------------------------------------


def _masquer(identifiant: str | None) -> str | None:
    if not identifiant:
        return None
    return identifiant[:4] + "…" if len(identifiant) > 8 else "…"


def etat(connection: sqlite3.Connection) -> dict:
    """Ce que l'écran lit. **Aucun secret n'en sort** : ni la clé secrète, ni la clé de sauvegarde, ni le garde."""
    l = _ligne(connection)
    rapport = None
    if l["last_check_report"]:
        try:
            rapport = json.loads(l["last_check_report"])
        except ValueError:
            rapport = None
    configuree = l["state"] != "non_configuree"
    return {
        "state": l["state"], "state_since": l["state_since"], "state_cause": l["state_cause"],
        "configured": configuree,
        "forge_uid": forge_uid(connection),
        "endpoint_url": l["endpoint_url"], "region": l["region"], "bucket": l["bucket"], "prefix": l["prefix"] or "",
        "addressing": l["addressing"],
        "access_key_id": _masquer(l["access_key_id"]), "secret_set": bool(l["secret_key_enc"]),
        # §67.6 : `http` n'est admis que vers le local ou le privé, et se dit en permanence.
        "transport_clair": bool(l["endpoint_url"] and l["endpoint_url"].startswith("http://")),
        "key": {"id": l["backup_key_id"], "shown": l["backup_key_shown_at"] is not None,
                "confirmed": l["backup_key_confirmed_at"] is not None,
                "shown_at": l["backup_key_shown_at"], "confirmed_at": l["backup_key_confirmed_at"]},
        "bandwidth_limit_mbit": l["bandwidth_limit_mbit"],
        "last_check_at": l["last_check_at"], "next_check_at": l["next_check_at"], "last_ok_at": l["last_ok_at"],
        "report": rapport,
        "guard_set": l["guard_hash"] is not None, "guard_set_at": l["guard_set_at"],
        "probe_interval_seconds": int(SONDE_INTERVALLE.total_seconds()),
    }


def _reglages(l: sqlite3.Row, cle_forge: bytes) -> s3.Reglages:
    try:
        secret = environnement.dechiffrer(cle_forge, NOM_SECRET, l["secret_key_enc"])
    except Exception as e:  # noqa: BLE001 — une clé changée ou un chiffré corrompu : on le dit, sans le contenu
        raise CibleError("La clé secrète du S3 est illisible : la clé de la Forge a changé ou le registre est altéré. "
                         "Ressaisir la destination.") from e
    return s3.Reglages(endpoint_url=l["endpoint_url"], region=l["region"], bucket=l["bucket"],
                       access_key_id=l["access_key_id"], secret_access_key=secret, prefix=l["prefix"] or "",
                       addressing=l["addressing"])


def _cle_de_sauvegarde(l: sqlite3.Row, cle_forge: bytes) -> bytes | None:
    if not l["backup_key_enc"]:
        return None
    try:
        return bytes.fromhex(environnement.dechiffrer(cle_forge, NOM_CLE, l["backup_key_enc"]))
    except Exception as e:  # noqa: BLE001
        raise CibleError("La clé de sauvegarde est illisible : la clé de la Forge a changé ou le registre est altéré.") from e


def peut_sauvegarder(connection: sqlite3.Connection) -> bool:
    """La destination peut-elle recevoir (ou se voir demander) une génération ? **Saine**, ou **dégradée dont la clé est confirmée**.

    Une destination DÉGRADÉE n'est pas fermée : la reprise d'une génération est précisément ce qui la rétablit quand ses envois
    reviennent (§67.9) — la refuser ici la condamnerait à ne jamais guérir par un envoi. `à finaliser` (clé non confirmée),
    `désactivée` et `non configurée` ne reçoivent rien, et une dégradée dont la clé n'a jamais été confirmée non plus.
    """
    l = _ligne(connection)
    return l["state"] == "saine" or (l["state"] == "degradee" and l["backup_key_confirmed_at"] is not None)


def _etat_sain(l: sqlite3.Row) -> str:
    """Vérifiée : `saine` si la clé a été prouvée gardée, `a_finaliser` sinon (§67.4)."""
    return "saine" if l["backup_key_confirmed_at"] else "a_finaliser"


def _resume(rapport: s3.Rapport) -> dict:
    return {"reussi": rapport.reussi, "cause": rapport.cause,
            "avertissements": [v.code for v in rapport.avertissements]}


# --- le client S3 injectable : les preuves en passent un, la production n'en passe pas ------------------------------


ClientFactory = Callable[[s3.Reglages], object]


def _ecrire_identite(client, reglages: s3.Reglages, uid: str, hostname: str, cle: bytes) -> None:
    """`forge.json` (en clair : de quoi reconnaître une Forge avant d'avoir la clé) et le bloc de vérification."""
    base = reglages.racine()
    client.put_object(Bucket=reglages.bucket, Key=f"{reglages.prefixe_forge(uid)}forge.json", Body=json.dumps(
        {"format": 1, "uid": uid, "hostname": hostname, "created_at": _iso(_maintenant())},
        separators=(",", ":")).encode("utf-8"))
    client.put_object(Bucket=reglages.bucket, Key=f"{base}cles/{chiffrement.identifiant_de_cle(cle)}.verif",
                      Body=chiffrement.bloc_verif(cle))


def _hostname(connection: sqlite3.Connection) -> str:
    ligne = connection.execute("SELECT hostname FROM forge WHERE id = 1").fetchone()
    return ligne["hostname"] if ligne else "inconnue"


# --- configurer -------------------------------------------------------------------------------------------------------


def configurer(connection: sqlite3.Connection, cle_forge: bytes, body: dict, mot: str, acteur: str | None, *,
               client_factory: ClientFactory | None = None, ca_bundle: str | None = None) -> dict:
    """Pose ou change la destination : le mot de passe, puis la batterie, puis le registre.

    Rend `{"etat": …, "rapport": …, "cle": <la clé de sauvegarde, UNE SEULE FOIS, ou None>}`.

    **Le garde passe d'abord** (§67.6 : à chaque écriture). **Puis la batterie V1–V12 entière** : une
    destination qui échoue n'est PAS enregistrée — `DestinationRefusee` porte le rapport. **Puis** seulement
    le registre : les secrets scellés, la clé de sauvegarde générée à la première configuration (et montrée
    alors), l'état `a_finaliser` tant que la clé n'est pas prouvée gardée.

    Changer de destination **ne déplace pas** les archives (§67.6) : la clé reste la même, la confirmation
    aussi — un propriétaire qui a prouvé la garder n'a pas à la reprouver pour un autre bucket.
    """
    inconnus = [c for c in body if c not in CHAMPS]
    if inconnus:
        raise CibleError(f"Champs inconnus, refusés : {', '.join(sorted(inconnus))}. Les champs réglables sont : "
                         f"{', '.join(CHAMPS)}.")
    controler_mot(connection, mot)          # le garde d'abord : rien ne se tente sans lui
    courant = _ligne(connection)
    deja = courant["state"] != "non_configuree"

    def valeur(champ: str) -> str:
        brut = body[champ] if champ in body else (courant[champ] if deja else "")
        return str(brut or "").strip()

    manquants = [c for c in CHAMPS_REQUIS if not valeur(c)]
    # La clé secrète : saisie, ou — pour corriger un préfixe sans la retaper — celle déjà scellée.
    secret = str(body.get("secret_access_key") or "")
    if not secret:
        if not (deja and courant["secret_key_enc"]):
            manquants.append("secret_access_key")
        else:
            secret = _reglages(courant, cle_forge).secret_access_key
    if manquants:
        raise CibleError(f"Champs obligatoires manquants : {', '.join(manquants)}.")
    reglages = s3.Reglages(
        endpoint_url=valeur("endpoint_url"), region=valeur("region"), bucket=valeur("bucket"),
        access_key_id=valeur("access_key_id"), secret_access_key=secret, prefix=valeur("prefix"),
        addressing=valeur("addressing") or "auto")

    uid = forge_uid(connection)
    avant = etat(connection)
    # Le réseau d'abord, HORS de toute transaction : la batterie dure des secondes.
    rapport = s3.verifier(reglages, uid, complet=True, client_factory=client_factory, ca_bundle=ca_bundle)
    if not rapport.reussi:
        raise DestinationRefusee(rapport)
    cle = _cle_de_sauvegarde(courant, cle_forge) if deja else None
    montree = cle is None
    if montree:
        cle = chiffrement.generer_cle()
    client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
    try:
        _ecrire_identite(client, reglages, uid, _hostname(connection), cle)
    except Exception as e:  # noqa: BLE001 — la destination a passé V6 ; ne pas pouvoir y poser son identité est un échec
        raise CibleError("La destination accepte la sonde mais refuse l'écriture de l'identité de la Forge : "
                         f"{s3.caviarder(e, reglages)}") from e

    with transaction(connection):
        exiger(connection, mot)             # court : le premier usage pose le mot de passe AVEC cette écriture
        courant = _ligne(connection)
        maintenant = _maintenant()
        suivant = "saine" if courant["backup_key_confirmed_at"] else "a_finaliser"
        connection.execute(
            "UPDATE backup_target SET state = ?, state_since = ?, state_cause = NULL, endpoint_url = ?, region = ?,"
            " bucket = ?, prefix = ?, addressing = ?, access_key_id = ?, secret_key_enc = ?, backup_key_enc = ?,"
            " backup_key_id = ?, backup_key_shown_at = COALESCE(backup_key_shown_at, ?), last_check_at = ?,"
            " next_check_at = ?, last_ok_at = ?, last_check_report = ?, updated_at = ?, updated_by = ? WHERE id = 1",
            (suivant, _iso(maintenant), reglages.endpoint_url, reglages.region, reglages.bucket,
             reglages.prefixe_de_base(), reglages.addressing, reglages.access_key_id,
             environnement.chiffrer(cle_forge, NOM_SECRET, secret),
             environnement.chiffrer(cle_forge, NOM_CLE, cle.hex()), chiffrement.identifiant_de_cle(cle),
             _iso(maintenant) if montree else None, _iso(maintenant), _iso(maintenant + SONDE_INTERVALLE),
             _iso(maintenant), rapport.json(), _iso(maintenant), acteur))
        audit.record(
            connection, acteur, "backup.configure", "ok",
            f"Destination de sauvegarde externe réglée : {urlsplit(reglages.endpoint_url).hostname}, bucket "
            f"« {reglages.bucket} ».",
            target_type="forge", target_id="backup",
            # §67.9 : ni l'URL complète, ni une clé. L'hôte et le bucket suffisent à reconnaître la destination.
            payload={"hote": urlsplit(reglages.endpoint_url).hostname, "bucket": reglages.bucket,
                     "region": reglages.region, "etat_avant": avant["state"], "etat": suivant,
                     "avertissements": [v.code for v in rapport.avertissements]})
    return {"etat": etat(connection), "rapport": rapport.dict(),
            "cle": chiffrement.formater_cle(cle) if montree else None}


# --- la clé : retapée, réaffichée ---------------------------------------------------------------------------------------


def confirmer_cle(connection: sqlite3.Connection, cle_forge: bytes, texte: str, mot: str, acteur: str | None) -> dict:
    """Le propriétaire RETAPE la clé : preuve qu'il l'a gardée ailleurs que sur la Forge (§67.4).

    Une destination reste `a_finaliser` — aucun export — tant que ce geste n'a pas eu lieu. La clé retapée est
    comparée à celle du coffre ; une faute de frappe est attrapée par les caractères de contrôle avant même
    cette comparaison. **Le message ne cite jamais ce qui a été tapé.**
    """
    with transaction(connection):
        exiger(connection, mot)
        l = _ligne(connection)
        if l["state"] == "non_configuree" or not l["backup_key_enc"]:
            raise EtatIncompatible("Aucune destination n'est configurée : il n'y a pas de clé à confirmer.")
        try:
            tapee = chiffrement.lire_cle(texte)
        except chiffrement.CleInvalide as e:
            raise CibleError(str(e)) from e
        if not compare_digest(tapee, _cle_de_sauvegarde(l, cle_forge) or b""):
            raise CibleError("Cette clé n'est pas celle de la Forge : elle ne peut pas ouvrir ses archives.")
        maintenant = _iso(_maintenant())
        deja = l["backup_key_confirmed_at"]
        passe_a_saine = l["state"] == "a_finaliser"
        connection.execute(
            "UPDATE backup_target SET backup_key_confirmed_at = COALESCE(backup_key_confirmed_at, ?),"
            " state = CASE WHEN state = 'a_finaliser' THEN 'saine' ELSE state END,"
            " state_since = CASE WHEN state = 'a_finaliser' THEN ? ELSE state_since END,"
            " updated_at = ?, updated_by = ? WHERE id = 1", (maintenant, maintenant, maintenant, acteur))
        if not deja:
            audit.record(connection, acteur, "backup.key_confirm", "ok",
                         "La clé de sauvegarde a été retapée : le propriétaire a prouvé la garder.",
                         target_type="forge", target_id="backup",
                         payload={"cle": l["backup_key_id"], "etat": "saine" if passe_a_saine else l["state"]})
    return etat(connection)


def reveler_cle(connection: sqlite3.Connection, cle_forge: bytes, mot: str, acteur: str | None) -> dict:
    """Réaffiche la clé de sauvegarde, avec le mot de passe de garde. **Journalisé et notifié** (§67.4, §67.9) :
    c'est le seul geste qui la rend, et c'est elle qui ouvre toutes les archives."""
    with transaction(connection):
        exiger(connection, mot)
        l = _ligne(connection)
        cle = _cle_de_sauvegarde(l, cle_forge)
        if l["state"] == "non_configuree" or cle is None:
            raise EtatIncompatible("Aucune destination n'est configurée : il n'y a pas de clé à afficher.")
        audit.record(connection, acteur, "backup.key_reveal", "ok",
                     "La clé de sauvegarde a été réaffichée : elle ouvre toutes les archives.",
                     target_type="forge", target_id="backup", payload={"cle": l["backup_key_id"]})
    return {"cle": chiffrement.formater_cle(cle), "id": chiffrement.identifiant_de_cle(cle)}


# --- désactiver, réactiver, vérifier ---------------------------------------------------------------------------------------


def desactiver(connection: sqlite3.Connection, mot: str, acteur: str | None) -> dict:
    """Coupe le filet : les réglages sont gardés, plus aucune sauvegarde, plus aucune sonde (§67.6)."""
    with transaction(connection):
        exiger(connection, mot)
        l = _ligne(connection)
        if l["state"] == "non_configuree":
            raise EtatIncompatible("Aucune destination n'est configurée : il n'y a rien à désactiver.")
        if l["state"] == "desactivee":
            raise EtatIncompatible("La destination est déjà désactivée.")
        maintenant = _iso(_maintenant())
        connection.execute(
            "UPDATE backup_target SET state = 'desactivee', state_since = ?, state_cause = NULL,"
            " next_check_at = NULL, updated_at = ?, updated_by = ? WHERE id = 1", (maintenant, maintenant, acteur))
        audit.record(connection, acteur, "backup.disable", "ok",
                     "La sauvegarde externe est désactivée : plus aucune génération ne part, plus aucune sonde.",
                     target_type="forge", target_id="backup", payload={"etat_avant": l["state"]})
    return etat(connection)


#: Le plafond de débit de l'envoi, en Mbit/s : `0` = illimité. Une borne haute pour refuser une faute de frappe, pas une politique.
PLAFOND_MAX_MBIT = 100_000


def regler_plafond(connection: sqlite3.Connection, mot: str, mbit: object, acteur: str | None) -> dict:
    """Le plafond de débit de l'envoi (§67.6, §67.10). Gardé ; vaut dès la génération suivante ; ne notifie pas (§67.9).

    Il ne change ni vers où partent les disques ni leur sécurité : un réglage de confort, journalisé (`backup.settings`).
    """
    with transaction(connection):
        exiger(connection, mot)
        l = _ligne(connection)
        if l["state"] == "non_configuree":
            raise EtatIncompatible("Aucune destination n'est configurée : il n'y a pas de plafond à régler.")
        if not isinstance(mbit, int) or isinstance(mbit, bool) or not 0 <= mbit <= PLAFOND_MAX_MBIT:
            raise CibleError(f"Le plafond de débit est un entier de 0 (illimité) à {PLAFOND_MAX_MBIT} Mbit/s.")
        maintenant = _iso(_maintenant())
        connection.execute("UPDATE backup_target SET bandwidth_limit_mbit = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                           (mbit, maintenant, acteur))
        audit.record(connection, acteur, "backup.settings", "ok",
                     "Le plafond de débit de la sauvegarde externe est " + (f"réglé à {mbit} Mbit/s." if mbit else "levé (illimité)."),
                     target_type="forge", target_id="backup", payload={"bandwidth_limit_mbit": mbit, "avant": l["bandwidth_limit_mbit"]})
    return etat(connection)


def reactiver(connection: sqlite3.Connection, cle_forge: bytes, mot: str, acteur: str | None, *,
              client_factory: ClientFactory | None = None, ca_bundle: str | None = None) -> dict:
    """Rétablit une destination désactivée, **après l'avoir revérifiée** : on ne la déclare pas saine sur la foi
    de ce qu'elle était avant de s'éteindre (§67.6)."""
    controler_mot(connection, mot)
    l = _ligne(connection)
    if l["state"] != "desactivee":
        raise EtatIncompatible("La destination n'est pas désactivée.")
    rapport = s3.verifier(_reglages(l, cle_forge), forge_uid(connection), complet=False,
                          client_factory=client_factory, ca_bundle=ca_bundle)
    with transaction(connection):
        exiger(connection, mot)
        _appliquer_sonde(connection, _ligne(connection), rapport, forcer_etat=True)
        audit.record(connection, acteur, "backup.enable", "ok",
                     "La sauvegarde externe est réactivée.", target_type="forge", target_id="backup",
                     payload={"reussi": rapport.reussi, "cause": rapport.cause})
    return etat(connection)


def verifier_maintenant(connection: sqlite3.Connection, cle_forge: bytes, mot: str, acteur: str | None, *,
                        client_factory: ClientFactory | None = None, ca_bundle: str | None = None) -> dict:
    """« Vérifier maintenant » : la batterie ENTIÈRE, à la demande (§67.6). Gardée, comme toute écriture."""
    controler_mot(connection, mot)
    l = _ligne(connection)
    if l["state"] in ("non_configuree", "desactivee"):
        raise EtatIncompatible("La destination n'est pas active : il n'y a rien à vérifier.")
    rapport = s3.verifier(_reglages(l, cle_forge), forge_uid(connection), complet=True,
                          client_factory=client_factory, ca_bundle=ca_bundle)
    with transaction(connection):
        exiger(connection, mot)
        _appliquer_sonde(connection, _ligne(connection), rapport)
        audit.record(connection, acteur, "backup.verify", "ok", "La destination de sauvegarde a été vérifiée.",
                     target_type="forge", target_id="backup", payload=_resume(rapport))
    return {"etat": etat(connection), "rapport": rapport.dict()}


# --- la sonde -----------------------------------------------------------------------------------------------------------


#: Le rappel pendant une dégradation (§67.9) : toutes les 24 h, tant que la cause dure. Constante écrite par la décision.
RAPPEL = timedelta(hours=24)

#: Les causes d'échec d'une GÉNÉRATION qui disent quelque chose de la DESTINATION. Un export qui échoue (`export`), un Spark disparu
#: (`instance_absente`), faute de place (`espace`) ne disent rien du S3 : ils ne font pas basculer la destination.
CAUSES_DE_LA_DESTINATION = frozenset({"envoi", "permission_ecriture", "integrite", "destination"})
#: Combien d'échecs d'envoi CONSÉCUTIFS, tous Sparks confondus, font basculer la destination (§67.9). Un seul, d'un seul Spark, non.
ECHECS_CONSECUTIFS = 3


def _hote(l: sqlite3.Row) -> str:
    return urlsplit(l["endpoint_url"] or "").hostname or "inconnu"


def _signaler(connection: sqlite3.Connection, action: str, message: str, payload: dict) -> None:
    """Une ligne du RUNTIME (§36.4) : personne n'a demandé une panne. Ni URL complète ni clé — l'hôte du S3 suffit à la reconnaître
    (§67.9). Classée `runtime` EXPLICITEMENT : elle peut naître pendant la requête d'un humain (« Vérifier maintenant »), qui n'en
    est pas l'auteur."""
    audit.record(connection, "sauvegarde", action, "ok", message, target_type="forge", target_id="backup",
                 payload=payload, actor_class=audit.RUNTIME)


def _decrire_la_cause(cause: str | None, rapport: "s3.Rapport | None") -> str:
    if cause == "generations":
        return "trois envois de suite ont échoué"
    ligne = next((v for v in (rapport.verdicts if rapport else ()) if v.etat == s3.ECHEC and v.bloquant), None)
    return f"{cause or 'cause inconnue'}" + (f" — {ligne.message}" if ligne else "")


def _transition(connection: sqlite3.Connection, l: sqlite3.Row, avant: str, suivant: str, cause: str | None,
                rapport: "s3.Rapport | None", maintenant: datetime) -> bool:
    """Émet `backup.degraded` / `backup.healed` SUR TRANSITION, jamais à chaque tentative (§67.9) ; rend vrai si un message est parti.

    `saine`/`à finaliser` → `dégradée` : une panne, une fois. `dégradée` → `saine`/`à finaliser` : le rétablissement, une fois.
    Pendant la dégradation, un rappel toutes les 24 h — jamais plus : « un canal qui crie tout le temps n'est plus lu » (§47.2).
    Une destination qui sort de `désactivée` sans échouer n'est pas un rétablissement : elle n'était pas en panne.
    """
    en_panne = avant == "degradee"
    if suivant == "degradee" and not en_panne:
        _signaler(connection, "backup.degraded",
                  f"La destination de sauvegarde externe est DÉGRADÉE : {_decrire_la_cause(cause, rapport)} (hôte {_hote(l)}).",
                  {"cause": cause, "hote": _hote(l)})
        connection.execute("UPDATE backup_target SET last_reminder_at = ? WHERE id = 1", (_iso(maintenant),))
        return True
    if suivant != "degradee" and en_panne:
        _signaler(connection, "backup.healed", f"La destination de sauvegarde externe est RÉTABLIE (hôte {_hote(l)}).",
                  {"hote": _hote(l), "etait": l["state_cause"]})
        connection.execute("UPDATE backup_target SET last_reminder_at = NULL WHERE id = 1")
        return True
    if suivant == "degradee" and en_panne:
        dernier = l["last_reminder_at"] or l["state_since"]
        if dernier is None or dernier <= _iso(maintenant - RAPPEL):
            depuis = f" depuis {l['state_since']}" if l["state_since"] else ""
            _signaler(connection, "backup.degraded",
                      f"Rappel : la destination de sauvegarde externe est toujours dégradée{depuis} : "
                      f"{_decrire_la_cause(cause, rapport)} (hôte {_hote(l)}).",
                      {"cause": cause, "hote": _hote(l), "rappel": True})
            connection.execute("UPDATE backup_target SET last_reminder_at = ? WHERE id = 1", (_iso(maintenant),))
            return True
    return False


def basculer_apres_echecs_de_generation(connection: sqlite3.Connection, *, maintenant: datetime | None = None) -> bool:
    """Trois échecs d'ENVOI consécutifs, tous Sparks confondus, font basculer la destination (§67.9). Rend vrai si elle bascule.

    **Une génération échouée d'un seul Spark ne la fait pas basculer** — seule la sonde le fait, ou trois échecs de suite : c'est ce
    qui évite qu'un Spark cassé réveille le propriétaire pour une panne qui n'est pas celle du S3. Ne comptent que les causes qui disent
    quelque chose de la DESTINATION (`CAUSES_DE_LA_DESTINATION`) : un export qui échoue ou un Spark disparu n'en disent rien. Un succès
    entre deux remet le compte à zéro, par construction : on lit les trois dernières lignes de génération.
    """
    maintenant = maintenant or _maintenant()
    l = _ligne(connection)
    if l["state"] not in ("saine", "a_finaliser"):
        return False
    dernieres = connection.execute(
        "SELECT result, payload FROM audit_log WHERE action = 'backup.generation' ORDER BY id DESC LIMIT ?",
        (ECHECS_CONSECUTIFS,)).fetchall()
    if len(dernieres) < ECHECS_CONSECUTIFS:
        return False
    for ligne in dernieres:
        if ligne["result"] != "error":
            return False
        try:
            if (json.loads(ligne["payload"] or "{}").get("cause")) not in CAUSES_DE_LA_DESTINATION:
                return False
        except ValueError:
            return False
    avant = l["state"]
    connection.execute("UPDATE backup_target SET state = 'degradee', state_since = ?, state_cause = 'generations', updated_at = ? WHERE id = 1",
                       (_iso(maintenant), _iso(maintenant)))
    _transition(connection, _ligne(connection), avant, "degradee", "generations", None, maintenant)
    return True


def guerir_apres_generation(connection: sqlite3.Connection, *, maintenant: datetime | None = None) -> bool:
    """Une génération vient d'aboutir : une destination dégradée PAR SES ENVOIS est rétablie, sans attendre la sonde (§67.9).

    Une dégradation que la SONDE a constatée n'est pas levée ici : c'est elle qui la levera, en rejouant ses vérifications.
    """
    maintenant = maintenant or _maintenant()
    l = _ligne(connection)
    if l["state"] != "degradee" or l["state_cause"] != "generations":
        return False
    suivant = _etat_sain(l)
    connection.execute("UPDATE backup_target SET state = ?, state_since = ?, state_cause = NULL, updated_at = ? WHERE id = 1",
                       (suivant, _iso(maintenant), _iso(maintenant)))
    _transition(connection, l, "degradee", suivant, None, None, maintenant)
    return True


def _appliquer_sonde(connection: sqlite3.Connection, l: sqlite3.Row, rapport: s3.Rapport, *,
                     forcer_etat: bool = False, maintenant: datetime | None = None) -> None:
    """Range le rapport au registre et fait la TRANSITION d'état qu'il décide (§67.6), puis la DIT (§67.9).

    `saine → dégradée` quand une ligne bloquante échoue, avec sa cause typée et depuis quand ; `dégradée →
    saine` quand tout repasse. `a_finaliser` reste `a_finaliser` tant que la clé n'est pas confirmée : la
    sonde le vérifie, elle ne le finalise pas. Chaque transition envoie UN message ; la dégradation qui dure en
    envoie un rappel toutes les 24 h.
    """
    maintenant = maintenant or _maintenant()
    avant = l["state"]
    if rapport.reussi:
        suivant = _etat_sain(l)
        cause = None
    else:
        suivant, cause = "degradee", rapport.cause
    depuis = _iso(maintenant) if (suivant != avant or forcer_etat) else l["state_since"]
    connection.execute(
        "UPDATE backup_target SET state = ?, state_since = ?, state_cause = ?, last_check_at = ?, next_check_at = ?,"
        " last_ok_at = CASE WHEN ? THEN ? ELSE last_ok_at END, last_check_report = ?, updated_at = ? WHERE id = 1",
        (suivant, depuis, cause, _iso(maintenant), _iso(maintenant + SONDE_INTERVALLE),
         1 if rapport.reussi else 0, _iso(maintenant), rapport.json(), _iso(maintenant)))
    _transition(connection, l, avant, suivant, cause, rapport, maintenant)


def sonder(connection: sqlite3.Connection, cle_forge: "bytes | Callable[[], bytes]", *,
           maintenant: datetime | None = None,
           client_factory: ClientFactory | None = None, ca_bundle: str | None = None,
           forcer: bool = False) -> dict | None:
    """Un passage de la sonde horaire : V1–V9 sans la part de 5 Mio, le balayage, la transition d'état.

    Ne fait rien si la destination n'est pas à sonder (non configurée, désactivée) ou si l'échéance n'est pas
    venue — sauf `forcer`. Ne lève jamais pour une panne du S3 : une panne est UN RÉSULTAT (l'état devient
    `dégradée`), pas un incident du fil qui l'a constatée. Écrit au journal sous l'acteur `runtime` (§36.4) ;
    la notification de la transition est l'objet de SPK-163.
    """
    maintenant = maintenant or _maintenant()
    l = _ligne(connection)
    if l["state"] in ("non_configuree", "desactivee"):
        return None
    if not forcer and l["next_check_at"] and l["next_check_at"] > _iso(maintenant):
        return None
    # La clé se charge ICI, après les sorties sans objet : la charger la CRÉE au premier usage, et une Forge
    # sans destination (ou pas à l'échéance) n'a pas à en fabriquer une pour constater qu'elle n'a rien à faire.
    cle_forge = cle_forge() if callable(cle_forge) else cle_forge
    reglages = _reglages(l, cle_forge)
    uid = forge_uid(connection)
    # Le réseau se fait HORS de toute transaction : le registre n'est pas tenu pendant des secondes de S3.
    rapport = s3.verifier(reglages, uid, complet=False, client_factory=client_factory, ca_bundle=ca_bundle,
                          maintenant=lambda: maintenant)
    if rapport.reussi:
        try:
            client = (client_factory or (lambda r: s3.creer_client(r, ca_bundle=ca_bundle)))(reglages)
            s3.balayer_envois_abandonnes(client, reglages, uid, maintenant=lambda: maintenant)
        except Exception:  # noqa: BLE001, S110 — le balayage est un entretien : son échec ne dégrade pas une destination qui marche
            pass
    with transaction(connection):
        _appliquer_sonde(connection, _ligne(connection), rapport, maintenant=maintenant)
    return rapport.dict()


# --- le fil de la sonde -------------------------------------------------------------------------------------------------

#: Le pas du fil, en secondes. Il ne décide pas de la cadence de la sonde — c'est `next_check_at`, à l'heure —
#: seulement de la rapidité avec laquelle une échéance venue, ou une destination qu'on vient de rétablir, est vue.
PAS_SONDE = 60.0
ACTEUR = "sauvegarde"


class Sonde(threading.Thread):
    """La sonde horaire, sur son propre fil (§67.6 : « un fil de fond à connexion propre »).

    Comme l'historien, le veilleur, le planificateur du SLA et la santé : un fil `daemon`, qui ouvre SA
    connexion au registre (SQLite interdit d'en partager une), et qu'une panne n'arrête pas. Une panne est
    comptée et reprise au pas suivant. Ses écritures portent l'acteur `sauvegarde`, de classe `runtime`
    (§36.4) : personne ne les a demandées une à une.
    """

    def __init__(self, *, ouvrir, cle_forge, pas: float = PAS_SONDE):
        super().__init__(name="sparkd-sauvegarde", daemon=True)
        self._ouvrir = ouvrir
        self._cle = cle_forge
        self.pas = pas
        self._arret = threading.Event()
        self.dernier: dict | None = None
        self.erreurs = 0

    def arreter(self) -> None:
        self._arret.set()

    def un_pas(self, maintenant: datetime | None = None) -> dict | None:
        """Un passage complet, sur une connexion à soi. Ne lève jamais."""
        connexion = None
        try:
            connexion = self._ouvrir()
            with audit.acting_as(ACTEUR, audit.RUNTIME):
                self.dernier = sonder(connexion, self._cle, maintenant=maintenant)
            return self.dernier
        except Exception:  # noqa: BLE001 — le fil survit, l'erreur est comptée
            self.erreurs += 1
            return None
        finally:
            if connexion is not None:
                connexion.close()

    def run(self) -> None:
        while not self._arret.is_set():
            self.un_pas()
            self._arret.wait(self.pas)
