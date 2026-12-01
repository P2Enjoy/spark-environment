"""@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.9 (`backup.degraded` et `backup.healed` : émises sur TRANSITION, jamais à chaque
           tentative ; un rappel toutes les 24 h ; une génération échouée d'un seul Spark ne fait pas basculer la destination, trois échecs
           consécutifs tous Sparks confondus le font ; ni URL complète ni clé dans le message), §47.2 (la liste fermée, l'exception nommée du
           runtime), §47.5 (la panne de tous les canaux ne bloque rien)

Deux niveaux. Les décisions — quand un message part, et quand il ne part PAS — se prouvent sur le registre seul. Ce qui touche un vrai S3
qu'on arrête puis relance, et de vrais canaux d'alerte, se prouve contre un vrai MinIO et un vrai serveur qui reçoit le webhook.
"""

from __future__ import annotations

import json
import os
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, cible_sauvegarde as cible, destination_s3 as d, migrations, notification, sauvegarde_file as file
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect

import s3_local as s3

T0 = datetime(2026, 11, 28, 12, 0, 0, tzinfo=timezone.utc)
MOT = "mot-de-garde-jetable"
MIO = 1024 * 1024


def iso(q):
    return q.strftime("%Y-%m-%dT%H:%M:%SZ")


# --- la liste fermée (§47.2) : l'exception est NOMMÉE -----------------------------------------------------------------------------


def test_la_liste_fermee_des_alertes_est_exactement_celle_du_dat():
    """Si cette preuve rougit, quelqu'un a ouvert la liste — ou l'a rétrécie — sans le décider."""
    attendues = {"spark.delete", "spark.unprotect", "snapshot.delete", "snapshot.restore", "sshkey.revoke", "sshkey.grant",
                 "port.withdraw", "ingress.withdraw", "spark.rescue_exec", "forge.shell_refused", "health.down", "health.up",
                 "backup.configure", "backup.disable", "backup.key_reveal", "backup.degraded", "backup.healed",
                 "backup.purge", "backup.recover", "backup.read_key",
                 # SPK-201 · DAT §79.9 : les quatre transitions des analyses de sécurité.
                 "forge.scan_detection", "forge.scan_clean", "forge.scan_failed", "forge.scan_stale"}
    assert set(notification.ACTIONS) == attendues
    assert {"health.down", "health.up", "backup.degraded", "backup.healed", "forge.scan_detection", "forge.scan_clean",
            "forge.scan_failed", "forge.scan_stale"} == set(notification.RUNTIME_NOTIFIABLES), (
        "les seules lignes du RUNTIME qui notifient : une liste, pas une condition")


def test_la_panne_et_le_retablissement_notifient_depuis_le_runtime_mais_ni_un_echec_isole_ni_une_generation():
    for action in ("backup.degraded", "backup.healed"):
        assert notification.notifiable(action, "ok", "runtime"), action
        assert not notification.notifiable(action, "error", "runtime"), "un refus n'a rien fait"
    for action in ("backup.generation", "backup.run", "backup.superseded", "backup.verify", "backup.enable", "backup.key_confirm"):
        assert not notification.notifiable(action, "ok", "runtime"), f"{action} ne notifie pas : l'échec d'un Spark n'est pas la panne de la destination"
        assert not notification.notifiable(action, "error", "runtime")


# --- les transitions : une fois, jamais à chaque tentative -----------------------------------------------------------------------------


@pytest.fixture
def db(tmp_path):
    c = connect(tmp_path / "a.db")
    migrations.upgrade(c)
    c.execute("INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, storage_total_bytes,"
              " network_total_bps) VALUES (1, 'forge-de-preuve', 8, 4, 1000, 1000, 1000)")
    c.execute("UPDATE backup_target SET state = 'saine', endpoint_url = 'https://s3.exemple.org:9000/un/chemin-secret', bucket = 'b',"
              " region = 'r', backup_key_confirmed_at = 'x', state_since = ?", (iso(T0),))
    yield c
    audit.set_canal(None)
    c.close()


def verdicts(ok: bool, cause="permission_ecriture"):
    lignes = [d.Verdict(f"V{i}", f"v{i}", d.OK, True) for i in range(1, 12)]
    if not ok:
        lignes[5] = d.Verdict("V6", "Écriture", d.ECHEC, True, cause, "Ce compte ne peut pas écrire sous ce préfixe.", "Lui accorder s3:PutObject.")
    return d.Rapport(tuple(lignes), iso(T0))


def sonde(db, ok, quand, cause="permission_ecriture"):
    cible._appliquer_sonde(db, db.execute("SELECT * FROM backup_target").fetchone(), verdicts(ok, cause), maintenant=quand)


