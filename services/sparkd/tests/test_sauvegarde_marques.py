"""@verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (la marque d'un instantané : quatre états, dérivée côté service, jamais stockée ;
           « rien n'est vert avant que le manifeste existe » ; visible dès que la destination est finalisée, y compris dégradée ou
           désactivée ; la priorité entre les états ; « en cours » couvre les instantanés pris avant le début de la génération) ·
           docs/SCHEMA.md §8 bis (`backup_generation_snapshot`)

Cette couche se prouve SUR LE REGISTRE SEUL : ce qu'on éprouve est la décision — quelle marque un instantané porte, et pourquoi —,
pas l'export ni le S3. Chaque preuve construit l'état qu'elle décrit avec les mêmes lignes que celles que l'exécuteur écrit.
"""

from __future__ import annotations

import pytest

from sparkd import migrations, sauvegarde_generation as gen
from sparkd.db import connect


@pytest.fixture
def db(tmp_path):
    c = connect(tmp_path / "m.db")
    migrations.upgrade(c)
    c.execute("INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, storage_total_bytes,"
              " network_total_bps) VALUES (1, 'f', 8, 4, 1000, 1000, 1000)")
    c.execute("INSERT INTO spark (id,name,state,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
              "storage_bytes,incus_name,created_at,updated_at) VALUES ('S1','crm','stopped','images:debian/13','shared',0.5,1,1,1,'crm','x','x')")
    c.execute("UPDATE backup_target SET state = 'saine'")
    yield c
    c.close()


def instantane(db, ident, cree="2026-11-28T10:00:00Z"):
    db.execute("INSERT INTO snapshot (id, spark_id, incus_name, created_at, stateful) VALUES (?, 'S1', ?, ?, 0)", (ident, ident, cree))


def generation(db, ident, etat, *, couvre=(), debut=None, etape=None, cause=None, message=None, prochaine=None, essais=0,
               validee_le=None, octets=None, cle="cle-abcdef012345"):
    db.execute(
        "INSERT INTO backup_generation (id, forge_uid, spark_id, spark_name, state, step, requested_at, started_at, committed_at,"
        " error_cause, error_message, attempts, next_attempt_at, size_encrypted, key_id)"
        " VALUES (?, 'u', 'S1', 'crm', ?, ?, '2026-11-28T10:00:00Z', ?, ?, ?, ?, ?, ?, ?, ?)",
        (ident, etat, etape, debut, validee_le, cause, message, essais, prochaine, octets, cle if etat == "validee" else None))
    for i in couvre:
        db.execute("INSERT INTO backup_generation_snapshot (generation_id, snapshot_id, name, created_at, stateful)"
                   " VALUES (?, ?, ?, 'x', 0)", (ident, i, i))


def marques(db):
    c = gen.couverture(db, "S1")
    return {i["name"]: i["mark"] for i in c["snapshots"]}, c


# --- rien n'est vert avant que le manifeste existe -----------------------------------------------------------------------------


def test_un_instantane_couvert_par_une_generation_validee_est_sauvegarde_avec_son_detail(db):
    instantane(db, "a")
    generation(db, "g1", "validee", couvre=["a"], validee_le="2026-11-28T11:00:00Z", octets=4096)
    m, c = marques(db)
    assert m == {"a": "sauvegarde"}
    detail = c["snapshots"][0]["detail"]
    assert detail == {"generation": "g1", "committed_at": "2026-11-28T11:00:00Z", "size_encrypted": 4096, "key_id": "cle-abcdef012345"}
    assert c["status"] == "a_jour"


@pytest.mark.parametrize("etat", ["planifiee", "en_cours", "echouee", "supprimee"])
def test_rien_n_est_vert_tant_que_la_generation_n_est_pas_validee(db, etat):
    """Le manifeste est écrit EN DERNIER : même si des lignes de couverture existaient, une génération qui n'est pas `validée` ne peint rien en vert."""
    instantane(db, "a")
    generation(db, "g1", etat, couvre=["a"], debut="2026-11-28T10:30:00Z")
    m, c = marques(db)
    assert m["a"] != "sauvegarde"
    assert c["status"] == "jamais"


def test_la_marque_est_derivee_jamais_stockee_sur_l_instantane(db):
    colonnes = {r["name"] for r in db.execute("PRAGMA table_info(snapshot)")}
    assert not {c for c in colonnes if "backup" in c or "sauveg" in c or "mark" in c}, "une marque stockée périmerait à la moindre panne"


def test_un_instantane_pris_apres_la_derniere_generation_validee_n_est_pas_sauvegarde(db):
    instantane(db, "a", "2026-11-28T10:00:00Z")
    instantane(db, "b", "2026-11-28T12:00:00Z")
    generation(db, "g1", "validee", couvre=["a"], validee_le="2026-11-28T11:00:00Z")
    m, c = marques(db)
    assert m == {"a": "sauvegarde", "b": "non_sauvegarde"}
    assert c["status"] == "en_retard" and c["late_snapshots"] == 1


