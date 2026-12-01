"""Preuves de la lecture des analyses de sécurité par sparkd, et de son API.

@verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.6 (`GET /v1/forge/analyses`
          et `GET /v1/forge/analyses/{id}` : l'analyse en cours ou
          interrompue, les rapports résumés, les signatures et les minuteurs ;
          `404` hors forme ou inconnu ; aucune écriture, pas même au journal),
          §79.3 (des signatures de plus de 3 jours sont périmées)
@verifies docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (la console déclare `forge.scan`,
          type borné aux deux de l'analyseur ; §37.4.6, la porte étroite du journal)

Les rapports lus ici sont écrits par l'analyseur lui-même (`analyse.executer`),
sur un doublon de machine : ce sont de vrais rapports, pas des fichiers fabriqués
à la main. `systemctl show` est rendu sous la forme relevée sur systemd 259.
"""

from __future__ import annotations

import fcntl
import json
import os
from datetime import datetime, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from sparkd import analyses
from sparkd.analyses import Lecteur
from sparkd.app import create_app
from sparkd.config import load
from test_analyse import CLAMAV_VERSION_REEL, Machine, bilan_clamav

MAINTENANT = datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc)

#: `systemctl show <deux minuteurs> --timestamp=unix -p …`, systemd 259.
SYSTEMCTL_SHOW = """\
Id=spark-analyse-rapide.timer
ActiveState=active
UnitFileState=enabled
NextElapseUSecRealtime=@1796614200
LastTriggerUSec=@1796527800

Id=spark-analyse-complete.timer
ActiveState=active
UnitFileState=enabled
NextElapseUSecRealtime=@1797127200
LastTriggerUSec=n/a
"""


def _lecteur(racine: Path, *, signatures_age_jours: float | None = 0.5,
             verrou: bool = False, clamav: bool = True) -> Lecteur:
    def executer(commande):
        if commande[:2] == ["clamscan", "--version"]:
            return (0, CLAMAV_VERSION_REEL, "") if clamav else None
        if commande[:2] == ["systemctl", "show"]:
            return 0, SYSTEMCTL_SHOW, ""
        return None

    def date_de(chemin: Path):
        if signatures_age_jours is None or chemin.name != "daily.cvd":
            return None
        return MAINTENANT.timestamp() - signatures_age_jours * 86400

    return Lecteur(racine=racine, executer=executer, verrou_tenu=lambda _c: verrou,
                   date_de=date_de, maintenant=lambda: MAINTENANT)


def _analyser(racine: Path, instance: str, **machine) -> dict:
    from sparkd import analyse
    assert analyse.executer(instance, Machine(**machine).systeme(), racine=racine) == 0
    return json.loads(analyse.rapports(racine)[0].read_text())


def test_une_forge_jamais_analysee_le_dit(tmp_path):
    vu = analyses.releve(_lecteur(tmp_path / "absente"))
    assert vu["dernier"] is None and vu["rapports"] == [] and vu["en_cours"] is None


def test_les_rapports_se_resument_du_plus_recent_au_plus_ancien(tmp_path):
    premier = _analyser(tmp_path, "rapide")
    second = _analyser(tmp_path, "complete-console", debut=datetime(
        2026, 12, 6, 5, 0, tzinfo=timezone.utc), sorties={
        "clamscan --version": (0, CLAMAV_VERSION_REEL, ""),
        "clamscan": (1, bilan_clamav(f"{'/srv/eicar.com'}: Eicar-Signature FOUND\n"), "")})
    vu = analyses.releve(_lecteur(tmp_path))
    assert [r["id"] for r in vu["rapports"]] == [second["id"], premier["id"]]
    assert vu["dernier"]["statut"] == "detection"
    assert vu["dernier"]["declenchement"] == "console"
    assert vu["dernier"]["nombres"]["detections"] == 1
    assert "detections" not in vu["dernier"], "le résumé ne porte pas les constats"


