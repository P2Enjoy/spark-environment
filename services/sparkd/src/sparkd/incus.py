"""Client de l'API Incus, sur la socket Unix.

@spec docs/BACKLOG.md#SPK-07 · docs/DAT.md §5.1 (Acces a Incus), §5.2 (ce qui
      est lu, et ou) · docs/BACKLOG.md#SPK-60 · docs/DAT.md §44.3 (versions
      observées à l'amorçage) · docs/BACKLOG.md#SPK-162 · docs/DAT.md §67.2 (un
      export complet par Spark), §67.7 (l'export se LIT en flux, sans passer par
      le disque de `sparkd`)

On ne lance jamais le binaire « incus » : sa sortie est un format d'affichage,
qui change sans preavis et se parse mal — la commande n'accepte meme aucun
« --format ». L'API rend des types.
"""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, BinaryIO, Iterator, Protocol

import base64
import contextlib
import hashlib
import io
import json
import math
import platform
import re
import threading
import time

import httpx


class InstanceAbsente(RuntimeError):
    """Le pilote RAPPORTE que l'instance n'existe pas.

    @spec docs/BACKLOG.md#SPK-52 · docs/DAT.md §14.5 (une instance déjà absente
          vaut suppression réussie), §33.3 (ne pas savoir n'est pas savoir que
          ce n'est pas là)

    Distincte d'`IncusError` À DESSEIN. Le §14.5 fait de l'absence une raison de
    réussir la suppression — mais d'une absence RAPPORTÉE, jamais d'un pilote
    injoignable. Confondre les deux ferait effacer une ligne du registre parce
    qu'on n'a pas pu poser la question, et l'instance continuerait de consommer
    sans être comptée.

    Elle N'hérite PAS d'`IncusError` : les appelants qui rattrapent `IncusError`
    pour conclure à une panne ne doivent pas l'attraper par mégarde. Ceux que
    l'absence intéresse la nomment.

    Le prix de ce choix, mesuré sur la Forge de validation le 2026-08-21 : un
    appelant qui OUBLIE de la nommer ne rend pas une panne propre, il rend un
    500. Sur la route du cycle de vie, où l'état transitoire est posé AVANT
    l'appel au pilote, cela laissait le Spark coincé sans aucune commande
    possible (SPK-36). Ce n'est pas une raison de rétablir l'héritage — cela
    ramènerait la confusion que le §33.3 interdit —, c'en est une de nommer
    l'absence partout où elle peut se produire.
    """


class IncusError(RuntimeError):
    """Incus est injoignable, ou a refuse la requete."""


def _raison(erreur: httpx.HTTPError) -> str:
    """Ce qu'Incus a DIT, plutôt que ce que `httpx` en pense (§5.3).

    @spec docs/BACKLOG.md#SPK-90 · docs/DAT.md §5.3

    Signalé le 2026-09-02 : supprimer un Spark rendait « Client error '400 Bad
    Request' … For more information check https://developer.mozilla.org/… »,
    quand le corps de la réponse portait `{"error":"Instance is running"}`.

    Le corps d'Incus fait autorité sur la CAUSE ; le statut HTTP ne dit que la
    catégorie. Renvoyer l'exception donnait à l'exploitant un lien vers MDN là
    où le serveur avait écrit la raison en trois mots.

    Rend le texte de l'exception quand le corps ne porte rien d'exploitable : ne
    pas savoir n'autorise pas à inventer une cause.
    """
    reponse = getattr(erreur, "response", None)
    if reponse is not None:
        try:
            corps = reponse.json()
        except (ValueError, TypeError):
            corps = None
        if isinstance(corps, dict) and corps.get("error"):
            return str(corps["error"])
    return str(erreur)


class _SourceIterable(io.RawIOBase):
    """Un itérateur d'octets vu comme un fichier brut."""

    def __init__(self, morceaux: Iterator[bytes]) -> None:
        self._morceaux = morceaux
        self._reste = b""

    def readable(self) -> bool:
        return True

    def readinto(self, tampon) -> int:
        while not self._reste:
            try:
                self._reste = next(self._morceaux)
            except StopIteration:
                return 0
        n = min(len(tampon), len(self._reste))
        tampon[:n] = self._reste[:n]
        self._reste = self._reste[n:]
        return n


def lecteur_complet(morceaux: Iterator[bytes]) -> BinaryIO:
    """Un flux dont `read(n)` rend TOUJOURS `n` octets, sauf à la fin.

    Une réponse HTTP arrive par morceaux de tailles quelconques. Le chiffrement par segments (§67.4) lit des segments
    de 1 Mio : si un `read` en rendait moins sans que le flux soit fini, les segments auraient des tailles différentes et
    le drapeau « dernier segment » tomberait au mauvais endroit — l'archive serait indéchiffrable, ou pire, lisible
    tronquée. Un `BufferedReader` boucle jusqu'à `n` ou la fin du flux.
    """
    return io.BufferedReader(_SourceIterable(iter(morceaux)), buffer_size=1024 * 1024)  # type: ignore[return-value]


#: Octets lus à la fois dans un flux d'export ou d'import.
BLOC_FLUX = 1024 * 1024


class IncusClient(Protocol):
    """Contrat minimal attendu par l'inventaire.

    Le declarer permet au pilote factice de tenir la meme promesse que le vrai,
    et aux tests d'eprouver la traduction sans hote Incus.
    """

    def resources(self) -> dict[str, Any]: ...

    def storage_pool_resources(self, pool: str) -> dict[str, Any]: ...

    def server_info(self) -> dict[str, Any]: ...

    def instances(self) -> list[dict[str, Any]]: ...

    def create_instance(self, payload: dict[str, Any]) -> None: ...

    def set_instance_state(self, name: str, action: str) -> None: ...

    def delete_instance(self, name: str) -> None: ...

    def update_instance_config(self, name: str, config: dict[str, str]) -> None: ...

    # SPK-166 · §67.11 : RETIRER des clés de configuration (un `PATCH` ne sait que poser).
    def unset_instance_config(self, name: str, keys: list[str]) -> None: ...

    def update_device_config(self, name: str, device: str, keys: dict[str, str]) -> None: ...

    def remove_device(self, name: str, device: str) -> None: ...

    def unset_device_keys(self, name: str, device: str, keys: list[str]) -> None: ...

    def create_network(self, name: str, config: dict[str, str]) -> None: ...

    def delete_network(self, name: str) -> None: ...

    def put_network_acl(self, name: str, body: dict[str, Any]) -> None: ...

    def delete_network_acl(self, name: str) -> None: ...

    def set_publication_devices(
        self, name: str, devices: dict[str, dict[str, str]]) -> None: ...

    def update_root_size(self, name: str, size: str) -> None: ...

    def push_file(self, name: str, path: str, content: str, mode: str = "0600") -> None: ...

    def pull_file(self, name: str, path: str) -> str | None: ...

    def exec_command(self, name: str, command: list[str]) -> None: ...

    def exec_capture(
        self, name: str, command: list[str]) -> tuple[int, str, str]: ...

    def create_snapshot(self, name: str, snapshot: str) -> None: ...

    def restore_snapshot(self, name: str, snapshot: str, force: bool = False) -> None: ...

    def delete_snapshot(self, name: str, snapshot: str) -> None: ...

    def snapshots(self, name: str) -> list[dict[str, Any]]: ...

    def instance_state(self, name: str) -> dict[str, Any]: ...

    # SPK-162 · §67.2, §67.7 : l'export complet d'une instance, LU en flux ; et son import sous un nom donné.
    def export_instance(self, name: str) -> "contextlib.AbstractContextManager[BinaryIO]": ...

    def import_instance(self, name: str, source: BinaryIO) -> None: ...


