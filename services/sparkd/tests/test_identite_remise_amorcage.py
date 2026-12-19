"""@verifies docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7 (l'identité créée avant
            l'amorçage est remise au compte rootless), §17.6 (le compte qui
            présente l'identité), §42.7 (la ligne `identite`, le sort `repris`),
            §42.8 (le journal), §42.9.7 (ce qu'un échec doit dire) ·
            docs/manuel/M6-acces.md (Cloner un dépôt privé : l'identité du Spark)

Le défaut gardé : sur un Spark NEUF, l'identité créée avant le premier amorçage
naissait sous `/root` — aucun relevé ne disait encore le mode — et l'amorçage
rootless qui suivait ne la remettait pas au compte qui clone. Le compte n'avait
rien, la console disait « Aucune identité », et la clé de root était déjà posée
chez GitHub.

Deux étages :

- le vrai `sh` joue `identity.REMISE` dans un dossier temporaire : la paire est
  copiée telle quelle, rien n'est jamais généré ni remplacé, la copie de root
  reste ;
- l'API, sur le doublon de pilote, relie la remise à l'amorçage : quand elle a
  lieu, ce qu'elle rend, ce que le journal en retient, et quand elle n'a pas lieu.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from sparkd import bootstrap, identity
from sparkd.app import create_app
from sparkd.config import load

GIO = 1024**3
PRIVEE_ROOT = "/root/.ssh/id_ed25519"
PRIVEE_COMPTE = "/home/spark-docker/.ssh/id_ed25519"

pytestmark_shell = pytest.mark.skipif(
    shutil.which("ssh-keygen") is None, reason="ssh-keygen absent de l'hôte de test")


# --- Étage 1 : le vrai `sh` --------------------------------------------------


class Cellule:
    """Un foyer de root et un foyer de compte dans un dossier temporaire.

    `chown` et `ssh-keygen` sont des ENREGISTREURS : le premier parce que l'hôte de
    test n'est pas root, le second pour prouver que la remise ne l'appelle jamais.
    `sh`, `cp`, `chmod`, `mkdir` et `id` sont les vrais.
    """

    def __init__(self, racine: Path):
        self.root_ssh = racine / "root" / ".ssh"
        self.compte_ssh = racine / "home" / "spark-docker" / ".ssh"
        self.journal = racine / "appels.log"
        bac = racine / "bin"
        bac.mkdir()
        for outil in ("chown", "ssh-keygen"):
            (bac / outil).write_text(
                f'#!/bin/sh\nprintf \'{outil} %s\\n\' "$*" >> "{self.journal}"\n')
            (bac / outil).chmod(0o755)
        self.bac = bac
        import getpass
        self.compte = getpass.getuser()

    def appels(self, outil: str) -> list[str]:
        if not self.journal.exists():
            return []
        return [ligne for ligne in self.journal.read_text().splitlines()
                if ligne.startswith(outil + " ")]

    def remettre(self, compte: str | None = None):
        env = {**os.environ, "PATH": f"{self.bac}:{os.environ['PATH']}"}
        return subprocess.run(
            ["sh", "-c", identity.REMISE, "sh", str(self.compte_ssh),
             compte or self.compte, str(self.root_ssh)],
            capture_output=True, text=True, env=env, check=False)

    def poser_paire_root(self):
        self.root_ssh.mkdir(parents=True)
        # Le VRAI ssh-keygen, appelé hors du bac des enregistreurs.
        subprocess.run(
            [shutil.which("ssh-keygen"), "-t", "ed25519", "-N", "", "-C",
             "spark:crm", "-f", str(self.root_ssh / "id_ed25519")],
            capture_output=True, check=True)


@pytest.fixture
def cellule(tmp_path):
    return Cellule(tmp_path)


def _droits(chemin: Path) -> int:
    return stat.S_IMODE(chemin.stat().st_mode)


@pytestmark_shell
def test_shell_la_paire_de_root_est_REMISE_au_compte_telle_quelle(cellule):
    cellule.poser_paire_root()
    joue = cellule.remettre()
    assert joue.returncode == 0, joue.stderr
    publique_root = (cellule.root_ssh / "id_ed25519.pub").read_text()
    assert joue.stdout == publique_root, "la sortie est la clé publique du compte"
    assert (cellule.compte_ssh / "id_ed25519").read_bytes() \
        == (cellule.root_ssh / "id_ed25519").read_bytes(), "la MÊME clé privée"
    assert (cellule.compte_ssh / "id_ed25519.pub").read_text() == publique_root
    assert _droits(cellule.compte_ssh / "id_ed25519") == 0o600
    assert _droits(cellule.compte_ssh / "id_ed25519.pub") == 0o644
    assert _droits(cellule.compte_ssh) == 0o750, "le dossier naît root:groupe 0750"
    assert f"{cellule.compte}: {cellule.compte_ssh}/id_ed25519 " \
           f"{cellule.compte_ssh}/id_ed25519.pub" in " ".join(cellule.appels("chown")), \
        "la paire est remise AU COMPTE"


@pytestmark_shell
def test_shell_la_copie_de_root_reste_en_place(cellule):
    cellule.poser_paire_root()
    avant = (cellule.root_ssh / "id_ed25519").read_bytes()
    assert cellule.remettre().returncode == 0
    assert (cellule.root_ssh / "id_ed25519").read_bytes() == avant
    assert (cellule.root_ssh / "id_ed25519.pub").exists()


@pytestmark_shell
def test_shell_sans_paire_de_root_RIEN_n_est_fait_et_rien_n_est_genere(cellule):
    joue = cellule.remettre()
    assert joue.returncode == identity.RIEN
    assert not cellule.compte_ssh.exists(), "aucun dossier créé pour rien"
    assert cellule.appels("ssh-keygen") == [], "la remise ne génère JAMAIS de clé"


@pytestmark_shell
def test_shell_une_paire_INCOMPLETE_de_root_n_est_pas_remise(cellule):
    cellule.poser_paire_root()
    (cellule.root_ssh / "id_ed25519.pub").unlink()
    assert cellule.remettre().returncode == identity.RIEN
    assert not (cellule.compte_ssh / "id_ed25519").exists()


@pytestmark_shell
def test_shell_le_compte_qui_a_deja_SA_cle_n_est_pas_remplace(cellule):
    """L'état laissé par un « Remplacer… » : le compte a sa propre paire."""
    cellule.poser_paire_root()
    cellule.compte_ssh.mkdir(parents=True)
    (cellule.compte_ssh / "id_ed25519").write_text("la clé du compte\n")
    (cellule.compte_ssh / "id_ed25519.pub").write_text("ssh-ed25519 AAAA compte\n")
    assert cellule.remettre().returncode == identity.RIEN
    assert (cellule.compte_ssh / "id_ed25519").read_text() == "la clé du compte\n"


