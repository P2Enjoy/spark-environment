"""Le chiffrement de la sauvegarde externe : la construction STREAM, et la clé de sauvegarde.

@spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.4 (tout ce qui part sur le S3 est chiffré par la Forge,
      avant l'envoi : la construction, la clé, le bloc de vérification) · §67.3 (`cles/<id>.verif`) ·
      §43.9.2 (AES-256-GCM, comme les secrets d'environnement) · §43.9.3 (l'empreinte : un HMAC)

**C'est la seule pièce de cryptographie que le produit assemble lui-même, et elle exige une relecture par une
personne qui n'est pas son auteur avant que SPK-162 ne passe `[x]`** (§67.4). Elle n'emploie que des
primitives de `cryptography` (HKDF-SHA256, AES-256-GCM) ; la construction est celle que `age` et Tink
emploient déjà, STREAM : le flux est coupé en segments de 1 Mio, chacun chiffré sous un nonce qui porte son
NUMÉRO et un drapeau « dernier segment ».

Ce que cela rend refusable, et que les preuves tiennent une à une : un segment **altéré**, deux segments
**permutés**, un flux **tronqué** (même coupé pile à une frontière de segment : c'est le rôle du drapeau),
un flux **prolongé**, une **mauvaise clé**, un objet **déplacé** d'un rôle ou d'une génération à une autre.

Format d'un objet chiffré (tout en octets, grand-boutiste) :

    MAGIC "SPKSAUV1" (8) | sel (16) | taille de segment (4) | len(rôle) (1) | rôle | len(génération) (1) | génération
    puis, pour chaque segment : chiffré (≤ taille de segment) ‖ étiquette GCM (16)

Tout l'en-tête est la **donnée associée** de chaque segment : le toucher refuse tout. La sous-clé est
`HKDF-SHA256(clé de sauvegarde, sel, info = "spark-sauvegarde/v1|<rôle>|<génération>")` : un objet n'a pas
la clé d'un autre, et un chiffré déplacé ne se déchiffre pas.

**Le message d'erreur est le même quelle que soit la cause.** Un message qui distinguerait « mauvaise clé »
de « segment altéré » serait un oracle pour qui peut essayer des clés. Et le destinataire d'un déchiffrement
qui lève **jette ce qu'il a reçu** : les segments déjà vérifiés ont été écrits, la suite ne l'a pas été.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import secrets
from typing import BinaryIO

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

MAGIC = b"SPKSAUV1"
#: Segments de 1 Mio (§67.4) : le tampon d'un chiffrement ou d'un déchiffrement tient dans cette taille.
SEGMENT = 1024 * 1024
TAILLE_CLE = 32
TAILLE_SEL = 16
TAILLE_ETIQUETTE = 16
#: Magic + sel + taille de segment : ce qui précède le rôle et la génération.
TAILLE_ENTETE_FIXE = len(MAGIC) + TAILLE_SEL + 4
ROLES = ("export", "manifeste", "verif")
#: Le « segment » d'un objet de vérification : ni une génération, ni une clé d'objet.
GENERATION_VERIF = "verif"
#: Ce que dit le bloc de vérification quand il se déchiffre : un texte connu (§67.4).
TEXTE_VERIF = b"spark-sauvegarde : cle verifiee"

_BORNE_SEGMENT = (1, 64 * 1024 * 1024)


class ErreurDechiffrement(Exception):
    """Archive illisible ou altérée. UN seul message : la cause ne se lit pas (voir le module)."""

    def __init__(self) -> None:
        super().__init__("Archive illisible ou altérée.")


class CleInvalide(ValueError):
    """Une clé de sauvegarde qui n'en est pas une. Le message ne cite jamais ce qui a été tapé."""


# --- l'en-tête et la sous-clé ----------------------------------------------------------------------------------


def _entete(role: str, generation: str, sel: bytes, segment: int) -> bytes:
    r, g = role.encode("utf-8"), generation.encode("utf-8")
    return (MAGIC + sel + segment.to_bytes(4, "big")
            + len(r).to_bytes(1, "big") + r + len(g).to_bytes(1, "big") + g)


