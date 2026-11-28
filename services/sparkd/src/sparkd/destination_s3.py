"""La destination S3 d'une Forge : les réglages, le client, et la batterie de vérifications V1 à V12.

@spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (la destination : configurer, vérifier, rester
      vérifiée ; la batterie V1–V12 et ses causes typées), §67.3 (la disposition, l'envoi par parts,
      le balayage des envois abandonnés), §67.13 (le client S3 : boto3, tranché le 2026-11-28)
      · docs/SCHEMA.md §8 bis (`backup_target`) · docs/DESIGN_SYSTEM_APP.md SPK-DS-17 (le message du
      S3 tel quel, replié) · CLAUDE.md §10, §20 (aucun secret dans un message ni un journal)

Ce module ne touche NI au registre NI au réseau de la console : il reçoit des réglages et rend un
rapport. L'état de la destination, la sonde horaire et les routes sont ailleurs (livraison B).

**Une cause typée, un remède lisible, le message du S3 en dessous.** Chaque ligne de la batterie dit
ce qu'elle a établi, pourquoi elle a échoué sous un nom qui ne change pas (`signature`,
`permission_ecriture`…), et ce qu'il faut faire. Le message du S3 est gardé tel quel mais **caviardé**
(ni la clé secrète ni l'identifiant d'accès n'y survivent) et **borné**.

**Le client est une couture.** `creer_client` rend un client `boto3` ; la batterie ne connaît que les
appels qu'elle fait dessus, et une preuve peut lui en substituer un autre. Les sommes de contrôle par
défaut de `boto3` parlent à MinIO sans réglage ; contre le S3 du propriétaire, `when_required` se
posera peut-être — ce qui ne se découvre qu'avec la preuve réelle (§67.13).
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import re
import secrets
import socket
import ssl
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Callable
from urllib.parse import urlsplit

#: La racine commune à tout ce que le produit écrit sur le S3 (§67.3). Versionnée : un autre format
#: s'écrirait à côté, sans toucher à celui-ci.
RACINE = "spark-sauvegarde/v1"

MIO = 1024 * 1024
#: La plus petite part d'un envoi par parts qui n'est pas la dernière (`400 EntityTooSmall`, mesuré).
PART_MINIMALE = 5 * MIO

#: Ce que la décision fixe (§67.6) — constantes écrites, pas des réglages.
ECART_HORLOGE_AVERTI_S = 5 * 60
ECART_HORLOGE_BLOQUANT_S = 14 * 60
ECHEANCE_CERTIFICAT_AVERTIE_JOURS = 14
DELAI_CONNEXION_S = 10
#: Un envoi ouvert depuis plus longtemps est abandonné : le balayage l'annule (§67.3).
ENVOI_ABANDONNE_HEURES = 24

#: Ce que la fiche garde d'un message : de quoi diagnostiquer, rien qui puisse porter un secret.
MESSAGE_MAX = 300

ETATS_ADRESSAGE = ("auto", "path", "virtual")

# Les états d'un verdict. `non_execute` n'est pas un échec : la ligne n'a pas pu être jouée parce
# qu'une autre, dont elle dépend, a échoué (« ne pas avoir mesuré n'est pas avoir mesuré fautif »).
OK = "ok"
ECHEC = "echec"
AVERTISSEMENT = "avertissement"
NON_VERIFIABLE = "non_verifiable"
NON_EXECUTE = "non_execute"
INFORMATION = "information"


@dataclass(frozen=True)
class Reglages:
    """La destination telle que l'écran la saisit (§67.6).

    La clé secrète n'est jamais écrite dans une représentation : un `repr` qui la montrerait finirait
    dans un journal le jour où quelqu'un écrit `log.error(reglages)`.
    """

    endpoint_url: str
    region: str
    bucket: str
    access_key_id: str
    secret_access_key: str = field(repr=False)
    prefix: str = ""
    addressing: str = "auto"

    def prefixe_de_base(self) -> str:
        """Le préfixe facultatif, sans barre en tête ni en queue, ou `""`."""
        return self.prefix.strip("/")

    def racine(self) -> str:
        """`<préfixe>/spark-sauvegarde/v1/` — tout ce qui est écrit est dessous (§67.3)."""
        base = self.prefixe_de_base()
        return f"{base}/{RACINE}/" if base else f"{RACINE}/"

    def prefixe_forge(self, uid: str) -> str:
        """`…/forges/<uid_forge>/` : ce que CETTE Forge écrit, et seulement cela."""
        return f"{self.racine()}forges/{uid}/"


@dataclass(frozen=True)
class Verdict:
    """Une ligne de la batterie : verdict, cause typée, remède lisible, message du S3 replié."""

    code: str
    titre: str
    etat: str
    bloquant: bool
    cause: str | None = None
    message: str = ""
    remede: str = ""
    brut: str = ""
    #: Les faits que l'écran affiche à côté (échéance du certificat, écart d'horloge…).
    faits: dict = field(default_factory=dict)

    def dict(self) -> dict:
        return {"code": self.code, "titre": self.titre, "etat": self.etat, "bloquant": self.bloquant,
                "cause": self.cause, "message": self.message, "remede": self.remede,
                "brut": self.brut, "faits": self.faits}


@dataclass(frozen=True)
class Rapport:
    """Le rendu de la batterie : les douze lignes, et ce qu'elles décident ensemble."""

    verdicts: tuple[Verdict, ...]
    at: str

    @property
    def echecs_bloquants(self) -> list[Verdict]:
        return [v for v in self.verdicts if v.etat == ECHEC and v.bloquant]

    @property
    def reussi(self) -> bool:
        """Aucune ligne bloquante en échec. Un avertissement ou « non vérifiable » ne bloque pas."""
        return not self.echecs_bloquants

    @property
    def cause(self) -> str | None:
        """La cause de la PREMIÈRE ligne bloquante en échec — celle que l'écran montre d'abord."""
        premiers = self.echecs_bloquants
        return premiers[0].cause if premiers else None

    @property
    def avertissements(self) -> list[Verdict]:
        return [v for v in self.verdicts if v.etat == AVERTISSEMENT]

    def dict(self) -> dict:
        return {"at": self.at, "reussi": self.reussi, "cause": self.cause,
                "verdicts": [v.dict() for v in self.verdicts]}

    def json(self) -> str:
        """La forme gardée au registre : bornée (§21.4), jamais plus de quelques Kio."""
        return json.dumps(self.dict(), ensure_ascii=False, separators=(",", ":"))


