"""Preuves de la quarantaine et de sa restauration, sur de vrais fichiers.

@verifies docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 (on ne déplace que ce qui a
          été vu : même chemin, même empreinte ; une détection hors ClamAV est
          refusée ; la fiche ; le contenu illisible en quarantaine ; la
          restauration à l'identique — contenu, mode, date — qui ne crée ni
          n'écrase rien ; la cellule arrêtée refusée dans les deux sens ;
          les arguments revalidés)

Le rapport est écrit par l'analyseur lui-même (`analyse.executer`), qui décrit le
fichier détecté avec `decrire_local` : la quarantaine vérifie ce que l'analyse a
réellement vu.
"""

from __future__ import annotations

import json
import os
import stat
from datetime import datetime, timezone

import pytest

from sparkd import analyse, quarantaine as q
from test_analyse import Machine, bilan_clamav

EICAR = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-TEST-FICHIER-DE-PREUVE"


@pytest.fixture
def scene(tmp_path):
    racine = tmp_path / "analyse"
    victime = tmp_path / "cellule" / "srv" / "eicar.com"
    victime.parent.mkdir(parents=True)
    victime.write_bytes(EICAR)
    os.chmod(victime, 0o640)
    os.utime(victime, (1_700_000_000, 1_700_000_000))
    machine = Machine(sorties={"clamscan": (1, bilan_clamav(f"{victime}: Eicar-Signature FOUND\n"), "")})
    systeme = machine.systeme()
    systeme.decrire = analyse.decrire_local
    assert analyse.executer("complete", systeme, racine=racine) == 0
    rapport = analyse.rapports(racine)[0].stem
    return racine, victime, rapport


def test_mettre_en_quarantaine_deplace_le_fichier_vu_et_garde_sa_fiche(scene):
    racine, victime, rapport = scene
    fiche = q.mettre(racine, rapport, "d1", maintenant=datetime(2026, 12, 2, tzinfo=timezone.utc))
    assert not victime.exists(), "le fichier a quitté son chemin"
    contenu = racine / "quarantaine" / fiche["id"] / q.CONTENU
    assert stat.S_IMODE(contenu.stat().st_mode) == 0, "en quarantaine, le contenu n'est lisible par personne"
    assert oct(stat.S_IMODE((racine / "quarantaine" / fiche["id"]).stat().st_mode)) == "0o700"
    assert fiche["signature"] == "Eicar-Signature" and fiche["mode"] == 0o640
    assert fiche["chemin_hote"] == str(victime)
    assert [f["id"] for f in q.lister(racine)] == [fiche["id"]]


def test_restaurer_remet_le_fichier_a_l_identique_et_vide_la_quarantaine(scene):
    racine, victime, rapport = scene
    fiche = q.mettre(racine, rapport, "d1")
    q.restaurer(racine, fiche["id"])
    assert victime.read_bytes() == EICAR
    etat = victime.stat()
    assert stat.S_IMODE(etat.st_mode) == 0o640 and int(etat.st_mtime) == 1_700_000_000
    assert etat.st_uid == fiche["uid"] and etat.st_gid == fiche["gid"]
    assert q.lister(racine) == []


def test_un_fichier_qui_a_change_depuis_l_analyse_n_est_pas_deplace(scene):
    racine, victime, rapport = scene
    victime.write_bytes(b"autre contenu")
    with pytest.raises(q.Refus) as refus:
        q.mettre(racine, rapport, "d1")
    assert refus.value.motif == "change"
    assert victime.read_bytes() == b"autre contenu" and q.lister(racine) == []
    victime.unlink()
    with pytest.raises(q.Refus) as refus:
        q.mettre(racine, rapport, "d1")
    assert refus.value.motif == "absent"


def test_deux_fois_la_meme_detection_et_une_detection_inconnue_sont_refusees(scene):
    racine, _victime, rapport = scene
    q.mettre(racine, rapport, "d1")
    with pytest.raises(q.Refus) as refus:
        q.mettre(racine, rapport, "d1")
    assert refus.value.motif == "deja"
    for rap, det in ((rapport, "d9"), ("20200101T000000Z-rapide", "d1"), ("../../etc", "d1"), (rapport, "d1;x")):
        with pytest.raises(q.Refus) as refus:
            q.mettre(racine, rap, det)
        assert refus.value.code == q.INTROUVABLE, (rap, det)


def test_une_detection_hors_clamav_est_hors_perimetre(tmp_path):
    racine = tmp_path / "analyse"
    sortie = "Checking `ls'... INFECTED\n"
    analyse.executer("rapide", Machine(sorties={"chkrootkit": (0, sortie, "")}).systeme(), racine=racine)
    rapport = analyse.rapports(racine)[0].stem
    with pytest.raises(q.Refus) as refus:
        q.mettre(racine, rapport, "d1")
    assert refus.value.motif == "hors_perimetre"


def test_la_restauration_ne_cree_ni_n_ecrase_rien(scene):
    racine, victime, rapport = scene
    fiche = q.mettre(racine, rapport, "d1")
    victime.write_bytes(b"un nouveau fichier au meme chemin")
    with pytest.raises(q.Refus) as refus:
        q.restaurer(racine, fiche["id"])
    assert refus.value.motif == "occupe"
    assert victime.read_bytes() == b"un nouveau fichier au meme chemin"
    victime.unlink()
    victime.parent.rmdir()
    with pytest.raises(q.Refus) as refus:
        q.restaurer(racine, fiche["id"])
    assert refus.value.motif == "parent_absent"
    assert not victime.parent.exists(), "rien n'est créé"
    assert q.lister(racine), "la quarantaine est gardée"


def test_une_cellule_arretee_refuse_les_deux_gestes(scene, monkeypatch):
    racine, _victime, rapport = scene
    fiche = q.mettre(racine, rapport, "d1")
    monkeypatch.setattr(q, "_cellule_montee", lambda _c: False)
    with pytest.raises(q.Refus) as refus:
        q.restaurer(racine, fiche["id"])
    assert refus.value.motif == "cellule_arretee"


def test_l_attribution_a_une_cellule_lit_son_point_de_montage(monkeypatch):
    vus = []
    monkeypatch.setattr(q.os.path, "ismount", lambda p: vus.append(p) or True)
    assert q._cellule_montee("/var/lib/incus/storage-pools/spark/containers/crm/rootfs/root/x") is True
    assert vus == ["/var/lib/incus/storage-pools/spark/containers/crm"]
    assert q._cellule_montee("/etc/passwd") is None


def test_la_ligne_de_commande_dit_son_issue_en_json(scene, capsys):
    racine, _victime, rapport = scene
    assert q.main(["mettre", rapport, "d1"], racine=racine) == q.FAIT
    sortie = json.loads(capsys.readouterr().out)
    assert sortie["ok"] and sortie["fiche"]["signature"] == "Eicar-Signature"
    assert q.main(["mettre", rapport, "d1"], racine=racine) == q.REFUS
    assert json.loads(capsys.readouterr().out)["motif"] == "deja"
    assert q.main(["supprimer", "x"], racine=racine) == q.USAGE
