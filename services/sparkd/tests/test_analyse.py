"""Preuves de l'analyseur de sécurité de la Forge.

@verifies docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.4 (l'instance de l'unité,
          le verrou, l'analyse sautée, les exclusions de ClamAV, l'attribution
          d'un chemin à sa cible, les cellules arrêtées), §79.5 (les trois
          catégories ; chaque entrée de la liste fermée, preuve réussie puis
          manquante), §79.6 (le rapport, ses bornes, sa rotation, l'analyse en
          cours retirée à la fin), §79.12 (les seuils confirmés)

Les sorties de chkrootkit et la version de ClamAV sont celles relevées sur
`spark-experiment` le 2026-12-01 (chkrootkit 0.58b, ClamAV 1.5.4, Ubuntu
26.04). Les formes de `dpkg -S` aussi. Les doublons ne simulent que la machine :
la décision est celle du module.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from sparkd import analyse
from sparkd.analyse import Systeme

#: Sortie RÉELLE de `chkrootkit -q`, `spark-experiment`, 2026-12-01.
CHKROOTKIT_REEL = """\
Checking `basename'... INFECTED
Checking `date'... INFECTED
Checking `dirname'... INFECTED
Checking `echo'... INFECTED
Checking `env'... INFECTED
WARNING: The following suspicious files and directories were found:
/usr/lib/firmware/ath11k/QCN9074/hw1.0/.notice.zst [From Debian package: linux-firmware-qualcomm-wireless]
/usr/lib/modules/7.0.0-44-generic/vdso/.build-id [From Debian package: linux-modules-7.0.0-44-generic]
/usr/lib/modules/7.0.0-43-generic/vdso/.build-id [From Debian package: linux-modules-7.0.0-43-generic]

WARNING: Possible Linux BPFDoor Malware installed:
/proc/1875/stack
/proc/2092771/stack

WARNING: Output from ifpromisc:
eno1: PACKET SNIFFER(/usr/lib/systemd/systemd-networkd[1456])

"""

#: `clamscan --version`, `spark-experiment`, 2026-12-01.
CLAMAV_VERSION_REEL = "ClamAV 1.5.4/28198/Tue Dec  1 06:26:42 2026\n"

CELLULE = "/var/lib/incus/storage-pools/spark/containers/crm/rootfs"

#: Ce que `dpkg -S` rend sur la machine relevée.
PROPRIETAIRES = {
    "/usr/lib/cargo/bin/coreutils/basename": "rust-coreutils",
    "/usr/lib/cargo/bin/coreutils/date": "rust-coreutils",
    "/usr/lib/cargo/bin/coreutils/dirname": "rust-coreutils",
    "/usr/lib/cargo/bin/coreutils/echo": "rust-coreutils",
    "/usr/lib/cargo/bin/coreutils/env": "rust-coreutils",
    "/usr/sbin/chronyd": "chrony",
    "/usr/lib/systemd/systemd-networkd": "systemd",
    "/usr/lib/firmware/ath11k/QCN9074/hw1.0/.notice.zst": "linux-firmware-qualcomm-wireless",
    "/usr/lib/modules/7.0.0-44-generic/vdso/.build-id": "linux-modules-7.0.0-44-generic",
    "/usr/lib/modules/7.0.0-43-generic/vdso/.build-id": "linux-modules-7.0.0-43-generic",
}


class Machine:
    """Un doublon de la machine : des propriétaires, des écarts, des sorties."""

    def __init__(self, *, proprietaires=None, ecarts=None, sorties=None, liens=None,
                 processus=None, montees=None, arretees=None, fichiers=None, debut=None):
        self.proprietaires = dict(PROPRIETAIRES if proprietaires is None else proprietaires)
        self.ecarts = ecarts or {}
        self.sorties = sorties or {}
        self.liens = liens if liens is not None else {
            f"/usr/bin/{nom}": f"/usr/lib/cargo/bin/coreutils/{nom}"
            for nom in analyse.BINAIRES_RUST}
        self.processus = processus if processus is not None else {
            1875: "/usr/sbin/chronyd"}
        self.montees = montees if montees is not None else {"crm": CELLULE[:-7]}
        self.arretees = arretees if arretees is not None else ["helo"]
        self.fichiers = fichiers or {}
        self.horloge = debut or datetime(2026, 12, 6, 2, 0, tzinfo=timezone.utc)
        self.commandes: list[list[str]] = []

    def executer(self, commande, _delai):
        self.commandes.append(commande)
        if commande[:2] == ["dpkg", "-S"]:
            paquet = self.proprietaires.get(commande[2])
            if paquet is None:
                return 1, "", f"dpkg-query: no path found matching pattern {commande[2]}\n"
            return 0, f"{paquet}: {commande[2]}\n", ""
        if commande[:2] == ["dpkg", "--verify"]:
            return 0, self.ecarts.get(commande[2], ""), ""
        cle = commande[0] if commande[0] != "clamscan" else (
            "clamscan --version" if "--version" in commande else "clamscan")
        if commande[:2] == ["debsums", "-ce"]:
            cle = "debsums -ce"
        if commande[:2] == ["chkrootkit", "-V"]:
            cle = "chkrootkit -V"
        valeur = self.sorties.get(cle, (0, "", ""))
        return valeur

    def systeme(self) -> Systeme:
        def maintenant():
            self.horloge += timedelta(minutes=1)
            return self.horloge

        return Systeme(
            executer=self.executer,
            resoudre=lambda chemin: self.liens.get(chemin),
            exe_de=lambda pid: self.processus.get(pid),
            cellules=lambda: (self.montees, self.arretees),
            decrire=lambda chemin: self.fichiers.get(chemin),
            maintenant=maintenant,
        )


def bilan_clamav(lignes: str, fichiers: int = 120000, infectes: int = 1) -> str:
    return (lignes + "\n----------- SCAN SUMMARY -----------\n"
            f"Known viruses: 3627519\nEngine version: 1.5.4\nScanned directories: 9000\n"
            f"Scanned files: {fichiers}\nInfected files: {infectes}\n"
            "Data scanned: 5000.00 MB\nTime: 3600.000 sec (60 m 0 s)\n")


# --- l'instance et la cible -------------------------------------------------

def test_l_instance_de_l_unite_porte_le_type_et_le_declenchement():
    assert analyse.instance("rapide") == ("rapide", "minuteur")
    assert analyse.instance("complete") == ("complete", "minuteur")
    assert analyse.instance("complete-console") == ("complete", "console")
    for refusee in ("", "totale", "rapide-cron", "complete-console-x", "../rapide"):
        with pytest.raises(analyse.AnalyseRefusee):
            analyse.instance(refusee)


def test_un_chemin_de_cellule_se_montre_relatif_a_son_spark():
    assert analyse.cible_de(f"{CELLULE}/home/app/x.exe") == ("spark:crm", "/home/app/x.exe")
    assert analyse.cible_de(CELLULE) == ("spark:crm", "/")
    assert analyse.cible_de("/etc/passwd") == ("forge", "/etc/passwd")
    # Le préfixe est exact : un dossier voisin n'est pas une cellule.
    assert analyse.cible_de("/var/lib/incus/storage-pools/spark/images/x")[0] == "forge"


# --- la liste fermée de chkrootkit (§79.5) ---------------------------------

def test_la_sortie_reelle_de_chkrootkit_est_reconnue_sauf_le_processus_disparu():
    machine = Machine()
    classe = analyse.classer_chkrootkit(CHKROOTKIT_REEL, machine.systeme())
    reconnus = classe["reconnus"]
    assert len(reconnus) == 5 + 3 + 1 + 1
    assert all(r["preuve"] for r in reconnus)
    assert any("rust-coreutils" in r["preuve"] for r in reconnus)
    assert any("chrony" in r["preuve"] for r in reconnus)
    assert any("systemd-networkd" in r["preuve"] for r in reconnus)
    # Le second processus « BPFDoor » avait disparu : rien ne le prouve.
    assert [d["ligne"] for d in classe["detections"]] == ["/proc/2092771/stack"]
    assert classe["detections"][0]["motif"] == "processus disparu avant vérification"


def test_un_coreutils_qui_n_est_pas_celui_de_rust_reste_une_detection():
    machine = Machine(liens={"/usr/bin/date": "/tmp/.x/date"})
    classe = analyse.classer_chkrootkit("Checking `date'... INFECTED\n", machine.systeme())
    assert classe["reconnus"] == []
    assert classe["detections"][0]["chemin"] == "/usr/bin/date"