def _lire_entete(source: BinaryIO) -> tuple[bytes, bytes, int, str, str]:
    """`(en-tête brut, sel, taille de segment, rôle, génération)` ; lève `ErreurDechiffrement`."""
    fixe = source.read(TAILLE_ENTETE_FIXE)
    if len(fixe) != TAILLE_ENTETE_FIXE or not fixe.startswith(MAGIC):
        raise ErreurDechiffrement()
    sel = fixe[len(MAGIC):len(MAGIC) + TAILLE_SEL]
    segment = int.from_bytes(fixe[-4:], "big")
    if not _BORNE_SEGMENT[0] <= segment <= _BORNE_SEGMENT[1]:
        raise ErreurDechiffrement()
    brut, textes = fixe, []
    for _ in range(2):                                  # le rôle, puis la génération
        taille = source.read(1)
        if len(taille) != 1:
            raise ErreurDechiffrement()
        corps = source.read(taille[0])
        if len(corps) != taille[0]:
            raise ErreurDechiffrement()
        brut += taille + corps
        try:
            textes.append(corps.decode("utf-8"))
        except UnicodeDecodeError as e:
            raise ErreurDechiffrement() from e
    return brut, sel, segment, textes[0], textes[1]


def longueur_entete(chiffre: bytes) -> int:
    """La longueur de l'en-tête d'un objet chiffré — pour les preuves qui découpent par segments."""
    flux = io.BytesIO(chiffre)
    return len(_lire_entete(flux)[0])


def _sous_cle(cle: bytes, sel: bytes, role: str, generation: str) -> bytes:
    info = f"spark-sauvegarde/v1|{role}|{generation}".encode("utf-8")
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=sel, info=info).derive(cle)


def _nonce(numero: int, dernier: bool) -> bytes:
    """Le numéro du segment sur 11 octets, puis un octet « dernier segment » (§67.4)."""
    return numero.to_bytes(11, "big") + (b"\x01" if dernier else b"\x00")


def _valider(cle: bytes, role: str, generation: str) -> None:
    if len(cle) != TAILLE_CLE:
        raise ValueError("La clé de sauvegarde fait 32 octets.")
    if role not in ROLES:
        raise ValueError(f"Rôle inconnu : {role!r}.")
    if not 0 < len(generation.encode("utf-8")) <= 255:
        raise ValueError("L'identifiant de génération est vide ou trop long.")


# --- chiffrer, déchiffrer ----------------------------------------------------------------------------------


def chiffrer_flux(cle: bytes, role: str, generation: str, source: BinaryIO, destination: BinaryIO, *,
                  segment: int = SEGMENT, sel: bytes | None = None) -> dict:
    """Chiffre `source` vers `destination`, segment par segment. Rend la taille et l'empreinte du CLAIR.

    `sel` n'est fourni que par les preuves (un format qu'on veut pouvoir épingler) ; en production il est
    tiré au hasard, et deux chiffrements du même clair diffèrent.
    """
    _valider(cle, role, generation)
    sel = sel if sel is not None else secrets.token_bytes(TAILLE_SEL)
    entete = _entete(role, generation, sel, segment)
    aead = AESGCM(_sous_cle(cle, sel, role, generation))
    destination.write(entete)
    ecrits, clair, empreinte = len(entete), 0, hashlib.sha256()
    courant = source.read(segment)
    numero = 0
    while True:
        suivant = source.read(segment)
        dernier = not suivant
        empreinte.update(courant)
        clair += len(courant)
        chiffre = aead.encrypt(_nonce(numero, dernier), courant, entete)
        destination.write(chiffre)
        ecrits += len(chiffre)
        if dernier:
            return {"size_plain": clair, "size_encrypted": ecrits, "sha256": empreinte.hexdigest()}
        courant, numero = suivant, numero + 1


def dechiffrer_flux(cle: bytes, role: str, generation: str, source: BinaryIO, destination: BinaryIO) -> dict:
    """Déchiffre `source` vers `destination`. Lève `ErreurDechiffrement` — toujours le même message.

    **Le destinataire jette ce qu'il a reçu si l'appel lève** : un segment n'est écrit qu'après avoir été
    authentifié, mais un flux tronqué ou prolongé ne se sait tel qu'à la fin.
    """
    _valider(cle, role, generation)
    entete, sel, segment, role_lu, generation_lue = _lire_entete(source)
    # Le rôle et la génération de l'en-tête doivent être CEUX qu'on attend : sinon un objet déplacé
    # serait refusé par la sous-clé — on le refuse d'abord, sans rien déchiffrer.
    if role_lu != role or generation_lue != generation:
        raise ErreurDechiffrement()
    aead = AESGCM(_sous_cle(cle, sel, role, generation))
    taille = segment + TAILLE_ETIQUETTE
    courant = source.read(taille)
    if not courant:
        raise ErreurDechiffrement()
    numero, clair, empreinte = 0, 0, hashlib.sha256()
    while True:
        suivant = source.read(taille)
        dernier = not suivant
        try:
            morceau = aead.decrypt(_nonce(numero, dernier), courant, entete)
        except InvalidTag as e:
            raise ErreurDechiffrement() from e
        empreinte.update(morceau)
        clair += len(morceau)
        destination.write(morceau)
        if dernier:
            return {"size_plain": clair, "sha256": empreinte.hexdigest()}
        courant, numero = suivant, numero + 1


