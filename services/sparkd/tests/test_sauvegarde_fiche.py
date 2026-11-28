"""@verifies docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (la fiche : ce que le registre sait du Spark ; la preuve de
           complétude ; le manifeste ; la règle de remplacement ⊆), §67.5 (le modèle : aucune clé étrangère vers
           `spark`, au plus une génération en cours) · docs/SCHEMA.md §8 bis (`backup_generation`,
           `backup_generation_snapshot`) · CLAUDE.md §20 (aucun secret dans une trace)

Trois choses sont prouvées ici, chacune par ce qu'elle PRODUIT : la fiche échoue quand une table portant `spark_id`
n'est ni couverte ni exclue (une table ajoutée plus tard ne sera pas oubliée en silence) ; la règle de remplacement
garde l'ancienne génération quand elle porte seule un instantané (le moment précis où le filet servirait) ; une
génération survit à la destruction de son Spark (aucune cascade).
"""

from __future__ import annotations

import json
import os
import sqlite3

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, environnement, migrations, sauvegarde_fiche as fiche, seed as seed_module
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect

CLE_FORGE = os.urandom(32)


@pytest.fixture
def db(tmp_path):
    connexion = connect(tmp_path / "f.db")
    migrations.upgrade(connexion)
    yield connexion
    connexion.close()


@pytest.fixture(scope="module")
def seede(tmp_path_factory):
    """Un registre seedé (dix Sparks, routes, clés, instantanés, sondes, SLA…) : la fiche d'un vrai Spark."""
    config = load({"SPARKD_DB": str(tmp_path_factory.mktemp("s") / "seed.db"), "SPARKD_DRIVER": "fake"})
    seed_module.run(config)
    app = create_app(config)
    client = TestClient(app)
    connexion = connect(config.database)
    # Les secrets du seed sont scellés par la clé de CETTE pile : la fiche se prouve avec elle, pas avec une autre.
    yield connexion, client, environnement.charger_cle(config.secret_key_file)
    connexion.close()
    audit.set_canal(None)


# --- la preuve de complétude (§67.2) ---------------------------------------------------------------------


def test_aucune_table_a_spark_id_n_est_ni_couverte_ni_exclue(db):
    """Le garde : une table portant `spark_id` qui n'est ni dans la fiche ni dans les exclusions MOTIVÉES échoue."""
    assert fiche.tables_non_couvertes(db) == [], (
        "une table rattachée à un Spark n'est ni dans la fiche ni dans les exclusions : "
        "elle serait oubliée EN SILENCE à la récupération")


def test_une_table_ajoutee_plus_tard_est_attrapee(db):
    db.execute("CREATE TABLE spark_futur (id INTEGER PRIMARY KEY, spark_id TEXT REFERENCES spark(id))")
    assert fiche.tables_non_couvertes(db) == ["spark_futur"]
    # Une table qui référence `spark` sans colonne nommée `spark_id` est attrapée aussi (clé étrangère).
    db.execute("CREATE TABLE spark_autre (id INTEGER PRIMARY KEY, proprietaire TEXT REFERENCES spark(id))")
    assert fiche.tables_non_couvertes(db) == ["spark_autre", "spark_futur"]


def test_les_exclusions_sont_motivees_et_ne_recouvrent_pas_la_fiche():
    assert fiche.EXCLUSIONS, "les exclusions existent"
    for table, motif in fiche.EXCLUSIONS.items():
        assert len(motif.strip()) > 20, f"{table} : une exclusion se MOTIVE"
    assert not set(fiche.EXCLUSIONS) & set(fiche.TABLES_DE_LA_FICHE), "une table est couverte OU exclue, pas les deux"


