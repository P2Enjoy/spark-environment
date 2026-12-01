"""@verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (les contrôles qui n'écrivent rien ; l'identité reprise ou la copie ; le registre d'abord ; l'import en flux
           avec l'empreinte comparée au manifeste ; le choix d'un instantané ; la fiche rattachée ligne par ligne ; le Spark rendu ARRÊTÉ ; chaque étape défait ce qu'elle
           a fait ; le S3 reste INTACT ; `backup.recover` notifié), §67.5 (une génération vit aussi longtemps que son archive), §67.4 (la clé de sauvegarde)
           · docs/SCHEMA.md §8 bis (migration 030)

Un vrai MinIO, un vrai registre, le double d'Incus. Le scénario qui compte : un Spark détruit puis RÉCUPÉRÉ — ses instantanés retrouvent leurs coches, ses secrets
se déchiffrent avec le coffre de cette Forge, et le bucket n'a pas bougé d'un octet. On abîme l'export sans passer par le produit pour voir l'import se défaire.
"""

from __future__ import annotations

import json
import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, destination_s3 as d, environnement, migrations, notification, projets, sauvegarde_chiffrement as chiffrement, sshkeys
from sparkd import sauvegarde_recuperation as rec
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect
from sparkd.incus import IncusError

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
MIO = 1024 * 1024
CLE_SSH = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl poste-de-preuve"


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk166-pytest-recuperation")
    m = s3.demarrer("spk166-pytest-recuperation")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "r.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin, c.cle_forge = tmp_path / "r.db", tmp_path / "cle"
    yield c
    audit.set_canal(None)


@pytest.fixture
def forge_b(tmp_path):
    """Une SECONDE Forge, neuve — registre vide, coffre à elle, son Incus —, qui lit le même bucket : le sinistre (une Forge neuve, un S3, une clé gardée ailleurs)."""
    dossier = tmp_path / "forge-b"
    dossier.mkdir()
    source = {"SPARKD_DB": str(dossier / "b.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(dossier / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    c.chemin, c.cle_forge = dossier / "b.db", dossier / "cle"
    yield c
    audit.set_canal(None)


def configurer_forge_b(b, minio, prefixe):
    """La Forge neuve configure SA destination dans le même bucket et sous le même préfixe : elle génère SA clé, qui n'ouvre pas les archives de l'autre."""
    r = b.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET, "addressing": "path",
                                         "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1], "prefix": prefixe})
    assert r.status_code == 200, r.text
    assert b.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    b.cle_de_sauvegarde = r.json()["cle"]


def uid_de(c) -> str:
    with connect(c.chemin) as db:
        return db.execute("SELECT uid FROM forge WHERE id = 1").fetchone()[0]


def depuis_a(a, b, sid, **extra):
    return {"spark_id": sid, "forge_uid": uid_de(a), "read_key": a.cle_de_sauvegarde, **extra}


def spec(nom="crm", memoire=2 * 1024**3):
    return {"name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
            "memory_bytes": memoire, "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3}


def cle_forge(c) -> bytes:
    from sparkd import environnement as env
    return env.charger_cle(str(c.cle_forge))


def monde(c, minio, prefixe, octets=300_000, mac=None, exterieur=False, protege=False, sortie=False):
    """Un Spark `crm` à deux instantanés (a, b), de quoi remplir sa fiche, une destination saine et UNE génération validée."""
    c.app.state.incus.export_octets = octets
    assert c.post("/v1/sparks", json=spec()).status_code == 201
    assert c.post("/v1/sparks/crm/apply").status_code in (200, 201)
    for s in ("a", "b"):
        assert c.post("/v1/sparks/crm/snapshots", json={"name": s}).status_code == 201
    with connect(c.chemin) as db:       # le pire cas de l'ordre : deux instantanés à la MÊME seconde, dont l'identifiant trie à l'envers de la création
        db.execute("UPDATE snapshot SET created_at = '2026-11-29T00:00:00Z'")
        db.execute("UPDATE snapshot SET id = 'zzzz-a' WHERE incus_name = 'a'")
        db.execute("UPDATE snapshot SET id = 'aaaa-b' WHERE incus_name = 'b'")
        db.commit()
    if mac:      # la MAC qu'Incus pose à la création : l'export la porte, et l'import la CONSERVE (SPK-160)
        c.app.state.incus.update_instance_config("crm", {"volatile.eth0.hwaddr": mac})
    sid = c.get("/v1/sparks/crm").json()["id"]
    if exterieur:        # ce que la fiche porte et que le registre SEUL connaît : un réseau privé, une route (et une désactivée), un port, un lien
        assert c.post("/v1/networks", json={"name": "interne"}).status_code == 201
        assert c.post("/v1/networks/interne/members", json={"spark": "crm"}).status_code == 201
        assert c.post("/v1/ingress", json={"spark": "crm", "domain": "crm.exemple.test", "port": 8080, "tls": True}).status_code == 201
        assert c.post("/v1/ingress", json={"spark": "crm", "domain": "ancien.exemple.test", "port": 8081, "tls": False}).status_code == 201
        assert c.post("/v1/ports", json={"spark": "crm", "public_port": 2222, "target_port": 22, "protocol": "tcp", "note": "ssh"}).status_code == 201
        assert c.post("/v1/networks/interne/links", json={"spark": "crm", "public_port": 3333, "target_port": 5432}).status_code == 201
        with connect(c.chemin) as db:
            db.execute("UPDATE ingress_route SET enabled = 0 WHERE domain = 'ancien.exemple.test'")
            db.commit()
    if sortie:          # SPK-193 : une sortie ouverte au Spark, que la fiche doit emporter
        assert c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "587", "label": "relais SMTP"}).status_code == 201
    if protege:
        assert c.post("/v1/sparks/crm/protection", json={"password": "garde-de-preuve"}).status_code == 200
    cle = cle_forge(c)
    with connect(c.chemin) as db:
        sshkeys.register(db, "poste", CLE_SSH)
        sshkeys.grant(db, sid, "poste")
        environnement.poser(db, cle, "spark", sid, "MODE", "production")
        environnement.poser(db, cle, "spark", sid, "JETON", "valeur-secrete-de-preuve", secret=True)
        environnement.poser(db, cle, "forge", None, "CATALOGUE_X", "du-catalogue")
        environnement.cocher(db, sid, "CATALOGUE_X")
        db.execute("INSERT INTO spark_note (spark_id, note_id, body, revision, origin, updated_at) VALUES (?, 'readme', 'Le CRM de la boutique.', 3, 'console', 'x')", (sid,))
        pid = projets.create(db, "Client Martin")["id"]
        db.execute("INSERT INTO spark_project (spark_id, project_id) VALUES (?, ?)", (sid, pid))
        db.execute("INSERT INTO health_check (id, spark_id, name, kind, target, expected, schedule, threshold, enabled, state, created_at, updated_at)"
                   " VALUES ('h1', ?, 'api', 'http', '/sante', 200, '*/5 * * * *', 3, 1, 'healthy', 'x', 'x')", (sid,))
        db.execute("INSERT INTO sla (spark_id, enabled, schedule, retention_days, retention_count, next_run_at, created_at, updated_at) VALUES (?, 1, '0 2 * * *', 7, 5, 'x', 'x', 'x')", (sid,))
        db.commit()
    r = c.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET, "addressing": "path",
                                          "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1], "prefix": prefixe})
    assert r.status_code == 200, r.text
    assert c.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    c.cle_de_sauvegarde = r.json()["cle"]          # ce que la personne a gardée ailleurs : c'est elle qu'on retape sur une autre Forge
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}
    assert c.post("/v1/sparks/crm/backup").status_code == 202
    assert c.app.state.generateur.un_pas()["etat"] == "validee"
    return sid


def s3c(minio):
    return d.creer_client(d.Reglages(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, access_key_id=s3.ADMIN[0],
                                     secret_access_key=s3.ADMIN[1], prefix="", addressing="path"))


