"""@verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (`GET/PUT /v1/backup/target`, `verify`, `disable`,
           `enable` ; toutes les écritures gardées par le mot de passe), §67.4 (`key/confirm`, `key/reveal`) ·
           CLAUDE.md §10 (« une règle d'accès se vérifie par une requête directe qui contourne l'interface »),
           §20 (aucun secret dans une réponse, le journal ou un log)

Chaque refus est prouvé par la REQUÊTE DIRECTE, avec le vrai registre et un vrai MinIO : masquer un bouton ou
désactiver un champ n'est qu'une aide d'interface. Ce qu'on cherche aussi est ce qui NE doit PAS sortir : on
lit chaque réponse, en texte, à la recherche de la clé secrète, de la clé de sauvegarde et du mot de passe.
"""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, environnement, sauvegarde_chiffrement as chiffrement
from sparkd.app import create_app
from sparkd.config import load

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk161-pytest-api")
    m = s3.demarrer("spk161-pytest-api")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def client(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "p.db"), "SPARKD_DRIVER": "fake",
              "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    c = TestClient(create_app(load(source)))
    c.post("/v1/forge/sync")
    yield c
    audit.set_canal(None)


def destination(minio, **sur):
    return {"endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET, "addressing": "path",
            "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1], **sur}


def configurer(client, minio, mot=MOT, **sur):
    return client.put("/v1/backup/target", json={"password": mot, **destination(minio, **sur)})


def secrets_connus(reponse_cle: str | None = None) -> list[str]:
    liste = [s3.ADMIN[1], MOT]
    if reponse_cle:
        liste += [reponse_cle, reponse_cle.replace("-", ""), chiffrement.lire_cle(reponse_cle).hex()]
    return liste


def sans_secret(texte: str, *secrets: str) -> None:
    for secret in secrets:
        assert secret not in texte, f"{secret[:6]}… sort dans une réponse"


# --- la lecture ------------------------------------------------------------------------------------------------


def test_la_lecture_dit_qu_il_n_y_a_aucune_destination_sans_secret(client):
    r = client.get("/v1/backup/target")
    assert r.status_code == 200 and r.json()["state"] == "non_configuree" and r.json()["secret_set"] is False
    assert r.json()["forge_uid"] and len(r.json()["forge_uid"]) == 32


# --- le garde : chaque écriture, par requête directe --------------------------------------------------------------


def test_aucune_ecriture_ne_passe_sans_le_mot_de_passe_requete_directe(client, minio):
    """Le refus est SERVEUR : ce qu'un script ferait en contournant l'écran."""
    assert configurer(client, minio).status_code == 200
    avant = client.get("/v1/backup/target").json()
    gestes = [
        ("put", "/v1/backup/target", {**destination(minio, prefix="detournee")}),
        ("post", "/v1/backup/target/disable", {}),
        ("post", "/v1/backup/target/enable", {}),
        ("post", "/v1/backup/target/verify", {}),
        ("post", "/v1/backup/target/key/reveal", {}),
        ("post", "/v1/backup/target/key/confirm", {"key": "A"}),
    ]
    for methode, chemin, corps in gestes:
        for mot in (None, "", "mauvais"):
            r = getattr(client, methode)(chemin, json={**corps, **({"password": mot} if mot is not None else {})})
            assert r.status_code == 403, (chemin, mot, r.status_code, r.text)
            assert r.json()["detail"]["error"] == "backup_password"
    assert client.get("/v1/backup/target").json() == avant, "aucun refus ne change quoi que ce soit"


def test_le_premier_usage_pose_le_mot_de_passe_et_le_suivant_le_reclame(client, minio):
    assert configurer(client, minio, mot="").status_code == 403           # rien n'est posé : on le demande
    assert client.get("/v1/backup/target").json()["guard_set"] is False
    assert configurer(client, minio).status_code == 200
    assert client.get("/v1/backup/target").json()["guard_set"] is True
    assert configurer(client, minio, mot="autre", prefix="x").status_code == 403
    assert configurer(client, minio, prefix="x").status_code == 200


# --- la configuration : la batterie, le rapport, le refus -----------------------------------------------------------------


def test_une_configuration_reussie_rend_l_etat_le_rapport_et_la_cle_une_fois_sans_secret(client, minio):
    r = configurer(client, minio)
    assert r.status_code == 200
    corps = r.json()
    assert corps["etat"]["state"] == "a_finaliser" and corps["rapport"]["reussi"] is True
    assert chiffrement.lire_cle(corps["cle"])
    # La clé sort dans CETTE réponse, et seulement pour sa génération.
    assert configurer(client, minio, prefix="suite").json()["cle"] is None
    lecture = client.get("/v1/backup/target").text
    sans_secret(lecture, *secrets_connus(corps["cle"]))
    sans_secret(json.dumps({**corps, "cle": None}), s3.ADMIN[1], MOT)


def test_une_destination_refusee_rend_422_le_rapport_et_ne_change_rien(client, minio):
    r = configurer(client, minio, secret_access_key="mauvaise-cle-secrete")
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["error"] == "backup_destination_refused" and detail["cause"] == "signature"
    assert detail["report"]["reussi"] is False and len(detail["report"]["verdicts"]) == 12
    assert client.get("/v1/backup/target").json()["state"] == "non_configuree"
    sans_secret(r.text, "mauvaise-cle-secrete")


def test_un_champ_inconnu_ou_manquant_est_un_422_qui_le_dit(client, minio):
    r = client.put("/v1/backup/target", json={"password": MOT, **destination(minio), "stockage": "froid"})
    assert r.status_code == 422 and "Champs inconnus" in r.json()["detail"]["message"]
    r = client.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url})
    assert r.status_code == 422 and "manquants" in r.json()["detail"]["message"]


