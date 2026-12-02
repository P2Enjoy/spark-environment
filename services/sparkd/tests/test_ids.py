"""@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (les paquets, le dépôt amont à empreinte vérifiée AVANT toute confiance, la réponse `debconf` donnée AVANT l'installation,
           l'unité de Suricata sur l'interface publique, la configuration de CrowdSec sans partage), §80.13 (M1 l'interface, M2 l'unité, M4 le dépôt et la clé, M5 le partage, M6 le
           videur), §80.14 (décisions 1, 2, 3, 4 : le videur n'est pas activé, aucun contact avec le service central) · CLAUDE.md §11

Les preuves du module `sparkd.ids`, sans machine : ce qu'il rend, ce qu'il refuse, et ce qu'il ordonne à `systemctl`.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from sparkd import ids


# --- l'interface publique (M1) ---------------------------------------------------------------------------------------------


def test_l_interface_est_celle_de_la_route_par_defaut_pas_eno1():
    banc = "1.1.1.1 via 10.0.2.2 dev enp0s2 src 10.0.2.15 uid 0 \n    cache \n"
    assert ids.interface_publique(lambda c: banc) == "enp0s2"
    scaleway = "1.1.1.1 via 51.158.54.1 dev eno1 src 51.158.54.202 uid 0\n"
    assert ids.interface_publique(lambda c: scaleway) == "eno1"


def test_une_route_illisible_ne_devine_rien():
    assert ids.interface_publique(lambda c: "") is None
    assert ids.interface_publique(lambda c: "RTNETLINK answers: Network is unreachable") is None


def test_la_commande_de_releve_est_la_route_vers_une_adresse_publique():
    vu = []
    ids.interface_publique(lambda c: vu.append(c) or "")
    assert vu == [["ip", "-o", "route", "get", "1.1.1.1"]]


# --- l'unité de Suricata (M2) ----------------------------------------------------------------------------------------------


def test_l_unite_de_suricata_capture_l_interface_publique_et_remet_a_zero_l_ancienne_commande():
    texte = ids.rendre_dropin_suricata("enp0s2")
    lignes = [l for l in texte.splitlines() if l.strip() and not l.startswith("#")]
    assert lignes[0] == "[Service]"
    # Un `ExecStart=` vide REMET À ZÉRO celui du paquet : systemd refuse deux `ExecStart` sur un service qui n'est pas `oneshot`.
    assert lignes[1] == "ExecStart="
    assert lignes[2] == ("ExecStart=/usr/bin/suricata -D --af-packet=enp0s2 -c /etc/suricata/suricata.yaml "
                         "--pidfile /var/run/suricata/suricata.pid")
    assert len(lignes) == 3


@pytest.mark.parametrize("mauvais", ["", "eth0; rm -rf /", "a b", "x" * 40, "../x", "-D", "eno1\nExecStartPost=/bin/sh"])
def test_une_interface_douteuse_n_entre_jamais_dans_une_unite(mauvais):
    with pytest.raises(ids.IdsError):
        ids.rendre_dropin_suricata(mauvais)


# --- la configuration de CrowdSec : aucun partage (M5) -----------------------------------------------------------------------


def test_la_configuration_locale_de_crowdsec_coupe_le_partage_et_les_listes_communautaires():
    texte = ids.CONFIG_LOCALE_CROWDSEC
    attendu = ["api:", "  server:", "    online_client:", "      sharing: false", "      pull:",
               "        community: false", "        blocklists: false"]
    lignes = [l for l in texte.splitlines() if l.strip() and not l.lstrip().startswith("#")]
    assert lignes == attendu


def test_la_reponse_debconf_refuse_l_enrolement_a_l_api_centrale():
    """Mesuré (M5) : `DISABLE_ONLINE_API` n'est PAS lue par la postinst du paquet Debian ; la question `crowdsec/capi` l'est."""
    assert ids.DEBCONF_CAPI == "crowdsec crowdsec/capi boolean false"


# --- le dépôt amont, sa clé, sa suite (M4) -----------------------------------------------------------------------------------


def test_le_depot_est_la_suite_generique_any_signee_par_la_cle_posee():
    texte = ids.source_apt_crowdsec()
    assert "URIs: https://packagecloud.io/crowdsec/crowdsec/any" in texte
    assert "Suites: any" in texte and "Components: main" in texte
    assert "Signed-By: /etc/apt/keyrings/crowdsec.asc" in texte
    assert "Types: deb" in texte and "Enabled: yes" in texte


def test_l_empreinte_epinglee_est_celle_relevee_le_2026_12_02():
    assert ids.CROWDSEC_EMPREINTE == "6A89E3C2303A901A889971D3376ED5326E93CD0C"


GPG_BONNE = ("pub:-:4096:1:376ED5326E93CD0C:1623225161:::-:::escaESCA::::::23::0:\n"
             f"fpr:::::::::{ids.CROWDSEC_EMPREINTE}:\n"
             "uid:-::::1623225161::0958::https\\x3a//packagecloud.io/crowdsec/crowdsec::::::::::0:\n"
             "fpr:::::::::C358C5638A13ACC3A665A9419EB2753BF09DFB77:\n")


def test_une_cle_d_empreinte_inattendue_est_refusee():
    assert ids.empreinte_attendue(GPG_BONNE) is True
    assert ids.empreinte_attendue("fpr:::::::::" + "0" * 40 + ":\n") is False
    assert ids.empreinte_attendue("") is False
    # La sous-clé seule ne suffit pas : l'empreinte épinglée est celle de la clé primaire.
    assert ids.empreinte_attendue("fpr:::::::::C358C5638A13ACC3A665A9419EB2753BF09DFB77:\n") is False


class Poste:
    """Le double des trois gestes du poseur de dépôt : télécharger, lire l'empreinte, écrire."""

    def __init__(self, racine: Path, gpg: str, cle: bytes = b"CLE"):
        self.racine, self.gpg, self.cle = racine, gpg, cle
        self.journal: list[str] = []

    def telecharger(self, url: str) -> bytes:
        self.journal.append(f"telecharger {url}")
        return self.cle

    def empreintes(self, chemin: Path) -> str:
        self.journal.append(f"gpg {chemin.name}")
        return self.gpg


