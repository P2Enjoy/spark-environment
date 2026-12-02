"""Preuves de l'exécuteur fermé d'installation, joué avec des commandes doublées.

@verifies docs/BACKLOG.md#SPK-170 · docs/DAT.md §70.2 (un zpool importable qui
          n'est pas sain n'est jamais importé, par la console non plus) · §50.3
          (l'adoption d'un zpool existant) · docs/BACKLOG.md#SPK-176 · docs/DAT.md
          §70.6 (la mise à niveau ZFS, facultative et vérifiée) ·
          docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3 (les outils d'analyse de
          sécurité sont des dépendances : une Forge qui ne les a pas les reçoit,
          avec l'unité de mise à jour des signatures)

Aucune de ces preuves ne touche la machine : `_run` est remplacé par un double
qui rend, commande par commande, la sortie qu'une Forge rendrait, et qui
journalise chaque appel. Une écriture se lit donc dans le journal.
"""

from __future__ import annotations

import subprocess

import pytest

from sparkd import forge_install, ids
from sparkd.forge_install import ForgeInstallationError

#: Forme de `zpool import` sans argument, pour le pool qu'une installation ratée
#: avait laissé sur `spark-010` le 2026-11-18.
IMPORTABLE_DEGRADE = """\
   pool: spark
     id: 1234567890
  state: DEGRADED
 action: The pool can be imported despite missing or damaged devices.
 config:

\tspark       DEGRADED
\t  mirror-0  DEGRADED
\t    sda5    ONLINE
\t    sdb5    FAULTED
"""
IMPORTABLE_SAIN = IMPORTABLE_DEGRADE.replace("DEGRADED", "ONLINE").replace("FAULTED", "ONLINE")


class Machine:
    """Le double de `_run` : une table commande → (code, sortie), et un journal."""

    def __init__(self, reponses: dict[str, tuple[int, str]]):
        self.reponses = reponses
        self.appels: list[str] = []
        self.entrees: dict[str, str] = {}

    def __call__(self, command, *, timeout=120, input_text=None, check=True):
        ligne = " ".join(command)
        self.appels.append(ligne)
        if input_text is not None:
            self.entrees[ligne] = input_text
        code, sortie = self.reponses.get(ligne, (0, ""))
        if check and code:
            raise ForgeInstallationError(f"{command[0]} a refusé l'opération")
        return subprocess.CompletedProcess(command, code, sortie, "")


def _plan_adoption() -> dict:
    return {"storage": {"kind": "adopt", "poolName": "spark", "driver": "zfs",
                        "zpool": "spark", "imported": False, "destructive": False},
            "config": {"arcMaxGib": 16}}


def _machine(liste_importable: str) -> Machine:
    return Machine({
        "incus storage show spark": (1, ""),
        "zpool list -H -o name": (0, ""),
        "zpool import": (0, liste_importable),
    })


def test_l_adoption_d_un_zpool_importable_DEGRADE_est_REFUSEE_sans_rien_ecrire(monkeypatch):
    machine = _machine(IMPORTABLE_DEGRADE)
    monkeypatch.setattr(forge_install, "_run", machine)
    with pytest.raises(ForgeInstallationError) as refus:
        forge_install.phase_storage(_plan_adoption())
    message = str(refus.value)
    assert "DEGRADED" in message and "n'est pas importé" in message
    assert "sudo zpool import -f spark" in message and "wipefs" in message
    assert "zpool import spark" not in machine.appels, "aucune importation"
    assert not any(a.startswith("incus storage create") for a in machine.appels)


