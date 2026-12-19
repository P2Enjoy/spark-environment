/**
 * Hôte console : serveur local, inventaire et proxy vers les tunnels.
 *
 * @spec docs/BACKLOG.md#SPK-16, docs/BACKLOG.md#SPK-70 · docs/DAT.md §6,
 *       §22.3 (une panne se signale), §37.4.4 (registre et cycle de session)
 * @spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.12 (les routes
 *       `/api/dns/externe/*`, `etat-routes` étendu aux routes externes), §82.7
 *       (l'ancre n'est écrite que si une route la déclare), §82.11 (le doublon
 *       `SPARK_DNS_RESOLVER`) — `lireProprietaire`, `routesDeLaForge` et ces
 *       routes
 *
 * Le navigateur ne sait rien de SSH. Il parle à ce processus, qui porte les
 * tunnels — parce qu'un navigateur ne peut pas et ne doit pas le faire.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chapitres as manuelChapitres, chapitre as manuelChapitre,
         image as manuelImage, ManuelError } from './manuel.js';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize } from 'node:path';

import {
  DEFAULT_PATH as DEFAULT_INVENTORY_PATH,
  load, loadFile, save, saveFile, validate, InventoryError,
} from './inventory.js';
import { sshHosts, probeServer } from './discovery.js';
import { TunnelManager, TunnelError, READY } from './tunnel.js';
import { poserSignataires } from './forge-signataires.js';
import { Applications, ApplicationRefusee, executerApplication, validerPaquets }
  from './forge-paquets.js';
import { AnalyseRefusee, MOTIFS_LANCEMENT, argumentsQuarantaine, executerQuarantaine, lancerAnalyse,
         validerType } from './forge-analyses.js';
import { load as loadAnchors, save as saveAnchors, confronter as confronterAncre }
  from './anchor.js';
import { comparer as comparerBuild, etatDepot, resoudreCommit,
         VERDICTS as VERDICTS_BUILD } from './build.js';
import {
  ForgeUpdateManager, ForgeUpdateError, updateEligibility, verifyForge,
} from './forge-update.js';
// SPK-82 · §42.10.2 : quelle clé du poste ouvre cette Forge.
import { cleCorrespondante, empreinteDe, libelleConsole } from './identite-console.js';
// SPK-87 · §51 : redémarrer la Forge, et refuser quand c'est dangereux.
import {
  RELEVE_SCRIPT, REBOOT_SCRIPT, REBOOT_TIMEOUT_MS,
  executerSurLaForge, lireReleve, ForgeRebootError,
} from './forge-reboot.js';
import { capture as capturerConsole, compare as comparerConsole,
         describe as decrireConsole } from './console-build.js';
import { lireEpreuve } from './epreuve.js';
import { relever as releverDocker, inspecterConteneur, lireJournaux }
  from './docker.js';
import { completerEnv, creerCacheDefinitions } from './docker-env.js';
import { agir as agirConteneur, GESTES } from './gestes-docker.js';
import { sonderShell, SHELL_TROUVE } from './shell-conteneur.js';
import { CibleSshError } from './spark-ssh.js';
import * as signatureService from './signature.js';
import { DnsError, fournisseurDepuis, preparer, readDotEnv } from './dns.js';
// SPK-178 · §71 : le jeton GitHub suit le modèle du jeton DNS (§38.1).
import { GithubError, corpsDeCle, depotDepuis, fournisseurGithubDepuis }
  from './github.js';
// SPK-77 · §38.8 : le verdict est calculé par un module PUR, que la route de
// suppression rejoue tel quel pour reconstater ses conditions (§38.8.3).
import { inventorier, nomsARapprocher, refusDeSuppression, fqdn,
         confronter, etatDuNom }
  from './dns-inventaire.js';
import { catalogue, composer, adressePublique, ValeurManquante } from './recettes.js';
// SPK-214 · §82 : un domaine tenu ailleurs. Le côté propriétaire se lit dans le
// DNS public ; le reste est calculé par un module PUR.
import { releverProprietaire } from './dns-public.js';
import { classer, ancreProposee, composerAncre, consigne, verdict, zoneDuCompte }
  from './dns-externe.js';
import { SessionManager, TerminalError,
         CHEMIN_SSH, CHEMIN_DEPANNAGE, CHEMIN_CONTENEUR,
         depannageOuvert, sonderSshd, compteValide } from './terminal.js';
import { runDiagnostic as diagnostiquerForge, ForgeDiagnosticError } from './forge-diagnostic.js';
import { createInstallPlan, ForgeInstallError } from './forge-install.js';
import { ForgeInstallManager, ForgeInstallRunError }
  from './forge-install-runner.js';
// SPK-117 · §62 : redémarrer la console depuis son avertissement.
import { randomUUID } from 'node:crypto';
import { canalEnfant } from './lanceur.js';
import { examinerRelance, verifierChargement } from './relance.js';
// SPK-118 · §63 : la console n'obéit qu'à sa propre page.
import { examinerRequete } from './garde.js';

const PORT = Number(process.env.SPARK_CONSOLE_PORT ?? 5173);

export function createConsoleHost(options = {}) {
  const racineDepot = options.repositoryRoot ?? RACINE_DEPOT;
  // Hors Git, on ne date que les fichiers effectivement servis par la console.
  // Un changement de documentation ne doit pas réclamer son redémarrage.
  const racineConsole = options.consoleRoot ?? join(racineDepot, 'apps', 'webui');
  // La capture précède toute route : ce n'est pas une comparaison faite à la
  // première visite de Forge, mais l'identité de CE processus au démarrage.
  const consoleAuDemarrage = options.consoleBuild ?? capturerConsole(racineConsole);
  const comparerCetteConsole = options.compareConsole ?? comparerConsole;
  // SPK-117 · §62.1 : le canal vers le lanceur. Absent — `node host/main.js`,
  // les harnais —, la console n'est pas relançable et le dit.
  const relance = options.relance ?? null;
  // §62.3 : le code que le lanceur démarrera est le `main.js` voisin de celui-ci.
  const chargerCode = options.verifyLoad
    ?? (() => verifierChargement(join(RACINE, 'host', 'main.js')));
  // §62.4 : tiré à chaque démarrage. C'est par lui que la page reconnaît le
  // NOUVEAU processus, et non par la fin d'une attente.
  const instance = options.instance ?? randomUUID();
  let relanceEnCours = false;
  // SPK-172 · §70.3 : à la première ouverture prête, la console pose sa ligne
  // dans `allowed_signers` sur la Forge.
  const tunnels = options.tunnels ?? new TunnelManager({ poserSignataires });
  // SPK-43 · §37.1 : les sessions de terminal vivent ICI, sur le poste. Le plan
  // de contrôle n'est pas dans ce chemin et n'en gagne aucun pouvoir.
  // SPK-100 · §53.3 : relevé UNE fois, au démarrage. Hors `SPARK_EPREUVE=1`,
  // les quatre doublons sont inertes, et ceux qui sont posés sans interrupteur
  // sont nommés sur la sortie d'erreur — vus, refusés, et le refus dit.
  const epreuve = options.epreuve ?? lireEpreuve();
  const terminaux = options.terminals ?? new SessionManager({
    // §37.4.2 bis : absente en production, et c'est le cas normal — le produit
    // lance alors `ssh`.
    commande: epreuve.commande('SPARK_TERMINAL_COMMAND'),
  });
  const inventoryPath = options.inventoryPath;
  const anchorPath = options.anchorPath;
  const fetchFn = options.fetch ?? fetch;
  // §37.3 : le sondage du `sshd` lance un vrai `ssh`. Injectable pour que les
  // preuves de cette route éprouvent la RÈGLE sans dépendre d'un réseau — le
  // sondage lui-même a ses propres preuves dans `terminal.test.js`.
  const sonder = options.probeSshd ?? sonderSshd;
  // SPK-44 · §37.6 : le relevé Docker lance un vrai `ssh`. Injectable pour que
  // les captures montrent les états d'absence, qui ne se provoquent pas sur un
  // faux `sshd` — le relevé lui-même a ses preuves dans `docker.test.js`.
  const lireDocker = options.readDocker ?? null;
  // SPK-211 · §43.7 bis.3 : les définitions Compose relues au plus une fois par
  // minute et par projet — une mémoire par hôte console, partagée par les onglets.
  const definitionsDocker = creerCacheDefinitions();
  // SPK-44, deuxième tranche : mêmes points d'injection que « readDocker », et
  // pour le même motif — les captures ont besoin des ÉCRANS, pas d'un Docker.
  const lireConteneurInjecte = options.readContainer ?? null;
  const agirInjecte = options.actOnContainer ?? null;
  // SPK-40 · §36.10.8 : même point d'injection que `probeShell` et
  // `readDocker`, et pour le même motif — un harnais n'a pas d'agent SSH, et
  // sans lui aucune preuve ne pourrait éprouver ce que le relais pose.
  const signerInjecte = options.signIntention ?? null;
  const signer = signerInjecte ?? ((intention, tunnel) => signerIntention(intention, tunnel, epreuve));

  /**
   * SPK-181 · §73.2 : l'hôte déclare au journal ce qu'il applique en SSH. La
   * demande est SIGNÉE, comme tout geste de la console (§36.10.8) ; l'issue
   * aussi, puisqu'elle passe par la même porte.
   */
  async function declarerApplication(tunnel, resultat, message, paquets) {
    if (!tunnel?.localPort) return false;
    const corps = { action: 'system.upgrade', result: resultat, target_type: 'forge',
                    target_id: tunnel.server?.name ?? null, message,
                    payload: { packages: paquets.join(' ') } };
    let signature = {};
    try {
      const vu = await signer({ method: 'POST', path: '/v1/audit', actor: tunnel.actorHeader,
                                body: corps, action: null, ts: new Date().toISOString() }, tunnel);
      signature = signatureService.entetes(vu);
    } catch { /* §36.10.8 : ne pas pouvoir signer n'empêche jamais le geste */ }
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-spark-actor': tunnel.actorHeader, ...signature },
        body: JSON.stringify(corps),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }

  /**
   * SPK-199 · §79.7 : l'hôte déclare l'analyse qu'il lance en SSH. La demande est
   * SIGNÉE, comme tout geste de la console (§36.10.8) ; l'issue de l'analyse est
   * son rapport, que sparkd lit et inscrit lui-même (SPK-201).
   */
  async function declarerAnalyse(tunnel, resultat, message, type) {
    if (!tunnel?.localPort) return false;
    const corps = { action: 'forge.scan', result: resultat, target_type: 'forge',
                    target_id: tunnel.server?.name ?? null, message, payload: { scan_type: type } };
    let signature = {};
    try {
      const vu = await signer({ method: 'POST', path: '/v1/audit', actor: tunnel.actorHeader,
                                body: corps, action: null, ts: new Date().toISOString() }, tunnel);
      signature = signatureService.entetes(vu);
    } catch { /* §36.10.8 : ne pas pouvoir signer n'empêche jamais le geste */ }
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-spark-actor': tunnel.actorHeader, ...signature },
        body: JSON.stringify(corps),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }
  // SPK-199 · §79.7 : injectable pour éprouver la route sans machine distante.
  const lancer = options.launchScan ?? lancerAnalyse;
  // SPK-200 · §79.8 : même point d'injection, même motif.
  const quarantaineSsh = options.runQuarantine ?? executerQuarantaine;

  /** SPK-200 · §79.8 : une ligne de journal pour la demande, une pour l'issue — signées, comme toute action. */
  async function declarerQuarantaine(tunnel, action, resultat, message, chemin) {
    if (!tunnel?.localPort) return false;
    const corps = { action, result: resultat, target_type: 'forge', target_id: tunnel.server?.name ?? null,
                    message: String(message).slice(0, 500), payload: chemin ? { path: String(chemin).slice(0, 1000) } : {} };
    let signature = {};
    try {
      const vu = await signer({ method: 'POST', path: '/v1/audit', actor: tunnel.actorHeader,
                                body: corps, action: null, ts: new Date().toISOString() }, tunnel);
      signature = signatureService.entetes(vu);
    } catch { /* §36.10.8 */ }
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-spark-actor': tunnel.actorHeader, ...signature },
        body: JSON.stringify(corps),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }

  /**
   * SPK-200 · §79.8 : le geste de quarantaine ou de restauration, de bout en bout. Ce que l'hôte vérifie
   * d'abord dans sparkd — la détection existe, vient de ClamAV, n'est pas déjà en quarantaine — n'est
   * qu'une aide : le module, sur la Forge, revérifie tout, chemin et empreinte compris.
   */
  async function gesteQuarantaine(geste, corps) {
    const nom = String(corps?.server ?? '');
    const serveur = (await load(inventoryPath)).find((c) => c.name === nom);
    if (!serveur) return { status: 404, body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
    if (serveur.kind === 'local') {
      return { status: 422, body: { error: 'local_server',
        message: 'Une Forge locale n’a pas de transport SSH : la quarantaine se fait sur la machine.' } };
    }
    try {
      const args = argumentsQuarantaine(geste, corps);
      const tunnel = tunnels.require(nom);
      const lire = (chemin) => fetchFn(`http://127.0.0.1:${tunnel.localPort}${chemin}`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } });
      let chemin = null;
      if (geste === 'mettre') {
        const reponse = await lire(`/v1/forge/analyses/${encodeURIComponent(corps.rapport)}`);
        if (reponse.status === 404) throw new AnalyseRefusee(404, 'not_found', 'Aucun rapport de ce nom.');
        const detection = ((await reponse.json())?.detections ?? []).find((d) => d.id === corps.detection);
        if (!detection) throw new AnalyseRefusee(404, 'not_found', 'Aucune détection de ce nom dans le rapport.');
        if (detection.outil !== 'clamav') {
          throw new AnalyseRefusee(409, 'hors_perimetre', 'Seul un fichier détecté par ClamAV se met en quarantaine.');
        }
        if (detection.quarantaine) throw new AnalyseRefusee(409, 'deja', 'Ce fichier est déjà en quarantaine.');
        chemin = `${detection.cible} ${detection.chemin}`;
      } else {
        const releve = await lire('/v1/forge/analyses').then((r) => r.json());
        const fiche = (releve?.quarantaine ?? []).find((f) => f.id === corps.quarantaine);
        if (!fiche) throw new AnalyseRefusee(404, 'not_found', 'Rien en quarantaine sous ce nom.');
        chemin = `${fiche.cible} ${fiche.chemin}`;
      }
      const action = geste === 'mettre' ? 'forge.quarantine' : 'forge.quarantine_restore';
      const libelle = geste === 'mettre' ? 'Mise en quarantaine' : 'Restauration';
      await declarerQuarantaine(tunnel, action, 'ok', `${libelle} demandée : ${chemin}.`, chemin);
      const issue = await quarantaineSsh(serveur, args);
      await declarerQuarantaine(tunnel, action, issue.status === 200 ? 'ok' : 'error',
        issue.status === 200 ? `${libelle} faite : ${chemin}.` : `${libelle} refusée (${issue.corps?.motif}) : ${chemin}.`,
        chemin);
      return issue.status === 200
        ? { status: 200, body: { server: nom, ...issue.corps } }
        : { status: issue.status, body: { error: issue.corps?.motif ?? 'refused', message: issue.corps?.message,
                                          sortie: issue.corps?.sortie } };
    } catch (erreur) {
      if (erreur instanceof AnalyseRefusee) {
        return { status: erreur.status, body: { error: erreur.code, message: erreur.message } };
      }
      return { status: 502, body: { error: 'quarantine_failed', message: erreur.message } };
    }
  }

  const applications = options.applications ?? new Applications({
    executer: (serveur, paquets) => executerApplication(serveur, paquets,
      { doublon: epreuve.commande('SPARK_UPGRADE_COMMAND') }),
    fin: (serveur, final) => declarerApplication(tunnels.get(serveur.name),
      final.etat === 'terminee' ? 'ok' : 'error',
      final.etat === 'terminee'
        ? `Mises à jour appliquées : ${final.paquets.join(', ')}.`
        : `Mises à jour en échec (${final.motif}${final.code !== null ? `, code ${final.code}` : ''}) : `
          + `${final.paquets.join(', ')}.`,
      final.paquets),
  });
  const sonderShellInjecte = options.probeShell ?? null;
  const lireJournauxInjecte = options.readLogs ?? null;
  // SPK-68 · §50.2 : le seul relevé utilisable quand SSH fonctionne mais que
  // sparkd n'est pas encore là. Injectable afin de prouver la route sans une
  // machine distante ; l'implémentation réelle n'accepte aucune commande web.
  const diagnosticForge = options.diagnoseForge ?? diagnostiquerForge;
  // §50.4 : journal et verrous vivent sur l'hôte, séparément de l'inventaire
  // sans secret. Le chemin suit celui de l'inventaire uniquement pour rester
  // dans le même répertoire privé de configuration.
  // SPK-100 · §53.2 : le chemin n'a plus de surcharge d'environnement. Elle
  // n'était posée par personne, et le paramètre suffit à qui déplace l'état.
  const installationsForge = options.forgeInstallations ?? new ForgeInstallManager({
    path: options.forgeInstallStatePath
      ?? join(dirname(inventoryPath ?? DEFAULT_INVENTORY_PATH), 'forge-installations.json'),
    resolveTarget: options.resolveForgeInstallTarget ?? (async () => {
      const depot = await etatDepot(racineDepot);
      const chargee = consoleAuDemarrage?.kind === 'git' ? consoleAuDemarrage.head : null;
      // Le processus doit installer le code qu'il a réellement chargé, pas un
      // HEAD qui aurait avancé sous ses pieds. Une console périmée se redémarre.
      if (!depot || depot.branch !== 'main' || depot.head !== chargee ||
          depot.published !== chargee) return null;
      return chargee;
    }),
  });
  // SPK-69 · §40.6 : le gestionnaire porte le verrou et le reçu de retour
  // arrière. Sa durée est donc celle de l'hôte console, jamais celle d'une page.
  const misesAJour = options.forgeUpdates ?? new ForgeUpdateManager({
    // Les builds setuptools-scm publient légitimement une empreinte abrégée.
    // La preuve la résout dans CE dépôt et compare ensuite quarante caractères.
    verify: (port, commit) => verifyForge(port, commit, {
      fetchFn, resolveCommit: (value) => resoudreCommit(value, racineDepot),
    }),
  });

  // SPK-47 · §38.1 : le jeton du fournisseur DNS vit dans l'environnement de CE
  // processus. Il est lu UNE fois : le relire à chaque requête ferait dépendre
  // le comportement d'un fichier modifiable pendant qu'un écran l'utilise.
  //
  // `process.env` prime sur le fichier — un export explicite doit gagner sur un
  // `.env` oublié dans un coin du disque.
  const envPath = options.envPath
    ?? process.env.SPARK_ENV_FILE
    ?? join(RACINE_DEPOT, '.env');
  let environnementCache = options.env ?? null;
  async function environnement() {
    if (!environnementCache) {
      // Une variable exportée VIDE n'écrase pas le fichier : elle sert à
      // NEUTRALISER un héritage, et la traiter comme une valeur ferait passer
      // « rien » pour un choix. C'est ce que fait le harnais E2E, qui vide les
      // variables du poste avant de désigner son propre fichier.
      const exportees = Object.fromEntries(
        Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ''));
      environnementCache = { ...await readDotEnv(envPath), ...exportees };
    }
    return environnementCache;
  }

  /**
   * Adresse publique de la Forge courante (§38.6.6).
   *
   * La console la connaît par son inventaire. La faire ressaisir dans chaque
   * recette serait demander ce qu'on sait déjà — et une recette existe pour
   * simplifier.
   *
   * RÉVISÉ par SPK-77 (§38.8.5) : elle est DÉCLARABLE. Un alias `ssh` la cachait
   * dans le `ssh_config` et une Forge locale n'en avait aucune ; `publicAddress`
   * lève cette limite. Rend `null` seulement quand rien n'est ni déclaré ni
   * déductible.
   */
  async function adresseForgeCourante() {
    return (await forgeCourante()).adresse;
  }

  /**
   * La Forge courante, NOMMÉE et adressée (SPK-77, §38.8.5).
   *
   * L'inventaire a besoin des deux : l'adresse pour filtrer les enregistrements,
   * le nom pour joindre le bon `sparkd` par son tunnel.
   */
  async function forgeCourante() {
    const etat = await loadFile(inventoryPath);
    const courant = etat.servers.find((s) => s.name === etat.current)
      ?? etat.servers[0] ?? null;
    return { nom: courant?.name ?? null, adresse: adressePublique(courant) };
  }

  /**
   * Quelles routes servent ces noms ? Demandé à `sparkd` (§38.8.4).
   *
   * Le rapprochement N'EST PAS refait ici : `covers` doit rester identique à ce
   * que fait Caddy, et une seconde implémentation divergerait — au prix d'un nom
   * déclaré perdu alors qu'il est servi, donc d'une suppression fausse.
   *
   * Une erreur n'est pas rattrapée : sans rapprochement, il n'y a pas de
   * verdict. Rendre « perdu » faute de réponse offrirait de supprimer des routes
   * en service, ce qui est exactement l'accident à empêcher.
   */
  async function rapprocher(serveur, noms) {
    if (!noms.length) return {};
    const tunnel = tunnels.require(serveur);
    const reponse = await fetchFn(
      `http://127.0.0.1:${tunnel.localPort}/v1/ingress/match`,
      { method: 'POST',
        headers: { 'content-type': 'application/json',
                   'x-spark-actor': tunnel.actorHeader },
        body: JSON.stringify({ domains: noms }) });
    if (!reponse.ok) {
      // MESURÉ le 2026-09-02 sur la Forge du responsable : une Forge antérieure
      // à SPK-77 n'a pas cette route, et `/v1/ingress/match` y tombe sur
      // `DELETE /v1/ingress/{domain}` — d'où un 405, et non un 404. Rendre
      // « HTTP 405 » nu ferait chercher un défaut du DNS là où il n'y a qu'une
      // Forge à mettre à jour (§38.8.4).
      if ([404, 405].includes(reponse.status)) {
        throw new DnsError(
          `Cette Forge exécute un « sparkd » antérieur à SPK-77 : elle ne sait pas `
          + `encore rapprocher un nom DNS de ses routes (HTTP ${reponse.status}). `
          + `Mettez-la à jour depuis Forge, bouton « Mettre à jour sparkd », puis `
          + `relevez de nouveau.`);
      }
      throw new DnsError(
        `La Forge n'a pas pu rapprocher ces noms de ses routes (HTTP ${reponse.status}).`);
    }
    const { matches = {} } = await reponse.json();
    return matches;
  }

  /**
   * Le côté propriétaire d'un domaine tenu ailleurs (SPK-214, §82.4).
   *
   * Le doublon `SPARK_DNS_RESOLVER` n'est lu que sous `SPARK_EPREUVE=1`
   * (§82.11) ; absent, ce sont les résolveurs du poste puis les serveurs qui
   * font autorité pour la zone.
   */
  async function lireProprietaire(domaine) {
    const doublon = epreuve.commande('SPARK_DNS_RESOLVER');
    return releverProprietaire(domaine, { serveurs: doublon ? [doublon] : null });
  }

  /**
   * Les routes de la Forge, relues chez `sparkd` (SPK-214, §82.7).
   *
   * L'écriture d'une ancre ne croit pas l'écran : elle écrit l'ancre que la
   * ROUTE déclare, et c'est le registre qui le dit.
   */
  async function routesDeLaForge(serveur) {
    const tunnel = tunnels.require(serveur);
    const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/ingress`,
      { headers: { 'x-spark-actor': tunnel.actorHeader } });
    if (!reponse.ok) {
      throw new DnsError(`La Forge n'a pas rendu ses routes (HTTP ${reponse.status}).`);
    }
    const { routes = [] } = await reponse.json();
    return routes;
  }

  /** Rend le fournisseur, ou `null` avec la raison. Un jeton absent n'est PAS une panne. */
  async function fournisseur() {
    return fournisseurDepuis(await environnement(), { fetch: fetchFn });
  }

  /**
   * Le fournisseur GitHub (SPK-178, §71.2). Même règle que le DNS : un jeton
   * absent n'est PAS une panne.
   *
   * La racine de l'API ne se remplace que par le doublon d'épreuve, que
   * `epreuve.commande` ignore hors de `SPARK_EPREUVE=1` et dit ignorer (§71.6).
   */
  async function fournisseurGithub() {
    return fournisseurGithubDepuis(await environnement(), {
      fetch: fetchFn, baseUrl: epreuve.commande('SPARK_GITHUB_BASE_URL'),
    });
  }

  /**
   * L'identité du Spark, LUE chez `sparkd` (SPK-178, §71.3).
   *
   * La clé posée chez GitHub n'est jamais celle que la requête porte : un champ
   * `key` envoyé par le navigateur n'est pas lu. Seule la clé que la cellule
   * présente peut être posée, et c'est ce qui empêche ce geste de poser n'importe
   * quelle clé, publique ou non, sur un dépôt tiers.
   *
   * Rend `{ tunnel, identite, corps }`, ou `{ refus }` : une réponse HTTP déjà
   * composée, que la route rend telle quelle.
   */
  async function identiteDuSpark(serveur, spark) {
    let tunnel;
    try {
      tunnel = tunnels.require(serveur);
    } catch (erreur) {
      return { refus: { status: 502, body: { error: 'tunnel_unavailable',
                                              message: erreur.message } } };
    }
    const amont = await fetchFn(
      `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(spark)}/identity`,
      { headers: { 'x-spark-actor': tunnel.actorHeader } });
    if (amont.status === 404) {
      return { refus: { status: 404, body: { error: 'unknown_spark',
        message: `Aucun Spark « ${spark} » sur ce serveur.` } } };
    }
    if (!amont.ok) {
      return { refus: { status: 502, body: { error: 'identity_unreadable',
        message: `La Forge n'a pas pu relire l'identité du Spark (HTTP ${amont.status}).` } } };
    }
    const identite = await amont.json();
    if (identite.state !== 'presente' || !identite.public_key) {
      // §14.6 : « absente » et « indisponible » sont deux états, et ils appellent
      // deux gestes — créer l'identité, ou démarrer le Spark.
      return { refus: { status: 409, body: {
        error: 'no_identity', state: identite.state,
        message: identite.state === 'indisponible'
          ? 'L’identité de ce Spark est illisible : la cellule ne répond pas '
            + '(Spark arrêté ?). Démarrez-le, puis recommencez.'
          : 'Aucune identité sur ce Spark : créez-la d’abord, dans la section '
            + '« Identité du Spark ».' } } };
    }
    return { tunnel, identite, corps: corpsDeCle(identite.public_key) };
  }

  /**
   * Déclare au journal de `sparkd` une pose, un remplacement ou un retrait de clé
   * de déploiement (SPK-178, §71.5).
   *
   * La charge est construite ici, champ par champ : dépôt, empreinte, accès. Ni le
   * jeton ni le corps de la clé ne peuvent la traverser. Un échec ne remonte pas,
   * il se SIGNALE (`journalise: false`) : le geste est déjà parti chez GitHub.
   */
  async function declarerCle(tunnel, { action, spark, sparkId = spark, depot,
                                      empreinte, acces = null, resultat = 'ok',
                                      raison = null }) {
    const verbes = { 'spark.deploykey_add': 'posée', 'spark.deploykey_replace': 'remplacée',
                     'spark.deploykey_remove': 'retirée' };
    const message = resultat === 'denied'
      ? `Clé de déploiement refusée par GitHub sur « ${depot} » pour le Spark « ${spark} » `
        + `(${raison}).`
      : `Clé de déploiement ${verbes[action]} sur « ${depot} » pour le Spark « ${spark} »`
        + `${acces ? `, en ${acces === 'lecture' ? 'lecture seule' : 'écriture'}` : ''}.`;
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
                   'x-spark-actor': tunnel.actorHeader },
        body: JSON.stringify({
          action, result: resultat, target_type: 'spark', target_id: sparkId, message,
          payload: { repository: depot, fingerprint: empreinte,
                     ...(acces ? { access: acces } : {}),
                     ...(raison ? { reason: raison } : {}) },
        }),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }

  /** Statut HTTP d'une erreur de GitHub : la saisie, le conflit, ou l'amont. */
  function statutGithub(erreur) {
    if (['depot_invalide', 'cle_privee', 'cle_illisible'].includes(erreur.code)) return 422;
    if (['acces_different', 'absente', 'cle_deja_utilisee'].includes(erreur.code)) return 409;
    return 502;
  }

  /**
   * Le tronc commun des trois gestes : fournisseur, dépôt, identité, appel.
   *
   * `ecrit` distingue les gestes qui se journalisent même refusés — une tentative
   * répétée d'écriture chez un tiers est exactement ce qu'un journal doit montrer.
   */
  async function gesteGithub(corps, { ecrit, agir, action }) {
    const bilan = await fournisseurGithub();
    if (!bilan.configured) {
      return { status: 409, body: { error: 'github_not_configured', message: bilan.reason } };
    }
    let depot;
    try {
      depot = depotDepuis(corps?.repository);
    } catch (erreur) {
      return { status: 422, body: { error: 'github_refused', code: erreur.code,
                                    message: erreur.message } };
    }
    const spark = String(corps?.spark ?? '');
    const vu = await identiteDuSpark(String(corps?.server ?? ''), spark);
    if (vu.refus) return vu.refus;
    try {
      const resultat = await agir(bilan.provider, { depot, corps: vu.corps, spark });
      const journalise = ecrit && resultat.changed !== false && action
        ? await declarerCle(vu.tunnel, {
          action: action(resultat), spark, depot: depot.nom,
          empreinte: vu.identite.fingerprint, acces: resultat.access ?? null })
        : null;
      return { status: 200, body: {
        ...resultat, repository: depot.nom, fingerprint: vu.identite.fingerprint,
        ...(journalise === null ? {} : { journalise }) } };
    } catch (erreur) {
      if (!(erreur instanceof GithubError)) throw erreur;
      if (ecrit && statutGithub(erreur) === 502) {
        await declarerCle(vu.tunnel, {
          action: action({}), spark, depot: depot.nom,
          empreinte: vu.identite.fingerprint, resultat: 'denied', raison: erreur.code });
      }
      return { status: statutGithub(erreur), body: {
        error: statutGithub(erreur) === 502 ? 'github_unavailable' : 'github_refused',
        code: erreur.code, message: erreur.message } };
    }
  }

  /**
   * Déclare un évènement de session au journal de `sparkd` (§37.4.5).
   *
   * **Rien du contenu ne traverse jamais cette frontière** : la charge est
   * construite ici, champ par champ, et ne peut donc pas emporter un octet de
   * la session — c'est la règle du §37.5 rendue impossible à enfreindre plutôt
   * qu'improbable.
   *
   * Un échec ne remonte pas : le §37.4.5 le dit, une panne de journal n'est pas
   * une panne d'exploitation.
   */
  async function declarerAudit(tunnel, action, {
    spark, sparkId = spark, path, reason, duration_seconds, account,
  }) {
    if (!tunnel?.localPort) return false;
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
                   'x-spark-actor': tunnel.actorHeader },
        body: JSON.stringify({
          action, result: 'ok', target_type: 'spark', target_id: sparkId,
          message: action === 'spark.terminal_open'
            // §37.4.9 : le COMPTE, sans quoi le journal ne distingue plus une
            // session administrative d'une session applicative — et c'est
            // justement ce qu'on cherchera le jour où une cellule aura changé
            // sans qu'on sache par où.
            ? `Session de terminal ouverte sur « ${spark} » par ${path}`
              + `${account ? `, en ${account}` : ''}.`
            // §37.3 : le message NOMME le pouvoir employé, comme la
            // confirmation le fait à l'écran. Un « ouverture de dépannage »
            // laisserait croire à un mode dégradé anodin.
            : action === 'spark.rescue_exec'
              ? `Dépannage ouvert sur « ${spark} » : exécution en root dans la `
                + `cellule, depuis le plan de contrôle (${reason}).`
              : `Session de terminal fermée sur « ${spark} » après `
                + `${duration_seconds} s (${reason}).`,
          payload: { path, ...(account ? { account } : {}),
                     ...(reason ? { reason } : {}),
                     ...(duration_seconds == null ? {} : { duration_seconds }) },
        }),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }

  /**
   * Déclare au journal un geste porté sur un conteneur (§37.7.4).
   *
   * Séparée de `declarerAudit` : ce n'est pas une session, elle porte un
   * RÉSULTAT — un geste refusé se journalise comme refusé —, et la charge n'a
   * pas les mêmes clés. Les fondre rendrait la composition du message illisible.
   *
   * Un échec de déclaration ne défait rien : le geste est déjà parti. La console
   * le SIGNALE plutôt que de le taire, comme au §37.4.5.
   */
  async function declarerGeste(tunnel, { action, spark, sparkId = spark,
                                        container, resultat, raison,
                                        dureeSecondes = null }) {
    if (!tunnel?.localPort) return false;
    const geste = Object.values(GESTES).find((g) => g.action === action);
    try {
      const reponse = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
                   'x-spark-actor': tunnel.actorHeader },
        body: JSON.stringify({
          action, result: resultat, target_type: 'spark', target_id: sparkId,
          message: action === 'spark.container_terminal_open'
            ? `Terminal ouvert dans « ${container} » du Spark « ${spark} ».`
            : action === 'spark.container_terminal_close'
              ? `Terminal fermé dans « ${container} » du Spark « ${spark} » `
                + `après ${dureeSecondes} s (${raison}).`
              : resultat === 'denied'
                ? `Geste refusé sur « ${container} » du Spark « ${spark} » : `
                  + `${geste?.libelle ?? action} (${raison}).`
                : `Conteneur « ${container} » du Spark « ${spark} » : `
                  + `${geste?.libelle ?? action}.`,
          payload: { container, path: 'ssh', ...(raison ? { reason: raison } : {}),
                     ...(dureeSecondes == null ? {} : { duration_seconds: dureeSecondes }) },
        }),
      });
      return reponse.ok;
    } catch {
      return false;
    }
  }

  /**
   * Déclare le changement de paquet que sparkd ne peut pas voir pendant son
   * propre arrêt. Les deux empreintes viennent de l'hôte, jamais du navigateur.
   */
  async function declarerMiseAJour(tunnel, action, previousCommit, targetCommit) {
    if (!tunnel?.localPort) return false;
    try {
      const rollback = action === 'forge.sparkd_rollback';
      const response = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/audit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json',
                   'x-spark-actor': tunnel.actorHeader },
        body: JSON.stringify({
          action, result: 'ok', target_type: 'forge', target_id: tunnel.server.name,
          message: rollback
            ? `Retour à la build ${targetCommit.slice(0, 12)} engagé depuis ${previousCommit.slice(0, 12)}.`
            : `sparkd mis à jour de ${previousCommit.slice(0, 12)} à ${targetCommit.slice(0, 12)}.`,
          payload: { path: 'ssh', previous_commit: previousCommit,
                     target_commit: targetCommit },
        }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Lit puis confronte la build par le tunnel déjà résolu. */
  async function lireBuild(tunnel) {
    const upstream = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/forge`,
                                   { headers: { 'x-spark-actor': tunnel.actorHeader } });
    if (!upstream.ok) {
      throw new ForgeUpdateError(
        'forge_unreadable', `La Forge a répondu ${upstream.status}.`);
    }
    const forge = await upstream.json();
    return { forge, comparison: await comparerBuild(forge?.build ?? null, racineDepot) };
  }

  /**
   * Le préalable commun aux deux relevés d'un conteneur : le tunnel, le Spark,
   * puis la lecture. Écrit une fois — les dupliquer ferait diverger leurs refus.
   */
  async function relevéConteneur(url, lire) {
    const nom = String(url?.searchParams.get('server') ?? '');
    const spark = String(url?.searchParams.get('spark') ?? '');
    const conteneur = String(url?.searchParams.get('name') ?? '');
    if (!conteneur) {
      return { status: 422, body: { error: 'missing_container',
                                    message: 'Aucun conteneur nommé.' } };
    }
    let tunnel;
    try {
      tunnel = tunnels.require(nom);
    } catch (erreur) {
      return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
    }
    const amont = await fetchFn(
      `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(spark)}`,
      { headers: { 'x-spark-actor': tunnel.actorHeader } });
    if (!amont.ok) {
      return { status: 404, body: { error: 'unknown_spark',
                                    message: `Aucun Spark « ${spark} » sur ce serveur.` } };
    }
    const decrit = await amont.json();
    return { status: 200,
             body: await lire({ tunnel, spark: decrit, nom: conteneur,
                                doublon: epreuve.commande('SPARK_DOCKER_COMMAND') }) };
  }

  /**
   * Déclare la fermeture d'une session, quel que soit le chemin (§37.4.5).
   *
   * Écrite UNE fois : les deux routes de fermeture — la balise et le `DELETE` —
   * la partageaient déjà en copie, et la copie figeait `path: 'ssh'`. C'était
   * faux dès le dépannage, et cela l'aurait été pour un conteneur : le chemin
   * réellement emprunté vit dans la session, et c'est lui que le journal doit
   * recevoir.
   *
   * §37.4.7 : un terminal de conteneur porte son ACTION propre, comme le §37.3
   * a séparé le dépannage. Les confondre rendrait impossible de compter combien
   * de fois on est entré dans un conteneur.
   */
  async function declarerFermeture(tunnels_, session) {
    const tunnel = tunnels_.get(session.tunnel?.name ?? '') ?? session.tunnel;
    if (session.chemin === CHEMIN_CONTENEUR) {
      return declarerGeste(tunnel, {
        action: 'spark.container_terminal_close', spark: session.spark.name,
        sparkId: session.spark.id,
        container: session.conteneur, resultat: 'ok',
        raison: session.motif, dureeSecondes: session.dureeSecondes() });
    }
    return declarerAudit(tunnel, 'spark.terminal_close', {
      spark: session.spark.name, path: session.chemin,
      // §37.4.9 : la fermeture nomme la même porte que l'ouverture, sinon un
      // relevé du journal ne pourrait pas apparier les deux.
      account: session.chemin === CHEMIN_SSH ? session.compte : undefined,
      sparkId: session.spark.id,
      reason: session.motif, duration_seconds: session.dureeSecondes() });
  }

  // Une fin ne vient pas toujours d'une route HTTP : le shell distant et le
  // délai d'inactivité ferment directement leur session. Le gestionnaire est
  // donc l'unique endroit qui les voit toutes. Cette installation vaut aussi
  // pour un gestionnaire injecté par les preuves.
  terminaux.notifierFermeture((session) => declarerFermeture(tunnels, session));

  const routes = {
    'GET /api/servers': async () => {
      const fichier = await loadFile(inventoryPath);
      return {
        status: 200,
        body: {
          servers: fichier.servers,
          tunnels: tunnels.list(),
          // Le serveur courant est PERSISTÉ (§22.4.5). La console prenait
          // `servers[0]`, ce qui rendait le choix implicite et dépendant de
          // l'ordre d'écriture : ajouter un serveur changeait celui qu'on
          // regardait.
          current: fichier.current ?? fichier.servers[0]?.name ?? null,
        },
      };
    },

    'POST /api/servers': async (corps) => {
      const serveur = validate(corps);
      const fichier = await loadFile(inventoryPath);
      const existants = fichier.servers.filter((s) => s.name !== serveur.name);
      await saveFile({
        servers: [...existants, serveur],
        // MÊME règle que la lecture : le courant retenu, sinon le PREMIER de la
        // liste, sinon le nouveau. Sans le repli sur le premier, un fichier en
        // forme historique — où `current` est nul — laissait le second serveur
        // ajouté VOLER le contexte, alors que la lecture, elle, montrait le
        // premier. Mesuré par le parcours E2E du catalogue.
        current: fichier.current ?? existants[0]?.name ?? serveur.name,
        anchors: fichier.anchors,
      }, inventoryPath);
      return { status: 201, body: serveur };
    },

    /**
     * Retire une entrée (§22.4.3).
     *
     * Le tunnel est fermé AVANT l'effacement : laisser un `ssh` vivant vers une
     * machine qu'on vient de retirer de l'inventaire, c'est exactement le genre
     * de processus qu'on ne retrouve plus.
     */
    'DELETE /api/servers': async (corps) => {
      const nom = String(corps?.name ?? '');
      const fichier = await loadFile(inventoryPath);
      if (!fichier.servers.some((s) => s.name === nom)) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      tunnels.close(nom);
      const restants = fichier.servers.filter((s) => s.name !== nom);
      // Retirer le COURANT ne laisse pas la console sans contexte : le suivant
      // prend la place, ou aucun si la liste est vide — et l'écran le dit alors,
      // au lieu d'afficher une liste vide qui ferait croire à un serveur sans
      // Sparks.
      const courant = fichier.current === nom
        ? (restants[0]?.name ?? null)
        : fichier.current;
      await saveFile({ servers: restants, current: courant, anchors: fichier.anchors },
                     inventoryPath);
      return { status: 200, body: { removed: nom, current: courant } };
    },

    'POST /api/servers/current': async (corps) => {
      const nom = String(corps?.name ?? '');
      const fichier = await loadFile(inventoryPath);
      const serveur = fichier.servers.find((s) => s.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      await saveFile({ servers: fichier.servers, current: nom, anchors: fichier.anchors },
                     inventoryPath);
      // Changer de serveur courant ouvre SON tunnel. On ne ferme pas celui de
      // l'ancien : il peut encore servir, et il se ferme explicitement (§22.4.5).
      const tunnel = await tunnels.open(serveur).catch(() => null);
      return { status: 200,
               body: { current: nom, tunnel: tunnel?.describe() ?? null } };
    },

    /**
     * Candidats du `~/.ssh/config`. On PROPOSE, on n'ajoute jamais d'office :
     * un poste de développeur en contient des dizaines qui n'ont rien à voir
     * avec le produit (§22.4 bis).
     */
    'GET /api/ssh-hosts': async () => ({ status: 200, body: { hosts: await sshHosts() } }),

    /**
     * Épreuve avant enregistrement (§22.4.4). Elle INFORME, elle ne décide pas :
     * son résultat n'est pas une condition d'enregistrement, la machine pouvant
     * être éteinte.
     */
    'POST /api/servers/probe': async (corps) => {
      let serveur;
      try {
        serveur = validate(corps);
      } catch (erreur) {
        return { status: 422, body: { error: 'invalid_server', message: erreur.message } };
      }
      return { status: 200, body: await probeServer(serveur, { tunnels, fetch: fetchFn }) };
    },

    'POST /api/tunnels': async (corps) => {
      const serveurs = await load(inventoryPath);
      const serveur = serveurs.find((s) => s.name === corps?.name);
      if (!serveur) {
        return {
          status: 404,
          body: { error: 'unknown_server', message: `Aucun serveur « ${corps?.name} ».` },
        };
      }
      const tunnel = await tunnels.open(serveur);
      // On rend l'état RÉEL, y compris « broken » : annoncer un succès parce
      // que la commande a été lancée serait un succès simulé.
      // SPK-68 : un SSH authentifié est toutefois une ouverture RÉUSSIE même
      // lorsque seul sparkd manque. L'objet garde les deux vérités distinctes.
      return { status: tunnel.state === READY || tunnel.transportState === READY ? 200 : 502,
               body: tunnel.describe() };
    },

    /**
     * L'ancre : la console confronte ce que le serveur annonce à ce qu'elle
     * avait vu (SPK-38, docs/DAT.md §36.2, §36.9.6).
     *
     * C'est ICI que la troncature et le remplacement se voient — la chaîne
     * seule ne les détecte pas, et le serveur n'a pas à être cru sur parole :
     * une longueur en recul suffit à alerter sans lui demander son avis.
     */
    /**
     * La build d'une Forge, confrontée au dépôt de CE poste (SPK-53, §40.3).
     *
     * @spec docs/BACKLOG.md#SPK-53 · docs/DAT.md §40.1 (le runtime ne dérive
     *       jamais cette valeur), §40.3
     *
     * La comparaison vit dans l'hôte console et pas dans `sparkd` : c'est le
     * poste qui porte le dépôt, et la Forge n'a aucune raison d'en avoir un —
     * elle est déployée par `rsync` SANS `.git` (§40.1).
     *
     * Lecture pure. Rien n'est écrit, rien n'est journalisé (§36.7).
     */
    'GET /api/forge/build': async (_corps, url) => {
      const nom = String(url?.searchParams.get('server') ?? '');
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
      }
      let vu;
      try {
        ({ comparison: vu } = await lireBuild(tunnel));
      } catch (error) {
        return { status: 502, body: { error: error.code ?? 'forge_unreadable',
                                      message: error.message } };
      }
      // Les libellés du §40.3 partent AVEC le verdict : ils sont le contrat, pas
      // une formulation d'écran, et une copie côté navigateur en ferait une
      // seconde vérité qui divergerait.
      return { status: 200,
               body: { server: nom, ...vu, ...(VERDICTS_BUILD[vu.verdict] ?? {}),
                       update: updateEligibility(vu),
                       rollback: misesAJour.rollbackOffer(nom, vu.forgeCommit) } };
    },

    /**
     * SPK-69 · §40.6 : le corps ne désigne qu'un serveur inventorié. Verdict,
     * commit avant, cible publiée et script sont tous recalculés ici.
     */
    'POST /api/forge/update': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
        const { comparison } = await lireBuild(tunnel);
        const eligible = updateEligibility(comparison);
        if (!eligible.allowed) {
          return { status: 409, body: { error: 'unsafe_update', message: eligible.reason } };
        }
        const result = await misesAJour.update({
          server: serveur, localPort: tunnel.localPort,
          before: eligible.before, target: eligible.target,
          audit: (action, before, target) =>
            declarerMiseAJour(tunnel, action, before, target),
        });
        // Le gestionnaire a prouvé /healthz directement. Le tunnel doit lui
        // aussi sortir de l'éventuel état broken observé pendant le restart,
        // sinon la lecture suivante refuserait une Forge pourtant revenue.
        await tunnel.probe?.().catch(() => null);
        // SPK-172 · §70.3 : la Forge mise à jour peut poser ce qu'elle refusait.
        if (result.state === 'success') await tunnel.reposerSignataires?.().catch(() => null);
        return { status: result.state === 'success' ? 200 : 502, body: result };
      } catch (error) {
        const known = error instanceof ForgeUpdateError;
        return { status: known && ['update_busy', 'invalid_commit'].includes(error.code) ? 409 : 502,
                 body: { error: known ? error.code : 'update_failed',
                         message: error.message } };
      }
    },

    /** Retour borné au reçu gardé par l'hôte ; aucune version n'est acceptée. */
    'POST /api/forge/rollback': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      try {
        const tunnel = tunnels.require(nom);
        const { comparison } = await lireBuild(tunnel);
        const result = await misesAJour.rollback({
          server: serveur, localPort: tunnel.localPort,
          currentCommit: comparison.forgeCommit,
          audit: (action, before, target) =>
            declarerMiseAJour(tunnel, action, before, target),
        });
        await tunnel.probe?.().catch(() => null);
        return { status: result.state === 'success' ? 200 : 502, body: result };
      } catch (error) {
        const known = error instanceof ForgeUpdateError;
        return { status: known && ['update_busy', 'rollback_unavailable'].includes(error.code)
          ? 409 : 502,
        body: { error: known ? error.code : 'rollback_failed', message: error.message } };
      }
    },

    /**
     * SPK-68 · §50.1-50.2 : ce relevé ne passe volontairement PAS par
     * `tunnels.require`. Celle-ci exige /healthz ; c'est précisément ce qui
     * manque sur une machine à installer. Le navigateur ne transmet qu'un nom
     * de serveur déjà enregistré : l'exécuteur porte le script fermé.
     */
    'POST /api/forge/diagnostic': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      try {
        return { status: 200, body: { server: nom, ...await diagnosticForge(serveur) } };
      } catch (erreur) {
        const known = erreur instanceof ForgeDiagnosticError;
        return {
          status: known && erreur.code === 'local_server' ? 422 : 502,
          body: { error: known ? erreur.code : 'diagnostic_failed',
                  message: known ? erreur.message : `Le diagnostic a échoué : ${erreur.message}` },
        };
      }
    },

    /**
     * SPK-68 · §50.3-50.4 : le plan est toujours fondé sur un nouveau relevé
     * réel. Un écran resté ouvert ne peut donc pas engager un disque ou une
     * capacité qui auraient changé entre-temps.
     */
    'POST /api/forge/install/plan': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      try {
        const diagnostic = await diagnosticForge(serveur);
        return { status: 200,
          body: { server: nom, diagnostic, plan: createInstallPlan(diagnostic, corps?.values) } };
      } catch (erreur) {
        const known = erreur instanceof ForgeInstallError || erreur instanceof ForgeDiagnosticError;
        return { status: erreur instanceof ForgeInstallError ? 422 : 502,
          body: { error: known ? erreur.code : 'install_plan_failed',
                  message: known ? erreur.message : `Le plan a échoué : ${erreur.message}` } };
      }
    },

    /** Journal durable, borné et propre à la Forge. */
    'GET /api/forge/install': async (_corps, url) => {
      const nom = String(url.searchParams.get('server') ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      try {
        return { status: 200, body: { server: nom,
          installation: await installationsForge.read(nom) } };
      } catch (erreur) {
        const known = erreur instanceof ForgeInstallRunError;
        return { status: 500, body: {
          error: known ? erreur.code : 'install_state_failed',
          message: known ? erreur.message : `Le journal d’installation est indisponible : ${erreur.message}`,
        } };
      }
    },

    /**
     * §50.4-§50.6 : nouveau diagnostic, nouveau plan, confirmation explicite,
     * puis uniquement l'exécuteur publié. La requête rend immédiatement 202 ;
     * la progression réelle est relue par la route GET ci-dessus.
     */
    'POST /api/forge/install': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((candidate) => candidate.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      if (installationsForge.isRunning(nom)) {
        return { status: 409, body: { error: 'install_in_progress',
          message: `Une installation est déjà en cours sur « ${nom} ».` } };
      }
      if (corps?.accepted !== true) {
        return { status: 422, body: { error: 'plan_confirmation_required',
          message: 'Relisez et confirmez explicitement le plan avant son exécution.' } };
      }
      try {
        // Un plan affiché n'est jamais rejoué : les deux appels suivants
        // reconstruisent le contrat depuis CE nouvel état distant.
        const diagnostic = await diagnosticForge(serveur);
        const plan = createInstallPlan(diagnostic, corps?.values);
        const installation = await installationsForge.start({
          server: serveur, plan, values: corps?.values,
          confirmation: String(corps?.confirmation ?? ''),
        });
        return { status: 202, body: { server: nom, diagnostic, plan, installation } };
      } catch (erreur) {
        const known = erreur instanceof ForgeInstallError ||
          erreur instanceof ForgeDiagnosticError || erreur instanceof ForgeInstallRunError;
        const conflict = erreur instanceof ForgeInstallRunError &&
          ['install_in_progress', 'bootstrap_unpublished'].includes(erreur.code);
        const invalid = erreur instanceof ForgeInstallError ||
          (erreur instanceof ForgeInstallRunError &&
           ['local_server', 'storage_confirmation_required'].includes(erreur.code));
        return { status: conflict ? 409 : invalid ? 422 : 502,
          body: { error: known ? erreur.code : 'install_start_failed',
                  message: known ? erreur.message : `L’installation n’a pas démarré : ${erreur.message}` } };
      }
    },

    // SPK-65 : ce relevé est local au poste. Il ne demande aucun tunnel, reste
    // lisible quand toutes les Forges sont rompues et ne modifie rien.
    // SPK-117 · §62.4 : `relaunchable` décide du bouton, `instance` de la fin
    // de l'attente.
    'GET /api/console/build': async () => ({
      status: 200,
      body: { ...decrireConsole(comparerCetteConsole(consoleAuDemarrage, racineConsole)),
              relaunchable: Boolean(relance?.relancable), instance },
    }),

    /**
     * Redémarrer la console, à la demande de l'exploitant.
     *
     * @spec docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.2 (ce que la route
     *       refuse), §62.3 (préflight de chargement), §62.4 (le 202 porte
     *       l'instance que la page verra changer)
     *
     * Hôte, origine et corps JSON sont vérifiés par la garde commune, avant
     * toute route (SPK-118, §63) : une page tierce n'atteint jamais ce code.
     *
     * Les conditions sont examinées DEUX fois : avant le préflight, pour
     * refuser vite, et après, parce qu'une mise à jour ou une session a pu
     * naître pendant qu'il chargeait le code.
     */
    'POST /api/console/relance': async (corps, _url, reponse) => {
      const examiner = (enCours) => examinerRelance({
        relancable: Boolean(relance?.relancable), enCours,
        misesAJour: [...(misesAJour.busy ?? [])],
        installations: [...(installationsForge.active?.keys?.() ?? [])],
        sessions: terminaux.list().filter((s) => s.state === 'open'),
        annoncees: Array.isArray(corps?.sessions) ? corps.sessions.map(String) : [],
      });
      const refus = examiner(relanceEnCours);
      if (refus) return { status: 409, body: { error: refus.code, message: refus.message } };
      relanceEnCours = true;
      const charge = await chargerCode();
      const apres = charge.ok ? examiner(false) : null;
      if (!charge.ok || apres) {
        relanceEnCours = false;
        return { status: 409, body: charge.ok
          ? { error: apres.code, message: apres.message }
          : { error: 'code_illisible', output: charge.sortie,
              message: 'Le nouveau code ne se charge pas : la console courante '
                       + 'continue de servir.' } };
      }
      // Le 202 part AVANT l'arrêt : une page qui ne l'aurait pas reçu ne
      // saurait pas qu'elle doit attendre une autre instance.
      reponse.once('finish', () => { relance.relancer(fermerPourRelance); });
      return { status: 202, body: { instance } };
    },

    /**
     * L'état de l'interrupteur d'épreuve (SPK-100, §53.3).
     *
     * Lecture pure et locale au poste, comme le relevé de build : elle n'ouvre
     * aucun tunnel et ne modifie rien. Elle existe pour que la coquille puisse
     * DIRE qu'un doublon est actif — un interrupteur qui ne se lirait que dans
     * l'environnement du processus resterait caché à qui regarde l'écran.
     */
    'GET /api/console/epreuve': async () => ({
      status: 200,
      body: { active: epreuve.actif, doublons: epreuve.doublons },
    }),

    /**
     * La clé publique du POSTE qui ouvre cette Forge (SPK-82, §42.10.2).
     *
     * Lecture pure : elle n'ouvre aucun tunnel — un tunnel déjà ouvert a
     * l'empreinte, un tunnel fermé ne l'a pas, et en ouvrir un pour répondre
     * ferait d'une question un geste.
     *
     * Rend `publicKey: null` avec une RAISON quand rien ne correspond. Le
     * §42.10.3 l'exige : la console dit alors qu'elle n'accordera rien, plutôt
     * que de laisser croire que le Spark sera joignable.
     */
    'GET /api/console/identity': async (_corps, url) => {
      const nom = String(url?.searchParams?.get('server') ?? '');
      // `get` et non `require` : un tunnel rompu porte quand même l'empreinte
      // de la clé qui l'avait ouvert, et refuser ici priverait d'une réponse
      // que l'on a. `require` lève, ce qui ferait d'une lecture un refus.
      const tunnel = tunnels.get(nom);
      const empreinte = tunnel?.keyFingerprint ?? null;
      // SPK-82 · §53.3 bis : le cinquième doublon. Le serveur `local` de la pile
      // n'emploie AUCUNE clé SSH, de sorte que le §42.10.3 répond « je
      // n'accorderai rien » — ce qui est juste, et rend le chemin heureux
      // inatteignable par un parcours. Le doublon fournit un vrai fichier de clé
      // publique ; l'empreinte est calculée par `ssh-keygen`, comme en
      // exploitation. Rien d'autre du chemin n'est court-circuité.
      const cheminDoublon = epreuve.commande('SPARK_CONSOLE_IDENTITY');
      if (!nom) {
        return { status: 400, body: { error: 'server_required',
          message: 'Nommer le serveur dont on veut l’identité.' } };
      }
      if (cheminDoublon) {
        const cle = (await readFile(cheminDoublon, 'utf8')).trim();
        return { status: 200, body: { server: nom, fingerprint: await empreinteDe(cle),
          publicKey: cle, label: libelleConsole(cle), reason: null } };
      }
      if (!tunnel) {
        return { status: 200, body: { server: nom, fingerprint: null,
          publicKey: null, reason: 'no_tunnel',
          message: 'Aucun tunnel ouvert vers ce serveur : la console ne sait pas '
                   + 'encore quelle clé OpenSSH y emploie.' } };
      }
      if (!empreinte) {
        return { status: 200, body: { server: nom, fingerprint: null,
          publicKey: null, reason: 'no_key',
          message: 'OpenSSH n’a déclaré aucune clé pour ce serveur : un serveur '
                   + 'local n’en emploie pas, et un agent muet n’en donne pas.' } };
      }
      const cle = await cleCorrespondante(empreinte);
      if (!cle) {
        return { status: 200, body: { server: nom, fingerprint: empreinte,
          publicKey: null, reason: 'no_match',
          message: 'La clé qu’OpenSSH emploie n’a pas été retrouvée parmi celles '
                   + 'de ce poste. Aucune clé ne sera accordée : en accorder une '
                   + 'autre serait un octroi au hasard.' } };
      }
      return { status: 200, body: { server: nom, fingerprint: empreinte,
        publicKey: cle, label: libelleConsole(cle), reason: null } };
    },

    /**
     * Ce qu'un redémarrage coûterait (SPK-87, docs/DAT.md §51.2).
     *
     * Une LECTURE : elle n'écrit rien et ne se journalise pas (§36.7). On peut
     * regarder sans agir, et c'est ici que la condition de refus se lit.
     */
    /**
     * SPK-181 · §73.2 : l'état de la dernière application de mises à jour.
     */
    'GET /api/forge/systeme/appliquer': async (_corps, url) => {
      const nom = String(url?.searchParams?.get('server') ?? '');
      return { status: 200, body: { server: nom, ...applications.etat(nom) } };
    },

    /**
     * SPK-181 · §73.2 : appliquer les paquets choisis, par SSH. Les noms sont
     * vérifiés contre la liste que sparkd rend À L'INSTANT : on ne met à jour
     * que ce qui l'attend. La Forge n'est jamais redémarrée.
     */
    'POST /api/forge/systeme/appliquer': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((c) => c.name === nom);
      if (!serveur) {
        return { status: 404, body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      const doublon = epreuve.commande('SPARK_UPGRADE_COMMAND');
      if (serveur.kind === 'local' && !doublon) {
        return { status: 422, body: { error: 'local_server',
          message: 'Une Forge locale n’a pas de transport SSH : ses paquets se mettent à jour sur la machine.' } };
      }
      try {
        const tunnel = tunnels.require(nom);
        const releve = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/forge/systeme`,
          { headers: { 'x-spark-actor': tunnel.actorHeader } }).then((r) => r.json());
        const enAttente = new Set((releve?.mises_a_jour?.paquets ?? []).map((p) => p.nom));
        const paquets = validerPaquets(corps?.paquets, enAttente);
        const etat = await applications.lancer(serveur, paquets, {
          avant: () => declarerApplication(tunnel, 'ok',
            `Mises à jour demandées : ${paquets.join(', ')}.`, paquets),
        });
        return { status: 202, body: { server: nom, ...etat } };
      } catch (erreur) {
        if (erreur instanceof ApplicationRefusee) {
          return { status: erreur.status, body: { error: erreur.code, message: erreur.message } };
        }
        return { status: 502, body: { error: 'apply_failed', message: erreur.message } };
      }
    },

    /**
     * SPK-199 · §79.7 : « Analyser maintenant ». Le type est l'un des deux de
     * l'analyseur ; une analyse qui tourne déjà, lue À L'INSTANT dans sparkd,
     * refuse le geste. L'hôte lance l'unité `-console` par SSH, sans attendre
     * qu'elle finisse : l'onglet suit ensuite le relevé de sparkd.
     */
    'POST /api/forge/analyses': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((c) => c.name === nom);
      if (!serveur) {
        return { status: 404, body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      if (serveur.kind === 'local') {
        return { status: 422, body: { error: 'local_server',
          message: 'Une Forge locale n’a pas de transport SSH : ses analyses se lancent sur la machine.' } };
      }
      try {
        const type = validerType(corps?.type);
        const tunnel = tunnels.require(nom);
        const releve = await fetchFn(`http://127.0.0.1:${tunnel.localPort}/v1/forge/analyses`,
          { headers: { 'x-spark-actor': tunnel.actorHeader } }).then((r) => r.json());
        if (releve?.en_cours?.etat === 'en_cours') {
          throw new AnalyseRefusee(409, 'busy', 'Une analyse tourne déjà sur cette Forge : '
            + 'attendez son rapport.');
        }
        const libelle = type === 'complete' ? 'complète' : 'rapide';
        await declarerAnalyse(tunnel, 'ok', `Analyse ${libelle} demandée.`, type);
        const issue = await lancer(serveur, type);
        if (!issue.lancee) {
          await declarerAnalyse(tunnel, 'error', `Analyse ${libelle} non lancée (${issue.motif}).`, type);
          return { status: 502, body: { error: 'scan_not_started', motif: issue.motif,
            message: MOTIFS_LANCEMENT[issue.motif] ?? MOTIFS_LANCEMENT.transport, sortie: issue.sortie } };
        }
        return { status: 202, body: { server: nom, type } };
      } catch (erreur) {
        if (erreur instanceof AnalyseRefusee) {
          return { status: erreur.status, body: { error: erreur.code, message: erreur.message } };
        }
        return { status: 502, body: { error: 'scan_failed', message: erreur.message } };
      }
    },

    /** SPK-200 · §79.8 : mettre en quarantaine un fichier détecté par ClamAV. */
    'POST /api/forge/analyses/quarantaine': async (corps) => gesteQuarantaine('mettre', corps),

    /** SPK-200 · §79.8 : le remettre à son chemin, à l'identique. */
    'POST /api/forge/analyses/restauration': async (corps) => gesteQuarantaine('restaurer', corps),

    'GET /api/forge/reboot': async (_corps, url) => {
      const nom = String(url?.searchParams?.get('server') ?? '');
      const serveur = (await load(inventoryPath)).find((c) => c.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      try {
        const vu = lireReleve(await executerSurLaForge(serveur, RELEVE_SCRIPT,
          { doublon: epreuve.commande('SPARK_REBOOT_COMMAND') }));
        return { status: 200, body: { server: nom, ...vu } };
      } catch (erreur) {
        return { status: 502, body: { error: erreur.code ?? 'releve_failed',
          message: erreur.message } };
      }
    },

    /**
     * Le geste (docs/DAT.md §51.1, §51.4).
     *
     * Il RELÈVE de nouveau avant d'engager, et refuse sur place si le noyau visé
     * n'a pas de module ZFS. Se fier au relevé que l'écran a lu laisserait une
     * fenêtre entre le coup d'œil et le clic — or c'est le pool du locataire qui
     * est en jeu, pas une préférence d'affichage.
     */
    'POST /api/forge/reboot': async (corps) => {
      const nom = String(corps?.server ?? '');
      const serveur = (await load(inventoryPath)).find((c) => c.name === nom);
      if (!serveur) {
        return { status: 404,
                 body: { error: 'unknown_server', message: `Aucun serveur « ${nom} ».` } };
      }
      // §51.3 : la frappe du nom est vérifiée AUSSI ici. Un contrôle qui ne vit
      // que dans l'écran n'est pas un contrôle (CLAUDE.md §10).
      if (String(corps?.confirm ?? '') !== nom) {
        return { status: 422, body: { error: 'name_mismatch',
          message: 'Le nom frappé ne correspond pas à la Forge visée.' } };
      }
      let vu;
      try {
        vu = lireReleve(await executerSurLaForge(serveur, RELEVE_SCRIPT,
          { doublon: epreuve.commande('SPARK_REBOOT_COMMAND') }));
      } catch (erreur) {
        return { status: 502, body: { error: erreur.code ?? 'releve_failed',
          message: erreur.message } };
      }
      if (!vu.autorise) {
        return { status: 409, body: { error: vu.refus?.code ?? 'refus',
          message: vu.refus?.message ?? 'Redémarrage refusé.', ...vu } };
      }
      try {
        await executerSurLaForge(serveur, REBOOT_SCRIPT, {
          timeoutMs: REBOOT_TIMEOUT_MS,
          doublon: epreuve.commande('SPARK_REBOOT_COMMAND'),
        });
      } catch (erreur) {
        // Un `close` non nul APRÈS `systemctl reboot --no-block` n'est pas un
        // échec : la machine coupe la connexion. Seul un refus AVANT l'ordre en
        // est un, et il porte alors son propre code.
        if (!(erreur instanceof ForgeRebootError) || erreur.code === 'ssh_start_failed') {
          return { status: 502, body: { error: 'reboot_failed', message: erreur.message } };
        }
      }
      // La console perd le contact : on ferme le tunnel plutôt que de laisser
      // croire qu'il tient (§22.3).
      try { tunnels.close(nom); } catch { /* déjà fermé */ }
      return { status: 200, body: { server: nom, engaged: true, ...vu } };
    },

    'POST /api/anchor': async (corps) => {
      const nom = String(corps?.name ?? '');
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
      }
      const amont = await fetchFn(
        `http://127.0.0.1:${tunnel.localPort}/v1/audit/verify`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } },
      );
      if (!amont.ok) {
        return { status: 502, body: { error: 'verify_failed', message: `HTTP ${amont.status}` } };
      }
      const releve = await amont.json();

      const ancres = await loadAnchors(anchorPath);
      // La tête retenue est-elle encore DANS l'histoire annoncée ? Seul le
      // serveur peut répondre — et c'est assumé : une Forge hostile ment, ce qui
      // est précisément pourquoi le recul de longueur se juge sans lui.
      const connue = ancres[nom]?.head ?? null;
      let contient = false;
      if (connue) {
        const recherche = await fetchFn(
          `http://127.0.0.1:${tunnel.localPort}/v1/audit?limit=100000`,
          { headers: { 'x-spark-actor': tunnel.actorHeader } },
        );
        if (recherche.ok) {
          const { entries = [] } = await recherche.json();
          contient = entries.some((e) => e.entry_hash === connue);
        }
      }

      const bilan = confronterAncre(ancres, nom, releve, contient);
      await saveAnchors(bilan.anchors, anchorPath);
      return {
        status: 200,
        body: {
          server: nom, chain: releve,
          verdict: bilan.verdict, explanation: bilan.explanation,
          alert: bilan.alert, known: bilan.known, announced: bilan.announced,
        },
      };
    },

    /**
     * La fonction est-elle activée sur ce poste ? (SPK-178, §71.2)
     *
     * Sans jeton : `200` et `configured: false` avec la raison. Ne pas avoir de
     * jeton est le cas normal, et l'écran doit pouvoir le DIRE. Jamais le jeton.
     */
    'GET /api/github/etat': async () => {
      const bilan = await fournisseurGithub();
      return { status: 200, body: { configured: bilan.configured, reason: bilan.reason } };
    },

    /** Où en est la clé du Spark sur ce dépôt. Lecture SEULE, non journalisée. */
    'POST /api/github/cle/verifier': async (corps) => gesteGithub(corps, {
      ecrit: false,
      agir: (fournisseur, args) => fournisseur.verifier(args),
    }),

    /**
     * Pose la clé du Spark sur son dépôt (§71.3). Lecture seule sauf `write: true`.
     * La clé est celle que la cellule présente, relue chez `sparkd` : rien de ce
     * que porte la requête n'entre dans l'appel à GitHub.
     */
    'POST /api/github/cle/poser': async (corps) => gesteGithub(corps, {
      ecrit: true,
      agir: (fournisseur, args) => fournisseur.poser({ ...args, ecriture: corps?.write === true }),
      action: (r) => (r.replaced ? 'spark.deploykey_replace' : 'spark.deploykey_add'),
    }),

    /** Retire la clé du Spark de son dépôt, et elle seule (§71.3). */
    'DELETE /api/github/cle': async (corps) => gesteGithub(corps, {
      ecrit: true,
      agir: (fournisseur, args) => fournisseur.retirer(args),
      action: () => 'spark.deploykey_remove',
    }),

    /**
     * Zones du compte (§38.2). Lecture SEULE.
     *
     * Un poste sans jeton rend `configured: false` avec sa raison, et un `200` :
     * ne pas avoir configuré de fournisseur est le cas normal, pas une panne, et
     * l'écran doit pouvoir le DIRE au lieu d'afficher une erreur (§38.1).
     */
    'GET /api/dns/zones': async (_corps, url) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 200,
                 body: { configured: false, reason: bilan.reason, zones: [] } };
      }
      try {
        return { status: 200,
                 body: { configured: true, motif: bilan.motif,
                         zones: await bilan.provider.zones() } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /** Enregistrements d'une zone (§38.2). Lecture SEULE. */
    'GET /api/dns/records': async (_corps, url) => {
      const zone = url?.searchParams.get('zone') ?? '';
      if (!zone) {
        return { status: 400,
                 body: { error: 'missing_zone', message: 'Préciser la zone : ?zone=<nom>.' } };
      }
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      try {
        return { status: 200, body: { zone, records: await bilan.provider.records(zone) } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Ce que la zone porte MAINTENANT (SPK-78, §38.9.1).
     *
     * C'est une LECTURE, pas un souvenir. Le compte rendu d'une recette dit ce
     * qui a été écrit une fois ; cette route dit ce qui est en place — et c'est
     * la seule des deux qui vieillit correctement.
     */
    'POST /api/dns/verifier': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      const zone = String(corps?.zone ?? '').trim();
      const attendus = Array.isArray(corps?.records) ? corps.records : [];
      if (!zone || !attendus.length) {
        return { status: 422,
                 body: { error: 'missing_records',
                         message: 'Préciser la zone et les enregistrements à vérifier.' } };
      }
      try {
        const records = await bilan.provider.records(zone);
        return { status: 200,
                 // §38.9.2 : l'écran dit ce que le FOURNISSEUR porte, jamais ce
                 // qu'un résolveur du monde répond. Le §38.4 reste entier.
                 body: { zone, checked: confronter({ attendus, records }) } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * L'état DNS de noms de routes (SPK-78, §38.9.1).
     *
     * Les noms sont FOURNIS : l'écran affiche déjà les routes du Spark, et la
     * réponse décrit exactement ce qu'il montre. Aller les rechercher chez
     * `sparkd` ajouterait une dépendance sans rien fiabiliser — cette lecture ne
     * décide de rien, contrairement au rapprochement du §38.8.4.
     */
    'POST /api/dns/etat-routes': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 200,
                 body: { configured: false, reason: bilan.reason, states: [] } };
      }
      // SPK-214 · §82.12 : `routes` porte l'ancre de chaque route ; `domains`
      // reste lu, pour un écran qui ne la connaît pas.
      const routes = Array.isArray(corps?.routes)
        ? corps.routes.map((r) => ({ domain: r?.domain, dns_anchor: r?.dns_anchor ?? null }))
        : (Array.isArray(corps?.domains) ? corps.domains : [])
          .map((d) => ({ domain: d, dns_anchor: null }));
      if (!routes.length) return { status: 200, body: { configured: true, states: [] } };
      const forge = await forgeCourante();
      try {
        const zones = await bilan.provider.zones();
        const releves = [];
        for (const z of zones) {
          releves.push({ zone: z.zone, records: await bilan.provider.records(z.zone) });
        }
        // SPK-214 · §82.5 : un nom hors du compte n'est plus « rien à en dire ».
        // Son côté propriétaire se lit, son ancre se confronte, et le verdict
        // les réunit. Les lectures publiques partent ensemble : un nom lent ne
        // retient pas les autres.
        const states = await Promise.all(routes.map(async (r) => {
          const etat = etatDuNom(r.domain, releves, forge.adresse);
          if (etat.etat !== 'hors-zone') return etat;
          let proprietaire;
          try {
            proprietaire = await lireProprietaire(r.domain);
          } catch (erreur) {
            if (!(erreur instanceof DnsError)) throw erreur;
            proprietaire = { etat: 'illisible', raison: erreur.message };
          }
          const ancreEtat = r.dns_anchor ? etatDuNom(r.dns_anchor, releves, forge.adresse) : null;
          return { ...etat,
                   externe: verdict({ domaine: r.domain, ancre: r.dns_anchor, proprietaire,
                                      ancreEtat, adresseForge: forge.adresse }) };
        }));
        return { status: 200, body: { configured: true, forge, states } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Un domaine à déclarer : géré, externe ou indéterminé (SPK-214, §82.6).
     *
     * LECTURE seule. Un poste sans jeton ne peut rien affirmer : la route se
     * déclare comme avant, et l'écran dit que l'ancre attendra le fournisseur.
     */
    'POST /api/dns/externe/releve': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 200, body: { mode: 'indetermine', reason: bilan.reason } };
      }
      const domaine = String(corps?.domain ?? '');
      try {
        const zones = await bilan.provider.zones();
        const classe = classer(domaine, zones);
        if (classe.mode === 'gere') return { status: 200, body: classe };
        return { status: 200,
                 body: { mode: 'externe',
                         proprietaire: await lireProprietaire(domaine),
                         zones: zones.map((z) => z.zone),
                         proposition: ancreProposee(domaine, zones) } };
      } catch (erreur) {
        if (erreur instanceof DnsError) {
          return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
        }
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Ce que l'ancre écrirait, et la consigne du propriétaire, SANS rien écrire
     * (SPK-214, §82.6, §38.5.2).
     */
    'POST /api/dns/externe/apercu': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      const domaine = String(corps?.domain ?? '');
      const forge = await forgeCourante();
      if (!forge.adresse) {
        return { status: 409, body: { error: 'no_public_address',
                                      message: "Cette Forge n'a pas d'adresse publique : "
                                               + 'aucune ancre ne peut la désigner.' } };
      }
      try {
        const zones = await bilan.provider.zones();
        if (classer(domaine, zones).mode === 'gere') {
          return { status: 422, body: { error: 'domain_managed',
                                        message: `« ${domaine} » est dans une zone du compte : `
                                                 + 'il se pointe directement, sans ancre.' } };
        }
        const ancre = composerAncre({ zone: corps?.zone, libelle: corps?.label }, zones);
        const prepare = preparer({ domain: ancre, zone: corps?.zone, address: forge.adresse,
                                   motif: bilan.motif });
        const actuel = await bilan.provider.existant(prepare);
        const proprietaire = await lireProprietaire(domaine);
        return { status: 200,
                 body: { anchor: ancre, record: prepare, current: actuel,
                         effet: !actuel ? 'pose' : actuel.data === prepare.data ? 'inchange' : 'remplace',
                         consigne: consigne({ domaine, ancre, apex: proprietaire.apex }),
                         proprietaire } };
      } catch (erreur) {
        if (erreur instanceof DnsError) {
          return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
        }
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Écrit l'enregistrement de l'ancre QUE LA ROUTE DÉCLARE (SPK-214, §82.7).
     *
     * L'ancre n'est pas lue dans la requête : elle est relue chez `sparkd`.
     * Écrire une ancre qu'aucune route ne déclare poserait un nom qui pointe
     * vers la Forge sans rien qui le serve — le « perdu » du §38.8, fabriqué.
     */
    'POST /api/dns/externe/ancre': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      const domaine = String(corps?.domain ?? '').trim().toLowerCase();
      const forge = await forgeCourante();
      if (!forge.adresse) {
        return { status: 409, body: { error: 'no_public_address',
                                      message: "Cette Forge n'a pas d'adresse publique." } };
      }
      try {
        const route = (await routesDeLaForge(forge.nom)).find((r) => r.domain === domaine);
        if (!route) {
          return { status: 404, body: { error: 'unknown_route',
                                        message: `Aucune route pour « ${domaine} » sur cette Forge.` } };
        }
        if (!route.dns_anchor) {
          return { status: 409, body: { error: 'no_anchor',
                                        message: `La route « ${domaine} » ne déclare aucune ancre : `
                                                 + 'rattachez-en une avant de la poser.' } };
        }
        const zones = await bilan.provider.zones();
        if (classer(domaine, zones).mode === 'gere') {
          return { status: 422, body: { error: 'domain_managed',
                                        message: `« ${domaine} » est dans une zone du compte : `
                                                 + 'son ancre ne servirait à rien.' } };
        }
        const zone = zoneDuCompte(route.dns_anchor, zones);
        if (!zone) {
          return { status: 422, body: { error: 'anchor_outside',
                                        message: `L'ancre « ${route.dns_anchor} » n'est dans aucune `
                                                 + 'zone du compte : le produit ne peut pas l’écrire.' } };
        }
        const libelle = route.dns_anchor === zone ? '' : route.dns_anchor.slice(0, -(zone.length + 1));
        composerAncre({ zone, libelle }, zones);       // les mêmes gardes que l'aperçu
        const prepare = preparer({ domain: route.dns_anchor, zone, address: forge.adresse,
                                   motif: bilan.motif });
        const ecrit = await bilan.provider.setRecord(prepare);
        const proprietaire = await lireProprietaire(domaine);
        return { status: 200,
                 body: { ...ecrit, anchor: route.dns_anchor,
                         consigne: consigne({ domaine, ancre: route.dns_anchor,
                                              apex: proprietaire.apex }),
                         proprietaire,
                         propagation: `La résolution de l'ancre peut demander jusqu'à `
                           + `${prepare.ttl} secondes ; celle du domaine dépend ensuite du `
                           + `TTL que le propriétaire a posé.` } };
      } catch (erreur) {
        if (erreur instanceof DnsError) {
          return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
        }
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Ce qui pointe vers CETTE Forge, et ce qui s'y est perdu (SPK-77, §38.8).
     *
     * Le relevé est étroit par nécessité (§38.8.1) : seuls les `A`/`AAAA` dont
     * la donnée est EXACTEMENT l'adresse publique de la Forge. Tout le reste des
     * zones du compte est hors sujet — et c'est ce qui borne le pouvoir de
     * suppression de la route ci-dessous.
     */
    'GET /api/dns/inventaire': async () => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 200,
                 body: { configured: false, reason: bilan.reason, entries: [] } };
      }
      const forge = await forgeCourante();
      if (!forge.adresse) {
        // Une Forge locale n'a pas d'adresse publique (§38.8.5). Ce n'est pas
        // une panne : il n'y a simplement rien qui puisse pointer vers elle.
        return { status: 200,
                 body: { configured: true, forge, entries: [],
                         reason: "Cette Forge n'a pas d'adresse publique : rien "
                                 + "ne peut pointer vers elle depuis le DNS." } };
      }
      try {
        const zones = await bilan.provider.zones();
        const releves = [];
        for (const z of zones) {
          releves.push({ zone: z.zone, records: await bilan.provider.records(z.zone) });
        }
        const matches = await rapprocher(
          forge.nom, nomsARapprocher(releves, forge.adresse));
        return { status: 200,
                 body: { configured: true, forge,
                         zones: zones.map((z) => z.zone),
                         entries: inventorier(
                           { zones: releves, adresse: forge.adresse, matches }) } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Retire UNE entrée perdue (§38.8.3).
     *
     * Les trois premières conditions sont RECONSTATÉES ici, depuis une lecture
     * fraîche de la zone et un rapprochement neuf. Rien de ce que l'écran envoie
     * n'est cru : entre l'affichage de la liste et le clic, une route a pu être
     * déclarée, et retirer alors couperait un service en marche.
     */
    'DELETE /api/dns/record': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      const zone = String(corps?.zone ?? '').trim();
      const name = String(corps?.name ?? '');
      const type = String(corps?.type ?? '').toUpperCase();
      if (!zone || !type) {
        return { status: 422, body: { error: 'missing_record',
                                      message: 'Préciser la zone, le nom et le type.' } };
      }
      const forge = await forgeCourante();
      if (!forge.adresse) {
        return { status: 409, body: { error: 'no_public_address',
                                      message: "Cette Forge n'a pas d'adresse publique." } };
      }
      try {
        const nom = fqdn(name, zone);
        const enregistrement = await bilan.provider.existant({ zone, name, type });
        const matches = await rapprocher(forge.nom, [nom]);
        const refus = refusDeSuppression(
          { enregistrement, adresse: forge.adresse, servie: matches[nom] ?? null });
        if (refus) {
          return { status: 409, body: { error: 'delete_refused', message: refus } };
        }
        await bilan.provider.deleteRecord({ zone, name, type });
        // On rend ce qui a été RETIRÉ, jamais « le nom ne répond plus » : un
        // résolveur qui a l'ancienne réponse en cache la sert encore (§38.4).
        return { status: 200,
                 body: { zone, name, type, fqdn: nom, deleted: true,
                         propagation: `Enregistrement retiré. Un résolveur peut `
                           + `encore servir l'ancienne réponse pendant la durée `
                           + `de son TTL.` } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Ce que l'écriture ferait, SANS l'écrire (§38.5.2).
     *
     * L'écran le demande à l'ouverture et au changement de zone. C'est ce qui
     * remplace le refus d'écrire à l'apex : on ne retire pas le pouvoir, on
     * montre ce qu'il va faire.
     */
    'POST /api/dns/preview': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      let prepare;
      try {
        prepare = preparer({
          domain: corps?.domain, zone: corps?.zone, address: corps?.address,
          motif: bilan.motif,
        });
      } catch (erreur) {
        if (!(erreur instanceof DnsError)) throw erreur;
        return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
      }
      try {
        const actuel = await bilan.provider.existant(prepare);
        return {
          status: 200,
          body: {
            ...prepare,
            current: actuel,
            effet: !actuel ? 'pose'
              : actuel.data === prepare.data ? 'inchange'
              : 'remplace',
          },
        };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Pose l'enregistrement d'ingress (§38.3).
     *
     * La garde s'applique AVANT tout appel au fournisseur : un refus doit coûter
     * zéro requête sortante, et surtout ne jamais atteindre une zone réelle pour
     * s'y faire refuser sur place.
     */
    'POST /api/dns/record': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      let prepare;
      try {
        prepare = preparer({
          domain: corps?.domain, zone: corps?.zone, address: corps?.address,
          ...(corps?.ttl == null ? {} : { ttl: Number(corps.ttl) }),
          motif: bilan.motif,
        });
      } catch (erreur) {
        if (!(erreur instanceof DnsError)) throw erreur;
        return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
      }
      try {
        const ecrit = await bilan.provider.setRecord(prepare);
        return {
          status: 200,
          body: {
            ...ecrit,
            // §38.4 : on annonce l'enregistrement ÉCRIT, jamais le domaine
            // « prêt ». La propagation prend le temps du TTL, et un cache déjà
            // chaud sert encore l'ancienne réponse.
            // Mesuré à l'écran : la bannière NOMME déjà l'enregistrement écrit,
            // et un « Enregistrement écrit. » de plus s'y répétait mot pour mot.
            // Ce champ ne porte donc que la réserve, qui est son objet.
            propagation: `La résolution peut demander jusqu'à ${prepare.ttl} secondes, `
                         + `davantage si un résolveur a déjà mis l'ancienne réponse `
                         + `en cache.`,
          },
        };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Le catalogue des recettes (SPK-50, §38.6.5).
     *
     * Il vient du CODE, jamais d'un stockage : une recette enregistrée
     * divergerait du code dès la première correction, et deux vérités
     * coexisteraient sans qu'on sache laquelle est appliquée (§38.6.1).
     */
    'GET /api/dns/recipes': async () => ({
      status: 200,
      body: { recipes: catalogue({ adresseForge: await adresseForgeCourante() }) },
    }),

    /**
     * Ce que la recette ÉCRIRAIT, et l'effet de chaque ligne (§38.6.3).
     *
     * L'écran présente la recette ENTIÈRE avant d'écrire : une recette à moitié
     * posée est pire qu'une recette absente, et on ne s'en aperçoit qu'après.
     */
    'POST /api/dns/recipe/preview': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      let compose;
      try {
        compose = composer(corps?.recipe, corps?.params ?? {},
                           { zone: corps?.zone, motif: bilan.motif,
                             adresseForge: await adresseForgeCourante() });
      } catch (erreur) {
        if (erreur instanceof ValeurManquante) {
          return { status: 422, body: { error: 'value_required',
                                        field: erreur.champ, message: erreur.message } };
        }
        if (!(erreur instanceof DnsError)) throw erreur;
        return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
      }
      try {
        const lignes = [];
        for (const record of compose.records) {
          const actuel = await bilan.provider.existant(record);
          lignes.push({
            ...record, current: actuel,
            effet: !actuel ? 'pose'
              : actuel.data === record.data ? 'inchange' : 'remplace',
          });
        }
        return { status: 200, body: { ...compose, records: lignes } };
      } catch (erreur) {
        return { status: 502, body: { error: 'dns_unavailable', message: erreur.message } };
      }
    },

    /**
     * Écrit la recette, ligne à ligne, et rend LE SORT DE CHACUNE (§38.6.3).
     *
     * Ni succès ni échec global : un « succès » sur une recette à moitié posée
     * serait le pire des mensonges possibles ici — un `MX` sans SPF fait
     * recevoir du courrier qu'on ne peut pas renvoyer.
     *
     * On n'annule PAS ce qui est passé : défaire supposerait de connaître la
     * valeur d'avant, que le produit n'a pas retenue, et le §38.2 lui interdit
     * de supprimer ce qu'il n'a pas posé.
     */
    'POST /api/dns/recipe': async (corps) => {
      const bilan = await fournisseur();
      if (!bilan.configured) {
        return { status: 409, body: { error: 'dns_not_configured', message: bilan.reason } };
      }
      let compose;
      try {
        compose = composer(corps?.recipe, corps?.params ?? {},
                           { zone: corps?.zone, motif: bilan.motif,
                             adresseForge: await adresseForgeCourante() });
      } catch (erreur) {
        if (erreur instanceof ValeurManquante) {
          return { status: 422, body: { error: 'value_required',
                                        field: erreur.champ, message: erreur.message } };
        }
        if (!(erreur instanceof DnsError)) throw erreur;
        return { status: 422, body: { error: 'dns_refused', message: erreur.message } };
      }

      const resultats = [];
      for (const record of compose.records) {
        try {
          const ecrit = await bilan.provider.setRecord(record);
          resultats.push({ ...record, written: true, fqdn: ecrit.fqdn });
        } catch (erreur) {
          resultats.push({ ...record, written: false, error: erreur.message });
        }
      }
      const manquants = resultats.filter((r) => !r.written);
      return {
        status: 200,
        body: {
          ...compose,
          records: resultats,
          written: resultats.length - manquants.length,
          failed: manquants.length,
          // Une recette dont UNE seule ligne a échoué est INCOMPLÈTE, et le dit
          // en nommant ce qui manque (§38.6.3).
          incomplete: manquants.length
            ? `Recette incomplète : ${manquants.map((r) => `${r.type} ${r.name || '@'}`)
                .join(', ')} n'a pas été écrit. Ce qui est passé n'est pas défait.`
            : compose.incomplete,
          propagation: `La résolution peut demander jusqu'à `
            + `${compose.records[0]?.ttl ?? 300} secondes, davantage si un `
            + `résolveur a déjà mis l'ancienne réponse en cache.`,
        },
      };
    },

    /**
     * Ouvre une session de terminal vers un Spark (§37.4.4).
     *
     * Le Spark est relu sur `sparkd` pour obtenir son adresse privée : c'est le
     * REGISTRE qui l'attribue (§15.1), et la deviner serait se tromper de Spark.
     */
    /**
     * Le manuel, servi depuis `docs/manuel/` (§1.5 bis du design system).
     *
     * Les écrans renvoient au manuel plutôt que de porter le raisonnement. Un
     * renvoi doit donc aboutir : sans ces trois routes, la règle fabriquerait
     * des commandes mortes (§1.4).
     */
    'GET /api/manuel': async () => ({
      status: 200, body: { chapters: await manuelChapitres(RACINE_MANUEL) },
    }),

    'GET /api/manuel/chapitre': async (_corps, url) => {
      try {
        const id = url?.searchParams.get('id') ?? '';
        return { status: 200,
                 body: { id, markdown: await manuelChapitre(RACINE_MANUEL, id) } };
      } catch (erreur) {
        if (erreur instanceof ManuelError) {
          return { status: 404, body: { error: 'unknown_chapter', message: erreur.message } };
        }
        throw erreur;
      }
    },

    'GET /api/manuel/image': async (_corps, url, reponse) => {
      try {
        const { contenu, type } = await manuelImage(RACINE_MANUEL,
                                                    url?.searchParams.get('nom') ?? '');
        reponse.writeHead(200, { 'content-type': type });
        reponse.end(contenu);
        return null;   // déjà répondu : le corps est binaire, pas du JSON
      } catch (erreur) {
        if (erreur instanceof ManuelError) {
          return { status: 404, body: { error: 'unknown_image', message: erreur.message } };
        }
        throw erreur;
      }
    },

    /**
     * Pourquoi le chemin normal n'a pas abouti (§37.2, §37.3.1).
     *
     * Le §37.2 veut que l'écran DISE ce qui manque, en toutes lettres. Or un
     * Spark dont le `sshd` est muet ne produit rien d'autre qu'une ligne de
     * `ssh` et un shell qui meurt : l'exploitant lit « le shell distant s'est
     * terminé » et doit deviner.
     *
     * Cette route MESURE plutôt que de deviner, et elle mesure du dehors de la
     * session : la console ne retient aucun octet de ce qui a transité (§37.5),
     * donc elle ne peut pas — et ne doit pas — inspecter la sortie pour en
     * déduire la cause. Elle sonde le `sshd`, comme le fait le dépannage.
     *
     * SPK-95 · §37.4.9 : elle sonde la PORTE EMPLOYÉE, pas root. La sonde
     * acceptait déjà un compte et le §37.4.9 l'exige — « le compte est un
     * argument de la sonde comme de la session, et les deux reçoivent le
     * même » —, mais cette route ne le lui passait pas. MESURÉ le 2026-09-08
     * sur la Forge de test : une session ouverte en `spark-docker` sur un Spark
     * dont la seconde porte est absente mourait aussitôt, et l'écran répondait
     * « le serveur SSH de ce Spark répond », depuis la clé de root. Le seul
     * verdict faux est celui qui envoie chercher ailleurs.
     *
     * Lecture pure : rien n'est ouvert, rien n'est écrit au journal (§36.7).
     */
    'GET /api/terminal/diagnostic': async (_corps, url) => {
      const nom = String(url?.searchParams.get('server') ?? '');
      const spark = String(url?.searchParams.get('spark') ?? '');
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
      }
      const amont = await fetchFn(
        `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(spark)}`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } });
      if (!amont.ok) {
        return { status: 404, body: { error: 'unknown_spark',
                                      message: `Aucun Spark « ${spark} » sur ce serveur.` } };
      }
      const decrit = await amont.json();
      // §37.4.9 : la porte dont on demande le verdict. `compteValide` retombe
      // sur root plutôt que de refuser — un diagnostic est une lecture, et une
      // valeur inconnue ne doit pas priver l'exploitant de sa mesure.
      const compte = compteValide(url?.searchParams.get('account'));
      // Un Spark en erreur ouvre le dépannage sans sondage : l'état suffit, et
      // sonder ferait attendre cinq secondes pour apprendre ce qu'on sait déjà.
      const sondage = decrit.state === 'error'
        ? null
        : await sonder({ tunnel, spark: decrit, compte });
      const verdict = depannageOuvert(decrit, sondage);
      return { status: 200, body: {
        spark: decrit.name,
        // Ce que le sondage a CONSTATÉ, distinct de ce qu'on en conclut. Le
        // compte y figure parce qu'il est un attribut de la MESURE : « la clé
        // est refusée » ne veut pas dire la même chose selon la porte, et
        // l'écran doit pouvoir nommer laquelle a refusé.
        sshd: sondage
          ? { repond: sondage.repond, motif: sondage.motif, compte }
          : null,
        rescue: { ouvert: verdict.ouvert, motif: verdict.motif,
                  explication: verdict.explication },
      } };
    },

    /**
     * Ce que le locataire fait tourner (SPK-44, §37.6).
     *
     * @spec docs/BACKLOG.md#SPK-44 · docs/DAT.md §37.6, §37.6 bis, §36.7
     *
     * Lecture SEULE, et rien n'est journalisé : le §36.7 ne journalise pas les
     * lectures, et un relevé rafraîchi toutes les cinq secondes remplirait le
     * journal de bruit sans dire qui a fait quoi.
     */
    'GET /api/spark/docker': async (_corps, url) => {
      const nom = String(url?.searchParams.get('server') ?? '');
      const spark = String(url?.searchParams.get('spark') ?? '');
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
      }
      const amont = await fetchFn(
        `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(spark)}`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } });
      if (!amont.ok) {
        return { status: 404, body: { error: 'unknown_spark',
                                      message: `Aucun Spark « ${spark} » sur ce serveur.` } };
      }
      const decrit = await amont.json();
      // §37.4.2 bis : le doublon remplace la COMMANDE lancée, pas le mécanisme.
      // Absent en production — le produit lance alors `ssh`.
      if (lireDocker) return { status: 200, body: await lireDocker(decrit.name) };
      const doublon = epreuve.commande('SPARK_DOCKER_COMMAND');
      const releve = await releverDocker({ tunnel, spark: decrit, doublon });
      // SPK-211 · §43.7 bis.3 : le repère « À recréer » de chaque conteneur.
      // `env_delivery` vient de `sparkd` ; absent d'un runtime plus ancien, le
      // repère est indéterminé — jamais « à jour ».
      return { status: 200,
               body: await completerEnv(releve, { tunnel, spark: decrit,
                                                  livraison: decrit.env_delivery,
                                                  definitions: definitionsDocker,
                                                  doublon }) };
    },

    /**
     * L'inspection d'un conteneur, et ses journaux (SPK-44, §37.6 ter).
     *
     * DEMANDÉES, jamais collectées d'office : la sortie peut peser des
     * mégaoctets, et personne ne lit dix journaux à la fois.
     *
     * Lectures pures, non journalisées (§36.7).
     */
    /**
     * Un geste sur un conteneur (SPK-45, §37.7.4).
     *
     * Le seul point du §37 qui ÉCRIT dans le Spark. Il est donc journalisé, là
     * où la lecture du §37.6 ne l'est pas : arrêter le conteneur d'un locataire
     * interrompt sa production, et un tel geste doit pouvoir être retrouvé.
     */
    'POST /api/spark/container/action': async (corps) => {
      const geste = String(corps?.action ?? '');
      const conteneur = String(corps?.name ?? '');
      if (!GESTES[geste]) {
        return { status: 422, body: { error: 'unknown_action',
          message: `Geste inconnu : « ${geste} ». `
            + `Admis : ${Object.keys(GESTES).join(', ')}.` } };
      }
      if (!conteneur) {
        return { status: 422, body: { error: 'missing_container',
                                      message: 'Aucun conteneur nommé.' } };
      }
      let tunnel;
      try {
        tunnel = tunnels.require(String(corps?.server ?? ''));
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable',
                                      message: erreur.message } };
      }
      const nomSpark = String(corps?.spark ?? '');
      const amont = await fetchFn(
        `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(nomSpark)}`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } });
      if (!amont.ok) {
        return { status: 404, body: { error: 'unknown_spark',
          message: `Aucun Spark « ${nomSpark} » sur ce serveur.` } };
      }
      const decrit = await amont.json();
      const vu = agirInjecte
        ? await agirInjecte({ spark: decrit, nom: conteneur, geste })
        : await agirConteneur({ tunnel, spark: decrit, nom: conteneur, geste,
                                doublon: epreuve.commande('SPARK_DOCKER_COMMAND') });

      // Le refus du GEL est un 423, celui-là même que le runtime emploie : deux
      // codes pour un même refus obligeraient à savoir par quel chemin on passe.
      if (vu.refus === 'protege') {
        const declare = await declarerGeste(tunnel, {
          action: GESTES[geste].action, spark: nomSpark, container: conteneur,
          sparkId: decrit.id,
          resultat: 'denied', raison: 'protege' });
        return { status: 423, body: { ...vu, journalise: declare } };
      }

      // SEUL un geste ABOUTI est journalisé comme un succès. Inscrire « ok »
      // sur un conteneur disparu, déjà arrêté ou injoignable ferait dire au
      // journal qu'un conteneur a été arrêté alors qu'il ne s'est rien passé —
      // et c'est précisément ce qu'on relira après un incident.
      const abouti = vu.state === 'abouti';
      const declare = await declarerGeste(tunnel, {
        action: GESTES[geste].action, spark: nomSpark, container: conteneur,
        sparkId: decrit.id,
        resultat: abouti ? 'ok' : 'denied',
        raison: abouti ? null : vu.state });
      return { status: 200, body: { ...vu, journalise: declare } };
    },

    'GET /api/spark/container': async (_corps, url) =>
      relevéConteneur(url, (args) => (lireConteneurInjecte
        ? lireConteneurInjecte(args) : inspecterConteneur(args))),

    'GET /api/spark/logs': async (_corps, url) => relevéConteneur(url, (args) => {
      const avecBorne = { ...args, tail: Number(url?.searchParams.get('tail')) || undefined };
      return lireJournauxInjecte ? lireJournauxInjecte(avecBorne) : lireJournaux(avecBorne);
    }),

    'POST /api/terminal': async (corps) => {
      const nom = String(corps?.server ?? '');
      const spark = String(corps?.spark ?? '');
      let tunnel;
      try {
        tunnel = tunnels.require(nom);
      } catch (erreur) {
        return { status: 502, body: { error: 'tunnel_unavailable', message: erreur.message } };
      }
      const amont = await fetchFn(
        `http://127.0.0.1:${tunnel.localPort}/v1/sparks/${encodeURIComponent(spark)}`,
        { headers: { 'x-spark-actor': tunnel.actorHeader } });
      if (!amont.ok) {
        return { status: 404, body: { error: 'unknown_spark',
                                      message: `Aucun Spark « ${spark} » sur ce serveur.` } };
      }
      const decrit = await amont.json();
      // §37.2 : l'écran doit NOMMER ce qui manque, pas rendre une erreur
      // technique. Le signal est `incus_name`, renseigné SEULEMENT après une
      // application réussie — comme au §39.4. Ce n'est PAS l'adresse : elle est
      // attribuée dès l'écriture au registre (§15.1), bien avant qu'une cellule
      // existe. Mesuré : un Spark « pending » porte déjà la sienne.
      if (!decrit.incus_name || !decrit.ipv4_address) {
        return { status: 409, body: {
          error: 'spark_not_reachable',
          message: `Le Spark « ${spark} » n'a pas encore de cellule : il est `
                   + 'déclaré, ses ressources sont réservées, mais rien ne tourne '
                   + 'encore. Créez-le avant d’y ouvrir un terminal.' } };
      }
      // §37.3 : le chemin de DÉPANNAGE se contrôle ICI, pas à l'écran. C'est un
      // contrôle d'accès (CLAUDE.md §10) : masquer un bouton n'aurait été
      // qu'une aide d'interface, et la requête reste formable à la main.
      // §37.4.7 : le troisième chemin. Il est demandé par le NOM du conteneur —
      // le champ `path` reste celui du §37.3, et un `path: "container"` sans
      // conteneur ne voudrait rien dire.
      const conteneur = String(corps?.container ?? '').trim();
      if (conteneur) {
        // On SONDE avant d'ouvrir. La console ne sait pas ce que le locataire a
        // mis dans son image, et ouvrir sur un shell absent laisserait une
        // fenêtre noire dont il faut deviner pourquoi elle est vide.
        const sonde = sonderShellInjecte
          ? await sonderShellInjecte({ spark: decrit, nom: conteneur })
          : await sonderShell({ tunnel, spark: decrit, nom: conteneur,
                                doublon: epreuve.commande('SPARK_DOCKER_COMMAND') });
        if (sonde.state !== SHELL_TROUVE) {
          // 409 : l'état du conteneur empêche d'entrer. Ce n'est ni un refus
          // d'autorisation (423) ni une absence (404) — le conteneur peut fort
          // bien exister et n'avoir simplement pas de shell.
          return { status: 409, body: { error: 'container_shell_unavailable',
                                        reason: sonde.state, ...sonde } };
        }
        const session = terminaux.preparer({
          tunnel, spark: decrit, chemin: CHEMIN_CONTENEUR,
          conteneur, shell: sonde.shell });
        await declarerGeste(tunnel, {
          action: 'spark.container_terminal_open', spark: decrit.name,
          sparkId: decrit.id,
          container: conteneur, resultat: 'ok' });
        session.demarrer();
        return { status: 201, body: session.describe() };
      }

      const chemin = corps?.path === CHEMIN_DEPANNAGE ? CHEMIN_DEPANNAGE : CHEMIN_SSH;
      let motifDepannage = null;
      if (chemin === CHEMIN_DEPANNAGE) {
        // Le sondage n'est fait QUE si l'état ne suffit pas : un Spark en
        // erreur ouvre le chemin sans qu'on ait à attendre cinq secondes de
        // plus pour l'apprendre.
        const sondage = decrit.state === 'error'
          ? null
          : await sonder({ tunnel, spark: decrit });
        const verdict = depannageOuvert(decrit, sondage);
        if (!verdict.ouvert) {
          return { status: 409, body: {
            error: 'rescue_refused', reason: verdict.motif,
            message: verdict.explication } };
        }
        motifDepannage = verdict.motif;
      }
      // §37.4.9 : la porte est un CHOIX de l'appelant, borné à deux noms.
      // `compteValide` retombe sur root plutôt que de refuser : une valeur
      // inconnue ne doit pas empêcher d'ouvrir un terminal administratif.
      const compte = compteValide(corps?.account);
      const session = terminaux.preparer({
        tunnel, spark: decrit, chemin, motifDepannage, compte });
      // §37.4.5 : on DÉCLARE l'ouverture. Si `sparkd` est injoignable, la
      // session s'ouvre quand même — refuser un terminal parce que le journal
      // est indisponible transformerait une panne de traçabilité en panne
      // d'exploitation, au moment précis où l'on cherche à réparer.
      //
      // §37.3 : le dépannage porte une action DISTINCTE, sans quoi un relevé du
      // journal ne pourrait pas dire combien de fois cette voie a servi.
      await declarerAudit(tunnel,
        chemin === CHEMIN_DEPANNAGE ? 'spark.rescue_exec' : 'spark.terminal_open',
        { spark: decrit.name, sparkId: decrit.id,
          path: chemin,
          // §37.4.9 : le compte ne voyage QUE sur le chemin SSH. Le dépannage
          // passe par `incus exec` et son message nomme déjà l'exécution en
          // root ; l'y répéter en charge n'apprendrait rien.
          account: chemin === CHEMIN_SSH ? session.compte : undefined,
          reason: motifDepannage ?? undefined });
      session.demarrer();
      return { status: 201, body: session.describe() };
    },

    /** Les octets saisis. Ils traversent ; rien ne les retient (§37.5). */
    'POST /api/terminal/entree': async (corps, url) => {
      try {
        terminaux.get(String(url?.searchParams.get('id') ?? '')).ecrire(String(corps?.data ?? ''));
        return { status: 204, body: null };
      } catch (erreur) {
        if (!(erreur instanceof TerminalError)) throw erreur;
        return { status: 409, body: { error: 'session_closed', message: erreur.message } };
      }
    },

    /** Le vrai redimensionnement du pseudo-terminal (§37.4.3). */
    'POST /api/terminal/taille': async (corps, url) => {
      try {
        terminaux.get(String(url?.searchParams.get('id') ?? ''))
          .redimensionner(Number(corps?.rows), Number(corps?.cols));
        return { status: 204, body: null };
      } catch (erreur) {
        if (!(erreur instanceof TerminalError)) throw erreur;
        return { status: 409, body: { error: 'resize_refused', message: erreur.message } };
      }
    },

    /** Les seules métadonnées des sessions VIVANTES, jamais leurs octets. */
    'GET /api/terminal/sessions': async () => ({
      status: 200, body: { sessions: terminaux.list() },
    }),

    /** Ferme, et TUE le distant (§37.4). */
    'DELETE /api/terminal': async (_corps, url) => {
      const id = String(url?.searchParams.get('id') ?? '');
      const session = terminaux.fermer(id);
      if (!session) {
        return { status: 404, body: { error: 'unknown_session', message: `Aucune session « ${id} ».` } };
      }
      await session.attendreFermeture();
      return { status: 200, body: session.describe() };
    },

    'DELETE /api/tunnels': async (corps) => {
      const nom = String(corps?.name ?? '');
      // Une session que son hôte console ne peut plus rattacher à sa Forge n'est
      // plus une session pilotable. On la tue au même moment que le tunnel et
      // le registre l'oublie : aucun shell ne reste orphelin sous une ligne qui
      // prétendrait encore être ouverte (§37.4.2, SPK-70).
      const fermees = terminaux.fermerPourForge(nom);
      // La fermeture durable se déclare SUR ce tunnel. Le couper avant
      // `attendreFermeture()` tuait bien le shell, mais perdait précisément
      // l'entrée `spark.terminal_close` lors d'une déconnexion réelle.
      await Promise.all(fermees.map((session) => session.attendreFermeture()));
      tunnels.close(nom);
      return { status: 200, body: { closed: nom, sessionsClosed: fermees.length } };
    },
  };

  const server = createServer(async (requete, reponse) => {
    try {
      // SPK-118 · §63.2 : AVANT toute route — y compris le relais, le flux et
      // les fichiers servis. Sous DNS rebinding, une lecture est une fuite.
      const refusGarde = examinerRequete({ method: requete.method,
        headers: requete.headers, port: requete.socket.localPort });
      if (refusGarde) {
        return repondre(reponse, refusGarde.status,
                        { error: refusGarde.error, message: refusGarde.message });
      }
      const url = new URL(requete.url, 'http://127.0.0.1');
      const cle = `${requete.method} ${url.pathname}`;

      if (routes[cle]) {
        const corps = await lireCorps(requete);
        // Une route qui rend `null` a DÉJÀ répondu : c'est le cas d'un corps
        // binaire — une illustration du manuel — que `repondre` sérialiserait
        // en JSON.
        const rendu = await routes[cle](corps, url, reponse);
        if (rendu === null) return;
        return repondre(reponse, rendu.status, rendu.body);
      }

      // SPK-43 · §37.4.1 : le flux de sortie tient la connexion ouverte. Il ne
      // peut donc pas passer par `repondre`, qui termine la réponse.
      if (requete.method === 'GET' && url.pathname === '/api/terminal/flux') {
        return servirFlux(url, reponse, terminaux);
      }

      // Tout le reste est relayé au sparkd du serveur choisi.
      if (url.pathname.startsWith('/api/v1/')) {
        return await relayer(url, requete, reponse, tunnels, fetchFn,
                             { signer: signerInjecte
                               ?? ((intention, tunnel) =>
                                     signerIntention(intention, tunnel, epreuve)) });
      }

      // Fichiers de la console. Servis uniquement depuis ce dossier : un
      // chemin remontant serait une lecture arbitraire du disque.
      return await servirStatique(url.pathname, reponse);
    } catch (erreur) {
      // SPK-212 · §81.4 : un Spark sans identifiant valide ne reçoit aucune
      // connexion SSH ; le refus est nommé, pas une panne de la console.
      const status = erreur instanceof InventoryError ? 422 : erreur instanceof TunnelError ? 502
        : erreur instanceof CibleSshError ? 409 : 500;
      repondre(reponse, status, { error: erreur.constructor.name, message: erreur.message });
    }
  });

  // §37.4.2 : aucun shell ne survit à l'hôte console.
  server.on('close', () => {
    // L'hôte s'arrête avec ses tunnels : une tentative de journalisation à ce
    // moment ne peut plus être fiable et ne doit pas retarder la fin du
    // processus. Toutes les fermetures pendant que l'hôte sert encore passent
    // déjà par l'observateur central ci-dessus.
    terminaux.notifierFermeture(null);
    terminaux.fermerToutes();
    installationsForge.closeAll();
    tunnels.closeAll();
  });

  /**
   * Rend le port et ferme ce que la console porte, avant sa relance.
   *
   * @spec docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.1, §37.4.2 (aucun shell ne
   *       survit à l'hôte console)
   *
   * Les sessions se ferment D'ABORD, pendant que l'hôte sert encore : chaque
   * flux reçoit alors son événement `fin` et se termine proprement, et la
   * fermeture est journalisée comme n'importe quelle autre. Couper les sockets
   * au milieu d'un flux laissait le navigateur sur
   * `ERR_INCOMPLETE_CHUNKED_ENCODING` — MESURÉ par le parcours du 2026-09-24.
   *
   * Seules les connexions inactives sont ensuite coupées ; une requête en
   * cours finit. La garde de cinq secondes coupe ce qui reste : le lanceur ne
   * démarre le suivant qu'une fois celui-ci sorti.
   */
  function fermerPourRelance() {
    terminaux.fermerToutes();
    return new Promise((fini) => {
      const garde = setTimeout(() => { server.closeAllConnections?.(); fini(); }, 5000);
      garde.unref?.();
      server.close(() => { clearTimeout(garde); fini(); });
      server.closeIdleConnections?.();
    });
  }

  return { server, tunnels, terminals: terminaux, forgeUpdates: misesAJour,
           forgeInstallations: installationsForge };
}

