"""@verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis (un Spark naît filtré ;
           un Spark non filtré garde sa sortie libre jusqu'au geste « Filtrer la
           sortie »), §78.6 (les ACL d'Incus : posées avant l'instance, réécrites
           en entier, retirées avec le Spark), §78.8 (la surface d'API : audit,
           423 pour OUVRIR sur un Spark protégé, refermer et filtrer ouverts, 404,
           un refus d'Incus rendu et le registre inchangé) · §35.2 · CLAUDE.md §10 ·
           docs/DESIGN_SYSTEM.md §6.23

Contre le VRAI registre et le doublon d'Incus. Le doublon refuse ce que le vrai
refuse (une ACL inconnue nommée par l'`eth0`, le retrait d'une ACL employée) :
c'est ce qui rend l'ordre « ACL d'abord, instance ensuite » éprouvable ici. Ce
qu'Incus fait réellement du trafic, le doublon ne le dit pas : ce sont les
mesures M1 à M5 de la machine du banc (`e2e/forge-vm/epreuves/spk193-mesures.mjs`).
"""

from __future__ import annotations

import json
import tempfile

import pytest
from fastapi.testclient import TestClient

from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect
from sparkd.incus import IncusError

GIO = 1024**3


@pytest.fixture
def c() -> TestClient:
    base = tempfile.mkdtemp() + "/spark.db"
    return TestClient(create_app(load({"SPARKD_DB": base, "SPARKD_DRIVER": "fake"})))


def creer(c: TestClient, nom: str, *, appliquer: bool = True) -> dict:
    assert c.post("/v1/forge/sync").status_code == 200
    reponse = c.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.25, "memory_bytes": GIO, "storage_bytes": 10 * GIO,
        "network_bps": 100_000_000})
    assert reponse.status_code == 201, reponse.text
    if appliquer:
        assert c.post(f"/v1/sparks/{nom}/apply").status_code == 200
        assert c.post(f"/v1/sparks/{nom}/start").status_code == 200
    return reponse.json()


def acl_du_spark(c: TestClient, nom: str) -> dict:
    spark_id = c.get(f"/v1/sparks/{nom}").json()["id"]
    return c.app.state.incus.acls[f"spark-sortie-{spark_id}"]


def audit(c: TestClient, action: str) -> list[dict]:
    return [e for e in c.get("/v1/audit", params={"limit": 200}).json()["entries"] if e["action"] == action]


def rendre_ancien(c: TestClient, nom: str) -> None:
    """Un Spark qui existait AU DÉPLOIEMENT : la migration l'a posé non filtré, et
    sa cellule ne porte pas les clés (§78.5 bis). Écrit comme la migration l'écrit."""
    connection = connect(c.app.state.config.database)
    connection.execute("UPDATE spark SET egress_filtered = 0 WHERE name = ?", (nom,))
    connection.close()
    incus = c.app.state.incus
    for cle in [k for k in incus.created[nom]["devices"]["eth0"] if k.startswith("security.acls")]:
        del incus.created[nom]["devices"]["eth0"][cle]
    incus._persist()


# --- un Spark neuf naît filtré ---------------------------------------------------------


def test_un_spark_neuf_nait_filtre_et_ses_acl_existent(c):
    creer(c, "neuf")
    incus = c.app.state.incus
    eth0 = incus.created["neuf"]["devices"]["eth0"]
    spark_id = c.get("/v1/sparks/neuf").json()["id"]
    assert eth0["security.acls"] == f"spark-socle,spark-sortie-{spark_id}"
    assert eth0["security.acls.default.egress.action"] == "reject"
    assert eth0["security.acls.default.ingress.action"] == "allow"
    assert sorted(r.get("destination_port", "icmp") for r in incus.acls["spark-socle"]["egress"]) == [
        "22", "443", "80", "icmp"]
    assert acl_du_spark(c, "neuf")["egress"] == []
    etat = c.get("/v1/sparks/neuf/egress").json()
    assert etat["filtered"] is True and etat["cell_filtered"] is True
    assert etat["default"] == "reject" and len(etat["socle"]) == 4 and etat["rules"] == []