# --- ce qui ne doit jamais sortir ----------------------------------------------------------------


def caviarder(texte: Any, reglages: Reglages | None = None, *, borne: int = MESSAGE_MAX) -> str:
    """Le message du S3, sans secret et borné (SPK-DS-17, CLAUDE.md §20).

    Un S3 peut renvoyer, dans son message, l'identifiant d'accès ou une partie de la requête signée :
    on retire la clé secrète, l'identifiant d'accès et toute signature, puis on borne.
    """
    brut = " ".join(str(texte).split())
    if reglages is not None:
        for secret in (reglages.secret_access_key, reglages.access_key_id):
            if secret:
                brut = brut.replace(secret, "***")
    brut = re.sub(r"(?i)(signature=)[0-9a-f]{16,}", r"\1***", brut)
    brut = re.sub(r"(?i)(x-amz-signature=)[0-9a-f]{16,}", r"\1***", brut)
    brut = re.sub(r"(?i)(credential=)[^/&\s]+", r"\1***", brut)
    return brut if len(brut) <= borne else brut[: borne - 1] + "…"


# --- le client -----------------------------------------------------------------------------------


def creer_client(reglages: Reglages, *, ca_bundle: str | None = None, delai_s: float = DELAI_CONNEXION_S):
    """Un client `boto3` pour ces réglages. `ca_bundle` : une autorité de plus pour un TLS auto-signé.

    Une seule tentative : la batterie veut la CAUSE d'un échec, pas sa version atténuée par des
    reprises qui cachent le premier message.
    """
    import boto3  # importé ici : le module se charge — et le préflight se lit — sans boto3 installé
    from botocore.config import Config

    return boto3.client(
        "s3",
        endpoint_url=reglages.endpoint_url,
        region_name=reglages.region,
        aws_access_key_id=reglages.access_key_id,
        aws_secret_access_key=reglages.secret_access_key,
        verify=ca_bundle if ca_bundle else True,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": reglages.addressing},
            retries={"max_attempts": 1},
            connect_timeout=delai_s,
            read_timeout=max(delai_s, 30),
        ),
    )


# --- V1 : l'adresse ------------------------------------------------------------------------------

#: Le nom d'un bucket S3 : 3 à 63 caractères, minuscules, chiffres, points et tirets, bornes alphanumériques.
_BUCKET = re.compile(r"^[a-z0-9][a-z0-9.\-]{1,61}[a-z0-9]$")


#: Ce que « local ou privé » veut dire ici, EXPLICITEMENT. `ipaddress.is_private` de Python range aussi les
#: plages réservées à la documentation (203.0.113.0/24…), les adresses partagées des opérateurs et d'autres :
#: pour une règle qui laisse passer du `http` non chiffré, une adresse routable sur Internet ne doit jamais
#: s'y glisser. Boucle locale, RFC 1918, lien-local, et ULA IPv6 — rien d'autre.
_RESEAUX_LOCAUX = tuple(ipaddress.ip_network(n) for n in (
    "127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16",
    "::1/128", "fc00::/7", "fe80::/10"))


def _locale(adresse: str) -> bool:
    ip = ipaddress.ip_address(adresse.split("%")[0])
    return any(ip in reseau for reseau in _RESEAUX_LOCAUX if reseau.version == ip.version)


