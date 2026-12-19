"""Données de démonstration de la pile de développement.

@spec docs/BACKLOG.md#SPK-23 · docs/BACKLOG.md#SPK-85 · docs/DAT.md §28 (la pile et le seed),
      docs/BACKLOG.md#SPK-116 · docs/DAT.md §61.4 (les projets de démonstration),
      docs/BACKLOG.md#SPK-131 · docs/DAT.md §55.9.3 (une proposition de README
      qui modifie une note écrite, en-tête recopié),
      docs/BACKLOG.md#SPK-133 · docs/DAT.md §43.5.3 (un démarrage hors du
      produit, repris par le veilleur),
      docs/BACKLOG.md#SPK-152 · docs/DAT.md §7.2 quater (un Spark « partagé
      plafonné », en marche),
      docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.5 bis (des Sparks nés filtrés, deux
      sorties propres à « crm-production »),
      docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.2, §82.5 (une route sur un domaine
      tenu ailleurs, avec son ancre, et une sans ancre),
      docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16 (le socle porte une sortie de plus que ses quatre
      d'origine, posée par la route du produit ; l'ouvrir de nouveau est ensuite refusé, « analytics »
      étant protégé et filtré),
      §28.3 (les mêmes chemins que l'application), §28.5 (ce qu'il démontre),
      §28.6 (rejouable à l'identique) · CLAUDE.md §8

Le seed appelle les **routes HTTP de `sparkd`**, jamais du SQL direct. Un seed
qui écrit des lignes en base peut produire des états que l'application est
incapable d'atteindre : les écrans seraient alors éprouvés contre des situations
qui n'existent pas, et les vrais défauts resteraient invisibles.

Conséquence assumée : le seed ne crée que ce que le produit sait créer. Un refus
d'admission y est un vrai `409` du contrôle d'admission, et l'état `error` d'un
Spark est obtenu en faisant réellement échouer le pilote — pas en écrivant
« error » dans une colonne.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from . import health, historian, metrics, sla
from .app import create_app
from .config import Config, load
from .translate import CLES_ISOLATION
from .db import connect
from .incus import _PROFIL_ORIGINE as PROFIL_ORIGINE
from .incus import InstanceAbsente, etat_simule

#: Mot de passe de la protection de démonstration (SPK-34). Ce n'est PAS un
#: secret : la protection est un garde-fou, pas un contrôle d'accès (§35.1), et
#: le manuel M8 publie cette valeur pour que le parcours soit rejouable.
SEED_PROTECTION_PASSWORD = "protege-moi"

GIO = 1024**3
MIO = 1024**2
MBIT = 1_000_000

# La Forge factice annonce 4 CPU, 5,4 Gio allouables, 192,8 Gio de disque et
# 1 Gbit/s — mesuré, pas supposé. Les fixtures sont dimensionnées pour y TENIR :
# un seed qui demande plus que la machine ne porte s'arrête au milieu et laisse
# des écrans vides. Somme : 1,5 CPU partagé + 1 cœur dédié, 4,5 Gio, 80 Gio,
# 500 Mbit/s.


class SeedError(RuntimeError):
    """Le seed n'a pas pu produire ce qu'il annonce."""


def _attendu(reponse, *codes: int, quoi: str):
    """Un appel du seed qui ne rend pas ce qu'on attend ARRÊTE le seed.

    Un seed qui poursuit après un refus inattendu produit un jeu de données
    partiel que rien ne signale, et les captures prises dessus mentent.
    """
    if reponse.status_code not in codes:
        raise SeedError(
            f"{quoi} : attendu {codes}, reçu {reponse.status_code} — "
            f"{reponse.text[:300]}"
        )
    return reponse


def wipe(config: Config) -> None:
    """Repart d'un registre neuf (§28.6).

    Un seed qui s'ajoute à un état existant produit des captures différentes à
    chaque exécution, et une capture qui change sans que le produit change ne
    prouve plus rien.
    """
    base = Path(config.database)
    for chemin in (base, Path(f"{base}.incus.json"), Path(f"{base}.incus.json.reseaux"),
                   # SPK-130 : les doubles des sondes du diagnostic, déclarés
                   # plus bas — un seed rejoué ne doit pas hériter des anciens.
                   Path(f"{base}.sondes.json"),
                   Path(f"{base}-wal"), Path(f"{base}-shm")):
        chemin.unlink(missing_ok=True)
    base.parent.mkdir(parents=True, exist_ok=True)


def populate(client: TestClient, incus, caddy, sondes) -> dict[str, int]:
    """Produit les fixtures du §28.5. Rend un décompte de ce qui a été créé."""
    compte = {"sparks": 0, "routes": 0, "cles": 0, "instantanes": 0, "refus": 0}

    # La capacité de la Forge doit être connue avant toute admission.
    _attendu(client.post("/v1/forge/sync"), 200, quoi="relevé de topologie")

    def creer(corps: dict, *, appliquer: bool = True, demarrer: bool = True) -> dict:
        nom = corps["name"]
        rendu = _attendu(client.post("/v1/sparks", json=corps), 201,
                         quoi=f"création de « {nom} »").json()
        compte["sparks"] += 1
        if appliquer:
            _attendu(client.post(f"/v1/sparks/{nom}/apply"), 200,
                     quoi=f"application de « {nom} »")
        if demarrer:
            _attendu(client.post(f"/v1/sparks/{nom}/start"), 200,
                     quoi=f"démarrage de « {nom} »")
        return rendu

    # --- Spark nominal : l'écran liste et l'écran détail dans leur cas normal.
    creer({"name": "crm-production", "image": "images:debian/13", "cpu_mode": "shared",
           "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 10 * GIO,
           "network_bps": 100 * MBIT})

    # --- Spark arrêté : « Arrêté — aucune mesure d'exécution » (§20.1).
    creer({"name": "boutique", "image": "images:debian/13", "cpu_mode": "shared",
           "cpu_reservation": 0.5, "memory_bytes": GIO, "storage_bytes": 20 * GIO,
           "network_bps": 100 * MBIT}, demarrer=False)
    # SPK-109 · §57.3 : une cellule créée AVANT l'isolation n'en porte pas les
    # clés — c'est l'état de tout le parc d'une Forge à migrer, et l'écran doit
    # savoir le dire. On retire ce qu'une build antérieure n'aurait jamais posé,
    # dans le doublon, là où le vrai Incus le garde ; le geste « Isoler le
    # parc » le repose par la même route qu'en production.
    for cle in CLES_ISOLATION:
        incus.created["boutique"]["devices"]["eth0"].pop(cle, None)
    incus._persist()

    # --- Spark en mode dédié : la carte des cœurs du §27.4 a de quoi montrer.
    creer({"name": "postgres-dedie", "image": "images:debian/13", "cpu_mode": "dedicated",
           "cpu_cores": 1, "memory_bytes": 1536 * MIO, "storage_bytes": 40 * GIO,
           "network_bps": 200 * MBIT})

    # SPK-110 · §58.8 : un réseau privé de démonstration à deux membres — le
    # CRM et sa base —, et tous les autres Sparks hors réseau. Créé par les
    # mêmes gestes que depuis l'écran, jamais posé à la main dans le registre.
    _attendu(client.post("/v1/networks", json={"name": "backoffice",
                                                "note": "le CRM et sa base"}),
             201, quoi="création du réseau privé « backoffice »")
    for membre in ("crm-production", "postgres-dedie"):
        _attendu(client.post("/v1/networks/backoffice/members", json={"spark": membre}),
                 201, quoi=f"adhésion de « {membre} » à « backoffice »")
    compte["reseaux"] = 1

    # SPK-111 · §59.6 : un LIEN — le Postgres de la base publié dans le réseau,
    # que le CRM joint en 10.78.1.1:5432 — et un second port du même Spark
    # laissé sur Internet, pour que l'écran montre la différence.
    _attendu(client.post("/v1/ports", json={
        "spark": "postgres-dedie", "public_port": 5432, "target_port": 5432,
        "protocol": "tcp", "scope": "backoffice", "note": "Postgres du CRM, réservé au réseau"}),
        201, quoi="lien privé « 5432 dans backoffice »")
    _attendu(client.post("/v1/ports", json={
        "spark": "postgres-dedie", "public_port": 15432, "target_port": 5432,
        "protocol": "tcp", "note": "réplication depuis l'extérieur"}),
        201, quoi="port publié « 15432 → 5432 »")
    compte["ports"] = compte.get("ports", 0) + 2

    # --- SPK-152 · DAT §7.2 quater : un Spark « partagé plafonné », en marche.
    # Sa fiche montre la réservation ET le plafond ; sans lui, le cinquième mode
    # n'aurait aucun sujet à l'écran.
    creer({"name": "api-plafonnee", "image": "images:debian/13",
           "cpu_mode": "shared-capped", "cpu_reservation": 0.25, "cpu_max": 0.75,
           "memory_bytes": 512 * MIO, "storage_bytes": 5 * GIO,
           "network_bps": 50 * MBIT})

    # --- Spark « pending » : déclaré, pas encore appliqué. Il porte aussi la
    # route non appliquée ci-dessous, parce qu'il n'a pas encore d'adresse.
    creer({"name": "analytics", "image": "images:debian/13", "cpu_mode": "capped",
           "cpu_max": 0.25, "memory_bytes": 512 * MIO, "storage_bytes": 5 * GIO,
           "network_bps": 50 * MBIT}, appliquer=False, demarrer=False)

    # --- SPK-76 · §42.9 : deux cellules dont l'IMAGE n'est pas Debian 13.
    #
    # Sans elles, le seed ne montrait que le cas où l'amorçage fonctionne, et
    # c'est précisément ce biais qui a laissé passer le défaut : le catalogue
    # propose quatre images, le produit n'en démontrait qu'une.
    #
    # « ubuntu-24 » prouve que le dépôt amont suit la distribution — il recevait
    # `linux/debian trixie`, dont les paquets sont ensuite refusés par `apt`.
    creer({"name": "ubuntu-24", "image": "images:ubuntu/24.04", "cpu_mode": "shared",
           "cpu_reservation": 0.25, "memory_bytes": 512 * MIO,
           "storage_bytes": 5 * GIO, "network_bps": 50 * MBIT})

    # « alpine-demo » porte le nom de la cellule réelle du responsable. Depuis
    # SPK-98 (§42.11), ce n'est PLUS la cellule qu'on refuse : l'amorçage la sert
    # — `sshd` et ses clés — et elle n'a simplement pas Docker. C'est le cas que
    # SPK-DS-24 traite, et il n'est démontrable que si une telle cellule existe.
    creer({"name": "alpine-demo", "image": "images:alpine/3.21", "cpu_mode": "shared",
           "cpu_reservation": 0.25, "memory_bytes": 512 * MIO,
           "storage_bytes": 5 * GIO, "network_bps": 50 * MBIT})

    # SPK-98 : Busybox n'est PAS au catalogue par défaut, et c'est voulu — le
    # produit ne propose pas d'emblée une image qu'il ne sait pas servir. Le seed
    # l'ajoute donc par le geste réel du §33.6, celui que l'exploitant emploie :
    # cocher une entrée du dépôt. La créer autrement fabriquerait une trace que
    # le produit ne produit jamais (CLAUDE.md §8).
    _attendu(client.post("/v1/images", json={"references": ["images:busybox/1.38.0"]}),
             201, quoi="ajout de Busybox au catalogue")

    # SPK-98 · §42.9.5 : la cellule que l'amorçage refuse VRAIMENT. Busybox n'a
    # ni `/etc/os-release` ni gestionnaire de paquets — mesuré sur la Forge le
    # 2026-09-08 —, et rien n'y est posable. Sans elle, l'écran de refus perdrait
    # sa preuve le jour où Alpine a cessé d'être refusée.
    creer({"name": "busybox-demo", "image": "images:busybox/1.38.0",
           "cpu_mode": "shared", "cpu_reservation": 0.25, "memory_bytes": 512 * MIO,
           "storage_bytes": 5 * GIO, "network_bps": 50 * MBIT})

    # SPK-98 : une cellule AlmaLinux n'est PAS seedée, et c'est un arbitrage, pas
    # un oubli. Le pool CPU du doublon vaut 3 — la vraie Forge a 4 cœurs dont un
    # dédié —, et chaque Spark seedé en consomme. Y ajouter une famille RPM
    # laisserait 0,25 libre, de quoi faire échouer le parcours qui redimensionne
    # « boutique » : la campagne perdrait une preuve pour en gagner une que les
    # tests d'unité, les tests d'API et la Forge réelle portent déjà.
    #
    # Ce que seul le seed peut montrer, il le montre : « alpine-demo » pour une
    # cellule servie sans Docker, « busybox-demo » pour un refus. La doctrine
    # `dnf` n'a pas besoin d'un écran de plus pour être vraie.

    # --- Spark en ERREUR, atteint par le VRAI chemin d'erreur (§28.3).
    # On fait échouer le pilote sur le démarrage : la route appelle alors
    # `finish(success=False)`, qui pose l'état `error`, renseigne `last_error`
    # et journalise un audit `error`. Rien n'est écrit à la main.
    # L'image est VALIDE : depuis SPK-32, une reference absente du catalogue est
    # refusee a la creation. L'etat `error` s'obtient donc par la seule injection
    # de faute ci-dessous, ce qui est plus honnete — c'est le chemin d'erreur du
    # produit, pas une reference invalide.
    creer({"name": "site-vitrine", "image": "images:debian/13", "cpu_mode": "shared",
           "cpu_reservation": 0.25, "memory_bytes": 512 * MIO, "storage_bytes": 5 * GIO,
           "network_bps": 50 * MBIT}, demarrer=False)
    incus.fail_next["set_instance_state"] = (
        "le noyau a refusé de démarrer la cellule : cgroup indisponible"
    )
    _attendu(client.post("/v1/sparks/site-vitrine/start"), 502,
             quoi="échec de démarrage attendu de « site-vitrine »")

    # --- SPK-52 · §14.5 : un Spark dont l'INSTANCE A DISPARU hors du produit.
    #
    # Il n'existe aucun chemin du produit qui produise cet état : par définition,
    # l'instance est supprimée AILLEURS — un `incus delete` à la main, comme cela
    # s'est réellement produit le 2026-08-19. Retirer l'instance du pilote EST
    # donc la reproduction fidèle de l'évènement, pas une trace fabriquée : la
    # ligne du registre, elle, a été écrite par le vrai chemin.
    creer({"name": "orphelin", "image": "images:debian/13", "cpu_mode": "shared",
           "cpu_reservation": 0.25, "memory_bytes": 512 * MIO, "storage_bytes": 5 * GIO,
           "network_bps": 50 * MBIT}, demarrer=False)
    incus.created.pop("orphelin", None)
    # SPK-67 : la perte est ÉCRITE, pas seulement oubliée. Le seed s'exécute dans
    # un AUTRE processus que `sparkd` : sans cette écriture, le pilote relit son
    # état au démarrage du service et l'instance REPARAÎT. Mesuré le 2026-08-21
    # en cliquant : « Prendre un instantané » sur ce Spark RÉUSSISSAIT, alors que
    # sa cellule était censée avoir disparu.
    incus._persist()
    # La garde vérifie ce que le PRODUIT verra, et non ce que le seed se
    # rappelle. L'ancienne interrogeait `incus.created`, c'est-à-dire la mémoire
    # dont on venait de retirer l'entrée : elle ne pouvait pas échouer, et elle
    # n'a rien vu quand la perte a cessé d'être effective.
    try:
        incus.instance_state("orphelin")
    except InstanceAbsente:
        pass
    else:
        raise SeedError("l'instance « orphelin » devait avoir disparu du pilote")

    # --- Refus d'admission RÉEL : un vrai 409 du contrôle d'admission (§28.5).
    refus = _attendu(
        client.post("/v1/sparks", json={
            "name": "trop-gros", "image": "images:debian/13", "cpu_mode": "shared",
            "cpu_reservation": 0.5, "memory_bytes": 512 * GIO,
            "storage_bytes": 10 * GIO, "network_bps": 100 * MBIT}),
        409, quoi="refus d'admission attendu")
    if refus.json().get("detail", {}).get("error") != "admission_refused":
        raise SeedError("le refus attendu n'est pas un refus d'admission")
    compte["refus"] += 1

    # --- Routes : une appliquée, une NON appliquée (§18.5).
    _attendu(client.post("/v1/ingress", json={
        "spark": "crm-production", "domain": "crm.example.com",
        "port": 8080, "tls": True}), 201, quoi="route « crm.example.com »")
    compte["routes"] += 1

    # --- SPK-48 · §18.3 bis : un JOKER, et le nom exact qui lui prend le pas.
    #
    # C'est le geste de montée en charge du responsable : un sous-domaine devient
    # assez chargé pour mériter son propre Spark, on le déclare en exact, et il
    # se soustrait au joker sans qu'on touche à ce dernier.
    #
    # Ces deux routes sont posées AVANT le bloc « caddy.fail » ci-dessous : les
    # déclarer après réconcilierait l'ingress et appliquerait la route que ce
    # bloc laisse volontairement non appliquée, faisant disparaître la fixture
    # du §18.5.
    _attendu(client.post("/v1/ingress", json={
        "spark": "boutique", "domain": "*.boutique.example.com",
        "port": 8080, "tls": True}), 201, quoi="joker « *.boutique.example.com »")
    compte["routes"] += 1

    prise = _attendu(client.post("/v1/ingress", json={
        "spark": "crm-production", "domain": "vip.boutique.example.com",
        "port": 8080, "tls": True}), 201,
        quoi="nom exact qui prend le pas « vip.boutique.example.com »")
    compte["routes"] += 1
    if not prise.json().get("supersedes"):
        raise SeedError(
            "la route exacte devait signaler qu'elle prend le pas sur le joker : "
            "sans cela la démonstration de SPK-48 ne montre rien")

    # --- SPK-112 · §18.3 quater : une route servie EN CLAIR sur un Spark non
    # protégé — l'état qu'a laissé, sur la Forge, une proposition acceptée par
    # méprise. Sans elle, le geste « Activer le TLS » n'aurait qu'un Spark
    # protégé où s'exercer, et seul son refus serait démontrable. Posée avant le
    # bloc « caddy.fail » pour la même raison que le joker.
    _attendu(client.post("/v1/ingress", json={
        "spark": "ubuntu-24", "domain": "intranet.example.com",
        "port": 8080, "tls": False}), 201, quoi="route en clair « intranet.example.com »")
    compte["routes"] += 1

    # --- SPK-214 · §82.2, §82.5 : deux routes sur un domaine tenu HORS du compte
    # (`client.test`, que le doublon DNS public du harnais fait autorité). L'une
    # porte son ancre dans la zone du doublon du fournisseur (`exemple.test`) :
    # c'est le montage conforme. L'autre n'en a pas : c'est l'état d'une route
    # d'avant SPK-214, que l'écran dit « sans ancre » et offre de rattacher.
    # Posées avant « caddy.fail », pour la même raison que le joker.
    _attendu(client.post("/v1/ingress", json={
        "spark": "crm-production", "domain": "portail.client.test", "port": 8080,
        "tls": True, "dns_anchor": "portail.client.ancres.exemple.test"}), 201,
        quoi="route externe avec ancre « portail.client.test »")
    compte["routes"] += 1
    _attendu(client.post("/v1/ingress", json={
        "spark": "crm-production", "domain": "ancien.client.test", "port": 8080,
        "tls": True}), 201, quoi="route externe sans ancre « ancien.client.test »")
    compte["routes"] += 1

    # Le mécanisme réel d'une route non appliquée est un CADDY INJOIGNABLE au
    # moment de la déclaration (§18.5) : la route entre au registre, la
    # configuration n'est pas chargée, et `applied_at` reste vide. On rend donc
    # Caddy indisponible le temps de cette seule déclaration.
    #
    # Une première version déclarait cette route sur un Spark « pending » en
    # supposant qu'il n'avait pas encore d'adresse. Mesuré : l'adresse est
    # attribuée dès la CRÉATION (§15.1), la route était donc servie et
    # `applied_at` renseigné. La vérification finale l'a montré.
    caddy.fail = True
    try:
        _attendu(client.post("/v1/ingress", json={
            "spark": "analytics", "domain": "analytics.example.com",
            "port": 3000, "tls": False}), 502,
            quoi="route non appliquée attendue « analytics.example.com »")
        compte["routes"] += 1
    finally:
        caddy.fail = False
    # Aucun appel suivant du seed ne doit réconcilier l'ingress : la vérification
    # finale constate les deux états. Le démarrage de `sparkd` sur ce registre,
    # lui, réconcilie (SPK-129, docs/DAT.md §51.5) et applique cette route —
    # « non appliquée » est un état transitoire, dont le journal garde l'échec.

    # --- SPK-130 · §18.7 : ce que les sondes du diagnostic rendront. Ce sont des
    # DOUBLES du pilote factice, déclarés ici comme `caddy.fail` ci-dessus, et la
    # réponse le dit (`probes: "fake"`). Chacun colle au monde du seed :
    #
    # - `analytics` est « pending » : aucune cellule n'écoute, Caddy rend 502 ;
    # - `vip.boutique.example.com` présente le certificat que Caddy émet de son
    #   autorité interne quand l'émission publique échoue — non reconnu ;
    # - les autres répondent, avec un certificat valide de l'autorité factice ;
    #   le joker `*.boutique.example.com` ne s'interroge pas, par construction.
    sondes.poser("analytics.example.com", http={"status": 502, "error": None})
    sondes.poser("vip.boutique.example.com", certificat={
        "state": "invalid", "reason": "unable to get local issuer certificate"})

    # --- SPK-156 · §18.9.3 : POURQUOI le certificat de `vip` n'est pas émis. Des
    # événements à la forme du journal de Caddy 2.6.2 — ceux de la Forge, le
    # 2026-10-11 —, passés par la même analyse : l'autorité valide le nom sur une
    # autre adresse que la Forge, échoue, puis limite le nom. Un double, comme
    # ceux du dessus ; la réponse le dit (`probes: "fake"`).
    vip = "vip.boutique.example.com"
    le = "acme-v02.api.letsencrypt.org-directory"
    sondes.poser(vip, emission=[
        {"il_y_a_minutes": 25, "level": "info", "logger": "tls.obtain",
         "msg": "obtaining certificate", "identifier": vip},
        {"il_y_a_minutes": 25, "level": "error", "logger": "http.acme_client",
         "msg": "challenge failed", "identifier": vip, "challenge_type": "http-01",
         "error": f"203.0.113.99: Fetching http://{vip}/.well-known/acme-challenge/"
                  "jeton-du-seed: Connection refused"},
        {"il_y_a_minutes": 25, "level": "error", "logger": "http.acme_client",
         "msg": "challenge failed", "identifier": vip, "challenge_type": "tls-alpn-01",
         "error": "203.0.113.99: Connection refused"},
        {"il_y_a_minutes": 25, "level": "error", "logger": "tls.obtain",
         "msg": "could not get certificate from issuer", "identifier": vip,
         "issuer": le,
         "error": f"[{vip}] solving challenges: {vip}: no solvers available for "
                  "remaining challenges (configured=[http-01 tls-alpn-01] "
                  "offered=[http-01 tls-alpn-01 dns-01] remaining=[dns-01])"},
        {"il_y_a_minutes": 25, "level": "error", "logger": "tls.obtain",
         "msg": "will retry", "error": f"[{vip}] Obtain: solving challenges",
         "retrying_in": 600},
        {"il_y_a_minutes": 15, "level": "info", "logger": "tls.obtain",
         "msg": "obtaining certificate", "identifier": vip},
        {"il_y_a_minutes": 15, "level": "error", "logger": "tls.obtain",
         "msg": "could not get certificate from issuer", "identifier": vip,
         "issuer": le,
         "error": "HTTP 429 urn:ietf:params:acme:error:rateLimited - too many "
                  f"failed authorizations (5) for \"{vip}\" in the last 1h0m0s, "
                  "retry after {dans_minutes:35} UTC: see "
                  "https://letsencrypt.org/docs/rate-limits/#authorization-failures-per-hostname-per-account"},
        {"il_y_a_minutes": 15, "level": "error", "logger": "tls.obtain",
         "msg": "will retry", "error": f"[{vip}] Obtain: HTTP 429 rateLimited",
         "retrying_in": 1200},
    ])

    # --- SPK-49 · §39 : un port publié, pour ce qui ne parle pas HTTP.
    #
    # `crm-production` est appliqué : le pilote porte son instance, donc le
    # device s'ouvre réellement et `applied_at` se renseigne. C'est la
    # démonstration du geste complet, pas seulement de la ligne au registre.
    _attendu(client.post("/v1/ports", json={
        "spark": "crm-production", "public_port": 2525, "target_port": 25,
        "protocol": "tcp", "note": "SMTP entrant"}), 201,
        quoi="port publié « 2525 → 25 »")
    compte["ports"] = compte.get("ports", 0) + 1

    # Le REFUS d'un port réservé, obtenu par le vrai chemin : l'écran doit
    # pouvoir le montrer, et une trace fabriquée ne prouverait rien (CLAUDE.md §8).
    refus_port = _attendu(client.post("/v1/ports", json={
        "spark": "crm-production", "public_port": 443, "target_port": 8080}),
        409, quoi="refus d'un port réservé attendu")
    if "proxy" not in refus_port.json().get("detail", {}).get("message", ""):
        raise SeedError("le refus d'un port réservé doit NOMMER ce qui le tient")
    compte["refus"] += 1

    # --- Clés : deux au registre. « boutique » n'en reçoit aucune : c'est
    # l'absence nommée du §26.4. « analytics » en reçoit une, plus bas, parce
    # qu'il porte la démonstration de la protection (SPK-34).
    # Ces clés sont de VRAIES clés publiques ed25519 au format de fil OpenSSH :
    # le registre valide le base64 et calcule l'empreinte, un corps décoratif
    # serait refusé. Aucune clé privée correspondante n'existe — le motif d'octets
    # est construit, pas dérivé d'un secret — et aucun secret n'entre au dépôt.
    cles = {
        "poste-responsable":
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBERERERERERERERERERERERERERERERERERERERERER",
        "ci-deploiement":
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIi",
    }
    for label, publique in cles.items():
        _attendu(client.post("/v1/ssh-keys", json={"label": label, "public_key": publique}),
                 201, quoi=f"enregistrement de la clé « {label} »")
        compte["cles"] += 1
    _attendu(client.post("/v1/sparks/crm-production/ssh-keys/poste-responsable"), 200,
             quoi="attribution de la clé au CRM")
    # SPK-82 · §42.10.4 : un Spark sans aucune clé accordée n'est PAS complet —
    # il est fermé à tout le monde. Les Sparks qui portent la démonstration d'une
    # cellule complète en reçoivent donc une, sans quoi le seed montrerait un
    # état qui n'existe pas.
    #
    # « boutique », « site-vitrine » et « orphelin » n'en reçoivent aucune, et
    # c'est délibéré : il faut que l'écran ait de quoi montrer l'absence, qui est
    # le cas d'un Spark neuf.
    # SPK-98 : « alpine-demo » en reçoit une, parce qu'elle porte désormais la
    # démonstration d'une cellule COMPLÈTE sans Docker. Sans clé, elle resterait
    # fermée à tout le monde (§42.10.4) et l'écran ne pourrait pas montrer le
    # verdict qui distingue « joignable » de « capable de faire tourner une pile ».
    for spark in ("postgres-dedie", "ubuntu-24", "alpine-demo"):
        _attendu(client.post(f"/v1/sparks/{spark}/ssh-keys/poste-responsable"), 200,
                 quoi=f"attribution de la clé à « {spark} »")

    # --- Instantanés : un ancien puis un plus récent, pour que le refus de
    # restauration du §19.1 soit atteignable depuis l'interface.
    for nom in ("avant-deploiement", "apres-migration"):
        _attendu(client.post("/v1/sparks/crm-production/snapshots", json={"name": nom}),
                 201, quoi=f"instantané « {nom} »")
        compte["instantanes"] += 1

    # --- Environnement (SPK-58, docs/DAT.md §43). Les cinq situations que
    # l'écran devra distinguer, et pas une de moins : sans elles, l'onglet
    # *Environnement* se démontrerait sur un tableau vide.
    #
    # Posé AVANT l'armement de la protection : un geste de Forge devrait sinon
    # porter `accept_protected` (§43.9.5 bis), ce qui ferait du seed une
    # démonstration du refus plutôt que de la fonctionnalité.
    #
    # Aucune valeur n'est un vrai secret : ce sont des données de DÉMONSTRATION,
    # comme le mot de passe de protection plus bas. Aucun secret réel n'entre au
    # dépôt (CLAUDE.md §3).
    environnement = [
        # héritée, et jamais surchargée : l'origine « forge » se montre.
        ("forge", None, "TZ", "Europe/Paris", False),
        # héritée PUIS surchargée : c'est l'origine « overridden », celle qui
        # explique pourquoi une valeur n'est pas celle qu'on a écrite ailleurs.
        ("forge", None, "SMTP_HOST", "relais.interne.example", False),
        ("spark", "crm-production", "SMTP_HOST", "relais.crm.example", False),
        # propre au Spark : l'origine « spark ».
        ("spark", "crm-production", "APP_NAME", "crm-production", False),
        # un SECRET du Spark : l'écran n'en montre que le nom, l'empreinte et la
        # date. Sa valeur ne ressort par aucune route (§43.3).
        ("spark", "crm-production", "DATABASE_URL",
         "postgres://demo:demo@db.interne.example/crm", True),
        # un secret du CATALOGUE, coché plus bas : l'écran doit le montrer sur un
        # Spark qui ne l'a pas déclaré lui-même.
        ("forge", None, "SMTP_PASSWORD", "mot-de-passe-de-demonstration", True),
        # SPK-64 · §43.6 révisé : une entrée du catalogue que PERSONNE n'a cochée.
        # C'est l'état que l'écran doit savoir dire — « définie, ne descend nulle
        # part » —, et sans elle la démonstration ne montrerait que le cas où tout
        # est coché, donc jamais la différence que l'unité existe pour établir.
        ("forge", None, "OBJECT_STORAGE_URL", "https://s3.interne.example", False),
    ]
    for portee, spark, nom, valeur, secret in environnement:
        route = (f"/v1/env/{nom}" if portee == "forge"
                 else f"/v1/sparks/{spark}/env/{nom}")
        _attendu(client.put(route, json={"value": valeur, "secret": secret}),
                 200, quoi=f"variable « {nom} » ({portee})")
        compte["environnement"] = compte.get("environnement", 0) + 1

    # SPK-64 · §43.6 révisé : le catalogue ne descend QUE COCHÉ. Sans ces gestes,
    # `crm-production` ne verrait que ses propres entrées, et les origines
    # « forge » et « overridden » seraient inatteignables à l'écran.
    #
    # `OBJECT_STORAGE_URL` n'est cochée NULLE PART, à dessein : c'est le seul
    # moyen de montrer une entrée définie qui ne descend pas.
    for nom in ("TZ", "SMTP_HOST", "SMTP_PASSWORD"):
        _attendu(client.post(f"/v1/sparks/crm-production/env/selection/{nom}"),
                 200, quoi=f"case « {nom} » cochée sur crm-production")
        compte["environnement"] = compte.get("environnement", 0) + 1

    # --- Notes (SPK-104, docs/DAT.md §54) et propositions (SPK-105, §55).
    #
    # Les TROIS états d'une note doivent être atteignables depuis l'écran, sans
    # quoi la facette se démontrerait sur des champs vides : une note écrite
    # depuis la console, une note venue d'une PROPOSITION acceptée, et une note
    # que personne n'a écrite. Le §14.6 les distingue, et un seed qui n'en
    # montrerait qu'un rendrait la distinction invérifiable à l'œil.
    #
    # Les textes passent par la VRAIE route d'API, comme tout le reste du seed
    # (§28.3) : aucune ligne n'est écrite en base à la main.
    notes_seedees = [
        # SPK-131 · §55.9.3 : assez de lignes pour qu'une proposition y montre
        # des lignes identiques REPLIÉES — sur six lignes, tout tiendrait dans
        # le contexte, et le repli ne se verrait nulle part.
        ("crm-production", "readme",
         "# CRM de production\n\n"
         "Le CRM que l'équipe commerciale emploie tous les jours. Il porte les "
         "comptes clients et les devis ; l'arrêter arrête la facturation.\n\n"
         "## Ce qui tourne ici\n\n"
         "- Pile : une application web et sa base Postgres, en Compose.\n"
         "- Tâches planifiées : relance des devis expirés, chaque nuit à 2 h.\n"
         "- Sauvegardes : instantané quotidien, plus l'export S3 de "
         "l'application elle-même.\n\n"
         "## Qui dépend de lui\n\n"
         "- La facturation lit les devis signés chaque matin.\n"
         "- Le site vitrine interroge l'API des tarifs.\n\n"
         "## Qui prévenir\n\n"
         "- Équipe commerciale : canal #crm.\n"
         "- Astreinte technique : voir CONTRIBUTORS.md."),
        ("crm-production", "contributors",
         "## Où sont les choses\n\n"
         "- Sources : dépôt `crm`, branche `main`.\n"
         "- Pile déployée : `/srv/crm/docker-compose.yml`.\n"
         "- Configuration : `/srv/crm/config/`, montée en lecture seule.\n"
         "- Variables et secrets : `/etc/spark/env` et `/run/spark/secrets`, "
         "posés par la console — ne les éditez pas à la main.\n"
         "- Journaux applicatifs : `docker compose logs -f`."),
    ]
    for spark, note, texte in notes_seedees:
        _attendu(client.put(f"/v1/sparks/{spark}/notes/{note}",
                            json={"body": texte, "revision": 0}),
                 200, quoi=f"note « {note} » de {spark}")
        compte["notes"] = compte.get("notes", 0) + 1

    # SPK-105 · §55.5 : DEUX propositions déposées dans la cellule, et laissées
    # EN ATTENTE. C'est l'état que l'écran doit savoir montrer — celui où le
    # propriétaire a une décision à prendre. Un seed qui les accepterait
    # aussitôt ne démontrerait rien.
    #
    # Elles sont écrites comme un agent les écrit : dans le fichier `.?`, sous
    # l'en-tête que le produit y a posé. Le doublon du pilote les porte, et la
    # console les relit par le même chemin qu'en exploitation.
    from . import suggestions as suggestions_service

    propositions = [
        ("crm-production", "install",
         "## Intégrer le CRM\n\n"
         "- API REST : `https://crm.interne.example/api/v1`\n"
         "- Authentification : jeton porteur, demandé au responsable.\n"
         "- Format : JSON, pagination par `?page=` et `?per_page=`."),
        # SPK-107 · §55.3.3 : la troisième ligne est une DEMANDE — une valeur
        # que son auteur ne peut pas connaître, avec l'étiquette qui l'explique.
        # Sans elle, l'écran ne pourrait montrer ni le champ de saisie, ni le
        # bouton qui refuse tant qu'il est vide, ni une étiquette d'auteur.
        ("crm-production", "variables",
         "REDIS_URL=redis://cache:6379\n"
         "SESSION_TTL=3600\n"
         "\n"
         "# Clé d\u2019API du fournisseur de facturation : je ne peux pas la créer.\n"
         "BILLING_API_KEY=\n"),
        # SPK-112 · §55.9.2 : une proposition de routes dont UNE ligne demande
        # `clair` — la méprise qu'a commise un agent réel, qui croyait décrire sa
        # pile. Sans elle, ni la mention « proposée sans TLS », ni
        # l'avertissement, ni la case à cocher avant d'accepter ne se voient.
        ("ubuntu-24", "routes",
         "docs.example.com 8080 clair\n"
         "statut.example.com 8081\n"),
        # SPK-114 · §55.5 : une demande que le propriétaire n'a pas sous la
        # main. L'écarter doit la laisser EN ATTENTE ; sans elle, ni le reste
        # d'une acceptation partielle ni son refus explicite ne se démontrent —
        # la proposition de « crm-production » sert déjà à la saisie de SPK-107.
        ("ubuntu-24", "variables",
         "APP_ENV=production\n"
         "\n"
         "# Jeton du service de cartes, à demander au fournisseur.\n"
         "MAPS_TOKEN=\n"),
        # SPK-194, SPK-195 · §78.7 : une proposition de SORTIES, avec ses trois cas — une ligne NOUVELLE (elle ouvrira quelque chose), une ligne que le socle de la Forge ouvre DÉJÀ
        # (rien n'y sera écrit : l'écran le dit), et une ligne REFUSÉE par le serveur (une adresse du réseau privé de la Forge : elle bloque « Ajouter » tant qu'elle est retenue, et
        # reste dans la cellule pour son auteur). Sans elles, la facette « Sortie » ne montrerait jamais sa bannière, sa relecture, ni un refus nommé ligne par ligne.
        ("boutique", "firewall",
         "# Relais d'envoi des courriels de commande.\n"
         "tcp 465\n"
         "# HTTPS : déjà ouvert par le socle de la Forge.\n"
         "tcp 443\n"
         "# Un service du réseau privé de la Forge : refusé.\n"
         "tcp 80 10.77.0.20\n"),
        # SPK-185 · §75.9 : une proposition de SONDES, avec ses trois cas — une page
        # publique (valide), un SCRIPT, qui se montre avec sa commande exacte avant
        # d'être accepté, et un domaine qui n'est PAS une route du Spark, que le serveur
        # refuse ligne par ligne. Sans la troisième, l'écran ne montrerait jamais un
        # refus de validation ; sans la deuxième, jamais la commande d'un script.
        ("crm-production", "health",
         "# Page d'accueil publique du CRM.\n"
         "accueil http */5 * * * * 3 200 https://crm.example.com/\n"
         "\n"
         "# Si la base ne répond pas, le site non plus.\n"
         "base script */10 * * * * 2 0 docker compose -f /srv/crm/compose.yml exec -T db pg_isready\n"
         "\n"
         "# Le tableau de bord interne.\n"
         "interne http */5 * * * * 3 200 https://crm.interne.example/sante\n"),
    ]
    cellule = client.app.state.incus
    for spark, kind, texte in propositions:
        cellule.push_file(spark, suggestions_service.chemin(kind),
                          suggestions_service.entete(kind) + texte)
        compte["propositions"] = compte.get("propositions", 0) + 1

    # SPK-131 · §55.9.3 : une proposition qui MODIFIE une note écrite. Sans
    # elle, la seule proposition de note est celle d'INSTALL, jamais écrite :
    # l'écran n'y montrerait que des ajouts — ni ligne retirée, ni mot changé,
    # ni repli, ni retrait de l'en-tête.
    #
    # Elle est faite comme un agent la fait (§54.7) : il RELIT le README.md posé
    # dans la cellule, EN-TÊTE DU PRODUIT COMPRIS, le recopie dans son `.?` et
    # en change trois endroits — une heure corrigée, une ligne ajoutée, une
    # ligne réécrite.
    from . import notes as notes_service

    reel = cellule.pull_file("crm-production", notes_service.chemin("readme"))
    if not reel or notes_service.MARQUEUR not in reel:
        raise SeedError("le README.md de crm-production n'est pas dans la cellule, "
                        "ou sans l'en-tête du produit")
    retouches = (
        ("chaque nuit à 2 h.", "chaque nuit à 3 h."),
        ("- Le site vitrine interroge l'API des tarifs.\n",
         "- Le site vitrine interroge l'API des tarifs.\n"
         "- Le portail client lit l'état des commandes.\n"),
        ("- Astreinte technique : voir CONTRIBUTORS.md.",
         "- Astreinte technique : canal #astreinte, jour et nuit."),
    )
    for avant, apres in retouches:
        if reel.count(avant) != 1:
            raise SeedError(f"retouche du README introuvable : {avant!r}")
        reel = reel.replace(avant, apres)
    cellule.push_file("crm-production", suggestions_service.chemin("readme"), reel)
    compte["propositions"] += 1

    # SPK-196 · docs/DAT.md §78.16 : le SOCLE de la Forge porte une sortie de plus que ses quatre d'origine — l'heure (NTP) —, posée par la route
    # du produit. Elle l'est AVANT l'armement de la protection d'« analytics » : un Spark filtré protégé retient l'ouverture du socle (423, §78.16.2),
    # et c'est précisément ce que l'onglet « Sortie » montre ensuite, sans que le seed ait à le fabriquer.
    _attendu(client.post("/v1/forge/egress", json={"protocol": "udp", "ports": "123", "label": "Heure : NTP."}), 201,
             quoi="sortie ajoutée au socle de la Forge")
    compte["sorties_socle"] = 1

    # --- Un Spark PROTÉGÉ (SPK-34, docs/DAT.md §35). Sans lui, l'écran ne peut
    # montrer ni le badge, ni le refus 423, ni la confirmation de révocation qui
    # nomme les Sparks protégés. Le mot de passe est celui du manuel M8 : c'est
    # une donnée de DÉMONSTRATION, pas un secret — la protection n'est pas un
    # contrôle d'accès (§35.1), et le manuel le dit.
    #
    # « analytics » est choisi délibérément, et pas au hasard parmi les cinq :
    # c'est le seul qu'AUCUN autre parcours ne pilote. Protéger un Spark que
    # d'autres fixtures démarrent ou instantanéisent rendrait ces parcours
    # dépendants de l'ordre d'exécution — mesuré : « postgres-dedie » protégé
    # faisait échouer le parcours de l'instantané au clavier.
    #
    # Son état « pending » rend la démonstration plus parlante encore : un Spark
    # déclaré et gelé avant d'être appliqué, dont même `apply` est refusé.
    #
    # La clé lui est accordée AVANT l'armement — l'octroi étant justement refusé
    # sur un Spark protégé (§35.2). C'est ce qui rend atteignable, depuis
    # l'écran, la confirmation de révocation qui NOMME les Sparks touchés.
    # SPK-85 · §44.9 : le seed n'amorce AUCUN Spark, et c'est une décision, pas
    # un oubli. Le dossier de déploiement se démontrerait mieux sur une cellule
    # amorcée — il porterait la distribution, l'architecture et les versions —,
    # mais l'amorçage est précisément ce que les parcours de SPK-54 et SPK-76
    # viennent éprouver : un seed qui l'aurait déjà fait leur ferait constater
    # « rien n'a été fait » là où ils vérifient que ce qui manque est posé.
    # Mesuré : deux parcours d'amorçage rougissent dès que le seed amorce
    # « crm-production ».
    #
    # La démonstration complète reste atteignable en UN clic depuis l'écran —
    # « Amorcer ce Spark » —, et c'est le chemin que prennent les parcours et
    # les illustrations du dossier.
    _attendu(client.post("/v1/sparks/analytics/ssh-keys/ci-deploiement"), 200,
             quoi="attribution de la clé au futur Spark protégé")
    _attendu(client.post("/v1/sparks/analytics/protection",
                         json={"password": SEED_PROTECTION_PASSWORD}),
             200, quoi="protection de « analytics »")
    compte["proteges"] = 1

    # SPK-116 · §61.4 : des projets pour ranger ce qui précède. `postgres-dedie`
    # en porte DEUX (un Spark, plusieurs projets) ; `analytics`, protégé, est
    # rangé APRÈS l'armement — le geste n'atteint pas le Spark (§61.1) ;
    # « Archives » reste vide, pour que l'onglet d'un projet vide se voie.
    projets = {}
    for nom in ("Client Martin", "Données", "Archives"):
        projets[nom] = _attendu(client.post("/v1/projects", json={"name": nom}), 201,
                                quoi=f"création du projet « {nom} »").json()["id"]
    for spark, siens in (("crm-production", ["Client Martin"]),
                         ("postgres-dedie", ["Client Martin", "Données"]),
                         ("analytics", ["Données"])):
        _attendu(client.put(f"/v1/sparks/{spark}/projects",
                            json={"projects": [projets[n] for n in siens]}),
                 200, quoi=f"rangement de « {spark} »")
    compte["projets"] = len(projets)

    # SPK-193 · docs/DAT.md §78 : ce qui sort d'un Spark. Tous les Sparks du seed
    # sont créés par le produit, donc NÉS FILTRÉS (§78.5 bis) : le socle de la
    # Forge et leurs propres règles. « crm-production » en porte deux — une large,
    # une bornée à une adresse — pour que la liste montre les deux formes. Un
    # Spark NON filtré n'est atteignable que par la migration d'une Forge qui
    # existait : aucune route ne le produit, et le seed ne le fabrique pas (§28.3).
    for regle in ({"protocol": "tcp", "ports": "587", "label": "Relais SMTP du fournisseur de messagerie."},
                  {"protocol": "tcp", "ports": "5432", "destination": "203.0.113.10/32",
                   "label": "Base de données gérée, une seule adresse."}):
        _attendu(client.post("/v1/sparks/crm-production/egress", json=regle), 201,
                 quoi=f"sortie {regle['protocol']} {regle['ports']} de « crm-production »")
    compte["sorties"] = 2

    # SPK-133 · §43.5.3 : une cellule qui a démarré HORS du produit — un
    # `reboot` tapé dedans. Aucun chemin du produit ne le produit, par
    # définition : relancer la cellule dans le pilote EST la reproduction de
    # l'évènement, comme la cellule disparue d'« orphelin ». Ce qui suit est le
    # vrai veilleur : il relève le PID, repose le fichier des secrets et écrit
    # la ligne du runtime que le journal de la Forge montre.
    veilleur = client.app.state.veilleur
    veilleur.un_passage()
    incus.demarrer_hors_produit("crm-production")
    passage = veilleur.un_passage()
    if not passage or passage["hors_produit"] != ["crm-production"]:
        raise SeedError("le veilleur n'a pas repris le démarrage hors du produit "
                        f"de « crm-production » : {passage!r}")
    compte["demarrages_hors_produit"] = 1

    return compte


def _historiser(config: Config, heures: float = 6.0) -> int:
    """Constitue l'historique d'usage de la pile de développement (SPK-93).

    @spec docs/BACKLOG.md#SPK-93 · docs/DAT.md §52.10 (le profil du doublon),
          §52.9 (l'historien ne remplit pas le passé) · CLAUDE.md §8

    **Pourquoi il faut le faire, et pourquoi ce n'est pas une trace fabriquée.**
    L'historien ne remplit jamais le passé (§52.9) : sur une pile fraîche, les
    écrans de supervision restent vides pendant des minutes, et aucune capture
    n'est possible. Le seed produit donc l'historique par le **vrai** écrivain —
    `historian.ecrire` —, alimenté par le **vrai** module de taux, sur des états
    rendus par le **doublon** à des instants passés. Aucune ligne n'est
    fabriquée à la main.

    Ce que cela vaut, et ne vaut pas : la FORME est celle que produira la Forge,
    et c'est ce que les écrans doivent éprouver. Les valeurs, elles, ne mesurent
    rien — le §12 est inchangé.

    Les Sparks ARRÊTÉS reçoivent leurs lignes aussi, sans mesure : c'est le cas
    du §52.3 que la pile doit pouvoir montrer, et il est le plus facile à rendre
    de travers.
    """
    # Le registre est celui de la CONFIGURATION reçue, jamais celui de
    # l'environnement : les preuves passent un chemin temporaire, et relire
    # l'environnement ferait écrire dans /var/lib/sparkd depuis un test.
    connection = connect(config.database)
    try:
        sparks = connection.execute(
            "SELECT id, name, state, incus_name, storage_bytes FROM spark "
            "ORDER BY name"
        ).fetchall()
        pas = 15.0
        tics = int(heures * 3600 / pas)
        depart = datetime.now(timezone.utc) - timedelta(seconds=tics * pas)
        rates = metrics.RateTracker()
        lignes: list[dict] = []

        for tic in range(tics):
            instant = depart + timedelta(seconds=tic * pas)
            horodatage = instant.isoformat(timespec="seconds")
            for spark in sparks:
                vide = {
                    "spark_id": spark["id"], "sampled_at": horodatage,
                    "state": spark["state"], "window_seconds": None,
                    **{colonne: None for colonne in historian.MESURES},
                }
                if spark["state"] != "running" or not spark["incus_name"]:
                    lignes.append(vide)
                    continue
                # Le doublon rend l'état d'une cellule qui tourne depuis `tic`
                # cadences. Le taux est calculé par le module du §20, sur la
                # même fenêtre que celle de l'historien.
                # Le meme temps que celui du pilote en marche (§52.10) : sans
                # cette continuite, l'historique du seed et les releves qui le
                # suivent formeraient une marche que rien n'a produite.
                # Le quota du Spark est passe au doublon, comme le pilote en
                # marche le fait. VU A L'ECRAN le 2026-09-08 : sans lui, le
                # doublon retombait sur sa taille par defaut et l'historique
                # sautait de 2,3 a 9,1 Gio au premier releve vivant — une marche
                # que rien n'avait produite, exactement ce que le §52.10
                # reproche a une origine de temps mal ancree.
                etat = etat_simule(spark["incus_name"],
                                   instant.timestamp() - PROFIL_ORIGINE,
                                   spark["storage_bytes"])
                taux = rates.observe(
                    spark["id"],
                    metrics.read_sample(etat, now=tic * pas))
                memoire, disque = metrics.instantanees(etat)
                lignes.append({
                    **vide,
                    "window_seconds": taux["window_seconds"],
                    "cpu_used": taux["cpu"],
                    "memory_bytes": memoire,
                    "disk_bytes": disque,
                    "net_rx_bps": taux["network_rx_bps"],
                    "net_tx_bps": taux["network_tx_bps"],
                })

        historian.ecrire(connection, lignes)
        return len(lignes)
    finally:
        connection.close()


def verify(client: TestClient) -> None:
    """Vérifie que le seed a produit ce que le §28.5 annonce.

    Un seed qui échoue à moitié laisserait des écrans vides sans que rien ne le
    signale : ce contrôle transforme un jeu de données incomplet en erreur.
    """
    etats = {s["name"]: s["state"] for s in client.get("/v1/sparks").json()["sparks"]}
    attendus = {"crm-production": "running", "boutique": "stopped",
                "postgres-dedie": "running", "analytics": "pending",
                "site-vitrine": "error"}
    for nom, etat in attendus.items():
        if etats.get(nom) != etat:
            raise SeedError(f"« {nom} » devrait être « {etat} », il est « {etats.get(nom)} »")

    # SPK-110 · §58.8 : le réseau de démonstration porte ses deux membres, et
    # les membres se voient depuis leur dossier — sans quoi la facette Réseau
    # n'aurait rien à montrer.
    backoffice = _attendu(client.get("/v1/networks/backoffice"), 200,
                          quoi="réseau privé « backoffice »").json()
    membres = sorted(m["spark"] for m in backoffice["members"])
    if membres != ["crm-production", "postgres-dedie"]:
        raise SeedError(f"« backoffice » devrait relier crm-production et postgres-dedie, pas {membres}")

    # SPK-116 · §61.4 : les onglets de projet ont de quoi montrer — un projet
    # à deux Sparks, un Spark dans deux projets, un projet vide.
    rangement = {p["name"]: p["sparks"] for p in _attendu(
        client.get("/v1/projects"), 200, quoi="projets").json()["projects"]}
    if rangement != {"Archives": [], "Client Martin": ["crm-production", "postgres-dedie"],
                     "Données": ["analytics", "postgres-dedie"]}:
        raise SeedError(f"les projets de démonstration ne sont pas ceux annoncés : {rangement}")

    # SPK-109 · §57.3 : exactement UNE cellule « non encore isolée », nommée —
    # sans elle, le geste « Isoler le parc » n'aurait rien à montrer.
    isolation = _attendu(client.get("/v1/forge/isolation"), 200,
                         quoi="état d'isolation").json()
    en_attente = sorted(s["name"] for s in isolation["sparks"] if s["isolated"] is False)
    if en_attente != ["boutique"]:
        raise SeedError(f"le seed doit laisser « boutique » seule non isolée, pas {en_attente}")

    # SPK-58 · §43.9.4 : les TROIS origines doivent être atteignables depuis
    # l'écran. Il en manquerait une que la démonstration serait muette sur le
    # point le plus difficile à expliquer — d'où vient une valeur.
    env_crm = client.get("/v1/sparks/crm-production/env").json()["env"]
    origines = {e["origin"] for e in env_crm}
    if not {"forge", "spark", "overridden"} <= origines:
        raise SeedError(
            "l'environnement seedé doit couvrir les trois origines, il n'en "
            f"couvre que {sorted(origines)}")
    # SPK-64 : une entrée du catalogue que personne n'a cochée doit exister, et
    # NE PAS apparaître chez le Spark. C'est la propriété que l'unité établit ;
    # un seed qui ne la montrerait pas laisserait l'écran sans le cas.
    catalogue = client.get("/v1/env").json()["env"]
    orphelines = [e for e in catalogue if e.get("selected_by") == 0]
    if not orphelines:
        raise SeedError(
            "aucune entrée du catalogue n'est laissée non cochée : l'écran ne "
            "pourrait pas montrer une entrée qui ne descend nulle part (§43.6)")
    if any(e["name"] == orphelines[0]["name"] for e in env_crm):
        raise SeedError(
            f"« {orphelines[0]['name']} » n'est cochée nulle part et apparaît "
            "pourtant chez crm-production : le catalogue descend tout seul")

    # SPK-104 · §54.10 : les TROIS états d'une note doivent être atteignables.
    # Un seed qui n'en montrerait qu'un rendrait la distinction du §14.6
    # invérifiable à l'œil — « personne n'a écrit » ressemble alors à « vide ».
    notes = client.get("/v1/sparks/crm-production/notes").json()["notes"]
    par_id = {n["id"]: n for n in notes}
    if not par_id["readme"]["written"] or par_id["readme"]["origin"] != "console":
        raise SeedError(
            "« readme » de crm-production devrait être écrite depuis la console")
    if par_id["install"]["written"]:
        raise SeedError(
            "« install » de crm-production doit rester NON écrite : c'est le seul "
            "moyen de montrer à l'écran qu'une note peut n'avoir jamais servi")

    # SPK-105 · §55.5 : deux propositions EN ATTENTE, et elles le restent. Les
    # lire ne les consomme pas — c'est la règle que le seed doit démontrer.
    vues = client.get("/v1/sparks/crm-production/suggestions").json()
    en_attente = {s["kind"] for s in vues["suggestions"] if s["present"]}
    if {"install", "variables", "readme"} - en_attente:
        raise SeedError(
            "les trois propositions déposées dans la cellule devraient être en "
            f"attente ; seules {sorted(en_attente)} le sont")
    # SPK-131 · §55.9.3 : la proposition de README porte l'en-tête recopié, et
    # ce que l'acceptation écrirait ne le porte pas — c'est ce que la colonne de
    # droite doit montrer.
    readme_propose = next(s for s in vues["suggestions"] if s["kind"] == "readme")
    from . import notes as notes_service
    if (notes_service.MARQUEUR not in readme_propose["body"]
            or notes_service.MARQUEUR in readme_propose["replacement"]
            or "chaque nuit à 3 h." not in readme_propose["replacement"]):
        raise SeedError("la proposition de README de crm-production devrait porter "
                        "l'en-tête recopié, et son remplacement en être privé")
    # Relue une seconde fois : elle doit TOUJOURS être là (§55.5).
    encore = client.get("/v1/sparks/crm-production/suggestions").json()
    if {s["kind"] for s in encore["suggestions"] if s["present"]} != en_attente:
        raise SeedError("consulter une proposition l'a consommée : §55.5 violé")

    # SPK-194, SPK-195 · §78.7 : la proposition de SORTIES de « boutique » attend, avec ses trois lignes (une nouvelle, une déjà ouverte par le socle, une refusée).
    sorties_boutique = next(
        s for s in client.get("/v1/sparks/boutique/suggestions").json()["suggestions"]
        if s["kind"] == "firewall")
    if not sorties_boutique["present"] or "tcp 465" not in sorties_boutique["body"]:
        raise SeedError("la proposition de sorties de « boutique » devrait attendre, avec « tcp 465 »")

    # SPK-196 · §78.16 : le socle porte la sortie ajoutée par le seed (origine console), et l'ouvrir de nouveau est refusé en 423 — le serveur
    # nomme « analytics », protégé et filtré. Ce n'est pas un état fabriqué : c'est ce que la route répond à la requête d'un propriétaire.
    socle = client.get("/v1/forge/egress").json()
    if not any(r["protocol"] == "udp" and r["ports"] == "123" and r["origin"] == "console" for r in socle["rules"]):
        raise SeedError("le socle devrait porter la sortie `udp 123` posée par la console")
    if "analytics" not in socle["sparks"]["protected_filtered"]:
        raise SeedError("« analytics » devrait être protégé ET filtré : il retient l'ouverture du socle")
    refus = client.post("/v1/forge/egress", json={"protocol": "tcp", "ports": "8443", "label": "Une sortie refusée."})
    if refus.status_code != 423 or "analytics" not in refus.json()["detail"]["sparks"]:
        raise SeedError(f"ouvrir le socle devrait être refusé en 423 et nommer « analytics » ({refus.status_code})")

    # SPK-112 · §55.9.2, §18.3 quater : la proposition de routes attend, et une
    # de ses lignes demande `clair` ; une route en clair existe hors d'un Spark
    # protégé, pour que « Activer le TLS » aboutisse ailleurs que sur un refus.
    routes_ubuntu = next(
        s for s in client.get("/v1/sparks/ubuntu-24/suggestions").json()["suggestions"]
        if s["kind"] == "routes")
    if not routes_ubuntu["present"] or " clair" not in routes_ubuntu["body"]:
        raise SeedError("la proposition de routes d'« ubuntu-24 » devrait attendre, "
                        "avec une ligne en clair")
    # SPK-114 · §55.5 : une demande sans valeur attend, à côté d'une valeur.
    variables_ubuntu = next(
        s for s in client.get("/v1/sparks/ubuntu-24/suggestions").json()["suggestions"]
        if s["kind"] == "variables")
    if not variables_ubuntu["present"] or "MAPS_TOKEN=" not in variables_ubuntu["body"]:
        raise SeedError("la proposition de variables d'« ubuntu-24 » devrait "
                        "attendre, avec une valeur demandée")
    proteges_ = {s["name"] for s in client.get("/v1/sparks").json()["sparks"]
                 if s.get("protected")}
    if not any(not r["tls"] and r["spark_name"] not in proteges_
               for r in client.get("/v1/ingress").json()["routes"]):
        raise SeedError("aucune route en clair sur un Spark non protégé : « Activer "
                        "le TLS » ne pourrait aboutir nulle part")

    # SPK-85 · §44.9 : le dossier doit être LISIBLE sur un Spark seedé, y compris
    # avant tout amorçage — c'est justement l'état où l'on prépare un
    # déploiement. Un 409 ici signifierait que l'écran ne montre rien.
    dossier = client.get("/v1/sparks/crm-production/briefing")
    if dossier.status_code != 200:
        raise SeedError(
            f"le dossier de « crm-production » répond {dossier.status_code} ; "
            "il devrait être lisible")
    # §44.9.3 : la propriété qui compte plus que toutes les autres. Elle est
    # vérifiée ICI, sur des secrets réellement posés, et pas seulement en test.
    valeurs = [e["value"] for e in client.get("/v1/env").json()["env"]
               if e["is_secret"]]
    if any(valeurs):
        raise SeedError("le catalogue rend une valeur de secret")
    for secrete in ("DATABASE_URL", "SMTP_PASSWORD"):
        if secrete not in dossier.json()["markdown"]:
            raise SeedError(
                f"le dossier ne nomme pas le secret « {secrete} » : la pile ne "
                "saurait pas quelles variables elle recevra")

    secrets = [e for e in env_crm if e["is_secret"]]
    if not secrets:
        raise SeedError("aucun secret seedé : l'écran ne pourrait pas montrer "
                        "un champ en écriture seule ni une empreinte")
    if any(e["value"] is not None for e in secrets):
        raise SeedError("un secret seedé rend sa valeur : le §43.3 est violé")

    routes = client.get("/v1/ingress").json()["routes"]
    if not any(r["applied_at"] for r in routes):
        raise SeedError("aucune route appliquée")
    if not any(not r["applied_at"] for r in routes):
        raise SeedError("aucune route non appliquée : le badge du §18.5 serait invisible")
    # SPK-130 · §18.7 : le diagnostic, PAR L'API, comme la console le lira.
    releve = client.get("/v1/ingress/diagnostic",
                        params={"spark": "crm-production"}).json().get("routes", {})
    crm = releve.get("crm.example.com", {})
    if (crm.get("caddy", {}).get("state") != "served"
            or crm.get("certificate", {}).get("state") != "valid"):
        raise SeedError(f"crm.example.com devrait être servie, certificat valide : {crm}")
    vip = releve.get("vip.boutique.example.com", {})
    if vip.get("certificate", {}).get("state") != "invalid":
        raise SeedError("vip.boutique.example.com devrait présenter un certificat "
                        "invalide : l'écran ne pourrait pas montrer ce badge")

    resultats = {e["result"] for e in client.get("/v1/audit?limit=500").json()["entries"]}
    for attendu in ("ok", "denied", "error"):
        if attendu not in resultats:
            raise SeedError(f"le journal d'audit ne porte aucun « {attendu} »")

    if len(client.get("/v1/sparks/crm-production/snapshots").json()["snapshots"]) < 2:
        raise SeedError("moins de deux instantanés : le refus du §19.1 serait inatteignable")

    # SPK-34 : sans Spark protégé, ni le badge, ni le refus 423, ni la
    # confirmation de révocation qui NOMME les Sparks touchés ne sont
    # atteignables depuis l'écran.
    sparks = {s["name"]: s for s in client.get("/v1/sparks").json()["sparks"]}
    proteges = [n for n, s in sparks.items() if s.get("protected")]
    if not proteges:
        raise SeedError("aucun Spark protégé : le §35 serait invisible à l'écran")
    if all(s.get("protected") for s in sparks.values()):
        raise SeedError("tous les Sparks sont protégés : l'écart ne se verrait plus")
    # Et la protection MORD réellement : une commande y est refusée en 423.
    refus = client.post(f"/v1/sparks/{proteges[0]}/stop")
    if refus.status_code != 423:
        raise SeedError(
            f"« {proteges[0]} » est marqué protégé mais accepte une commande "
            f"({refus.status_code}) : le badge mentirait")


def _verifier_sla(client: TestClient) -> None:
    """Les trois SLA sont dans l'état que les écrans doivent montrer (SPK-182)."""
    actif = _attendu(client.get("/v1/sparks/crm-production/sla"), 200, quoi="SLA actif").json()
    if not actif["enabled"] or actif["last_status"] != "ok":
        raise SeedError(f"le SLA de « crm-production » devait être actif et sain : {actif}")
    liste = _attendu(client.get("/v1/sparks/crm-production/snapshots"), 200,
                     quoi="instantanés de « crm-production »").json()["snapshots"]
    origines = [x["origin"] for x in liste]
    if origines.count("manual") != 2 or origines.count("sla") != 5:
        raise SeedError(
            "« crm-production » devait porter ses 2 instantanés manuels et 5 instantanés "
            f"SLA (la rétention en a supprimé un) : {origines}")
    suspendu = _attendu(client.get("/v1/sparks/ubuntu-24/sla"), 200, quoi="SLA suspendu").json()
    if suspendu["enabled"] or suspendu["next_run_at"] is not None or suspendu["snapshots"]["count"] < 1:
        raise SeedError(f"le SLA d'« ubuntu-24 » devait être suspendu, avec des instantanés : {suspendu}")
    echec = _attendu(client.get("/v1/sparks/orphelin/sla"), 200, quoi="SLA en échec").json()
    if echec["last_status"] != "error" or not echec["last_error"]:
        raise SeedError(f"le SLA d'« orphelin » devait être en échec, avec sa raison : {echec}")


def _declarer_sante(app, config: Config) -> dict[str, int]:
    """Les sondes de santé de démonstration (SPK-184, docs/DAT.md §75), par le VRAI chemin.

    @spec docs/BACKLOG.md#SPK-184 · docs/DAT.md §75.12 (le seed pose les états que l'écran
          doit montrer par le même fil, jamais par une écriture directe) · CLAUDE.md §8

    Les sondes sont posées par `health.poser` et relevées par le fil lui-même — `un_pas`,
    horloge injectée sur l'heure écoulée —, contre les doublons que le seed déclare (la
    sonde HTTPS d'un nom, le script d'une cellule). Les états sont donc ceux de la Forge :

    - **sain** : `api`, `donnees` ;
    - **instable** : `vitrine`, deux échecs sur un seuil de VINGT. Le seuil est haut pour que
      l'état tienne : le fil continue de relever, et un seuil de 3 ferait basculer la sonde
      en panne cinq minutes après le démarrage de la pile ;
    - **en panne** : `sauvegarde`, un script qui rend 2 — seuil 1 ;
    - **arrêté** : `stock`, sur « boutique », qui est arrêté.
    """
    maintenant = datetime.now(timezone.utc).replace(microsecond=0)
    sante = app.state.sante
    sondes = app.state.sondes
    connection = connect(config.database)

    def spark(nom: str) -> dict:
        return dict(connection.execute("SELECT * FROM spark WHERE name = ?", (nom,)).fetchone())

    def sonde(nom_spark: str, nom: str, **definition) -> None:
        health.poser(connection, spark(nom_spark),
                     {"name": nom, "schedule": "*/5 * * * *", **definition},
                     now=maintenant - timedelta(minutes=60))
        connection.commit()

    try:
        sonde("crm-production", "api", kind="http", target="https://crm.example.com/healthz",
              expected=200, threshold=3)
        sonde("crm-production", "donnees", kind="script", target="true", expected=0, threshold=2)
        sonde("crm-production", "vitrine", kind="http",
              target="https://vip.boutique.example.com/", expected=200, threshold=20)
        sonde("crm-production", "sauvegarde", kind="script", target="exit 2", expected=0,
              threshold=1)
        sonde("boutique", "stock", kind="script", target="true", expected=0, threshold=3)

        # Douze relevés, un toutes les cinq minutes, sur l'heure écoulée. `vitrine` répond
        # jusqu'au dixième, puis échoue deux fois.
        for rang in range(12):
            if rang == 10:
                sondes.poser("vip.boutique.example.com", sante={"status": 503})
            instant = maintenant - timedelta(minutes=60) + timedelta(minutes=5 * rang)
            if sante.un_pas(instant) is None:
                raise SeedError(f"le fil de santé a échoué à {instant.isoformat()}")
        return {"sante": 5}
    finally:
        connection.close()


def _verifier_sante(client: TestClient) -> None:
    """Les cinq sondes sont dans l'état que l'écran doit montrer (SPK-184)."""
    crm = {c["name"]: c for c in _attendu(
        client.get("/v1/sparks/crm-production/health"), 200, quoi="santé de « crm-production »"
    ).json()["checks"]}
    attendus = {"api": "healthy", "donnees": "healthy", "vitrine": "unstable", "sauvegarde": "down"}
    obtenus = {nom: crm[nom]["state"] for nom in attendus if nom in crm}
    if obtenus != attendus:
        raise SeedError(f"états de santé de « crm-production » : attendu {attendus}, obtenu {obtenus}")
    if crm["vitrine"]["consecutive_failures"] != 2 or len(crm["api"]["results"]) < 10:
        raise SeedError("« vitrine » devait compter 2 échecs, et « api » une frise d'au moins 10 relevés")
    stock = _attendu(client.get("/v1/sparks/boutique/health"), 200, quoi="santé de « boutique »").json()
    if [c["state"] for c in stock["checks"]] != ["stopped"]:
        raise SeedError(f"la sonde de « boutique » devait être arrêtée : {stock}")


def _declarer_sla(app, config: Config) -> dict[str, int]:
    """Les SLA de démonstration (SPK-182, docs/DAT.md §74), produits par le VRAI chemin.

    @spec docs/BACKLOG.md#SPK-182 · docs/DAT.md §74.13 (le seed pose un SLA et ses
          instantanés par le même planificateur, à des instants simulés, jamais par
          une écriture directe) · CLAUDE.md §8

    **Aucune ligne n'est fabriquée à la main.** Les politiques sont posées par
    `sla.programmer`, les instantanés par le planificateur lui-même — `un_pas`, avec
    une horloge injectée sur des instants passés —, et la rétention est appliquée par
    la même fonction que celle de la Forge. Les noms `SLA_AAAAMMJJ-HHMMSS` et les
    dates de création sont donc ceux que la Forge produira.

    Trois situations, pas une de moins : un SLA **actif** dont la rétention a déjà
    supprimé ; un SLA **suspendu** ; un SLA en **échec**, et celui-là est authentique :
    la cellule d'« orphelin » a disparu hors du produit (SPK-52), la prise échoue donc
    par le vrai chemin d'erreur, à chaque occurrence, sans qu'on la simule.
    """
    maintenant = datetime.now(timezone.utc).replace(microsecond=0)
    plan = app.state.planificateur_sla
    incus = app.state.incus
    connection = connect(config.database)

    def spark(nom: str) -> dict:
        return dict(connection.execute("SELECT * FROM spark WHERE name = ?", (nom,)).fetchone())

    def pas(instant: datetime) -> list[dict]:
        rendus = plan.un_pas(instant, retention=False)
        if rendus is None:
            raise SeedError(f"le planificateur du SLA a échoué à {instant.isoformat()}")
        return rendus

    try:
        # 1. Actif : une prise chaque jour à 02:00 UTC, sept jours et au plus cinq
        #    instantanés. Six prises sont rejouées : la rétention par nombre a donc DÉJÀ
        #    supprimé la plus ancienne, et l'écran peut le montrer.
        debut = (maintenant - timedelta(days=6)).replace(hour=1, minute=0, second=0)
        sla.programmer(connection, spark("crm-production"), incus, schedule="0 2 * * *",
                       retention_days=7, retention_count=5, now=debut)
        connection.commit()
        for jours in range(6, -1, -1):
            instant = (maintenant - timedelta(days=jours)).replace(hour=2, minute=0, second=5)
            if instant <= maintenant:
                if [r["resultat"] for r in pas(instant)] != ["ok"]:
                    raise SeedError("la prise SLA de « crm-production » devait réussir")

        # 2. Suspendu : une prise par semaine, le dimanche à 03:00 UTC. Au moins une
        #    prise est rejouée avant la pause : un SLA suspendu sans rien d'autre à
        #    montrer n'éprouverait pas ce qu'une pause GÈLE.
        sla.programmer(connection, spark("ubuntu-24"), incus, schedule="0 3 * * 0",
                       retention_days=30, retention_count=None,
                       now=maintenant - timedelta(days=8))
        connection.commit()
        due = sla._lire_iso(sla.lire(connection, spark("ubuntu-24")["id"])["next_run_at"])
        while due + timedelta(seconds=5) <= maintenant:
            pas(due + timedelta(seconds=5))
            due = sla._lire_iso(sla.lire(connection, spark("ubuntu-24")["id"])["next_run_at"])
        sla.basculer(connection, spark("ubuntu-24"), enabled=False, now=maintenant)
        connection.commit()

        # 3. En échec : la cellule d'« orphelin » n'existe plus (SPK-52).
        sla.programmer(connection, spark("orphelin"), incus, schedule="0 * * * *",
                       retention_days=None, retention_count=3,
                       now=maintenant - timedelta(hours=2))
        connection.commit()
        due = sla._lire_iso(sla.lire(connection, spark("orphelin")["id"])["next_run_at"])
        if [r["resultat"] for r in pas(due + timedelta(seconds=5))] != ["error"]:
            raise SeedError("la prise SLA d'« orphelin » devait échouer : sa cellule est perdue")
        connection.commit()
        return {"sla": 3}
    finally:
        connection.close()


#: SPK-161 · docs/DAT.md §67.13 : le S3 de développement est un vrai S3 local (MinIO, `scripts/dev.sh`). Ces
#: identifiants sont JETABLES : ils ne valent que sur la boucle locale d'un MinIO éphémère, et aucun secret
#: réel n'entre ici (CLAUDE.md §3). Le mot de passe de garde de la sauvegarde l'est aussi.
S3_DEV_ACCES = "spark-dev-s3"
S3_DEV_SECRET = "spark-dev-s3-secret-local"
S3_DEV_BUCKET = "spark-dev"
S3_DEV_REGION = "us-east-1"
MOT_DE_GARDE_DEV = "spark-dev-garde-sauvegarde"


def preparer_bucket(url: str, acces: str = S3_DEV_ACCES, secret: str = S3_DEV_SECRET) -> None:
    """Crée le bucket de développement s'il n'existe pas : un MinIO éphémère redémarre VIDE.

    `scripts/dev.sh` l'appelle à chaque démarrage du S3 local, seed ou pas : le registre peut garder sa
    destination d'un jour à l'autre, le bucket, lui, disparaît avec le conteneur.
    """
    from . import destination_s3 as s3

    reglages = s3.Reglages(endpoint_url=url, region=S3_DEV_REGION, bucket=S3_DEV_BUCKET, access_key_id=acces,
                           secret_access_key=secret, addressing="path")
    try:
        s3.creer_client(reglages).create_bucket(Bucket=S3_DEV_BUCKET)
    except Exception as erreur:  # noqa: BLE001
        if "BucketAlreadyOwnedByYou" not in str(erreur):
            raise SeedError(f"sauvegarde : le bucket « {S3_DEV_BUCKET} » n'a pas pu être préparé sur {url} — "
                            f"{s3.caviarder(erreur, reglages)}") from erreur


def _declarer_sauvegarde(client: TestClient, url: str, acces: str, secret: str) -> dict[str, int]:
    """La destination de sauvegarde, par la MÊME API que l'écran, contre un vrai S3 (SPK-161, §67.13).

    Rien n'est fabriqué : la batterie V1–V12 est jouée contre le S3, la clé de sauvegarde est celle que
    l'API génère, et elle est retapée comme le ferait le propriétaire. Une destination qui échoue ARRÊTE le
    seed avec la cause — un jeu de données partiel, signalé nulle part, ferait mentir les captures.
    """
    preparer_bucket(url, acces, secret)         # un MinIO neuf n'a pas de bucket : le seed le prépare
    rendu = _attendu(client.put("/v1/backup/target", json={
        "password": MOT_DE_GARDE_DEV, "endpoint_url": url, "region": S3_DEV_REGION, "bucket": S3_DEV_BUCKET,
        "addressing": "path", "access_key_id": acces, "secret_access_key": secret}),
        200, quoi="sauvegarde : la destination de développement").json()
    _attendu(client.post("/v1/backup/target/key/confirm", json={"password": MOT_DE_GARDE_DEV, "key": rendu["cle"]}),
             200, quoi="sauvegarde : la confirmation de la clé")
    if client.get("/v1/backup/target").json()["state"] != "saine":
        raise SeedError("sauvegarde : la destination de développement devrait être saine après la confirmation")
    return {"sauvegarde": 1}


def _declarer_marques_de_sauvegarde(app, client: TestClient) -> dict[str, int]:
    """De quoi montrer chaque marque de l'onglet Instantanés (SPK-164, docs/DAT.md §67.8) — par les VRAIS chemins.

    @spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8, §28.3 (les mêmes chemins que l'application) · CLAUDE.md §8

    Rien n'est écrit en base : une génération est PRODUITE par le fil de la Forge (ici, l'instance en cours du seed, pas
    le fil du serveur de développement), une panne est INJECTÉE dans le double d'Incus puis consommée — la génération échoue
    par la route qui échouerait en production —, un Spark est vraiment détruit. La finalisation de la destination a demandé,
    comme en production, une génération pour **chaque** Spark à instantané non couvert : le seed les sert toutes d'abord.
    Ce que le registre montre ensuite :

    - **✓ sauvegardé** et **✗ planifié** sur `crm-production` : ses deux instantanés d'origine sont couverts par une
      génération validée, le troisième, pris ensuite, attend les dix minutes de calme ;
    - **✗ échec** sur `boutique` : l'export a échoué (cause `export`), la reprise est à 5 minutes — le fil du serveur de
      développement la rejouera, et la croix deviendra ✓ : c'est le comportement réel, pas une simulation figée ;
    - un **Spark détruit, récupérable** : `archive-ete`, dont la dernière sauvegarde survit à sa destruction (§67.5) — l'inventaire le compte au bandeau
      « 2 Sparks sauvegardés ne sont pas sur cette Forge » (avec celui de la seconde Forge, ci-dessous) ;
    - **une ancienne génération conservée** sur `crm-production` (un instantané sauvegardé puis détruit en local : elle est seule à le porter) et **une
      vérification en profondeur** conforme de sa dernière génération (SPK-165) ; un travail en attente pour `boutique` (la reprise de son échec).

    **Ce que le seed ne montre PAS** : « sauvegarde en cours ». Un export simulé dure des millisecondes, et rien ne le
    retiendrait jusqu'à l'ouverture de l'écran sans fabriquer un état ; le parcours E2E le montre en ralentissant réellement
    l'envoi.
    """
    incus, generateur = app.state.incus, app.state.generateur
    generateur._coutures = {**generateur._coutures, "espace_libre": lambda: 10**15}   # le disque de la machine de développement n'est pas le sujet
    incus.export_octets = 3 * MIO
    validees = 0

    def servir() -> list[dict]:
        """Sert au fil de la Forge TOUT ce qui est dû, la plus ancienne demande d'abord."""
        rendus: list[dict] = []
        for _ in range(50):
            resultat = generateur.un_pas()
            if resultat is None:
                return rendus
            rendus.append(resultat)
        raise SeedError("sauvegarde : le fil de la Forge n'a pas fini de servir les demandes du seed")

    def produire(nom: str) -> dict:
        """« Sauvegarder maintenant », puis le fil : la génération du Spark nommé (seule demande due)."""
        _attendu(client.post(f"/v1/sparks/{nom}/backup"), 202, quoi=f"sauvegarde : la demande de « {nom} »")
        rendus = servir()
        if len(rendus) != 1:
            raise SeedError(f"sauvegarde : la génération de « {nom} » devait être la seule due : {rendus}")
        return rendus[0]

    try:
        # ✓ : la finalisation a demandé une génération pour chaque Spark à instantané non couvert.
        premiers = servir()
        validees += sum(1 for r in premiers if r.get("etat") == "validee")
        if validees < 1:
            raise SeedError(f"sauvegarde : la finalisation devait faire sauvegarder « crm-production » : {premiers}")
        # Une ANCIENNE GÉNÉRATION CONSERVÉE (§67.2, SPK-165) : un instantané pris, sauvegardé, puis détruit en local — la génération suivante ne le porte
        # plus, l'ancienne n'est pas supprimée (elle est seule à le porter). C'est ce que l'inventaire montre avec « Porte seule » et les octets retenus.
        _attendu(client.post("/v1/sparks/crm-production/snapshots", json={"name": "point-intermediaire"}), 201,
                 quoi="sauvegarde : l'instantané qui sera détruit")
        validees += 1 if produire("crm-production").get("etat") == "validee" else 0
        _attendu(client.delete("/v1/sparks/crm-production/snapshots/point-intermediaire"), 200, quoi="sauvegarde : la destruction locale de l'instantané")
        validees += 1 if produire("crm-production").get("etat") == "validee" else 0
        # Une VÉRIFICATION EN PROFONDEUR de la dernière génération, par le même fil : un résultat daté, lu sur la génération.
        _attendu(client.post("/v1/sparks/crm-production/backup/verify-deep", json={}), 202, quoi="sauvegarde : la vérification en profondeur")
        profonde = servir()
        if len(profonde) != 1 or profonde[0].get("etat") != "verifiee" or not profonde[0].get("ok"):
            raise SeedError(f"sauvegarde : la vérification en profondeur de « crm-production » devait être conforme : {profonde}")
        # ✗ planifié : un instantané PRIS APRÈS, que le calme de dix minutes retient.
        _attendu(client.post("/v1/sparks/crm-production/snapshots", json={"name": "apres-mise-a-jour"}), 201,
                 quoi="sauvegarde : l'instantané pris après la sauvegarde")

        # ✗ échec : l'export de « boutique » est refusé par Incus — la panne est injectée, puis consommée.
        _attendu(client.post("/v1/sparks/boutique/snapshots", json={"name": "avant-soldes"}), 201,
                 quoi="sauvegarde : l'instantané de « boutique »")
        incus.fail_next["export_instance"] = "Incus a refusé l'export (panne injectée par le seed)."
        echec = produire("boutique")
        if echec.get("etat") != "echouee":
            raise SeedError(f"sauvegarde : la génération de « boutique » devait échouer pour être démontrée : {echec}")

        # Un Spark détruit, dont la dernière sauvegarde reste.
        _attendu(client.post("/v1/sparks", json={"name": "archive-ete", "image": "images:debian/13", "cpu_mode": "shared",
                                                  "cpu_reservation": 0.25, "memory_bytes": 256 * MIO, "storage_bytes": 2 * GIO,
                                                  "network_bps": 10 * MBIT}), 201, quoi="sauvegarde : le Spark à détruire")
        _attendu(client.post("/v1/sparks/archive-ete/apply"), 200, quoi="sauvegarde : l'application du Spark à détruire")
        _attendu(client.post("/v1/sparks/archive-ete/snapshots", json={"name": "dernier-etat"}), 201,
                 quoi="sauvegarde : l'instantané du Spark à détruire")
        validee = produire("archive-ete")
        if validee.get("etat") != "validee":
            raise SeedError(f"sauvegarde : « archive-ete » devait être sauvegardé avant sa destruction : {validee}")
        validees += 1
        detruit = _attendu(client.post("/v1/sparks/archive-ete/delete"), 200, quoi="sauvegarde : la destruction du Spark").json()
        if not detruit.get("last_backup"):
            raise SeedError("sauvegarde : la destruction aurait dû nommer la dernière sauvegarde du Spark détruit")
    finally:
        incus.export_octets = 0
        incus.fail_next.pop("export_instance", None)

    # `crm-production` porte aussi les instantanés du SLA (SPK-182) : couverts eux aussi, ils ne sont pas l'objet de cette vérification.
    marques = {i["name"]: i["mark"] for i in client.get("/v1/sparks/crm-production/backup").json()["coverage"]["snapshots"]}
    attendues = {"avant-deploiement": "sauvegarde", "apres-migration": "sauvegarde", "apres-mise-a-jour": "non_sauvegarde"}
    soldes = {i["name"]: i["mark"] for i in client.get("/v1/sparks/boutique/backup").json()["coverage"]["snapshots"]}
    if {n: marques.get(n) for n in attendues} != attendues or soldes.get("avant-soldes") != "non_sauvegarde":
        raise SeedError(f"sauvegarde : les marques de démonstration ne sont pas celles attendues : {marques} · {soldes}")
    return {"sauvegardes": validees}      # les Sparks dont une génération a été VALIDÉE (dont `archive-ete`, détruit ensuite)


def faire_vivre_une_autre_forge(url: str, *, bucket: str = S3_DEV_BUCKET, acces: str = S3_DEV_ACCES, secret: str = S3_DEV_SECRET,
                                prefixe: str = "", region: str = S3_DEV_REGION, dossier: str | Path | None = None) -> dict[str, str]:
    """Une SECONDE Forge, réelle, qui sauvegarde dans le même bucket — de quoi montrer « Une autre Forge », et récupérer avec la clé qu'on retape (SPK-166, DAT §67.11).

    @spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (livraison D), §67.13 · CLAUDE.md §8 (les mêmes chemins que l'application : rien n'est fabriqué)

    Ce n'est pas un jeu d'objets écrits à la main : c'est une application `sparkd` à part entière — son registre, son coffre (donc SA clé de sauvegarde), son Incus de doublon
    — qui configure SA destination par la même API, prend un instantané, et produit SA génération par SON fil. Elle ne partage avec la Forge de développement que le bucket.
    Son hostname est posé AVANT la destination (il part dans `forge.json` et dans le manifeste) pour qu'on la distingue à l'écran. Rend de quoi la lire : son identifiant, son
    nom d'hôte, **sa clé de sauvegarde** (jetable : le S3 de développement l'est), le Spark et sa génération. Aucun secret d'accès au S3 n'est rendu.
    """
    import tempfile

    racine = Path(dossier) if dossier else Path(tempfile.mkdtemp(prefix="spark-autre-forge-"))
    racine.mkdir(parents=True, exist_ok=True)
    config = load({"SPARKD_DB": str(racine / "autre.db"), "SPARKD_DRIVER": "fake", "SPARKD_SECRET_KEY_FILE": str(racine / "autre.cle")})
    app = create_app(config)
    client = TestClient(app)
    _attendu(client.post("/v1/forge/sync"), 200, quoi="autre Forge : la synchronisation")
    with connect(config.database) as db:
        db.execute("UPDATE forge SET hostname = ? WHERE id = 1", ("forge-voisine",))
        uid = db.execute("SELECT uid FROM forge WHERE id = 1").fetchone()[0]
    _attendu(client.post("/v1/sparks", json={"name": "heritage", "image": "images:debian/13", "cpu_mode": "shared", "cpu_reservation": 0.25,
                                             "memory_bytes": 256 * MIO, "storage_bytes": 2 * GIO, "network_bps": 10 * MBIT}), 201, quoi="autre Forge : le Spark")
    _attendu(client.post("/v1/sparks/heritage/apply"), 200, quoi="autre Forge : l'application du Spark")
    _attendu(client.post("/v1/sparks/heritage/snapshots", json={"name": "etat-stable"}), 201, quoi="autre Forge : l'instantané")
    spark_id = client.get("/v1/sparks/heritage").json()["id"]
    rendu = _attendu(client.put("/v1/backup/target", json={
        "password": MOT_DE_GARDE_DEV, "endpoint_url": url, "region": region, "bucket": bucket, "addressing": "path",
        "access_key_id": acces, "secret_access_key": secret, "prefix": prefixe}), 200, quoi="autre Forge : sa destination").json()
    _attendu(client.post("/v1/backup/target/key/confirm", json={"password": MOT_DE_GARDE_DEV, "key": rendu["cle"]}), 200, quoi="autre Forge : la confirmation de sa clé")
    generateur = app.state.generateur
    generateur._coutures = {**generateur._coutures, "espace_libre": lambda: 10**15}
    app.state.incus.export_octets = 3 * MIO
    # La finalisation a demandé la génération (le Spark a un instantané non couvert) : le fil de CETTE Forge la sert, comme en production.
    generation = None
    for _ in range(50):
        resultat = generateur.un_pas()
        if resultat is None:
            break
        if resultat.get("etat") == "validee":
            generation = resultat.get("id")
    if generation is None:
        raise SeedError("autre Forge : sa génération devait être validée pour que sa sauvegarde existe")
    return {"forge_uid": uid, "hostname": "forge-voisine", "cle": rendu["cle"], "spark": "heritage", "spark_id": spark_id, "generation": generation}


def run(config: Config | None = None, *, s3_url: str | None = None, s3_acces: str = S3_DEV_ACCES,
        s3_secret: str = S3_DEV_SECRET, autre_forge: dict | None = None) -> dict[str, int]:
    """Recrée le registre et le peuple. Rejouable à l'identique (§28.6).

    `s3_url` : l'adresse du S3 local de développement (SPK-161). Sans elle, la destination de sauvegarde n'est
    pas touchée — les preuves qui n'ont pas de MinIO font ce qu'elles faisaient — et le compte rendu le dit.
    """
    config = config or load()
    if config.driver != "fake":
        raise SeedError(
            f"Le seed ne s'applique qu'au pilote factice, pas à « {config.driver} ». "
            "Peupler une Forge réelle depuis un script de démonstration n'est pas "
            "prévu et ne doit pas l'être."
        )
    wipe(config)
    app = create_app(config)
    client = TestClient(app)
    compte = populate(client, app.state.incus, app.state.caddy, app.state.sondes)
    verify(client)
    # SPK-182 · §74.13 : les SLA viennent APRÈS la vérification, comme l'historique :
    # ce sont les Sparks qui font le seed, la politique les décrit.
    compte.update(_declarer_sla(app, config))
    _verifier_sla(client)
    # SPK-184 · §75.12 : les sondes de santé, par le même fil que la Forge.
    compte.update(_declarer_sante(app, config))
    _verifier_sante(client)
    # SPK-93 · §52.9 : l'historien ne remplit jamais le passé. Sans cet
    # historique, tout écran de supervision démarre vide pendant des minutes et
    # aucune capture n'est possible. Il vient APRÈS la vérification : ce sont
    # les Sparks qui font le seed, les mesures les décrivent.
    compte["mesures"] = _historiser(config)
    # SPK-161 · §67.13 : la destination de sauvegarde, contre le vrai S3 local quand on en donne l'adresse.
    if s3_url:
        compte.update(_declarer_sauvegarde(client, s3_url, s3_acces, s3_secret))
        # SPK-164 · §67.8 : les marques de l'onglet Instantanés, par les vrais chemins.
        compte.update(_declarer_marques_de_sauvegarde(app, client))
        # SPK-166 · §67.11 : une SECONDE Forge, réelle, qui sauvegarde dans le même bucket — « Une autre Forge », et de quoi récupérer avec la clé retapée.
        autre = faire_vivre_une_autre_forge(s3_url, acces=s3_acces, secret=s3_secret)
        if autre_forge is not None:
            autre_forge.update(autre)
        compte["autre_forge"] = 1
    return compte


def main(argv: list[str] | None = None) -> int:
    import argparse

    analyseur = argparse.ArgumentParser(prog="sparkd.seed", description="Recrée le registre de développement et le peuple.")
    analyseur.add_argument("--s3-url", default=None, metavar="URL",
                           help="adresse du S3 local de développement (MinIO) : configure la destination de la "
                                "sauvegarde externe par la même API que l'écran. Sans elle, la destination n'est pas touchée.")
    analyseur.add_argument("--autre-forge", default=None, metavar="URL",
                           help="fait vivre une SECONDE Forge réelle (son registre, son coffre, sa clé) qui sauvegarde dans ce S3, et rend en JSON son identifiant, sa clé de "
                                "sauvegarde, son Spark et sa génération — sans toucher au registre de développement (`--bucket`, `--acces`, `--secret`, `--prefixe`, `--dossier` la règlent).")
    analyseur.add_argument("--bucket", default=S3_DEV_BUCKET, metavar="NOM", help="le bucket de `--autre-forge` (défaut : celui de développement).")
    analyseur.add_argument("--acces", default=S3_DEV_ACCES, metavar="ID", help="l'identifiant d'accès de `--autre-forge` (défaut : celui de développement, jetable).")
    analyseur.add_argument("--secret", default=S3_DEV_SECRET, metavar="CLE", help="la clé secrète de `--autre-forge` (défaut : celle de développement, jetable).")
    analyseur.add_argument("--prefixe", default="", metavar="CHEMIN", help="le préfixe de `--autre-forge` dans le bucket (défaut : aucun).")
    analyseur.add_argument("--dossier", default=None, metavar="DOSSIER", help="où `--autre-forge` pose son registre et son coffre (défaut : un dossier temporaire).")
    analyseur.add_argument("--preparer-bucket", default=None, metavar="URL",
                           help="crée seulement le bucket de développement sur ce S3 local, sans toucher au registre "
                                "(`scripts/dev.sh` l'appelle à chaque démarrage du S3 : il redémarre vide).")
    arguments = analyseur.parse_args(argv)
    if arguments.autre_forge:
        try:
            autre = faire_vivre_une_autre_forge(arguments.autre_forge, bucket=arguments.bucket, acces=arguments.acces, secret=arguments.secret,
                                                prefixe=arguments.prefixe, dossier=arguments.dossier)
        except SeedError as erreur:
            print(f"seed : {erreur}", file=sys.stderr)
            return 1
        print(json.dumps(autre, ensure_ascii=False))
        return 0
    if arguments.preparer_bucket:
        try:
            preparer_bucket(arguments.preparer_bucket)
        except SeedError as erreur:
            print(f"seed : {erreur}", file=sys.stderr)
            return 1
        print(f"bucket « {S3_DEV_BUCKET} » prêt sur {arguments.preparer_bucket}.")
        return 0
    autre: dict = {}
    try:
        compte = run(s3_url=arguments.s3_url, autre_forge=autre)
    except SeedError as erreur:
        print(f"seed : {erreur}", file=sys.stderr)
        return 1
    print(
        f"seed appliqué : {compte['sparks']} Sparks, {compte['routes']} routes, "
        f"{compte['cles']} clés, {compte['instantanes']} instantanés, "
        f"{compte['refus']} refus d'admission réel, "
        f"{compte.get('proteges', 0)} Spark protégé, "
        f"{compte.get('mesures', 0)} relevés d'usage, "
        + (f"destination de sauvegarde externe configurée (S3 local), {compte.get('sauvegardes', 0)} sauvegardes produites."
           if compte.get("sauvegarde") else "sans destination de sauvegarde externe (aucun S3 local fourni).")
    )
    if autre:
        # SPK-166 : la clé de la seconde Forge de démonstration — jetable comme le S3 de développement — est ce qu'on retape pour récupérer son Spark « heritage ».
        print(f"une autre Forge de démonstration (« {autre['hostname']} ») sauvegarde « {autre['spark']} » dans le même S3 ; sa clé de sauvegarde, jetable : {autre['cle']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
