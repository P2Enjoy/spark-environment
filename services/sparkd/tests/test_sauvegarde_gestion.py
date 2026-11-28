"""@verifies docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (les réglages : le plafond de débit ; la purge : une génération ou toutes celles d'un Spark,
           le manifeste d'abord, le mot de passe de garde ET la frappe du nom appliqués par le serveur, `backup.purge` journalisé et notifié),
           §67.2 (le manifeste est supprimé d'abord : une génération sans manifeste n'existe pas), §67.5 (une Forge ne purge que SES générations),
           §67.9 (`backup.purge` notifie, `backup.settings` non) · CLAUDE.md §10 (toute règle d'accès est vérifiée par une requête directe)

Un vrai MinIO, un vrai registre, les vraies routes. Les refus se prouvent PAR REQUÊTE DIRECTE — sans l'écran —, et par ce que le BUCKET contient
ensuite : un refus qui laisserait le moindre octet supprimé serait un faux refus.
"""

from __future__ import annotations

import os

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
    s3.retirer("spk165-pytest-gestion")
    m = s3.demarrer("spk165-pytest-gestion")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "g.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin = tmp_path / "g.db"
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
    assert c.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200


def regler_fil(c):
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}


def sauvegarder(c, nom="crm"):
    assert c.post(f"/v1/sparks/{nom}/backup").status_code == 202
    assert c.app.state.generateur.un_pas()["etat"] == "validee"


def s3_client(minio):
    return d.creer_client(d.Reglages(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, access_key_id=s3.ADMIN[0],
                                     secret_access_key=s3.ADMIN[1], prefix="", addressing="path"))


def objets(minio, prefixe):
    return sorted(o["Key"] for o in s3_client(minio).list_objects_v2(Bucket=s3.BUCKET, Prefix=prefixe).get("Contents", []))


def cles_de(c, ident):
    with connect(c.chemin) as db:
        g = db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
        return g["manifest_key"], g["export_key"]


def prefixe_du_spark(c):
    with connect(c.chemin) as db:
        g = db.execute("SELECT manifest_key FROM backup_generation WHERE state = 'validee' LIMIT 1").fetchone()
    return g["manifest_key"].rsplit("/", 2)[0] + "/"


def une_forge(c, minio, prefixe, snapshots=("avant",)):
    destination(c, minio, prefixe)
    regler_fil(c)
    creer_spark(c, snapshots=snapshots)
    sauvegarder(c)
    with connect(c.chemin) as db:
        return db.execute("SELECT id FROM backup_generation WHERE state = 'validee' ORDER BY rowid DESC LIMIT 1").fetchone()[0]


# --- les réglages : le plafond de débit -----------------------------------------------------------------------------------------------


def test_le_plafond_de_debit_se_regle_avec_le_mot_de_passe_et_se_lit(client, minio):
    destination(client, minio, f"gs-{os.getpid()}-a")
    assert client.get("/v1/backup/target").json()["bandwidth_limit_mbit"] == 0
    r = client.put("/v1/backup/target/settings", json={"password": MOT, "bandwidth_limit_mbit": 40})
    assert r.status_code == 200, r.text
    assert r.json()["bandwidth_limit_mbit"] == 40
    assert client.get("/v1/backup/target").json()["bandwidth_limit_mbit"] == 40
    ligne = connect(client.chemin).execute("SELECT * FROM audit_log WHERE action = 'backup.settings'").fetchone()
    assert ligne["result"] == "ok" and "40" in ligne["message"]
    assert not notification.notifiable("backup.settings", "ok", "human"), "régler un plafond ne réveille personne (§67.9)"


def test_le_plafond_sans_mot_de_passe_ou_avec_un_mauvais_est_refuse_par_requete_directe(client, minio):
    destination(client, minio, f"gs-{os.getpid()}-b")
    for corps in ({"bandwidth_limit_mbit": 40}, {"password": "pas-le-bon", "bandwidth_limit_mbit": 40}):
        r = client.put("/v1/backup/target/settings", json=corps)
        assert r.status_code == 403 and r.json()["detail"]["error"] == "backup_password", corps
    assert client.get("/v1/backup/target").json()["bandwidth_limit_mbit"] == 0, "rien n'a été écrit"


