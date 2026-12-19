/**
 * Écran « détail d'un Spark ».
 *
 * @spec docs/BACKLOG.md#SPK-19, #SPK-21, #SPK-33, #SPK-64, #SPK-85 ·
 *       docs/DESIGN_SYSTEM.md §5.4 (degré 3 : la fenêtre d'un objet), §6.27
 *       (fenêtre, sections, facettes en onglets) · docs/DAT.md §34.1 ·
 *       docs/DAT.md §24 (le runtime publie ce qui est possible), §24.2,
 *       §43.6 révisé (la sélection du catalogue Forge par Spark)
 *       (confirmations), §24.3 (l'identité d'abord), §26 (les trois panneaux
 *       d'administration, portés par `spark-admin.js`) ·
 *       docs/DESIGN_SYSTEM.md §6.3, §6.4, §6.6, §6.22, §6.23, §14.9 ·
 *       docs/DAT.md §44.9.5 (le dossier de déploiement est une SECTION) ·
 *       docs/BACKLOG.md#SPK-195 · docs/DAT.md §78.9 (la facette « Sortie ») ·
 *       docs/DESIGN_SYSTEM_APP.md
 * @spec docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-42 (les commandes SSH dans la section
 *       Accès) — pour `renderAcces`.
 * @spec docs/BACKLOG.md#SPK-211 (tranche D) · docs/DAT.md §43.7 bis.4 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-65 — pour la carte « Conteneurs à recréer » de la
 *       facette Environnement et l'inventaire passé à ses cases.
 * @spec docs/BACKLOG.md#SPK-152 · docs/DAT.md §7.2 quater, §49.8 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-41 (le mode partagé plafonné : deux
 *       champs, et un plafond qui attend le démarrage) — pour `ligneCpu`,
 *       `renderPlafondEnAttente` et les réglages du mode dans la modale.
 * @spec docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7, §42.7 (le sort « repris »
 *       de la remise d'identité) — pour `SORTS_AMORCAGE`.
 *
 * Les commandes affichées viennent de `allowed_commands`, publié par le runtime.
 * Cet écran ne connaît pas la machine à états et ne doit pas la connaître.
 */

import { stateOf, formatBytes, formatBps, formatCpu, MEASURE, traduireMessage } from './tokens.js';
import { SAUVEGARDE_INSTANTANES_VIDE, renderSauvegardeAvantSuppression } from './instantane-sauvegarde.js';
import { renderRoutesPanel, renderKeysPanel, renderSnapshotsPanel,
         renderPortsPanel, ADMIN_VIDE } from './spark-admin.js';
import { renderTerminal, TERMINAL_VIDE } from './spark-terminal.js';
import { renderDocker, DOCKER_VIDE } from './spark-docker.js';
import { facetteOffertes, renderOngletsSpark } from './forge-images.js';
import { renderProjetsSpark } from './sparks-projets.js';
import { renderModale } from './modale.js';
import { SLA_VIDE, renderSlaSection } from './sla-view.js';
import { SANTE_VIDE, renderSanteFacette } from './sante-view.js';
import { SORTIE_VIDE, renderSortieFacette } from './sortie-view.js';
import { renderSupervisionSpark, SUPERVISION_VIDE } from './supervision.js';
import { ENV_VIDE, renderEnvPanel } from './spark-env.js';
import { IMPORT_VIDE } from './env-import.js';
import { IDENTITE_VIDE, renderIdentityPanel } from './spark-identity.js';
import { DEPOT_CLE_VIDE, renderDepotPanel } from './spark-depot-cle.js';
import { DOSSIER_VIDE, renderDossier } from './spark-dossier.js';
import { renderConnexionSsh } from './spark-acces.js';
import { NOTES_VIDE, renderNotes } from './spark-notes.js';
import { PROPOSITIONS_VIDE, renderPropositions } from './spark-suggestions.js';
import { ENV_DOCKER_VIDE, RECREATION_ENV_VIDE, renderRecreationEnv } from './recreation.js';
// §12.5 : la table des modes CPU vit à UN SEUL endroit. En recopier une
// seconde ici ferait diverger deux libellés pour le même mode.
// `MODES` est DÉJÀ pris dans ce fichier par les modes d'amorçage : on nomme donc
// celui-ci pour ce qu'il est. Deux tables homonymes dans un même module finiraient
// par être confondues.
import { MODES as MODES_CPU, champQuota } from './spark-create.js';
import { formatDate } from './forge-view.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Libellés des commandes. Seule la suppression est destructive (§24.2).
 *
 * `rang` fixe l'ordre d'affichage. Le runtime publie `allowed_commands` trié
 * alphabétiquement — un ordre qui plaçait « Supprimer » en tête, donc l'action
 * la plus dangereuse en premier et la première atteinte au clavier. L'ordre
 * d'affichage suit l'intention, pas l'alphabet.
 */
export const COMMANDES = {
  apply:   { label: 'Appliquer',  variante: 'primaire',   confirme: false, rang: 1 },
  start:   { label: 'Démarrer',   variante: 'primaire',   confirme: false, rang: 1 },
  retry:   { label: 'Reprendre',  variante: 'primaire',   confirme: false, rang: 1 },
  restart: { label: 'Redémarrer', variante: 'secondaire', confirme: false, rang: 2 },
  stop:    { label: 'Arrêter',    variante: 'secondaire', confirme: false, rang: 3 },
  delete:  { label: 'Supprimer',  variante: 'secondaire', confirme: true,  rang: 9 },
};

/** Résultats d'audit, en français. Une valeur technique brute ne doit pas
 *  atteindre l'écran (docs/DESIGN_SYSTEM.md §14.7). */
export const RESULTATS = {
  ok: { label: 'réussi', token: 'success' },
  denied: { label: 'refusé', token: 'accent' },
  error: { label: 'erreur', token: 'danger' },
};

/**
 * Barre de commandes.
 *
 * Une commande absente d'`allowed_commands` n'est **pas** rendue désactivée :
 * elle n'est pas rendue du tout (§24.1). Un état transitoire le dit en toutes
 * lettres plutôt que d'exposer quatre boutons morts.
 */
export function renderCommands(spark, { confirming = null, admin = null,
                                        frappe = '',
                                        // SPK-164 · §67.8 : ce que la destruction perd, lu du service (rien n'est rendu sans destination finalisée).
                                        sauvegarde = SAUVEGARDE_INSTANTANES_VIDE } = {}) {
  const permises = spark?.allowed_commands ?? [];

  // §6.23 : « lorsqu'un objet est protégé, la protection se LÈVE D'ABORD, par un
  // geste distinct et explicite ». Le runtime ne publie alors aucune commande
  // (§24.1) ; sans ce cas, l'écran dirait « aucune commande dans cet état », ce
  // qui désignerait la mauvaise cause.
  if (spark?.protected) {
    return `<p class="note-transitoire" role="status">Ce Spark est <strong>protégé</strong> :
      aucune écriture ne l’atteint tant que la protection est armée. La lever est un
      geste distinct, en bas de cette fenêtre.</p>`;
  }

  if (spark?.transient) {
    return `<p class="note-transitoire" role="status">Une opération est en cours ` +
      `(${echapper(stateOf(spark.state).label)}). Aucune commande n’est acceptée ` +
      `tant qu’elle n’a pas abouti.</p>`;
  }
  if (permises.length === 0) {
    return `<p class="note-transitoire">Aucune commande disponible dans cet état.</p>`;
  }

  const boutons = permises
    .filter((c) => COMMANDES[c])
    .sort((a, b) => COMMANDES[a].rang - COMMANDES[b].rang)
    .map((c) => {
      const { label, variante } = COMMANDES[c];
      const classe = variante === 'primaire' ? 'bouton bouton--primaire' : 'bouton';
      return `<button type="button" class="${classe}" data-commande="${c}">${echapper(label)}</button>`;
    })
    .join('');

  // §6.22 : la confirmation est intégrée au flux, sous le déclencheur — pas de
  // voile, pas de piège de focus, pas d'Échap global à écrire.
  // SPK-63 · §6.23 « Frapper le nom » : la suppression réunit les trois
  // conditions — irréversible, objet confondable avec les autres Sparks, nom
  // court et visible. La comparaison est EXACTE : deux Sparks dont les noms ne
  // diffèrent que par la casse existent, et les confondre rendrait la frappe
  // inutile là où elle sert.
  const nomFrappe = spark?.name ?? '';
  const correspond = frappe === nomFrappe;
  const confirmation = confirming === 'delete'
    ? `<div class="confirmation" role="group" aria-label="Confirmer la suppression">
         <p><strong>Supprimer « ${echapper(nomFrappe)} » ?</strong></p>
         <p class="confirmation__consequence">La cellule, son disque et ses instantanés
         sont détruits. Les données sauvegardées ailleurs ne sont pas concernées.</p>
         ${renderSauvegardeAvantSuppression(sauvegarde)}
         <div class="champ">
           <label for="suppression-nom">Frappez <strong>${echapper(nomFrappe)}</strong>
             pour confirmer</label>
           <input class="controle" id="suppression-nom" type="text"
                  autocomplete="off" spellcheck="false"
                  data-frappe="delete" value="${echapper(frappe)}">
           <p class="champ__aide" id="suppression-aide" role="status">${correspond
             ? 'Le nom correspond.'
             : 'Le nom n’est pas encore celui du Spark : la suppression n’est pas engageable.'}</p>
         </div>
         <p class="confirmation__actions">
           <button type="button" class="bouton bouton--destructif"
                   data-confirme="delete" aria-describedby="suppression-aide"
                   ${correspond ? '' : 'disabled'}>Supprimer définitivement</button>
           <button type="button" class="bouton" data-annule="delete">Annuler</button>
         </p>
       </div>`
    : '';

  return `<div class="commandes">${boutons}</div>${confirmation}`;
}

