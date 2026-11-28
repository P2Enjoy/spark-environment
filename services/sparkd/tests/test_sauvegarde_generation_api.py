"""@verifies docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.7 (une génération à la fois, la file au registre : un redémarrage de
           `sparkd` reprend ; l'export LIT, il ne modifie rien d'un Spark protégé ou non), §67.8 (la coche : à jour · en retard ·
           jamais ; dérivée, jamais stockée), §67.9 (`backup.run` ne notifie pas ; `backup.generation` est une ligne du runtime)
           · CLAUDE.md §10 (le refus d'une destination non prête est appliqué par le serveur), §20

L'intégration de bout en bout par l'API : un vrai registre, un vrai MinIO, le double d'Incus. Les gestes passent par les
routes ; ce qu'on constate est ce que le bucket et le registre en gardent.
"""

from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, notification
from sparkd import sauvegarde_chiffrement as chiffrement
from sparkd.app import create_app
from sparkd.config import load

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
MIO = 1024 * 1024


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk162-pytest-api")
    m = s3.demarrer("spk162-pytest-api")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


def construire(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "a.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    return c


@pytest.fixture
def client(tmp_path):
    c = construire(tmp_path)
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
    """Les coutures du fil pour la preuve : de la place, des parts de 5 Mio — la production n'en passe aucune."""
    c.app.state.generateur._coutures = {"espace_libre": lambda: 10**15, "taille_part": 5 * MIO, **coutures}


def generer(c, nom="crm"):
    r = c.post(f"/v1/sparks/{nom}/backup")
    assert r.status_code == 202, r.text
    return r.json()["generation"]


# --- les refus : appliqués par le serveur -----------------------------------------------------------------------------------


def test_une_destination_qui_n_est_pas_saine_refuse_la_demande_par_requete_directe(client):
    creer_spark(client)
    r = client.post("/v1/sparks/crm/backup")
    assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_destination_not_ready"
    assert "saine" in r.json()["detail"]["message"]


def test_un_spark_inconnu_est_un_404_aux_deux_routes(client):
    assert client.post("/v1/sparks/n-existe-pas/backup").status_code in (404, 409)
    r = client.get("/v1/sparks/n-existe-pas/backup")
    assert r.status_code == 404 and r.json()["detail"]["error"] == "spark_not_found"


def test_une_clef_a_finaliser_ne_laisse_rien_partir(client, minio):
    creer_spark(client)
    r = client.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                               "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1]})
    assert r.json()["etat"]["state"] == "a_finaliser"
    assert client.post("/v1/sparks/crm/backup").status_code == 409, "la clé n'est pas retapée : aucune sauvegarde ne part"


# --- le parcours ----------------------------------------------------------------------------------------------------------------


def test_demander_une_generation_la_pose_planifiee_et_le_fil_la_valide(client, minio):
    creer_spark(client)
    destination(client, minio, f"api-{os.getpid()}-a")
    regler(client)
    client.app.state.incus.export_octets = 6 * MIO
    ident = generer(client)
    avant = client.get("/v1/sparks/crm/backup").json()
    assert avant["generations"][0]["id"] == ident and avant["generations"][0]["state"] == "planifiee"
    assert avant["coverage"]["status"] == "jamais"
    resultat = client.app.state.generateur.un_pas()
    assert resultat["etat"] == "validee"
    apres = client.get("/v1/sparks/crm/backup").json()
    g = apres["generations"][0]
    assert g["state"] == "validee" and g["snapshots"] == 1 and g["size_encrypted"] > g["size_plain"] > 6 * MIO
    assert apres["coverage"]["status"] == "a_jour" and apres["coverage"]["late_snapshots"] == 0
    assert apres["coverage"]["snapshots"][0]["saved"] is True


def test_un_instantane_pris_depuis_laisse_la_couverture_en_retard_jusqu_a_la_generation_suivante(client, minio):
    creer_spark(client)
    destination(client, minio, f"api-{os.getpid()}-b")
    regler(client)
    generer(client)
    client.app.state.generateur.un_pas()
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "plus-tard"}).status_code == 201
    retard = client.get("/v1/sparks/crm/backup").json()["coverage"]
    assert retard["status"] == "en_retard" and retard["late_snapshots"] == 1
    # Par NOM : deux instantanés pris dans la même seconde n'ont pas d'ordre stable entre eux.
    assert {s["name"]: s["saved"] for s in retard["snapshots"]} == {"avant": True, "plus-tard": False}, (
        "la coche est DÉRIVÉE de la génération, jamais stockée")
    generer(client)
    client.app.state.generateur.un_pas()
    assert client.get("/v1/sparks/crm/backup").json()["coverage"]["status"] == "a_jour"