@pytest.mark.parametrize("valeur", [-1, 100_001, 1.5, "40", True, None])
def test_un_plafond_invalide_est_refuse_sans_rien_ecrire(client, minio, valeur):
    destination(client, minio, f"gs-{os.getpid()}-c")
    r = client.put("/v1/backup/target/settings", json={"password": MOT, "bandwidth_limit_mbit": valeur})
    assert r.status_code == 422 and r.json()["detail"]["error"] == "backup_refused", valeur
    assert client.get("/v1/backup/target").json()["bandwidth_limit_mbit"] == 0


def test_sans_destination_il_n_y_a_rien_a_regler(client):
    r = client.put("/v1/backup/target/settings", json={"password": MOT, "bandwidth_limit_mbit": 10})
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_state"


def test_le_plafond_regle_ralentit_reellement_la_generation_suivante(client, minio):
    """Le réglage n'est pas décoratif : l'envoi le tient (§67.7). 40 Mbit/s : une part de 5 Mio met au moins 1 s ; deux parts pleines, 2 s."""
    import time

    destination(client, minio, f"gs-{os.getpid()}-d")
    client.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}
    client.app.state.incus.export_octets = 11 * MIO
    creer_spark(client)
    assert client.put("/v1/backup/target/settings", json={"password": MOT, "bandwidth_limit_mbit": 40}).status_code == 200
    assert client.post("/v1/sparks/crm/backup").status_code == 202
    debut = time.monotonic()
    assert client.app.state.generateur.un_pas()["etat"] == "validee"
    assert time.monotonic() - debut >= 2.0, "40 Mbit/s : au moins 1 s par part de 5 Mio"


# --- la purge -----------------------------------------------------------------------------------------------------------------------------


def test_purger_une_generation_supprime_le_manifeste_d_abord_puis_l_export_puis_le_registre(client, minio, monkeypatch):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-e")
    manifeste, export = cles_de(client, ident)
    assert {manifeste, export} <= set(objets(minio, manifeste.rsplit("/", 1)[0]))
    ordre: list[str] = []
    vrai = d.creer_client

    class Espion:
        def __init__(self, c): self._c = c
        def __getattr__(self, nom): return getattr(self._c, nom)
        def delete_object(self, **kw):
            ordre.append(kw["Key"])
            return self._c.delete_object(**kw)

    monkeypatch.setattr(d, "creer_client", lambda *a, **k: Espion(vrai(*a, **k)))
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json={"password": MOT, "spark_id": spark_id, "generation": ident, "confirm_name": "crm"})
    assert r.status_code == 200, r.text
    assert r.json()["purged"] == [ident] and r.json()["bytes"] > 0
    assert ordre == [manifeste, export], "le manifeste d'abord : une génération sans manifeste n'existe pas (§67.2)"
    assert objets(minio, manifeste.rsplit("/", 1)[0]) == [], "plus rien au bucket"
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (ident,)).fetchone()[0] == "supprimee"
        ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.purge'").fetchone()
    assert ligne["result"] == "ok" and ident in ligne["payload"]
    assert notification.notifiable("backup.purge", "ok", "human"), "une purge détruit des points de reprise : elle notifie (§67.9)"


def test_apres_une_purge_les_instantanes_perdent_leur_coche_sans_qu_une_autre_sauvegarde_soit_demandee(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-f")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    assert client.get("/v1/sparks/crm/backup").json()["coverage"]["snapshots"][0]["mark"] == "sauvegarde"
    assert client.post("/v1/backup/purge", json={"password": MOT, "spark_id": spark_id, "confirm_name": "crm"}).status_code == 200
    couverture = client.get("/v1/sparks/crm/backup").json()["coverage"]
    assert couverture["status"] == "jamais" and couverture["snapshots"][0]["mark"] != "sauvegarde"
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_job WHERE state IN ('en_attente', 'en_cours')").fetchone()[0] == 0, (
            "le propriétaire a voulu cette purge : aucune génération n'est redemandée d'office")


