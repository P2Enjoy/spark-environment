"""@verifies docs/BACKLOG.md#SPK-163 · docs/DAT.md §67.7 (sauvegarder d'office : les déclencheurs — un instantané créé après
           10 minutes de calme, la finalisation de la destination, « Sauvegarder maintenant » ; une génération à la fois, la
           plus ancienne demande d'abord ; la reprise à 5 min, 15 min, 1 h puis toutes les 6 h, remise à zéro au succès ; un
           redémarrage reprend) · docs/SCHEMA.md §8 bis (`backup_job`)

La file se prouve SANS S3 ni Incus : l'exécuteur y est SCRIPTÉ, car ce qu'on éprouve ici est la décision — qui est demandé,
quand, après quoi on réessaie —, pas l'export. L'export contre un vrai MinIO est prouvé dans `test_sauvegarde_generation*.py`.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone

import pytest

from sparkd import migrations, sauvegarde_file as file, sauvegarde_generation as gen
from sparkd.db import connect

T0 = datetime(2026, 11, 28, 12, 0, 0, tzinfo=timezone.utc)


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


@pytest.fixture
def db(tmp_path):
    c = connect(tmp_path / "f.db")
    migrations.upgrade(c)
    c.execute("INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, storage_total_bytes,"
              " network_total_bps) VALUES (1, 'f', 8, 4, 1000, 1000, 1000)")
    for ident, nom in (("S1", "crm"), ("S2", "boutique")):
        c.execute("INSERT INTO spark (id,name,state,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
                  "storage_bytes,incus_name,created_at,updated_at) VALUES (?,?,'stopped','images:debian/13','shared',0.5,1,1,1,?,'x','x')",
                  (ident, nom, nom))
    c.execute("UPDATE backup_target SET state = 'saine'")
    yield c
    c.close()


def instantane(db, spark_id, ident, couvert_par=None):
    db.execute("INSERT INTO snapshot (id, spark_id, incus_name, created_at, stateful) VALUES (?, ?, ?, 'x', 0)", (ident, spark_id, ident))
    if couvert_par:
        db.execute("INSERT OR IGNORE INTO backup_generation (id, forge_uid, spark_id, spark_name, state, requested_at, committed_at)"
                   " VALUES (?, 'u', ?, 'n', 'validee', 'x', 'x')", (couvert_par, spark_id))
        db.execute("INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, stateful) VALUES (?, ?, ?, 'x', 0)",
                   (couvert_par, ident, ident))


def jobs(db, etat=None):
    sql = "SELECT * FROM backup_job" + (" WHERE state = ?" if etat else "") + " ORDER BY id"
    return [dict(r) for r in db.execute(sql, (etat,) if etat else ())]


# --- les déclencheurs (§67.7) -----------------------------------------------------------------------------------------------


def test_un_instantane_cree_demande_une_generation_apres_dix_minutes_de_calme(db):
    r = file.apres_instantane(db, "S1", maintenant=T0)
    assert r["etat"] == "planifiee"
    [job] = jobs(db)
    assert job["kind"] == "generation" and job["spark_id"] == "S1" and job["state"] == "en_attente"
    assert job["not_before"] == iso(T0 + file.CALME) and file.CALME == timedelta(minutes=10)
    g = db.execute("SELECT * FROM backup_generation WHERE id = ?", (job["generation_id"],)).fetchone()
    assert g["state"] == "planifiee" and g["next_attempt_at"] == job["not_before"], "la fenêtre peut dire quand elle partira"


def test_plusieurs_instantanes_voisins_partagent_un_export_le_calme_repart_a_chacun(db):
    file.apres_instantane(db, "S1", maintenant=T0)
    file.apres_instantane(db, "S1", maintenant=T0 + timedelta(minutes=4))
    file.apres_instantane(db, "S1", maintenant=T0 + timedelta(minutes=7))
    [job] = jobs(db)
    assert job["not_before"] == iso(T0 + timedelta(minutes=7) + file.CALME), "10 minutes de calme DEPUIS LE DERNIER instantané"
    assert db.execute("SELECT COUNT(*) FROM backup_generation").fetchone()[0] == 1


def test_sans_destination_saine_un_instantane_ne_demande_rien(db):
    for etat in ("non_configuree", "a_finaliser", "degradee", "desactivee"):
        db.execute("UPDATE backup_target SET state = ?", (etat,))
        assert file.apres_instantane(db, "S1", maintenant=T0) is None, etat
    assert jobs(db) == []


def test_sauvegarder_maintenant_passe_outre_le_calme_et_avance_un_travail_deja_en_attente(db):
    file.apres_instantane(db, "S1", maintenant=T0)
    r = file.demander(db, "S1", "console/local", maintenant=T0 + timedelta(minutes=1))
    [job] = jobs(db)
    assert job["not_before"] == iso(T0 + timedelta(minutes=1)), "« maintenant » est maintenant, pas dans neuf minutes"
    assert r["generation"] == job["generation_id"]
    assert db.execute("SELECT COUNT(*) FROM backup_generation").fetchone()[0] == 1, "une seule demande ouverte par Spark"


def test_un_seul_travail_ouvert_par_spark_par_la_base(db):
    file.demander(db, "S1", "x", maintenant=T0)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO backup_job (kind, spark_id, state, not_before, requested_at) VALUES ('generation', 'S1', 'en_attente', 'x', 'x')")
    db.execute("INSERT INTO backup_job (kind, spark_id, state, not_before, requested_at) VALUES ('generation', 'S2', 'en_attente', 'x', 'x')")
    db.execute("INSERT INTO backup_job (kind, spark_id, state, not_before, requested_at) VALUES ('purge', 'S1', 'en_attente', 'x', 'x')")


def test_la_finalisation_demande_une_generation_pour_les_seuls_sparks_a_instantane_non_couvert(db):
    instantane(db, "S1", "a")                                       # S1 : un instantané, aucune génération
    instantane(db, "S2", "b", couvert_par="g-deja")                 # S2 : couvert
    db.execute("INSERT INTO spark (id,name,state,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
               "storage_bytes,incus_name,created_at,updated_at) VALUES ('S3','vide','stopped','images:debian/13','shared',0.5,1,1,1,'vide','x','x')")
    demandes = file.apres_finalisation(db, maintenant=T0)
    assert [d["spark"] for d in demandes] == ["crm"], "un Spark sans instantané n'est pas sauvegardé d'office ; un couvert non plus"
    assert [j["spark_id"] for j in jobs(db)] == ["S1"]
    [j] = jobs(db)
    assert j["not_before"] == iso(T0), "la finalisation ne fait pas attendre un calme : rien ne vient de se passer"


# --- la reprise (§67.7) -----------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize("tentative,attendu", [(1, 5), (2, 15), (3, 60), (4, 360), (5, 360), (50, 360)])
def test_le_delai_de_reprise_est_5_min_15_min_1_h_puis_toutes_les_6_h(tentative, attendu):
    assert file.delai_de_reprise(tentative) == timedelta(minutes=attendu)


def scripter(monkeypatch, *resultats):
    """L'exécuteur, scripté : chaque appel rend le résultat suivant (et note ce qu'il a reçu)."""
    appels = []

    def faux(connection, incus, cle, ident, **coutures):
        appels.append(ident)
        r = resultats[min(len(appels), len(resultats)) - 1]
        if r["etat"] == "echouee":
            connection.execute("UPDATE backup_generation SET state='echouee', error_cause=?, attempts=attempts+1 WHERE id=?", (r["cause"], ident))
        elif r["etat"] == "validee":
            connection.execute("UPDATE backup_generation SET state='validee', committed_at='x' WHERE id=?", (ident,))
        elif r["etat"] == "planifiee":
            connection.execute("UPDATE backup_generation SET error_cause='espace', next_attempt_at=? WHERE id=?", (r["quand"], ident))
        return {"id": ident, **r} if r else None
    monkeypatch.setattr(gen, "executer", faux)
    return appels


def test_un_echec_se_ressaye_au_delai_prevu_sur_la_meme_generation_et_le_succes_remet_a_zero(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    appels = scripter(monkeypatch, {"etat": "echouee", "cause": "export"}, {"etat": "echouee", "cause": "envoi"}, {"etat": "validee"})
    ident = jobs(db)[0]["generation_id"]

    file.un_pas(db, None, b"k", maintenant=T0)                      # 1er essai : échoue
    [j] = jobs(db)
    assert j["state"] == "en_attente" and j["not_before"] == iso(T0 + timedelta(minutes=5)) and j["last_error"] == "export"
    assert db.execute("SELECT state, next_attempt_at FROM backup_generation WHERE id = ?", (ident,)).fetchone()[:] == (
        "echouee", iso(T0 + timedelta(minutes=5))), "la génération échouée dit sa PROCHAINE tentative"

    assert file.un_pas(db, None, b"k", maintenant=T0 + timedelta(minutes=2)) is None, "pas avant l'échéance"
    file.un_pas(db, None, b"k", maintenant=T0 + timedelta(minutes=5))                       # 2e : échoue
    assert jobs(db)[0]["not_before"] == iso(T0 + timedelta(minutes=5) + timedelta(minutes=15))
    file.un_pas(db, None, b"k", maintenant=T0 + timedelta(minutes=20))                      # 3e : réussit
    [j] = jobs(db)
    assert j["state"] == "termine" and appels == [ident] * 3, "la MÊME génération est reprise, pas une autre"


def test_l_attente_d_espace_garde_le_travail_en_attente_sans_compter_un_echec(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    scripter(monkeypatch, {"etat": "planifiee", "cause": "espace", "quand": iso(T0 + timedelta(minutes=10))})
    file.un_pas(db, None, b"k", maintenant=T0)
    [j] = jobs(db)
    assert j["state"] == "en_attente" and j["not_before"] == iso(T0 + timedelta(minutes=10)) and j["last_error"] is None


def test_la_plus_ancienne_demande_d_abord_une_a_la_fois(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    file.demander(db, "S2", "x", maintenant=T0 + timedelta(seconds=1))
    appels = scripter(monkeypatch, {"etat": "validee"})
    ordre = []
    for _ in range(2):
        r = file.un_pas(db, None, b"k", maintenant=T0 + timedelta(minutes=1))
        ordre.append(db.execute("SELECT spark_id FROM backup_generation WHERE id = ?", (r["id"],)).fetchone()[0])
    assert ordre == ["S1", "S2"] and len(appels) == 2


def test_une_forge_occupee_remet_le_travail_en_attente_sans_le_perdre(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    monkeypatch.setattr(gen, "executer", lambda *a, **k: None)           # une génération est déjà en cours
    assert file.un_pas(db, None, b"k", maintenant=T0) is None
    [j] = jobs(db)
    assert j["state"] == "en_attente" and j["not_before"] > iso(T0)


def test_apres_un_succes_un_instantane_pris_pendant_l_export_declenche_la_suite(db, monkeypatch):
    """L'export d'une génération a figé SA liste d'instantanés : un instantané pris pendant ne la couvre pas."""
    file.demander(db, "S1", "x", maintenant=T0)
    ident = jobs(db)[0]["generation_id"]

    def execute_et_instantane(connection, incus, cle, g, **k):
        connection.execute("UPDATE backup_generation SET state='validee', committed_at='x' WHERE id=?", (g,))
        connection.execute("INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, stateful) VALUES (?, 'avant', 'avant', 'x', 0)", (g,))
        instantane(connection, "S1", "avant")
        instantane(connection, "S1", "pendant")                           # pris pendant l'export : non couvert
        return {"etat": "validee", "id": g}
    monkeypatch.setattr(gen, "executer", execute_et_instantane)
    file.un_pas(db, None, b"k", maintenant=T0)
    ouverts = jobs(db, "en_attente")
    assert len(ouverts) == 1 and ouverts[0]["spark_id"] == "S1" and ident != ouverts[0]["generation_id"]
    assert ouverts[0]["not_before"] == iso(T0 + file.CALME)


