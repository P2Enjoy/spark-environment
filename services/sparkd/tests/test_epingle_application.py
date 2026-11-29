"""@verifies docs/BACKLOG.md#SPK-166 (défaut trouvé en écrivant la récupération : un Spark `shared-pinned` ne s'applique pas) · docs/DAT.md §7.4 ter (la découpe des cœurs
           et la reconfiguration du pool partagé), §12.1.2 (une absence rapportée est une `InstanceAbsente`, distincte d'une panne)

`shared-pinned` est un mode du pool partagé ET un mode à cœurs attribués : à l'application, `carve` retire ses cœurs au pool puis reconfigure TOUS les Sparks partagés — le
nouveau compris, dont la cellule n'existe pas encore. Cette absence n'est pas une panne : elle ne doit pas interrompre l'application (la cellule naît ensuite avec son cpuset).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import audit
from sparkd.app import create_app
from sparkd.config import load


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "e.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    yield c
    audit.set_canal(None)


def spec(nom, **extra):
    return {"name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25, "memory_bytes": 2 * 1024**3,
            "network_bps": 100_000_000, "storage_bytes": 10 * 1024**3, **extra}


def test_un_spark_partage_epingle_s_applique_et_sa_cellule_naît_avec_ses_coeurs(client):
    assert client.post("/v1/sparks", json=spec("epingle", cpu_mode="shared-pinned", cpu_cores=1)).status_code == 201
    r = client.post("/v1/sparks/epingle/apply")
    assert r.status_code in (200, 201), r.text
    assert "epingle" in [i["name"] for i in client.app.state.incus.instances()], "la cellule existe"
    assert client.app.state.incus.created["epingle"]["config"].get("limits.cpu"), "et porte ses cœurs"


def test_les_autres_sparks_partages_sont_toujours_reconfigures_quand_un_epingle_arrive(client):
    assert client.post("/v1/sparks", json=spec("voisin")).status_code == 201
    assert client.post("/v1/sparks/voisin/apply").status_code in (200, 201)
    avant = client.app.state.incus.created["voisin"]["config"].get("limits.cpu")
    assert client.post("/v1/sparks", json=spec("epingle", cpu_mode="shared-pinned", cpu_cores=1)).status_code == 201
    assert client.post("/v1/sparks/epingle/apply").status_code in (200, 201)
    apres = client.app.state.incus.created["voisin"]["config"].get("limits.cpu")
    assert apres and apres != avant, "le pool partagé a perdu un cœur : le voisin est reconfiguré, l'absence du nouveau n'a rien interrompu"