def test_purger_toutes_les_generations_d_un_spark_sans_en_nommer_une(client, minio):
    ident1 = une_forge(client, minio, f"gs-{os.getpid()}-g", snapshots=("avant", "apres"))
    # Une seconde génération qui NE porte PAS l'instantané « apres » : la règle ⊆ garde donc la première (§67.2).
    assert client.delete("/v1/sparks/crm/snapshots/apres").status_code == 200
    sauvegarder(client)
    with connect(client.chemin) as db:
        validees = [r[0] for r in db.execute("SELECT id FROM backup_generation WHERE state = 'validee' ORDER BY rowid")]
    assert len(validees) == 2 and validees[0] == ident1, "l'ancienne est conservée : elle porte seule « apres »"
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json={"password": MOT, "spark_id": spark_id, "confirm_name": "crm"})
    assert r.status_code == 200 and sorted(r.json()["purged"]) == sorted(validees)
    assert objets(minio, prefixe_du_spark_apres(client, validees)) == []


def prefixe_du_spark_apres(c, idents):
    with connect(c.chemin) as db:
        m = db.execute("SELECT manifest_key FROM backup_generation WHERE id = ?", (idents[0],)).fetchone()[0]
    return m.rsplit("/", 2)[0] + "/"


# --- les refus : appliqués par le serveur, prouvés par requête directe, le bucket intact -----------------------------------------------------


def corps(spark_id, **extra):
    return {"password": MOT, "spark_id": spark_id, "confirm_name": "crm", **extra}


def intact(client, minio, ident):
    manifeste, export = cles_de(client, ident)
    assert {manifeste, export} <= set(objets(minio, manifeste.rsplit("/", 1)[0])), "le bucket a perdu un objet"
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (ident,)).fetchone()[0] == "validee"
        assert db.execute("SELECT COUNT(*) FROM audit_log WHERE action = 'backup.purge'").fetchone()[0] == 0


