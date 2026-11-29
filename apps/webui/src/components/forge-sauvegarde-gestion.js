/**
 * Les sections « Sparks sauvegardés » et « Travaux » de la fenêtre de gestion de la sauvegarde externe — l'inventaire du S3, ses gestes, la purge.
 *
 * @spec docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (la fenêtre de gestion : Sparks sauvegardés — par Forge puis par Spark : présent ou absent ici,
 *       dernière génération, couverture, anciennes générations conservées et ce qu'elles portent seules, octets retenus ; Travaux — génération en cours,
 *       file, échecs récents avec causes et prochaine tentative ; la purge : confirmation DANS LE FLUX qui nomme ce qui disparaît, frappe du nom du Spark,
 *       mot de passe de garde ; le bandeau « N Sparks sauvegardés ne sont pas sur cette Forge » ; chargement, vide, erreur par section, la dernière lecture
 *       datée gardée) · docs/DESIGN_SYSTEM.md §1.5 (la couleur ne porte pas seule), §6.13 (états d'une vue), §6.19, §6.22, §6.23 (la frappe du nom),
 *       §6.27 (une fenêtre, des sections) · docs/DESIGN_SYSTEM_APP.md SPK-DS-10, SPK-DS-17, SPK-DS-26, SPK-DS-56, SPK-DS-58 · docs/manuel/M15-sauvegarde-externe.md
 *
 * Des fonctions pures : des chaînes HTML, sans horloge ni réseau. **L'écran ne décide d'aucune règle** : l'inventaire, la couverture, les générations
 * conservées et ce qu'elles portent seules viennent du service ; le nom frappé et le mot de passe sont REFUSÉS par le serveur, pas seulement ici — le bouton
 * désactivé n'est qu'une aide (CLAUDE.md §10).
 */

import { badge, date, echapper, avertissement, renderRapport } from './forge-sauvegarde.js';
import { formatBytes } from './tokens.js';

/** Les deux lectures de la fenêtre : l'inventaire du S3 et les travaux. `donnees` garde la DERNIÈRE lecture réussie quand la suivante échoue (§67.10). */
export const LECTURE_VIDE = { statut: 'idle', donnees: null, erreur: null };

/** Ce que la fenêtre retient d'un geste en cours : la confirmation de purge ouverte, les vérifications rendues, les listes dépliées. */
export const GESTION_VIDE = { purge: null, verifs: {}, ouverts: {} };

const CAUSES = {
  envoi: 'l’envoi vers le S3 a échoué', permission_ecriture: 'le S3 refuse l’écriture', integrite: 'la taille relue n’est pas celle qui a été envoyée',
  destination: 'la destination ne peut pas recevoir la sauvegarde', export: 'l’export du disque a échoué', instance_absente: 'le Spark n’existe plus dans Incus',
  interne: 'erreur interne de la Forge', espace: 'pas assez d’espace sur la Forge', dechiffrement: 'l’export ne se déchiffre pas', empreinte: 'l’empreinte n’est pas celle du manifeste',
  manifeste: 'le manifeste est absent ou illisible', export_absent: 'l’objet d’export a disparu du S3',
};
const cause = (c) => (c ? `${CAUSES[c] ?? c} (<span class="technique">${echapper(c)}</span>)` : 'cause inconnue');

const taille = (octets) => (typeof octets === 'number' ? echapper(formatBytes(octets)) : 'taille inconnue');
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

// --- Sparks sauvegardés ------------------------------------------------------------------------------------------------------------

const COUVERTURES = {
  a_jour: ['success', 'À jour'], en_retard: ['accent', 'En retard'], jamais: ['accent', 'Jamais sauvegardé'],
};

/** Ce que la purge de `generation` (ou de toutes) fait disparaître : les instantanés qui ne figureront plus dans AUCUNE génération restante. */
export function instantanesPerdus(spark, generation = null) {
  const completes = spark.generations.filter((g) => g.complete || g.snapshots);
  const visees = generation ? completes.filter((g) => g.id === generation) : completes;
  const restantes = generation ? completes.filter((g) => g.id !== generation) : [];
  const gardes = new Set(restantes.flatMap((g) => g.snapshots ?? []));
  return [...new Set(visees.flatMap((g) => g.snapshots ?? []))].filter((n) => !gardes.has(n)).sort();
}