@pytestmark_shell
def test_shell_une_SEULE_partie_de_paire_chez_le_compte_suffit_a_ne_rien_toucher(cellule):
    cellule.poser_paire_root()
    cellule.compte_ssh.mkdir(parents=True)
    (cellule.compte_ssh / "id_ed25519.pub").write_text("ssh-ed25519 AAAA orpheline\n")
    assert cellule.remettre().returncode == identity.RIEN
    assert not (cellule.compte_ssh / "id_ed25519").exists()


@pytestmark_shell
def test_shell_un_dossier_de_compte_deja_pose_n_est_pas_retouche(cellule):
    cellule.poser_paire_root()
    cellule.compte_ssh.mkdir(parents=True, mode=0o750)
    cellule.compte_ssh.chmod(0o710)
    assert cellule.remettre().returncode == 0
    assert _droits(cellule.compte_ssh) == 0o710, "la seconde porte l'entretient"
    assert not any(str(cellule.compte_ssh) + " " in a or a.endswith(str(cellule.compte_ssh))
                   for a in cellule.appels("chown")), "aucun chown du dossier"


@pytestmark_shell
def test_shell_la_remise_est_IDEMPOTENTE(cellule):
    cellule.poser_paire_root()
    assert cellule.remettre().returncode == 0
    assert cellule.remettre().returncode == identity.RIEN


@pytestmark_shell
def test_shell_un_compte_inconnu_est_une_ERREUR_et_ne_pose_rien(cellule):
    cellule.poser_paire_root()
    joue = cellule.remettre(compte="compte-qui-n-existe-pas-xyz")
    assert joue.returncode not in (0, identity.RIEN)
    assert not (cellule.compte_ssh / "id_ed25519").exists()


def test_le_script_de_remise_ne_nomme_pas_ssh_keygen():
    """Garantie par la construction : un Spark sans identité le reste."""
    assert "ssh-keygen" not in identity.REMISE


