"""@verifies docs/BACKLOG.md#SPK-211 (tranche E) · docs/DAT.md §43.7 bis.1 (la console
lit le `env_file:` de chaque service pour savoir lesquels recréer), §43.7 bis.4 (la case
cochée d'office à l'acceptation, et qu'elle se décoche) · CLAUDE.md §5 (une fonction
qu'un agent doit connaître est nommée dans ce qu'il lit, avec une preuve sur le texte
rendu)

Un agent qui écrit sa pile sans le savoir lirait l'environnement autrement que par
`env_file:` — et ses conteneurs ne seraient jamais signalés « À recréer ». Un agent qui
croirait la recréation garantie après l'acceptation ne vérifierait rien.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from sparkd import briefing
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024**3


def _spark_amorce(tmp_path) -> tuple[TestClient, str]:
    client = TestClient(create_app(load({
        "SPARKD_DB": str(tmp_path / "briefing.db"), "SPARKD_DRIVER": "fake",
        "SPARKD_FORGE_PUBLIC_ADDRESS": "forge.example.test"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    assert client.post("/v1/sparks", json={
        "name": "agent", "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    for geste in ("apply", "start", "bootstrap"):
        assert client.post(f"/v1/sparks/agent/{geste}").status_code == 200
    return client, "agent"


def test_le_dossier_dit_que_l_acceptation_recree_d_office_et_qu_il_ne_faut_pas_y_compter(tmp_path):
    client, nom = _spark_amorce(tmp_path)
    texte = client.get(f"/v1/sparks/{nom}/briefing").json()["markdown"]
    assert "une case **cochée d'office** recrée juste après les conteneurs" in texte
    assert "Il peut la décocher : ne le supposez pas" in texte


def test_le_briefing_et_le_dossier_disent_que_env_file_decide_du_repere(tmp_path):
    client, nom = _spark_amorce(tmp_path)
    dossier = client.get(f"/v1/sparks/{nom}/briefing").json()["markdown"]
    dans_la_cellule = client.app.state.incus.created[nom]["files"][briefing.FICHIER_MARKDOWN]
    for texte in (dossier, dans_la_cellule):
        assert "par quoi la console sait quels conteneurs **recréer**" in texte
        assert "« À recréer »" in texte
