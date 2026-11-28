"""@verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (la batterie V1–V12 : chaque cause typée, le
           remède, le message du S3 replié), §67.3 (l'envoi par parts, le balayage des envois
           abandonnés), §67.13 (le client S3 est une couture ; MinIO prouve le protocole, pas un
           fournisseur) · CLAUDE.md §20 (aucun secret dans un message)

Chaque cause typée est prouvée EN ÉCHEC par un cas distinct, contre un vrai MinIO — comptes restreints,
région imposée, TLS auto-signé — et non contre un double qui répondrait ce qu'on attend. Ce qu'un double
sert ici — `integrite`, le versionnage, l'exposition publique — est dit : MinIO ne les produit pas, ou pas
à volonté.
"""

from __future__ import annotations

import json
import socket
import threading
from datetime import datetime, timedelta, timezone

import pytest

from sparkd import destination_s3 as d
from sparkd.destination_s3 import (AVERTISSEMENT, ECHEC, INFORMATION, NON_EXECUTE, NON_VERIFIABLE, OK,
                                   Reglages)

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

UID = "0123456789abcdef0123456789abcdef"


@pytest.fixture(scope="module")
def principal():
    s3.retirer("spk161-pytest-principal")
    minio = s3.demarrer("spk161-pytest-principal")
    assert s3.vivant(minio)
    s3.preparer_comptes(minio)
    yield minio
    s3.retirer(minio.nom)


@pytest.fixture(scope="module")
def en_region():
    s3.retirer("spk161-pytest-region")
    minio = s3.demarrer("spk161-pytest-region", extra=["-e", "MINIO_SITE_REGION=eu-west-3"])
    assert s3.vivant(minio)
    s3.mc(minio, f"mc mb --ignore-existing l/{s3.BUCKET} >/dev/null")
    yield minio
    s3.retirer(minio.nom)


@pytest.fixture(scope="module")
def en_tls(tmp_path_factory):
    s3.retirer("spk161-pytest-tls")
    certs = s3.certificat_auto_signe(tmp_path_factory.mktemp("certs"))
    minio = s3.demarrer("spk161-pytest-tls", tls=True, extra=["-v", f"{certs}:/root/.minio/certs:ro"])
    assert s3.vivant(minio)
    yield minio, certs / "public.crt"
    s3.retirer(minio.nom)


def reglages(minio, compte=s3.ADMIN, **sur) -> Reglages:
    base = dict(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET,
                access_key_id=compte[0], secret_access_key=compte[1], addressing="path")
    return Reglages(**{**base, **sur})


def compte(nom):
    return (nom, s3.MOT_DE_PASSE)


def par_code(rapport):
    return {v.code: v for v in rapport.verdicts}


def jouer(minio, **sur):
    return d.verifier(reglages(minio, **sur), UID)


# --- la voie nominale : tout passe, et rien ne traîne -----------------------------------------------


def test_un_compte_complet_passe_les_douze_lignes_et_ne_laisse_rien(principal):
    rapport = jouer(principal)
    v = par_code(rapport)
    assert rapport.reussi and rapport.cause is None
    assert [x.code for x in rapport.verdicts] == [f"V{i}" for i in range(1, 13)]
    for code in ("V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9", "V10", "V11"):
        assert v[code].etat in (OK, AVERTISSEMENT, NON_VERIFIABLE), (code, v[code])
    assert v["V1"].etat == AVERTISSEMENT and "non chiffré" in v["V1"].message  # http sur la boucle locale
    assert v["V12"].etat == INFORMATION and "espace libre" in v["V12"].message
    # Rien ne reste : la sonde est supprimée, aucun envoi par parts n'est resté ouvert (§67.3).
    client = d.creer_client(reglages(principal))
    restes = client.list_objects_v2(Bucket=s3.BUCKET, Prefix=reglages(principal).prefixe_forge(UID)).get("Contents", [])
    assert restes == []
    assert client.list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", []) == []


def test_la_sonde_horaire_ne_fait_pas_la_part_de_5_mio(principal):
    complet = par_code(d.verifier(reglages(principal), UID, complet=True))["V8"]
    leger = par_code(d.verifier(reglages(principal), UID, complet=False))["V8"]
    assert "5 Mio" in complet.message and "5 Mio" not in leger.message and leger.etat == OK