def test_la_fiche_couvre_ce_que_le_dat_nomme_et_les_reglages_apparus_depuis():
    """Le §67.2 nomme les routes, ports, clés, réseaux, environnement, sélections, notes, projet. Depuis, le SLA et la
    santé sont apparus : ce sont des RÉGLAGES du Spark, qu'on ne déduit pas de l'instance — la preuve de complétude
    les a désignés, et ils sont dans la fiche."""
    attendues = {"spark", "spark_ssh_key", "ingress_route", "published_port", "private_network_member",
                 "env_entry", "env_selection", "spark_note", "spark_project", "health_check", "sla"}
    assert attendues <= set(fiche.TABLES_DE_LA_FICHE)
    for historique in ("metric_sample", "spark_bootstrap_observation", "snapshot", "cpu_core", "spark_cpu_pin"):
        assert historique in fiche.EXCLUSIONS, f"{historique} est exclue, avec son motif"


# --- la fiche d'un vrai Spark --------------------------------------------------------------------------------


def test_la_fiche_d_un_spark_seede_porte_chaque_section_et_la_ligne_spark(seede):
    connexion, _, cle = seede
    f = fiche.construire(connexion, "crm-production", cle)
    assert f["format"] == fiche.FORMAT_FICHE
    assert f["spark"]["name"] == "crm-production" and f["spark"]["cpu_mode"] and f["spark"]["image"]
    assert set(f) >= {"spark", "ssh_keys", "routes", "ports", "private_networks", "env", "env_selections", "notes",
                      "projects", "health_checks", "sla"}
    assert f["routes"], "crm-production a des routes dans le seed"
    assert f["ssh_keys"] and all(k["public_key"].startswith("ssh-") for k in f["ssh_keys"])


def test_la_fiche_ne_porte_pas_l_identifiant_interne_ni_les_etats_recalcules(seede):
    connexion, _, cle = seede
    f = fiche.construire(connexion, "crm-production", cle)
    texte = json.dumps(f)
    assert f["spark"]["name"] == "crm-production"
    # L'état courant de la cellule, les dates d'application et les mesures se relèvent de nouveau : hors fiche.
    for recalcule in ("incus_name", "state", "last_error", "updated_at"):
        assert recalcule not in f["spark"], f"{recalcule} se relève de nouveau à la récupération"
    assert "ipv4_address" in f["spark"], "le §67.2 nomme l'adresse : elle est dans la fiche, pour savoir quoi réattribuer"
    assert "metric" not in texte


def test_les_secrets_d_environnement_sont_dans_la_fiche_et_nulle_part_ailleurs(seede):
    """§67.4 : déchiffrés au moment de la fiche, ils partent dans le manifeste, que le flux chiffre. La fiche en
    mémoire les porte ; sa représentation, jamais."""
    connexion, _, cle = seede
    environnement.poser(connexion, cle, "spark", connexion.execute(
        "SELECT id FROM spark WHERE name = 'crm-production'").fetchone()["id"], "JETON_DE_PREUVE",
        "valeur-secrete-de-preuve", secret=True)
    environnement.poser(connexion, cle, "spark", connexion.execute(
        "SELECT id FROM spark WHERE name = 'crm-production'").fetchone()["id"], "NIVEAU_DE_PREUVE", "debug")
    f = fiche.construire(connexion, "crm-production", cle)
    env = {e["name"]: e for e in f["env"]}
    assert env["JETON_DE_PREUVE"] == {"name": "JETON_DE_PREUVE", "secret": True, "value": "valeur-secrete-de-preuve"}
    assert env["NIVEAU_DE_PREUVE"]["secret"] is False and env["NIVEAU_DE_PREUVE"]["value"] == "debug"
    assert "valeur-secrete-de-preuve" not in repr(f) and "valeur-secrete-de-preuve" not in str(f)
    with pytest.raises(fiche.FicheError, match="illisible") as e:      # une autre clé de Forge : dit, sans valeur
        fiche.construire(connexion, "crm-production", os.urandom(32))
    assert "valeur-secrete-de-preuve" not in str(e.value)


