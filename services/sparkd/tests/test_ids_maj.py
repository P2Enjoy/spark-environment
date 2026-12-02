"""@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (le minuteur nocturne : `suricata-update` puis `cscli hub upgrade`, un rechargement SEULEMENT si quelque chose
           a changé), §80.13 (M3 : Suricata recharge ses règles sans redémarrer)

Les preuves de `sparkd.ids_maj`, sans machine : un faux système de fichiers et un journal de commandes.
"""

from __future__ import annotations

import json
from pathlib import Path

from sparkd import ids_maj

PRESENTS = {"suricata", "suricata-update", "cscli"}


class Poste:
    """Les règles de Suricata et l'index du hub changent quand la commande qui les met à jour le dit."""

    def __init__(self, racine: Path, *, regles_changent=False, hub_change=False, echec=()):
        self.racine, self.regles_changent, self.hub_change, self.echec = racine, regles_changent, hub_change, set(echec)
        self.appels: list[str] = []
        self.regles = racine / "var/lib/suricata/rules/suricata.rules"
        self.regles.parent.mkdir(parents=True)
        self.regles.write_text("v1")
        self.hub = "hub-v1"

    def lancer(self, commande):
        nom = " ".join(commande)
        self.appels.append(nom)
        if nom in self.echec:
            raise ids_maj.CommandeEchouee(nom)
        if nom == "suricata-update" and self.regles_changent:
            self.regles.write_text("v2")
        if nom == "cscli hub upgrade" and self.hub_change:
            self.hub = "hub-v2"

    def lire(self, commande):
        if commande[:3] == ["cscli", "hub", "list"]:
            return self.hub
        return ""


def jouer(poste: Poste, presents=PRESENTS):
    return ids_maj.mettre_a_jour(poste.lancer, poste.lire, poste.racine, presence=lambda b: b in presents,
                                 maintenant=lambda: "2026-12-02T03:30:00+00:00")


def test_rien_n_a_change_rien_n_est_recharge(tmp_path):
    poste = Poste(tmp_path)
    etat = jouer(poste)
    assert "systemctl reload suricata" not in poste.appels and "systemctl reload crowdsec" not in poste.appels
    assert etat["suricata"]["change"] is False and etat["crowdsec"]["change"] is False
    assert poste.appels[:1] == ["suricata-update"]


def test_des_regles_nouvelles_rechargent_suricata_sans_le_redemarrer(tmp_path):
    poste = Poste(tmp_path, regles_changent=True)
    etat = jouer(poste)
    assert "systemctl reload suricata" in poste.appels
    assert "systemctl restart suricata" not in poste.appels
    assert etat["suricata"]["change"] is True


def test_un_hub_mis_a_jour_recharge_crowdsec(tmp_path):
    poste = Poste(tmp_path, hub_change=True)
    etat = jouer(poste)
    assert "cscli hub update" in poste.appels and "cscli hub upgrade" in poste.appels
    assert poste.appels.index("cscli hub update") < poste.appels.index("cscli hub upgrade")
    assert "systemctl reload crowdsec" in poste.appels
    assert etat["crowdsec"]["change"] is True


def test_un_echec_de_suricata_update_est_dit_et_n_empeche_pas_le_hub(tmp_path):
    poste = Poste(tmp_path, hub_change=True, echec={"suricata-update"})
    etat = jouer(poste)
    assert etat["suricata"]["erreur"] and etat["suricata"]["change"] is False
    assert "cscli hub upgrade" in poste.appels, "un outil en panne ne prive pas l'autre de sa mise à jour"
    assert etat["ok"] is False


def test_un_echec_du_hub_est_dit_et_n_empeche_pas_suricata(tmp_path):
    poste = Poste(tmp_path, regles_changent=True, echec={"cscli hub update"})
    etat = jouer(poste)
    assert etat["crowdsec"]["erreur"]
    assert "systemctl reload suricata" in poste.appels
    assert etat["ok"] is False


def test_un_outil_absent_est_saute_et_dit(tmp_path):
    poste = Poste(tmp_path)
    etat = jouer(poste, presents={"cscli"})
    assert "suricata-update" not in poste.appels
    assert etat["suricata"] == {"saute": "suricata-update absent", "change": False, "erreur": None}


def test_l_etat_est_ecrit_pour_le_prochain_lecteur_sans_secret(tmp_path):
    poste = Poste(tmp_path, regles_changent=True)
    jouer(poste)
    ecrit = json.loads((tmp_path / "var/lib/sparkd/ids-maj.json").read_text())
    assert ecrit["date"] == "2026-12-02T03:30:00+00:00" and ecrit["suricata"]["change"] is True


def test_main_rend_zero_quand_tout_va_bien_et_non_zero_sinon(tmp_path, monkeypatch):
    poste = Poste(tmp_path)
    assert ids_maj.main([], lancer=poste.lancer, lire=poste.lire, racine=tmp_path, presence=lambda b: True) == 0
    poste2 = Poste(tmp_path / "b", echec={"suricata-update"})
    assert ids_maj.main([], lancer=poste2.lancer, lire=poste2.lire, racine=tmp_path / "b", presence=lambda b: True) == 1