@dataclass
class UnixSocketIncus:
    """Client reel, parlant HTTP sur la socket Unix d'Incus."""

    socket_path: str
    timeout: float = 10.0
    #: Un transport injectable : les preuves y mettent un hôte simulé (SPK-162). En production : la socket Unix.
    transport: Any = None

    def _transport(self):
        return self.transport if self.transport is not None else httpx.HTTPTransport(uds=self.socket_path)

    def _get(self, path: str) -> dict[str, Any]:
        transport = self._transport()
        try:
            with httpx.Client(transport=transport, timeout=self.timeout) as client:
                response = client.get(f"http://incus{path}")
                response.raise_for_status()
                body = response.json()
        except httpx.HTTPStatusError as error:
            # §12.1.2 : le 404 se lit PAREIL sur les trois transports. Il ne le
            # faisait pas — `_request` distinguait l'absence, `_get` la noyait —
            # de sorte que « la cellule a disparu » était dicible pour un geste
            # et indicible pour une lecture, sans qu'aucun appelant puisse
            # savoir lequel il tenait.
            if error.response.status_code == 404:
                raise InstanceAbsente(f"Incus ne connaît pas {path}.") from error
            raise IncusError(
                f"Incus a refusé {path} : {_raison(error)}"
            ) from error
        except httpx.HTTPError as error:
            raise IncusError(
                f"Incus injoignable sur {self.socket_path} ({path}) : {error}"
            ) from error

        if body.get("error_code") == 404:
            raise InstanceAbsente(f"Incus ne connaît pas {path}.")
        if body.get("error_code"):
            raise IncusError(f"Incus a refuse {path} : {body.get('error')}")
        metadata = body.get("metadata")
        if metadata is None:
            raise IncusError(f"Reponse d'Incus sans metadata pour {path}.")
        return metadata

    def _request(self, method: str, path: str, body: dict[str, Any] | None) -> dict[str, Any]:
        """Envoie une commande et ATTEND son aboutissement.

        Incus rend une operation asynchrone : sans l'attendre, on conclurait au
        succes avant que quoi que ce soit ne soit fait, et le registre
        divergerait de la machine.
        """
        transport = self._transport()
        try:
            with httpx.Client(transport=transport, timeout=120.0) as client:
                response = client.request(method, f"http://incus{path}", json=body)
                response.raise_for_status()
                envelope = response.json()
        except httpx.HTTPStatusError as error:
            # §14.5 : un 404 est une absence RAPPORTÉE, pas une panne. C'est la
            # seule réponse d'Incus qui autorise à conclure que la chose n'est
            # pas là ; toutes les autres disent qu'on n'a pas pu savoir.
            if error.response.status_code == 404:
                raise InstanceAbsente(
                    f"Incus ne connaît pas {path}.") from error
            raise IncusError(
                f"Incus a refusé {method} {path} : {_raison(error)}") from error
        except httpx.HTTPError as error:
            raise IncusError(f"Incus a refusé {method} {path} : {error}") from error

        if envelope.get("error_code") == 404:
            raise InstanceAbsente(f"Incus ne connaît pas {path}.")
        if envelope.get("error_code"):
            raise IncusError(f"Incus a refuse {method} {path} : {envelope.get('error')}")

        if envelope.get("type") == "async":
            operation = envelope.get("operation", "")
            with httpx.Client(transport=transport, timeout=180.0) as client:
                attente = client.get(f"http://incus{operation}/wait")
                attente.raise_for_status()
                resultat = attente.json().get("metadata") or {}
            if resultat.get("status_code", 200) >= 400 or resultat.get("err"):
                raise IncusError(
                    f"Operation Incus en echec ({method} {path}) : "
                    f"{resultat.get('err') or resultat.get('status')}"
                )
            return resultat
        return envelope.get("metadata") or {}

    def resources(self) -> dict[str, Any]:
        return self._get("/1.0/resources")

    def storage_pool_resources(self, pool: str) -> dict[str, Any]:
        return self._get(f"/1.0/storage-pools/{pool}/resources")

    def server_info(self) -> dict[str, Any]:
        return self._get("/1.0")

    def instances(self) -> list[dict[str, Any]]:
        return self._get("/1.0/instances?recursion=1")

    def create_instance(self, payload: dict[str, Any]) -> None:
        self._request("POST", "/1.0/instances", payload)

    def set_instance_state(self, name: str, action: str) -> None:
        self._request(
            "PUT", f"/1.0/instances/{name}/state",
            {"action": action, "timeout": 60, "force": action == "stop"},
        )

    def delete_instance(self, name: str) -> None:
        """Arrête la cellule, puis la détruit (docs/DAT.md §5.4).

        @spec docs/BACKLOG.md#SPK-90 · docs/DAT.md §5.4

        Incus REFUSE `DELETE` sur une instance en marche — « Instance is
        running », mesuré le 2026-09-02. Sans cet arrêt, supprimer un Spark
        démarré échouait donc toujours, ce qui est le cas ordinaire et non un cas
        limite.

        L'arrêt est FORCÉ : une cellule qui refuse de s'arrêter proprement ne
        doit pas bloquer une suppression que l'exploitant a déjà confirmée. On
        détruit la cellule ; l'arrêter n'ajoute aucune perte.

        Une cellule DÉJÀ arrêtée ne fait pas échouer la suppression : l'arrêt est
        un moyen, pas une condition. Incus refuse alors l'arrêt, et ce refus-là
        n'a pas à remonter.
        """
        try:
            self.set_instance_state(name, "stop")
        except InstanceAbsente:
            # §14.5 : l'instance n'est plus là. La suppression a donc abouti, et
            # l'appelant le lira au `DELETE` qui suit.
            raise
        except IncusError:
            # Déjà arrêtée, ou un arrêt qu'Incus n'a pas voulu : on ne renonce
            # pas pour autant. Si la cellule tourne encore, le `DELETE` le dira
            # avec les mots d'Incus (§5.3) — bien mieux que ce refus-ci.
            pass
        self._request("DELETE", f"/1.0/instances/{name}", None)

    def update_instance_config(self, name: str, config: dict[str, str]) -> None:
        """Fusionne des cles de configuration, sans toucher au reste.

        PATCH et non PUT : un PUT remplacerait la configuration entiere et
        effacerait tout ce qu'on ne renvoie pas.
        """
        self._request("PATCH", f"/1.0/instances/{name}", {"config": config})

    def unset_instance_config(self, name: str, keys: list[str]) -> None:
        """RETIRE des clés de configuration — `incus config unset` : lecture, retrait, écriture de la partie MODIFIABLE de l'instance.

        @spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11

        Un `PATCH` ne sait que poser : une valeur vide n'est pas un retrait, et l'API ne documente pas qu'elle le devienne. La commande
        d'Incus relit l'instance, retire la clé, puis renvoie en `PUT` ce qu'Incus nomme la partie modifiable (architecture, configuration,
        périphériques, profils, éphémère, avec état, description) — ni le statut, ni les dates, ni la configuration étendue. On fait pareil.
        **La forme de ces requêtes est prouvée contre un transport simulé ; qu'un vrai Incus accepte de retirer `volatile.eth0.hwaddr` d'une
        instance importée est à jouer sur la Forge de test (`make forge-vm`), et reste annoncé comme tel.**
        Rien n'est écrit quand aucune des clés n'est présente.
        """
        instance = self._get(f"/1.0/instances/{name}")
        config = dict(instance.get("config") or {})
        presentes = [k for k in keys if k in config]
        if not presentes:
            return
        for k in presentes:
            del config[k]
        modifiable = {k: instance[k] for k in ("architecture", "devices", "ephemeral", "profiles", "stateful", "description") if k in instance}
        self._request("PUT", f"/1.0/instances/{name}", {**modifiable, "config": config})

    def update_device_config(self, name: str, device: str, keys: dict[str, str]) -> None:
        """Fusionne des clés dans UN device de l'instance, à chaud.

        @spec docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.2, §57.3

        Lecture-modification-écriture, comme `set_publication_devices` : PATCH
        remplacerait le device entier au lieu d'y fusionner des clés. MESURÉ le
        2026-09-17 : `security.port_isolation` et `security.ipv4_filtering`
        s'appliquent sur une instance en marche, sans redémarrage.
        """
        actuelle = self._get(f"/1.0/instances/{name}")
        metadata = actuelle.get("metadata") or actuelle
        devices = dict(metadata.get("devices") or {})
        devices[device] = {**(devices.get(device) or {}), **keys}
        metadata = dict(metadata)
        metadata["devices"] = devices
        self._request("PUT", f"/1.0/instances/{name}", metadata)

    def unset_device_keys(self, name: str, device: str, keys: list[str]) -> None:
        """Retire des clés d'UN device, les autres restent (SPK-193, §78.6).

        Lecture-modification-écriture, comme `update_device_config` : le corps
        reposé porte le device sans ces clés. Une clé déjà absente vaut retrait
        acquis.
        """
        actuelle = self._get(f"/1.0/instances/{name}")
        metadata = dict(actuelle.get("metadata") or actuelle)
        devices = dict(metadata.get("devices") or {})
        reste = {k: v for k, v in (devices.get(device) or {}).items() if k not in keys}
        if reste == (devices.get(device) or {}):
            return
        devices[device] = reste
        metadata["devices"] = devices
        self._request("PUT", f"/1.0/instances/{name}", metadata)

    def remove_device(self, name: str, device: str) -> None:
        """Retire UN device de l'instance, à chaud (SPK-110, §58.4).

        Lecture-modification-écriture : `PATCH` fusionne et ne sait pas
        retirer (§39.4). Un device déjà absent vaut retrait acquis.
        """
        actuelle = self._get(f"/1.0/instances/{name}")
        metadata = actuelle.get("metadata") or actuelle
        devices = dict(metadata.get("devices") or {})
        if device not in devices:
            return
        del devices[device]
        metadata = dict(metadata)
        metadata["devices"] = devices
        self._request("PUT", f"/1.0/instances/{name}", metadata)

    def create_network(self, name: str, config: dict[str, str]) -> None:
        """Crée un réseau géré de type bridge (SPK-110, §58.3)."""
        self._request("POST", "/1.0/networks", {"name": name, "type": "bridge", "config": config})

    def delete_network(self, name: str) -> None:
        self._request("DELETE", f"/1.0/networks/{name}", None)

    def put_network_acl(self, name: str, body: dict[str, Any]) -> None:
        """Pose une ACL réseau EN ENTIER : la crée si elle manque, la remplace sinon.

        @spec docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.6 (régénérée, jamais
              rapiécée ; MESURÉ le 2026-12-01 : un `PUT` de l'ACL entière
              remplace ses règles)

        `body` porte `description`, `egress` et `ingress`. Une ACL absente rend
        404 au `PUT` : on la crée alors, avec le même corps.
        """
        try:
            self._request("PUT", f"/1.0/network-acls/{name}", body)
        except InstanceAbsente:
            self._request("POST", "/1.0/network-acls", {"name": name, **body})

    def delete_network_acl(self, name: str) -> None:
        """Retire une ACL. Absente : `InstanceAbsente`, comme toute absence (§12.1.2)."""
        self._request("DELETE", f"/1.0/network-acls/{name}", None)

    def set_publication_devices(
        self, name: str, devices: dict[str, dict[str, str]]) -> None:
        """Remplace TOUS les devices de publication de l'instance.

        @spec docs/BACKLOG.md#SPK-49 · docs/DAT.md §39.4

        Lecture-modification-écriture, et non `PATCH` : `PATCH` fusionne et ne
        sait donc pas RETIRER un device. Un retrait rapiécé laisserait un port
        ouvert vers un service qui n'est plus là (§39.2).

        Seuls les devices « pub-* » — et « lnk-* », les liens privés de SPK-111
        (§59.3), même famille, même carte — sont touchés : la carte, l'interface
        réseau, les NIC des réseaux privés et le disque racine de l'instance
        sont relus puis réécrits tels quels. Les remplacer serait détruire
        l'instance par mégarde.
        """
        actuelle = self._get(f"/1.0/instances/{name}")
        metadata = actuelle.get("metadata") or actuelle
        conservees = {
            nom: valeurs
            for nom, valeurs in (metadata.get("devices") or {}).items()
            if not nom.startswith(("pub-", "lnk-"))
        }
        metadata = dict(metadata)
        metadata["devices"] = {**conservees, **devices}
        self._request("PUT", f"/1.0/instances/{name}", metadata)

    def update_root_size(self, name: str, size: str) -> None:
        """Pose la taille du disque racine (SPK-57, docs/DAT.md §49.2).

        MESURÉ sur la Forge de validation le 2026-08-21 : la taille du disque ne
        vit PAS dans la configuration de l'instance mais dans son **device**
        `root`. Poser la seule configuration laissait donc le registre à 12 Gio
        et Incus à 10 — exactement le pire des cas que la Definition of Done de
        SPK-57 nomme, et la route répondait pourtant `applied: true`.

        Le device est RELU puis réécrit complet : envoyer la seule clé `size`
        ferait perdre `type`, `path` et `pool` sur les pilotes qui remplacent le
        device au lieu de le fusionner.
        """
        actuelle = self._get(f"/1.0/instances/{name}")
        metadata = actuelle.get("metadata") or actuelle
        racine = dict((metadata.get("devices") or {}).get("root") or {})
        if not racine:
            raise IncusError(
                f"L'instance « {name} » n'a pas de device « root » : "
                "la taille de son disque ne peut pas être posée.")
        racine["size"] = size
        self._request("PATCH", f"/1.0/instances/{name}", {"devices": {"root": racine}})

    def push_file(self, name: str, path: str, content: str, mode: str = "0600") -> None:
        """Écrit un fichier dans l'instance, en créant son répertoire parent."""
        parent = path.rsplit("/", 1)[0]
        if parent:
            self._raw_push(name, parent, b"", "0700", "directory")
        self._raw_push(name, path, content.encode("utf-8"), mode, "file")

    def pull_file(self, name: str, path: str) -> str | None:
        """Lit un fichier DANS l'instance, ou `None` s'il n'y est pas.

        @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.4.2

        Le produit n'avait jamais eu besoin de lire : tout ce qu'il pose, il le
        régénère depuis le registre (§43.2, §44.4). Les notes du §54 sont les
        premières dont la cellule peut être l'auteur, et on ne réconcilie pas ce
        qu'on ne lit pas.

        **Passe par l'API de fichiers et non par `exec`**, et ce n'est pas un
        détail : `exec` exige une cellule EN MARCHE, alors que la préparation
        d'un déploiement se fait justement sur un Spark arrêté (§44.9.4).

        **Un 404 est ambigu** — Incus le rend pour une instance absente comme
        pour un chemin absent — et la différence décide de ce que l'écran
        affiche : « la cellule n'a pas répondu » n'est pas « personne n'a encore
        écrit » (§14.6). On le lève donc en interrogeant l'instance, une fois, et
        seulement dans ce cas : deviner d'après le texte du message serait tenir
        pour stable ce qui n'est pas un contrat.
        """
        transport = httpx.HTTPTransport(uds=self.socket_path)
        try:
            with httpx.Client(transport=transport, timeout=self.timeout) as client:
                reponse = client.get(
                    f"http://incus/1.0/instances/{name}/files",
                    params={"path": path})
                if reponse.status_code == 404:
                    # Lève InstanceAbsente si c'est l'instance qui manque ; sinon
                    # le chemin n'est pas là, ce qui est une réponse.
                    self._get(f"/1.0/instances/{name}")
                    return None
                reponse.raise_for_status()
                return reponse.content.decode("utf-8", errors="replace")
        except httpx.HTTPStatusError as error:
            raise IncusError(
                f"Lecture de {path} dans « {name} » refusée : {_raison(error)}"
            ) from error
        except httpx.HTTPError as error:
            raise IncusError(
                f"Lecture de {path} dans « {name} » refusée : {error}"
            ) from error

    def _raw_push(self, name: str, path: str, body: bytes, mode: str, kind: str) -> None:
        transport = httpx.HTTPTransport(uds=self.socket_path)
        entetes = {
            "X-Incus-uid": "0", "X-Incus-gid": "0",
            "X-Incus-mode": mode, "X-Incus-type": kind,
        }
        try:
            with httpx.Client(transport=transport, timeout=self.timeout) as client:
                reponse = client.post(
                    f"http://incus/1.0/instances/{name}/files",
                    params={"path": path}, content=body, headers=entetes,
                )
                if kind == "directory" and reponse.status_code in (400, 409, 500):
                    return  # le repertoire existe deja : ce n'est pas une erreur
                reponse.raise_for_status()
        except httpx.HTTPStatusError as error:
            # §12.1.2 : troisième transport, même règle. Sans elle, poser une clé
            # dans une cellule disparue se lisait comme un refus d'écriture.
            if error.response.status_code == 404:
                raise InstanceAbsente(
                    f"Incus ne connaît pas l'instance « {name} ».") from error
            raise IncusError(
                f"Écriture de {path} dans « {name} » refusée : {_raison(error)}"
            ) from error
        except httpx.HTTPError as error:
            raise IncusError(
                f"Écriture de {path} dans « {name} » refusée : {error}"
            ) from error

    def exec_command(self, name: str, command: list[str]) -> None:
        self._request(
            "POST", f"/1.0/instances/{name}/exec",
            {"command": command, "wait-for-websocket": False,
             "interactive": False, "record-output": False},
        )

    def exec_capture(self, name: str, command: list[str]) -> tuple[int, str, str]:
        """Exécute et REND le code de sortie et les deux flux (docs/DAT.md §42.5).

        @spec docs/BACKLOG.md#SPK-54 · docs/DAT.md §42.5, §42.6

        `exec_command` ci-dessus poste la commande et n'en rend rien : cela suffit
        pour ordonner un geste, pas pour DÉTECTER, qui est le principe du §42.1.

        Le point qui décide : **un code de sortie non nul n'est pas une erreur du
        pilote**. `command -v sshd` qui rend 1 est une réponse — « absent » —, pas
        une panne. Seule une opération qu'Incus refuse lève. Confondre les deux
        ferait échouer l'amorçage sur ce qu'il est précisément venu constater.
        """
        resultat = self._request(
            "POST", f"/1.0/instances/{name}/exec",
            {"command": command, "wait-for-websocket": False,
             "interactive": False, "record-output": True},
        )
        interne = resultat.get("metadata") or {}
        sorties = interne.get("output") or {}
        return (
            int(interne.get("return", 0)),
            self._lire_sortie(sorties.get("1")),
            self._lire_sortie(sorties.get("2")),
        )

    def _lire_sortie(self, chemin: str | None) -> str:
        """Récupère un flux enregistré par une exécution.

        Ces fichiers ne sont PAS du JSON : `_get` les rejetterait. Une sortie
        illisible rend la chaîne vide plutôt que de lever — la détection saura
        conclure « absent » d'une réponse muette, alors qu'une exception ferait
        échouer le relevé entier pour un flux d'erreur qu'on ne lisait que par
        acquit de conscience.
        """
        if not chemin:
            return ""
        transport = httpx.HTTPTransport(uds=self.socket_path)
        try:
            with httpx.Client(transport=transport, timeout=self.timeout) as client:
                reponse = client.get(f"http://incus{chemin}")
                reponse.raise_for_status()
                return reponse.text
        except httpx.HTTPError:
            return ""

    def create_snapshot(self, name: str, snapshot: str) -> None:
        # `stateful` reste faux : la capture memoire echoue sur cet hote, CRIU
        # etant construit sans le support de nftables (docs/DAT.md §19.3).
        self._request(
            "POST", f"/1.0/instances/{name}/snapshots",
            {"name": snapshot, "stateful": False},
        )

    def _volume_racine(self, name: str) -> tuple[str, str]:
        """Le pool et le type du volume racine d'une instance, RELUS d'Incus — jamais devinés (SPK-168).

        Le type est `container` ou `virtual-machine` ; le pool est celui du périphérique `root`, tel que l'instance l'expose (profils compris).
        """
        instance = self._get(f"/1.0/instances/{name}")
        racine = (instance.get("expanded_devices") or {}).get("root") or (instance.get("devices") or {}).get("root") or {}
        pool = racine.get("pool")
        if not pool:
            raise IncusError(f"L'instance « {name} » n'a pas de pool racine lisible : l'option de son volume ne peut pas être posée.")
        return pool, ("virtual-machine" if instance.get("type") == "virtual-machine" else "container")

    def _option_du_volume(self, name: str, option: str, valeur: str | None) -> None:
        """Pose (`valeur`) ou RETIRE (`None`) une option du volume racine : `incus storage volume set` / `unset`, par l'API.

        Lecture-modification-écriture, comme la commande : un `PATCH` ne sait pas RETIRER une clé, et poser `false` n'est pas retirer.
        Les autres options du volume sont conservées telles quelles.
        """
        pool, type_volume = self._volume_racine(name)
        chemin = f"/1.0/storage-pools/{pool}/volumes/{type_volume}/{name}"
        volume = self._get(chemin)
        config = dict(volume.get("config") or {})
        if valeur is None:
            config.pop(option, None)
        else:
            config[option] = valeur
        self._request("PUT", chemin, {"config": config, "description": volume.get("description", "")})

    def restore_snapshot(self, name: str, snapshot: str, force: bool = False) -> None:
        """Restaure. `force` autorise la destruction des instantanés plus récents.

        @spec docs/BACKLOG.md#SPK-168 · docs/DAT.md §19.1, §26.5, §67.11

        ZFS rembobine le jeu de données : Incus refuse tant que `zfs.remove_snapshots` n'est pas posé. Ce refus est le défaut voulu (§19.1) ;
        on ne lève la garde que le temps de l'opération, et on la RETIRE ensuite — sur le VOLUME de stockage, pas sur le périphérique `root`
        : Incus 7.6 rejette ce dernier (`Invalid device option "zfs.remove_snapshots"`, mesuré par SPK-160), c'était l'appel de `sparkd`.
        Si la garde ne peut pas être reposée alors que la restauration a eu lieu, c'est DIT : une option restée posée ferait perdre des
        instantanés à la prochaine restauration, sans que personne l'ait accepté.
        """
        if not force:
            self._request("PUT", f"/1.0/instances/{name}", {"restore": snapshot})
            return
        # Aucun marqueur « restauration en cours » sur l'instance : celui d'avant (`volatile.spark.restoring`) n'était lu par personne, et Incus 7.6 le REFUSE —
        # `Unknown configuration key` (mesuré sur la VM du banc, 2026-11-29) : la restauration avec perte échouait à sa première instruction, avant même la garde.
        self._option_du_volume(name, "zfs.remove_snapshots", "true")
        erreur: Exception | None = None
        try:
            self._request("PUT", f"/1.0/instances/{name}", {"restore": snapshot})
        except Exception as e:  # noqa: BLE001 — l'erreur d'origine est celle qu'on rend, après avoir reposé la garde
            erreur = e
            raise
        finally:
            try:
                self._option_du_volume(name, "zfs.remove_snapshots", None)
            except IncusError as reste:
                if erreur is None:
                    raise IncusError(f"La restauration de « {name} » a eu lieu, mais la garde n'a pas pu être reposée : l'option "
                                     f"`zfs.remove_snapshots` reste posée sur son volume et doit être retirée à la main ({reste}).") from reste

    def delete_snapshot(self, name: str, snapshot: str) -> None:
        self._request("DELETE", f"/1.0/instances/{name}/snapshots/{snapshot}", None)

    def snapshots(self, name: str) -> list[dict[str, Any]]:
        return self._get(f"/1.0/instances/{name}/snapshots?recursion=1")

    def instance_state(self, name: str) -> dict[str, Any]:
        return self._get(f"/1.0/instances/{name}/state")

    # --- SPK-162 · l'export et l'import d'une instance (docs/DAT.md §67.2, §67.7) -------------------------------

    @contextmanager
    def export_instance(self, name: str) -> Iterator[BinaryIO]:
        """L'export OPTIMISÉ de l'instance, lu en flux. Incus écrit d'abord l'archive côté serveur, puis la sert.

        **Mesuré sur Incus 7.6.0 (SPK-160, DAT §67.7)** : l'export est écrit sous `/var/lib/incus/backups/` — sur la racine —
        avant d'être servi, et sa taille est celle du flux complet de l'état le plus ancien ; `sparkd` le lit et l'envoie
        sans le poser sur son propre disque. La sauvegarde d'Incus est RETIRÉE à la sortie, que la lecture ait abouti ou
        non : un export abandonné ne laisse pas un fichier de plusieurs Gio sur la racine.

        `compression_algorithm: none` : mesuré sur des données incompressibles, `zstd` gagne 2,6 % et coûte 48 % de durée
        en plus ; non mesuré sur des données réelles. **Ce client n'a pas été éprouvé contre un vrai Incus par cette
        livraison** : la forme des requêtes l'est (transport simulé), le comportement non — c'est `make forge-vm`.
        """
        sauvegarde = f"spark-export-{hashlib.sha256(str(time.time_ns()).encode()).hexdigest()[:8]}"
        base = f"/1.0/instances/{name}/backups"
        self._request("POST", base, {"name": sauvegarde, "instance_only": False, "optimized_storage": True,
                                     "compression_algorithm": "none"})
        client = httpx.Client(transport=self._transport(), timeout=httpx.Timeout(self.timeout, read=600.0))
        try:
            with client.stream("GET", f"http://incus{base}/{sauvegarde}/export") as reponse:
                if reponse.status_code == 404:
                    raise InstanceAbsente(f"Incus ne connaît pas {base}/{sauvegarde}/export.")
                if reponse.status_code >= 400:
                    raise IncusError(f"Incus a refusé l'export de « {name} » : HTTP {reponse.status_code}")
                yield lecteur_complet(reponse.iter_raw(BLOC_FLUX))
        except httpx.HTTPError as erreur:
            raise IncusError(f"L'export de « {name} » a été interrompu : {erreur}") from erreur
        finally:
            client.close()
            try:
                self._request("DELETE", f"{base}/{sauvegarde}", None)
            except (IncusError, InstanceAbsente):
                pass   # le nettoyage est au mieux : Incus expire lui-même ses sauvegardes

    def import_instance(self, name: str, source: BinaryIO) -> None:
        """Importe un export sous `name`, et ATTEND l'aboutissement. Le flux est envoyé tel quel, sans fichier intermédiaire."""

        def morceaux() -> Iterator[bytes]:
            while (bloc := source.read(BLOC_FLUX)):
                yield bloc

        transport = self._transport()
        try:
            with httpx.Client(transport=transport, timeout=httpx.Timeout(self.timeout, read=600.0, write=600.0)) as client:
                reponse = client.post("http://incus/1.0/instances", content=morceaux(),
                                      headers={"Content-Type": "application/octet-stream", "X-Incus-name": name})
                reponse.raise_for_status()
                enveloppe = reponse.json()
                if enveloppe.get("error_code"):
                    raise IncusError(f"Incus a refusé l'import de « {name} » : {enveloppe.get('error')}")
                operation = enveloppe.get("operation", "")
                if enveloppe.get("type") == "async" and operation:
                    attente = client.get(f"http://incus{operation}/wait", timeout=httpx.Timeout(self.timeout, read=1800.0))
                    attente.raise_for_status()
                    resultat = attente.json().get("metadata") or {}
                    if resultat.get("status_code", 200) >= 400 or resultat.get("err"):
                        raise IncusError(f"L'import de « {name} » a échoué : {resultat.get('err') or resultat.get('status')}")
        except httpx.HTTPError as erreur:
            raise IncusError(f"L'import de « {name} » a été refusé : {_raison(erreur) if isinstance(erreur, httpx.HTTPStatusError) else erreur}") from erreur