function ligneGeneration(spark, g, purgeable) {
  const etiquettes = [];
  if (!g.complete) etiquettes.push(badge('danger', g.incomplete_cause === 'export' ? 'Incomplète : export disparu du S3' : 'Incomplète : sans manifeste'));
  else if (g.id === spark.last) etiquettes.push(badge('brand', 'Dernière'));
  else if (g.kept) etiquettes.push(badge('accent', 'Ancienne, conservée'));
  if (g.deep) {
    etiquettes.push(g.deep.ok
      ? badge('success', 'Vérifiée en profondeur : conforme')
      : badge('danger', `Vérifiée en profondeur : écart (${g.deep.cause ?? 'cause inconnue'})`));
  }
  const seuls = g.kept && Array.isArray(g.carries_alone) && g.carries_alone.length
    ? `<p class="champ__aide">Porte seule : ${g.carries_alone.map((n) => `<span class="technique">${echapper(n)}</span>`).join(', ')}${
      g.retained_bytes ? ` — retient ${echapper(formatBytes(g.retained_bytes))}` : ''}.</p>`
    : '';
  const profonde = g.deep ? `<p class="champ__aide">Vérifiée en profondeur le ${date(g.deep.at, '')}.</p>` : '';
  const geste = purgeable
    ? `<button type="button" class="bouton bouton--compact" data-gestion-purger="${echapper(spark.spark_id)}" data-generation="${echapper(g.id)}" `
      + `aria-label="Purger la génération ${echapper(g.id)} de ${echapper(spark.name)}">Purger</button>`
    : '';
  return `<li class="sauvegarde-generation">
    <p><span class="technique">${echapper(g.id)}</span> — ${g.committed_at ? date(g.committed_at, '') : 'sans date : le manifeste manque'} — ${g.export_size === null || g.export_size === undefined ? 'sans export' : taille(g.export_size)}
      ${etiquettes.join(' ')}</p>${seuls}${profonde}${geste}</li>`;
}

function blocPurge(spark, purge) {
  const perdus = instantanesPerdus(spark, purge.generation);
  const cible = purge.generation ? `la génération <span class="technique">${echapper(purge.generation)}</span>` : 'TOUTES les sauvegardes';
  const nombre = purge.generation ? '1 génération' : pluriel(spark.generations.filter((g) => g.complete).length, 'génération', 'générations');
  const correspond = purge.frappe === spark.name;
  const refus = purge.refus ? `<div class="refus" role="alert"><p><strong>${echapper(purge.refus)}</strong></p></div>` : '';
  return `<div class="confirmation" role="group" aria-label="Confirmer la purge de ${echapper(spark.name)}">
    <p><strong>Purger ${cible} de « ${echapper(spark.name)} » ?</strong></p>
    <p class="confirmation__consequence">Détruit <strong>définitivement</strong> ${nombre} sur le S3 — le manifeste, puis l’export. Il n’y a pas de corbeille.
    Aucune autre sauvegarde n’est redemandée : c’est vous qui le voulez.</p>
    <p class="confirmation__consequence">${perdus.length
      ? `Ces instantanés ne seront plus sauvegardés <strong>nulle part</strong> : ${perdus.map((n) => `<span class="technique">${echapper(n)}</span>`).join(', ')}.`
      : 'Chaque instantané concerné figure dans une autre sauvegarde, ou aucun n’est connu : rien ne devient introuvable.'}</p>
    <div class="champ">
      <label for="purge-nom">Frappez <strong>${echapper(spark.name)}</strong> pour confirmer</label>
      <input class="controle" id="purge-nom" type="text" autocomplete="off" spellcheck="false" data-frappe-purge value="${echapper(purge.frappe)}">
      <p class="champ__aide" id="purge-aide" role="status">${correspond ? 'Le nom correspond.' : 'Le nom n’est pas encore celui du Spark : la purge n’est pas engageable.'}</p>
    </div>
    <div class="champ">
      <label for="purge-mot">Mot de passe de la sauvegarde</label>
      <input class="controle" id="purge-mot" type="password" autocomplete="off" data-mot-purge>
      <p class="champ__aide">Exigé à chaque geste. <strong>Cette purge est journalisée et notifiée</strong> hors bande.</p>
    </div>
    ${refus}
    <p class="confirmation__actions">
      <button type="button" class="bouton bouton--destructif" data-gestion-purge-confirme aria-describedby="purge-aide" ${correspond && !purge.occupee ? '' : 'disabled'}>Purger définitivement</button>
      <button type="button" class="bouton" data-gestion-purge-annule>Annuler</button>
    </p>
  </div>`;
}

