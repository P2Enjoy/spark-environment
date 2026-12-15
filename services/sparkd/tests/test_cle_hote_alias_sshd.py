"""@verifies docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.1 (la collision : deux
            cellules, une adresse), §81.2 (l'alias de l'identifiant), §81.3 (une
            clé qui change SOUS le même identifiant reste refusée) ·
            CLAUDE.md §15 (les composants critiques ne sont pas remplacés par des
            mocks)

Ce que cette preuve garde et qu'aucune comparaison de chaînes ne peut garder :
**OpenSSH retient réellement la clé sous l'alias.** Dans un conteneur Debian 13, un
vrai `sshd` joue une cellule à `127.0.0.1`, puis une AUTRE cellule, d'une autre clé
d'hôte, à la même adresse — le cas mesuré le 2026-12-15 entre deux Forges. Les
commandes jouées sont celles que `commande_ssh` compose, telles quelles ; on n'y
ajoute que de quoi ne pas attendre une saisie et écrire dans un `known_hosts`
jetable :

- la forme d'avant (l'adresse seule) **reproduit le défaut** : la seconde cellule
  est refusée pour « clé changée » ;
- avec l'alias, la seconde cellule est apprise sous SON nom, sans refus ;
- et la première, jointe sous son propre alias alors qu'une autre clé répond, reste
  **refusée** : l'alerte n'a pas disparu, elle ne ment plus.

« Accepté » se lit à `Permission denied` : la clé d'hôte est passée et seule
l'authentification, qu'on n'offre pas, échoue. « Refusé » se lit à `Host key
verification failed`, qui précède toute authentification.

Elle est ignorée — avec sa raison — sur un poste sans Docker, ou sans accès à
l'image ou à ses paquets : c'est une limite de l'hôte de test, pas un verdict.
"""

from __future__ import annotations

import shlex
import shutil
import subprocess

import pytest

from sparkd import briefing

IMAGE = "debian:13-slim"
ID_A = "5f3a9c0e1b2d4f6a8c0e1b2d"
ID_B = "0a1b2c3d4e5f60718293a4b5"

#: Ce qu'on ajoute aux commandes du produit, et rien d'autre : pas de saisie, un
#: `known_hosts` jetable, aucune authentification offerte.
OPTIONS_EPREUVE = ["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
                   "-o", "UserKnownHostsFile=/kh", "-o", "PubkeyAuthentication=no",
                   "-o", "PasswordAuthentication=no", "-o", "ConnectTimeout=5"]

SCENARIO = r"""
set -u
export DEBIAN_FRONTEND=noninteractive
if ! { apt-get update -qq && apt-get install -y -qq openssh-client openssh-server; } >/dev/null 2>&1; then
  echo "setup=IMPOSSIBLE"; exit 0
fi
mkdir -p /run/sshd
ssh-keygen -q -t ed25519 -N '' -f /cle-a
ssh-keygen -q -t ed25519 -N '' -f /cle-b
cellule() { /usr/sbin/sshd -o ListenAddress=127.0.0.1 -p 22 -h "$1" -o PidFile=/run/sshd.pid; sleep 1; }
verdict() {
  sortie="$("$@" true 2>&1)"
  case "$sortie" in
    *"Host key verification failed"*) echo REFUSE ;;
    *"Permission denied"*) echo ACCEPTE ;;
    *) echo "AUTRE:$(echo "$sortie" | tr '\n' ' ')" ;;
  esac
}

cellule /cle-a
echo "A_alias=$(verdict @@CMD_A@@)"
echo "A_adresse=$(verdict @@CMD_ADRESSE@@)"
kill "$(cat /run/sshd.pid)"; sleep 1

# Une AUTRE cellule, une autre clé, la MÊME adresse.
cellule /cle-b
echo "B_alias=$(verdict @@CMD_B@@)"
echo "B_adresse=$(verdict @@CMD_ADRESSE@@)"
echo "B_sous_l_alias_de_A=$(verdict @@CMD_A@@)"
echo "lignes_alias_a=$(ssh-keygen -F spark-@@ID_A@@ -f /kh | grep -vc '^#')"
echo "lignes_alias_b=$(ssh-keygen -F spark-@@ID_B@@ -f /kh | grep -vc '^#')"
echo "FIN=ok"
"""


