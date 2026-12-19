"""@verifies docs/BACKLOG.md#SPK-23 · docs/DAT.md §28 (la pile et le seed),
           §28.3 (les mêmes chemins que l'application), §28.5 (ce qu'il
           démontre), §28.6 (rejouable à l'identique) · CLAUDE.md §8 ·
           docs/BACKLOG.md#SPK-133 · docs/DAT.md §43.5.3 (le démarrage hors
           du produit, au journal)

Le seed est un CONTRAT maintenu : il doit démontrer chaque situation que les
écrans traitent. Un seed qui perd une fixture rend un écran inéprouvable sans
que rien ne le signale.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import seed as seed_module
from sparkd.app import create_app
from sparkd.config import load


@pytest.fixture
def config(tmp_path):
    return load({"SPARKD_DB": str(tmp_path / "seed.db"), "SPARKD_DRIVER": "fake"})


@pytest.fixture
def seede(config):
    seed_module.run(config)
    return TestClient(create_app(config))


def test_le_seed_produit_les_cinq_etats_annonces(seede):
    """§28.5 — chaque état que les écrans traitent doit exister quelque part.

    REVISE par SPK-52 : le seed porte desormais « orphelin », un Spark dont
    l'INSTANCE a disparu hors du produit (§14.5). Il n'ajoute aucun ETAT — il est
    `stopped`, comme un Spark ordinaire —, et c'est justement le point : rien ne
    le distingue a l'ecran tant qu'on ne tente pas de le supprimer. Ce que la
    preuve etablit — les cinq etats existent — est inchange ; c'est la liste des
    Sparks qui a grandi.

    REVISE par SPK-76 (§42.9) : le seed porte aussi « ubuntu-24 » et
    « alpine-demo », dont l'IMAGE n'est pas Debian 13. Ils n'ajoutent aucun état
    non plus — tous deux sont `running` —, mais ils portent l'écran où le dépôt
    amont suit une autre distribution. Sans eux, le seed ne démontrait que le cas
    où l'amorçage fonctionne, et c'est ce biais qui a laissé passer le défaut
    d'`alpine-demo`.

    REVISE par SPK-98 (§42.11) : « alpine-demo » n'est PLUS la cellule refusée —
    l'amorçage la sert désormais, sans Docker. Le refus a donc besoin de son
    propre sujet, « busybox-demo », faute de quoi cet écran perdrait sa preuve au
    moment même où le produit cesse de le montrer pour Alpine.
    """
    etats = {s["name"]: s["state"] for s in seede.get("/v1/sparks").json()["sparks"]}
    assert etats == {
        "crm-production": "running",
        "boutique": "stopped",
        "postgres-dedie": "running",
        "analytics": "pending",
        "site-vitrine": "error",
        "orphelin": "stopped",
        "ubuntu-24": "running",
        # SPK-98 · §42.11 : les trois cas que la table des familles distingue,
        # chacun montable à l'écran. Sans eux, l'unité n'aurait de preuve que
        # sur la Forge réelle, et l'écran qui retire Docker aucun sujet.
        "alpine-demo": "running",    # servie, sans Docker
        "busybox-demo": "running",   # aucune doctrine : refusée
        # SPK-152 · §7.2 quater : le cinquième mode CPU, montrable à l'écran.
        "api-plafonnee": "running",
    }


def test_l_etat_error_vient_du_vrai_chemin_d_erreur(seede):
    """§28.3 — pas une colonne remplie à la main.

    Un Spark en erreur porte `last_error` et a laissé un audit `error` : c'est
    la trace de `finish(success=False)`, donc du chemin qui aurait échoué en
    production.
    """
    spark = seede.get("/v1/sparks/site-vitrine").json()
    assert spark["last_error"], "un Spark en erreur doit dire POURQUOI"
    # Depuis SPK-32, une image invalide est refusee A LA CREATION : l'etat
    # `error` du seed vient donc de la seule injection de faute, ce qui eprouve
    # le vrai chemin d'erreur plutot qu'une reference impossible.
    assert "cgroup indisponible" in spark["last_error"]

    entrees = seede.get("/v1/audit?limit=500").json()["entries"]
    erreurs = [e for e in entrees if e["result"] == "error"]
    assert erreurs, "le chemin d'erreur doit avoir laissé sa trace"
    assert any(e["target_id"] == spark["id"] for e in erreurs)


def test_le_refus_d_admission_est_un_vrai_refus(seede):
    """§28.5 — le refus est produit par le contrôle d'admission, pas simulé."""
    refus = [e for e in seede.get("/v1/audit?limit=500").json()["entries"]
             if e["result"] == "denied" and e["action"] == "spark.create"]
    assert refus, "aucun refus de création au journal"
    # Le message chiffre ce qui manque : c'est la sortie du contrôle d'admission,
    # pas un texte écrit par le seed.
    assert any("Capacité insuffisante" in (e.get("message") or "") for e in refus)
    assert any("il manque" in (e.get("message") or "") for e in refus)
    # Le nom demandé ne figure PAS dans la trace : voir INC-02 du registre
    # d'incohérences. Le constat appartient à SPK-15, pas à cette unité.
    # Et le Spark refusé n'existe PAS : un refus qui laisserait une ligne
    # derrière lui aurait consommé de la capacité pour rien.
    assert seede.get("/v1/sparks/trop-gros").status_code == 404


