"""@verifies docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (un export complet par Spark : l'instance, tous ses instantanés,
           son état), §67.7 (l'export se LIT en flux, sans être posé sur le disque de sparkd ; une panne à mi-flux),
           §28 (le double rend la même forme que l'hôte réel), §12.1.3 (une divergence non écrite est un piège)

Deux choses distinctes, dites comme telles. Le DOUBLE (`FakeIncus`) est prouvé par ce qu'il rend. Le client RÉEL
(`UnixSocketIncus`) n'est prouvé ici que par la FORME de ses requêtes, contre un transport simulé : la séquence
(sauvegarde, attente, flux, nettoyage), les en-têtes, le nettoyage quand le lecteur s'arrête en route. **Ce que ces preuves
ne disent PAS** : comment un vrai Incus se comporte — c'est `make forge-vm` (SPK-160 l'a mesuré sur Incus 7.6.0).
"""

from __future__ import annotations

import hashlib
import io
import json

import httpx
import pytest

from sparkd.incus import FakeIncus, IncusError, InstanceAbsente, UnixSocketIncus, lecteur_complet


def lire_tout(flux) -> bytes:
    morceaux = []
    while True:
        bloc = flux.read(4096)
        if not bloc:
            return b"".join(morceaux)
        morceaux.append(bloc)


def instance_avec_instantanes(octets=0, **sur) -> FakeIncus:
    incus = FakeIncus(export_octets=octets, **sur)
    incus.create_instance({"name": "crm", "config": {"limits.cpu": "2"}, "devices": {"root": {"type": "disk", "size": "10GiB"}},
                           "source": {"alias": "debian/13"}})
    incus.create_snapshot("crm", "avant")
    incus.create_snapshot("crm", "apres")
    return incus


# --- le double ----------------------------------------------------------------------------------------------------


def test_un_export_porte_l_instance_et_tous_ses_instantanes():
    incus = instance_avec_instantanes()
    with incus.export_instance("crm") as flux:
        premiere = flux.readline()
    description = json.loads(premiere)
    assert description["format"] == "fake-incus-export/1" and description["name"] == "crm"
    assert [s["name"] for s in description["snapshots"]] == ["avant", "apres"]
    assert description["instance"]["config"] == {"limits.cpu": "2"}


def test_un_export_a_la_taille_demandee_et_est_deterministe():
    incus = instance_avec_instantanes(octets=300_000)
    with incus.export_instance("crm") as a:
        premier = lire_tout(a)
    with incus.export_instance("crm") as b:
        second = lire_tout(b)
    assert premier == second, "mêmes entrées, mêmes octets : l'empreinte d'un export est stable"
    entete = premier.index(b"\n") + 1
    assert len(premier) - entete == 300_000


def test_la_lecture_rend_toujours_la_taille_demandee_sauf_a_la_fin():
    """Le chiffrement par segments suppose `read(n)` COMPLET : un flux qui rendrait des morceaux plus courts ferait des
    segments de tailles différentes, et le drapeau « dernier » tomberait au mauvais endroit."""
    incus = instance_avec_instantanes(octets=100_000)
    with incus.export_instance("crm") as flux:
        tailles = []
        while (bloc := flux.read(40_000)):
            tailles.append(len(bloc))
    assert tailles[:-1] == [40_000] * (len(tailles) - 1) and 0 < tailles[-1] <= 40_000


def test_exporter_une_instance_absente_est_une_absence_rapportee():
    with pytest.raises(InstanceAbsente):
        with FakeIncus().export_instance("inconnue"):
            pass


def test_une_panne_injectee_a_l_export_est_celle_du_vrai_chemin_d_erreur():
    incus = instance_avec_instantanes(fail_next={"export_instance": "Incus a refusé l'export"})
    with pytest.raises(IncusError, match="refusé l'export"):
        with incus.export_instance("crm"):
            pass


def test_une_panne_a_mi_flux_leve_apres_les_octets_demandes_pas_avant():
    incus = instance_avec_instantanes(octets=500_000, fail_export_after=200_000)
    with incus.export_instance("crm") as flux:
        recu = 0
        with pytest.raises(IncusError, match="interrompu"):
            while (bloc := flux.read(50_000)):
                recu += len(bloc)
    assert 150_000 <= recu <= 250_000


def test_un_export_s_importe_sous_un_autre_nom_avec_ses_instantanes():
    source = instance_avec_instantanes(octets=70_000)
    with source.export_instance("crm") as flux:
        archive = lire_tout(flux)
    cible = FakeIncus()
    cible.import_instance("crm-recupere", io.BytesIO(archive))
    assert "crm-recupere" in cible.created
    assert [s["name"] for s in cible.snapshots("crm-recupere")] == ["avant", "apres"]
    assert cible.created["crm-recupere"]["config"] == {"limits.cpu": "2"}


