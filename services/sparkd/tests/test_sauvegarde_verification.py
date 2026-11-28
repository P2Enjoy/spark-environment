"""@verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (« Vérifier » depuis une coche verte : relit le manifeste, le déchiffre, compare au registre
           et relit la taille de l'objet), §67.10 (« Vérifier relit le manifeste et la taille de l'objet »), §67.7 (la progression
           de l'envoi : l'étape et les octets, jamais un pourcentage)

Un vrai MinIO. On ABÎME le bucket par lecture/écriture directe — sans passer par le produit — et l'on regarde ce que « Vérifier » en dit :
une vérification qui ne sait pas rougir ne prouve rien.
"""

from __future__ import annotations

import os

import pytest

from sparkd import audit, cible_sauvegarde as cible, destination_s3 as d, environnement, migrations
from sparkd import sauvegarde_chiffrement as chiffrement, sauvegarde_generation as gen, sauvegarde_verification as verif
from sparkd.db import connect
from sparkd.incus import FakeIncus

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
CLE_FORGE = os.urandom(32)
MIO = 1024 * 1024
BEAUCOUP = 10**15


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk164-pytest-verification")
    m = s3.demarrer("spk164-pytest-verification")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def forge(tmp_path, minio):
    """Un Spark `crm` à deux instantanés, une destination saine, et UNE génération validée par le produit."""
    db = connect(tmp_path / "v.db")
    migrations.upgrade(db)
    db.execute("INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, storage_total_bytes,"
               " network_total_bps) VALUES (1, 'forge-de-preuve', 8, 4, 1000, 1000, 1000)")
    db.execute("INSERT INTO spark (id,name,state,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
               "storage_bytes,incus_name,created_at,updated_at) VALUES ('S1','crm','stopped','images:debian/13','shared',0.5,1,1,1,'crm','x','x')")
    for ident, nom in (("snap-a", "avant"), ("snap-b", "apres")):
        db.execute("INSERT INTO snapshot (id, spark_id, incus_name, created_at, size_bytes, stateful) VALUES (?, 'S1', ?, '2026-11-28T10:00:00Z', 100, 0)",
                   (ident, nom))
    environnement.poser(db, CLE_FORGE, "spark", "S1", "JETON_DE_PREUVE", "secret-qui-ne-doit-pas-fuiter", secret=True)
    incus = FakeIncus(export_octets=12 * MIO)
    incus.create_instance({"name": "crm", "config": {"limits.cpu": "2"}, "devices": {}, "source": {"alias": "debian/13"}})
    for nom in ("avant", "apres"):
        incus.create_snapshot("crm", nom)
    rendu = cible.configurer(db, CLE_FORGE, {"endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                             "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1],
                                             "prefix": f"ver-{os.getpid()}-{id(db) % 10**6}"}, MOT, "console/local")
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "console/local")
    yield db, incus, tmp_path
    audit.set_canal(None)
    db.close()


def produire(db, incus, **sur):
    ident = gen.planifier(db, "crm", "console/local")
    rendu = gen.executer(db, incus, CLE_FORGE, ident, espace_libre=lambda: BEAUCOUP, taille_part=5 * MIO, **sur)
    assert rendu["etat"] == "validee", rendu
    return ident


def client(db):
    return d.creer_client(cible._reglages(db.execute("SELECT * FROM backup_target").fetchone(), CLE_FORGE))


def bucket_cle(db, ident, fichier):
    base = cible._reglages(db.execute("SELECT * FROM backup_target").fetchone(), CLE_FORGE).prefixe_forge(cible.forge_uid(db))
    return f"{base}sparks/crm--S1/{ident}/{fichier}"


def lignes(rendu):
    return {l["code"]: l for l in rendu["lines"]}


# --- une génération saine se vérifie ----------------------------------------------------------------------------------------------


def test_une_generation_saine_est_verifiee_ligne_par_ligne(forge):
    db, incus, _ = forge
    ident = produire(db, incus)
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert rendu["ok"] is True and rendu["generation"] == ident and rendu["spark"] == "crm"
    assert [l["code"] for l in rendu["lines"]] == ["G1", "G2", "G3", "G4", "G5"]
    assert {l["etat"] for l in rendu["lines"]} == {d.OK}, rendu
    assert all(l["titre"] for l in rendu["lines"])
    ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.verify' ORDER BY id DESC LIMIT 1").fetchone()
    assert ligne["result"] == "ok" and ligne["target_id"] == "S1" and ident in ligne["payload"]


