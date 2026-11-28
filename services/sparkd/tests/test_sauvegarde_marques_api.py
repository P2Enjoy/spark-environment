"""@verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (les marques de l'onglet Instantanés lues par l'API ; « Vérifier » une génération ;
           la réponse d'une destruction nomme la dernière sauvegarde du Spark détruit), §67.7 (la progression de l'envoi : les octets,
           jamais un pourcentage), §67.5 (une génération vit aussi longtemps que son archive, pas que son Spark) · CLAUDE.md §10

L'intégration par l'API : un vrai registre, un vrai MinIO, le double d'Incus. Le client n'est jamais celui de l'écran : on lit ce que
l'écran lira, par requête directe, et l'on abîme le bucket sans passer par le produit.
"""

from __future__ import annotations

import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, destination_s3 as d, notification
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
    s3.retirer("spk164-pytest-api")
    m = s3.demarrer("spk164-pytest-api")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "a.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin = tmp_path / "a.db"
    yield c
    audit.set_canal(None)


def spec(nom="crm"):
    return {"name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
            "memory_bytes": 2 * 1024**3, "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3}


def creer_spark(c, nom="crm", snapshots=("avant",)):
    assert c.post("/v1/sparks", json=spec(nom)).status_code == 201
    assert c.post(f"/v1/sparks/{nom}/apply").status_code in (200, 201)
    for s in snapshots:
        assert c.post(f"/v1/sparks/{nom}/snapshots", json={"name": s}).status_code == 201


def destination(c, minio, prefixe):
    r = c.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                          "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1],
                                          "prefix": prefixe})
    assert r.status_code == 200, r.text
    cle = r.json()["cle"]
    assert c.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": cle}).status_code == 200
    return cle


def regler(c, **coutures):
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO, **coutures}


def generer(c, nom="crm"):
    r = c.post(f"/v1/sparks/{nom}/backup")
    assert r.status_code == 202, r.text
    return r.json()["generation"]


def couverture(c, nom="crm"):
    return c.get(f"/v1/sparks/{nom}/backup").json()["coverage"]


def marques(c, nom="crm"):
    return {s["name"]: s["mark"] for s in couverture(c, nom)["snapshots"]}


# --- les marques, lues comme l'écran les lira ------------------------------------------------------------------------------------


def test_sans_destination_finalisee_aucune_marque_n_est_rendue(client):
    creer_spark(client)
    c = couverture(client)
    assert c["destination"]["visible"] is False and [s["mark"] for s in c["snapshots"]] == [None]


def test_un_instantane_passe_de_planifie_a_sauvegarde_et_la_marque_verte_attend_la_generation(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-a")
    regler(client)
    creer_spark(client)            # la destination est saine : l'instantané demande, après le calme, une génération
    c = couverture(client)
    assert c["destination"]["visible"] is True and marques(client) == {"avant": "non_sauvegarde"}
    detail = c["snapshots"][0]["detail"]
    assert detail["raison"] == "planifie" and detail["next_attempt_at"], "la fenêtre dit QUAND elle partira"

    generer(client)                # « Sauvegarder maintenant »
    assert marques(client) == {"avant": "non_sauvegarde"}, "demandée n'est pas sauvegardée : rien n'est vert avant le manifeste"
    assert client.app.state.generateur.un_pas()["etat"] == "validee"
    c = couverture(client)
    assert marques(client) == {"avant": "sauvegarde"} and c["current"] is None
    d = c["snapshots"][0]["detail"]
    assert d["generation"] == c["last_generation"] and d["size_encrypted"] > 0 and d["key_id"] and d["committed_at"]


def test_la_destination_coupee_met_la_croix_et_garde_la_coche_verte_de_ce_qui_existe(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-b")
    regler(client)
    creer_spark(client, snapshots=("avant",))
    generer(client)
    client.app.state.generateur.un_pas()
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "apres"}).status_code == 201
    with connect(client.chemin) as db:
        db.execute("UPDATE backup_target SET state = 'degradee', state_cause = 'connexion', state_since = '2026-11-28T10:00:00Z'")
        db.commit()
    m = marques(client)
    assert m == {"avant": "sauvegarde", "apres": "destination_en_panne"}
    d = [s for s in couverture(client)["snapshots"] if s["name"] == "apres"][0]["detail"]
    assert d["cause"] == "connexion" and d["since"] == "2026-11-28T10:00:00Z"


# --- la progression de l'envoi ----------------------------------------------------------------------------------------------------