def test_importer_sur_un_nom_pris_ou_une_archive_illisible_est_refuse():
    source = instance_avec_instantanes()
    with source.export_instance("crm") as flux:
        archive = lire_tout(flux)
    with pytest.raises(IncusError, match="déjà présente|deja presente"):
        source.import_instance("crm", io.BytesIO(archive))
    for abime in (b"", b"pas une archive", b'{"format": "autre"}\n'):
        with pytest.raises(IncusError, match="illisible"):
            FakeIncus().import_instance("x", io.BytesIO(abime))


def test_lecteur_complet_rend_n_octets_meme_si_la_source_rend_des_miettes():
    morceaux = [b"ab", b"cde", b"f", b"ghijklm", b""]
    lecteur = lecteur_complet(iter(morceaux))
    assert lecteur.read(4) == b"abcd" and lecteur.read(4) == b"efgh" and lecteur.read(100) == b"ijklm"
    assert lecteur.read(4) == b""


# --- le client réel : la FORME de ses requêtes ----------------------------------------------------------------------


class Hote:
    """Un « Incus » qui enregistre ce qu'on lui dit, et répond comme la documentation de l'API."""

    def __init__(self, archive=b"ARCHIVE-INCUS" * 1000, erreur_export=None):
        self.requetes, self.archive, self.erreur_export = [], archive, erreur_export

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        self.requetes.append((requete.method, requete.url.path, dict(requete.headers), requete.content))
        chemin = requete.url.path
        if requete.method == "POST" and chemin.endswith("/backups"):
            return httpx.Response(202, json={"type": "async", "operation": "/1.0/operations/op-1", "status_code": 100})
        if requete.method == "POST" and chemin == "/1.0/instances":
            return httpx.Response(202, json={"type": "async", "operation": "/1.0/operations/op-2", "status_code": 100})
        if chemin.endswith("/wait"):
            return httpx.Response(200, json={"type": "sync", "metadata": {"status_code": 200, "err": ""}})
        if requete.method == "GET" and chemin.endswith("/export"):
            if self.erreur_export:
                return httpx.Response(self.erreur_export, json={"error": "refusé", "error_code": self.erreur_export})
            # Un vrai FLUX, par morceaux de tailles quelconques — comme Incus le sert : `content=bytes` serait déjà lu.
            morceaux = (self.archive[i:i + 7000] for i in range(0, len(self.archive), 7000))
            return httpx.Response(200, content=morceaux)
        if requete.method == "DELETE":
            return httpx.Response(202, json={"type": "async", "operation": "/1.0/operations/op-3", "status_code": 100})
        return httpx.Response(404, json={"error": "inconnu", "error_code": 404})


def client(hote: Hote) -> UnixSocketIncus:
    return UnixSocketIncus(socket_path="/inutile", transport=httpx.MockTransport(hote))


def test_le_client_reel_exporte_par_la_sequence_de_l_api_et_nettoie():
    hote = Hote()
    with client(hote).export_instance("crm") as flux:
        recu = lire_tout(flux)
    assert recu == hote.archive
    methodes = [(m, p) for m, p, _, _ in hote.requetes if not p.endswith("/wait")]
    assert methodes[0][0] == "POST" and methodes[0][1] == "/1.0/instances/crm/backups"
    assert methodes[1][0] == "GET" and methodes[1][1].startswith("/1.0/instances/crm/backups/") and methodes[1][1].endswith("/export")
    assert methodes[2][0] == "DELETE" and methodes[2][1] == methodes[1][1][: -len("/export")], "la sauvegarde d'Incus est RETIRÉE"
    corps = json.loads(hote.requetes[0][3])
    assert corps["optimized_storage"] is True and corps["instance_only"] is False
    assert corps["compression_algorithm"] == "none" and corps["name"].startswith("spark-export-")


def test_le_client_reel_nettoie_meme_quand_le_lecteur_s_arrete_en_route():
    hote = Hote()
    with pytest.raises(RuntimeError, match="arrêt"):
        with client(hote).export_instance("crm") as flux:
            flux.read(10)
            raise RuntimeError("arrêt du lecteur")
    assert any(m == "DELETE" for m, _, _, _ in hote.requetes), "un export abandonné ne laisse pas de fichier chez Incus"


def test_le_client_reel_dit_une_instance_absente_et_un_refus():
    with pytest.raises(InstanceAbsente):
        with client(Hote(erreur_export=404)).export_instance("crm"):
            pass
    with pytest.raises(IncusError, match="export"):
        with client(Hote(erreur_export=500)).export_instance("crm"):
            pass


def test_le_client_reel_importe_le_flux_sous_le_nom_demande():
    hote = Hote()
    archive = b"UNE-ARCHIVE" * 50_000
    client(hote).import_instance("crm-recupere", io.BytesIO(archive))
    post = next(r for r in hote.requetes if r[0] == "POST" and r[1] == "/1.0/instances")
    assert post[2]["content-type"] == "application/octet-stream" and post[2]["x-incus-name"] == "crm-recupere"
    assert post[3] == archive, "le flux est envoyé tel quel"
    assert any(p.endswith("/op-2/wait") for _, p, _, _ in hote.requetes), "l'import est ATTENDU : sans cela, on conclurait trop tôt"
