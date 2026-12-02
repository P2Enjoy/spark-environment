"""Preuves de l'installateur distribué avec le paquet sparkd.

@verifies docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5 (la mise à jour aligne
          l'unité qui porte Caddy, avant de redémarrer sparkd)
          · docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.4 (l'unité d'analyse rendue
          avec le Python du paquet, ses deux minuteurs posés et activés)
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from sparkd import cgroup, install


def unites(fichier: str, api: str, api_actif: str):
    """Un lecteur d'état d'unités : ce que `systemctl show` rendrait."""
    valeurs = {("caddy.service", "UnitFileState"): fichier,
               ("caddy-api.service", "UnitFileState"): api,
               ("caddy-api.service", "ActiveState"): api_actif}

    def lire(commande: list[str]) -> str:
        return valeurs.get((commande[-1], commande[3]), "")
    return lire


#: Une Forge dont Caddy est déjà porté comme le §51.5 l'exige.
ALIGNEE = unites("masked", "enabled", "active")
#: Une Forge telle que l'exécuteur la laissait avant SPK-129.
AVANT_SPK129 = unites("enabled", "disabled", "inactive")


def paths(tmp_path: Path) -> install.Paths:
    python = tmp_path / "opt" / "sparkd" / "venv" / "bin" / "python"
    python.parent.mkdir(parents=True)
    python.touch()
    return install.Paths(prefix=python.parent.parent.parent,
                         state=tmp_path / "state",
                         systemd=tmp_path / "systemd", python=python,
                         racine=tmp_path / "racine")


def test_les_unites_sont_lues_depuis_le_paquet():
    """@verifies docs/BACKLOG.md#SPK-66

    Sans ces ressources, un ``pip install git+…`` réussirait mais ne pourrait
    jamais rendre le service persistant : ce serait une installation à moitié.
    """
    service = install.packaged_unit("sparkd.service")
    slice_ = install.packaged_unit("spark.slice")
    assert "@SPARKD_PYTHON@ -m sparkd" in service
    assert "CPUWeight=1" in slice_


def test_une_unite_DELEGUEE_placee_DANS_la_tranche_maintient_les_controleurs():
    """@verifies docs/BACKLOG.md#SPK-71 · docs/DAT.md §32.4 ter

    MESURÉ le 2026-09-01 sur la Forge réinstallée :

        écriture directe -> cpuset cpu io memory pids
        daemon-reload    -> (vide)

    systemd n'active un contrôleur dans le `subtree_control` d'une tranche que
    si une UNITÉ SOUS ELLE le réclame. Les Sparks ne sont pas des unités systemd
    — Incus les place par `lxc.cgroup.dir.container` — donc sans cette unité
    déléguée, rien ne réclame jamais rien : les limites ne s'appliquent pas dans
    la tranche et la réservation redevient proportionnelle EN SILENCE.
    """
    unite = install.packaged_unit(install.DELEGATION_UNIT)
    assert "Slice=spark.slice" in unite, "sans quoi elle ne delegue pas au bon parent"
    ligne = [l for l in unite.splitlines() if l.startswith("Delegate=")]
    assert len(ligne) == 1, "une seule directive Delegate=, sinon la derniere gagne"
    delegues = ligne[0].split("=", 1)[1].split()
    for controleur in cgroup.REQUIRED_CONTROLLERS:
        assert controleur in delegues, f"{controleur} doit etre delegue"
    assert "io" in delegues and "pids" in delegues
    # Un processus VIVANT est necessaire : un cgroup sans tache disparait, et
    # avec lui la raison qu'a systemd d'activer les controleurs chez le parent.
    assert "ExecStart=" in unite and "Restart=always" in unite


def test_la_tranche_ne_porte_PAS_de_Delegate_qui_serait_ignore():
    """@verifies docs/BACKLOG.md#SPK-71 · docs/DAT.md §32.4 ter

    MESURÉ : `Delegate=` sur une tranche est ignore — la delegation n'est
    honoree que pour les unites de service et de portee. Sur la Forge,
    `systemctl show spark.slice -p Delegate` rendait `no` alors que l'unite
    portait la directive. La laisser ferait croire le probleme resolu.
    """
    slice_ = install.packaged_unit("spark.slice")
    directives = [l.split("=", 1)[0] for l in slice_.splitlines()
                  if l and not l.startswith("#") and "=" in l]
    assert "Delegate" not in directives


def test_la_tranche_ne_s_appuie_plus_sur_un_Accounting_retire():
    """@verifies docs/BACKLOG.md#SPK-71 · docs/DAT.md §32.4 ter

    `CPUAccounting=` a été RETIRÉ de systemd 259, qui le journalise et l'ignore.
    Les deux autres n'ont jamais peuplé le `subtree_control` de la tranche —
    un `…Accounting=` active le contrôleur chez le PARENT. Les garder
    entretiendrait la croyance qui a produit le défaut, donc on prouve leur
    absence plutôt que de la constater un jour de panne.
    """
    slice_ = install.packaged_unit("spark.slice")
    directives = [l.split("=", 1)[0] for l in slice_.splitlines()
                  if l and not l.startswith("#") and "=" in l]
    for retiree in ("CPUAccounting", "MemoryAccounting", "IOAccounting"):
        assert retiree not in directives, f"{retiree}= ne delegue rien a la tranche"


def test_le_chemin_du_venv_n_est_pas_resolu_vers_le_python_systeme(monkeypatch):
    """@verifies docs/BACKLOG.md#SPK-66

    Les venvs Ubuntu lient souvent `bin/python` vers `/usr/bin/python3`. Le
    résoudre est un défaut de disponibilité : l'unité perd alors le paquet.
    """
    monkeypatch.setattr(install.sys, "executable", "/opt/sparkd/venv/bin/python")
    cible = install.Paths.installed()
    assert cible.python == Path("/opt/sparkd/venv/bin/python")
    assert cible.prefix == Path("/opt/sparkd")


def test_l_installateur_pose_les_unites_du_paquet_et_le_commit(monkeypatch, tmp_path):
    cible = paths(tmp_path)
    commandes: list[list[str]] = []
    jalons: list[tuple[str, str]] = []
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    monkeypatch.setattr(install, "__version__", "0.post1.dev1+gabc123def456")

    install.install(cible, runner=commandes.append, healthcheck=lambda: True,
                    preflight=lambda: 0, uid=0, sleep=lambda _: None,
                    announce=lambda phase, state: jalons.append((phase, state)),
                    lire=AVANT_SPK129)

    service = (cible.systemd / "sparkd.service").read_text(encoding="utf-8")
    assert f"ExecStart={cible.python} -m sparkd" in service
    assert (cible.systemd / "spark.slice").is_file()
    assert (cible.systemd / install.DELEGATION_UNIT).is_file()
    assert commandes == [
        ["systemctl", "daemon-reload"],
        ["systemctl", "start", "spark.slice"],
        # `enable` autant que `restart` : la tranche doit retrouver ses
        # controleurs apres un redemarrage (docs/DAT.md §32.4).
        ["systemctl", "enable", install.DELEGATION_UNIT],
        ["systemctl", "restart", install.DELEGATION_UNIT],
        # SPK-108 · §56.3 : le pare-feu du bridge est un fichier du produit ;
        # une racine vierge le reçoit et l'active, sans second daemon-reload.
        ["systemctl", "enable", "--now", "spark-firewall.service"],
        ["systemctl", "reload-or-restart", "spark-firewall.service"],
        # SPK-129 · §51.5 : Caddy porté par `caddy-api.service` AVANT le
        # redémarrage de sparkd, qui réconciliera contre lui.
        ["systemctl", "disable", "caddy.service"],
        ["systemctl", "mask", "--now", "caddy.service"],
        ["systemctl", "enable", "--now", "caddy-api.service"],
        # SPK-198 · §79.4 : les minuteurs des analyses de sécurité.
        ["systemctl", "enable", "--now", "spark-analyse-rapide.timer",
         "spark-analyse-complete.timer"],
        # SPK-204 · §80.8 : le minuteur de la détection d'intrusions. Sans les paquets (aucun binaire), aucun service.
        ["systemctl", "enable", "--now", "spark-ids-maj.timer"],
        ["systemctl", "enable", "sparkd"],
        ["systemctl", "restart", "sparkd"],
    ]
    analyse = (cible.systemd / "spark-analyse@.service").read_text(encoding="utf-8")
    assert f"ExecStart={cible.python} -m sparkd.analyse %i" in analyse
    assert "@SPARKD_PYTHON@ -m" not in "\n".join(
        l for l in analyse.splitlines() if not l.startswith("#"))
    for minuteur in install.ANALYSE_TIMERS:
        assert (cible.systemd / minuteur).is_file()
    assert (cible.racine / "etc/sparkd/firewall.nft").is_file()
    assert "Restart=on-failure" in (
        cible.racine / "etc/systemd/system/caddy-api.service.d/spark.conf").read_text()
    assert (cible.racine / "etc/systemd/system/spark-firewall.service").is_file()
    build = json.loads(cible.build.read_text(encoding="utf-8"))
    assert build["commit"] == "abc123def456"
    assert build["installed_from"] == "paquet sparkd 0.post1.dev1+gabc123def456"
    assert jalons == [
        ("units", "in_progress"), ("units", "done"),
        ("daemon_reload", "in_progress"), ("daemon_reload", "done"),
        ("restart", "in_progress"), ("restart", "done"),
        ("healthz", "in_progress"), ("healthz", "done"),
        ("preflight", "in_progress"), ("preflight", "done"),
    ]


def test_une_mise_a_jour_rejouee_ne_recharge_pas_un_pare_feu_identique(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3

    C'est par la mise à jour du paquet qu'une Forge existante reçoit la règle
    de l'ingress (OP-21). Rejouée sur un pare-feu déjà à jour, elle ne passe
    aucune commande de pare-feu : la pose est idempotente par comparaison du
    fichier, plus par une étiquette.
    """
    cible = paths(tmp_path)
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    arguments = dict(healthcheck=lambda: True, preflight=lambda: 0, uid=0,
                     sleep=lambda _: None, announce=lambda *_: None, lire=ALIGNEE)
    install.install(cible, runner=lambda _: None, **arguments)
    commandes: list[list[str]] = []
    install.install(cible, runner=commandes.append, **arguments)
    assert not any("spark-firewall.service" in c for c in commandes)