def test_l_adoption_d_un_zpool_importable_SAIN_l_importe_puis_le_declare(monkeypatch):
    machine = _machine(IMPORTABLE_SAIN)
    importe = {"fait": False}

    def run(command, **kw):
        ligne = " ".join(command)
        if ligne == "zpool import spark":
            importe["fait"] = True
        if ligne == "zpool list -H -o name" and importe["fait"]:
            machine.appels.append(ligne)
            return subprocess.CompletedProcess(command, 0, "spark\n", "")
        return machine(command, **kw)

    monkeypatch.setattr(forge_install, "_run", run)
    # Le reste de la phase (compression, ARC) n'est pas l'objet de cette preuve.
    monkeypatch.setattr(forge_install, "_atomic_write_if_changed", lambda *a, **k: False)
    monkeypatch.setattr(forge_install.Path, "read_text", lambda self, **k: "17179869184")
    monkeypatch.setattr(forge_install.Path, "exists", lambda self: False)
    forge_install.phase_storage(_plan_adoption())
    assert "zpool import spark" in machine.appels or importe["fait"]
    assert "incus storage create spark zfs source=spark" in machine.appels


def test_l_etat_importable_se_lit_pool_par_pool(monkeypatch):
    """Deux pools importables : on lit l'état de CELUI qu'on adopte."""
    autre = IMPORTABLE_SAIN.replace("pool: spark", "pool: tank")
    monkeypatch.setattr(forge_install, "_run", Machine({"zpool import": (0, autre + IMPORTABLE_DEGRADE)}))
    assert forge_install._etat_importable("tank") == "ONLINE"
    assert forge_install._etat_importable("spark") == "DEGRADED"
    assert forge_install._etat_importable("absent") is None


# --- SPK-176 · §70.6 : la mise à niveau ZFS, facultative et demandée --------
#
# @verifies docs/BACKLOG.md#SPK-176 · docs/DAT.md §70.6 (la clé zfsUpgrade ;
#           relire avant, vérifier après)

ZPOOL_UPGRADE_A_FAIRE = "This system supports ZFS pool feature flags.\n\nPOOL  FEATURE\n---------------\nspark\n      longname\n"
ZPOOL_UPGRADE_FAIT = "This system supports ZFS pool feature flags.\n\nEvery feature flags pool has all supported and requested features enabled.\n"


def _enveloppe(storage: dict) -> dict:
    return {"plan": {"version": 1, "system": {"os": "ubuntu 26.04", "architecture": "x86_64"},
                     "storage": storage,
                     "config": {"poolName": "spark", "bridgeName": "sparkbr0", "cpuReserve": 0.5,
                                "memoryReserveGib": 2, "arcMaxGib": 16, "reservedPorts": [22, 80, 443]},
                     "phases": [{"id": p, "label": p, "status": "pending"}
                                for p in forge_install.PHASES]},
            "confirmation": ""}


REUSE = {"kind": "reuse", "poolName": "spark", "driver": "zfs", "destructive": False}


@pytest.mark.parametrize("valeur", [False, "true", 1, None])
def test_zfsUpgrade_ne_s_envoie_que_true(monkeypatch, valeur):
    monkeypatch.setattr(forge_install, "_memory_total", lambda: 64 * 1024**3)
    with pytest.raises(ForgeInstallationError, match="ne s'envoie que demandée"):
        forge_install.validate_envelope(_enveloppe({**REUSE, "zfsUpgrade": valeur}))


def test_zfsUpgrade_est_refuse_sur_un_pool_qu_on_cree(monkeypatch):
    monkeypatch.setattr(forge_install, "_memory_total", lambda: 64 * 1024**3)
    natif = {"kind": "native", "poolName": "spark", "driver": "zfs",
             "devices": ["/dev/sda5", "/dev/sdb5"], "destructive": True, "zfsUpgrade": True}
    with pytest.raises(ForgeInstallationError, match="rien à mettre à niveau"):
        forge_install.validate_envelope(_enveloppe(natif))


def test_zfsUpgrade_true_passe_la_liste_fermee_de_la_reutilisation(monkeypatch):
    """La clé est retirée avant la comparaison à la liste fermée : le refus qui
    suit, s'il y en a un, ne parle plus du stockage."""
    monkeypatch.setattr(forge_install, "_memory_total", lambda: 64 * 1024**3)
    try:
        forge_install.validate_envelope(_enveloppe({**REUSE, "zfsUpgrade": True}))
    except ForgeInstallationError as refus:
        assert "stockage" not in str(refus) and "réutilisation" not in str(refus) \
            and "ZFS" not in str(refus), refus