def test_une_ecriture_hors_du_prefixe_de_la_forge_n_a_pas_lieu(principal):
    """Aucune écriture hors de `.sonde/` sous le préfixe de CETTE Forge (§67.6)."""
    class Espion:
        def __init__(self, vrai): self.vrai, self.cles = vrai, []
        def __getattr__(self, nom):
            appel = getattr(self.vrai, nom)
            def enveloppe(*a, **k):
                if "Key" in k: self.cles.append(k["Key"])
                return appel(*a, **k)
            return enveloppe
    espion = Espion(d.creer_client(reglages(principal)))
    d.verifier(reglages(principal, prefix="mon/prefixe"), UID, client_factory=lambda r: espion)
    assert espion.cles, "la batterie doit avoir écrit sa sonde"
    attendu = reglages(principal, prefix="mon/prefixe").prefixe_forge(UID) + ".sonde/"
    assert all(cle.startswith(attendu) for cle in espion.cles), espion.cles


def test_le_prefixe_de_base_est_normalise_et_precede_tout():
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "a", "b", prefix="/sauvegardes/forge//")
    assert r.racine() == "sauvegardes/forge/spark-sauvegarde/v1/"
    assert r.prefixe_forge("abc") == "sauvegardes/forge/spark-sauvegarde/v1/forges/abc/"
    assert Reglages("https://s3.exemple.org", "r", "bbb", "a", "b").racine() == "spark-sauvegarde/v1/"


# --- V1 : l'adresse -----------------------------------------------------------------------------


@pytest.mark.parametrize("url", ["ftp://s3.exemple.org", "s3.exemple.org", "https://", "https://u:p@s3.exemple.org",
                                 "https://s3.exemple.org/un/chemin", "https://s3.exemple.org?x=1"])
def test_v1_une_adresse_qui_n_en_est_pas_une_est_refusee(url):
    v = d.v1_adresse(Reglages(url, "eu-west-3", "mon-bucket", "a", "b"))
    assert v.etat == ECHEC and v.cause == "adresse" and v.bloquant and v.remede


@pytest.mark.parametrize("bucket", ["", "ab", "MAJUSCULES", "a" * 64, "-debut", "fin-", "avec espace"])
def test_v1_un_nom_de_bucket_invalide_est_refuse(bucket):
    v = d.v1_adresse(Reglages("https://s3.exemple.org", "eu-west-3", bucket, "a", "b"))
    assert v.etat == ECHEC and v.cause == "adresse" and "bucket" in v.message


def test_v1_http_vers_une_adresse_publique_est_refuse_et_vers_le_prive_est_signale():
    public = d.v1_adresse(Reglages("http://203.0.113.9:9000", "eu-west-3", "mon-bucket", "a", "b"))
    assert public.etat == ECHEC and public.cause == "adresse" and "TLS" in public.message
    prive = d.v1_adresse(Reglages("http://10.0.0.5:9000", "eu-west-3", "mon-bucket", "a", "b"))
    assert prive.etat == AVERTISSEMENT and "non chiffré" in prive.message and prive.bloquant


def test_v1_la_region_et_l_adressage_sont_verifies():
    assert d.v1_adresse(Reglages("https://s3.exemple.org", "", "mon-bucket", "a", "b")).cause == "adresse"
    assert d.v1_adresse(Reglages("https://s3.exemple.org", "r", "mon-bucket", "a", "b", addressing="dns")).cause == "adresse"


def test_un_echec_de_v1_arrete_la_batterie_et_les_suivantes_ne_sont_pas_en_echec():
    rapport = d.verifier(Reglages("ftp://x", "r", "mon-bucket", "a", "b"), UID)
    v = par_code(rapport)
    assert v["V1"].etat == ECHEC and not rapport.reussi and rapport.cause == "adresse"
    assert all(v[f"V{i}"].etat == NON_EXECUTE for i in range(2, 12))
    assert "V1" in v["V2"].message, "la ligne dit pourquoi elle n'a pas été jouée"


# --- V2 : la joignabilité -----------------------------------------------------------------------


def test_v2_un_nom_qui_ne_se_resout_pas_est_dns():
    v = d.v2_joignabilite(Reglages("https://hote-inexistant.invalid", "r", "mon-bucket", "a", "b"))
    assert v.etat == ECHEC and v.cause == "dns" and "hote-inexistant.invalid" in v.message


def test_v2_un_port_ferme_est_une_connexion_refusee():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    v = d.v2_joignabilite(Reglages(f"http://127.0.0.1:{port}", "r", "mon-bucket", "a", "b"))
    assert v.etat == ECHEC and v.cause == "connexion"