# --- « Réessayer maintenant » ---------------------------------------------------------------------------------------------------------


def test_reessayer_maintenant_avance_le_prochain_essai_d_un_travail_en_attente(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    scripter(monkeypatch, {"etat": "echouee", "cause": "export"})
    file.un_pas(db, None, b"k", maintenant=T0)
    assert jobs(db)[0]["not_before"] > iso(T0)
    r = file.reessayer_maintenant(db, "S1", "console/local", maintenant=T0 + timedelta(minutes=1))
    assert r["generation"] and jobs(db)[0]["not_before"] == iso(T0 + timedelta(minutes=1))


def test_reessayer_sans_rien_a_reessayer_est_une_erreur_nommee(db):
    with pytest.raises(file.FileError, match="rien à réessayer"):
        file.reessayer_maintenant(db, "S1", "x", maintenant=T0)


# --- la file est au registre : un redémarrage reprend ---------------------------------------------------------------------------------------


def test_un_travail_en_cours_au_redemarrage_est_repris_pas_oublie(db, monkeypatch):
    file.demander(db, "S1", "x", maintenant=T0)
    db.execute("UPDATE backup_job SET state = 'en_cours'")
    db.execute("UPDATE backup_generation SET state = 'en_cours', step = 'envoi'")
    # `sparkd` repart : ce qui était en cours n'a PAS abouti (le processus est mort). On le remet en file.
    assert file.reprendre_apres_redemarrage(db, maintenant=T0 + timedelta(minutes=3)) == 1
    [j] = jobs(db)
    assert j["state"] == "en_attente" and j["not_before"] == iso(T0 + timedelta(minutes=3))
    g = db.execute("SELECT state, step, error_cause FROM backup_generation").fetchone()
    assert g["state"] == "planifiee" and g["step"] is None, "la génération interrompue repart de zéro : les parts ne se reprennent pas (§67.7)"
    appels = scripter(monkeypatch, {"etat": "validee"})
    assert file.un_pas(db, None, b"k", maintenant=T0 + timedelta(minutes=3))["etat"] == "validee" and len(appels) == 1