def _modele() -> dict:
    return briefing.modele(
        {"name": "cellule", "ipv4_address": "127.0.0.1", "protected": False,
         "cpu_mode": "shared", "cpu_reservation": 0.5,
         "memory_reservation_bytes": 1024**3, "storage_bytes": 5 * 1024**3,
         "network_reservation_bps": 10_000_000, "docker_enabled": 1},
        forge_public_address="", routes=[], ports=[], environment=[],
        bootstrap=None, written_at="2026-12-15T08:00:00+00:00")


def _jouee(commande: str) -> str:
    """La commande du produit, avec les seules options de l'épreuve après `ssh`."""
    argv = shlex.split(commande)
    assert argv[0] == "ssh"
    return shlex.join([argv[0], *OPTIONS_EPREUVE, *argv[1:]])


def _docker_disponible() -> str | None:
    """La raison de ne pas jouer, ou `None` si on peut."""
    if shutil.which("docker") is None:
        return "docker n'est pas installé sur cet hôte"
    if subprocess.run(["docker", "info"], capture_output=True).returncode != 0:
        return "le démon docker ne répond pas"
    if subprocess.run(["docker", "image", "inspect", IMAGE],
                      capture_output=True).returncode != 0:
        tire = subprocess.run(["docker", "pull", "-q", IMAGE], capture_output=True)
        if tire.returncode != 0:
            return f"l'image {IMAGE} n'est pas disponible et ne peut pas être tirée"
    return None


@pytest.fixture(scope="module")
def mesures():
    raison = _docker_disponible()
    if raison:
        pytest.skip(raison)
    commande_a = briefing.commande_ssh(_modele(), None, direct=True, spark_id=ID_A)
    commande_b = briefing.commande_ssh(_modele(), None, direct=True, spark_id=ID_B)
    # La forme d'AVANT SPK-212, pour reproduire le défaut : l'adresse seule.
    avant = "ssh root@127.0.0.1"
    scenario = (SCENARIO
                .replace("@@CMD_A@@", _jouee(commande_a))
                .replace("@@CMD_B@@", _jouee(commande_b))
                .replace("@@CMD_ADRESSE@@", _jouee(avant))
                .replace("@@ID_A@@", ID_A).replace("@@ID_B@@", ID_B))
    fini = subprocess.run(
        ["docker", "run", "--rm", "-i", IMAGE, "sh", "-c",
         "cat > /scenario.sh && bash /scenario.sh"],
        input=scenario, capture_output=True, text=True, timeout=300, check=False)
    lues = dict(ligne.split("=", 1) for ligne in fini.stdout.splitlines() if "=" in ligne)
    if lues.get("setup") == "IMPOSSIBLE":
        pytest.skip("les paquets openssh ne peuvent pas être installés dans le "
                    "conteneur d'épreuve (pas de réseau ?)")
    assert lues.get("FIN") == "ok", (
        f"le scénario n'est pas allé au bout (code {fini.returncode}).\n"
        f"stdout :\n{fini.stdout}\nstderr :\n{fini.stderr[-2000:]}")
    return lues


def test_la_premiere_cellule_est_apprise_sous_les_deux_formes(mesures):
    assert mesures["A_alias"] == "ACCEPTE"
    assert mesures["A_adresse"] == "ACCEPTE"


def test_le_DEFAUT_est_reproduit_par_la_forme_d_avant(mesures):
    """§81.1 : l'adresse seule fait refuser la seconde cellule."""
    assert mesures["B_adresse"] == "REFUSE"


def test_avec_l_alias_la_seconde_cellule_est_apprise_sous_SON_nom(mesures):
    assert mesures["B_alias"] == "ACCEPTE"
    assert mesures["lignes_alias_a"] == "1"
    assert mesures["lignes_alias_b"] == "1"


def test_une_cle_qui_change_SOUS_le_meme_alias_reste_refusee(mesures):
    """§81.3 : l'alerte n'est pas éteinte, elle ne vise plus que ce qui a changé."""
    assert mesures["B_sous_l_alias_de_A"] == "REFUSE"