function blocVerification(v) {
  if (!v) return '';
  const simple = v.simple
    ? `<div class="sauvegarde-spark__verif" aria-live="polite">
         <p><strong>Vérification</strong> — ${v.simple.ok ? badge('success', 'Conforme') : badge('danger', 'Écart constaté')} <span class="champ__aide">${date(v.simple.at, '')}</span></p>
         ${renderRapport({ verdicts: v.simple.lines }, { libelle: 'Vérifications de la sauvegarde, de G1 à G5' })}
       </div>`
    : '';
  const profonde = v.profonde ? `<p class="champ__aide" role="status">${echapper(v.profonde)}</p>` : '';
  const issue = v.issue ? `<p class="${v.issue.ton === 'danger' ? 'refus' : 'champ__aide'}" role="${v.issue.ton === 'danger' ? 'alert' : 'status'}">${echapper(v.issue.texte)}</p>` : '';
  return `${simple}${profonde}${issue}`;
}

/** Le registre tient une sauvegarde pour valide, le S3 n'en porte aucune complète : l'écart est DIT — la couverture est dérivée du registre (SPK-164), pas du S3. */
function ecartAvecLeRegistre(spark) {
  if (!spark.coverage || spark.coverage.status === 'jamais' || spark.last) return '';
  return `<p class="champ__aide" role="status"><strong>Le registre de la Forge tient une sauvegarde pour valide, mais le S3 n’en porte aucune complète.</strong>
    Lancez « Vérifier » pour voir ce qui manque, puis « Sauvegarder maintenant » depuis l’onglet Instantanés du Spark.</p>`;
}

