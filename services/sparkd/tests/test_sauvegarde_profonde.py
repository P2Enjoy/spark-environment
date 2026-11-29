"""@verifies docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (« Vérifier en profondeur » : télécharge, déchiffre, recalcule le SHA-256 et le compare au manifeste ;
           coûteux, à la demande, il ne restaure rien et n'écrit rien sur le S3), §67.7 (un travail de la file, jamais en même temps qu'une génération),
           §67.8 (« Vérifier » relit le manifeste et la taille : ce que la vérification EN PROFONDEUR attrape en plus) · docs/SCHEMA.md §8 bis (migration 029)

Un vrai MinIO. L'épreuve qui compte : un objet ABÎMÉ SANS CHANGER DE TAILLE — que « Vérifier » (le manifeste et la taille) déclare conforme et que seule la lecture
de tous les octets rougit. Une vérification en profondeur qui ne sait pas voir cela ne vaut pas son coût.
"""

from __future__ import annotations

import json
import os

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, destination_s3 as d, migrations
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
MIO = 1024 * 1024


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk165-pytest-profonde")
    m = s3.demarrer("spk165-pytest-profonde")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "p.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin = tmp_path / "p.db"
    yield c
    audit.set_canal(None)


def spec(nom="crm"):
    return {"name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
            "memory_bytes": 2 * 1024**3, "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3}


def creer_spark(c, nom="crm"):
    assert c.post("/v1/sparks", json=spec(nom)).status_code == 201
    assert c.post(f"/v1/sparks/{nom}/apply").status_code in (200, 201)
    assert c.post(f"/v1/sparks/{nom}/snapshots", json={"name": "avant"}).status_code == 201


def une_sauvegarde(c, minio, prefixe, octets=12 * MIO, nom="crm"):
    r = c.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                          "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1], "prefix": prefixe})
    assert r.status_code == 200, r.text
    assert c.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}
    c.app.state.incus.export_octets = octets
    creer_spark(c, nom)
    assert c.post(f"/v1/sparks/{nom}/backup").status_code == 202
    assert c.app.state.generateur.un_pas()["etat"] == "validee"
    with connect(c.chemin) as db:
        return db.execute("SELECT * FROM backup_generation WHERE spark_name = ? AND state = 'validee'", (nom,)).fetchone()["id"]


def s3c(minio):
    return d.creer_client(d.Reglages(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, access_key_id=s3.ADMIN[0],
                                     secret_access_key=s3.ADMIN[1], prefix="", addressing="path"))


def ligne(c, ident):
    with connect(c.chemin) as db:
        return dict(db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone())


def demander(c, nom="crm", **corps):
    return c.post(f"/v1/sparks/{nom}/backup/verify-deep", json=corps)


def servir(c):
    return c.app.state.generateur.un_pas()


# --- une sauvegarde saine ---------------------------------------------------------------------------------------------------------


