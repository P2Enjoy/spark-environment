"""@verifies docs/BACKLOG.md#SPK-12 · docs/DAT.md §9, §18 · docs/SCHEMA.md §6
@verifies docs/BACKLOG.md#SPK-113 · docs/DAT.md §18.2 (les redirections ne sont pas des sites servis)
@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §18.2, §18.6, §44.2 quater

La DoD nomme trois choses : application a chaud, reconstruction COMPLETE depuis
le registre, et conflit de domaine refuse PAR LA BASE. Les trois sont ici.
"""

from __future__ import annotations

import pytest

from sparkd import ingress, migrations
from sparkd.db import connect

GIO = 1024**3


@pytest.fixture
def db(tmp_path):
    connection = connect(tmp_path / "i.db")
    migrations.upgrade(connection)
    yield connection
    connection.close()


def poser_spark(db, ident, nom, adresse="10.77.0.16"):
    db.execute(
        "INSERT INTO spark (id,name,image,cpu_mode,cpu_reservation,"
        "memory_reservation_bytes,network_reservation_bps,storage_bytes,"
        "ipv4_address,created_at,updated_at) VALUES (?,?,?,'shared',0.5,?,?,?,?,'x','x')",
        (ident, nom, "images:debian/13", GIO, 10_000_000, GIO, adresse))


# --- declaration ------------------------------------------------------------

def test_declaration(db):
    poser_spark(db, "S1", "crm")
    r = ingress.declare(db, "S1", "crm.example.com", 8080)
    assert r["domain"] == "crm.example.com" and r["target_port"] == 8080
    assert r["tls"] == 1 and r["enabled"] == 1
    assert r["applied_at"] is None      # rien n'est applique a la declaration


def test_le_domaine_est_normalise(db):
    poser_spark(db, "S1", "crm")
    assert ingress.declare(db, "S1", "  CRM.Example.COM ", 8080)["domain"] == "crm.example.com"


@pytest.mark.parametrize("domaine", ["", "pas-un-domaine", "http://x.com", "x", ".com", "a b.com"])
def test_domaine_invalide_refuse(db, domaine):
    poser_spark(db, "S1", "crm")
    with pytest.raises(ingress.IngressError, match="invalide"):
        ingress.declare(db, "S1", domaine, 8080)


def test_joker_accepte(db):
    poser_spark(db, "S1", "crm")
    assert ingress.declare(db, "S1", "*.crm.example.com", 8080)["domain"].startswith("*.")


@pytest.mark.parametrize("port", [0, 70000, -1])
def test_port_hors_bornes_refuse(db, port):
    poser_spark(db, "S1", "crm")
    with pytest.raises(ingress.IngressError, match="hors bornes"):
        ingress.declare(db, "S1", "crm.example.com", port)


# --- conflit de domaine : la DoD l'exige PAR LA BASE ------------------------

def test_conflit_de_domaine_refuse(db):
    poser_spark(db, "S1", "crm")
    poser_spark(db, "S2", "boutique", "10.77.0.17")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    with pytest.raises(ingress.IngressError, match="déjà routé vers le Spark « crm »"):
        ingress.declare(db, "S2", "crm.example.com", 9090)


def test_l_unicite_est_portee_par_la_base_pas_par_le_code(db):
    """docs/DAT.md §18.4 — un controle applicatif ne protege pas de deux
    requetes simultanees."""
    import sqlite3
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO ingress_route (id,domain,spark_id,target_port)"
                   " VALUES ('x','crm.example.com','S1',9090)")


def test_le_domaine_libere_est_reutilisable(db):
    poser_spark(db, "S1", "crm")
    poser_spark(db, "S2", "boutique", "10.77.0.17")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    ingress.retirer(db, ingress.FakeCaddy(), "crm.example.com")
    assert ingress.declare(db, "S2", "crm.example.com", 9090)["target_port"] == 9090


# --- construction de la configuration ---------------------------------------

def _servies(config: dict) -> list[dict]:
    """Les routes qui SERVENT un domaine — ni la commune, ni le refus (§18.2)."""
    return [r for r in config["apps"]["http"]["servers"]["spark"]["routes"]
            if "match" in r and not ingress.est_redirection(r)]


