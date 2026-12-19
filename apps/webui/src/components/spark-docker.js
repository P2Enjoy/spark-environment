/**
 * L'onglet Docker d'un Spark, en lecture seule.
 *
 * @spec docs/BACKLOG.md#SPK-44 · docs/DAT.md §37.6 (l'onglet en lecture),
 *       §37.6 bis (le contrat) · docs/DESIGN_SYSTEM_APP.md SPK-DS-05 (deux
 *       origines de mesure ne partagent pas une jauge) ·
 *       docs/DESIGN_SYSTEM.md §6.14 (tableau), §6.13 (états d'une vue),
 *       §14.5 (nommer une absence), §14.6, §14.7, §1.4 (pas de commande morte)
 * @spec docs/BACKLOG.md#SPK-132 · docs/DAT.md §37.7.5 (recréer un conteneur de
 *       pile Compose) · docs/DESIGN_SYSTEM_APP.md SPK-DS-35 — pour le geste
 *       `recreate`, sa confirmation, et les lignes « Pile Compose » de
 *       l'inspection
 * @spec docs/BACKLOG.md#SPK-211 (tranche C) · docs/DAT.md §43.7 bis.3 (le repère
 *       « À recréer »), §43.7 bis.4 (« Recréer » sur la ligne, « Recréer les N »)
 *       · docs/DESIGN_SYSTEM.md §6.8 (la pastille porte sa sortie) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-65 — pour `repere`, `bandeauRecreation`
 *       et la colonne des gestes de la liste
 *
 * La liste ne porte qu'UN geste, et seulement sur un conteneur à recréer : la
 * sortie de son repère (§6.8). Les autres gestes (SPK-45) vivent sur le
 * conteneur ouvert, où l'on sait ce qu'on touche.
 *
 * SPK-DS-05 : les mesures affichées viennent de Docker, **à l'intérieur** de la
 * cellule, et se comparent à ce que la cellule voit d'elle-même. Elles ne sont
 * jamais mises dans la même jauge que celles du Spark, qui viennent du runtime
 * et se comparent à ses quotas. Chacune est donc écrite avec son référentiel.
 */

import {
  A_RECREER, INDETERMINE, RECREATION_VIDE, aRecreer, motifRepere, noteGel,
  renderAvancement, renderConfirmation,
} from './recreation.js';

/** Le même jeton que l'hôte console rend (apps/webui/host/docker.js). */
const CONTENEUR_INCONNU = 'conteneur_inconnu';

/**
 * Les gestes du §37.7, dans l'ordre où on les emploie.
 *
 * L'effet est écrit ICI comme il l'est dans l'hôte console : l'écran doit
 * pouvoir composer sa confirmation sans avoir d'abord interrogé la Forge, sinon
 * la confirmation arriverait après le clic qu'elle est censée précéder.
 *
 * `quand` reçoit l'état ET l'inspection : « Recréer » (SPK-132, §37.7.5) ne
 * dépend pas de l'état, mais de ce que Compose sait du conteneur.
 */
