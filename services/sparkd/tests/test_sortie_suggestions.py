"""@verifies docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (la huitième paire : le fichier réel
régénéré, le socle en commentaire, les règles du Spark ; la grammaire ; ce qui est refusé ; toutes
les lignes validées avant la première pose ; un refus ne vide pas), §78.8 (`suggestions/firewall/
apply`, un refus d'Incus rendu), §55 (le fichier `.?`), §55.3 (aucune suggestion ne retire), §55.7
(l'en-tête apprend la grammaire)

Le point de ces preuves est ce qui N'ARRIVE PAS : une proposition ne pose aucune sortie ; une ligne
refusable n'en laisse aucune autre à moitié posée ; un refus laisse le fichier pour son auteur ;
accepter ne retire aucune sortie déjà ouverte.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import suggestions
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024**3


@pytest.fixture
def client(tmp_path):
    c = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "fs.db"), "SPARKD_DRIVER": "fake"})))
    assert c.post("/v1/forge/sync").status_code in (200, 201)
    return c


def creer(client, nom="crm"):
    assert client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
        "memory_bytes": GIO, "storage_bytes": 5 * GIO, "network_bps": 10_000_000}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return nom


def deposer(client, nom, texte):
    client.app.state.incus.push_file(nom, suggestions.chemin("firewall"), suggestions.entete("firewall") + texte)


def lire(client, nom, chemin):
    return client.app.state.incus.pull_file(nom, chemin)


def sha(client, nom):
    return {s["kind"]: s["sha256"] for s in client.get(f"/v1/sparks/{nom}/suggestions").json()["suggestions"]}["firewall"]


def regles(client, nom):
    return [(r["protocol"], r["ports"], r["destination"], r["origin"]) for r in
            client.get(f"/v1/sparks/{nom}/egress").json()["rules"]]


SMTP = {"protocol": "tcp", "ports": "587", "label": "Relais SMTP."}
BASE = {"protocol": "tcp", "ports": "5432", "destination": "203.0.113.10/32", "label": "Base gérée."}


# --- la paire ---------------------------------------------------------------------------------------

def test_firewall_est_la_huitieme_paire_et_n_ajoute_que():
    assert suggestions.definition("firewall")["reel"] == "/etc/spark/firewall"
    assert suggestions.chemin("firewall") == "/etc/spark/firewall.?"
    entete = suggestions.entete("firewall")
    assert "AJOUTÉ aux sorties du Spark. Rien n'est jamais retiré." in entete
    assert "REMPLACE" not in entete
    # L'en-tête apprend la grammaire, ce qui est refusé, et l'étiquette.
    for attendu in ("<tcp|udp> <ports> [<destination>]", "Pas de nom de domaine, pas d'IPv6",
                    "Connection refused", "EXPIRE", "JUSTE AU-DESSUS", "tcp 5432 203.0.113.10"):
        assert attendu in entete, attendu


def test_le_fichier_reel_dit_l_etat_le_socle_en_commentaire_et_les_regles_en_lignes():
    texte = suggestions.rendre_sortie({
        "filtered": False,
        "socle": [{"protocol": "tcp", "ports": "443", "destination": None, "label": "HTTPS"}],
        "rules": [{"protocol": "tcp", "ports": "5432", "destination": "203.0.113.10/32", "label": "Base gérée."}]})
    lignes = texte.splitlines()
    assert "# SORTIE NON FILTRÉE : tout sort. Si le propriétaire la filtre, seul ce qui suit passera." in lignes
    assert "#   tcp 443   — HTTPS" in lignes
    assert lignes[-2:] == ["# Base gérée.", "tcp 5432 203.0.113.10/32"]
    # Les SEULES lignes non commentées sont les règles du Spark : le socle ne se redemande pas.
    assert [l for l in lignes if l and not l.startswith("#")] == ["tcp 5432 203.0.113.10/32"]


def test_la_cellule_porte_le_fichier_reel_et_sa_proposition_vide(client):
    nom = creer(client)
    client.get(f"/v1/sparks/{nom}/suggestions")
    assert "# SORTIE FILTRÉE" in lire(client, nom, "/etc/spark/firewall")
    assert suggestions.vide("firewall", lire(client, nom, "/etc/spark/firewall.?")) is True


def test_un_geste_de_la_console_reecrit_le_fichier_reel(client):
    nom = creer(client)
    client.get(f"/v1/sparks/{nom}/suggestions")
    assert client.post(f"/v1/sparks/{nom}/egress", json=SMTP).status_code == 201
    assert "tcp 587" in lire(client, nom, "/etc/spark/firewall").splitlines()


# --- accepter ----------------------------------------------------------------------------------------

def test_une_proposition_ne_pose_rien_tant_qu_elle_n_est_pas_acceptee(client):
    nom = creer(client)
    deposer(client, nom, "# Relais SMTP.\ntcp 587\n")
    lue = {s["kind"]: s for s in client.get(f"/v1/sparks/{nom}/suggestions").json()["suggestions"]}["firewall"]
    assert lue["present"] is True
    assert regles(client, nom) == []


def test_accepter_pose_par_le_chemin_normal_marque_l_origine_et_vide_le_fichier(client):
    nom = creer(client)
    deposer(client, nom, "# Relais SMTP.\ntcp 587\n# Base gérée.\ntcp 5432 203.0.113.10\n")
    r = client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply",
                    json={"sha256": sha(client, nom), "entries": [SMTP, BASE]})
    assert r.status_code == 200, r.text
    assert r.json()["cleared"] is True and len(r.json()["rules"]) == 2 and r.json()["already_open"] == []
    assert sorted(regles(client, nom)) == [("tcp", "5432", "203.0.113.10/32", "suggestion"),
                                           ("tcp", "587", None, "suggestion")]
    spark_id = client.get(f"/v1/sparks/{nom}").json()["id"]
    assert len(client.app.state.incus.acls[f"spark-sortie-{spark_id}"]["egress"]) == 2
    # Le fichier voisin dit laquelle des décisions a été prise (§55.5.1).
    assert "tcp 587" in lire(client, nom, "/etc/spark/firewall").splitlines()
    assert suggestions.vide("firewall", lire(client, nom, "/etc/spark/firewall.?")) is True


def test_ce_qui_est_deja_ouvert_est_dit_et_n_est_pas_redouble(client):
    nom = creer(client)
    deposer(client, nom, "tcp 443\ntcp 587\n")
    r = client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply", json={
        "sha256": sha(client, nom), "entries": [{"protocol": "tcp", "ports": "443"}, SMTP]})
    assert r.status_code == 200, r.text
    assert [x["id"] for x in r.json()["already_open"]] == ["socle-tcp-443"]
    assert regles(client, nom) == [("tcp", "587", None, "suggestion")]


def test_une_ligne_refusable_refuse_tout_et_ne_consomme_pas_la_proposition(client):
    nom = creer(client)
    deposer(client, nom, "tcp 587\ntcp 80 10.77.0.20\n")
    r = client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply", json={
        "sha256": sha(client, nom), "entries": [SMTP, {"protocol": "tcp", "ports": "80", "destination": "10.77.0.20"}]})
    assert r.status_code == 422, r.text
    assert r.json()["detail"]["error"] == "egress_refused" and "réseau des Sparks" in r.json()["detail"]["message"]
    assert regles(client, nom) == [], "la première ligne, valide, n'est PAS à moitié posée"
    assert suggestions.vide("firewall", lire(client, nom, "/etc/spark/firewall.?")) is False


def test_un_refus_d_incus_est_rendu_rien_n_est_pose_et_la_proposition_reste(client):
    nom = creer(client)
    deposer(client, nom, "tcp 587\n")
    client.app.state.incus.fail_next["put_network_acl"] = "Incus : ACL refusée"
    r = client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply", json={"sha256": sha(client, nom), "entries": [SMTP]})
    assert r.status_code == 502 and r.json()["detail"]["error"] == "incus_failed"
    assert regles(client, nom) == []
    assert suggestions.vide("firewall", lire(client, nom, "/etc/spark/firewall.?")) is False


def test_accepter_ne_retire_aucune_sortie_deja_ouverte(client):
    nom = creer(client)
    assert client.post(f"/v1/sparks/{nom}/egress", json={"protocol": "udp", "ports": "51820"}).status_code == 201
    deposer(client, nom, "tcp 587\n")
    client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply", json={"sha256": sha(client, nom), "entries": [SMTP]})
    assert sorted(regles(client, nom)) == [("tcp", "587", None, "suggestion"), ("udp", "51820", None, "console")]


def test_une_entree_qui_n_est_pas_une_sortie_est_refusee(client):
    nom = creer(client)
    deposer(client, nom, "tcp 587\n")
    assert client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply",
                       json={"sha256": sha(client, nom), "entries": ["tcp 587"]}).status_code == 422


def test_un_spark_protege_refuse_l_acceptation_par_requete_directe(client):
    """CLAUDE.md §10 : la règle est dans le serveur, éprouvée avec le vrai mot de passe de protection."""
    nom = creer(client)
    deposer(client, nom, "tcp 587\n")
    empreinte = sha(client, nom)
    assert client.post(f"/v1/sparks/{nom}/protection", json={"password": "garde"}).status_code == 200
    r = client.post(f"/v1/sparks/{nom}/suggestions/firewall/apply", json={"sha256": empreinte, "entries": [SMTP]})
    assert r.status_code == 423 and r.json()["detail"]["error"] == "spark_protected"
    assert regles(client, nom) == []