def test_la_cle_n_est_posee_qu_apres_la_verification_de_son_empreinte(tmp_path):
    poste = Poste(tmp_path, GPG_BONNE)
    ids.poser_depot_crowdsec(tmp_path, poste.telecharger, poste.empreintes)
    cle = tmp_path / "etc/apt/keyrings/crowdsec.asc"
    assert cle.read_bytes() == b"CLE"
    assert (tmp_path / "etc/apt/sources.list.d/crowdsec.sources").read_text() == ids.source_apt_crowdsec()
    # La clé est LUE sous un nom temporaire : jamais sous son nom final avant la vérification.
    assert poste.journal == [f"telecharger {ids.CROWDSEC_CLE_URL}", "gpg .crowdsec.asc.tmp"]
    assert not list((tmp_path / "etc/apt/keyrings").glob(".*tmp"))


def test_une_cle_d_empreinte_inattendue_ne_pose_ni_cle_ni_depot(tmp_path):
    poste = Poste(tmp_path, "fpr:::::::::" + "A" * 40 + ":\n")
    with pytest.raises(ids.IdsError, match="empreinte"):
        ids.poser_depot_crowdsec(tmp_path, poste.telecharger, poste.empreintes)
    assert not (tmp_path / "etc/apt/keyrings/crowdsec.asc").exists()
    assert not (tmp_path / "etc/apt/sources.list.d/crowdsec.sources").exists()
    assert not list((tmp_path / "etc/apt/keyrings").glob(".*tmp")), "la clé refusée ne reste pas sur le disque"


def test_un_depot_injoignable_est_dit_et_ne_pose_rien(tmp_path):
    def injoignable(url):
        raise OSError("réseau coupé")
    with pytest.raises(ids.IdsError, match="injoignable"):
        ids.poser_depot_crowdsec(tmp_path, injoignable, lambda c: GPG_BONNE)
    assert not (tmp_path / "etc/apt/sources.list.d/crowdsec.sources").exists()


def test_poser_deux_fois_le_depot_ne_change_rien_la_seconde(tmp_path):
    poste = Poste(tmp_path, GPG_BONNE)
    assert ids.poser_depot_crowdsec(tmp_path, poste.telecharger, poste.empreintes) is True
    assert ids.poser_depot_crowdsec(tmp_path, poste.telecharger, poste.empreintes) is False


# --- l'écriture et l'alignement ----------------------------------------------------------------------------------------------


def machine(actifs: set[str] | None = None, regles: bool = True):
    """Un `runner` qui journalise, et un `lire` qui répond à `systemctl is-active`."""
    appels: list[list[str]] = []
    actifs = actifs if actifs is not None else set()

    def lancer(commande):
        appels.append(commande)

    def lire(commande):
        if commande[:2] == ["systemctl", "is-active"]:
            return "active" if commande[2] in actifs else "inactive"
        return ""
    return appels, lancer, lire


PRESENTS = {"suricata", "suricata-update", "cscli", "crowdsec", "crowdsec-firewall-bouncer"}


def test_sans_les_paquets_rien_n_est_ecrit_ni_lance(tmp_path):
    appels, lancer, lire = machine()
    assert ids.ecrire(tmp_path, "enp0s2", presence=lambda b: False) == ids.Changements(False, False)
    ids.aligner(lancer, lire, tmp_path, ids.Changements(False, False), presence=lambda b: False)
    assert appels == []
    assert not (tmp_path / "etc/systemd/system/suricata.service.d").exists()
    assert not (tmp_path / "etc/crowdsec/config.yaml.local").exists()