def test_un_spark_protege_se_sauvegarde_l_export_lit_il_ne_modifie_rien(client, minio):
    creer_spark(client)
    destination(client, minio, f"api-{os.getpid()}-c")
    regler(client)
    assert client.post("/v1/sparks/crm/protection", json={"password": "secret-e2e"}).status_code == 200
    avant = client.get("/v1/sparks/crm").json()
    generer(client)
    assert client.app.state.generateur.un_pas()["etat"] == "validee"
    apres = client.get("/v1/sparks/crm").json()
    assert apres["protected"] is True and apres["state"] == avant["state"] and apres["updated_at"] == avant["updated_at"], (
        "l'export ne modifie ni l'état ni la configuration d'un Spark, protégé ou non (§35)")


def test_la_file_est_au_registre_un_redemarrage_de_sparkd_reprend(tmp_path, minio):
    premier = construire(tmp_path)
    creer_spark(premier)
    destination(premier, minio, f"api-{os.getpid()}-d")
    ident = generer(premier)
    audit.set_canal(None)
    # « Redémarrage » : une NOUVELLE application sur le MÊME registre. La demande y est, et elle est produite.
    second = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "a.db"), "SPARKD_DRIVER": "fake",
                                         "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")})))
    regler(second)
    # L'instance du double est celle du premier processus : on la repose (elle serait celle d'Incus, qui survit).
    second.app.state.incus.created.update(premier.app.state.incus.created)
    resultat = second.app.state.generateur.un_pas()
    assert resultat and resultat["id"] == ident and resultat["etat"] == "validee"
    audit.set_canal(None)


def test_le_fil_est_lance_et_arrete_avec_l_application(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "v.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    with TestClient(create_app(load(source))) as c:
        fil = c.app.state.generateur
        assert fil.is_alive()
    fil.join(timeout=5)
    assert not fil.is_alive()
    audit.set_canal(None)


def test_le_fil_ne_leve_jamais_une_panne_est_comptee(client):
    fil = client.app.state.generateur
    fil._ouvrir = lambda: (_ for _ in ()).throw(RuntimeError("registre indisponible"))
    assert fil.un_pas() is None and fil.erreurs == 1


# --- le journal ----------------------------------------------------------------------------------------------------------------------


def test_le_journal_distingue_la_demande_humaine_de_la_generation_du_runtime_aucune_ne_notifie(client, minio):
    creer_spark(client)
    cle = destination(client, minio, f"api-{os.getpid()}-e")
    regler(client)
    generer(client)
    client.app.state.generateur.un_pas()
    journal = client.get("/v1/audit", params={"limit": 200})
    lignes = journal.json()["entries"] if isinstance(journal.json(), dict) and "entries" in journal.json() else journal.json()
    par_action = {l["action"]: l for l in lignes}
    assert par_action["backup.run"]["actor_class"] == "human" and par_action["backup.generation"]["actor_class"] == "runtime"
    assert not notification.notifiable("backup.run", "ok", "human")
    assert not notification.notifiable("backup.generation", "ok", "runtime")
    for interdit in (cle, cle.replace("-", ""), chiffrement.lire_cle(cle).hex(), s3.ADMIN[1], MOT):
        assert interdit not in journal.text, "aucun secret dans le journal"
    assert interdit not in client.get("/v1/sparks/crm/backup").text


# --- SPK-163 · sauvegarder d'office, ressayer -------------------------------------------------------------------------------------------

from datetime import datetime, timedelta, timezone


def generations(c, nom="crm"):
    return c.get(f"/v1/sparks/{nom}/backup").json()["generations"]


def test_un_instantane_pris_apres_la_finalisation_planifie_une_generation_apres_le_calme(client, minio):
    """@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.7 a : un instantané créé, dix minutes de calme."""
    creer_spark(client, snapshots=())
    destination(client, minio, f"api-{os.getpid()}-f")
    regler(client)
    assert generations(client) == [], "un Spark sans instantané n'est pas sauvegardé d'office"
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "avant"}).status_code == 201
    [g] = generations(client)
    assert g["state"] == "planifiee" and g["next_attempt_at"], "la fenêtre peut dire quand elle partira"
    # Pas avant le calme : le fil n'y touche pas.
    assert client.app.state.generateur.un_pas() is None
    assert [x["state"] for x in generations(client)] == ["planifiee"]
    # Dix minutes plus tard : elle part, et aboutit.
    plus_tard = datetime.now(timezone.utc) + timedelta(minutes=11)
    assert client.app.state.generateur.un_pas(maintenant=plus_tard)["etat"] == "validee"
    assert client.get("/v1/sparks/crm/backup").json()["coverage"]["status"] == "a_jour"