/**
 * Signe l'intention d'un geste avec la clé du serveur visé (SPK-40, §36.10.8).
 *
 * `signingKey` désigne une clé PUBLIQUE dans l'inventaire (§22.4) : avec un
 * agent, `ssh-keygen` lui délègue la signature et ne lit jamais le secret.
 * Absente, ce serveur n'est simplement pas signé — un état normal, pas une panne.
 */
function signerIntention(intention, tunnel, epreuve) {
  return signatureService.signer(intention, {
    signingKey: tunnel?.server?.signingKey ?? null,
    // §36.10.8 : le doublon remplace la COMMANDE, pas le mécanisme — la pile de
    // développement n'a pas d'agent, et sans lui aucun parcours ne pourrait
    // éprouver ce que le produit possède.
    //
    // SPK-100 · §53.3 : cette fonction vit au scope MODULE, donc l'interrupteur
    // lui est PASSÉ. Le relire ici depuis `process.env` rouvrirait la porte que
    // l'unité ferme, à l'endroit le plus sensible du produit — la signature.
    doublon: epreuve?.commande('SPARK_SIGN_COMMAND') ?? null,
  });
}

/**
 * Relaie une requête vers `sparkd`, à travers le tunnel du serveur nommé.
 *
 * @spec docs/BACKLOG.md#SPK-16, docs/BACKLOG.md#SPK-23 · docs/DAT.md §22.3 (une
 *       panne se signale, avec son motif et jamais par un 502 anonyme)
 *
 * Le refus d'un tunnel rompu remonte tel quel : la console doit voir la panne,
 * pas un `502` anonyme (docs/DAT.md §22.3). Les DEUX façons d'échouer le
 * disent : le tunnel refusé AVANT la requête (`tunnel_unavailable`) et la
 * requête qui n'aboutit pas à travers lui (`forge_unreachable`). Toutes deux
 * portent l'état du tunnel, faute de quoi la console n'a plus aucun moyen de
 * savoir de quoi la panne parle.
 */
