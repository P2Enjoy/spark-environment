"""@verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (configurer, vérifier, rester vérifiée ; les cinq
           états ; le mot de passe de garde à chaque écriture ; la sonde horaire), §67.4 (la clé : montrée une
           fois, retapée, réaffichée avec le mot de passe ; le bloc de vérification), §67.9 (`backup.configure`,
           `backup.disable`, `backup.key_reveal` notifient) · CLAUDE.md §10 (le refus est appliqué côté serveur),
           §20 (aucun secret dans un journal, une réponse ou le registre)

Le registre est le vrai (migrations, audit chaîné), le S3 est un vrai MinIO, les secrets sont scellés par la
vraie primitive du coffre. Ce qu'on regarde est la **conséquence** : ce que le registre contient, ce que le
S3 reçoit, ce que le journal dit — et ce qui n'y est PAS.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

import pytest

from sparkd import audit, cible_sauvegarde as cible, destination_s3 as d, environnement, migrations, notification
from sparkd import sauvegarde_chiffrement as chiffrement
from sparkd.db import connect

import s3_local as s3

pytestmark = pytest.mark.skipif(
    not (s3.docker_pret() and s3.image_presente(s3.IMAGE_MINIO) and s3.image_presente(s3.IMAGE_MC)),
    reason="Docker et les images MinIO épinglées (SPK-160) sont requis : ces preuves jouent un vrai S3")

MOT = "mot-de-garde-jetable"
CLE_FORGE = os.urandom(32)


@pytest.fixture(scope="module")
def minio():
    s3.retirer("spk161-pytest-cible")
    m = s3.demarrer("spk161-pytest-cible")
    assert s3.vivant(m)
    s3.preparer_comptes(m)
    yield m
    s3.retirer(m.nom)


@pytest.fixture
def db(tmp_path):
    connexion = connect(tmp_path / "c.db")
    migrations.upgrade(connexion)
    connexion.execute(
        "INSERT INTO forge (id, hostname, cpu_threads_total, cpu_cores_total, memory_total_bytes,"
        " storage_total_bytes, network_total_bps) VALUES (1, 'forge-de-preuve', 8, 4, 1000, 1000, 1000)")
    yield connexion
    audit.set_canal(None)
    connexion.close()


def corps(minio, **sur):
    base = dict(endpoint_url=minio.url, region="us-east-1", bucket=s3.BUCKET, addressing="path",
                access_key_id=s3.ADMIN[0], secret_access_key=s3.ADMIN[1])
    return {**base, **sur}


def configurer(db, minio, mot=MOT, **sur):
    return cible.configurer(db, CLE_FORGE, corps(minio, **sur), mot, "console/local")


def toutes_les_chaines(db) -> str:
    """Tout ce que le registre garde, en texte : la cible, le journal. Pour y chercher ce qui ne doit pas y être."""
    morceaux = []
    for table in ("backup_target", "audit_log"):
        for ligne in db.execute(f"SELECT * FROM {table}"):
            morceaux.append(" ".join(str(v) for v in tuple(ligne)))
    return "\n".join(morceaux)


# --- l'état de départ -----------------------------------------------------------------------------------


def test_une_forge_neuve_n_a_aucune_destination_et_c_est_un_fait(db):
    e = cible.etat(db)
    assert e["state"] == "non_configuree" and not e["configured"] and not e["secret_set"] and not e["guard_set"]
    assert e["key"] == {"id": None, "shown": False, "confirmed": False, "shown_at": None, "confirmed_at": None}
    assert e["forge_uid"] and len(e["forge_uid"]) == 32 and e["probe_interval_seconds"] == 3600


def test_sonder_ne_fait_rien_sans_destination(db):
    assert cible.sonder(db, CLE_FORGE, forcer=True) is None


# --- configurer : le mot de passe, la batterie, l'enregistrement ---------------------------------------------------


def test_sans_mot_de_passe_le_premier_usage_est_refuse_et_rien_n_est_ecrit(db, minio):
    with pytest.raises(cible.MotDePasseRefuse, match="Aucun mot de passe"):
        configurer(db, minio, mot="")
    assert cible.etat(db)["state"] == "non_configuree" and not cible.etat(db)["guard_set"]


def test_la_premiere_configuration_pose_le_mot_de_passe_et_l_etat_a_finaliser(db, minio):
    rendu = configurer(db, minio)
    e = rendu["etat"]
    assert e["state"] == "a_finaliser" and e["guard_set"] and e["configured"] and e["secret_set"]
    assert e["transport_clair"] is True, "MinIO local est joint en http : c'est dit, en permanence"
    assert e["key"]["shown"] and not e["key"]["confirmed"] and len(e["key"]["id"]) == 12
    assert rendu["rapport"]["reussi"] is True and len(rendu["rapport"]["verdicts"]) == 12
    assert chiffrement.lire_cle(rendu["cle"]), "la clé est rendue, une fois, dans sa forme à recopier"
    assert e["last_ok_at"] and e["next_check_at"] > e["last_check_at"]


def test_une_destination_qui_echoue_n_est_pas_enregistree_et_n_arme_pas_le_garde(db, minio):
    with pytest.raises(cible.DestinationRefusee) as e:
        configurer(db, minio, secret_access_key="mauvaise-cle-secrete")
    assert e.value.rapport.cause == "signature" and "SignatureDoesNotMatch" in e.value.rapport.json()
    apres = cible.etat(db)
    assert apres["state"] == "non_configuree" and not apres["guard_set"] and not apres["secret_set"]
    assert "mauvaise-cle-secrete" not in toutes_les_chaines(db)


def test_une_destination_en_lecture_seule_est_refusee_par_sa_cause(db, minio):
    with pytest.raises(cible.DestinationRefusee) as e:
        configurer(db, minio, access_key_id="lecteur", secret_access_key=s3.MOT_DE_PASSE)
    assert e.value.rapport.cause == "permission_ecriture"


def test_un_champ_inconnu_ou_manquant_est_refuse_sans_rien_tenter(db, minio):
    with pytest.raises(cible.CibleError, match="Champs inconnus"):
        configurer(db, minio, stockage="froid")
    with pytest.raises(cible.CibleError, match="manquants.*secret_access_key"):
        cible.configurer(db, CLE_FORGE, {k: v for k, v in corps(minio).items() if k != "secret_access_key"}, MOT, "x")
    with pytest.raises(cible.CibleError, match="manquants.*bucket"):
        configurer(db, minio, bucket="")
    assert cible.etat(db)["state"] == "non_configuree"


def test_le_garde_est_applique_a_chaque_ecriture_pas_seulement_la_premiere(db, minio):
    configurer(db, minio)
    for geste in (lambda: configurer(db, minio, mot="autre", prefix="x"),
                  lambda: configurer(db, minio, mot="", prefix="x"),
                  lambda: cible.desactiver(db, "autre", "x"),
                  lambda: cible.reveler_cle(db, CLE_FORGE, "autre", "x"),
                  lambda: cible.verifier_maintenant(db, CLE_FORGE, "autre", "x"),
                  lambda: cible.confirmer_cle(db, CLE_FORGE, "A", "autre", "x")):
        with pytest.raises(cible.MotDePasseRefuse):
            geste()
    e = cible.etat(db)
    assert e["state"] == "a_finaliser" and e["prefix"] == "", "aucun refus ne change quoi que ce soit"


# --- aucun secret ne sort, ni par la réponse, ni par le registre, ni par le journal --------------------------------


def test_aucun_secret_dans_le_registre_en_clair_ni_dans_le_journal_ni_dans_l_etat(db, minio):
    rendu = configurer(db, minio)
    cle_hex = chiffrement.lire_cle(rendu["cle"]).hex()
    interdits = [s3.ADMIN[1], rendu["cle"], rendu["cle"].replace("-", ""), cle_hex, MOT]
    registre = toutes_les_chaines(db)
    for interdit in interdits:
        assert interdit not in registre, f"{interdit[:6]}… est lisible dans le registre"
        assert interdit not in json.dumps(rendu["etat"]), f"{interdit[:6]}… sort par l'état"
        assert interdit not in json.dumps(rendu["rapport"]), f"{interdit[:6]}… sort par le rapport"


def test_les_secrets_sont_scelles_par_le_coffre_et_lies_a_leur_colonne(db, minio):
    configurer(db, minio)
    ligne = db.execute("SELECT secret_key_enc, backup_key_enc FROM backup_target").fetchone()
    assert environnement.dechiffrer(CLE_FORGE, cible.NOM_SECRET, ligne["secret_key_enc"]) == s3.ADMIN[1]
    with pytest.raises(Exception):          # un chiffré déplacé vers l'autre colonne ne se déchiffre pas
        environnement.dechiffrer(CLE_FORGE, cible.NOM_CLE, ligne["secret_key_enc"])
    with pytest.raises(Exception):          # et une autre clé de Forge ne les ouvre pas
        environnement.dechiffrer(os.urandom(32), cible.NOM_SECRET, ligne["secret_key_enc"])


def test_l_identifiant_d_acces_est_rendu_masque(db, minio):
    e = configurer(db, minio)["etat"]
    assert e["access_key_id"] == s3.ADMIN[0][:4] + "…" and s3.ADMIN[0] not in json.dumps(e)


# --- ce que le S3 reçoit : l'identité de la Forge, et le bloc qui vérifie une clé tapée ----------------------------------


def test_le_s3_recoit_l_identite_de_la_forge_et_un_bloc_qui_verifie_la_cle_tapee(db, minio):
    rendu = configurer(db, minio)
    cle = chiffrement.lire_cle(rendu["cle"])
    client = d.creer_client(d.Reglages(minio.url, "us-east-1", s3.BUCKET, *s3.ADMIN, addressing="path"))
    uid = cible.forge_uid(db)
    identite = json.loads(client.get_object(Bucket=s3.BUCKET, Key=f"spark-sauvegarde/v1/forges/{uid}/forge.json")["Body"].read())
    assert identite["uid"] == uid and identite["hostname"] == "forge-de-preuve" and identite["format"] == 1
    assert set(identite) == {"format", "uid", "hostname", "created_at"}, "de quoi reconnaître une Forge, rien de plus"
    bloc = client.get_object(Bucket=s3.BUCKET,
                             Key=f"spark-sauvegarde/v1/cles/{chiffrement.identifiant_de_cle(cle)}.verif")["Body"].read()
    # Une Forge NEUVE, qui n'a que la clé tapée, la vérifie avant de télécharger quoi que ce soit.
    assert chiffrement.verifier_bloc(cle, bloc) is True
    assert chiffrement.verifier_bloc(chiffrement.generer_cle(), bloc) is False


def test_une_configuration_ne_laisse_aucune_sonde_ni_envoi_ouvert(db, minio):
    configurer(db, minio, prefix="sans-reste")
    client = d.creer_client(d.Reglages(minio.url, "us-east-1", s3.BUCKET, *s3.ADMIN, addressing="path"))
    cles = [o["Key"] for o in client.list_objects_v2(Bucket=s3.BUCKET, Prefix="sans-reste/").get("Contents", [])]
    assert not [c for c in cles if "/.sonde/" in c]
    assert [u for u in client.list_multipart_uploads(Bucket=s3.BUCKET).get("Uploads", []) if u["Key"].startswith("sans-reste/")] == []


# --- la clé : retapée, réaffichée -------------------------------------------------------------------------------------


def test_confirmer_la_cle_retapee_finalise_la_destination(db, minio):
    rendu = configurer(db, minio)
    e = cible.confirmer_cle(db, CLE_FORGE, rendu["cle"].lower().replace("-", " "), MOT, "console/local")
    assert e["state"] == "saine" and e["key"]["confirmed"] and e["key"]["confirmed_at"]
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "console/local")      # idempotent
    assert db.execute("SELECT COUNT(*) FROM audit_log WHERE action = 'backup.key_confirm'").fetchone()[0] == 1


def test_une_autre_cle_valide_ou_une_faute_de_frappe_est_refusee_sans_citer_la_saisie(db, minio):
    rendu = configurer(db, minio)
    autre = chiffrement.formater_cle(chiffrement.generer_cle())
    with pytest.raises(cible.CibleError, match="pas celle de la Forge") as e:
        cible.confirmer_cle(db, CLE_FORGE, autre, MOT, "x")
    assert autre not in str(e.value)
    faute = rendu["cle"][:-1] + ("A" if rendu["cle"][-1] != "A" else "B")
    with pytest.raises(cible.CibleError) as e:
        cible.confirmer_cle(db, CLE_FORGE, faute, MOT, "x")
    assert faute not in str(e.value) and cible.etat(db)["state"] == "a_finaliser"


def test_reveler_la_cle_rend_la_meme_cle_avec_le_mot_de_passe_et_se_journalise(db, minio):
    rendu = configurer(db, minio)
    assert cible.reveler_cle(db, CLE_FORGE, MOT, "console/local")["cle"] == rendu["cle"]
    ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.key_reveal'").fetchone()
    assert ligne["result"] == "ok" and rendu["cle"] not in toutes_les_chaines(db)


def test_pas_de_cle_a_confirmer_ni_a_reveler_sans_destination(db):
    with pytest.raises(cible.EtatIncompatible):
        cible.reveler_cle(db, CLE_FORGE, MOT, "x")
    with pytest.raises(cible.EtatIncompatible):
        cible.confirmer_cle(db, CLE_FORGE, "A", MOT, "x")


def test_changer_de_destination_garde_la_cle_et_sa_confirmation_et_ne_remontre_rien(db, minio):
    rendu = configurer(db, minio)
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "x")
    suite = configurer(db, minio, prefix="autre-destination")
    assert suite["cle"] is None, "la clé ne se montre qu'à sa génération"
    assert suite["etat"]["state"] == "saine" and suite["etat"]["prefix"] == "autre-destination"
    assert suite["etat"]["key"]["id"] == chiffrement.identifiant_de_cle(chiffrement.lire_cle(rendu["cle"]))


def test_corriger_un_prefixe_sans_retaper_la_cle_secrete(db, minio):
    configurer(db, minio)
    suite = cible.configurer(db, CLE_FORGE, {"prefix": "corrige"}, MOT, "x", )
    assert suite["etat"]["prefix"] == "corrige" and suite["etat"]["secret_set"]


# --- le journal et les alertes (§67.9) --------------------------------------------------------------------------------


def test_les_trois_gestes_qui_ouvrent_ou_coupent_notifient_les_autres_non(db, minio):
    for action in ("backup.configure", "backup.disable", "backup.key_reveal"):
        assert notification.notifiable(action, "ok", "human"), action
        assert not notification.notifiable(action, "ok", "runtime"), "le runtime ne notifie pas (§47.2)"
        assert not notification.notifiable(action, "denied", "human"), "un refus n'a rien fait"
    for action in ("backup.enable", "backup.verify", "backup.key_confirm", "backup.run", "backup.generation"):
        assert not notification.notifiable(action, "ok", "human"), action


def test_la_configuration_est_journalisee_sans_url_complete_ni_cle(db, minio):
    configurer(db, minio, prefix="secret/chemin")
    ligne = db.execute("SELECT * FROM audit_log WHERE action = 'backup.configure'").fetchone()
    assert ligne["result"] == "ok" and ligne["actor"] == "console/local"
    texte = " ".join(str(v) for v in tuple(ligne))
    assert "127.0.0.1" in texte and s3.BUCKET in texte
    assert minio.url not in texte and "secret/chemin" not in texte and s3.ADMIN[1] not in texte


# --- désactiver, réactiver, vérifier ------------------------------------------------------------------------------------


def test_desactiver_garde_les_reglages_coupe_la_sonde_et_reactiver_reverifie(db, minio):
    rendu = configurer(db, minio)
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "x")
    e = cible.desactiver(db, MOT, "console/local")
    assert e["state"] == "desactivee" and e["secret_set"] and e["bucket"] == s3.BUCKET
    assert e["next_check_at"] is None and cible.sonder(db, CLE_FORGE, forcer=True) is None
    with pytest.raises(cible.EtatIncompatible, match="déjà désactivée"):
        cible.desactiver(db, MOT, "x")
    retabli = cible.reactiver(db, CLE_FORGE, MOT, "console/local")
    assert retabli["state"] == "saine" and retabli["next_check_at"]


def test_reactiver_une_destination_devenue_injoignable_la_declare_degradee_pas_saine(db, minio):
    rendu = configurer(db, minio)
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "x")
    cible.desactiver(db, MOT, "x")
    db.execute("UPDATE backup_target SET bucket = 'bucket-disparu'")
    e = cible.reactiver(db, CLE_FORGE, MOT, "x")
    assert e["state"] == "degradee" and e["state_cause"] == "bucket_introuvable"


def test_verifier_maintenant_rend_la_batterie_entiere_et_range_le_rapport(db, minio):
    configurer(db, minio)
    rendu = cible.verifier_maintenant(db, CLE_FORGE, MOT, "console/local")
    assert len(rendu["rapport"]["verdicts"]) == 12 and "5 Mio" in rendu["rapport"]["verdicts"][7]["message"]
    assert rendu["etat"]["report"]["at"] == rendu["rapport"]["at"]


def test_les_gestes_n_ont_pas_de_sens_sans_destination_active(db, minio):
    with pytest.raises(cible.EtatIncompatible):
        cible.verifier_maintenant(db, CLE_FORGE, MOT, "x")
    with pytest.raises(cible.EtatIncompatible):
        cible.desactiver(db, MOT, "x")
    with pytest.raises(cible.EtatIncompatible):
        cible.reactiver(db, CLE_FORGE, MOT, "x")


# --- la sonde : les transitions ------------------------------------------------------------------------------------------


def casser(db, compte):
    """Le fournisseur retire des droits : on change le compte stocké, comme le ferait un changement de politique."""
    db.execute("UPDATE backup_target SET access_key_id = ?, secret_key_enc = ?",
               (compte[0], environnement.chiffrer(CLE_FORGE, cible.NOM_SECRET, compte[1])))


def test_la_sonde_n_agit_qu_a_l_echeance(db, minio):
    configurer(db, minio)
    assert cible.sonder(db, CLE_FORGE) is None, "la prochaine vérification est dans une heure"
    avant = cible.etat(db)["last_check_at"]
    db.execute("UPDATE backup_target SET next_check_at = '2000-01-01T00:00:00Z'")      # l'échéance est venue
    rapport = cible.sonder(db, CLE_FORGE)
    assert rapport is not None and rapport["reussi"] is True
    apres = cible.etat(db)
    assert apres["last_check_at"] >= avant and apres["next_check_at"] > apres["last_check_at"], "la suivante est reprogrammée"


def test_la_cle_de_la_forge_n_est_chargee_que_si_la_sonde_a_quelque_chose_a_faire(db, minio):
    """Charger la clé la CRÉE au premier usage : une Forge sans destination ne doit pas en fabriquer une."""
    appels = []
    def charger():
        appels.append(1)
        return CLE_FORGE
    assert cible.sonder(db, charger, forcer=True) is None and appels == []
    configurer(db, minio)
    assert cible.sonder(db, charger) is None and appels == [], "pas à l'échéance : pas de clé non plus"
    cible.sonder(db, charger, forcer=True)
    assert appels == [1]


def test_la_sonde_fait_la_transition_saine_vers_degradee_puis_retour(db, minio):
    rendu = configurer(db, minio)
    cible.confirmer_cle(db, CLE_FORGE, rendu["cle"], MOT, "x")
    assert cible.etat(db)["state"] == "saine"
    sain_depuis = cible.etat(db)["state_since"]

    casser(db, ("lecteur", s3.MOT_DE_PASSE))                        # plus de droit d'écriture
    rapport = cible.sonder(db, CLE_FORGE, forcer=True)
    e = cible.etat(db)
    assert rapport["reussi"] is False
    assert e["state"] == "degradee" and e["state_cause"] == "permission_ecriture" and e["state_since"] >= sain_depuis
    depuis = e["state_since"]

    cible.sonder(db, CLE_FORGE, forcer=True)                         # toujours en panne : la date ne bouge pas
    assert cible.etat(db)["state_since"] == depuis, "« depuis quand » n'est pas réécrit à chaque tentative"

    casser(db, s3.ADMIN)                                              # le droit est rendu
    cible.sonder(db, CLE_FORGE, forcer=True)
    e = cible.etat(db)
    assert e["state"] == "saine" and e["state_cause"] is None


def test_une_destination_a_finaliser_qui_se_retablit_redevient_a_finaliser_pas_saine(db, minio):
    configurer(db, minio)                                             # clé jamais confirmée
    casser(db, ("lecteur", s3.MOT_DE_PASSE))
    cible.sonder(db, CLE_FORGE, forcer=True)
    assert cible.etat(db)["state"] == "degradee"
    casser(db, s3.ADMIN)
    cible.sonder(db, CLE_FORGE, forcer=True)
    assert cible.etat(db)["state"] == "a_finaliser", "la sonde vérifie ; elle ne finalise pas : seule la clé retapée le fait"


def test_la_sonde_balaye_les_envois_abandonnes_seulement_quand_tout_va_bien(db, minio, monkeypatch):
    configurer(db, minio)
    appels = []
    monkeypatch.setattr(d, "balayer_envois_abandonnes", lambda *a, **k: appels.append(1) or 0)
    cible.sonder(db, CLE_FORGE, forcer=True)
    assert appels == [1]
    casser(db, ("lecteur", s3.MOT_DE_PASSE))
    cible.sonder(db, CLE_FORGE, forcer=True)
    assert appels == [1], "une destination en panne n'est pas balayée"


def test_un_echec_du_balayage_ne_degrade_pas_une_destination_qui_marche(db, minio, monkeypatch):
    configurer(db, minio)
    monkeypatch.setattr(d, "balayer_envois_abandonnes", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("panne")))
    cible.sonder(db, CLE_FORGE, forcer=True)
    assert cible.etat(db)["state"] == "a_finaliser"


def test_la_sonde_ne_leve_pas_pour_un_s3_injoignable_elle_le_range_en_degrade(db, minio):
    configurer(db, minio)
    db.execute("UPDATE backup_target SET endpoint_url = 'http://127.0.0.1:1'")
    cible.sonder(db, CLE_FORGE, forcer=True)
    e = cible.etat(db)
    assert e["state"] == "degradee" and e["state_cause"] == "connexion"
    assert e["report"]["reussi"] is False and len(json.dumps(e["report"])) < 8192


def test_une_cle_de_forge_changee_est_dite_au_lieu_de_deverser_une_trace(db, minio):
    configurer(db, minio)
    with pytest.raises(cible.CibleError, match="illisible") as e:
        cible.sonder(db, os.urandom(32), forcer=True)
    assert "Traceback" not in str(e.value)