/**
 * La section « Protection » et son geste (SPK-34).
 *
 * @spec docs/BACKLOG.md#SPK-34 · docs/DAT.md §35.1 (garde-fou, pas contrôle
 *       d'accès), §35.3 (le mot de passe), §35.4 (lever est un état) ·
 *       docs/DESIGN_SYSTEM.md §6.23, §6.27 (la saisie passe par une modale)
 *
 * La section dit toujours son état — armé COMME désarmé. Un Spark désarmé qui ne
 * dirait rien laisserait l'oubli de réarmement invisible, ce que le §35.4
 * interdit explicitement.
 *
 * Elle dit aussi ce que la protection VAUT. Le §35.1 est catégorique : le
 * produit ne la présentera jamais comme une frontière de sécurité, et l'écran
 * est le premier endroit où l'on serait tenté de le laisser croire.
 */
export function renderProtection(spark, admin = null) {
  const arme = Boolean(spark?.protected);
  const ui = admin ?? {};
  const modale = renderModale({
    ouverte: ui.open === 'protection', id: 'protection', titre: 'Protection',
    engagement: arme ? 'Lever la protection' : 'Armer la protection',
    refus: ui.refusal?.panel === 'protection' ? ui.refusal.message : null,
    occupee: ui.busy,
    corps: `
       <div class="champ">
         <label for="protection-mot">Mot de passe</label>
         <input class="controle" id="protection-mot" name="password" type="password"
                autocomplete="off" value="${echapper(ui.values?.password ?? '')}">
         <p class="champ__aide">${arme
           ? 'Le mot de passe posé à l’armement. Il n’y a aucune récupération : '
             + 'un mot de passe perdu se lève sur le serveur.'
           : 'Réarmer accepte un autre mot de passe que le précédent : le produit '
             + 'ne retient pas l’ancien.'}</p>
       </div>`,
  });

  return `
<section class="carte bloc" aria-labelledby="titre-protection">
  <h2 id="titre-protection">Protection</h2>
  <p>${arme
    ? `<strong>Armée</strong> depuis <span class="technique">${
        echapper(formatDate(spark.protected_at))}</span>. Toute écriture visant ce
       Spark est refusée par le serveur — commandes, routes, octroi de clé,
       instantanés.`
    : '<strong>Désarmée.</strong> Ce Spark accepte toutes les écritures.'}</p>
  <p class="note">Un garde-fou, pas un contrôle d’accès.
  <a href="#/manuel/M8">Manuel M8 — Protéger un Spark</a></p>
  <p class="formulaire__actions">
    <button type="button" class="bouton" data-ouvre="protection">${
      arme ? 'Lever la protection' : 'Armer la protection'}</button>
  </p>
  ${modale}
</section>`;
}

/** Paires terme/valeur. Une valeur absente n'est PAS rendue (§6.4). */
function definitions(paires) {
  const lignes = paires
    .filter(([, valeur]) => valeur !== null && valeur !== undefined && valeur !== '')
    .map(([terme, valeur, technique]) =>
      `<div class="def"><dt>${echapper(terme)}</dt>` +
      `<dd${technique ? ' class="technique"' : ''}>${echapper(valeur)}</dd></div>`)
    .join('');
  return lignes ? `<dl class="definitions">${lignes}</dl>` : '';
}

/** La ligne « Processeur » de la fiche : la grandeur que le mode promet. */
export function ligneCpu(spark) {
  if (spark.cpu_mode === 'capped') return `${formatCpu(spark.cpu_max)} CPU au plus`;
  if (spark.cpu_mode === 'dedicated') {
    return `${spark.cpu_cores} cœur${spark.cpu_cores > 1 ? 's' : ''} dédié${spark.cpu_cores > 1 ? 's' : ''}`;
  }
  // SPK-DS-41 : les DEUX valeurs du mode partagé plafonné, sur la même ligne.
  if (spark.cpu_mode === 'shared-capped') {
    return `${formatCpu(spark.cpu_reservation)} CPU réservés · plafond ${formatCpu(spark.cpu_max)} CPU`;
  }
  return `${formatCpu(spark.cpu_reservation)} CPU réservés`;
}

/**
 * Le plafond CPU qui attend le démarrage (§49.8, SPK-DS-41).
 *
 * Rien tant que l'usage relu dit `applied`, ou qu'il n'y a pas d'usage — une
 * cellule arrêtée appliquera son plafond à son démarrage. Le bouton EST le geste
 * « Redémarrer » de la barre de commandes : il n'existe que là où celui-ci
 * existe (§1.4), et la barre dit déjà pourquoi il manque.
 */
export function renderPlafondEnAttente(spark, usage) {
  const cpu = usage?.cpu;
  if (!cpu) return '';
  if (cpu.ceiling_status === 'unread') {
    // §14.6 : ni « appliqué », ni « en attente » — non relevé.
    return cpu.ceiling == null ? ''
      : '<p class="plafond-attente" role="status">Plafond en vigueur : non relevé.</p>';
  }
  if (cpu.ceiling_status !== 'pending') return '';
  const enVigueur = cpu.ceiling_in_force == null
    ? 'aucun plafond' : `${formatCpu(cpu.ceiling_in_force)} CPU`;
  const phrase = cpu.ceiling == null
    ? `Le plafond sera retiré au prochain démarrage. En vigueur : ${enVigueur}.`
    : `Plafond de ${formatCpu(cpu.ceiling)} CPU : prendra effet au prochain démarrage. `
      + `En vigueur : ${enVigueur}.`;
  const geste = !spark.protected && !spark.transient
    && (spark.allowed_commands ?? []).includes('restart')
    ? '<button type="button" class="bouton bouton--compact" data-plafond-redemarrer>'
      + 'Redémarrer pour l’appliquer</button>'
    : '';
  return `<div class="plafond-attente">
    <span class="badge badge--neutral">en attente du démarrage</span>
    <p role="status">${echapper(phrase)}</p>
    ${geste}
  </div>`;
}