def bucket(minio):
    return sorted((o["Key"], o["Size"], o["ETag"]) for o in s3c(minio).list_objects_v2(Bucket=s3.BUCKET).get("Contents", []))


def detruire(c):
    r = c.post("/v1/sparks/crm/delete")
    assert r.status_code == 200, r.text
    return r.json()


def recuperer(c, sid, **corps):
    return c.post("/v1/backup/recover", json={"spark_id": sid, **corps})


def attendre(c, ident, secondes=60):
    limite = time.monotonic() + secondes
    while time.monotonic() < limite:
        r = c.get(f"/v1/backup/recoveries/{ident}").json()
        if r["state"] != "en_cours":
            return r
        time.sleep(0.2)
    raise AssertionError("la récupération n'a pas fini")


def lignes(r):
    return {l["code"]: l for l in r["report"]["lines"]}


# --- les contrôles : rien n'est écrit ---------------------------------------------------------------------------------------------------------


def test_l_apercu_ne_n_ecrit_nulle_part_et_dit_chaque_controle(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-a")
    detruire(client)
    avant = bucket(minio)
    with connect(client.chemin) as db:
        spark_avant = db.execute("SELECT COUNT(*) FROM spark").fetchone()[0]
        audit_avant = db.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid})
    assert r.status_code == 200, r.text
    corps = r.json()
    assert corps["ok"] is True and [l["code"] for l in corps["lines"]] == ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9", "R10", "R11"]
    assert corps["plan"]["name"] == "crm" and corps["plan"]["identity"] == "reprise" and corps["plan"]["snapshots"] == ["a", "b"]
    assert bucket(minio) == avant, "récupérer LIT : le S3 n'est jamais écrit"
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM spark").fetchone()[0] == spark_avant
        assert db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0] == audit_avant, "même le journal : un aperçu n'est pas un geste"
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()]


def test_un_spark_ou_une_generation_inconnus_sont_un_404(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-b")
    assert client.post("/v1/backup/recover/preview", json={"spark_id": "inconnu"}).status_code == 404
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid, "generation": "g20000101T000000Z-aaaaaa"})
    assert r.status_code == 404 and r.json()["detail"]["error"] == "backup_recover_not_found"
    assert recuperer(client, "inconnu").status_code == 404


def test_une_destination_inactive_refuse_les_deux_routes_avec_sa_ligne(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-c")
    detruire(client)
    assert client.post("/v1/backup/target/disable", json={"password": MOT}).status_code == 200
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid})
    assert r.status_code == 200 and r.json()["ok"] is False and r.json()["lines"][0]["code"] == "R1" and r.json()["lines"][0]["etat"] == "echec"
    r = recuperer(client, sid)
    assert r.status_code == 422 and r.json()["detail"]["error"] == "backup_recover_refused" and r.json()["detail"]["lines"][0]["etat"] == "echec"


# --- récupérer après une destruction : l'identité est reprise ------------------------------------------------------------------------------