def lignes(db, action):
    return [dict(r) for r in db.execute("SELECT * FROM audit_log WHERE action = ? ORDER BY id", (action,))]


def test_la_panne_envoie_un_message_une_fois_pas_a_chaque_sonde(db):
    sonde(db, True, T0)
    assert lignes(db, "backup.degraded") == []
    sonde(db, False, T0 + timedelta(hours=1))
    for h in range(2, 20):                                         # la panne dure : dix-huit sondes de plus
        sonde(db, False, T0 + timedelta(hours=h))
    degradees = lignes(db, "backup.degraded")
    assert len(degradees) == 1, "un canal qui crie tout le temps n'est plus lu (§47.2)"
    assert degradees[0]["actor_class"] == "runtime" and degradees[0]["result"] == "ok"
    assert "permission_ecriture" in degradees[0]["message"] and "s3.exemple.org" in degradees[0]["message"]


def test_le_message_ne_porte_ni_url_complete_ni_chemin_ni_cle(db):
    sonde(db, False, T0 + timedelta(hours=1))
    message = lignes(db, "backup.degraded")[0]["message"] + json.dumps(lignes(db, "backup.degraded")[0]["payload"])
    assert "s3.exemple.org" in message
    for interdit in ("https://", "chemin-secret", ":9000", "/un/"):
        assert interdit not in message, f"{interdit} ne doit pas figurer dans l'alerte (§67.9)"


def test_un_rappel_toutes_les_24_heures_pas_avant(db):
    sonde(db, False, T0 + timedelta(hours=1))
    sonde(db, False, T0 + timedelta(hours=24))                       # 23 h après le message : pas de rappel
    assert len(lignes(db, "backup.degraded")) == 1
    sonde(db, False, T0 + timedelta(hours=26))                       # 25 h après : UN rappel
    degradees = lignes(db, "backup.degraded")
    assert len(degradees) == 2 and json.loads(degradees[1]["payload"])["rappel"] is True and "toujours dégradée" in degradees[1]["message"]
    sonde(db, False, T0 + timedelta(hours=30))
    assert len(lignes(db, "backup.degraded")) == 2, "le rappel suivant est dans 24 h, pas à la sonde suivante"
    sonde(db, False, T0 + timedelta(hours=51))
    assert len(lignes(db, "backup.degraded")) == 3


def test_le_retablissement_envoie_un_message_une_fois_et_remet_le_rappel_a_zero(db):
    sonde(db, False, T0 + timedelta(hours=1))
    sonde(db, True, T0 + timedelta(hours=2))
    for h in range(3, 8):
        sonde(db, True, T0 + timedelta(hours=h))
    gueris = lignes(db, "backup.healed")
    assert len(gueris) == 1 and "RÉTABLIE" in gueris[0]["message"] and gueris[0]["actor_class"] == "runtime"
    assert cible.etat(db)["state"] == "saine"
    sonde(db, False, T0 + timedelta(hours=9))
    assert len(lignes(db, "backup.degraded")) == 2, "une NOUVELLE panne est une nouvelle transition : un nouveau message"


def test_une_destination_a_finaliser_qui_se_retablit_redevient_a_finaliser_et_le_dit(db):
    db.execute("UPDATE backup_target SET state = 'a_finaliser', backup_key_confirmed_at = NULL")
    sonde(db, False, T0 + timedelta(hours=1))
    sonde(db, True, T0 + timedelta(hours=2))
    assert cible.etat(db)["state"] == "a_finaliser" and len(lignes(db, "backup.healed")) == 1


def test_sortir_de_desactivee_sans_echouer_n_est_pas_un_retablissement(db):
    db.execute("UPDATE backup_target SET state = 'desactivee'")
    cible._appliquer_sonde(db, db.execute("SELECT * FROM backup_target").fetchone(), verdicts(True), forcer_etat=True, maintenant=T0)
    assert lignes(db, "backup.healed") == [], "elle n'était pas en panne"
    db.execute("UPDATE backup_target SET state = 'desactivee'")
    cible._appliquer_sonde(db, db.execute("SELECT * FROM backup_target").fetchone(), verdicts(False), forcer_etat=True, maintenant=T0)
    assert len(lignes(db, "backup.degraded")) == 1, "mais une réactivation qui échoue est bien une panne"


# --- trois échecs d'envoi consécutifs, tous Sparks confondus (§67.9) --------------------------------------------------------------------------


def generation(db, resultat, cause=None):
    audit.record(db, "sauvegarde", "backup.generation", resultat, f"génération {resultat}", target_type="spark", target_id="S",
                 payload={"cause": cause} if cause else {}, actor_class=audit.RUNTIME)