def test_le_bridge_du_pare_feu_est_celui_du_service(tmp_path):
    """@verifies docs/BACKLOG.md#SPK-108 · docs/DAT.md §56.3

    L'installateur tourne hors du service, sans son `EnvironmentFile` : il lit
    `/etc/sparkd/sparkd.env` pour poser la table sur le bridge que `sparkd`
    emploie réellement, et non sur celui que le poste suppose.
    """
    cible = paths(tmp_path)
    env = cible.racine / "etc/sparkd/sparkd.env"
    env.parent.mkdir(parents=True)
    env.write_text("# commentaire\nSPARKD_NETWORK_BRIDGE=\"forgebr1\"\n", encoding="utf-8")
    assert install._bridge_configure(cible) == "forgebr1"
    assert install._bridge_configure(paths(tmp_path / "vierge")) == "sparkbr0"


def test_no_start_ne_fait_pas_passer_une_forge_incomplete_pour_prete(tmp_path):
    cible = paths(tmp_path)
    commandes: list[list[str]] = []
    called = False

    def preflight() -> int:
        nonlocal called
        called = True
        return 1

    install.install(cible, runner=commandes.append, healthcheck=lambda: False,
                    preflight=preflight, uid=0, sleep=lambda _: None, start=False,
                    lire=AVANT_SPK129)
    assert commandes == [
        ["systemctl", "daemon-reload"],
        ["systemctl", "start", "spark.slice"],
        ["systemctl", "enable", install.DELEGATION_UNIT],
        ["systemctl", "restart", install.DELEGATION_UNIT],
    ]
    assert called is False