export const GESTES = [
  { cle: 'start', libelle: 'Démarrer', destructif: false,
    quand: (etat) => etat !== 'running',
    effet: (nom) => `Le conteneur « ${nom} » sera relancé.` },
  { cle: 'restart', libelle: 'Redémarrer', destructif: false,
    quand: (etat) => etat === 'running',
    effet: (nom) => `« ${nom} » s’arrête puis repart. Le service qu’il rend est `
      + `interrompu le temps du redémarrage.` },
  // SPK-132 · §37.7.5 · SPK-DS-35 : seulement sur un conteneur de pile Compose,
  // qu'il tourne ou non ; destructif, parce qu'il SUPPRIME le conteneur. La
  // confirmation nomme le fichier d'après lequel il est refait — tel qu'il est
  // aujourd'hui.
  { cle: 'recreate', libelle: 'Recréer', destructif: true,
    quand: (_etat, detail) => Boolean(detail?.compose),
    effet: (nom, detail) => `« ${nom} » est supprimé puis recréé d’après `
      + `${(detail?.compose?.configFiles ?? []).join(', ') || 'son fichier de composition'}, `
      + `tel qu’il est aujourd’hui : il relit /etc/spark/env et /run/spark/secrets`
      + `${detail?.state === 'running' ? '' : ', puis il est démarré'}. Le service `
      + `est interrompu le temps de la recréation, et ce que le conteneur avait `
      + `écrit hors de ses volumes est perdu.` },
  { cle: 'stop', libelle: 'Arrêter', destructif: false,
    quand: (etat) => etat === 'running',
    effet: (nom) => `La production servie par « ${nom} » s’interrompt. Le `
      + `conteneur reçoit d’abord une demande d’arrêt, puis il est tué au bout `
      + `de 10 secondes s’il ne s’est pas arrêté.` },
  { cle: 'kill', libelle: 'Tuer', destructif: true,
    quand: (etat) => etat === 'running',
    effet: (nom) => `« ${nom} » est tué IMMÉDIATEMENT, sans demande d’arrêt : `
      + `ce qu’il était en train d’écrire est perdu.` },
];

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** État de l'écran. `null` tant que rien n'a été relevé. */
export const DOCKER_VIDE = {
  status: 'chargement',   // 'chargement' | 'pret' | 'erreur'
  releve: null,           // { state, containers, titre, detail }
  erreur: null,
  // §37.6 ter : l'inspection et les journaux sont DEMANDÉS. `null` tant qu'on
  // n'a ouvert aucun conteneur — la sortie peut peser des mégaoctets, et
  // personne ne lit dix journaux à la fois.
  ouvert: null,           // le nom du conteneur ouvert
  detail: null,           // 'en-cours' | l'inspection rendue
  journaux: null,         // 'en-cours' | { lines, truncated, tail }
  // SPK-45 : le geste en cours de confirmation, puis son issue.
  confirme: null,         // la clé du geste dont la confirmation est ouverte
  enCours: null,          // la clé du geste parti, tant qu'il n'est pas revenu
  issue: null,            // { state, titre, detail, refus }
  // SPK-211 · §43.7 bis.4 : « Recréer » sur la ligne et « Recréer les N ».
  recreation: RECREATION_VIDE,
};

/** L'état d'un conteneur, dit en français (§14.7). */
const ETATS_CONTENEUR = {
  running: { libelle: 'en marche', token: 'success' },
  exited: { libelle: 'arrêté', token: 'neutral' },
  created: { libelle: 'créé', token: 'neutral' },
  paused: { libelle: 'en pause', token: 'accent' },
  restarting: { libelle: 'redémarre', token: 'accent' },
  dead: { libelle: 'mort', token: 'danger' },
};

/**
 * Le repère « À recréer » d'un conteneur (§43.7 bis.3), ou ce qui le remplace.
 *
 * Accent et non danger : le conteneur tourne, il n'a simplement pas encore la
 * valeur actuelle — c'est un écart à corriger, pas une panne (§6.8). Un état non
 * vérifié se DIT (§14.6), jamais « à jour » par défaut ; l'état ordinaire ne fait
 * pas de bruit.
 */
function repere(c) {
  if (c.env?.state === A_RECREER) {
    return `<span class="badge badge--accent">À recréer</span>
      <span class="note">${echapper(motifRepere(c.env))}</span>`;
  }
  if (c.env?.state === INDETERMINE) {
    return '<span class="note">environnement non vérifié</span>';
  }
  return '';
}

function ligneConteneur(c, gele) {
  const etat = ETATS_CONTENEUR[c.state] ?? { libelle: c.state || 'inconnu', token: 'neutral' };
  // §14.6 : une mesure absente ne devient pas zéro. Elle se NOMME.
  const cpu = c.cpu ?? null;
  const memoire = c.memory ?? null;
  const recreer = c.env?.state === A_RECREER;
  return `<tr data-conteneur-ligne="${echapper(c.name)}">
    <td><strong>${echapper(c.name)}</strong>
      <span class="technique" title="${echapper(c.image)}">${echapper(c.image)}</span></td>
    <td><span class="badge badge--${etat.token}">${echapper(etat.libelle)}</span>
      <span class="note">${echapper(c.status)}</span>${repere(c)}</td>
    <td>${cpu ? `<span class="technique">${echapper(cpu)}</span>`
      : '<span class="absence-cellule">non mesuré</span>'}</td>
    <td>${memoire ? `<span class="technique">${echapper(memoire)}</span>`
      : '<span class="absence-cellule">non mesuré</span>'}</td>
    <td>${c.ports
      ? `<span class="technique">${echapper(c.ports)}</span>`
      : ''}</td>
    <td><div class="formulaire__actions"><button type="button" class="bouton bouton--compact"
                data-docker="ouvrir" data-conteneur="${echapper(c.name)}"
                aria-label="Inspecter ${echapper(c.name)}">
      Inspecter</button>${recreer ? `
      <button type="button" class="bouton bouton--compact bouton--destructif"
              data-recreation="un" data-conteneur="${echapper(c.name)}"
              aria-label="Recréer ${echapper(c.name)}"
              ${gele ? 'disabled aria-describedby="gel-recreation-docker"' : ''}>
        Recréer</button>` : ''}</div></td>
  </tr>`;
}

