"""Application HTTP de sparkd.

@spec docs/BACKLOG.md#SPK-01 · docs/DAT.md §4 (Ce qui est reellement ecrit ici),
      §5 (Topologie physique et surface reseau)

Le squelette n'expose ici que les sondes d'etat. L'inventaire de l'hote, le
cycle de vie des Sparks et l'ingress appartiennent a leurs propres unites
(SPK-07 a SPK-12) et ne sont pas anticipes.

« readyz » se distingue de « healthz » a dessein : le processus peut repondre
alors que ses dependances — Incus, le registre — ne sont pas encore joignables.
Confondre les deux ferait declarer prete une instance incapable de travailler.
"""

from __future__ import annotations

import base64
import re
import threading
from contextlib import ExitStack, asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Response
from fastapi.responses import JSONResponse

from . import __version__
from . import cores as core_pool
from .addressing import DHCP_RANGE, AddressPoolExhausted, usage
from .admission import HostNotConfigured, pools
from .config import Config
from . import cgroup as cgroup_service
from . import hostmem
from . import images as images_service
from .db import connect, transaction
from .incus import FakeIncus, IncusClient, IncusError, InstanceAbsente, UnixSocketIncus
from . import build
from .inventory import InventoryError, sync
from . import sparks as service
from . import ingress as ingress_service
from . import ingress_diagnostic
from . import ports as ports_service
from . import signature as signature_service
from . import notification as notification_service
from . import audit as audit_service
from . import canaux as canaux_service
from . import cible_sauvegarde as cible_service
from . import sauvegarde_generation as generation_service
from . import sauvegarde_file as file_service
from . import sauvegarde_verification as verification_service
from . import sauvegarde_purge as purge_service
from . import sauvegarde_inventaire as inventory_service
from . import sauvegarde_recuperation as recovery_service
from . import bootstrap as bootstrap_service
from . import identity as identity_service
from . import briefing as briefing_service
from . import notes as notes_service
from . import suggestions as suggestions_service
from . import metrics as metrics_service
from . import historian as historian_service
from . import veilleur as veilleur_service
from . import snapshots as snapshot_service
from . import sla as sla_service
from . import health as health_service
from . import cron as cron_service
from . import protection as protection_service
from . import isolation as isolation_service
from . import sortie as sortie_service
from . import systeme as systeme_service
from . import analyses as analyses_service
from . import veilleur_analyses as veilleur_analyses_service
from .analyse import TYPES as analyse_types
from . import reseaux as reseaux_service
from . import projets as projets_service
from . import environnement as env_service
from . import env_livraison
from . import sshkeys
from .lifecycle import Command
from .migrations import applied, upgrade, verify
from .translate import Manifest, TranslationError, translate


def _nom_de_la_forge(config: Config) -> str:
    """Le nom d'hôte relevé, pour les messages hors bande (SPK-62, §47.4).

    Une Forge jamais relevée n'en a pas : on rend une chaîne vide plutôt que de
    faire échouer le démarrage. Le canal est un confort, pas une condition de
    service (§47.5).
    """
    try:
        connection = connect(config.database)
    except Exception:  # noqa: BLE001 - le démarrage ne tombe pas pour un nom
        return ""
    try:
        ligne = connection.execute(
            "SELECT hostname FROM forge WHERE id = 1").fetchone()
        return (ligne["hostname"] if ligne and ligne["hostname"] else "")
    except Exception:  # noqa: BLE001 - idem
        return ""
    finally:
        connection.close()


def make_client(config: Config) -> IncusClient:
    """Choisit le pilote. Le factice sert au développement, jamais à conclure.

    Le factice reçoit un fichier d'état à côté du registre : sans lui, un Spark
    seedé « en marche » refuserait « Arrêter » après un redémarrage, la pile
    paraissant fonctionnelle jusqu'au premier geste (docs/DAT.md §28.4). Un
    registre en mémoire — ce que les tests utilisent — n'en reçoit aucun.
    """
    if config.driver == "fake":
        if config.database == ":memory:":
            return FakeIncus()
        return FakeIncus(state_path=Path(f"{config.database}.incus.json"))
    return UnixSocketIncus(config.incus_socket)


def check_registry(config: Config) -> list[int]:
    """Prépare le registre et vérifie qu'il correspond au code.

    `docs/SCHEMA.md` §12.4 : sparkd refuse de servir une base dont le schéma
    réel n'est plus celui que le code croit. La vérification a lieu ici, avant
    que la moindre requête ne soit acceptée — plus tard, l'erreur serait
    découverte au milieu d'une opération et bien plus difficile à rattacher à sa
    cause.

    La connexion est refermée aussitôt : elle ne survit pas au démarrage. Voir
    `registry()` pour la raison.
    """
    connection = connect(config.database)
    try:
        # L'application migre elle-même : supposer des tables créées ailleurs
        # couperait la responsabilité en deux et rendrait `create_app`
        # inutilisable seule — ce que les tests ont montré immédiatement.
        upgrade(connection)
        verify(connection)
        return sorted(applied(connection))
    finally:
        connection.close()


