"""@verifies docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (le manifeste écrit EN DERNIER valide ; un envoi coupé laisse un
           orphelin ignoré ; la règle de remplacement, la suppression manifeste-d'abord), §67.3 (la disposition ; l'envoi par
           parts ; une part annulée ne laisse rien), §67.4 (aucun octet de clair sur le S3), §67.7 (une génération à la fois ;
           l'attente d'espace n'est pas un échec ; les causes typées) · CLAUDE.md §20

Un vrai MinIO, un vrai registre, les vraies primitives de chiffrement, le double d'Incus. Ce qu'on regarde est ce que le
BUCKET contient — lu directement, sans passer par le produit : des octets illisibles, un manifeste qui valide, des parts
annulées — et ce que le registre en dit. **Ce que cette preuve ne dit PAS** : un vrai export Incus (`make forge-vm`).
"""

from __future__ import annotations

import io
import os

import pytest

from sparkd import audit, cible_sauvegarde as cible, destination_s3 as d, environnement, migrations
from sparkd import sauvegarde_chiffrement as chiffrement, sauvegarde_fiche as fiche, sauvegarde_generation as gen
from sparkd.db import connect
from sparkd.incus import FakeIncus

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
CLE_FORGE = os.urandom(32)
MIO = 1024 * 1024
BEAUCOUP = 10**15      # « de la place » : l'espace libre n'est pas l'objet de la plupart des preuves


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk162-pytest-generation")
    m = s3.demarrer("spk162-pytest-generation")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def forge(tmp_path, minio):
    """Un registre avec UN Spark (`crm`) et deux instantanés, une destination SAINE, un double d'Incus qui les porte."""
    db = connect(tmp_path / "g.db")
    migrations.upgrade(db)
    db.execute("INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes, storage_total_bytes,"
               " network_total_bps) VALUES (1, 'forge-de-preuve', 8, 4, 1000, 1000, 1000)")
    db.execute("INSERT INTO spark (id,name,state,image,cpu_mode,cpu_reservation,memory_reservation_bytes,network_reservation_bps,"
               "storage_bytes,incus_name,created_at,updated_at) VALUES ('S1','crm','stopped','images:debian/13','shared',0.5,1,1,1,'crm','x','x')")
    for ident, nom in (("snap-a", "avant"), ("snap-b", "apres")):
        db.execute("INSERT INTO snapshot (id, spark_id, incus_name, created_at, size_bytes, stateful) VALUES (?, 'S1', ?, '2026-11-28T10:00:00Z', 100, 0)",
                   (ident, nom))
    environnement.poser(db, CLE_FORGE, "spark", "S1", "JETON_DE_PREUVE", "secret-qui-ne-doit-pas-fuiter", secret=True)
    incus = FakeIncus(export_octets=0)
    incus.create_instance({"name": "crm", "config": {"limits.cpu": "2"}, "devices": {}, "source": {"alias": "debian/13"}})
    for nom in ("avant", "apres"):
        incus.create_snapshot("crm", nom)
    rendu = cible.configurer(db, CLE_FORGE, {"endpoint_url": minio.url, "region": "us-east-1", "bucket": s3.BUCKET,
                                             "addressing": "path", "access_key_id": s3.ADMIN[0], "secret_access_key": s3.ADMIN[1],
                                             "prefix": f"gen-{os.getpid()}-{id(db) % 10**6}"}, MOT, "console/local")
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "console/local")
    yield db, incus, chiffrement.lire_cle(rendu["cle"]), tmp_path
    audit.set_canal(None)
    db.close()


def reglages(db) -> d.Reglages:
    return cible._reglages(db.execute("SELECT * FROM backup_target").fetchone(), CLE_FORGE)


def client_s3(db):
    return d.creer_client(reglages(db))


def planifier(db, nom="crm") -> str:
    return gen.planifier(db, nom, "console/local")


def jouer(db, incus, ident, **sur):
    return gen.executer(db, incus, CLE_FORGE, ident, espace_libre=lambda: BEAUCOUP, taille_part=5 * MIO, **sur)


def cles(db, extra=""):
    c = client_s3(db)
    prefixe = reglages(db).prefixe_forge(cible.forge_uid(db)) + extra
    return sorted(o["Key"] for o in c.list_objects_v2(Bucket=s3.BUCKET, Prefix=prefixe).get("Contents", []))