def test_une_generation_echouee_d_un_seul_spark_ne_fait_pas_basculer_la_destination(db):
    generation(db, "error", "envoi")
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is False
    generation(db, "error", "envoi")
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is False
    assert cible.etat(db)["state"] == "saine" and lignes(db, "backup.degraded") == [], "aucun message sur un échec isolé"


def test_trois_echecs_d_envoi_consecutifs_font_basculer_la_destination_avec_un_seul_message(db):
    for _ in range(3):
        generation(db, "error", "envoi")
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is True
    e = cible.etat(db)
    assert e["state"] == "degradee" and e["state_cause"] == "generations"
    [m] = lignes(db, "backup.degraded")
    assert "trois envois de suite ont échoué" in m["message"]
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is False, "déjà dégradée : pas de second message"
    assert len(lignes(db, "backup.degraded")) == 1


def test_un_succes_entre_deux_echecs_remet_le_compte_a_zero(db):
    generation(db, "error", "envoi")
    generation(db, "error", "permission_ecriture")
    generation(db, "ok")
    generation(db, "error", "envoi")
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is False


@pytest.mark.parametrize("cause", ["export", "instance_absente", "espace", "interne"])
def test_un_echec_qui_ne_dit_rien_du_s3_ne_compte_pas(db, cause):
    """Un Spark cassé ne réveille pas le propriétaire pour une panne qui n'est pas celle du S3."""
    for _ in range(3):
        generation(db, "error", cause)
    assert cible.basculer_apres_echecs_de_generation(db, maintenant=T0) is False
    assert cible.etat(db)["state"] == "saine"


def test_une_generation_qui_aboutit_retablit_une_destination_degradee_par_ses_envois(db):
    for _ in range(3):
        generation(db, "error", "envoi")
    cible.basculer_apres_echecs_de_generation(db, maintenant=T0)
    assert cible.guerir_apres_generation(db, maintenant=T0 + timedelta(hours=1)) is True
    assert cible.etat(db)["state"] == "saine" and len(lignes(db, "backup.healed")) == 1
    assert cible.guerir_apres_generation(db, maintenant=T0 + timedelta(hours=2)) is False, "un seul rétablissement"


def test_une_degradation_constatee_par_la_sonde_n_est_pas_levee_par_une_generation(db):
    sonde(db, False, T0 + timedelta(hours=1))
    assert cible.guerir_apres_generation(db, maintenant=T0 + timedelta(hours=2)) is False, "c'est la sonde qui la lèvera"
    assert cible.etat(db)["state"] == "degradee"


# --- contre un vrai S3 qu'on arrête puis relance, et de vrais canaux ----------------------------------------------------------------------------

pytestmark_s3 = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves arrêtent et relancent un vrai S3")


class Recepteur:
    """Un vrai serveur HTTP qui reçoit le webhook : ce qui part est ce qu'on lit ici."""

    def __init__(self):
        recus = self.recus = []

        class Poste(BaseHTTPRequestHandler):
            def do_POST(self):
                recus.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *a):
                pass
        self.serveur = HTTPServer(("127.0.0.1", 0), Poste)
        self.url = f"http://127.0.0.1:{self.serveur.server_address[1]}/hook"
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()

    def actions(self):
        return [r.get("action") for r in self.recus]

    def fermer(self):
        self.serveur.shutdown()


def docker(*args):
    return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=60)