async function relayer(url, requete, reponse, tunnels, fetchFn,
                       { signer: signerFn = signerIntention, avertir } = {}) {
  const nom = url.searchParams.get('server');
  if (!nom) {
    return repondre(reponse, 400, {
      error: 'missing_server',
      message: "Préciser le serveur visé : ?server=<nom>.",
    });
  }

  let tunnel;
  try {
    tunnel = tunnels.require(nom);
  } catch (erreur) {
    const etat = tunnels.get(nom)?.describe() ?? null;
    return repondre(reponse, 502, {
      error: 'tunnel_unavailable',
      message: erreur.message,
      tunnel: etat,
      // La console ne doit JAMAIS présenter des données antérieures comme
      // actuelles : une valeur périmée prise pour vraie fait décider sur un
      // état qui n'existe plus (docs/DAT.md §22.3).
      stale_data_warning: 'Ne pas afficher de données antérieures comme actuelles.',
    });
  }

  const cible = new URL(url.pathname.replace('/api', ''), `http://127.0.0.1:${tunnel.localPort}`);
  for (const [cle, valeur] of url.searchParams) if (cle !== 'server') cible.searchParams.set(cle, valeur);

  const corps = await lireCorpsBrut(requete);

  // SPK-40 · §36.10.8 : l'hôte console SIGNE l'intention, par l'agent du
  // responsable. Ne pas pouvoir signer n'empêche JAMAIS le geste — refuser
  // d'agir faute de signature ferait de ce mécanisme un contrôle d'accès, et un
  // exploitant dont l'agent vient de se vider ne doit pas découvrir que son
  // produit s'est verrouillé. L'échec est DIT, jamais tu.
  //
  // Une lecture n'est pas signée : le §36.7 ne les journalise pas, et signer ce
  // qui ne laisse pas de trace ne prouverait rien.
  let signature = {};
  let motif = null;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(requete.method)) {
    const vu = await signerFn({
      method: requete.method,
      path: cible.pathname,
      actor: tunnel.actorHeader,
      body: corps ? JSON.parse(corps || 'null') : null,
      action: null,
      ts: new Date().toISOString(),
    }, tunnel);
    signature = signatureService.entetes(vu);
    motif = vu?.motif ?? null;
    if (motif && avertir) avertir(nom, motif);
  }

  const envoi = {
    method: requete.method,
    headers: {
      'content-type': requete.headers['content-type'] ?? 'application/json',
      ...signature,
      // SPK-37 · docs/DAT.md §21.6.2 : l'hôte console DÉCLARE qui agit. Le
      // navigateur ne pose pas cet en-tête et ne pourrait pas : il ne sait rien
      // du tunnel ni de la clé qui l'a ouvert. C'est ici qu'on le sait.
      //
      // Un en-tête arrivant du navigateur serait ÉCRASÉ, et c'est voulu :
      // laisser une page choisir son identité au journal la rendrait
      // triviale à falsifier depuis le poste lui-même.
      'x-spark-actor': tunnel.actorHeader,
    },
    body: ['GET', 'HEAD'].includes(requete.method) ? undefined : corps,
  };

  let amont;
  try {
    amont = await fetchFn(cible.toString(), envoi);
  } catch (erreur) {
    // §22.3 : une requête qui n'aboutit PAS à travers le tunnel est le cas même
    // du tunnel FIGÉ ou coupé sous la requête — celui que ce module nomme dès
    // sa première ligne. Elle tombait jusqu'ici dans le filet générique du
    // serveur, qui rend un 500 anonyme : ni le motif, ni le tunnel dont il
    // s'agit. La console n'avait alors plus rien à dire de la panne, et l'écran
    // des pools l'attribuait au transport SSH sans rien en savoir.
    //
    // On RESONDE avant de répondre : l'état rendu doit être constaté à
    // l'instant, pas recopié de la dernière fois qu'on a regardé (§22.2).
    await tunnel.probe?.().catch(() => null);
    return repondre(reponse, 502, {
      error: 'forge_unreachable',
      message: `La Forge n'a pas répondu à travers le tunnel : ${erreur.message}`,
      tunnel: tunnel.describe?.() ?? null,
      stale_data_warning: 'Ne pas afficher de données antérieures comme actuelles.',
    });
  }
  const texte = await amont.text();
  reponse.writeHead(amont.status, {
    'content-type': 'application/json; charset=utf-8',
    // SPK-40 · §36.10.9 : l'échec de signature REMONTE au navigateur, sous forme
    // d'un jeton stable et non d'une phrase — un en-tête HTTP ne transporte pas
    // d'accent, et le §14.7 interdit de toute façon le jeton brut à l'écran : la
    // phrase vit dans le vocabulaire de la console.
    //
    // Le CORPS n'est pas touché : le relais rend ce que la Forge a rendu, et y
    // glisser un champ ferait mentir le contrat d'API sur ce que `sparkd`
    // répond.
    ...(motif ? { 'x-spark-signature-motif': motif } : {}),
  });
  reponse.end(texte);
}