def _adresse_locale_ou_privee(hote: str) -> bool | None:
    """Vrai si TOUTES les adresses de `hote` sont locales ou privées (§67.6) ; `None` s'il ne résout pas."""
    try:
        return _locale(hote)
    except ValueError:
        pass
    try:
        adresses = {i[4][0] for i in socket.getaddrinfo(hote, None)}
    except OSError:
        return None
    return bool(adresses) and all(_locale(a) for a in adresses)


def v1_adresse(reglages: Reglages) -> Verdict:
    """Le schéma est admis, l'hôte et le bucket sont plausibles (§67.6 V1).

    `https` toujours. **`http` n'est accepté que vers une adresse de boucle locale ou privée** — la pile de
    développement en a besoin — et dit alors, en permanence, que le transport n'est pas chiffré : c'est un
    fait visible, pas un interrupteur caché.
    """
    titre = "Adresse"
    try:
        morceaux = urlsplit(reglages.endpoint_url)
        hote = morceaux.hostname
    except ValueError:
        return Verdict("V1", titre, ECHEC, True, "adresse", "L'adresse du point d'accès n'est pas une URL.",
                       "Saisir une URL de la forme https://s3.exemple.org")
    if morceaux.scheme not in ("http", "https") or not hote:
        return Verdict("V1", titre, ECHEC, True, "adresse",
                       "L'adresse du point d'accès doit commencer par https:// et nommer un hôte.",
                       "Saisir une URL de la forme https://s3.exemple.org")
    if morceaux.username or morceaux.password:
        return Verdict("V1", titre, ECHEC, True, "adresse",
                       "L'adresse ne doit porter ni identifiant ni mot de passe.",
                       "Saisir l'identifiant d'accès et la clé secrète dans leurs champs, pas dans l'URL.")
    if morceaux.query or morceaux.fragment or morceaux.path not in ("", "/"):
        return Verdict("V1", titre, ECHEC, True, "adresse",
                       "L'adresse ne doit porter ni chemin, ni paramètres : le bucket se règle à part.",
                       "Retirer ce qui suit le nom d'hôte et le port.")
    if not _BUCKET.match(reglages.bucket or ""):
        return Verdict("V1", titre, ECHEC, True, "adresse",
                       "Le nom du bucket n'est pas un nom de bucket S3 (3 à 63 caractères : minuscules, "
                       "chiffres, points et tirets).", "Corriger le nom du bucket.")
    if not reglages.region:
        return Verdict("V1", titre, ECHEC, True, "adresse", "La région est vide.",
                       "Saisir la région du bucket, par exemple eu-west-3.")
    if reglages.addressing not in ETATS_ADRESSAGE:
        return Verdict("V1", titre, ECHEC, True, "adresse", "L'adressage doit être auto, path ou virtual.",
                       "Choisir l'un des trois.")
    if morceaux.scheme == "http":
        locale = _adresse_locale_ou_privee(hote)
        if not locale:
            return Verdict("V1", titre, ECHEC, True, "adresse",
                           "Un point d'accès en http n'est accepté que vers une adresse locale ou privée : "
                           "tout ce qui part sur le S3 d'un tiers doit passer par TLS.",
                           "Utiliser https://, ou une adresse de boucle locale ou privée pour un S3 interne.")
        return Verdict("V1", titre, AVERTISSEMENT, True, None,
                       "Transport non chiffré : ce point d'accès est joint en http, sur une adresse locale "
                       "ou privée.", "Acceptable pour un S3 interne ; jamais pour un fournisseur public.",
                       faits={"transport": "http"})
    return Verdict("V1", titre, OK, True, None, f"{hote}, bucket « {reglages.bucket} »")


# --- V2 : la joignabilité ------------------------------------------------------------------------