def test_config_vide_ne_sert_que_le_refus(db):
    config = ingress.build_config(db)
    serveur = config["apps"]["http"]["servers"]["spark"]
    assert serveur["listen"] == [":80", ":443"]
    assert _servies(config) == []
    assert serveur["routes"][-1]["handle"][0]["status_code"] == 404


def test_un_domaine_non_route_est_refuse_pas_accepte(db):
    """Mesure : sans route terminale, Caddy rend 200 et un corps vide pour TOUT
    domaine. L'hote repondrait pour des noms qu'il ne sert pas, et une erreur de
    pointage DNS resterait invisible."""
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    routes = ingress.build_config(db)["apps"]["http"]["servers"]["spark"]["routes"]
    terminale = routes[-1]
    assert "match" not in terminale            # elle attrape tout le reste
    assert terminale["handle"][0]["status_code"] == 404
    # Et elle vient APRES les routes nommees, sans quoi elle les masquerait.
    nommee = next(r for r in routes if "match" in r)
    assert nommee["match"][0]["host"] == ["crm.example.com"]
    assert routes.index(nommee) < len(routes) - 1


def test_l_amont_vient_du_registre(db):
    """docs/DAT.md §18.2 — jamais d'une decouverte par Docker."""
    poser_spark(db, "S1", "crm", "10.77.0.42")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    route = _servies(ingress.build_config(db))[0]
    assert route["match"][0]["host"] == ["crm.example.com"]
    assert route["handle"][0]["upstreams"][0]["dial"] == "10.77.0.42:8080"


def test_une_route_sur_un_spark_sans_adresse_n_est_pas_servie(db):
    """On declare avant de creer ; rien ne peut la servir encore."""
    poser_spark(db, "S1", "pas-encore", adresse=None)
    ingress.declare(db, "S1", "crm.example.com", 8080)
    assert _servies(ingress.build_config(db)) == []   # seules la commune et la terminale


def test_une_route_desactivee_n_est_pas_servie(db):
    poser_spark(db, "S1", "crm")
    r = ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("UPDATE ingress_route SET enabled = 0 WHERE id = ?", (r["id"],))
    assert _servies(ingress.build_config(db)) == []


def test_une_route_en_clair_est_soustraite_au_tls_automatique(db):
    """Sinon Caddy tenterait d'emettre un certificat que personne n'a demande."""
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "interne.example.com", 8080, tls=False)
    serveur = ingress.build_config(db)["apps"]["http"]["servers"]["spark"]
    assert serveur["automatic_https"]["skip"] == ["interne.example.com"]