def test_v2_un_serveur_qui_ne_repond_pas_a_la_negociation_tls_est_un_delai():
    ecoute = socket.socket()
    ecoute.bind(("127.0.0.1", 0))
    ecoute.listen(1)
    retenus = []
    threading.Thread(target=lambda: retenus.append(ecoute.accept()), daemon=True).start()
    try:
        v = d.v2_joignabilite(Reglages(f"https://127.0.0.1:{ecoute.getsockname()[1]}", "r", "mon-bucket", "a", "b"),
                              delai_s=1)
        assert v.etat == ECHEC and v.cause == "delai"
    finally:
        ecoute.close()


def test_v2_un_certificat_auto_signe_est_tls_et_passe_avec_son_autorite(en_tls):
    minio, ca = en_tls
    r = reglages(minio)
    refuse = d.v2_joignabilite(r)
    assert refuse.etat == ECHEC and refuse.cause == "tls" and "CERTIFICATE_VERIFY_FAILED" in refuse.brut
    accepte = d.v2_joignabilite(r, ca_bundle=str(ca))
    assert accepte.etat == OK and 14 <= accepte.faits["jours_restants"] <= 30


def test_v2_un_certificat_proche_de_l_echeance_avertit(en_tls):
    """Le certificat du banc vit 30 jours : l'horloge avancée de 20 jours le met sous le seuil de 14."""
    minio, ca = en_tls
    plus_tard = d.v2_joignabilite(reglages(minio), ca_bundle=str(ca),
                                  maintenant=lambda: datetime.now(timezone.utc) + timedelta(days=20))
    assert plus_tard.faits["jours_restants"] < d.ECHEANCE_CERTIFICAT_AVERTIE_JOURS
    assert plus_tard.etat == AVERTISSEMENT and "expire" in plus_tard.message and plus_tard.bloquant


def test_la_batterie_complete_passe_en_tls_avec_son_autorite(en_tls):
    minio, ca = en_tls
    rapport = d.verifier(reglages(minio), UID, ca_bundle=str(ca))
    # Le bucket n'existe pas sur ce MinIO : l'identité échoue APRÈS V1 à V3, qui eux passent.
    v = par_code(rapport)
    assert v["V2"].etat in (OK, AVERTISSEMENT) and v["V3"].etat == OK
    assert v["V4"].cause == "bucket_introuvable"


# --- V3 : l'horloge -----------------------------------------------------------------------------


@pytest.mark.parametrize("decalage_min,etat", [(0, OK), (4, OK), (6, AVERTISSEMENT), (13, AVERTISSEMENT), (16, ECHEC)])
def test_v3_les_seuils_de_l_horloge_sont_ceux_mesures(principal, decalage_min, etat):
    """±14 minutes sont acceptées par le S3, ±16 refusées : l'avertissement dès 5, l'échec au-delà de 14."""
    v = d.v3_horloge(reglages(principal),
                     maintenant=lambda: datetime.now(timezone.utc) + timedelta(minutes=decalage_min))
    assert v.etat == etat
    if etat == ECHEC:
        assert v.cause == "horloge" and v.bloquant and "chrony" in v.remede


# --- V4 : l'identité, la région ------------------------------------------------------------------


def test_v4_un_identifiant_inconnu_est_authentification(principal):
    v = d.v4_identite(d.creer_client(reglages(principal, compte=("inconnu", "x" * 20))),
                      reglages(principal, compte=("inconnu", "x" * 20)))
    assert v.etat == ECHEC and v.cause == "authentification" and "InvalidAccessKeyId" in v.brut


def test_v4_une_mauvaise_cle_secrete_est_signature(principal):
    r = reglages(principal, compte=(s3.ADMIN[0], "mauvaise-cle-secrete"))
    v = d.v4_identite(d.creer_client(r), r)
    assert v.etat == ECHEC and v.cause == "signature" and "SignatureDoesNotMatch" in v.brut
    assert "mauvaise-cle-secrete" not in json.dumps(v.dict()), "la clé secrète ne se lit nulle part"


def test_v4_un_bucket_absent_est_bucket_introuvable(principal):
    r = reglages(principal, bucket="bucket-absent")
    v = d.v4_identite(d.creer_client(r), r)
    assert v.etat == ECHEC and v.cause == "bucket_introuvable" and "n'existe pas" in v.message