def lire(db, cle: str) -> bytes:
    return client_s3(db).get_object(Bucket=s3.BUCKET, Key=cle)["Body"].read()


def export_clair(incus, nom="crm") -> bytes:
    with incus.export_instance(nom) as flux:
        return flux.read()


# --- la génération qui réussit : ce que le BUCKET contient ---------------------------------------------------------------


def test_une_generation_reussie_laisse_un_export_et_un_manifeste_et_rien_de_lisible(forge):
    db, incus, cle, _ = forge
    incus.export_octets = 12 * MIO
    ident = planifier(db)
    rendu = jouer(db, incus, ident)
    assert rendu["etat"] == "validee"
    ligne = db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    assert ligne["state"] == "validee" and ligne["committed_at"] and ligne["step"] is None
    assert ligne["size_plain"] == len(export_clair(incus)) and ligne["size_encrypted"] > ligne["size_plain"]
    assert ligne["key_id"] == chiffrement.identifiant_de_cle(cle) and ligne["spark_name"] == "crm"

    base = f"sparks/crm--S1/{ident}/"
    objets = cles(db, base)
    assert [o.split("/")[-1] for o in objets] == ["export.enc", "manifeste.enc"]
    # LECTURE DIRECTE du bucket : aucun octet de clair (§67.4).
    for objet in objets:
        brut = lire(db, objet)
        # Des aiguilles LONGUES : une de 3 octets apparaît par hasard dans 12 Mio de chiffré aléatoire, et la preuve
        # serait fausse une fois sur deux. (Le nom du Spark est dans la CLÉ de l'objet, en clair, par décision — §67.3.)
        for clair in (b"fake-incus-export", b"limits.cpu", b"secret-qui-ne-doit-pas-fuiter", b"JETON_DE_PREUVE", b"forge-de-preuve"):
            assert clair not in brut, f"{clair!r} est lisible dans {objet.split('/')[-1]}"
        assert brut.startswith(chiffrement.MAGIC)


def test_l_export_chiffre_se_relit_octet_pour_octet_avec_la_cle_et_pas_sans(forge):
    db, incus, cle, _ = forge
    incus.export_octets = 12 * MIO
    ident = planifier(db)
    jouer(db, incus, ident)
    brut = lire(db, f"{reglages(db).prefixe_forge(cible.forge_uid(db))}sparks/crm--S1/{ident}/export.enc")
    sortie = io.BytesIO()
    chiffrement.dechiffrer_flux(cle, "export", ident, io.BytesIO(brut), sortie)
    assert sortie.getvalue() == export_clair(incus), "la restauration reçoit exactement ce que l'export a servi"
    with pytest.raises(chiffrement.ErreurDechiffrement):
        chiffrement.dechiffrer_flux(chiffrement.generer_cle(), "export", ident, io.BytesIO(brut), io.BytesIO())


def test_le_manifeste_valide_et_porte_la_fiche_les_instantanes_et_l_empreinte_du_clair(forge):
    db, incus, cle, _ = forge
    incus.export_octets = MIO
    ident = planifier(db)
    jouer(db, incus, ident)
    brut = lire(db, f"{reglages(db).prefixe_forge(cible.forge_uid(db))}sparks/crm--S1/{ident}/manifeste.enc")
    sortie = io.BytesIO()
    chiffrement.dechiffrer_flux(cle, "manifeste", ident, io.BytesIO(brut), sortie)
    m = fiche.lire_manifeste(sortie.getvalue())
    import hashlib
    assert m["generation_id"] == ident and m["forge"]["hostname"] == "forge-de-preuve"
    assert m["sha256"] == hashlib.sha256(export_clair(incus)).hexdigest()
    assert {s["id"] for s in m["snapshots"]} == {"snap-a", "snap-b"} and m["fiche"]["spark"]["name"] == "crm"
    env = {e["name"]: e["value"] for e in m["fiche"]["env"]}
    assert env["JETON_DE_PREUVE"] == "secret-qui-ne-doit-pas-fuiter", "les secrets voyagent dans le manifeste CHIFFRÉ"
    lignes = db.execute("SELECT snapshot_id FROM backup_generation_snapshot WHERE generation_id = ?", (ident,)).fetchall()
    assert {r[0] for r in lignes} == {"snap-a", "snap-b"}, "la coche d'un instantané se déduit de cette table"