def test_la_mise_a_niveau_relit_lance_puis_VERIFIE(monkeypatch):
    sorties = iter([ZPOOL_UPGRADE_A_FAIRE, ZPOOL_UPGRADE_FAIT])
    machine = Machine({"incus storage get spark zfs.pool_name": (0, "spark\n")})

    def run(command, **kw):
        if command == ["zpool", "upgrade"]:
            machine.appels.append("zpool upgrade (liste)")
            return subprocess.CompletedProcess(command, 0, next(sorties), "")
        return machine(command, **kw)

    monkeypatch.setattr(forge_install, "_run", run)
    assert forge_install.mettre_a_niveau_zfs("spark") == {"zfsUpgrade": "fait", "zpool": "spark"}
    assert machine.appels == ["incus storage get spark zfs.pool_name", "zpool upgrade (liste)",
                              "zpool upgrade spark", "zpool upgrade (liste)"]


def test_un_pool_deja_a_niveau_n_est_pas_touche(monkeypatch):
    machine = Machine({"incus storage get spark zfs.pool_name": (0, "spark\n"),
                       "zpool upgrade": (0, ZPOOL_UPGRADE_FAIT)})
    monkeypatch.setattr(forge_install, "_run", machine)
    assert forge_install.mettre_a_niveau_zfs("spark")["zfsUpgrade"] == "deja"
    assert "zpool upgrade spark" not in machine.appels


def test_un_pool_encore_liste_apres_la_mise_a_niveau_est_un_ECHEC(monkeypatch):
    machine = Machine({"incus storage get spark zfs.pool_name": (0, "spark\n"),
                       "zpool upgrade": (0, ZPOOL_UPGRADE_A_FAIRE)})
    monkeypatch.setattr(forge_install, "_run", machine)
    with pytest.raises(ForgeInstallationError, match="encore des fonctionnalités"):
        forge_install.mettre_a_niveau_zfs("spark")


#: Sortie RÉELLE de `zpool upgrade` sur `spark-experiment`, le 2026-11-18 à 12:33,
#: APRÈS `zpool upgrade spark` : 11 fonctionnalités activées, seule reste une
#: fonctionnalité (*) que `zpool upgrade` n'active jamais.
ZPOOL_UPGRADE_APRES_REEL = """\
This system supports ZFS pool feature flags.

All pools are formatted using feature flags.


Some supported features are not enabled on the following pools. Once a
feature is enabled the pool may become incompatible with software
that does not support the feature. See zpool-features(7) for details.

Note that the pool 'compatibility' feature can be used to inhibit
feature upgrades.

Features marked with (*) are not applied automatically on upgrade, and
must be applied explicitly with zpool-set(7).

POOL  FEATURE
---------------
spark
      dynamic_gang_header(*)
"""


def test_un_pool_qui_ne_liste_plus_que_des_fonctionnalites_ETOILEES_est_a_niveau(monkeypatch):
    """Le faux échec de la Forge de test (DAT §70.6, révisé) : la mise à niveau
    avait réussi, et l'exécuteur l'a déclarée en échec à cause d'un (*)."""
    sorties = iter([ZPOOL_UPGRADE_A_FAIRE, ZPOOL_UPGRADE_APRES_REEL])
    machine = Machine({"incus storage get spark zfs.pool_name": (0, "spark\n")})

    def run(command, **kw):
        if command == ["zpool", "upgrade"]:
            return subprocess.CompletedProcess(command, 0, next(sorties), "")
        return machine(command, **kw)

    monkeypatch.setattr(forge_install, "_run", run)
    assert forge_install.mettre_a_niveau_zfs("spark") == {"zfsUpgrade": "fait", "zpool": "spark"}


def test_un_pool_qui_ne_liste_que_des_ETOILEES_n_est_pas_relance(monkeypatch):
    """La reprise de l'installation après ce faux échec ne relance rien."""
    machine = Machine({"incus storage get spark zfs.pool_name": (0, "spark\n"),
                       "zpool upgrade": (0, ZPOOL_UPGRADE_APRES_REEL)})
    monkeypatch.setattr(forge_install, "_run", machine)
    assert forge_install.mettre_a_niveau_zfs("spark")["zfsUpgrade"] == "deja"
    assert "zpool upgrade spark" not in machine.appels