# --- la clé de sauvegarde -----------------------------------------------------------------------------------------


def generer_cle() -> bytes:
    """32 octets aléatoires, tirés à la première configuration (§67.4)."""
    return secrets.token_bytes(TAILLE_CLE)


_ALPHABET = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")


def _controle(cle: bytes) -> str:
    """Quatre caractères qui attrapent une faute de frappe — pas une preuve d'intégrité cryptographique."""
    return base64.b32encode(hashlib.sha256(b"spark-sauvegarde/controle|" + cle).digest()).decode("ascii")[:4]


def formater_cle(cle: bytes) -> str:
    """La clé telle qu'on la montre : base32 en groupes de quatre, plus quatre caractères de contrôle."""
    if len(cle) != TAILLE_CLE:
        raise ValueError("La clé de sauvegarde fait 32 octets.")
    corps = base64.b32encode(cle).decode("ascii").rstrip("=") + _controle(cle)
    return "-".join(corps[i:i + 4] for i in range(0, len(corps), 4))


def lire_cle(texte: str) -> bytes:
    """Lit une clé retapée ou recollée : la casse, les espaces, les tirets et les retours sont indifférents.

    Une faute de frappe est attrapée par les caractères de contrôle. Le message ne cite JAMAIS ce qui a été
    tapé : une clé presque juste n'a pas à finir dans un journal.
    """
    brut = "".join(c for c in str(texte) if not c.isspace() and c != "-").upper()
    if len(brut) != 56 or not set(brut) <= _ALPHABET:
        raise CleInvalide("Ce n'est pas une clé de sauvegarde : 56 caractères attendus (lettres A–Z et chiffres 2–7).")
    try:
        cle = base64.b32decode(brut[:52] + "====")
    except ValueError as e:
        raise CleInvalide("Ce n'est pas une clé de sauvegarde.") from e
    if len(cle) != TAILLE_CLE or base64.b32encode(cle).decode("ascii").rstrip("=") != brut[:52]:
        raise CleInvalide("Ce n'est pas une clé de sauvegarde.")
    if not hmac.compare_digest(_controle(cle), brut[52:]):
        raise CleInvalide("Une faute s'est glissée dans la clé : les caractères de contrôle ne correspondent pas.")
    return cle


def identifiant_de_cle(cle: bytes) -> str:
    """Une empreinte HMAC tronquée (§43.9.3), calculée de la SEULE clé : une Forge neuve la recalcule d'une
    clé tapée avant de télécharger quoi que ce soit, et elle ne permet pas de retrouver la clé."""
    return hmac.new(cle, b"spark-sauvegarde/id-de-cle", hashlib.sha256).hexdigest()[:12]


def bloc_verif(cle: bytes) -> bytes:
    """`cles/<id>.verif` : un texte connu, chiffré. Une Forge neuve vérifie une clé tapée DESSUS, avant de
    télécharger une archive (§67.4)."""
    sortie = io.BytesIO()
    chiffrer_flux(cle, "verif", GENERATION_VERIF, io.BytesIO(TEXTE_VERIF), sortie)
    return sortie.getvalue()


def verifier_bloc(cle: bytes, bloc: bytes) -> bool:
    """Vrai si `cle` ouvre ce bloc et y lit le texte connu. Jamais d'exception : une mauvaise clé est un « non »."""
    try:
        sortie = io.BytesIO()
        dechiffrer_flux(cle, "verif", GENERATION_VERIF, io.BytesIO(bloc), sortie)
        return hmac.compare_digest(sortie.getvalue(), TEXTE_VERIF)
    except (ErreurDechiffrement, ValueError):
        return False
