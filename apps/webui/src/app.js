/**
 * Point d'entrée de la console dans le navigateur.
 *
 * @spec docs/BACKLOG.md#SPK-18, docs/BACKLOG.md#SPK-21, docs/BACKLOG.md#SPK-64,
 *       docs/BACKLOG.md#SPK-68,
 *       docs/BACKLOG.md#SPK-173 · docs/DAT.md §68.3 (la capacité de la Forge se lit
 *       avec la liste, pour sa ligne « Total »),
 *       docs/BACKLOG.md#SPK-69, docs/BACKLOG.md#SPK-70 · docs/DAT.md §37.4,
 *       §40.6 ·
 *       docs/DAT.md §26 (les trois panneaux d'administration, §26.2 le contrat
 *       d'interaction, §26.5 l'ordre refus-puis-acceptation) ·
 *       docs/BACKLOG.md#SPK-22 · docs/DAT.md §27 (l'écran des pools) ·
 *       docs/DAT.md §43.6 révisé (la Forge propose, le Spark choisit) ·
 *       docs/DESIGN_SYSTEM.md §5.1, §6.13, §6.22, §9.1, §9.7
 */

import { renderSparksView } from './components/sparks-view.js';
import { SANTE_VIDE, definitionDe as definitionSante, valeursDeSonde, presetPour as presetSante,
         PERSONNALISEE as PERSONNALISEE_SANTE, renderZoneApercu as renderZoneApercuSante,
         renderZoneTest as renderZoneTestSante } from './components/sante-view.js';
import { definitionDe as definitionDeProposee } from './components/sante-import.js';
import { SORTIE_VIDE, definitionDe as definitionSortie, ecritureComposable as sortieComposable,
         renderZoneApercu as renderZoneApercuSortie, enLigne as enLigneSortie } from './components/sortie-view.js';
import { renderSortieForge, SORTIE_FORGE_VIDE } from './components/forge-sortie.js';
import { definitionDe as definitionSortieProposee } from './components/sortie-import.js';
import { SLA_VIDE, valeursDe as valeursSla, corpsDe as corpsSla, presetPour, PERSONNALISEE,
         renderZoneApercu, engagementSla, detruit as detruitSla, horaireAutre, valeursHoraire } from './components/sla-view.js';
import { renderSparkDetail, AMORCAGE_VIDE, QUOTAS_VIDE, valeursDesQuotas,
  corpsDesQuotas } from './components/spark-detail.js';
import { IDENTITE_VIDE } from './components/spark-identity.js';
import { DEPOT_CLE_VIDE } from './components/spark-depot-cle.js';
import { DOSSIER_VIDE, rebondDuServeur } from './components/spark-dossier.js';
import { NOTES_VIDE } from './components/spark-notes.js';
import { PROPOSITIONS_VIDE, comprendre, enAttente as lignesEnAttente,
         entreesAppliquees, lignesAConserver, libelleAjout } from './components/spark-suggestions.js';
import { ENV_VIDE } from './components/spark-env.js';
import { CATALOGUE_VIDE as CATALOGUE_ENV_VIDE, renderForgeEnv } from './components/forge-env.js';
import { IMPORT_VIDE, analyser } from './components/env-import.js';
import { DOCKER_VIDE } from './components/spark-docker.js';
import {
  ENV_DOCKER_VIDE, RECREATION_ENV_VIDE, RECREATION_VIDE, aRecreer, enRetardPour, fichierDe,
  nommesParLaCase, preparer, recreerEnSerie,
} from './components/recreation.js';
import { FICHIERS_IMPORT, libelleImport } from './components/env-import.js';
import { TERMINAL_VIDE, CHAMP_TERMINAL, COMPTE_ADMIN, destinationPorteSession }
  from './components/spark-terminal.js';
import { INVENTAIRE_VIDE, renderSessionRegistry } from './components/session-registry.js';
import { renderSparkCreate, renderAvertissement, formatQuota, validateShape, DEFAUTS, imagePreselectionnee }
  from './components/spark-create.js';
import { ADMIN_VIDE, apercu, refusZones, renderEffet, renderRecetteApercu, zonePour,
         renderVerification, refusEcritureRecette, cleApercuRecette, apercuAJour,
         texteConsigne, renderExterne }
  from './components/spark-admin.js';
import { renderForgeView, UPDATE_VIDE, REBOOT_VIDE, ISOLATION_VIDE, RESEAUX_VIDE } from './components/forge-view.js';
import { INSTALLER_VIDE, observedValues, refusInvalidantLePlan } from './components/forge-installer.js';
import { renderCatalogue, renderOngletsForge, renderOnglets, CATALOGUE_VIDE,
         FACETTES_SPARK } from './components/forge-images.js';
import { DEPOT_VIDE, libelleEngagement, libelleIndication }
  from './components/forge-depot.js';
import { renderJournalForgePage, FILTRES_VIDES } from './components/forge-journal.js';
import { ALERTES_VIDE, renderAlertes, renderApercu, saisieAlertes, saisieSmtp } from './components/forge-alertes.js';
import { SAUVEGARDE_VIDE, renderSauvegarde, saisieConfig, saisiePlafond } from './components/forge-sauvegarde.js';
import { renderSparksSauvegardes, renderTravaux } from './components/forge-sauvegarde-gestion.js';
import {
  modaleRecuperation, signatureRecuperation, saisieRecuperation, modaleCleDeLecture, renderModaleRecuperation, renderClesDeLecture,
  corpsRecuperation, renderZoneApercu as renderZoneApercuRecuperation,
} from './components/forge-recuperation.js';
import { SAUVEGARDE_INSTANTANES_VIDE, delaiDeSuivi, nomDuDernierInstantane, ETAPES_SAUVEGARDE } from './components/instantane-sauvegarde.js';
import { PROPOSITIONS_FORGE_VIDE, renderPropositionsForge }
  from './components/forge-propositions.js';
import { ongletsSparks, renderProjetsGestion, PROJETS_UI_VIDE, ADRESSE_GESTION,
         adresseProjet, filtrerParProjet, projetsCoches, adresseApresChangementDeServeur }
  from './components/sparks-projets.js';
import { renderForgeDns, FORGE_DNS_VIDE, cleEntree, choisies }
  from './components/forge-dns.js';
import { renderManuel } from './components/manuel-view.js';
import { renderBuildConsole, RELANCE_VIDE, ATTENTE_MAX_MS, sessionsOuvertes }
  from './components/console-relance.js';
import { renderServeurs, CATALOGUE_SERVEURS_VIDE } from './components/servers-view.js';
import { brancherModale } from './components/modale.js';
import { renderSupervisionForge, SUPERVISION_VIDE }
  from './components/supervision.js';
import { renderMisesAJour, SYSTEME_VIDE } from './components/forge-systeme.js';
import { renderSecurite, SECURITE_VIDE } from './components/forge-securite.js';
import { SURVEILLANCE_VIDE, renderSlaForge, renderSanteForge, lectureTranche, trancheSousLePointeur }
  from './components/forge-surveillance.js';
import { tunnelContextOf, tunnelFailureMessage, signatureMotifOf, formatBytes }
  from './components/tokens.js';

const racine = document.getElementById('racine');
const etat = { status: 'loading', sparks: [], usage: {}, error: null, forgeListe: null,
               sort: { key: 'name', dir: 'asc' }, tunnel: null, server: null,
               route: 'liste', spark: null, detail: {}, confirming: null,
               // SPK-63 · §6.23 : ce qui a été frappé pour confirmer une
               // suppression. Vide tant qu'on n'a rien tapé.
               frappe: '',
               // SPK-40 · §36.10.9 : ce que le DERNIER geste relayé n'a pas pu
               // signer. `null` tant que rien n'a échoué — et il redevient
               // `null` dès qu'un geste repart signé.
               signature: null,
               // SPK-65 · §40.5 : l'hôte dit si CE processus Node a démarré
               // avant le code du poste. Cela ne dépend d'aucune Forge.
               consoleBuild: null,
               // SPK-117 · §62.4 : où en est le geste « Redémarrer la console ».
               relance: { ...RELANCE_VIDE },
               epreuve: null,
               // SPK-93 · §52.11 : les deux surfaces de supervision. Elles ont
               // chacune leur etat parce qu'elles ont chacune leur sujet — la
               // Forge d'un cote, un Spark de l'autre — et que la fenetre
               // choisie sur l'une ne decide pas de celle de l'autre.
               supervision: { ...SUPERVISION_VIDE },
               mesures: { ...SUPERVISION_VIDE },
               // SPK-171 · §70.5 : les mises à jour du système, relevées à la
               // demande et en lecture seule.
               systeme: { ...SYSTEME_VIDE },
               // SPK-199 · §79.7 : les analyses de sécurité, lues à l'ouverture et au
               // bouton ; suivies toutes les 5 s tant qu'une analyse tourne.
               securite: { ...SECURITE_VIDE },
               // SPK-188 · §76 : le SLA et la santé de TOUS les Sparks, lus à
               // l'ouverture et au bouton, jamais en tâche de fond (§76.4).
               surveillance: { sla: { ...SURVEILLANCE_VIDE }, sante: { ...SURVEILLANCE_VIDE } },
               // SPK-57 · §49 : la modale de redimensionnement. Fermée tant
               // qu'on ne l'a pas ouverte, et ses valeurs sont celles du Spark
               // AU MOMENT DE L'OUVERTURE — pas des champs vides qui feraient
               // saisir de mémoire ce qui est déjà à l'écran.
               quotas: { ...QUOTAS_VIDE, values: { ...QUOTAS_VIDE.values } },
               // SPK-183 · §74.10 : la modale du SLA a son propre état, comme les quotas — son
               // SUJET est la section, pas les panneaux d'administration (§6.27).
               sla: { ...SLA_VIDE, values: { ...SLA_VIDE.values } },
               // SPK-186 · §75.10 : la modale des sondes a elle aussi son état propre.
               sante: { ...SANTE_VIDE, values: { ...SANTE_VIDE.values } },
               // SPK-195 · §78.9 : la facette Sortie, sa modale et ses gestes.
               sortieSpark: { ...SORTIE_VIDE, values: { ...SORTIE_VIDE.values } },
               // SPK-196 · §78.16.4 : l'onglet « Sortie » de la Forge — le socle, sa modale, son retrait.
               sortieForge: { ...SORTIE_FORGE_VIDE, values: { ...SORTIE_FORGE_VIDE.values } },
               // SPK-58 · §43 : l'état de la facette Environnement.
               envUi: { ...ENV_VIDE, values: { ...ENV_VIDE.values } },
               // SPK-97 · §43.10 : la modale d'import, partagée par l'écran de
               // Forge et la facette d'un Spark. Une seule, parce qu'un seul des
               // deux écrans est affiché à la fois et qu'une seule modale
               // s'ouvre à la fois (§6.27) ; `open` porte la portée visée.
               envImport: { ...IMPORT_VIDE, lignes: [], refus: [], supplantees: [] },
               // SPK-211 · §43.7 bis.4 : qui lit quoi, pour l'onglet Environnement,
               // et la recréation qu'il porte.
               envDocker: { ...ENV_DOCKER_VIDE },
               recreationEnv: { ...RECREATION_ENV_VIDE },
               creation: { values: { ...DEFAUTS }, errors: {}, refusal: null,
                           pools: null, cores: null, submitting: false, images: [] },
               admin: { ...ADMIN_VIDE, values: { ...ADMIN_VIDE.values } },
               forge: { status: 'loading', host: null, cores: null,
                       sparkNames: {}, error: null, syncing: false,
                       // SPK-53 · §40.3 : quel code cette Forge exécute, et
                       // comment il se situe. `null` tant qu'on n'a pas comparé
                       // — « pas encore su » n'est ni « à jour », ni une panne.
                       build: null, updateUi: { ...UPDATE_VIDE },
                       // SPK-87 · §51 : le redémarrage. `releve` est `null` tant
                       // qu'on n'a pas demandé — il exécute des commandes SUR la
                       // Forge, et l'ouvrir ne doit pas y entrer.
                       rebootUi: { ...REBOOT_VIDE }, sparks: [],
                       // SPK-109 · §57.3 : l'isolation du parc, lue dans Incus.
                       // `undefined` tant qu'on n'a pas lu ; `null` si la
                       // lecture a échoué — « pas relevé » n'est pas « non isolé ».
                       isolation: undefined, isolationUi: { ...ISOLATION_VIDE },
                       // SPK-110 · §58.5 : le catalogue des réseaux privés et la
                       // modale de création.
                       reseaux: undefined,
                       reseauxUi: { ...RESEAUX_VIDE, values: { ...RESEAUX_VIDE.values } },
                       installer: { ...INSTALLER_VIDE,
                                    values: { ...INSTALLER_VIDE.values } } },
               facette: '',
               // SPK-116 · §61.4 : les projets de la Forge — ils forment la
               // rangée d'onglets de Sparks. `undefined` tant qu'on n'a pas lu,
               // `null` si la lecture a échoué. `projetCourant` : l'onglet d'un
               // projet ouvert, ou `null` sur Tous.
               projets: undefined, projetCourant: null,
               projetsUi: { ...PROJETS_UI_VIDE },
               // SPK-43 · §37.4 : la session de terminal. Les OCTETS n'y sont
               // pas — ils vont directement au DOM (§37.5).
               terminal: {
                 ...TERMINAL_VIDE,
                 // §11 : la préférence d'affichage est limitée à la SESSION.
                 lecteurEcran: (() => {
                   try {
                     return sessionStorage.getItem('spark.terminal.lecteur') === 'true';
                   } catch { return false; }
                 })(),
               },
               // SPK-70 : seulement les métadonnées que l'hôte décrit. Aucun
               // octet de terminal n'entre dans l'état de la SPA.
               // SPK-75 · SPK-DS-16 : l'inventaire flottant. `ouvert`,
               // `deplies` et `conteneurs` survivent au changement de page.
               sessions: { ...INVENTAIRE_VIDE },
               servers: [],
               catalogueServeurs: { status: 'loading', servers: [], tunnels: [],
                                    current: null, error: null,
                                    ui: { ...CATALOGUE_SERVEURS_VIDE,
                                          values: { ...CATALOGUE_SERVEURS_VIDE.values } } },
               journal: { status: 'loading', entries: [], error: null,
                          filtres: { ...FILTRES_VIDES },
                          chain: null, anchor: null, checking: false },
               // SPK-77 · §38.8 : ce qui pointe vers la Forge. Une section de la
               // Forge, parce qu'elle couvre TOUS les Sparks et les noms qui
               // n'appartiennent à aucun (§38.8.5).
               forgeDns: { ...FORGE_DNS_VIDE, selection: [] },
               // SPK-62 · §47.3.0 bis : l'onglet des canaux d'alerte.
               alertes: { ...ALERTES_VIDE },
               // SPK-161 · §67.10 : la destination de la sauvegarde externe.
               sauvegarde: { ...SAUVEGARDE_VIDE },
               // SPK-164 · §67.8 : la marque de sauvegarde externe des instantanés d'UN Spark.
               sauvegardeSpark: { ...SAUVEGARDE_INSTANTANES_VIDE },
               // SPK-164 : le message de sortie de la dernière destruction (`null` : aucun).
               sortie: null,
               catalogue: { status: 'loading', images: [], error: null,
                            ui: { ...CATALOGUE_VIDE, values: { ...CATALOGUE_VIDE.values } } },
               // SPK-92 · §33.6 : ce que le DÉPÔT publie, lu à l'ouverture de la
               // modale et jamais conservé. Un listing gardé d'une fois sur
               // l'autre se donnerait pour frais alors qu'il aurait vieilli — le
               // dépôt a gagné 24 produits en trois semaines.
               depot: { ...DEPOT_VIDE, cochees: [] },
               // SPK-64 · §43.6 : le catalogue de la Forge est une destination
               // propre. Il ne se mélange pas au catalogue d'images, qui a un
               // autre sujet et un autre contrat de saisie.
               catalogueEnv: { status: 'loading', entrees: [], error: null,
                               ui: { ...CATALOGUE_ENV_VIDE,
                                     values: { ...CATALOGUE_ENV_VIDE.values } } },
               // SPK-54 · §42 : l'amorçage. Vide tant qu'on n'a rien demandé —
               // le relevé exécute une commande dans la cellule du locataire.
               amorcage: { ...AMORCAGE_VIDE },
               // SPK-44 · §37.6 : ce qui tourne dans le Spark. Relevé tant que
               // l'onglet est ouvert, et ARRÊTÉ dès qu'il est quitté.
               docker: { ...DOCKER_VIDE },
               // SPK-74 · §17.5 : lue par `incus exec`, donc SEULEMENT quand
               // sa facette est ouverte.
               identite: { ...IDENTITE_VIDE },
               // SPK-178 · §71 : le dépôt GitHub du Spark. Jamais conservé d'un Spark
               // à l'autre : ce qui est affiché vient d'UN Spark (`spark`).
               depotCle: { ...DEPOT_CLE_VIDE },
               // SPK-85 · §44.9 : le dossier de déploiement. Il ne coûte qu'une
               // lecture du registre — la route n'entre PAS dans la cellule —,
               // et il est demandé avec le détail pour que la copie parte du
               // même geste que le clic (§44.9.5).
               dossier: { ...DOSSIER_VIDE },
               // SPK-104 · §54.10 : la facette Notes. Elle ne se charge que
               // lorsqu'on l'ouvre — trois textes et une lecture de la cellule
               // n'ont rien à faire dans le chargement des huit autres facettes.
               notes: { ...NOTES_VIDE, brouillons: {}, items: [],
                        propositions: [], deplies: {} },
               // SPK-105 · §55.9 : les propositions venues de la cellule. Elles
               // s'ouvrent sur les facettes Environnement et Routes, qui les
               // chargent à leur ouverture — comme les notes, et pour la même
               // raison : elles coûtent une lecture de la cellule.
               propositions: { ...PROPOSITIONS_VIDE, items: [],
                               exclues: {}, secrets: {}, tls: {}, valeurs: {} } };

/**
 * L'indicateur de page courante SUIT la route.
 *
 * Il était écrit en dur sur « Sparks » : sur l'écran de la Forge, un lecteur
 * d'écran annonçait donc la mauvaise page courante (docs/DESIGN_SYSTEM.md §5.1,
 * §9.7). Un indicateur qui ment est pire qu'un indicateur absent.
 */
function marquerNavigation() {
  // Le premier degré reste « Sparks » quand on est dans une section de la Forge :
  // les onglets du second degré portent leur propre `aria-current` (§34.1).
  const courant = etat.route === 'serveurs' ? '#/serveurs'
    : etat.route === 'manuel' ? '#/manuel'
    : ['forge', 'images', 'environnement', 'journal', 'forgedns',
       'supervision', 'misesajour', 'securite', 'sortieforge', 'alertes', 'sauvegarde', 'propositions', 'forgesla',
       'forgesante'].includes(etat.route)
      ? '#/forge' : '#/sparks';
  for (const lien of racine.querySelectorAll('nav a')) {
    if (lien.getAttribute('href') === courant) lien.setAttribute('aria-current', 'page');
    else lien.removeAttribute('aria-current');
  }
}

/** État de l'écran du manuel (SPK-56). */
const manuel = { status: 'loading', chapters: [], current: null, markdown: '', error: null };

/**
 * L'identité DÉCLARÉE d'un élément, pour le retrouver après une repeinture.
 *
 * @spec docs/DESIGN_SYSTEM.md §14.3 (le focus ne se perd pas quand le contrôle
 *       est reconstruit), §9.1 (toute fonction est utilisable sans souris)
 *
 * Jamais sa position : une liste change entre deux relevés, et un index
 * désignerait un autre contrôle — donc ferait agir sur autre chose que ce que
 * l'on croit tenir. Un élément sans identité déclarée n'en a pas, et on ne
 * restaure alors rien plutôt que de poser le focus au hasard.
 */
function identiteFocus(element) {
  if (!element || element === document.body) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const attributs = Object.entries(element.dataset ?? {})
    .map(([cle, valeur]) =>
      `[data-${cle.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(valeur)}"]`)
    .join('');
  if (attributs) return attributs;
  const lien = element.getAttribute?.('href');
  if (!lien) return null;
  // MESURÉ le 2026-09-18, dans la campagne : l'onglet « Pools » et la
  // destination « Forge » de la barre latérale portent le MÊME href, `#/forge`.
  // Restaurer par `a[href]` seul rendait le focus au premier des deux — la
  // barre latérale —, et une tabulation vers les onglets repartait en arrière
  // à chaque repeinture (§14.3). L'identité porte donc la zone.
  const zone = element.closest?.('.onglets, .laterale, .onglets-forge');
  const prefixe = zone ? `${zone.tagName.toLowerCase()}.${CSS.escape(zone.classList[0])} ` : '';
  return `${prefixe}a[href="${CSS.escape(lien)}"]`;
}

/**
 * La POSITION du curseur dans le contrôle qui avait le focus.
 *
 * MESURÉ le 2026-09-14, au clavier, sur la recherche d'environnement (SPK-103) :
 * la repeinture reconstruit le champ, `focus()` le rend bien focusable — mais le
 * curseur repart à l'offset 0, et frapper « DATABASE » écrivait « ESABATAD ».
 *
 * Le `DESIGN_SYSTEM.md` §14.3 ne demande pas seulement de RENDRE le focus : il
 * demande qu'un contrôle reconstruit se comporte comme s'il n'avait pas bougé.
 * Un champ qui garde le focus et perd son curseur n'est pas moins cassé.
 *
 * Le défaut vivait déjà dans la recherche du dépôt d'images (SPK-92), qu'aucune
 * preuve ne frappait touche à touche — `fill()` pose la valeur d'un coup et ne
 * l'aurait jamais montré.
 */
function positionCurseur(element) {
  try {
    if (typeof element?.selectionStart !== 'number') return null;
    return { debut: element.selectionStart, fin: element.selectionEnd,
             direction: element.selectionDirection ?? 'none' };
  } catch {
    // `selectionStart` n'est pas adressable sur tous les types de champ, et le
    // lire LÈVE sur certains. Un champ sans curseur se contente de son focus.
    return null;
  }
}

function restaurerCurseur(element, curseur) {
  // SPK-214 · §14.3 : un champ NUMÉRIQUE n'expose pas son curseur, et le focus
  // rendu le pose au début — « 30 », une repeinture, puis « 00 » donnaient
  // « 0030 ». Mesuré en E2E. Faute de position lisible, le curseur revient en
  // FIN de valeur, là où l'on frappe un nombre : réaffecter la même valeur l'y
  // place, sans émettre d'événement ni rien changer à ce qui sera envoyé.
  if (element?.type === 'number') {
    const valeur = element.value;
    element.value = '';
    element.value = valeur;
    return;
  }
  if (!element || !curseur) return;
  try {
    element.setSelectionRange(curseur.debut, curseur.fin, curseur.direction);
  } catch { /* idem : pas de curseur adressable, le focus suffit. */ }
}

/**
 * Amène l'onglet courant dans la rangée visible, À L'ARRIVÉE sur une adresse.
 *
 * @spec docs/BACKLOG.md#SPK-116 · docs/DESIGN_SYSTEM.md §5.1 (la destination
 *       courante reste identifiable), §8.1 (une navigation longue défile) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-33
 *
 * Une rangée par projet dépasse vite la largeur : sans cela, *Projets* ou le
 * projet ouvert par un lien restait hors champ — vu en capture à 390 px le
 * 2026-09-23. Seulement quand l'adresse CHANGE, et seulement à l'horizontale :
 * les repeintures spontanées ne doivent ni ramener la page en haut, ni reprendre
 * la rangée que l'exploitant fait défiler.
 */
let adresseMontree = null;
function montrerOngletCourant() {
  const courant = racine.querySelector('.onglets [aria-current="page"]');
  if (!courant) return;
  const rangee = courant.parentElement;
  // La rangée GRANDIT quand les projets arrivent : la même adresse se remontre
  // alors, puisque l'onglet courant a pu glisser hors champ.
  const cle = `${location.hash}|${rangee.children.length}`;
  if (cle === adresseMontree) return;
  adresseMontree = cle;
  const gauche = courant.getBoundingClientRect().left - rangee.getBoundingClientRect().left
    + rangee.scrollLeft;
  if (gauche < rangee.scrollLeft
      || gauche + courant.offsetWidth > rangee.scrollLeft + rangee.clientWidth) {
    rangee.scrollLeft = Math.max(0, gauche - (rangee.clientWidth - courant.offsetWidth) / 2);
  }
}

function peindre() {
  marquerNavigation();
  // MESURÉ le 2026-09-02, en éprouvant la navigation au clavier : une repeinture
  // remplace `.principal` en entier, et le focus qui s'y trouvait tombe sur
  // `<body>`. Or les repeintures ARRIVENT toutes seules — un relevé de la Forge
  // qui aboutit, une collecte qui rend la main. Un exploitant au clavier était
  // donc éjecté sans rien avoir fait, et sa tabulation repartait du début de la
  // page (DESIGN_SYSTEM.md §14.3).
  const avantPeinture = identiteFocus(document.activeElement);
  const curseurAvant = positionCurseur(document.activeElement);
  // SPK-214 · §14.3 : le focus était-il DANS une modale ouverte ? La repeinture la
  // recrée, et sa branche d'ouverture pose le focus sur son premier contrôle.
  const avantDansModale = Boolean(document.activeElement?.closest?.('dialog.modale[open]'));
  racine.querySelector('.principal').innerHTML =
    etat.route === 'manuel'
      ? renderManuel(manuel)
      : etat.route === 'creation' && etat.status === 'loading'
      ? '<div class="carte bloc" aria-busy="true"><p class="sr-only" role="status">Chargement…</p></div>'
      : etat.route === 'images'
      ? renderOngletsForge('#/forge/images')
        + renderCatalogue({ ...etat.catalogue, depot: etat.depot })
      : etat.route === 'environnement'
      ? renderForgeEnv(etat.catalogueEnv, etat.envImport)
      : etat.route === 'journal'
      ? renderJournalForgePage(etat.journal)
      : etat.route === 'forgedns'
      ? renderOngletsForge('#/forge/dns') + renderForgeDns(etat.forgeDns)
      : etat.route === 'alertes'
      ? renderOngletsForge('#/forge/alertes') + renderAlertes(etat.alertes)
      : etat.route === 'sauvegarde'
      ? renderOngletsForge('#/forge/sauvegarde') + fenetreSauvegarde()
      : etat.route === 'propositions'
      ? renderOngletsForge('#/forge/propositions')
        + renderPropositionsForge(etat.propositionsForge)
      : etat.route === 'supervision'
      ? renderOngletsForge('#/forge/supervision')
        + renderSupervisionForge(etat.supervision)
      : etat.route === 'misesajour'
      ? renderOngletsForge('#/forge/mises-a-jour') + renderMisesAJour(etat.systeme)
      : etat.route === 'securite'
      ? renderOngletsForge('#/forge/securite') + renderSecurite(etat.securite)
      : etat.route === 'sortieforge'
      ? renderOngletsForge('#/forge/sortie') + renderSortieForge(etat.sortieForge)
      : etat.route === 'forgesla'
      ? renderOngletsForge('#/forge/sla') + renderSlaForge(etat.surveillance.sla)
      : etat.route === 'forgesante'
      ? renderOngletsForge('#/forge/sante') + renderSanteForge(etat.surveillance.sante)
      : etat.route === 'serveurs'
      ? renderServeurs(etat.catalogueServeurs)
      : etat.route === 'forge'
      ? renderOngletsForge('#/forge') + renderForgeView(etat.forge)
      : etat.route === 'creation'
      ? renderSparkCreate(etat.creation)
      : etat.route === 'detail'
      ? renderSparkDetail({ status: etat.status, spark: etat.spark, error: etat.error,
                            confirming: etat.confirming, frappe: etat.frappe,
                            admin: etat.admin, quotas: etat.quotas,
                            slaUi: etat.sla, fuseau: fuseauDuNavigateur(),
                            santeUi: etat.sante, santeStandard: etat.detail?.santeStandard ?? null,
                            egress: etat.detail?.egress ?? null, sortieUi: etat.sortieSpark,
                            envUi: etat.envUi, envImport: etat.envImport,
                            envDocker: etat.envDocker, recreationEnv: etat.recreationEnv,
                            facette: etat.facette, terminal: etat.terminal,
                            amorcage: etat.amorcage, docker: etat.docker,
                            identite: etat.identite, depotCle: etat.depotCle,
                            dossier: etat.dossier,
                            notes: etat.notes,
                            propositions: etat.propositions,
                            mesures: etat.mesures,
                            sauvegardeSpark: etat.sauvegardeSpark,
                            ...etat.detail })
      : etat.route === 'projets'
      ? renderOnglets(ongletsSparks(etat.projets), ADRESSE_GESTION, 'Sections des Sparks')
        + renderProjetsGestion(etat.projets, etat.projetsUi)
      // SPK-116 · §61.4 : Tous, un onglet par projet, puis Projets. L'onglet
      // d'un projet est la MÊME liste, restreinte (SPK-DS-33).
      : renderOnglets(ongletsSparks(etat.projets),
                      etat.projetCourant ? adresseProjet(etat.projetCourant) : '#/sparks',
                      'Sections des Sparks')
        + (() => {
          // Sans la liste des projets, on ne sait pas quels Sparks ce projet
          // range : le dire, plutôt que d'afficher une liste vide (§14.6).
          if (etat.projetCourant && etat.status === 'ready' && !Array.isArray(etat.projets)) {
            return renderSparksView({ ...etat, status: 'error',
              error: { message: 'Les projets n’ont pas pu être lus : la liste de ce projet ne peut pas être composée.' } });
          }
          const vue = filtrerParProjet(etat.sparks, etat.projets, etat.projetCourant);
          return renderSparksView({ ...etat, forge: etat.forgeListe, sparks: vue.sparks, projet: vue.projet,
                                    // Tant que les projets ne sont pas lus, on
                                    // ne peut pas dire qu'un projet n'existe pas.
                                    projetAbsent: vue.absent && Array.isArray(etat.projets) });
        })();
  brancher();
  montrerOngletCourant();
  peindreRegistreSessions();
  // On ne restaure QUE si personne d'autre n'a pris le focus : une modale qui
  // vient de s'ouvrir, une confirmation qui appelle son champ, ont posé le leur
  // et il ne faut pas le leur reprendre (§6.27, §6.22).
  if (avantPeinture && (!document.activeElement || document.activeElement === document.body)) {
    const rendu = racine.querySelector(avantPeinture);
    rendu?.focus();
    restaurerCurseur(rendu, curseurAvant);
  } else if (avantPeinture && avantDansModale) {
    // SPK-214 · §14.3 : une repeinture PENDANT la saisie dans une modale — un
    // classement, un aperçu, un relevé qui aboutit — n'est pas une ouverture. Le
    // focus revient au contrôle où l'on saisissait, pas au premier de la modale :
    // sans cela, la frappe du port partait dans le domaine. Mesuré en E2E.
    const rendu = racine.querySelector(avantPeinture);
    if (rendu?.closest('dialog.modale[open]') && rendu !== document.activeElement) {
      rendu.focus();
      restaurerCurseur(rendu, curseurAvant);
    }
  }
}

/**
 * Ce qu'une valeur de quota change à l'écran, SANS repeindre le formulaire.
 *
 * @spec docs/BACKLOG.md#SPK-59 · docs/DESIGN_SYSTEM.md §6.9 bis (le curseur
 *       porte sa valeur en clair et dans `aria-valuetext`), §14.3 (le focus ne
 *       se perd pas) · docs/DAT.md §25.1 (l'avertissement est un risque)
 *
 * Repeindre serait plus simple et serait faux : `innerHTML` reconstruit le
 * formulaire, ce qui arrache la poignée en cours de glissement et fait perdre le
 * focus au clavier. Seuls les deux éléments qui dépendent de la valeur sont
 * réécrits.
 */
function rafraichirQuota(formulaire, controle, nomQuota = controle.name) {
  if (controle.type === 'range') {
    const texte = formatQuota(nomQuota, controle.value);
    controle.setAttribute('aria-valuetext', texte);
    const vue = formulaire.querySelector(`[data-valeur-de="${controle.name}"]`);
    if (vue) vue.textContent = texte;
  }
  const zone = formulaire.querySelector('.zone-avertissement');
  if (zone) {
    zone.innerHTML = renderAvertissement(etat.creation.values, etat.creation.pools,
                                         etat.creation.refusal);
  }
}

/** §9.1 : toute fonction est utilisable sans souris. Le tri est un bouton. */
function brancher() {
  brancherProjets();
  // SPK-115 · §60.3 : relire les cellules, à la demande.
  racine.querySelector('[data-propositions-relire]')
    ?.addEventListener('click', () => chargerPropositionsForge({ depuisBouton: true }));
  for (const bouton of racine.querySelectorAll('[data-tri]')) {
    bouton.addEventListener('click', () => {
      const cle = bouton.dataset.tri;
      etat.sort = { key: cle, dir: etat.sort.key === cle && etat.sort.dir === 'asc' ? 'desc' : 'asc' };
      peindre();
      // §14.3 : le focus ne doit pas se perdre quand le contrôle est reconstruit.
      racine.querySelector(`[data-tri="${cle}"]`)?.focus();
    });
  }
  racine.querySelector('[data-action="reessayer"]')?.addEventListener('click', router);
  // SPK-171 · §70.5 : relire ne change rien sur la Forge — pas de confirmation.
  racine.querySelector('[data-action="relire-systeme"]')
    ?.addEventListener('click', () => chargerSysteme({ focus: true }));
  if (etat.route === 'misesajour') brancherMisesAJour();
  if (etat.route === 'securite') brancherSecurite();
  if (etat.route === 'sortieforge') brancherSortieForge();
  // SPK-188 · §76.4 : relire ne change rien sur la Forge — pas de confirmation.
  for (const bouton of racine.querySelectorAll('[data-surveillance-relire]')) {
    bouton.addEventListener('click', () => chargerSurveillance(bouton.dataset.surveillanceRelire, { focus: true }));
  }
  brancherChargeSemaine();
  brancherGraphiques();
  // §27.8 : le relevé ne détruit rien et n'a aucun paramètre — pas de confirmation.
  racine.querySelector('[data-action="relever"]')?.addEventListener('click', relever);
  racine.querySelector('[data-action="comparer-build"]')
    ?.addEventListener('click', () => comparerBuild());
  racine.querySelector('[data-action="demander-update"]')
    ?.addEventListener('click', () => demanderMiseAJour('update'));
  racine.querySelector('[data-action="demander-rollback"]')
    ?.addEventListener('click', () => demanderMiseAJour('rollback'));
  racine.querySelector('[data-action="annuler-update"]')
    ?.addEventListener('click', annulerMiseAJour);
  racine.querySelector('[data-action="confirmer-update"]')
    ?.addEventListener('click', () => executerMiseAJour('update'));
  racine.querySelector('[data-action="confirmer-rollback"]')
    ?.addEventListener('click', () => executerMiseAJour('rollback'));

  // SPK-87 · §51 : le redémarrage de la Forge.
  racine.querySelector('[data-redemarrage="relever"]')
    ?.addEventListener('click', () => releverRedemarrage());
  racine.querySelector('[data-redemarrage="demander"]')
    ?.addEventListener('click', () => {
      etat.forge.rebootUi.confirme = true;
      etat.forge.rebootUi.frappe = '';
      peindre();
      racine.querySelector('[data-redemarrage="frappe"]')?.focus();
    });
  racine.querySelector('[data-redemarrage="annuler"]')
    ?.addEventListener('click', () => {
      etat.forge.rebootUi.confirme = false;
      etat.forge.rebootUi.frappe = '';
      peindre();
      racine.querySelector('[data-redemarrage="demander"]')?.focus();
    });
  const frappeForge = racine.querySelector('[data-redemarrage="frappe"]');
  if (frappeForge) {
    frappeForge.addEventListener('input', (evenement) => {
      // §« Frapper le nom » : la comparaison est EXACTE — ni bordures ignorées,
      // ni insensibilité à la casse. On ne repeint que le bouton, sinon la
      // saisie perdrait le focus à chaque touche.
      etat.forge.rebootUi.frappe = evenement.target.value;
      const engager = racine.querySelector('[data-redemarrage="engager"]');
      if (engager) engager.disabled = evenement.target.value !== (etat.forge.host?.hostname ?? '');
    });
  }
  racine.querySelector('[data-redemarrage="engager"]')
    ?.addEventListener('click', () => engagerRedemarrage());
  // SPK-109 · §57.3 : isoler le parc — demander, annuler, engager.
  racine.querySelector('[data-isolation="demander"]')
    ?.addEventListener('click', () => {
      etat.forge.isolationUi.confirme = true;
      etat.forge.isolationUi.issue = null;
      peindre();
      racine.querySelector('[data-isolation="engager"]')?.focus();
    });
  racine.querySelector('[data-isolation="annuler"]')
    ?.addEventListener('click', () => {
      etat.forge.isolationUi.confirme = false;
      peindre();
      racine.querySelector('[data-isolation="demander"]')?.focus();
    });
  racine.querySelector('[data-isolation="engager"]')
    ?.addEventListener('click', () => isolerLeParc());
  // SPK-110 · §58.4 : créer un réseau privé (modale), en supprimer un (confirmé).
  const reseauxUi = etat.forge.reseauxUi;
  racine.querySelector('[data-ouvre-reseau]')?.addEventListener('click', () => {
    reseauxUi.open = true;
    reseauxUi.refusal = null;
    reseauxUi.confirming = null;
    peindre();
  });
  const formulaireReseau = racine.querySelector('[data-modale="reseau-creation"]');
  if (formulaireReseau) {
    for (const controle of formulaireReseau.querySelectorAll('input')) {
      controle.addEventListener('input', () => {
        reseauxUi.values[controle.name] = controle.value;
        // L'aide sous le nom montre le domaine que porteront les membres ; elle
        // suit la frappe SUR PLACE, sans repeindre (§14.3).
        const aide = racine.querySelector('#reseau-nom-aide .technique');
        if (aide && controle.name === 'name') aide.textContent = `<spark>.${controle.value || 'nom'}`;
      });
    }
    formulaireReseau.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      creerReseau();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-supprime-reseau]')) {
    bouton.addEventListener('click', () => {
      reseauxUi.confirming = bouton.dataset.supprimeReseau;
      reseauxUi.refusal = null;
      peindre();
      racine.querySelector('.confirmation .bouton--destructif')?.focus();
    });
  }
  racine.querySelector('[data-annule-reseau]')?.addEventListener('click', () => {
    reseauxUi.confirming = null;
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-confirme-suppression-reseau]')) {
    bouton.addEventListener('click', () => supprimerReseau(bouton.dataset.confirmeSuppressionReseau));
  }
  for (const bouton of racine.querySelectorAll('[data-action="diagnostiquer-forge"]')) {
    bouton.addEventListener('click', diagnostiquerForge);
  }
  const formulairePlanForge = racine.querySelector('#formulaire-plan-forge');
  if (formulairePlanForge) {
    for (const controle of formulairePlanForge.querySelectorAll('input')) {
      // SPK-176 · §70.6 : une case porte son état coché, pas sa valeur « on ».
      const lire = () => (controle.type === 'checkbox' ? controle.checked : controle.value);
      controle.addEventListener(controle.type === 'checkbox' ? 'change' : 'input', () => {
        etat.forge.installer.values[controle.name] = lire();
      });
    }
    formulairePlanForge.addEventListener('submit', planifierForge);
  }
  // SPK-62 · §47.3.0 bis : l'onglet des canaux. `novalidate` sur le formulaire
  // et la soumission gardée ici : le refus qui compte est celui du serveur, pas
  // celui du navigateur (§1.5 bis).
  const formulaireAlertes = racine.querySelector('#formulaire-alertes');
  if (formulaireAlertes) {
    // La saisie en cours est RETENUE dans l'état, sans repeindre : un chargement tardif d'un autre écran
    // (lent sur une vraie Forge, vu le 2026-11-18 sur spark-010) repeint la vue courante, et sans cela il
    // effaçait ce qu'on venait de taper. Les mots de passe, eux, ne sont jamais retenus.
    formulaireAlertes.addEventListener('input', () => {
      etat.alertes.saisie = saisieAlertes(new FormData(formulaireAlertes));
    });
    formulaireAlertes.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      enregistrerAlertes(formulaireAlertes);
    });
    // SPK-151 · SPK-DS-40 : l'aperçu du message, sans soumettre ni repeindre.
    formulaireAlertes.querySelector('[data-alertes-apercu]')
      ?.addEventListener('click', () => apercuAlertes(formulaireAlertes));
  }
  // SPK-62 · §47.3.2 : le formulaire du canal COURRIEL — le sien, avec son propre refus.
  const formulaireSmtp = racine.querySelector('#formulaire-smtp');
  if (formulaireSmtp) {
    formulaireSmtp.addEventListener('input', () => {
      etat.alertes.smtp = { ...etat.alertes.smtp, saisie: saisieSmtp(new FormData(formulaireSmtp)) };
    });
    formulaireSmtp.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      enregistrerAlertesSmtp(formulaireSmtp);
    });
  }
  const acceptationInstallation = racine.querySelector('[data-installation-accepted]');
  const confirmationInstallation = racine.querySelector('#confirmation-stockage-forge');
  const boutonInstallation = racine.querySelector('[data-action="executer-installation-forge"]');
  const ajusterEngagement = () => {
    etat.forge.installer.accepted = Boolean(acceptationInstallation?.checked);
    etat.forge.installer.confirmation = confirmationInstallation?.value ?? '';
    const plan = etat.forge.installer.plan;
    const attendu = plan?.storage?.kind === 'file'
      ? `CREER ${plan.storage.path} ${Number(plan.storage.sizeGib)}GiB`
      : plan?.storage?.kind === 'native' ? `EFFACER ${plan.storage.devices.join(' ')}` : '';
    if (boutonInstallation) boutonInstallation.disabled = !etat.forge.installer.accepted ||
      Boolean(attendu && etat.forge.installer.confirmation !== attendu);
  };
  acceptationInstallation?.addEventListener('change', ajusterEngagement);
  confirmationInstallation?.addEventListener('input', ajusterEngagement);
  boutonInstallation?.addEventListener('click', executerInstallationForge);
  racine.querySelector('[data-action="relever-images"]')?.addEventListener('click', releverImages);
  brancherCatalogue();
  brancherCatalogueEnv();
  // SPK-97 · §43.10 : une seule modale d'import, donc un seul branchement.
  brancherImportEnv();
  brancherJournal();
  brancherInventaireDns();
  brancherServeurs();

  const formulaire = racine.querySelector('#formulaire-spark');
  if (formulaire) {
    // Les valeurs vivent dans l'état : un refus ne doit rien effacer (§25.2).
    for (const controle of formulaire.querySelectorAll('input, select')) {
      controle.addEventListener('input', () => {
        const brut = controle.value;
        etat.creation.values[controle.name] =
          ['number', 'range'].includes(controle.type) ? Number(brut) : brut;
        if (controle.name === 'cpu_mode') { peindre(); return; }   // les champs suivent le mode
        // SPK-142 · SPK-DS-37 : le plafond SUIT la réservation tant qu'on ne l'a
        // pas réglé, et cesse de la suivre dès qu'on y touche.
        if (controle.name === 'burst_mbit') etat.creation.plafondRegle = true;
        const plafond = formulaire.querySelector('[name="burst_mbit"]');
        if (controle.name === 'network_mbit' && !etat.creation.plafondRegle && plafond) {
          plafond.value = brut;
          etat.creation.values.burst_mbit = Number(brut);
          rafraichirQuota(formulaire, plafond);
        }
        rafraichirQuota(formulaire, controle);
      });
    }
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      creer();
    });
  }

  racine.querySelector('.etat-vue .bouton--primaire')?.addEventListener('click', () => {
    location.hash = '#/creer';
  });

  for (const bouton of racine.querySelectorAll('[data-commande]')) {
    bouton.addEventListener('click', () => {
      const commande = bouton.dataset.commande;
      // Seule la suppression passe par une confirmation (docs/DAT.md §24.2).
      if (commande === 'delete') {
        etat.confirming = 'delete';
        // La frappe repart à VIDE : garder celle d'une confirmation annulée
        // rendrait la suivante engageable sans avoir rien lu (§6.23).
        etat.frappe = '';
        // SPK-164 · §67.8 : la confirmation DIT ce que la destruction perd — la sauvegarde externe de chaque instantané, lue du service.
        etat.sauvegardeSpark = { ...SAUVEGARDE_INSTANTANES_VIDE, statut: 'loading', spark: etat.spark?.name ?? null };
        peindre();
        // §6.22 : le focus entre dans la confirmation. Il va au CHAMP, pas au
        // bouton : celui-ci est désactivé tant que rien n'est frappé, et un
        // focus sur un contrôle inerte laisse croire qu'on est bloqué (§14.3).
        racine.querySelector('[data-frappe="delete"]')?.focus();
        if (etat.spark?.name) chargerSauvegardeSpark(etat.spark.name, { silencieux: true });
        return;
      }
      lancer(commande);
    });
  }
  // SPK-152 · SPK-DS-41 : « Redémarrer pour l'appliquer » est le geste
  // « Redémarrer » lui-même. Le focus va ensuite au titre de la section, que la
  // fiche relue repeint (§14.3) : le bouton n'y est plus quand le plafond tient.
  racine.querySelector('[data-plafond-redemarrer]')?.addEventListener('click', async () => {
    await lancer('restart');
    racine.querySelector('#titre-ressources')?.focus();
  });
  brancherPanneaux();
  brancherSla();
  brancherSante();
  brancherSortie();
  brancherSauvegarde();
  brancherSauvegardeSpark();
  brancherTerminal();
  brancherAmorcage();
  // §6.27 : le contrat de la modale est tenu à UN SEUL endroit — focus entrant,
  // focus retenu, Échap qui vaut annulation, focus rendu au déclencheur.
  brancherModale(racine, {
    onFermer: () => {
      etat.admin.open = null;
      etat.admin.refusal = null;
      // SPK-110 : la modale de création d'un réseau suit le MÊME contrat.
      etat.forge.reseauxUi.open = false;
      etat.forge.reseauxUi.refusal = null;
      etat.catalogue.ui.open = false;
      etat.catalogue.ui.refusal = null;
      // SPK-92 : la modale du dépôt suit le MÊME contrat. L'oublier ici la
      // laisserait ouverte après « Échap », et l'écran montrerait une surface
      // que l'exploitant croit avoir refermée.
      etat.depot.open = false;
      etat.depot.refusal = null;
      etat.catalogueEnv.ui.open = false;
      etat.catalogueEnv.ui.refusal = null;
      etat.catalogueServeurs.ui.open = false;
      etat.catalogueServeurs.ui.refusal = null;
      etat.catalogueServeurs.ui.probe = null;
      // SPK-57 : la modale des quotas suit le MÊME contrat. L'oublier ici la
      // laisserait ouverte après une fermeture par « Échap », et l'écran
      // afficherait une surface que l'utilisateur croit avoir refermée.
      etat.quotas.open = false;
      etat.quotas.refusal = null;
      // SPK-183 : la modale du SLA suit le MÊME contrat. L'oublier ici la laisserait ouverte après
      // « Échap » : la repeinte trouverait `open` encore posé et rappellerait `showModal()`.
      etat.sla.open = false;
      etat.sla.refusal = null;
      // SPK-195 : la modale des sorties suit le MÊME contrat (même motif que ci-dessus).
      etat.sortieSpark.open = false;
      etat.sortieSpark.refusal = null;
      // SPK-196 : celle du socle de la Forge aussi — sans quoi « Échap » la laisserait rouverte par la repeinte.
      etat.sortieForge.open = false;
      etat.sortieForge.refusal = null;
      // SPK-186 : la modale des sondes suit le MÊME contrat (même motif que ci-dessus).
      etat.sante.open = false;
      etat.sante.refusal = null;
      etat.sante.test = null;
      etat.sante.resultatStandard = null;
      // SPK-161 : la modale de la sauvegarde externe suit le MÊME contrat. Plusieurs commandes l'ouvrent : le
      // focus revient à CELLE qui l'a ouverte, retrouvée par son type (`brancherModale` ne sait chercher que
      // `[data-ouvre=<id>]`, et le premier venu ne serait pas le bon).
      const sauvegardeOuverte = etat.sauvegarde.modale?.type ?? null;
      // SPK-166 : fermer la modale d'une récupération n'arrête PAS la récupération (un fil de la Forge la déroule) ; la liste, elle, est relue — l'écran montre ce que
      // le service dit. La clé saisie n'est plus nulle part : la modale disparaît avec son état.
      const recuperationFermee = etat.sauvegarde.modale?.type === 'recuperer' ? etat.sauvegarde.modale : null;
      if (recuperationFermee) arreterSuiviRecuperation();
      etat.sauvegarde.modale = null;
      // SPK-58 : la facette Environnement suit le MÊME contrat, et l'oublier
      // ici RÉOUVRAIT la modale — MESURÉ par le parcours E2E du refus :
      // `close()` s'exécutait, puis la repeinte trouvait `open` encore vrai et
      // rappelait `showModal()`. « Échap » paraissait sans effet.
      etat.envUi.open = null;
      etat.envUi.refusal = null;
      // SPK-97 : même contrat, même motif — la repeinte trouverait `open` encore
      // posé et rappellerait `showModal()` sur la modale qu'on vient de fermer.
      etat.envImport.open = null;
      etat.envImport.refusal = null;
      // SPK-116 : les modales des projets suivent le MÊME contrat. Fermer vaut
      // annulation : les cases non enregistrées sont oubliées.
      const renomme = etat.projetsUi.open === 'projet-renommage' ? etat.projetsUi.cible : null;
      etat.projetsUi.open = null;
      etat.projetsUi.refusal = null;
      for (const cle of Object.keys(etat.admin.values)) {
        if (cle.startsWith('projet:')) delete etat.admin.values[cle];
      }
      peindre();
      // Le renommage a un déclencheur PAR projet : `brancherModale` ne peut pas
      // le retrouver par l'identifiant de la modale, on le rend ici (§6.27).
      if (renomme) racine.querySelector(`[data-renomme-projet="${CSS.escape(renomme)}"]`)?.focus();
      if (sauvegardeOuverte) {
        racine.querySelector(`[data-sauvegarde-ouvre="${sauvegardeOuverte}"]`)?.focus();
      }
      if (recuperationFermee) {
        // Le déclencheur est retrouvé par l'identité du Spark ; la porte du message de sortie n'est plus sur la page : le focus va au titre de la section (§14.3).
        const declencheur = racine.querySelector(`[data-gestion-recuperer="${CSS.escape(recuperationFermee.spark_id)}"]`)
          ?? racine.querySelector('#titre-sauvegarde-sparks');
        declencheur?.focus();
        // La récupération a pu GARDER une clé de lecture (la coche) : la section Clé la relit, avec l'inventaire — l'écran montre ce que le service dit.
        if (recuperationFermee.etape !== 'choix') { chargerInventaire(); chargerTravaux({ silencieux: true }); chargerCles(); }
      }
    },
  });
  // SPK-63 : la frappe n'appelle PAS `peindre()`. Le §6.9 bis a déjà enseigné la
  // leçon pour les curseurs — `innerHTML` reconstruit la surface, ce qui arrache
  // le contrôle en cours d'usage et fait perdre le focus au clavier. Seuls les
  // deux éléments qui dépendent de la valeur sont réécrits.
  const champFrappe = racine.querySelector('[data-frappe="delete"]');
  champFrappe?.addEventListener('input', () => {
    etat.frappe = champFrappe.value;
    const correspond = etat.frappe === (etat.spark?.name ?? '');
    const engagement = racine.querySelector('[data-confirme="delete"]');
    if (engagement) engagement.disabled = !correspond;
    const aide = racine.querySelector('#suppression-aide');
    // §9.7 : le changement est ANNONCÉ. Sans cela, qui n'a pas l'écran sous les
    // yeux ne sait pas que le bouton vient de s'activer.
    if (aide) {
      aide.textContent = correspond
        ? 'Le nom correspond.'
        : 'Le nom n’est pas encore celui du Spark : la suppression n’est pas engageable.';
    }
  });
  racine.querySelector('[data-confirme]')?.addEventListener('click', () => lancer('delete'));
  racine.querySelector('[data-annule]')?.addEventListener('click', () => {
    etat.confirming = null;
    etat.frappe = '';
    peindre();
    // §6.22 : l'annulation rend le focus au déclencheur.
    racine.querySelector('[data-commande="delete"]')?.focus();
  });
}

/**
 * Gestes des trois panneaux (docs/DAT.md §26).
 *
 * Le contrat d'interaction du §26.2 vaut pour les trois : le focus entre dans le
 * formulaire à l'ouverture, l'annulation le rend au déclencheur, et un refus du
 * serveur ne touche pas à la saisie.
 */
/* ----------------------------------------------------- registre des sessions */

let sessionAReprendre = null;
let minuterieSessions = null;

function peindreRegistreSessions() {
  // SPK-75 : le widget FLOTTE hors de `.principal`, donc `peindre()` ne
  // l'efface jamais. C'est ce qui lui permet de rester visible sur toutes les
  // routes, replié ou déplié, sans se refermer à chaque navigation.
  const hote = document.querySelector('.widget-inv');
  if (!hote) return;
  // MESURÉ le 2026-09-02, en éprouvant la navigation au clavier : ce bloc est
  // reconstruit toutes les trois secondes, et le focus qui s'y trouvait tombait
  // alors sur `<body>`. Un exploitant qui tabule dans le widget en était éjecté
  // sans rien avoir fait — et la tabulation repartait du début de la page
  // (DESIGN_SYSTEM.md §14.3 : le focus ne se perd pas quand le contrôle est
  // reconstruit).
  //
  // On retrouve l'élément par son IDENTITÉ déclarée, jamais par sa position :
  // la liste change entre deux relevés, et un index désignerait un autre bouton.
  const actif = document.activeElement;
  const marque = hote.contains(actif) && actif !== hote
    ? (actif.id ? `#${CSS.escape(actif.id)}`
       : Object.entries(actif.dataset ?? {})
           .map(([cle, valeur]) => `[data-${cle.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(valeur)}"]`)
           .join(''))
    : null;
  hote.innerHTML = renderSessionRegistry({
    sessions: etat.sessions.items, confirmation: etat.sessions.confirmation,
    sparks: etat.sparks ?? [], ouvert: etat.sessions.ouvert,
    deplies: etat.sessions.deplies, conteneurs: etat.sessions.conteneurs,
    forge: etat.server ?? null,
  });
  brancherRegistreSessions();
  // Rendu APRÈS le branchement : l'élément restauré doit porter ses écouteurs.
  // Une marque vide — un bouton sans identité déclarée — ne restaure rien
  // plutôt que de poser le focus au hasard.
  if (marque) hote.querySelector(marque)?.focus();
}

/**
 * Les conteneurs d'UN Spark, relevés parce qu'on l'a déplié (§37.4.8).
 *
 * Un Spark replié n'est jamais interrogé : le §37.6 vaut ici sans exception,
 * et interroger Docker en boucle sur chaque Spark ferait tourner une commande
 * en continu chez chaque locataire.
 */
async function releverConteneursDe(nom) {
  const c = etat.sessions.conteneurs;
  c[nom] = { status: 'chargement', items: [], erreur: null };
  peindreRegistreSessions();
  try {
    const reponse = await fetch(
      `/api/spark/docker?server=${encodeURIComponent(etat.server)}`
      + `&spark=${encodeURIComponent(nom)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    c[nom] = { status: 'pret', items: corps.containers ?? [], erreur: null };
  } catch (erreur) {
    // §14.6 : ne pas avoir pu lire n'est pas « aucun conteneur ».
    c[nom] = { status: 'erreur', items: [], erreur: erreur?.message ?? String(erreur) };
  }
  peindreRegistreSessions();
}

async function releverSessions() {
  try {
    const reponse = await fetch('/api/terminal/sessions');
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    etat.sessions.items = corps.sessions ?? [];
    if (!etat.sessions.items.some((session) => session.id === etat.sessions.confirmation)) {
      etat.sessions.confirmation = null;
    }
  } catch {
    // Le registre est une aide locale : une erreur de rafraîchissement ne doit
    // ni inventer une ligne, ni fermer une session dont le sort est inconnu.
  }
  peindreRegistreSessions();
}

function programmerReleveSessions() {
  clearTimeout(minuterieSessions);
  // La liste est locale et minuscule ; cette cadence garde l'inactivité et une
  // fin distante visibles sans sonder un Spark ni toucher à son contenu.
  minuterieSessions = setTimeout(async () => {
    await releverSessions();
    programmerReleveSessions();
  }, 3000);
}

async function selectionnerSession(id) {
  const session = etat.sessions.items.find((candidate) => candidate.id === id);
  if (!session) return;
  // SPK-75 · §37.4.2 révisé : une fenêtre ne présente qu'une grille à la fois,
  // mais quitter celle-ci NE TUE PLUS son shell. On s'en détache, il continue,
  // et le widget le montre toujours.
  if (etat.terminal.session && etat.terminal.session.id !== id) detacherTerminal();
  // Une session appartient à sa Forge. Le contexte est basculé avant la route,
  // sinon on afficherait un homonyme d'un autre serveur sous le mauvais shell.
  if (session.forge && session.forge !== etat.server) await changerDeServeur(session.forge);
  sessionAReprendre = session;
  const cible = `#/sparks/${encodeURIComponent(session.spark)}/terminal`;
  if (location.hash === cible) await router();
  else location.hash = cible;
}

function brancherRegistreSessions() {
  const hote = document.querySelector('.widget-inv');
  if (!hote) return;
  hote.querySelector('[data-widget="basculer"]')?.addEventListener('click', () => {
    etat.sessions.ouvert = !etat.sessions.ouvert;
    peindreRegistreSessions();
    // §9.1 : le repli rend le focus à la pastille, qui reste le point d'entrée.
    document.querySelector('[data-widget="basculer"]')?.focus();
  });
  for (const bouton of hote.querySelectorAll('[data-widget-deplier]')) {
    bouton.addEventListener('click', () => {
      const nom = bouton.dataset.widgetDeplier;
      const deplie = !etat.sessions.deplies[nom];
      etat.sessions.deplies[nom] = deplie;
      if (deplie) releverConteneursDe(nom);
      else { delete etat.sessions.conteneurs[nom]; peindreRegistreSessions(); }
    });
  }
  for (const bouton of hote.querySelectorAll('[data-widget-spark]')) {
    bouton.addEventListener('click', () => ciblerDepuisWidget(bouton.dataset.widgetSpark));
  }
  for (const bouton of hote.querySelectorAll('[data-widget-conteneur]')) {
    bouton.addEventListener('click', () => ciblerDepuisWidget(
      bouton.dataset.widgetConteneur, bouton.dataset.conteneur));
  }
  for (const bouton of hote.querySelectorAll('[data-session-select]')) {
    bouton.addEventListener('click', () => selectionnerSession(bouton.dataset.sessionSelect));
  }
  for (const bouton of hote.querySelectorAll('[data-session-close]')) {
    bouton.addEventListener('click', () => {
      etat.sessions.confirmation = bouton.dataset.sessionClose;
      peindreRegistreSessions();
      document.querySelector('[data-session-close-confirm]')?.focus();
    });
  }
  hote.querySelector('[data-session-close-cancel]')?.addEventListener('click', () => {
    etat.sessions.confirmation = null;
    peindreRegistreSessions();
  });
  for (const bouton of hote.querySelectorAll('[data-session-close-confirm]')) {
    bouton.addEventListener('click', async () => {
      const id = bouton.dataset.sessionCloseConfirm;
      etat.sessions.confirmation = null;
      await fetch(`/api/terminal?id=${encodeURIComponent(id)}`, { method: 'DELETE',
        headers: { 'content-type': 'application/json' } }).catch(() => null);
      if (etat.terminal.session?.id === id) await fermerTerminal(null);
      await releverSessions();
    });
  }
}

/* ------------------------------------------------------------- le terminal */

/**
 * Le flux d'évènements en cours. Il vit HORS de l'état : c'est une ressource
 * ouverte, pas une donnée d'écran, et la peindre n'aurait aucun sens.
 */
let fluxTerminal = null;

// SPK-70 : l'émulateur vit hors de l'état comme le flux. Garder son tampon dans
// `etat` le sérialiserait avec les autres données d'écran et créerait un
// historique de session ; il est détruit dès que la session quitte sa surface.
let emulateurTerminal = null;
let ajusteurTerminal = null;
let observateurTerminal = null;
let chargementEmulateur = null;
// Une fermeture demandée par cette surface laisse le flux ouvert le temps que
// DELETE atteigne l'hôte. Son évènement `fin` ne doit pas démonter la grille
// avant que cette fonction ait achevé la fermeture explicitement demandée.
let fermetureLocaleTerminal = null;

async function modulesTerminal() {
  chargementEmulateur ??= Promise.all([
    import('/vendor/xterm/xterm.mjs'),
    import('/vendor/xterm/addon-fit.mjs'),
  ]).then(([xterm, fit]) => ({ Terminal: xterm.Terminal, FitAddon: fit.FitAddon }));
  return chargementEmulateur;
}

function detruireEmulateurTerminal() {
  observateurTerminal?.disconnect();
  observateurTerminal = null;
  ajusteurTerminal?.dispose?.();
  ajusteurTerminal = null;
  emulateurTerminal?.dispose?.();
  emulateurTerminal = null;
}

/** Monte xterm dans la grille actuellement rendue, sans jamais garder ses octets. */
async function monterEmulateurTerminal({ focus = false } = {}) {
  const cible = racine.querySelector(`#${CHAMP_TERMINAL}`);
  if (!cible) return false;
  if (emulateurTerminal?.element === cible) {
    if (focus) emulateurTerminal.focus();
    return true;
  }
  detruireEmulateurTerminal();
  const { Terminal, FitAddon } = await modulesTerminal();
  // Une navigation peut avoir remplacé la surface pendant le chargement du
  // module : ne montons jamais un terminal détaché dans une ancienne vue.
  const courant = racine.querySelector(`#${CHAMP_TERMINAL}`);
  if (!courant || courant !== cible) return false;
  const terminal = new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: getComputedStyle(courant).fontFamily || 'monospace',
    // Le lecteur d'écran est le tampon ACCESSIBLE de xterm : il reçoit le texte
    // déjà interprété, jamais les séquences ANSI brutes.
    screenReaderMode: Boolean(etat.terminal.lecteurEcran),
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(courant);
  terminal.onData((octets) => envoyerAuTerminal(octets));
  terminal.onResize(({ rows, cols }) => propagerTaille(rows, cols));
  emulateurTerminal = terminal;
  ajusteurTerminal = fit;
  observateurTerminal = new ResizeObserver(() => {
    if (emulateurTerminal === terminal) fit.fit();
  });
  observateurTerminal.observe(courant);
  fit.fit();
  if (focus) terminal.focus();
  return true;
}

/**
 * Les octets en attente d'envoi (SPK-43, §37.4.1).
 *
 * Le flux est unidirectionnel : chaque saisie est un envoi distinct, avec sa
 * latence. Pour un collage de plusieurs kilo-octets, on GROUPE ce qui attend et
 * on n'envoie qu'une requête — sans quoi coller un script produirait une requête
 * par ligne.
 */
let enAttente = '';
let envoiPlanifie = null;

/** La sortie va DIRECTEMENT au DOM : l'état n'en garde aucune trace (§37.5). */
function ecrireSortie(texte) {
  emulateurTerminal?.write(texte);
}

/** Met à jour l'avis sans repeindre la grille, donc sans perdre son écran. */
function rendreAvertissementTerminal(texte) {
  const zone = racine.querySelector('#terminal-evenements');
  if (!zone) return;
  const avis = document.createElement('p');
  avis.className = 'avertissement';
  avis.setAttribute('role', 'status');
  avis.textContent = texte;
  zone.replaceChildren(avis);
}

/**
 * L'amorçage d'un Spark (SPK-54, docs/DAT.md §42).
 *
 * Le relevé comme l'amorçage sont des gestes DEMANDÉS : ni l'un ni l'autre ne
 * part de lui-même, parce que les deux exécutent une commande dans la cellule du
 * locataire. Un relevé automatique à l'ouverture de l'écran ferait entrer la
 * console chez lui à chaque coup d'œil.
 */
function brancherAmorcage() {
  const a = etat.amorcage;

  racine.querySelector('[data-amorcage="relever"]')
    ?.addEventListener('click', () => amorcageAppel('GET'));

  racine.querySelector('[data-amorcage="amorcer"]')
    ?.addEventListener('click', () => {
      // §6.23 : une action sensible se confirme, et la confirmation nomme le
      // pouvoir employé. Elle est rendue dans le flux (§6.22).
      a.confirme = true;
      peindre();
      racine.querySelector('[data-amorcage="engager"]')?.focus();
      // SPK-82 · §42.10.2 : la confirmation DIT quelle clé sera accordée, et
      // le dit avant le geste. Une lecture — elle n'accorde rien.
      lireIdentiteConsole();
    });

  racine.querySelector('[data-amorcage="annuler"]')
    ?.addEventListener('click', () => {
      a.confirme = false;
      peindre();
      // §14.3 : le focus revient au déclencheur, qui vient de réapparaître.
      racine.querySelector('[data-amorcage="amorcer"]')?.focus();
    });

  // §42.2 : l'option est OFFERTE, jamais imposée. Elle vaut pour ce geste-ci.
  racine.querySelector('[data-amorcage="rootless"]')
    ?.addEventListener('change', (evenement) => {
      a.rootless = evenement.target.checked;
    });

  racine.querySelector('[data-amorcage="engager"]')
    ?.addEventListener('click', () => {
      a.confirme = false;
      amorcageAppel('POST');
    });
}

/**
 * Quelle clé du poste sera accordée au Spark (SPK-82, docs/DAT.md §42.10.2).
 *
 * Une LECTURE, faite à l'ouverture de la confirmation : l'écran doit dire ce
 * qu'il va accorder avant qu'on l'engage, pas après. Un échec n'interrompt rien
 * — l'amorçage reste possible, il dira simplement qu'aucune clé n'a été posée.
 */
async function lireIdentiteConsole() {
  const a = etat.amorcage;
  try {
    const reponse = await relais(
      `/api/console/identity?server=${encodeURIComponent(etat.server)}`);
    a.identite = await reponse.json();
  } catch {
    a.identite = { publicKey: null, reason: 'unreadable',
      message: 'La console n’a pas pu lire sa propre clé.' };
  }
  if (a.confirme) peindre();
}

/**
 * Enregistre la clé de la console au REGISTRE, puis l'accorde au Spark.
 *
 * @spec docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10.1
 *
 * Par le registre, jamais par une écriture directe dans la cellule :
 * `authorized_keys` y est régénéré EN ENTIER depuis le registre (§17.1), donc
 * une clé posée hors registre disparaîtrait au premier changement de clés —
 * après avoir fonctionné. Le piège serait pire que le manque.
 *
 * Rend ce qui s'est passé, pour que le compte rendu le DISE. Un échec n'arrête
 * pas l'amorçage : équiper la cellule reste utile même si l'accès manque.
 */
async function accorderCleConsole(nom) {
  const identite = etat.amorcage.identite;
  if (!identite?.publicKey) return { accordee: false, raison: identite?.reason ?? 'inconnue' };
  let label = identite.label;
  try {
    // La clé est-elle DÉJÀ au registre ? On la cherche par son EMPREINTE, pas
    // par son libellé et surtout pas par le texte d'un refus : réenregistrer
    // une clé connue rend `422`, et un second amorçage doit rester silencieux.
    //
    // Mesuré sur la Forge le 2026-09-02 : la première version ne tolérait qu'un
    // `409`, que le runtime n'émet pas. Un amorçage rejoué après une révocation
    // n'accordait donc rien, et le compte rendu disait « échoué » sans dire que
    // c'était l'enregistrement qui avait buté.
    const connues = await relais(
      `/api/v1/ssh-keys?server=${encodeURIComponent(etat.server)}`)
      .then((r) => r.json()).catch(() => ({ keys: [] }));
    const deja = (connues.keys ?? []).find((k) => k.fingerprint === identite.fingerprint);
    if (deja) {
      label = deja.label;
    } else {
      const pose = await relais(`/api/v1/ssh-keys?server=${encodeURIComponent(etat.server)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label, public_key: identite.publicKey }),
      });
      if (!pose.ok) {
        const corps = await pose.json().catch(() => ({}));
        return { accordee: false, raison: 'refus_registre',
                 message: corps?.detail?.message ?? `HTTP ${pose.status}` };
      }
    }
    const octroi = await relais(
      `/api/v1/sparks/${encodeURIComponent(nom)}/ssh-keys/${encodeURIComponent(label)}`
      + `?server=${encodeURIComponent(etat.server)}`, { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (!octroi.ok) {
      const corps = await octroi.json().catch(() => ({}));
      return { accordee: false, raison: 'refus_octroi',
               message: corps?.detail?.message ?? `HTTP ${octroi.status}` };
    }
    return { accordee: true, label };
  } catch (erreur) {
    return { accordee: false, raison: 'injoignable', message: String(erreur?.message ?? erreur) };
  }
}

async function amorcageAppel(methode) {
  const a = etat.amorcage;
  a.erreur = null;
  a.busy = true;
  if (methode === 'GET') {
    // §14.6 : « mesure en cours » ne se confond ni avec un verdict, ni avec
    // l'absence de mesure. Le compte rendu précédent s'efface : il portait sur
    // un état qu'on est en train de remesurer.
    a.releve = 'en-cours';
    a.resultat = null;
  }
  // SPK-82 · §42.10.1 : la clé entre au REGISTRE avant l'amorçage, pour que la
  // ligne « clés d'accès » de l'amorçage l'écrive dans la cellule. L'ordre
  // compte : accorder après coup laisserait la cellule fermée jusqu'au relevé
  // suivant.
  if (methode !== 'GET') a.octroi = await accorderCleConsole(etat.spark.name);
  peindre();
  const chemin = `/api/v1/sparks/${encodeURIComponent(etat.spark.name)}/bootstrap`
    + `?server=${encodeURIComponent(etat.server)}`;
  try {
    const reponse = await relais(chemin, methode === 'GET' ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rootless: a.rootless }),
    });
    const corps = await reponse.json();
    if (!reponse.ok) {
      // §42.9.5 : une famille non servie n'est pas une panne, et ne se peint
      // donc pas en rouge. Le serveur vient de dire ce qu'EST la cellule : on
      // bascule l'écran sur son refus calme, qui retire aussi le geste — sans
      // quoi on inviterait à réessayer ce qui sera toujours refusé.
      if (corps?.detail?.error === 'bootstrap_unsupported_os') {
        a.releve = { items: [], complete: false, supported: false,
                     os: corps.detail.os ?? null };
        a.resultat = null;
        a.busy = false;
        peindre();
        return;
      }
      // Le runtime NOMME ses refus (§42.7) : « pas de cellule », « à l'arrêt »,
      // « protégé ». Les remplacer par un code HTTP ferait deviner.
      throw new Error(corps?.detail?.message ?? corps?.message ?? `HTTP ${reponse.status}`);
    }
    // §42.9.5 : `os` et `supported` voyagent jusqu'à l'écran. Les laisser
    // tomber ici rendrait le refus indicible côté console.
    a.releve = { items: corps.items, complete: corps.complete,
                 supported: corps.supported !== false, os: corps.os ?? null };
    // Le compte rendu n'existe qu'après un amorçage : un relevé seul ne dit pas
    // ce qui a été fait, il dit ce qui est.
    if (methode !== 'GET') {
      a.resultat = corps;
      // Le choix vaut pour CE geste (§42.2 bis). Le garder coché ferait amorcer
      // le prochain Spark en rootless sans qu'on l'ait redemandé.
      a.rootless = false;
    }
  } catch (erreur) {
    a.erreur = erreur?.message ?? String(erreur);
    if (methode === 'GET') a.releve = null;
  }
  a.busy = false;
  peindre();
}

/**
 * Les comptes par lesquels on peut entrer dans ce Spark (SPK-95, §42.2 quater).
 *
 * Un échec ne bloque RIEN : sans portes lues, l'écran n'affiche pas de
 * sélecteur et le terminal s'ouvre en `root`, qui est le défaut partout. Un
 * refus d'ouvrir un terminal administratif parce qu'une lecture accessoire a
 * échoué serait une panne fabriquée (§14.9).
 */
async function releverPortesTerminal() {
  const nom = etat.spark?.name;
  if (!nom) return;
  try {
    const rendu = await api(`/v1/sparks/${encodeURIComponent(nom)}/briefing`);
    const portes = rendu?.model?.access?.accounts;
    if (!Array.isArray(portes) || portes.length === 0) return;
    etat.terminal.comptes = portes;
    etat.terminal.modeDocker = rendu?.model?.docker?.mode ?? null;
    // SPK-DS-21 : `root` reste présélectionné. Si le mode a changé sous nous et
    // que la porte choisie n'existe plus, on y retombe plutôt que d'envoyer une
    // session contre un compte que le Spark n'offre pas.
    if (!portes.some((porte) => porte.user === etat.terminal.compte)) {
      etat.terminal.compte = portes[0].user;
    }
    // On ne REPEINT que si l'écran est encore au repos. Repeindre pendant qu'une
    // session s'ouvre détruit la surface de l'émulateur que `ouvrirTerminal`
    // vient d'obtenir, et l'ouverture échoue sur « Surface du terminal absente ».
    // Trouvé par le parcours E2E du terminal de conteneur, qu'aucune preuve de
    // composant ne pouvait attraper : elles rendent du HTML, elles ne montent
    // pas xterm. Le sélecteur n'est de toute façon rendu qu'au repos.
    if (etat.facette === 'terminal' && etat.terminal.status === 'ferme') peindre();
  } catch { /* §14.9 : sans portes lues, root reste le défaut et le seul offert */ }
}

function brancherTerminal() {
  const etatT = etat.terminal;

  racine.querySelector('[data-terminal="ouvrir"]')
    ?.addEventListener('click', () => ouvrirTerminal());
  racine.querySelector('[data-terminal="fermer"]')
    ?.addEventListener('click', () => fermerTerminal('sortie'));

  // §37.3 : le dépannage passe par une confirmation qui NOMME le pouvoir
  // employé. Elle est rendue dans le flux (§6.22), donc c'est un simple état.
  racine.querySelector('[data-terminal="depanner"]')
    ?.addEventListener('click', () => {
      etatT.confirmeDepannage = true;
      peindre();
      // §14.3 : la commande qui l'a ouverte disparaît. Sans ce déplacement, le
      // focus resterait sur un bouton retiré du document.
      racine.querySelector('[data-terminal="depanner-confirme"]')?.focus();
    });
  racine.querySelector('[data-terminal="depanner-annule"]')
    ?.addEventListener('click', () => {
      etatT.confirmeDepannage = false;
      peindre();
      racine.querySelector('[data-terminal="depanner"]')?.focus();
    });
  racine.querySelector('[data-terminal="depanner-confirme"]')
    ?.addEventListener('click', () => {
      etatT.confirmeDepannage = false;
      ouvrirTerminal('rescue');
    });

  // SPK-DS-21 : le choix de la porte. Il ne vaut que pour la PROCHAINE
  // ouverture — changer de compte ne déplace pas une session en cours, et
  // prétendre le contraire serait le succès simulé que le §1.3 refuse.
  const compte = racine.querySelector('[data-terminal="compte"]');
  compte?.addEventListener('change', () => {
    etatT.compte = compte.value;
    // Le détail affiché sous le contrôle décrit la porte CHOISIE : le laisser
    // sur l'ancienne décrirait un compte qu'on vient de quitter. Repeindre est
    // sans risque ici — le sélecteur n'existe qu'au repos (§37.4.9).
    peindre();
    racine.querySelector('[data-terminal="compte"]')?.focus();
  });

  const lecteur = racine.querySelector('[data-terminal="lecteur"]');
  lecteur?.addEventListener('change', () => {
    etatT.lecteurEcran = lecteur.checked;
    // §11 de CLAUDE.md : une préférence d'interface qui peut rester limitée à la
    // session emploie `sessionStorage`. Rien ici ne justifie de la persister sur
    // l'appareil au-delà.
    try {
      sessionStorage.setItem('spark.terminal.lecteur', String(lecteur.checked));
    } catch { /* stockage refusé : la préférence vaut pour cet écran seulement */ }
    // xterm fournit sa propre restitution accessible. Changer cette option ne
    // repeint pas la page : un rerendu détruirait l'écran courant du shell.
    if (emulateurTerminal) emulateurTerminal.options.screenReaderMode = lecteur.checked;
  });
}

/** Groupe les octets et n'envoie qu'une requête (§37.4.1). */
function envoyerAuTerminal(data) {
  if (!etat.terminal.session) return;
  enAttente += data;
  if (envoiPlanifie) return;
  envoiPlanifie = setTimeout(async () => {
    const charge = enAttente;
    enAttente = '';
    envoiPlanifie = null;
    if (!charge || !etat.terminal.session) return;
    await fetch(`/api/terminal/entree?id=${encodeURIComponent(etat.terminal.session.id)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: charge }),
    }).catch(() => {});
  }, 16);
}

/**
 * Ouvre la session, puis branche le flux de sortie (§37.4.1, §37.4.4).
 *
 * L'ordre compte : le flux ne peut s'abonner qu'à une session existante, et
 * l'ouvrir d'abord garantit qu'aucun octet n'est perdu entre les deux.
 */
/**
 * Pourquoi le chemin normal n'a pas abouti (§37.2, §37.3.1).
 *
 * La console ne retient AUCUN octet de la session (§37.5) : elle ne peut donc
 * pas déduire la cause de ce qui s'est affiché. Elle la fait mesurer.
 *
 * SPK-95 · §37.4.9 : la mesure porte sur la PORTE qui vient de mourir, pas sur
 * root. Le compte vient de la session fermée et non de `t.compte` : c'est le
 * fait, là où le sélecteur n'est qu'une intention — l'exploitant peut l'avoir
 * changé entre l'ouverture et la mort du shell.
 */
async function diagnostiquerTerminal(compte = COMPTE_ADMIN) {
  const t = etat.terminal;
  t.diagnostic = 'en-cours';
  peindre();
  try {
    const reponse = await fetch(
      `/api/terminal/diagnostic?server=${encodeURIComponent(etat.server)}`
      + `&spark=${encodeURIComponent(etat.spark.name)}`
      + `&account=${encodeURIComponent(compte)}`);
    if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
    const corps = await reponse.json();
    t.diagnostic = { motif: corps.rescue?.motif ?? null,
                     ouvert: Boolean(corps.rescue?.ouvert),
                     // La porte que la mesure a RÉELLEMENT empruntée. `null`
                     // quand rien n'a été sondé : l'écran ne doit pas nommer
                     // une porte au nom d'une mesure qui n'a pas eu lieu.
                     compte: corps.sshd?.compte ?? null };
  } catch {
    // §14.6 : « mesure impossible » n'est pas « tout va bien ». Taire l'échec
    // du diagnostic laisserait croire que la cause a été établie.
    t.diagnostic = 'impossible';
  }
  peindre();
}

/**
 * Ouvre une session de terminal.
 *
 * @param chemin    'ssh' | 'rescue' (§37.3)
 * @param conteneur le conteneur où entrer (§37.4.7). Il PRIME sur le chemin :
 *                  le serveur choisit alors « container ».
 */
async function ouvrirTerminal(chemin = 'ssh', conteneur = null) {
  // L'ouverture depuis un conteneur change d'abord la facette. Attendre la
  // grille rend ce passage déterministe : sans cela la requête pouvait partir
  // avant que le routeur ait rendu « Terminal », et l'émulateur refusait une
  // surface qui allait apparaître à l'image suivante.
  const limite = Date.now() + 3000;
  while (!racine.querySelector(`#${CHAMP_TERMINAL}`) && Date.now() < limite) {
    await new Promise((resoudre) => requestAnimationFrame(resoudre));
  }
  if (!racine.querySelector(`#${CHAMP_TERMINAL}`)) {
    etat.terminal.status = 'refus';
    etat.terminal.refus = { error: 'emulator_unavailable',
                            message: 'La surface du terminal n’a pas pu être rendue.' };
    return peindre();
  }
  const t = etat.terminal;
  t.status = 'ouverture';
  t.refus = null;
  t.fin = null;
  t.avertissement = null;
  // Le verdict portait sur la session PRÉCÉDENTE : le garder afficherait un
  // diagnostic périmé à côté d'une session neuve.
  t.diagnostic = null;
  t.session = null;
  peindre();

  try {
    if (!await monterEmulateurTerminal()) throw new Error('Surface du terminal absente.');
  } catch (erreur) {
    t.status = 'refus';
    t.refus = { error: 'emulator_unavailable',
                message: `L’émulateur de terminal n’a pas pu être chargé : ${erreur.message}` };
    return peindre();
  }

  let corps;
  try {
    const reponse = await fetch('/api/terminal', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, spark: etat.spark.name,
                             path: chemin,
                             // §42.2 quater : la porte demandée. L'hôte la borne
                             // à deux noms et retombe sur root si elle est
                             // inconnue — ce champ n'ouvre donc aucun compte
                             // arbitraire.
                             ...(t.compte ? { account: t.compte } : {}),
                             ...(conteneur ? { container: conteneur } : {}) }),
    });
    corps = await reponse.json();
    if (!reponse.ok) {
      // Un dépannage refusé n'est PAS une impasse : le chemin normal reste
      // disponible, et le §14.9 veut que le refus RÉEL du serveur s'affiche
      // sans fermer l'écran. Fermer ici enfermerait l'exploitant hors d'un
      // Spark parfaitement joignable.
      // §37.4.7 : un shell absent n'est PAS une impasse non plus. Le conteneur
      // existe peut-être parfaitement ; c'est son image qui n'a pas de shell.
      t.status = corps?.error === 'rescue_refused'
        || corps?.error === 'container_shell_unavailable' ? 'ferme' : 'refus';
      t.refus = corps;
      detruireEmulateurTerminal();
      return peindre();
    }
  } catch (erreur) {
    t.status = 'refus';
    t.refus = { error: 'console_unreachable', message: erreur.message };
    detruireEmulateurTerminal();
    return peindre();
  }

  await suivreSessionTerminal(corps);
}

/** Attache la grille à une session ouverte par cette fenêtre ou le registre. */
async function suivreSessionTerminal(session) {
  const t = etat.terminal;
  t.session = session;
  t.status = 'ouvert';
  t.refus = null;
  t.fin = null;
  t.avertissement = null;
  peindre();
  await monterEmulateurTerminal({ focus: true });

  fluxTerminal?.close();
  fluxTerminal = new EventSource(
    `/api/terminal/flux?id=${encodeURIComponent(session.id)}`);
  fluxTerminal.addEventListener('sortie', (e) => ecrireSortie(JSON.parse(e.data)));
  fluxTerminal.addEventListener('avertissement', (e) => {
    etat.terminal.avertissement = JSON.parse(e.data);
    rendreAvertissementTerminal(etat.terminal.avertissement);
  });
  fluxTerminal.addEventListener('fin', (e) => {
    const motif = JSON.parse(e.data);
    const finie = etat.terminal.session;
    if (fermetureLocaleTerminal === finie?.id) return;
    etat.terminal.fin = motif;
    etat.terminal.status = 'ferme';
    // La session est CONSERVÉE à l'affichage : le §37.3 veut qu'on n'oublie pas
    // par quel chemin on est entré, et l'oublier au moment même où l'on lit le
    // message de fermeture serait le pire moment. Elle est effacée à la
    // prochaine ouverture, pas ici.
    fluxTerminal?.close();
    fluxTerminal = null;
    detruireEmulateurTerminal();
    peindre();

    // §37.2 : un shell distant qui MEURT sur le chemin normal appelle une
    // explication. « sortie » est un départ volontaire et n'en appelle aucune.
    // §37.4.9 : et l'explication porte sur la PORTE employée par CETTE session.
    if (motif === 'distant_termine' && finie?.path !== 'rescue') {
      diagnostiquerTerminal(finie?.account ?? COMPTE_ADMIN);
    }
  });
  releverSessions();
}

/** Propage la géométrie exacte de xterm au vrai pseudo-terminal (§37.4.3). */
async function propagerTaille(rows, cols) {
  const t = etat.terminal;
  if (!t.session || !Number.isInteger(rows) || !Number.isInteger(cols)) return;
  await fetch(`/api/terminal/taille?id=${encodeURIComponent(t.session.id)}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ rows, cols }),
  }).catch(() => {});
}

/**
 * Quitte la grille SANS tuer le distant (SPK-75, §37.4.2 révisé).
 *
 * C'est ce que fait désormais un changement de page : on coupe le flux et on
 * démonte l'émulateur, la session continue de vivre chez l'hôte, et le widget
 * la montre. Un second abonnement la retrouve telle qu'on l'a laissée.
 */
function detacherTerminal() {
  const t = etat.terminal;
  if (!t.session) return;
  fluxTerminal?.close();
  fluxTerminal = null;
  detruireEmulateurTerminal();
  t.session = null;
  t.status = 'ferme';
  t.avertissement = null;
  t.fin = null;
  releverSessions();
}

/**
 * Le widget est le point de DÉPART des terminaux (§37.4.8).
 *
 * Une cible qui porte déjà un shell y ramène ; une cible sans shell en ouvre
 * un. Le libellé de l'entrée dit lequel des deux va se produire.
 */
async function ciblerDepuisWidget(spark, conteneur = null) {
  const vivante = etat.sessions.items.find((s) => s.spark === spark
    && (conteneur ? s.container === conteneur : !s.container));
  if (vivante) return selectionnerSession(vivante.id);
  if (etat.terminal.session) detacherTerminal();
  const cible = `#/sparks/${encodeURIComponent(spark)}/${conteneur ? 'docker' : 'terminal'}`;
  if (location.hash === cible) await router();
  else location.hash = cible;
}

/** Ferme la session, et TUE le distant (§37.4). */
async function fermerTerminal(motif = 'sortie') {
  const t = etat.terminal;
  const session = t.session;
  // Le DELETE doit partir AVANT de couper EventSource : fermer ce dernier
  // faisait auparavant gagner `flux_ferme` à la course contre la fermeture
  // explicitement demandée, et perdait le motif exact au journal.
  if (session && motif) {
    fermetureLocaleTerminal = session.id;
    await fetch(`/api/terminal?id=${encodeURIComponent(session.id)}`,
                { method: 'DELETE', headers: { 'content-type': 'application/json' } }).catch(() => {});
  }
  fluxTerminal?.close();
  fluxTerminal = null;
  detruireEmulateurTerminal();
  t.session = null;
  t.status = 'ferme';
  t.avertissement = null;
  if (motif) t.fin = motif;
  peindre();
  if (fermetureLocaleTerminal === session?.id) fermetureLocaleTerminal = null;
  releverSessions();
}

/**
 * Le relevé Docker d'un Spark (SPK-44, docs/DAT.md §37.6).
 *
 * Rafraîchi toutes les CINQ secondes tant que l'onglet est ouvert, et **arrêté**
 * dès qu'il est quitté. Le motif est au §37.6 : une console qui interroge en
 * permanence un Spark qu'on ne regarde plus consomme le quota du locataire pour
 * rien. C'est la même règle que la session de terminal, qui meurt avec son
 * onglet.
 */
const DOCKER_CADENCE_MS = 5000;
let minuterieDocker = null;

function arreterDocker() {
  clearTimeout(minuterieDocker);
  minuterieDocker = null;
}

async function releverDocker({ premier = false } = {}) {
  const d = etat.docker;
  if (premier) { d.status = 'chargement'; d.erreur = null; peindre(); }
  try {
    const reponse = await fetch(
      `/api/spark/docker?server=${encodeURIComponent(etat.server)}`
      + `&spark=${encodeURIComponent(etat.spark.name)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    d.releve = corps;
    d.status = 'pret';
    d.erreur = null;
  } catch (erreur) {
    // §14.6 : ne pas avoir pu lire n'est pas « rien ne tourne ». On le dit, et
    // on n'efface pas le relevé précédent — il porte encore une information
    // datée, là où un écran vidé n'en porterait aucune.
    d.status = d.releve ? 'pret' : 'erreur';
    d.erreur = erreur?.message ?? String(erreur);
  }
  peindre();
  // La minuterie se rearme APRÈS la réponse, jamais à intervalle fixe : sur un
  // Spark lent, un intervalle fixe empilerait les requêtes.
  //
  // Elle ne se rearme PAS quand un conteneur est ouvert : la liste a cédé la
  // place, et continuer à la relever consommerait le quota du locataire pour un
  // écran que personne ne regarde — le motif même du §37.6.
  if (etat.facette === 'docker' && etat.route === 'detail' && !etat.docker.ouvert) {
    minuterieDocker = setTimeout(() => releverDocker(), DOCKER_CADENCE_MS);
  }
}

/**
 * Ouvrir un conteneur : son inspection et ses journaux (SPK-44, §37.6 ter).
 *
 * DEMANDÉS, jamais collectés d'office. Les deux lectures partent ENSEMBLE et
 * s'affichent chacune dès qu'elle revient : un journal lourd ne doit pas retenir
 * l'identité du conteneur, qui est souvent ce qu'on venait chercher.
 */
async function ouvrirConteneur(nom) {
  const d = etat.docker;
  arreterDocker();
  d.ouvert = nom;
  d.detail = 'en-cours';
  d.journaux = 'en-cours';
  // Une confirmation ou une issue qui survivrait à l'ouverture porterait sur le
  // conteneur PRÉCÉDENT — et se lirait comme si elle portait sur celui-ci.
  d.confirme = null;
  d.enCours = null;
  d.issue = null;
  peindre();
  lireDetail(nom);
  lireJournauxConteneur(nom);
}

/** Une lecture demandée, et son refus dit à la place du texte attendu. */
async function lireConteneur(chemin, nom, extra = '') {
  const reponse = await fetch(
    `${chemin}?server=${encodeURIComponent(etat.server)}`
    + `&spark=${encodeURIComponent(etat.spark.name)}`
    + `&name=${encodeURIComponent(nom)}${extra}`);
  const corps = await reponse.json();
  if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
  return corps;
}

async function lireDetail(nom) {
  const d = etat.docker;
  try {
    const vu = await lireConteneur('/api/spark/container', nom);
    if (d.ouvert === nom) d.detail = vu;
  } catch (erreur) {
    // §14.6 : ne pas avoir pu lire n'est pas « ce conteneur n'existe pas ».
    if (d.ouvert === nom) {
      d.detail = { titre: 'Inspection impossible',
                   detail: erreur?.message ?? String(erreur) };
    }
  }
  peindre();
}

async function lireJournauxConteneur(nom) {
  const d = etat.docker;
  try {
    const vu = await lireConteneur('/api/spark/logs', nom);
    if (d.ouvert === nom) d.journaux = vu;
  } catch (erreur) {
    if (d.ouvert === nom) {
      d.journaux = { lines: [], truncated: false, tail: 200,
                     state: 'conteneur_inconnu' };
      d.detail = typeof d.detail === 'object' && d.detail
        ? d.detail
        : { titre: 'Journaux illisibles',
            detail: erreur?.message ?? String(erreur) };
    }
  }
  peindre();
}

/** Refermer le conteneur, et reprendre le relevé de la liste. */
function fermerConteneur() {
  const d = etat.docker;
  d.ouvert = null;
  d.detail = null;
  d.journaux = null;
  d.confirme = null;
  d.enCours = null;
  d.issue = null;
  peindre();
  if (etat.facette === 'docker' && etat.route === 'detail') {
    releverDocker({ premier: !d.releve });
  }
}

/**
 * Un geste sur le conteneur ouvert (SPK-45, §37.7.2).
 *
 * Après le geste, la console RELIT l'inventaire immédiatement au lieu d'attendre
 * la cadence de cinq secondes : un écran qui montrerait encore « en marche »
 * quatre secondes après un arrêt réussi ferait douter du geste et inviterait à
 * le rejouer.
 *
 * L'écran n'écrit jamais l'état qu'il SUPPOSE atteint. Il écrit ce que
 * l'inspection relue lui rend (§14.9).
 */
async function porterGeste(nom, geste) {
  const d = etat.docker;
  d.confirme = null;
  d.enCours = geste;
  d.issue = null;
  peindre();
  try {
    const reponse = await fetch('/api/spark/container/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, spark: etat.spark.name,
                             name: nom, action: geste }),
    });
    const corps = await reponse.json();
    // Un 423 porte un REFUS, pas une panne : son corps est celui qu'on affiche.
    d.issue = reponse.ok || reponse.status === 423
      ? corps
      : { state: 'echec', refus: 'route',
          titre: 'Le geste n’est pas parti',
          detail: corps?.message ?? `HTTP ${reponse.status}` };
  } catch (erreur) {
    // §14.6 : ne pas avoir pu joindre la console n'est pas « le geste a échoué
    // sur le Spark ». On ne sait pas ce qui s'est passé, et on le dit.
    d.issue = { state: 'echec', refus: 'reseau',
                titre: 'La console n’a pas répondu',
                detail: `${erreur?.message ?? erreur}. L’état du conteneur est `
                  + `inconnu : relisez-le avant de rejouer le geste.` };
  }
  d.enCours = null;
  peindre();
  // On RELIT, quoi qu'il soit arrivé : même un geste refusé a pu croiser un
  // changement d'état, et c'est la Forge qui fait autorité.
  if (d.ouvert === nom) {
    d.detail = 'en-cours';
    lireDetail(nom);
  }
}

/**
 * Ouvre un terminal DANS un conteneur, depuis sa fiche (SPK-45, §37.4.7).
 *
 * La session vit sur l'onglet Terminal — SPK-DS-04 : le terminal n'est ni une
 * section ni une modale, il a sa surface. En ouvrir une sous l'onglet Docker
 * donnerait deux terminaux à deux endroits.
 */
function entrerDansConteneur(nom) {
  if (!nom) return;
  const base = `#/sparks/${encodeURIComponent(etat.spark.name)}`;
  // On demande la session AVANT de naviguer : le changement de facette remet
  // l'état Docker à zéro, et le nom du conteneur serait perdu en chemin.
  location.hash = `${base}/terminal`;
  ouvrirTerminal('ssh', nom);
}

document.addEventListener('click', (evenement) => {
  const geste = evenement.target.closest?.('[data-geste], [data-geste-confirme], [data-geste-annule]');
  if (!geste) return;
  const d = etat.docker;
  if (geste.dataset.gesteAnnule) {
    // Le déclencheur est relevé AVANT d'effacer l'état : après, on ne saurait
    // plus à quel bouton rendre le focus.
    const declencheur = d.confirme;
    d.confirme = null;
    peindre();
    // §6.22 : l'annulation rend le focus au déclencheur.
    document.querySelector(`[data-geste="${declencheur}"]`)?.focus();
    return;
  }
  if (geste.dataset.gesteConfirme) {
    return void porterGeste(geste.dataset.conteneur, geste.dataset.gesteConfirme);
  }
  d.confirme = geste.dataset.geste;
  d.issue = null;
  peindre();
  // §6.22 : le focus ENTRE dans la confirmation.
  document.querySelector('.confirmation [data-geste-confirme]')?.focus();
});

document.addEventListener('click', (evenement) => {
  const bouton = evenement.target.closest?.('[data-docker]');
  if (!bouton) return;
  const geste = bouton.dataset.docker;
  if (geste === 'ouvrir') return void ouvrirConteneur(bouton.dataset.conteneur);
  if (geste === 'fermer') return void fermerConteneur();
  if (geste === 'relire') {
    etat.docker.journaux = 'en-cours';
    peindre();
    lireJournauxConteneur(bouton.dataset.conteneur);
    return;
  }
  if (geste === 'terminal') {
    // §37.4.7 : on va sur l'onglet Terminal, comme un exploitant le ferait —
    // c'est LÀ que vit une session, et en ouvrir une sous l'onglet Docker
    // donnerait deux terminaux à deux endroits (SPK-DS-04).
    entrerDansConteneur(bouton.dataset.conteneur);
  }
});

/**
 * Recréer les conteneurs qui n'ont pas l'environnement actuel (SPK-211).
 *
 * @spec docs/BACKLOG.md#SPK-211 (tranches C et D) · docs/DAT.md §43.7 bis.4 ·
 *       docs/DESIGN_SYSTEM.md §6.22 (le focus entre dans la confirmation et
 *       revient au déclencheur), §1.3 (l'inventaire RELU à la fin)
 *
 * Une seule mécanique pour deux surfaces : `cle` vaut « docker » (l'onglet
 * Docker) ou « env » (l'onglet Environnement). Chaque recréation passe par la
 * route du §37.7.4, donc chacune est contrôlée et journalisée.
 */
const recreations = {
  docker: {
    lire: () => etat.docker.recreation,
    ecrire: (r) => { etat.docker.recreation = r; },
    releve: () => etat.docker.releve,
    apres: () => { arreterDocker(); releverDocker(); },
  },
  env: {
    lire: () => etat.recreationEnv,
    // L'avis SURVIT à la confirmation qu'il a ouverte : l'annuler y revient, et le
    // focus retrouve son bouton (§6.22). Seul « Fermer ce compte rendu » l'efface.
    ecrire: (r) => { etat.recreationEnv = { avis: etat.recreationEnv?.avis ?? null, ...r }; },
    releve: () => etat.envDocker.releve,
    apres: async () => { await chargerEnvDocker(etat.spark.name); peindre(); },
  },
};

/**
 * L'inventaire Docker lu pour l'onglet Environnement (SPK-211, §43.7 bis.4).
 *
 * La même route que l'onglet Docker, lue UNE fois à l'ouverture de l'onglet et
 * après chaque écriture — jamais en continu : l'onglet Environnement ne montre
 * pas des conteneurs, il dit lesquels recréer.
 */
async function chargerEnvDocker(nom) {
  const d = etat.envDocker;
  d.status = 'lecture';
  try {
    const reponse = await fetch(`/api/spark/docker?server=${encodeURIComponent(etat.server)}`
      + `&spark=${encodeURIComponent(nom)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    if (etat.spark?.name !== nom) return;
    Object.assign(d, { status: 'pret', releve: corps, erreur: null });
  } catch (erreur) {
    Object.assign(d, { status: 'erreur', releve: null, erreur: erreur?.message ?? String(erreur) });
  }
}

/** L'avis après une écriture d'UNE valeur : quels fichiers elle a touchés (§43.7 bis.4). */
function annoncerEcriture(fichiers) {
  if (etat.recreationEnv.enCours) return;
  etat.recreationEnv = { ...RECREATION_ENV_VIDE, avis: { fichiers: [...new Set(fichiers)] } };
}

/**
 * Après une acceptation ou un import dont la case est restée cochée : recréer
 * les conteneurs que la case a NOMMÉS et qui sont alors à recréer — eux seuls
 * (§43.7 bis.4). Décochée, ou sans personne à recréer : l'avis le dit.
 */
async function recreerApresEcriture(fichiers, nommes, coche) {
  await chargerEnvDocker(etat.spark.name);
  const cibles = coche && !etat.spark?.protected
    ? enRetardPour(etat.envDocker.releve, fichiers, nommes) : [];
  if (!cibles.length) {
    annoncerEcriture(fichiers);
    return peindre();
  }
  etat.recreationEnv = { ...preparer(cibles), avis: null };
  await lancerRecreation('env', cibles.map((c) => c.name));
}

async function posterRecreation(nom) {
  const reponse = await fetch('/api/spark/container/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ server: etat.server, spark: etat.spark.name,
                           name: nom, action: 'recreate' }),
  });
  const corps = await reponse.json();
  // Un 423 est le refus du gel : un refus, pas un succès (§37.7.3).
  return { ok: reponse.ok, corps };
}

let declencheurRecreation = null;

async function lancerRecreation(cle, noms) {
  const surface = recreations[cle];
  if (!surface || !noms?.length) return;
  surface.ecrire({ ...surface.lire(), enCours: true, lignes: [] });
  peindre();
  await recreerEnSerie(noms, {
    poster: posterRecreation,
    surLigne: (lignes) => {
      surface.ecrire({ ...surface.lire(), lignes: lignes.map((l) => ({ ...l })) });
      peindre();
    },
  });
  surface.ecrire({ ...surface.lire(), enCours: false });
  peindre();
  // §1.3 : l'écran montre l'état RELU — le repère tombe parce que la création a
  // changé, pas parce que le geste est parti.
  surface.apres?.();
  document.querySelector(`[data-recreation-avancement="${cle}"]`)?.focus?.();
}

document.addEventListener('click', (evenement) => {
  const bouton = evenement.target.closest?.('[data-recreation], [data-recreation-confirme], '
    + '[data-recreation-annule], [data-recreation-fermer]');
  if (!bouton) return;
  const cle = bouton.dataset.recreationConfirme ?? bouton.dataset.recreationAnnule
    ?? bouton.dataset.recreationFermer
    ?? (bouton.dataset.recreation === 'tous-env' ? 'env' : 'docker');
  const surface = recreations[cle];
  if (!surface) return;
  if (bouton.dataset.recreationAnnule || bouton.dataset.recreationFermer) {
    surface.ecrire(bouton.dataset.recreationFermer
      ? { ...RECREATION_VIDE, avis: null } : { ...RECREATION_VIDE });
    peindre();
    // §6.22 : l'annulation rend le focus au déclencheur.
    if (declencheurRecreation) document.querySelector(declencheurRecreation)?.focus();
    return;
  }
  if (bouton.dataset.recreationConfirme) {
    return void lancerRecreation(cle, surface.lire()?.cibles ?? []);
  }
  const releve = surface.releve();
  const mode = bouton.dataset.recreation;
  const cibles = mode === 'un'
    ? (releve?.containers ?? []).filter((c) => c.name === bouton.dataset.conteneur)
    : mode === 'tous-env'
      // L'avis nomme ceux qui n'ont pas la valeur QU'ON VIENT D'ÉCRIRE.
      ? enRetardPour(releve, etat.recreationEnv.avis?.fichiers ?? [])
      : aRecreer(releve);
  declencheurRecreation = mode === 'un'
    ? `[data-recreation="un"][data-conteneur="${CSS.escape(bouton.dataset.conteneur)}"]`
    : `[data-recreation="${mode}"]`;
  surface.ecrire(preparer(cibles));
  peindre();
  // §6.22 : le focus ENTRE dans la confirmation.
  document.querySelector(`[data-recreation-confirme="${cle}"]`)?.focus();
});

// §37.6 : la collecte CESSE quand l'onglet est quitté.
window.addEventListener('hashchange', () => {
  if (location.hash.includes('/docker')) return;
  arreterDocker();
  // Y revenir doit repartir de la LISTE : retrouver un journal figé qu'on n'a
  // pas demandé ferait lire un texte périmé comme s'il était courant.
  Object.assign(etat.docker, { ouvert: null, detail: null, journaux: null,
                               confirme: null, enCours: null, issue: null });
});
window.addEventListener('pagehide', arreterDocker);

// SPK-75 · §37.4.2 RÉVISÉ : quitter l'onglet NE TERMINE PLUS la session. On s'en
// détache — le flux se coupe, la grille se démonte — et le shell continue. Le
// travail n'est plus perdu parce qu'on est allé regarder les routes du Spark.
//
// Ce que l'ancienne règle évitait — un shell root oublié — reste évité, mais par
// le widget permanent (§37.4.8) qui le garde sous les yeux sur toutes les
// routes, et par l'inactivité qui reste le filet.
//
// Fermer l'onglet du navigateur ne tue plus rien non plus : c'est exactement ce
// qui permet de RETROUVER son terminal à la reconnexion.
window.addEventListener('hashchange', () => {
  if (etat.terminal.session
      && !destinationPorteSession(location.hash, etat.server, etat.terminal.session)) {
    detacherTerminal();
  }
});
// §37.4.3 : le redimensionnement de la fenêtre se propage au Spark.
// Le `ResizeObserver` posé sur la grille xterm couvre aussi les changements de
// largeur qui ne passent pas par `window.resize` (tiroir de sessions, zoom).

function brancherPanneaux() {
  const admin = etat.admin;

  // Les trois panneaux, nommés : `[data-ouvre]` capterait aussi le déclencheur
  // du catalogue, qui vit sur une autre destination et a son propre état.
  for (const bouton of racine.querySelectorAll(
    '[data-ouvre="route"], [data-ouvre="key"], [data-ouvre="snapshot"],'
    + ' [data-ouvre="protection"], [data-ouvre="port"], [data-ouvre="recette"],'
    + ' [data-ouvre="reseau"], [data-ouvre="projets"]')) {
    bouton.addEventListener('click', () => {
      admin.open = bouton.dataset.ouvre;
      admin.refusal = null;
      admin.confirming = null;
      // SPK-214 · §82.6 : un domaine se classe à sa saisie ; une modale qui
      // s'ouvre ne garde ni le classement ni le compte rendu d'un autre.
      if (admin.open === 'route') {
        admin.externe = { ...ADMIN_VIDE.externe };
        admin.ancreEcrite = null;
      }
      peindre();
      // SPK-50 : le catalogue et les zones se lisent à l'OUVERTURE, pas au
      // chargement de l'écran — interroger un fournisseur extérieur à chaque
      // affichage d'un Spark rendrait le détail tributaire d'un service dont il
      // n'a pas besoin.
      if (admin.open === 'recette') chargerRecettes();
      // Le focus entrant appartient à `brancherModale` (§6.27).
    });
  }
  // SPK-78 · §38.9.1 : relire la zone, à la demande. C'est une lecture chez le
  // fournisseur, pas un rafraîchissement d'affichage — elle ne part donc pas
  // toute seule.
  racine.querySelector('[data-verifier-recette]')
    ?.addEventListener('click', verifierRecette);
  // SPK-89 · §18.3 ter : corriger la cible d'une route. Les valeurs viennent de
  // la route AFFICHÉE, jamais de champs vides : faire ressaisir de mémoire ce
  // qui est déjà à l'écran invite à se tromper.
  for (const bouton of racine.querySelectorAll('[data-modifie-route]')) {
    bouton.addEventListener('click', () => {
      const domaine = bouton.dataset.modifieRoute;
      const route = (etat.detail?.routes ?? []).find((r) => r.domain === domaine);
      if (!route) return;
      admin.editing = domaine;
      admin.open = null;
      admin.refusal = null;
      admin.values.route_port = route.target_port;
      admin.values.route_tls = Boolean(route.tls);
      admin.externe = { ...ADMIN_VIDE.externe };
      admin.ancreEcrite = null;
      peindre();
      // SPK-214 · §82.7 : une route sur un domaine tenu ailleurs porte son ancre
      // dans cette même modale. Le classement se relit : il ne se suppose pas.
      if (admin.dnsRoutes?.etats?.[domaine]?.externe) {
        releverExterne(domaine, { ancreActuelle: route.dns_anchor ?? null });
      }
    });
  }
  // SPK-214 · §82.7 : le geste d'ancre d'une ligne — « Rattacher une ancre »,
  // « Reposer l'ancre », « Ancre DNS » — ouvre la même modale, l'ancre au focus.
  for (const bouton of racine.querySelectorAll('[data-ancre-route]')) {
    bouton.addEventListener('click', async () => {
      const domaine = bouton.dataset.ancreRoute;
      const route = (etat.detail?.routes ?? []).find((r) => r.domain === domaine);
      if (!route) return;
      admin.editing = domaine;
      admin.open = null;
      admin.refusal = null;
      admin.values.route_port = route.target_port;
      admin.values.route_tls = Boolean(route.tls);
      admin.externe = { ...ADMIN_VIDE.externe };
      admin.ancreEcrite = null;
      peindre();
      await releverExterne(domaine, { ancreActuelle: route.dns_anchor ?? null });
      racine.querySelector('#ancre-libelle')?.focus();
    });
  }
  // SPK-214 · §82.3 : la consigne se copie, et « copiée » ne s'écrit qu'après
  // l'accord du presse-papier (SPK-DS-42).
  for (const bouton of racine.querySelectorAll('[data-copie-consigne]')) {
    bouton.addEventListener('click', () => copierConsigne(bouton.dataset.copieConsigne));
  }
  const formulaireEdition = racine.querySelector('[data-modale="route-edition"]');
  if (formulaireEdition) {
    for (const controle of formulaireEdition.querySelectorAll('input, select')) {
      if (controle.readOnly) continue;
      controle.addEventListener('input', () => {
        // SPK-214 : l'ancre est du TEXTE ; seul le port est un nombre.
        admin.values[controle.name] = controle.type === 'checkbox' ? controle.checked
          : controle.type === 'number' ? Number(controle.value) : controle.value;
      });
      if (['ancre_zone', 'ancre_libelle'].includes(controle.name)) {
        controle.addEventListener('change', () => lireApercuAncre());
      }
    }
    formulaireEdition.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      corrigerRoute();
    });
    racine.querySelector('[data-annule-modale="route-edition"]')
      ?.addEventListener('click', () => { admin.editing = null; peindre(); });
  }
  // SPK-57 · §49 : la modale des quotas. Elle a son propre état parce que son
  // SUJET est la section « Ressources » et non les panneaux d'administration —
  // les mêler ferait qu'ouvrir l'une fermerait l'autre (§6.27).
  racine.querySelector('[data-ouvre="quotas"]')?.addEventListener('click', () => {
    const q = etat.quotas;
    q.open = true;
    q.refusal = null;
    // Les valeurs viennent du Spark AFFICHÉ, jamais de champs vides : faire
    // ressaisir de mémoire ce qui est déjà à l'écran invite à se tromper d'ordre
    // de grandeur, et c'est précisément ce qu'un quota ne pardonne pas.
    // SPK-144 · §49.2 bis : EXACTES, et retenues pour n'envoyer que ce qui change.
    q.values = valeursDesQuotas(etat.spark);
    q.origine = { ...q.values };
    peindre();
    // Le focus entrant, `Échap` et la restitution du focus sont tenus par
    // `brancherModale` (§6.27).
  });

  // SPK-58 · §43 : les deux sections de la facette Environnement. Elles ont leur
  // propre état, comme les quotas et pour le même motif : leur SUJET est la
  // section, pas les panneaux d'administration (§6.27).
  for (const bouton of racine.querySelectorAll('[data-ouvre-env]')) {
    bouton.addEventListener('click', () => {
      const e = etat.envUi;
      e.open = bouton.dataset.ouvreEnv;
      e.refusal = null;
      // Champs VIDES, et c'est voulu : on pose une variable neuve, on ne
      // modifie pas celle d'à côté. Pré-remplir ferait croire qu'on édite.
      e.values = { name: '', value: '', secret: false };
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-env-retire]')) {
    bouton.addEventListener('click', () => retirerEnv(
      bouton.dataset.envRetire, bouton.dataset.envPortee));
  }
  for (const bouton of racine.querySelectorAll('[data-env-decocher]')) {
    bouton.addEventListener('click', () => changerSelectionEnv(
      bouton.dataset.envDecocher, false));
  }
  for (const caseACocher of racine.querySelectorAll('[data-descend]')) {
    caseACocher.addEventListener('change', () => changerSelectionEnv(
      caseACocher.dataset.descend, caseACocher.checked));
  }
  // SPK-103 · §43.11 : la frappe restreint la facette entière. Elle ne part
  // nulle part — ni au serveur, ni dans l'adresse.
  brancherRechercheEnv('#env-recherche', etat.envUi);
  for (const niveau of ['forge', 'spark']) {
    const formulaire = racine.querySelector(`[data-modale="env-${niveau}"]`);
    if (!formulaire) continue;
    for (const controle of formulaire.querySelectorAll('input')) {
      controle.addEventListener('input', () => {
        // Sans repeindre : `innerHTML` arracherait le focus en cours de frappe
        // (§14.3).
        const champ = { env_name: 'name', env_value: 'value',
                        env_secret: 'secret' }[controle.name];
        if (champ) {
          etat.envUi.values[champ] =
            controle.type === 'checkbox' ? controle.checked : controle.value;
        }
      });
    }
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      poserEnv(niveau);
    });
  }

  const quotas = racine.querySelector('[data-modale="quotas"]');
  if (quotas) {
    for (const controle of quotas.querySelectorAll('input')) {
      controle.addEventListener('input', () => {
        // On ne repeint PAS à chaque frappe : `innerHTML` reconstruirait la
        // modale et arracherait le focus au clavier (§14.3).
        etat.quotas.values[CLES_QUOTA[controle.name] ?? controle.name] = controle.value;
        rafraichirQuota(quotas, controle, NOMS_QUOTA[controle.name] ?? controle.name);
      });
    }
    // Le MODE, lui, repeint : il décide des champs affichés, et en laisser
    // saisir qui seront ignorés serait un contrôle mort (§1.4). C'est un
    // `select`, donc le focus se replace dessus sans être arraché en cours de
    // frappe — le motif du §14.3 ne s'applique pas ici.
    const modeCpu = quotas.querySelector('[name="cpu_mode"]');
    modeCpu?.addEventListener('change', () => {
      etat.quotas.values.cpu_mode = modeCpu.value;
      peindre();
      racine.querySelector('[name="cpu_mode"]')?.focus();
    });
    quotas.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      appliquerQuotas();
    });
  }

  // L'annulation et `Échap` sont tenus par `brancherModale` (§6.27) : un seul
  // endroit pour un seul contrat.
  for (const bouton of racine.querySelectorAll('[data-annule]')) {
    bouton.addEventListener('click', () => {
      admin.confirming = null;
      admin.refusal = null;
      peindre();
    });
  }

  const formulaire = racine.querySelector(
    '[data-modale="route"], [data-modale="key"], [data-modale="snapshot"],'
    + ' [data-modale="protection"], [data-modale="dns"], [data-modale="port"],'
    + ' [data-modale="recette"], [data-modale="reseau"], [data-modale="projets"]');
  if (formulaire) {
    for (const controle of formulaire.querySelectorAll('input, select')) {
      controle.addEventListener('input', () => {
        admin.values[controle.name] =
          controle.type === 'checkbox' ? controle.checked
          : controle.type === 'number' ? Number(controle.value)
          : controle.value;
        // SPK-111 · §59.4 : les textes de la modale du port suivent la portée —
        // comme les champs de la création suivent le mode CPU. La saisie vit
        // dans l'état, le focus revient au sélecteur (§14.3, §25.2).
        if (controle.name === 'scope') { peindre(); return; }
        // SPK-47 · §38.3 : l'aperçu de l'enregistrement suit la saisie. On le
        // met à jour SUR PLACE : repeindre à chaque frappe déplacerait le
        // curseur, et un aperçu figé montrerait une valeur qui ne sera pas
        // écrite. Mesuré par le parcours E2E.
        const vue = racine.querySelector('#dns-apercu');
        if (vue) vue.textContent = apercu(admin.dns.domain, admin.values);
      });
      // Le changement de ZONE vise un autre enregistrement : on relit ce qui est
      // en place. `change` et non `input` — une frappe dans l'adresse ne doit pas
      // déclencher une requête par caractère.
      if (controle.name === 'dns_zone') {
        controle.addEventListener('change', () => lireEffetDns());
      }
      if (controle.name === 'dns_address') {
        controle.addEventListener('change', () => lireEffetDns());
      }
      // SPK-214 · §82.6 : le domaine se CLASSE à son changement — géré, externe
      // ou indéterminé —, et l'ancre relit son aperçu. `change`, pas `input` :
      // une requête par caractère ne dirait rien de plus.
      if (formulaire.dataset.modale === 'route' && controle.name === 'domain') {
        controle.addEventListener('change', () => releverExterne(admin.values.domain));
      }
      if (['ancre_zone', 'ancre_libelle'].includes(controle.name)) {
        controle.addEventListener('change', () => lireApercuAncre());
      }
      // SPK-50 : changer de recette, de zone ou d'un paramètre relit l'aperçu.
      if (['recette', 'recette_zone'].includes(controle.name)) {
        controle.addEventListener('change', () => { peindre(); lireApercuRecette(); });
      }
    }
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      const quoi = formulaire.dataset.modale;
      if (quoi === 'route') return declarerRoute();
      if (quoi === 'key') return autoriserCle();
      if (quoi === 'snapshot') return prendreInstantane();
      if (quoi === 'protection') return basculerProtection();
      if (quoi === 'dns') return poserEnregistrementDns();
      if (quoi === 'port') return publierPort();
      if (quoi === 'recette') return ecrireRecette();
      if (quoi === 'reseau') return attacherReseau();
      if (quoi === 'projets') return rangerSpark();
    });
  }

  // Demandes de confirmation : elles n'appellent rien, elles ouvrent le bloc.
  const demande = (attribut, kind) => {
    for (const bouton of racine.querySelectorAll(`[data-${attribut}]`)) {
      bouton.addEventListener('click', () => {
        admin.confirming = { kind, id: bouton.getAttribute(`data-${attribut}`) };
        admin.refusal = null;
        peindre();
        // §6.22 : le focus entre dans la confirmation — sur son bouton
        // d'engagement, destructif ou non (SPK-DS-09 : détacher interrompt,
        // il ne détruit pas).
        racine.querySelector('.confirmation .bouton--destructif, .confirmation .bouton')?.focus();
      });
    }
  };
  // SPK-47 · §38 : « DNS » ouvre une modale portant sur CETTE route. Le domaine
  // n'est pas saisi, il est repris de la route ; l'adresse est pré-remplie avec
  // celle du serveur courant, qui EST la Forge.
  // SPK-50 · §38.6 : les paramètres d'une recette sont DYNAMIQUES — ils
  // dépendent de la recette choisie —, d'où `data-param` plutôt qu'un `name`
  // fixe. Sans ces écoutes, l'aperçu restait sur « Aucun domaine fourni » quoi
  // qu'on saisisse. Mesuré par le parcours E2E.
  // @spec docs/BACKLOG.md#SPK-153 · docs/DAT.md §38.6.4 · SPK-DS-39 : une case
  // porte `checked`, pas `value` — sa `value` vaut « on » cochée ou non. Elle
  // part en booléen, seule forme que l'hôte accepte, et son `change`, immédiat,
  // relit l'aperçu.
  const valeurDe = (controle) => (controle.type === 'checkbox'
    ? controle.checked : controle.value);
  for (const controle of racine.querySelectorAll('[data-param]')) {
    const retenir = () => {
      admin.values.recette_params = { ...admin.values.recette_params,
                                      [controle.dataset.param]: valeurDe(controle) };
    };
    controle.addEventListener('input', retenir);
    controle.addEventListener('change', () => {
      retenir();
      lireApercuRecette();
    });
  }

  for (const bouton of racine.querySelectorAll('[data-dns-route]')) {
    bouton.addEventListener('click', () => ouvrirDns(bouton.dataset.dnsRoute));
  }

  demande('retire-route', 'route');
  demande('retire-port', 'port');
  // SPK-110 · §58.4 : détacher d'un réseau privé se confirme dans le flux.
  demande('detache-reseau', 'reseau');
  demande('restaure', 'snapshot-restore');
  demande('supprime-instantane', 'snapshot-delete');

  const geste = (attribut, action) => {
    for (const bouton of racine.querySelectorAll(`[data-${attribut}]`)) {
      bouton.addEventListener('click', () => action(bouton.getAttribute(`data-${attribut}`)));
    }
  };
  // @spec docs/BACKLOG.md#SPK-139 · docs/DESIGN_SYSTEM_APP.md SPK-DS-36 : le
  // refus de ces deux gestes se lit dans la ligne de la route — ils
  // partageaient le panneau de la modale, fermée à ce moment-là.
  // Le focus revient au bouton de la ligne qui reste : la confirmation, elle,
  // s'est refermée (§14.3).
  const refuseDansLaLigne = (domaine, resultat, bouton) => {
    if (resultat?.ok) return;
    racine.querySelector(`[data-${bouton}="${CSS.escape(domaine)}"]`)?.focus();
  };
  geste('confirme-route', async (domaine) => refuseDansLaLigne(domaine,
    await agir('route-ligne', () => appel('DELETE', `/v1/ingress/${encodeURIComponent(domaine)}`),
               { cible: domaine }), 'retire-route'));
  // SPK-130 · §18.7 : relire DNS, Caddy et certificats, sans quitter la page.
  geste('reverifie-routes', () => {
    chargerEtatDnsRoutes(etat.detail?.routes ?? []);
    chargerDiagnosticRoutes();
  });
  geste('reapplique', async (domaine) => refuseDansLaLigne(domaine,
    await agir('route-ligne', () => appel('POST', '/v1/ingress/reconcile'), { cible: domaine }),
    'reapplique'));
  // SPK-112 · §18.3 quater : la sortie de la pastille « sans TLS ».
  geste('active-tls', (domaine) => activerTls(domaine));
  // §35.2 : révoquer n'est jamais refusé par la protection. Le premier appel
  // peut rendre la liste NOMMÉE des Sparks protégés touchés ; le second porte
  // l'acceptation. Aucun mot de passe, et aucune protection levée.
  const revoquer = (label, accepte) => agir('key', () => appel(
    'DELETE',
    `/v1/sparks/${encodeURIComponent(etat.spark.name)}/ssh-keys/${encodeURIComponent(label)}`,
    accepte ? { accept_protected: true } : null,
  )).then((resultat) => {
    if (!resultat.ok && etat.admin.refusal?.protected_sparks) {
      // L'étiquette n'est pas dans la réponse : le bouton d'acceptation doit
      // pourtant savoir QUELLE clé il révoque.
      etat.admin.refusal.label = label;
      peindre();
    }
    return resultat;
  });
  geste('revoque', (label) => revoquer(label, false));
  // L'acceptation n'est atteignable qu'APRÈS le refus, comme au §26.5.
  geste('accepte-protege', (label) => revoquer(label, true));
  geste('confirme-suppression', (nom) =>
    agir('snapshot', () => appel('DELETE',
      `/v1/sparks/${encodeURIComponent(etat.spark.name)}/snapshots/${encodeURIComponent(nom)}`)));
  // SPK-111 · §59.4 : la clé porte la portée — un lien se retire par son réseau.
  geste('confirme-port', (cle) => {
    const [portee, port] = String(cle).includes(':') ? String(cle).split(':') : ['internet', String(cle)];
    return agir('port', () => appel('DELETE', portee === 'internet'
      ? `/v1/ports/${encodeURIComponent(port)}`
      : `/v1/networks/${encodeURIComponent(portee)}/links/${encodeURIComponent(port)}`));
  });
  geste('confirme-detachement', (reseau) =>
    agir('reseau', () => appel('DELETE',
      `/v1/networks/${encodeURIComponent(reseau)}/members/${encodeURIComponent(etat.spark.name)}`)));
  geste('confirme-restauration', (nom) => restaurer(nom, false));
  // §26.5 : l'acceptation de la perte n'est atteignable qu'APRÈS le refus.
  geste('accepte-perte', (nom) => restaurer(nom, true));

  // SPK-74 · §17.5 : l'identité que le Spark présente.
  const identite = etat.identite;
  for (const bouton of racine.querySelectorAll('[data-identite-relire]')) {
    bouton.addEventListener('click', () => releverIdentite());
  }
  for (const bouton of racine.querySelectorAll('[data-identite-creer]')) {
    bouton.addEventListener('click', () => creerIdentite(false));
  }
  for (const bouton of racine.querySelectorAll('[data-identite-copie]')) {
    bouton.addEventListener('click', () => copierIdentite());
  }
  // SPK-178 · §71 : le dépôt GitHub de ce Spark.
  const depot = etat.depotCle;
  racine.querySelector('[data-depot-form]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    verifierCle();
  });
  // La frappe ne repeint PAS : `innerHTML` arracherait le focus au clavier (§14.3).
  racine.querySelector('[data-depot-champ]')?.addEventListener('input', (e) => {
    depot.repository = e.target.value;
  });
  racine.querySelector('[data-depot-ecriture]')?.addEventListener('change', (e) => {
    depot.ecriture = e.target.checked;
    depot.confirming = null;
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-depot-relire]')) {
    bouton.addEventListener('click', () => releverGithub(true));
  }
  for (const bouton of racine.querySelectorAll('[data-depot-poser]')) {
    bouton.addEventListener('click', () => {
      // L'écriture élargit ce que la cellule peut faire du dépôt : elle se confirme.
      if (depot.ecriture) {
        depot.confirming = 'ecriture';
        depot.info = null;
        depot.erreur = null;
        peindre();
        focaliserDepot('.depot-cle .confirmation button');
      } else {
        poserCle();
      }
    });
  }
  for (const bouton of racine.querySelectorAll('[data-depot-poser-confirme]')) {
    bouton.addEventListener('click', () => poserCle());
  }
  for (const bouton of racine.querySelectorAll('[data-depot-retirer]')) {
    bouton.addEventListener('click', () => {
      depot.confirming = 'retirer';
      // Le succès du geste précédent ne se lit pas sous la question suivante.
      depot.info = null;
      depot.erreur = null;
      peindre();
      // §6.22 : le focus ENTRE dans la confirmation.
      focaliserDepot('.depot-cle .confirmation button');
    });
  }
  for (const bouton of racine.querySelectorAll('[data-depot-retire-confirme]')) {
    bouton.addEventListener('click', () => retirerCle());
  }
  for (const bouton of racine.querySelectorAll('[data-depot-annule]')) {
    bouton.addEventListener('click', () => {
      const etait = depot.confirming;
      depot.confirming = null;
      peindre();
      // §6.22 : l'annulation rend le focus au déclencheur.
      focaliserDepot(etait === 'retirer' ? '[data-depot-retirer]' : '[data-depot-poser]');
    });
  }
  // SPK-85 · §44.9.5 : le dossier de déploiement. Le texte est DÉJÀ chargé —
  // le clic ne déclenche donc aucune requête, et le presse-papier reçoit
  // l'écriture dans l'activation du geste.
  for (const bouton of racine.querySelectorAll('[data-dossier-copie]')) {
    bouton.addEventListener('click', () => copierDossier());
  }
  // SPK-154 · §44.9.8 : les commandes SSH de la section Accès, une par porte.
  for (const bouton of racine.querySelectorAll('[data-ssh-copie]')) {
    bouton.addEventListener('click', () => copierCommandeSsh(bouton.dataset.sshCopie));
  }
  // SPK-105 · §55.9 : les propositions venues de la cellule.
  //
  // Les cases sont retenues SANS repeindre : reconstruire le tableau à chaque
  // clic ferait perdre le focus au clavier (§14.3). Seul le compteur du bouton
  // est mis à jour à la main.
  const majCompteur = (kind) => {
    const bloc = racine.querySelector(`[data-proposition="${kind}"]`);
    const bouton = bloc?.querySelector('[data-sugg-appliquer]');
    if (!bouton) return;
    const gardees = bloc.querySelectorAll('[data-sugg-garder]:checked').length;
    // SPK-107 · §55.9.1 : une ligne retenue dont la valeur est DEMANDÉE et
    // toujours vide interdit le geste, et le dit à côté du bouton. Le compte se
    // relit de l'état, seul endroit où la saisie et les exclusions sont à jour.
    const suggestion = etat.propositions.items.find((x) => x.kind === kind);
    const attente = lignesEnAttente(
      kind, comprendre(suggestion).entrees, etat.propositions);
    const indication = bloc.querySelector(`[data-sugg-attente="${kind}"]`);
    if (indication) {
      indication.textContent = attente.length
        ? `${attente.length} valeur(s) demandée(s) encore vide(s) : `
          + `${attente.map((e) => e.nom).join(', ')}. Complétez ces champs, ou `
          + 'décochez ces lignes : elles resteront en attente dans la cellule.'
        : '';
    }
    bouton.disabled = gardees === 0 || attente.length > 0;
    // SPK-211 : le libellé dit aussi la recréation qui suivra (§43.7 bis.4).
    bouton.textContent = libelleAjout(kind, gardees, { ...etat.propositions,
      envDocker: etat.envDocker, gele: Boolean(etat.spark?.protected) });
  };
  for (const caseGarder of racine.querySelectorAll('[data-sugg-garder]')) {
    caseGarder.addEventListener('change', () => {
      const kind = caseGarder.dataset.suggGarder;
      const ligne = Number(caseGarder.dataset.ligne);
      etat.propositions.exclues[kind] ??= new Set();
      if (caseGarder.checked) etat.propositions.exclues[kind].delete(ligne);
      else etat.propositions.exclues[kind].add(ligne);
      majCompteur(kind);
    });
  }
  for (const caseSecret of racine.querySelectorAll('[data-sugg-secret]')) {
    caseSecret.addEventListener('change', () => {
      const kind = caseSecret.dataset.suggSecret;
      const ligne = Number(caseSecret.dataset.ligne);
      // §43.10.2 : le produit ne coche rien de lui-même au-delà de ce que le
      // CHEMIN déclare. Dès que l'exploitant touche une case, c'est SA liste
      // qui fait foi — on la matérialise en entier à ce moment-là.
      if (!etat.propositions.secrets[kind]) {
        const suggestion = etat.propositions.items.find((x) => x.kind === kind);
        etat.propositions.secrets[kind] = new Set(
          comprendre(suggestion).entrees.filter((e) => e.secret).map((e) => e.ligne));
      }
      if (caseSecret.checked) etat.propositions.secrets[kind].add(ligne);
      else etat.propositions.secrets[kind].delete(ligne);
    });
  }
  // SPK-112 · §55.9.2 : la case TLS d'une route, tenue comme la case *Secret*.
  // Rien ne se repeint : la mention de la ligne dit ce que la proposition
  // demande, et reste vraie quelle que soit la case (§14.3).
  for (const caseTls of racine.querySelectorAll('[data-sugg-tls]')) {
    caseTls.addEventListener('change', () => {
      const kind = caseTls.dataset.suggTls;
      const ligne = Number(caseTls.dataset.ligne);
      // Au premier geste, la liste de l'exploitant se matérialise en entier
      // depuis la proposition : c'est désormais elle qui fait foi.
      if (!etat.propositions.tls[kind]) {
        const suggestion = etat.propositions.items.find((x) => x.kind === kind);
        etat.propositions.tls[kind] = new Set(
          comprendre(suggestion).entrees.filter((e) => e.tls).map((e) => e.ligne));
      }
      if (caseTls.checked) etat.propositions.tls[kind].add(ligne);
      else etat.propositions.tls[kind].delete(ligne);
    });
  }
  // SPK-107 · §55.9.1 : la frappe met à jour l'état et le bouton, JAMAIS le
  // tableau — reconstruire la ligne à chaque touche ferait perdre le curseur.
  // Ce qui est tapé vit dans l'état, et survit donc au repli de la proposition.
  for (const champ of racine.querySelectorAll('[data-sugg-valeur]')) {
    champ.addEventListener('input', () => {
      const kind = champ.dataset.suggValeur;
      const ligne = Number(champ.dataset.ligne);
      etat.propositions.valeurs[kind] ??= new Map();
      // Pas de rognage : ce qui est tapé est ce qui sera écrit. Le compte des
      // lignes en attente, lui, ne se laisse pas remplir par un blanc seul.
      etat.propositions.valeurs[kind].set(ligne, champ.value);
      majCompteur(kind);
    });
  }
  for (const bouton of racine.querySelectorAll('[data-sugg-ouvrir]')) {
    bouton.addEventListener('click', () => {
      const kind = bouton.dataset.suggOuvrir;
      etat.propositions.ouvert = etat.propositions.ouvert === kind ? null : kind;
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-sugg-appliquer]')) {
    bouton.addEventListener('click', () => trancherSuggestion(
      bouton.dataset.suggAppliquer, bouton.dataset.sha, true));
  }
  // SPK-211 · §43.7 bis.4 : la case « Recréer ensuite ». Retenue SANS repeindre
  // (§14.3) ; le bouton qui écrit dit aussitôt ce qu'il fera.
  for (const caseRecreer of racine.querySelectorAll('[data-recreer-ensuite]')) {
    caseRecreer.addEventListener('change', () => {
      const id = caseRecreer.dataset.recreerEnsuite;
      if (id === 'recreer-import') {
        etat.envImport.recreer = caseRecreer.checked;
        const envoi = racine.querySelector('[data-modale="env-import"] [type="submit"]');
        if (envoi) {
          envoi.textContent = libelleImport(etat.envImport,
            { envDocker: etat.envDocker, gele: Boolean(etat.spark?.protected) });
        }
        return;
      }
      const kind = id.replace(/^recreer-/, '');
      etat.propositions.recreer ??= {};
      etat.propositions.recreer[kind] = caseRecreer.checked;
      majCompteur(kind);
    });
  }
  for (const bouton of racine.querySelectorAll('[data-sugg-refuser]')) {
    bouton.addEventListener('click', () => trancherSuggestion(
      bouton.dataset.suggRefuser, bouton.dataset.sha, false));
  }

  // SPK-104 · §54.10 : la facette Notes.
  //
  // La saisie est retenue SANS repeindre. Repeindre à chaque frappe
  // reconstruirait le `textarea` et remettrait le curseur à l'offset 0 — le
  // défaut mesuré au §14.3, qui écrivait « DATABASE » à l'envers.
  for (const zone of racine.querySelectorAll('[data-note-saisie]')) {
    zone.addEventListener('input', () => {
      etat.notes.brouillons[zone.dataset.noteSaisie] = zone.value;
      // Le bouton « Enregistrer » dépend de la saisie : on le rend utilisable
      // sans reconstruire la carte, donc sans perdre le curseur.
      const carte = zone.closest('section');
      const bouton = carte?.querySelector('[data-note-enregistrer]');
      const note = etat.notes.items.find((n) => n.id === zone.dataset.noteSaisie);
      if (bouton && note) bouton.disabled = zone.value === note.body;
    });
  }
  for (const bouton of racine.querySelectorAll('[data-note-enregistrer]')) {
    bouton.addEventListener('click', () => enregistrerNote(
      bouton.dataset.noteEnregistrer, bouton.dataset.revision));
  }
  for (const bouton of racine.querySelectorAll('[data-note-annuler]')) {
    bouton.addEventListener('click', () => {
      delete etat.notes.brouillons[bouton.dataset.noteAnnuler];
      etat.notes.issue = null;
      etat.notes.conflit = null;
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-note-reprendre]')) {
    // §54.10 : repartir du texte courant après un refus de révision. On NE
    // l'enregistre pas d'office — c'est une reprise de saisie, pas une décision.
    bouton.addEventListener('click', () => {
      const id = bouton.dataset.noteReprendre;
      etat.notes.brouillons[id] = etat.notes.conflit?.note?.body ?? '';
      etat.notes.conflit = null;
      etat.notes.issue = null;
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-note-accepter]')) {
    bouton.addEventListener('click', () => trancherProposition(
      bouton.dataset.noteAccepter, bouton.dataset.sha, true));
  }
  for (const bouton of racine.querySelectorAll('[data-note-refuser]')) {
    bouton.addEventListener('click', () => trancherProposition(
      bouton.dataset.noteRefuser, bouton.dataset.sha, false));
  }
  for (const bouton of racine.querySelectorAll('[data-notes-relire]')) {
    bouton.addEventListener('click', async () => {
      await chargerNotes(etat.spark.name);
      peindre();
    });
  }
  // @spec docs/BACKLOG.md#SPK-131 · docs/DAT.md §55.9.3 · docs/DESIGN_SYSTEM.md
  //       §6.29, §14.3 — un repli de lignes identiques se déplie SANS repeindre.
  // Repeindre reconstruirait la carte et arracherait le focus au bouton
  // (§14.3) ; on bascule donc le `tbody` et le libellé à la main. Le bouton
  // RESTE en place et devient « Masquer ». Les deux vues — deux colonnes et une
  // — basculent ensemble : la largeur peut changer entre deux gestes.
  //
  // L'état est retenu par comparaison (`cleComparaison`) : accepter la note
  // d'à côté repeint la facette, et ne doit pas replier ce qu'on relisait.
  for (const bouton of racine.querySelectorAll('[data-comparaison-pli]')) {
    bouton.addEventListener('click', () => {
      const comparaison = bouton.closest('[data-comparaison-cle]');
      if (!comparaison) return;
      const cle = comparaison.dataset.comparaisonCle;
      const index = Number(bouton.dataset.comparaisonPli);
      const deplie = bouton.getAttribute('aria-expanded') !== 'true';
      const deplies = (etat.notes.deplies[cle] ??= new Set());
      if (deplie) deplies.add(index);
      else deplies.delete(index);
      for (const b of comparaison.querySelectorAll(
        `[data-comparaison-pli="${index}"]`)) {
        b.setAttribute('aria-expanded', String(deplie));
        b.textContent = deplie ? b.dataset.libelleMasquer : b.dataset.libelleAfficher;
      }
      for (const lignes of comparaison.querySelectorAll(
        `[data-comparaison-lignes="${index}"]`)) {
        lignes.hidden = !deplie;
      }
    });
  }
  // Le repli survit à la repeinture. On NE repeint PAS ici : `innerHTML`
  // reconstruirait la section et arracherait le focus au clavier (§14.3) — on
  // ne fait que retenir ce que l'exploitant vient d'ouvrir.
  const repliDossier = racine.querySelector('.dossier .repli');
  if (repliDossier) {
    repliDossier.addEventListener('toggle', () => {
      etat.dossier.deplie = repliDossier.open;
    });
  }
  for (const bouton of racine.querySelectorAll('[data-identite-remplacer]')) {
    bouton.addEventListener('click', () => {
      identite.confirming = 'identite';
      identite.frappe = '';
      identite.erreur = null;
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-identite-annule]')) {
    bouton.addEventListener('click', () => {
      identite.confirming = null;
      identite.frappe = '';
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-identite-remplace]')) {
    bouton.addEventListener('click', () => creerIdentite(true));
  }
  // La frappe ne repeint PAS la section : `innerHTML` arracherait le focus au
  // clavier (§14.3). Seuls l'aide et l'état du bouton suivent la saisie.
  const champFrappe = racine.querySelector('[data-frappe-identite]');
  if (champFrappe) {
    champFrappe.addEventListener('input', () => {
      identite.frappe = champFrappe.value;
      const correspond = identite.frappe === etat.spark?.name;
      const engage = racine.querySelector('[data-identite-remplace]');
      const aide = racine.querySelector('#identite-aide');
      if (engage) engage.disabled = !correspond || identite.busy;
      if (aide) {
        aide.textContent = correspond
          ? 'Le nom correspond.'
          : 'Le nom n\u2019est pas encore celui du Spark : le remplacement '
            + 'n\u2019est pas engageable.';
      }
    });
  }
}

/**
 * Un geste RELAYÉ vers la Forge, dont on retient s'il est parti SIGNÉ.
 *
 * @spec docs/BACKLOG.md#SPK-40 · docs/DAT.md §36.10.9 (l'échec de signature se
 *       dit dans la coquille), §36.10.1 (le geste passe quand même) ·
 *       docs/DESIGN_SYSTEM.md §25.1 (le rouge est réservé au refus du serveur)
 *
 * Tout ce qui MUTE la Forge passe par ici, et par ici seulement : sept appels
 * dispersés qui liraient chacun l'en-tête finiraient par en oublier un, et
 * l'échec y serait tu — exactement ce que le §36.10.8 interdit.
 *
 * La réponse est rendue INTACTE : l'appelant en fait ce qu'il faisait déjà, et
 * un `catch` posé derrière continue de fonctionner.
 */
async function relais(chemin, options = {}) {
  const reponse = await fetch(chemin, options);
  noterSignature(reponse);
  return reponse;
}

/**
 * Retient — ou efface — l'avertissement de signature du dernier geste.
 *
 * Il s'EFFACE de lui-même dès qu'un geste repart signé : un avertissement qui
 * survivrait à sa cause mentirait dans l'autre sens, et l'on désapprendrait à le
 * lire. Rien n'est repeint quand rien n'a changé — `peindre()` reconstruit
 * `.principal`, ce qui arracherait le focus au clavier (§14.3).
 */
function noterSignature(reponse) {
  const phrase = signatureMotifOf(reponse?.headers?.get?.('x-spark-signature-motif'));
  if (phrase === etat.signature) return;
  etat.signature = phrase;
  peindreSignature();
}

/** Du nom d'un champ de la modale vers sa clé d'état (SPK-57). Les unités font
 *  partie du nom d'état : « memory_gib » dit ce qu'on y met, « memory » non. */
const CLES_QUOTA = {
  memory: 'memory_gib', storage: 'storage_gib', network: 'network_mbps', burst: 'burst_mbps',
};

/** Du nom du contrôle vers la définition visuelle partagée avec la création. */
const NOMS_QUOTA = {
  memory: 'memory_gib', storage: 'storage_gib', network: 'network_mbit', burst: 'burst_mbit',
};

/**
 * Applique les nouveaux quotas d'un Spark (SPK-57, docs/DAT.md §49).
 *
 * @spec docs/BACKLOG.md#SPK-57 · docs/DAT.md §49.2 (registre puis cellule),
 *       §49.3 (un refus de rétrécissement n'est pas un refus d'admission) ·
 *       docs/DESIGN_SYSTEM.md §6.27 (le refus s'affiche DANS la modale et
 *       n'efface aucune saisie), §1.3 (pas de succès simulé)
 * @spec docs/BACKLOG.md#SPK-142 · docs/DAT.md §49.7 (la réservation et le
 *       plafond réseau, envoyés séparément ; le code reçu quand la Forge ne
 *       donne pas de raison) · docs/DESIGN_SYSTEM_APP.md SPK-DS-37
 * @spec docs/BACKLOG.md#SPK-144 · docs/DAT.md §49.2 bis (seuls les réglages
 *       changés partent)
 *
 * **Le refus reste dans la modale**, avec la saisie intacte : une modale qui se
 * refermerait sur un refus ferait perdre le travail ET cacherait la raison.
 */
/**
 * Pose une variable d'environnement (SPK-58, docs/DAT.md §43.9.5).
 *
 * Le refus reste DANS la modale, sans effacer la saisie (§6.27) : une modale qui
 * se refermerait ferait perdre le travail ET cacherait la raison.
 */
async function poserEnv(niveau) {
  const e = etat.envUi;
  e.busy = true;
  e.refusal = null;
  peindre();

  const nom = String(e.values.name || '').trim();
  const chemin = niveau === 'forge'
    ? `/v1/env/${encodeURIComponent(nom)}`
    : `/v1/sparks/${encodeURIComponent(etat.spark.name)}/env/${encodeURIComponent(nom)}`;

  // §18 : un échec ne se PERD pas. Sans ce filet, une promesse qui rejette —
  // réseau coupé, relais absent, corps illisible — laisserait la modale sur
  // « Envoi… » indéfiniment : le geste paraîtrait en cours alors que plus rien
  // ne court. Le gestionnaire de submit n'attend pas cette promesse, donc rien
  // d'autre ne rattraperait le rejet.
  let vu;
  try {
    vu = await appel('PUT', chemin,
                     { value: e.values.value, secret: Boolean(e.values.secret) });
  } catch (erreur) {
    e.busy = false;
    e.refusal = { niveau, message: `La requête n’a pas abouti : ${erreur.message}` };
    return peindre();
  }
  e.busy = false;

  if (!vu.ok) {
    e.refusal = { niveau,
                  message: vu.corps?.detail?.message ?? 'Le serveur a refusé cette variable.' };
    return peindre();
  }
  // §1.3 : rien n'est présenté comme réussi avant que la Forge ne l'ait rendu.
  e.open = false;
  // SPK-211 · §43.7 bis.4 : l'avis nomme les conteneurs qui n'ont pas encore
  // cette valeur. Une variable devenue secrète change les DEUX fichiers.
  if (niveau === 'spark') {
    const avant = (etat.detail?.env ?? []).find((x) => x.name === nom && x.scope === 'spark');
    const secret = Boolean(e.values.secret);
    annoncerEcriture([fichierDe(secret), ...(avant && avant.is_secret !== secret
      ? [fichierDe(avant.is_secret)] : [])]);
  }
  await router();
}

/** Retire une entrée. Le geste est réversible : on la repose (§6.24). */
async function retirerEnv(nom, portee) {
  const chemin = portee === 'forge'
    ? `/v1/env/${encodeURIComponent(nom)}`
    : `/v1/sparks/${encodeURIComponent(etat.spark.name)}/env/${encodeURIComponent(nom)}`;
  let vu;
  try {
    vu = await appel('DELETE', chemin);
  } catch (erreur) {
    etat.envUi.refusal = { niveau: portee,
                           message: `La requête n’a pas abouti : ${erreur.message}` };
    return peindre();
  }
  if (!vu.ok) {
    etat.envUi.refusal = { niveau: portee,
                           message: vu.corps?.detail?.message ?? 'Le serveur a refusé ce retrait.' };
    return peindre();
  }
  // SPK-211 · §43.7 bis.4 : retirer est une écriture comme une autre.
  if (portee === 'spark') {
    const retiree = (etat.detail?.env ?? []).find((x) => x.name === nom && x.scope === 'spark');
    annoncerEcriture([fichierDe(Boolean(retiree?.is_secret))]);
  }
  await router();
}

/**
 * Coche ou décoche une entrée du catalogue pour CE Spark (SPK-64, §43.6).
 *
 * La case ne décide rien seule : le registre applique la sélection puis réécrit
 * les fichiers de la cellule (§43.2). Après sa réponse, on relit donc le détail
 * complet, plutôt que de conserver une coche optimiste qui pourrait mentir.
 */
async function changerSelectionEnv(nom, coche) {
  const chemin = `/v1/sparks/${encodeURIComponent(etat.spark.name)}`
    + `/env/selection/${encodeURIComponent(nom)}`;
  let vu;
  try {
    vu = await appel(coche ? 'POST' : 'DELETE', chemin);
  } catch (erreur) {
    etat.envUi.refusal = { niveau: 'selection',
                           message: `La requête n’a pas abouti : ${erreur.message}` };
    return peindre();
  }
  if (!vu.ok) {
    etat.envUi.refusal = { niveau: 'selection',
                           message: vu.corps?.detail?.message
                             ?? 'Le serveur a refusé cette sélection.' };
    return peindre();
  }
  etat.envUi.refusal = null;
  // SPK-211 · §43.7 bis.4 : cocher ou décocher change ce que la cellule reçoit.
  const entree = (etat.detail?.catalogue ?? []).find((x) => x.name === nom);
  annoncerEcriture([fichierDe(Boolean(entree?.is_secret))]);
  await chargerDetail(etat.spark.name, etat.facette);
}

async function appliquerQuotas() {
  const q = etat.quotas;
  q.busy = true;
  q.refusal = null;
  peindre();

  // SPK-144 · §49.2 bis : les réglages CHANGÉS, et eux seuls (`corpsDesQuotas`).
  const corps = corpsDesQuotas(q.origine ?? valeursDesQuotas(etat.spark), q.values);

  const vu = await appel('PATCH', `/v1/sparks/${encodeURIComponent(etat.spark.name)}`, corps);
  q.busy = false;

  if (!vu.ok) {
    // Le runtime NOMME ses refus : « pas la place » et « ce que vous retirez est
    // utilisé » ne se disent pas pareil (§49.3). Les remplacer par un code HTTP
    // ferait deviner lequel des deux on a reçu.
    // SPK-142 · §49.7 : une réponse sans raison lisible — un `500`, un relais
    // muet — n'est pas un refus. On dit le code reçu, on n'invente pas de cause.
    q.refusal = vu.corps?.detail?.message ?? vu.corps?.message
      ?? `La Forge a répondu ${vu.statut ?? '?'} sans donner de raison.`;
    return peindre();
  }

  // §1.3 : rien n'est présenté comme réussi avant que la Forge ne l'ait rendu.
  // Le champ `applied` distingue « en vigueur » de « promis » (§49.2) ; on relit
  // donc l'état RÉEL plutôt que d'afficher ce qu'on a envoyé.
  q.open = false;
  await router();
}

/** Appel d'écriture. Rend toujours `{ ok, corps }` : un refus est une réponse,
 *  pas une exception à faire remonter jusqu'à l'écran d'erreur global. */
async function appel(methode, chemin, corps = null) {
  const reponse = await relais(
    `/api${chemin}${chemin.includes('?') ? '&' : '?'}server=${encodeURIComponent(etat.server)}`,
    // SPK-118 · §63.2 : le type est déclaré MÊME sans corps — l'hôte refuse
    // toute écriture qui ne l'annonce pas.
    { method: methode, headers: { 'content-type': 'application/json' },
      ...(corps ? { body: JSON.stringify(corps) } : {}) });
  let rendu = null;
  try { rendu = await reponse.json(); } catch { /* corps vide */ }
  return { ok: reponse.ok, statut: reponse.status, corps: rendu };
}

/**
 * Exécute un geste, puis RELIT l'état (§26.6). Aucun optimisme d'interface :
 * ces gestes touchent au réseau et au disque, et un état relu vaut mieux qu'un
 * état deviné.
 */
async function agir(panneau, operation, { ferme = true, cible = null } = {}) {
  etat.admin.busy = true;
  peindre();
  let resultat;
  try {
    resultat = await operation();
  } catch (erreur) {
    resultat = { ok: false, corps: { detail: { message: erreur.message } } };
  }
  etat.admin.busy = false;
  if (!resultat.ok) {
    const detail = resultat.corps?.detail ?? resultat.corps ?? {};
    etat.admin.refusal = {
      panel: panneau,
      // SPK-139 : la ligne d'une liste qui porte le refus, quand le geste en a une.
      ...(cible ? { target: cible } : {}),
      message: detail.message ?? 'Le serveur a refusé ce geste.',
      // §35.2 : la liste NOMMÉE des Sparks protégés voyage avec le refus, sinon
      // la confirmation ne pourrait que les compter.
      ...(detail.protected_sparks ? { protected_sparks: detail.protected_sparks } : {}),
    };
    etat.admin.confirming = null;
    peindre();
    return resultat;
  }
  etat.admin.confirming = null;
  etat.admin.refusal = null;
  if (ferme) etat.admin.open = null;
  await chargerDetail(etat.spark.name, etat.facette);
  return resultat;
}

/**
 * Arme ou lève la protection (SPK-34, docs/DAT.md §35.5).
 *
 * Une seule modale pour les deux sens : ce qui change est le titre du bouton et
 * la méthode, jamais la surface. Lever DÉSARME durablement — il n'y a pas de
 * fenêtre de temps à surveiller (§35.4).
 */
async function basculerProtection() {
  const arme = Boolean(etat.spark?.protected);
  const mot = etat.admin.values.password;
  const resultat = await agir('protection', () =>
    appel(arme ? 'DELETE' : 'POST',
          `/v1/sparks/${encodeURIComponent(etat.spark.name)}/protection`,
          { password: mot }));
  // Le mot de passe ne SURVIT PAS au geste, réussi ou refusé : le garder en
  // mémoire de l'écran le laisserait dans un champ que la modale suivante
  // rouvrirait pré-rempli.
  etat.admin.values.password = '';
  return resultat;
}

/**
 * Un domaine tenu ailleurs (SPK-214) : classement, aperçu de l'ancre, et pose.
 *
 * @spec docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.6 (l'assistant : classer,
 *       demander l'ancre, montrer ce qui sera écrit ; la route d'abord, l'ancre
 *       ensuite ; ce qui n'a pas été montré n'est pas écrit), §82.7 (rattacher,
 *       changer, reposer l'ancre) · docs/DESIGN_SYSTEM.md §6.27, §14.3 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-64, SPK-DS-38
 */
let releveExterneEnCours = null;

/**
 * Laisse le geste en cours se terminer avant de repeindre.
 *
 * Le classement et l'aperçu partent d'un `change`, que le navigateur émet
 * PENDANT que le focus quitte le champ. Repeindre à cet instant rendait le focus
 * au champ quitté, et la frappe suivante s'y versait : la campagne déclarait
 * « 8080boutique.exemple.test » (DESIGN_SYSTEM §14.3). Ce n'est pas une attente
 * minutée : la tâche suivante, et rien de plus.
 */
const apresLeGeste = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Repeint le SEUL bloc « Tenu hors du compte » de la modale ouverte, sur place.
 *
 * Le classement et l'aperçu arrivent pendant qu'on saisit ailleurs — le port,
 * typiquement. Repeindre toute la modale rendait le focus au bon champ, mais pas
 * son curseur : un champ numérique n'en expose pas, et « 30 » puis « 00 »
 * donnaient « 0030 ». Mesuré en E2E. Même motif que l'aperçu DNS, mis à jour
 * sur place (§14.3). Sans bloc à l'écran, la repeinture ordinaire.
 */
function peindreExterne() {
  const bloc = racine.querySelector('dialog.modale[open] #bloc-externe');
  if (!bloc) { peindre(); return; }
  const actif = document.activeElement;
  const dedans = bloc.contains(actif) ? identiteFocus(actif) : null;
  const curseur = dedans ? positionCurseur(actif) : null;
  bloc.innerHTML = renderExterne(etat.admin);
  for (const controle of bloc.querySelectorAll('input, select')) {
    controle.addEventListener('input', () => { etat.admin.values[controle.name] = controle.value; });
    controle.addEventListener('change', () => {
      etat.admin.values[controle.name] = controle.value;
      lireApercuAncre();
    });
  }
  if (dedans) {
    const rendu = racine.querySelector(dedans);
    rendu?.focus();
    restaurerCurseur(rendu, curseur);
  }
}

const cleAncre = (values) => `${values.ancre_zone ?? ''}|${String(values.ancre_libelle ?? '').trim().toLowerCase()}`;

/** La zone la plus spécifique de `zones` qui contienne `nom`, et son libellé. */
function decouperAncre(nom, zones = []) {
  const n = String(nom ?? '').toLowerCase();
  const zone = zones.filter((z) => n === z || n.endsWith(`.${z}`))
    .sort((a, b) => b.length - a.length)[0] ?? '';
  return { zone, libelle: zone && n !== zone ? n.slice(0, -(zone.length + 1)) : '' };
}

function releverExterne(domaine, { ancreActuelle = null } = {}) {
  const admin = etat.admin;
  const d = String(domaine ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!d) {
    admin.externe = { ...ADMIN_VIDE.externe };
    peindreExterne();
    return Promise.resolve();
  }
  admin.externe = { ...ADMIN_VIDE.externe, domaine: d, chargement: true };
  const promesse = (async () => {
    await apresLeGeste();
    if (admin.externe.domaine !== d) return;
    peindreExterne();
    let corps;
    try {
      const reponse = await fetch('/api/dns/externe/releve', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ domain: d }) });
      corps = await reponse.json();
      // Un domaine mal formé (422) n'a pas de DNS à lire : c'est la déclaration
      // qui le refusera, en nommant la borne. Rien n'est dit ici.
      if (reponse.status === 422) corps = null;
      else if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    } catch (erreur) {
      if (admin.externe.domaine !== d) return;
      admin.externe = { ...ADMIN_VIDE.externe, domaine: d,
                        erreur: `Le DNS de ce domaine n'a pas pu être lu : ${erreur.message}` };
      peindreExterne();
      return;
    }
    // Une réponse pour un AUTRE domaine que celui saisi depuis n'écrase rien.
    if (admin.externe.domaine !== d) return;
    admin.externe = { ...ADMIN_VIDE.externe, domaine: d, releve: corps };
    if (corps?.mode === 'externe') {
      const choix = ancreActuelle ? decouperAncre(ancreActuelle, corps.zones)
                                  : (corps.proposition ?? { zone: '', libelle: '' });
      admin.values.ancre_zone = choix.zone;
      admin.values.ancre_libelle = choix.libelle;
    }
    peindreExterne();
    if (corps?.mode === 'externe' && admin.values.ancre_zone) await lireApercuAncre();
  })();
  releveExterneEnCours = promesse;
  return promesse;
}

async function lireApercuAncre() {
  const admin = etat.admin;
  const x = admin.externe;
  if (x.releve?.mode !== 'externe') return;
  const cle = cleAncre(admin.values);
  const domaine = x.domaine;
  admin.externe = { ...x, apercu: null, apercuPour: null, apercuErreur: null, apercuEnCours: true };
  await apresLeGeste();
  if (admin.externe.domaine !== domaine || cleAncre(admin.values) !== cle) return;
  peindreExterne();
  let corps = null;
  let erreur = null;
  try {
    const reponse = await fetch('/api/dns/externe/apercu', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: domaine, zone: admin.values.ancre_zone,
                             label: admin.values.ancre_libelle }) });
    corps = await reponse.json();
    if (!reponse.ok) erreur = corps?.message ?? `HTTP ${reponse.status}`;
  } catch (e) {
    erreur = `Aperçu impossible : ${e.message}`;
  }
  // La saisie a changé pendant la lecture : cette réponse ne la décrit plus.
  if (admin.externe.domaine !== domaine || cleAncre(admin.values) !== cle) return;
  admin.externe = { ...admin.externe, apercuEnCours: false,
                    apercu: erreur ? null : corps, apercuPour: erreur ? null : cle,
                    apercuErreur: erreur };
  peindreExterne();
}

/**
 * L'ancre à envoyer, ou le refus qui empêche d'écrire (§82.6 : ce qui n'a pas été
 * montré n'est pas écrit). `undefined` : l'ancre n'entre pas dans la requête —
 * le domaine n'est pas externe, ou aucune zone n'a été choisie. La route se
 * déclare alors sans ancre et l'écran la dit « sans ancre » : l'écran PROPOSE
 * l'ancre, il ne l'exige pas, faute de règle qu'une API puisse tenir (§82.2).
 */
async function ancreAEnvoyer(domaine, panneau) {
  const admin = etat.admin;
  const d = String(domaine ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (admin.externe.domaine !== d) await releverExterne(d);
  else if (admin.externe.chargement && releveExterneEnCours) await releveExterneEnCours;
  const x = admin.externe;
  if (x.releve?.mode !== 'externe') return { ancre: undefined };
  if (!admin.values.ancre_zone) return { ancre: undefined };
  if (!x.apercu || x.apercuPour !== cleAncre(admin.values)) {
    return { refus: "Rien n'a été écrit : l'aperçu de l'ancre ne montrait pas encore votre "
                    + 'dernière saisie. Vérifiez-le, puis recommencez.' };
  }
  return { ancre: x.apercu.anchor };
}

/** Pose l'enregistrement de l'ancre que la route déclare, et en garde le sort. */
async function poserAncre(domaine) {
  let corps = null;
  try {
    const reponse = await fetch('/api/dns/externe/ancre', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: domaine }) });
    corps = await reponse.json();
    etat.admin.ancreEcrite = reponse.ok
      ? { domain: domaine, anchor: corps.anchor, ecrite: true, consigne: corps.consigne }
      : { domain: domaine, ecrite: false, erreur: corps?.message ?? `HTTP ${reponse.status}` };
  } catch (erreur) {
    etat.admin.ancreEcrite = { domain: domaine, ecrite: false, erreur: erreur.message };
  }
  etat.admin.externe = { ...ADMIN_VIDE.externe };
  await chargerEtatDnsRoutes(etat.detail?.routes ?? []);
}

async function copierConsigne(domaine) {
  const admin = etat.admin;
  const consigne = admin.ancreEcrite?.domain === domaine ? admin.ancreEcrite.consigne
    : admin.dnsRoutes?.etats?.[domaine]?.externe?.consigne;
  if (!consigne) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('presse-papier indisponible');
    await navigator.clipboard.writeText(texteConsigne(consigne));
    admin.copieConsigne = { domain: domaine, ok: true,
                            message: 'Enregistrement copié dans le presse-papier.' };
  } catch {
    admin.copieConsigne = { domain: domaine, ok: false, message: 'Copie refusée par le navigateur : '
                            + 'sélectionnez la ligne ci-dessus pour la copier.' };
  }
  peindre();
}

async function declarerRoute() {
  const v = etat.admin.values;
  // SPK-214 · §82.6 : un domaine tenu ailleurs part AVEC son ancre, telle que
  // l'aperçu l'a montrée — ou ne part pas.
  const { ancre, refus } = await ancreAEnvoyer(v.domain, 'route');
  if (refus) {
    etat.admin.refusal = { panel: 'route', message: refus };
    peindre();
    racine.querySelector('[data-engage="route"]')?.focus();
    return;
  }
  // §26.3 : aucun contrôle d'unicité ici. Le domaine est UNIQUE en base.
  const resultat = await agir('route', () => appel('POST', '/v1/ingress', {
    spark: etat.spark.name, domain: v.domain, port: Number(v.port), tls: Boolean(v.tls),
    ...(ancre ? { dns_anchor: ancre } : {}),
  }));
  if (resultat?.ok) {
    // LA ROUTE D'ABORD, l'ancre ensuite (§38.6.4 bis) : une ancre sans route
    // pointerait vers une Forge qui ne sert pas ce nom.
    if (ancre) await poserAncre(resultat.corps?.domain ?? v.domain);
    else etat.admin.externe = { ...ADMIN_VIDE.externe };
    etat.admin.values = { ...ADMIN_VIDE.values };
    // SPK-48 · §18.3 bis : la déclaration a réussi ET elle a détourné une
    // adresse. Le serveur le dit ; l'écran doit le répéter, sinon personne ne
    // le saura. `agir` a déjà repeint, d'où ce second passage.
    etat.admin.supersedes = resultat.corps?.supersedes ?? null;
    if (etat.admin.supersedes) peindre();
  }
}

/**
 * Ouvre « Pointer le domaine » et LIT les zones du compte (SPK-47, §38.2).
 *
 * La lecture a lieu à l'ouverture, pas au chargement de l'écran : interroger un
 * fournisseur extérieur à chaque affichage d'un Spark rendrait le détail
 * tributaire d'un service dont il n'a pas besoin.
 */
async function ouvrirDns(domaine) {
  const admin = etat.admin;
  admin.open = 'dns';
  admin.refusal = null;
  admin.confirming = null;
  admin.dns = { ...ADMIN_VIDE.dns, domain: domaine, loading: true };
  // L'adresse par défaut est celle du serveur courant : c'est la Forge, et la
  // retaper de mémoire est le meilleur moyen de se tromper d'un chiffre.
  admin.values.dns_address =
    etat.servers.find((s) => s.name === etat.server)?.host ?? '';
  peindre();

  let corps;
  try {
    corps = await (await fetch('/api/dns/zones')).json();
  } catch (erreur) {
    corps = { error: 'dns_unavailable',
              message: `Fournisseur DNS injoignable : ${erreur.message}` };
  }
  // §38.1.1 : « aucun jeton » et « jeton refusé » ne sont pas le même état. Le
  // second n'appelle pas à poser un jeton — il y en a un — mais à le renouveler
  // ou à lui donner la permission que le message nomme.
  const raison = refusZones(corps);
  admin.dns = {
    ...admin.dns, loading: false,
    configured: corps.configured ?? null,
    reason: corps.configured === false ? raison : null,
    refus: corps.configured === false ? null : raison,
    zones: corps.zones ?? [],
  };
  // La zone la plus spécifique est PRÉ-CHOISIE, jamais imposée : on peut la
  // changer, et rien n'est écrit avant l'engagement.
  admin.values.dns_zone = zonePour(domaine, admin.dns.zones);
  peindre();
  await lireEffetDns();
}

/**
 * Demande ce que l'écriture ferait, SANS l'écrire (SPK-47 révisé, §38.5.2).
 *
 * C'est ce qui remplace le refus d'écrire à l'apex. On relit à chaque changement
 * de ZONE, parce que le même domaine dans une autre zone vise un autre
 * enregistrement — mais pas à chaque frappe dans l'adresse : une requête par
 * caractère saturerait le fournisseur pour ne rien apprendre de plus.
 */
async function lireEffetDns() {
  const admin = etat.admin;
  const { domain } = admin.dns;
  const v = admin.values;

  // On remplace le bloc SUR PLACE. Repeindre reconstruirait le formulaire sous
  // les doigts : le focus repartirait au premier champ, et le bouton
  // d'engagement se détacherait sous le clic. Mesuré par le parcours E2E.
  const montrer = () => {
    const bloc = racine.querySelector('#dns-effet');
    if (bloc) bloc.innerHTML = renderEffet(admin.dns);
  };

  if (!domain || !v.dns_zone || !v.dns_address) {
    admin.dns = { ...admin.dns, apercu: null, apercuEnCours: false, lu: null };
    return montrer();
  }
  // Relire des valeurs IDENTIQUES n'apprend rien et coûte une requête au
  // fournisseur. Surtout, `change` se déclenche AUSSI à la perte du focus —
  // donc au moment même où l'on clique sur le bouton d'engagement.
  const cle = `${domain}|${v.dns_zone}|${v.dns_address}`;
  if (admin.dns.lu === cle) return;

  admin.dns = { ...admin.dns, apercuEnCours: true, lu: cle };
  montrer();

  let vu = null;
  try {
    const reponse = await fetch('/api/dns/preview', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain, zone: v.dns_zone, address: v.dns_address }),
    });
    vu = reponse.ok ? await reponse.json() : null;
  } catch {
    // Ne pas avoir pu LIRE n'est pas « rien n'est là » : on n'affiche alors
    // aucun effet, plutôt qu'un « sera posé » qui pourrait être faux (§33.3).
    vu = null;
  }
  // Une réponse ARRIVÉE n'est pas forcément la réponse ATTENDUE : une première
  // lecture lente peut revenir après une seconde, et écraser un résultat plus
  // récent par un plus ancien. Mesuré contre le vrai fournisseur — l'écran
  // annonçait le remplacement de l'adresse pré-remplie, pas de celle saisie.
  if (admin.dns.lu !== cle) return;
  admin.dns = { ...admin.dns, apercu: vu, apercuEnCours: false };
  montrer();
}

/**
 * Pose l'enregistrement d'ingress (SPK-47, §38.3).
 *
 * Le résultat annonce ce qui est ÉCRIT et le délai de propagation, jamais un
 * domaine « prêt » (§38.4).
 */
async function poserEnregistrementDns() {
  const v = etat.admin.values;
  const domaine = etat.admin.dns.domain;
  const resultat = await agir('dns', async () => {
    const reponse = await fetch('/api/dns/record', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: domaine, zone: v.dns_zone, address: v.dns_address }),
    });
    const corps = await reponse.json().catch(() => null);
    // `agir` lit le refus dans `detail` : l'hôte console, lui, rend `message` à
    // plat. On l'y remet plutôt que d'apprendre deux formes à `agir`.
    return { ok: reponse.ok,
             corps: reponse.ok ? corps : { detail: { message: corps?.message ?? 'Refus du fournisseur DNS.' } } };
  });
  if (resultat?.ok) {
    etat.admin.dns = { ...etat.admin.dns, written: resultat.corps };
    // `agir` a déjà repeint en fermant la modale : sans ce second passage, ce
    // qui a été écrit ne s'afficherait qu'au prochain rendu, donc jamais.
    peindre();
  }
}

/**
 * Publie un port de la Forge vers ce Spark (SPK-49, §39).
 *
 * Aucun contrôle d'unicité ici : le port public est UNIQUE en base, et une
 * vérification d'interface ne protégerait de rien face à deux consoles.
 */
/**
 * Range ce Spark : ses projets deviennent exactement les cases cochées
 * (SPK-116, docs/DAT.md §61.3). Rien n'atteint la cellule.
 */
async function rangerSpark() {
  const projets = projetsCoches(etat.spark, etat.detail?.projets, etat.admin.values);
  const resultat = await agir('projets', () => appel('PUT',
    `/v1/sparks/${encodeURIComponent(etat.spark.name)}/projects`, { projects: projets }));
  if (resultat?.ok) {
    // Les cases repartent de ce que le serveur a écrit, relu par `agir`.
    for (const cle of Object.keys(etat.admin.values)) {
      if (cle.startsWith('projet:')) delete etat.admin.values[cle];
    }
    peindre();
    racine.querySelector('[data-ouvre="projets"]')?.focus();
  }
  return resultat;
}

/** Attache ce Spark au réseau privé choisi (SPK-110, docs/DAT.md §58.4). */
async function attacherReseau() {
  const disponibles = (etat.detail?.reseaux ?? [])
    .filter((r) => !(etat.detail?.memberships ?? []).some((m) => m.network === r.name));
  const choix = etat.admin.values.reseau || disponibles[0]?.name || '';
  const resultat = await agir('reseau', () => appel('POST',
    `/v1/networks/${encodeURIComponent(choix)}/members`, { spark: etat.spark.name }));
  if (resultat?.ok) etat.admin.values.reseau = '';
  return resultat;
}

async function publierPort() {
  const v = etat.admin.values;
  const resultat = await agir('port', () => appel('POST', '/v1/ports', {
    spark: etat.spark.name,
    public_port: Number(v.public_port), target_port: Number(v.target_port),
    protocol: v.protocol || 'tcp', note: v.port_note ?? '',
    // SPK-111 · §59.4 : la portée — Internet, ou le nom d'un réseau privé.
    scope: v.scope || 'internet',
  }));
  if (resultat?.ok) etat.admin.values = { ...ADMIN_VIDE.values };
}

/** Lit le catalogue et les zones (SPK-50, §38.6.5). */
async function chargerRecettes() {
  const admin = etat.admin;
  admin.recettes = { ...ADMIN_VIDE.recettes, chargement: true };
  peindre();
  try {
    const [catalogue, zones] = await Promise.all([
      fetch('/api/dns/recipes').then((r) => r.json()),
      fetch('/api/dns/zones').then((r) => r.json()),
    ]);
    // §38.1.1 : un refus du fournisseur — jeton expiré, permission manquante —
    // rend `{error, message}` SANS champ `configured`. Le lire comme une
    // absence de zones laissait le sélecteur vide et muet. La raison vit dans
    // `zonesRefus`, que la remise à zéro de l'aperçu n'efface pas.
    admin.recettes = { ...ADMIN_VIDE.recettes,
                       catalogue: catalogue.recipes ?? [],
                       zones: zones.zones ?? [],
                       zonesRefus: refusZones(zones) };
  } catch (erreur) {
    admin.recettes = { ...ADMIN_VIDE.recettes,
                       zonesRefus: `Fournisseur DNS injoignable : ${erreur.message}` };
  }
  peindre();
}

/**
 * Demande ce que la recette écrirait, SANS l'écrire (§38.6.3).
 *
 * Remplacé sur place, comme l'effet du §38.5.2 : repeindre reconstruirait le
 * formulaire sous les doigts et déroberait le bouton d'engagement.
 */
async function lireApercuRecette() {
  const admin = etat.admin;
  const v = admin.values;
  const montrer = () => {
    const bloc = racine.querySelector('#recette-apercu');
    if (bloc) bloc.innerHTML = renderRecetteApercu(admin.recettes);
  };
  // Même garde qu'au §38.5.2, et pour la même raison mesurée : plusieurs
  // lectures se chevauchent — un changement de recette, de zone, puis chaque
  // paramètre —, et la dernière ARRIVÉE n'est pas la dernière DEMANDÉE. Sans
  // cette clé, un refus immédiat « Aucun domaine fourni » écrasait l'aperçu
  // complet obtenu après un aller-retour réseau.
  // SPK-149 · §38.6.6 : la MÊME clé que la garde de l'écriture, qui la compare.
  const cle = cleApercuRecette(v);
  // Relire des valeurs IDENTIQUES n'apprend rien et coûte une requête. Surtout,
  // `change` se déclenche à la perte du focus — donc au moment du clic sur le
  // bouton d'engagement (§38.5.2, même mesure).
  if (admin.recettes.lu === cle) return;
  if (!v.recette || !v.recette_zone) {
    admin.recettes = { ...admin.recettes, apercu: null, erreur: null, lu: cle };
    return montrer();
  }
  admin.recettes = { ...admin.recettes, chargement: true, erreur: null, lu: cle };
  montrer();
  try {
    const reponse = await fetch('/api/dns/recipe/preview', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipe: v.recette, zone: v.recette_zone,
                             params: v.recette_params ?? {} }),
    });
    const corps = await reponse.json();
    if (admin.recettes.lu !== cle) return;
    if (reponse.ok) corps.routes = await etatDesRoutes(corps.routes ?? []);
    if (admin.recettes.lu !== cle) return;
    admin.recettes = reponse.ok
      ? { ...admin.recettes, apercu: corps, chargement: false, erreur: null }
      : { ...admin.recettes, apercu: null, chargement: false,
          erreur: corps.message ?? 'Aperçu impossible.' };
  } catch (erreur) {
    if (admin.recettes.lu !== cle) return;
    admin.recettes = { ...admin.recettes, apercu: null, chargement: false,
                       erreur: erreur.message };
  }
  montrer();
}

/**
 * Corrige la cible d'une route (SPK-89, §18.3 ter).
 *
 * @spec docs/BACKLOG.md#SPK-89 · docs/DAT.md §18.3 ter, §18.5, §35
 *
 * Le port et le TLS, jamais le domaine ni le Spark. La route garde son identité,
 * sa place au journal et la trace de ce qu'elle a dépassé — ce que retirer puis
 * redéclarer perdrait, en coupant le service entre les deux.
 */
async function corrigerRoute() {
  const admin = etat.admin;
  const domaine = admin.editing;
  if (!domaine) return;
  // SPK-214 · §82.7 : pour une route externe, l'ancre voyage avec la correction —
  // un nom la pose ou la change, une zone vidée la retire.
  let ancre;
  if (admin.externe.domaine === domaine) {
    const lu = await ancreAEnvoyer(domaine, 'route-edition');
    if (lu.refus) {
      admin.refusal = { panel: 'route-edition', message: lu.refus };
      peindre();
      racine.querySelector('[data-engage="route-edition"]')?.focus();
      return;
    }
    ancre = lu.ancre;
  }
  const resultat = await agir('route-edition', () => appel(
    'PATCH', `/v1/ingress/${encodeURIComponent(domaine)}`,
    { port: Number(admin.values.route_port), tls: Boolean(admin.values.route_tls),
      ...(ancre !== undefined ? { dns_anchor: ancre } : {}) },
  ), { ferme: false });
  if (resultat?.ok) {
    admin.editing = null;
    // L'ancre se (re)pose à chaque correction qui en porte une : c'est ce qui
    // fait de « Reposer l'ancre » un geste qui répare (§82.5).
    if (ancre) await poserAncre(domaine);
    else admin.externe = { ...ADMIN_VIDE.externe };
  }
  peindre();
}

/**
 * Active le TLS d'une route servie en clair (SPK-112).
 *
 * @spec docs/BACKLOG.md#SPK-112 · docs/DAT.md §18.3 quater, §18.3 ter, §18.5,
 *       §35 · docs/DESIGN_SYSTEM.md §6.8, §6.24, §14.3
 *
 * C'est la correction du §18.3 ter et rien d'autre : le port vient de la route
 * AFFICHÉE, le TLS passe à vrai. Le bouton disparaît avec la pastille qu'il
 * corrigeait : le focus va à « Modifier » de la même ligne, le geste qui le
 * défait, plutôt que de tomber sur la page (§14.3).
 */
async function activerTls(domaine) {
  const route = (etat.detail?.routes ?? []).find((r) => r.domain === domaine);
  if (!route) return;
  const resultat = await agir('route-tls', () => appel(
    'PATCH', `/v1/ingress/${encodeURIComponent(domaine)}`,
    { port: Number(route.target_port), tls: true },
  ), { ferme: false });
  peindre();
  if (resultat?.ok) {
    racine.querySelector(`[data-modifie-route="${CSS.escape(domaine)}"]`)?.focus();
  }
}

/**
 * L'état de chaque route qu'une recette déclarera (SPK-88, §38.6.4 bis).
 *
 * @spec docs/BACKLOG.md#SPK-88 · docs/DAT.md §38.6.4 bis, §18.4
 *
 * Le rapprochement se fait sur le domaine EXACT : l'unicité porte sur lui, et
 * mêler le `covers` du §18.3 bis ici recréerait la seconde vérité que le
 * §38.8.4 refuse.
 *
 * Une route déjà là vers le MÊME Spark n'est pas un refus : l'état visé est
 * atteint. Vers un autre, c'en est un, et il NOMME ce Spark.
 */
async function etatDesRoutes(routes) {
  if (!routes.length) return routes;
  const posees = await api('/v1/ingress').then((r) => r.routes ?? []).catch(() => []);
  const parDomaine = new Map(posees.map((r) => [String(r.domain).toLowerCase(), r]));
  return routes.map((r) => {
    const deja = parDomaine.get(String(r.domain).toLowerCase());
    if (!deja) return { ...r, etat: 'poser' };
    return deja.spark_name === etat.spark?.name
      ? { ...r, etat: 'deja' }
      : { ...r, etat: 'occupee', spark: deja.spark_name };
  });
}

/**
 * Écrit la recette, et rend le sort de chaque ligne (§38.6.3).
 *
 * @spec docs/BACKLOG.md#SPK-149 · docs/DAT.md §38.6.6 (ce qui est écrit est ce
 *       que l'aperçu a montré) · docs/DESIGN_SYSTEM.md §6.27, §14.3
 */
async function ecrireRecette() {
  const v = etat.admin.values;
  // §38.6.4 bis : sans aperçu, on n'écrirait que le DNS — donc un nom qui pointe
  // vers une Forge qui ne le sert pas. Mieux vaut ne rien faire et le dire.
  // SPK-149 · §38.6.6 : et un aperçu lu pour une AUTRE saisie ne vaut pas mieux.
  const empeche = refusEcritureRecette(etat.admin.recettes, v);
  if (empeche) {
    const enRetard = !apercuAJour(etat.admin.recettes, v);
    etat.admin.refusal = { panel: 'recette', message: empeche };
    peindre();
    if (enRetard) {
      // Le geste à refaire est CE bouton, une fois l'aperçu relu : le focus y
      // revient, plutôt qu'au premier champ de la modale (§14.3). La relecture
      // est déjà partie si `change` l'a lancée ; sinon elle part ici — une
      // validation par Entrée ne passe pas toujours par `change`.
      racine.querySelector('[data-engage="recette"]')?.focus();
      lireApercuRecette();
    }
    return;
  }
  // Ce que l'aperçu a montré, et la saisie pour laquelle il a été lu : figés
  // ICI. Une frappe pendant l'écriture ne doit pas faire partir un DNS autre
  // que celui des routes déjà déclarées (§38.6.6).
  const recette = v.recette;
  const zone = v.recette_zone;
  const params = { ...(v.recette_params ?? {}) };
  // §38.6.4 bis : les routes de l'APERÇU, celui-là même qui a été relu et
  // montré. Les recomposer ici ferait diverger ce qui a été montré de ce qui est
  // écrit — c'est la mesure du §38.6.6.
  const routesVisees = etat.admin.recettes.apercu?.routes ?? [];
  const resultat = await agir('recette', async () => {
    // LA ROUTE D'ABORD (§38.6.4 bis). Les deux effets vivent sur deux systèmes,
    // et l'ordre choisit le mode de panne : un DNS posé sans route laisse un nom
    // qui pointe vers une Forge qui ne le sert pas — au pire capté par le joker
    // d'un autre Spark. Une route sans DNS ne se voit pas.
    const routes = [];
    for (const r of routesVisees) {
      if (r.etat === 'deja') {
        routes.push({ ...r, declared: true, already: true });
        continue;
      }
      const pose = await appel('POST', '/v1/ingress', {
        spark: etat.spark.name, domain: r.domain, port: r.port, tls: r.tls !== false,
      });
      routes.push(pose.ok
        ? { ...r, declared: true }
        : { ...r, declared: false,
            error: (pose.corps?.detail ?? pose.corps ?? {}).message ?? 'Route refusée.' });
    }
    const reponse = await fetch('/api/dns/recipe', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipe: recette, zone, params }),
    });
    const corps = await reponse.json().catch(() => null);
    // Une écriture DNS refusée n'efface pas les routes déjà posées : on ne
    // défait rien, et le compte rendu dit le sort de CHAQUE ligne (§38.6.3).
    return { ok: reponse.ok,
             corps: reponse.ok ? { ...corps, routes }
               : { detail: { message: corps?.message ?? 'Refus du fournisseur DNS.' },
                   routes } };
  });
  if (resultat?.ok) {
    // La zone voyage AVEC le compte rendu : `values` est remis à zéro entre
    // deux gestes, et la vérification du §38.9.1 doit savoir quoi relire.
    etat.admin.recettes = { ...etat.admin.recettes,
                            resultat: { ...resultat.corps, zone },
                            verification: null, verificationErreur: null };
    peindre();
  }
}

/**
 * Relit la zone et confronte le compte rendu à ce qu'elle porte (SPK-78, §38.9).
 *
 * Ce n'est pas un rafraîchissement d'affichage : c'est une lecture chez le
 * fournisseur. Le compte rendu dit ce qui a été écrit une fois ; ceci dit ce qui
 * est en place maintenant.
 */
async function verifierRecette() {
  const recettes = etat.admin.recettes;
  const fait = recettes.resultat;
  if (!fait) return;
  const montrer = () => {
    const bloc = racine.querySelector('#recette-verification');
    if (bloc) bloc.innerHTML = renderVerification(etat.admin.recettes);
  };
  etat.admin.recettes = { ...recettes, verifieEnCours: true,
                          verification: null, verificationErreur: null };
  montrer();
  try {
    const reponse = await fetch('/api/dns/verifier', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        zone: fait.zone,
        // On ne vérifie que ce qui a été ÉCRIT : une ligne refusée n'a rien à
        // confronter, et l'afficher « absente » ferait passer un refus connu
        // pour une découverte.
        records: (fait.records ?? []).filter((r) => r.written)
          .map((r) => ({ name: r.name, type: r.type, data: r.data })),
      }),
    });
    const corps = await reponse.json();
    etat.admin.recettes = reponse.ok
      ? { ...etat.admin.recettes, verifieEnCours: false, verification: corps.checked }
      : { ...etat.admin.recettes, verifieEnCours: false,
          verificationErreur: corps.message ?? 'Relecture impossible.' };
  } catch (erreur) {
    etat.admin.recettes = { ...etat.admin.recettes, verifieEnCours: false,
                            verificationErreur: erreur.message };
  }
  montrer();
}

/**
 * Relève l'état DNS des routes affichées (SPK-78, §38.9.1).
 *
 * Les noms partent d'ici : l'écran les affiche déjà, et la réponse décrit
 * exactement ce qu'il montre.
 */
async function chargerEtatDnsRoutes(routes = []) {
  const domaines = routes.map((r) => r.domain).filter(Boolean);
  // SPK-214 · §82.12 : chaque route porte son ancre, pour que le verdict d'un
  // domaine tenu ailleurs confronte les deux côtés.
  const lignes = routes.filter((r) => r.domain)
    .map((r) => ({ domain: r.domain, dns_anchor: r.dns_anchor ?? null }));
  if (!domaines.length) {
    etat.admin.dnsRoutes = { ...ADMIN_VIDE.dnsRoutes };
    return;
  }
  etat.admin.dnsRoutes = { ...ADMIN_VIDE.dnsRoutes, chargement: true };
  let corps;
  try {
    const reponse = await fetch('/api/dns/etat-routes', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ routes: lignes }),
    });
    corps = await reponse.json();
  } catch (erreur) {
    corps = { error: 'dns_unavailable', message: erreur.message };
  }
  const etats = {};
  for (const e of corps.states ?? []) etats[String(e.domain).toLowerCase()] = e;
  etat.admin.dnsRoutes = {
    chargement: false,
    configured: corps.configured ?? null,
    reason: corps.configured === false ? corps.reason : null,
    // Un relevé impossible ne se déguise pas en « aucun enregistrement » : sans
    // lecture, l'écran ne dit rien plutôt que de dire faux.
    erreur: corps.error ? (corps.message ?? null) : null,
    etats,
  };
  peindre();
}

/**
 * Relève ce que Caddy et le TLS disent MAINTENANT des routes affichées.
 *
 * @spec docs/BACKLOG.md#SPK-130 · docs/DAT.md §18.7
 *
 * Par `sparkd`, seul à atteindre l'API de Caddy et le `:443` de la Forge. Une
 * réponse ARRIVÉE n'est pas forcément la réponse ATTENDUE : un relevé lent,
 * lancé avant un « Revérifier » ou avant d'ouvrir un autre Spark, ne doit pas
 * écraser le plus récent (même garde qu'au §38.5.2).
 */
let releveDiagnostic = 0;
async function chargerDiagnosticRoutes({ dejaAnnonce = false } = {}) {
  const nom = etat.spark?.name;
  const jeton = ++releveDiagnostic;
  if (!nom || !(etat.detail?.routes ?? []).length) {
    etat.admin.diagRoutes = { ...ADMIN_VIDE.diagRoutes };
    return;
  }
  if (!dejaAnnonce) {
    etat.admin.diagRoutes = { ...ADMIN_VIDE.diagRoutes, chargement: true };
    peindre();
  }
  let resultat;
  try {
    resultat = await appel('GET', `/v1/ingress/diagnostic?spark=${encodeURIComponent(nom)}`);
  } catch (erreur) {
    resultat = { ok: false, corps: { detail: { message: erreur.message } } };
  }
  if (jeton !== releveDiagnostic || etat.spark?.name !== nom) return;
  const corps = resultat.corps ?? {};
  etat.admin.diagRoutes = resultat.ok
    ? { ...ADMIN_VIDE.diagRoutes, probes: corps.probes ?? null,
        caddyErreur: corps.caddy_error ?? null, releveA: corps.checked_at ?? null,
        // SPK-156 · §18.9.2 : lisible ou non, dit une fois par le relevé.
        journalEmission: corps.issuance_journal ?? null,
        routes: corps.routes ?? {} }
    // Un relevé impossible ne se déguise pas en état (§14.6) : il se DIT.
    : { ...ADMIN_VIDE.diagRoutes,
        erreur: corps.detail?.message ?? corps.message ?? 'sparkd ne répond pas.' };
  peindre();
}

async function autoriserCle() {
  const v = etat.admin.values;
  const nom = etat.spark.name;
  const resultat = await agir('key', async () => {
    // Enregistrer puis accorder restent DEUX effets (§26.4) : la console les
    // enchaîne, elle ne les confond pas.
    if (v.new_label && v.public_key) {
      const inscrit = await appel('POST', '/v1/ssh-keys',
                                  { label: v.new_label, public_key: v.public_key });
      if (!inscrit.ok) return inscrit;
      return appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/ssh-keys/${encodeURIComponent(v.new_label)}`);
    }
    if (!v.key_label) {
      return { ok: false, corps: { detail: {
        message: 'Choisissez une clé du registre, ou saisissez un libellé et une clé publique.' } } };
    }
    return appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/ssh-keys/${encodeURIComponent(v.key_label)}`);
  });
  if (resultat?.ok) etat.admin.values = { ...ADMIN_VIDE.values };
}

// --- SPK-183 · le SLA des instantanés (docs/DAT.md §74, SPK-DS-50) ------------------------------

/** Le fuseau du navigateur, pour dire une heure UTC « soit … ». `null` s'il ne le sait pas. */
function fuseauDuNavigateur() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
}

const urlSla = (suite = '') => `/v1/sparks/${encodeURIComponent(etat.spark.name)}/sla${suite}`;

/**
 * Met à jour SUR PLACE ce que l'aperçu change : la zone, et le bouton d'engagement. Repeindre la
 * modale arracherait le focus au champ en cours de frappe (§14.3).
 */
function majZoneSla() {
  const sla = etat.sla;
  const zone = racine.querySelector('#sla-apercu');
  if (zone) zone.innerHTML = renderZoneApercu(sla);
  const bouton = racine.querySelector('[data-engage="sla"]');
  if (bouton) {
    bouton.textContent = sla.busy ? 'Envoi…' : engagementSla(sla);
    bouton.classList.toggle('bouton--destructif', detruitSla(sla));
    bouton.classList.toggle('bouton--primaire', !detruitSla(sla));
    // §9.9 : présent, mais indisponible tant qu'il n'y a pas d'aperçu valide.
    bouton.disabled = sla.busy || Boolean(sla.erreur) || !sla.apercu;
  }
}

let rangApercuSla = 0;
let minuteurApercuSla = null;

/** Demande l'aperçu de la saisie COURANTE. Une réponse tardive n'écrase jamais une saisie plus récente. */
async function majApercuSla() {
  const sla = etat.sla;
  const rang = ++rangApercuSla;
  sla.chargement = true;
  majZoneSla();
  const r = await appel('POST', urlSla('/preview'), corpsSla(sla.values)).catch((e) => ({
    ok: false, corps: { detail: { message: e.message } } }));
  if (rang !== rangApercuSla || !sla.open) return;
  sla.chargement = false;
  if (r.ok) { sla.apercu = r.corps; sla.erreur = null; }
  else { sla.apercu = null; sla.erreur = r.corps?.detail?.message ?? 'Saisie refusée.'; }
  majZoneSla();
}

/** L'aperçu suit la frappe, sans la précéder à chaque touche. */
function planifierApercuSla() {
  clearTimeout(minuteurApercuSla);
  minuteurApercuSla = setTimeout(majApercuSla, 250);
}

async function enregistrerSla() {
  const sla = etat.sla;
  sla.busy = true;
  sla.refusal = null;
  peindre();
  const r = await appel('PUT', urlSla(), corpsSla(sla.values, { accepter: detruitSla(sla) }))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  sla.busy = false;
  if (!r.ok) {
    const detail = r.corps?.detail ?? {};
    if (r.statut === 409 && detail.error === 'deletion_requires_confirmation') {
      // L'aperçu était périmé : ce qui serait supprimé a changé depuis. On le MONTRE, le geste
      // ne part pas — la confirmation porte sur ce que l'utilisateur a vu.
      sla.apercu = { ...(sla.apercu ?? {}), would_delete: detail.deletions ?? [] };
    } else {
      sla.refusal = detail.message ?? 'Le serveur a refusé ce geste.';
    }
    peindre();
    return;
  }
  sla.open = false;
  await chargerDetail(etat.spark.name, etat.facette);
  racine.querySelector('[data-ouvre="sla"]')?.focus();
}

/** Suspendre, reprendre, retirer : des gestes de SECTION, leur refus se dit dans la section. */
async function gesteSla(operation) {
  const sla = etat.sla;
  sla.refusGeste = null;
  const r = await operation().catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  if (!r.ok) {
    sla.refusGeste = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    sla.confirmingRetrait = false;
    peindre();
    return;
  }
  sla.confirmingRetrait = false;
  await chargerDetail(etat.spark.name, etat.facette);
}

function brancherSla() {
  const sla = etat.sla;
  for (const bouton of racine.querySelectorAll('[data-ouvre="sla"]')) {
    bouton.addEventListener('click', () => {
      sla.open = true;
      sla.values = valeursSla(etat.detail?.sla);
      // SPK-189 · §74.14 : la zone « autre horaire » repart REPLIÉE, ses champs de la chaîne actuelle.
      sla.autre = { open: false, ...valeursHoraire(sla.values.schedule), erreur: null };
      sla.apercu = null; sla.erreur = null; sla.refusal = null;
      sla.confirmingRetrait = false; sla.refusGeste = null;
      peindre();
      majApercuSla();
    });
  }
  racine.querySelector('[data-sla-bascule]')?.addEventListener('click', (e) =>
    gesteSla(() => appel('POST', urlSla(`/${e.currentTarget.dataset.slaBascule}`))));
  racine.querySelector('[data-sla-retrait]')?.addEventListener('click', () => {
    sla.confirmingRetrait = true;
    peindre();
    racine.querySelector('[data-sla-confirme-retrait]')?.focus();
  });
  racine.querySelector('[data-sla-annule-retrait]')?.addEventListener('click', () => {
    sla.confirmingRetrait = false;
    peindre();
    racine.querySelector('[data-sla-retrait]')?.focus();
  });
  racine.querySelector('[data-sla-confirme-retrait]')?.addEventListener('click', () =>
    gesteSla(() => appel('DELETE', urlSla())));

  const formulaire = racine.querySelector('[data-modale="sla"]');
  if (!formulaire) return;
  const menu = formulaire.querySelector('#sla-preset');
  const chaine = formulaire.querySelector('#sla-schedule');
  // Le menu n'est qu'une aide de saisie : il ÉCRIT la chaîne, et seule la chaîne est envoyée.
  menu.addEventListener('change', () => {
    if (menu.value === PERSONNALISEE) return;
    chaine.value = menu.value;
    sla.values.schedule = menu.value;
    planifierApercuSla();
  });
  chaine.addEventListener('input', () => {
    sla.values.schedule = chaine.value;
    menu.value = presetPour(chaine.value);
    planifierApercuSla();
  });
  for (const champ of formulaire.querySelectorAll('#sla-days, #sla-count')) {
    champ.addEventListener('input', () => { sla.values[champ.name] = champ.value; planifierApercuSla(); });
  }
  formulaire.querySelector('#sla-enabled').addEventListener('change', (e) => {
    sla.values.enabled = e.target.checked;
    planifierApercuSla();
  });

  // SPK-189 · §74.14 : « Calculer un autre horaire ». Tout se met à jour SUR PLACE — la modale n'est jamais repeinte,
  // le focus ne bouge pas (§14.3) — et rien n'est enregistré avant « Enregistrer ».
  const ouvrirAutre = formulaire.querySelector('[data-sla-autre]');
  const zoneAutre = formulaire.querySelector('#sla-autre-champs');
  const champHeure = formulaire.querySelector('#sla-heure');
  const champMinute = formulaire.querySelector('#sla-minute');
  const refusAutre = formulaire.querySelector('#sla-autre-refus');
  ouvrirAutre?.addEventListener('click', () => {
    sla.autre.open = !sla.autre.open;
    zoneAutre.hidden = !sla.autre.open;
    ouvrirAutre.setAttribute('aria-expanded', String(sla.autre.open));
    if (sla.autre.open) champHeure.focus();
  });
  const calculer = () => {
    sla.autre.heure = champHeure.value;
    sla.autre.minute = champMinute.value;
    const r = horaireAutre(sla.values.schedule, champHeure.value, champMinute.value);
    sla.autre.erreur = r.erreur ?? null;
    refusAutre.textContent = r.erreur ?? '';
    refusAutre.hidden = !r.erreur;
    if (r.erreur) return;
    sla.values.schedule = r.schedule;
    chaine.value = r.schedule;
    menu.value = presetPour(r.schedule);
    planifierApercuSla();
  };
  formulaire.querySelector('[data-sla-calculer]')?.addEventListener('click', calculer);
  for (const champ of [champHeure, champMinute]) {
    champ?.addEventListener('input', () => { sla.autre[champ === champHeure ? 'heure' : 'minute'] = champ.value; });
    // Entrée calcule — et ne soumet PAS la modale (qui enregistrerait).
    champ?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); calculer(); } });
  }
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    if (sla.busy || sla.erreur || !sla.apercu) return;
    enregistrerSla();
  });
}

// --- SPK-186 · la facette Santé (docs/DAT.md §75, SPK-DS-51) ------------------------------------------

const urlSante = (suite = '') => `/v1/sparks/${encodeURIComponent(etat.spark.name)}/health${suite}`;

/**
 * Demande au serveur son verdict sur chaque ligne d'une proposition `health.?`. Le verdict est gardé AVEC
 * l'empreinte du fichier lu : il ne vaut que pour cette version (SPK-186).
 */
async function validerPropositionSante(nom) {
  const p = etat.propositions;
  // Une COPIE : `PROPOSITIONS_VIDE.verdicts` est partagé par tous les états remis à zéro, et le
  // muter ferait fuir un verdict d'un Spark vers le suivant.
  p.verdicts = { ...(p.verdicts ?? {}) };
  const suggestion = (p.items ?? []).find((s) => s.kind === 'health' && s.present);
  if (!suggestion) { delete p.verdicts.health; return; }
  if (p.verdicts.health?.sha === suggestion.sha256) return;
  const { entrees } = comprendre(suggestion);
  const parLigne = {};
  for (const entree of entrees) {
    const r = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/health/validate`,
                          definitionDeProposee(entree)).catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
    parLigne[entree.ligne] = r.ok ? { ok: true } : { ok: false,
      message: r.corps?.detail?.message ?? 'Le serveur a refusé cette ligne.' };
  }
  p.verdicts.health = { sha: suggestion.sha256, parLigne };
}

/**
 * Le verdict du serveur sur chaque ligne d'une proposition `firewall.?` (SPK-194, DAT §78.7) : comme pour les
 * sondes, gardé AVEC l'empreinte du fichier lu. « Déjà ouverte » n'est pas un refus : la ligne est valide, et
 * l'acceptation n'écrira rien pour elle.
 */
async function validerPropositionSortie(nom) {
  const p = etat.propositions;
  p.verdicts = { ...(p.verdicts ?? {}) };
  const suggestion = (p.items ?? []).find((s) => s.kind === 'firewall' && s.present);
  if (!suggestion) { delete p.verdicts.firewall; return; }
  if (p.verdicts.firewall?.sha === suggestion.sha256) return;
  const { entrees } = comprendre(suggestion);
  const parLigne = {};
  for (const entree of entrees) {
    const r = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/egress/validate`,
                          definitionSortieProposee(entree)).catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
    parLigne[entree.ligne] = r.ok ? { ok: true } : { ok: false,
      message: r.corps?.detail?.message ?? 'Le serveur a refusé cette ligne.' };
  }
  p.verdicts.firewall = { sha: suggestion.sha256, parLigne };
}

/** Met à jour SUR PLACE ce que l'aperçu change : la zone, « Tester » et l'engagement (§14.3). */
function majZoneSante() {
  const s = etat.sante;
  const zone = racine.querySelector('#sante-apercu');
  if (zone) zone.innerHTML = renderZoneApercuSante(s);
  const test = racine.querySelector('#sante-test');
  if (test) test.innerHTML = renderZoneTestSante(s);
  const valide = !s.erreur && Boolean(s.apercu);
  const bouton = racine.querySelector('[data-engage="sante"]');
  if (bouton) bouton.disabled = s.busy || !valide;
  const tester = racine.querySelector('[data-sante-tester]');
  if (tester) tester.disabled = s.essai || !valide;
}

let rangApercuSante = 0;
let minuteurApercuSante = null;

async function majApercuSante() {
  const s = etat.sante;
  const rang = ++rangApercuSante;
  s.chargement = true;
  s.test = null;
  // Une sonde HTTPS sans route à viser (un Spark sans route TLS : l'aide du champ le dit déjà) n'a rien à
  // faire valider : le serveur répondrait « Aucun domaine dans l'adresse » avant toute saisie, un refus
  // exact mais prématuré (vu le 2026-11-18 sur spark-010). On attend donc que la sonde soit complète.
  if (s.values.kind === 'http' && !String(s.values.route ?? '').trim()) {
    s.chargement = false; s.apercu = null; s.erreur = null;
    majZoneSante();
    return;
  }
  majZoneSante();
  const r = await appel('POST', urlSante('/validate'), definitionSante(s.values))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  if (rang !== rangApercuSante || !s.open) return;
  s.chargement = false;
  if (r.ok) { s.apercu = r.corps; s.erreur = null; }
  else { s.apercu = null; s.erreur = r.corps?.detail?.message ?? 'Saisie refusée.'; }
  majZoneSante();
}

function planifierApercuSante() {
  clearTimeout(minuteurApercuSante);
  minuteurApercuSante = setTimeout(majApercuSante, 250);
}

async function essayerSante() {
  const s = etat.sante;
  s.essai = true; s.test = null;
  majZoneSante();
  const r = await appel('POST', urlSante('/test'), definitionSante(s.values))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.essai = false;
  s.test = r.ok ? r.corps : { ok: false, detail: r.corps?.detail?.message ?? 'Essai refusé.' };
  majZoneSante();
}

async function enregistrerSante() {
  const s = etat.sante;
  s.busy = true; s.refusal = null;
  peindre();
  const nom = s.values.name;
  const r = await appel('PUT', urlSante(`/${encodeURIComponent(nom)}`), definitionSante(s.values))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busy = false;
  if (!r.ok) {
    s.refusal = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  s.open = false; s.test = null;
  await chargerDetail(etat.spark.name, etat.facette);
  racine.querySelector('[data-ouvre="sante"]')?.focus();
}

/** Suspendre, reprendre, retirer : des gestes de LIGNE ; leur refus se dit en tête de la facette. */
async function gesteSante(operation) {
  const s = etat.sante;
  s.refusGeste = null;
  s.resultatStandard = null;
  const r = await operation().catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.confirmingRetrait = null;
  if (!r.ok) {
    s.refusGeste = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  await chargerDetail(etat.spark.name, etat.facette);
}

/**
 * « Ajouter les sondes standards » : pose celles qui manquent, par leur nom (SPK-190).
 *
 * @spec docs/BACKLOG.md#SPK-190 · docs/DAT.md §77.3-§77.5 · docs/DESIGN_SYSTEM_APP.md SPK-DS-56 ·
 *       docs/DESIGN_SYSTEM.md §1.3 (la phrase est RELUE du serveur), §14.3 (le bouton disparaît : le focus passe
 *       à la phrase)
 */
async function ajouterSondesStandard() {
  const s = etat.sante;
  s.refusGeste = null;
  s.resultatStandard = null;
  s.busyStandard = true;
  peindre();
  const r = await appel('POST', urlSante('/standard')).catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busyStandard = false;
  if (!r.ok) {
    s.refusGeste = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  s.resultatStandard = { added: (r.corps.added ?? []).map((x) => x.name), present: r.corps.present ?? [] };
  await chargerDetail(etat.spark.name, etat.facette);
  racine.querySelector('[data-sante-standard-resultat]')?.focus();
}

function ouvrirSante(sonde) {
  const s = etat.sante;
  s.open = sonde ? sonde.name : 'neuve';
  s.values = valeursDeSonde(sonde, etat.detail?.routes ?? []);
  s.apercu = null; s.erreur = null; s.refusal = null; s.test = null; s.essai = false;
  s.confirmingRetrait = null; s.refusGeste = null; s.resultatStandard = null;
  peindre();
  majApercuSante();
}

// --- SPK-195 · la facette Sortie (docs/DAT.md §78.9, SPK-DS-60) ------------------------------------------

const urlSortie = (suite = '') => `/v1/sparks/${encodeURIComponent(etat.spark.name)}/egress${suite}`;

/** Met à jour SUR PLACE la zone d'aperçu et l'engagement : repeindre arracherait le focus au champ (§14.3). */
function majZoneSortie() {
  const s = etat.sortieSpark;
  const zone = racine.querySelector('#sortie-apercu');
  if (zone) zone.innerHTML = renderZoneApercuSortie(s);
  const bouton = racine.querySelector('[data-engage="sortie"]');
  if (bouton) bouton.disabled = s.busy || !sortieComposable(s);
}

let rangApercuSortie = 0;
let minuteurApercuSortie = null;

/** Ce que le serveur dit de la saisie : refus nommé, « déjà ouverte », ou ce qui sera ouvert (§78.7). */
async function majApercuSortie() {
  const s = etat.sortieSpark;
  const rang = ++rangApercuSortie;
  const corps = definitionSortie(s.values);
  // Une sortie TCP ou UDP sans port n'est pas encore une saisie : la refuser avant la frappe serait exact
  // et prématuré — le même motif que pour une sonde sans route.
  if (corps.protocol !== 'icmp' && !corps.ports) {
    s.chargement = false; s.apercu = null; s.erreur = null;
    majZoneSortie();
    return;
  }
  s.chargement = true;
  majZoneSortie();
  const r = await appel('POST', urlSortie('/validate'), corps)
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  if (rang !== rangApercuSortie || !s.open) return;
  s.chargement = false;
  if (r.ok) { s.apercu = r.corps; s.erreur = null; }
  else { s.apercu = null; s.erreur = r.corps?.detail?.message ?? 'Saisie refusée.'; }
  majZoneSortie();
}

function planifierApercuSortie() {
  clearTimeout(minuteurApercuSortie);
  minuteurApercuSortie = setTimeout(majApercuSortie, 250);
}

async function enregistrerSortie() {
  const s = etat.sortieSpark;
  s.busy = true; s.refusal = null;
  peindre();
  const r = await appel('POST', urlSortie(), definitionSortie(s.values))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busy = false;
  if (!r.ok) {
    // §6.27 : le refus reste DANS la modale, et la saisie avec lui.
    s.refusal = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  s.open = false;
  s.refusGeste = null;
  s.issueGeste = r.corps?.already_open
    ? 'Cette sortie était déjà ouverte : rien n’a été ajouté.'
    : `Sortie ouverte : ${[r.corps.rule.protocol, r.corps.rule.ports, r.corps.rule.destination].filter(Boolean).join(' ')}.`;
  await chargerDetail(etat.spark.name, etat.facette);
  racine.querySelector('[data-sortie-issue]')?.focus();
}

/** Refermer, filtrer : des gestes confirmés ; leur refus se dit en tête de la facette, leur issue est RELUE. */
async function gesteSortie(operation, issue) {
  const s = etat.sortieSpark;
  s.refusGeste = null; s.issueGeste = null; s.busyGeste = true;
  peindre();
  const r = await operation().catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busyGeste = false;
  s.confirmingRetrait = null; s.confirmingFiltre = false;
  if (!r.ok) {
    s.refusGeste = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  s.issueGeste = issue(r.corps);
  await chargerDetail(etat.spark.name, etat.facette);
  racine.querySelector('[data-sortie-issue]')?.focus();
}

function ouvrirSortie() {
  const s = etat.sortieSpark;
  s.open = 'neuve';
  s.values = { ...SORTIE_VIDE.values };
  s.apercu = null; s.erreur = null; s.refusal = null; s.chargement = false;
  s.confirmingRetrait = null; s.confirmingFiltre = false; s.refusGeste = null; s.issueGeste = null;
  peindre();
}

function brancherSortie() {
  const s = etat.sortieSpark;
  racine.querySelector('[data-ouvre="sortie"]')?.addEventListener('click', ouvrirSortie);
  racine.querySelector('[data-sortie-filtrer]')?.addEventListener('click', () => {
    s.confirmingFiltre = true; s.issueGeste = null; s.refusGeste = null;
    peindre();
    racine.querySelector('[data-sortie-confirme-filtre]')?.focus();
  });
  racine.querySelector('[data-sortie-annule-filtre]')?.addEventListener('click', () => {
    s.confirmingFiltre = false;
    peindre();
    racine.querySelector('[data-sortie-filtrer]')?.focus();
  });
  racine.querySelector('[data-sortie-confirme-filtre]')?.addEventListener('click', () =>
    gesteSortie(() => appel('POST', urlSortie('/filter')),
                (c) => (c?.cell_filtered === false
                  ? 'Le registre dit la sortie filtrée, mais la cellule ne porte pas le filtre : voir ci-dessous.'
                  : 'La sortie est filtrée : tout ce qui n’est pas listé est refusé.')));
  for (const bouton of racine.querySelectorAll('[data-sortie-retrait]')) {
    bouton.addEventListener('click', () => {
      s.confirmingRetrait = bouton.dataset.sortieRetrait; s.issueGeste = null; s.refusGeste = null;
      peindre();
      racine.querySelector('[data-sortie-confirme-retrait]')?.focus();
    });
  }
  racine.querySelector('[data-sortie-annule-retrait]')?.addEventListener('click', () => {
    const id = s.confirmingRetrait;
    s.confirmingRetrait = null;
    peindre();
    racine.querySelector(`[data-sortie-retrait="${CSS.escape(id ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-sortie-confirme-retrait]')?.addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.sortieConfirmeRetrait;
    gesteSortie(() => appel('DELETE', urlSortie(`/${encodeURIComponent(id)}`)),
                (c) => `Sortie refermée : ${[c.removed.protocol, c.removed.ports, c.removed.destination].filter(Boolean).join(' ')}.`);
  });

  const formulaire = racine.querySelector('[data-modale="sortie"]');
  if (!formulaire) return;
  // Le protocole bascule le champ des ports SUR PLACE : repeindre arracherait le focus au sélecteur.
  const protocole = formulaire.querySelector('#sortie-protocol');
  protocole.addEventListener('change', () => {
    s.values.protocol = protocole.value;
    formulaire.querySelector('[data-sortie-ports]').hidden = protocole.value === 'icmp';
    planifierApercuSortie();
  });
  for (const champ of formulaire.querySelectorAll('#sortie-ports, #sortie-destination, #sortie-label')) {
    champ.addEventListener('input', () => { s.values[champ.name] = champ.value; planifierApercuSortie(); });
  }
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    if (s.busy || !sortieComposable(s)) return;
    enregistrerSortie();
  });
}

// --- SPK-196 · l'onglet « Sortie » de la Forge (docs/DAT.md §78.16.4, SPK-DS-63) ----------------------------

/**
 * @spec docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.4 · docs/DESIGN_SYSTEM.md §1.3 (l'état relu, jamais espéré),
 *       §6.22, §6.23, §6.27, §14.3 (le focus suit le geste ; la zone d'aperçu se met à jour sur place), §14.9
 *       (le serveur décide : un refus se lit dans la modale) · docs/DESIGN_SYSTEM_APP.md SPK-DS-63
 */
const URL_SOCLE = '/v1/forge/egress';

async function chargerSortieForge({ focus = null, garder = {} } = {}) {
  etat.route = 'sortieforge';
  etat.sortieForge = { ...SORTIE_FORGE_VIDE, values: { ...SORTIE_FORGE_VIDE.values }, status: 'loading', ...garder };
  peindre();
  try {
    const donnees = await api(URL_SOCLE);
    Object.assign(etat.sortieForge, { status: 'pret', donnees, luA: new Date().toISOString() });
  } catch (erreur) {
    etat.sortieForge = { ...SORTIE_FORGE_VIDE, values: { ...SORTIE_FORGE_VIDE.values }, status: 'erreur', error: erreur.message };
  }
  if (etat.route !== 'sortieforge') return;
  peindre();
  if (focus) racine.querySelector(focus)?.focus();
}

/** Met à jour SUR PLACE la zone d'aperçu et l'engagement : repeindre arracherait le focus au champ (§14.3). */
function majZoneSocle() {
  const s = etat.sortieForge;
  const zone = racine.querySelector('#socle-apercu');
  if (zone) zone.innerHTML = renderZoneApercuSortie(s, { pour: 'pour tous les Sparks filtrés' });
  const bouton = racine.querySelector('[data-engage="socle"]');
  if (bouton) bouton.disabled = s.busy || !sortieComposable(s);
}

let rangApercuSocle = 0;
let minuteurApercuSocle = null;

/** Ce que le serveur dit de la saisie : refus de grammaire nommé, « déjà ouverte », ou ce qui sera ouvert. */
async function majApercuSocle() {
  const s = etat.sortieForge;
  const rang = ++rangApercuSocle;
  const corps = definitionSortie(s.values);
  if (corps.protocol !== 'icmp' && !corps.ports) {
    s.chargement = false; s.apercu = null; s.erreur = null;
    majZoneSocle();
    return;
  }
  s.chargement = true;
  majZoneSocle();
  const r = await appel('POST', `${URL_SOCLE}/validate`, corps)
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  if (rang !== rangApercuSocle || !s.open) return;
  s.chargement = false;
  if (r.ok) { s.apercu = r.corps; s.erreur = null; }
  else { s.apercu = null; s.erreur = r.corps?.detail?.message ?? 'Saisie refusée.'; }
  majZoneSocle();
}

function planifierApercuSocle() {
  clearTimeout(minuteurApercuSocle);
  minuteurApercuSocle = setTimeout(majApercuSocle, 250);
}

async function enregistrerSocle() {
  const s = etat.sortieForge;
  s.busy = true; s.refusal = null;
  peindre();
  const r = await appel('POST', URL_SOCLE, definitionSortie(s.values))
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busy = false;
  if (!r.ok) {
    // §6.27 : le refus du SERVEUR (423 : les Sparks protégés nommés) reste DANS la modale, et la saisie avec lui.
    s.refusal = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  // §1.3 : l'issue est RELUE du serveur — le compte et la liste viennent d'une nouvelle lecture.
  await chargerSortieForge({
    garder: { issueGeste: r.corps?.already_open
      ? 'Cette sortie était déjà ouverte au socle : rien n’a été ajouté.'
      : `Sortie ouverte au socle : ${enLigneSortie(r.corps.rule)}.` },
    focus: '[data-socle-issue]' });
}

async function retirerDuSocle(identifiant) {
  const s = etat.sortieForge;
  s.refusGeste = null; s.issueGeste = null; s.busyGeste = true;
  peindre();
  const r = await appel('DELETE', `${URL_SOCLE}/${encodeURIComponent(identifiant)}`)
    .catch((e) => ({ ok: false, corps: { detail: { message: e.message } } }));
  s.busyGeste = false; s.confirmingRetrait = null;
  if (!r.ok) {
    s.refusGeste = r.corps?.detail?.message ?? 'Le serveur a refusé ce geste.';
    peindre();
    return;
  }
  await chargerSortieForge({
    garder: { issueGeste: `Sortie refermée au socle : ${enLigneSortie(r.corps.removed)}.` },
    focus: '[data-socle-issue]' });
}

function ouvrirSocle() {
  const s = etat.sortieForge;
  s.open = 'neuve';
  s.values = { ...SORTIE_FORGE_VIDE.values };
  s.apercu = null; s.erreur = null; s.refusal = null; s.chargement = false;
  s.confirmingRetrait = null; s.refusGeste = null; s.issueGeste = null;
  peindre();
}

function brancherSortieForge() {
  const s = etat.sortieForge;
  racine.querySelector('[data-action="relire-sortie-forge"]')?.addEventListener('click',
    () => chargerSortieForge({ focus: '[data-action="relire-sortie-forge"]' }));
  racine.querySelector('[data-ouvre="socle"]')?.addEventListener('click', ouvrirSocle);
  for (const bouton of racine.querySelectorAll('[data-socle-retrait]')) {
    bouton.addEventListener('click', () => {
      s.confirmingRetrait = bouton.dataset.socleRetrait; s.issueGeste = null; s.refusGeste = null;
      peindre();
      racine.querySelector('[data-socle-confirme-retrait]')?.focus();
    });
  }
  racine.querySelector('[data-socle-annule-retrait]')?.addEventListener('click', () => {
    const id = s.confirmingRetrait;
    s.confirmingRetrait = null;
    peindre();
    racine.querySelector(`[data-socle-retrait="${CSS.escape(id ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-socle-confirme-retrait]')?.addEventListener('click', (e) =>
    retirerDuSocle(e.currentTarget.dataset.socleConfirmeRetrait));

  const formulaire = racine.querySelector('[data-modale="socle"]');
  if (!formulaire) return;
  // Le protocole bascule le champ des ports SUR PLACE : repeindre arracherait le focus au sélecteur.
  const protocole = formulaire.querySelector('#socle-protocol');
  protocole.addEventListener('change', () => {
    s.values.protocol = protocole.value;
    formulaire.querySelector('[data-socle-ports]').hidden = protocole.value === 'icmp';
    planifierApercuSocle();
  });
  for (const champ of formulaire.querySelectorAll('#socle-ports, #socle-destination, #socle-label')) {
    champ.addEventListener('input', () => { s.values[champ.name] = champ.value; planifierApercuSocle(); });
  }
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    if (s.busy || !sortieComposable(s)) return;
    enregistrerSocle();
  });
}

function brancherSante() {
  const s = etat.sante;
  racine.querySelector('[data-ouvre="sante"]')?.addEventListener('click', () => ouvrirSante(null));
  racine.querySelector('[data-sante-standard]')?.addEventListener('click', ajouterSondesStandard);
  for (const bouton of racine.querySelectorAll('[data-sante-modifie]')) {
    bouton.addEventListener('click', () => {
      const sonde = (etat.detail?.health?.checks ?? []).find((c) => c.name === bouton.dataset.santeModifie);
      if (sonde) ouvrirSante(sonde);
    });
  }
  for (const bouton of racine.querySelectorAll('[data-sante-bascule]')) {
    bouton.addEventListener('click', () => gesteSante(() => appel(
      'POST', urlSante(`/${encodeURIComponent(bouton.dataset.sonde)}/${bouton.dataset.santeBascule}`))));
  }
  for (const bouton of racine.querySelectorAll('[data-sante-retrait]')) {
    bouton.addEventListener('click', () => {
      s.confirmingRetrait = bouton.dataset.santeRetrait;
      peindre();
      racine.querySelector('[data-sante-confirme-retrait]')?.focus();
    });
  }
  racine.querySelector('[data-sante-annule-retrait]')?.addEventListener('click', () => {
    const nom = s.confirmingRetrait;
    s.confirmingRetrait = null;
    peindre();
    racine.querySelector(`[data-sante-retrait="${CSS.escape(nom ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-sante-confirme-retrait]')?.addEventListener('click', (e) =>
    gesteSante(() => appel('DELETE', urlSante(`/${encodeURIComponent(e.currentTarget.dataset.santeConfirmeRetrait)}`))));

  const formulaire = racine.querySelector('[data-modale="sante"]');
  if (!formulaire) return;
  const menu = formulaire.querySelector('#sante-preset');
  const chaine = formulaire.querySelector('#sante-schedule');
  menu.addEventListener('change', () => {
    if (menu.value === PERSONNALISEE_SANTE) return;
    chaine.value = menu.value;
    s.values.schedule = menu.value;
    planifierApercuSante();
  });
  chaine.addEventListener('input', () => {
    s.values.schedule = chaine.value;
    menu.value = presetSante(chaine.value);
    planifierApercuSante();
  });
  // Le type bascule les deux groupes SUR PLACE : repeindre arracherait le focus au sélecteur.
  const type = formulaire.querySelector('#sante-kind');
  type.addEventListener('change', () => {
    s.values.kind = type.value;
    for (const groupe of formulaire.querySelectorAll('[data-sante-groupe]')) {
      groupe.hidden = groupe.dataset.santeGroupe !== type.value;
    }
    const attendu = formulaire.querySelector('label[for="sante-expected"]');
    if (attendu) attendu.textContent = type.value === 'http' ? 'Statut HTTP attendu' : 'Code de sortie attendu';
    s.values.expected = type.value === 'http' ? '200' : '0';
    formulaire.querySelector('#sante-expected').value = s.values.expected;
    planifierApercuSante();
  });
  for (const champ of formulaire.querySelectorAll('#sante-name, #sante-route, #sante-chemin, #sante-commande, #sante-expected, #sante-threshold')) {
    const evenement = champ.tagName === 'SELECT' ? 'change' : 'input';
    champ.addEventListener(evenement, () => { s.values[champ.name] = champ.value; planifierApercuSante(); });
  }
  formulaire.querySelector('[data-sante-tester]')?.addEventListener('click', essayerSante);
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    if (s.busy || s.erreur || !s.apercu) return;
    enregistrerSante();
  });
}

async function prendreInstantane() {
  const resultat = await agir('snapshot', () => appel(
    'POST', `/v1/sparks/${encodeURIComponent(etat.spark.name)}/snapshots`,
    { name: etat.admin.values.snapshot }));
  if (resultat?.ok) etat.admin.values = { ...ADMIN_VIDE.values };
}

/**
 * Restaure. Un refus « des instantanés plus récents bloquent » n'est pas une
 * erreur générique : il porte la liste de ce qui serait détruit, et c'est cette
 * liste qui rend la perte visible avant qu'on l'accepte (§26.5).
 */
async function restaurer(nom, accepteLaPerte) {
  const resultat = await agir('snapshot', () => appel(
    'POST', `/v1/sparks/${encodeURIComponent(etat.spark.name)}/snapshots/${encodeURIComponent(nom)}/restore`,
    accepteLaPerte ? { accept_losing_newer: true } : {}));
  const detail = resultat?.corps?.detail;
  if (!resultat?.ok && detail?.error === 'blocked_by_newer_snapshots') {
    etat.admin.refusal = { panel: 'snapshot', snapshot: nom,
                           message: detail.message, blocking: detail.blocking ?? [] };
    peindre();
    racine.querySelector('[data-accepte-perte]')?.focus();
  }
}

async function lancer(commande) {
  // SPK-164 · §67.8 : ce que la confirmation savait de la sauvegarde externe, avant que la fiche ne disparaisse avec le Spark.
  const sauvegardeVue = etat.sauvegardeSpark.spark === etat.spark?.name
    && Boolean(etat.sauvegardeSpark.coverage?.destination?.visible);
  etat.confirming = null;
  etat.status = 'loading';
  peindre();
  let detruit = null;
  try {
    const reponse = await relais(`/api/v1/sparks/${encodeURIComponent(etat.spark.name)}/${commande}?server=${encodeURIComponent(etat.server)}`,
                                 { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (commande === 'delete' && reponse.ok) {
      const corps = await reponse.json().catch(() => null);
      if (corps?.deleted) detruit = corps;
    }
  } catch { /* l'état réel sera relu ci-dessous */ }
  if (commande === 'delete') {
    // Le message de sortie NOMME la dernière sauvegarde du Spark détruit (la réponse la porte) ; sans suppression constatée, il n'y en a pas.
    etat.sortie = detruit ? { nom: detruit.deleted, derniere: detruit.last_backup ?? null, destinationVisible: sauvegardeVue } : null;
    etat.sauvegardeSpark = { ...SAUVEGARDE_INSTANTANES_VIDE };
    location.hash = '#/sparks';
    return router();
  }
  await router();
}

async function api(chemin) {
  const reponse = await fetch(`/api${chemin}${chemin.includes('?') ? '&' : '?'}server=${encodeURIComponent(etat.server)}`);
  const corps = await reponse.json();
  if (!reponse.ok) {
    const erreur = new Error(corps?.detail?.message ?? corps?.message ?? `HTTP ${reponse.status}`);
    // §22.3 : « absent » et `null` ne disent PAS la même chose. Un refus qui
    // PARLE du tunnel rend son état, fût-il `null` — aucun tunnel n'est alors
    // ouvert. Une erreur qui n'en parle pas ne doit rien laisser croire de lui :
    // la recopier en `null` effaçait ce qu'on savait du tunnel, et l'écran des
    // pools concluait ensuite au silence du transport SSH.
    erreur.tunnel = corps && 'tunnel' in corps ? corps.tunnel : undefined;
    // …et ce que le refus dit du tunnel remplace AUSSITÔT ce qu'on en savait.
    //
    // Ce rafraîchissement vivait dans trois chargeurs sur la douzaine qui
    // appellent `api` — et l'écran de la Forge n'en faisait pas partie. VU À
    // L'ÉCRAN le 2026-09-16, Forge coupée : « Tunnel ouvert » dans l'en-tête
    // au-dessus de « La Forge n'a pas répondu à travers le tunnel ». Le badge
    // mentait, donc la commande *Reconnecter* n'apparaissait jamais, et il
    // fallait relancer la console — la panne rapportée par le responsable.
    //
    // Ici, il vaut pour TOUS les appels : un quatrième chargeur oublié n'est
    // plus possible. Le badge est peint à part de la vue (`peindre` ne le
    // touche pas), donc on le repeint explicitement.
    if (erreur.tunnel !== undefined) {
      etat.tunnel = erreur.tunnel;
      peindreContexte();
    }
    // Le runtime nomme ses refus ; l'appelant en a besoin pour distinguer un
    // état nommé d'une panne (docs/DAT.md §27.8). `sparkd` les niche sous
    // `detail`, l'hôte console les pose à plat : les deux sont des refus nommés.
    erreur.code = corps?.detail?.error ?? corps?.error ?? null;
    throw erreur;
  }
  return corps;
}

async function chargerCreation() {
  etat.route = 'creation';
  // Le formulaire n'est peint QU'UNE FOIS, une fois les données là.
  //
  // Il l'était deux fois : une fois vide, puis une fois les pools reçus. Une
  // saisie faite entre les deux était effacée par le second rendu, qui repeint
  // depuis `etat.creation.values` avant que les écouteurs de la première peinture
  // n'aient pu y écrire. Trouvé par le parcours E2E, la fenêtre s'étant élargie
  // quand le catalogue a ajouté une seconde requête.
  etat.status = 'loading';
  peindre();
  try {
    // Le catalogue alimente la liste : seules les images que le dernier relevé
    // a trouvées sont proposées (docs/DAT.md §33.5).
    const catalogue = await api('/v1/images').catch(() => ({ images: [] }));
    etat.creation.images = (catalogue.images ?? []).filter((i) => i.state === 'verified');
    // SPK-174 : l'entrée par défaut du CATALOGUE décide — aucune image n'est figée dans le composant.
    if (etat.creation.images.length) {
      etat.creation.values.image = imagePreselectionnee(etat.creation.images, etat.creation.values.image);
    }
    const forge = await api('/v1/forge');
    etat.creation.pools = forge.pools;
    // Les cœurs physiques bornent le curseur du mode dédié (SPK-DS-07). Ils ne
    // vivent pas dans les pools : le pool CPU compte des parts, pas des cœurs.
    etat.creation.cores = forge.cpu?.cores_total ?? null;
  } catch {
    // Capacité inconnue : l'écran le dit plutôt que d'inventer des chiffres.
    // Sans bornes, pas de curseur — les quotas redeviennent des saisies (§6.9 bis).
    etat.creation.pools = null;
    etat.creation.cores = null;
  }
  etat.status = 'ready';
  peindre();
}

async function creer() {
  // Contrôles de FORME seulement. La capacité, c'est sparkd qui tranche (§25.3).
  etat.creation.errors = validateShape(etat.creation.values);
  etat.creation.refusal = null;
  if (Object.keys(etat.creation.errors).length > 0) {
    peindre();
    // §6.12 : amener le premier champ concerné et y déplacer le focus.
    const premier = Object.keys(etat.creation.errors)[0];
    racine.querySelector(`#${premier}`)?.focus();
    return;
  }

  etat.creation.submitting = true;
  peindre();
  const v = etat.creation.values;
  const corps = {
    name: v.name, image: v.image, cpu_mode: v.cpu_mode,
    memory_bytes: Math.round(v.memory_gib * 1024 ** 3),
    network_bps: Math.round(v.network_mbit * 1e6),
    // SPK-142 · §49.7 : le plafond, à part.
    network_burst_bps: Math.round(v.burst_mbit * 1e6),
    storage_bytes: Math.round(v.storage_gib * 1024 ** 3),
    ...(['shared', 'shared-pinned', 'shared-capped'].includes(v.cpu_mode)
      ? { cpu_reservation: v.cpu_reservation } : {}),
    // SPK-152 · §7.2 quater : le plafond, en mode plafonné comme en partagé plafonné.
    ...(['capped', 'shared-capped'].includes(v.cpu_mode) ? { cpu_max: v.cpu_max } : {}),
    ...(['dedicated', 'shared-pinned'].includes(v.cpu_mode) ? { cpu_cores: v.cpu_cores } : {}),
  };
  try {
    const reponse = await relais(`/api/v1/sparks?server=${encodeURIComponent(etat.server)}`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
    const rendu = await reponse.json();
    if (!reponse.ok) {
      // Le refus vient du serveur, et la saisie reste intacte (§25.2).
      etat.creation.refusal = rendu?.detail ?? { message: rendu?.message ?? `HTTP ${reponse.status}` };
      etat.creation.submitting = false;
      peindre();
      racine.querySelector('.refus')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    etat.creation.values = { ...DEFAUTS };
    etat.creation.plafondRegle = false;
    etat.creation.submitting = false;
    location.hash = `#/sparks/${encodeURIComponent(rendu.name)}`;
  } catch (erreur) {
    etat.creation.refusal = { message: erreur.message };
    etat.creation.submitting = false;
    peindre();
  }
}

/**
 * Ce qu'un redémarrage coûterait (SPK-87, docs/DAT.md §51.2).
 *
 * Une LECTURE. Elle ne part pas d'elle-même : elle exécute des commandes SUR la
 * Forge, et l'ouverture de l'écran ne doit pas y entrer.
 */
async function releverRedemarrage() {
  const r = etat.forge.rebootUi;
  r.erreur = null;
  r.releve = 'en-cours';
  r.busy = true;
  peindre();
  try {
    const reponse = await relais(
      `/api/forge/reboot?server=${encodeURIComponent(etat.server)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    r.releve = corps;
    // Les Sparks qui vont s'arrêter : c'est la production d'un tiers, et le
    // §51.2 en fait une des trois lignes qui décident.
    r.busy = true;
    const liste = await relais(`/api/v1/sparks?server=${encodeURIComponent(etat.server)}`)
      .then((x) => x.json()).catch(() => ({ sparks: [] }));
    etat.forge.sparks = liste.sparks ?? [];
  } catch (erreur) {
    r.erreur = erreur?.message ?? String(erreur);
    r.releve = null;
  }
  r.busy = false;
  peindre();
}

/**
 * Le geste (docs/DAT.md §51.1, §51.4).
 *
 * L'hôte relève de nouveau et refuse sur place si le noyau visé n'a pas de
 * module ZFS : l'écran ne décide pas, il montre.
 */
/**
 * « Isoler le parc » (SPK-109, docs/DAT.md §57.3, docs/PROD_MIGRATIONS.md OP-22).
 *
 * Le geste est celui du runtime : une entrée d'audit par Spark, le protégé
 * refuse. L'écran ne déduit rien de ce qu'il a demandé — il RELIT l'état après
 * (DESIGN_SYSTEM.md §1.3, §14.9).
 */
/**
 * Créer un réseau privé, puis supprimer un réseau (SPK-110, docs/DAT.md §58.4).
 *
 * Le refus de création s'affiche DANS la modale, près du bouton (§6.27) ; le
 * refus de suppression — un réseau habité, nommé — dans la section. L'écran
 * RELIT le catalogue après chaque geste (§1.3).
 */
async function creerReseau() {
  const ui = etat.forge.reseauxUi;
  ui.busy = true;
  ui.refusal = null;
  peindre();
  const resultat = await appel('POST', '/v1/networks', { name: ui.values.name, note: ui.values.note })
    .catch((erreur) => ({ ok: false, corps: { detail: { message: erreur.message } } }));
  if (resultat.ok) {
    ui.open = false;
    ui.values = { ...RESEAUX_VIDE.values };
    etat.forge.reseaux = await api('/v1/networks').catch(() => null);
  } else {
    const detail = resultat.corps?.detail ?? resultat.corps ?? {};
    ui.refusal = { modale: detail.message ?? 'Le serveur a refusé ce geste.' };
  }
  ui.busy = false;
  peindre();
}

async function supprimerReseau(nom) {
  const ui = etat.forge.reseauxUi;
  ui.busy = true;
  peindre();
  const resultat = await appel('DELETE', `/v1/networks/${encodeURIComponent(nom)}`)
    .catch((erreur) => ({ ok: false, corps: { detail: { message: erreur.message } } }));
  ui.confirming = null;
  if (resultat.ok) {
    etat.forge.reseaux = await api('/v1/networks').catch(() => null);
  } else {
    const detail = resultat.corps?.detail ?? resultat.corps ?? {};
    ui.refusal = { liste: detail.message ?? 'Le serveur a refusé ce geste.' };
  }
  ui.busy = false;
  peindre();
}

async function isolerLeParc() {
  const ui = etat.forge.isolationUi;
  ui.erreur = null;
  ui.busy = true;
  peindre();
  try {
    const reponse = await relais(
      `/api/v1/forge/isolation?server=${encodeURIComponent(etat.server)}`,
      { method: 'POST', headers: { 'content-type': 'application/json' } });
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.detail?.message ?? corps?.message ?? `HTTP ${reponse.status}`);
    ui.issue = corps;
    ui.confirme = false;
    etat.forge.isolation = await api('/v1/forge/isolation').catch(() => null);
  } catch (erreur) {
    ui.erreur = erreur?.message ?? String(erreur);
  }
  ui.busy = false;
  peindre();
}

async function engagerRedemarrage() {
  const r = etat.forge.rebootUi;
  r.erreur = null;
  r.busy = true;
  peindre();
  try {
    const reponse = await relais('/api/forge/reboot', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, confirm: r.frappe }),
    });
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    r.engage = true;
    r.confirme = false;
  } catch (erreur) {
    r.erreur = erreur?.message ?? String(erreur);
  }
  r.busy = false;
  peindre();
}

/**
 * Le dossier de déploiement d'un Spark (SPK-85, docs/DAT.md §44.9).
 *
 * La console ne le COMPOSE pas : elle demande au runtime le texte rendu depuis
 * l'unique modèle de briefing (§44.8), et se contente d'y joindre par où l'on
 * saute. Le fabriquer ici créerait une troisième vérité à côté des deux
 * projections posées dans la cellule.
 */
async function chargerDossier(nom) {
  const d = etat.dossier;
  d.status = 'chargement';
  d.texte = null;
  d.copie = null;
  d.message = null;
  d.ssh = null;
  d.modeDocker = null;
  d.copieSsh = null;
  const acces = rebondDuServeur(etat.servers.find((s) => s.name === etat.server));
  const parametres = new URLSearchParams();
  if (acces.jump) parametres.set('jump', acces.jump);
  if (acces.direct) parametres.set('direct', 'true');
  const suffixe = parametres.toString() ? `?${parametres}` : '';
  try {
    const rendu = await api(
      `/v1/sparks/${encodeURIComponent(nom)}/briefing${suffixe}`);
    d.status = 'pret';
    d.texte = rendu.markdown;
    d.ecritLe = (rendu.written_at ?? '').slice(0, 16).replace('T', ' ');
    d.amorce = Boolean(rendu.model?.bootstrap);
    // SPK-154 · §44.9.8 : les commandes de la section Accès, telles que sparkd
    // les compose — la console ne les recompose pas.
    d.ssh = Array.isArray(rendu.ssh_commands) ? rendu.ssh_commands : [];
    d.modeDocker = rendu.model?.docker?.mode ?? null;
  } catch (erreur) {
    // §14.6 : un Spark sans cellule n'est pas une panne du dossier. Les deux
    // états portent des textes distincts, et le remède de l'un n'est pas
    // l'autre — créer la cellule, ou signaler une lecture qui a échoué.
    d.status = erreur?.code === 'no_instance' ? 'absent' : 'erreur';
    d.message = erreur?.message ?? String(erreur);
  }
}

/**
 * Copie le dossier, et ne dit « copié » qu'une fois le presse-papier d'accord.
 *
 * @spec docs/BACKLOG.md#SPK-85 · docs/DESIGN_SYSTEM.md §1.3 (pas de succès
 *       simulé) · docs/DESIGN_SYSTEM_APP.md SPK-DS-19
 *
 * Même règle que la clé publique du SPK-74 : `navigator.clipboard` n'existe pas
 * hors contexte sûr et peut être refusée. Le refus renvoie au texte, qui reste
 * dépliable et sélectionnable — un bouton qui échouerait en silence serait pire
 * que pas de bouton.
 */
async function copierDossier() {
  const d = etat.dossier;
  if (!d.texte) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('presse-papier indisponible');
    await navigator.clipboard.writeText(d.texte);
    d.copie = { ok: true, message: 'Dossier copié dans le presse-papier : '
                + 'collez-le à votre agent.' };
  } catch {
    d.copie = { ok: false, message: 'Copie refusée par le navigateur : '
                + 'dépliez le texte ci-dessous et sélectionnez-le pour le copier.' };
  }
  peindre();
}

/**
 * Copie la commande SSH d'une porte, et ne dit « copiée » qu'une fois le
 * presse-papier d'accord.
 *
 * @spec docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-42, SPK-DS-19 · docs/DESIGN_SYSTEM.md
 *       §1.3 (pas de succès simulé)
 *
 * La commande est DÉJÀ chargée avec le détail : le clic ne déclenche aucune
 * requête, et l'écriture reste dans l'activation du geste. Le message porte le
 * compte copié, pour s'écrire sous sa ligne et nulle part ailleurs.
 */
async function copierCommandeSsh(user) {
  const d = etat.dossier;
  const commande = (d.ssh ?? []).find((porte) => porte.user === user)?.command;
  if (!commande) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('presse-papier indisponible');
    await navigator.clipboard.writeText(commande);
    d.copieSsh = { user, ok: true,
                   message: `Commande de ${user} copiée dans le presse-papier.` };
  } catch {
    d.copieSsh = { user, ok: false, message: 'Copie refusée par le navigateur : '
                   + 'sélectionnez la commande ci-dessus pour la copier.' };
  }
  // §14.3 : la repeinture rend le focus au bouton par son `data-ssh-copie`.
  peindre();
}

/**
 * Les trois notes d'un Spark, et les propositions de texte venues de la cellule.
 *
 * @spec docs/BACKLOG.md#SPK-104 · docs/DAT.md §54.9 (la surface), §54.10 (ce que
 *       la console en fait) · docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5, §55.9
 *
 * Deux lectures, et la seconde peut échouer sans emporter la première : le
 * registre fait foi pour les textes, la cellule seule sait s'il y a une
 * proposition. Les confondre ferait disparaître les notes d'un Spark arrêté.
 */
async function chargerNotes(nom) {
  const n = etat.notes;
  n.status = 'chargement';
  n.erreur = null;
  try {
    const rendu = await api(`/v1/sparks/${encodeURIComponent(nom)}/notes`);
    n.items = rendu.notes ?? [];
    n.status = 'pret';
  } catch (erreur) {
    n.status = 'erreur';
    n.erreur = erreur?.message ?? String(erreur);
    return;
  }
  try {
    const vues = await api(`/v1/sparks/${encodeURIComponent(nom)}/suggestions`);
    n.cellLue = Boolean(vues.cell_read);
    n.propositions = vues.suggestions ?? [];
  } catch {
    // §14.6 : ne pas avoir pu regarder n'est pas « aucune proposition ».
    // L'écran le DIT plutôt que d'afficher une absence qu'il n'a pas constatée.
    n.cellLue = false;
    n.propositions = [];
  }
}

/**
 * Enregistre une note. La RÉVISION éditée part avec le texte (§54.9).
 *
 * Un `409` n'est pas une panne : c'est le seul moment où le produit peut dire
 * qu'un texte allait être perdu. On garde donc la saisie et on montre les deux
 * (§1.5 bis).
 */
async function enregistrerNote(id, revision) {
  const n = etat.notes;
  const texte = n.brouillons?.[id];
  if (texte === undefined) return;
  n.busy = id;
  n.issue = null;
  n.conflit = null;
  peindre();
  const { ok, corps } = await appel(
    'PUT', `/v1/sparks/${encodeURIComponent(etat.spark.name)}/notes/${encodeURIComponent(id)}`,
    { body: texte, revision: Number(revision) });
  n.busy = null;
  if (ok) {
    delete n.brouillons[id];
    n.issue = { id, ok: true, message: 'Note enregistrée, et posée dans la cellule.' };
    await chargerNotes(etat.spark.name);
  } else if (corps?.detail?.error === 'stale_revision' && corps.detail.current) {
    n.conflit = { id, note: corps.detail.current };
    n.issue = { id, ok: false, message: corps.detail.message };
    await rafraichirNotesSansPerdreLaSaisie();
  } else {
    n.issue = { id, ok: false,
                message: corps?.detail?.message ?? 'La note n’a pas été enregistrée.' };
  }
  peindre();
}

/** Relit les notes SANS écraser ce qu'on est en train de taper (§1.5 bis). */
async function rafraichirNotesSansPerdreLaSaisie() {
  const brouillons = { ...etat.notes.brouillons };
  const conflit = etat.notes.conflit;
  const issue = etat.notes.issue;
  await chargerNotes(etat.spark.name);
  etat.notes.brouillons = brouillons;
  etat.notes.conflit = conflit;
  etat.notes.issue = issue;
}

/**
 * Accepte ou refuse une proposition de note (§55.5).
 *
 * L'empreinte relue part avec le geste : si l'agent a réécrit son fichier entre
 * l'affichage et la décision, le serveur refuse plutôt que d'appliquer un texte
 * que personne n'a lu (§55.5.2).
 */
async function trancherProposition(id, sha, accepte) {
  const n = etat.notes;
  const proposee = (n.propositions ?? []).find((p) => p.kind === id);
  n.busy = id;
  peindre();
  const { ok, corps } = await appel(
    'POST',
    `/v1/sparks/${encodeURIComponent(etat.spark.name)}/suggestions/`
    + `${encodeURIComponent(id)}/${accepte ? 'apply' : 'reject'}`,
    accepte ? { sha256: sha, body: proposee?.body ?? '' } : { sha256: sha });
  n.busy = null;
  n.issue = {
    id, ok,
    message: ok
      ? (accepte
        ? 'Version acceptée : elle remplace la note, et le fichier de la cellule est vidé.'
        : 'Proposition refusée : rien n’a été écrit, et le fichier de la cellule est vidé.')
      // §55.5 : un refus du PRODUIT ne consomme pas. Le dire évite de croire
      // que la proposition a disparu.
      : (corps?.detail?.message ?? 'La proposition n’a pas pu être traitée.')
        + ' La proposition reste dans la cellule.',
  };
  // `chargerNotes` ne touche pas à `issue` : le compte rendu du geste survit
  // donc à la relecture, et c'est ce qu'on veut — il dit ce qui vient d'arriver.
  await chargerNotes(etat.spark.name);
  peindre();
}

/**
 * Les propositions déposées dans la cellule (SPK-105, §55.9).
 *
 * @spec docs/BACKLOG.md#SPK-105 · docs/DAT.md §55.5 (consulter ne consomme
 *       pas), §55.5.2 (l'empreinte relue), §55.8, §55.9
 *
 * **Cette lecture ne consomme rien** : elle pose les `.?` absents et ne vide
 * aucun de ceux qui portent quelque chose. C'est la règle du §55.5, et c'est
 * elle qui permet à la disparition du texte de servir de signal à son auteur.
 */
async function chargerPropositions(nom) {
  const p = etat.propositions;
  p.status = 'chargement';
  p.erreur = null;
  try {
    const vues = await api(`/v1/sparks/${encodeURIComponent(nom)}/suggestions`);
    p.items = vues.suggestions ?? [];
    p.cellLue = Boolean(vues.cell_read);
    // SPK-186 · §75.9 : ce que le SERVEUR dit de chaque ligne d'une proposition de sondes, AVANT que
    // le propriétaire n'accepte. Il refait cette validation à l'acceptation ; celle-ci sert à nommer
    // la ligne fautive, pas à décider à sa place.
    await validerPropositionSante(nom);
    // SPK-194 · §78.7 : même règle pour une proposition de sorties — le serveur sait ce que le socle ouvre
    // déjà, et ce qui touche le réseau des Sparks ; l'écran ne le devine pas.
    await validerPropositionSortie(nom);
    p.status = 'pret';
  } catch (erreur) {
    // §14.6 : ne pas avoir pu regarder n'est pas « aucune proposition ». On ne
    // rend alors AUCUNE bannière — en afficher une vide affirmerait plus qu'on
    // ne sait, et une absence constatée est ce qui déciderait l'exploitant.
    p.status = 'erreur';
    p.items = [];
    p.cellLue = false;
    p.erreur = erreur?.message ?? String(erreur);
  }
}

/**
 * Applique ou refuse une proposition, puis relit (§55.5).
 *
 * `appliquer` envoie les entrées **structurées** que l'écran a montrées, jamais
 * le texte : le serveur refuse sans deviner, et l'on applique exactement ce qui
 * a été relu (§55.8). L'empreinte part avec, pour que le serveur refuse si
 * l'agent a réécrit son fichier entre-temps (§55.5.2).
 */
async function trancherSuggestion(kind, sha, appliquer) {
  const p = etat.propositions;
  const suggestion = (p.items ?? []).find((s) => s.kind === kind);
  if (!suggestion) return;
  p.busy = kind;
  p.issue = null;
  peindre();

  // SPK-211 · §43.7 bis.4 : ce que la case « Recréer ensuite » NOMME au moment
  // du clic — la recréation qui suit ne touchera que ceux-là.
  const fichierEnv = { variables: fichierDe(false), secrets: fichierDe(true) }[kind] ?? null;
  const nommes = fichierEnv ? nommesParLaCase(etat.envDocker, [fichierEnv]) : [];
  const recreer = Boolean(fichierEnv) && p.recreer?.[kind] !== false;

  let corpsEnvoye = { sha256: sha };
  if (appliquer) {
    // Ce qui part est construit à côté de ce qui s'affiche (§55.8), et porte la
    // valeur SAISIE là où la proposition en demandait une (§55.3.3).
    corpsEnvoye = {
      sha256: sha,
      entries: entreesAppliquees(p, kind, comprendre(suggestion).entrees),
      // SPK-114 · §55.5 : ce qui n'est pas retenu reste dans la cellule.
      conserver: lignesAConserver(p, suggestion),
    };
  }

  const { ok, corps } = await appel(
    'POST',
    `/v1/sparks/${encodeURIComponent(etat.spark.name)}/suggestions/`
    + `${encodeURIComponent(kind)}/${appliquer ? 'apply' : 'reject'}`,
    corpsEnvoye);
  p.busy = null;
  p.issue = {
    kind, ok,
    message: ok
      ? (appliquer
        // SPK-114 : le compte rendu dit ce qui attend ENCORE, tel que le
        // serveur l'a réécrit — pas ce que l'écran croit avoir laissé.
        ? (corps?.pending
          ? `Proposition appliquée en partie : ${corps.pending} ligne(s) `
            + 'reste(nt) en attente dans la cellule.'
          : 'Proposition appliquée, et le fichier de la cellule est vidé.')
        : 'Proposition refusée : rien n’a été écrit, et le fichier de la cellule est vidé.')
      // §55.5 : un refus du PRODUIT ne consomme pas. Le dire évite de croire la
      // proposition perdue, et d'aller la redemander à son auteur.
      : (corps?.detail?.message ?? 'La proposition n’a pas pu être traitée.')
        + ' Elle reste dans la cellule : son auteur peut la corriger.',
  };
  if (ok) {
    // Ce qui vient d'être appliqué change l'écran d'à côté : on relit la facette
    // entière plutôt que de deviner son nouvel état (§26.6).
    delete p.exclues[kind];
    delete p.secrets[kind];
    delete p.tls[kind];
    delete p.valeurs[kind];
    p.ouvert = null;
    const issue = p.issue;
    await chargerDetail(etat.spark.name, etat.facette);
    etat.propositions.issue = issue;
    if (appliquer && fichierEnv) await recreerApresEcriture([fichierEnv], nommes, recreer);
  } else {
    await chargerPropositions(etat.spark.name);
  }
  peindre();
}

async function chargerDetail(nom, facette = '') {
  etat.route = 'detail';
  etat.facette = facette;
  etat.status = 'loading';
  etat.error = null;
  // §37.6 : la collecte ne survit pas au changement de facette. Un relevé lancé
  // pour un Spark continuerait sinon à interroger l'ancien depuis l'écran du
  // suivant.
  arreterDocker();
  if (facette !== 'docker') etat.docker = { ...DOCKER_VIDE };
  // Le conteneur ouvert appartient à l'écran qui l'a demandé. Le garder en
  // changeant de Spark afficherait le conteneur de l'un sous le nom de l'autre.
  else Object.assign(etat.docker, { ouvert: null, detail: null, journaux: null,
                                    confirme: null, enCours: null, issue: null });
  // SPK-76 · §42.6 : le relevé d'amorçage porte sur UNE cellule. Il n'était
  // jamais remis à zéro : l'état d'un Spark s'affichait donc sur la fiche du
  // suivant — même symptôme que celui que le §37.6 corrige juste au-dessus pour
  // Docker, et pour la même raison.
  //
  // Trouvé en produisant les captures : après le refus d'`alpine-demo`, la fiche
  // d'`ubuntu-24` — parfaitement amorçable — n'offrait plus le geste, parce
  // qu'elle héritait du `supported: false` de l'autre. Aucune preuve de rendu ne
  // pouvait l'attraper : elles peignent une fiche à la fois.
  if (etat.spark?.name !== nom) {
    etat.amorcage = { ...AMORCAGE_VIDE };
    // SPK-190 : la phrase du dernier ajout de sondes standards est celle de CE Spark-là.
    etat.sante.resultatStandard = null;
    // SPK-195 : l'issue d'un geste de sortie, et une confirmation ouverte, sont celles de CE Spark-là.
    Object.assign(etat.sortieSpark, { confirmingRetrait: null, confirmingFiltre: false, refusGeste: null, issueGeste: null });
  }
  peindre();
  try {
    etat.spark = await api(`/v1/sparks/${encodeURIComponent(nom)}`);
    const [usage, routes, sshConfig, registry, snapshots, audit, publies,
           env, catalogue, forge, , isolation, reseauDuSpark, reseaux,
           projets, sla, health, canalAlerte, santeStandard, egress] = await Promise.all([
      api(`/v1/sparks/${encodeURIComponent(nom)}/usage`).catch(() => null),
      api('/v1/ingress').then((r) => r.routes.filter((x) => x.spark_name === nom)).catch(() => []),
      api(`/v1/sparks/${encodeURIComponent(nom)}/ssh-config`).catch(() => null),
      api('/v1/ssh-keys').then((r) => r.keys).catch(() => []),
      api(`/v1/sparks/${encodeURIComponent(nom)}/snapshots`).then((s) => s.snapshots).catch(() => []),
      api('/v1/audit?limit=200').then((a) => a.entries.filter((e) => e.target_id === etat.spark.id)).catch(() => []),
      // SPK-49 · §39.2 : la liste est celle de la FORGE ; on ne garde que les
      // ports qui mènent à CE Spark, mais les réservés valent pour la machine.
      api('/v1/ports').catch(() => ({ ports: [], reserved: [] })),
      // SPK-58 · §43.9.4 : le jeu RÉSOLU, avec l'origine de chaque valeur. On
      // le demande au serveur plutôt que de croiser deux listes ici : la
      // surcharge est une règle métier, et l'écran n'en est pas l'autorité
      // (DESIGN_SYSTEM.md §1.2).
      api(`/v1/sparks/${encodeURIComponent(nom)}/env`).then((r) => r.env).catch(() => []),
      // SPK-64 · §43.6 révisé : le CATALOGUE de la Forge, pour que la facette
      // puisse offrir une case par entrée. Il est demandé même quand rien n'est
      // coché — c'est justement l'écran qui doit montrer ce qui NE descend pas.
      api('/v1/env').then((r) => r.env).catch(() => []),
      // Les mêmes bornes qu'à la création : capacité TOTALE de la Forge et
      // nombre de cœurs physiques. Si le relevé échoue, chaque quota se replie
      // localement en saisie numérique (§6.9 bis).
      api('/v1/forge').catch(() => null),
      // SPK-85 · §44.9.4 : le dossier de déploiement, en parallèle du reste. Il
      // ne coûte qu'une lecture du registre — cette route n'exécute RIEN dans la
      // cellule —, et il est chargé AVEC le détail pour que le bouton copie sans
      // attendre : un `await` glissé entre le clic et `writeText` perd
      // l'activation du geste sur certains navigateurs, et la copie échoue alors
      // sans raison lisible.
      chargerDossier(nom),
      // SPK-109 · §57.3 : ce que dit Incus de l'isolation de CE Spark.
      api(`/v1/sparks/${encodeURIComponent(nom)}/isolation`).catch(() => null),
      // SPK-110 · §58.5 : les adhésions du Spark, et les réseaux qu'il peut
      // rejoindre ; SPK-111 · §59.4 : les liens qu'il expose et ceux qu'il joint.
      api(`/v1/sparks/${encodeURIComponent(nom)}/networks`).catch(() => ({})),
      api('/v1/networks').then((r) => r.networks).catch(() => []),
      // SPK-116 · §61.4 : les projets de la Forge, pour la section Projets.
      api('/v1/projects').then((r) => r.projects).catch(() => null),
      // SPK-183 · §74.10 : la politique de SLA. `null` si la lecture échoue : l'écran le DIT
      // plutôt que de montrer « aucun SLA » (§14.6).
      api(`/v1/sparks/${encodeURIComponent(nom)}/sla`).catch(() => null),
      // SPK-186 · §75.10 : les sondes, et si un canal d'alerte est configuré. `null` dans les deux
      // cas = « illisible », que l'écran DIT : ne pas avoir pu lire n'est pas « aucune sonde ».
      api(`/v1/sparks/${encodeURIComponent(nom)}/health`).catch(() => null),
      api('/v1/notify/channels').then((c) => Boolean(c?.live?.configured || c?.live_smtp?.configured)).catch(() => null),
      // SPK-190 · §77.4 : ce que « Ajouter les sondes standards » poserait. `null` si illisible : pas de bouton.
      api(`/v1/sparks/${encodeURIComponent(nom)}/health/standard`).catch(() => null),
      // SPK-195 · §78.9 : la sortie du Spark. `null` si illisible : l'écran ne dit ni « filtrée » ni « non filtrée ».
      api(`/v1/sparks/${encodeURIComponent(nom)}/egress`).catch(() => null),
    ]);
    etat.detail = { usage, routes, keys: sshConfig?.keys ?? [], registry, sshConfig,
                    snapshots, audit, isolation, reseaux, projets, sla, health, canalAlerte, santeStandard, egress,
                    memberships: reseauDuSpark.memberships ?? [],
                    exposed: reseauDuSpark.exposed ?? [],
                    consumable: reseauDuSpark.consumable ?? [],
                    ports: (publies.ports ?? []).filter((p) => p.spark_id === etat.spark.id),
                    reservedPorts: publies.reserved ?? [], env, catalogue,
                    pools: forge?.pools ?? null, cores: forge?.cpu?.cores_total ?? null };
    etat.status = 'ready';
  } catch (erreur) {
    etat.status = 'error';
    etat.error = erreur;
  }
  // SPK-130 · §18.7 : « relevé en cours » s'annonce DANS la première peinture,
  // pas par une seconde. Chaque repeinture reconstruit la section : une de
  // moins, c'est une ligne de moins qui se détache sous le pointeur.
  const releverRoutes = facette === 'routes' && etat.status === 'ready'
    && (etat.detail?.routes ?? []).length > 0;
  if (releverRoutes) etat.admin.diagRoutes = { ...ADMIN_VIDE.diagRoutes, chargement: true };
  peindre();
  // SPK-78 · §38.9.1 : l'état DNS des routes, relevé chez le fournisseur. Il
  // part APRÈS la peinture et seulement sur la facette qui le montre : le détail
  // d'un Spark ne doit pas attendre un service extérieur dont il n'a pas besoin
  // (même raison qu'au §38.6 pour le catalogue des recettes).
  if (facette === 'routes' && etat.status === 'ready') {
    chargerEtatDnsRoutes(etat.detail?.routes ?? []);
    // SPK-130 · §18.7 : Caddy et les certificats, relevés par sparkd à CHAQUE
    // visite — même raison, et même moment, que l'état DNS.
    chargerDiagnosticRoutes({ dejaAnnonce: releverRoutes });
  }
  // SPK-93 · §52.11 : les courbes partent APRES la peinture et SEULEMENT sur la
  // facette qui les montre. Une serie de deux cent quarante seaux n'a rien a
  // faire dans le chargement des six autres facettes.
  // SPK-104 · §54.10 : les notes partent APRÈS la peinture et SEULEMENT sur la
  // facette qui les montre. Elles coûtent une lecture de la cellule, et les huit
  // autres facettes n'en ont aucun usage.
  // SPK-105 · §55.9 : les propositions ne se lisent que sur les facettes qui
  // les montrent. Six lectures de la cellule n'ont rien à faire dans les six
  // autres facettes, et le §55.5 veut que cette lecture ne consomme rien.
  // SPK-186 : la facette Santé montre les propositions de sondes (`health.?`) — sans elle dans cette liste,
  // la bannière n'aurait jamais paru, et aucun test de rendu ne l'aurait dit (il peint un état donné).
  // SPK-195 : la facette Sortie montre les propositions de sorties (`firewall.?`), pour la même raison.
  // SPK-211 · §43.7 bis.4 : qui lit les fichiers d'environnement — pour l'avis,
  // la case « Recréer ensuite » et l'import. Lu à l'ouverture et après chaque
  // écriture, jamais en continu ; une autre facette l'oublie, avec sa recréation.
  if (facette === 'environnement' && etat.status === 'ready') {
    await chargerEnvDocker(nom);
  } else if (!etat.recreationEnv.enCours) {
    etat.envDocker = { ...ENV_DOCKER_VIDE };
    etat.recreationEnv = { ...RECREATION_ENV_VIDE };
  }
  if (['environnement', 'routes', 'sante', 'sortie'].includes(facette) && etat.status === 'ready') {
    await chargerPropositions(nom);
    peindre();
  } else if (!['environnement', 'routes'].includes(facette)) {
    etat.propositions = { ...PROPOSITIONS_VIDE, items: [], exclues: {},
                         secrets: {}, tls: {}, valeurs: {} };
  }
  // SPK-164 · §67.8 : la marque de sauvegarde externe ne se lit que sur la facette qui la montre, APRÈS la peinture — la
  // lecture du service n'a pas à retarder l'affichage des instantanés eux-mêmes.
  if (facette === 'instantanes' && etat.status === 'ready') chargerSauvegardeSpark(nom);
  else arreterSuiviSauvegardeSpark();
  if (facette === 'notes' && etat.status === 'ready') {
    await chargerNotes(nom);
    peindre();
  } else if (facette !== 'notes') {
    // Les notes appartiennent à l'écran qui les a demandées : les garder
    // afficherait celles d'un Spark sous le nom du suivant — le défaut que le
    // §37.6 corrige pour Docker, et le §52.11 pour les mesures.
    etat.notes = { ...NOTES_VIDE, brouillons: {}, items: [], propositions: [],
                   deplies: {} };
  }
  if (facette === 'mesures' && etat.status === 'ready') {
    chargerMesuresSpark(nom);
  } else if (facette !== 'mesures') {
    // Les mesures appartiennent a l'ecran qui les a demandees : les garder
    // afficherait la serie d'un Spark sous le nom du suivant, exactement le
    // defaut que le §37.6 corrige pour Docker.
    etat.mesures = { ...SUPERVISION_VIDE, fenetre: etat.mesures.fenetre };
  }
  // SPK-75 · §37.4.8 : la reprise. Une session choisie dans le widget, ou —
  // faute de choix explicite — celle que ce Spark porte déjà. Sans ce second
  // cas, revenir sur la facette après un rechargement en ouvrirait une SECONDE
  // à côté de la première, qu'on ne retrouverait jamais.
  const reprise = sessionAReprendre
    ?? (facette === 'terminal'
      ? etat.sessions.items.find((s) => s.spark === etat.spark?.name && !s.container
          && (!s.forge || s.forge === etat.server))
      : null);
  if (reprise && etat.status === 'ready' && facette === 'terminal'
      && reprise.spark === etat.spark?.name && (!reprise.forge || reprise.forge === etat.server)) {
    sessionAReprendre = null;
    await suivreSessionTerminal(reprise);
  }
  // SPK-95 · §42.2 quater, SPK-DS-21 : les PORTES de la cellule. Elles se lisent
  // au REGISTRE — le briefing n'entre pas dans le Spark (§44.9.4) —, donc à
  // l'ouverture de la facette et non à chaque peinture. La règle « root
  // toujours, spark-docker si le mode relevé est rootless » vit dans `sparkd` :
  // la recopier ici ferait deux vérités qui divergeraient.
  if (etat.facette === 'terminal' && etat.status === 'ready') {
    releverPortesTerminal();
  }
  // SPK-44 · §37.6 : la collecte commence à l'OUVERTURE de l'onglet, pas avant.
  // Un Spark dont on ne regarde pas le Docker n'est jamais interrogé.
  if (etat.facette === 'docker' && etat.status === 'ready') {
    releverDocker({ premier: true });
  }
  // SPK-74 · §17.5 : l'identité se lit en exécutant une commande DANS la
  // cellule. On ne la relève donc qu'à l'ouverture de sa facette — la lire à
  // chaque affichage exécuterait un `incus exec` chez le locataire pour un
  // écran que personne ne regarde, exactement le motif du §37.6.
  if (etat.facette === 'cles' && etat.status === 'ready') {
    releverIdentite();
    releverGithub();
  }
}

/**
 * Relève l'identité SSH que le Spark présente (SPK-74, docs/DAT.md §17.5).
 *
 * Lire ne refuse pas sur un Spark arrêté : le runtime rend l'état
 * « indisponible », que la section distingue de « absente » (§14.6). Les
 * fondre ferait créer une seconde identité en croyant réparer la première.
 */
async function releverIdentite() {
  const i = etat.identite;
  i.status = 'chargement';
  i.erreur = null;
  peindre();
  try {
    i.releve = await api(`/v1/sparks/${encodeURIComponent(etat.spark.name)}/identity`);
    i.status = 'pret';
  } catch (erreur) {
    i.status = 'erreur';
    i.erreur = erreur?.message ?? String(erreur);
  }
  peindre();
}

/**
 * Fait naître l'identité DANS la cellule, puis RELIT (§26.6).
 *
 * Aucun optimisme d'interface : la clé affichée doit être celle que la cellule
 * porte, pas celle que la réponse annonce. `remplacer` est un geste distinct,
 * confirmé par la frappe du nom (§6.23).
 */
async function creerIdentite(remplacer = false) {
  const i = etat.identite;
  i.busy = true;
  i.erreur = null;
  i.copie = null;
  peindre();
  const { ok, corps } = await appel(
    'POST', `/v1/sparks/${encodeURIComponent(etat.spark.name)}/identity`,
    remplacer ? { replace: true } : {});
  i.busy = false;
  if (!ok) {
    i.erreur = corps?.detail?.message ?? corps?.message ?? 'Le geste a échoué.';
    peindre();
    return;
  }
  i.confirming = null;
  i.frappe = '';
  await releverIdentite();
}

/**
 * Copie la clé publique, et ne dit « copié » qu'une fois le presse-papier
 * d'accord (§1.3 : pas de succès simulé).
 *
 * `navigator.clipboard` n'existe pas hors contexte sûr et peut être refusée.
 * Le refus renvoie alors au bloc, qui reste sélectionnable : un bouton qui
 * échouerait en silence serait pire que pas de bouton.
 */
async function copierIdentite() {
  const i = etat.identite;
  const cle = i.releve?.public_key;
  if (!cle) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('presse-papier indisponible');
    await navigator.clipboard.writeText(cle);
    i.copie = { ok: true, message: 'Clé publique copiée dans le presse-papier.' };
  } catch {
    i.copie = { ok: false, message: 'Copie refusée par le navigateur : '
                + 'sélectionnez le texte de la clé ci-dessus pour la copier.' };
  }
  peindre();
}

/**
 * Le dépôt GitHub de ce Spark (SPK-178, docs/DAT.md §71).
 *
 * Chaque geste passe par l'HÔTE console, qui tient le jeton : le navigateur ne le
 * voit jamais, et ne désigne pas la clé — l'hôte la relit chez `sparkd`.
 *
 * Ce qui est affiché vient d'UN Spark. Changer de Spark repart d'un état vide :
 * montrer le dépôt de l'un sur la page de l'autre ferait agir sur le mauvais.
 */
function nouveauDepotCle() {
  etat.depotCle = { ...DEPOT_CLE_VIDE, spark: etat.spark?.name ?? null };
  return etat.depotCle;
}

/**
 * Donne le focus à un contrôle de la section, après la repeinture (§6.22, §14.3).
 *
 * `peindre()` reconstruit la section : un contrôle qui disparaît (« Retirer »
 * après un retrait) laisserait le focus sur le corps de la page. Le geste nomme
 * donc lui-même où il doit retomber.
 */
function focaliserDepot(selecteur) {
  document.querySelector(selecteur)?.focus();
}

/** Relève si la fonction est activée sur ce poste. N'appelle jamais GitHub. */
async function releverGithub(force = false) {
  let d = etat.depotCle;
  if (d.spark !== etat.spark?.name) d = nouveauDepotCle();
  else if (!force && (d.status === 'pret' || d.status === 'chargement')) return;
  d.status = 'chargement';
  d.erreur = null;
  peindre();
  try {
    const reponse = await fetch('/api/github/etat');
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? 'La console ne répond pas.');
    d.configured = corps.configured;
    d.reason = corps.reason;
    d.status = 'pret';
  } catch (erreur) {
    d.status = 'erreur';
    d.erreur = erreur?.message ?? String(erreur);
  }
  peindre();
}

/**
 * Appelle un geste de l'hôte. Rend `{ ok, corps }` : un refus est une réponse,
 * pas une exception qui renverrait à l'écran d'erreur global.
 */
async function gesteGithub(methode, chemin) {
  const d = etat.depotCle;
  try {
    const reponse = await fetch(chemin, {
      method: methode, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        server: etat.server, spark: etat.spark.name,
        repository: d.repository.trim(), write: d.ecriture === true,
      }),
    });
    let corps = null;
    try { corps = await reponse.json(); } catch { /* corps vide */ }
    return { ok: reponse.ok, corps };
  } catch (erreur) {
    return { ok: false, corps: { message: erreur?.message ?? String(erreur) } };
  }
}

/**
 * Relit la clé chez GitHub et date le relevé (§6.13). Rien n'est déduit de la
 * réponse du geste qui précède : l'écran montre l'état RELU (§1.3).
 */
async function verifierCle() {
  const d = etat.depotCle;
  d.busy = 'verifier';
  d.erreur = null;
  d.info = null;
  d.confirming = null;
  peindre();
  const { ok, corps } = await gesteGithub('POST', '/api/github/cle/verifier');
  d.busy = null;
  if (ok) {
    d.bilan = corps;
    d.releveLe = new Date().toISOString();
  } else {
    d.bilan = null;
    d.erreur = corps?.message ?? 'La vérification a échoué.';
  }
  peindre();
}

async function poserCle() {
  const d = etat.depotCle;
  d.busy = 'poser';
  d.erreur = null;
  d.info = null;
  d.confirming = null;
  peindre();
  const { ok, corps } = await gesteGithub('POST', '/api/github/cle/poser');
  if (!ok) {
    d.busy = null;
    d.erreur = corps?.message ?? 'La pose a échoué.';
    peindre();
    return;
  }
  const acces = corps.access === 'ecriture' ? 'écriture' : 'lecture seule';
  const journalise = corps.journalise;
  const dit = corps.changed === false
    ? `La clé était déjà posée en ${acces} : rien n'a changé.`
    : corps.replaced
      ? `Clé périmée remplacée, posée en ${acces}.`
      : `Clé posée en ${acces}.`;
  // §1.3 : le résultat du geste n'est pas l'état — on relit.
  await verifierCle();
  if (!d.erreur) {
    d.info = dit;
    d.journalise = journalise ?? null;
  }
  peindre();
  focaliserDepot('[data-depot-verifier]');
}

async function retirerCle() {
  const d = etat.depotCle;
  d.busy = 'retirer';
  d.erreur = null;
  d.info = null;
  d.confirming = null;
  peindre();
  const { ok, corps } = await gesteGithub('DELETE', '/api/github/cle');
  if (!ok) {
    d.busy = null;
    d.erreur = corps?.message ?? 'Le retrait a échoué.';
    peindre();
    return;
  }
  const journalise = corps.journalise;
  await verifierCle();
  if (!d.erreur) {
    d.info = 'Clé retirée du dépôt.';
    d.journalise = journalise ?? null;
  }
  peindre();
  focaliserDepot('[data-depot-verifier]');
}

/**
 * Écran des pools (docs/DAT.md §27).
 *
 * Une topologie jamais relevée répond `409 forge_not_synced` : ce n'est pas une
 * panne mais une machine qu'on n'a pas encore interrogée, et l'écran présente
 * son remède comme une action (§27.8).
 */
async function chargerHote() {
  etat.route = 'forge';
  etat.forge.status = 'loading';
  etat.forge.error = null;
  peindre();
  // Le journal ne dépend pas de `/healthz` : il reste donc visible sur une
  // machine neuve ou après une coupure du plan de contrôle.
  await chargerEtatInstallation({ restaurer: true });
  // SPK-68 · §50.1 : SSH peut être établi alors que sparkd ne répond pas. Dans
  // ce cas, l'assistant est précisément le seul parcours utile ; appeler quand
  // même les routes ordinaires produirait un 502 trompeur dans le navigateur.
  if (etat.tunnel?.state !== 'ready') {
    etat.forge.status = etat.tunnel?.transportState === 'ready'
      ? 'control-unavailable' : 'error';
    // Le motif vient du tunnel, jamais d'une supposition : un tunnel dont on ne
    // sait rien n'est pas un transport en panne (§22.3, vocabulaire partagé).
    etat.forge.error = etat.forge.status === 'error'
      ? new Error(tunnelFailureMessage(etat.tunnel)) : null;
    peindre();
    return;
  }
  try {
    etat.forge.host = await api('/v1/forge');
    const [cores, sparks, isolation, reseaux] = await Promise.all([
      api('/v1/forge/cores').catch(() => null),
      api('/v1/sparks').then((r) => r.sparks).catch(() => []),
      // SPK-109 · §57.3 : lue dans Incus à chaque ouverture de l'écran ; une
      // lecture en échec rend `null`, que l'écran nomme (§14.6).
      api('/v1/forge/isolation').catch(() => null),
      // SPK-110 · §58.5 : le catalogue, membres compris.
      api('/v1/networks').catch(() => null),
    ]);
    etat.forge.cores = cores;
    etat.forge.isolation = isolation;
    etat.forge.reseaux = reseaux;
    // La carte des cœurs porte des identifiants de Sparks ; l'écran affiche des
    // NOMS. Un identifiant interne sans intérêt ne doit pas atteindre l'écran
    // (docs/DESIGN_SYSTEM.md §3.1).
    etat.forge.sparkNames = Object.fromEntries(sparks.map((s) => [s.id, s.name]));
    etat.forge.status = 'ready';
  } catch (erreur) {
    etat.forge.error = erreur;
    etat.forge.status = erreur.code === 'forge_not_synced' ? 'not-synced' : 'error';
  }
  // Un chargement TARDIF ne repeint pas un autre écran : sur une vraie Forge, ces lectures prennent
  // plusieurs secondes, et le résultat arrivait par-dessus l'onglet Alertes — effaçant ce qu'on y tapait
  // (vu le 2026-11-18 sur spark-010). L'état est à jour ; la vue Forge le montrera à son retour.
  if (etat.route !== 'forge') return;
  peindre();
  // SPK-53 · §40.3 : la comparaison suit l'écran, sans le retenir. Elle ne coûte
  // qu'une lecture de `/v1/forge` et un `git` sur CE poste — rien n'est exécuté
  // sur la Forge, contrairement au relevé de topologie.
  if (etat.forge.status === 'ready') comparerBuild();
}

/**
 * Confronte le code déployé sur la Forge à celui de ce poste (SPK-53, §40.3).
 *
 * Ne conclut jamais à la place du serveur : les six verdicts viennent de l'hôte
 * console, qui a le tunnel ET le dépôt.
 */
async function comparerBuild({ silencieux = false, conserverEnEchec = false } = {}) {
  const f = etat.forge;
  if (!silencieux) {
    f.build = 'en-cours';
    peindre();
  }
  try {
    const reponse = await fetch(
      `/api/forge/build?server=${encodeURIComponent(etat.server)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    // Les libellés viennent du SERVEUR : ils sont le contrat du §40.3, pas une
    // formulation d'écran. Les recopier ici en ferait une seconde vérité — et
    // le module qui les porte importe `node:child_process`, donc il n'a rien à
    // faire dans un navigateur.
    f.build = corps;
  } catch (erreur) {
    // §14.6 : ne pas avoir pu comparer n'est pas « à jour ». On le DIT.
    // Après un GESTE, la dernière build connue reste toutefois le point de
    // reprise. La masquer pendant l'interruption serait perdre l'information
    // au seul moment où elle sert (§40.6, SPK-DS-13).
    if (!conserverEnEchec) {
      f.build = { verdict: 'indisponible', titre: 'Comparaison impossible',
                  detail: erreur?.message ?? String(erreur) };
    }
  }
  // La comparaison suit l'écran de la Forge, elle ne repeint pas un autre (voir `chargerHote`).
  if (etat.route === 'forge') peindre();
}

/** Ouvre dans le flux la confirmation sensible du geste choisi. */
function demanderMiseAJour(kind) {
  etat.forge.updateUi.kind = kind;
  etat.forge.updateUi.confirmation = kind;
  etat.forge.updateUi.result = null;
  etat.forge.updateUi.status = 'idle';
  peindre();
  racine.querySelector(`[data-action="confirmer-${kind}"]`)?.focus();
}

function annulerMiseAJour() {
  const kind = etat.forge.updateUi.confirmation;
  etat.forge.updateUi.confirmation = null;
  peindre();
  racine.querySelector(`[data-action="demander-${kind}"]`)?.focus();
}

/**
 * Le corps ne porte que le serveur. Empreintes, URL et script restent chez
 * l'hôte console (§40.6), y compris pour le retour arrière.
 */
async function executerMiseAJour(kind) {
  const ui = etat.forge.updateUi;
  ui.kind = kind;
  ui.confirmation = null;
  ui.status = 'running';
  ui.result = null;
  peindre();
  try {
    const response = await fetch(`/api/forge/${kind}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server }),
    });
    const body = await response.json();
    ui.result = response.ok ? body : { state: 'failed', ...body };
    ui.status = response.ok && body.state === 'success' ? 'success' : 'failed';
  } catch (error) {
    ui.status = 'failed';
    ui.result = { state: 'failed', error: 'network_error',
                  message: error?.message ?? String(error) };
  }
  // La comparaison relit la build sans effacer le compte rendu que l'on vient
  // d'obtenir. C'est elle qui rend aussi l'éventuel reçu de retour arrière.
  await comparerBuild({ silencieux: true, conserverEnEchec: true });
}

async function relever() {
  etat.forge.syncing = true;
  peindre();
  try {
    await relais(`/api/v1/forge/sync?server=${encodeURIComponent(etat.server)}`,
                 { method: 'POST', headers: { 'content-type': 'application/json' } });
  } catch { /* l'état réel sera relu ci-dessous */ }
  etat.forge.syncing = false;
  await chargerHote();
}

/**
 * SPK-68 · §50.2 : cet appel cible l'hôte console, pas le relais sparkd. Il
 * reste donc utilisable précisément lorsqu'une Forge neuve n'a pas d'API.
 */
async function diagnostiquerForge() {
  const installer = etat.forge.installer;
  if (installer.execution?.status === 'running') return;
  installer.status = 'running';
  installer.error = null;
  installer.planError = null;
  installer.plan = null;
  installer.confirmation = '';
  installer.accepted = false;
  peindre();
  try {
    const reponse = await fetch('/api/forge/diagnostic', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server }),
    });
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    installer.status = 'ready';
    installer.result = corps;
    // L'instant de CE relevé : il dit si le journal d'une installation arrêtée lui est antérieur (§50.4).
    installer.releveA = new Date().toISOString();
    // §50.4 : le formulaire repart de ce que la Forge DÉCLARE, pas des défauts
    // du contrat de déploiement. Sans cela, une Forge installée sur un pool
    // « tank » se voyait reproposer « spark » à chaque relevé, et le plan
    // écrivait une configuration que personne n'avait demandé de changer.
    installer.values = { ...INSTALLER_VIDE.values, ...installer.values,
                         ...observedValues(corps.report) };
  } catch (erreur) {
    // Une erreur de transport ou de clé d'hôte n'est pas un refus de Forge :
    // le panneau l'annonce sans rouge et sans prétendre que l'installation a
    // commencé (§14.5, SPK-DS-12).
    installer.status = 'error';
    installer.error = erreur?.message ?? String(erreur);
    installer.result = null;
  }
  peindre();
}

/**
 * Le plan n'emploie jamais le relevé affiché : l'hôte refait le diagnostic au
 * moment du geste et refuse si disque, capacité ou sudo ont changé (§50.4).
 */
async function planifierForge(evenement) {
  evenement.preventDefault();
  const installer = etat.forge.installer;
  installer.status = 'planning';
  installer.error = null;
  installer.planError = null;
  installer.plan = null;
  installer.confirmation = '';
  installer.accepted = false;
  peindre();
  try {
    const reponse = await fetch('/api/forge/install/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, values: installer.values }),
    });
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    installer.status = 'planned';
    installer.result = corps.diagnostic;
    installer.plan = corps.plan;
  } catch (erreur) {
    installer.status = 'ready';
    installer.planError = erreur?.message ?? String(erreur);
  }
  peindre();
}

let minuterieInstallation = null;

/**
 * Relit le journal LOCAL produit par l'hôte. Seuls ses événements structurés
 * atteignent la page ; aucune sortie SSH ou ligne de terminal n'est relayée.
 */
async function chargerEtatInstallation({ restaurer = false } = {}) {
  const serveur = etat.server;
  if (!serveur) return;
  try {
    const reponse = await fetch(
      `/api/forge/install?server=${encodeURIComponent(serveur)}`);
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    if (serveur !== etat.server) return;
    const installation = corps.installation ?? null;
    etat.forge.installer.execution = installation;
    if (installation?.values) {
      etat.forge.installer.values = {
        ...INSTALLER_VIDE.values, ...installation.values,
      };
    }
    if (installation?.status === 'running') {
      etat.forge.installer.status = 'planned';
      etat.forge.installer.plan = installation.plan;
      programmerInstallation();
    } else {
      clearTimeout(minuterieInstallation);
      minuterieInstallation = null;
    }
    peindre();
    // §50.4 : une vue rouverte retrouve le journal, puis relit la machine. Elle
    // ne propose jamais un bouton qui continuerait sur le seul état persistant.
    if (restaurer && installation && installation.status !== 'running') {
      await diagnostiquerForge();
    }
  } catch (erreur) {
    if (serveur !== etat.server) return;
    etat.forge.installer.planError = erreur?.message ?? String(erreur);
    peindre();
  }
}

function programmerInstallation() {
  clearTimeout(minuterieInstallation);
  minuterieInstallation = setTimeout(async () => {
    if (etat.route !== 'forge' || etat.forge.installer.execution?.status !== 'running') return;
    const avant = etat.forge.installer.execution?.status;
    await chargerEtatInstallation();
    const apres = etat.forge.installer.execution?.status;
    if (avant === 'running' && apres === 'done') {
      // La recette distante a mesuré healthz et readyz. Ouvrir ensuite le
      // tunnel rend ces vérités disponibles au reste de la console et à la
      // comparaison de build, sans transformer le seul SSH en succès.
      await ouvrirTunnel(etat.server);
      if (etat.route === 'forge') await chargerHote();
    }
  }, 750);
}

/** Engage le plan affiché ; l'hôte le reconstruit sur un dernier diagnostic. */
async function executerInstallationForge() {
  const installer = etat.forge.installer;
  if (!installer.plan || !installer.accepted || installer.execution?.status === 'running') return;
  installer.planError = null;
  peindre();
  try {
    const reponse = await fetch('/api/forge/install', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        server: etat.server, values: installer.values, accepted: true,
        confirmation: installer.confirmation,
      }),
    });
    const corps = await reponse.json();
    if (!reponse.ok) {
      const refus = new Error(corps?.message ?? `HTTP ${reponse.status}`);
      refus.code = corps?.error;
      throw refus;
    }
    installer.result = corps.diagnostic;
    installer.plan = corps.plan;
    installer.execution = corps.installation;
    installer.status = 'planned';
    installer.accepted = false;
    peindre();
    programmerInstallation();
  } catch (erreur) {
    const message = erreur?.message ?? String(erreur);
    if (refusInvalidantLePlan(erreur?.code)) {
      // SPK-68 · §50.4 : l'hôte a refait le diagnostic et la machine n'est plus celle du relevé. Le plan affiché, sa case et sa frappe sont périmés : ils ne restent pas offerts à côté du
      // refus. Le relevé est refait — en lecture seule — pour que l'écran dise ce que la machine est AUJOURD'HUI, puis le refus est redit au-dessus.
      await diagnostiquerForge();
      if (etat.forge.installer.status === 'ready') {
        etat.forge.installer.planError = `Le plan n’est plus valable : la machine a changé depuis le relevé, qui vient d’être refait. ${message}`;
      }
    } else {
      installer.planError = message;
    }
    peindre();
  }
}

/** Catalogue d'images (docs/DAT.md §33, §34.1). */
async function chargerCatalogue() {
  etat.route = 'images';
  etat.catalogue.status = 'loading';
  etat.catalogue.error = null;
  peindre();
  try {
    etat.catalogue.images = (await api('/v1/images')).images;
    etat.catalogue.status = 'ready';
  } catch (erreur) {
    etat.catalogue.error = erreur;
    etat.catalogue.status = 'error';
  }
  peindre();
}

/** Catalogue d'environnement de la Forge (SPK-64, docs/DAT.md §43.6). */
async function chargerCatalogueEnv() {
  etat.route = 'environnement';
  etat.catalogueEnv.status = 'loading';
  etat.catalogueEnv.error = null;
  peindre();
  try {
    etat.catalogueEnv.entrees = (await api('/v1/env')).env;
    etat.catalogueEnv.status = 'ready';
  } catch (erreur) {
    etat.catalogueEnv.error = erreur;
    etat.catalogueEnv.status = 'error';
  }
  peindre();
}

/** La première réponse sur un Spark protégé demande une acceptation explicite. */
async function ecrireCatalogueEnv(methode, nom, corps = {}, accepter = false) {
  const ui = etat.catalogueEnv.ui;
  ui.busy = true;
  ui.refusal = null;
  peindre();
  let vu;
  try {
    vu = await appel(methode, `/v1/env/${encodeURIComponent(nom)}`,
                     { ...corps, ...(accepter ? { accept_protected: true } : {}) });
  } catch (erreur) {
    ui.busy = false;
    ui.refusal = `La requête n’a pas abouti : ${erreur.message}`;
    return peindre();
  }
  ui.busy = false;
  const detail = vu.corps?.detail;
  if (!vu.ok && detail?.error === 'protected_sparks_affected') {
    ui.confirming = { methode, nom, corps, message: detail.message,
                      protected_sparks: detail.protected_sparks ?? [] };
    return peindre();
  }
  if (!vu.ok) {
    ui.refusal = detail?.message ?? 'Le serveur a refusé cette écriture.';
    return peindre();
  }
  ui.confirming = null;
  ui.open = false;
  ui.values = { ...CATALOGUE_ENV_VIDE.values };
  await chargerCatalogueEnv();
}

/**
 * Les gestes de la modale d'import (SPK-97, docs/DAT.md §43.10).
 *
 * Deux écrans l'emploient — le catalogue de la Forge et la facette d'un Spark —
 * et un seul est affiché à la fois. La portée vient donc de l'ÉCRAN, et le
 * branchement est UNIQUE.
 *
 * MESURÉ par le parcours E2E : brancher les deux écrans séparément posait deux
 * gestionnaires de soumission sur la même modale. Sur l'écran de Forge, le
 * second partait chercher `etat.spark.name` — nul hors d'un Spark —, et la
 * modale restait sur « Envoi… » pendant que l'import, lui, avait abouti.
 */
function brancherImportEnv() {
  const ui = etat.envImport;
  const portee = etat.route === 'environnement' ? 'forge' : 'spark';
  racine.querySelector('[data-ouvre="env-import"]')?.addEventListener('click', () => {
    Object.assign(ui, { ...IMPORT_VIDE, lignes: [], refus: [], supplantees: [],
                        open: portee });
    // §6.27 : une seule modale à la fois. `brancherModale` n'en gère qu'une, et
    // deux `dialog` ouverts feraient sortir le piège de focus du contrat.
    etat.catalogueEnv.ui.open = false;
    etat.envUi.open = null;
    peindre();
  });

  const formulaire = racine.querySelector('[data-modale="env-import"]');
  if (!formulaire) return;

  // §14.3 : la frappe ne repeint PAS. `innerHTML` reconstruirait la zone et
  // arracherait le curseur au milieu d'un collage de quarante lignes.
  const zone = formulaire.querySelector('#import-env-texte');
  zone?.addEventListener('input', () => { ui.texte = zone.value; });
  const tout = formulaire.querySelector('[name="tout_secret"]');
  tout?.addEventListener('change', () => { ui.toutSecret = tout.checked; });

  // La case d'une ligne : elle ne repeint pas non plus — la case rend déjà son
  // propre état, et repeindre ferait perdre la position dans un long tableau.
  for (const cocher of formulaire.querySelectorAll('[data-import-secret]')) {
    cocher.addEventListener('change', () => {
      const ligne = ui.lignes.find((l) => l.nom === cocher.dataset.importSecret);
      if (ligne) ligne.secret = cocher.checked;
    });
  }

  formulaire.querySelector('[data-import-retour]')?.addEventListener('click', () => {
    // On revient au TEXTE, intact : corriger une ligne ne doit pas coûter un
    // second collage (SPK-DS-23).
    ui.pas = 'coller';
    ui.refusal = null;
    ui.confirming = null;
    peindre();
  });

  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    if (ui.pas === 'coller') {
      // L'analyse n'écrit rien et ne part pas sur le réseau : c'est ce qui
      // permet de montrer les refus AVANT le premier octet écrit (§43.10).
      const lu = analyser(ui.texte, { secretParDefaut: ui.toutSecret });
      Object.assign(ui, { pas: 'relire', lignes: lu.entrees, refus: lu.refus,
                          supplantees: lu.supplantees, refusal: null,
                          confirming: null });
      return peindre();
    }
    importerEnv(portee);
  });
}

/**
 * Envoie le lot (SPK-97, docs/DAT.md §43.10.3).
 *
 * Un seul appel pour tout le lot : c'est ce qui rend l'écriture atomique, la
 * confirmation de protection unique et la réécriture des fichiers de la cellule
 * unique elle aussi.
 */
async function importerEnv(portee) {
  const ui = etat.envImport;
  ui.busy = true;
  ui.refusal = null;
  peindre();

  const chemin = portee === 'forge'
    ? '/v1/env/import'
    : `/v1/sparks/${encodeURIComponent(etat.spark.name)}/env/import`;
  const corps = {
    entries: ui.lignes.map((l) => ({ name: l.nom, value: l.valeur,
                                     secret: Boolean(l.secret) })),
    // La seconde soumission porte l'acceptation, et elle seule (§43.9.5 bis).
    ...(ui.confirming ? { accept_protected: true } : {}),
  };

  let vu;
  try {
    vu = await appel('POST', chemin, corps);
  } catch (erreur) {
    ui.busy = false;
    ui.refusal = `La requête n’a pas abouti : ${erreur.message}`;
    return peindre();
  }
  ui.busy = false;

  const detail = vu.corps?.detail;
  if (!vu.ok && detail?.error === 'protected_sparks_affected') {
    // Informer, puis accepter : la modale garde le lot relu, et le point
    // d'engagement change de nom (§43.9.5 bis, §6.27).
    ui.confirming = { message: detail.message,
                      protected_sparks: detail.protected_sparks ?? [] };
    return peindre();
  }
  if (!vu.ok) {
    // §6.27 : le refus reste DANS la modale, et n'efface ni le texte ni les
    // cases cochées. Un lot refusé se corrige, il ne se recolle pas.
    ui.refusal = detail?.message ?? 'Le serveur a refusé cet import.';
    return peindre();
  }

  // §1.3 : rien n'est présenté comme réussi avant que la Forge ne l'ait rendu.
  // SPK-211 · §43.7 bis.4 : la case et ce qu'elle nommait, relevés AVANT de
  // remettre la modale à zéro.
  const recreer = ui.recreer !== false;
  const nommes = portee === 'spark' ? nommesParLaCase(etat.envDocker, FICHIERS_IMPORT) : [];
  Object.assign(ui, { ...IMPORT_VIDE, lignes: [], refus: [], supplantees: [] });
  if (portee === 'forge') return chargerCatalogueEnv();
  await chargerDetail(etat.spark.name, etat.facette);
  await recreerApresEcriture(FICHIERS_IMPORT, nommes, recreer);
}

/**
 * Le champ de recherche d'une vue d'environnement (SPK-103, docs/DAT.md §43.11).
 *
 * La liste change, donc il FAUT repeindre. Le champ retrouve son focus ET son
 * curseur par son identifiant (`DESIGN_SYSTEM.md` §14.3) — c'est pourquoi ce
 * champ en a un, et c'est le même motif que la recherche du dépôt d'images.
 */
function brancherRechercheEnv(selecteur, ui) {
  const champ = racine.querySelector(selecteur);
  champ?.addEventListener('input', () => {
    ui.recherche = champ.value;
    peindre();
  });
}

function brancherCatalogueEnv() {
  const ui = etat.catalogueEnv.ui;
  brancherRechercheEnv('#catalogue-env-recherche', ui);
  racine.querySelector('[data-ouvre="catalogue-env"]')?.addEventListener('click', () => {
    ui.open = true;
    ui.refusal = null;
    ui.confirming = null;
    ui.values = { ...CATALOGUE_ENV_VIDE.values };
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-retire-catalogue]')) {
    bouton.addEventListener('click', () => ecrireCatalogueEnv(
      'DELETE', bouton.dataset.retireCatalogue));
  }
  racine.querySelector('[data-annule-catalogue]')?.addEventListener('click', () => {
    ui.confirming = null;
    peindre();
  });
  racine.querySelector('[data-accepte-catalogue]')?.addEventListener('click', () => {
    const c = ui.confirming;
    if (c) ecrireCatalogueEnv(c.methode, c.nom, c.corps, true);
  });

  const formulaire = racine.querySelector('[data-modale="catalogue-env"]');
  if (!formulaire) return;
  for (const controle of formulaire.querySelectorAll('input')) {
    controle.addEventListener('input', () => {
      ui.values[controle.name] = controle.type === 'checkbox'
        ? controle.checked : controle.value;
    });
  }
  formulaire.addEventListener('submit', (evenement) => {
    evenement.preventDefault();
    ecrireCatalogueEnv('PUT', String(ui.values.name ?? '').trim(), {
      value: ui.values.value, secret: Boolean(ui.values.secret),
    });
  });
}

/** Relevé explicite (§33.3). Il ne détruit rien : aucune confirmation (§6.24). */
async function releverImages() {
  etat.catalogue.ui.syncing = true;
  peindre();
  try {
    await relais(`/api/v1/images/verify?server=${encodeURIComponent(etat.server)}`,
                 { method: 'POST', headers: { 'content-type': 'application/json' } });
  } catch { /* l'état réel sera relu ci-dessous */ }
  etat.catalogue.ui.syncing = false;
  await chargerCatalogue();
}

/**
 * Catalogue des serveurs (SPK-41, docs/DAT.md §22.4 ter, §22.4.7 bis).
 *
 * Cet écran appelle l'hôte console — `/api/servers` —, jamais `sparkd` : c'est
 * un état de CE poste, et il reste lisible quand tous les tunnels sont rompus.
 * Le lire à travers un tunnel serait le rendre inaccessible précisément quand
 * on en a besoin pour en déclarer un autre.
 */
async function chargerServeurs() {
  etat.route = 'serveurs';
  etat.catalogueServeurs.status = 'loading';
  etat.catalogueServeurs.error = null;
  peindre();
  try {
    const corps = await (await fetch('/api/servers')).json();
    etat.catalogueServeurs.servers = corps.servers ?? [];
    etat.catalogueServeurs.tunnels = corps.tunnels ?? [];
    etat.catalogueServeurs.current = corps.current ?? null;
    etat.catalogueServeurs.status = 'ready';
  } catch (erreur) {
    etat.catalogueServeurs.error = erreur;
    etat.catalogueServeurs.status = 'error';
  }
  peindre();
}

/** L'épreuve du §22.4.4. Elle INFORME : son verdict ne bloque rien. */
async function eprouverServeur() {
  const ui = etat.catalogueServeurs.ui;
  ui.probing = true;
  ui.probe = null;
  peindre();
  try {
    const reponse = await fetch('/api/servers/probe', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ui.values),
    });
    const corps = await reponse.json();
    ui.probe = reponse.ok ? corps
      : { reachable: false, error: corps.message ?? 'Entrée refusée.' };
  } catch (erreur) {
    ui.probe = { reachable: false, error: erreur.message };
  }
  ui.probing = false;
  peindre();
}

async function enregistrerServeur() {
  const ui = etat.catalogueServeurs.ui;
  ui.busy = true;
  ui.refusal = null;
  peindre();
  let reponse;
  try {
    reponse = await fetch('/api/servers', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ui.values),
    });
  } catch (erreur) {
    reponse = { ok: false, json: async () => ({ message: erreur.message }) };
  }
  ui.busy = false;
  if (!reponse.ok) {
    // Le refus vient du serveur — un secret, un nom invalide — et la saisie
    // reste intacte (§25.2).
    const corps = await reponse.json().catch(() => ({}));
    ui.refusal = corps.message ?? 'Le serveur a refusé cet enregistrement.';
    return peindre();
  }
  ui.open = false;
  ui.probe = null;
  ui.values = { ...CATALOGUE_SERVEURS_VIDE.values };
  await chargerServeurs();
  // La liste des serveurs du sélecteur a changé : elle vit dans l'en-tête, et
  // la laisser périmée ferait basculer vers un serveur qu'on vient de retirer.
  await rafraichirContexte();
}

async function retirerServeur(nom) {
  const ui = etat.catalogueServeurs.ui;
  ui.confirming = null;
  await fetch('/api/servers', {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: nom }),
  }).catch(() => null);
  await chargerServeurs();
  await rafraichirContexte();
}

/** Relit l'inventaire pour l'en-tête, sans toucher à la vue courante. */
async function rafraichirContexte() {
  try {
    const corps = await (await fetch('/api/servers')).json();
    etat.servers = corps.servers ?? [];
    if (corps.current && corps.current !== etat.server) {
      etat.server = corps.current;
      etat.tunnel = (corps.tunnels ?? []).find((t) => t.name === corps.current) ?? null;
    }
    peindreContexte();
  } catch { /* l'en-tête garde ce qu'il montrait : rien n'est inventé */ }
}

function brancherServeurs() {
  const ui = etat.catalogueServeurs.ui;
  /** Ouvre la modale, en AJOUT ou en MODIFICATION (§22.4.7 ter). */
  const ouvrirModale = (serveur = null) => {
    ui.open = serveur ? serveur.name : 'ajout';
    ui.refusal = null;
    ui.probe = null;
    ui.values = serveur
      // Pré-remplie depuis l'entrée RÉELLE, jamais depuis ce que l'écran
      // affichait : un alias n'a ni utilisateur ni port, et les defaults
      // rempliraient des champs que le produit ne connaît pas.
      ? { ...CATALOGUE_SERVEURS_VIDE.values, ...serveur }
      : { ...CATALOGUE_SERVEURS_VIDE.values };
    peindre();
    // Les candidats du ssh_config sont PROPOSÉS, jamais imposés (§22.4 bis).
    fetch('/api/ssh-hosts').then((r) => r.json()).then(({ hosts = [] }) => {
      ui.hosts = hosts;
      if (ui.open) peindre();
    }).catch(() => { /* le formulaire reste utilisable sans candidats */ });
  };

  racine.querySelector('[data-ouvre="serveur"]')?.addEventListener('click', () => ouvrirModale());
  for (const bouton of racine.querySelectorAll('[data-modifie-serveur]')) {
    bouton.addEventListener('click', () => {
      const serveur = etat.catalogueServeurs.servers
        .find((s) => s.name === bouton.dataset.modifieServeur);
      if (serveur) ouvrirModale(serveur);
    });
  }

  const formulaire = racine.querySelector('[data-modale="serveur"]');
  if (formulaire) {
    for (const controle of formulaire.querySelectorAll('input, select')) {
      controle.addEventListener('input', () => {
        ui.values[controle.name] =
          controle.type === 'number' ? Number(controle.value) : controle.value;
        // Le GENRE décide des champs : en changer repeint le formulaire, sinon
        // on saisirait des champs que le produit ignorera (§22.4.7 ter).
        if (controle.name === 'kind') peindre();
      });
    }
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      enregistrerServeur();
    });
  }
  racine.querySelector('[data-action="eprouver"]')?.addEventListener('click', eprouverServeur);

  for (const bouton of racine.querySelectorAll('[data-bascule]')) {
    bouton.addEventListener('click', () => changerDeServeur(bouton.dataset.bascule));
  }
  for (const bouton of racine.querySelectorAll('[data-retire-serveur]')) {
    bouton.addEventListener('click', () => {
      // §6.23 : retirer ferme un tunnel et efface une déclaration. On confirme,
      // et la confirmation NOMME le serveur.
      ui.confirming = bouton.dataset.retireServeur;
      peindre();
      racine.querySelector('.confirmation .bouton--destructif')?.focus();
    });
  }
  racine.querySelector('[data-annule-serveur]')?.addEventListener('click', () => {
    ui.confirming = null;
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-confirme-serveur]')) {
    bouton.addEventListener('click', () => retirerServeur(bouton.dataset.confirmeServeur));
  }
}

/** Journal de tout le serveur (docs/DAT.md §36.8). */
async function chargerJournal() {
  etat.route = 'journal';
  etat.journal.status = 'loading';
  etat.journal.error = null;
  peindre();
  const parametres = new URLSearchParams({ limit: '200' });
  for (const [cle, valeur] of Object.entries(etat.journal.filtres)) {
    if (valeur) parametres.set(cle, valeur);
  }
  try {
    etat.journal.entries = (await api(`/v1/audit?${parametres}`)).entries;
    etat.journal.status = 'ready';
  } catch (erreur) {
    etat.journal.error = erreur;
    etat.journal.status = 'error';
  }
  peindre();
}

/**
 * Relevé EXPLICITE de la chaîne, et comparaison à l'ancre (§36.8.3).
 *
 * Jamais rejoué à l'affichage : vérifier parcourt tout le journal, et le faire à
 * chaque ouverture d'onglet en ferait un coût permanent pour une information qui
 * ne change qu'à l'écriture.
 */
async function verifierChaine() {
  etat.journal.checking = true;
  peindre();
  try {
    etat.journal.chain = await api('/v1/audit/verify');
    // L'ancre vit sur CETTE machine : c'est l'hôte console qui la tient, et
    // c'est précisément ce qui lui permet de voir ce que la chaîne ne voit pas.
    const reponse = await fetch('/api/anchor', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: etat.server }),
    });
    etat.journal.anchor = reponse.ok ? await reponse.json() : null;
  } catch (erreur) {
    etat.journal.error = erreur;
  }
  etat.journal.checking = false;
  peindre();
}

function brancherJournal() {
  const formulaire = racine.querySelector('[data-filtres="journal"]');
  if (formulaire) {
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      for (const controle of formulaire.querySelectorAll('input, select')) {
        etat.journal.filtres[controle.name] = controle.value;
      }
      chargerJournal();
    });
  }
  racine.querySelector('[data-action="filtres-vides"]')?.addEventListener('click', () => {
    etat.journal.filtres = { ...FILTRES_VIDES };
    chargerJournal();
  });
  racine.querySelector('[data-action="verifier-chaine"]')
    ?.addEventListener('click', verifierChaine);
}

/**
 * Relève ce qui pointe vers la Forge (SPK-77, §38.8).
 *
 * @spec docs/BACKLOG.md#SPK-77 · docs/DAT.md §38.8, §38.1.1 (les trois états
 *       d'un relevé qui ne rend rien)
 */
/**
 * L'onglet des canaux d'alerte (SPK-62, §47.3.0 bis).
 *
 * Deux lectures en une : la CONFIGURATION, qui vit au registre, et l'ÉTAT VIVANT
 * du canal — compteurs, dernier motif, et d'où vient ce qui veille. Les
 * confondre ferait croire qu'un canal enregistré est un canal qui marche, ce
 * qui est précisément le défaut mesuré le 2026-09-14.
 */
/**
 * La page *Projets* : lire, créer, renommer, supprimer (SPK-116).
 *
 * @spec docs/BACKLOG.md#SPK-116 · docs/DAT.md §61.3, §61.4 ·
 *       docs/DESIGN_SYSTEM.md §6.22, §6.23, §6.27, §14.3 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-33
 *
 * Après chaque geste, la liste est RELUE (§1.3) : l'écran montre ce que le
 * registre porte, jamais ce qu'il croit avoir fait.
 */
async function chargerProjets() {
  etat.route = 'projets';
  etat.spark = null;
  etat.projets = undefined;
  // Un compte rendu ne survit pas à la navigation : il décrirait un geste que
  // l'écran d'arrivée n'a pas vu faire.
  etat.projetsUi = { ...PROJETS_UI_VIDE };
  peindre();
  await relireProjets();
}

async function relireProjets() {
  try {
    etat.projets = (await api('/v1/projects')).projects;
  } catch (erreur) {
    etat.projets = null;
    etat.projetsUi.refusal = { liste: erreur.message };
  }
  peindre();
}

function brancherProjets() {
  const ui = etat.projetsUi;
  racine.querySelector('[data-ouvre="projet-creation"]')?.addEventListener('click', () => {
    Object.assign(ui, { open: 'projet-creation', cible: null, nom: '', refusal: null,
                        confirming: null, issue: null });
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-renomme-projet]')) {
    bouton.addEventListener('click', () => {
      const projet = (etat.projets ?? []).find((p) => p.id === bouton.dataset.renommeProjet);
      Object.assign(ui, { open: 'projet-renommage', cible: projet?.id ?? null,
                          nom: projet?.name ?? '', refusal: null, confirming: null, issue: null });
      peindre();
    });
  }
  const formulaire = racine.querySelector(
    '[data-modale="projet-creation"], [data-modale="projet-renommage"]');
  if (formulaire) {
    // La frappe ne repeint pas (§14.3) : elle ne fait que tenir l'état.
    formulaire.querySelector('[name="nom"]')?.addEventListener('input', (evenement) => {
      ui.nom = evenement.target.value;
    });
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      enregistrerProjet();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-supprime-projet]')) {
    bouton.addEventListener('click', () => {
      Object.assign(ui, { confirming: bouton.dataset.supprimeProjet, refusal: null, issue: null });
      peindre();
      // §6.22 : le focus entre dans la confirmation.
      racine.querySelector('[data-confirme-suppression-projet]')?.focus();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-annule-projet]')) {
    bouton.addEventListener('click', () => {
      const id = bouton.dataset.annuleProjet;
      ui.confirming = null;
      peindre();
      // §6.22 : l'annulation rend le focus au déclencheur.
      racine.querySelector(`[data-supprime-projet="${CSS.escape(id)}"]`)?.focus();
    });
  }
  racine.querySelector('[data-confirme-suppression-projet]')?.addEventListener('click', (evenement) =>
    supprimerProjet(evenement.currentTarget.dataset.confirmeSuppressionProjet));
}

async function enregistrerProjet() {
  const ui = etat.projetsUi;
  const renommage = ui.open === 'projet-renommage';
  const cible = ui.cible;
  ui.busy = true;
  peindre();
  const resultat = await appel(renommage ? 'PATCH' : 'POST',
    renommage ? `/v1/projects/${encodeURIComponent(cible)}` : '/v1/projects', { name: ui.nom })
    .catch((erreur) => ({ ok: false, corps: { detail: { message: erreur.message } } }));
  ui.busy = false;
  if (!resultat.ok) {
    // §6.27 : le refus s'affiche DANS la modale, la saisie est gardée.
    ui.refusal = { modale: resultat.corps?.detail?.message ?? 'Le serveur a refusé ce nom.' };
    peindre();
    racine.querySelector('#projet-nom')?.focus();
    return;
  }
  ui.open = null;
  ui.refusal = null;
  ui.issue = renommage
    ? `Projet renommé « ${resultat.corps.name} ».`
    : `Projet « ${resultat.corps.name} » créé. Son onglet est ajouté à la rangée.`;
  await relireProjets();
  racine.querySelector(renommage
    ? `[data-renomme-projet="${CSS.escape(cible)}"]` : '[data-ouvre="projet-creation"]')?.focus();
}

async function supprimerProjet(id) {
  const ui = etat.projetsUi;
  const projet = (etat.projets ?? []).find((p) => p.id === id);
  ui.busy = true;
  peindre();
  const resultat = await appel('DELETE', `/v1/projects/${encodeURIComponent(id)}`)
    .catch((erreur) => ({ ok: false, corps: { detail: { message: erreur.message } } }));
  ui.busy = false;
  ui.confirming = null;
  if (!resultat.ok) {
    ui.refusal = { liste: resultat.corps?.detail?.message ?? 'Le serveur a refusé la suppression.' };
    await relireProjets();
    return;
  }
  const desaffectes = resultat.corps?.unassigned ?? [];
  ui.refusal = null;
  ui.issue = `Projet « ${projet?.name ?? ''} » supprimé. ` + (desaffectes.length
    ? `Sparks désaffectés, non modifiés : ${desaffectes.join(', ')}.`
    : 'Aucun Spark n’y était rangé.');
  await relireProjets();
  racine.querySelector('[data-ouvre="projet-creation"]')?.focus();
}

/**
 * Lit ce qui attend dans TOUS les Sparks (SPK-115).
 *
 * @spec docs/BACKLOG.md#SPK-115 · docs/DAT.md §60.2, §60.3
 *
 * À l'ouverture et au bouton, jamais en tâche de fond : six lectures par
 * cellule, pour un événement rare (§55.9). L'heure de la lecture est gardée —
 * l'écran dit de quand date ce qu'il montre.
 */
async function chargerPropositionsForge({ depuisBouton = false } = {}) {
  etat.route = 'propositions';
  etat.propositionsForge = { ...PROPOSITIONS_FORGE_VIDE,
                             luA: etat.propositionsForge?.luA ?? null };
  peindre();
  try {
    const corps = await api('/v1/suggestions');
    etat.propositionsForge = { ...PROPOSITIONS_FORGE_VIDE, status: 'ready',
                               sparks: corps.sparks ?? [],
                               luA: new Date().toTimeString().slice(0, 5) };
  } catch (erreur) {
    etat.propositionsForge = { ...PROPOSITIONS_FORGE_VIDE, status: 'error',
                               error: erreur.message };
  }
  peindre();
  // §14.3 : le bouton, désactivé pendant la lecture, a perdu le focus. On le
  // lui rend s'il venait de lui — jamais à l'arrivée par l'onglet, qui le garde.
  if (depuisBouton) racine.querySelector('[data-propositions-relire]')?.focus();
}

/**
 * Onglets « SLA » et « Santé » de la Forge : le tableau de bord de la surveillance (SPK-188).
 *
 * @spec docs/BACKLOG.md#SPK-188 · docs/DAT.md §76.3 (deux lectures de parc), §76.4 (à l'ouverture
 *       et au bouton, jamais en tâche de fond) · docs/DESIGN_SYSTEM.md §6.13 (pendant une relecture,
 *       l'ancien état ne reste pas affiché comme actuel), §14.3 (le focus revient au bouton qui a relu)
 */
async function chargerSurveillance(onglet, { focus = false } = {}) {
  etat.route = onglet === 'sla' ? 'forgesla' : 'forgesante';
  etat.surveillance[onglet] = { ...SURVEILLANCE_VIDE, status: 'loading',
                                luA: etat.surveillance[onglet]?.luA ?? null };
  peindre();
  try {
    const donnees = await api(onglet === 'sla' ? '/v1/forge/sla' : '/v1/forge/health');
    etat.surveillance[onglet] = { ...SURVEILLANCE_VIDE, status: 'ready', donnees,
                                  luA: new Date().toISOString().slice(11, 16) };
  } catch (erreur) {
    etat.surveillance[onglet] = { ...SURVEILLANCE_VIDE, status: 'error', error: erreur.message };
  }
  // Un chargement TARDIF ne repeint pas un autre écran (même règle que la Forge, vue sur spark-010).
  if (etat.route !== (onglet === 'sla' ? 'forgesla' : 'forgesante')) return;
  peindre();
  if (focus) racine.querySelector(`[data-surveillance-relire="${onglet}"]`)?.focus();
}

/**
 * Le survol du graphe de charge : la tranche sous le pointeur se lit dans la ligne annoncée (SPK-188).
 *
 * @spec docs/BACKLOG.md#SPK-188 · docs/DAT.md §76.3 bis · docs/DESIGN_SYSTEM_APP.md SPK-DS-54
 *       (la lecture est une ligne `aria-live`, pas une info-bulle qui disparaît au clavier)
 */
const INVITE_GRAPHE = 'Survolez le graphe pour lire une tranche.';
function brancherChargeSemaine() {
  const graphe = racine.querySelector('[data-charge-semaine]');
  const lecture = racine.querySelector('[data-charge-lecture]');
  const semaine = etat.surveillance?.sla?.donnees?.week;
  if (!graphe || !lecture || !semaine) return;
  graphe.addEventListener('pointermove', (evenement) => {
    const cadre = graphe.getBoundingClientRect();
    const rang = trancheSousLePointeur(semaine, (evenement.clientX - cadre.left) / cadre.width);
    lecture.textContent = rang === null ? INVITE_GRAPHE : lectureTranche(semaine, rang);
  });
  graphe.addEventListener('pointerleave', () => { lecture.textContent = INVITE_GRAPHE; });
}

/**
 * Onglet « Mises à jour » de la Forge (SPK-171).
 *
 * @spec docs/BACKLOG.md#SPK-171 · docs/DAT.md §70.5 · docs/DESIGN_SYSTEM.md
 *       §6.13 (pendant un nouveau relevé, l'ancien ne reste pas affiché comme
 *       actuel), §14.3 (le focus revient au bouton qui a relu)
 */
async function chargerSysteme({ focus = false } = {}) {
  etat.route = 'misesajour';
  clearTimeout(minuterieMaj);
  etat.systeme = { ...SYSTEME_VIDE, status: 'loading' };
  peindre();
  try {
    // SPK-181 · §73.3 : la dernière application se relit avec le relevé — une
    // application en cours se voit, même en revenant sur l'onglet.
    const [donnees, application] = await Promise.all([
      api('/v1/forge/systeme'), lireApplication()]);
    etat.systeme = { ...SYSTEME_VIDE, status: 'pret', donnees, application };
    if (application?.etat === 'en_cours') suivreApplication();
  } catch (erreur) {
    etat.systeme = { ...SYSTEME_VIDE, status: 'erreur', error: erreur.message };
  }
  peindre();
  if (focus) racine.querySelector('[data-action="relire-systeme"]')?.focus();
}

/**
 * Appliquer les mises à jour choisies (SPK-181).
 *
 * @spec docs/BACKLOG.md#SPK-181 · docs/DAT.md §73.1-§73.3 · docs/DESIGN_SYSTEM.md
 *       §6.22, §6.23 (confirmation dans le flux), §14.3 (le focus suit le geste)
 */
let minuterieMaj = null;

/** §73.2 : l'état vit dans l'hôte console, qui applique en SSH — pas dans sparkd. */
async function lireApplication() {
  try {
    const reponse = await fetch(`/api/forge/systeme/appliquer?server=${encodeURIComponent(etat.server)}`);
    return reponse.ok ? await reponse.json() : null;
  } catch {
    return null;
  }
}

function suivreApplication() {
  clearTimeout(minuterieMaj);
  minuterieMaj = setTimeout(async () => {
    if (etat.route !== 'misesajour') return;
    const application = await lireApplication();
    if (!application) return suivreApplication();
    if (application.etat === 'en_cours') {
      etat.systeme.application = application;
      peindre();
      return suivreApplication();
    }
    // Terminée : le relevé est relu, et l'issue reste affichée au-dessus.
    const donnees = await api('/v1/forge/systeme').catch(() => etat.systeme.donnees);
    etat.systeme = { ...etat.systeme, donnees, application };
    peindre();
  }, 3000);
}

async function appliquerMisesAJour() {
  const ui = etat.systeme;
  ui.envoi = true;
  ui.refus = null;
  peindre();
  try {
    const reponse = await fetch('/api/forge/systeme/appliquer', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, paquets: ui.selection }) });
    const corps = await reponse.json();
    if (!reponse.ok) throw new Error(corps?.message ?? `HTTP ${reponse.status}`);
    Object.assign(ui, { selection: [], confirmer: false });
    if (corps.etat === 'en_cours') {
      ui.application = corps;
      suivreApplication();
    } else {
      // Déjà finie (une application courte) : le relevé se relit AVANT d'afficher
      // l'issue, pour que la liste ne montre pas un paquet qu'on dit appliqué.
      const donnees = await api('/v1/forge/systeme').catch(() => ui.donnees);
      Object.assign(ui, { application: corps, donnees });
    }
  } catch (erreur) {
    ui.refus = erreur.message;
  }
  ui.envoi = false;
  peindre();
  racine.querySelector(ui.refus ? '[data-action="maj-confirmer"]' : '#titre-paquets')?.focus?.();
}

function brancherMisesAJour() {
  const ui = etat.systeme;
  const paquets = ui?.donnees?.mises_a_jour?.paquets ?? [];
  const choisir = (noms, cible) => {
    ui.selection = noms;
    ui.confirmer = false;
    peindre();
    racine.querySelector(cible)?.focus();
  };
  for (const caseP of racine.querySelectorAll('[data-paquet]')) {
    caseP.addEventListener('change', () => {
      const nom = caseP.dataset.paquet;
      const reste = (ui.selection ?? []).filter((n) => n !== nom);
      choisir(caseP.checked ? [...reste, nom] : reste, `[data-paquet="${CSS.escape(nom)}"]`);
    });
  }
  racine.querySelector('[data-action="maj-tout"]')?.addEventListener('click',
    () => choisir(paquets.map((p) => p.nom), '[data-action="maj-tout"]'));
  racine.querySelector('[data-action="maj-securite"]')?.addEventListener('click',
    () => choisir(paquets.filter((p) => p.securite).map((p) => p.nom), '[data-action="maj-securite"]'));
  racine.querySelector('[data-action="maj-demander"]')?.addEventListener('click', () => {
    ui.confirmer = true;
    peindre();
    racine.querySelector('[data-action="maj-confirmer"]')?.focus();
  });
  racine.querySelector('[data-action="maj-annuler"]')?.addEventListener('click', () => {
    ui.confirmer = false;
    ui.refus = null;
    peindre();
    racine.querySelector('[data-action="maj-demander"]')?.focus();
  });
  racine.querySelector('[data-action="maj-confirmer"]')?.addEventListener('click', appliquerMisesAJour);
}

/**
 * L'onglet « Sécurité » de la Forge (SPK-199).
 *
 * @spec docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.6 (ce que sparkd lit), §79.7
 *       (« Analyser maintenant » par l'hôte console ; le suivi toutes les 5 s) ·
 *       docs/DESIGN_SYSTEM.md §1.3 (l'état relu), §6.13 (pendant une relecture,
 *       l'ancien relevé n'est pas montré comme actuel), §14.3 (le focus suit le
 *       geste) · docs/DESIGN_SYSTEM_APP.md SPK-DS-61
 */
let minuterieSecurite = null;

async function lireRapport(identifiant) {
  const ui = etat.securite;
  ui.rapportId = identifiant;
  ui.rapport = null;
  ui.rapportErreur = null;
  try {
    const rapport = await api(`/v1/forge/analyses/${encodeURIComponent(identifiant)}`);
    if (etat.securite === ui && ui.rapportId === identifiant) ui.rapport = rapport;
  } catch (erreur) {
    if (etat.securite === ui && ui.rapportId === identifiant) ui.rapportErreur = erreur.message;
  }
}

async function chargerSecurite({ focus = null, garder = {} } = {}) {
  etat.route = 'securite';
  clearTimeout(minuterieSecurite);
  const ouvert = garder.rapportId ?? null;
  etat.securite = { ...SECURITE_VIDE, status: 'loading', ...garder };
  peindre();
  try {
    const donnees = await api('/v1/forge/analyses');
    const ui = etat.securite;
    Object.assign(ui, { status: 'pret', donnees, luA: new Date().toISOString() });
    const voulu = ouvert && (donnees.rapports ?? []).some((r) => r.id === ouvert) ? ouvert : donnees.dernier?.id;
    peindre();
    if (voulu) await lireRapport(voulu);
    if (donnees.en_cours?.etat === 'en_cours') suivreSecurite();
  } catch (erreur) {
    etat.securite = { ...SECURITE_VIDE, status: 'erreur', error: erreur.message };
  }
  if (etat.route !== 'securite') return;
  peindre();
  if (focus) racine.querySelector(focus)?.focus();
}

/**
 * §79.7 : tant qu'une analyse tourne, l'onglet relit toutes les 5 s ; à sa fin, le
 * nouveau rapport s'ouvre. `attente` : juste après un lancement, l'unité n'a pas
 * forcément déjà écrit son état ; on relit encore quelques fois avant de conclure
 * qu'aucune analyse ne tourne.
 */
function suivreSecurite(attente = 0) {
  clearTimeout(minuterieSecurite);
  minuterieSecurite = setTimeout(async () => {
    if (etat.route !== 'securite') return;
    const ui = etat.securite;
    const donnees = await api('/v1/forge/analyses').catch(() => null);
    if (!donnees || etat.securite !== ui) return suivreSecurite(attente);
    const fini = donnees.dernier?.id && donnees.dernier.id !== ui.donnees?.dernier?.id;
    Object.assign(ui, { donnees, luA: new Date().toISOString() });
    // Le compte rendu « lancée : son avancement s'affiche ici » périme avec l'arrivée du rapport (vu en capture).
    if (fini) { ui.lancee = null; await lireRapport(donnees.dernier.id); }
    peindre();
    if (donnees.en_cours?.etat === 'en_cours') suivreSecurite();
    else if (!fini && attente > 0) suivreSecurite(attente - 1);
  }, 5000);
}

async function analyserMaintenant(type) {
  const ui = etat.securite;
  Object.assign(ui, { envoi: type, refus: null, lancee: null });
  peindre();
  try {
    const reponse = await fetch('/api/forge/analyses', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: etat.server, type }) });
    const corps = await reponse.json().catch(() => ({}));
    if (!reponse.ok) {
      ui.refus = { message: corps?.message ?? `HTTP ${reponse.status}`, sortie: corps?.sortie ?? '' };
    } else {
      ui.lancee = type;
      // L'état relu, jamais espéré (§1.3) : l'analyse en cours vient de sparkd.
      ui.donnees = await api('/v1/forge/analyses').catch(() => ui.donnees);
      suivreSecurite(6);
    }
  } catch (erreur) {
    ui.refus = { message: erreur.message, sortie: '' };
  }
  ui.envoi = null;
  if (etat.securite !== ui) return;
  peindre();
  racine.querySelector(ui.refus ? `[data-action="analyser"][data-type="${type}"]` : '#securite-lancee')?.focus?.();
}

/**
 * SPK-200 · §79.8 : mettre en quarantaine, restaurer. Après le geste, l'écran RELIT le relevé et le rapport
 * (§1.3) : l'état affiché est celui de la Forge, jamais celui que la réponse annonçait.
 */
async function gesteQuarantaine(chemin, corps, reussite) {
  const ui = etat.securite;
  Object.assign(ui, { gesteQuarantaine: true, issueQuarantaine: null });
  peindre();
  let issue;
  try {
    const reponse = await fetch(chemin, { method: 'POST', headers: { 'content-type': 'application/json' },
                                          body: JSON.stringify({ server: etat.server, ...corps }) });
    const lu = await reponse.json().catch(() => ({}));
    issue = reponse.ok ? { ok: true, message: reussite(lu) }
      : { ok: false, message: lu?.message ?? `HTTP ${reponse.status}` };
  } catch (erreur) {
    issue = { ok: false, message: erreur.message };
  }
  if (etat.securite !== ui) return;
  ui.donnees = await api('/v1/forge/analyses').catch(() => ui.donnees);
  if (ui.rapportId) await lireRapport(ui.rapportId);
  Object.assign(ui, { gesteQuarantaine: false, issueQuarantaine: issue, confirmerQuarantaine: null,
                      confirmerRestauration: null });
  if (etat.route !== 'securite') return;
  peindre();
  racine.querySelector('#issue-quarantaine')?.focus();
}

function brancherSecurite() {
  const ui = etat.securite;
  for (const bouton of racine.querySelectorAll('[data-action="demander-quarantaine"]')) {
    bouton.addEventListener('click', () => {
      Object.assign(ui, { confirmerQuarantaine: bouton.dataset.detection, issueQuarantaine: null });
      peindre();
      racine.querySelector('[data-action="confirmer-quarantaine"]')?.focus();
    });
  }
  racine.querySelector('[data-action="annuler-quarantaine"]')?.addEventListener('click', () => {
    const detection = ui.confirmerQuarantaine;
    ui.confirmerQuarantaine = null;
    peindre();
    racine.querySelector(`[data-action="demander-quarantaine"][data-detection="${CSS.escape(detection ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-action="confirmer-quarantaine"]')?.addEventListener('click', () =>
    gesteQuarantaine('/api/forge/analyses/quarantaine', { rapport: ui.rapportId, detection: ui.confirmerQuarantaine },
      (lu) => `Mis en quarantaine : ${lu?.fiche?.chemin ?? 'le fichier'}. Il se restaure depuis la section Quarantaine.`));
  for (const bouton of racine.querySelectorAll('[data-action="demander-restauration"]')) {
    bouton.addEventListener('click', () => {
      Object.assign(ui, { confirmerRestauration: bouton.dataset.quarantaine, issueQuarantaine: null });
      peindre();
      racine.querySelector('[data-action="confirmer-restauration"]')?.focus();
    });
  }
  racine.querySelector('[data-action="annuler-restauration"]')?.addEventListener('click', () => {
    const id = ui.confirmerRestauration;
    ui.confirmerRestauration = null;
    peindre();
    racine.querySelector(`[data-action="demander-restauration"][data-quarantaine="${CSS.escape(id ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-action="confirmer-restauration"]')?.addEventListener('click', () =>
    gesteQuarantaine('/api/forge/analyses/restauration', { quarantaine: ui.confirmerRestauration },
      (lu) => `Restauré : ${lu?.fiche?.chemin ?? 'le fichier'} a repris son chemin.`));

  racine.querySelector('[data-action="relire-securite"]')?.addEventListener('click',
    () => chargerSecurite({ focus: '[data-action="relire-securite"]',
                            garder: { rapportId: etat.securite.rapportId } }));
  for (const bouton of racine.querySelectorAll('[data-action="analyser"]')) {
    bouton.addEventListener('click', () => analyserMaintenant(bouton.dataset.type));
  }
  for (const bouton of racine.querySelectorAll('[data-action="ouvrir-rapport"]')) {
    bouton.addEventListener('click', async () => {
      const identifiant = bouton.dataset.rapport;
      const lecture = lireRapport(identifiant);
      peindre();
      await lecture;
      if (etat.route !== 'securite') return;
      peindre();
      racine.querySelector('#titre-rapport')?.focus();
    });
  }
}

async function chargerAlertes() {
  etat.route = 'alertes';
  etat.alertes = { ...ALERTES_VIDE, status: 'loading' };
  peindre();
  try {
    const corps = await api('/v1/notify/channels');
    etat.alertes = { ...ALERTES_VIDE, status: 'ready',
                     config: corps, live: corps.live ?? null, liveSmtp: corps.live_smtp ?? null };
  } catch (erreur) {
    etat.alertes = { ...ALERTES_VIDE, status: 'error', error: erreur.message };
  }
  peindre();
}

// --- SPK-161 · l'onglet « Sauvegarde externe » (docs/DAT.md §67.6, §67.10) ----------------------------------------

// --- SPK-164 · la marque « Sauvegarde externe » de chaque instantané (docs/DAT.md §67.8) --------------------------------------

let minuterieSauvegardeSpark = null;

function arreterSuiviSauvegardeSpark() {
  clearTimeout(minuterieSauvegardeSpark);
  minuterieSauvegardeSpark = null;
}

/** La lecture appartient à l'écran qui l'a demandée : un chargement tardif ne se peint pas sous un autre Spark ni sur une autre facette. */
const lectureToujoursUtile = (nom) => etat.route === 'detail' && etat.spark?.name === nom
  && (etat.facette === 'instantanes' || etat.confirming === 'delete');

/**
 * Lit `GET /v1/sparks/{nom}/backup` : les marques et leur détail viennent du SERVICE, l'écran n'en calcule aucune (DESIGN_SYSTEM.md §1.2).
 * `silencieux` : une relecture de suivi, qui ne repeint que si quelque chose a changé — sans quoi un suivi toutes les 3 s repeindrait
 * la page pour rien, au risque de gêner une saisie.
 *
 * @spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 · docs/DESIGN_SYSTEM.md §6.13 (chargement, erreur : dits), §14.3 (le focus ne se perd pas)
 */
async function chargerSauvegardeSpark(nom, { silencieux = false } = {}) {
  const avant = etat.sauvegardeSpark;
  if (!silencieux || avant.spark !== nom) {
    etat.sauvegardeSpark = { ...SAUVEGARDE_INSTANTANES_VIDE, statut: 'loading', spark: nom };
    peindre();
  }
  try {
    const corps = await api(`/v1/sparks/${encodeURIComponent(nom)}/backup`);
    if (!lectureToujoursUtile(nom)) return;
    const courant = etat.sauvegardeSpark;
    if (silencieux && courant.statut === 'ready'
        && JSON.stringify(courant.coverage) === JSON.stringify(corps.coverage)) {
      suivreSauvegardeSpark(nom);
      return;
    }
    etat.sauvegardeSpark = { ...courant, statut: 'ready', spark: nom, coverage: corps.coverage, erreur: null };
  } catch (erreur) {
    if (!lectureToujoursUtile(nom)) return;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, statut: 'error', spark: nom, erreur: erreur.message };
  }
  peindre();
  suivreSauvegardeSpark(nom);
}

/** Tant qu'une sauvegarde court ou qu'une demande est proche, l'écran relit vite ; une attente lointaine, lentement : jamais un état deviné. */
function suivreSauvegardeSpark(nom) {
  arreterSuiviSauvegardeSpark();
  const s = etat.sauvegardeSpark;
  const delai = delaiDeSuivi(s.coverage?.current);
  if (!delai || s.statut !== 'ready') return;
  minuterieSauvegardeSpark = setTimeout(() => {
    if (lectureToujoursUtile(nom)) chargerSauvegardeSpark(nom, { silencieux: true });
  }, delai);
}

/** Le refus RÉEL du serveur, mot pour mot, ou la phrase qui dit qu'il n'en a pas donné (DESIGN_SYSTEM.md §1.3, §1.5 bis). */
const refusDuService = (corps, statut) => corps?.detail?.message ?? corps?.message
  ?? `La Forge a répondu ${statut ?? '?'} sans donner de raison.`;

/**
 * « Prendre un dernier instantané et le sauvegarder » : un geste SÉPARÉ de la destruction : il ne l'engage pas. Deux gestes existants que la
 * console enchaîne — un instantané, puis « Sauvegarder maintenant » — dont elle montre la progression dans la confirmation, jusqu'à ce que
 * le SERVICE dise que l'instantané est sauvegardé (ou que la sauvegarde a échoué). Jamais de destruction différée : un geste destructif
 * asynchrone se perd (DAT §67.8).
 *
 * @spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 · docs/DESIGN_SYSTEM.md §6.22, §6.23
 */
async function prendreUnDernierInstantane(nom) {
  const encore = () => etat.route === 'detail' && etat.spark?.name === nom && etat.confirming === 'delete';
  const dire = (statut, texte) => {
    if (!encore()) return false;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, dernier: { statut, texte } };
    peindre();
    // Le bouton est désactivé pendant le geste, puis retiré s'il aboutit : le focus qui s'y trouvait tombe sur `<body>`. À la FIN, il va là où
    // la suite se joue — le champ du nom après un succès, le geste lui-même après un échec — sauf si la personne a déjà posé le sien ailleurs (§14.3).
    if (statut !== 'en_cours' && document.activeElement === document.body) {
      racine.querySelector(statut === 'ok' ? '[data-frappe="delete"]' : '[data-sauvegarde-dernier]')?.focus();
    }
    return true;
  };
  const instantane = nomDuDernierInstantane();
  if (!dire('en_cours', `Prise de l’instantané « ${instantane} »…`)) return;
  const pris = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/snapshots`, { name: instantane });
  if (!pris.ok) { dire('echec', `L’instantané n’a pas été pris : ${refusDuService(pris.corps, pris.statut)}`); return; }
  if (!dire('en_cours', `Instantané « ${instantane} » pris. Sauvegarde demandée…`)) return;
  const demande = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup`);
  if (!demande.ok) {
    dire('echec', `L’instantané « ${instantane} » est pris, mais la sauvegarde n’a pas été demandée : ${refusDuService(demande.corps, demande.statut)}`);
    await chargerSauvegardeSpark(nom, { silencieux: true });
    return;
  }
  const limite = Date.now() + 10 * 60_000;
  while (encore() && Date.now() < limite) {
    let corps;
    let liste;
    try {
      corps = await api(`/v1/sparks/${encodeURIComponent(nom)}/backup`);
      // La liste des instantanés de la page doit montrer celui qu'on vient de prendre, avec sa marque : on la relit avec l'état.
      liste = (await api(`/v1/sparks/${encodeURIComponent(nom)}/snapshots`)).snapshots;
    } catch (erreur) {
      dire('echec', `La lecture de la sauvegarde a échoué : ${erreur.message}`);
      return;
    }
    if (!encore()) return;
    etat.detail = { ...etat.detail, snapshots: liste };
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, statut: 'ready', coverage: corps.coverage, erreur: null };
    const lui = corps.coverage.snapshots.find((i) => i.name === instantane);
    const courante = corps.coverage.current;
    if (lui?.mark === 'sauvegarde') {
      dire('ok', `« ${instantane} » est sauvegardé hors de la Forge. La suppression reste à engager : rien n’a été détruit.`);
      return;
    }
    if (courante?.state === 'echouee') {
      dire('echec', `La sauvegarde a échoué (${courante.error_cause ?? 'cause inconnue'}) : ${courante.error_message ?? 'sans détail'} `
        + 'La Forge réessaiera ; vous pouvez aussi détruire sans cette sauvegarde, ou la relancer.');
      return;
    }
    const octets = courante?.progress?.bytes_sent;
    dire('en_cours', courante?.state === 'en_cours'
      ? `Sauvegarde en cours — étape : ${ETAPES_SAUVEGARDE[courante.step] ?? courante.step ?? 'inconnue'}${
        typeof octets === 'number' ? ` · ${formatBytes(octets)} envoyés` : ''}.`
      : 'Sauvegarde demandée : elle attend son tour.');
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
  }
  if (encore()) dire('echec', 'La sauvegarde n’a pas abouti dans les dix minutes : elle continue en arrière-plan, vous pouvez détruire sans elle ou attendre.');
}

/**
 * Les commandes de la marque : ouvrir/fermer le détail, « Sauvegarder maintenant », « Vérifier ». Aucune n'est optimiste : l'issue
 * se dit à côté du geste, et l'écran relit ensuite l'état du service.
 *
 * @spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (cliquer sur ✗ engage « Sauvegarder maintenant » ; sur ✓ : le détail et
 *       « Vérifier ») · docs/DESIGN_SYSTEM.md §14.3 (le focus revient à la commande qui a ouvert le détail)
 */
function brancherSauvegardeSpark() {
  const nom = etat.spark?.name;
  for (const bouton of racine.querySelectorAll('[data-sauvegarde-marque]')) {
    bouton.addEventListener('click', () => {
      const instantane = bouton.dataset.sauvegardeMarque;
      etat.sauvegardeSpark = { ...etat.sauvegardeSpark, issue: null, verification: null,
                               ouvert: etat.sauvegardeSpark.ouvert === instantane ? null : instantane };
      peindre();
    });
  }
  racine.querySelector('[data-sauvegarde-ferme]')?.addEventListener('click', () => {
    const instantane = etat.sauvegardeSpark.ouvert;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, ouvert: null, issue: null, verification: null };
    peindre();
    racine.querySelector(`[data-sauvegarde-marque="${CSS.escape(instantane ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-sauvegarde-maintenant]')?.addEventListener('click', async () => {
    if (!nom) return;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, occupe: true, issue: null };
    peindre();
    const { ok, statut, corps } = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup`);
    if (!lectureToujoursUtile(nom)) return;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, occupe: false, issue: ok
      ? { ton: 'success', texte: 'Sauvegarde demandée : elle part maintenant et couvre le Spark entier.' }
      : { ton: 'danger', texte: refusDuService(corps, statut) } };
    peindre();
    // L'écran relit l'état du service : la marque ne change que lorsque le SERVICE le dit.
    await chargerSauvegardeSpark(nom, { silencieux: true });
  });
  racine.querySelector('[data-sauvegarde-dernier]')?.addEventListener('click', () => {
    if (nom) prendreUnDernierInstantane(nom);
  });
  racine.querySelector('[data-sortie-ferme]')?.addEventListener('click', () => {
    etat.sortie = null;
    peindre();
  });
  // SPK-166 · la deuxième porte : un clic mène à l'onglet Sauvegarde, la modale ouverte sur ce Spark (elle s'ouvre quand l'inventaire est lu : le Spark détruit n'y figure que par lui).
  racine.querySelector('[data-sortie-recuperer]')?.addEventListener('click', (evenement) => {
    etat.recuperationEnAttente = { spark_id: evenement.currentTarget.dataset.sortieRecuperer, nom: etat.sortie?.nom ?? null };
    etat.sortie = null;
    location.hash = '#/forge/sauvegarde';
  });
  racine.querySelector('[data-sauvegarde-verifie]')?.addEventListener('click', async () => {
    if (!nom) return;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, occupe: true, issue: null, verification: null };
    peindre();
    const { ok, statut, corps } = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup/verify`);
    if (!lectureToujoursUtile(nom)) return;
    etat.sauvegardeSpark = { ...etat.sauvegardeSpark, occupe: false,
      verification: ok ? corps : null,
      issue: ok ? null : { ton: 'danger', texte: refusDuService(corps, statut) } };
    peindre();
  });
}

/**
 * Charge la destination, et si un canal d'alerte veille (une destination dégradée n'est vue hors de cette
 * console que par lui : l'écran le dit quand il n'y en a aucun, SPK-DS-26).
 *
 * @spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6, §67.10 · docs/DESIGN_SYSTEM.md §6.13 (chargement, erreur),
 *       §14.3 (le focus revient à la commande qui a ouvert une modale)
 */
async function chargerSauvegarde() {
  etat.route = 'sauvegarde';
  etat.sauvegarde = { ...SAUVEGARDE_VIDE, status: 'loading' };
  peindre();
  try {
    const cible = await api('/v1/backup/target');
    // Les canaux se lisent À PART : ne pas pouvoir les lire n'est pas une raison de cacher la destination.
    let alertes = null;
    try {
      const canaux = await api('/v1/notify/channels');
      // Ce qui VEILLE réellement (`live`), pas ce qui est enregistré : un canal posé par variable
      // d'environnement veille sans figurer au registre, et l'écran ne doit pas dire le contraire.
      alertes = Boolean(canaux?.live?.configured) || Boolean(canaux?.live_smtp?.configured);
    } catch { alertes = null; }
    etat.sauvegarde = { ...SAUVEGARDE_VIDE, status: 'ready', cible, alertes,
                        luA: new Date().toISOString().slice(11, 16),
                        inventaire: { statut: 'loading', donnees: null, erreur: null },
                        travaux: { statut: 'loading', donnees: null, erreur: null },
                        cles: { statut: 'loading', donnees: null, erreur: null },
                        gestion: { purge: null, verifs: {}, ouverts: {} } };
  } catch (erreur) {
    etat.sauvegarde = { ...SAUVEGARDE_VIDE, status: 'error', error: erreur.message };
  }
  // Un chargement TARDIF ne repeint pas un autre écran.
  if (etat.route !== 'sauvegarde') return;
  peindre();
  // SPK-165 · §67.10 : les deux sections qui lisent le S3 se chargent APRÈS la peinture, chacune seule — l'une qui échoue n'efface pas l'autre.
  if (etat.sauvegarde.status === 'ready' && etat.sauvegarde.cible?.state && etat.sauvegarde.cible.state !== 'non_configuree') {
    chargerInventaire();
    chargerTravaux();
    chargerCles();
  }
}

// --- SPK-165 · la fenêtre de gestion : l'inventaire, les travaux, la purge (docs/DAT.md §67.10) ---------------------------------------

/** La destination peut-elle être LUE ? Saine ou dégradée : une désactivée ne touche pas au S3 (§67.6), elle rend le cache. */
const destinationLisible = () => ['saine', 'degradee'].includes(etat.sauvegarde.cible?.state);

/** La fenêtre : les deux sections qui lisent le S3 sont composées à part et insérées entre *État* et *Réglages*. */
function fenetreSauvegarde() {
  const s = etat.sauvegarde;
  const actif = destinationLisible();
  return renderSauvegarde(s, {
    sparks: renderSparksSauvegardes(s.inventaire, s.gestion, { actif }),
    travaux: renderTravaux(s.travaux, { actif, issue: s.gestion?.travauxIssue ?? null }),
    cles: renderClesDeLecture(s.cles, s.gestion?.retraitCle ?? null),
    // SPK-166 : la modale de récupération et celle des clés de lecture sont composées à part ; il n'y en a jamais deux (§6.27).
    ...(['recuperer', 'cle-lecture'].includes(s.modale?.type) ? { modale: renderModaleRecuperation(s.modale, s.cible) } : {}),
  });
}

/** Une relecture silencieuse ne repeint pas pendant qu'une saisie est ouverte (une modale, une confirmation de purge) : elle effacerait le mot de passe tapé. */
const peutRepeindreLaSauvegarde = () => etat.route === 'sauvegarde' && !etat.sauvegarde.modale && !etat.sauvegarde.gestion?.purge && !etat.sauvegarde.gestion?.retraitCle;

/**
 * Relit le S3 (`POST /v1/backup/inventory`) — ou rend le cache quand la destination est désactivée. Une lecture qui échoue GARDE la dernière lecture
 * datée (le service la rend dans l'erreur) : la section dit l'erreur et garde de quoi montrer (§67.10).
 *
 * @spec docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 · docs/DESIGN_SYSTEM.md §6.13
 */
async function chargerInventaire() {
  const garde = etat.sauvegarde.inventaire?.donnees ?? null;
  etat.sauvegarde = { ...etat.sauvegarde, inventaire: { statut: 'loading', donnees: garde, erreur: null } };
  if (peutRepeindreLaSauvegarde()) peindre();
  let reponse;
  if (destinationLisible()) {
    reponse = await appel('POST', '/v1/backup/inventory');
  } else {
    try { reponse = { ok: true, statut: 200, corps: await api('/v1/backup/inventory') }; } catch (e) { reponse = { ok: false, statut: 0, corps: { detail: { message: e.message } } }; }
  }
  const { ok, statut, corps } = reponse;
  if (etat.route !== 'sauvegarde') return;
  if (ok) {
    etat.sauvegarde = { ...etat.sauvegarde, inventaire: { statut: 'ready', donnees: corps, erreur: null } };
  } else {
    const detail = corps?.detail ?? {};
    etat.sauvegarde = { ...etat.sauvegarde, inventaire: { statut: 'error',
      donnees: (detail.last?.read_at ? detail.last : garde) ?? null,
      erreur: detail.message ?? `La Forge a répondu ${statut} sans donner de raison.` } };
  }
  if (peutRepeindreLaSauvegarde()) peindre();
  consommerLaRecuperationEnAttente();
}

/**
 * La deuxième porte (le message de sortie d'une destruction) a mené ici : l'inventaire est lu, la modale s'ouvre sur le Spark demandé — ou l'écran DIT qu'il n'y est pas.
 * Aucune modale ne s'ouvre sur un Spark que le service ne rend pas : l'écran ne devine rien.
 */
function consommerLaRecuperationEnAttente() {
  const attente = etat.recuperationEnAttente;
  if (!attente || etat.route !== 'sauvegarde' || etat.sauvegarde.inventaire?.statut === 'loading') return;
  etat.recuperationEnAttente = null;
  const forge = (etat.sauvegarde.inventaire?.donnees?.forges ?? []).find((f) => f.sparks.some((s) => s.spark_id === attente.spark_id && s.last));
  if (forge && ouvrirRecuperation(attente.spark_id, forge.uid)) return;
  etat.sauvegarde = { ...etat.sauvegarde, gestion: { ...etat.sauvegarde.gestion, issue: { ton: 'danger',
    texte: `« ${attente.nom ?? 'Ce Spark'} » ne figure pas, avec une sauvegarde complète, dans ce que le S3 vient de dire : rien n’est ouvert. Relisez le S3, ou voyez la liste ci-dessous.` } } };
  if (peutRepeindreLaSauvegarde()) peindre();
}

let minuterieTravaux = null;

function arreterSuiviTravaux() {
  clearTimeout(minuterieTravaux);
  minuterieTravaux = null;
}

/** Lit `GET /v1/backup/jobs`. Une relecture de suivi ne repeint que si quelque chose a changé. */
async function chargerTravaux({ silencieux = false } = {}) {
  const avant = etat.sauvegarde.travaux;
  if (!silencieux) {
    etat.sauvegarde = { ...etat.sauvegarde, travaux: { statut: 'loading', donnees: avant?.donnees ?? null, erreur: null } };
    if (peutRepeindreLaSauvegarde()) peindre();
  }
  let corps = null;
  let erreur = null;
  try { corps = await api('/v1/backup/jobs'); } catch (e) { erreur = e.message; }
  if (etat.route !== 'sauvegarde') return;
  const courant = etat.sauvegarde.travaux;
  if (corps) {
    const change = !silencieux || courant.statut !== 'ready' || JSON.stringify(courant.donnees) !== JSON.stringify(corps);
    etat.sauvegarde = { ...etat.sauvegarde, travaux: { statut: 'ready', donnees: corps, erreur: null } };
    if (change && peutRepeindreLaSauvegarde()) peindre();
  } else {
    etat.sauvegarde = { ...etat.sauvegarde, travaux: { statut: 'error', donnees: courant.donnees, erreur: `Les travaux n’ont pas pu être lus : ${erreur}` } };
    if (peutRepeindreLaSauvegarde()) peindre();
  }
  suivreTravaux();
}

/** Vite (3 s) tant qu'un travail court ou qu'un autre est dû dans la minute ; lentement (15 s) sinon : un travail peut être demandé par l'agent ou le SLA. */
function suivreTravaux() {
  arreterSuiviTravaux();
  const t = etat.sauvegarde.travaux;
  if (etat.route !== 'sauvegarde' || t?.statut === 'loading') return;
  const proche = (t?.donnees?.queued ?? []).some((q) => Date.parse(q.not_before ?? '') - Date.now() < 60_000);
  const delai = (t?.donnees?.running?.length || proche) ? 3000 : 15_000;
  minuterieTravaux = setTimeout(() => { if (etat.route === 'sauvegarde') chargerTravaux({ silencieux: true }); }, delai);
}

/** Ouvre UNE modale (§6.27 : une seule à la fois). Elle part d'une saisie vide : rien n'est repris d'une fois à l'autre. */
// --- SPK-166 · la récupération d'un Spark, et les clés de lecture (docs/DAT.md §67.11, §67.10 ; SPK-DS-59) ---------------------------------------------

let minuterieRecuperation = null;
const arreterSuiviRecuperation = () => { clearTimeout(minuterieRecuperation); minuterieRecuperation = null; };

/** Lit les clés de lecture gardées : leur IDENTIFIANT seulement. Une lecture qui échoue garde la dernière lecture, et le dit. */
async function chargerCles() {
  const garde = etat.sauvegarde.cles?.donnees ?? null;
  const { ok, statut, corps } = await appel('GET', '/v1/backup/read-keys');
  if (etat.route !== 'sauvegarde') return;
  etat.sauvegarde = { ...etat.sauvegarde, cles: ok ? { statut: 'ready', donnees: corps, erreur: null }
    : { statut: 'error', donnees: garde, erreur: `Les clés de lecture n’ont pas pu être lues : ${refusDuService(corps, statut)}` } };
  if (peutRepeindreLaSauvegarde()) peindre();
}

/** Le Spark et sa Forge, retrouvés dans l'inventaire LU — jamais depuis ce que le bouton affirme. */
function sparkDeLaForge(sparkId, forgeUid) {
  const forge = (etat.sauvegarde.inventaire?.donnees?.forges ?? []).find((f) => f.uid === forgeUid);
  const spark = forge?.sparks.find((s) => s.spark_id === sparkId);
  return forge && spark ? { forge, spark } : null;
}

/** Ouvre la modale de récupération sur ce Spark. Pour cette Forge, les contrôles se jouent à l'ouverture (une lecture, rien d'écrit) ; pour une autre, ils attendent la clé. */
function ouvrirRecuperation(sparkId, forgeUid) {
  const trouve = sparkDeLaForge(sparkId, forgeUid);
  if (!trouve) return false;
  arreterSuiviRecuperation();
  etat.sauvegarde = { ...etat.sauvegarde, confirmeDesactivation: false, refusGeste: null,
                      modale: modaleRecuperation({ ...trouve, clesGardees: etat.sauvegarde.cles?.donnees?.keys?.length ?? 0 }) };
  peindre();
  if (trouve.forge.own) controlerRecuperation();
  return true;
}

/**
 * La saisie d'un formulaire de récupération. Un nom égal à celui que le service a PROPOSÉ n'est pas « tapé » : il reste vide, et ne périme donc pas l'aperçu — le serveur
 * propose le même.
 */
function lireLaSaisie(m, formulaire) {
  const lu = saisieRecuperation(new FormData(formulaire));
  return { lu, saisie: { snapshot: lu.snapshot, name: lu.name === (m.nomPropose ?? '') ? '' : lu.name, cle: lu.cle, garder: lu.garder } };
}

/** Ce que l'aperçu et l'engagement envoient : les mêmes champs, le serveur rejoue les mêmes contrôles. La clé saisie n'est écrite NULLE PART côté écran au-delà de la modale. */
const demandeDeRecuperation = (m, extra = {}) => ({
  spark_id: m.spark_id, ...(m.propre ? {} : { forge_uid: m.forge_uid }),
  ...(m.saisie.snapshot ? { snapshot: m.saisie.snapshot } : {}), ...(m.saisie.name ? { name: m.saisie.name } : {}),
  ...(m.saisie.cle ? { read_key: m.saisie.cle } : {}), ...extra });

/**
 * La saisie change : l'ENGAGEMENT et la zone des contrôles se mettent à jour SUR PLACE — sans repeindre, qui arracherait le champ en cours d'usage (§14.3). Un aperçu
 * périmé n'offre pas l'engagement : le bouton se désactive à la frappe, sa raison s'écrit, et la zone dit que ses contrôles ne sont plus ceux de cette saisie.
 */
function majEngagementRecuperation() {
  const m = etat.sauvegarde.modale;
  if (m?.type !== 'recuperer' || m.etape !== 'choix') return;
  const { desactivee, indication } = corpsRecuperation(m);
  const bouton = racine.querySelector('dialog#sauvegarde [data-engage="sauvegarde"]');
  if (bouton) {
    bouton.disabled = desactivee || m.occupee;
    if (indication) bouton.setAttribute('aria-describedby', 'sauvegarde-indication'); else bouton.removeAttribute('aria-describedby');
  }
  let note = racine.querySelector('#sauvegarde-indication');
  if (indication && !note) {
    note = document.createElement('p');
    note.className = 'note';
    note.id = 'sauvegarde-indication';
    racine.querySelector('dialog#sauvegarde .modale__actions')?.before(note);
  }
  if (note) { if (indication) note.textContent = indication; else note.remove(); }
  const zone = racine.querySelector('#recuperation-apercu');
  if (zone) zone.outerHTML = renderZoneApercuRecuperation(m);
}

/** Rend le focus à un contrôle de la modale repeinte : `brancherModale` l'a mis sur le premier champ, et une repeinture ne doit pas déplacer ce qu'on était en train de faire (§14.3). */
function repeindreModale(focus = null) {
  peindre();
  if (focus) racine.querySelector(focus)?.focus();
}

/**
 * « Contrôler » : joue l'aperçu (`POST /v1/backup/recover/preview`) — une lecture, rien n'est écrit, pas même au journal. L'engagement n'est offert qu'à un aperçu `ok` POUR LA SAISIE COURANTE.
 *
 * @spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 · docs/DESIGN_SYSTEM.md §9.9, §14.3
 */
async function controlerRecuperation() {
  const m = etat.sauvegarde.modale;
  if (m?.type !== 'recuperer' || m.etape !== 'choix') return;
  const pour = signatureRecuperation(m);
  m.apercu = { statut: 'loading', corps: null, erreur: null, pour: null };
  repeindreModale('[data-recuperation-controler]');
  const { ok, statut, corps } = await appel('POST', '/v1/backup/recover/preview', demandeDeRecuperation(m));
  if (etat.sauvegarde.modale !== m || m.etape !== 'choix') return;
  m.apercu = ok ? { statut: 'ready', corps, erreur: null, pour } : { statut: 'error', corps: null, erreur: refusDuService(corps, statut), pour: null };
  // Le premier aperçu SANS nom tapé fixe la proposition du service ; les suivants ne la changent pas.
  if (ok && !m.saisie.name && !m.nomPropose && corps?.plan?.name) m.nomPropose = corps.plan.name;
  repeindreModale('[data-recuperation-controler]');
}

/** Relit le déroulé toutes les 1,5 s (`GET /v1/backup/recoveries/{id}`) jusqu'à ce qu'il ne soit plus `en_cours`, puis passe au rapport. Rien n'est deviné : l'étape est celle du service. */
async function suivreRecuperation(id) {
  arreterSuiviRecuperation();
  const m = etat.sauvegarde.modale;
  if (m?.type !== 'recuperer' || m.recup?.id !== id) return;
  const { ok, corps } = await appel('GET', `/v1/backup/recoveries/${encodeURIComponent(id)}`);
  if (etat.sauvegarde.modale !== m || m.recup?.id !== id) return;
  if (ok && corps) {
    const change = corps.step !== m.recup.step || corps.state !== m.recup.state;
    m.recup = corps;
    if (corps.state !== 'en_cours') {
      m.etape = 'rapport';
      repeindreModale('[data-annule-modale]');
      chargerInventaire();
      chargerCles();
      return;
    }
    if (change) repeindreModale('[data-annule-modale]');
  }
  minuterieRecuperation = setTimeout(() => suivreRecuperation(id), 1500);
}

/**
 * L'engagement : si les contrôles ne sont pas à jour (Entrée dans un champ qu'on vient de changer), il les JOUE — il ne récupère pas sur un aperçu d'une autre saisie.
 * Sinon `POST /v1/backup/recover` : le serveur rejoue les contrôles et refuse ce que l'aperçu a refusé. Le mot de passe de la clé de lecture est lu du champ ici, jamais retenu.
 */
async function engagerRecuperation(formulaire) {
  const m = etat.sauvegarde.modale;
  const { lu, saisie } = lireLaSaisie(m, formulaire);
  m.saisie = saisie;
  const a = m.apercu;
  if (!(a.statut === 'ready' && a.pour === signatureRecuperation(m) && a.corps?.ok)) return controlerRecuperation();
  m.occupee = true;
  m.refus = null;
  repeindreModale();
  const { ok, statut, corps } = await appel('POST', '/v1/backup/recover',
    demandeDeRecuperation(m, lu.garder ? { keep_read_key: true, password: lu.password } : {}));
  if (etat.sauvegarde.modale !== m) return;
  m.occupee = false;
  if (!ok) {
    // Le refus du serveur, mot pour mot, DANS la modale ; la saisie reste. Un refus de CONTRÔLES (422) rend aussi ses lignes : l'écran montre ce qui a échoué.
    m.refus = refusDuService(corps, statut);
    const lignes = corps?.detail?.lines;
    if (Array.isArray(lignes) && lignes.length) m.apercu = { statut: 'ready', erreur: null, pour: signatureRecuperation(m), corps: { ok: false, lines: lignes, plan: a.corps?.plan ?? {} } };
    repeindreModale(statut === 403 ? '#recup-mot' : null);
    return;
  }
  // La clé saisie a servi : elle n'est plus retenue (le fil de la Forge l'a, le temps du geste).
  m.saisie = { ...m.saisie, cle: '' };
  m.etape = 'deroule';
  m.recup = { id: corps.id, state: 'en_cours', step: null };
  repeindreModale('[data-annule-modale]');
  suivreRecuperation(corps.id);
}

async function ajouterCleDeLecture(formulaire) {
  const m = etat.sauvegarde.modale;
  const donnees = new FormData(formulaire);
  const cle = String(donnees.get('read_key') ?? '').trim();
  m.saisie = { cle };
  m.occupee = true;
  m.refus = null;
  repeindreModale();
  const { ok, statut, corps } = await appel('POST', '/v1/backup/read-keys', { key: cle, password: String(donnees.get('password') ?? '') });
  if (etat.sauvegarde.modale !== m) return;
  if (!ok) {
    m.occupee = false;
    m.refus = refusDuService(corps, statut);
    repeindreModale(statut === 403 ? '#cle-lecture-mot' : null);
    return;
  }
  etat.sauvegarde = { ...etat.sauvegarde, modale: null };
  peindre();
  racine.querySelector('[data-sauvegarde-ouvre="cle-lecture"]')?.focus();
  await chargerCles();
}

function ouvrirModaleSauvegarde(type) {
  if (type === 'cle-lecture') {
    etat.sauvegarde = { ...etat.sauvegarde, confirmeDesactivation: false, refusGeste: null, modale: modaleCleDeLecture() };
    peindre();
    return;
  }
  etat.sauvegarde = { ...etat.sauvegarde, confirmeDesactivation: false, refusGeste: null,
                      modale: { type, etape: 'saisie', saisie: null, refus: null, rapport: null, occupee: false,
                                cle: null, motDePasse: null } };
  peindre();
}

/** Le refus RÉEL du serveur, mot pour mot (§1.5 bis), avec son rapport s'il en porte un. */
function refusSauvegarde(corps, statut) {
  const detail = corps?.detail ?? corps ?? {};
  return { refus: detail.message ?? `La Forge a répondu ${statut ?? '?'} sans donner de raison.`,
           rapport: detail.report ?? null };
}

/**
 * Soumet la modale ouverte. Le mot de passe de la sauvegarde part à CHAQUE geste ; il n'est jamais réécrit dans
 * la page (SPK-140), et n'est retenu en mémoire que le temps de l'étape « clé » qui suit une configuration.
 *
 * @spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (le garde), §67.4 · docs/DESIGN_SYSTEM.md §1.3 (une réponse
 *       sans effet n'est jamais présentée comme un succès), §6.27 (le refus reste DANS la modale, la saisie aussi)
 */
async function soumettreSauvegarde(formulaire) {
  const modale = etat.sauvegarde.modale;
  if (!modale) return;
  // SPK-166 : la récupération et l'ajout d'une clé de lecture ont leurs propres engagements (`forge-recuperation.js`).
  if (modale.type === 'recuperer') return engagerRecuperation(formulaire);
  if (modale.type === 'cle-lecture') return ajouterCleDeLecture(formulaire);
  const donnees = new FormData(formulaire);
  const mot = String(donnees.get('password') ?? '') || modale.motDePasse || '';
  const poser = (extra) => { etat.sauvegarde = { ...etat.sauvegarde, modale: { ...modale, ...extra } }; };

  poser({ occupee: true, refus: null });
  peindre();
  const refuser = (corps, statut, saisie) => {
    const { refus, rapport } = refusSauvegarde(corps, statut);
    poser({ occupee: false, refus, rapport, ...(saisie ? { saisie } : {}) });
    peindre();
  };
  const finir = (cible, extra = {}) => {
    etat.sauvegarde = { ...etat.sauvegarde, cible, modale: null, refusGeste: null,
                        confirmeDesactivation: false, ...extra };
    peindre();
    // SPK-165 : changer de destination, la finaliser, la désactiver ou la rétablir change CE QUE LE S3 PEUT DIRE — l'inventaire est relu.
    if (['configurer', 'confirmer', 'reactiver', 'desactiver'].includes(modale.type) && cible?.state && cible.state !== 'non_configuree') {
      chargerInventaire();
      chargerTravaux({ silencieux: true });
    }
  };

  if (modale.type === 'configurer' && modale.etape === 'cle') {
    const retape = String(donnees.get('cle_retapee') ?? '');
    const { ok, statut, corps } = await appel('POST', '/v1/backup/target/key/confirm', { password: mot, key: retape });
    if (!ok) return refuser(corps, statut, { ...(modale.saisie ?? {}), cle_retapee: retape });
    return finir(corps);
  }
  if (modale.type === 'configurer') {
    const saisie = saisieConfig(donnees);
    const secret = String(donnees.get('secret_access_key') ?? '');
    const { ok, statut, corps } = await appel('PUT', '/v1/backup/target',
      { password: mot, ...saisie, ...(secret ? { secret_access_key: secret } : {}) });
    if (!ok) return refuser(corps, statut, saisie);
    if (corps.cle) {
      // La clé n'est rendue QUE par cette réponse : on passe à l'étape qui la montre, dans la même modale.
      etat.sauvegarde = { ...etat.sauvegarde, cible: corps.etat,
                          modale: { ...modale, etape: 'cle', cle: corps.cle, occupee: false, refus: null,
                                    rapport: null, saisie: null, motDePasse: mot } };
      return peindre();
    }
    return finir(corps.etat);
  }
  if (modale.type === 'confirmer') {
    const retape = String(donnees.get('cle_retapee') ?? '');
    const { ok, statut, corps } = await appel('POST', '/v1/backup/target/key/confirm', { password: mot, key: retape });
    if (!ok) return refuser(corps, statut, { cle_retapee: retape });
    return finir(corps);
  }
  if (modale.type === 'plafond') {
    const plafond = saisiePlafond(donnees);
    const { ok, statut, corps } = await appel('PUT', '/v1/backup/target/settings', { password: mot, bandwidth_limit_mbit: plafond });
    if (!ok) return refuser(corps, statut, { plafond: donnees.get('bandwidth_limit_mbit') });
    return finir(corps);
  }
  if (modale.type === 'reveler') {
    const { ok, statut, corps } = await appel('POST', '/v1/backup/target/key/reveal', { password: mot });
    if (!ok) return refuser(corps, statut);
    poser({ etape: 'revelee', cle: corps.cle, occupee: false, refus: null });
    return peindre();
  }
  const chemin = { verifier: 'verify', desactiver: 'disable', reactiver: 'enable' }[modale.type];
  const { ok, statut, corps } = await appel('POST', `/v1/backup/target/${chemin}`, { password: mot });
  if (!ok) return refuser(corps, statut);
  // « Vérifier » rend `{etat, rapport}` ; les autres rendent l'état. L'écran montre l'état RELU, jamais l'espéré.
  return finir(corps.etat ?? corps);
}

/** Un Spark de l'inventaire, retrouvé par son identifiant — le nom frappé à la purge est celui que le service a rendu, jamais un autre. */
function sparkDeLInventaire(sparkId) {
  for (const f of etat.sauvegarde.inventaire?.donnees?.forges ?? []) {
    const spark = f.sparks.find((x) => x.spark_id === sparkId);
    if (spark) return spark;
  }
  return null;
}

const poserGestion = (extra) => { etat.sauvegarde = { ...etat.sauvegarde, gestion: { ...etat.sauvegarde.gestion, ...extra } }; };
const poserVerif = (nom, extra) => poserGestion({ verifs: { ...etat.sauvegarde.gestion.verifs, [nom]: { ...(etat.sauvegarde.gestion.verifs[nom] ?? {}), ...extra } } });

/**
 * Les gestes de la fenêtre de gestion (SPK-165) : relire le S3, vérifier, vérifier en profondeur, purger, réessayer. Aucun n'est optimiste : l'issue
 * se dit à côté du geste, et l'écran relit ensuite ce que le SERVICE dit. Le mot de passe de la purge est lu du champ au moment de l'engagement et
 * n'est JAMAIS retenu dans l'état ; la frappe du nom l'est (elle survit à une repeinture).
 *
 * @spec docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 · docs/DESIGN_SYSTEM.md §6.22, §6.23, §14.3
 */
function brancherGestionSauvegarde() {
  racine.querySelector('[data-gestion-inventaire]')?.addEventListener('click', () => { chargerInventaire(); });
  // SPK-166 : « Récupérer » — la première porte ; le bandeau (la troisième) amène au premier Spark absent ; les clés de lecture se retirent dans le flux, avec le mot de passe.
  for (const bouton of racine.querySelectorAll('[data-gestion-recuperer]')) {
    bouton.addEventListener('click', () => { ouvrirRecuperation(bouton.dataset.gestionRecuperer, bouton.dataset.forge); });
  }
  racine.querySelector('[data-gestion-vers-absents]')?.addEventListener('click', () => {
    const premier = (etat.sauvegarde.inventaire?.donnees?.forges ?? []).flatMap((f) => f.sparks).find((s) => !s.present && s.last);
    const bouton = premier ? racine.querySelector(`[data-gestion-recuperer="${CSS.escape(premier.spark_id)}"]`) : null;
    bouton?.scrollIntoView({ block: 'center' });
    bouton?.focus();
  });
  for (const bouton of racine.querySelectorAll('[data-cle-retirer]')) {
    bouton.addEventListener('click', () => {
      poserGestion({ retraitCle: { id: bouton.dataset.cleRetirer, refus: null, occupee: false } });
      peindre();
      racine.querySelector('#retrait-mot')?.focus();
    });
  }
  racine.querySelector('[data-cle-retrait-annule]')?.addEventListener('click', () => {
    const id = etat.sauvegarde.gestion.retraitCle?.id;
    poserGestion({ retraitCle: null });
    peindre();
    racine.querySelector(`[data-cle-retirer="${CSS.escape(id ?? '')}"]`)?.focus();
  });
  racine.querySelector('[data-cle-retrait-confirme]')?.addEventListener('click', async () => {
    const retrait = etat.sauvegarde.gestion.retraitCle;
    if (!retrait) return;
    const motDePasse = racine.querySelector('[data-mot-retrait]')?.value ?? '';
    poserGestion({ retraitCle: { ...retrait, occupee: true, refus: null } });
    peindre();
    const { ok, statut, corps } = await appel('DELETE', `/v1/backup/read-keys/${encodeURIComponent(retrait.id)}`, { password: motDePasse });
    if (etat.route !== 'sauvegarde') return;
    if (!ok) {
      poserGestion({ retraitCle: { ...retrait, occupee: false, refus: refusDuService(corps, statut) } });
      peindre();
      racine.querySelector('#retrait-mot')?.focus();
      return;
    }
    poserGestion({ retraitCle: null });
    await chargerCles();
    racine.querySelector('[data-sauvegarde-ouvre="cle-lecture"]')?.focus();
  });
  for (const details of racine.querySelectorAll('[data-gestion-details]')) {
    // `toggle` ne remonte pas, et ne repeint pas : on retient l'état pour qu'une repeinture ne referme pas ce qu'on lisait.
    details.addEventListener('toggle', () => {
      poserGestion({ ouverts: { ...etat.sauvegarde.gestion.ouverts, [details.dataset.gestionDetails]: details.open } });
    });
  }
  for (const bouton of racine.querySelectorAll('[data-gestion-verifier]')) {
    bouton.addEventListener('click', async () => {
      const nom = bouton.dataset.gestionVerifier;
      poserVerif(nom, { occupe: true, issue: null, simple: null });
      peindre();
      const { ok, statut, corps } = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup/verify`);
      if (etat.route !== 'sauvegarde') return;
      poserVerif(nom, ok ? { occupe: false, simple: corps } : { occupe: false, issue: { ton: 'danger', texte: refusDuService(corps, statut) } });
      peindre();
    });
  }
  for (const bouton of racine.querySelectorAll('[data-gestion-profonde]')) {
    bouton.addEventListener('click', async () => {
      const nom = bouton.dataset.gestionProfonde;
      poserVerif(nom, { occupe: true, issue: null, profonde: null });
      peindre();
      const { ok, statut, corps } = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup/verify-deep`, {});
      if (etat.route !== 'sauvegarde') return;
      poserVerif(nom, ok
        ? { occupe: false, profonde: 'Vérification en profondeur demandée : elle télécharge et déchiffre tout l’export, une à la fois. Suivez-la dans « Travaux ».' }
        : { occupe: false, issue: { ton: 'danger', texte: refusDuService(corps, statut) } });
      peindre();
      chargerTravaux({ silencieux: true });
    });
  }
  for (const bouton of racine.querySelectorAll('[data-gestion-purger]')) {
    bouton.addEventListener('click', () => {
      const spark = sparkDeLInventaire(bouton.dataset.gestionPurger);
      if (!spark) return;
      poserGestion({ purge: { spark_id: spark.spark_id, nom: spark.name, generation: bouton.dataset.generation ?? null, frappe: '', refus: null, occupee: false } });
      peindre();
      // §6.22 : le focus entre dans la confirmation — au CHAMP du nom, pas au bouton qui reste désactivé tant que rien n'est frappé (§14.3).
      racine.querySelector('[data-frappe-purge]')?.focus();
    });
  }
  const champ = racine.querySelector('[data-frappe-purge]');
  champ?.addEventListener('input', () => {
    // La frappe n'appelle PAS `peindre()` : elle arracherait le champ en cours d'usage (SPK-63). Deux éléments seulement sont réécrits.
    const purge = etat.sauvegarde.gestion.purge;
    if (!purge) return;
    poserGestion({ purge: { ...purge, frappe: champ.value } });
    const correspond = champ.value === purge.nom;
    const engagement = racine.querySelector('[data-gestion-purge-confirme]');
    if (engagement) engagement.disabled = !correspond || purge.occupee;
    const aide = racine.querySelector('#purge-aide');
    if (aide) aide.textContent = correspond ? 'Le nom correspond.' : 'Le nom n’est pas encore celui du Spark : la purge n’est pas engageable.';
  });
  racine.querySelector('[data-gestion-purge-annule]')?.addEventListener('click', () => {
    const sparkId = etat.sauvegarde.gestion.purge?.spark_id;
    poserGestion({ purge: null });
    peindre();
    racine.querySelector(`[data-gestion-purger="${CSS.escape(sparkId ?? '')}"]:not([data-generation])`)?.focus();
  });
  racine.querySelector('[data-gestion-purge-confirme]')?.addEventListener('click', async () => {
    const purge = etat.sauvegarde.gestion.purge;
    if (!purge) return;
    const motDePasse = racine.querySelector('[data-mot-purge]')?.value ?? '';
    poserGestion({ purge: { ...purge, occupee: true, refus: null } });
    peindre();
    const { ok, statut, corps } = await appel('POST', '/v1/backup/purge', {
      password: motDePasse, spark_id: purge.spark_id, generation: purge.generation ?? undefined, confirm_name: purge.frappe });
    if (etat.route !== 'sauvegarde') return;
    if (!ok) {
      // Le refus du serveur, mot pour mot, DANS la confirmation : la frappe reste, le mot de passe se retape.
      poserGestion({ purge: { ...purge, occupee: false, refus: refusDuService(corps, statut) } });
      peindre();
      racine.querySelector('[data-mot-purge]')?.focus();
      return;
    }
    // L'issue se dit au niveau de la SECTION : le bloc du Spark purgé disparaît à la relecture, et un message écrit dessous disparaîtrait avec lui.
    poserGestion({ purge: null, issue: { ton: 'success',
      texte: `Purge faite : ${corps.purged.length} génération${corps.purged.length > 1 ? 's' : ''} de « ${corps.spark} » supprimée${corps.purged.length > 1 ? 's' : ''} du S3.${
        corps.orphans?.length ? ` ${corps.orphans.length} objet(s) d’export n’ont pas pu être supprimés.` : ''}` } });
    poserVerif(purge.nom, { simple: null, profonde: null, issue: null });
    peindre();
    // L'écran relit ce que le service dit : jamais ce qu'il croit avoir fait.
    await chargerInventaire();
    chargerTravaux({ silencieux: true });
  });
  for (const bouton of racine.querySelectorAll('[data-travail-reessayer]')) {
    bouton.addEventListener('click', async () => {
      const nom = bouton.dataset.travailReessayer;
      const { ok, statut, corps } = await appel('POST', `/v1/sparks/${encodeURIComponent(nom)}/backup/retry`);
      if (etat.route !== 'sauvegarde') return;
      poserGestion({ travauxIssue: ok ? { ton: 'success', texte: `Nouvelle tentative demandée pour « ${nom} » : elle part maintenant.` }
                                      : { ton: 'danger', texte: refusDuService(corps, statut) } });
      peindre();
      chargerTravaux({ silencieux: true });
    });
  }
}

/**
 * Les commandes de l'onglet : elles ouvrent une modale, ou confirment dans le flux (§6.22).
 *
 * @spec docs/BACKLOG.md#SPK-161 · docs/DESIGN_SYSTEM.md §6.22, §6.27, §14.3
 */
function brancherSauvegarde() {
  brancherGestionSauvegarde();
  for (const bouton of racine.querySelectorAll('[data-sauvegarde-ouvre]')) {
    bouton.addEventListener('click', () => ouvrirModaleSauvegarde(bouton.dataset.sauvegardeOuvre));
  }
  racine.querySelector('[data-sauvegarde-desactiver]')?.addEventListener('click', () => {
    etat.sauvegarde = { ...etat.sauvegarde, confirmeDesactivation: true };
    peindre();
    racine.querySelector('[data-sauvegarde-ouvre="desactiver"]')?.focus();
  });
  racine.querySelector('[data-sauvegarde-annule-desactivation]')?.addEventListener('click', () => {
    etat.sauvegarde = { ...etat.sauvegarde, confirmeDesactivation: false };
    peindre();
    racine.querySelector('[data-sauvegarde-desactiver]')?.focus();
  });
  const formulaire = racine.querySelector('[data-modale="sauvegarde"]');
  if (formulaire) {
    // La saisie en cours est RETENUE dans l'état, sans repeindre : un chargement tardif repeint la vue courante
    // et effacerait ce qu'on vient de taper. Les secrets et les mots de passe ne sont jamais retenus.
    formulaire.addEventListener('input', () => {
      const m = etat.sauvegarde.modale;
      if (m?.type === 'configurer' && m.etape === 'saisie') m.saisie = saisieConfig(new FormData(formulaire));
      // SPK-166 : la saisie d'une récupération est retenue SANS repeindre (repeindre arracherait le champ en cours d'usage) ; le mot de passe, jamais.
      if (m?.type === 'recuperer' && m.etape === 'choix') { m.saisie = lireLaSaisie(m, formulaire).saisie; majEngagementRecuperation(); }
      if (m?.type === 'cle-lecture') m.saisie = { cle: String(new FormData(formulaire).get('read_key') ?? '') };
    });
    formulaire.addEventListener('change', (evenement) => {
      const m = etat.sauvegarde.modale;
      if (m?.type !== 'recuperer' || m.etape !== 'choix') return;
      m.saisie = lireLaSaisie(m, formulaire).saisie;
      // Choisir un instantané relance les contrôles : ils disent ce qu'il laisse sur le S3 — une lecture, rien d'écrit.
      if (evenement.target?.name === 'snapshot') controlerRecuperation();
      // La case fait apparaître (ou disparaître) le mot de passe : la modale se repeint, et le focus reste sur la case.
      else if (evenement.target?.name === 'keep_read_key') repeindreModale('#recup-garder');
    });
    racine.querySelector('[data-recuperation-controler]')?.addEventListener('click', () => {
      const m = etat.sauvegarde.modale;
      if (m?.type === 'recuperer') m.saisie = lireLaSaisie(m, formulaire).saisie;
      controlerRecuperation();
    });
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      soumettreSauvegarde(formulaire);
    });
  }
}

/**
 * L'aperçu du message, sur le gabarit TAPÉ (SPK-151).
 *
 * @spec docs/BACKLOG.md#SPK-151 · docs/DAT.md §47.3.1 · docs/DESIGN_SYSTEM_APP.md
 *       SPK-DS-40 · docs/DESIGN_SYSTEM.md §14.3
 *
 * La zone se met à jour SEULE : repeindre le formulaire effacerait le mot de
 * passe déjà tapé, qui n'est jamais réécrit dans la page (SPK-140). Le focus
 * reste sur le bouton ; la zone, `role="status"`, annonce le résultat.
 */
async function apercuAlertes(formulaire) {
  const zone = formulaire.querySelector('#alerte-apercu');
  const template = String(new FormData(formulaire).get('webhook_template') ?? '').trim();
  const montrer = (apercu) => {
    etat.alertes.apercu = apercu;
    if (!zone) return;
    zone.innerHTML = renderApercu(apercu);
    if (apercu.status === 'loading') zone.setAttribute('aria-busy', 'true');
    else zone.removeAttribute('aria-busy');
  };
  montrer({ status: 'loading' });
  const { ok, statut, corps } = await appel('POST', '/v1/notify/preview', { template });
  montrer(ok ? { status: 'ready', ...corps }
    : { status: 'error', error: corps?.detail?.message
      ?? `La Forge a répondu ${statut ?? '?'} sans donner de raison.` });
}

/**
 * Enregistre la configuration. Le mot de passe part à CHAQUE écriture (§47.3.3).
 *
 * @spec docs/BACKLOG.md#SPK-62 · docs/DAT.md §47.3.3 · docs/BACKLOG.md#SPK-140 ·
 *       docs/DAT.md §47.3.0 bis (au refus, la saisie reste — sauf le mot de passe)
 *
 * Le champ d'adresse vide CONSERVE l'URL en place : on ne la retape pas pour
 * changer un gabarit, et elle ne s'affiche jamais pour qu'on puisse la recopier.
 */
async function enregistrerAlertes(formulaire) {
  const donnees = new FormData(formulaire);
  const url = String(donnees.get('webhook_url') ?? '').trim();
  const changements = {
    webhook_enabled: donnees.get('webhook_enabled') ? 1 : 0,
    webhook_template: String(donnees.get('webhook_template') ?? '').trim(),
    ...(url ? { webhook_url: url } : {}),
  };
  const { ok, corps } = await appel('PUT', '/v1/notify/channels',
    { password: String(donnees.get('password') ?? ''), ...changements });
  if (!ok) {
    // §1.5 bis : le refus RÉEL du serveur, mot pour mot. SPK-140 · §47.3.0 bis :
    // la saisie reste — sans quoi le repeint la remplaçait par le registre.
    etat.alertes = { ...etat.alertes, refus: corps?.detail?.message
      ?? corps?.message ?? 'La Forge a refusé cette configuration.', enregistre: null,
                     saisie: saisieAlertes(donnees) };
    peindre();
    return;
  }
  etat.alertes = { ...etat.alertes, config: corps, live: corps.live ?? null,
                   liveSmtp: corps.live_smtp ?? null,
                   refus: null, enregistre: 'Configuration enregistrée.', saisie: null };
  peindre();
}

/**
 * Enregistre le canal COURRIEL. Le mot de passe du garde part à CHAQUE écriture (§47.3.3).
 *
 * @spec docs/BACKLOG.md#SPK-62 · docs/DAT.md §47.3.2, §47.3.3 · docs/DESIGN_SYSTEM.md §6.11
 *
 * Le mot de passe du COMPTE ne part que s'il est tapé : vide, il CONSERVE celui du registre, qui
 * ne s'affiche jamais. Le refus du serveur s'affiche mot pour mot, et la saisie reste — sauf les deux
 * mots de passe, qu'on ne recopie pas dans la page (SPK-140).
 */
async function enregistrerAlertesSmtp(formulaire) {
  const donnees = new FormData(formulaire);
  const lire = (nom) => String(donnees.get(nom) ?? '').trim();
  const secret = String(donnees.get('smtp_password') ?? '');
  const changements = {
    smtp_enabled: donnees.get('smtp_enabled') ? 1 : 0,
    smtp_host: lire('smtp_host'), smtp_port: lire('smtp_port'), smtp_tls: lire('smtp_tls'),
    smtp_username: lire('smtp_username'), smtp_from: lire('smtp_from'), smtp_to: lire('smtp_to'),
    ...(secret ? { smtp_password: secret } : {}),
  };
  const { ok, corps } = await appel('PUT', '/v1/notify/channels',
    { password: String(donnees.get('password') ?? ''), ...changements });
  if (!ok) {
    etat.alertes = { ...etat.alertes, smtp: {
      refus: corps?.detail?.message ?? corps?.message ?? 'La Forge a refusé cette configuration.',
      enregistre: null, saisie: saisieSmtp(donnees) } };
    peindre();
    return;
  }
  etat.alertes = { ...etat.alertes, config: corps, live: corps.live ?? null,
                   liveSmtp: corps.live_smtp ?? null,
                   smtp: { refus: null, enregistre: 'Configuration du canal courriel enregistrée.', saisie: null } };
  peindre();
}

async function chargerInventaireDns() {
  etat.route = 'forgedns';
  etat.forgeDns = { ...FORGE_DNS_VIDE, chargement: true, selection: [] };
  peindre();
  let corps;
  try {
    corps = await (await fetch('/api/dns/inventaire')).json();
  } catch (erreur) {
    corps = { error: 'dns_unavailable',
              message: `Fournisseur DNS injoignable : ${erreur.message}` };
  }
  // SPK-83 · §38.8.5 bis : les Sparks de la Forge, pour pouvoir AFFECTER une
  // entrée trouvée. La liste n'écarte personne — un Spark protégé refusera
  // l'écriture, et c'est ce refus réel qu'il faut montrer (§1.5 bis).
  const sparks = await api('/v1/sparks').then((r) => r.sparks ?? []).catch(() => []);
  etat.forgeDns = {
    ...etat.forgeDns, chargement: false, sparks,
    configured: corps.configured ?? null,
    // §38.1.1 : un refus du fournisseur — ou une Forge qui ne peut pas
    // rapprocher — n'est ni une absence de jeton ni une absence d'entrées.
    reason: corps.configured === false ? corps.reason : (corps.reason ?? null),
    refus: corps.error ? (corps.message ?? null) : null,
    forge: corps.forge ?? null,
    entries: corps.entries ?? [],
  };
  peindre();
}

function brancherInventaireDns() {
  const vue = etat.forgeDns;
  for (const case_ of racine.querySelectorAll('[data-dns-entree]')) {
    case_.addEventListener('change', () => {
      const cle = case_.dataset.dnsEntree;
      const prises = new Set(vue.selection ?? []);
      if (case_.checked) prises.add(cle); else prises.delete(cle);
      vue.selection = [...prises];
      peindre();
      // §14.3 : la repeinture ne doit pas emporter le focus du contrôle qu'on
      // vient d'actionner — sans cela, la sélection au clavier s'interrompt à
      // chaque case.
      racine.querySelector(`[data-dns-entree="${CSS.escape(cle)}"]`)?.focus();
    });
  }
  racine.querySelector('[data-dns-nettoyer]')?.addEventListener('click', () => {
    // Une seule surface à la fois (§6.27) : ouvrir le nettoyage ferme
    // l'affectation, sinon deux modales coexisteraient et la seconde serait
    // inatteignable.
    vue.confirmation = true; vue.refus = null; vue.affectation = null;
    peindre();
  });
  for (const bouton of racine.querySelectorAll('[data-dns-affecter]')) {
    bouton.addEventListener('click', () => {
      const cle = bouton.dataset.dnsAffecter;
      const entree = (vue.entries ?? []).find((e) => cleEntree(e) === cle);
      if (!entree) return;
      vue.affectation = entree;
      vue.confirmation = false;
      vue.refusAffectation = null;
      vue.affectee = null;
      vue.valeurs = { ...FORGE_DNS_VIDE.valeurs };
      peindre();
      // Le focus entrant appartient à `brancherModale` (§6.27).
    });
  }
  const formulaireAffectation = racine.querySelector('[data-modale="dns-affectation"]');
  if (formulaireAffectation) {
    for (const controle of formulaireAffectation.querySelectorAll('input, select')) {
      controle.addEventListener('input', () => {
        vue.valeurs[controle.name] = controle.type === 'checkbox'
          ? controle.checked
          : (controle.type === 'number' ? Number(controle.value) : controle.value);
      });
    }
    formulaireAffectation.addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      await affecterEntreeDns();
    });
    racine.querySelector('[data-annule-modale="dns-affectation"]')
      ?.addEventListener('click', () => { vue.affectation = null; peindre(); });
  }
  const formulaire = racine.querySelector('[data-modale="dns-nettoyage"]');
  if (!formulaire) return;
  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    await retirerEntreesDns();
  });
  racine.querySelector('[data-annule-modale="dns-nettoyage"]')
    ?.addEventListener('click', () => { vue.confirmation = false; peindre(); });
}

/**
 * Affecte une entrée trouvée à un Spark (SPK-83, §38.8.5 bis).
 *
 * @spec docs/BACKLOG.md#SPK-83 · docs/DAT.md §38.8.5 bis, §18.3 bis, §18.4, §35
 *
 * Rien n'est écrit dans la zone : l'enregistrement pointe déjà vers la Forge. Ce
 * geste déclare une ROUTE, par le même `POST /v1/ingress` que l'écran d'un Spark
 * — une seconde route ferait deux chemins vers la même écriture, donc deux
 * endroits où la garde du §18.3 bis pourrait diverger.
 */
async function affecterEntreeDns() {
  const vue = etat.forgeDns;
  const entree = vue.affectation;
  if (!entree) return;
  vue.busy = true; vue.refusAffectation = null;
  peindre();
  const v = vue.valeurs;
  const resultat = await appel('POST', '/v1/ingress', {
    spark: v.spark, domain: entree.fqdn,
    port: Number(v.port), tls: Boolean(v.tls),
  });
  vue.busy = false;
  if (!resultat.ok) {
    // Le refus vient du serveur — domaine déjà routé, Spark protégé, borne du
    // §18.3 bis — et la saisie reste intacte (§6.22).
    const detail = resultat.corps?.detail ?? resultat.corps ?? {};
    vue.refusAffectation = detail.message ?? 'Le serveur a refusé cette route.';
    return peindre();
  }
  const route = resultat.corps ?? {};
  vue.affectation = null;
  // §18.3 bis : une déclaration qui prend le pas sur un joker doit NOMMER ce
  // qu'elle dépasse. La prise de pas voyage vers l'écran des ROUTES, où elle
  // s'annonce comme celle d'une déclaration ordinaire — c'est le même fait, et
  // il n'a aucune raison de se dire deux fois autrement.
  etat.admin.supersedes = route.supersedes ?? null;
  // §38.8.5 bis : la route vient d'être posée, et sa place est dans la facette
  // qui la porte — avec ses voisines, son état d'application et son état DNS.
  // Rester sur l'inventaire obligerait à aller la vérifier de mémoire, ailleurs.
  location.hash = `#/sparks/${encodeURIComponent(v.spark)}/routes`;
}

/**
 * Retire les entrées désignées, UNE PAR UNE (§38.8.3).
 *
 * Chaque retrait est une requête, et chacune est revérifiée par le serveur. Un
 * refus au milieu de la liste n'annule pas ce qui est déjà parti — on ne peut
 * pas défaire une suppression DNS — donc l'écran rend le sort de chaque ligne,
 * jamais un verdict global (même règle qu'au §38.6.3).
 */
async function retirerEntreesDns() {
  const vue = etat.forgeDns;
  vue.busy = true; vue.refus = null;
  peindre();
  const refus = [];
  const retires = [];
  for (const entree of choisies(vue)) {
    try {
      const reponse = await fetch('/api/dns/record', {
        method: 'DELETE', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ zone: entree.zone, name: entree.name, type: entree.type }),
      });
      const corps = await reponse.json();
      if (reponse.ok) retires.push(corps);
      else refus.push({ fqdn: entree.fqdn, message: corps.message ?? 'Retrait refusé.' });
    } catch (erreur) {
      refus.push({ fqdn: entree.fqdn, message: erreur.message });
    }
  }
  vue.busy = false;
  // RIEN n'est parti : c'est un refus pur. Il reste DANS la modale, près du
  // bouton d'engagement, et la désignation survit (DESIGN_SYSTEM.md §6.22).
  if (!retires.length) {
    vue.refus = refus.map((r) => `${r.fqdn} : ${r.message}`).join(' · ');
    return peindre();
  }
  // Quelque chose EST parti : le geste a eu lieu, et on ne défait pas une
  // suppression DNS. Garder la modale afficherait une liste périmée, où les
  // entrées déjà retirées paraîtraient encore à retirer. On relève donc de
  // nouveau — la liste doit être ce que la zone PORTE — et le compte rendu dit
  // le sort de chaque ligne (§38.6.3).
  vue.confirmation = false;
  await chargerInventaireDns();
  etat.forgeDns.resultat = { retires, refus };
  peindre();
}

/**
 * Lit le dépôt d'images, en direct (SPK-92, docs/DAT.md §33.6).
 *
 * La lecture n'est PAS conservée d'une ouverture à l'autre : le dépôt bouge —
 * 272 produits le 2026-08-19, 296 le 2026-09-07 —, et une liste gardée se
 * donnerait pour fraîche alors qu'elle aurait vieilli.
 */
async function lireLeDepot() {
  const depot = etat.depot;
  depot.status = 'loading';
  depot.error = null;
  peindre();
  try {
    depot.listing = await api('/v1/images/depot');
    depot.status = 'ready';
  } catch (erreur) {
    // §33.6 : un dépôt injoignable ne bloque pas l'ajout. L'écran le NOMME, et
    // la saisie libre reste offerte par l'autre commande de la section.
    depot.error = erreur;
    depot.status = 'error';
  }
  peindre();
}

/** Le retrait d'une entrée, confirmé DANS le flux du tableau (§6.22, §33.7). */
function brancherRetraitImage() {
  const ui = etat.catalogue.ui;
  for (const bouton of racine.querySelectorAll('[data-retire]')) {
    bouton.addEventListener('click', () => {
      ui.retrait = bouton.dataset.retire;
      ui.retraitRefus = null;
      peindre();
      // §14.3 : le déclencheur disparaît sous la confirmation qui s'ouvre. Le
      // focus va donc DANS la confirmation, jamais laissé au hasard.
      racine.querySelector('[data-confirme-retrait]')?.focus();
    });
  }
  // SPK-174 · DAT §69 : désigner l'image proposée par défaut. Le serveur décide (une entrée
  // vérifiée seulement) ; l'écran montre l'état RELU, et le refus mot pour mot.
  for (const bouton of racine.querySelectorAll('[data-defaut]')) {
    bouton.addEventListener('click', async () => {
      const identifiant = bouton.dataset.defaut;
      ui.defautRefus = null;
      ui.defautInfo = null;
      const { ok, corps } = await appel('PUT', `/v1/images/${encodeURIComponent(identifiant)}/default`);
      if (!ok) {
        ui.defautRefus = corps?.detail?.message ?? corps?.message ?? 'Le serveur a refusé cette désignation.';
        return peindre();
      }
      await chargerCatalogue();
      ui.defautInfo = corps?.changed
        ? `« ${corps.image?.reference} » est désormais l’image proposée par défaut à la création.`
        : `« ${corps.image?.reference} » était déjà l’image proposée par défaut.`;
      peindre();
      racine.querySelector('[data-defaut-info]')?.focus();
    });
  }
  racine.querySelector('[data-annule-retrait]')?.addEventListener('click', () => {
    const identifiant = ui.retrait;
    ui.retrait = null;
    ui.retraitRefus = null;
    peindre();
    racine.querySelector(`[data-retire="${identifiant}"]`)?.focus();
  });
  racine.querySelector('[data-confirme-retrait]')?.addEventListener('click', async () => {
    const identifiant = ui.retrait;
    const reponse = await relais(
      `/api/v1/images/${encodeURIComponent(identifiant)}?server=${encodeURIComponent(etat.server)}`,
      { method: 'DELETE', headers: { 'content-type': 'application/json' } },
    ).catch((e) => ({ ok: false, json: async () => ({ detail: { message: e.message } }) }));
    if (!reponse.ok) {
      // Le refus NOMME les Sparks concernés (§33.7). Il reste sous la ligne : le
      // faire disparaître avec la confirmation cacherait la raison.
      const rendu = await reponse.json().catch(() => ({}));
      ui.retraitRefus = rendu?.detail?.message ?? 'Le serveur a refusé ce retrait.';
      return peindre();
    }
    ui.retrait = null;
    ui.retraitRefus = null;
    await chargerCatalogue();
  });
}

/** La modale « Ajouter depuis le dépôt » : cocher, puis poser le lot. */
function brancherModaleDepot() {
  const depot = etat.depot;
  const formulaire = racine.querySelector('[data-modale="depot"]');
  if (!formulaire) return;

  const filtre = formulaire.querySelector('#depot-filtre');
  filtre?.addEventListener('input', () => {
    depot.filtre = filtre.value;
    // La liste change : il faut repeindre. Le focus revient au champ par son
    // identifiant (§14.3), c'est pourquoi ce champ EN A un.
    peindre();
  });

  const engagement = formulaire.querySelector('[data-engage="depot"]');
  for (const case_ of formulaire.querySelectorAll('[data-coche]')) {
    case_.addEventListener('change', () => {
      const reference = case_.dataset.coche;
      depot.cochees = case_.checked
        ? [...depot.cochees, reference]
        : depot.cochees.filter((r) => r !== reference);
      // On NE repeint PAS : la repeinture rendrait le focus au premier contrôle
      // de la modale — le champ de recherche —, et cocher trois cases au clavier
      // deviendrait impossible (§14.3). Seul l'engagement change, on le met donc
      // à jour sur place.
      if (!engagement) return;
      const compte = depot.cochees.length;
      engagement.disabled = compte === 0;
      engagement.textContent = libelleEngagement(compte);
      const indication = formulaire.querySelector('#depot-indication');
      if (indication) indication.textContent = libelleIndication(compte);
    });
  }

  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    if (!depot.cochees.length) return;
    depot.busy = true; depot.refusal = null;
    peindre();
    const reponse = await relais(`/api/v1/images?server=${encodeURIComponent(etat.server)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ references: depot.cochees }),
    }).catch((e) => ({ ok: false, json: async () => ({ detail: { message: e.message } }) }));
    depot.busy = false;
    if (!reponse.ok) {
      // Le refus s'affiche DANS la modale, et rien n'est décoché (§6.27).
      const rendu = await reponse.json().catch(() => ({}));
      depot.refusal = rendu?.detail?.message ?? 'Le serveur a refusé cet ajout.';
      return peindre();
    }
    depot.open = false;
    depot.cochees = [];
    await chargerCatalogue();
  });
}

/** La modale « Saisir une référence » : le repli du §33.6. */
function brancherModaleImage() {
  const ui = etat.catalogue.ui;
  const formulaire = racine.querySelector('[data-modale="image"]');
  if (!formulaire) return;
  for (const controle of formulaire.querySelectorAll('input')) {
    controle.addEventListener('input', () => { ui.values[controle.name] = controle.value; });
  }
  formulaire.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    ui.busy = true; ui.refusal = null;
    peindre();
    const reponse = await relais(`/api/v1/images?server=${encodeURIComponent(etat.server)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reference: ui.values.reference, label: ui.values.label }),
    }).catch((e) => ({ ok: false, json: async () => ({ detail: { message: e.message } }) }));
    ui.busy = false;
    if (!reponse.ok) {
      // Le refus vient du serveur, et la saisie reste intacte.
      const rendu = await reponse.json().catch(() => ({}));
      ui.refusal = rendu?.detail?.message ?? 'Le serveur a refusé cet ajout.';
      return peindre();
    }
    ui.open = false;
    ui.values = { ...CATALOGUE_VIDE.values };
    await chargerCatalogue();
  });
}

function brancherCatalogue() {
  const ui = etat.catalogue.ui;
  const depot = etat.depot;

  racine.querySelector('[data-ouvre="image"]')?.addEventListener('click', () => {
    ui.open = true; ui.refusal = null;
    // §6.27 : une seule modale à la fois. L'exclusivité se tient dans l'état,
    // le rendu ne fait que la refléter.
    depot.open = false;
    peindre();
    // Le focus entrant, `Échap` et la restitution du focus sont tenus par
    // `brancherModale` (§6.27) : un seul endroit pour un seul contrat.
  });

  racine.querySelector('[data-ouvre="depot"]')?.addEventListener('click', () => {
    ui.open = false; ui.refusal = null;
    Object.assign(depot, { ...DEPOT_VIDE, open: true, status: 'loading', cochees: [] });
    lireLeDepot();
  });

  brancherRetraitImage();
  brancherModaleDepot();
  brancherModaleImage();
}

/**
 * Le manuel (SPK-56 · DESIGN_SYSTEM.md §1.5 bis).
 *
 * Les écrans renvoient au manuel plutôt que de porter le raisonnement. Le
 * chapitre est désigné par son NUMÉRO : le slug du fichier est un détail
 * d'écriture, et un renvoi qui en dépendrait casserait au premier renommage.
 */
async function chargerManuel(chapitre) {
  etat.route = 'manuel';
  manuel.status = manuel.chapters.length ? 'ready' : 'loading';
  manuel.current = chapitre || manuel.current;
  peindre();
  try {
    if (!manuel.chapters.length) {
      const liste = await (await fetch('/api/manuel')).json();
      manuel.chapters = liste.chapters ?? [];
    }
    const vise = manuel.current || manuel.chapters[0]?.id;
    if (vise) {
      const reponse = await fetch(`/api/manuel/chapitre?id=${encodeURIComponent(vise)}`);
      const rendu = await reponse.json();
      if (!reponse.ok) throw new Error(rendu?.message ?? 'Chapitre introuvable.');
      manuel.markdown = rendu.markdown;
      manuel.current = rendu.id;
    }
    manuel.status = 'ready';
  } catch (erreur) {
    manuel.status = 'error';
    manuel.error = erreur;
  }
  peindre();
}

/* ----------------------------------------------- supervision continue (SPK-93) */

/**
 * Le rafraichissement des courbes suit la CADENCE de l'historien.
 *
 * @spec docs/BACKLOG.md#SPK-93 · docs/DAT.md §52.11 (« demander plus souvent
 *       que la Forge ne releve ne produit aucun point nouveau, seulement du
 *       trafic »), §52.2 (cadence nulle : rien a attendre)
 */
let minuterieSupervision = null;

function arreterSupervision() {
  clearTimeout(minuterieSupervision);
  minuterieSupervision = null;
}

function programmerSupervision(donnees, relire) {
  arreterSupervision();
  // Historien desactive : il n'y a rien a attendre, et repoller ferait battre
  // la console contre une Forge qui ne relevera jamais (§52.2).
  if (!donnees || donnees.enabled === false) return;
  const cadence = Math.max(5, Number(donnees.interval_seconds) || 15);
  minuterieSupervision = setTimeout(relire, cadence * 1000);
}

/**
 * Ecran « Forge -> Supervision » (§52.11).
 *
 * Le rafraichissement est SILENCIEUX : repasser par l'etat de chargement toutes
 * les quinze secondes ferait clignoter quatre graphiques et perdre le curseur
 * que l'exploitant vient de poser (DESIGN_SYSTEM.md §14.3).
 */
async function chargerSupervisionForge(fenetre, { silencieux = false } = {}) {
  etat.route = 'supervision';
  const ui = etat.supervision;
  if (fenetre && fenetre !== ui.fenetre) {
    ui.fenetre = fenetre;
    ui.curseur = null;
    // MESURE en E2E le 2026-09-07 : garder la reponse precedente sous le
    // nouveau libelle affichait « 24 h » selectionne AU-DESSUS de « 1h — un
    // point toutes les 15 s ». Changer de periode est une nouvelle question ;
    // la reponse d'avant n'y repond pas.
    ui.donnees = null;
  }
  if (!silencieux) { ui.status = ui.donnees ? 'pret' : 'loading'; ui.error = null; peindre(); }
  try {
    ui.donnees = await api(`/v1/forge/metrics?window=${encodeURIComponent(ui.fenetre)}`);
    ui.status = 'pret';
    ui.error = null;
  } catch (erreur) {
    ui.status = 'erreur';
    ui.error = erreur.message;
    // §22.3 : une panne se signale, elle ne se masque pas — `api` a déjà adopté
    // ce que ce refus dit du tunnel, et repeint l'en-tête.
  }
  peindre();
  if (etat.route === 'supervision') {
    programmerSupervision(ui.donnees,
      () => chargerSupervisionForge(null, { silencieux: true }));
  }
}

/** Facette « Mesures » d'un Spark (§52.11). */
async function chargerMesuresSpark(nom, { silencieux = false } = {}) {
  const ui = etat.mesures;
  if (!silencieux) { ui.status = ui.donnees ? 'pret' : 'loading'; ui.error = null; peindre(); }
  try {
    ui.donnees = await api(
      `/v1/sparks/${encodeURIComponent(nom)}/metrics?window=${encodeURIComponent(ui.fenetre)}`);
    ui.status = 'pret';
    ui.error = null;
  } catch (erreur) {
    ui.status = 'erreur';
    ui.error = erreur.message;
    // §22.3 : une panne se signale, elle ne se masque pas — `api` a déjà adopté
    // ce que ce refus dit du tunnel, et repeint l'en-tête.
  }
  peindre();
  if (etat.route === 'detail' && etat.facette === 'mesures' && etat.spark?.name === nom) {
    programmerSupervision(ui.donnees,
      () => chargerMesuresSpark(nom, { silencieux: true }));
  }
}

/**
 * Le curseur de lecture, partage par les quatre courbes (SPK-DS-20).
 *
 * Il est PARTAGE a dessein : on compare quatre grandeurs au meme instant, et
 * quatre curseurs independants obligeraient a les aligner a la main.
 */
function brancherGraphiques() {
  const cadres = racine.querySelectorAll('.graphique__cadre');
  if (!cadres.length) return;
  const ui = etat.route === 'supervision' ? etat.supervision : etat.mesures;

  const poser = (index, total) => {
    const borne = Math.max(0, Math.min(total - 1, index));
    if (ui.curseur === borne) return;
    ui.curseur = borne;
    peindre();
  };

  for (const cadre of cadres) {
    const total = Number(cadre.dataset.points) || 0;
    if (!total) continue;

    cadre.addEventListener('pointermove', (evenement) => {
      const boite = cadre.getBoundingClientRect();
      if (!boite.width) return;
      const part = (evenement.clientX - boite.left) / boite.width;
      poser(Math.round(part * (total - 1)), total);
    });

    // §9.1 : la lecture se fait AUSSI au clavier. Une info-bulle flottante
    // qu'on ne peut viser qu'a la souris rendrait la courbe illisible sans elle.
    cadre.addEventListener('keydown', (evenement) => {
      const depart = Number.isInteger(ui.curseur) ? ui.curseur : total - 1;
      if (evenement.key === 'ArrowRight') { evenement.preventDefault(); poser(depart + 1, total); }
      else if (evenement.key === 'ArrowLeft') { evenement.preventDefault(); poser(depart - 1, total); }
      else if (evenement.key === 'Home') { evenement.preventDefault(); poser(0, total); }
      else if (evenement.key === 'End') { evenement.preventDefault(); poser(total - 1, total); }
      else if (evenement.key === 'Escape' && ui.curseur !== null) {
        evenement.preventDefault(); ui.curseur = null; peindre();
      }
    });
  }
}

function router() {
  arreterSupervision();
  clearTimeout(minuterieMaj);
  clearTimeout(minuterieSecurite);   // SPK-199 : le suivi d'une analyse ne survit pas à l'onglet
  arreterSuiviTravaux();      // SPK-165 : le suivi des travaux ne survit pas à l'onglet qui le montre
  // SPK-164 : le message de sortie d'une destruction ne vit que sur la liste où l'on atterrit ; naviguer ailleurs le ferme.
  if (etat.sortie && location.hash !== '#/sparks') etat.sortie = null;
  const chapitre = location.hash.match(/^#\/manuel(?:\/([A-Za-z0-9-]+))?/);
  if (chapitre) return chargerManuel(chapitre[1] ?? null);
  if (location.hash === '#/serveurs') return chargerServeurs();
  if (location.hash === '#/forge/dns') return chargerInventaireDns();
  if (location.hash === '#/forge/alertes') return chargerAlertes();
  if (location.hash === '#/forge/sauvegarde') return chargerSauvegarde();
  if (location.hash === '#/forge/mises-a-jour') return chargerSysteme();
  if (location.hash === '#/forge/securite') return chargerSecurite();
  if (location.hash === '#/forge/sortie') return chargerSortieForge();
  if (location.hash === '#/forge/sla') return chargerSurveillance('sla');
  if (location.hash === '#/forge/sante') return chargerSurveillance('sante');
  if (location.hash === '#/forge/propositions') return chargerPropositionsForge();
  if (location.hash === '#/forge/journal') return chargerJournal();
  if (location.hash === '#/forge/environnement') return chargerCatalogueEnv();
  if (location.hash === '#/forge/images') return chargerCatalogue();
  // SPK-93 · §52.11 : la fenetre observee voyage dans l'adresse, pour qu'un
  // rechargement rende la meme periode — c'est une destination, pas un reglage
  // volatil (DESIGN_SYSTEM.md §5.4).
  const superviser = location.hash.match(/^#\/forge\/supervision(?:\?fenetre=([a-z0-9]+))?$/);
  if (superviser) {
    arreterSupervision();
    return chargerSupervisionForge(superviser[1] ?? etat.supervision.fenetre);
  }
  if (location.hash === '#/forge') return chargerHote();
  if (location.hash === '#/creer') return chargerCreation();
  // SPK-116 · §61.4 : AVANT la fenêtre d'un Spark — `~` n'entre dans aucun nom
  // de Spark, mais le motif de la fenêtre accepterait « ~projets » comme nom.
  if (location.hash === ADRESSE_GESTION) return chargerProjets();
  const projet = location.hash.match(/^#\/sparks\/~projet\/([^/?]+)$/);
  if (projet) {
    etat.route = 'liste';
    etat.spark = null;
    return charger({ projet: decodeURIComponent(projet[1]) });
  }
  // Chaque facette d'un Spark est une véritable destination : on doit pouvoir
  // recharger la page sur « Instantanés » (DESIGN_SYSTEM.md §5.4, §6.27).
  // SPK-43 · SPK-DS-04 : chaque facette est une DESTINATION, avec sa propre
  // adresse. En omettre une ici la rend inatteignable au rechargement, et son
  // onglet mène alors à « Infos » — mesuré une fois sur le terminal, et une
  // seconde fois sur les notes, parce que cette liste était RECOPIÉE.
  //
  // Elle est désormais DÉRIVÉE de la table des facettes : une facette ajoutée
  // là-bas est routable ici sans qu'on ait à y penser. Deux listes du même
  // ensemble finissent toujours par diverger, et celle-ci l'a fait deux fois.
  const detail = location.hash.match(new RegExp(
    '^#/sparks/([^/?]+)(?:/('
    + FACETTES_SPARK.map(([suffixe]) => suffixe).filter(Boolean).join('|')
    + '))?(?:\\?fenetre=([a-z0-9]+))?$'));
  if (detail) {
    if (detail[3] && detail[3] !== etat.mesures.fenetre) {
      etat.mesures.fenetre = detail[3];
      etat.mesures.curseur = null;
      // Meme raison qu'a la Forge : la serie d'avant ne repond pas a la
      // periode qu'on vient de demander.
      etat.mesures.donnees = null;
    }
    return chargerDetail(decodeURIComponent(detail[1]), detail[2] ?? '');
  }
  etat.route = 'liste';
  etat.spark = null;
  return charger();
}

window.addEventListener('hashchange', router);

async function charger({ projet = null } = {}) {
  etat.route = 'liste';
  etat.projetCourant = projet;
  etat.status = 'loading';
  etat.error = null;
  peindre();
  try {
    // SPK-116 · §61.3 : chaque Spark porte ses projets ; la rangée d'onglets
    // vient de la liste des projets. Une liste illisible n'empêche pas de
    // montrer les Sparks : la rangée se réduit alors à Tous et Projets.
    const [{ sparks }, projets, forge] = await Promise.all([
      api('/v1/sparks'),
      api('/v1/projects').then((r) => r.projects).catch(() => null),
      // SPK-173 · §68.3 : la capacité de la Forge pour la ligne « Total ». Une
      // lecture en échec ne retient pas la liste : la ligne nomme l'absence.
      api('/v1/forge').catch(() => null),
    ]);
    etat.sparks = sparks;
    etat.projets = projets;
    etat.forgeListe = forge;
    etat.usage = {};
    // L'usage est demandé Spark par Spark : une mesure manquante n'empêche pas
    // d'afficher les autres.
    await Promise.all(sparks.map(async (s) => {
      try { etat.usage[s.name] = await api(`/v1/sparks/${encodeURIComponent(s.name)}/usage`); }
      catch { /* la vue nommera l'absence plutôt que d'inventer une valeur */ }
    }));
    etat.status = 'ready';
  } catch (erreur) {
    etat.status = 'error';
    etat.error = erreur;
    // Seule une erreur qui PARLE du tunnel remplace ce qu'on en savait (§22.3),
    // et c'est `api` qui l'adopte, pour tous ses appelants.
  }
  peindre();
}

/**
 * En-tête de contexte : le serveur courant, son tunnel, et de quoi en changer.
 *
 * @spec docs/BACKLOG.md#SPK-41 · docs/DAT.md §22.4.5 (le serveur courant est un
 *       choix), §22.4.6 (la reconnexion est un geste) ·
 *       docs/DESIGN_SYSTEM_APP.md §1 (le serveur est le CONTEXTE de toutes les
 *       destinations, pas une destination)
 */
function peindreContexte() {
  // Le vocabulaire vit dans `tokens.js`, à un seul endroit. SPK-68 y distingue
  // aussi un transport SSH établi d'un plan de contrôle sans réponse.
  const { label, token, reconnect } = tunnelContextOf(etat.tunnel);
  const connexion = etat.tunnel?.state === 'connecting';

  // Un SÉLECTEUR dès qu'il y a le choix. Un select à une seule option serait un
  // contrôle mort : avec un seul serveur, son nom suffit.
  const choix = etat.servers.length > 1
    ? `<label class="sr-only" for="selecteur-serveur">Serveur</label>
       <select class="controle controle--compact" id="selecteur-serveur">${
         etat.servers.map((s) =>
           `<option value="${echapperTexte(s.name)}"${
             s.name === etat.server ? ' selected' : ''}>${echapperTexte(s.name)}</option>`).join('')}
       </select>`
    : `<span class="technique">${echapperTexte(etat.server)}</span>`;

  // §22.4.6 : un tunnel rompu porte SA commande. La seule issue était de
  // recharger la console, ce qui n'est pas un remède mais une superstition.
  const reconnexion = reconnect
    ? `<button type="button" class="bouton bouton--compact" data-action="reconnecter">Reconnecter</button>`
    : '';

  racine.querySelector('.entete__contexte').innerHTML =
    choix +
    `<span class="badge badge--${token}"${connexion ? ' aria-live="polite"' : ''}>` +
    `<span class="badge__point" aria-hidden="true"></span>${label}</span>` +
    reconnexion;

  racine.querySelector('#selecteur-serveur')?.addEventListener('change', (evenement) => {
    changerDeServeur(evenement.target.value);
  });
  racine.querySelector('[data-action="reconnecter"]')
    ?.addEventListener('click', async () => {
      // Le tunnel rouvert, l'ÉCRAN se relit. VU À L'ÉCRAN le 2026-09-16 : le
      // badge repassait au vert au-dessus du refus rouge de la tentative
      // précédente, laissé tel quel. Un exploitant lit alors que la
      // reconnexion n'a rien changé — c'est le refus périmé qu'il voit, pas
      // l'état courant, et le §22.3 interdit de présenter l'un pour l'autre.
      const vu = await ouvrirTunnel(etat.server);
      if (vu?.state === 'ready') await router();
    });
}

/**
 * L'avertissement de signature, dans la barre latérale.
 *
 * @spec docs/BACKLOG.md#SPK-40 · docs/DAT.md §36.10.9 (il se dit dans la
 *       coquille, en accent, et s'efface de lui-même), §36.10.1 (le geste a eu
 *       lieu) · docs/DESIGN_SYSTEM.md §25.1 (le rouge est réservé au refus du
 *       serveur), §9.7 (`role="status"`), §9.8 (la couleur n'est jamais seule)
 *
 * **En accent, jamais en rouge** : la Forge a accepté le geste, il n'y a aucun
 * refus. Ce qui est en jeu est la TRACE, pas l'action — et le titre le dit en
 * toutes lettres, pour que la couleur ne porte pas seule l'information.
 */
function peindreSignature() {
  const zone = racine.querySelector('.entete__signature');
  if (!zone) return;
  zone.innerHTML = etat.signature
    ? `<div class="avertissement avertissement--laterale" role="status">
         <p><strong>Geste non signé</strong></p>
         <p>${echapperTexte(etat.signature)}</p>
         <p><a href="#/manuel/M12">Manuel M12 — Qui a fait quoi</a></p>
       </div>`
    : '';
}

/** Avertissement durable de code local périmé (SPK-65, SPK-DS-11). */
function peindreBuildConsole() {
  const zone = racine.querySelector('.entete__console');
  if (!zone) return;
  zone.innerHTML = renderBuildConsole(etat.consoleBuild, etat.relance);
}

/**
 * Relit le verdict de build de CE processus, et repeint l'avertissement.
 *
 * @spec docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.4 (relu quand l'onglet
 *       redevient visible) · docs/DESIGN_SYSTEM_APP.md SPK-DS-10 (il s'efface
 *       de lui-même quand sa cause disparaît)
 *
 * Seulement au repos : relire pendant une confirmation repeindrait le bloc
 * sous les doigts de l'exploitant et lui arracherait le focus (§14.3).
 */
function relireBuildConsole() {
  if (etat.relance.phase !== 'repos') return Promise.resolve();
  return fetch('/api/console/build').then((r) => r.json()).then((corps) => {
    if (etat.relance.phase !== 'repos') return;
    etat.consoleBuild = corps;
    peindreBuildConsole();
  }).catch(() => { /* comparaison indisponible : aucun faux avertissement */ });
}

/**
 * Le geste « Redémarrer la console » (SPK-117).
 *
 * @spec docs/BACKLOG.md#SPK-117 · docs/DAT.md §62.2, §62.4 ·
 *       docs/DESIGN_SYSTEM.md §6.22 (le focus entre dans la confirmation, et
 *       revient au déclencheur), §1.3 (l'avertissement ne tombe que sur la
 *       réponse du NOUVEAU processus)
 *
 * Les sessions nommées sont celles relues AU MOMENT d'ouvrir la confirmation, et
 * ce sont exactement elles que la requête annonce : l'hôte refuse si une autre
 * est née entre-temps, plutôt que de la fermer sans l'avoir dite.
 */
async function ouvrirRelance() {
  await releverSessions();
  etat.relance = { ...RELANCE_VIDE, phase: 'confirmation',
                   sessions: sessionsOuvertes(etat.sessions.items) };
  peindreBuildConsole();
  racine.querySelector('[data-relance="engager"]')?.focus();
}

function annulerRelance(refus = null) {
  etat.relance = { ...RELANCE_VIDE, refus };
  peindreBuildConsole();
  racine.querySelector('[data-relance="ouvrir"]')?.focus();
}

async function engagerRelance() {
  const annoncees = etat.relance.sessions;
  const ancienne = etat.consoleBuild?.instance ?? null;
  etat.relance = { ...etat.relance, phase: 'envoi' };
  peindreBuildConsole();
  let reponse;
  let corps;
  try {
    reponse = await fetch('/api/console/relance', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessions: annoncees.map((s) => s.id) }),
    });
    corps = await reponse.json();
  } catch (erreur) {
    return annulerRelance({ message: `La console n’a pas répondu : ${erreur.message}` });
  }
  if (reponse.status !== 202) {
    return annulerRelance({ message: corps?.message ?? `HTTP ${reponse.status}`,
                            output: corps?.output ?? null });
  }
  etat.relance = { ...RELANCE_VIDE, phase: 'attente' };
  peindreBuildConsole();
  attendreNouvelleInstance(corps.instance ?? ancienne);
}

/** Interroge l'hôte jusqu'à ce qu'une AUTRE instance réponde, puis recharge. */
async function attendreNouvelleInstance(ancienne) {
  const limite = Date.now() + ATTENTE_MAX_MS;
  while (Date.now() < limite) {
    await new Promise((ok) => setTimeout(ok, 500));
    try {
      const corps = await (await fetch('/api/console/build', { cache: 'no-store' })).json();
      if (corps?.instance && corps.instance !== ancienne) {
        location.reload();
        return;
      }
    } catch { /* l'ancienne est partie, la nouvelle n'écoute pas encore */ }
  }
  etat.relance = { ...RELANCE_VIDE, phase: 'muette' };
  peindreBuildConsole();
}

document.addEventListener('click', (evenement) => {
  const bouton = evenement.target.closest?.('[data-relance]');
  if (!bouton || bouton.disabled) return;
  const geste = bouton.dataset.relance;
  if (geste === 'ouvrir') ouvrirRelance();
  if (geste === 'annuler') annulerRelance();
  if (geste === 'engager') engagerRelance();
});

// §6.22 : `Échap` referme la confirmation, qui ne s'est encore engagée à rien.
document.addEventListener('keydown', (evenement) => {
  if (evenement.key !== 'Escape' || etat.relance.phase !== 'confirmation') return;
  if (!evenement.target.closest?.('[data-relance="bloc"]')) return;
  annulerRelance();
});

// §62.4 : on commite depuis l'éditeur, on revient au navigateur — et
// l'avertissement est là, sans recharger.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') relireBuildConsole();
});

/**
 * Le bandeau d'épreuve, dans la barre latérale (SPK-100).
 *
 * @spec docs/BACKLOG.md#SPK-100 · docs/DAT.md §53.3 (l'interrupteur se voit à
 *       l'écran), §53.1 (les quatre cases d'un réglage) ·
 *       docs/DESIGN_SYSTEM.md §25.1 (le rouge est réservé au refus du serveur),
 *       §9.7 (`role="status"`), §9.8 (la couleur n'est jamais seule)
 *
 * **En accent, jamais en rouge** : rien n'est refusé et rien n'est en panne —
 * cette console marche, elle ne parle simplement pas aux vraies commandes. Le
 * titre porte l'information, la couleur ne fait que la souligner.
 *
 * Il NOMME les commandes remplacées. « Mode épreuve » seul ferait deviner
 * lesquelles, et c'est précisément ce que l'unité corrige.
 */
function peindreEpreuve() {
  const zone = racine.querySelector('.entete__epreuve');
  if (!zone) return;
  const vu = etat.epreuve;
  zone.innerHTML = vu?.active
    ? `<div class="avertissement avertissement--laterale" role="status">
         <p><strong>Pile d’épreuve : commandes remplacées</strong></p>
         <ul>${vu.doublons.map((d) => `<li>${echapperTexte(
             d.remplace.replace(/`/g, ''))}</li>`).join('')}</ul>
         <p>Cette console ne parle pas aux vraies commandes.</p>
       </div>`
    : '';
}

const echapperTexte = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Ouvre — ou rouvre — le tunnel d'un serveur, en MONTRANT la tentative.
 *
 * Une reconnexion silencieuse laisserait croire que rien ne se passe : l'état
 * passe par `connecting` et l'en-tête le rend (§22.4.6).
 */
async function ouvrirTunnel(nom) {
  etat.tunnel = { ...(etat.tunnel ?? {}), name: nom, state: 'connecting' };
  peindreContexte();
  try {
    const reponse = await fetch('/api/tunnels', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: nom }),
    });
    // On retient l'état RÉEL, y compris « broken » : la vue doit voir la panne,
    // pas une liste vide qui ferait croire à zéro Spark (§22.3).
    etat.tunnel = await reponse.json();
  } catch (erreur) {
    etat.tunnel = { name: nom, state: 'broken', lastError: erreur.message };
  }
  peindreContexte();
  return etat.tunnel;
}

/** Bascule de serveur courant. Le choix est RETENU côté console (§22.4.5). */
async function changerDeServeur(nom) {
  if (!nom || nom === etat.server) return;
  clearTimeout(minuterieInstallation);
  minuterieInstallation = null;
  etat.server = nom;
  etat.forge.updateUi = { ...UPDATE_VIDE };
  etat.forge.installer = { ...INSTALLER_VIDE,
    values: { ...INSTALLER_VIDE.values } };
  etat.tunnel = { name: nom, state: 'connecting' };
  peindreContexte();
  await fetch('/api/servers/current', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: nom }),
  }).catch(() => null);
  await ouvrirTunnel(nom);
  // SPK-180 · §22.4.5 : une adresse qui nomme un Spark ou un projet de l'ANCIENNE
  // Forge mène à la liste ; changer le hash relance le routeur de lui-même.
  const adresse = adresseApresChangementDeServeur(location.hash);
  if (adresse !== location.hash) {
    location.hash = adresse;
    return undefined;
  }
  // Tout ce qui était affiché appartenait à l'AUTRE serveur : on relit plutôt
  // que de laisser des données d'un serveur sous le nom d'un autre.
  return router();
}

async function demarrer() {
  // Le message appartient à la coquille : il est chargé indépendamment des
  // serveurs et reste en place quand l'on navigue (SPK-DS-10/11).
  relireBuildConsole();
  // SPK-100 · §53.3 : même place et même durée de vie que le message ci-dessus.
  // Il appartient à la coquille : ce qui est remplacé l'est pour TOUS les
  // écrans, et un bandeau posé dans l'un d'eux disparaîtrait en naviguant.
  fetch('/api/console/epreuve').then((r) => r.json()).then((corps) => {
    etat.epreuve = corps;
    peindreEpreuve();
  }).catch(() => { /* une console sans cette route n'invente aucun bandeau */ });
  const { servers, tunnels, current } = await (await fetch('/api/servers')).json();
  etat.servers = servers;
  const entete = racine.querySelector('.entete__contexte');
  if (servers.length === 0) {
    entete.innerHTML = '<span class="badge badge--neutral">Aucun serveur enregistré</span>';
    // SPK-41 : on MÈNE au catalogue, on ne se contente pas de le dire. C'est le
    // seul écran d'où l'on peut déclarer un serveur ; y laisser une erreur
    // globale rendait la console inutilisable sans éditeur de texte — exactement
    // le défaut que l'unité nommait. Mesuré : `#/serveurs` était inatteignable.
    location.hash = '#/serveurs';
    return chargerServeurs();
  }
  // §22.4.5 : le serveur courant est PERSISTÉ. Prendre `servers[0]` rendait le
  // choix implicite et dépendant de l'ordre d'écriture — ajouter un serveur
  // changeait celui qu'on regardait.
  etat.server = servers.some((s) => s.name === current) ? current : servers[0].name;
  etat.tunnel = tunnels.find((t) => t.name === etat.server) ?? null;

  // docs/DAT.md §22.6 : la console OUVRE le tunnel du serveur courant. Se
  // contenter de lire son état laissait une console fraîche sur « Tunnel
  // fermé », sans aucun moyen d'y remédier depuis l'interface.
  if (etat.tunnel?.state !== 'ready') await ouvrirTunnel(etat.server);

  peindreContexte();
  // SPK-75 · §37.4.8 : les sessions vivantes sont relues AVANT la première
  // route. Après un rechargement, `chargerDetail` doit déjà savoir que ce Spark
  // porte un shell — sinon la reprise n'a rien à reprendre et une seconde
  // session naît à côté de la première, qu'on ne retrouverait jamais.
  await releverSessions();
  await router();
  programmerReleveSessions();
}

demarrer();