def create_app(config: Config) -> FastAPI:
    @asynccontextmanager
    async def cycle_de_vie(application: FastAPI):
        """L'historien releve tant que sparkd sert (SPK-93, docs/DAT.md §52.2).

        Il demarre sur l'evenement de cycle de vie et non a la construction :
        `create_app` est appele par les preuves, qui n'ont aucune raison de
        lancer un fil de fond. Une cadence nulle ne le demarre pas du tout.
        """
        historien = application.state.historien
        if historien.actif and not historien.is_alive():
            historien.start()
        # SPK-133 · docs/DAT.md §43.5.3 : le veilleur des démarrages repose ce
        # que le tmpfs d'une cellule perd, quelle que soit la cause du
        # démarrage. Son premier passage repose tout : c'est ce qui couvre le
        # redémarrage de la Forge.
        veilleur = application.state.veilleur
        if not veilleur.is_alive():
            veilleur.start()
        # SPK-182 · docs/DAT.md §74.5 : le planificateur du SLA prend les
        # instantanés échus et applique la rétention. Son premier pas rattrape
        # une occurrence manquée pendant un arrêt de `sparkd`.
        planificateur = application.state.planificateur_sla
        if not planificateur.is_alive():
            planificateur.start()
        # SPK-184 · docs/DAT.md §75.8 : les relevés de santé, sur leur propre fil.
        sante = application.state.sante
        if not sante.is_alive():
            sante.start()
        # SPK-201 · docs/DAT.md §79.9 : chaque rapport d'analyse au journal, une alerte aux transitions.
        veilleur_analyses = application.state.veilleur_analyses
        if not veilleur_analyses.is_alive():
            veilleur_analyses.start()
        # SPK-161 · docs/DAT.md §67.6 : la sonde horaire de la destination de sauvegarde externe.
        sonde_sauvegarde = application.state.sonde_sauvegarde
        if not sonde_sauvegarde.is_alive():
            sonde_sauvegarde.start()
        # SPK-162 · docs/DAT.md §67.7 : les générations de sauvegarde, une à la fois, sur leur propre fil.
        generateur = application.state.generateur
        if not generateur.is_alive():
            generateur.start()
        try:
            yield
        finally:
            generateur.arreter()
            historien.arreter()
            veilleur.arreter()
            planificateur.arreter()
            sante.arreter()
            veilleur_analyses.arreter()
            sonde_sauvegarde.arreter()

    app = FastAPI(
        title="sparkd",
        version=__version__,
        description=(
            "Runtime serveur du plan de controle Spark. Ecoute exclusivement "
            "sur la boucle locale."
        ),
        lifespan=cycle_de_vie,
    )
    # SPK-37 · docs/DAT.md §21.6.2 : l'identité de l'appelant entre ICI, à la
    # frontière du service, et vaut pour toute écriture au journal produite
    # pendant la requête. Un seul endroit, comme le chemin d'écriture du §21.1 :
    # ce qui est posé à quatorze endroits est oublié au quinzième.
    @app.middleware("http")
    async def _porter_l_acteur(requete, appeler_suivant):
        # L'en-tête est DÉCLARATIF et le produit ne le présentera jamais comme
        # une preuve : qui atteint `sparkd` écrit ce qu'il veut dedans. C'est une
        # attribution ; la preuve viendra de la signature (SPK-40).
        declare = requete.headers.get("x-spark-actor")
        # Une lecture n'écrit rien : la classer serait sans effet, et la classer
        # `human` par défaut ferait porter cette classe aux recalculs qu'une
        # lecture peut déclencher. On n'ouvre le contexte que pour les méthodes
        # qui écrivent.
        if requete.method in ("GET", "HEAD", "OPTIONS"):
            return await appeler_suivant(requete)

        # SPK-40 · §36.10 : la signature entre au MÊME endroit que l'acteur, et
        # pour la même raison — ce qui est posé à quatorze endroits est oublié au
        # quinzième.
        #
        # Une requête NON signée passe : refuser ferait de ce mécanisme un
        # contrôle d'accès, ce que le §45.4 dit qu'il n'est pas. Une signature
        # PRÉSENTE et invalide est refusée, parce que l'inscrire ferait mentir le
        # journal (§36.10.4).
        if not signature_service.entete_present(requete.headers):
            with audit_service.acting_as(declare, audit_service.HUMAN):
                return await appeler_suivant(requete)

        acteur = audit_service.normalize_actor(declare)
        try:
            signature, octets = signature_service.lire_entetes(requete.headers)
            if not signature_service.decrit_bien(
                    octets, method=requete.method,
                    path=requete.url.path, actor=acteur):
                raise signature_service.SignatureError(
                    "Les octets signés ne décrivent pas cette requête : la "
                    "signature porterait sur autre chose.", "octets_etrangers")
            signature_service.verifier(
                octets, signature, acteur, config.allowed_signers)
        except signature_service.SignatureError as refus:
            return JSONResponse(status_code=422, content={"detail": {
                "error": refus.motif, "message": str(refus)}})

        with audit_service.acting_as(declare, audit_service.HUMAN), \
                audit_service.signed_with(
                    signature,
                    base64.b64encode(octets).decode("ascii"),
                    signature_service.VERSION):
            return await appeler_suivant(requete)

    app.state.config = config
    app.state.schema_versions = check_registry(config)
    app.state.incus = make_client(config)
    app.state.rates = metrics_service.RateTracker()
    # SPK-93 · docs/DAT.md §52.2 : l'historien garde son PROPRE traqueur de taux.
    # Un compteur ne donne un taux qu'entre deux lectures : partager celui de la
    # route `/usage` ferait calculer a chacun son taux sur la fenetre ouverte par
    # l'autre, et les deux seraient faux sans que rien ne le signale.
    app.state.historien = historian_service.Historien(
        ouvrir=lambda: connect(config.database),
        incus=app.state.incus,
        interval=config.metrics_interval_seconds,
        retention=config.metrics_retention_seconds,
    )
    # SPK-133 · docs/DAT.md §43.5.3 : il repose par le MÊME geste que le
    # démarrage commandé — `_apply_env`, défini plus bas et résolu à l'appel.
    app.state.veilleur = veilleur_service.Veilleur(
        ouvrir=lambda: connect(config.database),
        incus=app.state.incus,
        reposer=lambda connection, spark_id: _apply_env(
            connection, service.get(connection, spark_id)),
    )
    # SPK-182 · docs/DAT.md §74.5 : il ouvre SA connexion, comme les deux fils
    # ci-dessus, et son pas n'est pas un réglage (§74.5).
    app.state.planificateur_sla = sla_service.Planificateur(
        ouvrir=lambda: connect(config.database),
        incus=app.state.incus,
    )
    # SPK-62 · docs/DAT.md §47.1 : le canal hors bande est posé sur `audit`, qui
    # est le SEUL chemin vers le journal. S'accrocher à la console laisserait
    # sortir sans un mot les gestes faits en la contournant.
    #
    # Le nom de la Forge sert quand plusieurs écrivent dans le même canal :
    # « un Spark a été supprimé » sans dire OÙ est une alerte inexploitable
    # (§47.4). Il est lu au démarrage ; une Forge jamais relevée n'en a pas, et
    # une chaîne vide vaut mieux qu'un plantage au démarrage.
    app.state.notify = notification_service.Canal(
        url=config.notify_url, forge=_nom_de_la_forge(config),
        gabarit=config.notify_template)
    # SPK-62 · §47.3.2 bis : le canal COURRIEL est un second témoin, avec sa file et ses
    # compteurs. `notify_all` les alimente chacun dans son propre `try` ; c'est lui que
    # l'audit appelle, et c'est son agrégat que `GET /v1/forge` rend.
    app.state.notify_smtp = notification_service.CanalSmtp(forge=_nom_de_la_forge(config))
    app.state.notify_all = notification_service.Ensemble(
        webhook=app.state.notify, smtp=app.state.notify_smtp)

    def _cle_ou_rien():
        try:
            return env_service.charger_cle(config.secret_key_file)
        except env_service.CleError:
            return None

    def _canal_depuis_le_registre() -> None:
        """Le REGISTRE prime sur l'environnement (SPK-62, §47.3).

        Ordre, et il n'est pas neutre : un canal réglé à l'écran doit l'emporter
        sur une variable oubliée dans une unité systemd, faute de quoi on
        réglerait l'écran sans effet et sans le savoir. L'environnement reste un
        REPLI — pour une Forge dont la configuration n'a pas encore été reprise
        —, et l'écran dit d'où vient ce qui veille.
        """
        connection = connect(config.database)
        try:
            url, gabarit = canaux_service.webhook_actif(connection)
            reglage, illisible = canaux_service.smtp_actif(connection, _cle_ou_rien)
        finally:
            connection.close()
        app.state.notify_smtp.reregler(reglage, illisible=illisible)
        if url:
            app.state.notify.reregler(url, gabarit, source="registre")

    _canal_depuis_le_registre()
    audit_service.set_canal(app.state.notify_all)
    app.state.caddy = (
        ingress_service.FakeCaddy() if config.driver == "fake"
        else ingress_service.Caddy(config.caddy_admin)
    )
    # SPK-130 · §18.7 : les sondes du diagnostic en direct. Avec le pilote
    # factice, des doubles déclarés par le seed et gardés à côté du registre —
    # comme `FakeIncus` —, et la réponse le dit (`probes: "fake"`).
    app.state.sondes = (
        ingress_diagnostic.SondesFactices(
            state_path=None if config.database == ":memory:"
            else Path(f"{config.database}.sondes.json"))
        if config.driver == "fake" else ingress_diagnostic.SondesReelles()
    )
    # SPK-184 · docs/DAT.md §75.8 : le fil des sondes de santé. Il ouvre SA connexion,
    # comme les autres fils, et son pas n'est pas un réglage.
    app.state.sante = health_service.Sante(
        ouvrir=lambda: connect(config.database),
        incus=app.state.incus,
        sondes=app.state.sondes,
    )

    # SPK-201 · docs/DAT.md §79.9 : le veilleur des rapports d'analyse. Il ouvre SA connexion ; il n'a
    # pas d'état propre : ce qu'il a déjà lu se relit au journal.
    app.state.veilleur_analyses = veilleur_analyses_service.VeilleurAnalyses(
        ouvrir=lambda: connect(config.database))

    # SPK-161 · docs/DAT.md §67.6 : la sonde de la destination S3. Elle ouvre SA connexion, et la clé de
    # la Forge ne se charge qu'à l'échéance d'une destination configurée (la charger la crée).
    app.state.sonde_sauvegarde = cible_service.Sonde(
        ouvrir=lambda: connect(config.database),
        cle_forge=lambda: env_service.charger_cle(config.secret_key_file),
    )

    # SPK-162 · docs/DAT.md §67.7 : il ouvre SA connexion, comme les autres fils ; la clé de la Forge ne se charge qu'à
    # une génération réelle (la charger la crée).
    app.state.generateur = generation_service.Generateur(
        ouvrir=lambda: connect(config.database),
        incus=app.state.incus,
        cle_forge=lambda: env_service.charger_cle(config.secret_key_file),
    )

    def _reconcile_at_startup() -> list[dict]:
        """Les états transitoires ne survivent pas au démarrage (§14.3)."""
        try:
            presence = {
                i["name"]: (True, i.get("status") == "Running")
                for i in app.state.incus.instances()
            }
        except IncusError:
            # Incus injoignable : ne rien conclure vaut mieux que conclure faux.
            return []
        connection = connect(config.database)
        try:
            return service.reconcile_all(connection, presence)
        finally:
            connection.close()

    def _abandonner_les_recuperations_mortes() -> None:
        """SPK-166 · §67.11 : une récupération `en_cours` est celle d'un processus MORT. Elle passe `echouee` — et son Spark à moitié récupéré
        `error` — AVANT la réconciliation, qui sinon le lirait « arrêté » : un Spark sans sa fiche, présenté comme sain."""
        connection = connect(config.database)
        try:
            recovery_service.abandonner_celles_d_un_processus_mort(connection)
        finally:
            connection.close()

    _abandonner_les_recuperations_mortes()
    app.state.reconciliations = _reconcile_at_startup()

    def _reconcilier_l_ingress_au_demarrage() -> None:
        """Pose dans Caddy ce que le registre décrit, dès le démarrage.

        @spec docs/BACKLOG.md#SPK-129 · docs/DAT.md §51.5 (décision 2), §18.1,
              §18.5

        Caddy sert déjà sa dernière configuration quand `sparkd` démarre
        (`--resume`). Ce qu'il ne peut pas savoir, c'est qu'une build nouvelle
        la construit autrement, ou qu'une Forge neuve n'a jamais reçu que le
        `Caddyfile`. Sans ce passage, la configuration attendait le prochain
        changement de route — deux heures, le 2026-09-14.

        Un échec n'empêche pas le démarrage : le plan de contrôle est ce qui
        permet de réparer. Il est au journal, et à l'écran — `applied_at` remis
        à zéro, donc « non appliquée » et « Réappliquer » (§18.5).
        """
        connection = connect(config.database)
        try:
            ingress_service.reconcile(connection, app.state.caddy)
        except ingress_service.IngressError:
            pass
        finally:
            connection.close()

    _reconcilier_l_ingress_au_demarrage()

    def _reconcilier_la_sortie_au_demarrage() -> dict:
        """SPK-202 · §78.5 bis, §78.11 : chaque Spark filtré porte son filtre, dès le démarrage.

        @spec docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis, §78.11

        C'est ainsi qu'une mise à jour filtre le parc existant (migration 033) sans geste : le registre dit
        « filtré », la cellule le devient ici. Un échec n'empêche pas le démarrage — le plan de contrôle est ce
        qui permet de réparer — et il est au journal, Spark par Spark.
        """
        connection = connect(config.database)
        try:
            return sortie_service.reconcilier(connection, app.state.incus)
        finally:
            connection.close()

    app.state.reconciliation_sortie = _reconcilier_la_sortie_au_demarrage()

    def _preparer_le_catalogue() -> None:
        """Pre-renseigne le catalogue, et le releve avec le pilote FACTICE.

        Le releve reel exige le reseau sortant (docs/DAT.md §33.3) ; le produit
        doit tenir sans (§28.1). Avec le pilote factice, on emploie donc un
        releve factice — comme `FakeIncus` et `FakeCaddy` —, qui publie
        exactement les references pre-renseignees. Une reference inventee y est
        `missing`, comme elle le serait sur le vrai depot.

        Avec le pilote reel, le catalogue reste `unknown` jusqu'au premier
        releve explicite : annoncer verifiee une image jamais relevee serait le
        succes simule que le produit refuse partout ailleurs.
        """
        connection = connect(config.database)
        try:
            images_service.seed_defaults(connection)
            if config.driver == "fake":
                images_service.verify(connection, fetch=images_service.fake_fetch)
        finally:
            connection.close()

    _preparer_le_catalogue()

    def _reponderer_au_demarrage() -> None:
        """Le poids de la tranche est un ETAT DE L'HOTE, pas du registre.

        Un redemarrage de l'hote repose la tranche a son poids d'unite : sans ce
        recalcul, il resterait faux jusqu'a la prochaine creation ou suppression.
        """
        connection = connect(config.database)
        try:
            _reponderer_la_tranche(connection)
        finally:
            connection.close()

    @contextmanager
    def registry():
        """Une connexion par requête, jamais une connexion partagée.

        Une connexion SQLite est liée au thread qui l'a créée, et FastAPI
        exécute les gestionnaires synchrones dans un pool de threads : une
        connexion posée sur `app.state` casserait dès le premier appel servi par
        un autre thread. Ouvrir par requête supprime le partage plutôt que de le
        rendre tolérable — le mode WAL rend les lecteurs concurrents peu
        coûteux.
        """
        connection = connect(config.database)
        try:
            yield connection
        finally:
            connection.close()

    @app.get("/healthz", tags=["etat"])
    def healthz() -> dict[str, object]:
        """Le processus repond. Ne dit rien de ses dependances.

        Il dit en revanche QUELLE build il execute (docs/DAT.md §40) : c'est la
        premiere chose que la console lit en se connectant, et la seule qui
        permette de distinguer une Forge a jour d'une Forge oubliee.
        """
        empreinte = build.identity()
        return {"status": "ok", "version": empreinte["version"], "build": empreinte}

    @app.get("/readyz", tags=["etat"])
    def readyz() -> dict[str, object]:
        """Etat REEL des dependances necessaires au travail.

        Cette reponse etait figee : elle annoncait « degraded » et deux pilotes
        « non implementes » quoi qu'il arrive, ce qui datait de l'epoque ou ils ne
        l'etaient pas. Un endpoint de disponibilite qui rend toujours la meme
        chose ne distingue pas un serveur sain d'un serveur en panne — et c'est
        precisement de lui que depend la verification de deploiement
        (docs/DAT.md §31, docs/PROD_MIGRATIONS.md §5).

        Chaque dependance est donc SONDEE. Une sonde qui echoue rend la cause,
        jamais un « inconnu » muet : annoncer une disponibilite non verifiee
        serait un succes simule (CLAUDE.md §18), mais taire la cause d'une panne
        oblige a la rechercher ailleurs.
        """
        versions = app.state.schema_versions
        dependances: dict[str, str] = {
            "registry": "ready" if versions else "empty",
        }
        causes: list[str] = []

        try:
            app.state.incus.server_info()
            dependances["incus"] = "ready"
        except Exception as erreur:  # noqa: BLE001 — toute panne doit etre rendue
            dependances["incus"] = "unavailable"
            causes.append(f"incus : {erreur}")

        try:
            app.state.caddy.current()
            dependances["caddy"] = "ready"
        except Exception as erreur:  # noqa: BLE001
            dependances["caddy"] = "unavailable"
            causes.append(f"caddy : {erreur}")

        pret = all(etat == "ready" for etat in dependances.values())
        return {
            "status": "ready" if pret else "degraded",
            "driver": config.driver,
            "dependencies": dependances,
            "schema_version": versions[-1] if versions else None,
            "detail": "; ".join(causes) if causes else "Toutes les dependances repondent.",
        }

    @app.get("/v1/images", tags=["images"])
    def list_images() -> dict:
        """Catalogue complet, y compris ce qui n'est pas proposable.

        Une entree `missing` ou `unknown` reste visible : la faire disparaitre
        ferait croire qu'elle n'a jamais existe (docs/DAT.md §33.3).
        """
        with registry() as connection:
            entrees = images_service.listing(connection)
            # §42.9.6 : le catalogue dit ce que l'amorçage saura faire de chaque
            # entrée. Sans cela, le §33 propose une image que le §42 ne sait pas
            # équiper, et rien ne le signale avant l'échec.
            for entree in entrees:
                entree["bootstrappable"] = images_service.amorcable(entree["alias"])
                # SPK-98 · §42.14 : la TABLE, pas un booléen. « Amorçable » ne
                # dit plus rien d'utile depuis qu'une famille peut être servie
                # sans avoir Docker : l'écran a besoin de savoir laquelle.
                entree["family"] = images_service.famille_presumee(entree["alias"])
                entree["capabilities"] = images_service.capacites_de_alias(
                    entree["alias"])
            return {
                "images": entrees,
                "selectable": [e["reference"] for e in entrees
                               if e["state"] == images_service.VERIFIED],
            }

    def _lecteur_de_depot():
        """Qui interroge le depot, selon le pilote (docs/DAT.md §28.1).

        Avec le pilote factice, le produit doit tenir SANS reseau sortant — au
        meme titre que `FakeIncus` et `FakeCaddy`. Le relevé du demarrage le
        faisait deja ; le relevé manuel, lui, partait sur le vrai depot, ce qui
        rendait la pile de developpement tributaire du reseau pour un geste que
        le pilote factice est cense couvrir.
        """
        return (images_service.fake_fetch if config.driver == "fake"
                else images_service.fetch_remote)

    @app.get("/v1/images/depot", tags=["images"])
    def list_depot(remote: str = "images") -> dict:
        """Ce que le depot publie MAINTENANT, groupe pour etre lisible (§33.6).

        La lecture est directe : ajouter une image au catalogue, c'est vouloir en
        deployer une qui n'est PAS en cache, donc son telechargement depuis ce
        meme depot est requis de toute facon. Exiger le depot joignable pour
        choisir n'ajoute aucune dependance — elle est deja la.
        """
        with registry() as connection:
            try:
                return images_service.depot_listing(
                    connection, fetch=_lecteur_de_depot(), remote=remote)
            except images_service.ImageError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_image", "message": str(erreur)}) from erreur
            except Exception as erreur:  # noqa: BLE001 — toute panne doit etre rendue
                # §33.6 : un depot injoignable ne bloque pas l'ajout. La console
                # le NOMME et laisse la saisie libre operante ; un 502 muet
                # supprimerait la seule voie restante.
                raise HTTPException(status_code=502, detail={
                    "error": "depot_unreachable",
                    "message": f"Le depot d'images n'a pas repondu : {erreur}",
                }) from erreur

    @app.post("/v1/images", tags=["images"], status_code=201)
    def add_image(body: dict = Body(...)) -> dict:
        """Ajoute au catalogue. Geste EXPLICITE, hors formulaire de creation.

        Deux voies, et elles ne prouvent pas la meme chose (docs/DAT.md §33.6) :

        - `references` : des entrees COCHEES dans le listing du depot. Le serveur
          relit le depot et reconfirme lui-meme avant d'ecrire — elles naissent
          `verified`, datees de SA lecture. Croire l'etat annonce par le client
          serait le succes simule que le design system interdit ;
        - `reference` + `label` : une saisie libre. Elle nait `unknown`, car la
          declaration de celui qui ajoute ne prouve rien. C'est le repli d'un
          depot injoignable, et la seule voie vers un alias plus recent que la
          derniere lecture.
        """
        with registry() as connection:
            try:
                cochees = body.get("references")
                if cochees is not None:
                    if not isinstance(cochees, list):
                        raise images_service.ImageError(
                            "« references » doit etre une liste de references.")
                    return images_service.add_selection(
                        connection, cochees, fetch=_lecteur_de_depot(),
                        remote=body.get("remote", "images"))
                return images_service.add(
                    connection, body.get("reference", ""), body.get("label", ""),
                    body.get("architecture", "amd64"),
                )
            except images_service.ImageError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_image", "message": str(erreur)}) from erreur
            except Exception as erreur:  # noqa: BLE001
                raise HTTPException(status_code=502, detail={
                    "error": "depot_unreachable",
                    "message": f"Le depot d'images n'a pas repondu : {erreur}",
                }) from erreur

    @app.delete("/v1/images/{image_id}", tags=["images"])
    def remove_image(image_id: str) -> dict:
        """Retire une entree du catalogue, avec ses deux refus (§33.7)."""
        with registry() as connection:
            try:
                return images_service.remove(connection, image_id)
            except images_service.ImageError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_image", "message": str(erreur)}) from erreur

    @app.put("/v1/images/{image_id}/default", tags=["images"])
    def set_default_image(image_id: str) -> dict:
        """Désigne l'image proposée par défaut à la création (docs/DAT.md §69, SPK-174).

        Idempotent, sans corps. Seule une entrée `verified` peut l'être ; le refus nomme
        l'état. La règle est celle du serveur : le bouton de l'écran n'en est que l'aide.
        """
        with registry() as connection:
            try:
                return images_service.set_default(
                    connection, image_id, audit_service.current_actor()[0])
            except images_service.ImageError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_image", "message": str(erreur)}) from erreur

    @app.post("/v1/images/verify", tags=["images"])
    def verify_images() -> dict:
        """Releve explicite et date (docs/DAT.md §33.3).

        Il n'a pas lieu a chaque ouverture d'un formulaire : cela rendrait la
        creation tributaire d'un service exterieur, alors que le produit tient
        sans reseau sortant une fois les images en cache.
        """
        with registry() as connection:
            return images_service.verify(connection, fetch=_lecteur_de_depot())

    @app.get("/v1/forge", tags=["forge"])
    def host() -> dict[str, object]:
        """Capacité de la Forge et état des pools.

        C'est ici que l'admission control devient observable : sans cette vue,
        rien ne permet de savoir pourquoi une création serait refusée.
        """
        with registry() as connection:
            try:
                etat = pools(connection, config.storage_metadata_margin_bytes)
            except HostNotConfigured as erreur:
                raise HTTPException(
                    status_code=409,
                    detail={
                        "error": "forge_not_synced",
                        "message": str(erreur),
                        "remedy": "POST /v1/forge/sync",
                    },
                ) from erreur
            row = connection.execute("SELECT * FROM forge WHERE id = 1").fetchone()
            connection_usage = connection
            adresses = usage(connection)
            # SPK-110 · §58.2 : compté DANS le bloc, pour la même raison.
            reseaux_prives = reseaux_service.usage(connection)
            # Compte DANS le bloc : le dict de reponse est construit apres la
            # fermeture de la connexion. Mesure — « Cannot operate on a closed
            # database » a la premiere requete.
            sparks_comptes = connection.execute(
                "SELECT COUNT(*) AS n FROM spark"
            ).fetchone()["n"]
        return {
            "hostname": row["hostname"],
            # docs/DAT.md §40.3 : l'ecran de la Forge doit pouvoir dire si la
            # pile est a jour SANS second appel.
            "build": build.identity(),
            "cpu": {
                "cores_total": row["cpu_cores_total"],
                "threads_total": row["cpu_threads_total"],
                "cores_dedicated": etat.dedicated_cores,
            },
            "memory": {"total_bytes": row["memory_total_bytes"]},
            # SPK-135 · §5.3 bis : d'où vient la capacité réseau. Une capacité
            # DÉCLARÉE se dit déclarée ; personne ne l'a mesurée.
            "network": {"total_bps": row["network_total_bps"],
                        "source": row["network_source"]},
            # docs/DAT.md §27.3 : la console doit pouvoir énoncer la soustraction
            # TERME À TERME. La somme seule ne dit pas laquelle des deux vannes
            # tourner — zfs_arc_max, ou SPARKD_MEMORY_RESERVE.
            "reserves": {
                "memory_bytes": row["memory_reserve_bytes"],
                "arc_bytes": row["memory_arc_bytes"],
                "margin_bytes": row["memory_margin_bytes"],
                "storage_bytes": row["storage_reserve_bytes"],
                # Marge de metadonnees PAR SPARK (docs/DAT.md §8.8). Elle est
                # publiee parce qu'elle grossit l'alloue du pool : invisible du
                # locataire, elle doit etre nommable par l'exploitant, sans quoi
                # l'ecart entre la somme des tailles vendues et l'alloue serait
                # inexplicable a l'ecran.
                "storage_metadata_margin_bytes": (
                    config.storage_metadata_margin_bytes
                ),
                # Ce que la marge coute REELLEMENT au pool a cet instant. Le
                # calcul se fait ici, ou le nombre de Sparks est connu : la
                # console enonce, elle ne recompose pas (§8.8.2).
                "storage_metadata_total_bytes": (
                    config.storage_metadata_margin_bytes * sparks_comptes
                ),
                # Le plafond est PERSISTÉ — il vient du relevé de topologie. La
                # consommation, elle, est lue À CHAQUE REQUÊTE : la stocker
                # présenterait une valeur périmée comme actuelle. `null` quand
                # elle n'est pas mesurable : ce n'est pas zéro (docs/DAT.md
                # §13.12, §16.2).
                "arc_used_bytes": hostmem.arc_used(),
            },
            "pools": etat.as_dict(),
            "addresses": {
                "capacity": adresses.capacity,
                "used": adresses.used,
                "free": adresses.free,
                "dhcp_dynamic_range": DHCP_RANGE,
            },
            # SPK-110 · §58.2 : le pool des sous-réseaux privés, comme celui des
            # adresses — capacité, attribués, libres.
            "private_networks": reseaux_prives,
            "topology_synced_at": row["topology_synced_at"],
            # SPK-62 · docs/DAT.md §47.6 : l'échec du canal hors bande est DIT.
            # `configured: false` ne veut PAS dire « tout va bien » : les
            # compteurs valent alors zéro parce que rien n'est surveillé, et
            # l'écran doit le dire autrement (§14.6).
            "notify": app.state.notify_all.etat(),
            # docs/DAT.md §7.3 bis, §32.2 : la reservation est un PLANCHER
            # depuis l'arbitrage du 2026-08-21. Ni « garantie absolue », ni
            # « non garantie » — les deux seraient faux.
            # docs/DAT.md §32.2 : arbitrage du 2026-08-21. La reservation est un
            # PLANCHER — tenu sous contention totale, depasse des qu'une tranche
            # de la Forge est au repos. Mesure du 2026-08-21 : 47,9 % obtenus
            # pour 47,4 % predits. La valeur est LUE par l'ecran (§27.6).
            "reservation_guarantee": "floor_under_contention",
        }

    @app.post("/v1/forge/sync", tags=["forge"], status_code=200)
    def forge_sync() -> dict[str, object]:
        """Relève la topologie depuis Incus et l'écrit dans le registre."""
        try:
            with registry() as connection:
                topology = sync(
                    connection, app.state.incus, config.storage_pool,
                    operating_margin=config.memory_reserve_bytes,
                    metadata_margin=config.storage_metadata_margin_bytes,
                    # SPK-135 · §5.3 bis : à défaut d'une carte qui l'annonce.
                    network_declared_mbit=config.network_capacity_mbit,
                )
        except (IncusError, InventoryError) as erreur:
            raise HTTPException(
                status_code=503,
                detail={"error": "incus_unavailable", "message": str(erreur)},
            ) from erreur
        return {
            "hostname": topology.hostname,
            "cpu_cores_total": topology.cpu_cores_total,
            "cpu_threads_total": topology.cpu_threads_total,
            "memory_total_bytes": topology.memory_total_bytes,
            "memory_reserve_bytes": topology.memory_reserve_bytes,
            "memory_detail": topology.memory_detail,
            "network_total_bps": topology.network_total_bps,
            "network_source": topology.network_source,
            "storage_total_bytes": topology.storage_total_bytes,
        }

    # --- réseaux privés (SPK-110, docs/DAT.md §58) ------------------------------

    def _refus_reseau(erreur: Exception) -> HTTPException:
        if isinstance(erreur, reseaux_service.ReseauIntrouvable):
            return HTTPException(status_code=404, detail={"error": "not_found", "message": str(erreur)})
        if isinstance(erreur, reseaux_service.PoolEpuise):
            return HTTPException(status_code=409, detail={"error": "pool_exhausted", "message": str(erreur)})
        return HTTPException(status_code=409, detail={"error": "network_refused", "message": str(erreur)})

    @app.get("/v1/networks", tags=["networks"])
    def list_networks() -> dict:
        """Le catalogue des réseaux privés, membres compris, et le pool (§58.4)."""
        with registry() as connection:
            return {"networks": reseaux_service.listing(connection),
                    "pool": reseaux_service.usage(connection)}

    @app.post("/v1/networks", tags=["networks"], status_code=201)
    def create_network(body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                return reseaux_service.create(
                    connection, app.state.incus, str(body.get("name", "")),
                    str(body.get("note", "")))
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur

    @app.get("/v1/networks/{name}", tags=["networks"])
    def get_network(name: str) -> dict:
        with registry() as connection:
            try:
                return reseaux_service.by_name(connection, name)
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur

    @app.delete("/v1/networks/{name}", tags=["networks"])
    def delete_network(name: str) -> dict:
        """Refusé tant qu'il reste un membre ou un lien, nommés (§58.4)."""
        with registry() as connection:
            try:
                reseaux_service.delete(connection, app.state.incus, name)
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur
            return {"deleted": name}

    @app.post("/v1/networks/{name}/members", tags=["networks"], status_code=201)
    def attach_member(name: str, body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, str(body.get("spark", "")))
                # §35.2 : la protection s'applique AVANT tout le reste.
                protection_service.ensure_writable(connection, spark["name"], "network")
                return reseaux_service.attach(connection, app.state.incus, name, spark)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur

    @app.delete("/v1/networks/{name}/members/{spark_name}", tags=["networks"])
    def detach_member(name: str, spark_name: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, spark_name)
                protection_service.ensure_writable(connection, spark["name"], "network")
                reseaux_service.detach(connection, app.state.incus, name, spark)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur
            return {"detached": spark_name, "network": name}

    # --- projets : ranger les Sparks, sans rien leur faire (SPK-116, §61) ------
    #
    # @spec docs/BACKLOG.md#SPK-116 · docs/DAT.md §61.1 (la protection ne s'y
    #       applique pas : ranger n'atteint pas le Spark), §61.3 (la surface)

    def _refus_projet(erreur: Exception) -> HTTPException:
        if isinstance(erreur, projets_service.ProjetIntrouvable):
            return HTTPException(status_code=404, detail={"error": "not_found", "message": str(erreur)})
        if isinstance(erreur, projets_service.NomPris):
            return HTTPException(status_code=409, detail={"error": "name_taken", "message": str(erreur)})
        return HTTPException(status_code=422, detail={"error": "invalid_project", "message": str(erreur)})

    @app.get("/v1/projects", tags=["projects"])
    def list_projects() -> dict:
        """Les projets, par ordre alphabétique, avec leurs Sparks (§61.3)."""
        with registry() as connection:
            return {"projects": projets_service.listing(connection)}

    @app.post("/v1/projects", tags=["projects"], status_code=201)
    def create_project(body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                return projets_service.create(connection, body.get("name"))
            except projets_service.ProjetError as erreur:
                raise _refus_projet(erreur) from erreur

    @app.patch("/v1/projects/{project_id}", tags=["projects"])
    def rename_project(project_id: str, body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                return projets_service.rename(connection, project_id, body.get("name"))
            except projets_service.ProjetError as erreur:
                raise _refus_projet(erreur) from erreur

    @app.delete("/v1/projects/{project_id}", tags=["projects"])
    def delete_project(project_id: str) -> dict:
        """Supprime le projet et rend les Sparks DÉSAFFECTÉS — intacts (§61.1)."""
        with registry() as connection:
            try:
                return {"unassigned": projets_service.delete(connection, project_id)}
            except projets_service.ProjetError as erreur:
                raise _refus_projet(erreur) from erreur

    @app.put("/v1/sparks/{name}/projects", tags=["sparks"])
    def set_spark_projects(name: str, body: dict = Body(...)) -> dict:
        """Range un Spark : ses projets deviennent exactement cette liste.

        Un projet inconnu est une requête invalide (422), pas une ressource
        absente : le Spark, lui, existe. Aucune protection lue (§61.1).
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            try:
                return {"projects": projets_service.set_for_spark(
                    connection, spark, body.get("projects"))}
            except projets_service.ProjetError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_project", "message": str(erreur)}) from erreur

    # --- les liens privés : la portée d'un port publié (SPK-111, §59.4) ------

    @app.get("/v1/networks/{name}/links", tags=["networks"])
    def list_links(name: str) -> dict:
        """Les liens qu'un réseau porte, avec l'adresse que ses membres emploient."""
        with registry() as connection:
            try:
                network = reseaux_service.by_name(connection, name)
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur
            return {"links": ports_service.links_for_network(connection, network["id"])}

    @app.post("/v1/networks/{name}/links", tags=["networks"], status_code=201)
    def publish_link(name: str, body: dict = Body(...)) -> dict:
        """Publie un port d'un Spark DANS ce réseau — la même table que
        `/v1/ports`, la portée en plus (§59.4)."""
        with registry() as connection:
            try:
                network = reseaux_service.by_name(connection, name)
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur
            return _publier_port(connection, body, network)

    @app.delete("/v1/networks/{name}/links/{public_port}", tags=["networks"])
    def withdraw_link(name: str, public_port: int) -> dict:
        with registry() as connection:
            try:
                network = reseaux_service.by_name(connection, name)
            except reseaux_service.ReseauError as erreur:
                raise _refus_reseau(erreur) from erreur
            return _retirer_port(connection, public_port, network)

    @app.get("/v1/sparks/{name}/networks", tags=["sparks"])
    def spark_networks(name: str) -> dict:
        """Les adhésions d'UN Spark, pour son dossier (§58.5) ; les liens qu'il
        EXPOSE dans un réseau privé, et ceux qu'il peut JOINDRE depuis les
        réseaux dont il est membre, avec l'adresse à employer (§59.4)."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            return {
                "memberships": reseaux_service.for_spark(connection, spark["id"]),
                "exposed": [p for p in ports_service.for_spark(connection, spark["id"])
                            if p["network_id"]],
                "consumable": ports_service.consumable_for(connection, spark["id"]),
            }

    @app.get("/v1/forge/isolation", tags=["forge"])
    def forge_isolation() -> dict:
        """L'état d'isolation de chaque Spark, LU dans Incus (SPK-109, §57.3)."""
        with registry() as connection:
            return isolation_service.etat_parc(connection, app.state.incus)

    @app.get("/v1/forge/systeme", tags=["forge"])
    def forge_systeme() -> dict:
        """Les mises à jour du système, relevées en lecture seule.

        @spec docs/BACKLOG.md#SPK-171 · docs/DAT.md §70.5

        Rien n'est lancé qui écrive : ni `apt update`, ni une mise à niveau. Avec
        le pilote factice, le relevé de démonstration, qui porte
        `source: "fake"` et que l'écran affiche comme tel.
        """
        if config.driver == "fake":
            return systeme_service.releve_factice()
        return systeme_service.releve(systeme_service.lecteur_local())

    @app.get("/v1/forge/analyses", tags=["forge"])
    def forge_analyses() -> dict:
        """Les analyses de sécurité de la Forge, lues sans rien écrire.

        @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.6

        L'analyse en cours (ou interrompue), les rapports résumés, l'état des
        signatures de ClamAV et les échéances des deux minuteurs. L'analyseur
        écrit dans sa propre unité ; sparkd ne fait que lire. Sous le pilote
        factice aussi : il n'y a pas de relevé de démonstration, une pile sans
        analyseur rend « jamais analysée ».
        """
        return analyses_service.releve(analyses_service.Lecteur())

    @app.get("/v1/forge/analyses/{identifiant}", tags=["forge"])
    def forge_analyse(identifiant: str) -> dict:
        """Un rapport d'analyse complet ; `404` pour un identifiant hors forme ou inconnu.

        @spec docs/BACKLOG.md#SPK-198 · docs/DAT.md §79.6
        """
        vu = analyses_service.rapport(analyses_service.Lecteur(), identifiant)
        if vu is None:
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": f"aucun rapport d'analyse « {identifiant} »"})
        return vu

    @app.get("/v1/forge/sla", tags=["forge"])
    def forge_sla() -> dict:
        """Le SLA des instantanés de TOUS les Sparks, et la charge de la semaine (SPK-188).

        @spec docs/BACKLOG.md#SPK-188 · docs/DAT.md §76.3, §76.3 bis

        Lecture du registre seule : aucune cellule, aucune prise, aucune ligne d'audit.
        """
        with registry() as connection:
            return sla_service.parc(connection, service.listing(connection))

    @app.get("/v1/forge/health", tags=["forge"])
    def forge_health() -> dict:
        """Les sondes de TOUS les Sparks, rangées du pire au plus sain (SPK-188).

        @spec docs/BACKLOG.md#SPK-188 · docs/DAT.md §76.3

        Lecture du registre seule : aucune sonde n'est jouée. Ni la cible ni la commande
        d'une sonde n'en sortent.
        """
        with registry() as connection:
            return health_service.parc(connection, service.listing(connection))

    @app.post("/v1/forge/isolation", tags=["forge"])
    def forge_isolate() -> dict:
        """« Isoler le parc » : une entrée d'audit par Spark, le protégé refuse
        (SPK-109, §57.3, docs/PROD_MIGRATIONS.md OP-22)."""
        with registry() as connection:
            return isolation_service.isoler_parc(connection, app.state.incus)

    @app.get("/v1/sparks/{name}/isolation", tags=["sparks"])
    def spark_isolation(name: str) -> dict:
        with registry() as connection:
            try:
                return isolation_service.etat_spark(connection, app.state.incus, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur

    def _redistribute(connection, redistribution) -> None:
        """Applique à Incus la reconfiguration des Sparks partagés.

        Le registre a déjà tout écrit dans une transaction (docs/DAT.md
        §7.4 ter) ; cette application-ci est faite Spark par Spark et n'est pas
        atomique. Si elle échoue en chemin, le registre reste la référence.
        """
        cpuset = ",".join(str(c) for c in redistribution.shared_cpus)
        for entree in redistribution.reconfigured:
            config = {"limits.cpu": cpuset}
            if entree["allowance"] is not None:
                config["limits.cpu.allowance"] = entree["allowance"]
            try:
                app.state.incus.update_instance_config(entree["name"], config)
            except (IncusError, InstanceAbsente):
                # Ne pas interrompre : les Sparks suivants doivent être
                # reconfigurés eux aussi. L'écart sera repris à la
                # réconciliation. Une cellule ABSENTE n'est pas une panne : le
                # Spark `shared-pinned` qu'on applique est lui-même dans la liste
                # (mode du pool partagé) avant que sa cellule existe — elle naît
                # ensuite avec son cpuset (§7.4 ter ; tests/test_epingle_application.py).
                continue

    def _refus_cellule_perdue(spark: dict, *, en_panne: bool = False) -> HTTPException:
        """Le refus qui NOMME la perte d'une cellule (docs/DAT.md §12.1.4).

        @spec docs/BACKLOG.md#SPK-67 · docs/DAT.md §12.1.4 (ce que le contrat
              exige des appelants), §14.6 · docs/CONTINGENCE.md §4.5

        Une seule réponse pour tout le produit, et c'est délibéré : `409`,
        `cellule_absente`, le nom du Spark et les deux issues. Un exploitant n'a
        pas à apprendre une réponse différente par écran pour un seul et même
        incident.

        `en_panne` distingue la seule route qui fait davantage : celle du cycle
        de vie, qui a posé un état transitoire AVANT d'appeler le pilote et doit
        donc le refermer. Les autres ne touchent à aucun état — elles refusent
        et n'écrivent rien —, et leur message ne doit donc pas annoncer un
        changement qui n'a pas eu lieu (DESIGN_SYSTEM.md §1.3).

        Le message nomme les gestes comme la CONSOLE les nomme — « Reprendre »,
        « Supprimer » — et non comme l'API les appelle : vu à l'écran le
        2026-08-21, un message qui dit « retry » envoie chercher un bouton qui
        n'existe pas sous ce nom (§1.5 bis). Les noms d'API restent lisibles
        dans `allowed_commands`.

        Il ne reprend jamais la phrase du pilote : elle porte un chemin de l'API
        d'Incus, que le §20 de `CLAUDE.md` interdit d'exposer et qui ne
        diagnostique rien de plus que le nom déjà présent. Elle reste attachée à
        l'exception chaînée, donc au journal du service.
        """
        # Le message ne nomme un BOUTON que là où ce bouton est certain d'être
        # affiché. Vu à l'écran le 2026-08-21 : sur un Spark « arrêté », l'écran
        # offre « Démarrer » et « Supprimer » — pas « Reprendre », qui n'apparaît
        # qu'en panne. Un refus qui envoie chercher « Reprendre » fait donc
        # chercher un bouton absent, exactement la faute que ce même message
        # avait commise dans l'autre sens la veille (§1.5 bis).
        #
        # Le cycle de vie, lui, VIENT de mettre le Spark en panne : les deux
        # boutons y sont garantis, et les nommer est ce qui aide le plus.
        if en_panne:
            suite = ("Le Spark passe en panne. Deux issues, toutes deux par le "
                     "produit : « Reprendre » reconstruit la cellule, "
                     "« Supprimer » rend sa place au pool.")
        else:
            suite = ("Ce geste est impossible tant qu'elle n'est pas là. Depuis "
                     "l'écran du Spark, la cellule peut être reconstruite, ou "
                     "le Spark supprimé pour rendre sa place au pool.")
        raison = (
            f"La cellule du Spark « {spark['name']} » a disparu : Incus ne la "
            f"connaît plus. {suite}")
        return HTTPException(status_code=409, detail={
            "error": "cellule_absente", "message": raison})

    def _apply_to_incus(connection, spark: dict) -> None:
        """Crée réellement l'instance, puis conclut la transition.

        Le registre a déjà sa ligne (docs/DAT.md §14.2) : ce qui suit ne peut
        donc plus laisser d'instance orpheline.
        """
        if spark["cpu_mode"] in ("dedicated", "shared-pinned"):
            deja = core_pool.dedicated_cpus(connection, spark["id"])
            if not deja:
                try:
                    redistribution = core_pool.carve(
                        connection, spark["id"], spark["cpu_cores"]
                    )
                except core_pool.CoreAllocationError as erreur:
                    service.finish(connection, spark["id"], success=False, error=str(erreur))
                    raise HTTPException(status_code=409, detail={
                        "error": "core_allocation_failed",
                        "message": str(erreur)}) from erreur
                _redistribute(connection, redistribution)
            epingles = core_pool.dedicated_cpus(connection, spark["id"])
        else:
            epingles = None

        cpus = core_pool.shared_cpus(connection)
        capacite = core_pool.shared_capacity(connection)
        manifest = Manifest(
            name=spark["name"], image=spark["image"], cpu_mode=spark["cpu_mode"],
            memory_bytes=spark["memory_reservation_bytes"],
            network_burst_bps=spark["network_burst_bps"],
            storage_bytes=spark["storage_bytes"],
            cpu_reservation=spark["cpu_reservation"], cpu_max=spark["cpu_max"],
            cpu_cores=spark["cpu_cores"], cpu_priority=spark["cpu_priority"],
            memory_enforce=spark["memory_enforce"],
            memory_swap=bool(spark["memory_swap"]),
            storage_io_priority=spark["storage_io_priority"],
            runtime=spark["runtime"],
            ipv4_address=spark["ipv4_address"],
            egress_filtered_id=spark["id"] if sortie_service.filtre(spark) else None,
        )
        try:
            config = translate(
                manifest, cpus, capacite, dedicated_cpus=epingles,
                metadata_margin=app.state.config.storage_metadata_margin_bytes,
            )
            # SPK-193 · §78.6 : les ACL AVANT l'instance — Incus refuse une
            # instance dont l'`eth0` nomme une ACL qui n'existe pas encore.
            sortie_service.poser_acl(connection, app.state.incus, spark)
            app.state.incus.create_instance(
                config.as_payload(config_network, config_pool)
            )
        except (TranslationError, IncusError) as erreur:
            service.finish(connection, spark["id"], success=False, error=str(erreur))
            raise HTTPException(status_code=422, detail={
                "error": "apply_failed", "message": str(erreur)}) from erreur
        connection.execute(
            "UPDATE spark SET incus_name = ? WHERE id = ?", (spark["name"], spark["id"])
        )
        service.finish(connection, spark["id"], success=True)
        # SPK-58 · §43.7 : l'environnement est posé DÈS la création, de sorte
        # qu'un `env_file:` du locataire ne casse pas sa pile au premier
        # démarrage en désignant un fichier qui n'existe pas encore.
        try:
            _apply_env(connection, service.get(connection, spark["id"]))
        except (IncusError, InstanceAbsente, env_service.CleError):
            # L'instance existe : ne pas faire échouer sa création. L'écart est
            # repris par le veilleur des démarrages, qui ne connaît pas encore
            # ce PID (§43.5.3).
            pass
        else:
            _noter_demarrage(connection, spark["name"])
        # SPK-105 · §55.5 : les `.?` sont posés dès la création, pour qu'un agent
        # qui entre les trouve. Le mécanisme se découvre alors d'un `ls`, sans
        # qu'on ait eu à le lire quelque part.
        _rattraper_suggestions(connection, service.get(connection, spark["id"]))
        # SPK-49 · §39.4 : les ports déclarés AVANT la création s'ouvrent
        # maintenant. Sans ce geste, un port publié sur un Spark encore
        # `pending` ne s'ouvrirait jamais — il resterait au registre avec un
        # `applied_at` vide, sans que rien ne vienne jamais le combler.
        try:
            if ports_service.apply_devices(
                    connection, app.state.incus, spark["name"], spark["id"]) is not None:
                ports_service.mark_applied(connection, spark["id"])
        except ports_service.PortError:
            # L'instance existe : ne pas faire échouer sa création pour un port.
            # L'écart reste visible par `applied_at` (§39.5).
            pass
        # SPK-110 · §58.4 : les adhésions déclarées AVANT la création se posent
        # maintenant — même règle que les ports, même visibilité de l'écart.
        try:
            reseaux_service.apply_memberships(
                connection, app.state.incus, service.get(connection, spark["id"]))
        except (IncusError, InstanceAbsente, reseaux_service.ReseauError):
            pass

    config_network = config.network_bridge
    config_pool = config.storage_pool

    def _etat_observe(incus_name: str | None) -> service.State | None:
        """L'état que la MACHINE montre, ou `None` si on n'a pas pu le lire.

        @spec docs/BACKLOG.md#SPK-90 · docs/DAT.md §5.5, §14.3

        Même règle que la réconciliation au démarrage (§14.3) : confronter le
        registre à la réalité plutôt que de deviner. `None` est un résultat, pas
        un échec — il fait retomber l'appelant sur `error`, ce qui est honnête
        quand la machine ne répond plus.
        """
        if not incus_name:
            return None
        try:
            etat = app.state.incus.instance_state(incus_name)
        except (IncusError, InstanceAbsente):
            return None
        statut = str((etat or {}).get("status", "")).lower()
        if statut == "running":
            return service.State.RUNNING
        if statut == "stopped":
            return service.State.STOPPED
        return None

    def _apply_keys(connection, spark: dict, rootless: bool | None = None) -> None:
        """Réécrit `authorized_keys` dans le Spark depuis l'état voulu.

        Régénéré en entier, jamais complété : c'est ce qui fait qu'un retrait
        retire réellement (docs/DAT.md §17.1). Avec la seconde porte du §42.2
        quater, cet invariant vaut des DEUX côtés — une clé révoquée qui
        survivrait dans le fichier qu'on oublie est le défaut même que le §17.1
        existe pour empêcher.

        `rootless` force la décision au lieu de la lire dans le dernier relevé.
        L'amorçage en a besoin : il pose la seconde porte dans le même geste que
        celui qui vient de créer le compte, donc AVANT que l'observation ne soit
        écrite. Partout ailleurs, `None` laisse le relevé décider.
        """
        if not spark.get("incus_name"):
            return
        contenu = sshkeys.authorized_keys_content(connection, spark["id"])
        app.state.incus.push_file(
            spark["incus_name"], sshkeys.AUTHORIZED_KEYS, contenu, mode="0600"
        )
        # SPK-95 · §42.2 quater : la SECONDE porte, et seulement quand le relevé
        # dit rootless. Le MÊME contenu, régénéré en entier des deux côtés — une
        # clé révoquée qui survivrait dans le fichier qu'on oublie est
        # exactement le défaut que le §17.1 existe pour empêcher.
        #
        # Root reste la porte administrative : ce second fichier s'ajoute, il ne
        # remplace rien. Il reste écrit par root, de sorte que le compte de
        # service ne puisse pas se réécrire ses propres accès.
        seconde_porte = (rootless if rootless is not None
                         else _identite_rootless(connection, spark) is not None)
        if seconde_porte:
            app.state.incus.push_file(
                spark["incus_name"], bootstrap_service.AUTHORIZED_KEYS_ROOTLESS,
                contenu, mode="0600")
            # SPK-95 · §42.2 quater : et on l'OUVRE, sans quoi `sshd` ne peut
            # pas la lire — mesuré sur la Forge de test, la porte ne s'ouvrait
            # jamais. L'ouverture vit ICI, au plus près de l'écriture, et non au
            # seul amorçage : le §17.1 régénère ce fichier en entier à chaque
            # ajout et à chaque retrait de clé, et `push_file` reposerait un
            # fichier fermé. Une porte qui marche puis cesse de marcher sans
            # geste apparent est la panne que le §42.2 ter décrit.
            #
            # Sans identité connue — l'amorçage écrit AVANT son observation —,
            # l'ouverture ne fait rien ici ; l'amorçage la rejoue en sortant.
            _ouvrir_au_rootless(connection, spark,
                                *bootstrap_service.CHEMINS_SECONDE_PORTE)

    def _identite_rootless(connection, spark: dict) -> dict[str, int] | None:
        """L'identité du compte rootless de CE Spark, ou `None` (SPK-94, §42.2 ter).

        Elle est LUE dans le dernier relevé d'amorçage, jamais devinée. Trois
        états se distinguent, et les confondre poserait un groupe au nom d'un
        compte qui ne sert pas :

        - pas de relevé, ou mode enraciné : il n'y a personne à qui ouvrir ;
        - mode rootless mais identité absente : c'est une ligne écrite avant la
          migration 015, et le §44.4 interdit de la reconstituer depuis l'état
          courant. Les fichiers restent fermés jusqu'au prochain amorçage, que
          l'OP-18 nomme comme le geste à faire ;
        - mode rootless et identité connue : on ouvre.
        """
        releve = briefing_service.observation(connection, spark["id"])
        if not releve or releve.get("docker_mode") != bootstrap_service.ROOTLESS:
            return None
        uid, gid = releve.get("docker_uid"), releve.get("docker_gid")
        if uid is None or gid is None:
            return None
        return {"uid": int(uid), "gid": int(gid)}

    def _identite_au_compte_rootless(connection, spark: dict) -> bool:
        """Le Spark présente-t-il son identité POUR `spark-docker` ? (SPK-167, §17.6)

        Oui quand le dernier relevé d'amorçage dit `rootless` — la même source
        que la seconde porte —, jamais d'après l'existence du compte (§42.2 bis).

        Contrairement à `_identite_rootless`, l'UID et le GID n'entrent pas ici :
        la cellule résout le compte par son NOM au moment du geste. Exiger l'UID
        reproduirait le défaut sur précisément les Sparks amorcés avant la
        migration 015, dont la ligne dit `rootless` sans identité numérique.
        """
        releve = briefing_service.observation(connection, spark["id"])
        return bool(releve) and releve.get("docker_mode") == bootstrap_service.ROOTLESS

    def _ouvrir_au_rootless(connection, spark: dict, dossiers: tuple[str, ...],
                            fichiers: tuple[str, ...],
                            inscriptibles: tuple[str, ...] = ()) -> None:
        """Ouvre au groupe du compte rootless ce qu'on vient de poser (§42.2 ter).

        Ne fait rien hors mode rootless : un Spark enraciné n'a pas de compte à
        qui ouvrir, et ses fichiers restent `0600 root`.

        Un code non nul est une ERREUR ici, contrairement au relevé (§42.5) :
        des fichiers posés mais restés fermés sont exactement le défaut que
        cette unité corrige, et les taire le reproduirait en silence.
        """
        identite = _identite_rootless(connection, spark)
        if identite is None:
            return
        code, _, err = app.state.incus.exec_capture(
            spark["incus_name"],
            bootstrap_service.script_ouverture(identite["gid"], dossiers, fichiers,
                                               inscriptibles))
        if code:
            raise IncusError(
                "Les fichiers ont été posés dans « {} », mais n'ont pas pu être "
                "ouverts au compte rootless (code {}) : {}".format(
                    spark["name"], code, (err or "").strip()[-500:]))

    def _apply_env(connection, spark: dict) -> None:
        """Pose les fichiers d'environnement dans le Spark (SPK-58, §43.2).

        Régénérés EN ENTIER depuis l'état voulu, jamais complétés : c'est ce qui
        fait qu'un retrait retire réellement. Même mécanisme et même motif
        qu'`authorized_keys` — deux mécanismes qui écrivent le même état
        finissent par diverger (§17.1).

        Le fichier des secrets vit dans un **tmpfs** (§43.5.2), il est donc
        reposé à chaque démarrage : c'est ce qui empêche une restauration
        d'instantané de ressusciter un secret révoqué.
        """
        if not spark.get("incus_name"):
            return
        cle = env_service.charger_cle(config.secret_key_file)
        # SPK-211 · §43.7 bis.2 : l'instant est relevé AVANT le dépôt, et retenu
        # APRÈS son succès — un conteneur recréé ensuite a toujours une création
        # postérieure, et un dépôt raté ne marque rien.
        quand = env_livraison.instant()
        contenus = env_service.fichiers(connection, cle, spark["id"])
        for chemin, contenu in contenus.items():
            app.state.incus.push_file(
                spark["incus_name"], chemin, contenu, mode="0600")
        # SPK-94 · §42.2 ter : posés fermés, puis ouverts au compte rootless
        # quand il y en a un. Compose lit `env_file:` côté CLIENT, et ce client
        # tourne sous `spark-docker` : sans cette ligne, la pile du locataire ne
        # démarre pas alors que le produit a posé son environnement.
        _ouvrir_au_rootless(connection, spark, env_service.DOSSIERS_OUVERTS,
                            env_service.FICHIERS_OUVERTS)
        # SPK-211 · §43.7 bis.2 : retenu après l'ouverture au compte rootless —
        # un fichier posé mais illisible par Compose n'est pas encore déposé.
        env_livraison.retenir(connection, cle, spark["id"], contenus, quand)
        # SPK-60 · §44.4 : une variable posee change le briefing lui-meme
        # (ses NOMS, jamais ses valeurs). Le faire dans le meme chemin evite
        # qu'une nouvelle route d'environnement oublie la seconde projection.
        _apply_briefing(connection, spark)
        # SPK-104 · §54.4 : les notes se reposent aux MÊMES moments que
        # l'environnement — création, démarrage, restauration, amorçage — et pour
        # la même raison : ce sont les instants où les fichiers d'une cellule
        # doivent être rétablis. Les accrocher ici plutôt qu'à ces quatre appels
        # évite qu'un cinquième, ajouté demain, les oublie ; c'est l'argument
        # écrit trois lignes plus haut pour le briefing.
        #
        # Le coût est nul sur un Spark sans note — `a_projeter` ne rend rien — et
        # borné à trois écritures de fichier sur un Spark qui en a trois.
        _apply_notes(connection, spark)

    def _noter_demarrage(connection, name: str) -> None:
        """Dit au veilleur le PID d'init que le produit vient de servir.

        @spec docs/BACKLOG.md#SPK-133 · docs/DAT.md §43.5.3

        Sans ce mot, le veilleur verrait au passage suivant un PID qu'il ne
        connaît pas et reposerait une seconde fois. Ne l'appeler qu'APRÈS un
        dépôt réussi : un PID noté sur un dépôt raté ne serait jamais repris.
        """
        spark = service.by_name(connection, name)
        if not spark.get("incus_name"):
            return
        try:
            etat = app.state.incus.instance_state(spark["incus_name"])
        except (IncusError, InstanceAbsente):
            return
        app.state.veilleur.servi(spark["id"], veilleur_service.pid_d_init(etat))

    def _apres_demarrage(connection, name: str) -> None:
        """Ce qu'une cellule que le produit vient de démarrer doit retrouver.

        @spec docs/BACKLOG.md#SPK-133 · docs/DAT.md §43.5.3 (un seul chemin
              « après démarrage »), §43.5.2 · §17.3 (clés) · §55.5 (`.?`)

        *Démarrer* et *Redémarrer* passent tous deux par ici : un second chemin
        finit toujours par en oublier un morceau, et c'est ce qui était arrivé
        au fichier des secrets.
        """
        # Le provisionnement exige une instance DEMARREE. Il installe
        # openssh-server si besoin — environ deux minutes, mesuré — puis pose
        # les clés voulues (docs/DAT.md §17.3).
        try:
            app.state.incus.exec_command(name, sshkeys.PROVISION_SSHD)
            _apply_keys(connection, service.by_name(connection, name))
        except (IncusError, InstanceAbsente):
            # Le Spark tourne ; l'écart sera repris à la réconciliation plutôt
            # que de faire échouer le démarrage.
            pass
        # SPK-58 · §43.5.2 : le fichier des secrets vit dans un tmpfs, il
        # DISPARAÎT à l'arrêt de la cellule. Il ne dépend pas de `sshd` : une
        # panne du provisionnement ne doit pas l'empêcher.
        try:
            _apply_env(connection, service.by_name(connection, name))
        except (IncusError, InstanceAbsente, env_service.CleError):
            # Le PID n'est pas noté : le veilleur reposera au passage suivant.
            pass
        else:
            _noter_demarrage(connection, name)
        # SPK-105 · §55.5 : un `.?` supprimé par le locataire, ou une cellule
        # restaurée d'un instantané antérieur, le retrouve au démarrage. Un `.?`
        # déjà porteur n'est jamais écrasé.
        _rattraper_suggestions(connection, service.by_name(connection, name))
        try:
            _reconcile_ingress(connection)
        except ingress_service.IngressError:
            pass

    def _apply_routes_file(connection, spark: dict) -> None:
        """Pose `/etc/spark/routes`, le fichier réel du §55.3.1.

        @spec docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.3.1

        **Il ne dépend PAS du relevé d'amorçage**, contrairement au briefing.
        Une cellule non amorcée reçoit déjà son `routes.?` (§55.5), et l'en-tête
        de celui-ci nomme `/etc/spark/routes` : laisser le fichier réel absent
        ferait désigner à l'agent un voisin qui n'existe pas.

        Il porte la MÊME grammaire que sa proposition, et c'est le point :
        l'agent lit et écrit la même chose (§43.10.1).
        """
        if not spark.get("incus_name"):
            return
        app.state.incus.push_file(
            spark["incus_name"], suggestions_service.FICHIER_ROUTES,
            suggestions_service.rendre_routes(
                ingress_service.listing(connection), spark["id"]),
            mode="0600")

    def _apply_health_file(connection, spark: dict) -> None:
        """Pose `/etc/spark/health`, le fichier réel du §75.9, depuis le registre.

        @spec docs/BACKLOG.md#SPK-185 · docs/DAT.md §75.9

        Comme `/etc/spark/routes` : il ne dépend pas du relevé d'amorçage, porte la MÊME
        grammaire que sa proposition, et ne porte jamais une sortie de script — seulement
        le motif court du dernier relevé.
        """
        if not spark.get("incus_name"):
            return
        sondes = [dict(r) for r in connection.execute(
            "SELECT * FROM health_check WHERE spark_id = ?", (spark["id"],))]
        app.state.incus.push_file(
            spark["incus_name"], suggestions_service.FICHIER_SANTE,
            suggestions_service.rendre_sante(sondes), mode="0600")

    def _apply_firewall_file(connection, spark: dict) -> None:
        """Pose `/etc/spark/firewall` depuis le registre (SPK-194, §78.7).

        @spec docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7

        Comme `/etc/spark/routes` et `/etc/spark/health` : régénéré en entier, posé avec les
        autres projections, et appelé par le projecteur unique après chaque geste de sortie.
        """
        if not spark.get("incus_name"):
            return
        app.state.incus.push_file(
            spark["incus_name"], suggestions_service.FICHIER_SORTIE,
            suggestions_service.rendre_sortie(sortie_service.etat(connection, spark)), mode="0600")

    def _modele_du_spark(connection, spark: dict, releve) -> dict:
        """Le modèle UNIQUE du briefing, construit à UN seul endroit (§44.8).

        @spec docs/BACKLOG.md#SPK-187 · docs/DAT.md §44.8, §44.12

        Deux sites le construisaient — la projection dans la cellule et la lecture du dossier — et le
        troisième champ à y ajouter aurait été oublié dans l'un des deux. La surveillance et le SLA y
        entrent : des DÉFINITIONS (le briefing filtre lui-même ce qu'il garde, jamais un état).
        """
        return briefing_service.modele(
            spark,
            forge_public_address=config.forge_public_address,
            routes=ingress_service.listing(connection),
            # SPK-102 · §44.2 quater : l'ingress dit lui-même ce qu'il applique,
            # lu dans la configuration qu'il pose, jamais recopié ici.
            ingress_behaviour=ingress_service.comportement(connection),
            ports=ports_service.listing(connection),
            environment=env_service.lister(connection, spark["id"]),
            bootstrap=releve,
            # SPK-104 · §44.8, §54.5 : les notes entrent dans le MODÈLE.
            notes=notes_service.lister(connection, spark["id"]),
            surveillance=health_service.lister(connection, spark)["checks"],
            sla=sla_service.vue(connection, spark),
            # SPK-193 · §78.10 : ce qui sort de ce Spark, des définitions.
            egress=sortie_service.etat(connection, spark),
        )

    def _apply_briefing(connection, spark: dict) -> None:
        """Projette le briefing unique dans une cellule déjà amorcée.

        @spec docs/BACKLOG.md#SPK-60 · docs/DAT.md §44.1 (le panneau), §44.4
              (réécriture), §44.8 (modèle unique) · docs/SCHEMA.md §10 quinquies

        Une cellule sans relevé d'amorçage n'a pas encore de briefing à
        prétendre : elle peut ne pas avoir sshd et Docker. Dès que l'observation
        existe, tout le contenu est régénéré depuis le registre.
        """
        if not spark.get("incus_name"):
            return
        # SPK-105 · §55.3.1 : AVANT la garde du relevé. Les routes ne dépendent
        # pas d'un amorçage, et c'est ici que passent tous les gestes qui les
        # changent — l'accrocher là évite d'énumérer une seconde fois les sept
        # appelants de `_rattraper_briefing`, et d'en oublier un demain.
        _apply_routes_file(connection, spark)
        _apply_health_file(connection, spark)
        _apply_firewall_file(connection, spark)
        releve = briefing_service.observation(connection, spark["id"])
        if releve is None:
            return
        model = _modele_du_spark(connection, spark, releve)
        for chemin, (contenu, mode) in briefing_service.fichiers(model).items():
            app.state.incus.push_file(spark["incus_name"], chemin, contenu, mode=mode)
        # SPK-94 · §44.10 : un agent qui entre par la seconde porte doit pouvoir
        # lire le texte qui lui explique où il est. `/etc/motd` n'en fait pas
        # partie — il reste `0644`, sans quoi il serait invisible à la connexion.
        _ouvrir_au_rootless(connection, spark, briefing_service.DOSSIERS_OUVERTS,
                            briefing_service.FICHIERS_OUVERTS)

    def _secrets_du_spark(connection, spark: dict) -> dict[str, str]:
        """Les valeurs des secrets de ce Spark, pour la GARDE du §54.6.

        @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.6 · §43.5.1

        Elles entrent dans `notes_service.secret_present` et n'en ressortent
        jamais : il rend un NOM de variable. Le §43.5.1 tient — ce qui est
        déchiffré part vers la cellule, ou ne sort pas.

        Aucun secret déclaré, aucune clé n'est chargée : une garde qui exigerait
        la clé pour un Spark qui n'a rien à protéger refuserait d'enregistrer une
        note sur une Forge où le fichier de clé n'a pas encore servi.
        """
        if not any(e.is_secret for e in env_service.lister(connection, spark["id"])):
            return {}
        cle = env_service.charger_cle(config.secret_key_file)
        return env_service.resoudre(connection, cle, spark["id"])["secrets"]

    def _apply_notes(connection, spark: dict) -> bool:
        """Projette les notes du registre dans la cellule (§54.4).

        @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.4 (le registre écrit),
              §54.8 (permissions)

        Même mécanisme et même motif que l'environnement et le briefing :
        régénéré depuis l'état voulu, jamais complété (§43.2, §44.4). Une note
        jamais écrite n'est pas posée — un fichier ne portant que l'en-tête du
        produit ferait croire à un texte que personne n'a rédigé.
        """
        if not spark.get("incus_name"):
            # Pas de cellule : il n'y a rien à poser, et le geste doit le DIRE.
            # Rendre « posé » ici ferait croire qu'un agent entrant trouverait le
            # texte, alors qu'il n'y a pas encore de cellule où entrer.
            return False
        a_poser = notes_service.a_projeter(
            notes_service.lister(connection, spark["id"]))
        if not a_poser:
            return False
        for note in a_poser:
            app.state.incus.push_file(
                spark["incus_name"], note["path"],
                notes_service.contenu_fichier(note["id"], note["body"]),
                mode="0600")
        # SPK-94 · §44.10, §54.8 : posées fermées, puis ouvertes au compte
        # rootless quand il y en a un. Un agent qui entre par la seconde porte
        # doit pouvoir LIRE le texte qui lui explique où il est.
        _ouvrir_au_rootless(connection, spark, notes_service.DOSSIERS_OUVERTS,
                            tuple(note["path"] for note in a_poser))
        return True

    def _lecteur(spark: dict):
        """De quoi lire un chemin DANS la cellule (§55.8)."""
        return lambda chemin: app.state.incus.pull_file(spark["incus_name"], chemin)

    def _pousseur(spark: dict):
        """De quoi écrire un `.?`. Ils sont posés `0600`, puis ouverts."""
        return lambda chemin, contenu: app.state.incus.push_file(
            spark["incus_name"], chemin, contenu, mode="0600")

    def _poser_les_suggestions(connection, spark: dict) -> None:
        """Pose les `.?` absents, et n'écrase jamais une proposition (§55.5).

        @spec docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5, §55.6

        **Appelée aux instants grossiers** — création, démarrage, amorçage — et
        à chaque lecture de l'écran, plutôt que sur chaque geste. Elle coûte six
        lectures dans la cellule, et la lier à `_apply_env` la ferait payer à
        chaque variable posée. La lecture de l'écran est le filet : on ne peut
        pas accepter une proposition sans avoir ouvert la facette qui la montre.
        """
        if not spark.get("incus_name"):
            return
        # Le fichier réel d'abord : l'en-tête de `routes.?` le nomme, et un
        # voisin annoncé mais absent enverrait chercher une panne.
        _apply_routes_file(connection, spark)
        _apply_health_file(connection, spark)
        _apply_firewall_file(connection, spark)
        suggestions_service.poser_manquants(_lecteur(spark), _pousseur(spark))
        # §55.6 : les `.?` sont les SEULS fichiers que le groupe écrit. Le
        # répertoire, lui, reste fermé — sans quoi on pourrait y supprimer
        # `BRIEFING.md` et `env`.
        _ouvrir_au_rootless(
            connection, spark, suggestions_service.DOSSIERS_OUVERTS,
            (suggestions_service.FICHIER_ROUTES,),
            tuple(suggestions_service.chemin(k)
                  for k in suggestions_service.NATURES))

    def _rattraper_suggestions(connection, spark: dict) -> None:
        """Un `.?` manquant n'est pas une panne : il sera posé au prochain
        passage, ou à la première ouverture de l'écran."""
        try:
            _poser_les_suggestions(connection, spark)
        except (IncusError, InstanceAbsente):
            pass

    def _accorder_capacite_docker(connection, spark: dict, brut: dict) -> dict:
        """Le RELEVÉ corrige le registre, jamais l'inverse (SPK-98, §42.13).

        @spec docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.9, §42.13

        `docker_enabled` est posé à la création depuis la famille de l'image :
        c'est tout ce qu'on a avant qu'une cellule existe. Dès qu'une cellule
        répond, elle en sait davantage — une image Debian dont le contenu a été
        remplacé, un alias mal nommé, une variante inattendue.

        On écrit donc ce que la cellule dit, et seulement quand cela diffère :
        une écriture par relevé ferait tourner `updated_at` sur une lecture, qui
        ne change rien.
        """
        capable = bootstrap_service.identite(brut)["capabilities"]["docker"]
        if bool(spark.get("docker_enabled")) == capable:
            return spark
        with transaction(connection):
            connection.execute(
                "UPDATE spark SET docker_enabled = ? WHERE id = ?",
                (1 if capable else 0, spark["id"]))
        return service.get(connection, spark["id"])

    def _rattraper_env(connection, spark: dict) -> None:
        """Reprojette l'environnement sans annuler ce qui est déjà écrit.

        Même règle que `_rattraper_briefing` : le registre fait foi, une
        projection en retard est reprise au prochain démarrage (§43.5.2).
        """
        try:
            _apply_env(connection, spark)
        except (IncusError, InstanceAbsente, env_service.CleError):
            pass

    def _rattraper_seconde_porte(connection, spark: dict) -> None:
        """Ouvre la seconde porte que l'amorçage vient de poser (SPK-95, §42.2 quater).

        Même motif que `_rattraper_env` : l'amorçage a créé le compte dont
        dépend ce fichier, et l'a écrit avant de connaître son identité. Sans ce
        rattrapage, la porte resterait fermée jusqu'au prochain changement de
        clé — c'est-à-dire, pour un locataire qui n'en change jamais, toujours.

        Un échec ne perd rien : le registre fait foi, et le prochain geste sur
        les clés reprojette. Il ne doit surtout pas faire échouer un amorçage
        dont tout le reste a réussi.
        """
        try:
            _ouvrir_au_rootless(connection, spark,
                                *bootstrap_service.CHEMINS_SECONDE_PORTE)
        except (IncusError, InstanceAbsente):
            pass

    def _rattraper_briefing(connection, spark: dict) -> None:
        """Rafraîchit sans annuler un registre déjà écrit (§44.8)."""
        try:
            _apply_briefing(connection, spark)
        except (IncusError, InstanceAbsente, env_service.CleError):
            # Une projection en retard est reprise au démarrage. Annuler une
            # route ou une protection déjà écrite créerait deux vérités.
            pass

    def _reponderer_la_tranche(connection) -> None:
        """Recalcule le poids de la tranche parente (docs/DAT.md §32.2).

        Le poids doit valoir CE QUE LES SPARKS ONT ACHETE. Il se recalcule donc
        a chaque changement d'allocation : une constante rendrait la reservation
        absolue pour un seul taux de remplissage, et fausse partout ailleurs.

        Une tranche absente n'interrompt rien : c'est un hote non prepare, que le
        controle RUN-SLICE du preflight signale. Faire echouer la creation
        rendrait inutilisable un produit qui fonctionne — moins bien, mais qui
        fonctionne (§32.4).
        """
        try:
            etat = pools(connection, config.storage_metadata_margin_bytes)
        except HostNotConfigured:
            return
        # La delegation se reaffirme : systemd la repose a ses rechargements, et
        # une tranche sans controleurs parait correcte tout en n'appliquant rien.
        cgroup_service.ensure_delegation()
        cgroup_service.apply_weight(cgroup_service.slice_weight(
            sold=etat.cpu.allocated,
            capacity=float(etat.physical_cores or etat.cpu.capacity),
            reserve=config.cpu_reserve,
        ))

    _reponderer_au_demarrage()

    def _reconcile_ingress(connection) -> None:
        """Régénère et applique la configuration de Caddy.

        Appelée à chaque changement de route ou d'adresse : la réconciliation
        est le mécanisme normal d'application, pas une réparation (§18.1).
        """
        ingress_service.reconcile(connection, app.state.caddy)

    def _bornes(nom: str | None, points: int | None) -> dict:
        """Valide la fenetre demandee, ou refuse en la NOMMANT (§52.6)."""
        try:
            return historian_service.fenetre(
                nom, points, config.metrics_interval_seconds)
        except historian_service.FenetreInvalide as refus:
            raise HTTPException(status_code=422, detail={
                "error": "fenetre_invalide", "message": str(refus),
                "windows": list(historian_service.FENETRES)}) from refus

    def _supervision(bornes: dict) -> dict:
        """Ce que TOUTE reponse de supervision porte, avant ses series.

        La cadence et la retention sont publiees parce que l'ecran doit pouvoir
        dire « supervision desactivee sur cette Forge » plutot que d'afficher un
        graphique vide (§14.5, SPK-DS-20). Le pas de seau l'est parce qu'une
        valeur agregee sans son pas n'est pas interpretable (§52.6, regle 3).
        """
        return {
            "enabled": config.metrics_interval_seconds > 0,
            "interval_seconds": config.metrics_interval_seconds,
            "retention_seconds": config.metrics_retention_seconds,
            "window": {
                "name": bornes["nom"],
                "seconds": bornes["seconds"],
                "points": bornes["points"],
                "bucket_seconds": round(bornes["bucket_seconds"], 3),
            },
        }

    def _quotas_du_spark(spark: dict) -> dict:
        """A quoi les courbes d'un Spark se comparent (§52.8).

        Les memes references qu'au §20.3, et pour les memes raisons : le reseau
        se compare au PLAFOND, jamais a la reservation que le noyau n'applique
        pas ; le CPU se compare a la reservation, sauf en mode `capped` ou un
        plafond existe reellement.
        """
        mode = spark.get("cpu_mode")
        plafonne = mode == "capped"
        # Les CINQ modes du §7.2, et non deux. Le registre interdit a
        # `cpu_reservation` d'exister en mode `dedicated` (SCHEMA §4) : ne lire
        # qu'elle laissait un Spark a coeurs dedies SANS aucune reference — sa
        # courbe de CPU flottait alors sans rien a quoi se comparer, ce que le
        # §52.8 interdit. Vu a l'ecran le 2026-09-08 sur « postgres-dedie ».
        if plafonne:
            reference_cpu = spark.get("cpu_max")
        elif mode == "dedicated":
            reference_cpu = spark.get("cpu_cores")
        else:
            reference_cpu = spark.get("cpu_reservation")
        return {
            "cpu": reference_cpu,
            "cpu_mode": mode,
            "cpu_capped": plafonne,
            "memory_bytes": spark.get("memory_reservation_bytes"),
            "disk_bytes": spark.get("storage_bytes"),
            "net_bps": spark.get("network_burst_bps"),
        }

    @app.get("/v1/forge/metrics", tags=["metriques"])
    def forge_metrics(window: str | None = None, points: int | None = None) -> dict:
        """Historique d'usage de la Forge, et de chacun de ses Sparks.

        @spec docs/BACKLOG.md#SPK-93 · docs/DAT.md §52.6, §52.7, §52.8

        L'agregat est une SOMME, et il dit combien de Sparks il somme : un Spark
        cree a midi n'a pas de mesure le matin, et une somme dont le nombre de
        termes varie changerait de marche sans que rien n'ait bouge dans la
        machine (§52.7).
        """
        bornes = _bornes(window, points)
        debut = historian_service.maintenant() - timedelta(seconds=bornes["seconds"])
        pas = bornes["bucket_seconds"]

        with registry() as connection:
            try:
                etat_pools = pools(
                    connection, config.storage_metadata_margin_bytes).as_dict()
            except HostNotConfigured:
                # La Forge jamais relevee n'a pas de pools. Les courbes restent
                # tracables, sans ligne de reference : une reference inventee
                # serait pire que son absence (§14.5).
                etat_pools = {}
            lien = connection.execute(
                "SELECT network_total_bps FROM forge WHERE id = 1").fetchone()
            total = historian_service.agregat(
                connection, debut, pas, bornes["points"])
            micro = min(bornes["points"], historian_service.POINTS_MICRO)
            pas_micro = bornes["seconds"] / micro
            par_spark = []
            for spark in service.listing(connection):
                par_spark.append({
                    "spark": spark["name"],
                    "state": spark["state"],
                    "limits": _quotas_du_spark(spark),
                    "series": historian_service.serie(
                        connection, spark["id"], debut, pas_micro, micro),
                })
            dernier = historian_service.dernier_releve(connection)

        return {
            **_supervision(bornes),
            "last_sample_at": dernier,
            "total": total,
            "limits": {
                "cpu": (etat_pools.get("cpu") or {}).get("capacity"),
                "memory_bytes": (etat_pools.get("memory") or {}).get("capacity"),
                "disk_bytes": (etat_pools.get("storage") or {}).get("capacity"),
                "net_bps": lien["network_total_bps"] if lien else None,
            },
            "sparks": par_spark,
            "spark_points": micro,
        }

    @app.get("/v1/sparks/{name}/metrics", tags=["metriques"])
    def spark_metrics(name: str, window: str | None = None,
                      points: int | None = None) -> dict:
        """Historique d'usage d'un Spark, compare a SES quotas (§52.8, §52.11)."""
        bornes = _bornes(window, points)
        debut = historian_service.maintenant() - timedelta(seconds=bornes["seconds"])

        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            serie = historian_service.serie(
                connection, spark["id"], debut,
                bornes["bucket_seconds"], bornes["points"])
            dernier = historian_service.dernier_releve(connection, spark["id"])

        return {
            **_supervision(bornes),
            "spark": name,
            "state": spark["state"],
            "last_sample_at": dernier,
            "series": serie,
            "limits": _quotas_du_spark(spark),
        }

    @app.get("/v1/sparks/{name}/usage", tags=["metriques"])
    def spark_usage(name: str) -> dict:
        """Usage réel, comparé à ce qui est effectivement appliqué."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur

        if spark["state"] != "running" or not spark["incus_name"]:
            return {"spark": name, **metrics_service.stopped(spark)}

        try:
            etat = app.state.incus.instance_state(spark["incus_name"])
        except InstanceAbsente as erreur:
            raise _refus_cellule_perdue(spark) from erreur
        except IncusError as erreur:
            raise HTTPException(status_code=502, detail={
                "error": "incus_failed", "message": str(erreur)}) from erreur

        taux = app.state.rates.observe(
            spark["id"], metrics_service.read_sample(etat)
        )
        # SPK-152 · §49.8 : le plafond en vigueur se RELIT dans le cgroup de la
        # cellule ; Incus peut l'avoir remis à `max` sans que rien ne le dise.
        relu = cgroup_service.plafond_en_vigueur(spark["name"])
        return {"spark": name, **metrics_service.usage(spark, etat, taux, relu)}

    @app.get("/v1/sparks/{name}/snapshots", tags=["instantanes"])
    def list_snapshots(name: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            snapshot_service.sync_sizes(connection, spark, app.state.incus)
            return {
                "snapshots": snapshot_service.listing(connection, spark["id"]),
                # docs/DAT.md §19.5 — la console ne doit jamais présenter un
                # instantané comme une sauvegarde.
                "note": (
                    "Un instantané vit dans le même pool que le Spark : il ne "
                    "protège ni de la perte du pool, ni de celle de la machine, "
                    "et consomme le quota disque du Spark."
                ),
            }

    @app.post("/v1/sparks/{name}/snapshots", tags=["instantanes"], status_code=201)
    def take_snapshot(name: str, body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "snapshot")
                return snapshot_service.create(
                    connection, spark, body.get("name", ""), app.state.incus
                )
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except snapshot_service.SnapshotError as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "snapshot_refused", "message": str(erreur)}) from erreur
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "incus_failed", "message": str(erreur)}) from erreur

    @app.post("/v1/sparks/{name}/snapshots/{snapshot}/restore", tags=["instantanes"])
    def restore_snapshot(name: str, snapshot: str, body: dict = Body(default={})) -> dict:
        """Restaure. Refuse si des instantanés plus récents seraient détruits.

        L'acceptation de leur perte est un drapeau de CETTE requête, jamais une
        option de configuration : une configuration se pose une fois et s'oublie,
        alors que la perte se décide instantané par instantané (§19.1).
        """
        with registry() as connection, ExitStack() as pile:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "snapshot")
                # SPK-133 · §43.5.3 : Incus relance une cellule en marche pour la
                # restaurer. Ce démarrage-là est celui du produit ; le veilleur
                # ne doit pas le journaliser comme venu d'ailleurs.
                pile.enter_context(app.state.veilleur.geste(spark["id"]))
                rendu = snapshot_service.restore(
                    connection, spark, snapshot, app.state.incus,
                    accept_losing_newer=bool((body or {}).get("accept_losing_newer")),
                )
                # SPK-58 · §43.2 : une restauration ramène l'ANCIEN fichier
                # d'environnement dans la cellule. L'état voulu reprend donc la
                # main derrière, comme pour les clés — sans quoi le registre et
                # la cellule diraient deux choses différentes, et c'est la
                # cellule qui gagnerait.
                try:
                    _apply_env(connection, service.by_name(connection, name))
                except (IncusError, InstanceAbsente, env_service.CleError):
                    pass
                else:
                    _noter_demarrage(connection, name)
                return rendu
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except snapshot_service.BlockedByNewer as refus:
                raise HTTPException(status_code=409, detail={
                    "error": "blocked_by_newer_snapshots",
                    "message": str(refus),
                    "blocking": list(refus.blocking),
                    "override": "Renvoyer avec {\"accept_losing_newer\": true}.",
                }) from refus
            except snapshot_service.SnapshotError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "incus_failed", "message": str(erreur)}) from erreur

    @app.delete("/v1/sparks/{name}/snapshots/{snapshot}", tags=["instantanes"])
    def drop_snapshot(name: str, snapshot: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "snapshot")
                snapshot_service.delete(connection, spark, snapshot, app.state.incus)
            except (service.NotFound, snapshot_service.SnapshotError) as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "incus_failed", "message": str(erreur)}) from erreur
            return {"deleted": snapshot}

    # --- SPK-182 · le SLA des instantanés (docs/DAT.md §74) -------------------

    def _corps_sla(body: dict) -> dict:
        """Les champs d'une politique, types vérifiés ; le sens est celui du service."""
        accept = body.get("accept_deletion", False)
        enabled = body.get("enabled", True)
        if not isinstance(accept, bool) or not isinstance(enabled, bool):
            raise HTTPException(status_code=422, detail={
                "error": "invalid_sla",
                "message": "« enabled » et « accept_deletion » sont des booléens."})
        return {"schedule": body.get("schedule", ""),
                "retention_days": body.get("retention_days"),
                "retention_count": body.get("retention_count"),
                "enabled": enabled, "accept_deletion": accept}

    def _erreurs_sla(erreur: Exception, spark: dict | None = None) -> HTTPException:
        if isinstance(erreur, service.NotFound):
            return HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)})
        if isinstance(erreur, sla_service.DeletionRequiresConfirmation):
            return HTTPException(status_code=409, detail={
                "error": "deletion_requires_confirmation", "message": str(erreur),
                "deletions": erreur.deletions})
        if isinstance(erreur, InstanceAbsente) and spark is not None:
            return _refus_cellule_perdue(spark)
        if isinstance(erreur, IncusError):
            return HTTPException(status_code=502, detail={
                "error": "incus_failed", "message": str(erreur)})
        return HTTPException(status_code=422, detail={
            "error": "invalid_sla", "message": str(erreur)})

    @app.get("/v1/sparks/{name}/sla", tags=["instantanes"])
    def get_sla(name: str) -> dict:
        with registry() as connection:
            try:
                return sla_service.vue(connection, service.by_name(connection, name))
            except service.NotFound as erreur:
                raise _erreurs_sla(erreur) from erreur

    @app.post("/v1/sparks/{name}/sla/preview", tags=["instantanes"])
    def preview_sla(name: str, body: dict = Body(...)) -> dict:
        """Ce que la politique proposée ferait, SANS rien écrire (§74.7)."""
        champs = _corps_sla(body)
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                return sla_service.apercu(
                    connection, spark, schedule=champs["schedule"],
                    retention_days=champs["retention_days"],
                    retention_count=champs["retention_count"], enabled=champs["enabled"])
            except (service.NotFound, sla_service.SlaError) as erreur:
                raise _erreurs_sla(erreur) from erreur

    @app.put("/v1/sparks/{name}/sla", tags=["instantanes"])
    def put_sla(name: str, body: dict = Body(...)) -> dict:
        champs = _corps_sla(body)
        with registry() as connection:
            spark = None
            try:
                spark = service.by_name(connection, name)
                # §74.8 : configurer est une ÉCRITURE ; la protection s'applique avant tout.
                protection_service.ensure_writable(connection, name, "sla")
                rendu = sla_service.programmer(
                    connection, spark, app.state.incus, schedule=champs["schedule"],
                    retention_days=champs["retention_days"],
                    retention_count=champs["retention_count"], enabled=champs["enabled"],
                    accept_deletion=champs["accept_deletion"])
            except (service.NotFound, sla_service.SlaError, InstanceAbsente, IncusError) as erreur:
                raise _erreurs_sla(erreur, spark) from erreur
            # SPK-187 · §44.12 : le briefing dit la politique ; il est réécrit après CHAQUE geste de SLA.
            _rattraper_briefing(connection, spark)
            return rendu

    @app.post("/v1/sparks/{name}/sla/{geste}", tags=["instantanes"])
    def basculer_sla(name: str, geste: str) -> dict:
        """`suspend` ou `resume` : suspendre gèle la prise ET la suppression (§74.2)."""
        if geste not in ("suspend", "resume"):
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": f"Geste « {geste} » inconnu."})
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sla")
                rendu = sla_service.basculer(connection, spark, enabled=(geste == "resume"))
            except (service.NotFound, sla_service.SlaError) as erreur:
                raise _erreurs_sla(erreur) from erreur
            _rattraper_briefing(connection, spark)
            return rendu

    @app.delete("/v1/sparks/{name}/sla", tags=["instantanes"])
    def delete_sla(name: str) -> dict:
        """Retire la politique ; **aucun instantané n'est supprimé** (§74.2)."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sla")
                rendu = sla_service.retirer(connection, spark)
            except (service.NotFound, sla_service.SlaError) as erreur:
                raise _erreurs_sla(erreur) from erreur
            _rattraper_briefing(connection, spark)
            return rendu

    # --- SPK-184 · la santé d'un Spark (docs/DAT.md §75) -------------------------

    def _reposer_sante(connection, spark: dict) -> None:
        """Réécrit `/etc/spark/health` ET le briefing après un geste. Une projection : jamais bloquante.

        @spec docs/BACKLOG.md#SPK-187 · docs/DAT.md §44.12 (réécrit après tout geste de sonde), §75.9

        Le projecteur unique rejoue les deux : le fichier de santé d'abord, puis le briefing, qui nomme les
        sondes. Le registre fait foi et vient d'être écrit ; si la cellule ne répond pas, la projection est
        reprise au démarrage ou à la prochaine lecture de l'écran.
        """
        _rattraper_briefing(connection, spark)

    def _erreurs_sante(erreur: Exception) -> HTTPException:
        if isinstance(erreur, service.NotFound):
            return HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)})
        return HTTPException(status_code=422, detail={
            "error": "invalid_health", "message": str(erreur)})

    @app.get("/v1/sparks/{name}/health", tags=["sante"])
    def get_health(name: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise _erreurs_sante(erreur) from erreur
            return health_service.lister(connection, spark)

    @app.get("/v1/sparks/{name}/health/standard", tags=["sante"])
    def get_health_standard(name: str) -> dict:
        """Ce que « Ajouter les sondes standards » poserait sur ce Spark — sans rien écrire (SPK-190).

        @spec docs/BACKLOG.md#SPK-190 · docs/DAT.md §77.3, §77.4
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise _erreurs_sante(erreur) from erreur
            return health_service.standard(connection, spark)

    @app.post("/v1/sparks/{name}/health/standard", tags=["sante"])
    def post_health_standard(name: str) -> dict:
        """Pose les sondes standards qui MANQUENT, par leur nom, sans toucher à une existante (SPK-190).

        @spec docs/BACKLOG.md#SPK-190 · docs/DAT.md §77.3, §77.4

        Une ÉCRITURE : un Spark protégé la refuse (423), côté serveur — l'écran ne fait que le dire.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sante")
                resultat = health_service.poser_standard(connection, spark)
                _reposer_sante(connection, spark)
                return resultat
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    @app.post("/v1/sparks/{name}/health/validate", tags=["sante"])
    def validate_health(name: str, body: dict = Body(...)) -> dict:
        """Valide une définition SANS l'exécuter ni l'écrire (SPK-185, §75.9).

        C'est ce qui permet à la console de dire, ligne par ligne, ce qu'une proposition
        de `health.?` a de refusable AVANT que le propriétaire n'accepte : un domaine qui
        n'est pas une route du Spark, une cadence trop serrée, un seuil hors bornes. Ce
        n'est pas une écriture : elle ne demande pas que le Spark soit inscriptible.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                sonde = health_service.valider(connection, spark, {"name": "essai", **body})
                # SPK-186 · §75.10 : l'écran dit la cadence en clair et les trois prochains
                # relevés — le même calcul que le serveur fera, jamais une seconde grammaire.
                horaire = cron_service.analyser(
                    sonde["schedule"], ecart_minimal=health_service.ECART_MINUTES)
                maintenant = datetime.now(timezone.utc)
                return {"valid": True, **sonde,
                        "description": cron_service.decrire(horaire),
                        "next_runs": [o.isoformat(timespec="seconds")
                                      for o in horaire.occurrences(maintenant, 3)]}
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    @app.post("/v1/sparks/{name}/health/test", tags=["sante"])
    def test_health(name: str, body: dict = Body(...)) -> dict:
        """Exécute une définition UNE fois, sans rien écrire (§75.8).

        Exécuter un script est un GESTE, pas une lecture : sur un Spark protégé, il est
        refusé comme toute écriture. Les relevés planifiés, eux, continuent (§75.8).
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sante")
                # Un essai n'a pas de nom : il n'est pas posé. Celui-ci ne sert qu'à passer
                # la même validation que `PUT`, qui ne doit pas se simplifier pour un essai.
                return health_service.tester(connection, app.state.incus,
                                             app.state.sondes, spark,
                                             {"name": "essai", **body})
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    @app.put("/v1/sparks/{name}/health/{sonde}", tags=["sante"])
    def put_health(name: str, sonde: str, body: dict = Body(...)) -> dict:
        definition = {**body, "name": sonde}
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # §75.8 : poser une sonde est une ÉCRITURE ; la protection s'applique avant tout.
                protection_service.ensure_writable(connection, name, "sante")
                resultat = health_service.poser(connection, spark, definition)
                _reposer_sante(connection, spark)
                return resultat
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    @app.post("/v1/sparks/{name}/health/{sonde}/{geste}", tags=["sante"])
    def basculer_health(name: str, sonde: str, geste: str) -> dict:
        if geste not in ("suspend", "resume"):
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": f"Geste « {geste} » inconnu."})
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sante")
                resultat = health_service.basculer(
                    connection, spark, sonde, enabled=(geste == "resume"))
                _reposer_sante(connection, spark)
                return resultat
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    @app.delete("/v1/sparks/{name}/health/{sonde}", tags=["sante"])
    def delete_health(name: str, sonde: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sante")
                resultat = health_service.retirer(connection, spark, sonde)
                _reposer_sante(connection, spark)
                return resultat
            except (service.NotFound, health_service.SanteError) as erreur:
                raise _erreurs_sante(erreur) from erreur

    # --- ce qui sort d'un Spark (SPK-193, docs/DAT.md §78) ; le SOCLE de la Forge se modifie ici aussi (SPK-196, §78.16) -----

    def _erreurs_sortie(erreur: Exception) -> HTTPException:
        if isinstance(erreur, sortie_service.SocleProtege):
            # §78.16.2 : 423, comme toute protection (§35.5), et la réponse NOMME les Sparks qui retiennent.
            return HTTPException(status_code=423, detail={
                "error": erreur.code, "message": str(erreur), "sparks": erreur.sparks})
        if isinstance(erreur, (service.NotFound, sortie_service.RegleAbsente)):
            return HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)})
        if isinstance(erreur, (IncusError, InstanceAbsente)):
            # §78.8 : un refus d'Incus est RENDU. La transaction est défaite :
            # le registre et la Forge ne divergent pas en silence.
            return HTTPException(status_code=502, detail={
                "error": "incus_failed", "message": str(erreur)})
        return HTTPException(status_code=422, detail={
            "error": getattr(erreur, "code", "egress_refused"), "message": str(erreur)})

    def _cellule_filtree(spark: dict) -> bool | None:
        """L'`eth0` porte-t-il les ACL ? Lu dans Incus, `None` quand on n'a pas pu lire (§31.2)."""
        if not spark.get("incus_name"):
            return None
        try:
            instances = {i.get("name"): i for i in app.state.incus.instances()}
        except IncusError:
            return None
        return sortie_service.etat_cellule(instances.get(spark["incus_name"]), spark)

    @app.get("/v1/forge/egress", tags=["sortie"])
    def get_forge_egress() -> dict:
        """Le socle de sortie de la Forge et ce qu'il gouverne (§78.5, §78.16.1). Lecture du registre seule."""
        with registry() as connection:
            return {"default": sortie_service.DEFAUT_SORTIE, "rules": sortie_service.socle(connection),
                    "sparks": sortie_service.sparks_du_socle(connection)}

    def _rattraper_briefings_du_parc(connection) -> None:
        """Le socle a changé POUR TOUS : le dossier de chaque Spark qui a une cellule le dit (§78.16.3).
        Une projection, jamais bloquante : `_rattraper_briefing` avale ce qu'Incus refuse, et le démarrage reprend."""
        for spark in service.listing(connection):
            _rattraper_briefing(connection, spark)

    @app.post("/v1/forge/egress/validate", tags=["sortie"])
    def validate_forge_egress(body: dict = Body(...)) -> dict:
        """Valide une règle du socle SANS l'écrire (§78.16.1). Ouvert même avec un Spark protégé : ce n'est pas une écriture."""
        with registry() as connection:
            try:
                regle = sortie_service.normaliser(connection, body)
            except sortie_service.SortieError as erreur:
                raise _erreurs_sortie(erreur) from erreur
            for existante in sortie_service.socle(connection):
                if sortie_service.couvre(existante, regle):
                    return {"valid": True, **regle, "already_open": True, "open_by": existante}
            return {"valid": True, **regle, "already_open": False, "open_by": None}

    @app.post("/v1/forge/egress", tags=["sortie"], status_code=201)
    def post_forge_egress(response: Response, body: dict = Body(...)) -> dict:
        """Ouvre une sortie AU SOCLE (§78.16) : elle vaut pour chaque Spark filtré.

        201 posée ; 200 quand le socle l'ouvrait déjà (rien n'est écrit) ; 422 grammaire ;
        **423 tant qu'un Spark filtré est protégé** (le serveur seul décide, CLAUDE.md §10) ;
        502 si Incus refuse l'ACL, le registre étant alors inchangé. Seule l'ACL du socle est reposée.
        """
        with registry() as connection:
            try:
                with transaction(connection):
                    resultat = sortie_service.ajouter_socle(connection, body)
                    if not resultat["already_open"]:
                        sortie_service.poser_acl_socle(connection, app.state.incus)
            except (sortie_service.SortieError, IncusError, InstanceAbsente) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            if resultat["already_open"]:
                response.status_code = 200
            else:
                _rattraper_briefings_du_parc(connection)
            return resultat

    @app.delete("/v1/forge/egress/{rule_id}", tags=["sortie"])
    def delete_forge_egress(rule_id: str) -> dict:
        """Referme une sortie du socle (§78.16.2). **Jamais refusé pour un Spark protégé** : le geste RÉDUIT ce que
        chaque Spark filtré peut joindre. L'audit nomme les protégés ; l'écran les confirme."""
        with registry() as connection:
            try:
                with transaction(connection):
                    retiree = sortie_service.retirer_socle(connection, rule_id)
                    sortie_service.poser_acl_socle(connection, app.state.incus)
            except (sortie_service.SortieError, IncusError, InstanceAbsente) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            _rattraper_briefings_du_parc(connection)
            return {"removed": retiree}

    @app.get("/v1/sparks/{name}/egress", tags=["sortie"])
    def get_egress(name: str) -> dict:
        """L'état de la sortie d'un Spark : filtrée ou non, le socle, ses règles (§78.8).

        `cell_filtered` dit ce que la CELLULE porte, relu dans Incus : il peut
        contredire `filtered` (une cellule récupérée d'une archive, §78.15), et
        l'écran doit pouvoir le dire.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise _erreurs_sortie(erreur) from erreur
            return {**sortie_service.etat(connection, spark), "cell_filtered": _cellule_filtree(spark)}

    @app.post("/v1/sparks/{name}/egress/validate", tags=["sortie"])
    def validate_egress(name: str, body: dict = Body(...)) -> dict:
        """Valide une règle SANS l'écrire (§78.8). Pas une écriture : ouvert sur un Spark protégé."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                regle = sortie_service.normaliser(connection, body)
            except (service.NotFound, sortie_service.SortieError) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            deja = sortie_service.ouverte_par(connection, spark["id"], regle)
            return {"valid": True, **regle, "already_open": deja is not None, "open_by": deja}

    @app.post("/v1/sparks/{name}/egress", tags=["sortie"], status_code=201)
    def post_egress(name: str, response: Response, body: dict = Body(...)) -> dict:
        """Ouvre une sortie au Spark (§78.8). Une ÉCRITURE : refusée sur un Spark protégé (423).

        201 quand la règle est posée ; 200 quand le socle ou une règle du Spark
        l'ouvrait déjà — rien n'est alors écrit (§78.7). L'ACL du Spark est
        reposée EN ENTIER avant que la transaction ne soit validée.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "sortie")
                with transaction(connection):
                    resultat = sortie_service.ajouter(connection, spark, body, "console")
                    if not resultat["already_open"]:
                        sortie_service.poser_acl(connection, app.state.incus, spark)
            except (service.NotFound, sortie_service.SortieError, IncusError, InstanceAbsente) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            if resultat["already_open"]:
                response.status_code = 200
            else:
                # §78.10 : le briefing dit ce qui est ouvert ; une projection, jamais bloquante.
                _rattraper_briefing(connection, service.by_name(connection, name))
            return resultat

    @app.delete("/v1/sparks/{name}/egress/{rule_id}", tags=["sortie"])
    def delete_egress(name: str, rule_id: str) -> dict:
        """Referme une sortie du Spark (§78.8). Le socle ne se retire pas d'ici : `DELETE /v1/forge/egress/{id}` (§78.16).

        **Ouvert sur un Spark protégé** (§78.8, `DESIGN_SYSTEM.md` §6.23) : refermer une sortie
        RÉDUIT ce que le Spark peut joindre, et une protection ne retient jamais un geste qui
        réduit un risque. L'audit le dit ; l'écran le confirme en nommant la protection.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                with transaction(connection):
                    retiree = sortie_service.retirer(connection, spark, rule_id)
                    sortie_service.poser_acl(connection, app.state.incus, spark)
            except (service.NotFound, sortie_service.SortieError, IncusError, InstanceAbsente) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            _rattraper_briefing(connection, service.by_name(connection, name))
            return {"removed": retiree}

    @app.post("/v1/sparks/{name}/egress/filter", tags=["sortie"])
    def filter_egress(name: str) -> dict:
        """« Filtrer la sortie » (§78.5 bis) : attache les ACL, puis le registre le retient.

        Incus D'ABORD : un registre qui dirait « filtrée » sur une cellule qui ne
        l'est pas serait le pire des deux écarts. 409 si le Spark l'est déjà ; le
        geste inverse n'existe pas.

        **Ouvert sur un Spark protégé**, comme refermer une sortie : filtrer RÉDUIT
        l'exposition (`DESIGN_SYSTEM.md` §6.23).
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                if sortie_service.filtre(spark):
                    raise HTTPException(status_code=409, detail={
                        "error": "already_filtered",
                        "message": f"La sortie du Spark « {name} » est déjà filtrée."})
                with transaction(connection):
                    sortie_service.poser_acl(connection, app.state.incus, spark)
                    if spark.get("incus_name"):
                        app.state.incus.update_device_config(
                            spark["incus_name"], "eth0", sortie_service.cles_eth0(spark["id"]))
                    sortie_service.marquer_filtre(connection, spark)
            except (service.NotFound, sortie_service.SortieError, IncusError, InstanceAbsente) as erreur:
                raise _erreurs_sortie(erreur) from erreur
            spark = service.by_name(connection, name)
            _rattraper_briefing(connection, spark)
            return {**sortie_service.etat(connection, spark), "cell_filtered": _cellule_filtree(spark)}

    # --- la protection (SPK-34, docs/DAT.md §35.5) --------------------------

    def _refus_protege(erreur: protection_service.SparkProtected) -> HTTPException:
        """423, et non 409. Confondre « impossible maintenant » et « verrouillé
        exprès » ferait chercher une cause qui n'existe pas (§35.5)."""
        return HTTPException(status_code=423, detail={
            "error": "spark_protected", "message": str(erreur),
            "spark": erreur.spark, "gesture": erreur.geste,
        })

    @app.exception_handler(protection_service.SparkProtected)
    def _protege(request, exc):  # noqa: ANN001 — signature imposée par Starlette
        refus = _refus_protege(exc)
        # ENVELOPPÉ dans « detail », comme toute autre erreur du produit : la
        # console lit `detail.error` partout, et une forme à part pour ce seul
        # refus l'obligerait à connaître l'exception.
        return JSONResponse(status_code=refus.status_code,
                            content={"detail": refus.detail})

    @app.get("/v1/sparks/{name}/protection", tags=["protection"])
    def read_protection(name: str) -> dict:
        """Un booléen et une date. JAMAIS l'empreinte, le sel ou les paramètres."""
        with registry() as connection:
            try:
                return protection_service.status(connection, name)
            except protection_service.ProtectionError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur

    @app.post("/v1/sparks/{name}/protection", tags=["protection"], status_code=200)
    def arm_protection(name: str, body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                rendu = protection_service.arm(connection, name,
                                                   str(body.get("password", "")))
                _rattraper_briefing(connection, service.by_name(connection, name))
                return rendu
            except protection_service.BadProtectionPassword as erreur:
                raise HTTPException(status_code=403, detail={
                    "error": "bad_protection_password",
                    "message": str(erreur)}) from erreur
            except protection_service.ProtectionError as erreur:
                # « Aucun Spark nommé » et « déjà protégé » ne sont pas le même
                # refus : le premier est un 404, le second un 409.
                introuvable = "Aucun Spark" in str(erreur)
                raise HTTPException(
                    status_code=404 if introuvable else 409,
                    detail={"error": "not_found" if introuvable else "already_protected",
                            "message": str(erreur)}) from erreur

    @app.delete("/v1/sparks/{name}/protection", tags=["protection"])
    def lift_protection(name: str, body: dict = Body(default={})) -> dict:
        """Lever DÉSARME durablement (§35.4). Il n'y a pas de fenêtre de temps."""
        with registry() as connection:
            try:
                rendu = protection_service.disarm(
                    connection, name, str((body or {}).get("password", "")))
                _rattraper_briefing(connection, service.by_name(connection, name))
                return rendu
            except protection_service.BadProtectionPassword as erreur:
                raise HTTPException(status_code=403, detail={
                    "error": "bad_protection_password",
                    "message": str(erreur)}) from erreur
            except protection_service.ProtectionError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur

    @app.get("/v1/audit/verify", tags=["audit"])
    def verify_audit_chain() -> dict:
        """État de la chaîne d'intégrité (SPK-38, docs/DAT.md §36.9.5).

        C'est une LECTURE, mais elle est journalisée : le §36.7 en fait l'une des
        deux seules exceptions, avec l'ouverture d'un tunnel, parce qu'elle dit
        qui est venu vérifier et quand.

        Elle ne voit pas la troncature — une chaîne coupée à la fin reste valide.
        Seule l'ancre tenue par la console la détecte (§36.9.6), et la réponse
        porte donc `length` pour que la console puisse la comparer à ce qu'elle
        avait retenu.
        """
        with registry() as connection:
            etat = audit_service.verify_chain(connection)
            # La trace est écrite APRÈS la vérification, sinon elle ferait
            # partie de ce qu'elle vérifie et la tête publiée serait périmée.
            audit_service.record(
                connection, None, "audit.verify",
                "ok" if etat["intact"] else "denied",
                (f"Chaîne vérifiée : {etat['checked']} entrée(s), intacte."
                 if etat["intact"] else
                 f"Chaîne rompue à l'entrée {etat['break']['id']} "
                 f"({etat['break']['reason']})."),
                target_type="audit_log",
                payload={"checked": etat["checked"], "intact": etat["intact"]},
            )
            return etat

    #: SPK-43 · §37.4.6 : les seules actions qu'un appelant EXTÉRIEUR peut
    #: inscrire. Ce sont celles que la console est seule à pouvoir constater —
    #: la session de terminal ne passe pas par `sparkd`. Toute autre action
    #: serait un appelant se faisant passer pour le runtime.
    #: `spark.rescue_exec` est DISTINCTE de `spark.terminal_open`, et c'est le
    #: point du §37.3 : le dépannage passe par `incus exec`, donc par le plan de
    #: contrôle en root chez le locataire. Confondre les deux dans une même
    #: action rendrait impossible ce que le §37.3 demande — relever combien de
    #: fois cette voie a servi. La fermeture reste commune : ce qui doit se
    #: compter, c'est l'emprunt du chemin, pas sa sortie.
    #: SPK-45 · §37.7.4 : les quatre gestes de cycle de vie. QUATRE actions et
    #: non une seule, pour la raison exacte qui a séparé `spark.rescue_exec` de
    #: `spark.terminal_open` — ce qui doit se compter, c'est le GESTE.
    #: « Combien de conteneurs a-t-on tués ce mois-ci » doit se répondre par un
    #: filtre sur l'action, pas par la lecture des charges.
    ACTIONS_DECLARABLES = ("spark.terminal_open", "spark.terminal_close",
                           "spark.rescue_exec",
                           "spark.container_start", "spark.container_stop",
                           "spark.container_restart", "spark.container_kill",
                           #: SPK-132 · §37.7.5 : recréer un conteneur de pile
                           #: Compose, pour qu'il relise son environnement.
                           "spark.container_recreate",
                           #: SPK-45 · §37.4.7 : entrer dans la cellule d'un
                           #: locataire et entrer dans un de ses conteneurs ne
                           #: sont pas le même pouvoir. « Combien de fois est-on
                           #: entré dans un conteneur » doit se répondre par un
                           #: filtre, pas en lisant les charges.
                           "spark.container_terminal_open",
                           "spark.container_terminal_close",
                           #: SPK-69 · §40.6 : l'hôte console est seul à voir
                           #: le paquet changer pendant que sparkd s'arrête.
                           #: Ces deux traces nomment ce pouvoir de Forge sans
                           #: ouvrir une action arbitraire au navigateur.
                           "forge.sparkd_update", "forge.sparkd_rollback",
                           #: SPK-61 · §46.4 bis : la garde SSH refuse un shell
                           #: sur la Forge. Elle ne notifie pas — elle DÉCLARE,
                           #: et c'est `sparkd` qui décide d'inscrire et
                           #: d'alerter. Sans quoi la garde devrait connaître la
                           #: configuration des canaux, ce qui ferait un second
                           #: endroit où le canal se règle.
                           "forge.shell_refused",
                           #: SPK-178 · §71.5 : l'hôte console pose, remplace ou
                           #: retire la clé d'identité d'un Spark en clé de
                           #: déploiement chez GitHub. `sparkd` ne voit jamais ce
                           #: geste : seule la console tient le jeton (§38.1).
                           #: TROIS actions, pour la raison qui sépare les gestes
                           #: de conteneur : ce qui doit se compter, c'est le geste.
                           "spark.deploykey_add", "spark.deploykey_replace",
                           "spark.deploykey_remove",
                           #: SPK-181 · §73.2 : l'hôte console applique des
                           #: paquets par SSH ; sparkd, durci, ne le peut pas. Il
                           #: déclare la demande (signée) puis l'issue.
                           "system.upgrade",
                           #: SPK-199 · §79.7 : l'hôte console démarre une
                           #: analyse de sécurité par SSH ; ni sparkd (durci) ni
                           #: le navigateur ne lancent l'unité. Il déclare la
                           #: demande, signée ; l'issue est le rapport lui-même.
                           "forge.scan",
                           #: SPK-200 · §79.8 : la console déplace un fichier détecté
                           #: en quarantaine, puis le restaure, par SSH. Demande puis
                           #: issue, comme system.upgrade ; le chemin dans `path`.
                           "forge.quarantine", "forge.quarantine_restore")

    #: Clés admises dans la charge. Un champ libre deviendrait le dépôt de
    #: secrets en clair que le §37.5 interdit précisément.
    #: `container` (§37.7.4) : la cible reste le SPARK — c'est lui qui est
    #: protégé, facturé et retrouvé —, et le nom du conteneur entre ici.
    #: `account` (SPK-95 · §37.4.9) : par quelle PORTE la session est entrée.
    #: Sans lui, le journal ne distingue plus une session administrative d'une
    #: session applicative — et c'est ce qu'on cherchera le jour où une cellule
    #: aura changé sans qu'on sache par où.
    #: SPK-178 : `repository`, `fingerprint` et `access` portent un geste de clé
    #: de déploiement. Leurs VALEURS sont bornées plus bas, comme `account` : un
    #: corps de clé ou un jeton passerait sinon sous le nom `repository`.
    CLES_DECLARABLES = ("path", "reason", "duration_seconds", "container",
                        "account", "previous_commit", "target_commit",
                        "repository", "fingerprint", "access",
                        #: SPK-181 : les noms des paquets, séparés par des
                        #: espaces, bornés plus bas comme le dépôt.
                        "packages",
                        #: SPK-199 : le type d'une analyse de sécurité, borné
                        #: plus bas aux deux types de l'analyseur.
                        "scan_type")

    #: Formes admises des trois valeurs de SPK-178 (§71.5). Le dépôt est celui que
    #: la console a déjà validé ; la borne est refaite ici parce que la console
    #: n'est pas une autorité (§37.4.6).
    FORME_DEPOT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$")
    FORME_EMPREINTE = re.compile(r"^SHA256:[A-Za-z0-9+/]{43}$")
    ACCES_DECLARABLES = ("lecture", "ecriture")
    #: SPK-181 · §73.2 : des noms de paquets Debian, et rien d'autre.
    FORME_PAQUETS = re.compile(r"^[a-z0-9][a-z0-9+.-]{0,127}( [a-z0-9][a-z0-9+.-]{0,127}){0,499}$")

    #: Les seules valeurs qu'`account` peut prendre. La console les borne déjà,
    #: mais elle n'est pas une autorité : cette porte est étroite précisément
    #: parce qu'un champ libre y deviendrait le dépôt de secrets en clair que le
    #: §37.5 interdit. Borner la clé sans borner sa valeur n'aurait fermé qu'à
    #: moitié.
    COMPTES_DECLARABLES = ("root", bootstrap_service.COMPTE_ROOTLESS)

    #: SPK-45 · §37.7.4 : un geste REFUSÉ se journalise comme refusé. Ne
    #: journaliser que les succès laisserait invisible une tentative répétée sur
    #: un Spark protégé — exactement ce qu'un journal existe pour montrer.
    #: Deux valeurs, pas un champ libre : le résultat est une information de
    #: journal, pas un message.
    #: SPK-181 · §73.2 : `error` est l'issue d'un geste ACCEPTÉ qui a échoué
    #: (l'application de paquets), ce que `denied` — un refus — ne dit pas.
    RESULTATS_DECLARABLES = ("ok", "denied", "error")

    @app.post("/v1/audit", tags=["audit"], status_code=201)
    def declare_audit(body: dict = Body(...)) -> dict:
        """Inscrit au journal un geste que `sparkd` ne peut pas constater.

        Porte ÉTROITE (docs/DAT.md §37.4.6) : liste blanche d'actions, acteur
        pris de l'en-tête et non du corps, charge bornée à des clés connues.
        """
        action = str(body.get("action", ""))
        if action not in ACTIONS_DECLARABLES:
            raise HTTPException(status_code=422, detail={
                "error": "action_refused",
                "message": f"L'action « {action} » ne peut pas être déclarée de "
                           f"l'extérieur. Admises : {', '.join(ACTIONS_DECLARABLES)}."})
        brut = body.get("payload") or {}
        if not isinstance(brut, dict):
            raise HTTPException(status_code=422, detail={
                "error": "payload_refused", "message": "La charge doit être un objet."})
        resultat = str(body.get("result", "ok"))
        if resultat not in RESULTATS_DECLARABLES:
            raise HTTPException(status_code=422, detail={
                "error": "result_refused",
                "message": f"Le résultat « {resultat} » n'est pas déclarable. "
                           f"Admis : {', '.join(RESULTATS_DECLARABLES)}."})
        inconnues = sorted(set(brut) - set(CLES_DECLARABLES))
        if inconnues:
            raise HTTPException(status_code=422, detail={
                "error": "payload_refused",
                "message": f"Clés refusées : {', '.join(inconnues)}. "
                           f"Admises : {', '.join(CLES_DECLARABLES)}."})
        if "account" in brut and brut["account"] not in COMPTES_DECLARABLES:
            raise HTTPException(status_code=422, detail={
                "error": "payload_refused",
                "message": f"Compte refusé. Admis : {', '.join(COMPTES_DECLARABLES)}."})
        for cle, valable in (
                ("repository", lambda v: isinstance(v, str) and FORME_DEPOT.match(v)),
                ("fingerprint", lambda v: isinstance(v, str) and FORME_EMPREINTE.match(v)),
                ("access", lambda v: v in ACCES_DECLARABLES),
                ("packages", lambda v: isinstance(v, str) and len(v) <= 8000
                 and FORME_PAQUETS.match(v)),
                ("scan_type", lambda v: v in analyse_types)):
            if cle in brut and not valable(brut[cle]):
                raise HTTPException(status_code=422, detail={
                    "error": "payload_refused",
                    "message": f"La valeur de « {cle} » n'a pas la forme admise."})
        with registry() as connection:
            # L'acteur vient du CONTEXTE — l'en-tête posé par l'hôte console
            # (§21.6.2) —, jamais du corps. Laisser une requête choisir son
            # identité au journal la rendrait triviale à falsifier.
            entree = audit_service.record(
                connection, None, action, resultat,
                str(body.get("message", ""))[:500],
                target_type=str(body.get("target_type", "spark")),
                target_id=str(body.get("target_id", "")) or None,
                payload={k: brut[k] for k in CLES_DECLARABLES if k in brut},
            )
        return {"recorded": action, "entry": entree}

    @app.get("/v1/audit", tags=["audit"])
    def audit_trail(limit: int = 100, result: str | None = None,
                    action: str | None = None, actor: str | None = None,
                    actor_class: str | None = None,
                    since: str | None = None,
                    with_signature: bool = False) -> dict:
        """Journal d'audit. Les valeurs sensibles y sont déjà caviardées.

        Un filtre inconnu est REFUSÉ, jamais ignoré (docs/DAT.md §36.8.2) : un
        filtre ignoré rend une liste plus large que demandée, que l'exploitant
        lira comme un résultat filtré. C'est la pire des deux erreurs.

        SPK-40 · §36.10.7 : chaque entrée dit si elle est signée ; la signature
        elle-même ne vient qu'avec `with_signature`, parce qu'elle ne sert qu'à
        qui vérifie et pèse quelques centaines d'octets par ligne.
        """
        with registry() as connection:
            try:
                return {"entries": audit_service.listing(
                    connection, limit=limit, result=result, action=action,
                    actor=actor, actor_class=actor_class, since=since,
                    avec_signature=with_signature,
                )}
            except ValueError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "bad_filter", "message": str(erreur)}) from erreur

    @app.get("/v1/ingress", tags=["ingress"])
    def list_routes() -> dict:
        with registry() as connection:
            return {"routes": ingress_service.listing(connection)}

    @app.get("/v1/ingress/diagnostic", tags=["ingress"])
    def diagnose_routes(spark: str) -> dict:
        """Ce que Caddy et le TLS disent MAINTENANT des routes de ce Spark.

        @spec docs/BACKLOG.md#SPK-130 · docs/DAT.md §18.7
        @spec docs/BACKLOG.md#SPK-156 · docs/DAT.md §18.9.3 (`issuance` par
              route TLS servie, `issuance_journal` une fois)

        Une LECTURE : la configuration vivante de Caddy, une requête réelle et
        une poignée de main TLS par route, sur la boucle locale ; et ce que
        Caddy a écrit de ses tentatives d'émission. Rien n'est écrit, rien
        n'entre au journal (§36.7).
        """
        with registry() as connection:
            try:
                service.by_name(connection, spark)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            return ingress_diagnostic.diagnostiquer(
                connection, spark, app.state.caddy, app.state.sondes)

    @app.post("/v1/ingress/match", tags=["ingress"])
    def match_routes(body: dict = Body(...)) -> dict:
        """Quelles routes servent ces noms ? (SPK-77, docs/DAT.md §38.8.4)

        Une LECTURE, malgré le `POST` : une liste de noms n'a pas sa place dans
        une chaîne de requête, et la console en envoie autant que la zone en
        porte. Rien n'est écrit, rien n'entre au journal.

        `sparkd` ne voit que des noms : le jeton du fournisseur DNS reste sur
        l'hôte console (§38.1).
        """
        domains = body.get("domains", [])
        if not isinstance(domains, list):
            raise HTTPException(status_code=422, detail={
                "error": "bad_domains",
                "message": "« domains » doit être une liste de noms."})
        with registry() as connection:
            return {"matches": ingress_service.match(connection, domains)}

    @app.post("/v1/ingress", tags=["ingress"], status_code=201)
    def add_route(body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, body.get("spark", ""))
                protection_service.ensure_writable(connection, spark["name"], "ingress")
                route = ingress_service.declare(
                    connection, spark["id"], body.get("domain", ""),
                    int(body.get("port", 0)), bool(body.get("tls", True)),
                    # SPK-214 · §82.2 : l'ancre DNS d'un domaine tenu ailleurs.
                    dns_anchor=body.get("dns_anchor"),
                )
                _rattraper_briefing(connection, service.by_name(connection, spark["name"]))
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except (ingress_service.IngressError, ValueError, TypeError) as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "route_refused", "message": str(erreur)}) from erreur
            try:
                _reconcile_ingress(connection)
            except ingress_service.IngressError as erreur:
                # La route est enregistrée ; l'écart reste visible par
                # applied_at (§18.5) plutôt que masqué par un succès simulé.
                raise HTTPException(status_code=502, detail={
                    "error": "caddy_unavailable",
                    "message": str(erreur),
                    "route": route["domain"],
                    "note": "Route enregistrée mais non appliquée.",
                }) from erreur
            relue = ingress_service.by_domain(connection, route["domain"])
            # SPK-48 · §18.3 bis : la relecture par domaine ne porte pas le
            # relevé du joker pris. On le rattache, sinon l'écran ne pourrait
            # pas NOMMER le Spark dont cette route prend le pas.
            if route.get("supersedes"):
                relue["supersedes"] = route["supersedes"]
            return relue

    @app.patch("/v1/ingress/{domain}", tags=["ingress"])
    def update_route(domain: str, body: dict = Body(...)) -> dict:
        """Corrige la CIBLE d'une route (SPK-85, docs/DAT.md §18.3 ter).

        Le port et le TLS, jamais le domaine ni le Spark : le domaine identifie
        la route, et la déplacer d'un Spark à un autre doit se voir dans le
        journal des deux — ce geste-là se fait en retirant et en déclarant.

        SPK-214 · docs/DAT.md §82.7 : et l'ancre DNS (`dns_anchor`), qui se
        pose, se change ou se retire (`null`) sans remettre `applied_at` à zéro.
        """
        with registry() as connection:
            try:
                actuelle = ingress_service.by_domain(connection, domain)
                spark = service.get(connection, actuelle["spark_id"])
                protection_service.ensure_writable(connection, spark["name"], "ingress")
                route = ingress_service.update(
                    connection, domain, int(body.get("port", 0)),
                    bool(body.get("tls", True)),
                    # SPK-214 · §82.7 : absente, l'ancre ne change pas ; `null`
                    # la retire. Les deux ne se confondent pas.
                    **({"dns_anchor": body["dns_anchor"]} if "dns_anchor" in body else {}),
                )
            except (ingress_service.IngressError, ValueError, TypeError) as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "route_refused", "message": str(erreur)}) from erreur
            try:
                _reconcile_ingress(connection)
            except ingress_service.IngressError as erreur:
                # La correction est enregistrée ; l'écart reste visible par
                # applied_at (§18.5) plutôt que masqué par un succès simulé.
                raise HTTPException(status_code=502, detail={
                    "error": "caddy_unavailable",
                    "message": str(erreur),
                    "route": route["domain"],
                    "note": "Correction enregistrée mais non appliquée.",
                }) from erreur
            return ingress_service.by_domain(connection, route["domain"])

    @app.delete("/v1/ingress/{domain}", tags=["ingress"])
    def remove_route(domain: str) -> dict:
        with registry() as connection:
            try:
                # §35.2 : « en ajout COMME EN RETRAIT ». Le Spark visé se lit sur
                # la route, pas sur l'URL — c'est le domaine qui la désigne.
                vise = ingress_service.by_domain(connection, domain)
                cible = connection.execute(
                    "SELECT name FROM spark WHERE id = ?", (vise["spark_id"],)
                ).fetchone()
                if cible is not None:
                    protection_service.ensure_writable(connection, cible["name"], "ingress")
                # SPK-141 · §18.8 : la route ne sort du registre qu'une fois
                # Caddy CONFIRMÉ. Retirer d'abord laissait, sur un Caddy
                # injoignable, un registre sans elle et un proxy qui la servait.
                ingress_service.retirer(connection, app.state.caddy, domain)
            except ingress_service.RetraitNonConfirme as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "caddy_unconfirmed", "message": str(erreur)}) from erreur
            except ingress_service.IngressError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if cible is not None:
                _rattraper_briefing(connection, service.by_name(connection, cible["name"]))
            return {"withdrawn": domain}

    # --- Ports publiés (SPK-49 · docs/DAT.md §39) ---------------------------

    @app.get("/v1/ports", tags=["ports"])
    def list_ports() -> dict:
        """Les ports publiés de la FORGE. C'est une liste de la machine, pas
        d'un Spark : un port public est une ressource unique sur la machine."""
        with registry() as connection:
            # Une LISTE, pas un dictionnaire indexé par le port : les clés JSON
            # sont des chaînes, et la forme rendue dépendrait alors du codage.
            return {
                "ports": ports_service.listing(connection),
                "reserved": [
                    {"port": port, "reason": raison}
                    for port, raison in sorted(
                        ports_service.reserved(app.state.config.reserved_ports).items())
                ],
            }

    def _publier_port(connection, body: dict, network: dict | None) -> dict:
        """Publie un port, sur Internet ou dans un réseau privé — le MÊME geste,
        la portée en plus (SPK-111, §59.4)."""
        try:
            spark = service.by_name(connection, body.get("spark", ""))
            # §35 : la protection s'applique AVANT tout le reste.
            protection_service.ensure_writable(connection, spark["name"], "port")
            port = ports_service.publish(
                connection, app.state.incus, spark,
                int(body.get("public_port", 0)), int(body.get("target_port", 0)),
                str(body.get("protocol", "tcp")), str(body.get("note", "")),
                extra_reserved=app.state.config.reserved_ports, network=network,
            )
        except service.NotFound as erreur:
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)}) from erreur
        except (ports_service.PortError, ValueError, TypeError) as erreur:
            raise HTTPException(status_code=409, detail={
                "error": "port_refused", "message": str(erreur)}) from erreur
        try:
            pose = ports_service.apply_devices(
                connection, app.state.incus, spark["name"], spark["id"])
            # `applied_at` n'est renseigné QUE si le pilote a réellement été
            # appelé : un Spark sans instance n'a rien à appliquer, et dater
            # l'application ferait croire à une publication effective.
            if pose is not None:
                ports_service.mark_applied(connection, spark["id"])
        except ports_service.PortError as erreur:
            # La ligne est enregistrée ; l'écart reste visible par
            # `applied_at` plutôt que masqué par un succès simulé (§39.5).
            _rattraper_briefing(connection, service.by_name(connection, spark["name"]))
            raise HTTPException(status_code=502, detail={
                "error": "driver_unavailable",
                "message": str(erreur),
                "port": port["public_port"],
                "note": "Port enregistré mais non appliqué.",
            }) from erreur
        _rattraper_briefing(connection, service.by_name(connection, spark["name"]))
        return ports_service.by_public_port(
            connection, port["public_port"], network["id"] if network else None)

    def _retirer_port(connection, public_port: int, network: dict | None) -> dict:
        """Retire un port dans sa portée, puis REFERME (§39.2, §59.4)."""
        network_id = network["id"] if network else None
        try:
            vise = ports_service.by_public_port(connection, public_port, network_id)
            protection_service.ensure_writable(
                connection, vise["spark_name"], "port")
            ports_service.withdraw(connection, public_port, network_id=network_id)
        except ports_service.PortError as erreur:
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)}) from erreur
        try:
            # On REFERME : la carte des devices est reconstruite sans celui
            # qu'on vient de retirer (§39.2, §39.4).
            ports_service.apply_devices(
                connection, app.state.incus, vise["spark_name"], vise["spark_id"])
        except ports_service.PortError as erreur:
            _rattraper_briefing(
                connection, service.by_name(connection, vise["spark_name"]))
            raise HTTPException(status_code=502, detail={
                "error": "driver_unavailable", "message": str(erreur),
                "note": "Port retiré du registre mais pas encore refermé.",
            }) from erreur
        _rattraper_briefing(
            connection, service.by_name(connection, vise["spark_name"]))
        return {"withdrawn": public_port, "scope": vise["scope"]}

    @app.post("/v1/ports", tags=["ports"], status_code=201)
    def publish_port(body: dict = Body(...)) -> dict:
        """`scope` absent ou `internet` : le port de la Forge qu'on publie depuis
        SPK-49 ; le nom d'un réseau privé : un lien privé (§59.4)."""
        with registry() as connection:
            scope = str(body.get("scope") or ports_service.INTERNET)
            network = None
            if scope != ports_service.INTERNET:
                try:
                    network = reseaux_service.by_name(connection, scope)
                except reseaux_service.ReseauError as erreur:
                    raise _refus_reseau(erreur) from erreur
            return _publier_port(connection, body, network)

    @app.delete("/v1/ports/{public_port}", tags=["ports"])
    def withdraw_port(public_port: int) -> dict:
        """Retire un port d'Internet — les liens se retirent par leur réseau (§59.4)."""
        with registry() as connection:
            return _retirer_port(connection, public_port, None)

    @app.post("/v1/ingress/reconcile", tags=["ingress"])
    def reconcile_routes() -> dict:
        """Reconstruit intégralement la configuration de Caddy depuis le registre."""
        with registry() as connection:
            try:
                return ingress_service.reconcile(connection, app.state.caddy)
            except ingress_service.IngressError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "caddy_unavailable", "message": str(erreur)}) from erreur

    # --- SPK-58 · l'environnement (docs/DAT.md §43.9.5) --------------------

    def _rendu_env(entree) -> dict:
        """Ce que l'API rend d'une entrée. La valeur d'un SECRET n'y est jamais.

        Il n'existe aucune route qui révèle un secret : on le remplace, ou on le
        retire (§43.3). Une route de révélation, même protégée, finirait par être
        appelée par un outil branché sur l'API.
        """
        return {
            "name": entree.name, "is_secret": entree.is_secret,
            "value": entree.value, "fingerprint": entree.fingerprint,
            "scope": entree.scope, "origin": entree.origin,
            "updated_at": entree.updated_at,
            # SPK-64 : sur une entree du CATALOGUE, combien de Sparks l'ont
            # cochee. `0` dit qu'elle ne descend nulle part — sans ce compte, une
            # entree definie ressemble a une entree active, et l'on croit avoir
            # pose une valeur qu'aucune cellule ne recoit.
            "selected_by": entree.selected_by,
        }

    def _cle_de_forge():
        try:
            return env_service.charger_cle(config.secret_key_file)
        except env_service.CleError as erreur:
            raise HTTPException(status_code=503, detail={
                "error": "secret_key_unavailable", "message": str(erreur)}) from erreur

    def _sparks_cibles_du_catalogue(connection, nom: str) -> list[dict]:
        """Les Sparks qui ont choisi cette entrée précise du catalogue.

        Depuis SPK-64, une entrée de Forge n'atteint pas tous les Sparks : elle
        ne change que ceux dont la sélection référence cette entrée. Réemployer
        ici la liste entière des Sparks protégés ferait demander une confirmation
        pour une cellule que le geste ne touche pas.
        """
        return [dict(r) for r in connection.execute(
            "SELECT spark.id, spark.name, spark.incus_name, spark.protected_at"
            " FROM spark"
            " JOIN env_selection selection ON selection.spark_id = spark.id"
            " JOIN env_entry entry ON entry.id = selection.entry_id"
            " WHERE entry.scope = 'forge' AND entry.name = ?"
            " ORDER BY spark.name", (nom,))]

    def _cibles_du_lot(connection, noms: list[str]) -> list[dict]:
        """Les Sparks destinataires d'AU MOINS UNE entree du lot (§43.10.3).

        Dedupliques par Spark : un lot qui change six entrees cochees par le meme
        Spark protege doit poser UNE question, et reposer ses fichiers UNE fois.
        """
        vus: dict[str, dict] = {}
        for nom in noms:
            for spark in _sparks_cibles_du_catalogue(connection, nom):
                vus.setdefault(spark["id"], spark)
        return sorted(vus.values(), key=lambda spark: spark["name"])

    def _garde_de_forge(connection, body: dict, geste: str,
                         cibles: list[dict]) -> None:
        """Informer, puis accepter — la convention du produit (§43.9.5 bis).

        Un refus ferme gèlerait toute la Forge dès qu'un seul Spark est protégé,
        et l'exploitant lèverait alors la protection pour contourner : cela
        protégerait moins, pas plus. Le refus par défaut sert à ce qu'on ne
        touche pas un Spark gelé SANS LE SAVOIR.
        """
        proteges = [spark["name"] for spark in cibles if spark["protected_at"] is not None]
        if proteges and not bool((body or {}).get("accept_protected")):
            raise HTTPException(status_code=409, detail={
                "error": "protected_sparks_affected",
                "message": (
                    f"{geste} au niveau de la Forge touche "
                    f"{len(proteges)} Spark(s) protégé(s) : {', '.join(proteges)}. "
                    "Aucune protection ne sera levée."
                ),
                "protected_sparks": proteges,
                "override": "Renvoyer avec {\"accept_protected\": true}.",
            })

    def _reposer_cibles_du_catalogue(connection, cibles: list[dict]) -> None:
        """Repose l'entrée modifiée chez les seuls Sparks qui l'avaient choisie.

        Un Spark injoignable n'interrompt pas les autres : l'écart sera repris à
        son prochain démarrage (§43.5.2). Les cibles sont relevées AVANT une
        suppression du catalogue, dont la cascade retire ensuite les sélections.
        """
        for spark in cibles:
            if not spark["incus_name"]:
                continue
            try:
                _apply_env(connection, service.get(connection, spark["id"]))
            except (IncusError, InstanceAbsente, env_service.CleError, service.NotFound):
                continue

    @app.get("/v1/env", tags=["environnement"])
    def list_forge_env() -> dict:
        """Le catalogue de la Forge, sélectionné Spark par Spark (§43.6)."""
        with registry() as connection:
            return {"env": [_rendu_env(e) for e in env_service.lister(connection)]}

    @app.put("/v1/env/{name}", tags=["environnement"])
    def set_forge_env(name: str, body: dict = Body(...)) -> dict:
        """Pose ou remplace une entrée de la Forge.

        `PUT` et non `POST`, le nom dans le CHEMIN : le geste est idempotent —
        « cette variable vaut ceci » — et rejouer la requête doit donner le même
        état, pas une seconde entrée (§43.9.5).
        """
        with registry() as connection:
            cibles = _sparks_cibles_du_catalogue(connection, name)
            _garde_de_forge(connection, body, f"Poser « {name} »", cibles)
            try:
                entree = env_service.poser(
                    connection, _cle_de_forge(), "forge", None, name,
                    str((body or {}).get("value", "")),
                    secret=bool((body or {}).get("secret")))
            except env_service.EnvError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            # §43.2 : le registre écrit, la cellule suit. Sans cela, les deux
            # diraient deux choses différentes jusqu'au prochain démarrage.
            _reposer_cibles_du_catalogue(connection, cibles)
            return _rendu_env(entree)

    @app.delete("/v1/env/{name}", tags=["environnement"])
    def unset_forge_env(name: str, body: dict = Body(default={})) -> dict:
        with registry() as connection:
            cibles = _sparks_cibles_du_catalogue(connection, name)
            _garde_de_forge(connection, body, f"Retirer « {name} »", cibles)
            retire = env_service.retirer(connection, "forge", None, name)
            _reposer_cibles_du_catalogue(connection, cibles)
            # §14.5 : ne pas trouver n'est pas une erreur — l'état voulu est
            # « cette variable n'est pas définie », et il est atteint.
            return {"name": name, "removed": retire}

    # --- SPK-97 · l'import d'un lot colle (docs/DAT.md §43.10) --------------
    #
    # Le texte colle n'atteint JAMAIS le serveur : la console l'analyse (§43.10.1)
    # et n'envoie que des entrees structurees. C'est ce qui permet ici de refuser
    # sans avoir a deviner ce qu'une ligne voulait dire.

    def _entrees_du_lot(body: dict) -> list[tuple[str, str, bool]]:
        """Lit `entries` du corps, ou refuse la FORME de la demande.

        Un corps mal forme n'est pas un nom hors grammaire : le distinguer evite
        de renvoyer la regle du shell a qui a envoye autre chose qu'une liste.
        """
        brut = (body or {}).get("entries")
        if not isinstance(brut, list):
            raise HTTPException(status_code=422, detail={
                "error": "invalid_body",
                "message": "Le corps doit porter « entries », une liste "
                           "d'objets {name, value, secret} (docs/DAT.md §43.10.3)."})
        lot: list[tuple[str, str, bool]] = []
        for rang, element in enumerate(brut, start=1):
            if not isinstance(element, dict) or not isinstance(element.get("name"), str):
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_body",
                    "message": f"L'entree n° {rang} du lot n'a pas de nom "
                               "exploitable : il faut {name, value, secret}."})
            lot.append((element["name"], str(element.get("value", "")),
                        bool(element.get("secret"))))
        return lot

    def _rendu_lot(lot) -> dict:
        return {"entries": [_rendu_env(e) for e in lot.entrees],
                "written": len(lot.entrees), "replaced": list(lot.remplacees)}

    @app.post("/v1/env/import", tags=["environnement"])
    def import_forge_env(body: dict = Body(...)) -> dict:
        """Ecrit un LOT au catalogue de la Forge (§43.10.3).

        Le lot ne descend nulle part de lui-meme : le §43.6 revise reste entier,
        et chaque Spark coche ce qu'il recoit. Seules les entrees DEJA cochees
        quelque part ont donc des destinataires, et seuls ceux-la sont nommes par
        la garde du §43.9.5 bis.
        """
        with registry() as connection:
            lot = _entrees_du_lot(body)
            cibles = _cibles_du_lot(connection, [nom for nom, _, _ in lot])
            _garde_de_forge(connection, body,
                            f"Importer {len(lot)} entree(s)", cibles)
            try:
                ecrit = env_service.importer(
                    connection, _cle_de_forge(), "forge", None, lot)
            except env_service.EnvError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            # §43.2 : une SEULE reecriture par cellule, apres tout le lot. Une par
            # entree laisserait autant de fenetres ou la cellule tient un jeu
            # partiel, pour un resultat identique a la fin.
            _reposer_cibles_du_catalogue(connection, cibles)
            return _rendu_lot(ecrit)

    @app.get("/v1/sparks/{name}/env", tags=["environnement"])
    def list_spark_env(name: str) -> dict:
        """Le jeu RÉSOLU du Spark, avec l'origine de chaque valeur (§43.9.4)."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            return {"spark": name, "env": [
                _rendu_env(e) for e in env_service.lister(connection, spark["id"])]}

    @app.put("/v1/sparks/{name}/env/{variable}", tags=["environnement"])
    def set_spark_env(name: str, variable: str, body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # §35.2 : le verrou porte sur l'objet, et poser une variable est
                # une écriture qui LE vise. Le geste de Forge, lui, suit la
                # convention du §43.9.5 bis.
                protection_service.ensure_writable(connection, name, "env")
                entree = env_service.poser(
                    connection, _cle_de_forge(), "spark", spark["id"], variable,
                    str((body or {}).get("value", "")),
                    secret=bool((body or {}).get("secret")))
                _apply_env(connection, service.by_name(connection, name))
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except env_service.EnvError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except (IncusError, InstanceAbsente, env_service.CleError):
                # Le registre est écrit ; la cellule sera rattrapée au prochain
                # démarrage. Le geste n'échoue pas pour autant (§43.5.2).
                pass
            return _rendu_env(entree)

    # --- SPK-64 · la selection (docs/DAT.md §43.6 revise) -------------------
    #
    # Le catalogue de la Forge ne descend plus tout seul. Il descend ou on le
    # COCHE. Sans cela, poser un secret une fois a la Forge le deposait en clair
    # dans toutes les cellules, y compris celles qui n'en avaient aucun usage.

    @app.post("/v1/sparks/{name}/env/selection/{variable}", tags=["environnement"])
    def select_spark_env(name: str, variable: str) -> dict:
        """Fait descendre une entree du catalogue dans CE Spark."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # §35.2 : cocher est une ecriture qui VISE ce Spark — elle change
                # ce que sa cellule recoit.
                protection_service.ensure_writable(connection, name, "env")
                entree = env_service.cocher(connection, spark["id"], variable)
                try:
                    _apply_env(connection, service.by_name(connection, name))
                except (IncusError, InstanceAbsente, env_service.CleError):
                    # Meme regle qu'a la pose : le registre est ecrit, la cellule
                    # sera rattrapee au prochain demarrage (§43.5.2).
                    pass
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except env_service.EnvError as erreur:
                # L'entree n'est pas au catalogue : il n'y a rien a faire
                # descendre. C'est un 404 et non un 422 — ce qui manque est
                # l'entree, pas la forme de la demande.
                raise HTTPException(status_code=404, detail={
                    "error": "unknown_entry", "message": str(erreur)}) from erreur
            return _rendu_env(entree)

    @app.delete("/v1/sparks/{name}/env/selection/{variable}", tags=["environnement"])
    def deselect_spark_env(name: str, variable: str) -> dict:
        """Cesse de faire descendre une entree. La valeur QUITTE la cellule.

        Le retrait effectif vient de `_apply_env`, qui reecrit les fichiers en
        entier depuis l'etat voulu (§43.2). Decocher sans reappliquer laisserait
        la valeur en place et ferait croire a une revocation qui n'a pas eu lieu.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "env")
                decoche = env_service.decocher(connection, spark["id"], variable)
                try:
                    _apply_env(connection, service.by_name(connection, name))
                except (IncusError, InstanceAbsente, env_service.CleError):
                    pass
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            # §14.5 : ne pas trouver n'est pas une erreur. L'etat voulu — « cette
            # entree ne descend pas ici » — est atteint dans les deux cas.
            return {"spark": name, "name": variable, "selected": False,
                    "changed": decoche}

    @app.delete("/v1/sparks/{name}/env/{variable}", tags=["environnement"])
    def unset_spark_env(name: str, variable: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "env")
                retire = env_service.retirer(
                    connection, "spark", spark["id"], variable)
                try:
                    _apply_env(connection, service.by_name(connection, name))
                except (IncusError, InstanceAbsente, env_service.CleError):
                    pass
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            return {"spark": name, "name": variable, "removed": retire}

    @app.post("/v1/sparks/{name}/env/import", tags=["environnement"])
    def import_spark_env(name: str, body: dict = Body(...)) -> dict:
        """Ecrit un LOT en propre sur ce Spark (§43.10.3).

        Contrairement au catalogue, ces entrees valent IMMEDIATEMENT pour ce
        Spark : rien a cocher, elles lui appartiennent. Le verrou du §35.2
        s'applique donc pleinement — le geste vise ce Spark.
        """
        with registry() as connection:
            lot = _entrees_du_lot(body)
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "env")
                ecrit = env_service.importer(
                    connection, _cle_de_forge(), "spark", spark["id"], lot)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except env_service.EnvError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            try:
                # Hors du try precedent : une cellule injoignable n'annule pas un
                # lot deja ecrit au registre, elle sera rattrapee au prochain
                # demarrage (§43.5.2).
                _apply_env(connection, service.by_name(connection, name))
            except (IncusError, InstanceAbsente, env_service.CleError, service.NotFound):
                pass
            return _rendu_lot(ecrit)

    # --- SPK-62 · §47.3 : les canaux d'alerte, réglés au REGISTRE --------------

    # --- SPK-161 · docs/DAT.md §67.6, §67.4 : la destination de la sauvegarde externe -----------------------------
    #
    # Toute écriture exige le mot de passe de garde (§67.6) : REFUSÉ `403` côté serveur, jamais seulement par
    # l'écran (CLAUDE.md §10). Les lectures ne rendent AUCUN secret.

    def _refus_sauvegarde(erreur: Exception) -> HTTPException:
        if isinstance(erreur, cible_service.MotDePasseRefuse):
            return HTTPException(status_code=403, detail={"error": "backup_password", "message": str(erreur)})
        if isinstance(erreur, cible_service.DestinationRefusee):
            return HTTPException(status_code=422, detail={
                "error": "backup_destination_refused", "message": str(erreur), "cause": erreur.rapport.cause,
                "report": erreur.rapport.dict()})
        if isinstance(erreur, cible_service.EtatIncompatible):
            return HTTPException(status_code=409, detail={"error": "backup_state", "message": str(erreur)})
        return HTTPException(status_code=422, detail={"error": "backup_refused", "message": str(erreur)})

    @app.post("/v1/sparks/{name}/backup", tags=["sauvegarde externe"], status_code=202)
    def run_backup(name: str) -> dict:
        """« Sauvegarder maintenant » (§67.8) : pose la demande de génération, qui passe outre le calme ; le fil la produit.

        Aucun mot de passe : c'est un geste de construction, pas une ouverture (§67.9 : `backup.run` ne notifie pas). Un Spark
        protégé se sauvegarde aussi — l'export LIT, il ne modifie ni l'état ni la configuration (§35, §67.7). Une demande déjà
        ouverte pour ce Spark est AVANCÉE, pas doublée : au plus une par Spark.
        """
        try:
            with registry() as connection:
                spark = connection.execute("SELECT id FROM spark WHERE name = ?", (name,)).fetchone()
                if spark is None:
                    raise generation_service.GenerationError(f"Le Spark « {name} » est introuvable : il n'y a rien à sauvegarder.")
                rendu = file_service.demander(connection, spark["id"], audit_service.current_actor()[0])
        except generation_service.GenerationError as erreur:
            introuvable = "introuvable" in str(erreur)
            raise HTTPException(status_code=404 if introuvable else 409, detail={
                "error": "spark_not_found" if introuvable else "backup_destination_not_ready", "message": str(erreur)}) from erreur
        app.state.generateur.reveiller()
        return {"generation": rendu["generation"], "state": rendu["etat"]}

    @app.post("/v1/sparks/{name}/backup/retry", tags=["sauvegarde externe"], status_code=202)
    def retry_backup(name: str) -> dict:
        """« Réessayer maintenant » : un échec n'attend plus son délai de reprise. `409` s'il n'y a rien à réessayer."""
        try:
            with registry() as connection:
                spark = connection.execute("SELECT id FROM spark WHERE name = ?", (name,)).fetchone()
                if spark is None:
                    raise HTTPException(status_code=404, detail={"error": "spark_not_found", "message": f"Le Spark « {name} » est introuvable."})
                rendu = file_service.reessayer_maintenant(connection, spark["id"], audit_service.current_actor()[0])
        except file_service.FileError as erreur:
            raise HTTPException(status_code=409, detail={"error": "backup_nothing_to_retry", "message": str(erreur)}) from erreur
        app.state.generateur.reveiller()
        return {"generation": rendu["generation"], "state": rendu["etat"]}

    @app.get("/v1/sparks/{name}/backup", tags=["sauvegarde externe"])
    def read_backup(name: str) -> dict:
        """Les générations d'un Spark et ce qu'elles couvrent : à jour, en retard (de N instantanés), ou jamais sauvegardé."""
        with registry() as connection:
            spark = connection.execute("SELECT id FROM spark WHERE name = ?", (name,)).fetchone()
            if spark is None:
                raise HTTPException(status_code=404, detail={"error": "spark_not_found", "message": f"Le Spark « {name} » est introuvable."})
            couverture = generation_service.couverture(connection, spark["id"])
            # La progression de l'envoi vit en mémoire du fil (§67.7) : des octets, jamais un pourcentage — l'estimation est une borne haute.
            courante = couverture["current"]
            if courante and courante["state"] == "en_cours":
                octets = app.state.generateur.progression.get(courante["id"])
                if octets is not None:
                    courante["progress"] = {"bytes_sent": octets}
            return {"coverage": couverture, "generations": generation_service.lister(connection, spark["id"])}

    @app.post("/v1/sparks/{name}/backup/verify", tags=["sauvegarde externe"])
    def verify_backup(name: str) -> dict:
        """« Vérifier » la dernière sauvegarde d'un Spark : relit le manifeste et la taille de l'objet (§67.8, §67.10).

        Un geste de LECTURE : aucun mot de passe, rien n'est écrit au bucket ni au registre hors la ligne de journal `backup.verify`
        (qui ne notifie pas, §67.9). Un écart n'est pas une erreur de requête : il se rend en `200`, avec `ok: false` et la cause de chaque ligne.
        """
        try:
            with registry() as connection:
                return verification_service.verifier_generation(connection, _cle_de_forge(), name, audit_service.current_actor()[0])
        except verification_service.VerificationError as erreur:
            introuvable = "introuvable" in str(erreur)
            vide = "rien à vérifier" in str(erreur)
            raise HTTPException(status_code=404 if introuvable else 409, detail={
                "error": "spark_not_found" if introuvable else ("backup_nothing_to_verify" if vide else "backup_state"),
                "message": str(erreur)}) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    @app.post("/v1/sparks/{name}/backup/verify-deep", tags=["sauvegarde externe"], status_code=202)
    def verify_deep_backup(name: str, body: dict = Body(default={})) -> dict:
        """« Vérifier en profondeur » (SPK-165, §67.10) : un travail de la file qui télécharge l'export, le déchiffre et compare le SHA-256 au manifeste.
        Coûteux, à la demande : `202`, le fil le sert — jamais en même temps qu'une génération. Ne restaure rien, n'écrit rien sur le S3."""
        try:
            with registry() as connection:
                rendu = verification_service.demander_profonde(connection, name, audit_service.current_actor()[0], (body or {}).get("generation"))
        except verification_service.Introuvable as erreur:
            raise HTTPException(status_code=404, detail={"error": "backup_verify_not_found", "message": str(erreur)}) from erreur
        except verification_service.Occupee as erreur:
            raise HTTPException(status_code=409, detail={"error": "backup_verify_busy", "message": str(erreur)}) from erreur
        except verification_service.VerificationError as erreur:
            raise HTTPException(status_code=409, detail={
                "error": "backup_nothing_to_verify" if "rien à vérifier" in str(erreur) else "backup_state", "message": str(erreur)}) from erreur
        app.state.generateur.reveiller()
        return rendu

    @app.get("/v1/backup/jobs", tags=["sauvegarde externe"])
    def read_backup_jobs() -> dict:
        """Les travaux de la sauvegarde externe (SPK-165, §67.10) : ce qui court (avec ses octets), ce qui attend (heure, essais, dernière cause), les issues récentes."""
        with registry() as connection:
            return file_service.travaux(connection, dict(app.state.generateur.progression))

    @app.get("/v1/backup/target", tags=["sauvegarde externe"])
    def read_backup_target() -> dict:
        """L'état de la destination. **Aucun secret n'en sort** : ni la clé secrète, ni la clé de sauvegarde."""
        with registry() as connection:
            return cible_service.etat(connection)

    @app.put("/v1/backup/target", tags=["sauvegarde externe"])
    def set_backup_target(body: dict = Body(...)) -> dict:
        """Pose ou change la destination : le mot de passe, la batterie V1–V12, puis le registre.

        Une destination qui ne passe pas la batterie n'est PAS enregistrée : `422` avec le rapport. La clé de
        sauvegarde n'est rendue que dans la réponse qui la génère — une seule fois.
        """
        mot = str(body.get("password") or "")
        changements = {c: v for c, v in body.items() if c != "password"}
        try:
            with registry() as connection:
                return cible_service.configurer(connection, _cle_de_forge(), changements, mot,
                                                audit_service.current_actor()[0])
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    def _geste_sauvegarde(geste, body: dict, *, avec_cle: bool = False, **extra):
        mot = str((body or {}).get("password") or "")
        try:
            with registry() as connection:
                if avec_cle:
                    return geste(connection, _cle_de_forge(), *extra.get("args", ()), mot,
                                 audit_service.current_actor()[0])
                return geste(connection, mot, audit_service.current_actor()[0])
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    def _apres_finalisation(etat_cible: dict) -> None:
        """La destination vient de devenir SAINE : tout Spark à instantané non couvert est demandé (§67.7 b). Au mieux : une
        erreur ici ne défait pas la confirmation de la clé, qui est déjà écrite."""
        if etat_cible.get("state") != "saine":
            return
        try:
            with registry() as connection:
                file_service.apres_finalisation(connection)
            app.state.generateur.reveiller()
        except Exception:  # noqa: BLE001, S110
            pass

    @app.post("/v1/backup/target/verify", tags=["sauvegarde externe"])
    def verify_backup_target(body: dict = Body(default={})) -> dict:
        """« Vérifier maintenant » : la batterie entière, à la demande. Gardée."""
        return _geste_sauvegarde(cible_service.verifier_maintenant, body, avec_cle=True)

    @app.put("/v1/backup/target/settings", tags=["sauvegarde externe"])
    def settings_backup_target(body: dict = Body(...)) -> dict:
        """Le plafond de débit de l'envoi (SPK-165, §67.10). Gardé : `403` sans le mot de passe, `422` pour une valeur hors bornes."""
        try:
            with registry() as connection:
                return cible_service.regler_plafond(connection, str((body or {}).get("password") or ""),
                                                    (body or {}).get("bandwidth_limit_mbit"), audit_service.current_actor()[0])
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    @app.post("/v1/backup/purge", tags=["sauvegarde externe"])
    def purge_backup(body: dict = Body(...)) -> dict:
        """La purge (SPK-165, §67.10) : une génération, ou toutes celles d'un Spark. DEUX barrières côté serveur — le mot de passe de garde
        (`403`) ET la frappe du nom du Spark (`422`) —, jamais l'écran seul. Une Forge ne purge que ses générations ; une génération en cours,
        jamais (`409`). Le manifeste d'abord. Journalisée et notifiée (`backup.purge`)."""
        corps = body or {}
        try:
            with registry() as connection:
                return purge_service.purger(connection, _cle_de_forge(), corps.get("spark_id"), corps.get("generation"),
                                            corps.get("confirm_name"), str(corps.get("password") or ""), audit_service.current_actor()[0])
        except purge_service.Introuvable as erreur:
            raise HTTPException(status_code=404, detail={"error": "backup_purge_not_found", "message": str(erreur)}) from erreur
        except purge_service.Occupee as erreur:
            raise HTTPException(status_code=409, detail={"error": "backup_purge_busy", "message": str(erreur)}) from erreur
        except purge_service.NomRefuse as erreur:
            raise HTTPException(status_code=422, detail={"error": "backup_purge_name", "message": str(erreur)}) from erreur
        except purge_service.PurgeError as erreur:
            raise HTTPException(status_code=502, detail={"error": "backup_purge_failed", "message": str(erreur)}) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    def _refus_recuperation(erreur: "recovery_service.RecuperationError") -> HTTPException:
        """404 : rien à récupérer ; 409 : le lien et le disque sont tenus ; 422 : un contrôle échoue, avec TOUTES ses lignes."""
        if isinstance(erreur, recovery_service.Introuvable):
            return HTTPException(status_code=404, detail={"error": "backup_recover_not_found", "message": str(erreur)})
        if isinstance(erreur, recovery_service.Occupee):
            return HTTPException(status_code=409, detail={"error": "backup_recover_busy", "message": str(erreur)})
        return HTTPException(status_code=422, detail={"error": "backup_recover_refused", "message": str(erreur), "lines": erreur.lignes})

    @app.post("/v1/backup/recover/preview", tags=["sauvegarde externe"])
    def preview_backup_recovery(body: dict = Body(...)) -> dict:
        """Les CONTRÔLES d'une récupération (SPK-166, §67.11) — et RIEN d'autre : ni registre, ni Incus, ni S3, ni journal. Chaque contrôle est une ligne
        (R1…R9) ; un contrôle qui échoue n'est pas une erreur HTTP, c'est `ok: false` avec toutes ses lignes. `404` : rien à récupérer."""
        corps = body or {}
        try:
            with registry() as connection:
                return recovery_service.apercu(connection, app.state.incus, _cle_de_forge(), str(corps.get("spark_id") or ""),
                                               generation=corps.get("generation"), snapshot=corps.get("snapshot"), name=corps.get("name"),
                                               forge_uid=corps.get("forge_uid"), read_key=corps.get("read_key"),
                                               ports_reserves=app.state.config.reserved_ports)
        except recovery_service.RecuperationError as erreur:
            raise _refus_recuperation(erreur) from erreur

    @app.post("/v1/backup/recover", status_code=202, tags=["sauvegarde externe"])
    def recover_from_backup(body: dict = Body(...)) -> dict:
        """Récupère un Spark depuis la sauvegarde externe (SPK-166, §67.11). Rejoue les MÊMES contrôles que l'aperçu — l'écran n'est qu'une aide —,
        pose la récupération en arrière-plan (`202`, suivie par `GET /v1/backup/recoveries/{id}`) et rend le Spark ARRÊTÉ. `422` : un contrôle échoue ;
        `409` : une sauvegarde ou une autre récupération tient le lien. Aucun mot de passe de garde : récupérer n'efface rien, il n'écrit jamais au S3.
        Journalisée et notifiée (`backup.recover`) : elle rend les clés SSH de la fiche."""
        corps = body or {}
        try:
            with registry() as connection:
                demande = recovery_service.demander(connection, app.state.incus, _cle_de_forge(), str(corps.get("spark_id") or ""),
                                                    audit_service.current_actor()[0], generation=corps.get("generation"),
                                                    snapshot=corps.get("snapshot"), name=corps.get("name"),
                                                    forge_uid=corps.get("forge_uid"), read_key=corps.get("read_key"),
                                                    keep_read_key=bool(corps.get("keep_read_key")), password=str(corps.get("password") or ""),
                                                    ports_reserves=app.state.config.reserved_ports)
        except recovery_service.RecuperationError as erreur:
            raise _refus_recuperation(erreur) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur
        cle_brute = _cle_de_forge()
        cle_saisie = corps.get("read_key")          # en MÉMOIRE seulement : jamais écrite, ni au registre ni au journal

        def travail() -> None:
            connexion = connect(config.database)
            try:
                recovery_service.derouler(connexion, app.state.incus, cle_brute, demande["id"], caddy=app.state.caddy,
                                          ports_reserves=app.state.config.reserved_ports, read_key=cle_saisie)
            finally:
                connexion.close()

        threading.Thread(target=travail, name="sparkd-recuperation", daemon=True).start()
        return demande

    @app.get("/v1/backup/read-keys", tags=["sauvegarde externe"])
    def list_backup_read_keys() -> dict:
        """Les clés de lecture gardées (SPK-166, §67.11) : leur IDENTIFIANT, qui les a gardées, quand. **Jamais la clé.**"""
        with registry() as connection:
            return {"keys": recovery_service.cles_de_lecture(connection)}

    @app.post("/v1/backup/read-keys", status_code=201, tags=["sauvegarde externe"])
    def add_backup_read_key(body: dict = Body(...)) -> dict:
        """Garde une clé de lecture sans récupérer (SPK-166, §67.10, section *Clé*). Gardé par le mot de passe de la sauvegarde (`403` d'abord) ; la clé doit être bien formée et
        passer `cles/<id>.verif` (`422`) ; `409` si la destination n'est pas active. `backup.read_key` : journalisé et notifié. La réponse ne porte que l'identifiant — jamais la clé."""
        corps = body or {}
        try:
            with registry() as connection:
                return recovery_service.ajouter_une_cle(connection, _cle_de_forge(), str(corps.get("key") or ""), str(corps.get("password") or ""),
                                                        audit_service.current_actor()[0])
        except recovery_service.RecuperationError as erreur:
            raise _refus_recuperation(erreur) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    @app.delete("/v1/backup/read-keys/{ident}", tags=["sauvegarde externe"])
    def remove_backup_read_key(ident: str, body: dict = Body(default={})) -> dict:
        """Retire une clé de lecture. Gardé par le mot de passe de la sauvegarde (`403`) ; `404` si elle n'est pas gardée. Journalisé, non notifié : c'est réduire un accès."""
        try:
            with registry() as connection:
                return recovery_service.retirer_une_cle(connection, ident, str((body or {}).get("password") or ""), audit_service.current_actor()[0])
        except recovery_service.RecuperationError as erreur:
            raise _refus_recuperation(erreur) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    @app.get("/v1/backup/recoveries/{ident}", tags=["sauvegarde externe"])
    def read_backup_recovery(ident: str) -> dict:
        """Une récupération : son état, son étape, son rapport ligne par ligne. Aucun secret n'en sort."""
        with registry() as connection:
            lue = recovery_service.lire(connection, ident)
        if lue is None:
            raise HTTPException(status_code=404, detail={"error": "backup_recover_not_found", "message": f"La récupération « {ident} » n'existe pas."})
        return lue

    @app.get("/v1/backup/inventory", tags=["sauvegarde externe"])
    def read_backup_inventory() -> dict:
        """L'inventaire EN CACHE (SPK-165, §67.10) : la dernière lecture du S3, datée (`read_at: null` si jamais lue). Aucune requête au S3."""
        with registry() as connection:
            return inventory_service.lu(connection)

    @app.post("/v1/backup/inventory", tags=["sauvegarde externe"])
    def refresh_backup_inventory() -> dict:
        """Relit le bucket (§67.10) : par Forge, par Spark, par génération — sans rien déchiffrer — et met le résultat en cache. Une lecture, sans mot de
        passe : rien n'est écrit au S3. Si le S3 ne répond pas, `502` avec la DERNIÈRE lecture datée (`detail.last`) : l'écran dit l'erreur et garde de quoi montrer."""
        try:
            with registry() as connection:
                return inventory_service.lire(connection, _cle_de_forge())
        except inventory_service.InventaireError as erreur:
            with registry() as connection:
                derniere = inventory_service.lu(connection)
            raise HTTPException(status_code=502, detail={"error": "backup_inventory_unreadable", "message": str(erreur), "last": derniere}) from erreur
        except cible_service.CibleError as erreur:
            raise _refus_sauvegarde(erreur) from erreur

    @app.post("/v1/backup/target/disable", tags=["sauvegarde externe"])
    def disable_backup_target(body: dict = Body(default={})) -> dict:
        """Coupe le filet : les réglages sont gardés, plus de sauvegarde ni de sonde. Gardée, journalisée, notifiée."""
        return _geste_sauvegarde(cible_service.desactiver, body)

    @app.post("/v1/backup/target/enable", tags=["sauvegarde externe"])
    def enable_backup_target(body: dict = Body(default={})) -> dict:
        """Rétablit la destination APRÈS l'avoir revérifiée. Gardée."""
        etat_cible = _geste_sauvegarde(cible_service.reactiver, body, avec_cle=True)
        _apres_finalisation(etat_cible)
        return etat_cible

    @app.post("/v1/backup/target/key/confirm", tags=["sauvegarde externe"])
    def confirm_backup_key(body: dict = Body(...)) -> dict:
        """Le propriétaire RETAPE la clé : la preuve qu'il l'a gardée ailleurs que sur la Forge (§67.4)."""
        etat_cible = _geste_sauvegarde(cible_service.confirmer_cle, body, avec_cle=True,
                                       args=(str((body or {}).get("key") or ""),))
        _apres_finalisation(etat_cible)
        return etat_cible

    @app.post("/v1/backup/target/key/reveal", tags=["sauvegarde externe"])
    def reveal_backup_key(body: dict = Body(default={})) -> dict:
        """Réaffiche la clé de sauvegarde. Gardée, **journalisée et notifiée** : c'est le seul geste qui la rend."""
        return _geste_sauvegarde(cible_service.reveler_cle, body, avec_cle=True)

    @app.get("/v1/notify/channels", tags=["alertes"])
    def read_channels() -> dict:
        """Ce que l'onglet lit. **Aucun secret n'en sort** (§43.3).

        L'URL du webhook n'est pas rendue : elle EST un secret — qui la détient
        écrit dans le salon. On rend son HÔTE, de quoi reconnaître le canal sans
        pouvoir s'en servir.
        """
        with registry() as connection:
            return {**canaux_service.etat(connection),
                    "live": app.state.notify.etat(),
                    "live_smtp": app.state.notify_smtp.etat()}

    @app.post("/v1/notify/preview", tags=["alertes"])
    def preview_channel_message(body: dict = Body(...)) -> dict:
        """Le message tel qu'il partirait, sur un événement d'exemple (SPK-151).

        @spec docs/BACKLOG.md#SPK-151 · docs/DAT.md §47.3.1 (l'aperçu)

        Un CALCUL, pas un geste : rien n'est écrit, rien n'est envoyé, rien
        n'entre au journal (§36.7). Le rendu est celui de l'envoi —
        `notification.texte_envoye` — sur le gabarit TAPÉ, pas sur celui
        enregistré. Le nom de la Forge est celui que le canal porte.
        """
        gabarit = (body or {}).get("template", "")
        if not isinstance(gabarit, str):
            raise HTTPException(status_code=422, detail={
                "error": "template_invalide",
                "message": "Le gabarit est un texte."})
        return notification_service.apercu(gabarit.strip(), app.state.notify.forge)

    @app.put("/v1/notify/channels", tags=["alertes"])
    def set_channels(body: dict = Body(...)) -> dict:
        """Règle les canaux. Exige le mot de passe du §47.3.3.

        **La coupure d'un canal le DIT, par lui**, et pendant qu'il fonctionne encore
        (§47.3.3, §47.3.2 ter) : sans quoi elle serait le seul geste dont personne
        n'entendrait parler — et c'est le premier qu'un attaquant tenterait.
        """
        mot = str(body.get("password") or "")
        # Tout ce qui n'est pas le mot de passe du garde est un changement : un champ inconnu
        # est REFUSÉ par `regler` (422) au lieu d'être ignoré en silence — ignorer ferait croire
        # qu'il a été pris.
        changements = {c: v for c, v in body.items() if c != "password"}
        # La clé de la Forge ne se charge que s'il y a un mot de passe SMTP à sceller : la
        # charger CRÉE le fichier au premier usage, et la plupart des écritures n'en ont pas besoin.
        cle = _cle_de_forge() if changements.get(canaux_service.CHAMP_SECRET) else None
        with registry() as connection:
            # Ce qui veille MAINTENANT, quelle que soit la source de son adresse
            # — registre ou repli par `SPARKD_NOTIFY_URL`. C'est cela qu'une
            # coupure coupe, et le §47.3.3 ne distingue pas les deux.
            vivants_avant = set(app.state.notify_all.vivants())
            try:
                etat = canaux_service.regler(connection, mot, changements,
                                             audit_service.current_actor()[0], cle=cle)
            except canaux_service.MotDePasseRefuse as erreur:
                raise HTTPException(status_code=403, detail={
                    "error": "notify_password", "message": str(erreur)}) from erreur
            except canaux_service.CanalError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "notify_refused", "message": str(erreur)}) from erreur
            url, gabarit = canaux_service.webhook_actif(connection)
            reglage, illisible = canaux_service.smtp_actif(connection, _cle_ou_rien)

        # I-02, arbitré le 2026-09-14, précisé à deux canaux (DAT §47.3.2 ter) : l'avis part si
        # un canal qui veillait ne veillera plus — et non plus seulement si le canal du REGISTRE
        # était actif. Sur une Forge encore sur son repli par environnement, la première
        # écriture débranchait la surveillance sans un mot.
        #
        # Il part sur TOUS les canaux qui veillaient, y compris ceux qui continueront : celui
        # qu'on coupe dit qu'il se tait, l'autre sait qu'il reste seul. Il part APRÈS
        # l'écriture du registre et AVANT `reregler` : le registre écrit ne change rien aux
        # canaux vivants, qui fonctionnent donc encore pour porter l'avis. L'envoyer avant
        # l'écriture annonçait une coupure qui n'avait pas lieu quand le mot de passe était
        # ensuite refusé.
        vivants_apres = {"webhook"} if url else set()
        if reglage is not None and not illisible:
            vivants_apres.add("smtp")
        coupes = sorted(vivants_avant - vivants_apres)
        if coupes:
            noms = {"webhook": "webhook", "smtp": "courriel (SMTP)"}
            restent = sorted(vivants_apres)
            if restent:
                phrase = (f"Le canal {' et '.join(noms[c] for c in coupes)} est DÉSACTIVÉ ; "
                          f"le canal {' et '.join(noms[c] for c in restent)} continue de veiller.")
            else:
                phrase = ("Le canal d'alerte hors bande est DÉSACTIVÉ : plus rien ne veille sur "
                          "cette Forge. C'est le dernier message qu'il porte.")
            app.state.notify_all.poster_a(sorted(vivants_avant), {
                "action": "spark.unprotect", "result": "ok",
                "actor_class": "human",
                "actor": audit_service.current_actor()[0],
                "target_type": "forge", "target_id": "notify",
                "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "message": phrase,
            })
            app.state.notify_all.vider(3.0)
        app.state.notify.reregler(url, gabarit, source="registre")
        app.state.notify_smtp.reregler(reglage, illisible=illisible)
        return {**etat, "live": app.state.notify.etat(),
                "live_smtp": app.state.notify_smtp.etat()}

    @app.get("/v1/ssh-keys", tags=["cles"])
    def list_keys() -> dict:
        with registry() as connection:
            return {"keys": [
                {k: v for k, v in cle.items() if k != "public_key"}
                for cle in sshkeys.listing(connection)
            ]}

    @app.post("/v1/ssh-keys", tags=["cles"], status_code=201)
    def add_key(body: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                cle = sshkeys.register(
                    connection, body.get("label", ""), body.get("public_key", "")
                )
            except sshkeys.SshKeyError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "invalid_key", "message": str(erreur)}) from erreur
            return {k: v for k, v in cle.items() if k != "public_key"}

    @app.delete("/v1/ssh-keys/{label}", tags=["cles"])
    def remove_key(label: str, body: dict = Body(default={})) -> dict:
        """Révoquer n'est JAMAIS refusé par la protection (docs/DAT.md §35.2).

        Le jour où l'on retire l'accès d'une personne partie ou d'une clé qui a
        fui, un refus ne protégerait rien : il laisserait l'accès en place parce
        qu'un interrupteur a été oublié ailleurs. Ce serait transformer un
        garde-fou en vulnérabilité.

        Ce qui reste est le devoir d'INFORMER : le premier appel nomme les Sparks
        protégés touchés, le second porte `accept_protected` et aboutit. Aucun mot
        de passe n'est demandé, et aucune protection n'est levée. S'il n'y a aucun
        Spark protégé, il n'y a pas de refus du tout.
        """
        with registry() as connection:
            try:
                proteges = sshkeys.affected_sparks(connection, label, protected_only=True)
            except sshkeys.SshKeyError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if proteges and not bool((body or {}).get("accept_protected")):
                raise HTTPException(status_code=409, detail={
                    "error": "protected_sparks_affected",
                    "message": (
                        f"Révoquer « {label} » retire son accès à "
                        f"{len(proteges)} Spark(s) protégé(s) : "
                        f"{', '.join(proteges)}. Aucune protection ne sera levée."
                    ),
                    "protected_sparks": proteges,
                    "override": "Renvoyer avec {\"accept_protected\": true}.",
                })
            try:
                concernes = sshkeys.forget(connection, label,
                                           protected_affected=proteges)
            except sshkeys.SshKeyError as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            # Retirer du registre ne suffit pas : les Sparks doivent etre
            # reecrits, sinon la cle continue d'ouvrir la porte.
            for nom in concernes:
                try:
                    _apply_keys(connection, service.by_name(connection, nom))
                except (service.NotFound, IncusError):
                    continue
            return {"forgotten": label, "reconciled": concernes}

    def _cellule_ou_refus(connection, name: str) -> dict:
        """Le Spark, s'il est amorçable. Sinon le refus NOMMÉ du §42.7.

        @spec docs/BACKLOG.md#SPK-54 · docs/DAT.md §42.7
        """
        try:
            spark = service.by_name(connection, name)
        except service.NotFound as erreur:
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)}) from erreur
        # §37.2 : le signal d'une cellule est `incus_name`, renseigné SEULEMENT
        # après une application réussie. Ce n'est pas l'adresse, attribuée dès
        # l'écriture au registre.
        if not spark.get("incus_name"):
            raise HTTPException(status_code=409, detail={
                "error": "spark_not_reachable",
                "message": f"« {name} » n'a pas encore de cellule : il est déclaré, "
                           "ses ressources sont réservées, mais rien ne tourne. "
                           "Créez-le avant de l'amorcer."})
        if spark.get("state") != "running":
            raise HTTPException(status_code=409, detail={
                "error": "spark_not_running",
                "message": f"« {name} » n'est pas en marche. L'amorçage exécute "
                           "des commandes DANS la cellule : elle doit tourner."})
        return spark

    def _lire_amorcage(connection, spark: dict) -> tuple[dict[str, str], list[dict]]:
        """Le relevé brut et son jugement, lus une seule fois (§42.6)."""
        brut = bootstrap_service.releve_brut(app.state.incus, spark["incus_name"])
        voulu = sshkeys.authorized_keys_content(connection, spark["id"])
        # §42.10.4 : le NOMBRE de clés accordées décide de ce qu'une
        # correspondance signifie. Sans lui, un registre vide et une cellule vide
        # se correspondaient, et la ligne se disait « en place ».
        accordees = len(sshkeys.desired_keys(connection, spark["id"]))
        return brut, bootstrap_service.juger(
            brut, bootstrap_service.empreinte(voulu), accordees)

    @app.get("/v1/sparks/{name}/bootstrap", tags=["amorcage"])
    def read_bootstrap(name: str) -> dict:
        """Relevé de l'amorçage. N'écrit RIEN (docs/DAT.md §42.7).

        @spec docs/BACKLOG.md#SPK-54 · docs/DAT.md §42.1, §42.6, §42.7

        Deux routes plutôt qu'une, et la séparation n'est pas décorative : on
        peut regarder sans agir. Faire de la détection l'effet de bord d'une
        écriture obligerait à amorcer pour savoir s'il y a lieu d'amorcer.
        """
        with registry() as connection:
            spark = _cellule_ou_refus(connection, name)
            try:
                # UNE seule exécution dans la cellule (§42.6) : le relevé brut
                # sert à la fois au jugement et au bloc `os`. Le relire serait
                # entrer deux fois chez le locataire pour un seul coup d'œil.
                brut, vus = _lire_amorcage(connection, spark)
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "bootstrap_failed", "message": str(erreur)}) from erreur
            # §42.9.5 : le relevé RÉPOND même quand l'amorçage ne saurait pas
            # agir. On peut regarder sans agir (§42.7), et cela vaut a fortiori
            # pour une cellule qu'on va refuser : c'est là qu'il faut pouvoir
            # lire ce qu'elle est.
            # SPK-98 · §42.13 : la cellule vient de parler ; le registre suit.
            spark = _accorder_capacite_docker(connection, spark, brut)
            return {"spark": name, "reachable": True, "items": vus,
                    "os": bootstrap_service.identite(brut),
                    "supported": bootstrap_service.servie(brut),
                    "docker_enabled": bool(spark["docker_enabled"]),
                    "complete": bootstrap_service.complet(vus)}

    @app.post("/v1/sparks/{name}/bootstrap", tags=["amorcage"], status_code=200)
    def run_bootstrap(name: str, body: dict = Body(default={})) -> dict:
        """Amorce ce qui MANQUE, et rien d'autre (docs/DAT.md §42.1, §42.7).

        @spec docs/BACKLOG.md#SPK-54 · docs/DAT.md §41.2, §42.1, §42.3, §42.8 ·
              docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7 (la remise de l'identité)

        Un second amorçage ne fait rien et le dit. Un geste qui réinstallerait
        « au cas où » redémarrerait le démon Docker du locataire, donc sa
        production, pour rien.
        """
        with registry() as connection:
            spark = _cellule_ou_refus(connection, name)
            # §35 : l'amorçage installe des paquets et redémarre des services
            # chez le locataire. C'est exactement ce que la protection arrête,
            # et elle se lève par son geste distinct — jamais au passage.
            protection_service.ensure_writable(connection, name, "bootstrap")
            # §42.2 : enraciné par DÉFAUT. L'option porte sur ce geste, pas sur
            # le Spark : elle n'est pas stockée au registre, la vérité étant dans
            # la cellule (§42.2 bis).
            mode = (bootstrap_service.ROOTLESS if bool((body or {}).get("rootless"))
                    else bootstrap_service.ENRACINE)
            try:
                brut_avant, avant = _lire_amorcage(connection, spark)
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "bootstrap_failed", "message": str(erreur)}) from erreur

            # §42.9.5 : une famille non servie est un REFUS, pas une panne. Il
            # arrive AVANT toute pose : la cellule ne doit pas recevoir une seule
            # commande d'installation qu'on ne saurait pas mener à son terme.
            if not bootstrap_service.servie(brut_avant):
                vue = bootstrap_service.identite(brut_avant)
                try:
                    bootstrap_service.cible_apt(brut_avant)
                    raison = ""
                except bootstrap_service.OSNonServi as erreur:
                    raison = str(erreur)
                raise HTTPException(status_code=409, detail={
                    "error": "bootstrap_unsupported_os", "message": raison,
                    "os": vue})

            # §42.2 bis : basculer un Docker en place déplacerait le démon sous un
            # autre compte, et avec lui la production du locataire. On refuse, on
            # ne bascule pas.
            try:
                bootstrap_service.verifier_mode(avant, mode)
            except bootstrap_service.ModeConflit as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "bootstrap_mode_conflict", "message": str(erreur),
                    "requested": mode,
                    "installed": next((v.get("mode") for v in avant
                                       if v["key"] == "docker"), None),
                }) from erreur

            try:
                a_faire = bootstrap_service.manques(avant)
                reprise_rootless = bootstrap_service.reprise_rootless(avant, mode)
                actions = list(a_faire)
                for cle in a_faire:
                    if cle == "cles":
                        _apply_keys(connection, spark)
                        continue
                    # §42.9.4 : un `docker-ce` venu du dépôt d'une autre
                    # distribution doit être PURGÉ avant d'être reposé — `apt`
                    # ne remplace pas de lui-même un paquet de même nom dont la
                    # version est plus haute que celle du bon dépôt.
                    ce_a_purger = cle == "docker" and any(
                        v["key"] == "docker"
                        and v.get("reason") in bootstrap_service.REPRISES_DURES
                        for v in avant)
                    commande = bootstrap_service.script_pour(
                        cle, brut_avant,
                        rootless=mode == bootstrap_service.ROOTLESS,
                        purger_ce=ce_a_purger)
                    if commande:
                        code, _, err = app.state.incus.exec_capture(
                            spark["incus_name"], commande)
                        # §42.5 : un code non nul est acceptable pour une
                        # DÉTECTION, jamais pour l'installation elle-même.
                        # §42.9.7 : et il ne voyage plus seul — un code de sortie
                        # sans cause n'est pas un diagnostic.
                        if code:
                            raise bootstrap_service.BootstrapFailed(
                                bootstrap_service.echec(cle, code, err))
                # §42.2 quater : le bandeau de la distribution enterrait le
                # panneau du §44.1 sous une dizaine de lignes. Il n'est pas un
                # sixième élément de la détection — c'est une action de plus,
                # faite seulement si le relevé l'a trouvé actif.
                if bootstrap_service.motd_a_taire(brut_avant):
                    code, _, err = app.state.incus.exec_capture(
                        spark["incus_name"], bootstrap_service.script_motd())
                    if code:
                        raise bootstrap_service.BootstrapFailed(
                            bootstrap_service.echec("motd", code, err))
                    actions.append("motd")
                if reprise_rootless:
                    code, _, err = app.state.incus.exec_capture(
                        spark["incus_name"], bootstrap_service.script_rootless())
                    if code:
                        raise bootstrap_service.BootstrapFailed(
                            bootstrap_service.echec("rootless", code, err))
                    actions.append("rootless")
                # §42.2 quater : la SECONDE porte ne peut s'écrire qu'une fois
                # le compte créé, donc APRÈS la pose de Docker rootless — jamais
                # dans la boucle des manques ci-dessus, qui s'exécute quand le
                # foyer n'existe pas encore. Y poser un `/home/spark-docker/.ssh`
                # avant `useradd -m` laisserait d'ailleurs ce foyer à root.
                #
                # La condition porte sur le travail RÉEL : sur une cellule déjà
                # complète, rien n'a été installé et il n'y a rien à reposer. Un
                # bandeau tu ne compte pas comme une installation.
                if mode == bootstrap_service.ROOTLESS and (a_faire or reprise_rootless):
                    _apply_keys(connection, spark, rootless=True)
                # §44.3, §44.8 : le briefing ne devine pas les versions depuis
                # un vieux texte. Le relevé initial suffit si l'amorçage n'a
                # rien fait; après une écriture, on le rejoue pour dater l'état
                # qu'elle a effectivement produit.
                if actions:
                    brut_final, apres = _lire_amorcage(connection, spark)
                else:
                    brut_final, apres = brut_avant, avant
                # SPK-96 · §42.4.1 : la pile rootless traverse deux profils
                # AppArmor qui, dans leur état livré, lui refusent TOUT socket
                # réseau — le démon ne peut tirer aucune image, alors que le
                # compte rendu promet une cellule capable de faire tourner une
                # pile Compose. Comme le bandeau du §42.2 quater, ce n'est pas
                # un sixième élément : c'est une action de plus, faite seulement
                # si le relevé la réclame.
                #
                # Elle est décidée sur `brut_final`, et c'est le point : sur une
                # cellule neuve, le relevé d'AVANT ne connaît pas encore le
                # mode, puisque Docker n'y était pas. Et parce qu'elle est relue
                # à chaque amorçage, une cellule amorcée en rootless AVANT ce
                # correctif la reçoit aussi.
                if bootstrap_service.confinement_a_ouvrir(brut_final):
                    code, _, err = app.state.incus.exec_capture(
                        spark["incus_name"], bootstrap_service.script_apparmor())
                    if code:
                        raise bootstrap_service.BootstrapFailed(
                            bootstrap_service.echec("confinement", code, err))
                    actions.append("confinement")
                    # Le relevé qui vient d'être lu est périmé de deux fichiers.
                    brut_final, apres = _lire_amorcage(connection, spark)
                # SPK-213 · §17.7 : une identité créée AVANT l'amorçage a été posée
                # sous `/root` — aucun relevé ne disait encore le mode. Sur une
                # cellule dont le relevé FINAL dit rootless, la paire de root est
                # remise au compte qui clone. À CHAQUE amorçage, y compris celui qui
                # n'installe rien : c'est ce qui répare un Spark déjà dans cet état,
                # et la remise est idempotente. Elle ne génère ni ne remplace rien.
                remise = None
                if next((v.get("mode") for v in apres if v["key"] == "docker"),
                        None) == bootstrap_service.ROOTLESS:
                    try:
                        remise = identity_service.remettre(
                            app.state.incus, spark["incus_name"])
                    except identity_service.IdentityError as erreur:
                        raise bootstrap_service.BootstrapFailed(str(erreur)) from erreur
                    if remise:
                        actions.append("identite")
                if reprise_rootless:
                    bootstrap_service.verifier_reprise_rootless(apres)
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "bootstrap_failed", "message": str(erreur)}) from erreur
            except bootstrap_service.BootstrapFailed as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "bootstrap_failed", "message": str(erreur)}) from erreur

            # §42.2 quater : le sort du bandeau se lit dans le relevé qui SUIT
            # la pose, jamais dans le fait d'avoir lancé la commande.
            lignes = bootstrap_service.compte_rendu(
                avant, apres, actions,
                motd_present=bootstrap_service.motd_a_taire(brut_final),
                identite=remise)
            briefing_service.enregistrer_observation(
                connection, spark["id"], brut_final, actions)
            # §42.2 ter : l'amorçage vient peut-être de créer le compte dont
            # dépendent les fichiers d'environnement ET le briefing. Il les
            # reprojette donc ici, une fois l'observation écrite — sans quoi ils
            # ne seraient corrects qu'au prochain changement de variable, et un
            # locataire qui n'en change jamais garderait indéfiniment une cellule
            # où sa pile ne démarre pas. `_apply_env` reprojette le briefing dans
            # la foulée : un seul appel couvre les deux.
            _rattraper_env(connection, service.by_name(connection, name))
            # SPK-105 · §55.5 : l'amorçage vient peut-être de créer le compte
            # rootless dont dépendent les permissions des `.?` (§55.6). Les
            # reposer ici les ouvre au groupe, sans quoi la seconde porte ne
            # pourrait y écrire qu'après le prochain geste du propriétaire.
            _rattraper_suggestions(connection, service.by_name(connection, name))
            # SPK-95 · §42.2 quater : la seconde porte a été écrite plus haut,
            # AVANT que l'observation ne porte le uid et le gid — elle est donc
            # posée fermée, et `sshd` ne saurait pas la lire. On l'ouvre ici,
            # une fois l'identité connue, pour la même raison qui fait
            # reprojeter l'environnement juste au-dessus.
            _rattraper_seconde_porte(connection, service.by_name(connection, name))
            # §42.8 : un amorçage qui ne change RIEN est quand même journalisé.
            # Savoir que quelqu'un a demandé le geste et que rien n'était à faire
            # est une information ; son absence ferait croire qu'il n'a pas été
            # tenté.
            audit_service.record(
                connection, None, "spark.bootstrap", "ok",
                bootstrap_service.message(name, actions, mode),
                target_type="spark", target_id=spark["id"],
                # §42.2 bis : le mode figure au journal MÊME quand rien n'a été
                # fait. C'est ce qu'on cherchera le jour où une pile ne démarre
                # pas, et il ne se retrouve nulle part ailleurs.
                payload={"path": "incus_exec", "changed": bool(actions),
                         "mode": mode, "items": actions},
            )
            if remise:
                # SPK-213 · §17.7 : l'histoire d'une identité se lit sous UNE
                # action. Une remise absente de `spark.identity.create` serait
                # invisible le jour où un clone échoue. §21.2 : l'empreinte,
                # jamais le corps de la clé.
                audit_service.record(
                    connection, None, "spark.identity.create", "ok",
                    ("Identité SSH de root remise au compte rootless de "
                     f"« {name} » par l'amorçage ({remise['fingerprint']}) : même "
                     "clé, rien à changer chez le tiers."),
                    target_type="spark", target_id=spark["id"],
                    payload={"fingerprint": remise["fingerprint"],
                             "replaced": False, "adopted": True,
                             "path": remise["path"], "by": "bootstrap"},
                )
            spark = _accorder_capacite_docker(connection, spark, brut_final)
            return {"spark": name, "path": "incus_exec", "mode": mode,
                    "changed": bool(actions), "items": lignes,
                    "os": bootstrap_service.identite(brut_final), "supported": True,
                    "docker_enabled": bool(spark["docker_enabled"]),
                    "complete": bootstrap_service.complet(apres)}

    @app.get("/v1/sparks/{name}/identity", tags=["cles"])
    def read_identity(name: str) -> dict:
        """La clé PUBLIQUE que le Spark présente. N'écrit rien (§17.5).

        @spec docs/BACKLOG.md#SPK-74 · docs/BACKLOG.md#SPK-167 · docs/DAT.md §17.5,
              §17.6, §14.6 · docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7
              (`account_settled`)

        Lire ne refuse PAS sur un Spark arrêté, contrairement à créer : on doit
        pouvoir regarder l'écran des clés d'un Spark éteint sans tomber sur une
        erreur. L'état rendu est alors « indisponible », jamais « absente » —
        les fondre ferait créer une seconde identité en croyant réparer la
        première, et invaliderait la clé déjà posée chez le tiers.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            # SPK-167 · §17.6 : le COMPTE qui présente l'identité, lu au relevé
            # d'amorçage. Même un Spark arrêté dit où sa clé vit.
            rootless = _identite_au_compte_rootless(connection, spark)
            # SPK-213 · §17.7 : le compte n'est FIXÉ qu'une fois un relevé
            # d'amorçage écrit. Avant, la clé vit chez root « jusqu'à
            # l'amorçage », et la console le nomme.
            fixe = briefing_service.observation(connection, spark["id"]) is not None
            indisponible = {
                "spark": name, "state": identity_service.INDISPONIBLE,
                "public_key": None, "fingerprint": None, "comment": None,
                "key_type": None,
                "path": identity_service.emplacement(rootless).privee,
                "account_settled": fixe,
            }
            if not spark.get("incus_name") or spark.get("state") != "running":
                return indisponible
            try:
                return {"spark": name, **identity_service.relever(
                    app.state.incus, spark["incus_name"], rootless=rootless),
                    "account_settled": fixe}
            except (IncusError, InstanceAbsente):
                # Une cellule qui ne répond pas n'est pas une identité absente.
                return indisponible
            except identity_service.IdentityError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "identity_unreadable", "message": str(erreur)}) from erreur

    @app.post("/v1/sparks/{name}/identity", tags=["cles"], status_code=201)
    def create_identity(name: str, body: dict = Body(default={})) -> dict:
        """Fait naître l'identité DANS la cellule (§17.5).

        @spec docs/BACKLOG.md#SPK-74 · docs/BACKLOG.md#SPK-167 · docs/DAT.md §17.5,
              §17.6, §17.2, §42.5

        La clé privée ne traverse jamais cette route : `ssh-keygen` s'exécute
        dans le Spark et seule la partie publique remonte. Le journal reçoit
        l'empreinte, jamais un corps de clé (§21.2).

        `replace` est refusé par défaut : régénérer invalide la clé de
        déploiement déjà posée chez le tiers, et rien sur la Forge ne le sait.

        SPK-167 : sur un Spark rootless, la paire est posée pour `spark-docker`
        — le compte qui clone —, et une paire déjà posée sous `/root` est REPRISE
        au lieu d'être régénérée (`adopted`).
        """
        remplacer = bool((body or {}).get("replace"))
        with registry() as connection:
            spark = _cellule_ou_refus(connection, name)
            # §35 : écrire dans la cellule est exactement ce que la protection
            # arrête, et elle se lève par son geste distinct.
            protection_service.ensure_writable(connection, name, "identity")
            try:
                cree = identity_service.creer(
                    app.state.incus, spark["incus_name"], name, remplacer=remplacer,
                    rootless=_identite_au_compte_rootless(connection, spark))
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "identity_failed", "message": str(erreur)}) from erreur
            except identity_service.IdentityError as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "identity_exists", "message": str(erreur)}) from erreur
            if cree["adopted"]:
                resume = ("Identité SSH reprise de root pour le compte rootless de "
                          f"« {name} » ({cree['fingerprint']}) : même clé, rien à "
                          "changer chez le tiers.")
            else:
                resume = (("Identité SSH remplacée" if remplacer else "Identité SSH créée")
                          + f" pour « {name} » ({cree['fingerprint']}).")
            audit_service.record(
                connection, None, "spark.identity.create", "ok", resume,
                target_type="spark", target_id=spark["id"],
                # §21.2 : l'EMPREINTE, jamais le corps de la clé. `path` dit pour
                # QUEL compte (SPK-167) : c'est ce qu'on cherchera le jour où un
                # clone échoue alors que la console montre une clé.
                payload={"fingerprint": cree["fingerprint"],
                         "replaced": remplacer, "adopted": cree["adopted"],
                         "path": cree["path"]},
            )
            return {"spark": name, **cree}

    @app.post("/v1/sparks/{name}/ssh-keys/{label}", tags=["cles"])
    def grant_key(name: str, label: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # §35.2 : OCTROYER se refuse. Revoquer, non — voir plus bas.
                protection_service.ensure_writable(connection, name, "ssh-key-grant")
                sshkeys.grant(connection, spark["id"], label)
                _apply_keys(connection, spark)
            except (service.NotFound, sshkeys.SshKeyError) as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "incus_failed", "message": str(erreur)}) from erreur
            return {"spark": name, "granted": label}

    @app.delete("/v1/sparks/{name}/ssh-keys/{label}", tags=["cles"])
    def revoke_key(name: str, label: str, body: dict = Body(default={})) -> dict:
        """Même mécanique que la révocation au registre (§35.5) : retirer un
        accès passe toujours, mais dit d'abord ce qu'il traverse."""
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if (protection_service.is_protected(connection, name)
                    and not bool((body or {}).get("accept_protected"))):
                raise HTTPException(status_code=409, detail={
                    "error": "protected_sparks_affected",
                    "message": (
                        f"« {name} » est protégé. Révoquer « {label} » y retire "
                        "un accès ; aucune protection ne sera levée."
                    ),
                    "protected_sparks": [name],
                    "override": "Renvoyer avec {\"accept_protected\": true}.",
                })
            try:
                sshkeys.revoke(connection, spark["id"], label)
                _apply_keys(connection, spark)
            except (service.NotFound, sshkeys.SshKeyError) as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except InstanceAbsente as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            except IncusError as erreur:
                raise HTTPException(status_code=502, detail={
                    "error": "incus_failed", "message": str(erreur)}) from erreur
            return {"spark": name, "revoked": label}

    def _acces_ssh(connection, spark: dict) -> dict:
        """L'accès SSH d'un Spark : fragment, hôte et empreintes autorisées.

        @spec docs/BACKLOG.md#SPK-11 · docs/BACKLOG.md#SPK-85 ·
              docs/DAT.md §17.4 (aucun port SSH public), §44.9.2 ·
              docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 point 2, §81.4

        Écrit UNE fois : la route `ssh-config` et le dossier de déploiement le
        rendent tous les deux, et deux fragments qui divergeraient enverraient
        l'un des deux lecteurs sur un chemin qui n'existe pas.

        SPK-212 : `HostName` est l'adresse, que d'autres cellules partagent ;
        `HostKeyAlias` fait retenir la clé sous l'identifiant. Sans identifiant
        valide — un registre qui ne vient pas de sparkd —, aucun fragment
        (`config` nul), jamais un fragment sans alias (§81.4).
        """
        alias = briefing_service.alias_cle_hote(spark["id"])
        return {
            "host": spark["name"],
            "hostname": spark["ipv4_address"],
            "config": (
                f"Host {spark['name']}\n"
                f"    HostName {spark['ipv4_address']}\n"
                f"    HostKeyAlias {alias}\n"
                f"    User {briefing_service.COMPTE_CELLULE}\n"
                f"    ProxyJump {briefing_service.ALIAS_REBOND}\n"
            ) if alias else None,
            "keys": [
                {"label": k["label"], "fingerprint": k["fingerprint"]}
                for k in sshkeys.desired_keys(connection, spark["id"])
            ],
        }

    @app.get("/v1/sparks/{name}/ssh-config", tags=["cles"])
    def ssh_config(name: str) -> dict:
        """Fragment de configuration SSH, par rebond sur la Forge.

        Un Spark n'expose jamais 22 sur l'extérieur (docs/DAT.md §17.4).
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if not spark["ipv4_address"]:
                raise HTTPException(status_code=409, detail={
                    "error": "no_address",
                    "message": "Ce Spark n'a pas encore d'adresse."})
            return _acces_ssh(connection, spark)

    @app.get("/v1/sparks/{name}/briefing", tags=["amorcage"])
    def read_briefing(name: str, jump: str | None = None,
                      direct: bool = False) -> dict:
        """Le dossier de déploiement, pour un agent hors de la cellule.

        @spec docs/BACKLOG.md#SPK-85 · docs/DAT.md §44.9 (le dossier), §44.9.4
              (la surface d'API), §44.8 (le modèle unique) ·
              docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 (`ssh_commands`)
              · docs/BACKLOG.md#SPK-212 · docs/DAT.md §81.2 (l'alias de clé d'hôte)

        Elle **n'entre pas dans la cellule** : tout vient du registre et du relevé
        d'amorçage déjà conservé. Elle répond donc sur un Spark **arrêté**, ce qui
        est justement l'état où l'on prépare un déploiement.

        `jump` porte la cible de rebond que la console tient de son inventaire —
        le plan de contrôle ne la connaît pas (§44.9.2). Une valeur qui n'est pas
        un `[compte@]hôte[:port]` ne produit AUCUNE commande, plutôt qu'une
        commande piégée. `direct` dit l'autre cas : une console servie **sur** la
        Forge n'a rien à sauter, et un `-J` y désignerait un hôte déjà présent.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if not spark["incus_name"]:
                # §44.9.4 : sans cellule, il n'y a ni adresse ni accès à décrire.
                # Le refus est celui de partout ailleurs, pas un dossier vide.
                raise HTTPException(status_code=409, detail={
                    "error": "no_instance",
                    "message": "Ce Spark n'a pas encore de cellule : il doit être "
                               "créé avant qu'on puisse décrire son déploiement."})
            acces = _acces_ssh(connection, spark)
            model = _modele_du_spark(
                connection, spark, briefing_service.observation(connection, spark["id"]))
            return {
                "spark": name,
                "written_at": model["written_at"],
                "model": model,
                "markdown": briefing_service.dossier(
                    model, ssh_config=acces["config"], keys=acces["keys"],
                    jump=jump, direct=direct, spark_id=spark["id"]),
                # SPK-154 · §44.9.8 : les lignes de la section 1, une par porte,
                # pour que la console les affiche sans les composer. HORS du
                # modèle : le rebond n'appartient pas au plan de contrôle, et le
                # modèle est aussi posé dans la cellule.
                "ssh_commands": briefing_service.entrees_ssh(
                    model, jump, direct=direct, spark_id=spark["id"]),
            }

    # --- SPK-104 · les trois notes d'un Spark (docs/DAT.md §54) --------------
    #
    # Les PREMIERS fichiers du produit dont la cellule peut être l'auteur. Tout
    # ce que sparkd pose ailleurs est régénéré en entier depuis le registre ; ces
    # trois-là se réconcilient, et la cellule gagne (§54.4).

    @app.get("/v1/sparks/{name}/notes", tags=["notes"])
    def read_notes(name: str) -> dict:
        """Les trois notes, telles que le registre les porte (§54.9).

        @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.4, §54.9

        **N'entre pas dans la cellule.** Depuis le §54.4, une note est une
        projection : il n'y a rien à confronter, et ce qui arrive de la cellule
        arrive par le fichier `.?` du §55. Elle répond donc sur un Spark arrêté
        comme sur un Spark sans cellule.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            return {"spark": name,
                    "notes": notes_service.lister(connection, spark["id"])}

    @app.put("/v1/sparks/{name}/notes/{note_id}", tags=["notes"])
    def set_note(name: str, note_id: str, body: dict = Body(...)) -> dict:
        """Enregistre une note depuis la console (§54.9).

        @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.6 (la garde), §54.9
              (la surface) · §35.2

        La **révision éditée** est obligatoire : sans elle, un enregistrement
        écraserait en silence ce qu'un autre onglet, ou une proposition acceptée
        entre-temps, venait d'écrire. Un `409` n'est pas une gêne à contourner —
        c'est le seul moment où le produit peut dire qu'un texte allait être
        perdu.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # §35.2 : enregistrer une note est une écriture qui VISE ce
                # Spark. Le verrou ne fait pas d'exception pour les écritures
                # qu'on juge anodines.
                protection_service.ensure_writable(connection, name, "note")
                ecrite = notes_service.enregistrer(
                    connection, spark["id"], note_id,
                    str((body or {}).get("body", "")),
                    (body or {}).get("revision"),
                    _secrets_du_spark(connection, spark))
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except notes_service.NoteObsolete as erreur:
                # §54.9 : le refus REND la note courante. Un refus qui ne montre
                # pas ce qui allait être perdu n'est qu'un obstacle.
                raise HTTPException(status_code=409, detail={
                    "error": erreur.code, "message": str(erreur),
                    "current": erreur.courante}) from erreur
            except notes_service.NoteError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except env_service.CleError as erreur:
                # La garde du §54.6 ne peut pas s'exécuter sans la clé, et
                # écrire sans garde publierait peut-être un secret. On refuse
                # plutôt que d'écrire à l'aveugle.
                raise HTTPException(status_code=503, detail={
                    "error": "secret_key_unavailable",
                    "message": "La note n'a pas été enregistrée : la clé des "
                               "secrets est illisible, et la garde qui empêche "
                               "d'y coller un secret ne peut pas s'exécuter. "
                               f"({erreur})"}) from erreur
            try:
                posee = _apply_notes(connection, spark)
                # SPK-104 · §44.4 : le briefing NOMME les trois notes et dit
                # lesquelles sont écrites (§54.5). Une note posée sans le
                # reprojeter laisserait le fichier de la cellule annoncer
                # « pas encore écrite » sur un texte qui vient d'arriver à côté
                # de lui — un briefing qui ment sur ce qu'il désigne.
                _apply_briefing(connection, spark)
            except (IncusError, InstanceAbsente):
                # Le registre est écrit ; la cellule sera rattrapée au prochain
                # démarrage. Même règle que l'environnement (§43.5.2) : un geste
                # déjà inscrit au registre n'échoue pas parce que la projection
                # a manqué.
                posee = False
            return {"spark": name, "note": ecrite, "projected": posee}

    # --- SPK-105 · le fichier `.?` (docs/DAT.md §55) -------------------------
    #
    # Le SEUL canal par lequel la cellule propose. Rien ici ne s'applique tout
    # seul : un fichier déposé dans une cellule est une demande sans effet tant
    # qu'un humain ne l'ouvre pas, et le §35.1 reste entier.

    @app.get("/v1/suggestions", tags=["suggestions"])
    def pending_suggestions() -> dict:
        """Les propositions en attente de TOUTE la Forge (§60 — SPK-115).

        @spec docs/BACKLOG.md#SPK-115 · docs/DAT.md §60.1 (un index, pas un
              écran de décision), §60.2 (lecture seule, aucun corps, un Spark
              sans cellule absent, une cellule illisible nommée)

        **Elle ne pose rien**, contrairement à la lecture d'un Spark (§55.8) :
        une vue d'ensemble n'écrit dans aucune cellule. Et elle ne rend aucune
        valeur — la nature et un nombre de lignes, jamais le texte.
        """
        with registry() as connection:
            sparks = service.listing(connection)
        vus = []
        for spark in sparks:
            if not spark.get("incus_name"):
                continue
            try:
                attente = suggestions_service.en_suspens(_lecteur(spark))
            except (IncusError, InstanceAbsente):
                vus.append({"spark": spark["name"], "cell_read": False, "pending": []})
                continue
            vus.append({"spark": spark["name"], "cell_read": True, "pending": attente})
        return {"sparks": vus}

    @app.get("/v1/sparks/{name}/suggestions", tags=["suggestions"])
    def read_suggestions(name: str) -> dict:
        """Les six paires, telles que la cellule les porte (§55.8).

        @spec docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5 (consulter ne consomme
              pas), §55.8

        **Ne consomme rien.** Elle pose les `.?` absents — c'est ce qui rend le
        mécanisme découvrable — et ne vide aucun de ceux qui portent quelque
        chose.

        Elle rend le **texte**, pas une analyse : la grammaire du §43.10.1 vit
        dans la console, une seule fois, et le §43.10.3 veut que le serveur
        reçoive des entrées structurées plutôt que du texte (§55.8).
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            if not spark.get("incus_name"):
                # §14.6 : « pas de cellule » n'est ni « aucune proposition » ni
                # une panne. L'écran doit pouvoir le dire autrement.
                return {"spark": name, "cell_read": False, "suggestions": []}
            try:
                _poser_les_suggestions(connection, spark)
                lues = [suggestions_service.lire(kind, _lecteur(spark))
                        for kind in suggestions_service.NATURES]
            except (IncusError, InstanceAbsente):
                return {"spark": name, "cell_read": False, "suggestions": []}
            return {"spark": name, "cell_read": True, "suggestions": lues}

    def _appliquer_suggestion(connection, spark: dict, kind: str, body: dict) -> dict:
        """Applique une proposition PAR LE CHEMIN NORMAL du produit (§55.8).

        Aucun chemin d'écriture propre : `env_service.importer` pour les deux
        natures de variables, la déclaration ou la correction de route du §18
        pour les routes, l'écriture de note du §54.9 pour les trois textes.
        C'est la condition pour qu'une proposition n'affaiblisse rien — le §18.4
        et le §43.9 gardent le dernier mot, exactement comme à la saisie.
        """
        paire = suggestions_service.definition(kind)
        if paire["nature"] == suggestions_service.TEXTE:
            ecrite = notes_service.accepter(
                connection, spark["id"], paire["note"],
                str(body.get("body", "")), _secrets_du_spark(connection, spark))
            _apply_notes(connection, spark)
            # §44.4, comme à l'écriture depuis la console : le briefing dit
            # lesquelles des trois sont écrites.
            _rattraper_briefing(connection, spark)
            return {"note": ecrite}

        entrees = body.get("entries")
        if not isinstance(entrees, list) or not entrees:
            raise suggestions_service.SuggestionError(
                "Aucune entrée retenue : il n'y a rien à appliquer. Les "
                "lignes non retenues restent en attente dans la cellule ; pour "
                "les écarter pour de bon, c'est « Tout refuser ».",
                "empty_apply")

        if kind == "routes":
            posees = []
            for entree in entrees:
                domaine = str(entree.get("domain", "")).strip().lower()
                port = int(entree.get("port", 0))
                tls = bool(entree.get("tls", True))
                try:
                    existante = ingress_service.by_domain(connection, domaine)
                except ingress_service.IngressError:
                    existante = None
                # §18.3 ter : une route qui existe DÉJÀ pour ce Spark se
                # corrige, elle ne se refait pas. Une route qui appartient à un
                # autre Spark tombe sur l'unicité du §18.4, en déclarant — le
                # refus est alors celui du produit, pas un refus inventé ici.
                if existante and existante["spark_id"] == spark["id"]:
                    posees.append(ingress_service.update(
                        connection, domaine, port, tls))
                else:
                    posees.append(ingress_service.declare(
                        connection, spark["id"], domaine, port, tls))
            _rattraper_briefing(connection, service.by_name(connection, spark["name"]))
            try:
                _reconcile_ingress(connection)
            except ingress_service.IngressError:
                # La route est enregistrée ; l'écart reste visible par
                # `applied_at` (§18.5) plutôt que masqué par un succès simulé.
                pass
            return {"routes": posees}

        if kind == "firewall":
            # SPK-194 · §78.7 : chaque ligne retenue passe PAR LE CHEMIN NORMAL — `sortie.ajouter`,
            # qui revalide tout. TOUTES sont validées avant la première pose, puis posées dans UNE
            # transaction, l'ACL reposée avant qu'elle ne soit validée : un refus d'Incus ne laisse
            # rien au registre, et un refus du produit ne vide pas la proposition.
            definitions = [dict(e) for e in entrees if isinstance(e, dict)]
            if len(definitions) != len(entrees):
                raise suggestions_service.SuggestionError("Une entrée n'est pas une sortie.", "invalid_entry")
            for definition in definitions:
                sortie_service.normaliser(connection, definition)
            with transaction(connection):
                posees = [sortie_service.ajouter(connection, spark, d, "suggestion") for d in definitions]
                try:
                    sortie_service.poser_acl(connection, app.state.incus, spark)
                except IncusError as erreur:
                    # Une ACL refusée n'est pas une cellule perdue : rendue telle quelle (§78.8),
                    # la transaction défaite, la proposition intacte.
                    raise HTTPException(status_code=502, detail={
                        "error": "incus_failed", "message": str(erreur)}) from erreur
            _rattraper_briefing(connection, service.by_name(connection, spark["name"]))
            return {"rules": [p["rule"] for p in posees if not p["already_open"]],
                    "already_open": [p["rule"] for p in posees if p["already_open"]]}

        if kind == "health":
            # SPK-185 · §75.9 : chaque ligne retenue est posée PAR LE CHEMIN NORMAL —
            # `health.poser`, qui revalide tout : le serveur garde le dernier mot, comme à
            # la saisie. TOUT est validé avant que la première ne soit posée : une ligne
            # refusable ne doit pas laisser les précédentes à moitié acceptées.
            definitions = [dict(e) for e in entrees if isinstance(e, dict)]
            if len(definitions) != len(entrees):
                raise suggestions_service.SuggestionError(
                    "Une entrée n'est pas une sonde.", "invalid_entry")
            for definition in definitions:
                health_service.valider(connection, spark, definition)
            posees = [health_service.poser(connection, spark, d) for d in definitions]
            _reposer_sante(connection, spark)
            return {"checks": [p["name"] for p in posees]}

        lot = env_service.importer(
            connection, _cle_de_forge(), "spark", spark["id"],
            [(str(e.get("name", "")), str(e.get("value", "")),
              bool(e.get("secret"))) for e in entrees])
        _apply_env(connection, service.by_name(connection, spark["name"]))
        return {"imported": [e.name for e in lot.entrees],
                "replaced": list(lot.remplacees)}

    @app.post("/v1/sparks/{name}/suggestions/{kind}/apply", tags=["suggestions"])
    def apply_suggestion(name: str, kind: str, body: dict = Body(...)) -> dict:
        """Accepte tout ou partie d'une proposition (§55.5).

        @spec docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5, §55.5.2 (l'empreinte
              relue), §55.8 · §35.2
        @spec docs/BACKLOG.md#SPK-114 · docs/DAT.md §55.5 (écarter n'est pas
              refuser), §55.8 (`conserver`)

        **Ce qui n'est pas retenu RESTE en attente** (SPK-114, décision du
        responsable) : on écarte une ligne parce qu'on n'a pas sa valeur
        maintenant, pas parce qu'on n'en veut pas. Les lignes à conserver sont
        validées AVANT d'appliquer quoi que ce soit, puis le fichier est réécrit
        avec elles seules — ou vidé quand plus rien n'attend.

        **Un refus du PRODUIT, lui, ne vide pas** : garde des secrets, grammaire
        fautive, domaine déjà pris laissent le fichier intact, et son auteur peut
        corriger.
        """
        with registry() as connection:
            spark = _spark_pour_suggestion(connection, name, kind)
            lecteur = _lecteur(spark)
            try:
                relue = suggestions_service.exiger_fraiche(
                    kind, lecteur, str((body or {}).get("sha256") or ""))
                gardees = suggestions_service.a_conserver(
                    kind, relue["body"], (body or {}).get("conserver"))
                applique = _appliquer_suggestion(connection, spark, kind, body or {})
            except suggestions_service.SuggestionPerimee as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": erreur.code, "message": str(erreur),
                    "current": erreur.courante}) from erreur
            except suggestions_service.SuggestionError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except notes_service.NoteError as erreur:
                # §54.6 : un texte porteur d'un secret est refusé, et sa
                # proposition n'est PAS consommée — son auteur peut la corriger.
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except env_service.EnvError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except health_service.SanteError as erreur:
                # Un refus du PRODUIT ne vide pas : la proposition reste, son auteur la corrige.
                raise HTTPException(status_code=422, detail={
                    "error": "health_refused", "message": str(erreur)}) from erreur
            except sortie_service.SortieError as erreur:
                # SPK-194 · §78.7 : même règle — une sortie refusée ne consomme pas la proposition.
                raise HTTPException(status_code=422, detail={
                    "error": "egress_refused", "message": str(erreur)}) from erreur
            except (ingress_service.IngressError, ValueError, TypeError) as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "route_refused", "message": str(erreur)}) from erreur
            except (IncusError, InstanceAbsente) as erreur:
                raise _refus_cellule_perdue(spark) from erreur

            audit_service.record(
                connection, None, "spark.suggestion.apply", "ok",
                f"Proposition « {kind} » acceptée depuis la cellule de "
                f"« {name} ».",
                target_type="spark", target_id=spark["id"],
                # §21.4 : la nature et le COMPTE, jamais les valeurs — un
                # `secrets.?` en porte en clair par construction.
                payload={"kind": kind,
                         "count": len((body or {}).get("entries") or [1]),
                         # SPK-114 : ce qui attend encore, compté, jamais lu.
                         "pending": suggestions_service.en_attente(gardees)})
            vide = _reecrire_la_suggestion(spark, kind, gardees)
            return {"spark": name, "kind": kind, "cleared": vide,
                    "pending": suggestions_service.en_attente(gardees), **applique}

    @app.post("/v1/sparks/{name}/suggestions/{kind}/reject", tags=["suggestions"])
    def reject_suggestion(name: str, kind: str, body: dict = Body(...)) -> dict:
        """Refuse une proposition et vide le fichier, sans rien appliquer (§55.5)."""
        with registry() as connection:
            spark = _spark_pour_suggestion(connection, name, kind)
            try:
                suggestions_service.exiger_fraiche(
                    kind, _lecteur(spark), str((body or {}).get("sha256") or ""))
            except suggestions_service.SuggestionPerimee as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": erreur.code, "message": str(erreur),
                    "current": erreur.courante}) from erreur
            except suggestions_service.SuggestionError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": erreur.code, "message": str(erreur)}) from erreur
            except (IncusError, InstanceAbsente) as erreur:
                raise _refus_cellule_perdue(spark) from erreur
            audit_service.record(
                connection, None, "spark.suggestion.reject", "ok",
                f"Proposition « {kind} » refusée sur « {name} ».",
                target_type="spark", target_id=spark["id"],
                payload={"kind": kind})
            return {"spark": name, "kind": kind,
                    "cleared": _vider_la_suggestion(spark, kind)}

    def _spark_pour_suggestion(connection, name: str, kind: str) -> dict:
        """Les trois refus communs aux deux gestes, écrits une fois."""
        try:
            spark = service.by_name(connection, name)
        except service.NotFound as erreur:
            raise HTTPException(status_code=404, detail={
                "error": "not_found", "message": str(erreur)}) from erreur
        try:
            suggestions_service.definition(kind)
        except suggestions_service.SuggestionError as erreur:
            raise HTTPException(status_code=422, detail={
                "error": erreur.code, "message": str(erreur)}) from erreur
        # §35.2 : accepter écrit au registre, refuser écrit dans la cellule. Les
        # deux sont des écritures qui visent ce Spark.
        protection_service.ensure_writable(connection, name, "suggestion")
        if not spark.get("incus_name"):
            raise HTTPException(status_code=409, detail={
                "error": "no_instance",
                "message": "Ce Spark n'a pas de cellule : il ne peut porter "
                           "aucune proposition."})
        return spark

    def _reecrire_la_suggestion(spark: dict, kind: str, gardees: list[str]) -> bool:
        """Laisse dans le `.?` ce qui attend encore (SPK-114, §55.5).

        Rend `True` si le fichier est vidé. Comme le vidage, un échec ne DÉFAIT
        pas ce qui a été appliqué (§55.8) : le registre fait foi, et une ligne
        déjà appliquée restée dans le fichier ne changera plus rien.
        """
        try:
            return suggestions_service.reecrire(kind, gardees, _pousseur(spark))
        except (IncusError, InstanceAbsente):
            return False

    def _vider_la_suggestion(spark: dict, kind: str) -> bool:
        """Vide le `.?`. Un échec ne DÉFAIT pas ce qui a été appliqué (§55.8).

        Le registre fait foi ; le fichier sera revidé au prochain passage, et une
        proposition déjà appliquée se reconnaît à ce qu'elle ne change plus rien.
        """
        try:
            suggestions_service.vider(kind, _pousseur(spark))
            return True
        except (IncusError, InstanceAbsente):
            return False

    @app.get("/v1/forge/cores", tags=["forge"])
    def forge_cores() -> dict:
        """Partage des cœurs entre pool commun et Sparks dédiés."""
        with registry() as connection:
            return core_pool.layout(connection)

    @app.get("/v1/sparks", tags=["sparks"])
    def list_sparks() -> dict[str, object]:
        with registry() as connection:
            # SPK-116 · §61.3 : chaque Spark porte ses projets — la liste Tous
            # les affiche, l'onglet d'un projet la filtre.
            projets = projets_service.par_spark(connection)
            return {"sparks": [{**s, "projects": projets.get(s["id"], [])}
                               for s in service.listing(connection)]}

    @app.patch("/v1/sparks/{name}", tags=["sparks"])
    def resize_spark(name: str, body: dict = Body(...)) -> dict:
        """Ajuste les quotas d'un Spark existant (SPK-57, docs/DAT.md §49).

        Trois refus, et ils ne se confondent pas :

        - `423 Locked` — le verrou porte sur l'objet, et redimensionner est une
          écriture. La protection se lève d'abord (§35.2, §49.5). Le code est
          celui que le produit emploie DÉJÀ pour un Spark protégé : en inventer
          un second ferait traiter le même refus de deux façons dans la console ;
        - `409 admission_refused` — « il n'y a pas la place sur la Forge » ;
        - `409 shrink_refused` — « ce que vous voulez retirer est UTILISÉ dans la
          cellule ». Les mélanger enverrait l'exploitant libérer de la place là
          où le problème n'est pas (§49.3).

        L'usage réel de la cellule est relevé AVANT d'agir : sans lui, les refus
        de rétrécissement ne peuvent pas être prononcés, et le produit
        accepterait de livrer des processus à l'OOM killer.
        """
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                protection_service.ensure_writable(connection, name, "resize")
                usage = _usage_de_la_cellule(spark)
                apres = service.resize(
                    connection, name, body or {},
                    metadata_margin=config.storage_metadata_margin_bytes,
                    usage=usage,
                )
                # L'ALLOCATION A CHANGÉ, et deux choses en dépendent. La
                # portée de SPK-57 les nomme toutes les deux, et ni l'une ni
                # l'autre n'était faite — MESURÉ le 2026-08-21 sur la Forge de
                # validation, où `spark.slice` pesait **1** après un aller-retour
                # de mode : la promesse centrale du produit était rompue par un
                # simple redimensionnement.
                _suivre_l_allocation(connection, apres)
                # §49.2 : le registre est écrit, la cellule vient ENSUITE. Le
                # champ `applied` dit laquelle des trois situations on est —
                # posé, promis mais pas posé, ou rien à poser.
                pose, motif = _poser_les_quotas(connection, apres)
                rendu = service.decorate(apres)
                rendu["applied"] = pose
                if motif:
                    rendu["apply_error"] = motif
                _rattraper_briefing(connection, service.by_name(connection, name))
                return rendu
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except service.AdmissionRefused as refus:
                raise HTTPException(status_code=409, detail={
                    "error": "admission_refused",
                    "message": refus.decision.reason,
                    "shortfalls": [
                        {"resource": m.resource.value, "requested": m.requested,
                         "available": m.available, "missing": m.missing}
                        for m in refus.decision.shortfalls
                    ],
                }) from refus
            except service.QuotaIncoherent as refus:
                # SPK-142 · §49.7 : deux valeurs qui se contredisent. 422 et non
                # 409 : rien ne manque sur la Forge, c'est la demande qui ne
                # tient pas debout — et le champ est NOMMÉ.
                raise HTTPException(status_code=422, detail={
                    "error": "quota_incoherent", "field": refus.champ,
                    "message": str(refus)}) from refus
            except service.ShrinkRefused as refus:
                raise HTTPException(status_code=409, detail={
                    "error": "shrink_refused",
                    "message": str(refus),
                    "resource": refus.ressource,
                    "requested": refus.demande,
                    "in_use": refus.occupe,
                }) from refus
            except service.SparkError as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "refused", "message": str(erreur)}) from erreur

    def _suivre_l_allocation(connection, spark: dict) -> None:
        """Ce qui doit suivre un changement d'allocation (SPK-57, §7.4 bis, §32.2).

        Deux effets, et la portée de l'unité les nomme tous les deux :

        - **les cœurs ÉPINGLÉS suivent le mode.** Passer de `dedicated` à
          `shared` REND des cœurs au pool commun ; l'inverse en prend. Sans cela,
          un Spark passé en dédié n'aurait aucun cœur, et un Spark qui en sort
          garderait les siens marqués pris — de la capacité perdue que rien ne
          rendrait ;
        - **le poids de la tranche suit la somme des réservations** (§32.2). Le
          poids n'est pas une constante : il vaut `H × f / (1 − f)`. MESURÉ le
          2026-08-21 : après un aller-retour `shared` → `capped` → `shared`, la
          tranche de la Forge de validation pesait **1** au lieu de la vingtaine
          que la loi prescrit. La réservation ne valait plus rien.

        Un échec d'allocation de cœurs n'annule PAS le redimensionnement : le
        registre est déjà écrit (§14.2), et l'écart se voit à la carte des cœurs.
        """
        epingle = spark["cpu_mode"] in ("dedicated", "shared-pinned")
        deja = core_pool.dedicated_cpus(connection, spark["id"])
        try:
            if epingle and len(deja) != (spark["cpu_cores"] or 0):
                # Le nombre a changé, ou rien n'était épinglé : on rend puis on
                # reprend. Reprendre sans rendre laisserait les anciens cœurs
                # marqués pris.
                if deja:
                    _redistribute(connection, core_pool.release(connection, spark["id"]))
                _redistribute(connection,
                              core_pool.carve(connection, spark["id"], spark["cpu_cores"]))
            elif not epingle and deja:
                _redistribute(connection, core_pool.release(connection, spark["id"]))
        except core_pool.CoreAllocationError:
            # L'admission a déjà dit que la place existe ; si le découpage
            # échoue quand même, le registre reste écrit et la carte des cœurs
            # (§27.4) montre l'écart. Faire échouer ici défairait un quota déjà
            # accordé.
            pass
        _reponderer_la_tranche(connection)

    def _poser_les_quotas(connection, spark: dict) -> tuple[bool | None, str | None]:
        """Pose sur la cellule les quotas que le registre vient d'écrire (§49.2).

        Rend `(True, None)`, `(False, motif)` ou `(None, None)` quand il n'y a
        RIEN à poser — Spark sans cellule. Les trois ne se confondent pas
        (§14.6) : « rien à poser » n'est pas un échec, et « promis » n'est pas
        « en vigueur ».

        **Un échec ne défait PAS le registre.** Annuler ferait perdre
        l'admission déjà accordée et rouvrirait la course que la transaction du
        §14.2 vient de fermer. L'écart est DIT, pas rattrapé en silence.
        """
        if not spark.get("incus_name"):
            return None, None
        cpus = core_pool.shared_cpus(connection)
        capacite = core_pool.shared_capacity(connection)
        epingles = (core_pool.dedicated_cpus(connection, spark["id"])
                    if spark["cpu_mode"] == "dedicated" else None)
        manifest = Manifest(
            name=spark["name"], image=spark["image"], cpu_mode=spark["cpu_mode"],
            memory_bytes=spark["memory_reservation_bytes"],
            network_burst_bps=spark["network_burst_bps"],
            storage_bytes=spark["storage_bytes"],
            cpu_reservation=spark["cpu_reservation"], cpu_max=spark["cpu_max"],
            cpu_cores=spark["cpu_cores"], cpu_priority=spark["cpu_priority"],
            memory_enforce=spark["memory_enforce"],
            memory_swap=bool(spark["memory_swap"]),
            storage_io_priority=spark["storage_io_priority"],
            runtime=spark["runtime"],
            ipv4_address=spark["ipv4_address"],
        )
        try:
            traduit = translate(
                manifest, cpus, capacite, dedicated_cpus=epingles,
                metadata_margin=app.state.config.storage_metadata_margin_bytes,
            )
            # LE DISQUE D'ABORD, LA CONFIGURATION ENSUITE, et l'ordre n'est
            # pas indifférent — MESURÉ sur la Forge de validation le
            # 2026-08-21 (docs/DAT.md §8.8.1) :
            #
            #   sur un dataset SATURÉ, écrire la configuration ÉCHOUE
            #   (« backup.yaml: disk quota exceeded ») tandis qu'agrandir le
            #   device RÉUSSIT et libère aussitôt la place.
            #
            # L'ordre inverse laissait donc un Spark plein INADMINISTRABLE —
            # exactement la situation que la marge de métadonnées (§8.8) existe
            # pour empêcher, et qu'elle n'empêche pas, le locataire pouvant
            # remplir la marge.
            #
            # La taille ne vit pas dans la configuration mais dans le device
            # `root` : poser la seule configuration laissait le registre à
            # 12 Gio et Incus à 10, la route répondant pourtant `applied: true`.
            devices = traduit.as_payload(config_network, config_pool)["devices"]
            app.state.incus.update_root_size(
                spark["incus_name"], devices["root"]["size"])
            app.state.incus.update_instance_config(
                spark["incus_name"], traduit.config)
            # SPK-142 · §49.7 : le plafond réseau vit sur le device `eth0`, pas
            # dans la configuration de l'instance. Sans cette ligne, aucun
            # redimensionnement n'atteignait la carte.
            app.state.incus.update_device_config(
                spark["incus_name"], "eth0",
                {"limits.max": devices["eth0"]["limits.max"]})
        except (TranslationError, IncusError, KeyError) as erreur:
            return False, str(erreur)
        return True, None

    def _usage_de_la_cellule(spark: dict) -> dict | None:
        """Ce que la cellule occupe RÉELLEMENT (§49.3).

        Deux grandeurs, et elles ne se relèvent pas dans les mêmes conditions :

        - la **mémoire** ne se relève que sur une cellule EN MARCHE. Une cellule
          arrêtée n'en occupe aucune ; refuser sur un chiffre périmé interdirait
          un rétrécissement légitime ;
        - le **disque** se relève quel que soit l'état, parce qu'un Spark arrêté
          occupe toujours son jeu de données. C'est `disk.root.usage`, la même
          grandeur que la section *Ressources* affiche, instantanés compris —
          le quota porte sur le jeu entier (§49.3).

        Rend `None` quand rien n'est mesurable — Spark sans cellule, ou runtime
        muet. C'est une RÉPONSE, pas une panne : sans mesure, les refus de
        rétrécissement ne sont simplement pas prononcés, et l'unité le dit plutôt
        que d'inventer une occupation (§31.2).
        """
        if not spark.get("incus_name"):
            return None
        try:
            etat = app.state.incus.instance_state(spark["incus_name"]) or {}
        except IncusError:
            return None

        releve: dict[str, int] = {}
        if spark.get("state") == "running":
            memoire = (etat.get("memory") or {}).get("usage")
            if memoire:
                releve["memory_bytes"] = memoire
        disque = ((etat.get("disk") or {}).get("root") or {}).get("usage")
        if disque:
            releve["storage_bytes"] = disque
        return releve or None

    @app.post("/v1/sparks", tags=["sparks"], status_code=201)
    def create_spark(spec: dict = Body(...)) -> dict:
        with registry() as connection:
            try:
                spark = service.create(
                    connection, service.SparkSpec(**spec),
                    metadata_margin=config.storage_metadata_margin_bytes,
                )
            except TypeError as erreur:
                raise HTTPException(status_code=422, detail={
                    "error": "bad_request", "message": str(erreur)}) from erreur
            except service.AdmissionRefused as refus:
                raise HTTPException(status_code=409, detail={
                    "error": "admission_refused",
                    "message": refus.decision.reason,
                    "shortfalls": [
                        {"resource": m.resource.value, "requested": m.requested,
                         "available": m.available, "missing": m.missing}
                        for m in refus.decision.shortfalls
                    ],
                }) from refus
            except AddressPoolExhausted as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "address_pool_exhausted", "message": str(erreur)}) from erreur
            except images_service.ImageError as erreur:
                # docs/DAT.md §33.2 : refus rendu AVANT l'ecriture de la ligne,
                # comme un refus d'admission ordinaire.
                raise HTTPException(status_code=409, detail={
                    "error": "image_refused", "message": str(erreur)}) from erreur
            except service.QuotaIncoherent as refus:
                # SPK-142 · §49.7 : la même réponse qu'au redimensionnement.
                raise HTTPException(status_code=422, detail={
                    "error": "quota_incoherent", "field": refus.champ,
                    "message": str(refus)}) from refus
            except service.SparkError as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "refused", "message": str(erreur)}) from erreur
            # L'allocation a change : le poids de la tranche doit suivre (§32.2).
            _reponderer_la_tranche(connection)
            return spark

    @app.get("/v1/sparks/{name}", tags=["sparks"])
    def get_spark(name: str) -> dict:
        with registry() as connection:
            try:
                spark = service.by_name(connection, name)
                # SPK-116 · §61.4 : la section Projets de la facette Infos.
                # SPK-211 · §43.7 bis.2 : quand chaque fichier lu par
                # `env_file:` a changé — jamais son empreinte.
                return {**spark, "projects": projets_service.par_spark(connection)
                        .get(spark["id"], []),
                        "env_delivery": env_livraison.lire(connection, spark["id"])}
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur

    def _cellule_perdue(connection, spark: dict, erreur: Exception) -> HTTPException:
        """Conclut la transition en PANNE, et rend le refus qui nomme la perte.

        @spec docs/BACKLOG.md#SPK-36 · docs/CONTINGENCE.md §4 (l'entrée fantôme),
              §4.5 (la reconstruction) · docs/DAT.md §14.6 (une cellule absente ne
              vaut PAS démarrage réussi), §14.3, §14.5, §33.3

        Mesuré sur la Forge de validation le 2026-08-21 : sans cela,
        `InstanceAbsente` — qui n'hérite PAS d'`IncusError` — s'échappait de la
        route. `finish` n'était alors jamais appelé, et le Spark restait
        STABLEMENT dans son état transitoire, `allowed_commands` vide : plus
        rien n'était possible depuis la console, ni reconstruire ni supprimer.

        L'état visé est « error » parce que c'est le SEUL d'où les deux remèdes
        annoncés par le contrôle REG-FANTOME sont offerts : « retry », qui
        refait la cellule, et « delete », qui rend la place (§14.5).

        À la différence de la suppression, on ne fait pas ici de l'absence une
        réussite : la ligne SURVIT, et un succès de façade laisserait un fantôme
        silencieux au registre — précisément ce que le §4 rend impossible.
        """
        refus = _refus_cellule_perdue(spark, en_panne=True)
        # La raison est PERSISTÉE : elle doit rester lisible sur la fiche du
        # Spark, et pas seulement au moment du geste (§14.6).
        service.finish(connection, spark["id"], success=False,
                       error=refus.detail["message"])
        return refus

    @app.post("/v1/sparks/{name}/{action}", tags=["sparks"])
    def command_spark(name: str, action: str) -> dict:
        try:
            commande = Command(action)
        except ValueError as erreur:
            raise HTTPException(status_code=404, detail={
                "error": "unknown_command",
                "message": f"Commande « {action} » inconnue.",
                "known": sorted(c.value for c in Command)}) from erreur

        with registry() as connection, ExitStack() as pile:
            try:
                spark = service.by_name(connection, name)
                # §35.2 : les commandes de cycle de vie visent CE Spark.
                protection_service.ensure_writable(connection, name, "command")
                # SPK-133 · §43.5.3 : le veilleur des démarrages se tient à
                # l'écart de ce Spark jusqu'à la fin du geste.
                pile.enter_context(app.state.veilleur.geste(spark["id"]))
                apres = service.command(connection, spark["id"], commande)
            except service.NotFound as erreur:
                raise HTTPException(status_code=404, detail={
                    "error": "not_found", "message": str(erreur)}) from erreur
            except service.SparkError as erreur:
                raise HTTPException(status_code=409, detail={
                    "error": "transition_refused", "message": str(erreur)}) from erreur

            if commande in (Command.APPLY, Command.RETRY):
                _apply_to_incus(connection, apres)
            elif commande in (Command.START, Command.STOP, Command.RESTART):
                incus_action = "start" if commande is Command.START else "stop"
                try:
                    app.state.incus.set_instance_state(apres["name"], incus_action)
                except InstanceAbsente as erreur:
                    raise _cellule_perdue(connection, apres, erreur) from erreur
                except IncusError as erreur:
                    service.finish(connection, apres["id"], success=False, error=str(erreur))
                    raise HTTPException(status_code=502, detail={
                        "error": "incus_failed", "message": str(erreur)}) from erreur
                service.finish(connection, apres["id"], success=True)
                if commande is Command.RESTART:
                    # Le second appel au pilote vivait HORS de toute garde : une
                    # panne y coinçait le Spark en « starting » aussi sûrement
                    # que la première.
                    service.command(connection, apres["id"], Command.START)
                    try:
                        app.state.incus.set_instance_state(apres["name"], "start")
                    except InstanceAbsente as erreur:
                        raise _cellule_perdue(connection, apres, erreur) from erreur
                    except IncusError as erreur:
                        service.finish(connection, apres["id"], success=False,
                                       error=str(erreur))
                        raise HTTPException(status_code=502, detail={
                            "error": "incus_failed", "message": str(erreur)}) from erreur
                    service.finish(connection, apres["id"], success=True)
                if commande in (Command.START, Command.RESTART):
                    # SPK-133 · §43.5.3 : UN SEUL chemin pour les deux gestes.
                    # *Redémarrer* avait le sien, qui ne reposait rien : le
                    # fichier des secrets manquait jusqu'au geste suivant.
                    _apres_demarrage(connection, name)
            elif commande is Command.DELETE:
                # SPK-52 · §14.5 : une instance déjà absente vaut suppression
                # RÉUSSIE. Sans cela, un Spark dont l'instance a disparu hors du
                # produit restait indéfiniment au registre, pesait dans
                # l'admission, et le seul recours était d'ouvrir la base à la
                # main — ce que la console existe précisément pour éviter.
                instance_absente = False
                # §67.8 : la dernière sauvegarde du Spark est LUE avant la destruction — rien de destructif n'a encore eu lieu, et une
                # génération vit aussi longtemps que son archive (§67.5) : elle survit à la ligne `spark`.
                derniere_sauvegarde = generation_service.derniere_sauvegarde(connection, apres["id"])
                try:
                    if apres["incus_name"]:
                        try:
                            app.state.incus.delete_instance(apres["incus_name"])
                        except InstanceAbsente:
                            # ABSENCE RAPPORTÉE, et elle seule. Un pilote
                            # injoignable lève `IncusError` et reste une panne :
                            # ne pas pouvoir demander n'est pas savoir que ce
                            # n'est pas là (§33.3).
                            instance_absente = True
                    if apres["cpu_mode"] in ("dedicated", "shared-pinned"):
                        # Les cœurs retournent au pool, et les Sparks partagés
                        # retrouvent un poids calculé sur la capacité élargie.
                        _redistribute(connection, core_pool.release(connection, apres["id"]))
                except IncusError as erreur:
                    # SPK-90 · §5.5 : une suppression ratée ne met PAS le Spark
                    # en `error`. Depuis `error`, « reprendre » vaut `CREATING`,
                    # donc un `POST /1.0/instances` sur une cellule qui existe
                    # encore — mesuré le 2026-09-02, et illisible pour
                    # l'exploitant.
                    #
                    # On rend le Spark à l'état que la machine MONTRE, relu ici.
                    # On ne le devine pas : si cette lecture échoue à son tour,
                    # `repli` reste `None` et l'on retombe sur `error` — ne pas
                    # savoir n'autorise pas à écrire un état non observé.
                    service.finish(connection, apres["id"], success=False,
                                   error=str(erreur),
                                   repli=_etat_observe(apres["incus_name"]))
                    raise HTTPException(status_code=502, detail={
                        "error": "incus_failed", "message": str(erreur)}) from erreur
                if instance_absente:
                    # L'écart n'est PAS caché : un `delete` ordinaire et un
                    # `delete` sur une instance disparue ne se lisent pas pareil
                    # au journal (§14.5).
                    audit_service.record(
                        connection, None, "spark.delete", "ok",
                        f"Spark « {name} » retiré du registre alors que le pilote "
                        "rapportait son instance ABSENTE. La ligne pesait dans "
                        "l'admission sans que rien ne lui corresponde.",
                        target_type="spark", target_id=apres["id"],
                        payload={"instance_absente": True,
                                 "incus_name": apres["incus_name"]},
                    )
                service.finish(connection, apres["id"], success=True)
                # Le suivi de taux garde le relevé précédent : le conserver
                # ferait calculer un taux pour un Spark qui n'existe plus.
                app.state.rates.forget(apres["id"])
                # Les routes du Spark ont disparu avec lui (ON DELETE CASCADE) :
                # Caddy doit cesser de les servir.
                try:
                    _reconcile_ingress(connection)
                except ingress_service.IngressError:
                    pass
                # SPK-193 · §78.6 : l'ACL du Spark n'a plus d'emploi. Une panne
                # ici ne rend pas la suppression fausse — la cellule et la ligne
                # sont parties —, mais elle se DIT au journal : l'ACL orpheline
                # n'est attachée à rien, donc n'ouvre rien, et se retire à la main.
                try:
                    sortie_service.retirer_acl(app.state.incus, apres["id"])
                except IncusError as erreur:
                    audit_service.record(
                        connection, None, "egress.acl.orphan", "error",
                        f"L'ACL {sortie_service.nom_acl(apres['id'])} n'a pas pu être "
                        f"retirée d'Incus : {erreur}",
                        target_type="spark", target_id=apres["id"])
                # La ressource est rendue : la tranche doit peser moins (§32.2).
                _reponderer_la_tranche(connection)
                return {"deleted": name, "last_backup": derniere_sauvegarde}

            return service.by_name(connection, name)

    return app