/**
 * Au-dessus de la liste : combien n'ont pas l'environnement actuel, et le geste
 * qui les recrée tous (§43.7 bis.4) — puis sa confirmation et son avancement,
 * à la même place (§6.22).
 */
function bandeauRecreation(conteneurs, etat, spark) {
  const gele = Boolean(spark?.protected);
  const recreation = etat.recreation ?? RECREATION_VIDE;
  const enRetard = conteneurs.filter((c) => c.env?.state === A_RECREER);
  const raisons = [...new Set(conteneurs.filter((c) => c.env?.state === INDETERMINE)
    .map((c) => c.env.reason).filter(Boolean))];
  const confirmation = renderConfirmation(recreation, { cle: 'docker', protege: gele });
  const avancement = renderAvancement(recreation, { cle: 'docker' });
  const n = enRetard.length;
  const bandeau = n && !confirmation && !recreation.enCours
    ? `<div class="avertissement" role="status" data-recreation-bandeau="docker">
        <p><strong>${n} conteneur(s) n’ont pas encore l’environnement actuel</strong> :
          ${echapper(enRetard.map((c) => c.name).join(', '))}. Ni un redémarrage, ni
          le temps ne leur font relire leurs fichiers d’environnement ; les recréer, si.</p>
        <p class="formulaire__actions"><button type="button"
          class="bouton bouton--compact bouton--destructif" data-recreation="tous"
          ${gele ? 'disabled aria-describedby="gel-recreation-docker"' : ''}>
          Recréer les ${n}</button></p>
      </div>`
    : '';
  // §14.6 : un repère non vérifié dit POURQUOI, une fois pour tous.
  const indetermine = raisons.length
    ? `<p class="note">Environnement non vérifié : ${echapper(raisons.join(' '))}</p>`
    : '';
  const gel = gele && (n || confirmation) ? noteGel('docker') : '';
  return avancement + bandeau + confirmation + (confirmation ? '' : gel) + indetermine;
}

export function renderDocker(spark, etat = DOCKER_VIDE) {
  if (!spark) return '';

  // §5.4, point 2 : une surface a UN sujet. Le conteneur ouvert remplace la
  // liste plutôt que de s'empiler dessous — sinon l'écran en porte deux, et on
  // ne sait plus lequel fait foi.
  if (etat.ouvert) return renderConteneur(etat, spark);

  const entete = `<h2 id="titre-docker">Docker</h2>`;

  if (etat.status === 'chargement') {
    return `
<section class="carte bloc" aria-labelledby="titre-docker">
  ${entete}
  <p class="note" role="status" aria-busy="true">Lecture de ce qui tourne dans ce Spark…</p>
</section>`;
  }

  if (etat.status === 'erreur') {
    return `
<section class="carte bloc" aria-labelledby="titre-docker">
  ${entete}
  <div class="refus" role="alert"><p>${echapper(etat.erreur ?? '')}</p></div>
</section>`;
  }

  const releve = etat.releve;
  const conteneurs = releve?.containers ?? [];

  // §6.13 et §14.5 : chaque absence est NOMMÉE, aucune n'est rendue par un
  // tableau vide. Un tableau sans ligne ne dit pas si Docker manque, si son
  // moteur est muet, ou s'il n'y a simplement rien à montrer.
  if (!conteneurs.length) {
    return `
<section class="carte bloc" aria-labelledby="titre-docker">
  ${entete}
  <p class="absence"><strong>${echapper(releve?.titre ?? 'Rien à afficher')}</strong></p>
  <p class="note">${echapper(releve?.detail ?? '')}</p>
</section>`;
  }

  return `
<section class="carte bloc" aria-labelledby="titre-docker">
  ${entete}
  <p class="note">Ce que Docker rapporte <strong>depuis l’intérieur</strong> de la
  cellule. Ces mesures se comparent à ce que la cellule voit d’elle-même, jamais
  aux quotas du Spark — ce sont deux référentiels différents.</p>
  ${bandeauRecreation(conteneurs, etat, spark)}
  <div class="table-defilante">
    <table>
      <thead>
        <tr><th>Conteneur</th><th>État</th><th>Processeur</th><th>Mémoire</th>
            <th>Ports</th><th><span class="sr-only">Inspection</span></th></tr>
      </thead>
      <tbody>${conteneurs.map((c) => ligneConteneur(c, Boolean(spark?.protected))).join('')}</tbody>
    </table>
  </div>
  <p class="note">Relevé toutes les cinq secondes tant que cet onglet est ouvert,
  et <strong>arrêté</strong> dès que vous le quittez.</p>
</section>`;
}