def test_la_verification_ne_modifie_rien_ni_au_bucket_ni_au_registre(forge):
    db, incus, _ = forge
    produire(db, incus)
    avant = (db.execute("SELECT COUNT(*) FROM backup_generation").fetchone()[0],
             sorted(o["Key"] for o in client(db).list_objects_v2(Bucket=s3.BUCKET).get("Contents", [])))
    verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    apres = (db.execute("SELECT COUNT(*) FROM backup_generation").fetchone()[0],
             sorted(o["Key"] for o in client(db).list_objects_v2(Bucket=s3.BUCKET).get("Contents", [])))
    assert avant == apres, "un geste de lecture"


# --- une génération abîmée le dit ---------------------------------------------------------------------------------------------------


def test_un_export_supprime_du_bucket_rougit_la_ligne_export(forge):
    db, incus, _ = forge
    ident = produire(db, incus)
    client(db).delete_object(Bucket=s3.BUCKET, Key=bucket_cle(db, ident, "export.enc"))
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert rendu["ok"] is False
    l = lignes(rendu)
    assert l["G4"]["etat"] == d.ECHEC and l["G4"]["cause"] == "export_absent" and l["G4"]["remede"]
    assert l["G1"]["etat"] == d.OK, "le manifeste est intact : l'écran dit ce qui manque, pas tout"
    assert db.execute("SELECT result FROM audit_log WHERE action = 'backup.verify' ORDER BY id DESC LIMIT 1").fetchone()[0] == "error"


def test_un_export_remplace_par_un_autre_de_taille_differente_rougit_la_ligne_taille(forge):
    db, incus, _ = forge
    ident = produire(db, incus)
    client(db).put_object(Bucket=s3.BUCKET, Key=bucket_cle(db, ident, "export.enc"), Body=b"x" * 1234)
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    l = lignes(rendu)
    assert rendu["ok"] is False and l["G5"]["etat"] == d.ECHEC and l["G5"]["cause"] == "taille"
    assert "1234" in l["G5"]["message"], "la taille lue est dite"


def test_un_manifeste_supprime_rougit_la_ligne_manifeste_et_ne_juge_pas_la_suite(forge):
    db, incus, _ = forge
    ident = produire(db, incus)
    client(db).delete_object(Bucket=s3.BUCKET, Key=bucket_cle(db, ident, "manifeste.enc"))
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    l = lignes(rendu)
    assert rendu["ok"] is False and l["G1"]["etat"] == d.ECHEC and l["G1"]["cause"] == "manifeste_absent"
    assert l["G2"]["etat"] == d.NON_EXECUTE and l["G3"]["etat"] == d.NON_EXECUTE, "ce qui dépend du manifeste n'est pas jugé sans lui"
    assert l["G4"]["etat"] == d.OK and l["G5"]["etat"] == d.OK, "l'export, lui, est vérifiable"


def test_un_manifeste_remplace_par_n_importe_quoi_n_est_pas_lisible(forge):
    db, incus, _ = forge
    ident = produire(db, incus)
    client(db).put_object(Bucket=s3.BUCKET, Key=bucket_cle(db, ident, "manifeste.enc"), Body=os.urandom(512))
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert rendu["ok"] is False and lignes(rendu)["G1"]["etat"] == d.ECHEC
    assert lignes(rendu)["G1"]["cause"] in ("manifeste_illisible", "cle")


def test_un_manifeste_d_une_autre_generation_est_refuse_par_la_ligne_identite(forge):
    """Deux générations du même Spark : on met le manifeste de l'une à la place de l'autre — il ne se déchiffre pas : le rôle et l'identifiant sont liés au chiffrement."""
    db, incus, _ = forge
    premiere = produire(db, incus)
    autre = bucket_cle(db, premiere, "manifeste.enc")
    brut = client(db).get_object(Bucket=s3.BUCKET, Key=autre)["Body"].read()
    deuxieme = produire(db, incus)
    client(db).put_object(Bucket=s3.BUCKET, Key=bucket_cle(db, deuxieme, "manifeste.enc"), Body=brut)
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert rendu["generation"] == deuxieme and rendu["ok"] is False
    assert lignes(rendu)["G1"]["etat"] == d.ECHEC, "le chiffrement lie le manifeste à SA génération : il ne s'ouvre pas ailleurs"