function renderRessources(spark, usage) {
  const cpu = ligneCpu(spark);

  const mesure = (valeur, absent) =>
    valeur === null || valeur === undefined ? absent : valeur;
  // SPK-DS-41 : l'annonce vit SOUS les lignes CPU. Placée après le réseau, elle
  // se lisait avec la note qui le concerne (vu en capture le 2026-10-06).
  const annonce = renderPlafondEnAttente(spark, usage);

  return `
<section class="carte bloc" aria-labelledby="titre-ressources">
  <h2 id="titre-ressources" tabindex="-1">Ressources</h2>
  ${definitions([
    ['Processeur', cpu],
    ['Consommation CPU', mesure(
      usage?.cpu?.used === null || usage?.cpu?.used === undefined ? null : `${formatCpu(usage.cpu.used)} CPU`,
      spark.state === 'stopped' ? MEASURE.stopped
      : spark.state === 'error' ? MEASURE.unavailable
      : spark.state === 'pending' ? MEASURE.declared
      : MEASURE.pending)],
  ])}
  ${annonce}
  ${definitions([
    ['Mémoire', `${formatBytes(spark.memory_reservation_bytes)}${
      usage?.memory?.used_bytes != null ? ` — ${formatBytes(usage.memory.used_bytes)} utilisés` : ''}`, true],
    ['Disque', `${formatBytes(spark.storage_bytes)}${
      usage?.disk?.used_bytes != null ? ` — ${formatBytes(usage.disk.used_bytes)} utilisés` : ''}`, true],
    // SPK-142 · SPK-DS-37 : les DEUX valeurs réseau, sous les libellés de la
    // modale qui les règle.
    ['Réservation réseau', formatBps(spark.network_reservation_bps), true],
    ['Plafond réseau', formatBps(spark.network_burst_bps), true],
  ])}
  <p class="note">Seul le plafond réseau est appliqué par le noyau.
  <a href="#/manuel/M5">Manuel M5 — Ce que « 0,5 CPU » veut dire</a></p>
  <p class="formulaire__actions">
    <button type="button" class="bouton" data-ouvre="quotas"
      ${spark.protected ? 'disabled' : ''}>Modifier les quotas</button>
    ${spark.protected
      // §9.9 : l'action EXISTE, elle est indisponible dans un état connu, et la
      // raison reste lisible. La faire disparaître ferait croire que le produit
      // ne sait pas redimensionner.
      ? '<span class="champ__aide">Ce Spark est protégé : levez la protection d’abord.</span>'
      : ''}
  </p>
</section>`;
}

/**
 * Le réseau d'un Spark : ce que dit Incus de son isolation (SPK-109), et ses
 * adhésions aux réseaux privés (SPK-110).
 *
 * @spec docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.3 (l'état se lit dans Incus
 *       et le dossier le dit, comme il dit toute dérive) ·
 *       docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.4 (attacher, détacher, et
 *       leurs refus), §58.5 (la facette Réseau du dossier), §58.6 (ce que la
 *       cellule a reçu, et ce qu'elle n'a pas pu recevoir) ·
 *       docs/DESIGN_SYSTEM.md §1.5 bis, §6.22 (confirmation dans le flux),
 *       §6.27 (une modale par section), §9.9, §14.5, §14.6 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-29, SPK-DS-30
 */
function renderReseau(spark, isolation, memberships = [], reseaux = [], ui = ADMIN_VIDE,
                      liens = { exposed: [], consumable: [] }) {
  const etat = isolation === undefined
    ? 'Relevé en cours'
    : !isolation || isolation.isolated === null
      ? `Non relevée${isolation?.reason ? ` — ${isolation.reason}` : ''}`
      : isolation.isolated
        ? 'Isolé du réseau des autres Sparks'
        : 'Non encore isolé — cellule créée avant la règle ; se rattrape depuis la Forge';

  const adhesions = memberships.length
    ? `<ul class="liste-administrable">${memberships.map((m) => {
        const attente = m.applied_at ? ''
          : ' <span class="badge badge--accent"><span class="badge__point" aria-hidden="true"></span>non appliquée</span>';
        // §14.5 : une interface que le produit n'a PAS pu configurer se nomme,
        // avec sa raison — le locataire doit savoir qu'il lui reste un geste.
        const cellule = m.applied_at && !m.cell_configured
          ? `<p class="avertissement" role="status">${echapper(m.cell_note || 'interface non configurée dans la cellule')}.
             Configurez <span class="technique">${echapper(m.interface)}</span> en DHCP dans la cellule.</p>`
          : '';
        // Configurée AVEC une précision — « cellule arrêtée : configuration
        // posée, prise au démarrage » — : une ligne de précision sous la ligne,
        // pas un avertissement (SPK-DS-30).
        const precision = m.applied_at && m.cell_configured && m.cell_note
          ? `<span class="precision">${echapper(m.cell_note)}</span>` : '';
        const confirme = ui.confirming?.kind === 'reseau' && ui.confirming.id === m.network
          ? `<div class="confirmation confirmation--sensible" role="group" aria-label="Confirmer le détachement">
               <p><strong>Détacher « ${echapper(spark.name)} » de « ${echapper(m.network)} » ?</strong></p>
               <p class="confirmation__consequence">L’interface <span class="technique">${echapper(m.interface)}</span>
               disparaît de la cellule ; ce Spark cesse de joindre les membres de ce réseau.
               Rien n’est détruit.</p>
               <p class="confirmation__actions">
                 <button type="button" class="bouton" data-confirme-detachement="${echapper(m.network)}">Détacher</button>
                 <button type="button" class="bouton" data-annule="reseau">Annuler</button>
               </p>
             </div>`
          : '';
        return `<li><span><strong>${echapper(m.network)}</strong> · <span class="technique">${
          echapper(m.interface)} · ${echapper(m.ipv4_address)}</span>${attente}` +
          ` <span class="note">se joint par <span class="technique">&lt;spark&gt;.${echapper(m.network)}</span></span></span>` +
          `<span class="actions-ligne">` +
          `<button type="button" class="bouton bouton--compact" data-detache-reseau="${echapper(m.network)}"
             ${spark.protected ? 'disabled' : ''}>Détacher</button></span>${precision}${cellule}${confirme}</li>`;
      }).join('')}</ul>`
    : '<p class="absence">Ce Spark n’est membre d’aucun réseau privé.</p>';

  const membres = new Set(memberships.map((m) => m.network));
  const disponibles = reseaux.filter((r) => !membres.has(r.name));
  const modale = renderModale({
    ouverte: ui.open === 'reseau', id: 'reseau', titre: 'Attacher à un réseau privé',
    // §6.27 : sans réseau à choisir, la modale ne recueille rien et n'offre
    // pas de l'engager — elle explique, et son bouton dit « Fermer ».
    engagement: disponibles.length ? 'Attacher' : null,
    refus: ui.refusal?.panel === 'reseau' ? ui.refusal.message : null,
    occupee: ui.busy,
    corps: disponibles.length
      ? `<div class="champ">
           <label for="reseau-choix">Réseau privé</label>
           <select class="controle" id="reseau-choix" name="reseau" aria-describedby="reseau-aide">
             ${disponibles.map((r) => `<option value="${echapper(r.name)}"${
               ui.values.reseau === r.name ? ' selected' : ''}>${echapper(r.name)} — ${echapper(r.cidr)}</option>`).join('')}
           </select>
           <p class="champ__aide" id="reseau-aide">La cellule reçoit une interface
           <span class="technique">spn&lt;n&gt;</span> avec une adresse du réseau, et joint
           ses membres par nom. Rien d’autre ne passe par là : ni Internet, ni les autres
           cellules.</p>
         </div>`
      : `<p class="absence">Aucun réseau privé disponible pour ce Spark. Créez-en un depuis
         l’écran <a href="#/forge">Forge</a>, section <em>Réseaux privés</em>.</p>`,
  });

  return `
<section class="carte bloc" aria-labelledby="titre-reseau">
  <h2 id="titre-reseau">Réseau</h2>
  ${definitions([['Isolation', etat]])}
  <p class="note">Un Spark isolé joint Internet, le résolveur et l’ingress de sa Forge,
  et rien d’autre. <a href="#/manuel/M11">Manuel M11 — Sécurité et limites</a></p>
  <h3 id="titre-reseaux-prives">Réseaux privés</h3>
  ${adhesions}
  ${ui.refusal?.panel === 'reseau' && ui.open !== 'reseau'
    ? `<div class="refus" role="alert"><p>${echapper(ui.refusal.message)}</p></div>` : ''}
  <p class="formulaire__actions">
    <button type="button" class="bouton" data-ouvre="reseau"
      ${spark.protected ? 'disabled' : ''}>Attacher à un réseau</button>
    ${spark.protected
      // §9.9 : l'action existe, elle est indisponible dans un état connu.
      ? '<span class="champ__aide">Ce Spark est protégé : levez la protection d’abord.</span>'
      : ''}
  </p>
  ${renderLiens(liens)}
  <p class="note">Les membres d’un réseau privé se joignent par nom.
  <a href="#/manuel/M13">Manuel M13 — Relier des Sparks entre eux</a></p>
  ${modale}
</section>`;
}

/**
 * Les liens privés d'un Spark (SPK-111) : ceux qu'il EXPOSE dans un réseau, et
 * ceux qu'il peut JOINDRE depuis les réseaux dont il est membre — avec, pour
 * chacun, l'adresse à employer, la seule chose qu'un membre ait à connaître.
 *
 * @spec docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.4 (la facette Réseau liste
 *       l'exposé et le consommable, avec adresse:port) ·
 *       docs/DESIGN_SYSTEM.md §6.19, §14.5 · docs/DESIGN_SYSTEM_APP.md SPK-DS-30
 */