/**
 * Sert la sortie d'une session en flux d'évènements (§37.4.1).
 *
 * La fermeture du DERNIER flux TUE la session (§37.4.2) : c'est ce qui fait
 * qu'un onglet fermé ne laisse pas un shell root derrière lui, sans tuer une
 * session que le registre vient aussi d'ouvrir dans une autre vue.
 */
function servirFlux(url, reponse, terminaux) {
  const id = String(url.searchParams.get('id') ?? '');
  let session;
  try {
    session = terminaux.get(id);
  } catch (erreur) {
    reponse.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    return reponse.end(JSON.stringify({ error: 'unknown_session', message: erreur.message }));
  }
  reponse.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    // Un intermédiaire qui met en tampon retiendrait la sortie du terminal
    // jusqu'à ce qu'il en ait « assez » : sur un shell, cela veut dire jamais.
    'x-accel-buffering': 'no',
  });
  // Node n'ÉMET PAS les en-têtes tant que rien n'est écrit. Sans cette poussée,
  // l'ouverture du flux ne se termine jamais côté client — mesuré : le premier
  // `fetch` restait pendu, et un `EventSource` de navigateur ferait de même.
  reponse.flushHeaders?.();
  // Un commentaire d'amorce : il ne porte aucun évènement, il prouve seulement
  // que le flux est ouvert.
  reponse.write(': ouvert\n\n');

  // MESURÉ le 2026-08-20 : un distant qui meurt AVANT que le flux soit branché
  // diffuse sa fin à zéro abonné, et `fermer()` vide ensuite la liste. L'écran
  // restait alors sur « session ouverte » indéfiniment, pour une session déjà
  // morte. Ce n'est pas un cas de laboratoire : c'est exactement ce que produit
  // un `sshd` muet, où `ssh` sort en quelques millisecondes (§37.2).
  //
  // La fin est donc REJOUÉE à l'abonnement quand elle a déjà eu lieu. Elle n'est
  // pas rediffusée à tous — seul ce flux la reçoit, et il se referme aussitôt.
  if (session.fermeA) {
    reponse.write(`event: fin\ndata: ${JSON.stringify(session.motif)}\n\n`);
    terminaux.oublier(id);
    return reponse.end();
  }

  const desabonner = session.abonner((type, data) => {
    reponse.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    if (type === 'fin') {
      terminaux.oublier(id);
      reponse.end();
    }
  });
  // SPK-75 · §37.4.2 RÉVISÉ : un flux qui se ferme NE TUE PLUS la session. Le
  // changement de page, le rechargement et la fermeture de l'onglet rompent ce
  // flux ; la session leur survit et un second abonnement la retrouve. Ce qui
  // la tue est ailleurs : la fermeture explicite, l'inactivité, la mort du
  // shell distant, l'arrêt de la console.
  //
  // Ce que l'ancienne règle évitait — un shell root oublié — reste évité, mais
  // par le widget permanent du §37.4.8, qui le garde sous les yeux sur toutes
  // les routes, et par l'inactivité qui reste le filet.
  reponse.on('close', () => {
    desabonner();
  });
  return reponse;
}

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
// Racine du DÉPÔT, où vit le `.env` du poste (§38.1). Il n'est jamais servi :
// `servirStatique` ne sort pas de `RACINE`, qui est le dossier de la console.
const RACINE_DEPOT = join(RACINE, '..', '..');
// Le manuel est servi depuis sa SOURCE UNIQUE (§30). Le recopier dans la
// console en ferait une seconde version, qui divergerait.
const RACINE_MANUEL = join(RACINE_DEPOT, 'docs', 'manuel');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
                '.svg': 'image/svg+xml', '.json': 'application/json' };