function blocSpark(spark, forge, gestion) {
  const ici = forge.own;
  const presence = spark.present ? badge('neutral', 'Présent ici') : badge('accent', 'Absent d’ici');
  const couv = spark.coverage ? COUVERTURES[spark.coverage.status] : null;
  const couverture = couv
    ? badge(couv[0], spark.coverage.status === 'en_retard' ? `En retard : ${pluriel(spark.coverage.late_snapshots, 'instantané', 'instantanés')}` : couv[1])
    : '';
  const completes = spark.generations.filter((g) => g.complete);
  const incompletes = spark.generations.length - completes.length;
  const derniere = spark.generations.find((g) => g.id === spark.last);
  const v = gestion.verifs?.[spark.name] ?? null;
  const occupe = Boolean(v?.occupe) || Boolean(gestion.purge?.occupee);
  // SPK-166 : « Récupérer » n'est offert que s'il y a quelque chose à récupérer — une sauvegarde COMPLÈTE (§1.4 : jamais une commande morte). Le bouton dit ce qui se
  // passe : un Spark déjà là devient une COPIE. Pour une AUTRE Forge, la clé se demande dans la modale.
  const recuperer = spark.last
    ? `<button type="button" class="bouton bouton--compact" data-gestion-recuperer="${echapper(spark.spark_id)}" data-forge="${echapper(forge.uid)}" `
      + `aria-label="Récupérer « ${echapper(spark.name)} » depuis sa dernière sauvegarde" ${occupe ? 'disabled' : ''}>${spark.present ? 'Récupérer une copie' : 'Récupérer'}</button>`
    : '';
  const gestes = ici
    ? `<p class="actions-section">${recuperer}${spark.present
      ? `<button type="button" class="bouton bouton--compact" data-gestion-verifier="${echapper(spark.name)}" ${occupe ? 'disabled' : ''}>Vérifier</button>
         <button type="button" class="bouton bouton--compact" data-gestion-profonde="${echapper(spark.name)}" ${occupe ? 'disabled' : ''}>Vérifier en profondeur</button>`
      : ''}
         <button type="button" class="bouton bouton--compact" data-gestion-purger="${echapper(spark.spark_id)}" aria-label="Purger les sauvegardes de ${echapper(spark.name)}">Purger…</button></p>`
    : `<p class="champ__aide">Lue depuis cette Forge, jamais modifiée : une Forge ne purge que ses propres sauvegardes.</p>${recuperer ? `<p class="actions-section">${recuperer}</p>` : ''}`;
  const ouvert = Boolean(gestion.ouverts?.[spark.spark_id]);
  const purge = gestion.purge && gestion.purge.spark_id === spark.spark_id ? blocPurge(spark, gestion.purge) : '';
  return `<li class="sauvegarde-spark" data-sauvegarde-spark="${echapper(spark.spark_id)}">
    <p class="sauvegarde-spark__titre"><strong class="technique">${echapper(spark.name)}</strong> ${presence} ${couverture}</p>
    <dl class="definitions">
      <div class="def"><dt>Dernière sauvegarde</dt><dd>${derniere ? `${date(derniere.committed_at, '')} · ${taille(derniere.export_size)}` : 'Aucune sauvegarde complète.'}</dd></div>
      <div class="def"><dt>Générations</dt><dd>${pluriel(completes.length, 'complète', 'complètes')}${incompletes ? `, ${pluriel(incompletes, 'incomplète', 'incomplètes')} (manifeste ou export manquant)` : ''} — ${taille(spark.bytes)} sur le S3</dd></div>
      ${spark.retained_bytes ? `<div class="def"><dt>Octets retenus</dt><dd>${echapper(formatBytes(spark.retained_bytes))} par des instantanés qui n’existent plus ici</dd></div>` : ''}
    </dl>
    <details class="repli" data-gestion-details="${echapper(spark.spark_id)}" ${ouvert ? 'open' : ''}>
      <summary>${pluriel(spark.generations.length, 'génération', 'générations')}</summary>
      <ul class="sauvegarde-generations">${[...spark.generations].reverse().map((g) => ligneGeneration(spark, g, ici)).join('')}</ul>
    </details>
    ${ecartAvecLeRegistre(spark)}${gestes}${blocVerification(v)}${purge}
  </li>`;
}

function blocForge(forge, gestion) {
  const titre = forge.own
    ? `Cette Forge${forge.hostname ? ` : ${echapper(forge.hostname)}` : ''}`
    : `Une autre Forge${forge.hostname ? ` : ${echapper(forge.hostname)}` : ''}`;
  return `<div class="sauvegarde-forge">
    <h3>${titre} <span class="champ__aide technique">${echapper(forge.uid)}</span></h3>
    ${forge.sparks.length
      ? `<ul class="sauvegarde-sparks">${forge.sparks.map((s) => blocSpark(s, forge, gestion)).join('')}</ul>`
      : '<p class="absence">Aucun Spark sauvegardé par cette Forge.</p>'}
  </div>`;
}

/**
 * La section « Sparks sauvegardés » : le bandeau, la date de la dernière lecture et son geste, puis chaque Forge et chaque Spark.
 * Chargement, vide et erreur se disent ; une erreur garde la dernière lecture datée (§67.10).
 */
