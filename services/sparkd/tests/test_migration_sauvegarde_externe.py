"""@verifies docs/BACKLOG.md#SPK-161 · docs/SCHEMA.md §8 bis (`forge.uid`, `backup_target`) ·
           docs/DAT.md §67.3 (`<uid_forge>`), §67.5 (le modèle de données), §67.6 (les cinq états)

Les bornes sont dans la base, pas seulement dans l'API ; « aucune destination » est un fait (une ligne),
pas une absence ; l'identifiant de la Forge est posé pour les Forges existantes comme pour les
nouvelles, et ne change plus ; l'ancienne table `backup`, jamais écrite ni lue, disparaît ; le retour
arrière rend la base à l'état d'avant.
"""

from __future__ import annotations

import sqlite3

import pytest

from sparkd import migrations
from sparkd.db import connect

DOSSIER = migrations.discover()
AVANT = [m for m in DOSSIER if m.version < 25]


def tables(db):
    return {r["name"] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "s.db")
    migrations.upgrade(connection)
    yield connection
    connection.close()


#: Les colonnes que `forge` exige ; `inventory.py` les relève au premier démarrage.
COLONNES = ("id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, "
            "storage_total_bytes, network_total_bps")


def forge(db, nom="f"):
    db.execute(f"INSERT INTO forge ({COLONNES}) VALUES (1, ?, 8, 4, 1000, 1000, 1000)", (nom,))


def test_la_migration_025_existe_et_porte_son_nom():
    assert any(m.version == 25 and "sauvegarde" in m.path.name for m in DOSSIER)


def test_aucune_destination_est_un_fait_une_ligne_a_l_etat_non_configuree(db):
    ligne = db.execute("SELECT * FROM backup_target").fetchall()
    assert len(ligne) == 1 and ligne[0]["id"] == 1
    assert ligne[0]["state"] == "non_configuree"
    assert ligne[0]["addressing"] == "auto" and ligne[0]["bandwidth_limit_mbit"] == 0
    assert ligne[0]["secret_key_enc"] is None and ligne[0]["guard_hash"] is None
    assert ligne[0]["backup_key_enc"] is None and ligne[0]["backup_key_confirmed_at"] is None


def test_une_seule_ligne_possible(db):
    with pytest.raises(sqlite3.IntegrityError, match="CHECK"):
        db.execute("INSERT INTO backup_target (id, updated_at) VALUES (2, 'x')")


@pytest.mark.parametrize("colonne,valeur", [("state", "ouverte"), ("addressing", "dns")])
def test_les_etats_et_l_adressage_sont_contraints_par_la_base(db, colonne, valeur):
    with pytest.raises(sqlite3.IntegrityError, match="CHECK"):
        db.execute(f"UPDATE backup_target SET {colonne} = ?", (valeur,))


@pytest.mark.parametrize("etat", ["non_configuree", "a_finaliser", "saine", "degradee", "desactivee"])
def test_les_cinq_etats_du_dat_sont_admis(db, etat):
    db.execute("UPDATE backup_target SET state = ?", (etat,))
    assert db.execute("SELECT state FROM backup_target").fetchone()[0] == etat


def test_le_plafond_de_debit_ne_peut_pas_etre_negatif(db):
    with pytest.raises(sqlite3.IntegrityError, match="CHECK"):
        db.execute("UPDATE backup_target SET bandwidth_limit_mbit = -1")


def test_une_forge_neuve_recoit_un_uid_hexadecimal_opaque(db):
    forge(db)
    uid = db.execute("SELECT uid FROM forge WHERE id = 1").fetchone()[0]
    assert uid and len(uid) == 32 and int(uid, 16) >= 0 and uid == uid.lower()


def test_une_forge_deja_la_recoit_son_uid_a_la_migration(tmp_path):
    """Les Forges d'aujourd'hui ont une ligne `forge` : la migration lui pose son identifiant."""
    connexion = connect(tmp_path / "e.db")
    migrations.upgrade(connexion, _dossier_avant(tmp_path))
    forge(connexion, "existante")
    migrations.upgrade(connexion)
    uid = connexion.execute("SELECT uid FROM forge WHERE id = 1").fetchone()[0]
    assert uid and len(uid) == 32
    connexion.close()


def _dossier_avant(tmp_path):
    avant = tmp_path / "avant"
    avant.mkdir()
    for m in AVANT:
        (avant / m.path.name).write_text(m.path.read_text(encoding="utf-8"), encoding="utf-8")
    return avant


def test_l_uid_est_immuable_il_distingue_deux_forges_qui_partagent_un_bucket(db):
    forge(db)
    avant = db.execute("SELECT uid FROM forge").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError, match="immuable"):
        db.execute("UPDATE forge SET uid = 'autre'")
    db.execute("UPDATE forge SET hostname = 'renommee'")      # le reste se met à jour
    assert db.execute("SELECT uid FROM forge").fetchone()[0] == avant


def test_la_mise_a_jour_de_la_topologie_ne_change_pas_l_uid(db):
    """`inventory.py` réécrit la ligne `forge` par UPSERT : l'identifiant doit y survivre."""
    forge(db)
    avant = db.execute("SELECT uid FROM forge").fetchone()[0]
    db.execute(f"INSERT INTO forge ({COLONNES}) VALUES (1, 'x', 8, 4, 1000, 1000, 1000) "
               "ON CONFLICT(id) DO UPDATE SET hostname = excluded.hostname")
    assert db.execute("SELECT uid FROM forge").fetchone()[0] == avant


def test_l_ancienne_table_backup_n_existe_plus(db):
    assert "backup" not in tables(db)
    assert "backup_target" in tables(db)


def test_le_retour_arriere_rend_la_base_a_l_etat_d_avant(db):
    forge(db)
    while max(migrations.applied(db)) > 25:            # la 026 (générations) se défait d'abord
        migrations.downgrade(db)
    assert migrations.downgrade(db) == [25]
    assert "backup_target" not in tables(db) and "backup" in tables(db)
    colonnes = {r["name"] for r in db.execute("PRAGMA table_info(forge)")}
    assert "uid" not in colonnes
    # et la migration rejoue, avec un nouvel uid
    migrations.upgrade(db)
    assert db.execute("SELECT uid FROM forge").fetchone()[0]