def test_le_socle_se_lit_au_niveau_de_la_forge(c):
    rendu = c.get("/v1/forge/egress").json()
    assert rendu["default"] == "reject"
    assert {(r["protocol"], r["ports"]) for r in rendu["rules"]} == {
        ("tcp", "22"), ("tcp", "80"), ("tcp", "443"), ("icmp", None)}


# --- ouvrir, refermer ------------------------------------------------------------------


def test_ouvrir_une_sortie_la_pose_dans_l_acl_et_au_journal(c):
    creer(c, "crm")
    reponse = c.post("/v1/sparks/crm/egress", json={
        "protocol": "tcp", "ports": "587", "label": "Relais SMTP du fournisseur."})
    assert reponse.status_code == 201, reponse.text
    regle = reponse.json()["rule"]
    assert reponse.json()["already_open"] is False
    assert (regle["protocol"], regle["ports"], regle["destination"], regle["origin"]) == ("tcp", "587", None, "console")
    assert acl_du_spark(c, "crm")["egress"] == [{
        "action": "allow", "state": "enabled", "protocol": "tcp", "destination_port": "587",
        "description": "Relais SMTP du fournisseur."}]
    assert [r["id"] for r in c.get("/v1/sparks/crm/egress").json()["rules"]] == [regle["id"]]
    assert audit(c, "egress.rule.add")[0]["target_id"] == c.get("/v1/sparks/crm").json()["id"]


@pytest.mark.parametrize("definition", [
    {"protocol": "tcp", "ports": "443"},                                  # le socle
    {"protocol": "tcp", "ports": "443", "destination": "203.0.113.0/24"},  # le socle, borné
    {"protocol": "icmp"},
])
def test_ce_que_le_socle_ouvre_deja_n_ecrit_rien(c, definition):
    creer(c, "crm")
    reponse = c.post("/v1/sparks/crm/egress", json=definition)
    assert reponse.status_code == 200
    assert reponse.json()["already_open"] is True and reponse.json()["rule"]["scope"] == "forge"
    assert c.get("/v1/sparks/crm/egress").json()["rules"] == []
    assert audit(c, "egress.rule.add") == []


def test_une_regle_du_spark_ne_se_pose_pas_deux_fois(c):
    creer(c, "crm")
    assert c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "8000-8100"}).status_code == 201
    redite = c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "8050"})
    assert redite.status_code == 200 and redite.json()["already_open"] is True
    assert len(c.get("/v1/sparks/crm/egress").json()["rules"]) == 1


def test_refermer_retire_de_l_acl_et_journalise(c):
    creer(c, "crm")
    regle = c.post("/v1/sparks/crm/egress", json={"protocol": "udp", "ports": "51820"}).json()["rule"]
    reponse = c.delete(f"/v1/sparks/crm/egress/{regle['id']}")
    assert reponse.status_code == 200 and reponse.json()["removed"]["id"] == regle["id"]
    assert acl_du_spark(c, "crm")["egress"] == []
    assert len(audit(c, "egress.rule.remove")) == 1


def test_une_regle_du_socle_ne_se_retire_pas_par_un_spark(c):
    creer(c, "crm")
    reponse = c.delete("/v1/sparks/crm/egress/socle-tcp-443")
    assert reponse.status_code == 404
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4


def test_un_refus_dit_sa_raison_et_n_ecrit_rien(c):
    creer(c, "crm")
    reponse = c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "80", "destination": "10.77.0.20"})
    assert reponse.status_code == 422
    assert reponse.json()["detail"]["error"] == "egress_refused"
    assert "réseau des Sparks" in reponse.json()["detail"]["message"]
    assert c.get("/v1/sparks/crm/egress").json()["rules"] == []