# --- Étage 2 : l'API ---------------------------------------------------------


def _client(tmp_path):
    client = TestClient(create_app(load({"SPARKD_DB": str(tmp_path / "r.db"),
                                         "SPARKD_DRIVER": "fake"})))
    assert client.post("/v1/forge/sync").status_code in (200, 201)
    return client


def _creer_spark(client, nom="crm"):
    assert client.post("/v1/sparks", json={
        "name": nom, "image": "images:debian/13", "cpu_mode": "shared",
        "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 5 * GIO,
        "network_bps": 10_000_000}).status_code == 201
    assert client.post(f"/v1/sparks/{nom}/apply").status_code == 200
    assert client.post(f"/v1/sparks/{nom}/start").status_code == 200
    return nom


def _amorcer(client, nom, *, rootless):
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": rootless})
    assert reponse.status_code == 200, reponse.text
    return reponse.json()


def _cellule(client, nom) -> dict:
    return client.app.state.incus.created[nom]["runtime"]


def _identites(client, nom) -> dict:
    return _cellule(client, nom).get("identity_files", {})


def _journal(client, action):
    return [e for e in client.get(f"/v1/audit?action={action}&limit=50").json()["entries"]]


def test_API_l_identite_creee_AVANT_un_amorcage_rootless_est_remise_au_compte(tmp_path):
    """Le constat du 2026-12-19, rejoué. Rouge sur le code d'avant : le compte
    n'avait rien après l'amorçage, et le relevé disait « absente »."""
    client = _client(tmp_path)
    nom = _creer_spark(client)
    avant = client.post(f"/v1/sparks/{nom}/identity", json={}).json()
    assert avant["path"] == PRIVEE_ROOT, "aucun relevé : le compte n'est pas fixé"

    amorce = _amorcer(client, nom, rootless=True)

    cellule = _identites(client, nom)
    assert PRIVEE_COMPTE in cellule, "le compte qui clone porte la paire"
    assert cellule[PRIVEE_COMPTE]["owner"] == bootstrap.COMPTE_ROOTLESS
    assert cellule[PRIVEE_COMPTE]["pub"] == avant["public_key"], "la MÊME clé"
    assert cellule[PRIVEE_ROOT]["pub"] == avant["public_key"], "la copie de root reste"

    relu = client.get(f"/v1/sparks/{nom}/identity").json()
    assert relu["state"] == identity.PRESENTE
    assert relu["path"] == PRIVEE_COMPTE
    assert relu["fingerprint"] == avant["fingerprint"], \
        "la clé de déploiement chez le tiers reste valide"

    ligne = next(i for i in amorce["items"] if i["key"] == "identite")
    assert ligne["outcome"] == bootstrap.REPRIS == "repris"
    assert ligne["action"] == "amorcé"
    assert ligne["state"] == bootstrap.PRESENT
    assert avant["fingerprint"] in ligne["detail"]
    assert amorce["changed"] is True


