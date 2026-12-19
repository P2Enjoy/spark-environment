"""@verifies docs/BACKLOG.md#SPK-211 (tranche A) · docs/DAT.md §43.7 bis.2
(l'empreinte du contenu déposé : identique, différente, aucune retenue ; l'instant
relevé avant le dépôt, retenu après son succès ; l'empreinte ne quitte pas
`sparkd`), §43.9.3 (un HMAC, jamais un hachage nu), §43.5.3 (le fichier volatil
reposé à l'identique au démarrage) · docs/SCHEMA.md §10 nonies (`env_delivery`)

Ce que ces preuves gardent : `changed_at` n'avance QUE lorsque le contenu d'un
fichier change. Un fichier reposé à l'identique — au démarrage, à la
restauration, à une écriture de la même valeur — ne doit marquer aucun conteneur
« À recréer », sans quoi chaque redémarrage enverrait recréer toute la pile.
"""

from __future__ import annotations

import hashlib
import sqlite3
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from sparkd import env_livraison as livraison
from sparkd import environnement as env
from sparkd import migrations
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect
from sparkd.incus import IncusError

GIO = 1024**3
VARIABLES = "/etc/spark/env"
SECRETS = "/run/spark/secrets"
SECRET = "sk_live_ne_doit_fuir_nulle_part"


# --- Le module, sur le vrai schéma migré ------------------------------------

@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "livraison.db")
    migrations.upgrade(connection)
    connection.execute(
        "INSERT INTO spark (id, name, image, state, cpu_mode, cpu_reservation, "
        "memory_reservation_bytes, network_reservation_bps, storage_bytes, "
        "created_at, updated_at) VALUES "
        "('S1', 'boutique', 'images:debian/13', 'running', 'shared', 0.5, "
        "1073741824, 100000000, 10737418240, '2026-12-19', '2026-12-19')")
    yield connection
    connection.close()


@pytest.fixture
def cle(tmp_path):
    return env.charger_cle(str(tmp_path / "k" / "secret.key"))


def _ligne(db, chemin):
    return db.execute("SELECT * FROM env_delivery WHERE spark_id = 'S1' AND path = ?",
                      (chemin,)).fetchone()


def test_rien_depose_rend_deux_fichiers_sans_instant(db):
    assert livraison.lire(db, "S1") == {
        "variables": {"path": VARIABLES, "changed_at": None},
        "secrets": {"path": SECRETS, "changed_at": None}}


def test_le_PREMIER_depot_retient_l_empreinte_sans_instant(db, cle):
    """On ignore ce qui a précédé : un repère posé sur cette ignorance marquerait
    tous les conteneurs d'une Forge le jour de la mise à jour (§43.7 bis.2)."""
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=1\n", SECRETS: "S=x\n"},
                      "2026-12-19T10:00:00.000000+00:00")
    assert livraison.lire(db, "S1")["variables"]["changed_at"] is None
    assert livraison.lire(db, "S1")["secrets"]["changed_at"] is None
    assert _ligne(db, VARIABLES)["recorded_at"] == "2026-12-19T10:00:00.000000+00:00"


def test_un_depot_IDENTIQUE_n_avance_pas_l_instant_du_changement(db, cle):
    """Le cas du tmpfs reposé au démarrage (§43.5.3) : même contenu, rien à relire."""
    livraison.retenir(db, cle, "S1", {SECRETS: "S=x\n"}, "2026-12-19T10:00:00+00:00")
    livraison.retenir(db, cle, "S1", {SECRETS: "S=y\n"}, "2026-12-19T10:05:00+00:00")
    livraison.retenir(db, cle, "S1", {SECRETS: "S=y\n"}, "2026-12-19T10:09:00+00:00")
    ligne = _ligne(db, SECRETS)
    assert ligne["changed_at"] == "2026-12-19T10:05:00+00:00"
    assert ligne["recorded_at"] == "2026-12-19T10:09:00+00:00"


