"""@verifies docs/BACKLOG.md#SPK-168 · docs/DAT.md §19.1 (la garde ZFS : « Restaurer en perdant ces instantanés » lève `zfs.remove_snapshots` le temps de
           l'opération puis la repose), §26.5 (l'acceptation de la perte), §67.11 (le retour à un instantané choisi passe par la voie du volume)

Ce qu'on prouve ici est la FORME des requêtes du client réel, contre un transport simulé : Incus 7.6 **rejette** `zfs.remove_snapshots` posé sur le
périphérique `root` (`Invalid device option`, mesuré par SPK-160) ; la voie qui fonctionne est l'option du VOLUME de stockage
(`incus storage volume set <pool> container/<nom> zfs.remove_snapshots=true`). **Ce que ces preuves ne disent PAS** : qu'un vrai Incus l'accepte — c'est
`make forge-vm` (action humaine), et l'unité reste `[~]` tant que cette preuve n'a pas été jouée.
"""

from __future__ import annotations

import json

import httpx
import pytest

from sparkd.incus import IncusError, UnixSocketIncus


class Hote:
    """Un « Incus » qui enregistre ce qu'on lui dit et répond comme la documentation de l'API."""

    def __init__(self, *, type_instance="container", pool="default", config_volume=None, refuse=None):
        self.requetes: list[tuple[str, str, object]] = []
        self.type_instance, self.pool = type_instance, pool
        self.config_volume = dict(config_volume or {"size": "10GiB"})
        self.refuse = refuse or {}

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        corps = json.loads(requete.content) if requete.content else None
        chemin = requete.url.path
        self.requetes.append((requete.method, chemin, corps))
        cle = (requete.method, chemin)
        if cle in self.refuse and self.refuse[cle]:
            self.refuse[cle] -= 1 if isinstance(self.refuse[cle], int) else 0
            return httpx.Response(400, json={"error": "refusé par le test", "error_code": 400})
        if chemin.endswith("/wait"):
            return httpx.Response(200, json={"type": "sync", "metadata": {"status_code": 200, "err": ""}})
        if requete.method == "GET" and chemin == "/1.0/instances/crm":
            devices = {"root": {"type": "disk", "path": "/", "pool": self.pool}} if self.pool else {}
            return httpx.Response(200, json={"type": "sync", "metadata": {"name": "crm", "type": self.type_instance, "expanded_devices": devices}})
        volume = f"/1.0/storage-pools/{self.pool}/volumes/{'container' if self.type_instance == 'container' else 'virtual-machine'}/crm"
        if requete.method == "GET" and chemin == volume:
            return httpx.Response(200, json={"type": "sync", "metadata": {"name": "crm", "config": dict(self.config_volume), "description": "d"}})
        if requete.method == "PUT" and chemin == volume:
            self.config_volume = dict(corps["config"])
            return httpx.Response(200, json={"type": "sync", "metadata": {}})
        if requete.method == "PATCH" and chemin == "/1.0/instances/crm":
            # Incus 7.6 REFUSE une clé de configuration qu'il ne connaît pas — mesuré sur la VM du banc le 2026-11-29 (`Unknown configuration key: volatile.spark.restoring`).
            inconnues = [k for k in (corps or {}).get("config", {}) if not k.startswith(("limits.", "user.", "security.", "boot.", "environment.", "raw."))]
            if inconnues:
                return httpx.Response(400, json={"error": f"Invalid config: Unknown configuration key: {inconnues[0]}", "error_code": 400})
        if requete.method in ("PATCH", "PUT") and chemin == "/1.0/instances/crm":
            return httpx.Response(202, json={"type": "async", "operation": "/1.0/operations/op-1", "status_code": 100})
        return httpx.Response(404, json={"error": "inconnu", "error_code": 404})

    def sequence(self):
        return [(m, p) for m, p, _ in self.requetes if not p.endswith("/wait")]


def client(hote: Hote) -> UnixSocketIncus:
    return UnixSocketIncus(socket_path="/inutile", transport=httpx.MockTransport(hote))


VOLUME = "/1.0/storage-pools/default/volumes/container/crm"