#: SPK-76 · §42.9 : ce que le doublon répond à `/etc/os-release`, par image du
#: catalogue (§33).
#: SPK-85 · §44.9.2 : `arch` accompagne la distribution. Le doublon rend celle du
#: poste qui l'exécute — une valeur inventée ferait éprouver le dossier contre
#: une architecture que rien ne porte.
#:
#: SPK-98 · §42.11 — **ces valeurs sont RELEVÉES, pas inventées.** Chacune vient
#: de la sonde jouée sur la Forge de test le 2026-09-08, cellule par cellule, sur
#: les 24 familles que publie le dépôt amont. C'est ce qui rend la campagne
#: locale capable de prouver ce que la Forge a montré : un doublon qui rendrait
#: des `os-release` plausibles mais faux ferait passer des preuves vertes sur un
#: comportement que la vraie machine refuse — ce qui est arrivé plus d'une fois
#: dans ce dépôt.
#:
#: Les trois cas qui portent l'unité, et qu'il faut pouvoir monter en local :
#: Alpine (servie, sans Docker), Kali (famille `apt` dont la suite n'existe pas
#: chez Docker), Busybox (aucune famille).
_OS_PAR_ALIAS = {
    "debian/13": {"os_id": "debian", "os_suite": "trixie", "os_like": "",
                  "arch": platform.machine()},
    "debian/12": {"os_id": "debian", "os_suite": "bookworm", "os_like": "",
                  "arch": platform.machine()},
    "ubuntu/24.04": {"os_id": "ubuntu", "os_suite": "noble", "os_like": "debian",
                     "arch": platform.machine()},
    "ubuntu/26.04": {"os_id": "ubuntu", "os_suite": "resolute",
                     "os_like": "debian", "arch": platform.machine()},
    "alpine/3.21": {"os_id": "alpine", "os_suite": "", "os_like": "",
                    "arch": platform.machine()},
    "alpine/3.22": {"os_id": "alpine", "os_suite": "", "os_like": "",
                    "arch": platform.machine()},
    # Famille `dnf`. `ID_LIKE` est celui que la cellule déclare vraiment, dans
    # son ordre à elle : c'est ce qui rend la préférence de la table éprouvable.
    "almalinux/9": {"os_id": "almalinux", "os_suite": "",
                    "os_like": "rhel centos fedora", "arch": platform.machine()},
    "rockylinux/9": {"os_id": "rocky", "os_suite": "",
                     "os_like": "rhel centos fedora", "arch": platform.machine()},
    "centos/9-Stream": {"os_id": "centos", "os_suite": "",
                        "os_like": "rhel fedora", "arch": platform.machine()},
    "fedora/43": {"os_id": "fedora", "os_suite": "", "os_like": "",
                  "arch": platform.machine()},
    # Oracle et Amazon Linux se déclarent `fedora` en étant des RHEL : ce sont
    # elles qui justifient la distinction `ID` / `ID_LIKE` du §42.11.
    "oracle/9": {"os_id": "ol", "os_suite": "", "os_like": "fedora",
                 "arch": platform.machine()},
    "amazonlinux/2023": {"os_id": "amzn", "os_suite": "", "os_like": "fedora",
                         "arch": platform.machine()},
    "opensuse/tumbleweed": {"os_id": "opensuse-tumbleweed", "os_suite": "",
                            "os_like": "opensuse suse",
                            "arch": platform.machine()},
    "archlinux/current": {"os_id": "arch", "os_suite": "", "os_like": "",
                          "arch": platform.machine()},
    # Les dérivées `apt`. Mint publie `UBUNTU_CODENAME`, Kali et Devuan ne
    # publient rien — c'est exactement ce que le §42.9.2 bis distingue.
    "mint/wilma": {"os_id": "linuxmint", "os_suite": "wilma",
                   "os_like": "ubuntu debian", "os_suite_amont": "noble",
                   "arch": platform.machine()},
    "kali/current": {"os_id": "kali", "os_suite": "kali-rolling",
                     "os_like": "debian", "arch": platform.machine()},
    "devuan/daedalus": {"os_id": "devuan", "os_suite": "daedalus",
                        "os_like": "debian", "arch": platform.machine()},
    # Aucune famille : pas d'`/etc/os-release` du tout.
    "busybox/1.38.0": {"os_id": "", "os_suite": "", "os_like": "",
                       "arch": platform.machine()},
}