def test_v4_un_compte_restreint_ne_distingue_pas_un_bucket_absent_d_un_refus(principal):
    """Mesuré (§67.6) : `AccessDenied`, pas `NoSuchBucket`. Le message le dit au lieu d'inventer une cause."""
    r = reglages(principal, compte=compte("lecteur"), bucket="bucket-absent")
    v = d.v4_identite(d.creer_client(r), r)
    assert v.etat == ECHEC and v.cause == "bucket_introuvable"
    assert "absent, ou ce compte n'a pas le droit" in v.message


def test_v4_une_region_differente_de_celle_du_bucket_est_region(en_region):
    r = reglages(en_region, region="us-east-1")
    v = d.v4_identite(d.creer_client(r), r)
    assert v.etat == ECHEC and v.cause == "region" and v.faits["region_annoncee"] == "eu-west-3"
    assert "eu-west-3" in v.remede


def test_v4_la_bonne_region_passe(en_region):
    r = reglages(en_region, region="eu-west-3")
    assert d.v4_identite(d.creer_client(r), r).etat == OK


def test_v4_http_vers_un_port_tls_dit_que_le_point_d_acces_attend_peut_etre_du_tls(en_tls):
    """Mesuré : http vers un port TLS rend un `400` SANS code ; le message le suppose."""
    minio, _ = en_tls
    r = reglages(minio, endpoint_url=f"http://127.0.0.1:{minio.port}")
    v = d.v4_identite(d.creer_client(r), r)
    assert v.etat == ECHEC and "TLS" in v.message


def test_une_region_vide_de_get_bucket_location_vaut_us_east_1():
    assert d._normaliser_region(None) == "us-east-1" and d._normaliser_region("") == "us-east-1"
    assert d._normaliser_region("EU") == "eu-west-1" and d._normaliser_region("eu-west-3") == "eu-west-3"


# --- V5 à V9 : les droits du compte, un compte restreint par cause ---------------------------------


def test_v5_sans_le_droit_de_lister_la_cause_est_permission_liste(principal):
    v = par_code(jouer(principal, compte=compte("sansliste")))
    assert v["V4"].etat == OK
    assert v["V5"].etat == ECHEC and v["V5"].cause == "permission_liste" and "s3:ListBucket" in v["V5"].remede


def test_v6_en_lecture_seule_la_cause_est_permission_ecriture_et_la_suite_n_est_pas_jouee(principal):
    rapport = jouer(principal, compte=compte("lecteur"))
    v = par_code(rapport)
    assert v["V5"].etat == OK
    assert v["V6"].etat == ECHEC and v["V6"].cause == "permission_ecriture"
    assert v["V7"].etat == NON_EXECUTE and v["V9"].etat == NON_EXECUTE
    assert rapport.cause == "permission_ecriture" and not rapport.reussi


def test_v7_sans_le_droit_de_lire_la_cause_est_permission_lecture(principal):
    v = par_code(jouer(principal, compte=compte("sanslecture")))
    assert v["V6"].etat == OK and v["V7"].etat == ECHEC and v["V7"].cause == "permission_lecture"


