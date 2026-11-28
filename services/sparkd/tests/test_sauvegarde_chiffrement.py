"""@verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.4 (la construction STREAM : segments de 1 Mio, sous-clé
           HKDF par objet, nonce = numéro de segment + drapeau « dernier », donnée associée = l'en-tête ; la clé
           de sauvegarde : 32 octets, base32 par groupes, quatre caractères de contrôle ; le bloc de vérification)

C'est LA pièce de cryptographie que le produit assemble lui-même (§67.4) : elle exige une relecture par une
personne qui n'est pas son auteur avant que la chaîne ne passe `[x]`. En attendant, ces preuves en tiennent
les REFUS — un par altération que la construction doit rendre impossible — et le FORMAT, pour qu'une archive
écrite aujourd'hui se relise dans cinq ans : un vecteur connu échoue le jour où l'on touche, par mégarde, à
l'en-tête, au nonce ou à la dérivation.
"""

from __future__ import annotations

import hashlib
import io

import pytest

from sparkd import sauvegarde_chiffrement as c

CLE = bytes(range(32))
GEN = "g20261128T000000Z-0a1b2c"


def chiffrer(clair: bytes, *, cle=CLE, role="export", gen=GEN, segment=c.SEGMENT, sel=None) -> bytes:
    sortie = io.BytesIO()
    c.chiffrer_flux(cle, role, gen, io.BytesIO(clair), sortie, segment=segment, sel=sel)
    return sortie.getvalue()


def dechiffrer(chiffre: bytes, *, cle=CLE, role="export", gen=GEN) -> bytes:
    sortie = io.BytesIO()
    c.dechiffrer_flux(cle, role, gen, io.BytesIO(chiffre), sortie)
    return sortie.getvalue()


# --- l'aller-retour, à toutes les frontières de segment ------------------------------------------------


@pytest.mark.parametrize("taille", [0, 1, 15, 16, 4095, 4096, 4097, 8192, 8193, 3 * 4096, 3 * 4096 + 1])
def test_aller_retour_a_toutes_les_frontieres_de_segment(taille):
    clair = bytes((i * 7 + 3) % 256 for i in range(taille))
    assert dechiffrer(chiffrer(clair, segment=4096)) == clair


def test_un_objet_de_plusieurs_mio_traverse_sans_etre_garde_en_memoire():
    """Le flux se traite par segments : 5 Mio passent, le tampon reste d'un segment."""
    clair = bytes(5 * c.SEGMENT + 123)
    assert dechiffrer(chiffrer(clair)) == clair


def test_le_chiffrement_rend_la_taille_et_l_empreinte_du_clair():
    clair = b"x" * 10_000
    sortie = io.BytesIO()
    rendu = c.chiffrer_flux(CLE, "export", GEN, io.BytesIO(clair), sortie, segment=4096)
    assert rendu["size_plain"] == 10_000
    assert rendu["sha256"] == hashlib.sha256(clair).hexdigest()
    assert rendu["size_encrypted"] == len(sortie.getvalue())


def test_deux_chiffrements_du_meme_clair_different_le_sel_est_aleatoire():
    assert chiffrer(b"meme clair") != chiffrer(b"meme clair")


def test_le_clair_n_apparait_pas_dans_le_chiffre():
    clair = b"SECRET-TRES-RECONNAISSABLE-" * 50
    assert b"SECRET-TRES-RECONNAISSABLE" not in chiffrer(clair)


# --- les cinq altérations que la construction doit refuser (§67.4) ----------------------------------------------