function renderLiens({ exposed = [], consumable = [] } = {}) {
  const ligne = (l) => `<span class="technique">${echapper(l.public_port)}/${echapper(l.protocol)}</span>`;
  const exposes = exposed.length
    ? `<p class="note">Ce Spark expose, à ses membres seulement :</p>
  <ul class="liste-administrable">${exposed.map((l) =>
    `<li><span>${ligne(l)} dans « ${echapper(l.scope)} » → port ${echapper(l.target_port)} du Spark, joignable en <span class="technique">${echapper(l.address)}</span>${
      l.note ? ` <span class="note">${echapper(l.note)}</span>` : ''}</span></li>`).join('')}</ul>`
    : '';
  const consommables = consumable.length
    ? `<p class="note">Ce Spark peut joindre :</p>
  <ul class="liste-administrable">${consumable.map((l) =>
    `<li><span><a href="#/sparks/${encodeURIComponent(l.spark_name)}">${echapper(l.spark_name)}</a> · ${ligne(l)} — en <span class="technique">${echapper(l.address)}</span>, par « ${echapper(l.scope)} »${
      l.note ? ` <span class="note">${echapper(l.note)}</span>` : ''}</span></li>`).join('')}</ul>`
    : '';
  // §14.5 : l'absence est nommée, pas rendue par une liste vide.
  const absence = !exposed.length && !consumable.length
    ? '<p class="absence">Aucun lien privé : ce Spark n’expose rien dans un réseau, et les réseaux dont il est membre n’en portent pas.</p>'
    : '';
  return `
  <h3 id="titre-liens-prives">Liens privés</h3>
  ${exposes}
  ${consommables}
  ${absence}
  <p class="note">Un lien se publie depuis la facette <em>Routes</em>, section <em>Ports publiés</em>,
  en choisissant un réseau pour portée.</p>`;
}

/**
 * Modifier les quotas d'un Spark, sans le détruire (SPK-57).
 *
 * @spec docs/BACKLOG.md#SPK-57 · docs/DAT.md §49.2 (ce que le geste modifie),
 *       §49.3 (rétrécir n'est pas agrandir), §49.4 (l'écran dit le redémarrage
 *       AVANT d'agir), §49.5 (ce que le geste refuse) ·
 *       docs/DESIGN_SYSTEM.md §6.27 (une commande de section ouvre une modale
 *       dont le sujet est CETTE section), §6.9 (structure d'un champ), §14.6
 *
 * **Le point du §49.4** : tant que la prise à chaud d'un champ n'est pas
 * MESURÉE sur une Forge réelle, l'écran annonce un redémarrage. Promettre moins
 * que ce qu'on fait est une erreur sans conséquence ; l'inverse coupe un service
 * en production.
 */
export function renderQuotas(spark, ui = QUOTAS_VIDE, contexte = {}) {
  const v = ui.values;
  const quota = (nom, id, name, libelle, valeur, aide, unite) => champQuota(nom, {
    id: `quota-${id}`, name, libelle, valeur, contexte, unite, aide,
  });

  // §49.2 : le mode CPU se redimensionne. Le §49.4 imposait d'annoncer un
  // redémarrage tant que la prise à chaud n'était pas MESURÉE — elle l'a été le
  // 2026-08-21 sur la Forge de validation : le noyau porte le nouveau `cpu.max`
  // et la cellule voit le nouveau disque, sans redémarrer. L'annonce tombe donc,
  // et l'écran cesse de promettre moins que ce que le produit tient.
  //
  // Les champs qui suivent DÉPENDENT du mode : un mode partagé se règle par une
  // réservation, un mode plafonné par un plafond, un mode dédié par un nombre de
  // cœurs. Afficher les trois ensemble ferait saisir des valeurs que le produit
  // ignorera (§1.4).
  const mode = v.cpu_mode || spark.cpu_mode;
  const options = Object.entries(MODES_CPU).map(([cle, libelle]) =>
    `<option value="${echapper(cle)}"${cle === mode ? ' selected' : ''}>${
      echapper(libelle)}</option>`).join('');

  // SPK-DS-41 : le mode partagé plafonné montre ses DEUX champs, réservation
  // puis plafond, chacun avec son aide d'une ligne.
  const plafonneEtPartage = mode === 'shared-capped';
  const champsCpu = [
    ['shared', 'shared-pinned', 'shared-capped'].includes(mode)
      ? quota('cpu_reservation', 'cpu_reservation', 'cpu_reservation',
              'Réservation CPU', v.cpu_reservation, plafonneEtPartage
                ? 'garantie sous contention, comptée dans la capacité'
                : 'Droit d’ordonnancement sous contention, pas un plafond.')
      : '',
    ['capped', 'shared-capped'].includes(mode)
      ? quota('cpu_max', 'cpu_max', 'cpu_max', 'Plafond CPU', v.cpu_max, plafonneEtPartage
                ? 'jamais dépassé — prend effet au démarrage'
                : 'Jamais dépassé, pas de burst.')
      : '',
    ['dedicated', 'shared-pinned'].includes(mode)
      ? quota('cpu_cores', 'cpu_cores', 'cpu_cores', 'Cœurs dédiés', v.cpu_cores,
              'Cœurs physiques entiers, frères SMT compris.')
      : '',
  ].join('');

  return renderModale({
    ouverte: ui.open, id: 'quotas', titre: 'Ressources',
    engagement: 'Appliquer les quotas',
    refus: ui.refusal, occupee: ui.busy,
    corps: `
      <div class="champ">
        <label for="quota-cpu_mode">Mode CPU</label>
        <select class="controle" id="quota-cpu_mode" name="cpu_mode">${options}</select>
        <p class="champ__aide">pris en compte immédiatement</p>
      </div>
      ${champsCpu}
      ${quota('memory_gib', 'memory', 'memory', 'Mémoire', v.memory_gib, '', 'Gio')}
      ${quota('storage_gib', 'storage', 'storage', 'Disque', v.storage_gib,
              'pris en compte immédiatement', 'Gio')}
      ${quota('network_mbit', 'network', 'network', 'Réservation réseau', v.network_mbps,
              'Comptée dans la capacité de la Forge ; posée nulle part.', 'Mbit/s')}
      ${quota('burst_mbit', 'burst', 'burst', 'Plafond réseau', v.burst_mbps,
              'Posé sur la carte du Spark : il ne le dépasse jamais.', 'Mbit/s')}
      <p class="note">Ce que vous retirez doit être libre : réduire la mémoire
      sous ce que la cellule emploie, ou le disque sous ce qu’il contient, sera
      refusé. <a href="#/manuel/M8">Manuel M8 — Exploiter au quotidien</a></p>`,
  });
}

/**
 * Les valeurs de départ de la fenêtre « Ressources » : EXACTES.
 *
 * @spec docs/BACKLOG.md#SPK-144 · docs/DAT.md §49.2 bis · docs/DESIGN_SYSTEM.md
 *       §6.9 bis (la valeur affichée est exacte)
 *
 * La fenêtre arrondissait la mémoire au gibioctet — 512 Mio devenaient 1 —, et
 * la valeur arrondie repartait. Trois décimales tiennent toute grille du
 * produit ; une valeur hors grille reste ce qu'elle est, et elle n'est de toute
 * façon jamais renvoyée si l'on n'y touche pas (`corpsDesQuotas`).
 */
export function valeursDesQuotas(spark) {
  const exact = (valeur) => String(Number(Number(valeur).toFixed(3)));
  return {
    memory_gib: exact(spark.memory_reservation_bytes / 1024 ** 3),
    storage_gib: exact(spark.storage_bytes / 1024 ** 3),
    network_mbps: exact(spark.network_reservation_bps / 1e6),
    burst_mbps: exact(spark.network_burst_bps / 1e6),
    // §49.2 : le mode CPU se redimensionne, et ses réglages DÉPENDENT de lui.
    // On les pré-remplit tous les trois : changer de mode puis revenir ne doit
    // pas avoir effacé ce qu'on n'a pas touché.
    cpu_mode: spark.cpu_mode,
    cpu_reservation: spark.cpu_reservation ?? '',
    cpu_max: spark.cpu_max ?? '',
    cpu_cores: spark.cpu_cores ?? '',
  };
}