// Ces trois fichiers sont les SEULS artefacts de dépendance que la console sert
// au navigateur. Une URL arbitraire ne peut jamais explorer `node_modules` : la
// table ferme la frontière et le lockfile fixe les versions (§37.4.1).
const DEPENDANCES_NAVIGATEUR = {
  '/vendor/xterm/xterm.mjs': join(RACINE, 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.mjs'),
  '/vendor/xterm/addon-fit.mjs': join(RACINE, 'node_modules', '@xterm', 'addon-fit', 'lib', 'addon-fit.mjs'),
  '/vendor/xterm/xterm.css': join(RACINE, 'node_modules', '@xterm', 'xterm', 'css', 'xterm.css'),
};

async function servirStatique(chemin, reponse) {
  const relatif = normalize(chemin === '/' ? '/index.html' : chemin).replace(/^(\.\.[/\\])+/, '');
  const fichier = DEPENDANCES_NAVIGATEUR[relatif] ?? join(RACINE, relatif);
  if (!fichier.startsWith(RACINE)) {
    return repondre(reponse, 403, { error: 'forbidden', message: 'Chemin refusé.' });
  }
  try {
    const contenu = await readFile(fichier);
    const extension = relatif.slice(relatif.lastIndexOf('.'));
    reponse.writeHead(200, { 'content-type': `${TYPES[extension] ?? 'application/octet-stream'}; charset=utf-8` });
    return reponse.end(contenu);
  } catch {
    return repondre(reponse, 404, { error: 'not_found', message: `Rien sur ${chemin}.` });
  }
}

function repondre(reponse, status, body) {
  reponse.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  reponse.end(JSON.stringify(body));
}

async function lireCorpsBrut(requete) {
  const morceaux = [];
  for await (const bloc of requete) morceaux.push(bloc);
  return morceaux.length ? Buffer.concat(morceaux) : undefined;
}

async function lireCorps(requete) {
  const brut = await lireCorpsBrut(requete);
  if (!brut?.length) return {};
  try {
    return JSON.parse(brut.toString('utf8'));
  } catch {
    throw new InventoryError('Corps de requête illisible : JSON attendu.');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // SPK-117 · §62.1 : le canal vers le lanceur, s'il y en a un. Il ne se
  // présente qu'une fois la console à l'écoute : relancer une console qui
  // n'écoute pas encore ne servirait personne.
  const relance = canalEnfant();
  const { server } = createConsoleHost({ relance });
  // Un lanceur mort ne laisse pas une console orpheline tenir le port.
  relance.surPerte(() => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Console Spark : http://127.0.0.1:${PORT}`);
    console.log("Aucun port n'est ouvert vers l'extérieur.");
    relance.saluer();
  });
}