def v2_joignabilite(reglages: Reglages, *, ca_bundle: str | None = None, delai_s: float = DELAI_CONNEXION_S,
                    maintenant: Callable[[], datetime] | None = None) -> Verdict:
    """TCP puis TLS en `delai_s` secondes : la chaîne est valide, le nom conforme (§67.6 V2).

    **Mesuré** : un certificat auto-signé donne `CERTIFICATE_VERIFY_FAILED` ; parler `http` à un port TLS
    donne un `400` sans code — c'est V4 qui le voit, et son message le suppose.
    """
    titre = "Joignabilité"
    maintenant = maintenant or (lambda: datetime.now(timezone.utc))
    morceaux = urlsplit(reglages.endpoint_url)
    hote = morceaux.hostname
    port = morceaux.port or (443 if morceaux.scheme == "https" else 80)
    try:
        tcp = socket.create_connection((hote, port), timeout=delai_s)
    except socket.gaierror as e:
        return Verdict("V2", titre, ECHEC, True, "dns", f"« {hote} » ne se résout pas.",
                       "Vérifier le nom d'hôte et le DNS de la Forge.", caviarder(e, reglages))
    except (TimeoutError, socket.timeout) as e:
        return Verdict("V2", titre, ECHEC, True, "delai", f"Pas de réponse de {hote}:{port} en {delai_s:g} s.",
                       "Vérifier que le point d'accès est joignable depuis la Forge (pare-feu, routage).",
                       caviarder(e, reglages))
    except OSError as e:
        return Verdict("V2", titre, ECHEC, True, "connexion", f"{hote}:{port} refuse la connexion.",
                       "Vérifier le port et que le service écoute.", caviarder(e, reglages))
    try:
        if morceaux.scheme != "https":
            return Verdict("V2", titre, OK, True, None, f"{hote}:{port} répond (sans TLS)")
        contexte = ssl.create_default_context(cafile=ca_bundle) if ca_bundle else ssl.create_default_context()
        try:
            with contexte.wrap_socket(tcp, server_hostname=hote) as tls:
                certificat = tls.getpeercert()
        except (TimeoutError, socket.timeout) as e:
            return Verdict("V2", titre, ECHEC, True, "delai",
                           f"La négociation TLS avec {hote}:{port} dépasse {delai_s:g} s.",
                           "Vérifier que ce port parle TLS.", caviarder(e, reglages))
        except ssl.SSLError as e:
            return Verdict("V2", titre, ECHEC, True, "tls",
                           "Le certificat du point d'accès n'est pas reconnu (chaîne invalide, nom qui ne "
                           "correspond pas, ou certificat auto-signé).",
                           "Utiliser un certificat d'une autorité reconnue et dont le nom est celui de l'adresse.",
                           caviarder(e, reglages))
        except OSError as e:
            return Verdict("V2", titre, ECHEC, True, "connexion", f"{hote}:{port} coupe la connexion.",
                           "Vérifier que ce port parle TLS.", caviarder(e, reglages))
    finally:
        tcp.close()
    echeance = datetime.fromtimestamp(ssl.cert_time_to_seconds(certificat["notAfter"]), tz=timezone.utc)
    jours = (echeance - maintenant()).days
    faits = {"certificat_expire_le": echeance.date().isoformat(), "jours_restants": jours}
    if jours < ECHEANCE_CERTIFICAT_AVERTIE_JOURS:
        return Verdict("V2", titre, AVERTISSEMENT, True, None,
                       f"Le certificat expire dans {max(jours, 0)} jour(s).",
                       "Le renouveler côté fournisseur avant l'échéance.", faits=faits)
    return Verdict("V2", titre, OK, True, None, f"TLS valide, certificat jusqu'au {echeance.date().isoformat()}",
                   faits=faits)


# --- V3 : l'horloge ------------------------------------------------------------------------------


def v3_horloge(reglages: Reglages, *, ca_bundle: str | None = None, delai_s: float = DELAI_CONNEXION_S,
               maintenant: Callable[[], datetime] | None = None) -> Verdict:
    """L'écart entre l'horloge de la Forge et l'en-tête `Date` du S3 (§67.6 V3).

    **Mesuré** : ±14 minutes sont acceptées, ±16 refusées en `403 RequestTimeTooSkewed`. L'écran avertit
    dès 5 minutes ; au-delà de 14, le S3 refusera de toute façon : c'est un échec, avec son remède.
    """
    import httpx

    titre = "Horloge"
    maintenant = maintenant or (lambda: datetime.now(timezone.utc))
    try:
        reponse = httpx.get(reglages.endpoint_url, timeout=delai_s, follow_redirects=False,
                            verify=ssl.create_default_context(cafile=ca_bundle) if ca_bundle else True)
        date = parsedate_to_datetime(reponse.headers["Date"])
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as e:
        return Verdict("V3", titre, NON_VERIFIABLE, False, None,
                       "Le point d'accès ne rend pas d'en-tête Date lisible : l'écart d'horloge n'a pas pu être mesuré.",
                       "", caviarder(e, reglages))
    ecart = abs((maintenant() - date).total_seconds())
    faits = {"ecart_secondes": round(ecart)}
    if ecart > ECART_HORLOGE_BLOQUANT_S:
        return Verdict("V3", titre, ECHEC, True, "horloge",
                       f"L'horloge de la Forge diffère de {round(ecart / 60)} minutes de celle du S3 : il "
                       "refusera chaque requête signée.", "Resynchroniser l'horloge de la Forge (chrony, NTP).",
                       faits=faits)
    if ecart > ECART_HORLOGE_AVERTI_S:
        return Verdict("V3", titre, AVERTISSEMENT, True, None,
                       f"L'horloge de la Forge diffère de {round(ecart / 60)} minutes de celle du S3.",
                       "La resynchroniser avant que l'écart n'atteigne 14 minutes.", faits=faits)
    return Verdict("V3", titre, OK, True, None, f"écart de {round(ecart)} s", faits=faits)


