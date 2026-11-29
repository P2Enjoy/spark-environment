/**
 * La marque « Sauvegarde externe » de chaque instantané, et la coche globale d'un Spark.
 *
 * @spec docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (quatre états, jamais de vert par anticipation ; cliquer sur ✗ engage
 *       « Sauvegarder maintenant » et l'écran dit que le geste n'est pas par instantané ; cliquer sur ✓ montre la génération, la
 *       date, la taille, l'identifiant de la clé et « Vérifier » ; une coche globale par Spark ; visible dès que la destination est
 *       finalisée, y compris dégradée ou désactivée ; le libellé garde la distinction du §19.5) · docs/DAT.md §19.5 (un instantané
 *       reste un instantané) · docs/DESIGN_SYSTEM.md §1.5 (la couleur ne porte jamais seule), §6.8 (pastilles), §6.13 (chargement,
 *       erreur), §6.22 (la confirmation et le détail vivent dans le flux), §10 (Lucide, trait de 2 px, `aria-hidden`) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-29 (un état lu, jamais de vert par anticipation), SPK-DS-26 (un texte que le produit ne
 *       vérifie pas le dit), SPK-DS-57 · docs/manuel/M9-instantanes.md
 *
 * Des fonctions pures : elles rendent des chaînes HTML, sans horloge ni réseau. **Elles ne calculent aucune marque** : la marque et
 * son détail viennent du service (`GET /v1/sparks/{nom}/backup`, DAT §67.8) — l'écran n'est pas l'autorité (DESIGN_SYSTEM.md §1.2),
 * et une marque verte exige un manifeste que seul le service peut constater.
 */

import { formatBytes } from './tokens.js';
import { renderRapport } from './forge-sauvegarde.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** L'état de la sauvegarde externe des instantanés d'UN Spark. `ouvert` : le nom de l'instantané dont le détail est déplié. */
export const SAUVEGARDE_INSTANTANES_VIDE = {
  statut: 'idle',          // idle · loading · ready · error
  spark: null,             // le Spark auquel appartient cette lecture (jamais montrée sous le nom d'un autre)
  coverage: null,          // `coverage` de `GET /v1/sparks/{nom}/backup`
  erreur: null,
  ouvert: null,
  occupe: false,           // un geste est en cours (« Sauvegarder maintenant », « Vérifier »)
  verification: null,      // le rendu de `POST …/backup/verify`
  issue: null,             // { ton: 'success' | 'danger', texte } : ce que le dernier geste a donné, dit à côté de lui
  dernier: null,           // « Prendre un dernier instantané et le sauvegarder » : { statut: 'en_cours' | 'ok' | 'echec', texte }
};

// Lucide, trait de 2 px, 14 px, décoratif (DESIGN_SYSTEM.md §10) : le libellé visible dit déjà l'état.
const SVG = (corps) => `<svg class="icone-marque" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="14" height="14" `
  + `fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" `
  + `focusable="false">${corps}</svg>`;