#: Une image inconnue du doublon est traitée comme la Debian 13 par défaut du
#: catalogue : le doublon ne doit pas rendre inamorçable ce que la Forge amorce.
_OS_DEFAUT = _OS_PAR_ALIAS["debian/13"]


def _os_de_alias(alias: str) -> dict[str, str]:
    return dict(_OS_PAR_ALIAS.get(alias, _OS_DEFAUT))


def _faux_ed25519(graine: str) -> str:
    """Corps de cle ed25519 STRUCTURELLEMENT valide, pour le doublon (§28.4).

    `sshkeys.parse` verifie le base64 ET que le blob annonce bien son type. Une
    chaine quelconque serait refusee, et les preuves d'identite passeraient a
    cote de l'analyseur qu'elles doivent exercer.
    """
    brut = hashlib.sha256(graine.encode()).digest()
    blob = (len("ssh-ed25519").to_bytes(4, "big") + b"ssh-ed25519"
            + (32).to_bytes(4, "big") + brut)
    return base64.b64encode(blob).decode()


#: SPK-93 · docs/DAT.md §52.10 — le doublon rendait `cpu.usage` CONSTANT, et ses
#: compteurs reseau aussi. Sur un releve isole la divergence est invisible : le
#: §20 rend `null` au premier point. Sur une SERIE elle devient structurante —
#: quatre lignes plates, et ni le re-echantillonnage du §52.6, ni la distinction
#: burst du SPK-DS-02, ni la mise a l'echelle d'un axe ne sont eprouvables.
#:
#: Un compteur qui n'avance pas n'est pas un compteur : le §12.1.3 impose au
#: doublon la meme FORME de reponse que le vrai pour la meme condition.
#:
#: Le profil est DETERMINISTE : aucun tirage aleatoire, une fonction pure de
#: (nom, secondes ecoulees). Meme Spark, meme duree ecoulee, meme serie — sans
#: quoi les captures du §30.1 cesseraient d'etre reproductibles.
#:
#: Il ne mesure RIEN. Il donne a la supervision une FORME a eprouver, jamais une
#: consommation a croire : la borne du §12 est inchangee.
_PROFIL_PERIODE = 900.0
#: Origine du temps du profil : un instant FIXE, et non le demarrage du
#: processus.
#:
#: MESURE le 2026-09-07 : ancree sur le demarrage, l'origine faisait repartir le
#: disque de sa base a chaque lancement. L'historique constitue par le seed et
#: les releves qui le suivaient formaient alors une MARCHE, visible a l'ecran,
#: que rien n'avait produite. Un doublon qui se contredit d'un processus a
#: l'autre n'imite plus rien (§12.1.3).
#:
#: 2026-01-01T00:00:00Z, en secondes depuis l'epoque Unix.
_PROFIL_ORIGINE = 1_767_225_600.0


