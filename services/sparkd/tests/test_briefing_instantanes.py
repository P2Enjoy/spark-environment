"""Le briefing dit qu'un SLA peut être programmé, et ce qu'un instantané capture — avec ou sans SLA.

@verifies docs/BACKLOG.md#SPK-215 · docs/DAT.md §44.12 bis (les sept définitions de la section « Instantanés »,
          dites dans les deux présentations, avec et sans SLA ; les clés `whole_cell` et `limits` ; la garde « un
          seul disque »), §44.4 (aucun état), §44.6 (un fait, jamais une autorisation), §19.1 à §19.5 (ce qu'est un
          instantané), §74.2 à §74.8 (le SLA, ses bornes, qui le règle), §55.3 (pas de paire `sla.?`)

Le défaut que ces preuves gardent (2026-12-19) : sans SLA, la section se réduisait à « Aucun SLA : ce Spark n'est
pas sauvegardé automatiquement », et un agent qui lisait le dossier raisonnait sur « la façon dont ces systèmes
fonctionnent d'habitude » — fréquence, rétention, emplacement, atomicité par volume. Il ne savait même pas qu'un
Spark PEUT être configuré pour prendre des instantanés.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from sparkd import briefing, cron
from sparkd.app import create_app
from sparkd.config import load
from sparkd.translate import Manifest, translate

from test_briefing import _CELLULE, _RELEVE, _section

GIO = 1024**3

SLA = {"configured": True, "enabled": True, "schedule": "0 3 * * *", "retention_days": 7,
       "retention_count": 3, "description": "Tous les jours à 03:00 (UTC)",
       "last_run_at": "2026-12-19T03:00:09+00:00", "last_status": "ok",
       "snapshots": {"count": 3, "size_bytes": 987654}}

#: Les définitions que le texte doit porter POUR TOUT SPARK (§44.12 bis, points 2 à 6) — chacune est une
#: question que l'agent posait faute de la lire.
DEFINITIONS = (
    # 2. ce qu'un instantané capture, et en combien d'instants
    "toute la cellule", "volumes Docker", "en un seul instant", "un seul disque",
    "pas un point de cohérence applicatif", "arrêt brutal", "mémoire n'est pas capturée", "dump",
    # 3. ce qu'est un SLA
    "Un SLA peut être programmé", "un par Spark", "UTC", f"{cron.ECART_MINIMAL_MINUTES} minutes", "@daily",
    "par âge", "par nombre", "jamais le plus récent", "jamais un instantané manuel", "gèle la prise",
    "retirer ne supprime aucun instantané",
    # 4. qui le règle, et par où
    "la personne", "SLA des instantanés", "POST /v1/sparks/<nom>/sla/preview", "PUT /v1/sparks/<nom>/sla",
    "Spark protégé", "pas de fichier pour le proposer",
    # 5. l'instantané manuel
    "instantané manuel", "POST /v1/sparks/<nom>/snapshots",
    # 6. la restauration
    "Restaurer", "accept_losing_newer",
    # 7. ce qui y figurait déjà
    "SLA_AAAAMMJJ-HHMMSS", "par la Forge", "même pool", "quota disque",
)


def _modele(*, sla=None):
    return briefing.modele(
        {**_CELLULE, "id": "s1", "docker_enabled": 1}, forge_public_address="", environment=[],
        routes=[], ports=[], bootstrap={**_RELEVE, "docker_mode": "enracine"}, sla=sla)


def _instantanes(presentation, model):
    if presentation == "briefing":
        return _section(briefing.markdown(model), "## Instantanés", "\n## ")
    return _section(briefing.dossier(model, jump=None), "### Instantanés", "\n## ")


# --- le modèle -----------------------------------------------------------------------------------------


def test_le_modele_dit_que_la_prise_couvre_toute_la_cellule_et_ses_bornes_viennent_de_cron():
    s = _modele()["snapshots"]
    assert s["whole_cell"] is True
    assert s["limits"] == {"min_gap_minutes": cron.ECART_MINIMAL_MINUTES, "timezone": "UTC"}
    assert s["sla"] is None, "les définitions ne sont pas un SLA : l'absence reste `null`"


def test_les_definitions_sont_les_memes_avec_ou_sans_SLA():
    sans, avec = _modele()["snapshots"], _modele(sla=SLA)["snapshots"]
    assert {k: v for k, v in sans.items() if k != "sla"} == {k: v for k, v in avec.items() if k != "sla"}


# --- la garde : la phrase « en un seul instant » ne survit pas à un second disque ------------------------


@pytest.mark.parametrize("mode", ["shared", "dedicated"])
def test_une_cellule_n_a_QU_UN_disque_sa_racine(mode):
    """`whole_cell` est une constante du briefing : cette preuve échoue dès que la traduction en pose un second."""
    champs = dict(name="crm", image="images:debian/13", cpu_mode=mode, cpu_reservation=1.0,
                  memory_bytes=2 * GIO, network_burst_bps=100_000_000, storage_bytes=10 * GIO)
    config = translate(Manifest(**champs), [0, 1, 2, 3], 4.0,
                       dedicated_cpus=[0, 1] if mode == "dedicated" else None)
    payload = config.as_payload("sparkbr0", "spark")
    disques = [nom for nom, d in payload["devices"].items() if d.get("type") == "disk"]
    assert disques == ["root"], f"un second disque rendrait le briefing faux (§44.12 bis) : {disques}"
    assert payload["devices"]["root"]["path"] == "/"


# --- le rendu : les deux présentations, avec et sans SLA --------------------------------------------------


@pytest.mark.parametrize("presentation", ["briefing", "dossier"])
@pytest.mark.parametrize("sla", [None, SLA], ids=["sans-sla", "avec-sla"])
def test_la_section_porte_toutes_les_definitions(presentation, sla):
    texte = _instantanes(presentation, _modele(sla=sla))
    manque = [d for d in DEFINITIONS if d not in texte]
    assert not manque, f"{presentation} ({'avec' if sla else 'sans'} SLA) ne dit pas : {manque}"


@pytest.mark.parametrize("presentation", ["briefing", "dossier"])
def test_sans_SLA_l_absence_est_nommee_et_n_est_plus_une_impasse(presentation):
    texte = _instantanes(presentation, _modele())
    assert "Aucun SLA : rien ne prend d'instantané automatique de ce Spark." in texte
    assert texte.index("Aucun SLA") < texte.index("Un SLA peut être programmé")
    assert "n'est pas sauvegardé automatiquement" not in texte, "l'ancienne impasse a disparu"


@pytest.mark.parametrize("presentation", ["briefing", "dossier"])
def test_avec_SLA_la_politique_reste_dite_en_clair(presentation):
    texte = _instantanes(presentation, _modele(sla=SLA))
    assert "Tous les jours à 03:00 (UTC)" in texte and "7 jours" in texte and "3 instantanés au plus" in texte
    assert "Aucun SLA" not in texte


@pytest.mark.parametrize("presentation", ["briefing", "dossier"])
def test_aucun_etat_et_aucune_autorisation(presentation):
    model = _modele(sla=SLA)
    texte = _instantanes(presentation, model)
    for perime in ("987654", "03:00:09", "last_status", "ok,"):
        assert perime not in texte, perime
    assert "987654" not in json.dumps(model) and "last_run_at" not in json.dumps(model)
    for permission in ("autorisé", "vous pouvez programmer", "programmez-le"):
        assert permission not in texte.lower(), permission


# --- l'API, contre le vrai registre ----------------------------------------------------------------------


@pytest.fixture
def client(tmp_path):
    app = create_app(load({"SPARKD_DB": str(tmp_path / "i.db"), "SPARKD_DRIVER": "fake"}))
    c = TestClient(app)
    c.post("/v1/forge/sync")
    return c


def _creer(client, nom="crm"):
    assert client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
        "memory_bytes": GIO, "network_bps": 10_000_000, "storage_bytes": 10 * GIO}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    return nom


def test_le_dossier_d_un_Spark_sans_SLA_dit_qu_un_SLA_peut_etre_programme(client):
    nom = _creer(client)
    texte = client.get(f"/v1/sparks/{nom}/briefing").json()["markdown"]
    section = _section(texte, "### Instantanés", "\n## ")
    manque = [d for d in DEFINITIONS if d not in section]
    assert not manque, manque


def test_la_cellule_recoit_les_definitions_et_les_garde_apres_un_SLA(client):
    nom = _creer(client)
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/bootstrap").status_code == 200
    incus = client.app.state.incus
    avant = _section(incus.pull_file(nom, briefing.FICHIER_MARKDOWN) or "", "## Instantanés", "\n## ")
    assert "Un SLA peut être programmé" in avant and "Aucun SLA" in avant
    assert client.put(f"/v1/sparks/{nom}/sla", json={
        "schedule": "0 3 * * *", "retention_days": 7, "enabled": True}).status_code == 200
    apres = _section(incus.pull_file(nom, briefing.FICHIER_MARKDOWN) or "", "## Instantanés", "\n## ")
    assert "Tous les jours à 03:00" in apres and "Un SLA peut être programmé" in apres
    modele = json.loads(incus.pull_file(nom, briefing.FICHIER_JSON))
    assert modele["snapshots"]["whole_cell"] is True
    assert modele["snapshots"]["limits"]["min_gap_minutes"] == cron.ECART_MINIMAL_MINUTES