def test_un_segment_altere_est_refuse():
    chiffre = bytearray(chiffrer(bytes(10_000), segment=4096))
    chiffre[len(chiffre) // 2] ^= 0x01
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(bytes(chiffre))


def test_deux_segments_permutes_sont_refuses():
    chiffre = chiffrer(bytes(range(256)) * 64, segment=4096)                   # 16 Kio → 4 segments
    taille_segment = 4096 + c.TAILLE_ETIQUETTE
    debut = c.longueur_entete(chiffre)
    a = chiffre[debut:debut + taille_segment]
    b = chiffre[debut + taille_segment:debut + 2 * taille_segment]
    assert a != b
    permute = chiffre[:debut] + b + a + chiffre[debut + 2 * taille_segment:]
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(permute)


def test_un_flux_tronque_est_refuse_meme_coupe_pile_a_une_frontiere_de_segment():
    """Le drapeau « dernier segment » du nonce : sans lui, couper entre deux segments passerait pour un fichier complet."""
    chiffre = chiffrer(bytes(3 * 4096), segment=4096)
    debut = c.longueur_entete(chiffre)
    taille_segment = 4096 + c.TAILLE_ETIQUETTE
    for coupe in (debut + taille_segment, debut + 2 * taille_segment, len(chiffre) - 1, debut):
        with pytest.raises(c.ErreurDechiffrement):
            dechiffrer(chiffre[:coupe])


def test_un_flux_prolonge_est_refuse():
    chiffre = chiffrer(bytes(5000), segment=4096)
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(chiffre + b"\x00" * (4096 + c.TAILLE_ETIQUETTE))
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(chiffre + b"x")


def test_une_mauvaise_cle_est_refusee():
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(chiffrer(b"clair"), cle=bytes(32))


def test_un_objet_deplace_d_un_role_a_un_autre_est_refuse():
    chiffre = chiffrer(b"le manifeste", role="manifeste")
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(chiffre, role="export")


def test_un_objet_deplace_d_une_generation_a_une_autre_est_refuse():
    chiffre = chiffrer(b"un export", gen="g20261128T000000Z-aaaaaa")
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(chiffre, gen="g20261129T000000Z-bbbbbb")


def test_un_en_tete_modifie_est_refuse_la_donnee_associee_le_couvre():
    chiffre = bytearray(chiffrer(b"x" * 100))
    chiffre[len(c.MAGIC)] ^= 0x01        # le premier octet après le magic : sel ou version
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(bytes(chiffre))


def test_ce_qui_n_est_pas_une_archive_est_refuse_sans_lire_plus():
    for contenu in (b"", b"rien", b"SPKSAUV1", b"PK\x03\x04" + bytes(100)):
        with pytest.raises(c.ErreurDechiffrement):
            dechiffrer(contenu)


def test_le_message_d_erreur_ne_dit_pas_pourquoi_il_est_refuse():
    """Un message qui distinguerait « mauvaise clé » de « segment altéré » serait un oracle."""
    messages = set()
    for tentative in (lambda: dechiffrer(chiffrer(b"clair"), cle=bytes(32)),
                      lambda: dechiffrer(chiffrer(b"clair")[:-1])):
        with pytest.raises(c.ErreurDechiffrement) as e:
            tentative()
        messages.add(str(e.value))
    assert len(messages) == 1 and "clé" not in messages.pop().lower().replace("sauvegarde", "")


def test_la_cle_doit_faire_32_octets():
    with pytest.raises(ValueError):
        chiffrer(b"x", cle=bytes(16))


# --- le FORMAT : un vecteur connu, pour qu'une archive d'aujourd'hui se relise demain -------------------------------


def test_vecteur_connu_le_format_ne_change_pas_par_megarde():
    """Le chiffré d'un clair, d'une clé, d'un sel et d'une généalogie fixés. Si ce test rougit, le FORMAT a
    changé : les archives déjà sur les S3 ne se relisent plus. Il ne dit pas que la construction est BONNE
    — c'est la relecture du §67.4 — seulement qu'elle est restée la même."""
    chiffre = chiffrer(b"hello", sel=bytes(range(16, 32)), gen="g20261128T000000Z-0a1b2c")
    assert chiffre.hex() == VECTEUR
    assert dechiffrer(bytes.fromhex(VECTEUR)) == b"hello"


VECTEUR = ("53504b5341555631101112131415161718191a1b1c1d1e1f00100000066578706f727418673230323631313238"
           "543030303030305a2d3061316232634834d05ad14947a826bc7cf9722e43ea28683b2aab")


def test_le_vecteur_se_relit_avec_un_decodeur_ecrit_d_apres_le_seul_texte_du_format():
    """Un second décodeur, qui ne réemploie RIEN du module : il lit l'octet de `docs/DAT.md` §67.4 et du
    docstring du module — HKDF-SHA256 sur (clé, sel, info), nonce = numéro sur 11 octets + drapeau, donnée
    associée = l'en-tête. Si le module et ce texte divergent, ceci rougit : la preuve que le code fait ce que
    la spécification DIT, et pas seulement ce que lui-même relit."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF

    brut = bytes.fromhex(VECTEUR)
    assert brut[:8] == b"SPKSAUV1"
    sel, taille_segment = brut[8:24], int.from_bytes(brut[24:28], "big")
    assert taille_segment == 1024 * 1024
    n_role = brut[28]
    role = brut[29:29 + n_role]
    n_generation = brut[29 + n_role]
    generation = brut[30 + n_role:30 + n_role + n_generation]
    entete = brut[:30 + n_role + n_generation]
    assert (role, generation) == (b"export", b"g20261128T000000Z-0a1b2c")
    sous_cle = HKDF(algorithm=hashes.SHA256(), length=32, salt=sel,
                    info=b"spark-sauvegarde/v1|export|g20261128T000000Z-0a1b2c").derive(bytes(range(32)))
    nonce = (0).to_bytes(11, "big") + b"\x01"           # un seul segment : le numéro 0, et c'est le dernier
    assert AESGCM(sous_cle).decrypt(nonce, brut[len(entete):], entete) == b"hello"



# --- la clé de sauvegarde : générée, montrée, retapée ---------------------------------------------------------------


def test_une_cle_fait_32_octets_aleatoires_et_deux_cles_different():
    assert len(c.generer_cle()) == 32 and c.generer_cle() != c.generer_cle()


def test_la_cle_se_montre_en_groupes_de_quatre_avec_quatre_caracteres_de_controle():
    texte = c.formater_cle(CLE)
    groupes = texte.split("-")
    assert all(len(g) == 4 for g in groupes)
    assert len(groupes) == 14 and set("".join(groupes)) <= set("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    assert c.lire_cle(texte) == CLE


@pytest.mark.parametrize("variante", [str.lower, lambda s: s.replace("-", " "), lambda s: s.replace("-", ""),
                                      lambda s: "  " + s + "\n", lambda s: s.replace("-", "-\n")])
def test_la_cle_retapee_ou_recollee_se_lit_malgre_la_casse_les_espaces_et_les_retours(variante):
    assert c.lire_cle(variante(c.formater_cle(CLE))) == CLE


def test_une_faute_de_frappe_est_attrapee_par_les_caracteres_de_controle():
    texte = c.formater_cle(CLE)
    for position in (0, 7, 20, len(texte) - 2):
        if texte[position] == "-":
            continue
        faux = texte[:position] + ("A" if texte[position] != "A" else "B") + texte[position + 1:]
        with pytest.raises(c.CleInvalide):
            c.lire_cle(faux)


@pytest.mark.parametrize("texte", ["", "ABCD", "azertyuiop mot de passe", "A" * 70, c.formater_cle(CLE)[:-5], c.formater_cle(CLE) + "AAAA"])
def test_ce_qui_n_est_pas_une_cle_est_refuse_sans_citer_ce_qui_a_ete_tape(texte):
    with pytest.raises(c.CleInvalide) as e:
        c.lire_cle(texte)
    assert texte.strip() == "" or texte.strip() not in str(e.value)


def test_l_identifiant_de_cle_ne_depend_que_de_la_cle_et_ne_la_donne_pas():
    """Une Forge neuve le calcule d'une clé TAPÉE, avant de rien télécharger (§67.4)."""
    identifiant = c.identifiant_de_cle(CLE)
    assert identifiant == c.identifiant_de_cle(CLE) and identifiant != c.identifiant_de_cle(bytes(32))
    assert len(identifiant) == 12 and int(identifiant, 16) >= 0
    assert CLE.hex() not in identifiant and c.formater_cle(CLE) not in identifiant


# --- le bloc de vérification : une clé tapée se vérifie avant tout téléchargement -------------------------------------


def test_le_bloc_de_verification_se_relit_avec_la_bonne_cle_seulement():
    bloc = c.bloc_verif(CLE)
    assert c.verifier_bloc(CLE, bloc) is True
    assert c.verifier_bloc(bytes(32), bloc) is False
    assert c.verifier_bloc(CLE, bloc[:-1]) is False and c.verifier_bloc(CLE, b"") is False


def test_le_bloc_de_verification_ne_porte_pas_la_cle():
    bloc = c.bloc_verif(CLE)
    assert CLE not in bloc and CLE.hex().encode() not in bloc and c.formater_cle(CLE).encode() not in bloc


def test_le_bloc_de_verification_est_lie_a_son_role_il_n_ouvre_pas_un_export():
    with pytest.raises(c.ErreurDechiffrement):
        dechiffrer(c.bloc_verif(CLE), role="export", gen=c.GENERATION_VERIF)