/** Les réglages de CHAQUE mode CPU (§49.2). */
const REGLAGES_DU_MODE = {
  shared: ['cpu_reservation'], 'shared-pinned': ['cpu_reservation', 'cpu_cores'],
  capped: ['cpu_max'], dedicated: ['cpu_cores'],
  // SPK-152 · §7.2 quater : une réservation ET un plafond.
  'shared-capped': ['cpu_reservation', 'cpu_max'],
};

/**
 * Le corps du `PATCH` : les réglages CHANGÉS, et eux seuls.
 *
 * @spec docs/BACKLOG.md#SPK-144 · docs/DAT.md §49.2 bis (seuls les réglages
 *       changés partent ; le mode CPU entraîne les siens), §49.2 · §49.7
 *
 * Un réglage qu'on n'a pas touché n'est jamais réécrit : c'est ce qui empêche un
 * arrondi d'affichage de devenir une valeur. Rien de changé rend un corps VIDE,
 * que la Forge refuse en le disant (§1.3).
 */
export function corpsDesQuotas(origine, valeurs) {
  const change = (cle) => String(valeurs[cle] ?? '') !== String(origine[cle] ?? '');
  const corps = {};
  if (change('memory_gib')) {
    corps.memory_reservation_bytes = Math.round(Number(valeurs.memory_gib) * 1024 ** 3);
  }
  if (change('storage_gib')) {
    corps.storage_bytes = Math.round(Number(valeurs.storage_gib) * 1024 ** 3);
  }
  if (change('network_mbps')) {
    corps.network_reservation_bps = Math.round(Number(valeurs.network_mbps) * 1e6);
  }
  // SPK-142 · §49.7 : le plafond, à part. La cohérence des deux est prononcée
  // par la Forge, et son refus s'affiche dans la fenêtre (SPK-DS-37).
  if (change('burst_mbps')) {
    corps.network_burst_bps = Math.round(Number(valeurs.burst_mbps) * 1e6);
  }
  // §49.2 : on n'envoie QUE les réglages CPU du mode retenu. Envoyer les trois
  // ferait porter au registre une réservation sur un Spark plafonné — une valeur
  // que rien n'emploie, et que le prochain lecteur croirait vraie.
  const mode = valeurs.cpu_mode || origine.cpu_mode;
  if (change('cpu_mode') || (REGLAGES_DU_MODE[mode] ?? []).some(change)) {
    Object.assign(corps, { cpu_mode: mode },
      ['shared', 'shared-pinned'].includes(mode)
        ? { cpu_reservation: Number(valeurs.cpu_reservation), cpu_max: null,
            cpu_cores: mode === 'shared-pinned' ? Number(valeurs.cpu_cores) : null }
        : mode === 'shared-capped'
          ? { cpu_reservation: Number(valeurs.cpu_reservation),
              cpu_max: Number(valeurs.cpu_max), cpu_cores: null }
        : mode === 'capped'
          ? { cpu_max: Number(valeurs.cpu_max), cpu_reservation: null, cpu_cores: null }
          : { cpu_cores: Number(valeurs.cpu_cores), cpu_reservation: null, cpu_max: null });
  }
  return corps;
}

/** Valeurs de la modale des quotas. Vide tant qu'on ne l'a pas ouverte. */
export const QUOTAS_VIDE = {
  open: false, busy: false, refusal: null,
  // SPK-144 : ce que la fenêtre a montré à l'ouverture, pour n'envoyer que ce
  // qui en diffère.
  origine: null,
  values: { memory_gib: '', storage_gib: '', network_mbps: '', burst_mbps: '',
            cpu_mode: '', cpu_reservation: '', cpu_max: '', cpu_cores: '' },
};

/**
 * La section « Accès » : où est le Spark, et par quelle porte on y entre.
 *
 * @spec docs/BACKLOG.md#SPK-154 · docs/DAT.md §44.9.8 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-42
 */
function renderAcces(spark, dossier) {
  return `
<section class="carte bloc" aria-labelledby="titre-acces">
  <h2 id="titre-acces">Accès</h2>
  ${definitions([['Adresse privée', spark.ipv4_address, true], ['Image', spark.image, true]])}
  ${renderConnexionSsh(spark, dossier)}
</section>`;
}

/**
 * L'amorçage d'un Spark (SPK-54, docs/DAT.md §41, §42).
 *
 * @spec docs/BACKLOG.md#SPK-54 · docs/BACKLOG.md#SPK-76 ·
 *       docs/DAT.md §42.1 (détecter d'abord),
 *       §42.3 (par où il passe), §42.7 (le contrat),
 *       §42.9.5 (une famille non servie se REFUSE, et le refus se lit) ·
 *       docs/DESIGN_SYSTEM.md §6.13 (les états d'une vue), §6.22
 *       (confirmation dans le flux), §6.23 (une action sensible se confirme),
 *       §14.6 (« pas encore relevé » n'est pas « rien à faire »)
 *
 * `null` tant qu'on n'a pas demandé. C'est délibéré et cela vaut d'être dit : le
 * relevé EXÉCUTE une commande dans la cellule du locataire. Le lancer à chaque
 * ouverture de l'écran ferait entrer la console chez lui à chaque coup d'œil,
 * pour une information qui ne change qu'après un geste.
 */
export const AMORCAGE_VIDE = {
  releve: null,       // null | 'en-cours' | { items, complete }
  resultat: null,     // le compte rendu ligne à ligne du dernier amorçage
  confirme: false,    // §6.23 : la confirmation qui nomme le pouvoir employé
  // §42.2 : le rootless est OFFERT, jamais imposé. Le défaut est enraciné, et
  // annoncer l'inverse ferait échouer la promesse centrale du produit — reprendre
  // une pile Compose existante sans la réécrire — sur la moitié des piles.
  rootless: false,
  busy: false,
  erreur: null,
  // SPK-82 · §42.10.2 : quelle clé du poste ouvre cette Forge, lue à l'ouverture
  // de la confirmation. `null` tant qu'on n'a pas demandé.
  identite: null,
  // Ce que l'octroi a donné, pour que le compte rendu le DISE.
  octroi: null,
};

/** Les deux modes, dits en français (§14.7). */
const MODES = { enracine: 'enraciné', rootless: 'rootless' };

/** Les trois états d'un élément, dits en français (§14.7). */
const ETATS_AMORCAGE = {
  present: { libelle: 'en place', token: 'success' },
  absent: { libelle: 'absent', token: 'neutral' },
  defect: { libelle: 'à corriger', token: 'danger' },
};

const SORTS_AMORCAGE = {
  'inchangé': { libelle: 'inchangé', token: 'neutral' },
  'installé': { libelle: 'installé', token: 'success' },
  'échoué': { libelle: 'échoué', token: 'danger' },
  // SPK-213 · DAT §17.7, §42.7 : une identité existante remise au compte qui
  // travaille. Ni installé, ni inchangé — et un sort inconnu de cette table
  // disparaissait de l'écran sans rien dire.
  'repris': { libelle: 'repris', token: 'success' },
};

function ligneAmorcage(ligne) {
  const etat = ETATS_AMORCAGE[ligne.state] ?? ETATS_AMORCAGE.absent;
  const sort = ligne.outcome ? SORTS_AMORCAGE[ligne.outcome] : null;
  // Le runtime rend « absent » comme détail d'un élément absent. La pastille le
  // dit déjà : le répéter écrit deux fois la même chose sur une ligne, et §14.5
  // veut qu'une absence soit nommée UNE fois.
  const detail = (ligne.detail ?? '').trim();
  const utile = detail && detail !== etat.libelle && detail !== ligne.state;
  // §42.2 bis : le mode est une OBSERVATION. Il ne s'affiche que lorsqu'il y en
  // a un — un Docker absent, ou de distribution, n'en a pas, et lui en prêter un
  // ferait croire à un choix là où rien ne tourne.
  const mode = ligne.mode ? MODES[ligne.mode] ?? ligne.mode : null;
  // SPK-76 · §14.6 : un moteur PRÉSENT dont on n'a lu aucun mode n'est pas un
  // moteur sans mode — c'est un mode qu'on ne sait pas. Ne rien afficher le
  // taisait, et le responsable l'a dit en ces termes : « impossible de savoir
  // s'il est en rootless ou pas ».
  //
  // Le cas est réel et pas théorique : il se produit quand aucun démon n'est
  // actif — un rootless interrompu, ou un démon arrêté. C'est justement là
  // qu'il faut le dire, puisque c'est là qu'on cherche.
  const modeInconnu = ligne.key === 'docker' && !mode && ligne.state === 'present';
  return `<li class="ligne-amorcage">
    <span class="badge badge--${etat.token}">${echapper(etat.libelle)}</span>
    <strong>${echapper(ligne.label ?? ligne.key)}</strong>
    ${sort ? `<span class="badge badge--${sort.token}">${echapper(sort.libelle)}</span>` : ''}
    ${mode ? `<span class="badge badge--neutral">${echapper(mode)}</span>` : ''}
    ${modeInconnu ? '<span class="badge badge--accent">mode indéterminé</span>' : ''}
    ${utile ? `<span class="note">${echapper(detail)}</span>` : ''}
    ${modeInconnu ? `<span class="note">Aucun démon Docker actif : ni enraciné,
      ni rootless. Le moteur est installé, mais rien ne tourne — relevez à
      nouveau après l’avoir démarré.</span>` : ''}
  </li>`;
}

