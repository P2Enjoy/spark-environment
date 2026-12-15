"""@verifies docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 (toute commande vers un
            Spark porte `HostKeyAlias=spark-<id>`), §81.3 (l'identifiant, pas
            l'adresse), §81.4 (un identifiant hors motif ne compose rien),
            §44.9.2, §44.9.8 (`ssh_commands`), §17.4 (le fragment)

Ce que ces preuves gardent : deux Forges ont le même réseau privé, et le registre
reprend les adresses libérées (§15.3). Une commande qui ne nomme que l'adresse fait
retenir par OpenSSH la clé d'hôte sous cette adresse, et deux cellules différentes
s'y écrasent (§81.1). La commande doit donc nommer la cellule par son identifiant.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from sparkd import briefing
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024**3
ID_A = "5f3a9c0e1b2d4f6a8c0e1b2d"
ID_B = "0a1b2c3d4e5f60718293a4b5"

CLE_PUBLIQUE = ("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILklM4dl9E+GCZog4f8+fV4q3f"
                "R0CvBnyFDMmDcrFbYT poste")

_CELLULE = {
    "name": "cellule", "ipv4_address": "10.77.0.17", "protected": False,
    "cpu_mode": "shared", "cpu_reservation": 0.5,
    "memory_reservation_bytes": GIO, "storage_bytes": 5 * GIO,
    "network_reservation_bps": 10_000_000, "docker_enabled": 1,
}


def _modele(mode: str = "rootless") -> dict:
    releve = {
        "observed_at": "2026-12-15T08:00:00+00:00", "openssh_version": "1:9",
        "docker_version": "5:29", "compose_version": "2.40",
        "docker_mode": mode, "managed_items": []}
    return briefing.modele(
        _CELLULE, forge_public_address="", routes=[], ports=[], environment=[],
        bootstrap=releve, written_at="2026-12-15T08:00:00+00:00")


# --- L'alias ----------------------------------------------------------------


def test_l_alias_est_celui_de_l_identifiant():
    assert briefing.alias_cle_hote(ID_A) == f"spark-{ID_A}"


def test_un_identifiant_hors_motif_ne_donne_AUCUN_alias():
    """§81.4 : l'alias entre dans une ligne collée dans un shell."""
    for piege in (None, "", "A1B2", "a b", "a;rm -rf /", "$(id)", "-oProxyCommand=x",
                  "-abc", "a" * 65, 42):
        assert briefing.alias_cle_hote(piege) is None, piege


# --- Les commandes ----------------------------------------------------------


def test_chaque_porte_porte_l_alias_de_SON_spark():
    entrees = briefing.entrees_ssh(_modele(), "ops@forge.test:2222", spark_id=ID_A)
    assert [e["command"] for e in entrees] == [
        f"ssh -o HostKeyAlias=spark-{ID_A} -J ops@forge.test:2222 root@10.77.0.17",
        f"ssh -o HostKeyAlias=spark-{ID_A} -J ops@forge.test:2222 spark-docker@10.77.0.17",
    ]
    direct = briefing.entrees_ssh(_modele("enracine"), None, direct=True, spark_id=ID_A)
    assert [e["command"] for e in direct] == [
        f"ssh -o HostKeyAlias=spark-{ID_A} root@10.77.0.17"]


def test_meme_adresse_deux_identifiants_DEUX_noms_de_cle():
    """Le cas mesuré au §81.1 : deux Forges, une adresse, deux cellules."""
    a = briefing.commande_ssh(_modele(), "ops@a.test", spark_id=ID_A)
    b = briefing.commande_ssh(_modele(), "ops@b.test", spark_id=ID_B)
    assert f"HostKeyAlias=spark-{ID_A}" in a
    assert f"HostKeyAlias=spark-{ID_B}" in b


def test_sans_identifiant_valide_AUCUNE_commande_jamais_une_sans_alias():
    """§81.4 : retomber sur l'adresse seule reviendrait au défaut, en silence."""
    for piege in (None, "", "a b", "$(id)"):
        entrees = briefing.entrees_ssh(_modele(), "ops@forge.test", spark_id=piege)
        assert all(e["command"] is None for e in entrees), piege
        assert briefing.commande_ssh(_modele(), None, direct=True, spark_id=piege) is None
        texte = briefing.dossier(_modele(), jump="ops@forge.test", spark_id=piege)
        assert "ssh -J" not in texte and "root@10.77.0.17" not in texte, piege


# --- La route et le fragment ------------------------------------------------


def _client(tmp_path) -> TestClient:
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "c.db"),
                                         "SPARKD_DRIVER": "fake"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    return client


def _creer(client: TestClient, nom: str) -> dict:
    assert client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return client.get(f"/v1/sparks/{nom}").json()


def test_la_route_briefing_et_le_dossier_portent_l_alias_du_registre(tmp_path):
    client = _client(tmp_path)
    spark = _creer(client, "devis")
    corps = client.get("/v1/sparks/devis/briefing",
                       params={"jump": "ops@forge.test:2222"}).json()
    attendu = (f"ssh -o HostKeyAlias=spark-{spark['id']} -J ops@forge.test:2222 "
               f"root@{spark['ipv4_address']}")
    assert corps["ssh_commands"][0]["command"] == attendu
    assert f"```sh\n{attendu}\n```" in corps["markdown"]
    # La section 0 écrit les `.?` par la MÊME entrée.
    assert f"{attendu} \"cat > '" in corps["markdown"]
    # Le fragment du dossier, comme celui de la route.
    assert f"    HostKeyAlias spark-{spark['id']}\n" in corps["markdown"] + "\n"


def test_le_fragment_ssh_config_porte_l_alias(tmp_path):
    client = _client(tmp_path)
    spark = _creer(client, "devis")
    fragment = client.get("/v1/sparks/devis/ssh-config").json()["config"]
    assert fragment == (
        "Host devis\n"
        f"    HostName {spark['ipv4_address']}\n"
        f"    HostKeyAlias spark-{spark['id']}\n"
        "    User root\n"
        "    ProxyJump spark-host\n")


def test_deux_sparks_du_registre_ont_deux_alias(tmp_path):
    client = _client(tmp_path)
    a, b = _creer(client, "alpha"), _creer(client, "beta")
    assert a["id"] != b["id"]
    ca = client.get("/v1/sparks/alpha/briefing", params={"jump": "f.test"}).json()
    cb = client.get("/v1/sparks/beta/briefing", params={"jump": "f.test"}).json()
    assert f"spark-{a['id']}" in ca["ssh_commands"][0]["command"]
    assert f"spark-{b['id']}" in cb["ssh_commands"][0]["command"]