# --- V4 à V9 : ce que le compte a le droit de faire -----------------------------------------------


def _code(erreur: Exception) -> str:
    """Le code S3 d'une `ClientError`, ou `""` : un `HEAD` n'en porte jamais (mesuré, §67.6 V4)."""
    reponse = getattr(erreur, "response", None) or {}
    return str((reponse.get("Error") or {}).get("Code") or "")


def _est_erreur_client(erreur: Exception) -> bool:
    return hasattr(erreur, "response") and isinstance(getattr(erreur, "response"), dict)


def _normaliser_region(valeur: str | None) -> str:
    """`GetBucketLocation` : vide = `us-east-1`, `EU` = `eu-west-1` (historique d'AWS)."""
    if not valeur:
        return "us-east-1"
    return "eu-west-1" if valeur == "EU" else valeur


def _echec(code: str, titre: str, cause: str, message: str, remede: str, erreur: Exception,
           reglages: Reglages, *, bloquant: bool = True) -> Verdict:
    return Verdict(code, titre, ECHEC, bloquant, cause, message, remede, caviarder(erreur, reglages))


def v4_identite(client, reglages: Reglages) -> Verdict:
    """Une requête GET signée est acceptée et sa réponse est comparée à la région (§67.6 V4).

    **Jamais un `HEAD`** : mesuré, il rend un `403` ou un `404` sans corps ni code — mauvaise clé secrète,
    identifiant inconnu et bucket absent y sont indiscernables. **La région se compare** : MinIO accepte
    une opération de bucket signée dans n'importe quelle région, mais `GetBucketLocation` rend la vraie.
    """
    titre = "Identité"
    try:
        rendu = client.get_bucket_location(Bucket=reglages.bucket)
    except Exception as e:  # noqa: BLE001 — chaque erreur de `boto3` est traduite en cause typée
        if not _est_erreur_client(e):
            # Mesuré : `http` vers un port TLS rend une réponse que `boto3` ne sait pas lire (« syntax error »),
            # pas une erreur S3. Le point d'accès attend peut-être du TLS : on le suppose, on ne l'affirme pas.
            if reglages.endpoint_url.startswith("http://"):
                return Verdict("V4", titre, ECHEC, True, "connexion",
                               "Le point d'accès n'a pas répondu comme un S3 : il attend peut-être du TLS.",
                               "Essayer https:// à la place de http://.", caviarder(e, reglages))
            return Verdict("V4", titre, ECHEC, True, "connexion", "La requête signée n'a pas abouti.",
                           "Vérifier l'adresse et la joignabilité.", caviarder(e, reglages))
        code = _code(e)
        if code == "InvalidAccessKeyId":
            return _echec("V4", titre, "authentification", "Le S3 ne connaît pas cet identifiant d'accès.",
                          "Vérifier l'identifiant d'accès, et qu'il appartient bien à ce fournisseur.", e, reglages)
        if code == "SignatureDoesNotMatch":
            return _echec("V4", titre, "signature", "La clé secrète ne correspond pas à l'identifiant d'accès.",
                          "Ressaisir la clé secrète ; vérifier qu'elle n'a ni espace ni retour à la ligne.",
                          e, reglages)
        if code == "RequestTimeTooSkewed":
            return _echec("V4", titre, "horloge", "Le S3 refuse l'heure de la requête.",
                          "Resynchroniser l'horloge de la Forge.", e, reglages)
        if code == "NoSuchBucket":
            return _echec("V4", titre, "bucket_introuvable", "Ce bucket n'existe pas.",
                          "Vérifier le nom du bucket et la région.", e, reglages)
        if code in ("AccessDenied", "AllAccessDisabled", "403", "Forbidden"):
            # Mesuré : un compte restreint rend `AccessDenied` pour un bucket absent comme pour un refus.
            return _echec("V4", titre, "bucket_introuvable",
                          "Le bucket est absent, ou ce compte n'a pas le droit de le lire : le S3 ne permet pas "
                          "de distinguer les deux avec un compte restreint.",
                          "Vérifier le nom du bucket, puis les droits du compte.", e, reglages)
        if code in ("", "400") and reglages.endpoint_url.startswith("http://"):
            return _echec("V4", titre, "connexion",
                          "Le point d'accès rend une erreur sans code : il attend peut-être du TLS.",
                          "Essayer https:// à la place de http://.", e, reglages)
        return _echec("V4", titre, "authentification", f"Le S3 refuse la requête ({code or 'sans code'}).",
                      "Vérifier l'identifiant, la clé secrète et le bucket.", e, reglages)
    annoncee = _normaliser_region(rendu.get("LocationConstraint"))
    if annoncee != reglages.region:
        return Verdict("V4", titre, ECHEC, True, "region",
                       f"Le bucket est en région « {annoncee} », la configuration dit « {reglages.region} ».",
                       f"Saisir la région « {annoncee} ».", faits={"region_annoncee": annoncee})
    return Verdict("V4", titre, OK, True, None, f"identifiant accepté, bucket en région {annoncee}",
                   faits={"region_annoncee": annoncee})


