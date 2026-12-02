"""@verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.1 (la surface d'API : GET avec le compte des Sparks gouvernés, validate, POST 201/200, DELETE),
           §78.16.2 (423 `egress_socle_protected` par REQUÊTE DIRECTE tant qu'un Spark filtré est protégé — et pas pour un protégé non filtré ;
           retirer aboutit sur un Spark protégé, sans lever sa protection), §78.16.3 (502 et registre intact ; seule l'ACL du socle est
           reposée ; le briefing de chaque Spark suit ; l'audit porte le compte et les protégés) · CLAUDE.md §10 · docs/DESIGN_SYSTEM.md §6.23

Contre le VRAI registre et le doublon d'Incus (même arrangement que `test_sortie_api.py`). Ce qu'Incus fait réellement du trafic quand le socle
change sous une cellule EN MARCHE, le doublon ne le dit pas : c'est la mesure M6 de la machine du banc (`spk196-socle`).
"""

from __future__ import annotations

import json

from test_sortie_api import GIO, acl_du_spark, audit, c, creer, rendre_ancien  # noqa: F401 — l'arrangement est partagé, pas copié


def ports_du_socle(c) -> list[str]:
    return sorted(r.get("destination_port", "icmp") for r in c.app.state.incus.acls["spark-socle"]["egress"])


# --- la lecture ------------------------------------------------------------------------------------------------------


def test_la_lecture_du_socle_dit_ce_qu_il_gouverne(c):
    creer(c, "a")
    creer(c, "garde")
    creer(c, "libre")
    rendre_ancien(c, "libre")
    assert c.post("/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    rendu = c.get("/v1/forge/egress").json()
    assert rendu["default"] == "reject" and len(rendu["rules"]) == 4
    assert rendu["sparks"] == {"filtered": 2, "unfiltered": 1, "protected_filtered": ["garde"]}


# --- ouvrir ------------------------------------------------------------------------------------------------------------


def test_ouvrir_au_socle_pose_la_regle_repose_l_acl_du_socle_et_journalise(c):
    creer(c, "crm")
    reponse = c.post("/v1/forge/egress", json={"protocol": "udp", "ports": "123", "label": "Heure : NTP."})
    assert reponse.status_code == 201, reponse.text
    assert reponse.json()["already_open"] is False
    assert reponse.json()["rule"]["scope"] == "forge" and reponse.json()["rule"]["origin"] == "console"
    assert ports_du_socle(c) == ["123", "22", "443", "80", "icmp"]
    assert any(r["ports"] == "123" for r in c.get("/v1/sparks/crm/egress").json()["socle"])
    (ligne,) = audit(c, "egress.socle.add")
    assert json.loads(ligne["payload"])["filtered_sparks"] == 1


def test_seule_l_acl_du_socle_est_reposee_pas_celle_des_sparks_ni_leur_eth0(c):
    creer(c, "crm")
    c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "587"})
    avant_acl = json.dumps(acl_du_spark(c, "crm"), sort_keys=True)
    avant_eth0 = json.dumps(c.app.state.incus.created["crm"]["devices"]["eth0"], sort_keys=True)
    appels: list[str] = []
    incus = c.app.state.incus
    d_origine = incus.put_network_acl
    incus.put_network_acl = lambda nom, corps: (appels.append(nom), d_origine(nom, corps))[1]
    assert c.post("/v1/forge/egress", json={"protocol": "udp", "ports": "123"}).status_code == 201
    assert appels == ["spark-socle"]
    assert json.dumps(acl_du_spark(c, "crm"), sort_keys=True) == avant_acl
    assert json.dumps(incus.created["crm"]["devices"]["eth0"], sort_keys=True) == avant_eth0


def test_ce_que_le_socle_ouvre_deja_rend_200_et_n_ecrit_rien(c):
    creer(c, "crm")
    reponse = c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "443"})
    assert reponse.status_code == 200 and reponse.json()["already_open"] is True
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4
    assert audit(c, "egress.socle.add") == []


def test_un_refus_de_grammaire_dit_sa_raison_et_n_ecrit_rien(c):
    reponse = c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "80", "destination": "10.77.0.20"})
    assert reponse.status_code == 422
    assert reponse.json()["detail"]["error"] == "egress_refused" and "réseau des Sparks" in reponse.json()["detail"]["message"]
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4


def test_valider_n_ecrit_rien_et_dit_deja_ouverte(c):
    valide = c.post("/v1/forge/egress/validate", json={"protocol": "TCP", "ports": "587,25"})
    assert valide.status_code == 200
    assert (valide.json()["protocol"], valide.json()["ports"], valide.json()["already_open"]) == ("tcp", "25,587", False)
    deja = c.post("/v1/forge/egress/validate", json={"protocol": "tcp", "ports": "22"}).json()
    assert deja["already_open"] is True and deja["open_by"]["id"] == "socle-tcp-22"
    assert c.post("/v1/forge/egress/validate", json={"protocol": "tcp", "ports": "0"}).status_code == 422
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4


# --- un Spark protégé : refus par requête DIRECTE ------------------------------------------------------------------------