def test_un_spark_detruit_est_recupere_avec_son_identite_ses_instantanes_et_leurs_coches(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-d")
    adresse = client.get("/v1/sparks/crm").json()["ipv4_address"]
    detruire(client)
    avant = bucket(minio)
    r = recuperer(client, sid)
    assert r.status_code == 202, r.text
    fini = attendre(client, r.json()["id"])
    assert fini["state"] == "terminee", fini
    spark = client.get("/v1/sparks/crm").json()
    assert spark["id"] == sid, "l'identité d'origine est reprise"
    assert spark["state"] == "stopped", "le Spark est rendu ARRÊTÉ : le démarrer est un geste ordinaire"
    assert spark["ipv4_address"] == adresse, "l'adresse d'origine est reprise quand elle est libre"
    assert "crm" in [i["name"] for i in client.app.state.incus.instances()]
    assert [s["name"] for s in client.app.state.incus.snapshots("crm")] == ["a", "b"]
    couverture = client.get("/v1/sparks/crm/backup").json()["coverage"]
    assert {s["name"]: s["mark"] for s in couverture["snapshots"]} == {"a": "sauvegarde", "b": "sauvegarde"}, (
        "la génération existante redevient son historique : les coches reviennent")
    assert couverture["status"] == "a_jour"
    texte = json.dumps(fini["report"], ensure_ascii=False) + json.dumps(client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json(), ensure_ascii=False)
    assert "`" not in texte, "le rapport s'affiche tel quel à l'écran : aucun balisage de code n'y a sa place"
    assert bucket(minio) == avant, "le S3 n'a pas bougé d'un octet"


def test_la_fiche_se_rattache_ligne_par_ligne_et_les_secrets_se_dechiffrent_avec_le_coffre(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-e")
    detruire(client)
    fini = attendre(client, recuperer(client, sid).json()["id"])
    l = lignes(fini)
    assert l["F4"]["etat"] == "ok" and "1 clé(s) accordée(s)" in l["F4"]["message"]
    assert "2 entrée(s) posée(s) dont 1 secret(s) rechiffré(s)" in l["F5"]["message"]
    assert l["F6"]["etat"] == "ok" and l["F7"]["etat"] == "ok" and l["F9"]["etat"] == "ok" and l["F10"]["etat"] == "ok"
    with connect(client.chemin) as db:
        cle = cle_forge(client)
        env = {e["name"]: e for e in db.execute("SELECT * FROM env_entry WHERE scope = 'spark' AND spark_id = ?", (sid,))}
        assert env["MODE"]["value"] == "production"
        assert environnement.dechiffrer(cle, "JETON", env["JETON"]["value_enc"]) == "valeur-secrete-de-preuve", "rechiffré avec le coffre de CETTE Forge"
        assert env["JETON"]["value"] in (None, ""), "un secret n'est jamais posé en clair au registre"
        assert db.execute("SELECT COUNT(*) FROM spark_ssh_key WHERE spark_id = ?", (sid,)).fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM env_selection WHERE spark_id = ?", (sid,)).fetchone()[0] == 1
        note = db.execute("SELECT * FROM spark_note WHERE spark_id = ?", (sid,)).fetchone()
        assert note["body"] == "Le CRM de la boutique." and note["revision"] == 3
        assert db.execute("SELECT p.name FROM spark_project sp JOIN project p ON p.id = sp.project_id WHERE sp.spark_id = ?", (sid,)).fetchone()[0] == "Client Martin"
        h = db.execute("SELECT * FROM health_check WHERE spark_id = ?", (sid,)).fetchone()
        assert h["name"] == "api" and h["state"] == "unknown", "la DÉFINITION se restaure ; l'état et les relevés, non"
        sla = db.execute("SELECT * FROM sla WHERE spark_id = ?", (sid,)).fetchone()
        assert sla["schedule"] == "0 2 * * *" and sla["retention_days"] == 7 and sla["next_run_at"] != "x", "la prochaine prise est RECALCULÉE"
    brut = json.dumps(fini)
    assert "valeur-secrete-de-preuve" not in brut and "ssh-ed25519" not in brut, "le rapport ne porte ni secret ni clé"


def _pose(client, nom, **extra):
    base = spec(nom, memoire=512 * MIO)
    assert client.post("/v1/sparks", json={**base, **extra}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code in (200, 201)


def test_routes_ports_liens_et_reseaux_sont_retablis_par_les_fonctions_ordinaires_dans_l_ordre_des_dependances(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-f", exterieur=True)
    detruire(client)
    assert client.get("/v1/networks/interne").json()["members"] == [], "le réseau reste, l'adhésion est partie avec le Spark"
    apercu = client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json()
    r11 = next(l for l in apercu["lines"] if l["code"] == "R11")
    assert r11["etat"] == "ok" and "rien ne s'oppose" in r11["message"], r11
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee", fini
    assert [l["code"] for l in fini["report"]["lines"] if l["code"] in ("F11", "F12", "F13", "F14")] == ["F11", "F12", "F13", "F14"], "l'ordre des dépendances"
    l = lignes(fini)
    assert l["F11"]["etat"] == "ok" and "interne" in l["F11"]["message"]
    assert l["F12"]["etat"] == "ok" and "2 route(s)" in l["F12"]["message"]
    assert l["F13"]["etat"] == "ok" and "2 port(s)" in l["F13"]["message"]
    assert l["F14"]["etat"] == "information" and "n'était pas protégé" in l["F14"]["message"]
    with connect(client.chemin) as db:
        routes = {r["domain"]: dict(r) for r in db.execute("SELECT * FROM ingress_route WHERE spark_id = ?", (sid,))}
        assert routes["crm.exemple.test"]["target_port"] == 8080 and routes["crm.exemple.test"]["tls"] == 1 and routes["crm.exemple.test"]["enabled"] == 1
        assert routes["ancien.exemple.test"]["tls"] == 0 and routes["ancien.exemple.test"]["enabled"] == 0, "une route désactivée le reste"
        assert routes["crm.exemple.test"]["applied_at"], "Caddy l'a reçue : `applied_at` est posé"
        ports = {(p["public_port"], p["scope"] != "internet"): dict(p) for p in db.execute("SELECT * FROM published_port WHERE spark_id = ?", (sid,))}
        assert set(ports) == {(2222, False), (3333, True)} and ports[(2222, False)]["note"] == "ssh" and all(p["applied_at"] for p in ports.values())
        assert db.execute("SELECT COUNT(*) FROM private_network_member WHERE spark_id = ?", (sid,)).fetchone()[0] == 1
    from sparkd import ingress
    assert "crm.exemple.test" in ingress.domaines_servis(client.app.state.caddy.config), "et Caddy sert la route"
    devices = client.app.state.incus.created["crm"]["devices"]
    assert any(n.startswith("pub-") for n in devices) and any(n.startswith("lnk-") for n in devices), sorted(devices)
    assert sum(1 for d in devices.values() if d.get("type") == "nic") == 2, "eth0 et l'interface du réseau privé"


def test_les_conflits_sont_nommes_jamais_resolus_et_la_cellule_importee_ne_garde_pas_ce_qui_n_est_pas_au_registre(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-v", exterieur=True)
    detruire(client)
    _pose(client, "autre")
    assert client.post("/v1/ingress", json={"spark": "autre", "domain": "crm.exemple.test", "port": 9000, "tls": True}).status_code == 201
    assert client.post("/v1/ports", json={"spark": "autre", "public_port": 2222, "target_port": 22}).status_code == 201
    assert client.delete("/v1/networks/interne").status_code == 200, "le réseau n'existe plus sur cette Forge"
    apercu = client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json()
    r11 = next(l for l in apercu["lines"] if l["code"] == "R11")
    assert apercu["ok"] is True, "un conflit est un avertissement, pas un refus : la récupération reste possible"
    assert r11["etat"] == "avertissement" and "« autre »" in r11["message"] and "crm.exemple.test" in r11["message"] and "2222" in r11["message"] and "interne" in r11["message"], r11
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee", fini
    l = lignes(fini)
    assert l["F11"]["etat"] == "avertissement" and "« interne »" in l["F11"]["message"] and "n'existe pas sur cette Forge" in l["F11"]["message"]
    assert l["F12"]["etat"] == "avertissement" and "crm.exemple.test" in l["F12"]["message"] and "« autre »" in l["F12"]["message"] and "1 route(s) rétablie(s)" in l["F12"]["message"]
    assert l["F13"]["etat"] == "avertissement" and "2222" in l["F13"]["message"] and "« autre »" in l["F13"]["message"] and "3333" in l["F13"]["message"]
    with connect(client.chemin) as db:
        assert db.execute("SELECT s.name FROM ingress_route r JOIN spark s ON s.id = r.spark_id WHERE r.domain = 'crm.exemple.test'").fetchone()[0] == "autre", "la route de l'autre Spark n'est pas touchée"
        assert db.execute("SELECT s.name FROM published_port p JOIN spark s ON s.id = p.spark_id WHERE p.public_port = 2222").fetchone()[0] == "autre"
        assert db.execute("SELECT COUNT(*) FROM published_port WHERE spark_id = ?", (sid,)).fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM private_network_member WHERE spark_id = ?", (sid,)).fetchone()[0] == 0
    devices = client.app.state.incus.created["crm"]["devices"]
    assert not [n for n in devices if n.startswith(("pub-", "lnk-"))], f"la cellule importée écouterait un port qui n'est pas à elle : {sorted(devices)}"
    assert [n for n, d in devices.items() if d.get("type") == "nic"] == ["eth0"], "ni NIC d'un réseau absent de cette Forge : la cellule ne démarrerait pas"
    assert client.get("/v1/sparks/crm").json()["state"] == "stopped"


def test_une_route_que_caddy_refuse_est_enregistree_et_dite_non_appliquee(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-w", exterieur=True)
    detruire(client)
    client.app.state.caddy.fail = True
    try:
        fini = attendre(client, recuperer(client, sid).json()["id"])
    finally:
        client.app.state.caddy.fail = False
    assert fini["state"] == "terminee", "une route ne défait pas un Spark entier"
    ligne = lignes(fini)["F12"]
    assert ligne["etat"] == "avertissement" and "enregistrée" in ligne["message"] and "non appliquée" in ligne["message"]
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM ingress_route WHERE spark_id = ? AND applied_at IS NULL", (sid,)).fetchone()[0] == 2, "l'écart reste VISIBLE (§18.5)"


def test_un_port_qu_incus_refuse_est_enregistre_et_dit_non_applique(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-x", exterieur=True)
    detruire(client)
    incus = client.app.state.incus
    vrai, appels = incus.set_publication_devices, []

    def refuse_au_second_appel(nom, devices):          # le 1er est le NETTOYAGE de l'instance importée, le 2e l'APPLICATION des ports du registre
        appels.append(nom)
        if len(appels) == 2:
            raise IncusError("Incus refuse les devices.")
        return vrai(nom, devices)

    incus.set_publication_devices = refuse_au_second_appel
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee" and len(appels) == 2
    ligne = lignes(fini)["F13"]
    assert ligne["etat"] == "avertissement" and "non appliqué" in ligne["message"] and "Incus refuse les devices" in ligne["message"]
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM published_port WHERE spark_id = ? AND applied_at IS NULL", (sid,)).fetchone()[0] == 2


def test_une_cellule_dont_on_ne_sait_pas_nettoyer_la_configuration_reseau_est_defaite(client, minio):
    """Une cellule qui garderait les proxys de l'original écouterait des ports qui ne sont pas à elle : mieux vaut défaire l'import que la laisser."""
    sid = monde(client, minio, f"rc-{os.getpid()}-n", exterieur=True)
    detruire(client)
    client.app.state.incus.fail_next["set_publication_devices"] = "Incus refuse de nettoyer."
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "echouee" and fini["error_cause"] == "reseau" and "Incus refuse de nettoyer" in fini["error_message"]
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()], "l'instance importée est supprimée"
    assert client.get("/v1/sparks/crm").json()["state"] == "error"


def test_la_protection_est_restituee_telle_quelle_en_dernier_et_seul_le_mot_de_passe_d_origine_la_leve(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-y", protege=True)
    with connect(client.chemin) as db:
        avant = dict(db.execute("SELECT protected_at, protection_hash, protection_salt, protection_params FROM spark WHERE id = ?", (sid,)).fetchone())
    assert avant["protection_hash"]
    assert client.request("DELETE", "/v1/sparks/crm/protection", json={"password": "garde-de-preuve"}).status_code == 200
    detruire(client)
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee", fini
    assert [l["code"] for l in fini["report"]["lines"]][-1] == "F14", "la protection est restituée EN DERNIER"
    ligne = lignes(fini)["F14"]
    assert ligne["etat"] == "ok" and "telle quelle" in ligne["message"]
    with connect(client.chemin) as db:
        apres = dict(db.execute("SELECT protected_at, protection_hash, protection_salt, protection_params FROM spark WHERE id = ?", (sid,)).fetchone())
    assert apres == avant, "les quatre colonnes reviennent ensemble, identiques"
    assert client.request("DELETE", "/v1/sparks/crm/protection", json={"password": "un-autre-mot"}).status_code == 403
    assert client.request("DELETE", "/v1/sparks/crm/protection", json={"password": "garde-de-preuve"}).status_code == 200, "le mot de passe d'origine la lève"
    assert "valeur-secrete-de-preuve" not in json.dumps(fini) and avant["protection_hash"] not in json.dumps(fini), "le rapport ne porte ni secret ni empreinte"


def test_eth0_suit_l_adresse_du_registre_quand_l_adresse_d_origine_n_est_pas_reprise(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-z")
    fini = attendre(client, recuperer(client, sid).json()["id"])      # une COPIE : l'original est encore là
    assert fini["state"] == "terminee"
    copie = client.get("/v1/sparks/crm-recupere").json()
    original = client.get("/v1/sparks/crm").json()
    assert copie["ipv4_address"] != original["ipv4_address"]
    assert client.app.state.incus.created["crm-recupere"]["devices"]["eth0"]["ipv4.address"] == copie["ipv4_address"], (
        "l'import garde l'`ipv4.address` de l'ORIGINAL : deux cellules sur la même adresse")
    assert client.app.state.incus.created["crm"]["devices"]["eth0"]["ipv4.address"] == original["ipv4_address"], "l'original n'est pas touché"


def test_le_geste_notifie_et_l_issue_est_un_evenement_du_runtime_qui_ne_notifie_pas(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-g")
    detruire(client)
    attendre(client, recuperer(client, sid).json()["id"])
    with connect(client.chemin) as db:
        geste = db.execute("SELECT * FROM audit_log WHERE action = 'backup.recover'").fetchone()
        issue = db.execute("SELECT * FROM audit_log WHERE action = 'backup.recovered'").fetchone()
    assert geste["result"] == "ok" and "crm" in geste["message"] and "demandée" in geste["message"] and geste["actor_class"] != "runtime"
    assert notification.notifiable("backup.recover", "ok", geste["actor_class"]), "récupérer rend les accès SSH de la fiche : comme `sshkey.grant`, c'est notifié (§67.9)"
    assert issue["result"] == "ok" and "RÉCUPÉRÉ" in issue["message"] and issue["actor_class"] == "runtime"
    assert not notification.notifiable("backup.recovered", "ok", "runtime") and not notification.notifiable("backup.recovered", "error", "runtime")


# --- la copie à côté de l'original ------------------------------------------------------------------------------------------------------------


def test_une_copie_a_cote_de_l_original_prend_un_nom_une_identite_neuve_et_efface_la_mac(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-h", mac="00:16:3e:aa:bb:cc")
    apercu = client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json()
    assert apercu["plan"]["name"] == "crm-recupere" and apercu["plan"]["identity"] == "copie"
    assert next(l for l in apercu["lines"] if l["code"] == "R7")["message"].startswith("Un Spark de cette identité existe déjà")
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee" and fini["spark_id"] != sid
    copie = client.get("/v1/sparks/crm-recupere").json()
    assert copie["state"] == "stopped" and copie["ipv4_address"] != client.get("/v1/sparks/crm").json()["ipv4_address"]
    assert not client.app.state.incus.created["crm-recupere"]["config"].get("volatile.eth0.hwaddr"), "la MAC conservée par l'import est effacée"
    assert client.app.state.incus.created["crm"]["config"]["volatile.eth0.hwaddr"] == "00:16:3e:aa:bb:cc", "l'original, lui, n'est pas touché"
    assert lignes(fini)["F2b"]["etat"] == "ok"
    # Le `raw.lxc` de l'instance NOMME ses cgroups : l'export emporte ceux de l'ORIGINAL, et la copie viserait les siens (« File exists », la cellule ne démarre pas — vu sur Incus 7.6 réel).
    raw_copie = client.app.state.incus.created["crm-recupere"]["config"]["raw.lxc"]
    assert "spark.slice/crm-recupere\n" in raw_copie and "spark.slice/monitor-crm-recupere\n" in raw_copie and "spark.slice/crm\n" not in raw_copie, raw_copie
    assert "spark.slice/crm\n" in client.app.state.incus.created["crm"]["config"]["raw.lxc"], "l'original garde les siens"
    marques = {s["name"]: s["mark"] for s in client.get("/v1/sparks/crm-recupere/backup").json()["coverage"]["snapshots"]}
    assert set(marques.values()) <= {"non_sauvegarde"}, "une copie repart SANS coche : ses instantanés ne sont pas ceux de la génération"


def test_un_nom_pris_est_refuse_par_les_contrôles_sans_rien_ecrire(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-i")
    avant = bucket(minio)
    r = recuperer(client, sid, name="crm")
    assert r.status_code == 422
    nom = next(l for l in r.json()["detail"]["lines"] if l["code"] == "R6")
    assert nom["etat"] == "echec" and "existe déjà" in nom["message"]
    r = recuperer(client, sid, name="Nom_Invalide")
    assert r.status_code == 422 and "invalide" in next(l for l in r.json()["detail"]["lines"] if l["code"] == "R6")["message"]
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0
    assert bucket(minio) == avant


# --- l'admission : la même fonction que la création ------------------------------------------------------------------------------------------


def test_une_capacite_insuffisante_est_refusee_avec_le_refus_motive_de_la_creation_sans_rien_ecrire(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-j")
    detruire(client)
    with connect(client.chemin) as db:         # la Forge n'a plus que 1 Gio de mémoire : la fiche de `crm` (2 Gio) n'y tient plus
        db.execute("UPDATE forge SET memory_total_bytes = ?, memory_reserve_bytes = 0, overcommit_memory = 1.0", (1024**3,))
        db.commit()
    avant = bucket(minio)
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json()
    admission = next(l for l in r["lines"] if l["code"] == "R8")
    assert r["ok"] is False and admission["etat"] == "echec"
    assert "memory" in admission["message"].lower() or "mémoire" in admission["message"].lower(), admission["message"]
    refus = recuperer(client, sid)
    assert refus.status_code == 422 and refus.json()["detail"]["error"] == "backup_recover_refused"
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM spark WHERE name = 'crm'").fetchone()[0] == 0, "un Spark refusé n'est PAS écourté : rien n'est créé"
        assert db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()]
    assert bucket(minio) == avant


@pytest.mark.parametrize("mode,extra", [("dedicated", {"cpu_cores": 1}), ("shared-pinned", {"cpu_cores": 1, "cpu_reservation": 0.25})])
def test_un_spark_dont_les_coeurs_sont_attribues_est_refuse_par_l_admission(client, minio, mode, extra):
    """`dedicated` et `shared-pinned` retirent des cœurs du pool PARTAGÉ à l'application (`cores.carve`) et en portent la liste dans `limits.cpu` : un import ne
    passe pas par cette attribution, et deux Sparks se retrouveraient sur les mêmes cœurs. Refusé, dit — pas écourté, pas deviné."""
    monde(client, minio, f"rc-{os.getpid()}-t{mode[:2]}")
    base = spec("epingle")
    base.pop("cpu_reservation")
    r = client.post("/v1/sparks", json={**base, "cpu_mode": mode, **extra})
    assert r.status_code == 201, r.text
    assert client.post("/v1/sparks/epingle/apply").status_code in (200, 201)
    assert client.post("/v1/sparks/epingle/snapshots", json={"name": "a"}).status_code == 201
    ident = client.get("/v1/sparks/epingle").json()["id"]
    assert client.post("/v1/sparks/epingle/backup").status_code == 202
    assert client.app.state.generateur.un_pas()["etat"] == "validee"
    assert client.post("/v1/sparks/epingle/delete").status_code == 200
    r = client.post("/v1/backup/recover/preview", json={"spark_id": ident}).json()
    admission = next(l for l in r["lines"] if l["code"] == "R8")
    assert r["ok"] is False and admission["etat"] == "echec" and mode in admission["message"] and "cœurs dédiés" in admission["message"], admission
    refus = recuperer(client, ident)
    assert refus.status_code == 422 and refus.json()["detail"]["error"] == "backup_recover_refused"
    with connect(client.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM spark WHERE name = 'epingle'").fetchone()[0] == 0 and db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0


# --- le choix d'un instantané -------------------------------------------------------------------------------------------------------------------


def test_recuperer_un_instantane_nomme_ramene_la_copie_et_les_plus_recents_restent_sur_le_s3(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-k")
    detruire(client)
    apercu = client.post("/v1/backup/recover/preview", json={"spark_id": sid, "snapshot": "a"}).json()
    r5 = next(l for l in apercu["lines"] if l["code"] == "R5")
    assert r5["etat"] == "avertissement" and "restent sur le S3" in r5["message"] and "b" in r5["message"], "l'écran le dit AVANT le geste"
    assert apercu["plan"]["left_on_s3"] == ["b"]
    avant = bucket(minio)
    fini = attendre(client, recuperer(client, sid, snapshot="a").json()["id"])
    assert fini["state"] == "terminee"
    assert [s["name"] for s in client.app.state.incus.snapshots("crm")] == ["a"]
    with connect(client.chemin) as db:
        assert [r["incus_name"] for r in db.execute("SELECT incus_name FROM snapshot WHERE spark_id = ?", (sid,))] == ["a"]
    assert client.app.state.incus.created["crm"]["restored"] == "a"
    assert bucket(minio) == avant, "l'instantané « b » reste sur le S3 : la génération n'a pas bougé"
    assert client.post("/v1/backup/recover/preview", json={"spark_id": sid, "snapshot": "z"}).json()["ok"] is False


# --- chaque étape défait ce qu'elle a fait ---------------------------------------------------------------------------------------------------------


def test_un_export_altere_defait_l_import_et_laisse_le_spark_en_erreur_avec_sa_cause(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-l")
    detruire(client)
    with connect(client.chemin) as db:
        export = db.execute("SELECT export_key FROM backup_generation WHERE state = 'validee'").fetchone()[0]
    brut = bytearray(s3c(minio).get_object(Bucket=s3.BUCKET, Key=export)["Body"].read())
    brut[len(brut) // 2] ^= 0x01
    s3c(minio).put_object(Bucket=s3.BUCKET, Key=export, Body=bytes(brut))
    avant = bucket(minio)
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "echouee" and fini["error_cause"] == "dechiffrement"
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()], "l'instance importée est SUPPRIMÉE"
    spark = client.get("/v1/sparks/crm").json()
    assert spark["state"] == "error" and "ne se déchiffre pas" in (spark["last_error"] or ""), "le Spark reste en erreur, avec sa cause"
    assert bucket(minio) == avant, "récupérer n'écrit jamais au S3, même en échec"
    with connect(client.chemin) as db:
        assert db.execute("SELECT result FROM audit_log WHERE action = 'backup.recovered'").fetchone()[0] == "error"
    assert client.post("/v1/sparks/crm/delete").status_code == 200, "et on peut supprimer ce Spark à moitié récupéré, puis recommencer"


def test_une_empreinte_qui_n_est_pas_celle_du_manifeste_defait_l_import_meme_si_l_export_se_dechiffre(client, minio):
    """Le déchiffrement n'est pas l'intégrité du CONTENU : un export valide, mais qui n'est pas celui que le manifeste décrit, doit être refusé."""
    import io
    from sparkd import cible_sauvegarde as cible, sauvegarde_chiffrement as chiffrement, sauvegarde_fiche as fiche
    sid = monde(client, minio, f"rc-{os.getpid()}-s")
    detruire(client)
    with connect(client.chemin) as db:
        g = db.execute("SELECT * FROM backup_generation WHERE state = 'validee'").fetchone()
        cle = cible._cle_de_sauvegarde(db.execute("SELECT * FROM backup_target WHERE id = 1").fetchone(), cle_forge(client))
    brut = s3c(minio).get_object(Bucket=s3.BUCKET, Key=g["manifest_key"])["Body"].read()
    clair = io.BytesIO()
    chiffrement.dechiffrer_flux(cle, "manifeste", g["id"], io.BytesIO(brut), clair)
    manifeste = fiche.lire_manifeste(clair.getvalue())
    manifeste["sha256"] = "ff" * 32          # un manifeste qui décrit un AUTRE contenu
    rechiffre = io.BytesIO()
    chiffrement.chiffrer_flux(cle, "manifeste", g["id"], io.BytesIO(fiche.serialiser_manifeste(manifeste)), rechiffre)
    s3c(minio).put_object(Bucket=s3.BUCKET, Key=g["manifest_key"], Body=rechiffre.getvalue())
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "echouee" and fini["error_cause"] == "empreinte" and "empreinte" in fini["error_message"]
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()], "l'instance importée est supprimée"
    assert client.get("/v1/sparks/crm").json()["state"] == "error"


def test_un_import_refuse_ne_laisse_pas_le_fil_de_dechiffrement_bloque_sur_un_tuyau_que_personne_ne_lit(client, minio):
    """Le déchiffrement écrit dans un tuyau BORNÉ : si l'import s'arrête, le fil ne doit pas rester pendu à l'écriture (un fil, un flux S3 ouvert, par échec)."""
    sid = monde(client, minio, f"rc-{os.getpid()}-u", octets=24 * MIO)
    detruire(client)
    client.app.state.incus.fail_next["import_instance"] = "Incus refuse l'import."
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "echouee" and fini["error_cause"] == "import"
    limite = time.monotonic() + 5
    while time.monotonic() < limite and any(t.name == "sparkd-recuperation-dechiffrement" for t in threading.enumerate()):
        time.sleep(0.1)
    assert not [t for t in threading.enumerate() if t.name == "sparkd-recuperation-dechiffrement"], "le fil de déchiffrement est resté bloqué"


def test_un_import_refuse_par_incus_defait_et_dit_la_cause(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-m")
    detruire(client)
    client.app.state.incus.fail_next["import_instance"] = "Incus refuse l'import."
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "echouee" and fini["error_cause"] == "import" and "Incus refuse l'import" in fini["error_message"]
    assert "crm" not in [i["name"] for i in client.app.state.incus.instances()]
    assert client.get("/v1/sparks/crm").json()["state"] == "error"


def test_un_manifeste_illisible_est_une_ligne_en_echec_des_les_controles(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-n")
    with connect(client.chemin) as db:
        manifeste = db.execute("SELECT manifest_key FROM backup_generation WHERE state = 'validee'").fetchone()[0]
    s3c(minio).put_object(Bucket=s3.BUCKET, Key=manifeste, Body=os.urandom(300))
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid}).json()
    assert r["ok"] is False and next(l for l in r["lines"] if l["code"] == "R3")["etat"] == "echec"


# --- une seule à la fois ----------------------------------------------------------------------------------------------------------------------


def test_une_generation_en_cours_ou_une_autre_recuperation_retient_la_demande(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-o")
    detruire(client)
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, state, step, requested_at, started_at)"
                   " SELECT 'g29990101T000000Z-zzzzzz', forge_uid, 'ailleurs', 'ailleurs', 'en_cours', 'envoi', 'x', 'x' FROM backup_generation LIMIT 1")
        db.commit()
    r = recuperer(client, sid)
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_recover_busy"
    with connect(client.chemin) as db:
        db.execute("DELETE FROM backup_generation WHERE id = 'g29990101T000000Z-zzzzzz'")
        db.execute("INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, state, step, requested_at)"
                   " VALUES ('r1', '', 'x', 'g', 'x', 'en_cours', 'import', 'x')")
        db.commit()
    r = recuperer(client, sid)
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_recover_busy"


def test_une_verification_en_profondeur_en_cours_retient_aussi_la_demande(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-q")
    detruire(client)
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_job (kind, spark_id, generation_id, state, requested_at, not_before) VALUES ('verification_profonde', ?, 'g', 'en_cours', 'x', 'x')", (sid,))
        db.commit()
    r = recuperer(client, sid)
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_recover_busy" and "vérification en profondeur" in r.json()["detail"]["message"]


def test_la_file_ne_sert_rien_tant_qu_une_recuperation_court_puis_reprend_quand_elle_est_finie(client, minio):
    monde(client, minio, f"rc-{os.getpid()}-r")
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "c"}).status_code == 201
    assert client.post("/v1/sparks/crm/backup").status_code == 202
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, state, step, requested_at)"
                   " VALUES ('r1', '', 'x', 'g', 'x', 'en_cours', 'import', 'x')")
        db.commit()
    assert client.app.state.generateur.un_pas() is None, "une récupération tient le lien et le disque : aucune génération ne part"
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_job WHERE kind = 'generation' ORDER BY id DESC LIMIT 1").fetchone()[0] == "en_attente"
        db.execute("UPDATE backup_recovery SET state = 'terminee' WHERE id = 'r1'")
        db.commit()
    assert client.app.state.generateur.un_pas()["etat"] == "validee", "la récupération finie, la file reprend"


def test_une_recuperation_qui_a_perdu_son_processus_passe_echouee_au_demarrage(client, minio):
    with connect(client.chemin) as db:
        db.execute("INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, state, step, requested_at)"
                   " VALUES ('r1', '', 'x', 'g', 'x', 'en_cours', 'import', 'x')")
        assert rec.abandonner_celles_d_un_processus_mort(db) == 1
        r = rec.lire(db, "r1")
    assert r["state"] == "echouee" and r["error_cause"] == "redemarrage" and "la relancer" in r["error_message"]


@pytest.mark.filterwarnings("ignore::pytest.PytestUnhandledThreadExceptionWarning")      # la mort du fil EST le scénario : `SystemExit` n'est pas rattrapé
def test_une_recuperation_morte_avec_son_spark_a_moitie_recupere_le_passe_en_erreur_avant_la_reconciliation(client, minio, monkeypatch, tmp_path):
    sid = monde(client, minio, f"rc-{os.getpid()}-p")
    detruire(client)

    def meurt(*a, **k):                      # `SystemExit` n'est PAS une `Exception` : le déroulé ne la rattrape pas, comme un processus tué net
        raise SystemExit("le processus meurt ici")

    monkeypatch.setattr(rec, "_rattacher_les_instantanes", meurt)
    ident = recuperer(client, sid).json()["id"]
    for fil in [t for t in threading.enumerate() if t.name == "sparkd-recuperation"]:
        fil.join(30)
    monkeypatch.undo()
    with connect(client.chemin) as db:
        assert db.execute("SELECT state FROM backup_recovery WHERE id = ?", (ident,)).fetchone()[0] == "en_cours", "mort en plein milieu : rien ne l'a conclue"
        assert db.execute("SELECT state FROM spark WHERE id = ?", (sid,)).fetchone()[0] == "creating"
    # `sparkd` repart : la récupération passe `echouee`, son Spark `error` — et la réconciliation, qui lit « arrêté » ce qui a une instance, ne le promeut pas
    with connect(client.chemin) as db:
        assert rec.abandonner_celles_d_un_processus_mort(db) == 1
        from sparkd import sparks
        sparks.reconcile_all(db, {"crm": (True, False)})
        spark = db.execute("SELECT state, last_error FROM spark WHERE id = ?", (sid,)).fetchone()
        assert spark["state"] == "error" and "redémarré" in spark["last_error"], dict(spark)
        assert rec.lire(db, ident)["state"] == "echouee"
    # et le vrai démarrage de l'application le fait seul, avant sa réconciliation
    with connect(client.chemin) as db:
        db.execute("UPDATE backup_recovery SET state = 'en_cours', error_cause = NULL WHERE id = ?", (ident,))
        db.execute("UPDATE spark SET state = 'creating', last_error = NULL WHERE id = ?", (sid,))
        db.commit()
    redemarre = TestClient(create_app(load({"SPARKD_DB": str(client.chemin), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(client.cle_forge)})))
    with connect(client.chemin) as db:
        assert rec.lire(db, ident)["state"] == "echouee" and rec.lire(db, ident)["error_cause"] == "redemarrage"
        assert db.execute("SELECT state FROM spark WHERE id = ?", (sid,)).fetchone() is None or db.execute("SELECT state FROM spark WHERE id = ?", (sid,)).fetchone()[0] != "stopped"
    del redemarre


def test_lire_une_recuperation_inconnue_est_un_404(client):
    assert client.get("/v1/backup/recoveries/r-inconnue").status_code == 404


# --- la migration 030 --------------------------------------------------------------------------------------------------------------------------


def test_la_migration_030_pose_la_table_et_son_index_unique_et_le_retour_arriere_la_retire(tmp_path):
    db = connect(tmp_path / "m.db")
    migrations.upgrade(db)
    assert "backup_recovery" in {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    db.execute("INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, state, requested_at) VALUES ('a', '', 's', 'g', 'n', 'en_cours', 'x')")
    with pytest.raises(Exception, match="UNIQUE"):
        db.execute("INSERT INTO backup_recovery (id, spark_id, source_spark_id, generation_id, spark_name, state, requested_at) VALUES ('b', '', 's', 'g', 'n', 'en_cours', 'x')")
    while max(migrations.applied(db)) > 30:                 # la 031 (clés de lecture) se défait d'abord
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [30]
    assert "backup_recovery" not in {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    db.close()


# --- livraison C : une autre Forge du même bucket, la clé qu'on retape ------------------------------------------------------------------------


def test_une_forge_neuve_recupere_un_spark_d_une_autre_avec_la_seule_cle_gardee_ailleurs(client, forge_b, minio):
    prefixe = f"rc-{os.getpid()}-c1"
    sid = monde(client, minio, prefixe, exterieur=False)
    configurer_forge_b(forge_b, minio, prefixe)
    avant = bucket(minio)
    corps = depuis_a(client, forge_b, sid)
    apercu = forge_b.post("/v1/backup/recover/preview", json=corps).json()
    assert apercu["ok"] is True, apercu
    assert [l["code"] for l in apercu["lines"]] == [f"R{i}" for i in range(1, 12)]
    cle = next(l for l in apercu["lines"] if l["code"] == "R2")
    assert cle["etat"] == "ok" and "saisie" in cle["message"] and cle["titre"] == "Clé"
    assert next(l for l in apercu["lines"] if l["code"] == "R7")["message"].startswith("Le Spark reprend son identité"), "le registre de la Forge neuve ne le porte pas : identité reprise"
    r = forge_b.post("/v1/backup/recover", json=corps)
    assert r.status_code == 202, r.text
    fini = attendre(forge_b, r.json()["id"])
    assert fini["state"] == "terminee", fini
    spark = forge_b.get("/v1/sparks/crm").json()
    assert spark["id"] == sid and spark["state"] == "stopped"
    assert [x["name"] for x in forge_b.app.state.incus.snapshots("crm")] == ["a", "b"]
    with connect(forge_b.chemin) as db:
        env = {e["name"]: e for e in db.execute("SELECT * FROM env_entry WHERE scope = 'spark' AND spark_id = ?", (sid,))}
        assert environnement.dechiffrer(cle_forge(forge_b), "JETON", env["JETON"]["value_enc"]) == "valeur-secrete-de-preuve", "rechiffré avec le coffre de la Forge NEUVE"
        ligne = db.execute("SELECT * FROM backup_recovery").fetchone()
        assert ligne["source_forge_uid"] == uid_de(client) and ligne["source_key_id"] == chiffrement.identifiant_de_cle(chiffrement.lire_cle(client.cle_de_sauvegarde))
        trace = json.dumps([dict(x) for x in db.execute("SELECT * FROM audit_log")]) + json.dumps(dict(ligne))
    brut = client.cle_de_sauvegarde
    for forme in (brut, brut.replace("-", ""), brut.replace("-", "").lower()):
        assert forme not in trace and forme not in json.dumps(fini) and forme not in json.dumps(apercu), "la clé saisie n'est écrite NULLE PART"
    marques = {x["name"]: x["mark"] for x in forge_b.get("/v1/sparks/crm/backup").json()["coverage"]["snapshots"]}
    assert set(marques.values()) == {"non_sauvegarde"}, "aucune génération dans CE registre : ses instantanés ne sont pas couverts avant la première génération de cette Forge"
    assert bucket(minio) == avant, "récupérer d'une autre Forge LIT : le S3 n'a pas bougé d'un octet"
    assert client.get("/v1/sparks/crm").json()["state"] != "error", "la Forge d'origine n'est pas touchée"


def test_les_refus_de_la_cle_se_disent_avant_de_toucher_au_manifeste_ou_a_l_export(client, forge_b, minio):
    prefixe = f"rc-{os.getpid()}-c2"
    sid = monde(client, minio, prefixe)
    configurer_forge_b(forge_b, minio, prefixe)
    base = {"spark_id": sid, "forge_uid": uid_de(client)}

    def apercu(**extra):
        return forge_b.post("/v1/backup/recover/preview", json={**base, **extra}).json()

    sans = apercu()
    assert sans["ok"] is False and [l["code"] for l in sans["lines"]] == ["R1", "R2"], "rien n'est lu après une clé refusée"
    assert "n'est pas connue" in sans["lines"][1]["message"] and sans["lines"][1]["remede"]
    mal_formee = apercu(read_key="ceci n'est pas une clé")
    assert mal_formee["ok"] is False and [l["code"] for l in mal_formee["lines"]] == ["R1", "R2"] and "56 caractères" in mal_formee["lines"][1]["message"]
    assert "ceci n'est pas" not in json.dumps(mal_formee), "le message ne cite jamais ce qui a été tapé"
    inconnue = apercu(read_key=chiffrement.formater_cle(os.urandom(32)))
    assert inconnue["ok"] is False and [l["code"] for l in inconnue["lines"]] == ["R1", "R2"] and "aucune archive de ce bucket" in inconnue["lines"][1]["message"].lower()
    la_sienne = apercu(read_key=forge_b.cle_de_sauvegarde)       # SA clé : elle a un `.verif`, mais n'ouvre pas ce manifeste
    assert la_sienne["ok"] is False and la_sienne["lines"][1]["etat"] == "ok" and la_sienne["lines"][2]["code"] == "R3" and la_sienne["lines"][2]["etat"] == "echec"
    assert "aucune clé" in la_sienne["lines"][2]["message"]
    assert forge_b.post("/v1/backup/recover", json={**base, "read_key": forge_b.cle_de_sauvegarde}).status_code == 422
    with connect(forge_b.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0 and db.execute("SELECT COUNT(*) FROM spark").fetchone()[0] == 0


def test_la_source_inconnue_ou_mal_formee_est_refusee_sans_composer_de_cle_d_objet(client, forge_b, minio):
    prefixe = f"rc-{os.getpid()}-c3"
    sid = monde(client, minio, prefixe)
    configurer_forge_b(forge_b, minio, prefixe)
    cle = client.cle_de_sauvegarde
    for uid in ("../" + uid_de(client), "x" * 40, uid_de(client).upper(), "a/b"):
        r = forge_b.post("/v1/backup/recover/preview", json={"spark_id": sid, "forge_uid": uid, "read_key": cle})
        assert r.status_code == 422, (uid, r.status_code, r.text)
    r = forge_b.post("/v1/backup/recover/preview", json={"spark_id": sid, "forge_uid": "0" * 32, "read_key": cle})
    assert r.status_code == 404 and r.json()["detail"]["error"] == "backup_recover_not_found", "une Forge qui n'a rien écrit ici"
    r = forge_b.post("/v1/backup/recover/preview", json={"spark_id": "../x", "forge_uid": uid_de(client), "read_key": cle})
    assert r.status_code == 422
    r = forge_b.post("/v1/backup/recover/preview", json={"spark_id": "0" * 24, "forge_uid": uid_de(client), "read_key": cle})
    assert r.status_code == 404
    r = forge_b.post("/v1/backup/recover/preview", json={**depuis_a(client, forge_b, sid), "generation": "g20000101T000000Z-aaaaaa"})
    assert r.status_code == 404


def test_garder_la_cle_de_lecture_exige_le_mot_de_passe_de_garde_par_requete_directe_et_rien_n_est_garde_sans_lui(client, forge_b, minio):
    prefixe = f"rc-{os.getpid()}-c4"
    sid = monde(client, minio, prefixe)
    configurer_forge_b(forge_b, minio, prefixe)
    corps = depuis_a(client, forge_b, sid, keep_read_key=True)
    for refus in ({}, {"password": ""}, {"password": "pas-le-bon"}):
        r = forge_b.post("/v1/backup/recover", json={**corps, **refus})
        assert r.status_code == 403 and r.json()["detail"]["error"] == "backup_password", (refus, r.status_code)
    with connect(forge_b.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_read_key").fetchone()[0] == 0, "rien n'est gardé sans le mot de passe"
        assert db.execute("SELECT COUNT(*) FROM backup_recovery").fetchone()[0] == 0 and db.execute("SELECT COUNT(*) FROM spark").fetchone()[0] == 0
    # une clé qui NE PASSE PAS les contrôles n'est pas gardée, même avec le bon mot de passe
    r = forge_b.post("/v1/backup/recover", json={**corps, "read_key": forge_b.cle_de_sauvegarde, "password": MOT})
    assert r.status_code == 422
    with connect(forge_b.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_read_key").fetchone()[0] == 0
    r = forge_b.post("/v1/backup/recover", json={**corps, "password": MOT})
    assert r.status_code == 202, r.text
    assert attendre(forge_b, r.json()["id"])["state"] == "terminee"
    ident = chiffrement.identifiant_de_cle(chiffrement.lire_cle(client.cle_de_sauvegarde))
    with connect(forge_b.chemin) as db:
        gardee = db.execute("SELECT * FROM backup_read_key").fetchall()
        assert [g["id"] for g in gardee] == [ident]
        assert client.cle_de_sauvegarde.replace("-", "") not in json.dumps(dict(gardee[0])), "chiffrée, jamais en clair"
        assert bytes.fromhex(environnement.dechiffrer(cle_forge(forge_b), f"backup:read-key:{ident}", gardee[0]["key_enc"])) == chiffrement.lire_cle(client.cle_de_sauvegarde)
        geste = db.execute("SELECT * FROM audit_log WHERE action = 'backup.read_key'").fetchone()
        assert geste["result"] == "ok" and ident in geste["message"] and client.cle_de_sauvegarde.replace("-", "") not in geste["message"]
    assert notification.notifiable("backup.read_key", "ok", "human") and not notification.notifiable("backup.read_key_remove", "ok", "human")
    # la clé gardée se retrouve toute seule
    sans = forge_b.post("/v1/backup/recover/preview", json={"spark_id": sid, "forge_uid": uid_de(client)}).json()
    cle = next(l for l in sans["lines"] if l["code"] == "R2")
    assert cle["etat"] == "ok" and "gardée" in cle["message"] and ident in cle["message"], cle
    # la lecture n'en rend que l'identifiant ; le retrait est gardé aussi
    liste = forge_b.get("/v1/backup/read-keys").json()
    assert [k["id"] for k in liste["keys"]] == [ident] and client.cle_de_sauvegarde.replace("-", "") not in json.dumps(liste)
    assert forge_b.request("DELETE", f"/v1/backup/read-keys/{ident}", json={}).status_code == 403
    assert forge_b.request("DELETE", f"/v1/backup/read-keys/{ident}", json={"password": "pas-le-bon"}).status_code == 403
    assert forge_b.get("/v1/backup/read-keys").json()["keys"], "un retrait refusé ne retire rien"
    assert forge_b.request("DELETE", f"/v1/backup/read-keys/{ident}", json={"password": MOT}).status_code == 200
    assert forge_b.get("/v1/backup/read-keys").json()["keys"] == []
    assert forge_b.request("DELETE", f"/v1/backup/read-keys/{ident}", json={"password": MOT}).status_code == 404
    apres = forge_b.post("/v1/backup/recover/preview", json={"spark_id": sid, "forge_uid": uid_de(client)}).json()
    assert apres["ok"] is False and "n'est pas connue" in apres["lines"][1]["message"]


def test_ajouter_une_cle_de_lecture_seule_est_gardee_par_le_mot_de_passe_et_comparee_a_verif(client, forge_b, minio):
    prefixe = f"rc-{os.getpid()}-c6"
    monde(client, minio, prefixe)
    configurer_forge_b(forge_b, minio, prefixe)
    cle_a = client.cle_de_sauvegarde
    corps = {"key": cle_a}
    for refus in ({}, {"password": ""}, {"password": "pas-le-bon"}):
        r = forge_b.post("/v1/backup/read-keys", json={**corps, **refus})
        assert r.status_code == 403 and r.json()["detail"]["error"] == "backup_password", (refus, r.status_code)
    with connect(forge_b.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_read_key").fetchone()[0] == 0, "rien n'est gardé sans le mot de passe"
    mal = forge_b.post("/v1/backup/read-keys", json={"key": "ceci n'est pas une clé", "password": MOT})
    assert mal.status_code == 422 and "56 caractères" in mal.json()["detail"]["message"] and "ceci n'est pas" not in json.dumps(mal.json())
    inconnue = forge_b.post("/v1/backup/read-keys", json={"key": chiffrement.formater_cle(os.urandom(32)), "password": MOT})
    assert inconnue.status_code == 422 and "aucune archive de ce bucket" in inconnue.json()["detail"]["message"].lower()
    with connect(forge_b.chemin) as db:
        assert db.execute("SELECT COUNT(*) FROM backup_read_key").fetchone()[0] == 0, "une clé qui n'est celle d'aucune archive n'a rien à faire au coffre"
    r = forge_b.post("/v1/backup/read-keys", json={**corps, "password": MOT})
    assert r.status_code == 201, r.text
    ident = chiffrement.identifiant_de_cle(chiffrement.lire_cle(cle_a))
    assert r.json()["id"] == ident and cle_a.replace("-", "") not in json.dumps(r.json())
    assert [k["id"] for k in forge_b.get("/v1/backup/read-keys").json()["keys"]] == [ident]
    with connect(forge_b.chemin) as db:
        geste = db.execute("SELECT * FROM audit_log WHERE action = 'backup.read_key'").fetchone()
        assert geste["result"] == "ok" and ident in geste["message"] and cle_a.replace("-", "") not in geste["message"]
    assert forge_b.post("/v1/backup/read-keys", json={**corps, "password": MOT}).status_code == 201, "la redonner ne la double pas"
    assert len(forge_b.get("/v1/backup/read-keys").json()["keys"]) == 1


def test_une_recuperation_de_la_forge_courante_nomme_sa_propre_forge_comme_avant(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-c5")
    detruire(client)
    r = client.post("/v1/backup/recover/preview", json={"spark_id": sid, "forge_uid": uid_de(client)}).json()
    assert r["ok"] is True and next(l for l in r["lines"] if l["code"] == "R2")["message"].count("coffre") >= 1
    fini = attendre(client, client.post("/v1/backup/recover", json={"spark_id": sid, "forge_uid": uid_de(client)}).json()["id"])
    assert fini["state"] == "terminee"
    coches = {x["name"]: x["mark"] for x in client.get("/v1/sparks/crm/backup").json()["coverage"]["snapshots"]}
    assert set(coches.values()) == {"sauvegarde"}, "la Forge d'origine retrouve ses coches : la source est la sienne"


def test_la_migration_031_pose_les_cles_de_lecture_et_la_source_d_une_recuperation_et_le_retour_arriere_les_retire(tmp_path):
    db = connect(tmp_path / "m.db")
    migrations.upgrade(db)
    assert "backup_read_key" in {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"source_forge_uid", "source_key_id"} <= {r["name"] for r in db.execute("PRAGMA table_info(backup_recovery)")}
    while max(migrations.applied(db)) > 31:            # les suivantes (032, la sortie) se défont d'abord
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [31]
    assert "backup_read_key" not in {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert not {"source_forge_uid", "source_key_id"} & {r["name"] for r in db.execute("PRAGMA table_info(backup_recovery)")}
    assert "backup_recovery" in {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}, "la 030 reste"
    db.close()


# --- la sortie (SPK-193, docs/DAT.md §78.15) ---------------------------------------------------------------------------------------------------
#
# @verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.15 : la cellule importée nomme l'ACL de l'ORIGINAL — posée avant l'import, remise au
#           registre après ; les règles du Spark voyagent avec lui ; une fiche d'avant la sortie rend un Spark NON filtré.


def test_un_spark_filtre_detruit_revient_avec_ses_sorties_et_son_acl(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-s1", sortie=True)
    incus = client.app.state.incus
    detruire(client)
    assert f"spark-sortie-{sid}" not in incus.acls, "la destruction a retiré l'ACL : l'import doit la retrouver"
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee", fini
    etat = client.get("/v1/sparks/crm/egress").json()
    assert etat["filtered"] is True and etat["cell_filtered"] is True
    assert [(r["protocol"], r["ports"], r["label"]) for r in etat["rules"]] == [("tcp", "587", "relais SMTP")]
    assert incus.acls[f"spark-sortie-{sid}"]["egress"][0]["destination_port"] == "587"
    assert lignes(fini)["F2c"]["etat"] == "ok" and lignes(fini)["F10b"]["etat"] == "ok"


def test_une_copie_pointe_sur_SA_propre_acl_et_l_original_garde_la_sienne(client, minio):
    sid = monde(client, minio, f"rc-{os.getpid()}-s2", sortie=True)
    fini = attendre(client, recuperer(client, sid).json()["id"])
    assert fini["state"] == "terminee", fini
    incus = client.app.state.incus
    copie_id = fini["spark_id"]
    assert incus.created["crm-recupere"]["devices"]["eth0"]["security.acls"] == f"spark-socle,spark-sortie-{copie_id}"
    assert incus.created["crm"]["devices"]["eth0"]["security.acls"] == f"spark-socle,spark-sortie-{sid}"
    assert incus.acls[f"spark-sortie-{copie_id}"]["egress"][0]["destination_port"] == "587"
    assert f"spark-sortie-{sid}" in incus.acls, "l'ACL de l'original, toujours employée, n'est pas retirée"


def test_une_fiche_d_avant_la_sortie_rend_un_spark_non_filtre(client):
    """Un Spark sauvegardé AVANT le déploiement n'avait aucune sortie filtrée : le récupérer filtré couperait ce qui marchait."""
    assert client.post("/v1/forge/sync").status_code == 200
    specification = {"name": "crm", "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25, "cpu_max": None,
                     "cpu_cores": None, "memory_reservation_bytes": 1024**3, "network_reservation_bps": 10_000_000, "storage_bytes": 1024**3,
                     "created_at": "x"}
    with connect(client.chemin) as db:
        rec._creer_la_ligne(db, specification, "S-AVANT", {"name": "crm"}, 0)
        rec._creer_la_ligne(db, {**specification, "egress_filtered": 1}, "S-APRES", {"name": "crm-2"}, 0)
        assert dict(db.execute("SELECT id, egress_filtered FROM spark").fetchall()) == {"S-AVANT": 0, "S-APRES": 1}