# --- SPK-198 · §79.3 : les outils d'analyse sont des dépendances ------------

def _dependances(monkeypatch, tmp_path, absents: set[str]) -> Machine:
    machine = Machine({
        "incus --version": (0, "7.7\n"),
        f"gpg --show-keys --with-colons {tmp_path}/etc/apt/keyrings/.zabbly.asc.tmp": (
            0, f"fpr:::::::::{forge_install.ZABBLY_FINGERPRINT}:\n"),
        "dpkg --print-architecture": (0, "amd64\n"),
        # SPK-204 : la clé du dépôt de CrowdSec, lue sous son nom temporaire.
        f"gpg --show-keys --with-colons {tmp_path}/etc/apt/keyrings/.crowdsec.asc.tmp": (
            0, f"pub:-:4096:1:376ED5326E93CD0C:1623225161:::-:::escaESCA::::::23::0:\nfpr:::::::::{ids.CROWDSEC_EMPREINTE}:\n"),
    })
    monkeypatch.setattr(forge_install, "_run", machine)
    monkeypatch.setattr(forge_install.shutil, "which",
                        lambda binaire: None if binaire in absents else f"/usr/bin/{binaire}")
    monkeypatch.setattr(forge_install, "Path", lambda chemin: tmp_path / str(chemin).lstrip("/"))

    class Reponse:
        def read(self):
            return b"cle"

    monkeypatch.setattr(forge_install.urllib.request, "urlopen", lambda *_a, **_k: Reponse())
    (tmp_path / "etc").mkdir()
    (tmp_path / "etc/os-release").write_text('VERSION_CODENAME="resolute"\n')
    return machine


def test_une_forge_sans_outils_d_analyse_les_recoit_avec_la_mise_a_jour_des_signatures(
        monkeypatch, tmp_path):
    machine = _dependances(monkeypatch, tmp_path, {"clamscan", "chkrootkit"})
    assert forge_install.phase_dependencies()["changed"] is True
    installation = next(a for a in machine.appels if a.startswith("apt-get install")
                        and "chkrootkit" in a)
    for paquet in forge_install.PAQUETS_ANALYSE:
        assert f" {paquet}" in installation, paquet
    assert "clamav-daemon" not in installation
    assert "systemctl enable --now clamav-freshclam.service" in machine.appels