def test_un_contenu_DIFFERENT_avance_l_instant_de_CE_fichier_seul(db, cle):
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=1\n", SECRETS: "S=x\n"}, "t0")
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=2\n", SECRETS: "S=x\n"}, "t1")
    vu = livraison.lire(db, "S1")
    assert vu["variables"]["changed_at"] == "t1"
    assert vu["secrets"]["changed_at"] is None


def test_un_chemin_absent_du_depot_n_est_pas_touche(db, cle):
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=1\n"}, "t0")
    assert _ligne(db, SECRETS) is None


def test_l_empreinte_est_un_HMAC_separe_de_celle_d_une_valeur(cle):
    """§43.9.3 : un hachage nu d'un court fichier de secrets se retrouve par force
    brute ; et l'empreinte d'un fichier ne doit jamais se comparer à celle d'une
    valeur, calculée avec la même clé."""
    contenu = "S=x\n"
    trace = livraison.empreinte(cle, contenu)
    assert len(trace) == 64
    assert trace != hashlib.sha256(contenu.encode()).hexdigest()
    assert not trace.startswith(env.empreinte(cle, contenu))
    autre = env.TAILLE_CLE * b"\x01"
    assert livraison.empreinte(autre, contenu) != trace, "la clé compte"


def test_l_instant_est_a_la_MICROSECONDE_en_UTC():
    """Une recréation lancée juste après l'écriture crée son conteneur dans la
    même seconde ; `.Created` de Docker est à la nanoseconde (§43.7 bis.3)."""
    quand = datetime.fromisoformat(livraison.instant())
    assert quand.tzinfo is not None and quand.utcoffset().total_seconds() == 0
    assert len(livraison.instant().split(".")[1].split("+")[0]) == 6


def test_la_base_refuse_un_autre_chemin(db):
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO env_delivery VALUES ('S1', '/etc/profile.d/spark-env.sh',"
                   " 'x', NULL, 't')")


def test_supprimer_le_Spark_emporte_ses_lignes(db, cle):
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=1\n"}, "t0")
    db.execute("DELETE FROM spark WHERE id = 'S1'")
    assert db.execute("SELECT COUNT(*) FROM env_delivery").fetchone()[0] == 0


def test_le_retour_arriere_supprime_la_table_et_la_remontee_la_rend_vide(db, cle):
    livraison.retenir(db, cle, "S1", {VARIABLES: "A=1\n"}, "t0")
    migrations.downgrade(db)
    assert db.execute("SELECT name FROM sqlite_master WHERE name = 'env_delivery'"
                      ).fetchone() is None
    migrations.upgrade(db)
    assert livraison.lire(db, "S1")["variables"]["changed_at"] is None


# --- Par l'API, contre le vrai registre et le doublon Incus fidèle ----------

def _client(tmp_path):
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "b.db"),
                                         "SPARKD_DRIVER": "fake"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    return client


def _spark_demarre(client, nom="helo"):
    assert client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return nom


def _livraison(client, nom="helo"):
    return client.get(f"/v1/sparks/{nom}").json()["env_delivery"]


def test_API_le_Spark_neuf_a_ses_deux_fichiers_sans_changement(tmp_path):
    """Rouge sur le code d'avant : la description ne disait rien des dépôts."""
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    assert _livraison(client, nom) == {
        "variables": {"path": VARIABLES, "changed_at": None},
        "secrets": {"path": SECRETS, "changed_at": None}}


def test_API_poser_un_secret_date_le_changement_du_fichier_des_secrets(tmp_path):
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    avant = datetime.now(UTC)
    assert client.put(f"/v1/sparks/{nom}/env/SMTP_PASSWORD", json={
        "value": SECRET, "secret": True}).status_code == 200
    apres = datetime.now(UTC)

    vu = _livraison(client, nom)
    assert vu["variables"]["changed_at"] is None, "les variables n'ont pas changé"
    quand = datetime.fromisoformat(vu["secrets"]["changed_at"])
    assert avant <= quand <= apres