def test_le_manifeste_est_ecrit_en_dernier(forge):
    db, incus, _, _ = forge
    incus.export_octets = MIO
    ecritures = []

    class Espion:
        def __init__(self, vrai): self.vrai = vrai
        def __getattr__(self, nom):
            appel = getattr(self.vrai, nom)
            def enveloppe(*a, **k):
                if nom in ("put_object", "complete_multipart_upload") and "Key" in k:
                    ecritures.append((nom, k["Key"].split("/")[-1]))
                return appel(*a, **k)
            return enveloppe
    ident = planifier(db)
    jouer(db, incus, ident, client_factory=lambda r: Espion(d.creer_client(r)))
    ordre = [c for _, c in ecritures]
    assert ordre.index("export.enc") < ordre.index("manifeste.enc") == len(ordre) - 1, ordre


# --- ce qui échoue : rien de valide, rien de facturé --------------------------------------------------------------------------


def test_un_envoi_coupe_laisse_un_orphelin_ignore_et_ses_parts_annulees(forge):
    db, incus, _, _ = forge
    incus.export_octets = 12 * MIO
    incus.fail_export_after = 7 * MIO         # après la première part de 5 Mio, avant la fin
    ident = planifier(db)
    rendu = jouer(db, incus, ident)
    assert rendu["etat"] == "echouee" and rendu["cause"] == "export"
    ligne = db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    assert ligne["state"] == "echouee" and ligne["error_cause"] == "export" and ligne["committed_at"] is None
    assert cles(db, f"sparks/crm--S1/{ident}/") == [], "ni export ni manifeste : l'orphelin n'existe pas pour le S3"
    ouverts = client_s3(db).list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", [])
    assert [u for u in ouverts if ident in u["Key"]] == [], "les parts sont annulées : rien n'est facturé sans objet"
    assert db.execute("SELECT COUNT(*) FROM backup_generation_snapshot").fetchone()[0] == 0


def test_une_instance_absente_est_une_cause_nommee(forge):
    db, incus, _, _ = forge
    del incus.created["crm"]
    ident = planifier(db)
    rendu = jouer(db, incus, ident)
    assert rendu["etat"] == "echouee" and rendu["cause"] == "instance_absente"
    assert cles(db, f"sparks/crm--S1/{ident}/") == []


def test_une_destination_qui_n_est_pas_saine_refuse_de_planifier(forge):
    db, _, _, _ = forge
    db.execute("UPDATE backup_target SET state = 'a_finaliser'")
    with pytest.raises(gen.GenerationError, match="saine"):
        planifier(db)
    db.execute("UPDATE backup_target SET state = 'desactivee'")
    with pytest.raises(gen.GenerationError, match="saine"):
        planifier(db)


def test_un_spark_inconnu_ne_se_planifie_pas(forge):
    db, _, _, _ = forge
    with pytest.raises(gen.GenerationError, match="introuvable"):
        gen.planifier(db, "n-existe-pas", "x")


def test_faute_d_espace_la_generation_attend_avec_les_deux_chiffres_ce_n_est_pas_un_echec(forge):
    db, incus, _, _ = forge
    ident = planifier(db)
    rendu = gen.executer(db, incus, CLE_FORGE, ident, espace_libre=lambda: 10, estimation=lambda spark: 5_000_000, taille_part=5 * MIO)
    assert rendu["etat"] == "planifiee" and rendu["cause"] == "espace"
    ligne = db.execute("SELECT * FROM backup_generation WHERE id = ?", (ident,)).fetchone()
    assert ligne["state"] == "planifiee" and ligne["error_cause"] == "espace" and ligne["next_attempt_at"]
    assert "5000000" in ligne["error_message"].replace(" ", "").replace(" ", "") or "5 000 000" in ligne["error_message"]
    assert cles(db, f"sparks/crm--S1/{ident}/") == [], "rien n'est exporté tant que la place manque"
    assert db.execute("SELECT COUNT(*) FROM backup_generation WHERE state = 'echouee'").fetchone()[0] == 0


def test_une_seule_generation_a_la_fois_sur_toute_la_forge(forge):
    db, incus, _, _ = forge
    premiere = planifier(db)
    db.execute("UPDATE backup_generation SET state = 'en_cours', step = 'export' WHERE id = ?", (premiere,))
    seconde = gen.planifier(db, "crm", "x")
    assert jouer(db, incus, seconde) is None, "occupée : la plus ancienne demande d'abord, une à la fois"
    assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (seconde,)).fetchone()[0] == "planifiee"


