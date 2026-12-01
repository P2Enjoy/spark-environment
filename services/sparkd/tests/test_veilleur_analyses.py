"""Preuves du veilleur des analyses : chaque rapport au journal, une alerte aux seules transitions.

@verifies docs/BACKLOG.md#SPK-201 · docs/DAT.md §79.9 (`forge.scan_result` pour chaque
          rapport, acteur `analyse`, classe `runtime` ; `forge.scan_detection` pour
          une détection absente du rapport précédent du même type, jamais redite ;
          `forge.scan_clean` au retour au propre ; `forge.scan_failed` à l'entrée en
          échec ; `forge.scan_stale` une fois par date de signatures ; aucun chemin
          dans un message ; la reprise après redémarrage, sans réalerter) · §47.2
          (les quatre transitions notifient, la ligne de rapport non)

Les rapports sont écrits par l'analyseur lui-même (`analyse.executer`) sur un
doublon de machine, et le journal est le vrai registre, migrations comprises.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from sparkd import analyse, notification, veilleur_analyses as veilleur
from sparkd.analyses import Lecteur
from sparkd.app import create_app
from sparkd.config import load
from sparkd.db import connect
from test_analyse import CLAMAV_VERSION_REEL, CELLULE, Machine, bilan_clamav

MAINTENANT = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
EICAR = f"{CELLULE}/root/eicar.com"


def _forge(tmp_path):
    base = tmp_path / "a.db"
    client = TestClient(create_app(load({"SPARKD_DB": str(base), "SPARKD_DRIVER": "fake"})))
    return client, base


def _lecteur(racine, age_jours=0.5, mise_a_jour_decalage=0.0):
    def executer(commande):
        return (0, CLAMAV_VERSION_REEL, "") if commande[:2] == ["clamscan", "--version"] else None

    def date_de(chemin):
        if chemin.name != "daily.cvd":
            return None
        return MAINTENANT.timestamp() - age_jours * 86400 + mise_a_jour_decalage
    return Lecteur(racine=racine, executer=executer, verrou_tenu=lambda _c: False,
                   date_de=date_de, maintenant=lambda: MAINTENANT)


def _analyser(racine, jour: int, *, detection: str | None = None, echec: bool = False, type_="complete"):
    lignes = f"{detection}: Eicar-Signature FOUND\n" if detection else ""
    sortie = (2, "", "LibClamAV Error\n") if echec else (1 if detection else 0, bilan_clamav(lignes), "")
    machine = Machine(debut=datetime(2026, 12, jour, 2, tzinfo=timezone.utc),
                      sorties={"clamscan --version": (0, CLAMAV_VERSION_REEL, ""), "clamscan": sortie})
    assert analyse.executer(type_, machine.systeme(), racine=racine) == 0


def _pas(base, lecteur):
    connection = connect(str(base))
    try:
        with connection:
            return veilleur.un_pas(connection, lecteur)
    finally:
        connection.close()


def _lignes(client, prefixe="forge.scan"):
    return [e for e in reversed(client.get("/v1/audit").json()["entries"]) if e["action"].startswith(prefixe)]


def test_les_quatre_transitions_notifient_et_la_ligne_de_rapport_non():
    for action in (veilleur.DETECTION, veilleur.RETABLI, veilleur.ECHEC, veilleur.PERIMEES):
        assert notification.notifiable(action, "ok", "runtime"), action
    assert not notification.notifiable(veilleur.RESULTAT, "ok", "runtime")


def test_une_detection_alerte_une_fois_puis_le_retour_au_propre(tmp_path):
    client, base = _forge(tmp_path)
    racine, lecteur = tmp_path / "analyse", _lecteur(tmp_path / "analyse")
    _analyser(racine, 6)
    assert _pas(base, lecteur) == [veilleur.RESULTAT]
    _analyser(racine, 7, detection=EICAR)
    assert _pas(base, lecteur) == [veilleur.RESULTAT, veilleur.DETECTION]
    # La même détection la semaine suivante : un rapport de plus, aucune alerte.
    _analyser(racine, 8, detection=EICAR)
    assert _pas(base, lecteur) == [veilleur.RESULTAT]
    # Un pas sans nouveau rapport n'inscrit rien.
    assert _pas(base, lecteur) == []
    _analyser(racine, 9)
    assert _pas(base, lecteur) == [veilleur.RESULTAT, veilleur.RETABLI]
    lignes = _lignes(client)
    assert all(l["actor"] == "analyse" for l in lignes)
    alerte = next(l for l in lignes if l["action"] == veilleur.DETECTION)
    assert "spark:crm" in alerte["message"] and "Eicar-Signature" in alerte["message"]
    assert "/root/eicar.com" not in alerte["message"], "jamais un chemin dans un message (§47.4)"
    assert alerte["target_id"].endswith("-complete")


def test_un_echec_alerte_a_l_entree_seulement(tmp_path):
    _client, base = _forge(tmp_path)
    racine, lecteur = tmp_path / "analyse", _lecteur(tmp_path / "analyse")
    _analyser(racine, 6, echec=True)
    assert _pas(base, lecteur) == [veilleur.RESULTAT, veilleur.ECHEC]
    _analyser(racine, 7, echec=True)
    assert _pas(base, lecteur) == [veilleur.RESULTAT]


def test_les_rapports_rapides_et_complets_se_comparent_chacun_a_leur_type(tmp_path):
    _client, base = _forge(tmp_path)
    racine, lecteur = tmp_path / "analyse", _lecteur(tmp_path / "analyse")
    _analyser(racine, 6, detection=EICAR)
    _analyser(racine, 7, type_="rapide")                 # une rapide ne voit pas ClamAV
    _analyser(racine, 13, detection=EICAR)
    # Lus d'un coup, dans l'ordre : la rapide propre ne « rétablit » pas la complète.
    assert _pas(base, lecteur) == [veilleur.RESULTAT, veilleur.DETECTION, veilleur.RESULTAT, veilleur.RESULTAT]


def test_un_redemarrage_reprend_au_dernier_rapport_lu_sans_realerter(tmp_path):
    _client, base = _forge(tmp_path)
    racine = tmp_path / "analyse"
    _analyser(racine, 6, detection=EICAR)
    assert veilleur.DETECTION in _pas(base, _lecteur(racine))
    # Un NOUVEAU veilleur (sparkd redémarré) : le journal dit ce qui a été lu.
    fil = veilleur.VeilleurAnalyses(ouvrir=lambda: connect(str(base)), lecteur=_lecteur(racine))
    assert fil.un_pas() == []
    assert fil.erreurs == 0


def test_des_signatures_perimees_alertent_une_fois_par_date(tmp_path):
    client, base = _forge(tmp_path)
    racine = tmp_path / "analyse"
    assert _pas(base, _lecteur(racine, age_jours=4)) == [veilleur.PERIMEES]
    assert _pas(base, _lecteur(racine, age_jours=4)) == []
    assert _pas(base, _lecteur(racine, age_jours=0.2)) == []           # remises à jour : rien à dire
    assert _pas(base, _lecteur(racine, age_jours=4, mise_a_jour_decalage=3600)) == [veilleur.PERIMEES]
    message = _lignes(client, veilleur.PERIMEES)[0]["message"]
    assert "4.0 jours" in message or "4 jours" in message


def test_un_registre_indisponible_ne_tue_pas_le_fil(tmp_path):
    def panne():
        raise OSError("registre indisponible")
    fil = veilleur.VeilleurAnalyses(ouvrir=panne, lecteur=_lecteur(tmp_path))
    assert fil.un_pas() is None and fil.erreurs == 1