def test_la_route_declaree_pendant_une_panne_de_caddy_est_appliquee_au_demarrage(seede):
    """§18.5 — et, depuis SPK-129, §51.5 : « non appliquée » est un état
    TRANSITOIRE.

    @verifies docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5 (décision 2), §18.1 ·
              CLAUDE.md §8

    Le seed déclare `analytics.example.com` pendant une panne de Caddy : la
    réconciliation échoue, et le journal le garde. Puis `sparkd` démarre sur ce
    registre — ce que fait la fixture, comme `make runDev` — et réconcilie :
    la route est appliquée sans que personne ne le demande. Avant SPK-129, elle
    restait « non appliquée » jusqu'au changement de route suivant.
    """
    routes = {r["domain"]: r["applied_at"] for r in seede.get("/v1/ingress").json()["routes"]}
    assert routes["crm.example.com"], "la route nominale doit être appliquée"
    assert routes["analytics.example.com"], (
        "le démarrage de sparkd doit appliquer la route déclarée pendant la panne")
    echecs = [e for e in seede.get("/v1/audit?limit=500").json()["entries"]
              if e["action"] == "ingress.reconcile" and e["result"] == "error"]
    assert echecs, "la panne de Caddy du seed doit rester au journal"


def test_une_route_externe_avec_son_ancre_et_une_sans(seede):
    """SPK-214 · §82.5 : sans ces deux fixtures, ni le verdict « CNAME → ancre » ni
    « Rattacher une ancre » ne se démontrent.

    @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.2, §82.5 · CLAUDE.md §8
    """
    routes = {r["domain"]: r for r in seede.get("/v1/ingress").json()["routes"]}
    assert routes["portail.client.test"]["dns_anchor"] == "portail.client.ancres.exemple.test"
    assert routes["ancien.client.test"]["dns_anchor"] is None
    assert routes["portail.client.test"]["applied_at"], "une route externe SERVIE"
    servi = seede.post("/v1/ingress/match",
                       json={"domains": ["portail.client.ancres.exemple.test"]}).json()["matches"]
    assert servi["portail.client.ancres.exemple.test"]["via"] == "ancre"


def test_une_route_EN_CLAIR_et_une_proposition_qui_en_demande_une(seede):
    """SPK-112 · §18.3 quater, §55.9.2 : sans ces deux fixtures, ni « Activer le
    TLS » hors d'un refus, ni la case TLS d'une proposition ne se démontrent.

    @verifies docs/BACKLOG.md#SPK-112 · docs/DAT.md §18.3 quater, §55.9.2 ·
              CLAUDE.md §8
    """
    routes = {r["domain"]: r for r in seede.get("/v1/ingress").json()["routes"]}
    intranet = routes["intranet.example.com"]
    assert not intranet["tls"] and intranet["spark_name"] == "ubuntu-24"
    assert intranet["applied_at"], "une route en clair SERVIE, pas en retard"
    assert not seede.get("/v1/sparks/ubuntu-24").json()["protected"], (
        "sur un Spark protégé, le geste ne montrerait que son refus")

    proposees = {s["kind"]: s for s in
                 seede.get("/v1/sparks/ubuntu-24/suggestions").json()["suggestions"]}
    assert proposees["routes"]["present"]
    assert "docs.example.com 8080 clair" in proposees["routes"]["body"]
    assert "statut.example.com 8081" in proposees["routes"]["body"]