@pytest.fixture
def forge_s3(tmp_path):
    """Une application, un MinIO qu'on PEUT arrêter puis relancer (sans `--rm`), un récepteur de webhook, une destination saine."""
    nom = f"spk163-pytest-{os.getpid()}"
    docker("rm", "-f", nom)
    port = s3.port_libre()
    assert docker("run", "-d", "--name", nom, "--memory", "768m", "-p", f"127.0.0.1:{port}:9000", "-e", f"MINIO_ROOT_USER={s3.ADMIN[0]}",
                  "-e", f"MINIO_ROOT_PASSWORD={s3.ADMIN[1]}", s3.IMAGE_MINIO, "server", "/data").returncode == 0
    minio = s3.Minio(nom, port)
    assert s3.vivant(minio)
    s3.mc(minio, f"mc mb --ignore-existing l/{s3.BUCKET} >/dev/null")
    source = {"SPARKD_DB": str(tmp_path / "p.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    client = TestClient(create_app(load(source)))
    client.post("/v1/forge/sync")
    recepteur = Recepteur()
    assert client.put("/v1/notify/channels", json={"password": MOT, "webhook_enabled": 1, "webhook_url": recepteur.url}).status_code == 200
    r = client.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                              "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1]})
    assert r.status_code == 200, r.text
    assert client.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    yield client, minio, recepteur
    recepteur.fermer()
    docker("rm", "-f", nom)
    audit.set_canal(None)


def attendre_les_envois(client):
    client.app.state.notify_all.vider(5.0)
    time.sleep(0.2)


@pytestmark_s3
def test_s3_arrete_puis_relance_un_seul_message_de_panne_et_un_seul_de_retablissement(forge_s3):
    """@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.9 : un seul message de panne, un seul de rétablissement."""
    client, minio, recepteur = forge_s3
    verifier = lambda: client.post("/v1/backup/target/verify", json={"password": MOT})
    assert verifier().json()["etat"]["state"] == "saine"
    attendre_les_envois(client)
    avant = [a for a in recepteur.actions() if a and a.startswith("backup.")]
    assert "backup.degraded" not in avant

    docker("stop", minio.nom)
    for _ in range(4):                                                # la panne dure : quatre vérifications de suite
        assert verifier().json()["etat"]["state"] == "degradee"
    attendre_les_envois(client)
    assert recepteur.actions().count("backup.degraded") == 1, "UN seul message de panne, pas un par vérification"
    message = next(r for r in recepteur.recus if r.get("action") == "backup.degraded")
    assert "127.0.0.1" in message["message"] and "http://" not in message["message"], "l'hôte, jamais l'URL complète"
    assert message["actor_class"] == "runtime"

    docker("start", minio.nom)
    assert s3.vivant(minio)
    for _ in range(3):
        assert verifier().json()["etat"]["state"] == "saine"
    attendre_les_envois(client)
    assert recepteur.actions().count("backup.healed") == 1 and recepteur.actions().count("backup.degraded") == 1


@pytestmark_s3
def test_la_generation_reprend_et_aboutit_apres_la_panne_trois_echecs_un_message_un_retablissement(forge_s3):
    """@verifies docs/BACKLOG.md#SPK-163 : MinIO arrêté puis relancé, la génération reprend et aboutit."""
    client, minio, recepteur = forge_s3
    c = client
    assert c.post("/v1/sparks", json={"name": "crm", "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
                                      "memory_bytes": 2 * 1024**3, "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3}).status_code == 201
    c.post("/v1/sparks/crm/apply")
    c.app.state.incus.export_octets = 6 * MIO
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO}
    docker("stop", minio.nom)
    assert c.post("/v1/sparks/crm/snapshots", json={"name": "avant"}).status_code == 201     # une demande d'office, avec son calme
    fil = c.app.state.generateur
    quand = datetime.now(timezone.utc) + timedelta(minutes=11)
    for attente in (0, 6, 22):                                                             # 5 min, puis 15 min : trois échecs
        quand += timedelta(minutes=attente)
        resultat = fil.un_pas(maintenant=quand)
        assert resultat and resultat["etat"] == "echouee" and resultat["cause"] == "envoi", resultat
    attendre_les_envois(c)
    assert c.get("/v1/backup/target").json()["state"] == "degradee"
    assert c.get("/v1/backup/target").json()["state_cause"] == "generations"
    assert recepteur.actions().count("backup.degraded") == 1, "trois échecs, UN message — pas un par échec"

    docker("start", minio.nom)
    assert s3.vivant(minio)
    quand += timedelta(hours=1, minutes=1)                                                  # après le délai d'une heure
    resultat = fil.un_pas(maintenant=quand)
    assert resultat and resultat["etat"] == "validee", resultat
    attendre_les_envois(c)
    assert c.get("/v1/backup/target").json()["state"] == "saine"
    assert recepteur.actions().count("backup.healed") == 1 and recepteur.actions().count("backup.degraded") == 1
    assert c.get("/v1/sparks/crm/backup").json()["coverage"]["status"] == "a_jour"


@pytestmark_s3
def test_la_panne_de_tous_les_canaux_ne_bloque_rien(forge_s3):
    """@verifies docs/DAT.md §47.5 : une panne de traçabilité ne devient pas une panne d'exploitation."""
    client, minio, recepteur = forge_s3
    recepteur.fermer()                                                  # plus personne n'écoute le webhook
    docker("stop", minio.nom)
    r = client.post("/v1/backup/target/verify", json={"password": MOT})
    assert r.status_code == 200 and r.json()["etat"]["state"] == "degradee", "la vérification aboutit malgré le canal mort"
    attendre_les_envois(client)
    assert client.get("/v1/audit", params={"limit": 20}).status_code == 200