# --- la clé -----------------------------------------------------------------------------------------------------------------------


def test_la_cle_se_retape_puis_se_reaffiche_avec_le_mot_de_passe(client, minio):
    cle = configurer(client, minio).json()["cle"]
    faux = client.post("/v1/backup/target/key/confirm",
                       json={"password": MOT, "key": chiffrement.formater_cle(chiffrement.generer_cle())})
    assert faux.status_code == 422 and client.get("/v1/backup/target").json()["state"] == "a_finaliser"
    ok = client.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": cle.lower()})
    assert ok.status_code == 200 and ok.json()["state"] == "saine" and ok.json()["key"]["confirmed"]
    revele = client.post("/v1/backup/target/key/reveal", json={"password": MOT})
    assert revele.status_code == 200 and revele.json()["cle"] == cle
    sans_secret(ok.text, *secrets_connus(cle))


def test_desactiver_reactiver_et_verifier_par_l_api(client, minio):
    cle = configurer(client, minio).json()["cle"]
    client.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": cle})
    verifie = client.post("/v1/backup/target/verify", json={"password": MOT})
    assert verifie.status_code == 200 and len(verifie.json()["rapport"]["verdicts"]) == 12
    off = client.post("/v1/backup/target/disable", json={"password": MOT})
    assert off.status_code == 200 and off.json()["state"] == "desactivee"
    assert client.post("/v1/backup/target/disable", json={"password": MOT}).status_code == 409
    assert client.post("/v1/backup/target/verify", json={"password": MOT}).status_code == 409
    on = client.post("/v1/backup/target/enable", json={"password": MOT})
    assert on.status_code == 200 and on.json()["state"] == "saine"


def test_les_gestes_sans_destination_sont_un_409_et_n_arment_pas_le_garde(client):
    for chemin in ("disable", "verify", "enable", "key/reveal"):
        r = client.post(f"/v1/backup/target/{chemin}", json={"password": MOT})
        assert r.status_code == 409 and r.json()["detail"]["error"] == "backup_state", chemin
    assert client.get("/v1/backup/target").json()["guard_set"] is False


# --- le journal ----------------------------------------------------------------------------------------------------------------------


def test_le_journal_dit_les_gestes_et_ne_porte_aucun_secret(client, minio):
    cle = configurer(client, minio).json()["cle"]
    client.post("/v1/backup/target/key/reveal", json={"password": MOT})
    client.post("/v1/backup/target/disable", json={"password": MOT})
    journal = client.get("/v1/audit", params={"limit": 100})
    lignes = journal.json()["entries"] if isinstance(journal.json(), dict) and "entries" in journal.json() else journal.json()
    actions = {l["action"] for l in lignes}
    assert {"backup.configure", "backup.key_reveal", "backup.disable"} <= actions
    sans_secret(journal.text, *secrets_connus(cle))
    assert minio.url not in journal.text, "ni l'URL complète du S3, ni son chemin"


# --- la sonde, par le fil de l'application -----------------------------------------------------------------------------------------------


def test_le_fil_de_la_sonde_fait_son_pas_et_range_le_resultat(client, minio):
    configurer(client, minio)
    sonde = client.app.state.sonde_sauvegarde
    assert sonde.un_pas() is None, "pas à l'échéance : il ne fait rien"
    # À l'échéance : on recule `next_check_at` dans le registre, comme le temps le ferait.
    import sqlite3
    base = sqlite3.connect(client.app.state.config.database)
    base.execute("UPDATE backup_target SET next_check_at = '2000-01-01T00:00:00Z'")
    base.commit()
    base.close()
    assert sonde.un_pas()["reussi"] is True and sonde.erreurs == 0
    assert client.get("/v1/backup/target").json()["last_check_at"] >= "2026"


def test_le_fil_de_la_sonde_survit_a_une_panne_et_la_compte(client, minio):
    sonde = client.app.state.sonde_sauvegarde
    sonde._ouvrir = lambda: (_ for _ in ()).throw(RuntimeError("registre indisponible"))
    assert sonde.un_pas() is None and sonde.erreurs == 1


def test_le_fil_est_lance_et_arrete_avec_l_application(tmp_path):
    source = {"SPARKD_DB": str(tmp_path / "v.db"), "SPARKD_DRIVER": "fake",
              "SPARKD_SECRET_KEY_FILE": str(tmp_path / "cle")}
    with TestClient(create_app(load(source))) as c:
        assert c.app.state.sonde_sauvegarde.is_alive()
        sonde = c.app.state.sonde_sauvegarde
    sonde.join(timeout=5)
    assert not sonde.is_alive()
    audit.set_canal(None)