def test_pas_de_skip_quand_tout_est_en_tls(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    assert "automatic_https" not in ingress.build_config(db)["apps"]["http"]["servers"]["spark"]


# --- reconciliation : le mecanisme NORMAL -----------------------------------

def test_la_reconciliation_applique_et_date(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    faux = ingress.FakeCaddy()
    resultat = ingress.reconcile(db, faux)
    # Le compte annonce les routes SERVIES, la terminale n'en est pas une.
    assert resultat["routes"] == 1
    assert faux.config == resultat["config"]
    assert ingress.by_domain(db, "crm.example.com")["applied_at"] is not None


def test_la_configuration_est_REGENEREE_pas_rapiecee(db):
    """Le coeur du §18.1 : une route retiree disparait de la configuration."""
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "a.example.com", 8080)
    ingress.declare(db, "S1", "b.example.com", 9090)
    faux = ingress.FakeCaddy()
    ingress.reconcile(db, faux)
    # 2 servies, chacune précédée de sa redirection (SPK-113, TLS par défaut), plus la
    # commune (SPK-128) et la terminale.
    assert len(faux.config["apps"]["http"]["servers"]["spark"]["routes"]) == 6
    assert len(_servies(faux.config)) == 2

    ingress.retirer(db, ingress.FakeCaddy(), "a.example.com")
    ingress.reconcile(db, faux)
    hotes = [r["match"][0]["host"][0]
             for r in faux.config["apps"]["http"]["servers"]["spark"]["routes"] if "match" in r]
    assert hotes == ["b.example.com", "b.example.com"], "sa redirection, puis son proxy"
    assert "a.example.com" not in str(faux.config), "la route retirée a disparu, redirection comprise"


def test_caddy_injoignable_est_signale_pas_masque(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    with pytest.raises(ingress.IngressError):
        ingress.reconcile(db, ingress.FakeCaddy(fail=True))
    # La route n'est PAS marquee appliquee : la derive reste visible (§18.5).
    assert ingress.by_domain(db, "crm.example.com")["applied_at"] is None
    ligne = db.execute(
        "SELECT * FROM audit_log WHERE action='ingress.reconcile'"
    ).fetchone()
    assert ligne["result"] == "error"


def test_la_suppression_d_un_spark_emporte_ses_routes(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("DELETE FROM spark WHERE id='S1'")
    assert ingress.listing(db) == []


# --- SPK-48 · le joker et la préséance (docs/DAT.md §18.3 bis) ---------------


def test_les_trois_bornes_du_joker_sont_refusees_en_les_nommant(db):
    """@verifies docs/BACKLOG.md#SPK-48 · docs/DAT.md §18.3 bis

    Un joker ne vaut qu'en tête et sur UN seul niveau. Le refus NOMME la borne :
    « invalide » seul laisserait chercher entre une faute de frappe et une règle
    du produit.
    """
    poser_spark(db, "01J0", "demo")
    for mauvais in ("*.*.monapi.fr", "api.*.monapi.fr", "*.fr", "*"):
        with pytest.raises(ingress.IngressError) as leve:
            ingress.declare(db, "01J0", mauvais, 8080)
        assert "joker" in str(leve.value), mauvais


def test_un_joker_de_premier_niveau_est_accepte(db):
    poser_spark(db, "01J0", "demo")
    route = ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    assert route["domain"] == "*.monapi.fr"


def test_un_joker_ne_couvre_QU_UN_niveau(db):
    """C'est la règle du DNS et celle de Caddy. En adopter une autre ferait
    diverger ce que le produit affiche de ce que le trafic fait réellement."""
    assert ingress.covers("*.monapi.fr", "api.monapi.fr")
    assert not ingress.covers("*.monapi.fr", "a.b.monapi.fr")
    assert not ingress.covers("*.monapi.fr", "monapi.fr")
    assert not ingress.covers("*.monapi.fr", "api.autre.fr")
    assert ingress.covers("api.monapi.fr", "api.monapi.fr")


def test_le_plus_SPECIFIQUE_passe_avant_dans_la_configuration(db):
    """LE cœur de l'unité, et il ne se voit pas à l'écran.

    Caddy retient la PREMIÈRE route qui correspond. Le listing triait par ordre
    alphabétique, où « * » précède les lettres : « *.monapi.fr » passait donc
    avant « api.monapi.fr » et le joker gagnait, à l'inverse exact de la règle.
    """
    poser_spark(db, "01J0", "general", "10.77.0.10")
    poser_spark(db, "01J1", "dedie", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    ingress.declare(db, "01J1", "api.monapi.fr", 9090)

    config = ingress.build_config(db)
    hotes = [r["match"][0]["host"][0]
             for r in config["apps"]["http"]["servers"]["spark"]["routes"]
             if "match" in r]
    assert hotes.index("api.monapi.fr") < hotes.index("*.monapi.fr"), (
        "le nom exact doit être rencontré AVANT le joker")

    # Et l'amont du nom exact est bien celui du Spark dédié.
    exacte = next(r for r in config["apps"]["http"]["servers"]["spark"]["routes"]
                  if "match" in r and not ingress.est_redirection(r)
                  and r["match"][0]["host"] == ["api.monapi.fr"])
    assert exacte["handle"][0]["upstreams"] == [{"dial": "10.77.0.11:9090"}]


def test_entre_deux_jokers_le_plus_long_passe_avant(db):
    poser_spark(db, "01J0", "large", "10.77.0.10")
    poser_spark(db, "01J1", "etroit", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    ingress.declare(db, "01J1", "*.eu.monapi.fr", 9090)
    hotes = [r["match"][0]["host"][0]
             for r in ingress.build_config(db)["apps"]["http"]["servers"]["spark"]["routes"]
             if "match" in r]
    assert hotes.index("*.eu.monapi.fr") < hotes.index("*.monapi.fr")


def test_declarer_un_nom_exact_NOMME_le_spark_dont_il_prend_le_pas(db):
    """§18.3 bis : la déclaration réussit, mais le silence produirait une panne
    cherchée pendant des heures du mauvais côté."""
    poser_spark(db, "01J0", "general", "10.77.0.10")
    poser_spark(db, "01J1", "dedie", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)

    route = ingress.declare(db, "01J1", "admin.monapi.fr", 9090)
    assert route["supersedes"] == {"domain": "*.monapi.fr", "spark_name": "general"}


def test_prendre_le_pas_sur_SON_PROPRE_joker_ne_se_signale_pas(db):
    """Ce n'est pas un détournement : c'est le même exploitant qui affine sa
    propre route. Le signaler serait du bruit."""
    poser_spark(db, "01J0", "general", "10.77.0.10")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    route = ingress.declare(db, "01J0", "admin.monapi.fr", 9090)
    assert "supersedes" not in route


def test_un_nom_qu_aucun_joker_ne_couvre_ne_signale_rien(db):
    poser_spark(db, "01J0", "general", "10.77.0.10")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    poser_spark(db, "01J1", "autre", "10.77.0.11")
    assert "supersedes" not in ingress.declare(db, "01J1", "admin.autre.fr", 9090)


def test_deux_routes_de_MEME_texte_se_refusent_toujours(db):
    """§18.3 bis : ce que l'unicité devient — elle ne change PAS. Un joker et un
    nom exact ne sont pas le même nom, mais deux textes identiques le sont."""
    poser_spark(db, "01J0", "a", "10.77.0.10")
    poser_spark(db, "01J1", "b", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    with pytest.raises(ingress.IngressError) as leve:
        ingress.declare(db, "01J1", "*.monapi.fr", 9090)
    assert "déjà routé" in str(leve.value)


def test_un_joker_porte_les_noms_qui_lui_sont_SOUSTRAITS(db):
    """@verifies docs/BACKLOG.md#SPK-48 · docs/DAT.md §18.3 bis (la vue depuis
    le joker)

    Sans cette liste, un exploitant qui constate qu'un sous-domaine ne répond pas
    comme les autres cherche dans la configuration du Spark porteur du joker, où
    il n'y a rien à trouver.
    """
    poser_spark(db, "01J0", "general", "10.77.0.10")
    poser_spark(db, "01J1", "dedie", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    ingress.declare(db, "01J1", "api.monapi.fr", 9090)

    joker = next(r for r in ingress.listing(db) if r["domain"] == "*.monapi.fr")
    assert joker["superseded_by"] == [
        {"domain": "api.monapi.fr", "spark_name": "dedie"}]

    # Une route exacte, elle, ne porte pas cette liste : elle n'est surchargée
    # par rien, et lui donner une liste vide laisserait croire le contraire.
    exacte = next(r for r in ingress.listing(db) if r["domain"] == "api.monapi.fr")
    assert "superseded_by" not in exacte


def test_un_joker_sans_surcharge_porte_une_liste_VIDE(db):
    """Vide, et non absente : l'écran doit pouvoir distinguer « rien ne le
    surcharge » de « ce n'est pas un joker »."""
    poser_spark(db, "01J0", "general", "10.77.0.10")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    joker = next(r for r in ingress.listing(db) if r["domain"] == "*.monapi.fr")
    assert joker["superseded_by"] == []


def test_les_noms_exacts_du_MEME_spark_ne_comptent_pas_comme_surcharge(db):
    poser_spark(db, "01J0", "general", "10.77.0.10")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    ingress.declare(db, "01J0", "admin.monapi.fr", 9090)
    joker = next(r for r in ingress.listing(db) if r["domain"] == "*.monapi.fr")
    assert joker["superseded_by"] == []


def test_une_route_DESACTIVEE_ne_surcharge_rien(db):
    poser_spark(db, "01J0", "general", "10.77.0.10")
    poser_spark(db, "01J1", "dedie", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    route = ingress.declare(db, "01J1", "api.monapi.fr", 9090)
    db.execute("UPDATE ingress_route SET enabled = 0 WHERE id = ?", (route["id"],))
    joker = next(r for r in ingress.listing(db) if r["domain"] == "*.monapi.fr")
    assert joker["superseded_by"] == []


def test_un_joker_plus_LONG_surcharge_aussi_le_plus_court(db):
    """`*.eu.monapi.fr` prend le pas sur `*.monapi.fr` — mais la liste des noms
    soustraits ne recense que les noms EXACTS, pas les autres jokers : un joker
    ne nomme aucun hôte en particulier, et l'y faire figurer laisserait croire
    qu'un nom précis part ailleurs."""
    poser_spark(db, "01J0", "large", "10.77.0.10")
    poser_spark(db, "01J1", "etroit", "10.77.0.11")
    ingress.declare(db, "01J0", "*.monapi.fr", 8080)
    ingress.declare(db, "01J1", "*.eu.monapi.fr", 9090)
    joker = next(r for r in ingress.listing(db) if r["domain"] == "*.monapi.fr")
    assert joker["superseded_by"] == []


# --- SPK-77 · LE RAPPROCHEMENT D'UN NOM DNS (docs/DAT.md §38.8.4) ------------
#
# La console releve dans le DNS les noms qui pointent vers la Forge et demande
# ICI lesquels sont servis. Une seconde implementation en JavaScript divergerait
# de `covers` a la premiere correction, et le desaccord se solderait par une
# suppression fausse.

def test_match_rend_la_route_qui_sert_le_nom(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    vu = ingress.match(db, ["crm.example.com"])
    assert vu["crm.example.com"]["spark_name"] == "crm"
    assert vu["crm.example.com"]["domain"] == "crm.example.com"


def test_match_rend_None_pour_un_nom_que_RIEN_ne_sert(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    assert ingress.match(db, ["ancien.example.com"]) == {"ancien.example.com": None}


def test_match_applique_la_preseance_du_plus_SPECIFIQUE(db):
    # §18.3 bis : Caddy retient la premiere route dont le filtre correspond, et
    # un nom exact passe avant tout joker. Rendre le joker ici nommerait le
    # mauvais Spark dans l'inventaire.
    poser_spark(db, "S1", "vitrine")
    poser_spark(db, "S2", "api", adresse="10.77.0.17")
    ingress.declare(db, "S1", "*.example.com", 8080)
    ingress.declare(db, "S2", "api.example.com", 8080)
    vu = ingress.match(db, ["api.example.com", "autre.example.com"])
    assert vu["api.example.com"]["spark_name"] == "api"
    assert vu["autre.example.com"]["spark_name"] == "vitrine"


def test_match_ignore_une_route_DESACTIVEE(db):
    # Caddy ne porte pas une route desactivee : la compter ferait passer pour
    # servi un nom qui rend une erreur — et empecherait de le nettoyer.
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("UPDATE ingress_route SET enabled = 0 WHERE domain = 'crm.example.com'")
    assert ingress.match(db, ["crm.example.com"]) == {"crm.example.com": None}


def test_match_normalise_la_casse_et_le_point_final(db):
    # Le nom vient d'une zone DNS, ou « CRM.Example.com. » designe le meme hote.
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    vu = ingress.match(db, ["CRM.Example.com."])
    assert vu["CRM.Example.com."]["spark_name"] == "crm", (
        "la cle rendue est le nom TEL QU'IL A ETE DEMANDE")


def test_match_un_joker_ne_couvre_qu_UN_niveau(db):
    poser_spark(db, "S1", "vitrine")
    ingress.declare(db, "S1", "*.example.com", 8080)
    assert ingress.match(db, ["a.b.example.com"]) == {"a.b.example.com": None}


# --- SPK-89 · CORRIGER LA CIBLE D'UNE ROUTE (docs/DAT.md §18.3 ter) ---------
#
# Un port n'est pas une identite : ce qui identifie une route est son domaine.
# Corriger un port supposait de retirer puis redeclarer — donc de couper le
# service, et de perdre l'identifiant, la place au journal et la trace de ce que
# la route avait depasse.

def test_update_corrige_le_port_sans_changer_l_identite(db):
    poser_spark(db, "S1", "crm")
    posee = ingress.declare(db, "S1", "crm.example.com", 8080)
    corrigee = ingress.update(db, "crm.example.com", 9000, True)
    assert corrigee["target_port"] == 9000
    assert corrigee["id"] == posee["id"], "la route reste LA MEME route"
    assert corrigee["spark_id"] == "S1"
    assert corrigee["domain"] == "crm.example.com"


def test_update_remet_applied_at_a_ZERO(db):
    # §18.5 : tant que Caddy n'a pas repris la configuration, la route est
    # enregistree mais NON APPLIQUEE, et l'ecran doit pouvoir le dire.
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("UPDATE ingress_route SET applied_at = 'hier'"
               " WHERE domain = 'crm.example.com'")
    assert ingress.update(db, "crm.example.com", 9000, True)["applied_at"] is None


def test_update_SANS_changement_n_ecrit_rien(db):
    # Un journal qui compte des non-evenements se lit moins bien, et remettre
    # `applied_at` a zero ferait croire a un ecart qui n'existe pas.
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    db.execute("UPDATE ingress_route SET applied_at = 'hier'"
               " WHERE domain = 'crm.example.com'")
    avant = db.execute("SELECT COUNT(*) c FROM audit_log").fetchone()["c"]
    inchangee = ingress.update(db, "crm.example.com", 8080, True)
    assert inchangee["applied_at"] == "hier"
    assert db.execute("SELECT COUNT(*) c FROM audit_log").fetchone()["c"] == avant


def test_update_journalise_l_AVANT_et_l_APRES(db):
    # Une entree qui ne dirait que la nouvelle valeur ne permettrait pas de
    # savoir ce qu'on a corrige.
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    ingress.update(db, "crm.example.com", 9000, False)
    ligne = db.execute(
        "SELECT * FROM audit_log WHERE action = 'ingress.update'").fetchone()
    assert ligne is not None
    assert "8080" in ligne["message"] and "9000" in ligne["message"]
    assert "TLS" in ligne["message"], "le TLS change doit se lire aussi"


def test_update_refuse_un_port_hors_bornes(db):
    poser_spark(db, "S1", "crm")
    ingress.declare(db, "S1", "crm.example.com", 8080)
    with pytest.raises(ingress.IngressError, match="hors bornes"):
        ingress.update(db, "crm.example.com", 70000, True)
    assert ingress.by_domain(db, "crm.example.com")["target_port"] == 8080


def test_update_refuse_un_domaine_INCONNU(db):
    with pytest.raises(ingress.IngressError, match="Aucune route"):
        ingress.update(db, "absent.example.com", 9000, True)


# --- SPK-102 · §44.2 quater : ce que l'ingress dit de lui-même ---------------


def test_le_comportement_est_LU_dans_la_configuration_posee(db):
    """« Calculé sur la Forge, jamais écrit en dur » — exigence du responsable.

    @verifies docs/BACKLOG.md#SPK-102 · docs/DAT.md §44.2 quater, §18.2

    Deux descriptions du même proxy divergeraient, et c'est la description — pas
    le proxy — que l'agent lirait. On inspecte donc la configuration construite.

    Les en-têtes transmis sont **mesurés sur la Forge réelle** le 2026-09-14,
    Caddy 2.6.2, en rejouant cette forme de configuration contre un amont qui
    rend ce qu'il reçoit.
    """
    poser_spark(db, "S1", "avec-route")
    ingress.declare(db, "S1", "app.exemple.test", 8080)
    vu = ingress.comportement(db)

    # La route terminale de refus n'est pas une route servie : l'inclure ferait
    # dire au briefing que l'ingress rend des réponses statiques à la pile. La
    # route commune, elle, vaut pour chaque réponse servie (SPK-128).
    assert vu["handlers"] == ["headers", "reverse_proxy"]
    assert vu["preserve_host"] is True
    assert vu["forwarded_headers"] == [
        "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"]
    # SPK-128 : l'en-tête posé, lu dans la route commune — et ce n'est pas un
    # en-tête de sécurité, donc « aucun en-tête de sécurité » reste vrai.
    assert vu["response_headers"] == {"Alt-Svc": "clear"}
    assert vu["security_headers"] == []
    assert vu["stripped_headers"] == ["Alt-Svc"]
    assert vu["protocols"] == ["h1", "h2"]


def test_sans_aucune_route_servie_l_ingress_n_applique_rien(db):
    """Le garde-fou : ne rien servir n'est pas « servir sans en-tête »."""
    vu = ingress.comportement(db)
    assert vu["handlers"] == []
    assert vu["forwarded_headers"] == []
    assert vu["preserve_host"] is False
    assert vu["response_headers"] == {} and vu["stripped_headers"] == []


# --- SPK-128 · §18.6 : l'ingress ne sert pas HTTP/3, et le dit ---------------


def test_l_ingress_declare_ses_protocoles_et_HTTP3_n_y_est_pas(db):
    """@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §18.2, §18.6

    Sans `protocols`, Caddy 2.6.2 active HTTP/3, écoute UDP/443 et l'annonce sur
    chaque réponse — alors que la poignée de main n'aboutit pas, mesuré le
    2026-09-30. Laisser le défaut, c'était annoncer ce qu'on ne sert pas.
    """
    serveur = ingress.build_config(db)["apps"]["http"]["servers"]["spark"]
    assert serveur["protocols"] == ["h1", "h2"]


def test_chaque_reponse_porte_alt_svc_clear_route_servie_comme_refus(db):
    """@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §18.2, §18.6

    La route commune vient EN TÊTE, sans filtre et non terminale : elle vaut
    pour toute requête, puis la première qui correspond sert. `deferred` pose
    l'en-tête au moment d'écrire la réponse. Mesuré sur Caddy 2.6.2 :
    `alt-svc: clear`, seul, sur la route servie comme sur le refus `404`.
    """
    poser_spark(db, "S1", "sso")
    ingress.declare(db, "S1", "oauth.exemple.test", 8443)
    routes = ingress.build_config(db)["apps"]["http"]["servers"]["spark"]["routes"]

    commune = routes[0]
    assert "match" not in commune and not commune.get("terminal")
    assert commune["handle"] == [{
        "handler": "headers",
        "response": {"set": {"Alt-Svc": ["clear"]}, "deferred": True}}]
    # Puis la route servie, puis le refus : la commune ne décide d'aucune
    # préséance, elle ne sert rien.
    assert routes[1]["match"][0]["host"] == ["oauth.exemple.test"]
    assert routes[-1]["handle"][0]["status_code"] == 404
    # Une seule : deux `clear` ne diraient rien de plus.
    assert sum(1 for r in routes for h in r["handle"] if h["handler"] == "headers") == 1


def test_le_clear_suit_les_protocoles_et_disparait_avec_HTTP3(db, monkeypatch):
    """@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §18.6

    Une seule constante porte les deux. Le jour où HTTP/3 serait servi, un
    `clear` resté en place effacerait l'annonce que Caddy vient de faire —
    c'est le défaut inverse, et il ne doit pas pouvoir se produire en oubliant
    une date de retrait.
    """
    monkeypatch.setattr(ingress, "PROTOCOLES", ("h1", "h2", "h3"))
    poser_spark(db, "S1", "sso")
    ingress.declare(db, "S1", "oauth.exemple.test", 8443)
    serveur = ingress.build_config(db)["apps"]["http"]["servers"]["spark"]
    assert serveur["protocols"] == ["h1", "h2", "h3"]
    assert all(h["handler"] != "headers" for r in serveur["routes"] for h in r["handle"])

    vu = ingress.comportement(db)
    assert vu["response_headers"] == {}
    assert "h3" in vu["protocols"]


def test_un_en_tete_de_securite_pose_a_l_ingress_serait_reconnu(db, monkeypatch):
    """@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §44.2 quater

    `Alt-Svc: clear` ne protège rien, et ne doit pas faire taire « aucun en-tête
    de sécurité ». Un HSTS posé à l'ingress, lui, le doit — et c'est la lecture
    de la configuration qui en décide, pas un drapeau tenu à la main.
    """
    monkeypatch.setattr(ingress, "_route_commune", lambda: {"handle": [{
        "handler": "headers", "response": {"set": {
            "Alt-Svc": ["clear"],
            "Strict-Transport-Security": ["max-age=31536000"]}}}]})
    poser_spark(db, "S1", "sso")
    ingress.declare(db, "S1", "oauth.exemple.test", 8443)
    vu = ingress.comportement(db)
    assert vu["security_headers"] == ["Strict-Transport-Security"]
    assert vu["response_headers"] == {
        "Alt-Svc": "clear", "Strict-Transport-Security": "max-age=31536000"}


def test_la_reconciliation_ne_compte_pas_la_route_commune(db):
    """@verifies docs/BACKLOG.md#SPK-128 · docs/DAT.md §18.5, §18.6

    L'exploitant lit « N route(s) appliquée(s) » : la route commune ne sert
    aucun domaine, la compter fausserait ce nombre comme le refus l'aurait fait.
    """
    poser_spark(db, "S1", "sso")
    ingress.declare(db, "S1", "oauth.exemple.test", 8443)
    faux = ingress.FakeCaddy()
    assert ingress.reconcile(db, faux)["routes"] == 1
    assert faux.config["apps"]["http"]["servers"]["spark"]["protocols"] == ["h1", "h2"]