def v5_liste(client, reglages: Reglages) -> Verdict:
    titre = "Liste"
    try:
        client.list_objects_v2(Bucket=reglages.bucket, Prefix=reglages.racine(), MaxKeys=1)
    except Exception as e:  # noqa: BLE001
        return _echec("V5", titre, "permission_liste", "Ce compte ne peut pas lister le bucket sous ce préfixe.",
                      "Lui accorder s3:ListBucket sur le bucket.", e, reglages)
    return Verdict("V5", titre, OK, True, None, "liste du préfixe autorisée")


def _cle_sonde(reglages: Reglages, uid: str, identifiant: str) -> str:
    return f"{reglages.prefixe_forge(uid)}.sonde/{identifiant}"


def v6_ecriture(client, reglages: Reglages, cle: str, contenu: bytes) -> Verdict:
    titre = "Écriture"
    try:
        client.put_object(Bucket=reglages.bucket, Key=cle, Body=contenu)
    except Exception as e:  # noqa: BLE001
        return _echec("V6", titre, "permission_ecriture", "Ce compte ne peut pas écrire sous ce préfixe.",
                      "Lui accorder s3:PutObject sur le bucket.", e, reglages)
    return Verdict("V6", titre, OK, True, None, "écriture d'une sonde sous .sonde/")


def v7_relecture(client, reglages: Reglages, cle: str, contenu: bytes) -> Verdict:
    titre = "Relecture"
    try:
        rendu = client.get_object(Bucket=reglages.bucket, Key=cle)["Body"].read()
    except Exception as e:  # noqa: BLE001
        return _echec("V7", titre, "permission_lecture", "Ce compte ne peut pas relire ce qu'il a écrit.",
                      "Lui accorder s3:GetObject sur le bucket.", e, reglages)
    if hashlib.sha256(rendu).digest() != hashlib.sha256(contenu).digest():
        return Verdict("V7", titre, ECHEC, True, "integrite",
                       "Ce que le S3 rend n'est pas ce qui a été écrit.",
                       "Contacter le fournisseur : une destination qui altère les objets ne peut pas porter de sauvegarde.")
    return Verdict("V7", titre, OK, True, None, "relecture identique (SHA-256)")


def v8_envoi_par_parts(client, reglages: Reglages, cle: str, *, avec_part: bool) -> Verdict:
    """`CreateMultipartUpload`, une part de 5 Mio (à la configuration seulement), `Abort`, `List` (§67.6 V8).

    **Mesuré** : une part non finale de moins de 5 Mio est refusée (`400 EntityTooSmall`) ; un envoi dont
    l'erreur n'est pas rattrapée laisse ses parts facturées sur le S3 — d'où l'`Abort` obligatoire, et le
    balayage de la sonde (§67.3).
    """
    titre = "Envoi par parts"
    identifiant = None
    orphelin = False
    try:
        identifiant = client.create_multipart_upload(Bucket=reglages.bucket, Key=cle)["UploadId"]
        if avec_part:
            client.upload_part(Bucket=reglages.bucket, Key=cle, UploadId=identifiant, PartNumber=1,
                               Body=bytes(PART_MINIMALE))
        client.list_multipart_uploads(Bucket=reglages.bucket)
        client.abort_multipart_upload(Bucket=reglages.bucket, Key=cle, UploadId=identifiant)
        identifiant = None
    except Exception as e:  # noqa: BLE001
        if identifiant:
            try:  # ne jamais laisser de parts facturées sans objet
                client.abort_multipart_upload(Bucket=reglages.bucket, Key=cle, UploadId=identifiant)
            except Exception:  # noqa: BLE001 — l'échec d'origine est ce qu'on rapporte ; celui-ci se dit à part
                orphelin = True
        v = _echec("V8", titre, "permission_multipart", "Ce compte ne peut pas faire un envoi par parts.",
                   "Lui accorder s3:PutObject, s3:AbortMultipartUpload, s3:ListMultipartUploadParts et "
                   "s3:ListBucketMultipartUploads.", e, reglages)
        if not orphelin:
            return v
        # Un compte qui ne peut pas annuler laisse ses parts : elles sont facturées jusqu'à ce qu'un compte
        # plus large (ou le balayage de §67.3, qui a besoin du même droit) les annule. Le dire, c'est ce
        # qui évite de croire la sonde propre.
        return Verdict(v.code, v.titre, v.etat, v.bloquant, v.cause,
                       v.message + " Un envoi ouvert n'a pas pu être annulé : ses parts restent facturées.",
                       v.remede, v.brut, {"envoi_orphelin": cle})
    return Verdict("V8", titre, OK, True, None,
                   "envoi par parts ouvert, " + ("une part de 5 Mio envoyée, " if avec_part else "")
                   + "annulé, liste lisible")