def test_les_outils_d_analyse_s_installent_sans_leurs_recommandations(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.3

    Trouvé par le banc le 2026-12-01 : `chkrootkit` RECOMMANDE `default-mta`, donc
    postfix, qui écoute sur le port 25. Installé avec ses recommandations, il
    faisait rougir SEC-PORTS au préflight final de l'amorce, sur une VM neuve.
    """
    machine = _dependances(monkeypatch, tmp_path, {"chkrootkit"})
    forge_install.phase_dependencies()
    installation = next(a for a in machine.appels if a.startswith("apt-get install")
                        and "chkrootkit" in a)
    assert "--no-install-recommends" in installation.split(), installation
    for paquet in ("incus", "caddy", "nftables"):
        assert f" {paquet}" not in installation, "le socle garde son installation habituelle"


def test_une_forge_qui_a_deja_tout_n_est_pas_touchee(monkeypatch, tmp_path):
    machine = _dependances(monkeypatch, tmp_path, set())
    assert forge_install.phase_dependencies()["changed"] is False
    assert not any(a.startswith("apt-get") for a in machine.appels)


# --- SPK-204 · §80.8 : la détection d'intrusions est une dépendance de la Forge ---------------------------------------------------


def test_une_forge_sans_detection_recoit_suricata_et_crowdsec_sans_leurs_recommandations(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (les paquets, sans leurs recommandations), §80.13 (M2 : `suricata-update` est un paquet à part)"""
    machine = _dependances(monkeypatch, tmp_path, {"suricata", "cscli"})
    assert forge_install.phase_dependencies()["changed"] is True
    suricata = next(a for a in machine.appels if a.startswith("apt-get install") and "suricata" in a)
    assert "--no-install-recommends" in suricata.split() and " suricata-update" in suricata
    crowdsec = next(a for a in machine.appels if a.startswith("env DEBIAN_FRONTEND=noninteractive apt-get install") and " crowdsec " in a + " ")
    assert "--no-install-recommends" in crowdsec.split() and "crowdsec-firewall-bouncer-nftables" in crowdsec


def test_la_question_debconf_est_repondue_AVANT_l_installation_de_crowdsec(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.2 point 2, §80.13 (M5), §80.14 (décision 3) · CLAUDE.md §11

    Mesuré sur la machine du banc : sans cette réponse, la postinst du paquet enrôle la Forge auprès du service central de CrowdSec et active le partage des
    signaux — contre l'arbitrage du responsable. `DISABLE_ONLINE_API` n'y est pas lue. C'est un contact avec un tiers : l'ordre est la preuve.
    """
    machine = _dependances(monkeypatch, tmp_path, {"cscli"})
    forge_install.phase_dependencies()
    reponse = machine.appels.index("debconf-set-selections")
    installation = next(i for i, a in enumerate(machine.appels) if a.startswith("env DEBIAN_FRONTEND=noninteractive apt-get install") and "crowdsec" in a)
    assert reponse < installation
    assert machine.entrees["debconf-set-selections"].strip() == "crowdsec crowdsec/capi boolean false"
    # Et aucune commande de l'exécuteur ne s'adresse au service central.
    assert not any("capi" in a.split() or "cscli" in a.split() for a in machine.appels)


def test_le_depot_de_crowdsec_est_pose_puis_connu_d_apt_avant_l_installation(monkeypatch, tmp_path):
    machine = _dependances(monkeypatch, tmp_path, {"cscli"})
    forge_install.phase_dependencies()
    assert (tmp_path / "etc/apt/sources.list.d/crowdsec.sources").read_text() == ids.source_apt_crowdsec()
    assert (tmp_path / "etc/apt/keyrings/crowdsec.asc").read_bytes() == b"cle"
    mises_a_jour = [i for i, a in enumerate(machine.appels) if a == "apt-get update"]
    installation = next(i for i, a in enumerate(machine.appels) if a.startswith("env DEBIAN_FRONTEND=noninteractive apt-get install"))
    assert mises_a_jour[-1] < installation, "apt doit connaître le dépôt avant d'y chercher crowdsec"


def test_une_cle_d_empreinte_inattendue_arrete_l_installation_avant_crowdsec(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 : l'empreinte est vérifiée AVANT toute confiance."""
    machine = _dependances(monkeypatch, tmp_path, {"cscli"})
    machine.reponses[f"gpg --show-keys --with-colons {tmp_path}/etc/apt/keyrings/.crowdsec.asc.tmp"] = (
        0, "pub:-:4096:1:AAAA:1:::-:::escaESCA::::::23::0:\nfpr:::::::::" + "B" * 40 + ":\n")
    with pytest.raises(ForgeInstallationError, match="empreinte"):
        forge_install.phase_dependencies()
    assert not any("crowdsec" in a for a in machine.appels if a.startswith(("env ", "debconf")))
    assert not (tmp_path / "etc/apt/keyrings/crowdsec.asc").exists()
    assert not (tmp_path / "etc/apt/sources.list.d/crowdsec.sources").exists()


@pytest.mark.parametrize("binaire", ids.BINAIRES)
def test_les_binaires_de_detection_font_partie_de_ce_que_la_phase_exige(binaire, monkeypatch, tmp_path):
    """Une Forge à laquelle il manque un seul binaire de détection rejoue la phase : le rejeu de l'amorce la rattrape (OP-66)."""
    machine = _dependances(monkeypatch, tmp_path, {binaire})
    assert forge_install.phase_dependencies()["changed"] is True
    assert any(a.startswith("apt-get install") for a in machine.appels)