def test_v8_sans_les_droits_des_parts_la_cause_est_permission_multipart_et_l_orphelin_est_dit(principal):
    """Un compte qui ne peut pas ANNULER laisse son envoi ouvert : le verdict le dit, il ne se croit pas propre."""
    v = par_code(jouer(principal, compte=compte("sansparts")))
    assert v["V8"].etat == ECHEC and v["V8"].cause == "permission_multipart"
    assert "s3:AbortMultipartUpload" in v["V8"].remede
    assert "envoi_orphelin" in v["V8"].faits and "ses parts restent facturées" in v["V8"].message
    # Le compte large annule ce que l'autre n'a pas pu : c'est le balayage, ou la main du propriétaire.
    large = d.creer_client(reglages(principal))
    for envoi in large.list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", []):
        if envoi["Key"] == v["V8"].faits["envoi_orphelin"]:
            large.abort_multipart_upload(Bucket=s3.BUCKET, Key=envoi["Key"], UploadId=envoi["UploadId"])
    assert [u for u in large.list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", []) if UID in u["Key"]] == []


def test_v8_un_echec_qui_peut_annuler_ne_laisse_rien(principal):
    """`sansliste` ne peut pas lister mais peut annuler : la sonde de V8 ne laisse aucune part."""
    v = par_code(jouer(principal, compte=compte("sansliste")))["V8"]
    assert "envoi_orphelin" not in v.faits
    ouverts = d.creer_client(reglages(principal)).list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", [])
    assert [u for u in ouverts if UID in u["Key"]] == []


def test_v9_sans_le_droit_de_supprimer_la_cause_est_permission_suppression_et_la_sonde_est_dite_orpheline(principal):
    v = par_code(jouer(principal, compte=compte("sanssuppr")))
    assert v["V6"].etat == OK and v["V7"].etat == OK and v["V8"].etat == OK
    assert v["V9"].etat == ECHEC and v["V9"].cause == "permission_suppression"
    assert v["V9"].faits["sonde_orpheline"].startswith(reglages(principal).prefixe_forge(UID))
    assert "s3:DeleteObject" in v["V9"].remede


# --- ce que MinIO ne produit pas : un client qui répond autre chose ---------------------------------


class ClientFactice:
    """Un client qui ne sait faire que ce qu'on lui donne : l'intégrité, le versionnage, l'exposition."""

    def __init__(self, relu=None, versionnage=None, verrou=None, publique=None):
        self.ecrit, self.relu, self.versionnage, self.verrou, self.publique = {}, relu, versionnage, verrou, publique

    def get_bucket_location(self, **k): return {"LocationConstraint": "eu-west-3"}
    def list_objects_v2(self, **k): return {}
    def put_object(self, Bucket, Key, Body): self.ecrit[Key] = Body
    def get_object(self, Bucket, Key):
        import io
        return {"Body": io.BytesIO(self.relu if self.relu is not None else self.ecrit[Key])}
    def create_multipart_upload(self, **k): return {"UploadId": "u1"}
    def upload_part(self, **k): return {}
    def list_multipart_uploads(self, **k): return {}
    def abort_multipart_upload(self, **k): return {}
    def delete_object(self, **k): return {}

    def get_bucket_versioning(self, **k):
        if self.versionnage is Exception: raise RuntimeError("refus")
        return {"Status": self.versionnage} if self.versionnage else {}

    def get_object_lock_configuration(self, **k):
        if self.verrou is Exception: raise RuntimeError("refus")
        return {"ObjectLockConfiguration": {"ObjectLockEnabled": self.verrou}} if self.verrou else {}

    def get_bucket_policy_status(self, **k):
        if self.publique is Exception: raise RuntimeError("refus")
        return {"PolicyStatus": {"IsPublic": bool(self.publique)}}


def test_v7_un_objet_rendu_different_est_integrite():
    client = ClientFactice(relu=b"autre chose")
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "a", "b")
    v = d.v7_relecture(client, r, "cle", b"ce qui a ete ecrit")
    assert v.etat == ECHEC and v.cause == "integrite" and v.bloquant


@pytest.mark.parametrize("versionnage,verrou,etat,mot", [
    (None, None, OK, "ni versionnage"), ("Enabled", None, AVERTISSEMENT, "versionnage actif"),
    (None, "Enabled", AVERTISSEMENT, "verrou d'objet actif"), (Exception, Exception, NON_VERIFIABLE, "non vérifiable")])
def test_v10_le_versionnage_et_le_verrou_avertissent_sans_bloquer(versionnage, verrou, etat, mot):
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "a", "b")
    v = d.v10_versionnage(ClientFactice(versionnage=versionnage, verrou=verrou), r)
    assert v.etat == etat and mot in v.message.lower() and not v.bloquant


@pytest.mark.parametrize("publique,etat", [(False, OK), (True, AVERTISSEMENT), (Exception, NON_VERIFIABLE)])
def test_v11_un_bucket_public_avertit_sans_bloquer(publique, etat):
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "a", "b")
    v = d.v11_exposition(ClientFactice(publique=publique), r)
    assert v.etat == etat and not v.bloquant


def test_la_batterie_ne_connait_du_client_que_ce_qu_elle_appelle():
    """La couture : un autre client, qui ne sait faire que ces appels, suffit à jouer V4 à V11."""
    r = Reglages("http://127.0.0.1:1", "eu-west-3", "mon-bucket", "a", "b")
    # V2 échoue (port fermé) : on appelle donc les lignes qui touchent au client, une à une.
    client = ClientFactice()
    assert d.v4_identite(client, r).etat == OK and d.v5_liste(client, r).etat == OK
    assert d.v6_ecriture(client, r, "k", b"x").etat == OK and d.v7_relecture(client, r, "k", b"x").etat == OK
    assert d.v8_envoi_par_parts(client, r, "k.p", avec_part=True).etat == OK
    assert d.v9_suppression(client, r, "k").etat == OK