def v9_suppression(client, reglages: Reglages, cle: str) -> Verdict:
    """`DeleteObject` de la sonde : sans lui, aucune génération ne se remplace (§67.6 V9)."""
    titre = "Suppression"
    try:
        client.delete_object(Bucket=reglages.bucket, Key=cle)
    except Exception as e:  # noqa: BLE001
        v = _echec("V9", titre, "permission_suppression",
                   "Ce compte ne peut pas supprimer : aucune génération ne pourra être remplacée.",
                   "Lui accorder s3:DeleteObject sur le bucket. La sonde écrite reste en place, orpheline.",
                   e, reglages)
        return Verdict(v.code, v.titre, v.etat, v.bloquant, v.cause, v.message, v.remede, v.brut,
                       {"sonde_orpheline": cle})
    return Verdict("V9", titre, OK, True, None, "suppression de la sonde")


def v10_versionnage(client, reglages: Reglages) -> Verdict:
    """Versionnage ou verrou d'objet actifs : supprimer ne libère alors pas l'espace (§67.6 V10)."""
    titre = "Versionnage et verrou"
    constats = []
    inaccessible = False
    try:
        if client.get_bucket_versioning(Bucket=reglages.bucket).get("Status") == "Enabled":
            constats.append("versionnage actif")
    except Exception:  # noqa: BLE001
        inaccessible = True
    try:
        verrou = client.get_object_lock_configuration(Bucket=reglages.bucket)
        if (verrou.get("ObjectLockConfiguration") or {}).get("ObjectLockEnabled") == "Enabled":
            constats.append("verrou d'objet actif")
    except Exception as e:  # noqa: BLE001
        if _code(e) not in ("ObjectLockConfigurationNotFoundError", "NoSuchObjectLockConfiguration"):
            inaccessible = True
    if constats:
        return Verdict("V10", titre, AVERTISSEMENT, False, None,
                       " ; ".join(constats).capitalize() + " : supprimer une génération ne libère pas l'espace.",
                       "Régler une règle de cycle de vie qui purge les anciennes versions, ou accepter le coût.")
    if inaccessible:
        return Verdict("V10", titre, NON_VERIFIABLE, False, None,
                       "Ce compte ne peut pas lire le versionnage du bucket : non vérifiable.", "")
    return Verdict("V10", titre, OK, False, None, "ni versionnage ni verrou d'objet")


def v11_exposition(client, reglages: Reglages) -> Verdict:
    """Un bucket public est un avertissement fort : les archives sont chiffrées, pas leurs noms (§67.6 V11)."""
    titre = "Exposition publique"
    try:
        publique = client.get_bucket_policy_status(Bucket=reglages.bucket)["PolicyStatus"]["IsPublic"]
    except Exception:  # noqa: BLE001
        return Verdict("V11", titre, NON_VERIFIABLE, False, None,
                       "L'exposition publique du bucket n'a pas pu être lue : non vérifiable.", "")
    if publique:
        return Verdict("V11", titre, AVERTISSEMENT, False, None,
                       "Ce bucket est public : le contenu des archives est chiffré, mais leurs noms, "
                       "dates et tailles sont lisibles de tous.", "Rendre le bucket privé côté fournisseur.")
    return Verdict("V11", titre, OK, False, None, "bucket privé")


def v12_limites() -> Verdict:
    """Ce qui ne se vérifie pas : l'écran le dit, au lieu de laisser croire qu'il le sait (§67.6 V12)."""
    return Verdict("V12", "Ce qui ne se vérifie pas", INFORMATION, False, None,
                   "L'espace libre et le quota du fournisseur ne se lisent pas par l'API S3 : la Forge ne sait "
                   "pas combien il reste, et le dira le jour où une écriture sera refusée pour cette raison.", "")


# --- la batterie ---------------------------------------------------------------------------------


def _non_execute(code: str, titre: str, parce_que: str) -> Verdict:
    return Verdict(code, titre, NON_EXECUTE, False, None, f"Non exécuté : {parce_que}.", "")


