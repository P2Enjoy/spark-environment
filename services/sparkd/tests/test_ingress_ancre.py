"""@verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.2 (l'ancre portée par la route, ses bornes),
§82.7 (rattacher, changer, retirer — sans toucher à `applied_at`), §82.8 (une ancre est servie : §38.8.2 et
§38.8.3 révisés), §82.9 (la fiche, la récupération, le briefing), §82.12 (la surface d'API) · docs/SCHEMA.md §6
(`dns_anchor`, migration 034)

Une ancre n'est pas une route : Caddy ne la sert pas, et elle n'est jamais une origine du service. Elle est un
attribut de la route, unique, et le rapprochement du §38.8.4 la tient pour servie — sans quoi l'inventaire offrirait
de supprimer l'enregistrement qui fait marcher le domaine du client.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import briefing, ingress, migrations
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect

GIO = 1024**3
ANCRE = "app.client.ancres.exemple.tech"


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "a.db")
    migrations.upgrade(connection)
    for ident, nom, adresse in (("S1", "client", "10.77.0.16"), ("S2", "autre", "10.77.0.17")):
        connection.execute(
            "INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,"
            "memory_reservation_bytes,network_reservation_bps,storage_bytes,"
            "ipv4_address,created_at,updated_at) VALUES (?,?,?,'shared',0.5,?,?,?,?,'x','x')",
            (ident, nom, "images:debian/13", GIO, 10_000_000, GIO, adresse))
    yield connection
    connection.close()


# --- la migration 034 ----------------------------------------------------------------

def test_la_migration_034_pose_la_colonne_et_son_unicite(db):
    colonnes = {r["name"] for r in db.execute("PRAGMA table_info(ingress_route)")}
    assert "dns_anchor" in colonnes
    index = {r["name"]: r["unique"] for r in db.execute("PRAGMA index_list(ingress_route)")}
    assert index.get("idx_ingress_anchor") == 1


def test_la_migration_034_se_defait(tmp_path):
    connection = connect(tmp_path / "d.db")
    migrations.upgrade(connection)
    # Les migrations postérieures se défont d'abord : c'est la 034 que l'on éprouve.
    while max(migrations.applied(connection)) > 34:
        migrations.downgrade(connection)
    assert migrations.downgrade(connection) == [34]
    colonnes = {r["name"] for r in connection.execute("PRAGMA table_info(ingress_route)")}
    assert "dns_anchor" not in colonnes
    connection.close()


# --- déclarer avec une ancre ---------------------------------------------------------

def test_une_route_porte_son_ancre_normalisee(db):
    r = ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor="  App.Client.Ancres.Exemple.TECH. ")
    assert r["dns_anchor"] == ANCRE


def test_sans_ancre_la_colonne_reste_vide(db):
    assert ingress.declare(db, "S1", "app.client.com", 3000)["dns_anchor"] is None


@pytest.mark.parametrize("ancre, motif", [
    ("*.ancres.exemple.tech", "joker"),
    ("pas un nom", "invalide"),
    ("app.client.com", "sa propre route"),
])
def test_les_bornes_de_l_ancre_sont_refusees_en_les_nommant(db, ancre, motif):
    with pytest.raises(ingress.IngressError, match=motif):
        ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ancre)
    assert not db.execute("SELECT 1 FROM ingress_route").fetchone(), "rien n'est écrit"


def test_une_route_joker_ne_recoit_pas_d_ancre(db):
    with pytest.raises(ingress.IngressError, match="joker"):
        ingress.declare(db, "S1", "*.client.com", 3000, dns_anchor=ANCRE)


def test_une_ancre_ne_sert_qu_une_route(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    with pytest.raises(ingress.IngressError, match="déjà l'ancre de « app.client.com »"):
        ingress.declare(db, "S2", "www.client.com", 3000, dns_anchor=ANCRE)


def test_une_ancre_n_est_le_domaine_d_aucune_route_et_le_refus_nomme_la_route(db):
    """§82.10 : c'est le refus que rencontre la conversion de Lumissoly si l'on ne retire pas d'abord la route
    interne. Il dit que le trafic du domaine public n'en dépend pas."""
    ingress.declare(db, "S1", ANCRE, 3000)
    with pytest.raises(ingress.IngressError) as refus:
        ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    assert f"« {ANCRE} » est une route" in str(refus.value)
    assert "n'en dépend pas" in str(refus.value)