def test_un_echec_de_preflight_empeche_le_faux_succes(tmp_path):
    with pytest.raises(install.InstallationError, match="préflight rouge"):
        install.install(paths(tmp_path), runner=lambda _: None, healthcheck=lambda: True,
                        preflight=lambda: 1, uid=0, sleep=lambda _: None, lire=ALIGNEE)


def test_l_installateur_refuse_de_s_executer_sans_root(tmp_path):
    with pytest.raises(install.InstallationError, match="root"):
        install.install(paths(tmp_path), uid=1000)


def test_build_n_a_pas_besoin_d_une_variable_de_commit(monkeypatch, tmp_path):
    cible = paths(tmp_path)
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "0123456789ab")
    monkeypatch.setattr(install, "__version__", "0.post1.dev1+g0123456789ab")
    install.write_build(cible, now=lambda: datetime(2026, 8, 21, tzinfo=timezone.utc))
    assert json.loads(cible.build.read_text(encoding="utf-8")) == {
        "commit": "0123456789ab",
        "dirty": False,
        "installed_at": "2026-08-21T00:00:00+00:00",
        "installed_from": "paquet sparkd 0.post1.dev1+g0123456789ab",
    }


def test_une_mise_a_jour_sur_une_forge_alignee_ne_touche_pas_a_caddy(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5

    Rejouée sur une Forge déjà alignée, la mise à jour ne passe AUCUNE commande
    sur Caddy : l'arrêter et le relancer couperait l'ingress pour rien.
    """
    cible = paths(tmp_path)
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    arguments = dict(healthcheck=lambda: True, preflight=lambda: 0, uid=0,
                     sleep=lambda _: None, announce=lambda *_: None, lire=ALIGNEE)
    install.install(cible, runner=lambda _: None, **arguments)
    commandes: list[list[str]] = []
    install.install(cible, runner=commandes.append, **arguments)
    assert not any("caddy" in " ".join(c) for c in commandes)


# --- SPK-204 · docs/DAT.md §80.8 : la détection d'intrusions -------------------------------------------------------------------


IDS_PRESENTS = {"suricata", "suricata-update", "cscli", "crowdsec-firewall-bouncer"}


def _lire_ids(commande):
    if commande[:2] == ["ip", "-o"]:
        return "1.1.1.1 via 10.0.2.2 dev enp0s2 src 10.0.2.15 uid 0"
    if commande[:2] == ["systemctl", "is-active"]:
        return "inactive"
    return ALIGNEE(commande)


def test_l_installateur_pose_la_detection_d_intrusions_quand_les_paquets_sont_la(monkeypatch, tmp_path):
    """@verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 : l'unité de Suricata sur l'interface RELEVÉE, la configuration de CrowdSec sans partage,
    le minuteur de mise à jour — et le videur DÉSACTIVÉ, jamais activé (§80.14, décision 4)."""
    cible = paths(tmp_path)
    commandes: list[list[str]] = []
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    install.install(cible, runner=commandes.append, healthcheck=lambda: True, preflight=lambda: 0, uid=0,
                    sleep=lambda _: None, announce=lambda *_: None, lire=_lire_ids,
                    presence=lambda b: b in IDS_PRESENTS)
    assert (cible.racine / "etc/systemd/system/suricata.service.d/spark.conf").read_text(encoding="utf-8").count("--af-packet=enp0s2") == 1
    assert "sharing: false" in (cible.racine / "etc/crowdsec/config.yaml.local").read_text(encoding="utf-8")
    assert ["systemctl", "enable", "--now", "spark-ids-maj.timer"] in commandes
    assert ["systemctl", "disable", "--now", "crowdsec-firewall-bouncer"] in commandes
    assert not any(c[:2] == ["systemctl", "enable"] and "crowdsec-firewall-bouncer" in c for c in commandes)
    # L'unité d'écriture du drop-in précède le `daemon-reload` commun, qui la relit.
    assert (cible.racine / "etc/systemd/system/suricata.service.d/spark.conf").is_file()
    assert commandes.index(["systemctl", "daemon-reload"]) < commandes.index(["systemctl", "restart", "suricata"])


def test_la_mise_a_jour_de_detection_est_une_unite_du_paquet_rendue_avec_son_python(monkeypatch, tmp_path):
    cible = paths(tmp_path)
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    install.install(cible, runner=lambda _: None, healthcheck=lambda: True, preflight=lambda: 0, uid=0,
                    sleep=lambda _: None, announce=lambda *_: None, lire=ALIGNEE, presence=lambda b: False)
    service = (cible.systemd / "spark-ids-maj.service").read_text(encoding="utf-8")
    assert f"ExecStart={cible.python} -m sparkd.ids_maj" in service
    assert "@SPARKD_PYTHON@ -m" not in "\n".join(l for l in service.splitlines() if not l.startswith("#"))
    assert "OnCalendar=*-*-* 02:30:00" in (cible.systemd / "spark-ids-maj.timer").read_text(encoding="utf-8")
    assert "Persistent=true" in (cible.systemd / "spark-ids-maj.timer").read_text(encoding="utf-8")


def test_sans_les_paquets_aucune_commande_de_detection_n_est_passee(monkeypatch, tmp_path):
    """Une mise à jour de sparkd seule ne pose pas les paquets (seul le rejeu de l'amorce le fait)."""
    cible = paths(tmp_path)
    commandes: list[list[str]] = []
    monkeypatch.setattr(install, "commit_du_paquet", lambda: "abc123def456")
    install.install(cible, runner=commandes.append, healthcheck=lambda: True, preflight=lambda: 0, uid=0,
                    sleep=lambda _: None, announce=lambda *_: None, lire=ALIGNEE, presence=lambda b: False)
    for commande in commandes:
        assert "suricata" not in " ".join(commande) and "crowdsec" not in " ".join(commande), commande
    assert not (cible.racine / "etc/systemd/system/suricata.service.d").exists()