/**
 * Ce que l'amorçage va accorder comme accès (SPK-82, docs/DAT.md §42.10).
 *
 * @spec docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10.2, §42.10.3 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-08
 *
 * Dit dans la confirmation, donc AVANT le geste : accorder un accès sans qu'il
 * se voie contredirait le §10. Et quand aucune clé ne sera accordée, on le dit
 * aussi — c'est ce qui décide si la connexion du manuel M6 aboutira.
 */
export function renderCleConsole(identite) {
  if (!identite) {
    return '<p class="note" role="status">Lecture de la clé de la console…</p>';
  }
  if (identite.publicKey) {
    return `<p class="note">La clé que cette console emploie pour joindre la Forge
      sera <strong>accordée</strong> à ce Spark, sous le nom
      <span class="technique">${echapper(identite.label ?? 'console')}</span>.
      Elle entre au registre : elle restera visible et révocable dans l’onglet
      <em>Clés</em>.</p>`;
  }
  return `<div class="avertissement">
    <p><strong>Aucune clé ne sera accordée.</strong>
    ${echapper(identite.message ?? 'La console n’a pas identifié la clé qu’elle emploie.')}</p>
    <p>Le Spark sera équipé, mais vous ne pourrez pas vous y connecter tant
    qu’une clé n’y aura pas été autorisée depuis l’onglet <em>Clés</em>.</p>
  </div>`;
}

export function renderAmorcage(spark, etat = AMORCAGE_VIDE) {
  // §37.2 : sans cellule, il n'y a rien où exécuter. L'écran le NOMME plutôt
  // que d'offrir un geste qui sera refusé.
  if (!spark.incus_name) {
    return `
<section class="carte bloc" aria-labelledby="titre-amorcage">
  <h2 id="titre-amorcage">Amorçage</h2>
  <p class="absence">Ce Spark n’a pas encore de cellule. Il doit être créé avant
  qu’on puisse l’amorcer.</p>
</section>`;
  }

  const releve = etat.releve;
  const lignes = etat.resultat?.items ?? (releve && releve !== 'en-cours' ? releve.items : null);

  // §42.9.5 : la cellule tourne, elle répond, et l'amorçage ne sait pas la
  // servir. Ce n'est pas une panne — l'écran ne l'écrit donc pas en `refus`,
  // qui est le rendu d'une erreur. Et il RETIRE le geste au lieu de le proposer
  // pour qu'il soit refusé (§1.4), exactement comme pour le mode déjà en place.
  const os = etat.resultat?.os ?? (releve && releve !== 'en-cours' ? releve.os : null);
  const servie = (releve && releve !== 'en-cours') ? releve.supported !== false : true;
  if (!servie) {
    return `
<section class="carte bloc" aria-labelledby="titre-amorcage">
  <h2 id="titre-amorcage">Amorçage</h2>
  <p class="note">L’amorçage relève ce qui manque dans la cellule et ne pose que
  cela. <a href="#/manuel/M6">Manuel M6 — Amorcer le Spark, une fois</a></p>
  <div class="avertissement">
    <p>L’amorçage ne sait pas servir
    <strong>${echapper(os?.id || 'cette distribution')}</strong> : aucune des
    doctrines qu’il connaît ne s’applique à cette distribution, et il ne devine
    pas un gestionnaire de paquets. Il sert les familles <span
    class="technique">apt</span>, <span class="technique">apk</span>, <span
    class="technique">dnf</span>, <span class="technique">zypper</span> et <span
    class="technique">pacman</span> — le catalogue d’images dit, entrée par
    entrée, ce que chacune reçoit.</p>
    <p>Cette cellule tourne et reste utilisable : vous pouvez y entrer par la
    console et l’équiper vous-même.</p>
  </div>
  <p class="formulaire__actions">
    <button type="button" class="bouton" data-amorcage="relever"
            ${etat.busy ? 'disabled' : ''}>Relever à nouveau</button>
  </p>
</section>`;
  }

  // §6.13 et §14.6 : « pas encore relevé » n'est NI « rien à faire », NI « tout
  // va bien ». L'écran ne prétend pas savoir ce qu'il n'a pas mesuré.
  // §42.9.7 : le refus porte désormais la sortie d'erreur de la cellule, sur
  // plusieurs lignes. Un `<p>` les écraserait en un pavé illisible — or c'est
  // précisément ce texte-là qui dit POURQUOI la pose a échoué.
  const corps = etat.erreur
    ? `<div class="refus" role="alert">${etat.erreur.includes('\n')
         ? `<pre class="refus__sortie">${echapper(etat.erreur)}</pre>`
         : `<p>${echapper(etat.erreur)}</p>`}</div>`
    : releve === 'en-cours'
      ? '<p class="note" role="status" aria-busy="true">Relevé de la cellule en cours…</p>'
      : !lignes
        ? `<p class="absence">L’état de cette cellule n’a pas encore été relevé.
           Le relevé exécute une commande <strong>dans</strong> le Spark : il est
           demandé, jamais lancé de lui-même.</p>`
        : `<ul class="liste-amorcage">${lignes.map(ligneAmorcage).join('')}</ul>`;

  const complet = etat.resultat?.complete ?? (releve && releve !== 'en-cours'
    ? releve.complete : null);
  // SPK-76 : un ÉCHEC efface le verdict. Il était rendu depuis le relevé
  // PRÉCÉDENT, que l'échec n'a pas invalidé : l'écran affichait donc « La
  // reprise rootless a échoué » et, juste dessous, « Cette cellule est
  // complète ». Signalé par le responsable le 2026-09-02 sur sa Forge.
  //
  // Deux affirmations contraires sur le même écran ne laissent pas le lecteur
  // choisir : elles lui font perdre confiance dans les deux. Après un échec, ce
  // qu'on savait AVANT n'est plus su — il faut relever à nouveau.
  // SPK-98 · SPK-DS-24 : « capable de faire tourner une pile Compose » est FAUX
  // sur une cellule sans Docker. Elle est complète pour ce qu'elle est, et la
  // phrase le dit — un verdict qui promet ce que la cellule ne peut pas est pire
  // qu'un verdict absent.
  const verdict = lignes && complet && !etat.erreur
    ? (spark.docker_enabled != null && !spark.docker_enabled
        ? `<p class="note" role="status">Cette cellule est complète : elle est
           joignable en SSH, avec ses clés, ses variables et son briefing.</p>`
        : `<p class="note" role="status">Cette cellule est complète : elle est joignable
           en SSH et capable de faire tourner une pile Compose.</p>`)
    : '';

  // SPK-82 : ce que l'octroi a donné. Il précède l'amorçage, donc il se dit même
  // quand l'amorçage échoue ensuite — c'est un fait acquis, pas un détail.
  const octroi = etat.octroi && etat.resultat
    ? (etat.octroi.accordee
        ? `<p class="note" role="status">Clé
           <span class="technique">${echapper(etat.octroi.label)}</span> accordée à
           ce Spark.</p>`
        : `<p class="note" role="status">Aucune clé n’a été accordée : la
           connexion SSH ne fonctionnera pas tant qu’une clé n’aura pas été
           autorisée depuis l’onglet <em>Clés</em>.</p>`)
    : '';

  // §42.1 : un second amorçage ne fait rien, et l'écran le DIT.
  const rien = etat.resultat && etat.resultat.changed === false && !etat.erreur
    ? `<p class="note" role="status">Rien n’a été fait : tout était déjà en place.</p>`
    : '';

  // §6.23 et §42.3 : l'amorçage passe par le plan de contrôle, en root dans la
  // cellule. La confirmation le NOMME, et elle est rendue dans le flux (§6.22).
  // §42.2 bis : le mode ne se BASCULE pas. Quand le relevé en montre un en
  // place, le choix n'est plus ouvert — l'offrir serait offrir un geste que le
  // serveur refusera à coup sûr (§1.4). La différence avec le §14.9 tient à ce
  // que l'écran ne le SUPPOSE pas : il le tient d'une mesure que le serveur
  // vient de rendre.
  // SPK-98 · SPK-DS-24 : sans Docker, l'option rootless n'a plus d'objet — c'est
  // un MODE d'installation de Docker. L'offrir serait une case qui ne peut rien
  // changer, et le §14.4 veut qu'un contrôle sans objet ne se rende pas.
  //
  // La raison se dit UNE fois, ici, et pas à chaque endroit où Docker aurait pu
  // se trouver : « cette image n'est pas servie par le dépôt amont » est une
  // information ; la répéter sur cinq écrans est du bruit.
  const sansDocker = spark.docker_enabled != null && !spark.docker_enabled;
  const modeEnPlace = lignes?.find((l) => l.key === 'docker')?.mode ?? null;
  const option = sansDocker
    ? ''
    : modeEnPlace
    ? `<p class="note">Ce Spark fait déjà tourner un Docker
       <strong>${echapper(MODES[modeEnPlace] ?? modeEnPlace)}</strong>. Le mode ne
       se change pas par un amorçage : basculer déplacerait le moteur sous un autre
       compte, et avec lui les conteneurs, les volumes et les réseaux qui y
       tournent.</p>`
    : `<p class="champ">
         <label for="amorcage-rootless">
           <input type="checkbox" id="amorcage-rootless" data-amorcage="rootless"
                  ${etat.rootless ? 'checked' : ''}>
           Installer Docker en mode <strong>rootless</strong>
         </label>
       </p>
       <p class="champ__aide">Le moteur tourne alors sous un compte non
       privilégié <em>dans</em> la cellule. <strong>Ce choix ne se reprend
       pas.</strong> Trois choses changent :</p>
       <ul class="champ__aide">
         <li>les ports sous 1024 deviennent impossibles à publier dans la cellule ;</li>
         <li>certaines piles Compose existantes ne fonctionnent pas telles quelles ;</li>
         <li>la cellule est <strong>déjà</strong> non privilégiée sur la Forge.</li>
       </ul>
       <p class="champ__aide">
         <a href="#/manuel/M6">Manuel M6 — Le mode rootless</a></p>`;

  const confirmation = etat.confirme
    ? `<div class="confirmation" role="group" aria-labelledby="titre-confirme-amorcage">
         <p id="titre-confirme-amorcage"><strong>Amorcer « ${echapper(spark.name)} » ?</strong></p>
         <p>Le plan de contrôle va <strong>exécuter des commandes en root dans la
         cellule</strong>, sans passer par SSH — c’est justement ce qui n’existe
         pas encore sur un Spark neuf.</p>
         <p class="note">Seuls les éléments manquants sont installés ; ce qui est
         déjà en place n’est pas touché.</p>
         ${renderCleConsole(etat.identite)}
         ${option}
         <p class="confirmation__actions">
           <button type="button" class="bouton bouton--destructif" data-amorcage="engager">
             Exécuter en root dans la cellule
           </button>
           <button type="button" class="bouton" data-amorcage="annuler">Annuler</button>
         </p>
       </div>`
    : '';

  return `
<section class="carte bloc" aria-labelledby="titre-amorcage">
  <h2 id="titre-amorcage">Amorçage</h2>
  <p class="note">L’amorçage relève ce qui manque dans la cellule et ne pose que
  cela. <a href="#/manuel/M6">Manuel M6 — Amorcer le Spark, une fois</a></p>
  ${sansDocker ? `<p class="note">Cette image ne reçoit pas Docker : le dépôt
    officiel n’en publie aucun pour sa famille, et le paquet de la distribution
    ne tient pas sous imbrication. Le Spark reçoit tout le reste — serveur SSH,
    clés, variables et briefing — et reste pleinement utilisable.</p>` : ''}
  ${corps}
  ${octroi}${verdict}${rien}
  ${confirmation}
  <p class="formulaire__actions">
    <button type="button" class="bouton" data-amorcage="relever"
            ${etat.busy ? 'disabled' : ''}>
      ${lignes ? 'Relever à nouveau' : 'Relever l’état'}
    </button>
    ${etat.confirme ? '' : `<button type="button" class="bouton bouton--primaire"
            data-amorcage="amorcer" ${etat.busy ? 'disabled' : ''}>
      Amorcer ce Spark
    </button>`}
  </p>
</section>`;
}