def test_une_demande_sans_valeur_attend_a_cote_d_une_valeur(seede):
    """SPK-114 · §55.5 : sans elle, écarter une demande et la retrouver en
    attente ne se démontre pas — celle de « crm-production » sert à la saisie.

    @verifies docs/BACKLOG.md#SPK-114 · docs/DAT.md §55.5 · CLAUDE.md §8
    """
    proposees = {s["kind"]: s for s in
                 seede.get("/v1/sparks/ubuntu-24/suggestions").json()["suggestions"]}
    corps = proposees["variables"]["body"]
    assert "APP_ENV=production" in corps
    assert "# Jeton du service de cartes, à demander au fournisseur.\nMAPS_TOKEN=" in corps


def test_une_proposition_de_readme_MODIFIE_une_note_ecrite_en_tete_recopie(seede):
    """@verifies docs/BACKLOG.md#SPK-131 · docs/DAT.md §55.9.3 (ce qui est
    comparé), §55.8 (`replacement`) · CLAUDE.md §8

    Sans elle, la seule proposition de note serait celle d'INSTALL, jamais
    écrite : la comparaison n'y montrerait que des ajouts, et ni ligne retirée,
    ni mot changé, ni repli, ni retrait de l'en-tête ne se verraient à l'écran.
    """
    from sparkd import notes

    note = next(n for n in seede.get("/v1/sparks/crm-production/notes").json()["notes"]
                if n["id"] == "readme")
    vue = next(s for s in seede.get("/v1/sparks/crm-production/suggestions").json()[
        "suggestions"] if s["kind"] == "readme")
    assert note["written"] and vue["present"]
    # Recopiée comme un agent la recopie : l'en-tête du produit est dedans…
    assert notes.MARQUEUR in vue["body"]
    # … et ce que l'acceptation écrirait n'en a plus rien.
    assert notes.MARQUEUR not in vue["replacement"]
    avant = note["body"].split("\n")
    apres = vue["replacement"].split("\n")
    assert "- Tâches planifiées : relance des devis expirés, chaque nuit à 2 h." in avant
    assert "- Tâches planifiées : relance des devis expirés, chaque nuit à 3 h." in apres
    assert "- Le portail client lit l'état des commandes." in apres
    assert len(apres) == len(avant) + 1
    # Assez de lignes identiques en tête pour qu'un repli s'y fasse (§55.9.3).
    assert avant[:7] == apres[:7]


def test_un_spark_a_ses_cles_et_un_autre_n_en_a_aucune(seede):
    """§26.4, §28.5 — l'absence nommée doit être atteignable à l'écran."""
    avec = seede.get("/v1/sparks/crm-production/ssh-config").json()["keys"]
    assert [c["label"] for c in avec] == ["poste-responsable"]
    assert seede.get("/v1/sparks/boutique/ssh-config").json()["keys"] == []
    # Le registre commun porte plus de clés que n'en a le Spark : sans cela,
    # la liste déroulante « accorder une clé » serait toujours vide.
    assert len(seede.get("/v1/ssh-keys").json()["keys"]) > len(avec)


def test_deux_instantanes_rendent_le_refus_de_restauration_atteignable(seede):
    """§19.1, §28.5 — restaurer le plus ancien doit être refusé."""
    instantanes = seede.get("/v1/sparks/crm-production/snapshots").json()["snapshots"]
    # SPK-182 : les prises du SLA sont PLUS RÉCENTES que les deux instantanés manuels ;
    # on regarde donc ceux-ci par leur provenance, et le refus nomme aussi celles-là.
    manuels = [s["incus_name"] for s in instantanes if s["origin"] == "manual"]
    sla_pris = [s["incus_name"] for s in instantanes if s["origin"] == "sla"]
    assert manuels == ["avant-deploiement", "apres-migration"]
    assert len(sla_pris) == 5

    refus = seede.post("/v1/sparks/crm-production/snapshots/avant-deploiement/restore",
                       json={})
    assert refus.status_code == 409
    detail = refus.json()["detail"]
    assert detail["error"] == "blocked_by_newer_snapshots"
    # §19.1 : restaurer le plus ancien détruirait AUSSI les prises du SLA, et le dit.
    assert detail["blocking"] == ["apres-migration", *sla_pris]


def test_un_spark_dedie_retire_des_coeurs_du_pool(seede):
    """§27.4, §28.5 — la carte des cœurs doit avoir quelque chose à montrer."""
    cores = seede.get("/v1/forge/cores").json()
    assert cores["dedicated"], "aucun cœur dédié : la carte serait uniforme"
    assert len(cores["shared"]["cores"]) == cores["physical_cores"] - len(cores["dedicated"])