# --- le balayage des envois abandonnés ----------------------------------------------------------------


def test_le_balayage_annule_les_envois_anciens_de_cette_forge_et_seulement_ceux_la(principal):
    client = d.creer_client(reglages(principal))
    r = reglages(principal)
    uid = "abababababababababababababababab"       # le sien : un reste d'un autre test n'en fait pas partie
    chez_nous = f"{r.prefixe_forge(uid)}orphelin.parts"
    chez_un_autre = f"{r.prefixe_forge('ffffffffffffffffffffffffffffffff')}autre.parts"
    hors_prefixe = "tout/autre/chose"
    ouverts = {cle: client.create_multipart_upload(Bucket=s3.BUCKET, Key=cle)["UploadId"]
               for cle in (chez_nous, chez_un_autre, hors_prefixe)}
    try:
        # Récents : rien n'est annulé (24 h n'est pas écoulé).
        assert d.balayer_envois_abandonnes(client, r, uid) == 0
        # Vieux de 25 h : le nôtre seul est annulé, MALGRÉ un préfixe que MinIO ne sait pas filtrer.
        annules = d.balayer_envois_abandonnes(client, r, uid, maintenant=lambda: datetime.now(timezone.utc) + timedelta(hours=25))
        assert annules == 1
        restants = {u["Key"] for u in client.list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", [])}
        assert chez_nous not in restants and chez_un_autre in restants and hors_prefixe in restants
    finally:
        for cle, ident in ouverts.items():
            try:
                client.abort_multipart_upload(Bucket=s3.BUCKET, Key=cle, UploadId=ident)
            except Exception:  # noqa: BLE001, S110 — déjà annulé : c'est ce qu'on voulait
                pass


# --- aucun secret ne sort ----------------------------------------------------------------------------


def test_aucun_secret_dans_un_rapport_meme_quand_le_s3_les_cite(principal):
    secret = "mauvaise-cle-secrete-0123456789"
    rapport = jouer(principal, compte=("inconnu-de-minio", secret))
    texte = rapport.json()
    assert secret not in texte, "la clé secrète ne sort jamais"
    assert "inconnu-de-minio" not in texte, "l'identifiant d'accès non plus : le S3 le cite, on le caviarde"


def test_la_representation_des_reglages_ne_montre_pas_la_cle_secrete():
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "AKIAEXEMPLE", "secret-exemple-1234")
    assert "secret-exemple-1234" not in repr(r) and "secret-exemple-1234" not in str(r)


def test_le_caviardage_retire_la_cle_l_identifiant_les_signatures_et_borne():
    r = Reglages("https://s3.exemple.org", "eu-west-3", "mon-bucket", "AKIAEXEMPLE", "secret-exemple-1234")
    brut = ("Erreur AKIAEXEMPLE secret-exemple-1234 Credential=AKIAEXEMPLE/20261128/eu/s3 "
            "Signature=0123456789abcdef0123456789abcdef " + "x" * 600)
    propre = d.caviarder(brut, r)
    for interdit in ("AKIAEXEMPLE", "secret-exemple-1234", "0123456789abcdef0123456789abcdef"):
        assert interdit not in propre
    assert len(propre) <= d.MESSAGE_MAX and propre.endswith("…")


def test_le_rapport_serialise_reste_borne():
    rapport = d.verifier(Reglages("ftp://x", "r", "mon-bucket", "a", "b"), UID)
    assert len(rapport.json()) < 8 * 1024


@pytest.mark.parametrize("adresse,locale", [
    ("127.0.0.1", True), ("10.1.2.3", True), ("172.16.0.1", True), ("172.31.255.255", True), ("192.168.1.10", True),
    ("169.254.1.1", True), ("::1", True), ("fd00::1", True), ("fe80::1", True),
    # `ipaddress.is_private` les croit privées ; elles routent, ou n'ont pas de sens ici.
    ("203.0.113.9", False), ("198.51.100.1", False), ("192.0.2.1", False), ("100.64.0.1", False),
    ("172.32.0.1", False), ("8.8.8.8", False), ("2001:db8::1", False)])
def test_local_ou_prive_ne_laisse_passer_que_les_reseaux_locaux(adresse, locale):
    assert d._adresse_locale_ou_privee(adresse) is locale