def test_un_spark_inconnu_est_une_erreur_nommee(seede):
    connexion, _, cle = seede
    with pytest.raises(fiche.FicheError, match="introuvable"):
        fiche.construire(connexion, "n-existe-pas", cle)


# --- le manifeste -----------------------------------------------------------------------------------------------


def manifeste(**sur):
    base = dict(generation_id="g20261128T120000Z-0a1b2c", forge_uid="a" * 32, hostname="forge-un",
                incus_version="7.6.0", zfs_version="2.4.1", options={"optimized": True},
                size_plain=1000, size_encrypted=1100, sha256="b" * 64, spark_state="stopped",
                snapshots=[{"id": "s1", "name": "avant", "created_at": "2026-11-28T10:00:00Z", "size_bytes": 10, "stateful": False}],
                fiche={"format": fiche.FORMAT_FICHE, "spark": {"name": "crm"}})
    return fiche.construire_manifeste(**{**base, **sur})


def test_le_manifeste_porte_tout_ce_que_le_dat_liste_et_se_relit():
    m = manifeste()
    assert m["format"] == fiche.FORMAT_MANIFESTE
    for cle in ("generation_id", "forge", "versions", "options", "sizes", "sha256", "spark_state", "snapshots", "fiche"):
        assert cle in m, cle
    assert m["forge"] == {"uid": "a" * 32, "hostname": "forge-un"}
    assert m["versions"] == {"incus": "7.6.0", "zfs": "2.4.1"}
    assert fiche.lire_manifeste(fiche.serialiser_manifeste(m)) == m


@pytest.mark.parametrize("abime", [b"", b"pas du json", b"[]", b'{"format": 999}', b'{"format": 1}'])
def test_un_manifeste_illisible_ou_d_un_autre_format_est_refuse(abime):
    with pytest.raises(fiche.FicheError):
        fiche.lire_manifeste(abime)


def test_le_manifeste_serialise_est_deterministe_pour_une_empreinte_stable():
    assert fiche.serialiser_manifeste(manifeste()) == fiche.serialiser_manifeste(manifeste())


# --- l'identifiant d'une génération ---------------------------------------------------------------------------------


def test_un_identifiant_de_generation_se_trie_par_le_temps_et_est_unique():
    from datetime import datetime, timezone
    a = fiche.nouvel_identifiant(datetime(2026, 11, 28, 12, 0, 0, tzinfo=timezone.utc))
    b = fiche.nouvel_identifiant(datetime(2026, 11, 28, 12, 0, 1, tzinfo=timezone.utc))
    assert a.startswith("g20261128T120000Z-") and len(a) == len("g20261128T120000Z-") + 6
    assert sorted([b, a]) == [a, b], "le plus grand identifiant est le plus récent"
    assert a != fiche.nouvel_identifiant(datetime(2026, 11, 28, 12, 0, 0, tzinfo=timezone.utc))


# --- la règle de remplacement (§67.2) : un tableau de cas ---------------------------------------------------------


@pytest.mark.parametrize("ancienne,nouvelle,supprimable,seuls", [
    ({"a", "b"}, {"a", "b", "c"}, True, set()),             # on prend c : a, b ⊆ a, b, c
    ({"a", "b"}, {"a", "b"}, True, set()),                  # rien n'a changé
    ({"a", "b"}, {"a"}, False, {"b"}),                      # restauration de a : détruit b — LE moment du filet
    ({"a", "b"}, {"a", "c"}, False, {"b"}),                 # b supprimé à la main, c pris
    ({"a", "b"}, set(), False, {"a", "b"}),                 # tout supprimé en local
    (set(), {"a"}, True, set()),                            # une ancienne sans instantané ne retient rien
    ({"a"}, {"b"}, False, {"a"}),                           # remplacés par un autre : a n'existe plus ici
])
def test_la_regle_de_remplacement(ancienne, nouvelle, supprimable, seuls):
    assert fiche.ancienne_supprimable(ancienne, nouvelle) is supprimable
    assert fiche.portes_seuls(ancienne, nouvelle) == seuls