def test_la_verification_en_profondeur_relit_tous_les_octets_et_compare_l_empreinte_au_manifeste(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-a")
    avant = sorted(o["Key"] for o in s3c(minio).list_objects_v2(Bucket=s3.BUCKET).get("Contents", []))
    r = demander(client)
    assert r.status_code == 202, r.text
    assert r.json()["generation"] == ident and r.json()["state"] == "en_attente"
    assert ligne(client, ident)["deep_verified_at"] is None, "demandée n'est pas faite"
    rendu = servir(client)
    assert rendu["etat"] == "verifiee" and rendu["id"] == ident
    resultat = json.loads(ligne(client, ident)["deep_result"])
    g = ligne(client, ident)
    assert resultat["ok"] is True and resultat["cause"] is None
    assert resultat["bytes_read"] == g["size_encrypted"], "tous les octets de l'objet ont été lus"
    assert resultat["sha256"] == g["sha256"], "l'empreinte du CLAIR recalculée est celle du manifeste"
    assert g["deep_verified_at"], "datée"
    apres = sorted(o["Key"] for o in s3c(minio).list_objects_v2(Bucket=s3.BUCKET).get("Contents", []))
    assert apres == avant, "elle ne restaure rien et n'écrit rien sur le S3"
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_job WHERE kind = 'verification_profonde'").fetchone()[0] == "termine"
        assert db.execute("SELECT result FROM audit_log WHERE action = 'backup.verify_deep' ORDER BY id DESC").fetchone()[0] == "ok"


def test_la_derniere_generation_valide_est_celle_verifiee_sauf_si_on_en_nomme_une_autre(client, minio):
    une_sauvegarde(client, minio, f"pr-{os.getpid()}-b")
    r = demander(client, generation="g20000101T000000Z-aaaaaa")
    assert r.status_code == 404 and r.json()["detail"]["error"] == "backup_verify_not_found"


def test_la_progression_de_la_lecture_dit_les_octets_lus_et_arrive_a_la_taille_de_l_objet(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-pg")
    vus: list[tuple[str, int]] = []
    client.app.state.generateur._coutures["progres"] = lambda g, n: vus.append((g, n))
    assert demander(client).status_code == 202
    servir(client)
    assert vus and {g for g, _ in vus} == {ident}
    octets = [n for _, n in vus]
    assert octets == sorted(octets) and octets[-1] == ligne(client, ident)["size_encrypted"], "croissante, jusqu'à la taille de l'objet : tous les octets"


# --- ce que « Vérifier » ne voit pas ------------------------------------------------------------------------------------------------


def test_un_octet_abime_sans_changer_la_taille_passe_la_verification_simple_et_rougit_la_profonde(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-c")
    g = ligne(client, ident)
    c = s3c(minio)
    brut = bytearray(c.get_object(Bucket=s3.BUCKET, Key=g["export_key"])["Body"].read())
    brut[len(brut) // 2] ^= 0x01                          # UN bit, au milieu : même taille
    c.put_object(Bucket=s3.BUCKET, Key=g["export_key"], Body=bytes(brut))
    simple = client.post("/v1/sparks/crm/backup/verify").json()
    assert simple["ok"] is True, "« Vérifier » relit le manifeste et la TAILLE : il ne voit pas un bit changé"
    assert demander(client).status_code == 202
    assert servir(client)["etat"] == "verifiee"
    resultat = json.loads(ligne(client, ident)["deep_result"])
    assert resultat["ok"] is False and resultat["cause"] == "dechiffrement"
    assert "altéré" in resultat["message"] or "ne se déchiffre pas" in resultat["message"]
    with connect(client.chemin) as db:
        assert db.execute("SELECT result FROM audit_log WHERE action = 'backup.verify_deep' ORDER BY id DESC").fetchone()[0] == "error"


def test_un_export_disparu_est_une_cause_distincte(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-d")
    s3c(minio).delete_object(Bucket=s3.BUCKET, Key=ligne(client, ident)["export_key"])
    assert demander(client).status_code == 202
    servir(client)
    assert json.loads(ligne(client, ident)["deep_result"])["cause"] == "export_absent"


def test_un_s3_muet_est_une_cause_distincte_et_le_travail_se_termine_sans_reprise(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-e")
    assert demander(client).status_code == 202
    with connect(client.chemin) as db:
        db.execute("UPDATE backup_target SET endpoint_url = 'http://127.0.0.1:9'")
        db.commit()
    servir(client)
    resultat = json.loads(ligne(client, ident)["deep_result"])
    assert resultat["ok"] is False and resultat["cause"] == "destination"
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_job WHERE kind = 'verification_profonde'").fetchone()[0] == "termine", "à la demande : pas de reprise automatique"


# --- les refus ------------------------------------------------------------------------------------------------------------------------


def test_les_refus_sont_appliques_par_le_serveur(client, minio):
    assert demander(client, "n-existe-pas").status_code == 404
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-f", nom="boutique")
    creer_spark(client)                                               # `crm` : un instantané, aucune génération validée
    r = demander(client)
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_nothing_to_verify"
    r = demander(client, "boutique")
    assert r.status_code == 202
    r = demander(client, "boutique")
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_verify_busy", "une seule demande ouverte par génération"
    assert client.post("/v1/backup/target/disable", json={"password": MOT}).status_code == 200
    servir(client)
    assert ligne(client, ident)["deep_verified_at"] is None, "destination désactivée : le travail ne lit pas le S3"


# --- la file : jamais en même temps qu'une génération --------------------------------------------------------------------------------------


def test_un_pas_ne_sert_qu_un_travail_et_la_plus_ancienne_demande_d_abord(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-g")
    assert demander(client).status_code == 202                         # la vérification est demandée D'ABORD
    creer_spark(client, "boutique")
    assert client.post("/v1/sparks/boutique/backup").status_code == 202     # puis une génération
    premier = servir(client)
    assert premier["etat"] == "verifiee", "la plus ancienne demande d'abord"
    assert ligne(client, ident)["deep_verified_at"] and servir(client)["etat"] == "validee", "un pas, un travail : jamais deux à la fois"


def test_une_generation_en_cours_retient_la_verification(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-h")
    assert demander(client).status_code == 202
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, state, step, requested_at, started_at)"
                   " SELECT 'g29990101T000000Z-zzzzzz', forge_uid, 'ailleurs', 'ailleurs', 'en_cours', 'envoi', 'x', 'x' FROM backup_generation WHERE id = ?", (ident,))
        db.commit()
    assert servir(client) is None, "une génération court : la vérification attend, elle ne lui prend pas le lien"
    assert ligne(client, ident)["deep_verified_at"] is None
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_job WHERE kind = 'verification_profonde'").fetchone()[0] == "en_attente"


# --- les travaux : ce que la fenêtre montre --------------------------------------------------------------------------------------------------


def test_les_travaux_disent_ce_qui_court_ce_qui_attend_et_les_issues_recentes(client, minio):
    ident = une_sauvegarde(client, minio, f"pr-{os.getpid()}-i")
    vide = client.get("/v1/backup/jobs").json()
    assert vide["running"] == [] and vide["queued"] == []
    assert any(x["kind"] == "generation" and x["state"] == "validee" and x["spark"] == "crm" for x in vide["recent"]), "la sauvegarde qui vient d'aboutir"
    assert demander(client).status_code == 202
    attente = client.get("/v1/backup/jobs").json()
    [q] = attente["queued"]
    assert q["kind"] == "verification_profonde" and q["spark"] == "crm" and q["generation"] == ident and q["not_before"]
    servir(client)
    fin = client.get("/v1/backup/jobs").json()
    assert fin["queued"] == [] and fin["running"] == []
    assert fin["recent"][0]["kind"] == "verification_profonde" and fin["recent"][0]["ok"] is True and fin["recent"][0]["at"]


def test_les_travaux_disent_une_generation_qui_echoue_avec_sa_cause_et_sa_prochaine_tentative(client, minio):
    une_sauvegarde(client, minio, f"pr-{os.getpid()}-j")
    creer_spark(client, "boutique")
    client.app.state.incus.fail_next["export_instance"] = "Incus refuse l'export."
    assert client.post("/v1/sparks/boutique/backup").status_code == 202
    assert servir(client)["etat"] == "echouee"
    jobs = client.get("/v1/backup/jobs").json()
    [q] = jobs["queued"]
    assert q["kind"] == "generation" and q["spark"] == "boutique" and q["last_error"] == "export" and q["attempts"] == 1
    echec = next(x for x in jobs["recent"] if x["spark"] == "boutique")
    assert echec["state"] == "echouee" and echec["cause"] == "export" and "Incus" in echec["message"]


# --- la migration 029 ----------------------------------------------------------------------------------------------------------------------


def test_la_migration_029_ajoute_le_resultat_de_la_verification_et_le_retour_arriere_le_retire(tmp_path):
    db = connect(tmp_path / "m.db")
    migrations.upgrade(db)
    assert {"deep_verified_at", "deep_result"} <= {r["name"] for r in db.execute("PRAGMA table_info(backup_generation)")}
    while max(migrations.applied(db)) > 29:                 # la 030 (récupération) se défait d'abord
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [29]
    assert not {"deep_verified_at", "deep_result"} & {r["name"] for r in db.execute("PRAGMA table_info(backup_generation)")}
    migrations.upgrade(db)
    db.close()