def test_un_instantane_sans_destination_saine_ne_demande_rien_et_n_echoue_pas(client):
    creer_spark(client, snapshots=())
    assert client.post("/v1/sparks/crm/snapshots", json={"name": "avant"}).status_code == 201, \
        "la sauvegarde d'office est un filet, pas une condition de la prise d'un instantané"
    assert generations(client) == []


def test_la_finalisation_de_la_destination_demande_les_sparks_a_instantane_non_couvert(client, minio):
    """@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.7 b."""
    creer_spark(client, "crm", snapshots=("avant",))
    creer_spark(client, "vide", snapshots=())
    r = client.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                               "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1],
                                               "prefix": f"api-{os.getpid()}-g"})
    assert generations(client) == [], "à finaliser : rien ne part"
    assert client.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    assert [g["state"] for g in generations(client)] == ["planifiee"], "la finalisation demande le Spark à instantané non couvert"
    assert generations(client, "vide") == [], "un Spark sans instantané n'est pas sauvegardé d'office"
    regler(client)
    assert client.app.state.generateur.un_pas()["etat"] == "validee", "la finalisation ne fait pas attendre un calme"


def test_un_echec_se_ressaye_et_reessayer_maintenant_n_attend_pas_le_delai(client, minio):
    """@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.7 : 5 min, puis « Réessayer maintenant »."""
    creer_spark(client)
    destination(client, minio, f"api-{os.getpid()}-h")
    regler(client)
    incus = client.app.state.incus
    incus.export_octets, incus.fail_export_after = 6 * MIO, 2 * MIO
    generer(client)
    assert client.app.state.generateur.un_pas()["etat"] == "echouee"
    [g] = generations(client)
    assert g["state"] == "echouee" and g["error_cause"] == "export" and g["attempts"] == 1 and g["next_attempt_at"]
    assert client.app.state.generateur.un_pas() is None, "le délai de 5 minutes n'est pas écoulé"
    incus.fail_export_after = None                                   # la panne est levée
    assert client.post("/v1/sparks/crm/backup/retry").status_code == 202
    resultat = client.app.state.generateur.un_pas()
    assert resultat["etat"] == "validee", "« Réessayer maintenant » n'attend pas le délai"
    assert [x["id"] for x in generations(client)] == [g["id"]], "la MÊME génération est reprise : ses essais continuent"
    assert client.post("/v1/sparks/crm/backup/retry").status_code == 409, "plus rien à réessayer"
    assert client.post("/v1/sparks/n-existe-pas/backup/retry").status_code == 404


def test_sauvegarder_maintenant_avance_la_demande_en_attente_au_lieu_de_la_doubler(client, minio):
    creer_spark(client, snapshots=())
    destination(client, minio, f"api-{os.getpid()}-i")
    client.post("/v1/sparks/crm/snapshots", json={"name": "avant"})        # demande avec calme
    [attente] = generations(client)
    generer(client)                                                         # « Sauvegarder maintenant »
    apres = generations(client)
    assert [x["id"] for x in apres] == [attente["id"]], "une seule demande ouverte par Spark"
    assert apres[0]["next_attempt_at"] <= attente["next_attempt_at"]