def test_les_octets_retenus_par_des_instantanes_qui_n_existent_plus_ici():
    ancienne = [{"id": "a", "size_bytes": 100}, {"id": "b", "size_bytes": 300}, {"id": "c", "size_bytes": None}]
    assert fiche.octets_retenus(ancienne, {"a"}) == 300, "b est seul à être porté ; c n'a pas de taille : elle ne compte pas"
    assert fiche.octets_retenus(ancienne, {"a", "b", "c"}) == 0


# --- la migration : aucune cascade, au plus une génération en cours -----------------------------------------------------


def generation(db, ident, **sur):
    valeurs = {"id": ident, "forge_uid": "a" * 32, "spark_id": "S1", "spark_name": "crm", "origin": "locale",
               "state": "planifiee", "requested_at": "x", **sur}
    colonnes = ", ".join(valeurs)
    db.execute(f"INSERT INTO backup_generation ({colonnes}) VALUES ({', '.join('?' for _ in valeurs)})", tuple(valeurs.values()))


def test_une_generation_survit_a_la_destruction_de_son_spark(db):
    """L'ancienne table `backup` avait `ON DELETE CASCADE` : l'archive disparaissait avec le Spark, au moment précis où
    on en a besoin (§67.5). Ici : aucune clé étrangère vers `spark`."""
    db.execute("INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
               "storage_bytes,created_at,updated_at) VALUES ('S1','crm','images:debian/13','shared',0.5,1,1,1,'x','x')")
    generation(db, "g20261128T120000Z-aaaaaa", state="validee")
    db.execute("DELETE FROM spark WHERE id = 'S1'")
    assert db.execute("SELECT COUNT(*) FROM backup_generation").fetchone()[0] == 1
    assert not [r for r in db.execute("PRAGMA foreign_key_list(backup_generation)") if r[2] == "spark"]


def test_au_plus_une_generation_en_cours_sur_la_forge_par_la_base(db):
    generation(db, "g20261128T120000Z-aaaaaa", state="en_cours", step="export")
    with pytest.raises(sqlite3.IntegrityError):
        generation(db, "g20261128T120100Z-bbbbbb", spark_id="S2", state="en_cours", step="envoi")
    generation(db, "g20261128T120200Z-cccccc", spark_id="S3", state="planifiee")     # planifiées : autant qu'on veut
    generation(db, "g20261128T120300Z-dddddd", spark_id="S4", state="validee")


@pytest.mark.parametrize("colonne,valeur", [("state", "ouverte"), ("origin", "ailleurs"), ("step", "reve")])
def test_les_etats_sont_contraints_par_la_base(db, colonne, valeur):
    with pytest.raises(sqlite3.IntegrityError, match="CHECK"):
        generation(db, "g20261128T120000Z-aaaaaa", **{colonne: valeur})


def test_les_instantanes_d_une_generation_partent_avec_elle_pas_avec_le_spark(db):
    generation(db, "g20261128T120000Z-aaaaaa", state="validee")
    db.execute("INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, size_bytes, stateful)"
               " VALUES ('g20261128T120000Z-aaaaaa', 's1', 'avant', 'x', 10, 0)")
    with pytest.raises(sqlite3.IntegrityError):         # clé primaire (génération, instantané)
        db.execute("INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, stateful)"
                   " VALUES ('g20261128T120000Z-aaaaaa', 's1', 'doublon', 'x', 0)")
    db.execute("DELETE FROM backup_generation WHERE id = 'g20261128T120000Z-aaaaaa'")
    assert db.execute("SELECT COUNT(*) FROM backup_generation_snapshot").fetchone()[0] == 0


def test_le_retour_arriere_de_la_migration_supprime_les_deux_tables(db):
    while max(migrations.applied(db)) > 26:
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [26]
    tables = {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert not {"backup_generation", "backup_generation_snapshot"} & tables and "backup_target" in tables