def verifier(reglages: Reglages, uid_forge: str, *, complet: bool = True,
             client_factory: Callable[[Reglages], Any] | None = None,
             ca_bundle: str | None = None, delai_s: float = DELAI_CONNEXION_S,
             maintenant: Callable[[], datetime] | None = None) -> Rapport:
    """Joue V1 à V12 et rend le rapport (§67.6).

    `complet=True` : à la configuration et à la demande, avec la part de 5 Mio de V8. `complet=False` :
    la sonde horaire — V1 à V9 sans cette part. **Aucune écriture hors de `.sonde/`** ; la sonde est
    supprimée, et celle qui ne part pas est signalée orpheline (V9).

    V1 à V4 conditionnent le reste : un échec bloquant arrête la batterie et les lignes suivantes sont
    `non_execute` — jamais « en échec » : on n'a pas mesuré, on ne l'a pas trouvée fautive. V5 à V9 sont
    ensuite indépendantes, sauf que V7 et V9 lisent et suppriment ce que V6 a écrit.
    """
    maintenant = maintenant or (lambda: datetime.now(timezone.utc))
    at = maintenant().strftime("%Y-%m-%dT%H:%M:%SZ")
    verdicts: list[Verdict] = []

    def ajouter(v: Verdict) -> bool:
        verdicts.append(v)
        return not (v.etat == ECHEC and v.bloquant)

    titres = {"V1": "Adresse", "V2": "Joignabilité", "V3": "Horloge", "V4": "Identité", "V5": "Liste",
              "V6": "Écriture", "V7": "Relecture", "V8": "Envoi par parts", "V9": "Suppression",
              "V10": "Versionnage et verrou", "V11": "Exposition publique"}

    def completer(depuis: int, parce_que: str) -> None:
        for numero in range(depuis, 12):
            code = f"V{numero}"
            verdicts.append(_non_execute(code, titres[code], parce_que))
        verdicts.append(v12_limites())

    if not ajouter(v1_adresse(reglages)):
        completer(2, "l'adresse (V1) est refusée")
        return Rapport(tuple(verdicts), at)
    if not ajouter(v2_joignabilite(reglages, ca_bundle=ca_bundle, delai_s=delai_s, maintenant=maintenant)):
        completer(3, "le point d'accès n'est pas joignable (V2)")
        return Rapport(tuple(verdicts), at)
    if not ajouter(v3_horloge(reglages, ca_bundle=ca_bundle, delai_s=delai_s, maintenant=maintenant)):
        completer(4, "l'horloge de la Forge est trop éloignée (V3)")
        return Rapport(tuple(verdicts), at)

    client = (client_factory or (lambda r: creer_client(r, ca_bundle=ca_bundle, delai_s=delai_s)))(reglages)
    if not ajouter(v4_identite(client, reglages)):
        completer(5, "l'identité n'est pas établie (V4)")
        return Rapport(tuple(verdicts), at)

    ajouter(v5_liste(client, reglages))
    identifiant = secrets.token_hex(8)
    contenu = secrets.token_bytes(64)
    cle = _cle_sonde(reglages, uid_forge, identifiant)
    ecrit = ajouter(v6_ecriture(client, reglages, cle, contenu))
    if ecrit:
        ajouter(v7_relecture(client, reglages, cle, contenu))
    else:
        verdicts.append(_non_execute("V7", titres["V7"], "rien n'a pu être écrit (V6)"))
    ajouter(v8_envoi_par_parts(client, reglages, _cle_sonde(reglages, uid_forge, f"{identifiant}.parts"),
                               avec_part=complet))
    if ecrit:
        ajouter(v9_suppression(client, reglages, cle))
    else:
        verdicts.append(_non_execute("V9", titres["V9"], "rien n'a été écrit à supprimer (V6)"))
    verdicts.append(v10_versionnage(client, reglages))
    verdicts.append(v11_exposition(client, reglages))
    verdicts.append(v12_limites())
    return Rapport(tuple(verdicts), at)


# --- le balayage des envois abandonnés (§67.3) -----------------------------------------------------


def balayer_envois_abandonnes(client, reglages: Reglages, uid_forge: str, *,
                              maintenant: Callable[[], datetime] | None = None) -> int:
    """Annule les envois par parts ouverts depuis plus de 24 h SOUS le préfixe de cette Forge.

    **Le préfixe n'est pas passé au S3** : mesuré sur MinIO, un préfixe qui finit par `/` ne rend RIEN, et
    un balayage qui s'y fie se déclare propre en laissant les orphelins. On liste tout, on filtre ici —
    et l'on ne touche jamais à un envoi qui n'est pas sous notre préfixe : un autre locataire du bucket
    a les siens.
    """
    maintenant = maintenant or (lambda: datetime.now(timezone.utc))
    seuil = maintenant() - timedelta(hours=ENVOI_ABANDONNE_HEURES)
    prefixe = reglages.prefixe_forge(uid_forge)
    annules = 0
    marqueur: dict = {}
    while True:
        page = client.list_multipart_uploads(Bucket=reglages.bucket, **marqueur)
        for envoi in page.get("Uploads", []):
            if envoi["Key"].startswith(prefixe) and envoi["Initiated"] < seuil:
                client.abort_multipart_upload(Bucket=reglages.bucket, Key=envoi["Key"], UploadId=envoi["UploadId"])
                annules += 1
        if not page.get("IsTruncated"):
            return annules
        marqueur = {"KeyMarker": page.get("NextKeyMarker"), "UploadIdMarker": page.get("NextUploadIdMarker")}