def test_API_le_journal_porte_la_remise_sous_l_amorcage_ET_sous_l_identite(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    avant = client.post(f"/v1/sparks/{nom}/identity", json={}).json()
    _amorcer(client, nom, rootless=True)

    amorcage = _journal(client, "spark.bootstrap")[0]
    assert "identite" in json.loads(amorcage["payload"])["items"]
    assert bootstrap.LIBELLES["identite"] in amorcage["message"]

    remises = [e for e in _journal(client, "spark.identity.create")
               if json.loads(e["payload"]).get("by") == "bootstrap"]
    assert len(remises) == 1
    charge = json.loads(remises[0]["payload"])
    assert charge == {"fingerprint": avant["fingerprint"], "replaced": False,
                      "adopted": True, "path": PRIVEE_COMPTE, "by": "bootstrap"}
    assert avant["fingerprint"] in remises[0]["message"]
    assert avant["public_key"].split()[1] not in client.get("/v1/audit").text, \
        "§21.2 : jamais le corps d'une clé au journal"


def test_API_un_second_amorcage_ne_remet_RIEN(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    client.post(f"/v1/sparks/{nom}/identity", json={})
    _amorcer(client, nom, rootless=True)
    encore = _amorcer(client, nom, rootless=True)
    # `cles` est rejoué à chaque amorçage de ce Spark — aucune clé d'accès ne lui
    # est accordée ici, ce qui est hors de cette unité. L'identité, elle, ne
    # revient pas.
    assert not any(i["key"] == "identite" for i in encore["items"])
    assert len([e for e in _journal(client, "spark.identity.create")
                if json.loads(e["payload"]).get("by") == "bootstrap"]) == 1


def test_API_un_amorcage_ENRACINE_ne_remet_rien(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    client.post(f"/v1/sparks/{nom}/identity", json={})
    amorce = _amorcer(client, nom, rootless=False)
    assert list(_identites(client, nom)) == [PRIVEE_ROOT]
    assert not any(i["key"] == "identite" for i in amorce["items"])
    assert client.get(f"/v1/sparks/{nom}/identity").json()["path"] == PRIVEE_ROOT


def test_API_un_Spark_SANS_identite_reste_sans_identite(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    amorce = _amorcer(client, nom, rootless=True)
    assert _identites(client, nom) == {}
    assert _cellule(client, nom).get("identity_history", []) == [], \
        "aucune clé générée par l'amorçage"
    assert not any(i["key"] == "identite" for i in amorce["items"])
    assert client.get(f"/v1/sparks/{nom}/identity").json()["state"] == identity.ABSENTE


def test_API_la_cle_que_le_compte_a_REMPLACEE_n_est_pas_ecrasee(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    client.post(f"/v1/sparks/{nom}/identity", json={})
    _amorcer(client, nom, rootless=True)
    neuve = client.post(f"/v1/sparks/{nom}/identity", json={"replace": True}).json()
    _amorcer(client, nom, rootless=True)
    assert client.get(f"/v1/sparks/{nom}/identity").json()["public_key"] \
        == neuve["public_key"]


def test_API_un_Spark_DEJA_dans_cet_etat_se_repare_en_rejouant_l_amorcage(tmp_path):
    """Amorcé en rootless avant ce correctif : la paire est chez root, le compte
    n'a rien, et la cellule est complète. Rejouer l'amorçage n'installe rien et
    remet la clé (OP-68)."""
    client = _client(tmp_path)
    nom = _creer_spark(client)
    _amorcer(client, nom, rootless=True)
    from sparkd.incus import _faux_ed25519
    cle = f"ssh-ed25519 {_faux_ed25519('avant-le-correctif')} spark:crm"
    # Le doublon relit son état sur disque à chaque appel : l'état d'avant le
    # correctif se pose, puis s'écrit.
    pilote = client.app.state.incus
    pilote.created[nom]["runtime"].setdefault("identity_files", {})[PRIVEE_ROOT] = {
        "pub": cle, "owner": "root"}
    pilote._persist()
    assert client.get(f"/v1/sparks/{nom}/identity").json()["state"] == identity.ABSENTE

    repare = _amorcer(client, nom, rootless=True)
    # `cles` reste à faire sur ce Spark sans clé d'accès accordée (hors unité) ;
    # rien de ce qui installe — dépôt, Docker, Compose — n'est rejoué.
    assert {i["key"] for i in repare["items"] if i["action"] == "amorcé"} - {"cles"} \
        == {"identite"}, "rien d'autre n'est installé"
    assert _identites(client, nom)[PRIVEE_COMPTE]["pub"] == cle


def test_API_une_remise_qui_ECHOUE_est_un_502_qui_dit_la_cause(tmp_path, monkeypatch):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    client.post(f"/v1/sparks/{nom}/identity", json={})
    pilote = client.app.state.incus
    vrai = pilote.exec_capture

    def refus(name, command):
        if identity.MARQUE_REMISE in " ".join(command):
            return (1, "", "cp: cannot create regular file: Permission denied")
        return vrai(name, command)

    monkeypatch.setattr(pilote, "exec_capture", refus)
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    assert reponse.status_code == 502, reponse.text
    detail = reponse.json()["detail"]
    assert detail["error"] == "bootstrap_failed"
    assert "remise" in detail["message"] and "Permission denied" in detail["message"]
    assert PRIVEE_COMPTE not in _identites(client, nom)


def test_API_une_remise_que_le_releve_ne_CONFIRME_pas_est_un_echec(tmp_path, monkeypatch):
    """§1.3 appliqué au serveur : le code de sortie seul ne suffit pas."""
    client = _client(tmp_path)
    nom = _creer_spark(client)
    client.post(f"/v1/sparks/{nom}/identity", json={})
    pilote = client.app.state.incus
    vrai = pilote.exec_capture

    remis = []

    def menteur(name, command):
        entier = " ".join(command)
        if identity.MARQUE_REMISE in entier:
            remis.append(True)
        elif remis and f"{PRIVEE_COMPTE}.pub" in entier:
            # Le script a dit « remis », mais le relevé qui suit ne trouve rien.
            return (4, "", "")
        return vrai(name, command)

    monkeypatch.setattr(pilote, "exec_capture", menteur)
    reponse = client.post(f"/v1/sparks/{nom}/bootstrap", json={"rootless": True})
    assert reponse.status_code == 502, reponse.text
    assert "pas confirmée" in reponse.json()["detail"]["message"]


def test_API_account_settled_dit_si_le_compte_est_FIXE(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    assert client.get(f"/v1/sparks/{nom}/identity").json()["account_settled"] is False
    client.get(f"/v1/sparks/{nom}/bootstrap")  # relever n'écrit rien (§42.7)
    assert client.get(f"/v1/sparks/{nom}/identity").json()["account_settled"] is False
    _amorcer(client, nom, rootless=False)
    assert client.get(f"/v1/sparks/{nom}/identity").json()["account_settled"] is True


def test_API_account_settled_figure_aussi_sur_un_Spark_ARRETE(tmp_path):
    client = _client(tmp_path)
    nom = _creer_spark(client)
    assert client.post(f"/v1/sparks/{nom}/stop").status_code == 200
    vu = client.get(f"/v1/sparks/{nom}/identity").json()
    assert vu["state"] == identity.INDISPONIBLE
    assert vu["account_settled"] is False


# --- Étage 3 : ce que l'agent lit (CLAUDE.md §5, « Fonctions exposées aux agents ») ---

from sparkd import briefing as briefing_service  # noqa: E402

_CELLULE_BRIEFING = {
    "name": "crm", "ipv4_address": "10.77.0.17", "protected": False,
    "cpu_mode": "shared", "cpu_reservation": 0.5,
    "memory_reservation_bytes": GIO, "storage_bytes": 5 * GIO,
    "network_reservation_bps": 10_000_000, "docker_enabled": 1,
}


def _modele(mode: str | None):
    releve = None if mode is None else {
        "observed_at": "2026-12-19T10:02:27+00:00", "openssh_version": "1:9",
        "docker_version": "5:29", "compose_version": "2.40",
        "docker_mode": mode, "managed_items": []}
    return briefing_service.modele(
        _CELLULE_BRIEFING, forge_public_address="", routes=[], ports=[],
        environment=[], bootstrap=releve, written_at="2026-12-19T10:02:27+00:00")


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_que_l_identite_est_celle_de_SPARK_DOCKER_en_rootless(rendu):
    """Le défaut constaté passait par là : l'agent a trouvé la clé sous /root et
    a cloné en root, à côté de la pile. Le texte nomme le chemin et le compte."""
    modele = _modele("rootless")
    texte = (briefing_service.markdown(modele) if rendu == "briefing"
             else briefing_service.dossier(modele))
    ligne = next(l for l in texte.splitlines() if l.startswith("- Identité SSH du Spark"))
    assert "/home/spark-docker/.ssh/id_ed25519" in ligne
    assert "clonez sous ce compte" in ligne
    assert "/root/.ssh" not in ligne


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_root_sur_un_Spark_ENRACINE(rendu):
    modele = _modele("enracine")
    texte = (briefing_service.markdown(modele) if rendu == "briefing"
             else briefing_service.dossier(modele))
    ligne = next(l for l in texte.splitlines() if l.startswith("- Identité SSH du Spark"))
    assert "/root/.ssh/id_ed25519" in ligne
    assert "spark-docker" not in ligne


@pytest.mark.parametrize("rendu", ["briefing", "dossier"])
def test_l_agent_lit_que_le_compte_n_est_PAS_FIXE_avant_l_amorcage(rendu):
    modele = _modele(None)
    texte = (briefing_service.markdown(modele) if rendu == "briefing"
             else briefing_service.dossier(modele))
    ligne = next(l for l in texte.splitlines() if l.startswith("- Identité SSH du Spark"))
    assert "fixé par l'amorçage" in ligne
    assert "id_ed25519" not in ligne, "aucun chemin affirmé tant que rien n'est fixé"