export function renderSparksSauvegardes(inv = LECTURE_VIDE, gestion = GESTION_VIDE, { actif = true } = {}) {
  const entete = '<h2 id="titre-sauvegarde-sparks">Sparks sauvegardés</h2>';
  const d = inv.donnees;
  if (!d && (inv.statut === 'idle' || inv.statut === 'loading')) {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-sparks" aria-busy="true">${entete}<p class="absence" role="status">Lecture du S3 en cours…</p></section>`;
  }
  if (!d && inv.statut === 'error') {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-sparks">${entete}<p class="refus" role="alert">${echapper(inv.erreur)}</p>
      <p class="champ__aide">Aucune lecture réussie n’est gardée : rien ne peut être montré de ce que le S3 contient.</p>
      <p class="actions-section"><button type="button" class="bouton bouton--compact" data-gestion-inventaire>Relire le S3</button></p></section>`;
  }
  if (!d || !d.read_at) {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-sparks">${entete}
      <p class="absence">${actif ? 'Le S3 n’a pas encore été lu.' : 'La destination est désactivée : le S3 n’est pas relu, et aucune lecture n’est gardée.'}</p></section>`;
  }
  const erreur = inv.statut === 'error'
    ? `<div class="refus" role="alert"><p><strong>${echapper(inv.erreur)}</strong></p><p>La dernière lecture réussie est montrée ci-dessous, avec sa date.</p></div>` : '';
  // L'issue d'un geste de SECTION (une purge : le bloc du Spark n'existe plus quand elle a réussi) se dit au niveau de la section, jamais sous un bloc disparu.
  const issue = gestion.issue
    ? `<p class="${gestion.issue.ton === 'danger' ? 'refus' : 'sauvegarde-issue'}" role="${gestion.issue.ton === 'danger' ? 'alert' : 'status'}">${echapper(gestion.issue.texte)}</p>` : '';
  // SPK-166 : le bandeau est une porte de la récupération — il OFFRE de voir les Sparks absents (le focus va au premier « Récupérer »), il ne promet plus rien.
  const absents = d.forges.flatMap((f) => f.sparks).filter((s) => !s.present && s.last);
  const bandeau = d.missing_here > 0
    ? avertissement(`${pluriel(d.missing_here, 'Spark sauvegardé n’est pas sur cette Forge', 'Sparks sauvegardés ne sont pas sur cette Forge')}.`,
      'Leurs sauvegardes restent sur la destination : « Récupérer » les remet sur cette Forge, arrêtés.',
      absents.length ? '<p><button type="button" class="bouton bouton--compact" data-gestion-vers-absents>Voir les Sparks absents</button></p>' : '')
    : '';
  const corps = d.forges.length
    ? d.forges.map((f) => blocForge(f, gestion)).join('')
    : '<p class="absence">Aucune sauvegarde sur la destination : rien n’a encore été envoyé, ou tout a été purgé.</p>';
  return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-sparks">${entete}
    <p class="champ__aide">${inv.statut === 'loading' ? 'Relecture du S3 en cours… ' : ''}Lu sur le S3 le ${date(d.read_at, '')} — ${pluriel(d.totals.generations, 'génération', 'générations')},
      ${echapper(formatBytes(d.totals.bytes))}. Les noms de Spark apparaissent en clair dans les clés d’objets du S3 ; le contenu, lui, est chiffré.
      ${actif ? '<button type="button" class="bouton bouton--compact" data-gestion-inventaire>Relire le S3</button>' : ''}</p>
    ${issue}${bandeau}${erreur}${corps}</section>`;
}

// --- Travaux ------------------------------------------------------------------------------------------------------------------------

const NOMS = { generation: 'Sauvegarde', verification_profonde: 'Vérification en profondeur' };
const ETAPES = { preparation: 'préparation', export: 'export du disque', envoi: 'envoi vers le S3', validation: 'validation' };
const titreTravail = (t) => `${NOMS[t.kind] ?? echapper(t.kind)} de « ${echapper(t.spark ?? 'Spark inconnu')} »`;

function ligneIssue(t) {
  const marque = t.ok ? badge('success', 'Réussie') : badge('danger', 'Échec');
  let detail = '';
  if (t.kind === 'verification_profonde') {
    detail = t.ok ? `Conforme — ${taille(t.bytes)} relus.` : `Écart : ${cause(t.cause)}. ${echapper(t.message ?? '')}`;
  } else if (t.ok) {
    detail = `${taille(t.bytes)} chiffrés.`;
  } else {
    detail = `${cause(t.cause)}. ${echapper(t.message ?? '')}${t.next_attempt_at ? ` Prochaine tentative : ${date(t.next_attempt_at, '')}.` : ''}`;
  }
  return `<li><p><strong>${titreTravail(t)}</strong> ${marque} <span class="champ__aide">${date(t.at, '')}</span></p><p>${detail}</p></li>`;
}

/** La section « Travaux » : ce qui court (étape, octets), ce qui attend (heure, essais, dernière cause, « Réessayer maintenant »), les issues récentes. */
export function renderTravaux(lecture = LECTURE_VIDE, { actif = true, issue = null } = {}) {
  const entete = '<h2 id="titre-sauvegarde-travaux">Travaux</h2>';
  const d = lecture.donnees;
  if (!d && (lecture.statut === 'idle' || lecture.statut === 'loading')) {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-travaux" aria-busy="true">${entete}<p class="absence" role="status">Lecture des travaux…</p></section>`;
  }
  if (!d) {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-travaux">${entete}<p class="refus" role="alert">${echapper(lecture.erreur)}</p></section>`;
  }
  const erreur = lecture.statut === 'error' ? `<div class="refus" role="alert"><p><strong>${echapper(lecture.erreur)}</strong></p><p>La dernière lecture réussie est montrée.</p></div>` : '';
  const courent = d.running.length
    ? `<h3>En cours</h3><ul class="sauvegarde-travaux">${d.running.map((t) => {
      const octets = t.progress ? (t.progress.bytes_sent ?? t.progress.bytes_read) : null;
      return `<li><p><strong>${titreTravail(t)}</strong> ${badge('neutral', 'En cours')}</p>
        <p role="status" aria-live="polite">${t.kind === 'verification_profonde' ? 'Lecture et déchiffrement de l’export' : `Étape : ${echapper(ETAPES[t.step] ?? t.step ?? 'inconnue')}`}${
          typeof octets === 'number' ? ` — ${echapper(formatBytes(octets))} ${t.kind === 'verification_profonde' ? 'lus' : 'envoyés'}` : ''}.
        <span class="champ__aide">Démarré ${t.started_at ? date(t.started_at, '') : 'à une heure non relevée'}.</span></p></li>`;
    }).join('')}</ul>` : '';
  const attendent = d.queued.length
    ? `<h3>En attente</h3><ul class="sauvegarde-travaux">${d.queued.map((t) => `<li><p><strong>${titreTravail(t)}</strong> ${badge('accent', 'En attente')}</p>
        <p>Prévu vers ${date(t.not_before, 'une heure inconnue')}${t.attempts ? ` — ${pluriel(t.attempts, 'tentative', 'tentatives')} déjà` : ''}${
          t.last_error ? ` — dernière cause : ${cause(t.last_error)}` : ''}.</p>
        ${actif && t.kind === 'generation' && t.spark ? `<button type="button" class="bouton bouton--compact" data-travail-reessayer="${echapper(t.spark)}">Réessayer maintenant</button>` : ''}</li>`).join('')}</ul>` : '';
  const recents = d.recent.length
    ? `<h3>Issues récentes</h3><ul class="sauvegarde-travaux">${d.recent.map(ligneIssue).join('')}</ul>` : '';
  const vide = !courent && !attendent && !recents
    ? '<p class="absence">Aucun travail en cours, en attente ou récent.</p>' : (!courent && !attendent ? '<p class="absence">Aucun travail en cours ni en attente.</p>' : '');
  const geste = issue ? `<p class="${issue.ton === 'danger' ? 'refus' : 'champ__aide'}" role="${issue.ton === 'danger' ? 'alert' : 'status'}">${echapper(issue.texte)}</p>` : '';
  return `<section class="carte bloc" aria-labelledby="titre-sauvegarde-travaux">${entete}${erreur}${geste}${vide}${courent}${attendent}${recents}</section>`;
}