# --- la visibilité : dès que la destination est finalisée, y compris dégradée ou désactivée ---------------------------------------


@pytest.mark.parametrize("etat,visible", [("non_configuree", False), ("a_finaliser", False), ("saine", True),
                                          ("degradee", True), ("desactivee", True)])
def test_les_marques_sont_visibles_des_que_la_destination_est_finalisee(db, etat, visible):
    instantane(db, "a")
    db.execute("UPDATE backup_target SET state = ?", (etat,))
    m, c = marques(db)
    assert c["destination"]["state"] == etat and c["destination"]["visible"] is visible
    assert (m["a"] is not None) is visible, "masquer la marque en cas de panne cacherait justement la croix qui prévient"


# --- les quatre états -------------------------------------------------------------------------------------------------------------


def test_non_sauvegarde_planifie_dit_quand_elle_partira(db):
    instantane(db, "a")
    generation(db, "g1", "planifiee", prochaine="2026-11-28T10:10:00Z")
    m, c = marques(db)
    assert m["a"] == "non_sauvegarde"
    assert c["snapshots"][0]["detail"] == {"raison": "planifie", "generation": "g1", "next_attempt_at": "2026-11-28T10:10:00Z"}


def test_non_sauvegarde_apres_un_echec_dit_la_cause_et_la_prochaine_tentative(db):
    instantane(db, "a")
    generation(db, "g1", "echouee", cause="envoi", message="Le S3 a refusé une part.", prochaine="2026-11-28T10:15:00Z", essais=2)
    m, c = marques(db)
    assert m["a"] == "non_sauvegarde"
    d = c["snapshots"][0]["detail"]
    assert d["raison"] == "echec" and d["cause"] == "envoi" and d["message"] == "Le S3 a refusé une part."
    assert d["next_attempt_at"] == "2026-11-28T10:15:00Z" and d["attempts"] == 2


def test_faute_de_place_la_generation_attend_et_ce_n_est_pas_un_echec(db):
    instantane(db, "a")
    generation(db, "g1", "planifiee", cause="espace", message="Pas assez d'espace : 3 octets libres, 9 nécessaires.", prochaine="2026-11-28T10:10:00Z")
    _, c = marques(db)
    d = c["snapshots"][0]["detail"]
    assert d["raison"] == "espace" and "Pas assez d'espace" in d["message"] and d["next_attempt_at"] == "2026-11-28T10:10:00Z"


def test_en_cours_couvre_les_instantanes_pris_avant_le_debut_de_la_generation(db):
    instantane(db, "avant", "2026-11-28T10:00:00Z")
    instantane(db, "pendant", "2026-11-28T10:31:00Z")
    generation(db, "g1", "en_cours", debut="2026-11-28T10:30:00Z", etape="envoi", essais=1)
    m, c = marques(db)
    assert m == {"avant": "en_cours", "pendant": "non_sauvegarde"}, "un instantané pris PENDANT l'export n'est pas couvert par lui (§67.7)"
    en_cours = c["snapshots"][0]["detail"]
    assert en_cours["step"] == "envoi" and en_cours["generation"] == "g1" and en_cours["started_at"] == "2026-11-28T10:30:00Z"
    assert c["snapshots"][1]["detail"]["raison"] == "suivant"
    assert c["current"]["state"] == "en_cours" and c["current"]["step"] == "envoi"


def test_destination_en_panne_dit_la_cause_et_depuis_quand(db):
    instantane(db, "a")
    db.execute("UPDATE backup_target SET state = 'degradee', state_cause = 'connexion', state_since = '2026-11-28T09:00:00Z'")
    m, c = marques(db)
    assert m["a"] == "destination_en_panne"
    d = c["snapshots"][0]["detail"]
    assert d["cause"] == "connexion" and d["since"] == "2026-11-28T09:00:00Z"


def test_desactivee_ne_pretend_pas_qu_une_sauvegarde_est_planifiee(db):
    instantane(db, "a")
    db.execute("UPDATE backup_target SET state = 'desactivee'")
    m, c = marques(db)
    assert m["a"] == "non_sauvegarde" and c["snapshots"][0]["detail"] == {"raison": "desactivee"}


def test_sans_aucune_demande_l_instantane_le_dit(db):
    instantane(db, "a")
    m, c = marques(db)
    assert m["a"] == "non_sauvegarde" and c["snapshots"][0]["detail"] == {"raison": "non_demande"}
    assert c["current"] is None


# --- la priorité --------------------------------------------------------------------------------------------------------------------


def test_un_instantane_couvert_reste_vert_meme_si_la_destination_tombe_ensuite(db):
    instantane(db, "a")
    generation(db, "g1", "validee", couvre=["a"], validee_le="2026-11-28T11:00:00Z")
    db.execute("UPDATE backup_target SET state = 'degradee', state_cause = 'connexion', state_since = '2026-11-28T12:00:00Z'")
    m, _ = marques(db)
    assert m["a"] == "sauvegarde", "l'archive existe : la panne d'aujourd'hui ne la défait pas"