def test_la_purge_sans_mot_de_passe_ou_avec_un_mauvais_est_refusee_et_rien_n_est_supprime(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-h")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    for mot in (None, "", "pas-le-bon"):
        c = corps(spark_id)
        if mot is None:
            c.pop("password")
        else:
            c["password"] = mot
        r = client.post("/v1/backup/purge", json=c)
        assert r.status_code == 403 and r.json()["detail"]["error"] == "backup_password", repr(mot)
    intact(client, minio, ident)


def test_la_purge_sans_le_nom_du_spark_ou_avec_un_autre_est_refusee_meme_avec_le_bon_mot_de_passe(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-i")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    for frappe in (None, "", "CRM", "crm ", "crm-production"):
        c = corps(spark_id)
        if frappe is None:
            c.pop("confirm_name")
        else:
            c["confirm_name"] = frappe
        r = client.post("/v1/backup/purge", json=c)
        assert r.status_code == 422 and r.json()["detail"]["error"] == "backup_purge_name", repr(frappe)
    intact(client, minio, ident)


def test_une_generation_ou_un_spark_inconnus_sont_un_404_sans_rien_supprimer(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-j")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json=corps(spark_id, generation="g20000101T000000Z-aaaaaa"))
    assert r.status_code == 404 and r.json()["detail"]["error"] == "backup_purge_not_found"
    r = client.post("/v1/backup/purge", json=corps("spark-qui-n-existe-pas"))
    assert r.status_code == 404
    intact(client, minio, ident)


def test_une_generation_d_un_autre_spark_ne_se_purge_pas_en_nommant_celui_ci(client, minio):
    destination(client, minio, f"gs-{os.getpid()}-k")
    regler_fil(client)
    creer_spark(client, "crm")
    creer_spark(client, "boutique")
    sauvegarder(client, "crm")
    sauvegarder(client, "boutique")
    with connect(client.chemin) as db:
        celle_de_boutique = db.execute("SELECT id FROM backup_generation WHERE spark_name = 'boutique'").fetchone()[0]
    crm_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json=corps(crm_id, generation=celle_de_boutique))
    assert r.status_code == 404, "une génération se purge par SON Spark : le nom frappé ne la désigne pas"
    intact(client, minio, celle_de_boutique)


def test_une_generation_en_cours_n_est_jamais_purgee(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-l")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, state, step, requested_at, started_at)"
                   " SELECT 'g29990101T000000Z-zzzzzz', forge_uid, spark_id, spark_name, 'en_cours', 'envoi', 'x', 'x' FROM backup_generation WHERE id = ?",
                   (ident,))
        db.commit()
    r = client.post("/v1/backup/purge", json=corps(spark_id))
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_purge_busy"
    intact(client, minio, ident)


def test_la_purge_refuse_une_destination_qui_n_est_pas_active(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-m")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    assert client.post("/v1/backup/target/disable", json={"password": MOT}).status_code == 200
    r = client.post("/v1/backup/purge", json=corps(spark_id))
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_state"
    intact(client, minio, ident)


def test_une_forge_ne_purge_que_ses_generations(client, minio):
    """Les objets d'une AUTRE Forge, sous le même bucket, ne sont jamais touchés — même si un registre les nommait."""
    ident = une_forge(client, minio, f"gs-{os.getpid()}-n")
    with connect(client.chemin) as db:
        g = db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
        # Une ligne de registre dont l'identifiant de Forge n'est pas celui de cette Forge (une génération « distante »).
        db.execute("INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, origin, state, requested_at, committed_at, export_key, manifest_key)"
                   " VALUES ('g20000101T000000Z-bbbbbb', 'autre-forge', 'S-AUTRE', 'crm', 'distante', 'validee', 'x', 'x', ?, ?)",
                   (g["export_key"], g["manifest_key"]))
        db.commit()
    r = client.post("/v1/backup/purge", json={"password": MOT, "spark_id": "S-AUTRE", "confirm_name": "crm"})
    assert r.status_code == 404, "une génération distante ne se purge pas d'ici"
    intact(client, minio, ident)


# --- ce que le S3 porte et que le registre ignore : un export sans manifeste (SPK-165, livraison B) ----------------------------------------------


ORPHELINE = "g29990101T000000Z-abcdef"


def poser_un_orphelin(c, minio, ident):
    """Un export SANS manifeste sous le préfixe de cette Forge : ce qu'une panne entre la fin de l'export et l'écriture du manifeste laisse (§67.2)."""
    manifeste, _ = cles_de(c, ident)
    base = manifeste.rsplit("/", 2)[0] + f"/{ORPHELINE}/"
    s3_client(minio).put_object(Bucket=s3.BUCKET, Key=f"{base}export.enc", Body=b"o" * 777)
    return base


def test_un_export_sans_manifeste_se_purge_en_nommant_sa_generation_et_le_registre_n_en_sait_rien(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-o")
    base = poser_un_orphelin(client, minio, ident)
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json=corps(spark_id, generation=ORPHELINE))
    assert r.status_code == 200, r.text
    assert r.json()["purged"] == [ORPHELINE] and r.json()["bytes"] == 777
    assert objets(minio, base) == [], "l'orphelin est parti"
    manifeste, export = cles_de(client, ident)
    assert {manifeste, export} <= set(objets(minio, manifeste.rsplit("/", 1)[0])), "la génération valide n'a pas bougé"


def test_purger_un_orphelin_demande_le_meme_mot_de_passe_et_le_meme_nom(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-p")
    base = poser_un_orphelin(client, minio, ident)
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json=corps(spark_id, generation=ORPHELINE, password="pas-le-bon"))
    assert r.status_code == 403
    r = client.post("/v1/backup/purge", json=corps(spark_id, generation=ORPHELINE, confirm_name="boutique"))
    assert r.status_code == 422 and r.json()["detail"]["error"] == "backup_purge_name"
    assert len(objets(minio, base)) == 1, "l'orphelin est toujours là"


def test_un_identifiant_de_generation_qui_n_en_est_pas_un_est_refuse_avant_de_toucher_au_s3(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-q")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    for faux in ("../autre-forge/sparks", "g1", "", "*", "g29990101T000000Z-abcdef/../../x"):
        r = client.post("/v1/backup/purge", json=corps(spark_id, generation=faux))
        assert r.status_code == 404, repr(faux)
    intact(client, minio, ident)


def test_une_generation_qui_n_existe_nulle_part_reste_un_404(client, minio):
    ident = une_forge(client, minio, f"gs-{os.getpid()}-r")
    spark_id = client.get("/v1/sparks/crm").json()["id"]
    r = client.post("/v1/backup/purge", json=corps(spark_id, generation="g29990101T000000Z-000000"))
    assert r.status_code == 404 and r.json()["detail"]["error"] == "backup_purge_not_found"
    intact(client, minio, ident)