def test_un_domaine_qui_est_deja_une_ancre_ne_se_declare_pas_en_route(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    with pytest.raises(ingress.IngressError, match="ancre DNS de « app.client.com »"):
        ingress.declare(db, "S2", ANCRE, 3000)


def test_la_declaration_journalise_l_ancre(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    ligne = db.execute("SELECT payload FROM audit_log WHERE action = 'ingress.declare'").fetchone()
    assert ANCRE in ligne["payload"]


def test_la_configuration_de_caddy_ne_porte_jamais_l_ancre(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    servis = ingress.domaines_servis(ingress.build_config(db))
    assert "app.client.com" in servis and ANCRE not in servis


# --- rattacher, changer, retirer (§82.7) ------------------------------------------------

def test_update_pose_change_et_retire_l_ancre_sans_toucher_applied_at(db):
    ingress.declare(db, "S1", "app.client.com", 3000)
    db.execute("UPDATE ingress_route SET applied_at = '2026-12-19T00:00:00+00:00'")

    r = ingress.update(db, "app.client.com", 3000, True, dns_anchor=ANCRE)
    assert r["dns_anchor"] == ANCRE and r["applied_at"], "Caddy ne porte pas l'ancre : rien à reprendre"

    r = ingress.update(db, "app.client.com", 3000, True, dns_anchor="autre.ancres.exemple.tech")
    assert r["dns_anchor"] == "autre.ancres.exemple.tech" and r["applied_at"]

    r = ingress.update(db, "app.client.com", 3000, True, dns_anchor=None)
    assert r["dns_anchor"] is None and r["applied_at"]


def test_update_sans_ancre_ne_la_change_pas(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    r = ingress.update(db, "app.client.com", 4000, True)
    assert r["dns_anchor"] == ANCRE and r["target_port"] == 4000
    assert r["applied_at"] is None, "le port, lui, se reprend"


def test_update_journalise_l_ancre_avant_et_apres(db):
    ingress.declare(db, "S1", "app.client.com", 3000)
    ingress.update(db, "app.client.com", 3000, True, dns_anchor=ANCRE)
    ligne = db.execute("SELECT message FROM audit_log WHERE action = 'ingress.update'").fetchone()
    assert "ancre aucune" in ligne["message"] and ANCRE in ligne["message"]


def test_update_applique_les_memes_bornes(db):
    ingress.declare(db, "S1", ANCRE, 3000)
    ingress.declare(db, "S1", "app.client.com", 3000)
    with pytest.raises(ingress.IngressError, match="est une route"):
        ingress.update(db, "app.client.com", 3000, True, dns_anchor=ANCRE)


def test_update_ne_se_refuse_pas_sa_propre_ancre(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    assert ingress.update(db, "app.client.com", 3001, True, dns_anchor=ANCRE)["target_port"] == 3001


# --- le rapprochement : une ancre est servie (§82.8) ------------------------------------

def test_match_tient_une_ancre_pour_servie_par_sa_route(db):
    """Rouge sur le code d'avant : l'ancre n'était servie par rien, et l'inventaire offrait de la supprimer."""
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    assert ingress.match(db, [ANCRE, "app.client.com"]) == {
        ANCRE: {"domain": "app.client.com", "spark_name": "client", "via": "ancre"},
        "app.client.com": {"domain": "app.client.com", "spark_name": "client", "via": "route"},
    }


def test_match_l_ancre_passe_avant_un_joker(db):
    ingress.declare(db, "S2", "*.ancres.exemple.tech", 8080)
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor="app.ancres.exemple.tech")
    assert ingress.match(db, ["APP.ancres.exemple.tech."])["APP.ancres.exemple.tech."]["via"] == "ancre"


def test_match_l_ancre_d_une_route_desactivee_n_est_pas_servie(db):
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    db.execute("UPDATE ingress_route SET enabled = 0")
    assert ingress.match(db, [ANCRE]) == {ANCRE: None}


# --- l'API --------------------------------------------------------------------------------

def _client(tmp_path):
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "api.db"),
                                         "SPARKD_DRIVER": "fake"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    assert client.post("/v1/sparks", json={
        "name": "client", "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    assert client.post("/v1/sparks/client/apply").status_code == 200
    return client


def test_API_declarer_et_relire_l_ancre(tmp_path):
    client = _client(tmp_path)
    pose = client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com",
                                            "port": 3000, "dns_anchor": ANCRE})
    assert pose.status_code == 201 and pose.json()["dns_anchor"] == ANCRE
    route = next(r for r in client.get("/v1/ingress").json()["routes"] if r["domain"] == "app.client.com")
    assert route["dns_anchor"] == ANCRE


def test_API_une_ancre_refusee_est_un_409_nomme(tmp_path):
    client = _client(tmp_path)
    refus = client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com",
                                             "port": 3000, "dns_anchor": "*.x.exemple.tech"})
    assert refus.status_code == 409
    assert refus.json()["detail"]["error"] == "route_refused"
    assert "joker" in refus.json()["detail"]["message"]


def test_API_patch_pose_retire_et_ignore_l_ancre_absente(tmp_path):
    client = _client(tmp_path)
    client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com", "port": 3000})
    pose = client.patch("/v1/ingress/app.client.com", json={"port": 3000, "tls": True, "dns_anchor": ANCRE})
    assert pose.status_code == 200 and pose.json()["dns_anchor"] == ANCRE
    garde = client.patch("/v1/ingress/app.client.com", json={"port": 3001, "tls": True})
    assert garde.json()["dns_anchor"] == ANCRE
    retire = client.patch("/v1/ingress/app.client.com", json={"port": 3001, "tls": True, "dns_anchor": None})
    assert retire.json()["dns_anchor"] is None


def test_API_match_rend_via(tmp_path):
    client = _client(tmp_path)
    client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com",
                                     "port": 3000, "dns_anchor": ANCRE})
    corps = client.post("/v1/ingress/match", json={"domains": [ANCRE]}).json()
    assert corps["matches"][ANCRE]["via"] == "ancre"