# --- le remplacement (§67.2) : contre le vrai S3 ---------------------------------------------------------------------------------


def objets_de(db, ident):
    return cles(db, f"sparks/crm--S1/{ident}/")


def test_la_nouvelle_generation_qui_porte_les_memes_instantanes_remplace_l_ancienne_apres_validation(forge):
    db, incus, _, _ = forge
    incus.export_octets = MIO
    premiere = planifier(db)
    jouer(db, incus, premiere)
    assert len(objets_de(db, premiere)) == 2
    db.execute("INSERT INTO snapshot (id, spark_id, incus_name, created_at, size_bytes, stateful) VALUES ('snap-c','S1','encore','2026-11-28T11:00:00Z',50,0)")
    incus.create_snapshot("crm", "encore")
    seconde = planifier(db)
    jouer(db, incus, seconde)
    assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (seconde,)).fetchone()[0] == "validee"
    assert objets_de(db, premiere) == [], "{a, b} ⊆ {a, b, c} : l'ancienne est supprimée, APRÈS la validation de la nouvelle"
    assert len(objets_de(db, seconde)) == 2
    assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (premiere,)).fetchone()[0] == "supprimee"


def test_la_restauration_locale_qui_detruit_b_fait_conserver_l_ancienne(forge):
    """Le moment précis où le filet servirait : on restaure `a` localement (ce qui détruit `b`)."""
    db, incus, _, _ = forge
    incus.export_octets = MIO
    premiere = planifier(db)
    jouer(db, incus, premiere)
    db.execute("DELETE FROM snapshot WHERE id = 'snap-b'")           # b n'existe plus ici
    incus.created["crm"]["snapshots"] = [s for s in incus.created["crm"]["snapshots"] if s["name"] != "apres"]
    seconde = planifier(db)
    jouer(db, incus, seconde)
    assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (seconde,)).fetchone()[0] == "validee"
    assert len(objets_de(db, premiere)) == 2, "l'ancienne porte `b` seule : elle est CONSERVÉE, intacte"
    assert db.execute("SELECT state FROM backup_generation WHERE id = ?", (premiere,)).fetchone()[0] == "validee"


def test_la_suppression_d_une_ancienne_ecrit_le_manifeste_d_abord(forge):
    db, incus, _, _ = forge
    incus.export_octets = MIO
    premiere = planifier(db)
    jouer(db, incus, premiere)
    suppressions = []

    class Espion:
        def __init__(self, vrai): self.vrai = vrai
        def __getattr__(self, nom):
            appel = getattr(self.vrai, nom)
            def enveloppe(*a, **k):
                if nom == "delete_object":
                    suppressions.append(k["Key"].split("/")[-1])
                return appel(*a, **k)
            return enveloppe
    seconde = planifier(db)
    jouer(db, incus, seconde, client_factory=lambda r: Espion(d.creer_client(r)))
    purge = [s for s in suppressions if s in ("manifeste.enc", "export.enc")]
    assert purge == ["manifeste.enc", "export.enc"], (
        "le manifeste part D'ABORD : une suppression interrompue laisse un orphelin signalé, jamais une génération qui ment")


# --- le journal ---------------------------------------------------------------------------------------------------------------------


def test_le_journal_dit_la_generation_en_runtime_sans_cle_ni_secret(forge):
    db, incus, cle, _ = forge
    incus.export_octets = MIO
    ident = planifier(db)
    jouer(db, incus, ident)
    ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.generation'").fetchone()
    assert ligne["result"] == "ok" and ligne["actor_class"] == "runtime" and ident in ligne["message"]
    tout = " ".join(str(v) for l in db.execute("SELECT * FROM audit_log") for v in tuple(l))
    for interdit in (cle.hex(), chiffrement.formater_cle(cle), "secret-qui-ne-doit-pas-fuiter", s3.ADMIN[1]):
        assert interdit not in tout
    from sparkd import notification
    assert not notification.notifiable("backup.generation", "ok", "runtime"), "le runtime ne notifie pas (§47.2)"


def test_une_generation_echouee_se_journalise_avec_sa_cause(forge):
    db, incus, _, _ = forge
    del incus.created["crm"]
    ident = planifier(db)
    jouer(db, incus, ident)
    ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.generation'").fetchone()
    assert ligne["result"] == "error" and "instance_absente" in ligne["message"]