def test_un_registre_qui_ne_porte_pas_les_memes_instantanes_que_le_manifeste_rougit_la_ligne_instantanes(forge):
    db, incus, _ = forge
    produire(db, incus)
    db.execute("DELETE FROM backup_generation_snapshot WHERE name = 'apres'")
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    l = lignes(rendu)
    assert rendu["ok"] is False and l["G3"]["etat"] == d.ECHEC and l["G3"]["cause"] == "instantanes"
    assert "apres" in l["G3"]["message"]


# --- ce qui n'a pas d'objet ---------------------------------------------------------------------------------------------------------


def test_sans_generation_validee_il_n_y_a_rien_a_verifier(forge):
    db, _, _ = forge
    with pytest.raises(verif.VerificationError) as e:
        verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert "aucune sauvegarde validée" in str(e.value).lower() or "rien à vérifier" in str(e.value).lower()


def test_une_destination_desactivee_ne_se_lit_pas(forge):
    db, incus, _ = forge
    produire(db, incus)
    cible.desactiver(db, MOT, "console/local")
    with pytest.raises(verif.VerificationError):
        verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")


def test_un_spark_inconnu_est_refuse(forge):
    db, _, _ = forge
    with pytest.raises(verif.VerificationError):
        verif.verifier_generation(db, CLE_FORGE, "fantome", "console/local")


def test_un_s3_qui_ne_repond_pas_est_une_ligne_en_echec_pas_une_exception(forge):
    db, incus, _ = forge
    produire(db, incus)
    db.execute("UPDATE backup_target SET endpoint_url = 'http://127.0.0.1:9'")
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    assert rendu["ok"] is False
    assert lignes(rendu)["G1"]["etat"] == d.ECHEC and lignes(rendu)["G1"]["cause"] == "destination"


# --- la progression de l'envoi (§67.7) ----------------------------------------------------------------------------------------------


def test_la_progression_de_l_envoi_dit_les_octets_envoyes_et_arrive_a_la_taille_chiffree(forge):
    db, incus, _ = forge
    vus: list[tuple[str, int]] = []
    ident = gen.planifier(db, "crm", "console/local")
    rendu = gen.executer(db, incus, CLE_FORGE, ident, espace_libre=lambda: BEAUCOUP, taille_part=5 * MIO,
                         progres=lambda g, octets: vus.append((g, octets)))
    assert rendu["etat"] == "validee" and len(vus) >= 3, "12 Mio par parts de 5 Mio : plusieurs mesures"
    assert {g for g, _ in vus} == {ident}
    octets = [o for _, o in vus]
    assert octets == sorted(octets) and len(set(octets)) == len(octets), "croissante, jamais deux fois la même"
    assert octets[-1] == db.execute("SELECT size_encrypted FROM backup_generation WHERE id = ?", (ident,)).fetchone()[0]


def test_un_manifeste_qui_s_ouvre_mais_porte_un_autre_identifiant_rougit_la_ligne_identite(forge):
    """Quelqu'un qui détient la clé peut écrire un manifeste valide pour cette génération mais qui en nomme une autre : le chiffrement ne le voit pas, le contenu oui."""
    import io
    import json

    db, incus, _ = forge
    ident = produire(db, incus)
    cle = cible._cle_de_sauvegarde(db.execute("SELECT * FROM backup_target").fetchone(), CLE_FORGE)
    cle_objet = bucket_cle(db, ident, "manifeste.enc")
    clair = io.BytesIO()
    chiffrement.dechiffrer_flux(cle, "manifeste", ident, io.BytesIO(client(db).get_object(Bucket=s3.BUCKET, Key=cle_objet)["Body"].read()), clair)
    manifeste = json.loads(clair.getvalue())
    manifeste["generation_id"] = "g20000101T000000Z-aaaaaa"
    chiffre = io.BytesIO()
    chiffrement.chiffrer_flux(cle, "manifeste", ident, io.BytesIO(json.dumps(manifeste).encode()), chiffre)
    client(db).put_object(Bucket=s3.BUCKET, Key=cle_objet, Body=chiffre.getvalue())
    rendu = verif.verifier_generation(db, CLE_FORGE, "crm", "console/local")
    l = lignes(rendu)
    # `lire_manifeste` accepte le format ; l'identité est ce qui ne correspond pas
    assert rendu["ok"] is False and l["G1"]["etat"] == d.OK and l["G2"]["etat"] == d.ECHEC and l["G2"]["cause"] == "identite"