# --- la fiche, la récupération, le briefing (§82.9) ---------------------------------------

def test_la_fiche_porte_l_ancre_avec_la_route(db):
    from sparkd import sauvegarde_fiche
    ingress.declare(db, "S1", "app.client.com", 3000, dns_anchor=ANCRE)
    fiche = sauvegarde_fiche.construire(db, "client", bytes(32))
    assert fiche["routes"][0]["dns_anchor"] == ANCRE


def test_le_briefing_definit_l_ancre_et_ne_la_cite_jamais(tmp_path):
    client = _client(tmp_path)
    client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com",
                                     "port": 3000, "dns_anchor": ANCRE})
    texte = client.get("/v1/sparks/client/briefing").json()["markdown"]
    assert "https://app.client.com" in texte
    assert "ancre DNS" in texte and "n'est pas une adresse du service" in texte
    assert ANCRE not in texte, "une ancre n'est jamais une origine"


def test_le_briefing_ne_cite_pas_l_ancre_dans_le_dossier_ni_les_notes(tmp_path):
    client = _client(tmp_path)
    client.post("/v1/ingress", json={"spark": "client", "domain": "app.client.com",
                                     "port": 3000, "dns_anchor": ANCRE})
    for chemin in ("/v1/sparks/client/dossier", "/v1/sparks/client/notes"):
        reponse = client.get(chemin)
        if reponse.status_code == 200:
            assert ANCRE not in reponse.text, chemin
    assert briefing  # le module de définition est bien celui qu'on éprouve


def _fiche_avec(route: dict) -> dict:
    return {"routes": [route], "ports": [], "private_networks": []}


def test_la_recuperation_retablit_l_ancre_avec_la_route(db):
    from sparkd import sauvegarde_recuperation as r
    spark = dict(db.execute("SELECT * FROM spark WHERE id = 'S1'").fetchone())
    lignes = r._rattacher_l_exterieur(db, None, ingress.FakeCaddy(), (), spark, _fiche_avec(
        {"domain": "app.client.com", "target_port": 3000, "tls": 1, "enabled": 1, "dns_anchor": ANCRE}), None)
    assert next(l for l in lignes if l["code"] == "F12")["etat"] == "ok"
    assert ingress.by_domain(db, "app.client.com")["dns_anchor"] == ANCRE


def test_la_recuperation_nomme_une_ancre_prise_et_retablit_la_route_sans_elle(db):
    from sparkd import sauvegarde_recuperation as r
    ingress.declare(db, "S2", "www.autre.com", 8080, dns_anchor=ANCRE)
    fiche = _fiche_avec({"domain": "app.client.com", "target_port": 3000, "tls": 1, "enabled": 1, "dns_anchor": ANCRE})
    controle = r._conflits(db, fiche, ())
    assert any("ancre DNS" in c and "www.autre.com" in c and "sans ancre" in c for c in controle["routes"]), controle
    spark = dict(db.execute("SELECT * FROM spark WHERE id = 'S1'").fetchone())
    lignes = r._rattacher_l_exterieur(db, None, ingress.FakeCaddy(), (), spark, fiche, None)
    f12 = next(l for l in lignes if l["code"] == "F12")
    assert f12["etat"] == "avertissement" and "sans son ancre DNS" in f12["message"] and "1 route(s)" in f12["message"]
    assert ingress.by_domain(db, "app.client.com")["dns_anchor"] is None
    assert ingress.by_domain(db, "www.autre.com")["dns_anchor"] == ANCRE, "l'autre route n'est pas touchée"


def test_une_fiche_d_avant_l_ancre_se_recupere_comme_avant(db):
    from sparkd import sauvegarde_recuperation as r
    spark = dict(db.execute("SELECT * FROM spark WHERE id = 'S1'").fetchone())
    r._rattacher_l_exterieur(db, None, ingress.FakeCaddy(), (), spark, _fiche_avec(
        {"domain": "app.client.com", "target_port": 3000, "tls": 1, "enabled": 1}), None)
    assert ingress.by_domain(db, "app.client.com")["dns_anchor"] is None