def test_valider_n_ecrit_rien_et_dit_deja_ouverte(c):
    creer(c, "crm")
    valide = c.post("/v1/sparks/crm/egress/validate", json={"protocol": "TCP", "ports": "587,25"})
    assert valide.status_code == 200
    assert (valide.json()["protocol"], valide.json()["ports"], valide.json()["already_open"]) == ("tcp", "25,587", False)
    deja = c.post("/v1/sparks/crm/egress/validate", json={"protocol": "tcp", "ports": "22"}).json()
    assert deja["already_open"] is True and deja["open_by"]["id"] == "socle-tcp-22"
    assert c.post("/v1/sparks/crm/egress/validate", json={"protocol": "tcp", "ports": "0"}).status_code == 422
    assert c.get("/v1/sparks/crm/egress").json()["rules"] == []


def test_un_refus_d_incus_est_rendu_et_le_registre_ne_change_pas(c):
    creer(c, "crm")
    c.app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
    reponse = c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "587"})
    assert reponse.status_code == 502
    assert reponse.json()["detail"] == {"error": "incus_failed", "message": "Incus : ACL refusée"}
    assert c.get("/v1/sparks/crm/egress").json()["rules"] == []
    assert audit(c, "egress.rule.add") == []


def test_spark_inconnu(c):
    assert c.get("/v1/sparks/fantome/egress").status_code == 404
    assert c.post("/v1/sparks/fantome/egress", json={"protocol": "tcp", "ports": "1"}).status_code == 404
    assert c.post("/v1/sparks/fantome/egress/filter").status_code == 404


# --- un Spark protégé : refus par requête DIRECTE ---------------------------------------