def test_un_paquet_non_conforme_fait_tomber_la_preuve():
    machine = Machine(ecarts={"rust-coreutils": "??5??????   /usr/lib/cargo/bin/coreutils/date\n"})
    classe = analyse.classer_chkrootkit("Checking `date'... INFECTED\n", machine.systeme())
    assert classe["reconnus"] == [] and len(classe["detections"]) == 1


def test_un_conffile_modifie_ne_fait_pas_tomber_la_preuve():
    machine = Machine(ecarts={"chrony": "??5?????? c /etc/chrony/chrony.conf\n"})
    sortie = "WARNING: Possible Linux BPFDoor Malware installed:\n/proc/1875/stack\n"
    classe = analyse.classer_chkrootkit(sortie, machine.systeme())
    assert classe["detections"] == [] and len(classe["reconnus"]) == 1


def test_un_binaire_hors_liste_signale_infecte_est_une_detection():
    classe = analyse.classer_chkrootkit("Checking `ls'... INFECTED\n", Machine().systeme())
    assert classe["reconnus"] == [] and classe["detections"][0]["chemin"] == "/usr/bin/ls"


def test_un_renifleur_qui_n_est_pas_systemd_networkd_est_une_detection():
    machine = Machine(proprietaires={**PROPRIETAIRES, "/usr/sbin/tcpdump": "tcpdump"})
    sortie = "WARNING: Output from ifpromisc:\neno1: PACKET SNIFFER(/usr/sbin/tcpdump[99])\n"
    classe = analyse.classer_chkrootkit(sortie, machine.systeme())
    assert classe["reconnus"] == [] and classe["detections"][0]["chemin"] == "/usr/sbin/tcpdump"