def test_un_fichier_illisible_ou_etranger_est_saute(tmp_path):
    _analyser(tmp_path, "rapide")
    (tmp_path / "rapports" / "20261201T000000Z-rapide.json").write_text("{tronqué")
    (tmp_path / "rapports" / "notes.json").write_text("{}")
    assert len(analyses.liste(_lecteur(tmp_path))) == 1


def test_l_analyse_en_cours_et_l_analyse_interrompue(tmp_path):
    (tmp_path / "en-cours.json").write_text(json.dumps(
        {"type": "complete", "declenchement": "minuteur", "debut": "x", "phase": "clamav"}))
    assert analyses.en_cours(_lecteur(tmp_path, verrou=True))["etat"] == "en_cours"
    # Le fichier survit, personne ne tient le verrou : l'unité a été tuée.
    assert analyses.en_cours(_lecteur(tmp_path, verrou=False))["etat"] == "interrompue"


def test_le_verrou_reel_se_lit_sans_le_prendre(tmp_path):
    chemin = tmp_path / "verrou"
    chemin.touch()
    assert analyses._verrou_tenu(chemin) is False
    with open(chemin, "a+") as tenu:
        fcntl.flock(tenu, fcntl.LOCK_EX)
        assert analyses._verrou_tenu(chemin) is True
    assert analyses._verrou_tenu(tmp_path / "absent") is False


def test_les_signatures_au_dela_de_trois_jours_sont_perimees(tmp_path):
    fraiches = analyses.etat_signatures(_lecteur(tmp_path, signatures_age_jours=0.5))
    assert fraiches["perimees"] is False and fraiches["signatures"] == 28198
    assert fraiches["moteur"] == "1.5.4" and fraiches["age_jours"] == 0.5
    assert analyses.etat_signatures(_lecteur(tmp_path, signatures_age_jours=3.2))["perimees"]
    # Pas de base du tout : périmées, et ClamAV peut être absent.
    absentes = analyses.etat_signatures(_lecteur(tmp_path, signatures_age_jours=None,
                                                 clamav=False))
    assert absentes["perimees"] is True and absentes["installe"] is False


def test_les_minuteurs_disent_leur_prochaine_echeance(tmp_path):
    rapide, complete = analyses.minuteurs(_lecteur(tmp_path))
    assert rapide["type"] == "rapide" and rapide["actif"] and rapide["installe"]
    assert rapide["prochaine"] == "2026-12-07T03:30:00+00:00"
    assert complete["prochaine"] == "2026-12-13T02:00:00+00:00"
    assert complete["derniere"] is None


def test_un_minuteur_absent_est_dit_absent(tmp_path):
    lecteur = _lecteur(tmp_path)
    lecteur.executer = lambda commande: (0, "Id=spark-analyse-rapide.timer\nActiveState=inactive\n"
                                            "UnitFileState=\n", "")
    rapide, complete = analyses.minuteurs(lecteur)
    assert not rapide["actif"] and not rapide["installe"]
    assert not complete["installe"] and complete["prochaine"] is None


def test_un_rapport_se_lit_par_son_identifiant_et_rien_hors_forme(tmp_path):
    ecrit = _analyser(tmp_path, "rapide")
    lecteur = _lecteur(tmp_path)
    assert analyses.rapport(lecteur, ecrit["id"]) == ecrit
    for refuse in ("../etc/passwd", "20261206T020100Z-totale", "", ecrit["id"] + ".json"):
        assert analyses.rapport(lecteur, refuse) is None
    assert analyses.rapport(lecteur, "20200101T000000Z-rapide") is None


# --- l'API ------------------------------------------------------------------

def _client(tmp_path, monkeypatch) -> TestClient:
    from sparkd import app as module
    monkeypatch.setattr(module.analyses_service, "Lecteur",
                        lambda: _lecteur(tmp_path / "analyse"))
    return TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "a.db"),
                                       "SPARKD_DRIVER": "fake"})))