const ICONES = {
  coche: SVG('<path d="M20 6 9 17l-5-5"/>'),
  croix: SVG('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  cercle: SVG('<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'),
};

/** Quatre marques. La couleur dit la nature, le libellé et la forme de l'icône disent la même chose sans elle (§1.5). */
export const MARQUES = {
  sauvegarde: { libelle: 'Sauvegardé', ton: 'success', icone: 'coche' },
  non_sauvegarde: { libelle: 'Non sauvegardé', ton: 'danger', icone: 'croix' },
  en_cours: { libelle: 'Sauvegarde en cours', ton: 'neutral', icone: 'cercle' },
  destination_en_panne: { libelle: 'Destination en panne', ton: 'danger', icone: 'croix' },
};

export const ETAPES_SAUVEGARDE = { preparation: 'préparation', export: 'export du disque', envoi: 'envoi vers le S3', validation: 'validation' };
const ETAPES = ETAPES_SAUVEGARDE;

/** Ce que dit une cause d'échec d'une génération, en clair ; le message du serveur suit tel quel (§1.3). */
const CAUSES = {
  envoi: 'l’envoi vers le S3 a échoué',
  permission_ecriture: 'le S3 refuse l’écriture',
  integrite: 'la taille relue n’est pas celle qui a été envoyée',
  destination: 'la destination ne peut pas recevoir la sauvegarde',
  export: 'l’export du disque a échoué',
  instance_absente: 'le Spark n’existe plus dans Incus',
  interne: 'erreur interne de la Forge',
  espace: 'pas assez d’espace sur la Forge',
};

const heure = (iso) => `<time class="technique" datetime="${echapper(iso)}">${echapper(String(iso).replace('T', ' ').replace(/:\d\d(Z|\+00:00)$/, '').replace('Z', ''))} UTC</time>`;
/** Une date si on la connaît, sinon la phrase qui dit qu'on ne la connaît pas — jamais « à une date inconnue » collé à un verbe. */
const quand = (iso, avec, sans) => (iso ? avec(heure(iso)) : sans);

function badge(ton, libelle) {
  return `<span class="badge badge--${ton}"><span class="badge__point" aria-hidden="true"></span>${echapper(libelle)}</span>`;
}

// --- la coche globale du Spark ---------------------------------------------------------------------------------------------

/**
 * Une coche par Spark : à jour · en retard (N instantanés) · jamais sauvegardé — et ce que dit la destination quand elle n'est pas saine.
 * Rien ne se rend tant que la destination n'est pas finalisée (§67.8) ; chargement et erreur se disent (§6.13).
 */
export function renderSauvegardeGlobale(etat = SAUVEGARDE_INSTANTANES_VIDE) {
  if (etat.statut === 'loading' || etat.statut === 'idle') {
    return '<p class="absence sauvegarde-globale" role="status">Sauvegarde externe : lecture en cours…</p>';
  }
  if (etat.statut === 'error') {
    return `<p class="absence sauvegarde-globale" role="status">L’état de la sauvegarde externe n’a pas pu être lu : ${echapper(
      etat.erreur ?? 'erreur inconnue')}. Les instantanés ci-dessous ne disent rien de leur sauvegarde.</p>`;
  }
  const c = etat.coverage;
  if (!c?.destination?.visible) return '';
  const n = c.snapshots.length;
  let tonGlobal;
  if (n === 0) tonGlobal = badge('neutral', 'Rien à sauvegarder : aucun instantané');
  else if (c.status === 'a_jour') tonGlobal = badge('success', 'À jour');
  else if (c.status === 'en_retard') {
    tonGlobal = badge('accent', `En retard : ${c.late_snapshots} instantané${c.late_snapshots > 1 ? 's' : ''} non sauvegardé${c.late_snapshots > 1 ? 's' : ''}`);
  } else tonGlobal = badge('accent', 'Jamais sauvegardé');
  const d = c.destination;
  const destination = d.state === 'degradee'
    ? `<p class="champ__aide">Destination dégradée${d.cause ? ` : <span class="technique">${echapper(d.cause)}</span>` : ''}. `
      + '<a href="#/forge/sauvegarde">Voir l’état de la destination</a>.</p>'
    : d.state === 'desactivee'
      ? '<p class="champ__aide">La destination est désactivée : rien ne part. <a href="#/forge/sauvegarde">Forge → Sauvegarde</a>.</p>'
      : '';
  return `<div class="sauvegarde-globale" data-sauvegarde-globale>
    <p><strong>Sauvegarde externe</strong> ${tonGlobal}</p>${destination}
  </div>`;
}

// --- la marque d'un instantané ---------------------------------------------------------------------------------------------

/** La marque d'UN instantané, rendue en bouton : elle ouvre le détail dans le flux. `info` vient du service. */
export function renderMarque(info, nom, indice, ouvert) {
  const m = info?.mark ? MARQUES[info.mark] : null;
  if (!m) return '';
  const libelle = m.libelle;
  return `<button type="button" class="bouton bouton--compact marque-sauvegarde marque-sauvegarde--${m.ton}" `
    + `data-sauvegarde-marque="${echapper(nom)}" aria-expanded="${ouvert ? 'true' : 'false'}" `
    + `aria-controls="sauvegarde-detail-${indice}" `
    + `aria-label="Sauvegarde externe de l’instantané ${echapper(nom)} : ${echapper(libelle.toLowerCase())}">`
    + `${ICONES[m.icone]}<span>${echapper(libelle)}</span></button>`;
}

function dl(paires) {
  return `<dl class="def sauvegarde-detail__def">${paires.map(([t, v]) => `<dt>${echapper(t)}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

function texteDeLaRaison(d) {
  switch (d.raison) {
    case 'planifie':
      return `<p><strong>Planifié.</strong> ${quand(d.next_attempt_at, (h) => `La sauvegarde part vers ${h}.`,
        'La sauvegarde part dès que la Forge est libre.')}</p>`;
    case 'echec':
      return `<p><strong>Échec :</strong> ${echapper(CAUSES[d.cause] ?? d.cause ?? 'cause inconnue')} `
        + `(<span class="technique">${echapper(d.cause ?? '?')}</span>). ${quand(d.next_attempt_at, (h) => `Prochaine tentative : ${h}.`,
          'Une nouvelle tentative est prévue.')}</p>`
        + (d.message ? `<p class="champ__aide">${echapper(d.message)}</p>` : '');
    case 'espace':
      return `<p><strong>En attente de place.</strong> ${quand(d.next_attempt_at, (h) => `Revue vers ${h}.`, 'Revue régulièrement.')}</p>`
        + (d.message ? `<p class="champ__aide">${echapper(d.message)}</p>` : '');
    case 'suivant':
      return '<p><strong>Pris pendant une sauvegarde.</strong> Celle qui court ne le couvre pas : la suivante le fera.</p>';
    case 'desactivee':
      return '<p><strong>La destination est désactivée :</strong> rien ne part. Réactivez-la dans <a href="#/forge/sauvegarde">Forge → Sauvegarde</a>.</p>';
    default:
      return '<p><strong>Aucune sauvegarde n’est demandée</strong> pour ce Spark.</p>';
  }
}

/**
 * Le détail d'une marque, DANS LE FLUX sous la ligne de l'instantané (§6.22 : ni voile ni piège de focus).
 * ✓ : la génération, la date, la taille, la clé, « Vérifier ». ✗ : pourquoi, et « Sauvegarder maintenant » — avec la phrase qui dit
 * que le geste couvre le Spark entier. En cours : l'étape et les octets envoyés (jamais un pourcentage).
 */
export function renderDetailMarque(info, nom, indice, etat, { courante = null } = {}) {
  const m = info?.mark ? MARQUES[info.mark] : null;
  if (!m) return '';
  const d = info.detail ?? {};
  let corps = '';
  let geste = '';
  if (info.mark === 'sauvegarde') {
    corps = `<p><strong>Sauvegardé</strong>${quand(d.committed_at, (h) => ` le ${h}`, '')}.</p>`
      + dl([['Génération', `<span class="technique">${echapper(d.generation)}</span>`],
            ['Taille chiffrée', echapper(formatBytes(d.size_encrypted))],
            ['Clé de sauvegarde', `<span class="technique">${echapper(d.key_id ?? 'inconnue')}</span>`]])
      + '<p class="champ__aide">Cette archive porte tout le Spark au moment de la génération : l’instantané reste un instantané, '
      + 'elle n’en est pas une copie séparée.</p>';
    geste = `<button type="button" class="bouton bouton--compact" data-sauvegarde-verifie ${etat.occupe ? 'disabled' : ''}>Vérifier</button>`;
  } else if (info.mark === 'en_cours') {
    const octets = courante?.progress?.bytes_sent;
    corps = `<p role="status" aria-live="polite"><strong>Sauvegarde en cours</strong> — étape : ${echapper(ETAPES[d.step] ?? d.step ?? 'inconnue')}`
      + `${typeof octets === 'number' ? ` · ${echapper(formatBytes(octets))} envoyés` : ''}.</p>`
      + `<p class="champ__aide">${quand(d.started_at, (h) => `Démarrée ${h}`, 'Démarrage non relevé')}${d.attempts > 1 ? ` · tentative ${echapper(d.attempts)}` : ''}. `
      + 'La taille totale à envoyer n’est pas connue d’avance : l’écran ne montre pas de pourcentage.</p>';
  } else if (info.mark === 'destination_en_panne') {
    const cause = d.cause ? ` : <span class="technique">${echapper(d.cause)}</span>` : '';
    corps = `<p><strong>Destination dégradée</strong>${cause}${d.since ? `, depuis ${heure(d.since)}` : ''}.</p>`
      + '<p class="champ__aide">Aucune sauvegarde ne peut être garantie tant que la destination n’est pas rétablie. '
      + '<a href="#/forge/sauvegarde">Voir l’état de la destination</a>.</p>';
    geste = `<button type="button" class="bouton bouton--compact" data-sauvegarde-maintenant ${etat.occupe ? 'disabled' : ''}>Sauvegarder maintenant</button>`;
  } else {
    corps = texteDeLaRaison(d)
      + '<p class="champ__aide">« Sauvegarder maintenant » sauvegarde le <strong>Spark entier</strong> : tous ses instantanés en attente '
      + 'partent ensemble, pas celui-ci seul.</p>';
    if (d.raison !== 'desactivee') {
      geste = `<button type="button" class="bouton bouton--compact" data-sauvegarde-maintenant ${etat.occupe ? 'disabled' : ''}>Sauvegarder maintenant</button>`;
    }
  }
  const issue = etat.issue
    ? `<p class="sauvegarde-detail__issue sauvegarde-detail__issue--${etat.issue.ton}" role="${etat.issue.ton === 'danger' ? 'alert' : 'status'}">${echapper(etat.issue.texte)}</p>`
    : '';
  const verification = info.mark === 'sauvegarde' && etat.verification
    ? `<div class="sauvegarde-detail__verification">
         <p><strong>Vérification</strong> — ${etat.verification.ok ? badge('success', 'Conforme') : badge('danger', 'Écart constaté')}
         <span class="champ__aide">${quand(etat.verification.at, (h) => h, '')}</span></p>
         ${renderRapport({ verdicts: etat.verification.lines }, { libelle: 'Vérifications de la sauvegarde, de G1 à G5' })}
         ${etat.verification.ok ? '' : `<p class="champ__aide">Le registre de la Forge tient toujours cette sauvegarde pour valide : la marque
           reste « Sauvegardé » tant qu’une nouvelle génération ne l’a pas remplacée. Ce que le S3 contient, lui, vient d’être relu.</p>`}
       </div>`
    : '';
  return `<div class="sauvegarde-detail" id="sauvegarde-detail-${indice}" role="group" `
    + `aria-label="Sauvegarde externe de l’instantané ${echapper(nom)}">
      ${corps}${issue}${verification}
      <p class="confirmation__actions">${geste}<button type="button" class="bouton bouton--compact" data-sauvegarde-ferme>Fermer</button></p>
    </div>`;
}

// --- le suivi ---------------------------------------------------------------------------------------------------------------------

/**
 * Au bout de combien de millisecondes l'écran relit-il l'état d'un Spark ? `null` : jamais — rien n'est en route.
 *
 * Tant qu'une sauvegarde COURT, ou qu'une demande est dite proche (son heure tombe dans la minute), on relit vite : la marque d'un instantané
 * ne se fige pas pendant qu'on la regarde. Une demande qui attend dix minutes de calme, ou une reprise lointaine, se relit lentement.
 * L'horloge du navigateur ne décide rien d'autre que ce rythme ; elle ne décide d'aucune marque (§1.2).
 */
export function delaiDeSuivi(courante, maintenant = Date.now()) {
  if (!courante) return null;
  if (courante.state === 'en_cours') return 3000;
  if (!['planifiee', 'echouee'].includes(courante.state)) return null;
  const echeance = Date.parse(courante.next_attempt_at ?? '');
  if (Number.isNaN(echeance) || echeance - maintenant < 60_000) return 3000;
  return 15_000;
}

// --- la destruction d'un Spark : ce qui se perd, et ce qui reste (DAT §67.8) ---------------------------------------------------------

/** Le nom d'un « dernier instantané » : minuscules, chiffres et tirets (l'API refuse le reste), daté à la seconde, en UTC. */
export function nomDuDernierInstantane(maintenant = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const d = maintenant;
  return `dernier-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

/** Une marque en LECTURE SEULE (dans la liste de la confirmation) : la même icône et le même mot, sans bouton. */
function marqueStatique(info) {
  const m = info?.mark ? MARQUES[info.mark] : null;
  if (!m) return '';
  return `<span class="marque-sauvegarde-statique marque-sauvegarde--${m.ton}">${ICONES[m.icone]}<span>${echapper(m.libelle)}</span></span>`;
}

/**
 * Ce que la destruction d'un Spark perd, dit DANS la confirmation (§6.22, §6.23) : chaque instantané avec sa marque, et, s'il en manque,
 * « Prendre un dernier instantané et le sauvegarder » — un geste SÉPARÉ, qui n'engage pas la destruction. Quand tout est ✓, rien n'est
 * ajouté au geste destructif ; **détruire quand même reste possible**, en connaissance de cause. Rien n'est rendu tant que la destination
 * n'est pas finalisée ; chargement et erreur se disent (§6.13), sans empêcher la destruction.
 */
export function renderSauvegardeAvantSuppression(etat = SAUVEGARDE_INSTANTANES_VIDE) {
  if (etat.statut === 'idle' || etat.statut === 'loading') {
    return '<p class="confirmation__consequence" role="status">Sauvegarde externe : lecture en cours…</p>';
  }
  if (etat.statut === 'error') {
    return `<p class="confirmation__consequence" role="status">L’état de la sauvegarde externe n’a pas pu être lu : ${echapper(
      etat.erreur ?? 'erreur inconnue')}. Rien ne dit si ce Spark est sauvegardé hors de la Forge ; la suppression reste possible.</p>`;
  }
  const c = etat.coverage;
  if (!c?.destination?.visible) return '';
  const instantanes = c.snapshots ?? [];
  const manquants = instantanes.filter((i) => i.mark !== 'sauvegarde');
  const peutEnvoyer = ['saine', 'degradee'].includes(c.destination.state);
  const dernier = etat.dernier;
  const enCours = dernier?.statut === 'en_cours';

  const liste = instantanes.length
    ? `<ul class="sauvegarde-avant-suppression" aria-label="Sauvegarde externe de chaque instantané">${instantanes.map((i) =>
      `<li><span class="technique">${echapper(i.name)}</span> ${marqueStatique(i)}</li>`).join('')}</ul>`
    : '';

  let phrase;
  if (instantanes.length === 0) {
    phrase = c.last_generation
      ? `<p><strong>Aucun instantané ne subsiste.</strong> Dernière sauvegarde externe : ${quand(c.last_committed_at, (h) => h, 'date inconnue')}.</p>`
      : '<p><strong>Ce Spark n’a aucun instantané :</strong> rien de lui n’est sauvegardé hors de la Forge.</p>';
  } else if (manquants.length === 0) {
    phrase = `<p><strong>Tous ses instantanés sont sauvegardés hors de la Forge</strong>${
      quand(c.last_committed_at, (h) => ` (dernière sauvegarde le ${h})`, '')}.</p>`;
  } else {
    const n = manquants.length;
    phrase = n === 1
      ? '<p><strong>1 instantané n’est pas sauvegardé hors de la Forge :</strong> détruire ce Spark le perd.</p>'
      : `<p><strong>${n} instantanés ne sont pas sauvegardés hors de la Forge :</strong> détruire ce Spark les perd.</p>`;
  }

  const offre = (manquants.length > 0 || instantanes.length === 0) && c.status !== 'a_jour';
  let geste = '';
  if (offre && peutEnvoyer) {
    geste = `<p class="confirmation__actions"><button type="button" class="bouton" data-sauvegarde-dernier ${enCours ? 'disabled' : ''}>`
      + 'Prendre un dernier instantané et le sauvegarder</button></p>'
      + '<p class="champ__aide">Un geste à part : il ne détruit rien, et la suppression reste à engager ensuite.</p>';
  } else if (offre && c.destination.state === 'desactivee') {
    geste = '<p class="champ__aide">La destination est désactivée : rien ne peut être sauvegardé avant la suppression. '
      + '<a href="#/forge/sauvegarde">Forge → Sauvegarde</a>.</p>';
  }

  const progression = dernier
    ? `<p class="sauvegarde-avant-suppression__issue sauvegarde-avant-suppression__issue--${dernier.statut}" role="${
      dernier.statut === 'echec' ? 'alert' : 'status'}" aria-live="polite">${echapper(dernier.texte)}</p>`
    : '';
  return `<div class="sauvegarde-avant-suppression-bloc" data-sauvegarde-avant-suppression>
    <p class="confirmation__consequence"><strong>Sauvegarde externe</strong></p>${phrase}${liste}${geste}${progression}
  </div>`;
}

/**
 * Le message de sortie d'une destruction : il NOMME la dernière sauvegarde du Spark détruit, ou dit qu'il n'en avait aucune. Quand il y en a une, il OFFRE de la
 * récupérer d'un clic (SPK-166 : la deuxième des trois portes) ; quand il n'y en a pas, il n'offre rien — jamais une commande morte (§1.4).
 */
export function renderSortieSuppression(sortie) {
  if (!sortie) return '';
  const d = sortie.derniere;
  let corps;
  if (d) {
    const noms = (d.snapshots ?? []).map((n) => `<span class="technique">${echapper(n)}</span>`).join(', ');
    corps = `<p>Sa dernière sauvegarde externe reste sur le S3 : ${quand(d.committed_at, (h) => `le ${h}`, 'à une date inconnue')}, `
      + `génération <span class="technique">${echapper(d.generation)}</span>, ${echapper(formatBytes(d.size_encrypted))} chiffrés`
      + `${noms ? `, instantanés ${noms}` : ''}.</p>`
      + '<p class="champ__aide">Elle reste intacte sur la destination, quoi qu’il arrive ensuite.</p>'
      + (d.spark_id ? `<p><button type="button" class="bouton bouton--primaire bouton--compact" data-sortie-recuperer="${echapper(d.spark_id)}">Récupérer ce Spark</button></p>` : '');
  } else if (sortie.destinationVisible) {
    corps = '<p>Ce Spark n’avait <strong>aucune sauvegarde externe</strong> : rien de lui ne subsiste hors de la Forge.</p>';
  } else {
    corps = '';
  }
  return `<div class="carte bloc sortie-suppression" role="status" data-sortie-suppression>
    <p><strong>« ${echapper(sortie.nom)} » a été supprimé.</strong></p>${corps}
    <p class="confirmation__actions"><button type="button" class="bouton bouton--compact" data-sortie-ferme>Fermer</button></p>
  </div>`;
}