def test_un_fichier_cache_attribue_a_un_paquet_qui_ne_le_possede_pas_est_une_detection():
    sortie = ("WARNING: The following suspicious files and directories were found:\n"
              "/usr/lib/.x [From Debian package: libc6]\n")
    classe = analyse.classer_chkrootkit(sortie, Machine().systeme())
    assert classe["reconnus"] == [] and classe["detections"][0]["chemin"] == "/usr/lib/.x"


def test_une_ligne_inconnue_et_un_avertissement_sans_ligne_sont_des_detections():
    sortie = ("WARNING: Suckit rootkit found\n"
              "Searching for Ramen Worm files and dirs... /usr/lib/ldlibps.so\n")
    classe = analyse.classer_chkrootkit(sortie, Machine().systeme())
    assert len(classe["detections"]) == 1
    assert classe["detections"][0]["motif"] == "WARNING: Suckit rootkit found"
    sortie = "WARNING: Suckit rootkit found\n"
    assert analyse.classer_chkrootkit(sortie, Machine().systeme())["detections"][0][
        "motif"] == "avertissement de chkrootkit"


def test_un_fichier_suspect_dans_une_cellule_est_attribue_a_son_spark():
    sortie = f"WARNING: The following suspicious files and directories were found:\n{CELLULE}/tmp/.ICE-x\n"
    detection = analyse.classer_chkrootkit(sortie, Machine().systeme())["detections"][0]
    assert (detection["cible"], detection["chemin"]) == ("spark:crm", "/tmp/.ICE-x")


# --- debsums et ClamAV ------------------------------------------------------