def test_le_journal_couvre_les_trois_resultats(seede):
    """§21, §28.5 — les trois badges du journal doivent être éprouvables."""
    resultats = {e["result"] for e in seede.get("/v1/audit?limit=500").json()["entries"]}
    assert {"ok", "denied", "error"} <= resultats


def test_un_demarrage_HORS_DU_PRODUIT_est_au_journal_et_ses_secrets_reposes(seede):
    """@verifies docs/BACKLOG.md#SPK-133 · docs/DAT.md §43.5.3

    Le journal de la Forge doit pouvoir montrer la ligne du runtime, et la
    cellule relancée doit porter son fichier des secrets : le vrai veilleur l'a
    reposé, rien n'est écrit à la main."""
    lignes = seede.get("/v1/audit?action=spark.cell_started").json()["entries"]
    assert [(e["target_id"] is not None, e["actor_class"]) for e in lignes] == [
        (True, "runtime")]
    fichiers = seede.app.state.incus.created["crm-production"]["files"]
    assert "/run/spark/secrets" in fichiers


def test_le_seed_est_rejouable_a_l_identique(config):
    """§28.6 — une capture qui change sans que le produit change ne prouve rien."""
    def photographie() -> list[tuple]:
        client = TestClient(create_app(config))
        return sorted(
            (s["name"], s["state"], s["ipv4_address"])
            for s in client.get("/v1/sparks").json()["sparks"]
        )

    seed_module.run(config)
    premiere = photographie()
    seed_module.run(config)
    assert photographie() == premiere


def test_le_seed_refuse_un_pilote_reel(tmp_path):
    """Peupler une Forge RÉEL depuis un script de démonstration n'est pas prévu.

    Le refus vient du seed lui-même, pas d'une consigne : une commande de
    développement lancée par mégarde contre la production doit échouer.
    """
    reel = load({"SPARKD_DB": str(tmp_path / "x.db"), "SPARKD_DRIVER": "incus"})
    with pytest.raises(seed_module.SeedError, match="pilote factice"):
        seed_module.run(reel)


def test_le_seed_repart_d_un_registre_neuf(config, seede):
    """§28.6 — il ne complète pas un état existant.

    On crée un Spark hors seed, puis on rejoue : il doit avoir disparu. Sinon
    les captures dériveraient au fil des exécutions.
    """
    GIO = 1024**3
    cree = seede.post("/v1/sparks", json={
        "name": "intrus", "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.1, "memory_bytes": 128 * 1024**2,
        "storage_bytes": GIO, "network_bps": 10_000_000})
    assert cree.status_code == 201

    seed_module.run(config)
    apres = TestClient(create_app(config))
    assert apres.get("/v1/sparks/intrus").status_code == 404


def test_le_seed_s_arrete_plutot_que_de_produire_un_jeu_partiel(config, monkeypatch):
    """Un seed qui poursuit après un refus inattendu laisse des écrans vides.

    Les captures prises dessus mentiraient, et rien ne le signalerait.
    """
    original = seed_module.populate

    def tronque(client, incus, caddy, sondes):
        original(client, incus, caddy, sondes)
        # On retire une fixture APRES coup : la verification doit mordre.
        #
        # REVISE par SPK-34. Cette ligne retirait « analytics.example.com », qui
        # porte la route NON APPLIQUEE. Depuis que le seed protege « analytics »
        # (docs/DAT.md §35), ce retrait est refuse en 423 : la fixture restait,
        # et la verification ne mordait plus — un test devenu incapable
        # d'echouer. On retire donc la route APPLIQUEE, portee par un Spark que
        # rien ne protege. La verification exige les deux, elle mord aussi bien.
        client.delete("/v1/ingress/crm.example.com")
        return {"sparks": 0, "routes": 0, "cles": 0, "instantanes": 0, "refus": 0}

    monkeypatch.setattr(seed_module, "populate", tronque)
    # C'est la route NON APPLIQUEE que la verification reclame, et non celle
    # qu'on vient de retirer : retirer une route RECONCILIE l'ingress, ce qui
    # applique l'autre au passage. Le seed le documente deja — « aucun appel
    # suivant ne doit reconcilier l'ingress ». Ce que la preuve etablit est
    # inchange : un jeu tronque est detecte au lieu d'etre servi tel quel.
    with pytest.raises(seed_module.SeedError, match="route non appliquée"):
        seed_module.run(config)