def test_pendant_l_envoi_la_marque_est_en_cours_et_dit_les_octets_envoyes_sans_pourcentage(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-c")
    regler(client)
    client.app.state.incus.export_octets = 14 * MIO
    creer_spark(client)
    with connect(client.chemin) as db:               # un plafond bas : l'envoi dure assez pour être observé
        db.execute("UPDATE backup_target SET bandwidth_limit_mbit = 24")
        db.commit()
    generer(client)
    fil = threading.Thread(target=client.app.state.generateur.un_pas)
    fil.start()
    vus: list[int] = []
    limite = time.monotonic() + 60
    while fil.is_alive() and time.monotonic() < limite:
        c = couverture(client)
        if c["current"] and c["current"]["state"] == "en_cours":
            assert marques(client) == {"avant": "en_cours"}
            progres = c["current"].get("progress")
            if progres:
                assert set(progres) == {"bytes_sent"}, "des octets, jamais un pourcentage"
                vus.append(progres["bytes_sent"])
        time.sleep(0.2)
    fil.join(timeout=60)
    assert vus, "la progression s'est vue pendant l'envoi"
    assert vus == sorted(vus) and vus[-1] > 0
    assert marques(client) == {"avant": "sauvegarde"} and couverture(client)["current"] is None
    assert "progress" not in (couverture(client)["current"] or {}), "une génération terminée n'a plus de progression"
    assert client.app.state.generateur.progression == {}, "le fil vide la progression : une seule génération à la fois"


# --- « Vérifier » une génération ---------------------------------------------------------------------------------------------------


def test_verifier_sans_mot_de_passe_rend_les_lignes_et_ne_notifie_pas(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-d")
    regler(client)
    creer_spark(client)
    generer(client)
    client.app.state.generateur.un_pas()
    r = client.post("/v1/sparks/crm/backup/verify")
    assert r.status_code == 200, r.text
    corps = r.json()
    assert corps["ok"] is True and [l["code"] for l in corps["lines"]] == ["G1", "G2", "G3", "G4", "G5"]
    assert not notification.notifiable("backup.verify", "ok", "human"), "une lecture ne réveille personne (§67.9)"


def test_verifier_un_export_abime_rend_200_avec_ok_faux_et_la_cause(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-e")
    regler(client)
    creer_spark(client)
    generer(client)
    client.app.state.generateur.un_pas()
    with connect(client.chemin) as db:
        cle = db.execute("SELECT export_key FROM backup_generation WHERE state = 'validee'").fetchone()[0]
    d.creer_client(d.Reglages(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, access_key_id=s3.ADMIN[0],
                              secret_access_key=s3.ADMIN[1], prefix="", addressing="path")).delete_object(Bucket=s3.BUCKET, Key=cle)
    r = client.post("/v1/sparks/crm/backup/verify")
    assert r.status_code == 200 and r.json()["ok"] is False
    assert {l["cause"] for l in r.json()["lines"] if l["cause"]} == {"export_absent"}


def test_verifier_les_refus_sont_appliques_par_le_serveur(client, minio):
    assert client.post("/v1/sparks/n-existe-pas/backup/verify").status_code == 404
    creer_spark(client)
    r = client.post("/v1/sparks/crm/backup/verify")
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_nothing_to_verify"
    destination(client, minio, f"mk-{os.getpid()}-f")
    r = client.post("/v1/sparks/crm/backup/verify")
    assert r.status_code == 409 and "validée" in r.json()["detail"]["message"], "rien n'a encore été produit"


# --- la destruction nomme la dernière sauvegarde ------------------------------------------------------------------------------------


def test_detruire_un_spark_sauvegarde_nomme_sa_derniere_sauvegarde_et_elle_survit(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-g")
    regler(client)
    creer_spark(client, snapshots=("avant", "apres"))
    ident = generer(client)
    client.app.state.generateur.un_pas()
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/sparks/crm/delete")
    assert r.status_code == 200, r.text
    corps = r.json()
    assert corps["deleted"] == "crm"
    dernier = corps["last_backup"]
    assert dernier["generation"] == ident and dernier["spark_id"] == spark_id
    assert dernier["committed_at"] and dernier["size_encrypted"] > 0
    assert sorted(dernier["snapshots"]) == ["apres", "avant"], "les instantanés qu'elle porte, en clair : ce que la récupération rendra"
    with connect(client.chemin) as db:     # §67.5 : la génération vit aussi longtemps que son archive, pas que son Spark
        assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (ident,)).fetchone()[0] == "validee"
        assert db.execute("SELECT COUNT(*) FROM backup_generation_snapshot WHERE generation_id = ?", (ident,)).fetchone()[0] == 2


def test_detruire_un_spark_jamais_sauvegarde_ne_nomme_rien(client):
    creer_spark(client)
    r = client.post("/v1/sparks/crm/delete")
    assert r.status_code == 200 and r.json() == {"deleted": "crm", "last_backup": None}


def test_la_derniere_sauvegarde_est_la_derniere_validee_pas_un_echec_posterieur(client, minio):
    destination(client, minio, f"mk-{os.getpid()}-h")
    regler(client)
    creer_spark(client)
    ident = generer(client)
    client.app.state.generateur.un_pas()
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, state, requested_at, error_cause)"
                   " SELECT 'g99999999T999999Z-zzzzzz', forge_uid, spark_id, spark_name, 'echouee', 'x', 'envoi' FROM backup_generation WHERE id = ?",
                   (ident,))
        db.commit()
    r = client.post("/v1/sparks/crm/delete")
    assert r.json()["last_backup"]["generation"] == ident