def test_la_restauration_avec_perte_leve_la_garde_par_le_volume_puis_la_retire():
    hote = Hote()
    client(hote).restore_snapshot("crm", "avant", force=True)
    assert hote.sequence() == [
        ("GET", "/1.0/instances/crm"),               # le pool et le type du volume racine : relus, jamais devinés
        ("GET", VOLUME), ("PUT", VOLUME),            # l'option POSÉE sur le volume
        ("PUT", "/1.0/instances/crm"),               # la restauration
        ("GET", "/1.0/instances/crm"),               # le volume est relu AVANT le retrait aussi : la garde se repose sur ce qu'Incus dit
        ("GET", VOLUME), ("PUT", VOLUME),            # l'option RETIRÉE
    ]
    puts = [c for m, p, c in hote.requetes if m == "PUT" and p == VOLUME]
    assert puts[0]["config"]["zfs.remove_snapshots"] == "true"
    assert "zfs.remove_snapshots" not in puts[1]["config"], "la garde est reposée : l'option est RETIRÉE, pas laissée à « false »"
    assert hote.config_volume == {"size": "10GiB"}, "le volume est rendu tel qu'il était"
    assert [c for m, p, c in hote.requetes if (m, p) == ("PUT", "/1.0/instances/crm")] == [{"restore": "avant"}]


def test_aucune_cle_de_configuration_inconnue_n_est_posee_sur_l_instance():
    """Le marqueur `volatile.spark.restoring` — que rien ne lisait — était REFUSÉ par Incus 7.6 : la restauration avec perte échouait à sa première instruction, avant même la garde."""
    hote = Hote()
    client(hote).restore_snapshot("crm", "avant", force=True)
    assert not [c for m, p, c in hote.requetes if m == "PATCH" and p == "/1.0/instances/crm"], "aucune écriture de configuration d'instance : la garde passe par le volume, c'est tout"


def test_l_appel_rejete_par_incus_7_6_n_est_plus_jamais_emis():
    """`zfs.remove_snapshots` sur le périphérique `root` : « Invalid device option » (SPK-160)."""
    hote = Hote()
    client(hote).restore_snapshot("crm", "avant", force=True)
    for methode, chemin, corps in hote.requetes:
        assert "zfs.remove_snapshots" not in json.dumps((corps or {}).get("devices", {})), (methode, chemin)
        assert not (methode == "PATCH" and chemin == "/1.0/instances/crm" and "devices" in (corps or {}))


def test_les_autres_options_du_volume_sont_conservees():
    hote = Hote(config_volume={"size": "10GiB", "zfs.use_refquota": "true"})
    client(hote).restore_snapshot("crm", "avant", force=True)
    assert hote.config_volume == {"size": "10GiB", "zfs.use_refquota": "true"}
    posee = next(c for m, p, c in hote.requetes if m == "PUT" and p == VOLUME)
    assert posee["config"] == {"size": "10GiB", "zfs.use_refquota": "true", "zfs.remove_snapshots": "true"}


def test_sans_acceptation_de_la_perte_aucune_garde_n_est_levee():
    hote = Hote()
    client(hote).restore_snapshot("crm", "avant", force=False)
    assert hote.sequence() == [("PUT", "/1.0/instances/crm")], "la garde reste le défaut voulu (§19.1)"


def test_un_echec_de_la_restauration_retire_quand_meme_l_option_et_leve_l_erreur_d_origine():
    hote = Hote(refuse={("PUT", "/1.0/instances/crm"): 1})
    with pytest.raises(IncusError, match="refusé par le test"):
        client(hote).restore_snapshot("crm", "avant", force=True)
    assert "zfs.remove_snapshots" not in hote.config_volume, "la garde est reposée MÊME après un échec"


def test_si_l_option_ne_peut_pas_etre_posee_la_restauration_n_est_pas_tentee():
    hote = Hote(refuse={("PUT", VOLUME): 1})
    with pytest.raises(IncusError):
        client(hote).restore_snapshot("crm", "avant", force=True)
    assert ("PUT", "/1.0/instances/crm") not in hote.sequence(), "pas de restauration sans la garde levée"


def test_une_garde_qu_on_ne_peut_pas_reposer_est_dite_et_ne_se_cache_pas_derriere_un_succes():
    """La restauration a réussi, mais l'option reste posée : la prochaine restauration perdrait des instantanés sans qu'on l'ait accepté."""

    class Hote2(Hote):
        def __call__(self, requete):
            reponse = super().__call__(requete)
            if requete.method == "PUT" and requete.url.path == VOLUME and "zfs.remove_snapshots" not in json.loads(requete.content)["config"]:
                return httpx.Response(400, json={"error": "refus au retrait", "error_code": 400})
            return reponse

    with pytest.raises(IncusError, match="garde.*option|option.*garde"):
        client(Hote2()).restore_snapshot("crm", "avant", force=True)