/** L'état d'un conteneur ouvert, dit en français (§14.7). */
const ETATS_DETAIL = {
  running: 'en marche', exited: 'arrêté', created: 'créé',
  paused: 'en pause', restarting: 'redémarre', dead: 'mort',
};

function definitions(paires) {
  const lignes = paires.filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([cle, valeur, technique]) => `<div class="def"><dt>${echapper(cle)}</dt>
      <dd>${technique ? `<span class="technique">${echapper(valeur)}</span>`
        : echapper(valeur)}</dd></div>`);
  return lignes.length ? `<div class="definitions">${lignes.join('')}</div>` : '';
}

/**
 * Le conteneur ouvert : son identité, ses réseaux, ses montages, ses journaux.
 *
 * @spec docs/BACKLOG.md#SPK-44 · docs/DAT.md §37.6 ter ·
 *       docs/DESIGN_SYSTEM.md §6.13, §14.5, §14.6, §6.27
 */
/**
 * Les gestes offerts sur le conteneur ouvert (SPK-45, §37.7.2, §37.7.3).
 *
 * Sous gel, ils sont PRÉSENTS, désactivés et expliqués — le §1.4 interdit une
 * commande morte, et un bouton désactivé n'en est pas une : il apprend que le
 * geste existe et pourquoi il ne part pas. Le faire disparaître laisserait croire
 * que le produit ne sait pas arrêter un conteneur.
 */
function gestes(etat, spark) {
  const d = etat.detail;
  // Tant que l'inspection n'est pas revenue, on ne sait pas ce qui est offert.
  if (!d || d === 'en-cours' || d.state === CONTENEUR_INCONNU || d.titre) return '';

  const gele = Boolean(spark?.protected);
  const offerts = GESTES.filter((g) => g.quand(d.state, d));
  if (!offerts.length) return '';

  const boutons = offerts.map((g) => `<button type="button"
      class="bouton bouton--compact${g.destructif ? ' bouton--destructif' : ''}"
      data-geste="${echapper(g.cle)}" data-conteneur="${echapper(etat.ouvert)}"
      ${gele ? 'disabled aria-describedby="gel-conteneur"' : ''}>
      ${echapper(g.libelle)}</button>`).join('');

  const explication = gele
    ? `<p class="avertissement" id="gel-conteneur" role="note">
         <strong>Ce Spark est protégé.</strong> Levez la protection sur l’onglet
         Infos pour agir sur ses conteneurs. La lecture, elle, reste entière —
         et le terminal aussi, si vous devez agir sans attendre.</p>`
    : '';

  return `<h3>Gestes</h3><p class="formulaire__actions">${boutons}</p>${explication}`;
}

/** La confirmation, dans le flux (§6.22) — jamais une modale par-dessus. */
function confirmation(etat) {
  const g = GESTES.find((x) => x.cle === etat.confirme);
  if (!g) return '';
  // Le rouge est réservé au geste DESTRUCTIF. Peindre « redémarrer » de la même
  // couleur que « tuer » les rendrait indiscernables au moment où l'on est
  // pressé — donc au moment où l'on tue (SPK-DS-09).
  return `<div class="confirmation${g.destructif ? '' : ' confirmation--sensible'}"
       role="group" aria-labelledby="titre-geste">
    <p id="titre-geste"><strong>${echapper(g.libelle)}
      « ${echapper(etat.ouvert)} » ?</strong></p>
    <p>${echapper(g.effet(etat.ouvert, etat.detail))}</p>
    <p class="note">Ce geste est inscrit au journal de ce Spark.</p>
    <p class="confirmation__actions">
      <button type="button"
              class="bouton${g.destructif ? ' bouton--destructif' : ''}"
              data-geste-confirme="${echapper(g.cle)}"
              data-conteneur="${echapper(etat.ouvert)}">
        ${echapper(g.libelle)} ce conteneur</button>
      <button type="button" class="bouton" data-geste-annule="1">Annuler</button>
    </p>
  </div>`;
}

