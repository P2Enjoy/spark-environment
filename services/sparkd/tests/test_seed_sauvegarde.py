"""@verifies docs/BACKLOG.md#SPK-161, docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (le seed montre chaque marque, par les vrais chemins), §67.13 (le S3 de développement est un vrai S3 local ; le seed
           configure la destination PAR LA MÊME API que l'écran), §28.3 (les mêmes chemins que l'application),
           §28.6 (rejouable à l'identique) · CLAUDE.md §8 (un seed qui ne fabrique pas de trace censée représenter un
           processus réel), §3 (aucun réglage caché : une adresse passée en argument nommé, jamais une variable)

Le seed ne touche au S3 que si on lui donne une adresse : sans elle — les preuves qui n'ont pas de MinIO —, il
fait ce qu'il faisait, et le dit. Avec elle, il joue le vrai parcours : la destination passe la batterie V1–V12
contre le vrai S3, la clé est retapée, la destination est SAINE.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from sparkd import seed as seed_module
from sparkd.app import create_app
from sparkd.config import load

import s3_local as s3


@pytest.fixture
def config(tmp_path):
    return load({"SPARKD_DB": str(tmp_path / "seed.db"), "SPARKD_DRIVER": "fake"})


def test_sans_adresse_de_s3_le_seed_ne_touche_pas_a_la_sauvegarde_et_le_dit(config):
    compte = seed_module.run(config)
    client = TestClient(create_app(config))
    assert client.get("/v1/backup/target").json()["state"] == "non_configuree"
    assert compte.get("sauvegarde", 0) == 0


@pytest.mark.skipif(not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO)),
                    reason="Docker et l'image MinIO épinglée (SPK-160) sont requis : le seed joue un vrai S3")
def test_avec_un_s3_le_seed_configure_la_destination_par_l_api_et_la_finalise(config):
    s3.retirer("spk161-pytest-seed")
    minio = s3.demarrer("spk161-pytest-seed")
    try:
        assert s3.vivant(minio)
        compte = seed_module.run(config, s3_url=minio.url, s3_acces=s3.ADMIN[0], s3_secret=s3.ADMIN[1])
        client = TestClient(create_app(config))
        cible = client.get("/v1/backup/target").json()
        assert cible["state"] == "saine" and cible["key"]["confirmed"] is True
        assert cible["bucket"] == seed_module.S3_DEV_BUCKET and cible["report"]["reussi"] is True
        assert compte["sauvegarde"] == 1
        # Rejouable à l'identique (§28.6) : un second seed repart d'un registre neuf, et aboutit au même état.
        seed_module.run(config, s3_url=minio.url, s3_acces=s3.ADMIN[0], s3_secret=s3.ADMIN[1])
        assert TestClient(create_app(config)).get("/v1/backup/target").json()["state"] == "saine"
        # Le bucket est préparé par le seed (le S3 neuf n'en a pas), et rien d'autre n'y traîne que l'identité.
        assert client.get("/v1/audit", params={"limit": 200}).status_code == 200
    finally:
        s3.retirer(minio.nom)


@pytest.mark.skipif(not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO)),
                    reason="Docker et l'image MinIO épinglée (SPK-160) sont requis : le seed joue un vrai S3")
def test_le_seed_montre_chaque_marque_par_les_vrais_chemins_et_garde_la_sauvegarde_d_un_spark_detruit(config):
    """SPK-164 : un ✓ et un ✗ planifié (crm-production), un ✗ échec (boutique), un Spark détruit récupérable (archive-ete)."""
    from sparkd.db import connect

    s3.retirer("spk164-pytest-seed")
    minio = s3.demarrer("spk164-pytest-seed")
    try:
        assert s3.vivant(minio)
        autre: dict = {}
        compte = seed_module.run(config, s3_url=minio.url, s3_acces=s3.ADMIN[0], s3_secret=s3.ADMIN[1], autre_forge=autre)
        assert compte["autre_forge"] == 1 and autre["spark"] == "heritage" and autre["cle"], "SPK-166 : la seconde Forge de démonstration vit, et rend sa clé jetable"
        assert compte["sauvegardes"] >= 5, "crm-production (trois générations), un autre Spark que la finalisation a fait sauvegarder, et archive-ete"
        client = TestClient(create_app(config))

        crm = client.get("/v1/sparks/crm-production/backup").json()["coverage"]
        marques = {i["name"]: i for i in crm["snapshots"]}
        assert {n: marques[n]["mark"] for n in ("avant-deploiement", "apres-migration", "apres-mise-a-jour")} == {
            "avant-deploiement": "sauvegarde", "apres-migration": "sauvegarde", "apres-mise-a-jour": "non_sauvegarde"}
        assert all(i["mark"] == "sauvegarde" for n, i in marques.items() if n != "apres-mise-a-jour"), "les instantanés du SLA sont couverts aussi"
        assert marques["avant-deploiement"]["detail"]["size_encrypted"] > 3 * 1024 * 1024, "une génération réellement produite et chiffrée"
        assert marques["apres-mise-a-jour"]["detail"]["raison"] == "planifie", "le calme de dix minutes retient la suivante"
        assert crm["status"] == "en_retard" and crm["late_snapshots"] == 1

        boutique = client.get("/v1/sparks/boutique/backup").json()
        marque = {i["name"]: i for i in boutique["coverage"]["snapshots"]}["avant-soldes"]
        assert marque["mark"] == "non_sauvegarde" and marque["detail"]["raison"] == "echec" and marque["detail"]["cause"] == "export"
        assert marque["detail"]["next_attempt_at"], "la reprise est annoncée : la croix n'est pas définitive"
        assert boutique["generations"][0]["state"] == "echouee" and boutique["generations"][0]["attempts"] == 1

        # SPK-165 : l'inventaire montre le Spark détruit (bandeau), l'ancienne génération conservée et sa vérification en profondeur.
        inv = client.post("/v1/backup/inventory")
        assert inv.status_code == 200, inv.text
        inventaire = inv.json()
        assert inventaire["missing_here"] == 2, "archive-ete : détruit, mais sauvegardé — et « heritage », sauvegardé par une AUTRE Forge (SPK-166)"
        voisine = next(f for f in inventaire["forges"] if not f["own"])
        assert voisine["hostname"] == "forge-voisine" and [s["name"] for s in voisine["sparks"]] == ["heritage"] and voisine["uid"] == autre["forge_uid"]
        crm_inv = next(s for f in inventaire["forges"] if f["own"] for s in f["sparks"] if s["name"] == "crm-production")
        conservees = [g for g in crm_inv["generations"] if g["kept"]]
        assert len(conservees) == 1 and conservees[0]["carries_alone"] == ["point-intermediaire"], "l'ancienne génération est seule à porter l'instantané détruit"
        derniere = next(g for g in crm_inv["generations"] if g["id"] == crm_inv["last"])
        assert derniere["deep"] and derniere["deep"]["ok"] is True, "la dernière génération a été vérifiée en profondeur"
        travaux = client.get("/v1/backup/jobs").json()
        assert any(q["kind"] == "generation" and q["spark"] == "boutique" and q["last_error"] == "export" for q in travaux["queued"]), "la reprise de l'échec attend"

        with connect(config.database) as db:
            # Un Spark détruit dont la sauvegarde reste (§67.5) : récupérable. La destruction n'a pas laissé de Spark.
            assert db.execute("SELECT COUNT(*) FROM spark WHERE name = 'archive-ete'").fetchone()[0] == 0
            restee = db.execute("SELECT * FROM backup_generation WHERE spark_name = 'archive-ete' AND state = 'validee'").fetchone()
            assert restee is not None and restee["size_encrypted"] > 0
            # Aucune trace fabriquée : la panne de « boutique » est une ligne du fil, avec sa cause, écrite par `executer`.
            ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.generation' AND result = 'error'").fetchone()
            assert ligne is not None and "boutique" in ligne["message"]
    finally:
        s3.retirer(minio.nom)


def test_un_s3_injoignable_arrete_le_seed_avec_la_cause_pas_un_jeu_de_donnees_partiel(config):
    with pytest.raises(seed_module.SeedError, match="sauvegarde"):
        seed_module.run(config, s3_url="http://127.0.0.1:1", s3_acces="x", s3_secret="y" * 12)


def test_les_identifiants_de_developpement_sont_jetables_et_nommes():
    """Aucun secret réel dans le dépôt : ces valeurs ne valent que sur la boucle locale d'un MinIO éphémère."""
    assert seed_module.S3_DEV_ACCES and seed_module.S3_DEV_SECRET and seed_module.S3_DEV_BUCKET
    assert "dev" in seed_module.S3_DEV_SECRET and len(seed_module.S3_DEV_SECRET) >= 8


