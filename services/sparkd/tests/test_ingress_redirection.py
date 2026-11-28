"""@verifies docs/BACKLOG.md#SPK-113 · docs/DAT.md §18.2 (une route TLS est précédée de sa
           redirection), §18.3 (la mesure du 2026-11-25 et la décision), §18.3 bis (la
           préséance tient à l'ordre d'une seule liste)

Constaté le 2026-09-23 : `http://` d'une route `tls = 1` atteignait l'amont en clair. La
configuration produite pose maintenant, avant chaque route TLS, une route `308` vers
`https://`. Ce que ces preuves tiennent, sans Caddy : la FORME produite. Que Caddy la
suive — renvoi, route en clair, `404`, défi `HTTP-01` — est le banc
`scripts/mesures-spk113.sh`, contre un vrai Caddy 2.6.2.
"""

from __future__ import annotations

import pytest

from sparkd import ingress, migrations
from sparkd.db import connect

GIO = 1024**3


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "r.db")
    migrations.upgrade(connection)
    connection.execute(
        "INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,"
        "memory_reservation_bytes,network_reservation_bps,storage_bytes,"
        "ipv4_address,created_at,updated_at) VALUES ('S1','crm','images:debian/13',"
        "'shared',0.5,?,?,?,'10.77.0.16','x','x')", (GIO, 10_000_000, GIO))
    yield connection
    connection.close()


def routes(db):
    return ingress.build_config(db)["apps"]["http"]["servers"]["spark"]["routes"]


def decrire(route):
    """Une ligne lisible par route nommée : `R:<hôte>` redirection, `P:<hôte>` proxy."""
    hote = route["match"][0]["host"][0]
    return ("R:" if ingress.est_redirection(route) else "P:") + hote


def nommees(db):
    return [decrire(r) for r in routes(db) if "match" in r]


def test_une_route_tls_est_precedee_de_sa_redirection_308(db):
    ingress.declare(db, "S1", "crm.example.com", 8080)
    redirection, proxy = [r for r in routes(db) if "match" in r]
    assert redirection["match"] == [{"host": ["crm.example.com"], "protocol": "http"}]
    action = redirection["handle"][0]
    assert action["handler"] == "static_response" and action["status_code"] == 308
    assert action["headers"]["Location"] == ["https://{http.request.host}{http.request.uri}"]
    assert proxy["handle"][0]["handler"] == "reverse_proxy"
    assert proxy["match"] == [{"host": ["crm.example.com"]}], "la route de proxy ne change pas"


def test_une_route_en_clair_n_a_pas_de_redirection(db):
    ingress.declare(db, "S1", "interne.example.com", 8080, tls=False)
    assert nommees(db) == ["P:interne.example.com"]


def test_une_route_desactivee_ou_sans_adresse_n_a_pas_de_redirection(db):
    r = ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("UPDATE ingress_route SET enabled = 0 WHERE id = ?", (r["id"],))
    assert nommees(db) == []
    db.execute("UPDATE ingress_route SET enabled = 1 WHERE id = ?", (r["id"],))
    db.execute("UPDATE spark SET ipv4_address = NULL WHERE id = 'S1'")
    assert nommees(db) == []


def test_la_redirection_precede_sa_route_et_garde_la_preseance_du_plus_specifique(db):
    """Un joker TLS ne redirige pas un domaine plus précis servi en clair, et un domaine précis
    TLS est redirigé avant le joker (§18.3 bis : Caddy retient la PREMIÈRE route qui correspond)."""
    ingress.declare(db, "S1", "*.example.com", 8080)
    ingress.declare(db, "S1", "interne.example.com", 8080, tls=False)
    ingress.declare(db, "S1", "api.example.com", 8080)
    ordre = nommees(db)
    # Chaque redirection est IMMÉDIATEMENT suivie de la route de son domaine.
    for i, ligne in enumerate(ordre):
        if ligne.startswith("R:"):
            assert ordre[i + 1] == "P:" + ligne[2:], ordre
    assert "R:interne.example.com" not in ordre, "une route en clair n'est pas redirigée"
    # Le joker vient APRÈS les deux domaines précis : sinon il les masquerait.
    joker = ordre.index("R:*.example.com")
    assert ordre.index("P:api.example.com") < joker and ordre.index("P:interne.example.com") < joker
    assert ordre[joker + 1] == "P:*.example.com" and len(ordre) == 5


def test_la_route_commune_vient_avant_et_le_refus_apres(db):
    ingress.declare(db, "S1", "crm.example.com", 8080)
    r = routes(db)
    assert "match" not in r[0] and r[0]["handle"][0]["handler"] == "headers"
    assert "match" not in r[-1] and r[-1]["handle"][0]["status_code"] == 404


def test_une_redirection_n_est_pas_un_site_servi(db):
    """`reconcile` annonce « N route(s) appliquée(s) » : une redirection ne compte pas."""
    ingress.declare(db, "S1", "crm.example.com", 8080)
    ingress.declare(db, "S1", "devis.example.com", 8080, tls=False)
    assert ingress._nb_servies(ingress.build_config(db)) == 2


def test_le_comportement_calcule_dit_que_http_est_renvoye_vers_https(db):
    """« Calculé, jamais écrit en dur » : l'agent lit ce que la configuration fait."""
    assert ingress.comportement(db)["http_redirects_to_https"] is False, "rien n'est servi"
    ingress.declare(db, "S1", "interne.example.com", 8080, tls=False)
    assert ingress.comportement(db)["http_redirects_to_https"] is False, "aucune route TLS"
    ingress.declare(db, "S1", "crm.example.com", 8080)
    comportement = ingress.comportement(db)
    assert comportement["http_redirects_to_https"] is True
    assert comportement["handlers"] == ["headers", "reverse_proxy"], (
        "la redirection n'ajoute pas un handler à ce que le briefing dit de l'ingress")


def test_est_redirection_ne_prend_ni_un_proxy_ni_le_refus_pour_une_redirection(db):
    ingress.declare(db, "S1", "crm.example.com", 8080)
    for route in routes(db):
        if "match" in route and not route["match"][0].get("protocol"):
            assert not ingress.est_redirection(route)
    assert not ingress.est_redirection(ingress.ROUTE_REFUS)