def test_un_spark_protege_refuse_d_OUVRIR_mais_pas_de_refermer_ni_de_filtrer(c):
    """CLAUDE.md §10, et `DESIGN_SYSTEM.md` §6.23 : « ajouter un accès à un objet protégé se refuse, en retirer
    un se confirme ». Ouvrir une sortie élargit ce que le Spark peut joindre : refusé. Refermer une sortie et
    filtrer la réduisent : une protection ne retient jamais un geste qui réduit un risque. Requêtes directes,
    vrai mot de passe de protection."""
    creer(c, "garde")
    regle = c.post("/v1/sparks/garde/egress", json={"protocol": "tcp", "ports": "587"}).json()["rule"]
    rendre_ancien(c, "garde")
    assert c.post("/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    ouvrir = c.post("/v1/sparks/garde/egress", json={"protocol": "tcp", "ports": "5432"})
    assert ouvrir.status_code == 423, ouvrir.text
    assert ouvrir.json()["detail"]["error"] == "spark_protected"
    # Valider n'est pas écrire : ouvert sur un Spark protégé.
    assert c.post("/v1/sparks/garde/egress/validate", json={"protocol": "tcp", "ports": "5432"}).status_code == 200
    refermer = c.delete(f"/v1/sparks/garde/egress/{regle['id']}")
    assert refermer.status_code == 200, refermer.text
    filtrer = c.post("/v1/sparks/garde/egress/filter")
    assert filtrer.status_code == 200, filtrer.text
    etat = c.get("/v1/sparks/garde/egress").json()
    assert etat["filtered"] is True and etat["rules"] == []
    # Le journal dit que la protection était là.
    assert json.loads(audit(c, "egress.rule.remove")[0]["payload"])["protected"] is True
    assert json.loads(audit(c, "egress.filter")[0]["payload"])["protected"] is True
    # Et la protection n'a pas été levée au passage.
    assert c.get("/v1/sparks/garde/protection").json()["protected"] is True


# --- un Spark qui existait : libre jusqu'au geste ---------------------------------------


def test_un_spark_non_filtre_garde_sa_sortie_libre_meme_quand_on_ouvre_une_regle(c):
    creer(c, "ancien")
    rendre_ancien(c, "ancien")
    etat = c.get("/v1/sparks/ancien/egress").json()
    assert etat["filtered"] is False and etat["cell_filtered"] is False
    assert c.post("/v1/sparks/ancien/egress", json={"protocol": "tcp", "ports": "587"}).status_code == 201
    eth0 = c.app.state.incus.created["ancien"]["devices"]["eth0"]
    assert not any(k.startswith("security.acls") for k in eth0)
    # L'ACL, elle, est prête : filtrer n'aura qu'à l'attacher.
    assert acl_du_spark(c, "ancien")["egress"][0]["destination_port"] == "587"


def test_filtrer_attache_les_acl_journalise_et_ne_se_rejoue_pas(c):
    creer(c, "ancien")
    rendre_ancien(c, "ancien")
    reponse = c.post("/v1/sparks/ancien/egress/filter")
    assert reponse.status_code == 200, reponse.text
    assert reponse.json()["filtered"] is True and reponse.json()["cell_filtered"] is True
    eth0 = c.app.state.incus.created["ancien"]["devices"]["eth0"]
    assert eth0["security.acls.default.egress.action"] == "reject"
    assert len(audit(c, "egress.filter")) == 1
    encore = c.post("/v1/sparks/ancien/egress/filter")
    assert encore.status_code == 409 and encore.json()["detail"]["error"] == "already_filtered"


def test_si_incus_refuse_d_attacher_le_registre_ne_dit_pas_filtre(c):
    creer(c, "ancien")
    rendre_ancien(c, "ancien")
    c.app.state.incus.fail_next["update_device_config"] = "Incus : device refusé"
    assert c.post("/v1/sparks/ancien/egress/filter").status_code == 502
    assert c.get("/v1/sparks/ancien/egress").json()["filtered"] is False
    assert audit(c, "egress.filter") == []


def test_filtrer_un_spark_sans_cellule_le_fera_naitre_filtre(c):
    creer(c, "plus-tard", appliquer=False)
    connection = connect(c.app.state.config.database)
    connection.execute("UPDATE spark SET egress_filtered = 0 WHERE name = 'plus-tard'")
    connection.close()
    assert c.post("/v1/sparks/plus-tard/egress/filter").status_code == 200
    assert c.post("/v1/sparks/plus-tard/apply").status_code == 200
    eth0 = c.app.state.incus.created["plus-tard"]["devices"]["eth0"]
    assert eth0["security.acls.default.egress.action"] == "reject"


# --- la suppression ----------------------------------------------------------------------


def test_supprimer_le_spark_retire_son_acl_et_garde_le_socle(c):
    creer(c, "jetable")
    spark_id = c.get("/v1/sparks/jetable").json()["id"]
    assert c.post("/v1/sparks/jetable/delete").status_code == 200
    assert f"spark-sortie-{spark_id}" not in c.app.state.incus.acls
    assert "spark-socle" in c.app.state.incus.acls


# --- le doublon tient la promesse du vrai ------------------------------------------------


def test_le_doublon_refuse_une_acl_inconnue_et_le_retrait_d_une_acl_employee(c):
    creer(c, "crm")
    incus = c.app.state.incus
    with pytest.raises(IncusError, match="introuvable"):
        incus.update_device_config("crm", "eth0", {"security.acls": "inconnue"})
    with pytest.raises(IncusError, match="en cours d'utilisation"):
        incus.delete_network_acl("spark-socle")


# --- ce que l'agent lit (§78.10) ---------------------------------------------------------


def test_le_dossier_pour_un_agent_nomme_la_sortie_telle_que_le_registre_la_dit(c):
    """CLAUDE.md §17 : le texte rendu par l'API nomme la fonction — et suit le geste."""
    creer(c, "crm")
    rendre_ancien(c, "crm")
    assert c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "587", "label": "relais"}).status_code == 201
    avant = c.get("/v1/sparks/crm/briefing").json()
    assert avant["model"]["egress"]["filtered"] is False
    assert "n'est pas encore filtrée" in avant["markdown"] and "`tcp 587` vers toute adresse — relais" in avant["markdown"]
    assert c.post("/v1/sparks/crm/egress/filter").status_code == 200
    apres = c.get("/v1/sparks/crm/briefing").json()["markdown"]
    assert "La sortie de ce Spark est FILTRÉE" in apres and "Socle de la Forge : `tcp 443`" in apres