def test_une_generation_en_cours_l_emporte_sur_la_panne_de_la_destination(db):
    instantane(db, "a", "2026-11-28T10:00:00Z")
    generation(db, "g1", "en_cours", debut="2026-11-28T10:30:00Z", etape="envoi")
    db.execute("UPDATE backup_target SET state = 'degradee', state_cause = 'generations', state_since = '2026-11-28T10:20:00Z'")
    m, _ = marques(db)
    assert m["a"] == "en_cours", "elle envoie : c'est ce qui rétablira la destination"


def test_la_panne_de_la_destination_l_emporte_sur_un_echec_de_generation(db):
    instantane(db, "a")
    generation(db, "g1", "echouee", cause="envoi", message="x", prochaine="2026-11-28T10:15:00Z", essais=3)
    db.execute("UPDATE backup_target SET state = 'degradee', state_cause = 'generations', state_since = '2026-11-28T10:12:00Z'")
    m, c = marques(db)
    assert m["a"] == "destination_en_panne"
    assert c["snapshots"][0]["detail"]["cause"] == "generations"


def test_la_generation_courante_est_la_plus_recente_non_validee_apres_la_derniere_validee(db):
    instantane(db, "a")
    generation(db, "g0", "echouee", cause="envoi", message="vieux", prochaine="2026-11-28T08:00:00Z")
    generation(db, "g1", "validee", couvre=["a"], validee_le="2026-11-28T09:00:00Z")
    _, c = marques(db)
    assert c["current"] is None, "un échec plus ancien que la dernière validée n'est plus le travail du Spark"
    instantane(db, "b", "2026-11-28T12:00:00Z")
    generation(db, "g2", "planifiee", prochaine="2026-11-28T12:10:00Z")
    _, c = marques(db)
    assert c["current"]["id"] == "g2" and c["current"]["state"] == "planifiee"


def test_un_spark_sans_instantane_a_une_liste_vide_et_jamais_sauvegarde(db):
    c = gen.couverture(db, "S1")
    assert c["snapshots"] == [] and c["status"] == "jamais" and c["current"] is None


def test_les_horodatages_de_formes_differentes_se_comparent_a_la_seconde(db):
    """Les instantanés s'écrivent `…+00:00`, les générations `…Z` : la borne de « en cours » compare la seconde, pas la chaîne entière."""
    instantane(db, "avant", "2026-11-28T10:30:00+00:00")           # même seconde que le début : couvert (la suite rattrape le cas limite)
    instantane(db, "apres", "2026-11-28T10:30:01+00:00")
    generation(db, "g1", "en_cours", debut="2026-11-28T10:30:00Z", etape="export")
    m, _ = marques(db)
    assert m == {"avant": "en_cours", "apres": "non_sauvegarde"}


# --- l'ordre des générations : celui de la demande, jamais celui d'un suffixe aléatoire -----------------------------------------------


def test_deux_generations_de_la_meme_seconde_se_departagent_par_l_ordre_de_la_demande_pas_par_leur_suffixe(db):
    """Les identifiants se trient par le temps, à la seconde : deux générations de la même seconde ne se départagent que par un suffixe
    ALÉATOIRE. Les ordonner par identifiant désignait au hasard « la dernière » — vu en produisant le seed (une génération planifiée
    jugée antérieure à la validée de la même seconde, donc « aucune demande »)."""
    instantane(db, "a", "2026-11-28T10:00:00Z")
    instantane(db, "b", "2026-11-28T10:00:05Z")
    generation(db, "g20261128T100000Z-zzzzzz", "validee", couvre=["a"], validee_le="2026-11-28T10:00:03Z", octets=1)
    generation(db, "g20261128T100000Z-aaaaaa", "planifiee", prochaine="2026-11-28T10:10:00Z")
    m, c = marques(db)
    assert c["last_generation"] == "g20261128T100000Z-zzzzzz"
    assert c["current"] is not None and c["current"]["id"] == "g20261128T100000Z-aaaaaa", "la planifiée est POSTÉRIEURE : elle a été demandée après"
    assert m == {"a": "sauvegarde", "b": "non_sauvegarde"} and c["snapshots"][1]["detail"]["raison"] == "planifie"


def test_la_derniere_validee_est_la_derniere_demandee_meme_quand_les_suffixes_disent_l_inverse(db):
    instantane(db, "a", "2026-11-28T10:00:00Z")
    instantane(db, "b", "2026-11-28T10:00:01Z")
    generation(db, "g20261128T100000Z-zzzzzz", "validee", couvre=["a"], validee_le="2026-11-28T10:00:03Z")
    generation(db, "g20261128T100000Z-aaaaaa", "validee", couvre=["a", "b"], validee_le="2026-11-28T10:00:04Z")
    m, c = marques(db)
    assert c["last_generation"] == "g20261128T100000Z-aaaaaa", "la seconde demandée est la dernière"
    assert m == {"a": "sauvegarde", "b": "sauvegarde"} and c["status"] == "a_jour"