def test_le_diagnostic_en_direct_montre_ses_etats_en_developpement(seede):
    """SPK-130 · §18.7 : sans ces doubles, les badges Caddy et certificat ne
    montreraient qu'un seul état en développement.

    @verifies docs/BACKLOG.md#SPK-130 · docs/DAT.md §18.7 · CLAUDE.md §8

    La fixture démarre `sparkd` sur le registre seedé — comme `make runDev` —
    donc la route d'`analytics`, déclarée pendant la panne de Caddy, est portée
    (SPK-129) : Caddy la sert, et la cellule absente rend 502.
    """
    crm = seede.get("/v1/ingress/diagnostic", params={"spark": "crm-production"}).json()
    assert crm["probes"] == "fake", "des doubles doivent se dire doubles"
    assert crm["routes"]["crm.example.com"]["caddy"]["state"] == "served"
    assert crm["routes"]["crm.example.com"]["certificate"]["state"] == "valid"
    assert crm["routes"]["vip.boutique.example.com"]["certificate"]["state"] == "invalid"

    analytics = seede.get("/v1/ingress/diagnostic", params={"spark": "analytics"}).json()
    assert analytics["routes"]["analytics.example.com"]["caddy"]["state"] == "silent_stack"

    boutique = seede.get("/v1/ingress/diagnostic", params={"spark": "boutique"}).json()
    assert boutique["routes"]["*.boutique.example.com"]["certificate"]["state"] == "wildcard"


# --- SPK-182 : les trois SLA de démonstration, produits par le vrai chemin ---------------

def test_les_trois_sla_de_demonstration_couvrent_actif_suspendu_et_echec(seede):
    """§74.13 — sans eux, l'onglet Instantanés ne pourrait montrer aucun de ses états."""
    actif = seede.get("/v1/sparks/crm-production/sla").json()
    assert actif["enabled"] and actif["last_status"] == "ok"
    assert (actif["retention_days"], actif["retention_count"]) == (7, 5)
    assert actif["snapshots"]["count"] == 5            # six prises rejouées, la rétention en a ôté une

    suspendu = seede.get("/v1/sparks/ubuntu-24/sla").json()
    assert suspendu["enabled"] is False and suspendu["next_run_at"] is None
    assert suspendu["snapshots"]["count"] >= 1

    echec = seede.get("/v1/sparks/orphelin/sla").json()
    assert echec["last_status"] == "error" and echec["last_error"]


def test_les_prises_du_seed_sont_celles_du_planificateur_pas_des_lignes_inventees(seede):
    """CLAUDE.md §8 : les noms et les dates sont ceux que la Forge produira."""
    import re
    instantanes = seede.get("/v1/sparks/crm-production/snapshots").json()["snapshots"]
    sla_pris = [s for s in instantanes if s["origin"] == "sla"]
    assert all(re.fullmatch(r"SLA_\d{8}-\d{6}", s["incus_name"]) for s in sla_pris)
    # Un nom de prise commence par sa date de création : un seul instant les relie.
    for s in sla_pris:
        horodatage = s["created_at"][:19].replace("-", "").replace(":", "").replace("T", "-")
        assert s["incus_name"] == f"SLA_{horodatage}"


# --- SPK-184 : les cinq sondes de santé, produites par le vrai fil ------------------------------------

def test_les_sondes_de_demonstration_couvrent_sain_instable_panne_et_arret(seede):
    """§75.12 — sans elles, l'onglet Santé ne pourrait montrer aucun de ses états."""
    crm = {c["name"]: c for c in seede.get("/v1/sparks/crm-production/health").json()["checks"]}
    assert {n: c["state"] for n, c in crm.items()} == {
        "api": "healthy", "donnees": "healthy", "vitrine": "unstable", "sauvegarde": "down"}
    assert crm["vitrine"]["consecutive_failures"] == 2 and crm["vitrine"]["threshold"] == 20
    assert crm["sauvegarde"]["last_detail"] == "code de sortie 2 (attendu 0)"
    assert len(crm["api"]["results"]) == 12 and all(r["ok"] for r in crm["api"]["results"])
    assert [r["ok"] for r in crm["vitrine"]["results"]][-3:] == [True, False, False]
    stock = seede.get("/v1/sparks/boutique/health").json()["checks"]
    assert [c["state"] for c in stock] == ["stopped"] and stock[0]["results"] == []