/**
 * Qui a produit une entrée du journal (SPK-37, docs/DAT.md §21.6, §36.4).
 *
 * Les deux classes ne se confondent pas : les afficher pareillement laisserait
 * croire que l'événement du runtime a été demandé par quelqu'un — il ne l'est
 * par personne, et ne le sera jamais.
 *
 * L'identité affichée est DÉCLARATIVE. La console ne la présente donc pas comme
 * une preuve : le libellé dit « déclaré par », jamais « signé par ».
 */
export function renderAuteur(entree) {
  if (entree?.actor_class === 'runtime') {
    return `<span class="evenement__auteur" title="Événement produit par le`
      + ` serveur lui-même. Personne ne l’a demandé, et rien ne le signe.">`
      + `automatique</span>`;
  }
  const qui = entree?.actor && entree.actor !== 'inconnu' ? entree.actor : null;
  return `<span class="evenement__auteur" title="Identité déclarée par la`
    + ` console à l’appel. Elle attribue, elle ne prouve pas.">${
      qui ? `déclaré par ${echapper(qui)}` : 'auteur non déclaré'}</span>`;
}

function renderJournal(entries = []) {
  if (entries.length === 0) return '';
  const lignes = entries.slice(0, 8).map((e) => {
    const { label, token } = RESULTATS[e.result] ?? { label: e.result ?? 'inconnu', token: 'neutral' };
    return `<li class="evenement">
      <span class="badge badge--${token}"><span class="badge__point" aria-hidden="true"></span>${echapper(label)}</span>
      <span class="evenement__texte">${echapper(traduireMessage(e.message) || e.action)}</span>
      ${renderAuteur(e)}
      <span class="technique evenement__date">${echapper((e.ts ?? '').slice(0, 16).replace('T', ' '))}</span>
    </li>`;
  }).join('');
  return `
<section class="carte bloc" aria-labelledby="titre-journal">
  <h2 id="titre-journal">Journal</h2>
  <ul class="liste-evenements">${lignes}</ul>
</section>`;
}

/**
 * Fenêtre d'un Spark (DESIGN_SYSTEM.md §5.4 degré 3, §6.27).
 *
 * Elle était une page unique empilant cinq sujets. Le §6.27 les répartit en
 * **facettes** : ce qui se lit ensemble d'un côté — l'identité et les mesures —,
 * les éléments liés de l'autre. Chaque facette est une véritable destination :
 * on doit pouvoir recharger la page sur « Instantanés ».
 *
 * L'en-tête d'identité et les commandes de cycle de vie restent au-dessus des
 * onglets : ils appartiennent au Spark, pas à une de ses facettes (§34.2).
 */