/** Ce que le geste a rendu. Jamais l'état SUPPOSÉ atteint (§14.9). */
function issue(etat) {
  if (etat.enCours) {
    const g = GESTES.find((x) => x.cle === etat.enCours);
    return `<p class="note" role="status" aria-busy="true">
      ${echapper(g?.libelle ?? 'Geste')} « ${echapper(etat.ouvert)} »…</p>`;
  }
  const i = etat.issue;
  if (!i) return '';
  // §25.1 : le rouge est réservé au REFUS. Un conteneur disparu ou déjà arrêté
  // n'en est pas un — l'état voulu est parfois déjà celui-là.
  const classe = i.refus || i.state === 'echec' ? 'refus' : 'avertissement';
  const role = classe === 'refus' ? 'alert' : 'status';
  const reussi = i.state === 'abouti';
  return `<div class="${reussi ? 'succes' : classe}" role="${reussi ? 'status' : role}">
    <p><strong>${echapper(i.titre ?? '')}</strong></p>
    <p>${echapper(i.detail ?? '')}</p>
    ${i.journalise === false
      ? '<p class="note">Le geste a bien eu lieu, mais le journal n’a pas pu '
        + 'l’enregistrer : il n’en gardera pas la trace.</p>'
      : ''}
  </div>`;
}