def test_debsums_un_fichier_de_paquet_modifie_est_une_detection_un_conffile_une_information():
    classe = analyse.classer_debsums(
        (2, "/usr/bin/ssh\n", "debsums: missing file /usr/share/doc/x/README (from x package)\n"
                              "debsums: changed file /usr/sbin/sshd (from openssh-server package)\n"),
        (2, "/etc/ssh/sshd_config\n", ""))
    assert [(d["chemin"], d["motif"]) for d in classe["detections"]] == [
        ("/usr/bin/ssh", "fichier de paquet modifié"),
        ("/usr/sbin/sshd", "fichier de paquet modifié")]
    assert {i["motif"] for i in classe["informations"]} == {
        "fichier de paquet absent", "fichier de configuration modifié"}


def test_clamav_found_est_une_detection_les_limites_et_erreurs_des_informations():
    chemin = f"{CELLULE}/srv/eicar.com"
    machine = Machine(fichiers={chemin: {"sha256": "275a…", "taille": 68, "uid": 1001000,
                                         "gid": 1001000, "mode": "0o644", "modifie": "x"}})
    sortie = bilan_clamav(
        f"{chemin}: Eicar-Signature FOUND\n"
        "/var/big.iso: Heuristics.Limits.Exceeded.MaxFileSize FOUND\n"
        "/root/x: Access denied ERROR\n")
    classe = analyse.classer_clamav(sortie, machine.systeme())
    (detection,) = classe["detections"]
    assert (detection["cible"], detection["chemin"], detection["signature"]) == (
        "spark:crm", "/srv/eicar.com", "Eicar-Signature")
    assert detection["chemin_hote"] == chemin and detection["fichier"]["taille"] == 68
    assert detection["quarantaine"] is None
    assert len(classe["informations"]) == 2


def test_la_version_reelle_de_clamav_donne_la_date_des_signatures():
    version = analyse.version_clamav(CLAMAV_VERSION_REEL)
    assert version["moteur"] == "1.5.4" and version["signatures"] == 28198
    assert version["signatures_date"].startswith("2026-12-01T")
    assert analyse.version_clamav("illisible")["signatures"] is None


# --- l'analyse et son rapport (§79.6) ---------------------------------------

def test_une_analyse_rapide_ne_lance_pas_clamav_et_ne_nomme_aucun_spark():
    machine = Machine(sorties={"chkrootkit": (0, CHKROOTKIT_REEL, "")})
    rapport = analyse.analyser("rapide", "minuteur", machine.systeme())
    assert not any(c[0] == "clamscan" for c in machine.commandes)
    assert rapport["perimetre"]["sparks_analyses"] is None
    assert rapport["statut"] == "detection"            # le processus disparu
    assert rapport["id"].endswith("-rapide")


def test_une_analyse_complete_parcourt_la_forge_et_les_cellules_montees():
    machine = Machine(sorties={"clamscan --version": (0, CLAMAV_VERSION_REEL, ""),
                               "clamscan": (0, bilan_clamav("", infectes=0), "")})
    rapport = analyse.analyser("complete", "console", machine.systeme())
    commande = next(c for c in machine.commandes if c[0] == "clamscan" and "/" in c)
    assert commande[-1] == "/" and "--cross-fs=yes" in commande
    for exclu in analyse.EXCLUSIONS_CLAMAV:
        assert f"--exclude-dir=^{re.escape(exclu)}" in commande, exclu
    assert "/var/lib/incus-lxcfs" in analyse.EXCLUSIONS_CLAMAV
    assert rapport["statut"] == "propre"
    assert rapport["perimetre"]["sparks_analyses"] == ["crm"]
    assert rapport["perimetre"]["sparks_non_analyses"] == [
        {"nom": "helo", "motif": "arrêté, non analysé"}]
    assert rapport["outils"]["clamav"]["signatures"] == 28198
    assert rapport["outils"]["clamav"]["bilan"]["fichiers"] == 120000