export function renderSparkDetail({ status, spark = null, usage = null, routes = [],
                                    keys = [], registry = [], sshConfig = null,
                                    snapshots = [], audit = [],
                                    ports = [], reservedPorts = [],
                                    terminal = TERMINAL_VIDE,
                                    docker = DOCKER_VIDE,
                                    amorcage = AMORCAGE_VIDE,
                                    error = null, confirming = null, frappe = '',
                                    admin = ADMIN_VIDE, facette = '',
                                    quotas = QUOTAS_VIDE,
                                    env = [], envUi = ENV_VIDE,
                                    envImport = IMPORT_VIDE,
                                    identite = IDENTITE_VIDE,
                                    depotCle = DEPOT_CLE_VIDE,
                                    dossier = DOSSIER_VIDE,
                                    notes = NOTES_VIDE,
                                    propositions = PROPOSITIONS_VIDE,
                                    // SPK-211 · §43.7 bis.4
                                    envDocker = ENV_DOCKER_VIDE,
                                    recreationEnv = RECREATION_ENV_VIDE,
                                    mesures = SUPERVISION_VIDE,
                                    // SPK-183 · §74.10 : la politique de SLA (`null` si sa lecture a
                                    // échoué — l'écran le dit, il ne rend pas une absence) et sa modale.
                                    sla = null, slaUi = SLA_VIDE, fuseau = null,
                                    // SPK-186 · §75.10 : les sondes (`null` si leur lecture a échoué),
                                    // leur modale, et si un canal d'alerte est configuré (`null` : illisible).
                                    health = null, santeUi = SANTE_VIDE, canalAlerte = null, santeStandard = null,
                                    // SPK-195 · §78.9 : la sortie du Spark (`null` = illisible, que l'écran DIT).
                                    egress = null, sortieUi = SORTIE_VIDE,
                                    // SPK-164 · §67.8 : la marque de sauvegarde externe de chaque instantané.
                                    sauvegardeSpark = SAUVEGARDE_INSTANTANES_VIDE,
                                    catalogue = [], pools = null, cores = null,
                                    // SPK-109 · §57.3 : l'isolation, lue dans Incus.
                                    isolation = undefined,
                                    // SPK-110 · §58.5 : les adhésions du Spark, et les
                                    // réseaux qu'il peut rejoindre.
                                    memberships = [], reseaux = [],
                                    // SPK-111 · §59.4 : les liens exposés et consommables.
                                    exposed = [], consumable = [],
                                    // SPK-116 · §61.4 : les projets de la Forge,
                                    // pour ranger ce Spark ; `null` si illisibles.
                                    projets = [] } = {}) {
  if (status === 'loading') return renderDetailSkeleton();
  if (status === 'error') return renderDetailError(error);
  if (!spark) return renderDetailNotFound();

  const { token, label, transient } = stateOf(spark.state);
  const classeBadge = `badge badge--${token}${transient ? ' badge--transitoire' : ''}`;

  // SPK-98 · SPK-DS-24 : l'ADRESSE d'une facette retirée ne mène nulle part non
  // plus. Sans cela, un favori pris sur un autre Spark ouvrirait ici un écran
  // que la barre ne propose plus — et le §6.13 veut que l'écran ne prétende pas
  // savoir ce qui n'existe pas.
  const facetteRendue = facetteOffertes(spark, facette);

  const facettes = {
    '': () => `<div class="detail">
      <div class="detail__principal">${renderRessources(spark, usage)}${renderQuotas(spark, quotas, { pools, cores })}
        ${renderReseau(spark, isolation, memberships, reseaux, admin, { exposed, consumable })}
        ${renderProtection(spark, admin)}
        ${renderDossier(spark, dossier)}</div>
      <div class="detail__secondaire">${renderProjetsSpark(spark, projets, admin)}${renderAcces(spark, dossier)}
        ${renderAmorcage(spark, amorcage)}</div>
    </div>`,
    // §39.3 : le nom D'ABORD, le port publié comme un second geste qui annonce
    // ce qu'il coûte. Les deux vivent donc sur la même facette, dans cet ordre.
    // SPK-104 · §54.10 : la facette porte les trois notes l'une sous l'autre,
    // et les propositions de texte venues de la cellule s'y acceptent — là où
    // le geste se conclut, jamais ailleurs (§55.9).
    notes: () => renderNotes(spark, notes),
    // SPK-105 · §55.9 : la proposition s'ouvre LÀ où le geste se conclut. Elle
    // vient en tête : c'est une décision en attente, et le §6.13 veut qu'un
    // écran dise d'abord ce qui demande une réponse.
    routes: () => renderPropositions(propositions, ['routes'])
                  + renderRoutesPanel(spark, routes, admin)
                  + renderPortsPanel(spark, ports, admin, reservedPorts, reseaux),
    cles: () => renderKeysPanel(spark, { keys, registry, sshConfig }, admin)
               + renderIdentityPanel(spark, identite)
               // SPK-178 · §71 : le dépôt GitHub de ce Spark, sous l'identité qu'il y présente.
               + renderDepotPanel(spark,
                                    depotCle.spark === spark.name ? depotCle : DEPOT_CLE_VIDE,
                                    identite.releve),
    // SPK-183 · DESIGN_SYSTEM_APP.md SPK-DS-50 : la section du SLA vient AU-DESSUS de la
    // liste — un sujet de plus, donc une carte de plus (§5.4).
    instantanes: () => renderSlaSection(sla, slaUi, { fuseau })
                       + renderSnapshotsPanel(spark, snapshots, admin,
                                              sauvegardeSpark.spark === spark.name ? sauvegardeSpark : SAUVEGARDE_INSTANTANES_VIDE),
    // SPK-93 · §52.11 : la meme lecture que l'ecran de Forge, bornee a CE Spark
    // et comparee a SES quotas.
    mesures: () => renderSupervisionSpark(mesures),
    // SPK-186 · SPK-DS-51 : la proposition de sondes vient EN TÊTE — c'est une décision en
    // attente (§6.13) —, puis la liste, qui se règle par une modale.
    sante: () => renderPropositions(propositions, ['health'])
                 + renderSanteFacette(health, santeUi, { routes, canal: canalAlerte, standard: santeStandard }),
    // SPK-195 · SPK-DS-60 : la proposition de sorties vient EN TÊTE — une décision en attente (§6.13) —,
    // puis l'état, les sorties du Spark et le socle de la Forge.
    sortie: () => renderPropositions(propositions, ['firewall'])
                  + renderSortieFacette(egress, sortieUi, { nom: spark.name, protege: Boolean(spark.protected) }),
    // SPK-211 · §43.7 bis.4 : la carte « Conteneurs à recréer » d'abord — elle
    // porte le compte rendu du geste qu'on vient de faire ; puis la case de
    // l'acceptation et celle de l'import, nourries du même inventaire.
    environnement: () => renderRecreationEnv(recreationEnv, envDocker,
                                             { protege: Boolean(spark?.protected) })
                         + renderPropositions({ ...propositions, envDocker,
                                                gele: Boolean(spark?.protected) },
                                              ['variables', 'secrets'])
                         + renderEnvPanel(spark, env, envUi, renderModale, catalogue,
                                          envImport, envDocker),
    terminal: () => renderTerminal(spark, terminal),
    docker: () => renderDocker(spark, docker),
    journal: () => renderJournal(audit) ||
      '<div class="carte bloc"><p class="absence">Aucune opération enregistrée.</p></div>',
  };

  return `
<p><a class="lien-spark" href="#/sparks">← Tous les Sparks</a></p>
<header class="entete-entite">
  <div class="entete-entite__identite">
    <h1>${echapper(spark.name)}</h1>
    <span class="${classeBadge}"><span class="badge__point" aria-hidden="true"></span>${echapper(label)}</span>
  </div>
  ${spark.last_error ? `<p class="erreur-derniere" role="status">Dernière erreur : ${echapper(spark.last_error)}</p>` : ''}
  ${renderCommands(spark, { confirming, frappe,
                            sauvegarde: sauvegardeSpark.spark === spark.name ? sauvegardeSpark : SAUVEGARDE_INSTANTANES_VIDE })}
</header>
${renderOngletsSpark(spark.name, facetteRendue, spark)}
${(facettes[facetteRendue] ?? facettes[''])()}`;
}

export function renderDetailSkeleton() {
  return `
<p><a class="lien-spark" href="#/sparks">← Tous les Sparks</a></p>
<div class="carte bloc" aria-busy="true">
  <p class="sr-only" role="status">Chargement du Spark…</p>
  ${Array.from({ length: 5 }, (_, i) =>
    `<span class="squelette" style="display:block;width:${70 - i * 8}%;margin-bottom:var(--space-3)"></span>`).join('')}
</div>`;
}

export function renderDetailError(error) {
  return `
<p><a class="lien-spark" href="#/sparks">← Tous les Sparks</a></p>
<div class="carte"><div class="etat-vue etat-vue--erreur" role="alert">
  <h2>Ce Spark n’a pas pu être chargé</h2>
  <p>${echapper(traduireMessage(error?.message) || 'Cause inconnue.')}</p>
  <p style="margin-top:var(--space-4)"><button type="button" class="bouton" data-action="reessayer">Réessayer</button></p>
</div></div>`;
}

export function renderDetailNotFound() {
  return `
<p><a class="lien-spark" href="#/sparks">← Tous les Sparks</a></p>
<div class="carte"><div class="etat-vue">
  <h2>Ce Spark n’existe pas</h2>
  <p>Il a peut-être été supprimé depuis l’ouverture de cette page.</p>
</div></div>`;
}