def test_l_api_rend_le_releve_et_le_rapport_sans_rien_ecrire(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    ecrit = _analyser(tmp_path / "analyse", "rapide")
    avant = client.get("/v1/audit").json()
    fichiers_avant = sorted(os.listdir(tmp_path / "analyse" / "rapports"))
    r = client.get("/v1/forge/analyses")
    assert r.status_code == 200
    assert r.json()["dernier"]["id"] == ecrit["id"]
    assert [m["nom"] for m in r.json()["minuteurs"]] == list(analyses.MINUTEURS)
    r = client.get(f"/v1/forge/analyses/{ecrit['id']}")
    assert r.status_code == 200 and r.json() == ecrit
    assert client.get("/v1/audit").json() == avant, "une lecture ne s'inscrit pas au journal"
    assert sorted(os.listdir(tmp_path / "analyse" / "rapports")) == fichiers_avant


def test_l_api_refuse_un_identifiant_hors_forme_ou_inconnu_en_404(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    for refuse in ("20261206T020100Z-totale", "20200101T000000Z-rapide", "x.json"):
        r = client.get(f"/v1/forge/analyses/{refuse}")
        assert r.status_code == 404, refuse
        assert r.json()["detail"]["error"] == "not_found"
    # Un chemin qui remonte n'atteint même pas la route : le routeur le refuse.
    assert client.get("/v1/forge/analyses/..%2F..%2Fetc%2Fpasswd").status_code == 404


def test_la_console_declare_forge_scan_et_rien_d_autre_que_les_deux_types(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    corps = {"action": "forge.scan", "result": "ok", "target_type": "forge", "target_id": "forge-vm",
             "message": "Analyse complète demandée.", "payload": {"scan_type": "complete"}}
    r = client.post("/v1/audit", json=corps)
    assert r.status_code == 201, r.text
    ligne = next(e for e in client.get("/v1/audit").json()["entries"] if e["action"] == "forge.scan")
    payload = ligne["payload"]
    assert (json.loads(payload) if isinstance(payload, str) else payload) == {"scan_type": "complete"}
    for refuse in ("totale", "complete; rm -rf /", 1):
        r = client.post("/v1/audit", json={**corps, "payload": {"scan_type": refuse}})
        assert r.status_code == 422, refuse


# --- SPK-200 · §79.8 : la quarantaine se lit ----------------------------------------------------------------------

def test_une_detection_en_quarantaine_le_dit_et_la_liste_la_nomme_sans_rien_de_plus(tmp_path):
    """@verifies docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8"""
    from sparkd import analyse as analyseur, quarantaine
    victime = tmp_path / "srv" / "eicar.com"
    victime.parent.mkdir()
    victime.write_bytes(b"X5O!P%@AP-preuve")
    machine = Machine(sorties={"clamscan": (1, bilan_clamav(f"{victime}: Eicar-Signature FOUND\n"), "")})
    systeme = machine.systeme()
    systeme.decrire = analyseur.decrire_local
    racine = tmp_path / "analyse"
    analyseur.executer("complete", systeme, racine=racine)
    rapport = analyseur.rapports(racine)[0].stem
    lecteur = _lecteur(racine)
    assert analyses.rapport(lecteur, rapport)["detections"][0]["quarantaine"] is None
    fiche = quarantaine.mettre(racine, rapport, "d1")
    lu = analyses.rapport(lecteur, rapport)["detections"][0]["quarantaine"]
    assert lu["id"] == fiche["id"]
    (entree,) = analyses.releve(lecteur)["quarantaine"]
    assert entree["signature"] == "Eicar-Signature" and entree["chemin"] == str(victime)
    for absent in ("uid", "gid", "mode", "sha256", "chemin_hote"):
        assert absent not in entree, absent


def test_la_console_declare_la_quarantaine_et_sa_restauration(tmp_path, monkeypatch):
    """@verifies docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 (forge.quarantine, forge.quarantine_restore)"""
    client = _client(tmp_path, monkeypatch)
    for action in ("forge.quarantine", "forge.quarantine_restore"):
        r = client.post("/v1/audit", json={"action": action, "result": "ok", "target_type": "forge",
                                           "message": "x", "payload": {"path": "/root/eicar.com"}})
        assert r.status_code == 201, (action, r.text)
