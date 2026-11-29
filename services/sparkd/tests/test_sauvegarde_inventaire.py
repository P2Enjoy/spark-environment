"""@verifies docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (l'inventaire se lit sur S3, se met en cache au registre, dit la date de sa dernière
           lecture, et la garde quand le S3 ne répond pas ; par Forge puis par Spark ; une génération sans manifeste n'est pas comptée ;
           les anciennes générations conservées, ce qu'elles portent seules, les octets retenus ; le compte des Sparks qui ne sont pas sur cette
           Forge), §67.3 (la disposition), §67.5 (plusieurs Forges partagent un bucket et se LISENT) · docs/SCHEMA.md §8 bis (migration 028)

Un vrai MinIO. On ÉCRIT dans le bucket sans passer par le produit — l'identité et les objets d'une AUTRE Forge, un export sans manifeste — et l'on
regarde ce que l'inventaire en dit : un inventaire qui ne sait pas lire ce qu'il n'a pas écrit ne prouve rien.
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
    s3.retirer("spk165-pytest-inventaire")
    m = s3.demarrer("spk165-pytest-inventaire")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "i.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin = tmp_path / "i.db"
    yield c
    audit.set_canal(None)


def spec(nom):
    return {"name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
            "memory_bytes": 2 * 1024**3, "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3}


def creer_spark(c, nom, snapshots=("avant",)):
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
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}


def sauvegarder(c, nom):
    assert c.post(f"/v1/sparks/{nom}/backup").status_code == 202
    assert c.app.state.generateur.un_pas()["etat"] == "validee"


def s3c(minio):
    return d.creer_client(d.Reglages(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, access_key_id=s3.ADMIN[0],
                                     secret_access_key=s3.ADMIN[1], prefix="", addressing="path"))


def racine(c):
    with connect(c.chemin) as db:
        ligne = db.execute("SELECT prefix FROM backup_target").fetchone()
    return f"{ligne['prefix']}/spark-sauvegarde/v1/"


def lire(c, *, rafraichir=True):
    r = c.post("/v1/backup/inventory") if rafraichir else c.get("/v1/backup/inventory")
    assert r.status_code == 200, r.text
    return r.json()


def la_notre(inv):
    return next(f for f in inv["forges"] if f["own"])


def spark_de(forge, nom):
    return next(s for s in forge["sparks"] if s["name"] == nom)


# --- ce que le bucket porte -------------------------------------------------------------------------------------------------------


def test_l_inventaire_dit_par_forge_puis_par_spark_ce_que_le_bucket_porte_avec_les_tailles_et_les_dates_reelles(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-a")
    for nom in ("crm", "boutique"):
        creer_spark(client, nom)
        sauvegarder(client, nom)
    inv = lire(client)
    assert inv["read_at"] and inv["missing_here"] == 0
    nous = la_notre(inv)
    assert nous["uid"] and nous["hostname"] and nous["created_at"], "forge.json se lit sans clé"
    assert sorted(s["name"] for s in nous["sparks"]) == ["boutique", "crm"]
    crm = spark_de(nous, "crm")
    assert crm["present"] is True and crm["spark_id"] == client.get("/v1/sparks/crm").json()["id"]
    [g] = crm["generations"]
    with connect(client.chemin) as db:
        reg = db.execute("SELECT * FROM backup_generation WHERE spark_name = 'crm'").fetchone()
    assert g["id"] == reg["id"] and g["complete"] is True
    assert g["export_size"] == reg["size_encrypted"], "la taille est celle de l'OBJET au S3, relue — pas celle du registre recopiée"
    assert g["committed_at"] and crm["last"] == g["id"] and crm["bytes"] == g["export_size"]
    assert inv["totals"] == {"forges": 1, "sparks": 2, "generations": 2, "bytes": crm["bytes"] + spark_de(nous, "boutique")["bytes"]}


def test_la_lecture_est_mise_en_cache_et_datee_et_le_get_la_rend_sans_relire_le_s3(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-b")
    assert lire(client, rafraichir=False) == {"read_at": None, "forges": [], "missing_here": 0,
                                              "totals": {"forges": 0, "sparks": 0, "generations": 0, "bytes": 0}, "cached": True}
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    lue = lire(client)
    assert lue["cached"] is False
    # Le S3 est vidé SOUS le produit : le GET rend le cache, pas la réalité — c'est son rôle, et il le dit par `cached` et sa date.
    cles = [o["Key"] for o in s3c(minio).list_objects_v2(Bucket=s3.BUCKET, Prefix=racine(client)).get("Contents", [])]
    for cle in cles:
        s3c(minio).delete_object(Bucket=s3.BUCKET, Key=cle)
    cache = lire(client, rafraichir=False)
    assert cache["cached"] is True and cache["read_at"] == lue["read_at"] and cache["forges"] == lue["forges"]
    relue = lire(client)
    assert relue["forges"] == [] and relue["read_at"] >= lue["read_at"] and relue["cached"] is False, "un POST relit : le bucket est vide"


def test_un_spark_detruit_n_est_plus_ici_et_le_bandeau_le_compte(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-c")
    creer_spark(client, "crm")
    creer_spark(client, "boutique")
    sauvegarder(client, "crm")
    sauvegarder(client, "boutique")
    assert client.post("/v1/sparks/crm/delete").status_code == 200
    inv = lire(client)
    nous = la_notre(inv)
    assert spark_de(nous, "crm")["present"] is False and spark_de(nous, "boutique")["present"] is True
    assert inv["missing_here"] == 1, "« 1 Spark sauvegardé n'est pas sur cette Forge »"


def test_une_autre_forge_du_meme_bucket_se_lit_sans_se_confondre_avec_la_notre(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-d")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    base = racine(client)
    autre = f"{base}forges/forge-voisine-0001/"
    c = s3c(minio)
    c.put_object(Bucket=s3.BUCKET, Key=f"{autre}forge.json", Body=json.dumps(
        {"format": 1, "uid": "forge-voisine-0001", "hostname": "la-voisine", "created_at": "2026-01-01T00:00:00Z"}).encode())
    for gen, octets in (("g20260101T000000Z-aaaaaa", 100), ("g20260202T000000Z-bbbbbb", 250)):
        c.put_object(Bucket=s3.BUCKET, Key=f"{autre}sparks/api--0123456789abcdef01234567/{gen}/export.enc", Body=b"x" * octets)
        c.put_object(Bucket=s3.BUCKET, Key=f"{autre}sparks/api--0123456789abcdef01234567/{gen}/manifeste.enc", Body=b"m")
    inv = lire(client)
    assert [f["own"] for f in sorted(inv["forges"], key=lambda f: not f["own"])] == [True, False]
    voisine = next(f for f in inv["forges"] if not f["own"])
    assert voisine["uid"] == "forge-voisine-0001" and voisine["hostname"] == "la-voisine"
    api = spark_de(voisine, "api")
    assert api["spark_id"] == "0123456789abcdef01234567" and api["present"] is False
    assert [g["id"] for g in api["generations"]] == ["g20260101T000000Z-aaaaaa", "g20260202T000000Z-bbbbbb"]
    assert api["last"] == "g20260202T000000Z-bbbbbb" and api["bytes"] == 350
    assert inv["missing_here"] == 1, "le Spark d'une autre Forge n'est pas sur celle-ci"
    assert all(g.get("snapshots") is None for g in api["generations"]), "ce que le registre d'une autre Forge porte ne se lit pas d'ici"


def test_une_generation_sans_manifeste_est_dite_incomplete_et_jamais_comptee(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-e")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    base = racine(client)
    uid = la_notre(lire(client))["uid"]
    s3c(minio).put_object(Bucket=s3.BUCKET, Key=f"{base}forges/{uid}/sparks/crm--{spark_id(client)}/g29990101T000000Z-zzzzzz/export.enc", Body=b"y" * 999)
    inv = lire(client)
    crm = spark_de(la_notre(inv), "crm")
    orpheline = next(g for g in crm["generations"] if g["id"] == "g29990101T000000Z-zzzzzz")
    assert orpheline["complete"] is False and orpheline["committed_at"] is None and orpheline["incomplete_cause"] == "manifeste"
    assert crm["last"] != orpheline["id"], "sans manifeste, la plus grande n'est pas la dernière : elle n'existe pas (§67.3)"
    assert crm["bytes"] == next(g for g in crm["generations"] if g["complete"])["export_size"], "un orphelin n'est pas compté"
    assert inv["totals"]["generations"] == 1


def test_un_manifeste_dont_l_export_a_disparu_est_incomplete_avec_sa_cause_propre(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-j")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    with connect(client.chemin) as db:
        export = db.execute("SELECT export_key FROM backup_generation WHERE state = 'validee'").fetchone()[0]
    s3c(minio).delete_object(Bucket=s3.BUCKET, Key=export)
    inv = lire(client)
    g = spark_de(la_notre(inv), "crm")["generations"][0]
    assert g["complete"] is False and g["incomplete_cause"] == "export" and g["committed_at"], "le manifeste est là : il promet ce que le S3 n'a plus"
    assert spark_de(la_notre(inv), "crm")["last"] is None and inv["totals"]["generations"] == 0
    assert spark_de(la_notre(inv), "crm")["coverage"]["status"] == "a_jour", "le registre, lui, le tient toujours pour valide : l'écart se lit, il ne se devine pas"


def spark_id(c):
    return c.get("/v1/sparks/crm").json()["id"]


def test_les_anciennes_generations_conservees_disent_ce_qu_elles_portent_seules_et_les_octets_retenus(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-f")
    creer_spark(client, "crm", snapshots=("avant", "apres"))
    sauvegarder(client, "crm")
    # Un instantané détruit en local : la nouvelle génération ne le porte plus, l'ancienne est CONSERVÉE (§67.2).
    with connect(client.chemin) as db:
        db.execute("UPDATE backup_generation_snapshot SET size_bytes = 4096 WHERE name = 'apres'")
        db.commit()
    assert client.delete("/v1/sparks/crm/snapshots/apres").status_code == 200
    sauvegarder(client, "crm")
    inv = lire(client)
    crm = spark_de(la_notre(inv), "crm")
    assert len(crm["generations"]) == 2
    derniere = next(g for g in crm["generations"] if g["id"] == crm["last"])
    ancienne = next(g for g in crm["generations"] if g["id"] != crm["last"])
    assert derniere["kept"] is False and ancienne["kept"] is True
    assert sorted(derniere["snapshots"]) == ["avant"] and sorted(ancienne["snapshots"]) == ["apres", "avant"]
    assert ancienne["carries_alone"] == ["apres"], "ce que l'ancienne est SEULE à porter"
    assert ancienne["retained_bytes"] == 4096, "les octets retenus par des instantanés qui n'existent plus ici"
    assert crm["retained_bytes"] == 4096


def test_un_s3_muet_garde_la_derniere_lecture_datee_et_le_dit(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-g")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    lue = lire(client)
    with connect(client.chemin) as db:
        db.execute("UPDATE backup_target SET endpoint_url = 'http://127.0.0.1:9'")
        db.commit()
    r = client.post("/v1/backup/inventory")
    assert r.status_code == 502 and r.json()["detail"]["error"] == "backup_inventory_unreadable"
    assert "n'a pas pu être lu" in r.json()["detail"]["message"]
    derniere = r.json()["detail"]["last"]
    assert derniere["read_at"] == lue["read_at"] and derniere["forges"] == lue["forges"], "la dernière lecture, DATÉE, est rendue avec l'erreur"
    assert client.get("/v1/backup/inventory").json()["read_at"] == lue["read_at"]


def test_l_inventaire_exige_une_destination_active(client):
    assert client.post("/v1/backup/inventory").status_code == 409
    assert client.post("/v1/backup/inventory").json()["detail"]["error"] == "backup_state"
    assert client.get("/v1/backup/inventory").json()["read_at"] is None


def test_aucun_secret_dans_l_inventaire(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-h")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    brut = json.dumps(lire(client)) + json.dumps(client.get("/v1/backup/inventory").json())
    with connect(client.chemin) as db:
        cache = db.execute("SELECT inventory FROM backup_target").fetchone()[0]
    for interdit in (s3.ADMIN[1], s3.ADMIN[0]):
        assert interdit not in brut and interdit not in cache, "ni la clé secrète ni l'identifiant d'accès du S3"
    with connect(client.chemin) as db:
        cle_de_sauvegarde = client.post("/v1/backup/target/key/reveal", json={"password": MOT}).json()["cle"]
    assert cle_de_sauvegarde.replace("-", "") not in brut.replace("-", "") and cle_de_sauvegarde not in cache, "ni la clé de sauvegarde"


def test_la_couverture_des_sparks_d_ici_et_le_resultat_de_la_verification_en_profondeur_se_lisent_dans_l_inventaire(client, minio):
    destination(client, minio, f"inv-{os.getpid()}-i")
    creer_spark(client, "crm")
    sauvegarder(client, "crm")
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "apres"}).status_code == 201      # un instantané de plus : en retard
    crm = spark_de(la_notre(lire(client)), "crm")
    assert crm["coverage"] == {"status": "en_retard", "late_snapshots": 1}
    assert crm["generations"][0]["deep"] is None, "jamais vérifiée en profondeur : dit, pas deviné"
    assert client.post("/v1/sparks/crm/backup/verify-deep", json={}).status_code == 202
    client.app.state.generateur.un_pas()
    g = spark_de(la_notre(lire(client)), "crm")["generations"][0]
    assert g["deep"]["ok"] is True and g["deep"]["cause"] is None and g["deep"]["at"]
    # Un Spark détruit : plus de couverture (ses instantanés ne sont plus au registre), et c'est dit par `null`.
    assert client.post("/v1/sparks/crm/delete").status_code == 200
    assert spark_de(la_notre(lire(client)), "crm")["coverage"] is None


# --- la migration 028 --------------------------------------------------------------------------------------------------------------------


def test_la_migration_028_ajoute_le_cache_et_le_retour_arriere_le_retire(tmp_path):
    db = connect(tmp_path / "m.db")
    migrations.upgrade(db)
    colonnes = {r["name"] for r in db.execute("PRAGMA table_info(backup_target)")}
    assert {"inventory", "inventory_at"} <= colonnes
    assert tuple(db.execute("SELECT inventory, inventory_at FROM backup_target").fetchone()) == (None, None), "aucune lecture : le cache est vide, dit"
    while max(migrations.applied(db)) > 28:                 # la 029 (vérification en profondeur) se défait d'abord
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [28]
    assert not {"inventory", "inventory_at"} & {r["name"] for r in db.execute("PRAGMA table_info(backup_target)")}
    assert db.execute("SELECT state FROM backup_target").fetchone()[0] == "non_configuree", "le retour arrière ne touche pas au reste de la ligne"
    migrations.upgrade(db)
    assert "inventory" in {r["name"] for r in db.execute("PRAGMA table_info(backup_target)")}
    db.close()