def test_la_panne_du_seed_a_ete_journalisee_par_le_fil_comme_une_transition_runtime(seede, config):
    """§75.7 : une ligne `health.down`, une seule, d'acteur `sante` de classe runtime — et pas une
    par relevé : douze relevés ont eu lieu, une seule transition."""
    from sparkd.db import connect
    connection = connect(config.database)
    try:
        lignes = connection.execute(
            "SELECT actor, actor_class, result FROM audit_log WHERE action = 'health.down'"
        ).fetchall()
    finally:
        connection.close()
    assert [(l["actor"], l["actor_class"], l["result"]) for l in lignes] == [("sante", "runtime", "ok")]



def test_les_sparks_du_seed_naissent_filtres_et_crm_production_porte_deux_sorties(seede):
    """@verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis · §28.3

    Les sorties passent par la route du produit : elles sont dans l'ACL du Spark, au journal, et le Spark est filtré
    parce qu'il a été CRÉÉ par le produit — pas parce que le seed l'a écrit."""
    client = seede
    etat = client.get("/v1/sparks/crm-production/egress").json()
    assert etat["filtered"] is True and etat["cell_filtered"] is True
    assert [(r["protocol"], r["ports"], r["destination"]) for r in etat["rules"]] == [
        ("tcp", "5432", "203.0.113.10/32"), ("tcp", "587", None)]
    assert all(r["origin"] == "console" and r["label"] for r in etat["rules"])
    spark_id = client.get("/v1/sparks/crm-production").json()["id"]
    assert len(client.app.state.incus.acls[f"spark-sortie-{spark_id}"]["egress"]) == 2


def test_une_proposition_de_sorties_attend_avec_ses_trois_cas(seede):
    """SPK-194, SPK-195 · §78.7 : sans elle, la facette « Sortie » ne montrerait jamais sa bannière ni sa relecture.

    Trois lignes : une NOUVELLE (elle ouvrira quelque chose), une que le socle de la Forge ouvre DÉJÀ, une REFUSÉE (une adresse du réseau privé de la Forge). Les lire ne les consomme pas (§55.5).

    @verifies docs/BACKLOG.md#SPK-195 · docs/DAT.md §78.7, §78.9 · docs/DESIGN_SYSTEM_APP.md SPK-DS-60 · CLAUDE.md §8 (le seed démontre chaque fonctionnalité livrée)
    """
    def vue():
        return next(x for x in seede.get("/v1/sparks/boutique/suggestions").json()["suggestions"] if x["kind"] == "firewall")

    proposee = vue()
    assert proposee["present"], "la proposition de sorties de « boutique » devrait attendre"
    lignes = [l for l in proposee["body"].splitlines() if l and not l.startswith("#")]
    assert lignes == ["tcp 465", "tcp 443", "tcp 80 10.77.0.20"], lignes
    assert vue()["present"], "la lire l'a consommée : §55.5 violé"
    # « tcp 443 » est déjà ouvert par le socle : la ligne est une démonstration, pas une règle propre de « boutique ».
    regles = seede.get("/v1/sparks/boutique/egress").json()
    assert all(r.get("ports") != "465" for r in regles["rules"]), "la ligne nouvelle ne doit pas être déjà une règle : elle attend"


def test_le_socle_porte_une_sortie_de_plus_et_l_ouvrir_encore_est_refuse_en_nommant_le_spark_protege(seede):
    """SPK-196 · §78.16 : sans elle, l'onglet « Sortie » de la Forge ne montrerait ni une règle de la console ni le refus d'un Spark protégé.

    La règle est posée par la route du produit ; le refus n'est pas fabriqué : c'est ce que la route répond, « analytics » étant protégé ET filtré.

    @verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.1, §78.16.2 · CLAUDE.md §8 (le seed démontre chaque fonctionnalité livrée, par les mêmes routes que l'application)
    """
    socle = seede.get("/v1/forge/egress").json()
    ajoutees = [r for r in socle["rules"] if r["origin"] == "console"]
    assert [(r["protocol"], r["ports"]) for r in ajoutees] == [("udp", "123")]
    assert len(socle["rules"]) == 5, "les quatre d'origine et la sortie du seed"
    assert "analytics" in socle["sparks"]["protected_filtered"]
    refus = seede.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "8443"})
    assert refus.status_code == 423 and "analytics" in refus.json()["detail"]["sparks"]
    assert len(seede.get("/v1/forge/egress").json()["rules"]) == 5, "le refus n'a rien écrit"