def test_clamav_sans_bilan_ou_un_outil_absent_met_le_rapport_en_echec():
    machine = Machine(sorties={"clamscan": (2, "", "LibClamAV Error: killed\n")})
    rapport = analyse.analyser("complete", "minuteur", machine.systeme())
    assert rapport["statut"] == "echec"
    assert "ClamAV n'a pas terminé son analyse" in rapport["erreurs"]

    machine = Machine()
    machine.executer = lambda commande, _d: None if commande[0] == "chkrootkit" else (0, "", "")
    rapport = analyse.analyser("rapide", "minuteur", machine.systeme())
    assert rapport["statut"] == "echec"
    assert "chkrootkit n'a pas pu être lancé" in rapport["erreurs"]


def test_les_constats_sont_bornes_et_le_nombre_reel_est_donne():
    lignes = "".join(f"/f{n}: Eicar-Signature FOUND\n" for n in range(analyse.CONSTATS_MAX + 7))
    machine = Machine(sorties={"clamscan": (1, bilan_clamav(lignes), "")})
    rapport = analyse.analyser("complete", "minuteur", machine.systeme())
    assert len(rapport["detections"]) == analyse.CONSTATS_MAX
    assert rapport["nombres"]["detections"] == analyse.CONSTATS_MAX + 7
    assert rapport["detections"][0]["id"] == "d1"


def test_l_analyse_ecrit_son_rapport_retire_l_analyse_en_cours_et_tourne(tmp_path):
    for rang in range(analyse.RAPPORTS_GARDES + 3):
        (tmp_path / "rapports").mkdir(exist_ok=True)
        (tmp_path / "rapports" / f"20260101T0000{rang:02d}Z-rapide.json").write_text("{}")
    machine = Machine()
    assert analyse.executer("rapide", machine.systeme(), racine=tmp_path) == 0
    restants = analyse.rapports(tmp_path)
    assert len(restants) == analyse.RAPPORTS_GARDES
    rapport = json.loads(restants[0].read_text())
    assert rapport["type"] == "rapide" and rapport["declenchement"] == "minuteur"
    assert not (tmp_path / "en-cours.json").exists()
    assert oct(restants[0].stat().st_mode & 0o777) == "0o640"


def test_une_analyse_demandee_pendant_une_autre_est_sautee_puis_nommee(tmp_path):
    import fcntl
    tmp_path.joinpath("rapports").mkdir()
    with open(tmp_path / "verrou", "a+") as tenu:
        fcntl.flock(tenu, fcntl.LOCK_EX)
        assert analyse.executer("complete-console", Machine().systeme(), racine=tmp_path) == 75
    assert analyse.rapports(tmp_path) == []
    assert analyse.executer("rapide", Machine().systeme(), racine=tmp_path) == 0
    rapport = json.loads(analyse.rapports(tmp_path)[0].read_text())
    assert [(s["type"], s["declenchement"]) for s in rapport["sautees"]] == [
        ("complete", "console")]
    assert list((tmp_path / "sautees").glob("*.json")) == []


def test_une_analyse_sautee_PENDANT_le_passage_est_nommee_et_jamais_perdue(tmp_path):
    """Trouvé par le banc le 2026-12-01 (`spk198-analyse`) : la demande sautée pendant les
    20 minutes d'une analyse complète était écrite, puis effacée à la fin sans avoir été lue."""
    machine = Machine()
    origine = machine.executer
    sautes: list[int] = []

    def espion(commande, delai):
        if commande[0] == "chkrootkit" and not sautes:
            # Le minuteur de la nuit tombe pendant le passage : il est sauté.
            sautes.append(analyse.executer("rapide", Machine().systeme(), racine=tmp_path))
        return origine(commande, delai)

    machine.executer = espion
    assert analyse.executer("complete-console", machine.systeme(), racine=tmp_path) == 0
    assert sautes == [75]
    rapport = json.loads(analyse.rapports(tmp_path)[0].read_text())
    assert [(s["type"], s["declenchement"]) for s in rapport["sautees"]] == [
        ("rapide", "minuteur")]
    # Prise une fois : le rapport suivant ne la renomme pas.
    analyse.executer("rapide", Machine(debut=datetime(2026, 12, 7, tzinfo=timezone.utc)
                                       ).systeme(), racine=tmp_path)
    assert json.loads(analyse.rapports(tmp_path)[0].read_text())["sautees"] == []