def _profil(name: str) -> dict[str, float]:
    """Signature stable d'une instance, tiree de son nom. Sans hasard."""
    graine = int(hashlib.sha256(name.encode()).hexdigest()[:12], 16)
    return {
        # Part de CPU moyenne, repartie de facon EXPONENTIELLE : de ~0,0009 a
        # ~0,5 coeur.
        #
        # SIGNALE le 2026-09-08 par le responsable, et c'est un defaut du
        # doublon autant que de l'ecran. Il modelisait huit Sparks tous
        # CHARGES — 0,03 a 0,42 CPU —, quand un parc reel est majoritairement au
        # repos. La cellule presque inactive, celle qui consomme quelques
        # milliemes de CPU, n'etait donc atteignable par AUCUN parcours : c'est
        # elle qui a montre que « 0,00 CPU » s'ecrivait sous une courbe pleine de
        # pics. Un doublon qui ne sait pas etre au repos cache la moitie des
        # ecritures du produit (§12.1.3).
        "cpu": 0.0009 * (1.4 ** (graine % 19)),
        # Amplitude de la respiration, de 0,25 a 0,80 de la moyenne.
        "amplitude": 0.25 + (graine // 41 % 56) / 100.0,
        # Dephasage, pour que deux Sparks ne montent pas ensemble.
        "phase": (graine // 977 % 360) * math.pi / 180.0,
        # Octets par seconde, repartis de meme : de ~60 o/s — soit quelques
        # CENTAINES de bits par seconde, sous le kilobit — a ~600 ko/s. Le bas
        # de la plage est celui qui met le formateur a l'epreuve.
        "rx": 60.0 * (1.35 ** (graine // 13 % 24)),
        "tx": 30.0 * (1.35 ** (graine // 17 % 24)),
        # Memoire de base : de 96 a 608 Mio.
        "memoire": (96 + (graine // 23 % 512)) * 1024.0 ** 2,
        # Part du quota reellement occupee : de 12 a 45 %. Une PART et non une
        # taille absolue — une cellule de 40 Gio n'occupe pas ce qu'occupe une
        # cellule de 5 Gio, et une taille figee rendait le refus du §49.3
        # inatteignable sur les tailles ordinaires (§12.1.3).
        "part_disque": 0.12 + (graine // 29 % 34) / 100.0,
    }


#: Taille rendue quand l'instance ne porte pas de device `root` — le cas des
#: preuves qui creent une cellule nue. Le doublon avoue ce qu'il ne sait pas
#: (§12.1.3) : il garde une valeur plausible plutot que de rendre `None`, ce qui
#: ferait passer une absence de manifeste pour une absence de mesure (§14.6).
_DISQUE_PAR_DEFAUT = 10 * 1024 ** 3


#: Rapport de la seconde harmonique a la premiere. Irrationnel a dessein : une
#: seule periode dessinerait quatre bosses IDENTIQUES par heure, forme qu'aucun
#: systeme reel ne produit et qui n'eprouve ni la mise a l'echelle ni l'oeil.
_HARMONIQUE = 3.7
#: Les deux amplitudes somment a 0,85 x amplitude au pire : le facteur reste
#: strictement positif, donc le compteur reste croissant (§52.10).
_POIDS = (0.60, 0.25)


def _module(secondes: float, profil: dict[str, float]) -> float:
    """Facteur de modulation a l'instant donne. Strictement positif."""
    omega = 2 * math.pi / _PROFIL_PERIODE
    return (1.0
            + _POIDS[0] * profil["amplitude"] * math.sin(omega * secondes + profil["phase"])
            + _POIDS[1] * profil["amplitude"] * math.sin(
                _HARMONIQUE * omega * secondes + 2 * profil["phase"]))


def _integrale(secondes: float, profil: dict[str, float]) -> float:
    """Primitive de la modulation, pour que le COMPTEUR soit l'integrale du taux.

    Un compteur n'est pas un taux echantillonne : c'est son cumul. Poser
    `compteur = taux x t` donnerait un taux constant a la derivee, donc les
    memes lignes plates qu'avant. On integre donc la modulation :

        taux(t)     = c (1 + a sin(w t + p))
        compteur(t) = c (t - (a/w) cos(w t + p))
    """
    omega = 2 * math.pi / _PROFIL_PERIODE
    return (secondes
            - (_POIDS[0] * profil["amplitude"] / omega)
            * math.cos(omega * secondes + profil["phase"])
            - (_POIDS[1] * profil["amplitude"] / (_HARMONIQUE * omega))
            * math.cos(_HARMONIQUE * omega * secondes + 2 * profil["phase"]))


def _taille_racine(instance: dict[str, Any]) -> int | None:
    """La taille vendue, lue dans le device `root` de l'instance (§12.1.3).

    Le vrai Incus la porte la, et le produit l'y pose a la creation comme au
    redimensionnement (`translate.devices`, `update_root_size`). La lire ici
    plutot que de figer une constante est ce qui fait que le doublon rend une
    cellule de 40 Gio quand on a vendu 40 Gio.

    Rend `None` — et non zero — quand rien n'est pose : une cellule creee sans
    manifeste n'est pas une cellule sans disque, et les confondre ferait rendre
    une occupation nulle la ou l'on ne sait simplement pas (§14.6).
    """
    taille = ((instance.get("devices") or {}).get("root") or {}).get("size")
    try:
        valeur = int(str(taille))
    except (TypeError, ValueError):
        return None
    return valeur if valeur > 0 else None


def etat_simule(name: str, secondes: float,
                disque_total: int | None = None) -> dict[str, Any]:
    """Etat plausible d'une cellule apres `secondes` de fonctionnement.

    @spec docs/BACKLOG.md#SPK-93 · docs/DAT.md §52.10, §12.1.3

    Publique et pure : le seed de developpement la rejoue a des instants passes
    pour constituer un historique par le VRAI ecrivain de l'historien, plutot
    que d'inventer des lignes a la main (CLAUDE.md §8).
    """
    profil = _profil(name)
    cumul = _integrale(secondes, profil) - _integrale(0.0, profil)
    # Le disque est une FRACTION du quota vendu, stable par cellule : une grande
    # cellule occupe plus qu'une petite, et jamais plus qu'elle n'a. La marge de
    # 6 % de la derive ci-dessous reste sous le quota parce que la part plafonne
    # a 45 %.
    total = int(disque_total or _DISQUE_PAR_DEFAUT)
    occupation = total * profil["part_disque"]
    return {
        "status": "Running",
        "cpu": {"usage": int(profil["cpu"] * cumul * 1e9)},
        "memory": {
            "usage": int(profil["memoire"] * _module(secondes, profil)),
            "total": 2 * 1024 ** 3,
        },
        "disk": {"root": {
            # SPK-57 · §12.1.3, arbitre le 2026-09-08 : la taille est celle du
            # MANIFESTE, la ou le vrai pilote la porte — le device `root`. Une
            # constante de 10 Gio contredisait le quota que le produit venait de
            # poser, et rendait le refus du §49.3 inatteignable depuis l'ecran :
            # le curseur descend a 1 Gio, et aucune cellule n'occupait autant.
            "total": total,
            # Le disque DERIVE lentement, il ne croit pas sans fin.
            #
            # MESURE le 2026-09-07 : une croissance monotone de quelques kio par
            # seconde, rapportee a une origine fixe vieille de huit mois, portait
            # l'occupation a 93 Gio SOUS UN QUOTA DE 10 Gio. Un doublon qui
            # depasse la limite qu'il est cense respecter ne montre plus rien de
            # ce que le produit refuse (§49.3).
            #
            # Une derive lente est aussi plus juste qu'une croissance pure : un
            # disque reel monte ET descend, les journaux tournent et les images
            # se purgent.
            "usage": int(occupation * (1 + 0.06 * math.sin(
                2 * math.pi * secondes / (6 * _PROFIL_PERIODE)
                + profil["phase"]))),
        }},
        "network": {
            "eth0": {"counters": {
                "bytes_received": int(profil["rx"] * cumul),
                "bytes_sent": int(profil["tx"] * cumul),
            }},
            # docs/DAT.md §20.2 : le vrai releve enumere AUSSI les bridges que
            # Docker cree dans le Spark. Le doublon les rend, sans quoi la regle
            # « seule eth0 compte » ne serait eprouvee contre rien.
            "docker0": {"counters": {
                "bytes_received": int(profil["rx"] * cumul * 12),
                "bytes_sent": int(profil["tx"] * cumul * 12),
            }},
        },
    }


#: SPK-133 : un seul verrou pour toutes les instances du doublon — la pile de
#: développement n'en tient qu'une, mais les preuves en créent plusieurs.
_VERROU_DOUBLON = threading.RLock()


@dataclass
class FakeIncus:
    """Pilote factice, pour les tests et le developpement local.

    Il rend la meme FORME que l'hote reel — structure relevee le 2026-08-18 —
    afin que la traduction eprouvee ici soit celle qui tournera en production.
    Il ne prouve jamais qu'un quota est applique : cela exige un hote reel
    (docs/DAT.md §12).

    `state_path` rend le pilote PERSISTANT, ce qu'exige la pile de developpement
    (docs/DAT.md §28.4). Sans lui, les instances vivent en memoire : un Spark
    seede « en marche » survit au redemarrage de sparkd — le registre est un
    fichier — mais « Arreter » echoue ensuite sur « instance absente ». La pile
    parait fonctionnelle jusqu'au premier geste, ce qui est pire qu'une panne
    franche.

    Les tests n'en passent pas : sans chemin, le comportement est celui d'avant.

    CE QU'IL IMITE FIDÈLEMENT, et que le §12.1.3 lui impose : la même exception
    que le vrai pilote pour la même condition, méthode par méthode ; l'aveu
    plutôt que la réponse inventée quand Incus ne répondrait pas ; la simulation
    d'un pilote injoignable sur CHAQUE méthode, sans quoi la borne du §33.3 y
    serait inéprouvable ; et la relecture de son état à chaque opération,
    puisque le vrai pilote n'a aucun cache.

    CE QU'IL N'IMITE PAS, écrit ici parce qu'une divergence non écrite est un
    piège pour la session suivante (§12.1.3) :

    - **l'application effective d'un quota.** Il enregistre la configuration
      traduite, il ne la fait appliquer par aucun noyau. Une preuve verte ici ne
      dit RIEN de ce qu'une Forge appliquera (§12) ;
    - **les délais et les états intermédiaires.** Une opération d'Incus est
      asynchrone et passe par des états que le doublon saute : il conclut
      immédiatement. Une course entre deux gestes ne s'éprouve donc pas contre
      lui ;
    - **le noyau, AppArmor et le cgroup.** Rien de ce qui relève du confinement
      réel n'a d'équivalent ici.

    Chacune de ces trois limites est de NATURE, pas une dette : la combler
    demanderait un vrai Incus, auquel cas le doublon n'aurait plus de raison
    d'être.
    """

    payload: dict[str, Any] | None = None
    pool_payload: dict[str, Any] | None = None
    created: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: SPK-110 · §58.3 : les réseaux gérés que le produit a créés, persistés à
    #: côté des instances (fichier voisin `.reseaux`), là où le vrai Incus les
    #: garde — sans quoi un réseau créé depuis l'écran disparaîtrait au geste
    #: suivant de la pile de développement.
    networks: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: SPK-193 · §78.6 : les ACL réseau, persistées dans un fichier voisin
    #: `.acl`, comme les réseaux. Le doublon refuse ce que le vrai refuse : une
    #: ACL inconnue nommée par `security.acls`, et le retrait d'une ACL employée.
    acls: dict[str, dict[str, Any]] = field(default_factory=dict)
    state_path: Path | None = None
    #: Panne a injecter, consommee une fois : {operation: message}.
    #: Elle sert a EXECUTER REELLEMENT le chemin d'erreur du produit, pas a
    #: fabriquer sa trace (CLAUDE.md §8, §15). Le seed s'en sert pour qu'un Spark
    #: atteigne l'etat `error` par la meme route que celle qui echouerait en
    #: production.
    fail_next: dict[str, str] = field(default_factory=dict)
    #: SPK-162 · §67.7 : la taille du REMPLISSAGE d'un export simulé, en octets. Le double ne porte pas de vraies données :
    #: il rend un en-tête JSON (l'instance et ses instantanés) suivi d'octets déterministes de cette longueur — de quoi
    #: éprouver un export de plusieurs segments chiffrés et de plusieurs parts S3, sans disque.
    export_octets: int = 0
    #: Panne À MI-FLUX : l'export lève après autant d'octets servis. C'est le chemin « envoi coupé » du §67.3.
    fail_export_after: int | None = None

    def _maybe_fail(self, operation: str) -> None:
        message = self.fail_next.pop(operation, None)
        if message is not None:
            raise IncusError(message)

    def _chemin_reseaux(self) -> Path | None:
        return None if self.state_path is None else self.state_path.with_name(
            self.state_path.name + ".reseaux")

    def _chemin_acl(self) -> Path | None:
        return None if self.state_path is None else self.state_path.with_name(
            self.state_path.name + ".acl")

    def __post_init__(self) -> None:
        if self.state_path is not None and self.state_path.exists():
            self.created = json.loads(self.state_path.read_text(encoding="utf-8"))
        chemin = self._chemin_reseaux()
        if chemin is not None and chemin.exists():
            self.networks = json.loads(chemin.read_text(encoding="utf-8"))
        chemin_acl = self._chemin_acl()
        if chemin_acl is not None and chemin_acl.exists():
            self.acls = json.loads(chemin_acl.read_text(encoding="utf-8"))

    def _recharger(self) -> None:
        """Relit l'état persisté AVANT chaque opération (docs/DAT.md §12.1.3).

        Le vrai pilote n'a AUCUN cache : il interroge Incus à chaque appel. Le
        doublon chargeait le sien une fois pour toutes, si bien qu'une cellule
        disparue hors du produit lui restait invisible tant que le service
        tournait — c'est-à-dire que l'évènement instruit par
        `docs/CONTINGENCE.md` §4 était injouable contre la pile de développement
        sans redémarrer `sparkd`.

        Un état ILLISIBLE ne lève pas : `_persist` écrit de façon atomique, mais
        rien n'interdit qu'un autre processus soit en train d'écrire. On garde
        alors ce qu'on a plutôt que de faire échouer une opération pour une
        course de lecture.
        """
        if self.state_path is None or not self.state_path.exists():
            return
        try:
            self.created = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        chemin = self._chemin_reseaux()
        if chemin is not None and chemin.exists():
            try:
                self.networks = json.loads(chemin.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass
        chemin_acl = self._chemin_acl()
        if chemin_acl is not None and chemin_acl.exists():
            try:
                self.acls = json.loads(chemin_acl.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                pass

    def _vivante(self, name: str) -> dict[str, Any]:
        """L'instance, ou l'absence RAPPORTÉE (docs/DAT.md §12.1.2).

        Un seul endroit pour cette réponse : c'est parce qu'elle était réécrite
        à chaque méthode que six d'entre elles ont divergé du vrai pilote sans
        que rien ne rougisse.
        """
        self._recharger()
        if name not in self.created:
            raise InstanceAbsente(f"Instance « {name} » absente.")
        return self.created[name]

    def _persist(self) -> None:
        if self.state_path is None:
            return
        # SPK-133 · docs/DAT.md §43.5.3 : le veilleur des démarrages écrit
        # pendant que les requêtes écrivent. Tous partageaient `<registre>.tmp` :
        # deux écritures simultanées se volaient ce fichier, et l'une tombait
        # en `FileNotFoundError` — 84 lectures sur 90 en échec, mesuré le
        # 2026-09-23 (rapport d'incohérences). Un verrou sérialise, et chaque
        # écriture a son propre fichier provisoire.
        with _VERROU_DOUBLON:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            # Ecriture atomique : une pile interrompue en plein enregistrement
            # laisserait sinon un fichier tronque, et le demarrage suivant
            # echouerait sur un JSON invalide sans rapport avec sa cause.
            suffixe = f".{threading.get_ident()}.tmp"
            provisoire = self.state_path.with_suffix(suffixe)
            provisoire.write_text(json.dumps(self.created), encoding="utf-8")
            provisoire.replace(self.state_path)
            chemin = self._chemin_reseaux()
            if chemin is not None:
                provisoire_reseaux = chemin.with_suffix(suffixe)
                provisoire_reseaux.write_text(json.dumps(self.networks), encoding="utf-8")
                provisoire_reseaux.replace(chemin)
            chemin_acl = self._chemin_acl()
            if chemin_acl is not None:
                provisoire_acl = chemin_acl.with_suffix(suffixe)
                provisoire_acl.write_text(json.dumps(self.acls), encoding="utf-8")
                provisoire_acl.replace(chemin_acl)

    def resources(self) -> dict[str, Any]:
        self._maybe_fail("resources")
        return self.payload if self.payload is not None else _EXEMPLE_HOTE

    def storage_pool_resources(self, pool: str) -> dict[str, Any]:
        self._maybe_fail("storage_pool_resources")
        if self.pool_payload is not None:
            return self.pool_payload
        return {"space": {"total": 207_030_845_440, "used": 739_906_560}}

    def server_info(self) -> dict[str, Any]:
        self._maybe_fail("server_info")
        return {"environment": {"server_name": "spark-experiment", "server_version": "7.3"}}

    def instances(self) -> list[dict[str, Any]]:
        self._maybe_fail("instances")
        return list(self.created.values())

    def set_publication_devices(
        self, name: str, devices: dict[str, dict[str, str]]) -> None:
        """@spec docs/BACKLOG.md#SPK-49 · docs/DAT.md §39.4

        Même sémantique que le pilote réel : les devices « pub-* » et « lnk-* »
        (SPK-111, §59.3) sont REMPLACÉS, les autres sont conservés. C'est ce qui permet d'éprouver
        qu'un retrait fait bien disparaître le device — et donc que le port se
        referme (§39.2).
        """
        self._maybe_fail("set_publication_devices")
        instance = self._vivante(name)
        conservees = {
            nom: valeurs for nom, valeurs in (instance.get("devices") or {}).items()
            if not nom.startswith(("pub-", "lnk-"))
        }
        instance["devices"] = {**conservees, **devices}
        # §28.4 : le doublon PERSISTE ce qu'on lui a demandé — c'est ce que la
        # campagne lit pour constater qu'un lien est posé, puis retiré (§59.3).
        self._persist()

    def update_root_size(self, name: str, size: str) -> None:
        """Meme semantique que le pilote reel : le device `root` porte la taille.

        Le doublon la garde dans `devices`, la ou le vrai Incus la garde — sans
        quoi une preuve verte ici ne dirait rien de la Forge (SPK-57, §49.2).
        """
        self._maybe_fail("update_root_size")
        instance = self._vivante(name)
        devices = dict(instance.get("devices") or {})
        racine = dict(devices.get("root") or {"type": "disk", "path": "/"})
        racine["size"] = size
        devices["root"] = racine
        instance["devices"] = devices
        self._persist()

    def create_instance(self, payload: dict[str, Any]) -> None:
        self._maybe_fail("create_instance")
        nom = payload["name"]
        if nom in self.created:
            raise IncusError(f"Instance « {nom} » deja presente.")
        self._recharger()
        for device in (payload.get("devices") or {}).values():
            self._acl_connues(device)
        # SPK-76 · §42.9 : le doublon retient l'ALIAS de l'image. La famille de
        # la cellule décide désormais de tout l'amorçage ; sans elle ici, une
        # preuve verte ne dirait rien d'une Forge où les images diffèrent, et le
        # refus d'une Alpine serait inéprouvable.
        self.created[nom] = {"name": nom, "status": "Stopped",
                             "config": payload.get("config", {}),
                             # SPK-57 · §12.1.3 : les devices sont RETENUS, la
                             # ou le vrai Incus les garde. Sans eux, la taille du
                             # disque rendue plus tard contredirait le manifeste
                             # que le produit vient de poser.
                             "devices": payload.get("devices", {}),
                             "alias": (payload.get("source") or {}).get("alias", "")}
        self._persist()

    def set_instance_state(self, name: str, action: str) -> None:
        # SPK-36 · §14.5, puis SPK-67 · §12.1 : le VRAI pilote lève
        # `InstanceAbsente` sur tout 404, donc ici aussi — et par l'aide
        # commune, qui RELIT l'état avant de conclure (§12.1.3, point 3).
        self._maybe_fail("set_instance_state")
        instance = self._vivante(name)
        instance["status"] = "Running" if action == "start" else "Stopped"
        if action == "stop":
            # SPK-133 · §43.5.2 : `/run` est un tmpfs ; il ne survit pas à
            # l'arrêt de la cellule. Le doublon qui le garderait rendrait verte
            # une preuve que le vrai hôte fait échouer.
            for chemin in [c for c in instance.get("files", {}) if c.startswith("/run/")]:
                del instance["files"][chemin]
        if action == "start":
            # SPK-133 · §43.5.3 : chaque démarrage donne un NOUVEAU processus
            # d'init, comme sur le vrai hôte. C'est ce que le veilleur relève.
            instance["demarrages"] = instance.get("demarrages", 1) + 1
        self._persist()

    def demarrer_hors_produit(self, name: str) -> None:
        """Un démarrage que `sparkd` n'a pas commandé : `reboot` dans la
        cellule, `incus restart` à la main, redémarrage de la Forge (§43.5.3).

        Le tmpfs de la cellule est perdu ; les fichiers qui y vivaient aussi.
        """
        instance = self._vivante(name)
        instance["status"] = "Running"
        instance["demarrages"] = instance.get("demarrages", 1) + 1
        instance.setdefault("files", {})
        for chemin in [c for c in instance["files"] if c.startswith("/run/")]:
            del instance["files"][chemin]
        self._persist()

    def delete_instance(self, name: str) -> None:
        # §14.5 : une absence RAPPORTÉE porte son propre type. Le pilote factice
        # doit la rendre comme le vrai, sans quoi la règle serait éprouvée sur
        # une forme qui ne tournera jamais en production.
        self._maybe_fail("delete_instance")
        self._vivante(name)
        del self.created[name]
        self._persist()

    def update_instance_config(self, name: str, config: dict[str, Any]) -> None:
        self._maybe_fail("update_instance_config")
        self._vivante(name).setdefault("config", {}).update(config)
        self._persist()

    def unset_instance_config(self, name: str, keys: list[str]) -> None:
        """Retire les clés nommées ; les autres restent (même sémantique que le vrai : `incus config unset`)."""
        self._maybe_fail("unset_instance_config")
        configuration = self._vivante(name).setdefault("config", {})
        for k in keys:
            configuration.pop(k, None)
        self._persist()

    def update_device_config(self, name: str, device: str, keys: dict[str, str]) -> None:
        """Même sémantique que le vrai pilote : les clés sont FUSIONNÉES dans le
        device nommé, les autres devices restent (SPK-109, §57.3)."""
        self._maybe_fail("update_device_config")
        instance = self._vivante(name)
        self._acl_connues(keys)
        devices = dict(instance.get("devices") or {})
        devices[device] = {**(devices.get(device) or {}), **keys}
        instance["devices"] = devices
        self._persist()

    def unset_device_keys(self, name: str, device: str, keys: list[str]) -> None:
        """Même sémantique que le vrai pilote : les autres clés restent, l'instance absente LÈVE."""
        self._maybe_fail("unset_device_keys")
        instance = self._vivante(name)
        devices = dict(instance.get("devices") or {})
        devices[device] = {k: v for k, v in (devices.get(device) or {}).items() if k not in keys}
        instance["devices"] = devices
        self._persist()

    def remove_device(self, name: str, device: str) -> None:
        """Même sémantique que le vrai pilote : un device absent vaut retrait
        acquis, l'instance absente LÈVE (SPK-110, §58.4)."""
        self._maybe_fail("remove_device")
        instance = self._vivante(name)
        devices = dict(instance.get("devices") or {})
        devices.pop(device, None)
        instance["devices"] = devices
        self._persist()

    def create_network(self, name: str, config: dict[str, str]) -> None:
        self._maybe_fail("create_network")
        self._recharger()
        if name in self.networks:
            raise IncusError(f"Réseau « {name} » déjà présent.")
        self.networks[name] = {"name": name, "type": "bridge", "config": dict(config)}
        self._persist()

    def delete_network(self, name: str) -> None:
        self._maybe_fail("delete_network")
        self._recharger()
        if name not in self.networks:
            raise InstanceAbsente(f"Incus ne connaît pas /1.0/networks/{name}.")
        del self.networks[name]
        self._persist()

    def _acl_connues(self, device: dict[str, Any]) -> None:
        """Le vrai Incus refuse un device qui nomme une ACL inconnue (§78.6)."""
        for nom in [n.strip() for n in str(device.get("security.acls", "")).split(",") if n.strip()]:
            if nom not in self.acls:
                raise IncusError(f"Network ACL « {nom} » introuvable.")

    def put_network_acl(self, name: str, body: dict[str, Any]) -> None:
        """Même sémantique que le vrai pilote : créée si absente, REMPLACÉE sinon."""
        self._maybe_fail("put_network_acl")
        self._recharger()
        self.acls[name] = {"name": name, "description": body.get("description", ""),
                           "egress": [dict(r) for r in body.get("egress") or []],
                           "ingress": [dict(r) for r in body.get("ingress") or []]}
        self._persist()

    def delete_network_acl(self, name: str) -> None:
        """Absente : `InstanceAbsente`. Employée par une instance : refusée, comme le vrai."""
        self._maybe_fail("delete_network_acl")
        self._recharger()
        if name not in self.acls:
            raise InstanceAbsente(f"Incus ne connaît pas /1.0/network-acls/{name}.")
        for instance in self.created.values():
            for device in (instance.get("devices") or {}).values():
                if name in [n.strip() for n in str(device.get("security.acls", "")).split(",")]:
                    raise IncusError(f"Network ACL « {name} » en cours d'utilisation.")
        del self.acls[name]
        self._persist()

    def push_file(self, name: str, path: str, content: str, mode: str = "0600") -> None:
        self._maybe_fail("push_file")
        instance = self._vivante(name)
        instance.setdefault("files", {})[path] = content
        # SPK-60 · §44.8 : la permission fait partie de la projection. Ne pas
        # la retenir dans le doublon laisserait une preuve verte sur 0644 alors
        # que le vrai pilote reçoit 0600.
        instance.setdefault("file_modes", {})[path] = mode
        # Écrire `authorized_keys` change ce que le relevé du §42.6 y lira : sur
        # une vraie cellule, `sha256sum` suit le fichier. Sans cela, l'amorçage
        # réécrirait les clés à chaque passage et ne serait jamais idempotent —
        # or c'est le point de la DoD (SPK-54, §42.1).
        if path.endswith("/authorized_keys"):
            import hashlib

            # SPK-95 · §42.2 quater : deux portes, deux empreintes. Les confondre
            # ferait passer une seconde porte vide pour une premiere en ordre.
            cle = "cles_rootless" if "/home/" in path else "cles"
            self.created[name].setdefault("runtime", {})[cle] = (
                hashlib.sha256(content.encode("utf-8")).hexdigest()[:64]
            )
        self._persist()

    def pull_file(self, name: str, path: str) -> str | None:
        """Doublon de `pull_file` : mêmes exceptions, même absence (§12.1.3).

        Le fichier absent rend `None` et l'instance absente LÈVE, exactement
        comme le vrai pilote — sans quoi les quatre cas du §54.4.2 seraient
        éprouvés contre un doublon qui n'en distingue que trois.
        """
        self._maybe_fail("pull_file")
        instance = self._vivante(name)
        fichiers = instance.get("files", {})
        # SPK-110 · §58.6 : une cellule arrêtée n'exécute rien, et sa famille se
        # lit dans `os-release` — que le vrai pilote sert à l'arrêt comme en
        # marche. Le doublon le rend de la MÊME table que `exec_capture` (§42.9),
        # sinon les deux chemins de lecture de la famille divergeraient.
        #
        # MESURÉ sur la Forge le 2026-09-18 : `/etc/os-release` est un LIEN vers
        # `/usr/lib/os-release` sur Ubuntu comme sur Debian, et l'API de fichiers
        # d'Incus rend la CIBLE du lien, pas son contenu. Le doublon fait pareil :
        # un lecteur qui s'arrête au premier chemin doit rougir ici aussi.
        if path == "/etc/os-release" and path not in fichiers:
            return "../usr/lib/os-release"
        if path == "/usr/lib/os-release" and path not in fichiers:
            os_release = _os_de_alias(instance.get("alias", ""))
            return (f'ID={os_release["os_id"]}\nID_LIKE="{os_release["os_like"]}"\n'
                    f'VERSION_CODENAME={os_release["os_suite"]}\n')
        return fichiers.get(path)

    def exec_command(self, name: str, command: list[str]) -> None:
        self._maybe_fail("exec_command")
        self._vivante(name).setdefault("commands", []).append(command)
        self._persist()

    def exec_capture(self, name: str, command: list[str]) -> tuple[int, str, str]:
        """Doublon d'`exec_capture` (docs/DAT.md §28.4, §42.5).

        La cellule factice porte un état de RUNTIME — ce qui y est installé — que
        les scénarios posent dans `runtime`. Sans lui, la détection du §42.6
        n'aurait rien à observer et l'amorçage ne pourrait être éprouvé que sur
        une cellule vierge, c'est-à-dire jamais sur le cas qui compte : celle qui
        est déjà complète.
        """
        self._maybe_fail("exec_capture")
        self._vivante(name).setdefault("commands", []).append(command)
        script = command[-1] if command else ""
        # SPK-184 · §75.5 : un script de SANTÉ s'exécute dans la cellule, et le doublon
        # en connaît trois formes — `true`, `false`, `exit N` — qui suffisent à rendre
        # chaque état éprouvable. Il ne prétend pas interpréter un shell : la preuve
        # d'une vraie exécution est celle de la VM (README §28.7).
        forme = re.fullmatch(r"\s*(true|false|exit\s+(\d{1,3}))\s*", script)
        if forme:
            code = {"true": 0, "false": 1}.get(forme.group(1), int(forme.group(2) or 0))
            return (code, "", "")
        runtime = self.created[name].setdefault("runtime", {})
        runtime.update(_os_de_alias(self.created[name].get("alias", "")))
        # SPK-94 · §42.2 quater : une image de distribution ARRIVE avec ses
        # scripts `/etc/update-motd.d`. Les poser par defaut est ce qui rend le
        # silence eprouvable : un doublon nait sans bandeau n'aurait jamais fait
        # passer le geste qui le tait.
        runtime.setdefault("motd_distro", "present")
        if "chmod -x /etc/update-motd.d" in script:
            runtime["motd_distro"] = "absent"
        # SPK-96 · §42.4.1 : une cellule ARRIVE avec ses profils AppArmor fermes,
        # et c'est ce qui rend le geste eprouvable. Un doublon ne naissant pas
        # confine n'aurait jamais fait passer l'ouverture — exactement la raison
        # pour laquelle le bandeau du §42.2 quater est pose par defaut ci-dessus.
        runtime.setdefault("confinement_rootless", "ferme")
        # La marque doit etre celle du GESTE, jamais celle du releve : le script
        # du §42.6 nomme lui aussi `/etc/apparmor.d/local/`, et le doublon
        # concluait « ouvert » en se contentant de LIRE.
        if "apparmor_parser -r" in script:
            runtime["confinement_rootless"] = "ouvert"

        # SPK-74 · §17.5 : le doublon porte l'EFFET de la creation d'identite,
        # pas seulement son passage. Sans lui, un second appel retrouverait la
        # cellule vierge et le refus d'ecrasement — qui est le point de la DoD —
        # serait ineprouvable.
        #
        # SPK-167 · §17.6 : et il porte CHEZ QUI elle est posee. Une seule cle
        # `identity` ne pouvait pas dire si la paire etait sous `/root` ou chez le
        # compte rootless — c'est-a-dire le defaut lui-meme. L'etat est donc une
        # table `chemin de la cle privee -> {pub, owner}`, que les preuves lisent
        # pour constater OU la paire a ete posee et pour QUI.
        #
        # La reconnaissance porte sur la COMMANDE entiere. Les deux scripts
        # recoivent leurs chemins en ARGUMENTS (`sh -c <script> sh <dossier>
        # <compte> <reprise> <commentaire> <oui|non>` pour la creation,
        # `sh -c <script> sh <publique>` pour le releve) : le doublon les lit la,
        # jamais dans le corps du script.
        entier = " ".join(command)
        # SPK-213 · §17.7 : la REMISE de la paire de root au compte. Reconnue à sa
        # marque AVANT le relevé, dont elle partage le nom de fichier. Le doublon
        # porte son effet — la paire copiée, au propriétaire du compte — et ses
        # deux refus, pour que l'idempotence et le « jamais de remplacement »
        # s'éprouvent de bout en bout.
        if "spark:remise-identite" in entier and len(command) >= 7:
            dossier, compte, reprise = command[4:7]
            identites = runtime.setdefault("identity_files", {})
            origine = identites.get(f"{reprise}/id_ed25519")
            privee = f"{dossier}/id_ed25519"
            if origine is None or privee in identites:
                return (6, "", "")
            identites[privee] = {"pub": origine["pub"], "owner": compte}
            self._persist()
            return (0, origine["pub"] + "\n", "")
        if "ssh-keygen -t ed25519" in entier and len(command) >= 9:
            dossier, compte, reprise, comment, remplacer = command[4:9]
            identites = runtime.setdefault("identity_files", {})
            privee = f"{dossier}/id_ed25519"
            existe = privee in identites
            if existe and remplacer != "oui":
                return (3, "", "")
            code = 0
            origine = f"{reprise}/id_ed25519" if reprise else ""
            if not existe and remplacer != "oui" and origine in identites:
                # La paire de root est COPIEE : meme cle, nouveau proprietaire.
                cle = identites[origine]["pub"]
                code = 5
            else:
                graine = f"{name}:{comment}:{len(runtime.get('identity_history', []))}"
                cle = f"ssh-ed25519 {_faux_ed25519(graine)} {comment}"
                runtime.setdefault("identity_history", []).append(cle)
            identites[privee] = {"pub": cle, "owner": compte or "root"}
            self._persist()
            return (code, cle + "\n", "")
        if "id_ed25519.pub" in entier and len(command) >= 5:
            privee = command[4].removesuffix(".pub")
            fiche = runtime.get("identity_files", {}).get(privee)
            if fiche is None:
                return (4, "", "")
            return (0, fiche["pub"] + "\n", "")

        # Le doublon représente l'EFFET de la commande, pas seulement son
        # passage. Sans cela, un second amorçage retrouverait la cellule vierge
        # et réinstallerait tout — l'idempotence, qui est le point de la DoD,
        # serait alors inéprouvable de bout en bout (§28.4, §42.1).
        # Les marqueurs portent sur ce qui INSTALLE, jamais sur ce qui interroge.
        # Mesuré : le relevé du §42.6 contient « docker-ce » dans son
        # `dpkg-query`, et un marqueur posé sur ce mot faisait déclarer Docker
        # installé par la commande même qui venait constater son absence.
        # SPK-98 · §42.11 : cinq familles posent leurs paquets par cinq commandes
        # différentes. Ne reconnaître qu'`apt-get` faisait passer les preuves des
        # quatre autres sur une cellule qui n'installait jamais rien — donc
        # « échoué » là où la Forge réelle rend « installé ».
        installe = any(marqueur in script for marqueur in (
            "apt-get install", "dnf install", "apk add",
            "zypper --non-interactive install", "pacman -Sy", "pacman -S ",
            "xbps-install"))
        if installe and ("openssh-server" in script or "openssh" in script):
            runtime["sshd"] = "active"
            runtime["openssh_version"] = "1:9.8p1-1"
        # SPK-76 · §42.9.3 : le doublon retient CE QUE le dépôt nomme, pas le
        # fait qu'il existe. Un `depot=present` opaque rendait le défaut du
        # §42.9.3 — un dépôt qui pointe une autre distribution — inéprouvable.
        marque = re.search(r"download\.docker\.com/linux/([a-z]+) (\S+) stable", script)
        if marque and "> /etc/apt/sources.list.d/docker.list" in script:
            runtime["depot_distro"], runtime["depot_suite"] = marque.groups()
        # SPK-98 · §42.11 : le dépôt d'une famille RPM est un FICHIER écrit, pas
        # une ligne `deb`. Il ne porte pas de suite : `dnf` résout `$releasever`
        # lui-même, et c'est ce qu'on veut — une cellule ne fige pas sa version
        # dans un fichier de dépôt.
        rpm = re.search(r"baseurl=https://download\.docker\.com/linux/([a-z]+)/",
                        script)
        if rpm and "/etc/yum.repos.d/docker-ce.repo" in script:
            runtime["depot_distro"], runtime["depot_suite"] = rpm.group(1), ""
        if installe and "docker-ce" in script:
            runtime["docker"] = "Docker version 29.7.2"
            # §42.9.4 : la version PORTE l'origine du paquet, et c'est ce qui
            # permet de voir un `docker-ce` venu du mauvais dépôt.
            suite = runtime.get("depot_suite") or runtime.get("os_suite") or "trixie"
            distro = runtime.get("depot_distro") or runtime.get("os_id") or "debian"
            runtime["docker_version"] = f"5:29.7.2-1~{distro}.1~{suite}"
            if "dnf install" in script:
                # Les paquets RPM ne portent pas la suite dans leur version :
                # `29.7.2-1.el9`. Le §42.9.4 ne s'y applique donc pas, et
                # fabriquer une marque `~suite` ferait éprouver un défaut qui n'y
                # existe pas.
                runtime["docker_version"] = "29.7.2-1.el9"
            runtime["origine"] = "docker-ce"
            # §42.2 bis : le mode que la cellule PORTE après l'installation. Sans
            # lui, un second amorçage ne verrait aucun mode en place et le refus
            # de bascule ne pourrait pas être éprouvé.
            runtime["mode"] = ("rootless"
                               if "dockerd-rootless-setuptool" in script
                               else "enracine")
            # SPK-94 · §42.2 ter : le releve rend l'identite NUMERIQUE du compte
            # rootless, et seulement dans ce mode. Le doublon la pose ici pour
            # la meme raison qu'il pose le mode : sans elle, l'ouverture des
            # fichiers au compte serait ineprouvable de bout en bout.
            if runtime["mode"] == "rootless":
                runtime["rootless_uid"] = "1001"
                runtime["rootless_gid"] = "1001"
            else:
                runtime.pop("rootless_uid", None)
                runtime.pop("rootless_gid", None)
        if installe and "docker-compose-plugin" in script:
            runtime["compose"] = "Docker Compose version v2.40.0"
            runtime["compose_version"] = "2.40.0-1"
        # SPK-216 · §42.15 : l'image du doublon ne porte pas `git`, comme aucune
        # image de conteneur mesurée. La marque est la LIGNE de pose qui le nomme
        # en dernier paquet — jamais le mot seul, que le relevé contient aussi.
        if installe and re.search(r"^(?:apt-get install|dnf install|apk add|zypper "
                                  r"--non-interactive install|pacman -S|xbps-install)"
                                  r"[^\n]* git$", script, re.M):
            runtime["git"] = "git version 2.47.3"
        self._persist()

        # L'identite n'est pas un element du releve du §42.6 : la recracher en
        # ligne `cle=valeur` la ferait apparaitre dans l'amorcage.
        lignes = "".join(f"{cle}={valeur}\n" for cle, valeur in runtime.items()
                         if not cle.startswith("identity"))
        return (0, lignes, "")

    def create_snapshot(self, name: str, snapshot: str) -> None:
        self._maybe_fail("create_snapshot")
        self._vivante(name).setdefault("snapshots", []).append(
            {"name": snapshot, "stateful": False, "size": 0}
        )
        self._persist()

    def restore_snapshot(self, name: str, snapshot: str, force: bool = False) -> None:
        self._maybe_fail("restore_snapshot")
        pris = [s["name"] for s in self._vivante(name).get("snapshots", [])]
        if snapshot not in pris:
            raise IncusError(f"Instantané « {snapshot} » absent.")
        if not force and pris[-1] != snapshot:
            raise IncusError("Instantanés plus récents présents.")
        self.created[name]["snapshots"] = [
            s for s in self.created[name]["snapshots"]
            if pris.index(s["name"]) <= pris.index(snapshot)
        ]
        self.created[name]["restored"] = snapshot
        self._persist()

    def delete_snapshot(self, name: str, snapshot: str) -> None:
        self._maybe_fail("delete_snapshot")
        instance = self._vivante(name)
        instance["snapshots"] = [
            s for s in instance.get("snapshots", []) if s["name"] != snapshot
        ]
        self._persist()

    def snapshots(self, name: str) -> list[dict[str, Any]]:
        """Rend `[]` sur une instance absente, et c'est FIDÈLE.

        MESURÉ sur la Forge de validation le 2026-08-21, contre un vrai Incus :
        `GET /1.0/instances/<inconnue>/snapshots` rend **200** et `metadata: []`
        — exactement ce qu'il rend pour une instance qui existe et n'a aucun
        instantané. Tous les autres points du contrat rendent 404 ; celui-ci est
        un angle mort de l'API d'Incus.

        Le doublon le REPRODUIT au lieu de le corriger. Lever ici rendrait vertes
        des preuves reposant sur une distinction que le produit ne peut pas faire
        en production — c'est-à-dire le défaut même que cette unité traite, à
        l'envers (§12.1.2).
        """
        self._maybe_fail("snapshots")
        self._recharger()
        return list(self.created.get(name, {}).get("snapshots", []))

    # --- SPK-162 · l'export et l'import (le double ne prouve QUE la forme : jamais un vrai Incus) --------------------

    @contextmanager
    def export_instance(self, name: str) -> Iterator[BinaryIO]:
        """Un export SIMULÉ : un en-tête JSON — l'instance et ses instantanés — puis `export_octets` octets déterministes.

        Il imite la FORME de l'export réel (un flux, lu par morceaux, qui peut s'interrompre) et rien d'autre : ni ZFS, ni
        partage de blocs entre instantanés, ni l'écriture côté serveur du §67.7 (SPK-160). Une preuve verte ici dit que le
        produit sait lire, chiffrer et envoyer un flux ; elle ne dit rien d'un export Incus (§12.1.3).
        """
        self._maybe_fail("export_instance")
        instance = self._vivante(name)
        entete = json.dumps({
            "format": "fake-incus-export/1", "name": name,
            "instance": {k: instance.get(k) for k in ("config", "devices", "alias", "status")},
            "snapshots": [dict(s) for s in instance.get("snapshots", [])],
        }, sort_keys=True).encode("utf-8") + b"\n"
        total, limite = self.export_octets, self.fail_export_after

        def morceaux() -> Iterator[bytes]:
            yield entete
            servis, compteur = 0, 0
            while servis < total:
                bloc = hashlib.sha256(f"{name}:{compteur}".encode()).digest() * 512      # 16 Kio déterministes
                bloc = bloc[: min(len(bloc), total - servis)]
                if limite is not None and len(entete) + servis + len(bloc) > limite:
                    raise IncusError(f"L'export de « {name} » a été interrompu (panne injectée après {limite} octets).")
                yield bloc
                servis, compteur = servis + len(bloc), compteur + 1

        yield lecteur_complet(morceaux())

    def import_instance(self, name: str, source: BinaryIO) -> None:
        self._maybe_fail("import_instance")
        self._recharger()
        if name in self.created:
            raise IncusError(f"Instance « {name} » deja presente.")
        try:
            description = json.loads(source.readline())
        except (ValueError, UnicodeDecodeError) as erreur:
            raise IncusError("L'archive est illisible : ce n'est pas un export Incus.") from erreur
        if not isinstance(description, dict) or description.get("format") != "fake-incus-export/1":
            raise IncusError("L'archive est illisible : ce n'est pas un export Incus.")
        while source.read(BLOC_FLUX):       # le reste est le remplissage : on le consomme, comme le ferait Incus
            pass
        instance = description.get("instance") or {}
        # SPK-193 · §78.15 : l'`eth0` exporté d'un Spark filtré nomme ses ACL. NON MESURÉ sur Incus réel : le doublon prend
        # le cas le plus strict — une ACL inconnue refuse l'import — et le produit les pose avant (`sortie.preparer_import`).
        for device in (instance.get("devices") or {}).values():
            self._acl_connues(device)
        self.created[name] = {"name": name, "status": "Stopped", "config": instance.get("config") or {},
                              "devices": instance.get("devices") or {}, "alias": instance.get("alias") or "",
                              "snapshots": description.get("snapshots") or []}
        self._persist()

    def instance_state(self, name: str) -> dict[str, Any]:
        self._maybe_fail("instance_state")
        instance = self._vivante(name)
        if instance.get("state"):
            return instance["state"]
        # SPK-93 · §52.10 : les compteurs AVANCENT, comme ceux du vrai pilote.
        # Le temps ecoule depuis le demarrage du processus fait la duree : deux
        # lectures separees d'une cadence rendent donc un taux, et non `null`
        # a l'infini.
        etat = etat_simule(name, time.time() - _PROFIL_ORIGINE,
                           _taille_racine(instance))
        etat["status"] = instance.get("status", "Running")
        # SPK-133 · §43.5.3 : le PID du processus d'init, comme `/state` le rend
        # sur le vrai hôte — nouveau à chaque démarrage, nul à l'arrêt.
        etat["pid"] = (1000 + instance.get("demarrages", 1)
                       if etat["status"] == "Running" else 0)
        return etat


# Releve reel de l'hote de validation, 2026-08-18 : Dell R320, Xeon E5-1410 v2,
# 4 coeurs / 8 threads, freres SMT (0,4) (1,5) (2,6) (3,7).
_EXEMPLE_HOTE: dict[str, Any] = {
    "cpu": {
        "architecture": "x86_64",
        "total": 8,
        "sockets": [
            {
                "socket": 0,
                "name": "Intel(R) Xeon(R) CPU E5-1410 v2 @ 2.80GHz",
                "cores": [
                    {
                        "core": noyau,
                        "die": 0,
                        "threads": [
                            {"id": noyau, "thread": 0, "numa_node": 0, "online": True, "isolated": False},
                            {"id": noyau + 4, "thread": 1, "numa_node": 0, "online": True, "isolated": False},
                        ],
                    }
                    for noyau in range(4)
                ],
            }
        ],
    },
    "memory": {"total": 105_226_698_752, "used": 6_367_989_760},
    "network": {
        "cards": [
            {"ports": [{"id": "eno1", "link_speed": 1000, "link_detected": True}]},
            {"ports": [{"id": "eno2", "link_speed": None, "link_detected": False}]},
        ]
    },
    # `/1.0/resources` ne porte AUCUN nom d'hote : sa clé « system » decrit le
    # materiel — chassis, firmware, carte mere, numeros de serie. Le nom vient
    # de `/1.0` → `environment.server_name`. Les numeros de serie ne sont ni
    # stockes ni journalises : ils identifient la machine sans servir au produit.
}