export function renderConteneur(etat, spark = null) {
  if (!etat.ouvert) return '';

  const d = etat.detail;

  // §14.9 : le titre est celui que la Forge a RENDU, pas celui qu'on a cliqué.
  // S'ils diffèrent, c'est le second qui ment — et on ne saurait pas lequel on
  // regarde. Le nom cliqué ne sert que tant que l'inspection n'est pas revenue.
  const titre = (typeof d === 'object' && d?.name) || etat.ouvert;

  // Les commandes sont EN TÊTE. Sous deux cents lignes de journal, un retour
  // placé en pied oblige à traverser tout le texte pour revenir à la liste.
  // §37.4.7 : entrer dans le conteneur. Offert seulement s'il TOURNE — on
  // n'entre pas dans un conteneur arrêté, et le §1.4 interdit une commande qui
  // ne peut pas aboutir. Le gel ne le retire PAS : le terminal est l'outil de
  // diagnostic, et le §37.7 le laisse ouvert.
  const enMarche = typeof d === 'object' && d?.state === 'running';
  const commandes = `<p class="formulaire__actions">
    <button type="button" class="bouton bouton--compact" data-docker="fermer">
      Revenir à la liste</button>
    <button type="button" class="bouton bouton--compact" data-docker="relire"
            data-conteneur="${echapper(etat.ouvert)}">Relire les journaux</button>
    ${enMarche ? `<button type="button" class="bouton bouton--compact"
            data-docker="terminal" data-conteneur="${echapper(etat.ouvert)}">
      Ouvrir un terminal</button>` : ''}
  </p>`;
  const identite = d === 'en-cours' || d === null
    ? '<p class="note" role="status" aria-busy="true">Inspection en cours…</p>'
    // Un conteneur DISPARU n'est pas un refus. Le §25.1 réserve le rouge au
    // refus du serveur ; écrire « c'est un état normal, pas une panne » sur un
    // fond d'alerte se contredit à l'œil avant même d'être lu. Une course perdue
    // est un avertissement ; une lecture qui a VRAIMENT échoué reste rouge.
    : d.state === CONTENEUR_INCONNU
      ? `<div class="avertissement" role="status">
           <p><strong>${echapper(d.titre ?? '')}</strong></p>
           <p>${echapper(d.detail ?? '')}</p>
         </div>`
      : d.titre
      ? `<div class="refus" role="alert">
           <p><strong>${echapper(d.titre ?? '')}</strong></p>
           <p>${echapper(d.detail ?? '')}</p>
         </div>`
      : definitions([
          ['État', ETATS_DETAIL[d.state] ?? d.state],
          // §14.6 : le code de sortie n'existe que pour un conteneur arrêté.
          ['Code de sortie', d.exitCode === null || d.exitCode === undefined
            ? null : String(d.exitCode), true],
          ['Image', d.image, true],
          ['Démarré', d.startedAt, true],
          ['Terminé', d.finishedAt, true],
          ['Redémarrages', d.restarts ? String(d.restarts) : null],
          // SPK-132 · §37.7.5 : d'où il se recrée.
          ['Pile Compose', d.compose
            ? `${d.compose.project} · service ${d.compose.service}` : null, true],
          ['Fichier de composition', d.compose?.configFiles?.join(', ') ?? null, true],
        ])
        // SPK-DS-35 : le geste n'existe pas pour ce conteneur. Le dire une fois,
        // pour qu'on ne le cherche pas (§14.5).
        + (d.compose ? '' : `<p class="note">Créé hors Compose : il ne se recrée
          pas depuis la console, faute de fichier d’où le refaire.</p>`)
        + `<h3>Réseaux</h3>${d.networks === null
          ? '<p class="absence">Non lus — l’inspection a abouti, cette liste non.</p>'
          : d.networks?.length
            ? `<p class="note">${d.networks.map((r) =>
                `<span class="technique">${echapper(r.name)}</span>${
                  r.address ? ` (${echapper(r.address)})` : ''}`).join(', ')}</p>`
            : '<p class="absence">Aucun réseau attaché.</p>'}`
        + `<h3>Volumes et montages</h3>${d.mounts === null
          ? '<p class="absence">Non lus — l’inspection a abouti, cette liste non.</p>'
          : d.mounts?.length
            ? `<ul class="liste-simple">${d.mounts.map((m) =>
                `<li><span class="technique">${echapper(m.source)}</span> →
                 <span class="technique">${echapper(m.destination)}</span>
                 (${echapper(m.type)}, ${echapper(m.mode)})</li>`).join('')}</ul>`
            : '<p class="absence">Aucun volume monté.</p>'}`;

  const j = etat.journaux;
  const journaux = j === 'en-cours' || j === null
    ? '<p class="note" role="status" aria-busy="true">Lecture des journaux…</p>'
    // §14.5 : nommer l'absence. Quand l'identité a abouti et que les journaux
    // trouvent un conteneur disparu, ne rien afficher laisserait l'écran MUET
    // sur ce qui vient d'arriver — et l'exploitant lirait une fiche complète
    // d'un conteneur qui n'existe plus. Rencontré au parcours, pas en unitaire.
    // …mais UNE FOIS. Quand l'identité l'a déjà dit, le répéter dans un encart
    // identique juste dessous n'ajoute rien et fait douter qu'il s'agisse du
    // même fait.
    : j.state === CONTENEUR_INCONNU
      ? (d?.state === CONTENEUR_INCONNU ? '' : `<h3>Journaux</h3>
         <div class="avertissement" role="status">
           <p><strong>Ce conteneur a disparu</strong></p>
           <p>Ses journaux sont partis avec lui. Le locataire a pu le supprimer
           depuis le dernier relevé — c’est un état normal, pas une panne.</p>
         </div>`)
      : `<h3>Journaux</h3>${j.truncated
        ? `<p class="note">Les <strong>${echapper(j.tail)} dernières lignes</strong>,
           pas le journal entier — un conteneur bavard rendrait l’écran inutilisable.</p>`
        : `<p class="note">${echapper(j.lines?.length ?? 0)} ligne(s), soit tout ce que
           ce conteneur a écrit depuis son démarrage.</p>`}
      <p class="avertissement" role="note"><strong>Ce texte vient du
      locataire</strong> et n’a été ni relu ni caviardé : il peut contenir ce
      qu’il y a écrit, y compris un secret.</p>
      ${j.lines?.length
        ? `<pre class="terminal terminal--journal" tabindex="0" role="region"
                aria-label="Journaux de ${echapper(titre)}">${j.lines.map((l) =>
             `${l.at ? `${echapper(l.at)} ` : ''}${echapper(l.text)}`).join('\n')}</pre>`
        : '<p class="absence">Ce conteneur n’a rien écrit.</p>'}`;

  return `
<section class="carte bloc fiche-conteneur" aria-labelledby="titre-conteneur">
  <h2 id="titre-conteneur">${echapper(titre)}</h2>
  ${commandes}
  ${gestes(etat, spark)}
  ${confirmation(etat)}
  ${issue(etat)}
  ${identite}
  ${journaux}
</section>`;
}
