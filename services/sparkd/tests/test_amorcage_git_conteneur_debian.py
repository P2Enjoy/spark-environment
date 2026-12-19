"""@verifies docs/BACKLOG.md#SPK-216 · docs/DAT.md §42.15 (la pose de `git` par le
            gabarit de la famille, le relevé qui la constate), §42.6 (le relevé,
            exactement), §42.5 (le résultat vérifié, pas un code de retour) ·
            CLAUDE.md §15 (les composants critiques ne sont pas remplacés par des
            mocks)

Ce que le doublon de pilote ne peut pas garder : **le script que le code compose
pose réellement `git`, et le relevé réel le voit.** Dans un conteneur Debian 13
frais, on exécute, tels que `incus exec` les recevrait :

- le relevé du §42.6 (`bootstrap.RELEVE`), dont le jugement dit `git` absent ;
- `bootstrap.script_pour("git", relevé)`, la commande que `run_bootstrap` joue ;
- le relevé de nouveau, dont le jugement dit `git` présent, avec sa version ;
- `git --version` sous le compte qui clonerait.

Ce n'est PAS une cellule Incus (comme `test_identite_rootless_conteneur_debian.py`) :
l'image de conteneur `debian:13-slim` tient lieu de l'image Incus `debian/13`.
Ignorée, avec sa raison, sans Docker ou sans réseau.
"""

from __future__ import annotations

import subprocess

import pytest

from sparkd import bootstrap

from test_identite_rootless_conteneur_debian import IMAGE, _docker_disponible


def _exec(conteneur: str, commande: list[str], timeout: int = 300) -> tuple[int, str, str]:
    fini = subprocess.run(["docker", "exec", conteneur, *commande],
                          capture_output=True, text=True, timeout=timeout, check=False)
    return fini.returncode, fini.stdout, fini.stderr


def _releve(conteneur: str) -> dict[str, str]:
    _, sortie, _ = _exec(conteneur, bootstrap._shell(bootstrap.RELEVE))
    lignes = {}
    for ligne in sortie.splitlines():
        cle, signe, valeur = ligne.partition("=")
        if signe:
            lignes[cle.strip()] = valeur.strip()
    return lignes


def _git(vus):
    return next(v for v in vus if v["key"] == "git")


@pytest.fixture(scope="module")
def mesures():
    raison = _docker_disponible()
    if raison:
        pytest.skip(raison)
    nom = subprocess.run(["docker", "run", "-d", "--rm", IMAGE, "sleep", "900"],
                         capture_output=True, text=True, check=True).stdout.strip()
    try:
        avant = _releve(nom)
        commande = bootstrap.script_pour("git", avant)
        code, _, err = _exec(nom, commande, timeout=600)
        if code and ("Temporary failure resolving" in err or "Could not resolve" in err):
            pytest.skip("le conteneur n'atteint pas le dépôt Debian")
        apres = _releve(nom)
        _, version, _ = _exec(nom, ["sh", "-c", "useradd -m deploy && "
                                          "runuser -u deploy -- git --version"])
        yield {"avant": avant, "commande": commande, "code": code, "err": err,
               "apres": apres, "version_compte": version.strip()}
    finally:
        subprocess.run(["docker", "rm", "-f", nom], capture_output=True, check=False)


def test_une_Debian_13_fraiche_n_a_PAS_git(mesures):
    """Le constat qui fonde l'unité, rejoué sur l'image et non recopié."""
    assert mesures["avant"]["os_id"] == "debian"
    assert mesures["avant"].get("git") == "absent"
    vus = bootstrap.juger(mesures["avant"])
    assert _git(vus)["state"] == bootstrap.ABSENT
    assert "git" in bootstrap.manques(vus)


def test_la_commande_que_le_code_compose_POSE_git(mesures):
    assert mesures["commande"][:2] == ["sh", "-c"]
    assert mesures["code"] == 0, mesures["err"][-1500:]


def test_le_releve_qui_SUIT_voit_git_et_sa_version(mesures):
    """§42.5 : le résultat se vérifie dans un relevé, pas dans un code de retour."""
    ligne = _git(bootstrap.juger(mesures["apres"]))
    assert ligne["state"] == bootstrap.PRESENT
    assert ligne["detail"].startswith("git version 2.")


def test_git_repond_au_compte_qui_clonerait(mesures):
    assert mesures["version_compte"].startswith("git version 2.")
