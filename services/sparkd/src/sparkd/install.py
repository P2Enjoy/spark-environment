"""Installation autonome du paquet ``sparkd`` sur une Forge.

@spec docs/BACKLOG.md#SPK-66, docs/BACKLOG.md#SPK-69 · docs/DAT.md §40.4,
      §40.6 · docs/BACKLOG.md#SPK-108, docs/DAT.md §56.3 (la mise à jour pose
      aussi le pare-feu du bridge, par comparaison) ·
      docs/PROD_MIGRATIONS.md#OP-04, docs/PROD_MIGRATIONS.md#OP-21 ·
      docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5 (la mise à jour aligne aussi
      l'unité qui porte Caddy) · docs/PROD_MIGRATIONS.md#OP-28 ·
      docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.4 (l'unité d'analyse et ses deux
      minuteurs, posés et activés à chaque installation) ·
      docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8, §80.13 (la détection d'intrusions :
      l'unité de Suricata, la configuration de CrowdSec sans partage, le minuteur de
      mise à jour ; le videur n'est jamais activé ici)

Le dépôt n'est volontairement pas une entrée de ce module. Une Forge reçoit le
paquet Python directement depuis la source publique ; les migrations et les
unités systemd sont des données de ce paquet. Les chemins d'installation ne
dépendent donc ni d'un ``git clone`` ni d'un ``rsync`` laissé sur l'hôte.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from importlib.resources import files
from pathlib import Path
from typing import Callable

from . import __version__
from . import caddy_unite, ids, pare_feu
from .build import commit_du_paquet


DEFAULT_STATE = Path("/var/lib/sparkd")
DEFAULT_SYSTEMD = Path("/etc/systemd/system")
#: `spark-delegation.service` n'est pas un service : c'est ce qui fait tenir
#: la délégation des contrôleurs à la tranche (docs/DAT.md §32.4 ter). Il se
#: pose avec la tranche, avant `sparkd`.
UNIT_NAMES = ("spark.slice", "spark-delegation.service", "sparkd.service",
              "spark-analyse@.service", "spark-analyse-rapide.timer",
              "spark-analyse-complete.timer",
              "spark-ids-maj.service", "spark-ids-maj.timer")
#: SPK-198 · docs/DAT.md §79.4 : les analyses de sécurité. Les minuteurs sont
#: activés à chaque installation ; l'unité de service n'a pas à l'être, ce sont
#: eux (ou un geste de la console) qui la lancent.
ANALYSE_TIMERS = ("spark-analyse-rapide.timer", "spark-analyse-complete.timer")
#: SPK-204 · docs/DAT.md §80.8 : la mise à jour nocturne de la détection d'intrusions.
IDS_TIMER = "spark-ids-maj.timer"
DELEGATION_UNIT = "spark-delegation.service"


class InstallationError(RuntimeError):
    """L'installation s'arrête avec une cause actionnable."""


@dataclass(frozen=True)
class Paths:
    """Les seuls fichiers que l'installateur peut écrire.

    ``python`` est l'interpréteur qui vient de charger CE paquet. L'unité est
    rendue avec ce chemin précis, afin qu'une mise à jour ne puisse pas laisser
    systemd démarrer un venv différent de celui qu'elle vient de modifier.
    """

    prefix: Path
    state: Path
    systemd: Path
    python: Path
    #: La racine sous laquelle vivent `/etc/sparkd` et `/etc/systemd/system`
    #: du pare-feu (SPK-108). `/` sur une Forge ; un dossier jetable en preuve.
    racine: Path = Path("/")

    @classmethod
    def installed(cls) -> "Paths":
        # Le binaire d'un venv est couramment un lien vers le Python système.
        # Le résoudre rendrait l'unité avec `/usr/bin/python…`, qui ne connaît
        # pas les dépendances du paquet que ce venv vient justement d'installer.
        # On conserve donc le chemin ABSOLU d'invocation, sans suivre le lien.
        python = Path(sys.executable).absolute()
        return cls(prefix=python.parent.parent.parent, state=DEFAULT_STATE,
                   systemd=DEFAULT_SYSTEMD, python=python)

    @property
    def build(self) -> Path:
        return self.prefix / "build.json"


Runner = Callable[[list[str]], None]
Healthcheck = Callable[[], bool]
Preflight = Callable[[], int]
Announcer = Callable[[str, str], None]


def _announce(phase: str, state: str) -> None:
    """Publie un jalon fermé que l'hôte console sait interpréter.

    Ce n'est pas une sortie de terminal destinée au navigateur : les deux
    valeurs viennent exclusivement de ce module et le préfixe permet à
    l'exécuteur SPK-69 d'écarter tout le reste.
    """
    print(f"SPARK_INSTALL\t{phase}\t{state}", flush=True)


def _run(command: list[str]) -> None:
    try:
        subprocess.run(command, check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        joined = " ".join(command)
        raise InstallationError(f"commande échouée : {joined} ({error})") from error


Lecteur = Callable[[list[str]], str]


def _lire(command: list[str]) -> str:
    """Une commande de LECTURE : sa sortie standard, jamais d'exception.

    Un relevé qui échoue rend une chaîne vide ; l'alignement qui le lit en
    conclut « à faire », et c'est la commande d'écriture qui dira pourquoi elle
    échoue — avec son message, par `_run`.
    """
    try:
        return subprocess.run(command, capture_output=True, text=True,
                              timeout=20).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _healthz() -> bool:
    try:
        with urllib.request.urlopen("http://127.0.0.1:9876/healthz", timeout=2) as response:
            return response.status == 200
    except (urllib.error.URLError, TimeoutError, ValueError):
        return False


def _preflight() -> int:
    from .preflight import main

    return main([])


def _bridge_configure(paths: Paths) -> str:
    """Le nom du bridge tel que le service le lit : `/etc/sparkd/sparkd.env`
    d'abord, l'environnement ensuite, le défaut du produit enfin.

    L'installateur tourne hors du service, donc sans son `EnvironmentFile` :
    lire le fichier est la seule façon de poser la table sur le bridge que
    `sparkd` emploie réellement, et non sur celui que le poste suppose.
    """
    from .preflight import reglages

    valeurs: dict[str, str] = {}
    try:
        for brut in (paths.racine / "etc/sparkd/sparkd.env").read_text(
                encoding="utf-8").splitlines():
            ligne = brut.strip()
            if not ligne or ligne.startswith("#") or "=" not in ligne:
                continue
            cle, valeur = ligne.split("=", 1)
            valeurs[cle.strip()] = valeur.strip().strip('"')
    except OSError:
        pass
    return reglages({**os.environ, **valeurs}).network_bridge


def packaged_unit(name: str) -> str:
    """Lit une unité DEPUIS le paquet installé, jamais depuis le dépôt."""
    if name not in UNIT_NAMES:
        raise ValueError(f"unité inconnue : {name}")
    return files("sparkd").joinpath("systemd", name).read_text(encoding="utf-8")


def _render_unit(name: str, python: Path) -> str:
    value = str(python)
    if not python.is_absolute() or "\n" in value:
        raise InstallationError("interpréteur du paquet invalide")
    content = packaged_unit(name)
    # SPK-198 · §79.4 : l'analyseur est, comme sparkd, un module du paquet installé.
    modules = {"sparkd.service": "sparkd", "spark-analyse@.service": "sparkd.analyse",
               "spark-ids-maj.service": "sparkd.ids_maj"}
    if name in modules:
        directive = f"ExecStart=@SPARKD_PYTHON@ -m {modules[name]}"
        if name == "spark-analyse@.service":
            directive += " %i"
        if content.count(directive) != 1:
            raise InstallationError(f"gabarit {name} invalide")
        # Le marqueur peut être cité dans le commentaire explicatif de l'unité :
        # seule la directive systemd est une interpolation, jamais le commentaire.
        content = content.replace(directive, directive.replace("@SPARKD_PYTHON@", value))
    return content


def _write(path: Path, content: str, mode: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp")
    temporary.write_text(content, encoding="utf-8")
    temporary.chmod(mode)
    temporary.replace(path)


def write_build(paths: Paths, *, now: Callable[[], datetime] =
                lambda: datetime.now(timezone.utc)) -> None:
    """Écrit seulement ce que les métadonnées ne peuvent pas porter.

    Le commit ne vient plus d'une variable d'environnement : il est tiré de la
    version construite du paquet. ``build.json`` conserve la date et la source
    d'installation, utiles à l'exploitation, sans pouvoir faire mentir le
    paquet (``build.identity`` donne toujours priorité aux métadonnées).
    """
    payload = {
        "commit": commit_du_paquet(),
        "dirty": False,
        "installed_at": now().isoformat(timespec="seconds"),
        "installed_from": f"paquet sparkd {__version__}",
    }
    _write(paths.build, json.dumps(payload, ensure_ascii=False, indent=2) + "\n", 0o644)


def install(paths: Paths | None = None, *, runner: Runner = _run,
            healthcheck: Healthcheck = _healthz, preflight: Preflight = _preflight,
            uid: int | None = None, sleep: Callable[[float], None] = time.sleep,
            start: bool = True, announce: Announcer = _announce,
            lire: Lecteur = _lire, presence: ids.Presence = ids._presence_par_defaut) -> None:
    """Pose les unités du paquet et démarre la build nouvellement installée.

    ``--no-start`` sert seulement à préparer une Forge dont les dépendances ne
    sont pas encore en place : SPK-68 posera Incus, le pool, le bridge et Caddy
    avant d'appeler la forme normale. Le comportement par défaut reste complet
    et équivaut à l'ancien script d'installation.
    """
    if (os.geteuid() if uid is None else uid) != 0:
        raise InstallationError("sparkd-install doit être lancé en root")
    paths = paths or Paths.installed()
    if not paths.python.is_absolute():
        raise InstallationError("interpréteur du paquet invalide")

    paths.prefix.mkdir(parents=True, exist_ok=True)
    paths.state.mkdir(parents=True, exist_ok=True)
    paths.state.chmod(0o750)
    announce("units", "in_progress")
    write_build(paths)
    for name in UNIT_NAMES:
        _write(paths.systemd / name, _render_unit(name, paths.python), 0o644)
    # Le pare-feu du bridge est un fichier du produit comme les unités : une
    # mise à jour le rend et le compare, pour qu'une Forge déjà durcie reçoive
    # une règle nouvelle (SPK-108, docs/DAT.md §56.3). Activé plus bas, après
    # le `daemon-reload` commun.
    pare_feu_changement = pare_feu.ecrire(_bridge_configure(paths), racine=paths.racine)
    # SPK-129 · §51.5 : le complément de l'unité de Caddy est un fichier du
    # produit, posé au même moment et relu par le même `daemon-reload`.
    caddy_complement_change = caddy_unite.ecrire(racine=paths.racine)
    # SPK-204 · §80.8 : l'unité de Suricata (sur l'interface publique RELEVÉE) et la configuration de CrowdSec sans partage
    # sont posées avec les autres fichiers du produit, AVANT le `daemon-reload` commun. Sans les paquets, rien n'est écrit.
    ids_changements = ids.ecrire(
        paths.racine, ids.interface_publique(lire) if presence("suricata") else None, presence=presence)
    announce("units", "done")

    announce("daemon_reload", "in_progress")
    runner(["systemctl", "daemon-reload"])
    announce("daemon_reload", "done")
    runner(["systemctl", "start", "spark.slice"])

    # Ce qui fait TENIR la délégation (docs/DAT.md §32.4 ter). systemd n'active
    # un contrôleur dans le `subtree_control` d'une tranche que si une unité
    # sous elle le réclame, et efface le fichier à chaque réconciliation sinon.
    # Les Sparks ne sont pas des unités systemd : sans cette unité déléguée,
    # rien ne réclame jamais rien. `enable` autant que `restart` : la tranche
    # doit retrouver ses contrôleurs après un redémarrage (§32.4).
    runner(["systemctl", "enable", DELEGATION_UNIT])
    runner(["systemctl", "restart", DELEGATION_UNIT])

    # REPLI, et seulement cela : un hôte où l'unité déléguée n'a pas pu démarrer
    # garde au moins les contrôleurs jusqu'à la prochaine réconciliation. Ne pas
    # pouvoir écrire (conteneur de test, ancien noyau) reste visible au
    # préflight, qui est précisément chargé de le signaler.
    try:
        (Path("/sys/fs/cgroup/spark.slice") / "cgroup.subtree_control").write_text(
            "+cpu +cpuset +memory +io +pids\n", encoding="utf-8")
    except OSError:
        pass

    if not start:
        return

    # Une pose identique ne passe AUCUNE commande (§56.3) ; le `daemon-reload`
    # ci-dessus a déjà relu l'unité si elle a changé.
    pare_feu.activer(pare_feu_changement, runner, daemon_recharge=True)

    # SPK-129 · §51.5 : Caddy porté par `caddy-api.service` AVANT le
    # redémarrage de `sparkd` — ordonné après lui, `sparkd` réconcilie au
    # démarrage contre le Caddy qui survivra au prochain redémarrage de la
    # Forge. C'est ce qui répare une Forge existante par une mise à jour
    # ordinaire. Une Forge déjà alignée ne reçoit aucune commande.
    caddy_unite.aligner(runner, lire, complement_change=caddy_complement_change,
                        daemon_recharge=True)

    # SPK-198 · §79.4 : les minuteurs des analyses de sécurité. `enable --now`
    # est idempotent ; une Forge mise à jour les reçoit par ce chemin.
    runner(["systemctl", "enable", "--now", *ANALYSE_TIMERS])
    # SPK-204 · §80.8 : le minuteur de la détection d'intrusions, puis ses services — le videur de CrowdSec y est
    # DÉSACTIVÉ, jamais activé (§80.14, décision 4).
    runner(["systemctl", "enable", "--now", IDS_TIMER])
    ids.aligner(runner, lire, paths.racine, ids_changements, presence=presence)
    runner(["systemctl", "enable", "sparkd"])
    announce("restart", "in_progress")
    runner(["systemctl", "restart", "sparkd"])
    announce("restart", "done")
    announce("healthz", "in_progress")
    for _ in range(20):
        if healthcheck():
            break
        sleep(1)
    else:
        raise InstallationError("sparkd ne répond pas sur 127.0.0.1:9876/healthz")
    announce("healthz", "done")

    announce("preflight", "in_progress")
    if preflight() != 0:
        raise InstallationError("préflight rouge après installation")
    announce("preflight", "done")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Installe les unités du paquet sparkd")
    parser.add_argument("--no-start", action="store_true",
                        help="pose les unités sans démarrer le service")
    args = parser.parse_args(argv)
    try:
        install(start=not args.no_start)
    except InstallationError as error:
        print(f"sparkd-install : {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