def test_un_spark_filtre_protege_retient_l_ouverture_du_socle_par_requete_directe(c):
    """CLAUDE.md §10 : la règle est du serveur, vrai mot de passe de protection, requête directe."""
    creer(c, "garde")
    creer(c, "autre")
    assert c.post("/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    refus = c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "5432"})
    assert refus.status_code == 423, refus.text
    detail = refus.json()["detail"]
    assert detail["error"] == "egress_socle_protected" and detail["sparks"] == ["garde"]
    assert "garde" in detail["message"]
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4
    assert ports_du_socle(c) == ["22", "443", "80", "icmp"]
    assert audit(c, "egress.socle.add") == []
    # Valider n'est pas écrire : ouvert, et il ne dit pas le refus de protection (c'est celui de l'écriture).
    assert c.post("/v1/forge/egress/validate", json={"protocol": "tcp", "ports": "5432"}).status_code == 200
    # La protection n'a pas été levée au passage.
    assert c.get("/v1/sparks/garde/protection").json()["protected"] is True


def test_un_spark_protege_mais_non_filtre_ne_retient_pas_le_socle(c):
    creer(c, "ancien")
    rendre_ancien(c, "ancien")
    assert c.post("/v1/sparks/ancien/protection", json={"password": "mot-de-garde"}).status_code == 200
    assert c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "5432"}).status_code == 201


def test_la_protection_levee_le_socle_s_ouvre_de_nouveau(c):
    creer(c, "garde")
    assert c.post("/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    assert c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "5432"}).status_code == 423
    assert c.request("DELETE", "/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    assert c.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "5432"}).status_code == 201


# --- refermer ------------------------------------------------------------------------------------------------------------


def test_retirer_du_socle_repose_l_acl_et_journalise_avec_les_proteges(c):
    creer(c, "crm")
    creer(c, "garde")
    assert c.post("/v1/sparks/garde/protection", json={"password": "mot-de-garde"}).status_code == 200
    reponse = c.delete("/v1/forge/egress/socle-tcp-80")
    assert reponse.status_code == 200, reponse.text
    assert reponse.json()["removed"]["id"] == "socle-tcp-80"
    assert ports_du_socle(c) == ["22", "443", "icmp"]
    (ligne,) = audit(c, "egress.socle.remove")
    charge = json.loads(ligne["payload"])
    assert charge["protected_sparks"] == ["garde"] and charge["filtered_sparks"] == 2
    assert c.get("/v1/sparks/garde/protection").json()["protected"] is True


def test_une_regle_de_spark_ne_se_retire_pas_par_la_route_du_socle(c):
    creer(c, "crm")
    regle = c.post("/v1/sparks/crm/egress", json={"protocol": "tcp", "ports": "587"}).json()["rule"]
    assert c.delete(f"/v1/forge/egress/{regle['id']}").status_code == 404
    assert c.delete("/v1/forge/egress/fantome").status_code == 404
    assert len(c.get("/v1/sparks/crm/egress").json()["rules"]) == 1


# --- un refus d'Incus : rendu, et le registre ne change pas ---------------------------------------------------------------


def test_un_refus_d_incus_sur_l_ouverture_est_rendu_et_le_registre_ne_change_pas(c):
    creer(c, "crm")
    c.app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
    reponse = c.post("/v1/forge/egress", json={"protocol": "udp", "ports": "123"})
    assert reponse.status_code == 502
    assert reponse.json()["detail"] == {"error": "incus_failed", "message": "Incus : ACL refusée"}
    assert len(c.get("/v1/forge/egress").json()["rules"]) == 4
    assert audit(c, "egress.socle.add") == []


def test_un_refus_d_incus_sur_le_retrait_est_rendu_et_la_regle_reste(c):
    creer(c, "crm")
    c.app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
    reponse = c.delete("/v1/forge/egress/socle-tcp-80")
    assert reponse.status_code == 502
    assert any(r["id"] == "socle-tcp-80" for r in c.get("/v1/forge/egress").json()["rules"])
    assert audit(c, "egress.socle.remove") == []


# --- le dossier pour un agent suit le socle --------------------------------------------------------------------------------


def test_le_dossier_de_chaque_spark_dit_le_socle_tel_que_le_registre_le_dit_apres_le_geste(c):
    """CLAUDE.md §17 : le texte rendu à l'agent nomme la fonction — et suit le geste, pour TOUS les Sparks, pas pour un."""
    creer(c, "crm")
    creer(c, "blog")
    assert "Socle de la Forge : `udp 123`" not in c.get("/v1/sparks/crm/briefing").json()["markdown"]
    assert c.post("/v1/forge/egress", json={"protocol": "udp", "ports": "123", "label": "Heure"}).status_code == 201
    for nom in ("crm", "blog"):
        assert "Socle de la Forge : `udp 123`" in c.get(f"/v1/sparks/{nom}/briefing").json()["markdown"], nom
    assert c.delete("/v1/forge/egress/socle-tcp-80").status_code == 200
    for nom in ("crm", "blog"):
        assert "Socle de la Forge : `tcp 80`" not in c.get(f"/v1/sparks/{nom}/briefing").json()["markdown"], nom


def test_le_dossier_dit_que_le_socle_se_regle_a_la_console_et_que_la_cellule_ne_le_modifie_pas(c):
    """CLAUDE.md §17 : la fonction est visible d'un agent, le texte rendu la nomme — une DÉFINITION, jamais un état qui périme."""
    creer(c, "crm")
    texte = c.get("/v1/sparks/crm/briefing").json()["markdown"]
    assert "Le socle est celui de la Forge, commun à tous ses Sparks" in texte
    assert "le propriétaire le règle à la console" in texte and "la cellule ne le modifie pas" in texte