def test_API_REDEMARRER_ne_date_AUCUN_changement(tmp_path):
    """LE cas qui justifie l'empreinte : le tmpfs est reposé à l'identique au
    démarrage (§43.5.3). Une date de fichier marquerait toute la pile à chaque
    redémarrage."""
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    client.put(f"/v1/sparks/{nom}/env/SMTP_PASSWORD", json={
        "value": SECRET, "secret": True})
    avant = _livraison(client, nom)

    assert client.post(f"/v1/sparks/{nom}/restart").status_code == 200
    assert SECRET in client.app.state.incus.created[nom]["files"][SECRETS], (
        "le fichier a bien été reposé")
    assert _livraison(client, nom) == avant


def test_API_reecrire_la_MEME_valeur_ne_date_rien(tmp_path):
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    client.put(f"/v1/sparks/{nom}/env/LOG_LEVEL", json={"value": "info"})
    avant = _livraison(client, nom)
    client.put(f"/v1/sparks/{nom}/env/LOG_LEVEL", json={"value": "info"})
    assert _livraison(client, nom) == avant


def test_API_retirer_une_variable_est_un_changement(tmp_path):
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    client.put(f"/v1/sparks/{nom}/env/LOG_LEVEL", json={"value": "info"})
    pose = _livraison(client, nom)["variables"]["changed_at"]
    assert client.delete(f"/v1/sparks/{nom}/env/LOG_LEVEL").status_code in (200, 204)
    retire = _livraison(client, nom)["variables"]["changed_at"]
    assert retire and retire > pose


def test_API_un_depot_RATE_ne_date_rien(tmp_path, monkeypatch):
    """Le registre est écrit, la cellule n'a rien reçu : aucun conteneur n'a
    encore de raison d'être recréé, et le dépôt suivant datera le changement."""
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    incus = client.app.state.incus

    def refuse(*_args, **_kwargs):
        raise IncusError("cellule injoignable")

    monkeypatch.setattr(incus, "push_file", refuse)
    assert client.put(f"/v1/sparks/{nom}/env/LOG_LEVEL",
                      json={"value": "info"}).status_code == 200
    assert _livraison(client, nom)["variables"]["changed_at"] is None


def test_API_ni_le_secret_ni_l_empreinte_ne_sortent_par_la_description(tmp_path):
    client = _client(tmp_path)
    nom = _spark_demarre(client)
    client.put(f"/v1/sparks/{nom}/env/SMTP_PASSWORD", json={
        "value": SECRET, "secret": True})
    texte = client.get(f"/v1/sparks/{nom}").text
    assert SECRET not in texte
    assert "fingerprint" not in texte
    trace = sqlite3.connect(tmp_path / "b.db").execute(
        "SELECT fingerprint FROM env_delivery WHERE path = ?", (SECRETS,)).fetchone()[0]
    assert trace not in texte


# --- Le seed démontre le repère (CLAUDE.md §8) -------------------------------

def test_le_SEED_date_un_changement_des_deux_fichiers_de_crm_production(tmp_path):
    """Le seed est un contrat : l'onglet Docker de la pile de développement doit
    pouvoir MONTRER un conteneur « À recréer ». `crm-production` est démarré —
    premier dépôt, sans instant —, PUIS reçoit ses variables et son secret : les
    deux fichiers ont donc un changement daté, postérieur à la création des
    conteneurs du doublon Docker."""
    from sparkd import seed as seed_module

    config = load({"SPARKD_DB": str(tmp_path / "seed.db"), "SPARKD_DRIVER": "fake"})
    seed_module.run(config)
    vu = TestClient(create_app(config)).get("/v1/sparks/crm-production").json()["env_delivery"]
    assert vu["variables"]["changed_at"], "les variables posées après le démarrage"
    assert vu["secrets"]["changed_at"], "le secret posé après le démarrage"
