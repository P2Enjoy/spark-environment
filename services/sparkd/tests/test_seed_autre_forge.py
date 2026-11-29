"""@verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (livraison D : « le seed fait vivre une seconde Forge réelle » — son registre, son coffre, son Incus de doublon, sa clé —
           qui produit une VRAIE sauvegarde dans le même bucket), §67.13 (le S3 de développement est un vrai S3 local) · CLAUDE.md §8 (le seed démontre chaque fonctionnalité livrée,
           par les mêmes chemins que l'application : rien n'est fabriqué)

Le S3 est un vrai MinIO ; la seconde Forge est une vraie application (`create_app`) qui configure SA destination et produit SA génération par SON fil. La preuve est qu'une Forge
neuve, qui ne la connaît pas, la voit à l'inventaire comme « une autre Forge » et la récupère avec la seule clé que le seed rend.
"""

from __future__ import annotations

import json
import os

import pytest
from fastapi.testclient import TestClient

from sparkd import audit, seed
from sparkd.app import create_app
from sparkd.config import load

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk166-pytest-autre-forge")
    m = s3.demarrer("spk166-pytest-autre-forge")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


def test_la_seconde_forge_du_seed_est_une_vraie_forge_que_l_autre_lit_et_dont_elle_recupere_le_spark(minio, tmp_path):
    prefixe = f"seed-{os.getpid()}"
    autre = seed.faire_vivre_une_autre_forge(minio.url, bucket=s3.BUCKET, acces=s3.ADMIN[0], secret=s3.ADMIN[1], prefixe=prefixe, dossier=tmp_path / "autre")
    assert set(autre) >= {"forge_uid", "hostname", "cle", "spark", "spark_id", "generation"}
    assert autre["spark"] == "heritage" and autre["hostname"] == "forge-voisine"
    assert len(autre["cle"].replace("-", "")) == 56, "la clé de sauvegarde de la seconde Forge, que la personne a gardée ailleurs"
    audit.set_canal(None)

    # une Forge NEUVE, qui ne la connaît pas : elle configure SA destination au même préfixe, et lit l'autre à son inventaire
    dossier = tmp_path / "forge-a"
    dossier.mkdir()
    a = TestClient(create_app(load({"SPARKD_DB": str(dossier / "a.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(dossier / "cle")})))
    a.post("/v1/forge/sync")
    r = a.put("/v1/backup/target", json={"password": MOT, "endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET, "addressing": "path",
                                         "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1], "prefix": prefixe})
    assert r.status_code == 200, r.text
    assert a.post("/v1/backup/target/key/confirm", json={"password": MOT, "key": r.json()["cle"]}).status_code == 200
    inventaire = a.post("/v1/backup/inventory").json()
    voisine = next(f for f in inventaire["forges"] if f["uid"] == autre["forge_uid"])
    assert voisine["own"] is False and voisine["hostname"] == "forge-voisine"
    assert [s["name"] for s in voisine["sparks"]] == ["heritage"] and voisine["sparks"][0]["last"] == autre["generation"]
    assert inventaire["missing_here"] == 1, "le Spark de l'autre Forge est « sauvegardé, et pas sur cette Forge »"

    controles = a.post("/v1/backup/recover/preview", json={"spark_id": autre["spark_id"], "forge_uid": autre["forge_uid"], "read_key": autre["cle"]}).json()
    assert controles["ok"] is True, controles
    r = a.post("/v1/backup/recover", json={"spark_id": autre["spark_id"], "forge_uid": autre["forge_uid"], "read_key": autre["cle"]})
    assert r.status_code == 202, r.text
    import time
    for _ in range(300):
        lu = a.get(f"/v1/backup/recoveries/{r.json()['id']}").json()
        if lu["state"] != "en_cours":
            break
        time.sleep(0.1)
    assert lu["state"] == "terminee", lu
    assert a.get("/v1/sparks/heritage").json()["state"] == "stopped"
    audit.set_canal(None)


def test_la_ligne_de_commande_rend_la_seconde_forge_en_json_sans_rien_d_autre_que_ce_qu_il_faut(minio, tmp_path, capsys):
    prefixe = f"seed-cli-{os.getpid()}"
    code = seed.main(["--autre-forge", minio.url, "--bucket", s3.BUCKET, "--acces", s3.ADMIN[0], "--secret", s3.ADMIN[1], "--prefixe", prefixe, "--dossier", str(tmp_path / "cli")])
    sortie = capsys.readouterr().out.strip().splitlines()[-1]
    assert code == 0
    rendu = json.loads(sortie)
    assert rendu["spark"] == "heritage" and rendu["cle"] and rendu["forge_uid"]
    assert s3.ADMIN[1] not in sortie, "le secret d'accès au S3 ne ressort jamais"
    audit.set_canal(None)