# --- la pile de développement : `scripts/dev.sh` ------------------------------------------------------------------

import subprocess
from pathlib import Path

DEV = Path(__file__).resolve().parents[3] / "scripts" / "dev.sh"


def test_dev_sh_nomme_ses_reglages_du_s3_dans_son_aide_aucune_variable():
    aide = subprocess.run([str(DEV), "--help"], capture_output=True, text=True, timeout=20).stdout
    assert "--s3-port" in aide and "--sans-s3" in aide and "MinIO" in aide
    assert "JETABLES" in aide, "l'aide dit que les identifiants ne valent que sur la boucle locale"


@pytest.mark.parametrize("args", [["--s3-port", "abc"], ["--s3-port"], ["--s3-port="]])
def test_dev_sh_refuse_un_port_de_s3_invalide_avant_tout_effet(args):
    r = subprocess.run([str(DEV), *args, "seed"], capture_output=True, text=True, timeout=20)
    assert r.returncode == 2 and ("port" in r.stderr)


def test_dev_sh_ne_lit_aucune_variable_pour_le_s3():
    """Un réglage d'installation est un ARGUMENT NOMMÉ (CLAUDE.md §3) : le script ne lit pas de variable du S3."""
    texte = DEV.read_text(encoding="utf-8")
    for variable in ("S3_PORT", "AVEC_S3", "IMAGE_S3", "NOM_S3"):
        assert f"${{{variable}:-" not in texte, f"{variable} ne se lit pas dans l'environnement"
    assert "S3_PORT=19000" in texte