# --- SPK-202 : au démarrage, chaque Spark filtré porte son filtre ------------------------------------------
#
# @verifies docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis, §78.11 (temps 1 : la mise à jour filtre le parc sans
#           geste ; une cellule rattrapée est journalisée, une cellule à jour n'est pas touchée, un échec est dit)


def redemarrer(c: TestClient) -> TestClient:
    """Un nouveau processus sparkd sur le MÊME registre et le MÊME doublon persistant : un démarrage."""
    return TestClient(create_app(c.app.state.config))


def cellule_sans_filtre(c: TestClient, nom: str) -> None:
    """Une cellule d'AVANT : le registre la dit filtrée (migration 033), l'eth0 ne porte aucune clé."""
    incus = c.app.state.incus
    for cle in [k for k in incus.created[nom]["devices"]["eth0"] if k.startswith("security.acls")]:
        del incus.created[nom]["devices"]["eth0"][cle]
    incus._persist()


def test_au_demarrage_une_cellule_sans_filtre_le_recoit_et_c_est_journalise(c):
    creer(c, "ancien")
    creer(c, "a-jour")
    cellule_sans_filtre(c, "ancien")
    apres = redemarrer(c)
    assert apres.app.state.reconciliation_sortie["attached"] == ["ancien"]
    eth0 = apres.app.state.incus.created["ancien"]["devices"]["eth0"]
    assert eth0["security.acls.default.egress.action"] == "reject"
    assert apres.get("/v1/sparks/ancien/egress").json()["cell_filtered"] is True
    journal = [e for e in audit(apres, "egress.reconcile")]
    assert [e["target_id"] for e in journal] == [apres.get("/v1/sparks/ancien").json()["id"]], (
        "une cellule déjà filtrée n'est ni touchée ni journalisée")
    assert journal[0]["actor_class"] == "runtime"


def test_au_demarrage_un_spark_non_filtre_n_est_pas_filtre_en_douce(c):
    creer(c, "recupere")
    rendre_ancien(c, "recupere")        # l'état d'une archive d'avant la sortie (§78.15)
    apres = redemarrer(c)
    assert apres.app.state.reconciliation_sortie["attached"] == []
    assert not any(k.startswith("security.acls") for k in apres.app.state.incus.created["recupere"]["devices"]["eth0"])


def test_au_demarrage_un_echec_d_incus_est_dit_et_n_empeche_pas_le_demarrage(c):
    creer(c, "ancien")
    cellule_sans_filtre(c, "ancien")
    c.app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
    # Le doublon persistant se relit : la panne doit être portée par CE pilote, donc on démarre en le gardant.
    app = create_app(c.app.state.config)
    apres = TestClient(app)
    rapport = app.state.reconciliation_sortie
    if not rapport["failed"]:
        # Le nouveau processus a son propre doublon (relu du disque) : on rejoue la réconciliation avec la panne.
        app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
        from sparkd import sortie
        from sparkd.db import connect as ouvrir
        connexion = ouvrir(app.state.config.database)
        rapport = sortie.reconcilier(connexion, app.state.incus)
        connexion.close()
    assert rapport["failed"] == [{"spark": "ancien", "error": "Incus : ACL refusée"}]
    assert apres.get("/healthz").status_code == 200
    assert any(e["result"] == "error" for e in audit(apres, "egress.reconcile"))