def test_une_machine_virtuelle_passe_par_le_volume_virtual_machine():
    hote = Hote(type_instance="virtual-machine")
    client(hote).restore_snapshot("crm", "avant", force=True)
    assert ("GET", "/1.0/storage-pools/default/volumes/virtual-machine/crm") in hote.sequence()


def test_une_instance_sans_pool_racine_est_refusee_sans_rien_restaurer():
    hote = Hote(pool=None)
    with pytest.raises(IncusError, match="pool"):
        client(hote).restore_snapshot("crm", "avant", force=True)
    assert ("PUT", "/1.0/instances/crm") not in hote.sequence()


# --- SPK-166 : retirer une clé de configuration d'instance (la MAC conservée par un import, §67.11) ---------------------------------------------


class HoteConfig:
    """Un Incus simulé qui sert la fiche d'une instance et reçoit son `PUT` complet."""

    def __init__(self, config=None):
        self.config = dict(config or {"volatile.eth0.hwaddr": "00:16:3e:aa:bb:cc", "limits.memory": "2GiB"})
        self.requetes: list[tuple[str, str, object]] = []

    def __call__(self, requete: httpx.Request) -> httpx.Response:
        corps = json.loads(requete.content) if requete.content else None
        self.requetes.append((requete.method, requete.url.path, corps))
        if requete.url.path.endswith("/wait"):
            return httpx.Response(200, json={"type": "sync", "metadata": {"status_code": 200, "err": ""}})
        if requete.method == "GET" and requete.url.path == "/1.0/instances/crm":
            return httpx.Response(200, json={"type": "sync", "metadata": {
                "name": "crm", "type": "container", "architecture": "x86_64", "config": dict(self.config),
                "devices": {"eth0": {"type": "nic", "network": "sparknet"}}, "ephemeral": False, "profiles": ["default"], "stateful": False,
                "description": "d", "status": "Stopped", "created_at": "2026-11-29T00:00:00Z", "expanded_config": {**self.config, "x": "y"}}})
        if requete.method == "PUT" and requete.url.path == "/1.0/instances/crm":
            self.config = dict(corps["config"])
            return httpx.Response(202, json={"type": "async", "operation": "/1.0/operations/op-2", "status_code": 100})
        return httpx.Response(404, json={"error": "inconnu", "error_code": 404})


def test_retirer_une_cle_de_config_relit_l_instance_puis_ecrit_la_fiche_modifiable_sans_la_cle():
    hote = HoteConfig()
    client(hote).unset_instance_config("crm", ["volatile.eth0.hwaddr"])
    assert [(m, p) for m, p, _ in hote.requetes if not p.endswith("/wait")] == [("GET", "/1.0/instances/crm"), ("PUT", "/1.0/instances/crm")]
    ecrit = next(c for m, p, c in hote.requetes if m == "PUT")
    assert ecrit["config"] == {"limits.memory": "2GiB"}, "seule la clé nommée disparaît : le reste de la configuration est conservé"
    assert set(ecrit) == {"architecture", "config", "devices", "ephemeral", "profiles", "stateful", "description"}, (
        "le PUT n'embarque que la partie MODIFIABLE de l'instance, comme `incus config unset` : ni statut, ni date, ni configuration étendue")
    assert ecrit["devices"] == {"eth0": {"type": "nic", "network": "sparknet"}} and ecrit["profiles"] == ["default"]


def test_retirer_une_cle_absente_ne_reecrit_rien():
    hote = HoteConfig({"limits.memory": "2GiB"})
    client(hote).unset_instance_config("crm", ["volatile.eth0.hwaddr"])
    assert [m for m, _, _ in hote.requetes] == ["GET"], "rien à retirer : on n'écrit pas"


def test_un_refus_d_incus_au_retrait_est_une_erreur_dite():
    hote = HoteConfig()

    def refuse(requete):
        if requete.method == "PUT":
            return httpx.Response(400, json={"error": "refusé par le test", "error_code": 400})
        return hote(requete)

    with pytest.raises(IncusError):
        UnixSocketIncus(socket_path="/inutile", transport=httpx.MockTransport(refuse)).unset_instance_config("crm", ["volatile.eth0.hwaddr"])