def test_ecrire_pose_l_unite_et_la_configuration_puis_se_tait(tmp_path):
    premier = ids.ecrire(tmp_path, "enp0s2", presence=lambda b: b in PRESENTS)
    assert premier == ids.Changements(True, True)
    assert (tmp_path / "etc/systemd/system/suricata.service.d/spark.conf").read_text() == ids.rendre_dropin_suricata("enp0s2")
    assert (tmp_path / "etc/crowdsec/config.yaml.local").read_text() == ids.CONFIG_LOCALE_CROWDSEC
    assert ids.ecrire(tmp_path, "enp0s2", presence=lambda b: b in PRESENTS) == ids.Changements(False, False)
    # Une interface différente est un changement : l'unité est réécrite.
    assert ids.ecrire(tmp_path, "eno1", presence=lambda b: b in PRESENTS) == ids.Changements(True, False)


def test_les_regles_sont_mises_a_jour_AVANT_le_premier_demarrage_de_suricata(tmp_path):
    """Mesuré (M2) : l'unité livrée échoue sans `suricata.rules`."""
    appels, lancer, lire = machine()
    ids.aligner(lancer, lire, tmp_path, ids.Changements(True, True), presence=lambda b: b in PRESENTS)
    noms = [" ".join(c) for c in appels]
    assert noms.index("suricata-update") < noms.index("systemctl restart suricata")


def test_des_regles_deja_la_ne_sont_pas_retelechargees(tmp_path):
    (tmp_path / "var/lib/suricata/rules").mkdir(parents=True)
    (tmp_path / "var/lib/suricata/rules/suricata.rules").write_text("alert ...")
    appels, lancer, lire = machine({"suricata", "crowdsec"})
    ids.aligner(lancer, lire, tmp_path, ids.Changements(False, False), presence=lambda b: b in PRESENTS)
    assert ["suricata-update"] not in appels


def test_une_unite_changee_redemarre_suricata_une_unite_identique_ne_le_touche_pas(tmp_path):
    (tmp_path / "var/lib/suricata/rules").mkdir(parents=True)
    (tmp_path / "var/lib/suricata/rules/suricata.rules").write_text("alert ...")
    appels, lancer, lire = machine({"suricata", "crowdsec"})
    ids.aligner(lancer, lire, tmp_path, ids.Changements(True, False), presence=lambda b: b in PRESENTS)
    assert ["systemctl", "restart", "suricata"] in appels
    appels2, lancer2, lire2 = machine({"suricata", "crowdsec"})
    ids.aligner(lancer2, lire2, tmp_path, ids.Changements(False, False), presence=lambda b: b in PRESENTS)
    assert ["systemctl", "restart", "suricata"] not in appels2
    assert ["systemctl", "restart", "crowdsec"] not in appels2


def test_un_suricata_arrete_est_demarre_meme_sans_changement(tmp_path):
    (tmp_path / "var/lib/suricata/rules").mkdir(parents=True)
    (tmp_path / "var/lib/suricata/rules/suricata.rules").write_text("alert ...")
    appels, lancer, lire = machine({"crowdsec"})
    ids.aligner(lancer, lire, tmp_path, ids.Changements(False, False), presence=lambda b: b in PRESENTS)
    assert ["systemctl", "reset-failed", "suricata"] in appels
    assert ["systemctl", "enable", "--now", "suricata"] in appels


def test_une_configuration_de_crowdsec_changee_le_redemarre(tmp_path):
    (tmp_path / "var/lib/suricata/rules").mkdir(parents=True)
    (tmp_path / "var/lib/suricata/rules/suricata.rules").write_text("alert ...")
    appels, lancer, lire = machine({"suricata", "crowdsec"})
    ids.aligner(lancer, lire, tmp_path, ids.Changements(False, True), presence=lambda b: b in PRESENTS)
    assert ["systemctl", "restart", "crowdsec"] in appels


def test_le_videur_est_desactive_jamais_active_par_ce_lot(tmp_path):
    """§80.14 décision 4 : sans liste blanche (SPK-206), la première fausse alerte `ssh` enfermerait l'exploitant dehors.

    Le paquet ACTIVE son videur et l'unité redémarre toutes les 10 s sans clé valide : on le désactive explicitement.
    """
    appels, lancer, lire = machine({"suricata", "crowdsec", "crowdsec-firewall-bouncer"})
    ids.aligner(lancer, lire, tmp_path, ids.Changements(False, False), presence=lambda b: b in PRESENTS)
    assert ["systemctl", "disable", "--now", "crowdsec-firewall-bouncer"] in appels
    assert not any("enable" in c and "crowdsec-firewall-bouncer" in c for c in appels)
    assert not any(c[:2] == ["cscli", "bouncers"] for c in appels), "aucun videur n'est enregistré par ce lot"


def test_aucune_commande_de_ce_lot_ne_contacte_le_service_central(tmp_path):
    appels, lancer, lire = machine()
    ids.aligner(lancer, lire, tmp_path, ids.Changements(True, True), presence=lambda b: b in PRESENTS)
    for commande in appels:
        assert "capi" not in " ".join(commande), commande
        assert commande[:2] != ["cscli", "console"], commande