def test_l_analyse_en_cours_dit_sa_phase(tmp_path):
    machine = Machine()
    phases: list[dict] = []
    origine = machine.executer

    def espion(commande, delai):
        if commande[0] in ("debsums", "chkrootkit") and commande[0] not in [
                p["phase"] for p in phases]:
            phases.append(json.loads((tmp_path / "en-cours.json").read_text()))
        return origine(commande, delai)

    machine.executer = espion
    analyse.executer("rapide-console", machine.systeme(), racine=tmp_path)
    assert [p["phase"] for p in phases] == ["debsums", "chkrootkit"]
    assert phases[0]["declenchement"] == "console"


def test_une_instance_refusee_n_ecrit_rien(tmp_path):
    assert analyse.main(["totale"]) == 2
    with pytest.raises(analyse.AnalyseRefusee):
        analyse.executer("totale", Machine().systeme(), racine=tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_les_cellules_locales_separent_montees_et_arretees(tmp_path, monkeypatch):
    for nom in ("crm", "helo"):
        (tmp_path / "spark" / "containers" / nom).mkdir(parents=True)
    monkeypatch.setattr(analyse.os.path, "ismount", lambda p: str(p).endswith("crm"))
    montees, arretees = analyse.cellules_locales(tmp_path)
    assert list(montees) == ["crm"] and arretees == ["helo"]


def test_decrire_un_fichier_donne_son_empreinte_et_rien_s_il_a_disparu(tmp_path):
    fichier = tmp_path / "eicar.com"
    fichier.write_bytes(b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR")
    vu = analyse.decrire_local(str(fichier))
    assert len(vu["sha256"]) == 64 and vu["taille"] == fichier.stat().st_size
    assert analyse.decrire_local(str(tmp_path / "absent")) is None


# --- les unités emballées (§79.4) -------------------------------------------

def _unite(nom: str) -> str:
    from importlib.resources import files
    return files("sparkd").joinpath("systemd", nom).read_text(encoding="utf-8")


def test_l_unite_d_analyse_lit_tout_et_n_ecrit_que_son_etat():
    unite = _unite("spark-analyse@.service")
    directives = dict(l.split("=", 1) for l in unite.splitlines()
                      if l and not l.startswith("#") and "=" in l)
    assert directives["ExecStart"] == "@SPARKD_PYTHON@ -m sparkd.analyse %i"
    assert directives["ProtectSystem"] == "strict"
    assert directives["ReadWritePaths"] == "/var/lib/spark-analyse"
    assert directives["IPAddressDeny"] == "any"
    assert directives["MemoryMax"] == "3G" and directives["TimeoutStartSec"] == "12h"
    assert directives["Nice"] == "19" and directives["IOSchedulingClass"] == "idle"
    # Ce qui cacherait une partie de la Forge à l'analyse (§79.4).
    for absente in ("ProtectHome", "PrivateTmp", "PrivateNetwork"):
        assert absente not in directives, absente


def test_les_minuteurs_suivent_les_horaires_confirmes():
    rapide = _unite("spark-analyse-rapide.timer")
    complete = _unite("spark-analyse-complete.timer")
    assert "OnCalendar=*-*-* 03:30:00" in rapide
    assert "Unit=spark-analyse@rapide.service" in rapide
    assert "OnCalendar=Sun *-*-* 02:00:00" in complete
    assert "Unit=spark-analyse@complete.service" in complete
    for minuteur in (rapide, complete):
        assert "RandomizedDelaySec=30min" in minuteur and "Persistent=true" in minuteur
