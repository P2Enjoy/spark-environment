/**
 * Ce qu'un agent PROPOSE depuis la cellule, et ce qu'on en fait.
 *
 * @spec docs/BACKLOG.md#SPK-105, docs/BACKLOG.md#SPK-107 · docs/DAT.md §55.3
 *       (les six paires), §55.3.1 (la grammaire des routes), §55.3.3 (le vide
 *       est une DEMANDE, et l'étiquette l'explique), §55.5 (consulter ne
 *       consomme pas), §55.5.2 (l'empreinte relue), §55.8 (l'analyse vit ICI,
 *       pas au serveur), §55.9 (là où le geste se conclut), §55.9.1 (le champ
 *       d'une valeur demandée) ·
 *       docs/DESIGN_SYSTEM.md §14.5 (l'absence se nomme), §14.6 (les états ne
 *       se confondent pas), §1.3 (pas de succès simulé), §6.9 (champ), §6.10
 *       (cases), §6.22 (la confirmation est intégrée au flux), §9.9 (désactivé
 *       mais visible, avec sa raison) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-23 (un lot s'analyse à l'écran avant
 *       d'être écrit), SPK-DS-27 (une proposition se lit à côté de sa cible),
 *       SPK-DS-28 (une demande se saisit sur place, et porte son étiquette)
 * @spec docs/BACKLOG.md#SPK-112 · docs/DAT.md §55.9.2 (la relecture d'une route
 *       porte sa case TLS, et une ligne proposée sans TLS le dit) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-31 — pour `estTls`, la colonne TLS de
 *       `ligneEntree`, l'avertissement de `relecture` et le `tls` envoyé par
 *       `entreesAppliquees`
 * @spec docs/BACKLOG.md#SPK-114 · docs/DAT.md §55.5 (écarter n'est pas refuser :
 *       ce qui n'est pas retenu reste en attente), §55.8 (`conserver`), §55.9 —
 *       pour `lignesAConserver` et ce que l'écran dit sous les boutons
 *
 * **L'analyse vit ici, comme celle du lot collé** (§43.10.3, §55.8) : le serveur
 * reçoit des entrées structurées, jamais du texte. Écrire un second analyseur en
 * Python ferait deux grammaires pour le même fichier, qui divergeraient.
 *
 * **Pas de modale**, bien qu'une valeur puisse s'y saisir depuis SPK-107. Le
 * §6.27 réserve la modale à la MODIFICATION d'une section ; ici on tranche parmi
 * des lignes déjà à l'écran, et la décision se conclut dans le flux (§6.22). Le
 * champ d'une valeur demandée vit DANS la ligne qu'il complète (§55.9.1) :
 * renvoyer ailleurs pour la taper ferait perdre le nom, l'étiquette et la case
 * *Secret* qui lui donnent son sens.
 * @spec docs/BACKLOG.md#SPK-136 · docs/DESIGN_SYSTEM.md §12.3 (toute classe écrite
 *       peint quelque chose ; un crochet de script est un attribut `data-*`)
 * @spec docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (la proposition de sorties : relue ligne par ligne,
 *       chaque ligne avec son étiquette et le verdict du serveur ; « Ajouter » inactif tant qu'une ligne
 *       retenue est refusée) · docs/DESIGN_SYSTEM_APP.md SPK-DS-60 — pour la nature `firewall`
 * @spec docs/BACKLOG.md#SPK-211 (tranche D) · docs/DAT.md §43.7 bis.4 (à l'acceptation d'une proposition
 *       de variables ou de secrets, la case « Recréer ensuite », cochée par défaut, qui nomme les conteneurs ;
 *       le bouton dit ce qu'il fera) · docs/DESIGN_SYSTEM_APP.md SPK-DS-65 — pour `caseRecreer`, `libelleAjout`
 */

import { analyser, renderEtiquette } from './env-import.js';
import { fichierDe, renderCaseRecreer, nommesParLaCase } from './recreation.js';
import { lireProposition, definitionDe as definitionSonde } from './sante-import.js';
import { lireProposition as lirePropositionSortie, definitionDe as definitionSortie } from './sortie-import.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** L'état des propositions, partagé par les facettes qui en montrent. */
export const PROPOSITIONS_VIDE = {
  status: 'vide',   // 'vide' | 'chargement' | 'pret' | 'erreur'
  items: [],        // ce que rend GET /suggestions
  cellLue: false,
  erreur: null,
  ouvert: null,     // la nature dépliée pour relecture
  exclues: {},      // { [kind]: Set des lignes écartées }
  secrets: {},      // { [kind]: Set des lignes cochées « secret » }
  tls: {},          // { [kind]: Set des lignes cochées « TLS » } — §55.9.2
  valeurs: {},      // { [kind]: Map ligne -> valeur saisie } — §55.3.3
  busy: null,
  issue: null,      // { kind, ok, message }
  // SPK-186 · §75.9 : ce que le SERVEUR dit de chaque ligne d'une proposition de sondes
  // (`POST …/health/validate`), pour l'empreinte `sha` lue — un verdict d'une version périmée
  // du fichier ne vaut plus rien.
  verdicts: {},     // { health|firewall: { sha, parLigne: { [ligne]: { ok, message } } } }
};

/** Les libellés, en français. Une nature technique n'atteint pas l'écran (§14.7). */
const NATURES = {
  variables: { titre: 'Variables proposées', unite: 'variable' },
  secrets: { titre: 'Secrets proposés', unite: 'secret' },
  routes: { titre: 'Routes proposées', unite: 'route' },
  health: { titre: 'Sondes proposées', unite: 'sonde' },
  firewall: { titre: 'Sorties proposées', unite: 'sortie' },
};

/** Les natures dont chaque ligne reçoit un VERDICT du serveur avant l'acceptation (SPK-186, SPK-194). */
export const NATURES_VERIFIEES = ['health', 'firewall'];

/**
 * La grammaire de `/etc/spark/routes` (§55.3.1), écrite UNE fois.
 *
 * `<domaine> <port écouté dans la cellule> [tls|clair]`. Le défaut est `tls`,
 * parce que c'est le cas de tout ce qui parle HTTP derrière l'ingress (§18.3) —
 * un défaut en clair ferait proposer par inadvertance ce que personne ne veut.
 *
 * Elle refuse plutôt que de deviner, et NOMME la ligne fautive : c'est la même
 * discipline qu'au §43.10.1, et c'est elle qui permet de corriger sans relire
 * tout le fichier.
 */
export function analyserRoutes(texte) {
  const entrees = [];
  const refus = [];
  String(texte ?? '').split(/\r?\n/).forEach((brut, index) => {
    const numero = index + 1;
    const ligne = brut.trim();
    if (!ligne || ligne.startsWith('#')) return;
    const mots = ligne.split(/\s+/);
    if (mots.length < 2 || mots.length > 3) {
      refus.push({ ligne: numero, texte: ligne,
                   raison: 'il faut un domaine, un port, et au plus « tls » ou '
                         + '« clair ».' });
      return;
    }
    const [domaine, portBrut, mode] = mots;
    // Le même contrôle qu'à la saisie : le serveur refait le sien (§18.4), et
    // celui-ci ne sert qu'à nommer la ligne avant l'aller-retour.
    if (!/^[A-Za-z0-9*._-]+\.[A-Za-z]{2,}$/.test(domaine)) {
      refus.push({ ligne: numero, texte: ligne,
                   raison: `« ${domaine} » ne ressemble pas à un nom de domaine.` });
      return;
    }
    const port = Number(portBrut);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      refus.push({ ligne: numero, texte: ligne,
                   raison: `« ${portBrut} » n’est pas un port entre 1 et 65535.` });
      return;
    }
    if (mode !== undefined && mode !== 'tls' && mode !== 'clair') {
      refus.push({ ligne: numero, texte: ligne,
                   raison: `« ${mode} » n’est ni « tls » ni « clair ».` });
      return;
    }
    entrees.push({ domaine, port, tls: mode !== 'clair', ligne: numero });
  });
  return { entrees, refus };
}

/**
 * Ce que le produit a COMPRIS d'une proposition.
 *
 * C'est cela qui s'affiche, et cela qui part au serveur : montrer le texte brut
 * et envoyer autre chose serait faire relire ce qu'on n'applique pas (§55.8).
 */
export function comprendre(suggestion) {
  if (!suggestion?.present) return { entrees: [], refus: [] };
  // SPK-194 : la grammaire des sorties vit dans `sortie-import.js` ; chaque entrée porte déjà son `nom`.
  if (suggestion.kind === 'firewall') return lirePropositionSortie(suggestion.body);
  if (suggestion.kind === 'health') {
    // SPK-185 : la grammaire des sondes vit dans `sante-import.js`. `nom` est ajouté parce que
    // `lignesAConserver` raisonne par nom (une ligne supplantée suit celle qui la supplante).
    const lue = lireProposition(suggestion.body);
    return { ...lue, entrees: lue.entrees.map((e) => ({ ...e, nom: e.name })) };
  }
  return suggestion.kind === 'routes'
    ? analyserRoutes(suggestion.body)
    // Le chemin DIT la nature (§55.3), et l'écran la pré-coche en conséquence.
    // Le propriétaire garde le dernier mot, case par case (§43.10.2).
    : analyser(suggestion.body, { secretParDefaut: suggestion.kind === 'secrets' });
}

const retenue = (ui, kind, ligne) => !(ui.exclues?.[kind] ?? new Set()).has(ligne);
const estSecret = (ui, kind, ligne, defaut) =>
  (ui.secrets?.[kind] ?? null) ? ui.secrets[kind].has(ligne) : defaut;
/**
 * SPK-112 · §55.9.2 : la case TLS d'une route, comme la case *Secret* — le
 * fichier propose, le propriétaire a le dernier mot. Tant qu'il n'a touché à
 * rien, c'est la proposition qui fait foi.
 */
export const estTls = (ui, kind, ligne, defaut) =>
  (ui.tls?.[kind] ?? null) ? ui.tls[kind].has(ligne) : defaut;

/**
 * SPK-107 · §55.3.3 : une valeur vide est une DEMANDE, pas une valeur.
 *
 * Seulement pour les deux natures d'environnement : une route n'a pas de valeur
 * à demander, et son analyse refuse déjà une ligne incomplète (§55.3.1).
 */
export const estDemande = (kind, entree) =>
  kind !== 'routes' && entree.valeur === '';

/** Ce que le propriétaire a tapé pour cette ligne, ou rien. */
export const valeurSaisie = (ui, kind, ligne) =>
  ui.valeurs?.[kind]?.get(ligne) ?? '';

/**
 * La valeur qui partira au serveur pour cette ligne (§55.8).
 *
 * Ce que l'écran montre est ce que l'on applique : pour une demande, c'est la
 * saisie ; pour tout le reste, la valeur proposée, inchangée.
 */
export const valeurAppliquee = (ui, kind, entree) =>
  (estDemande(kind, entree) ? valeurSaisie(ui, kind, entree.ligne) : entree.valeur);

/**
 * Les entrées STRUCTURÉES que le geste enverra (§55.8).
 *
 * Écrite ici, à côté du rendu, parce que c'est la même garantie : ce que l'écran
 * montre est ce que l'on applique. Elle ne porte QUE ce que le serveur attend —
 * l'étiquette explique la demande, elle ne fait pas partie de la valeur et
 * n'entre jamais au registre (§55.3.3).
 */
export function entreesAppliquees(ui, kind, entrees) {
  const secrets = ui.secrets?.[kind] ?? null;
  const gardees = entrees.filter((e) => retenue(ui, kind, e.ligne));
  // SPK-185 : une sonde part en définition structurée, jamais en texte (§55.8).
  if (kind === 'health') return gardees.map(definitionSonde);
  // SPK-194 : une sortie part avec son étiquette, qui DIT au registre à quoi elle sert (§78.7).
  if (kind === 'firewall') return gardees.map(definitionSortie);
  return kind === 'routes'
    // §55.9.2 : la case TELLE QU'ELLE EST COCHÉE, pas ce que le fichier disait.
    ? gardees.map((e) => ({ domain: e.domaine, port: e.port,
                            tls: estTls(ui, kind, e.ligne, e.tls) }))
    : gardees.map((e) => ({
      name: e.nom, value: valeurAppliquee(ui, kind, e),
      secret: secrets ? secrets.has(e.ligne) : e.secret }));
}

/**
 * Les lignes du corps relu qui RESTENT dans la cellule (SPK-114, §55.5, §55.8).
 *
 * Seule une décision explicite retire une ligne : l'accepter, ou « Tout
 * refuser ». Ce qui n'est pas retenu reste donc, avec l'étiquette posée juste
 * au-dessus (§55.3.3) ; une ligne illisible aussi — personne ne l'a tranchée ;
 * une ligne supplantée suit celle qui la supplante. C'est la console qui sait
 * quelle ligne porte quelle entrée, puisque c'est elle qui analyse : le serveur
 * ne reçoit que des NUMÉROS.
 *
 * Une note se tranche en entier : rien à conserver.
 */
export function lignesAConserver(ui, suggestion) {
  if (!suggestion?.present || !NATURES[suggestion.kind]) return [];
  const { kind } = suggestion;
  const brutes = String(suggestion.body ?? '').split(/\r?\n/);
  const { entrees, refus, supplantees = [] } = comprendre(suggestion);
  const gardees = new Set();
  const avecEtiquette = (numero) => {
    gardees.add(numero);
    if (numero > 1 && brutes[numero - 2].trim().startsWith('#')) gardees.add(numero - 1);
  };
  const restantes = entrees.filter((e) => !retenue(ui, kind, e.ligne));
  restantes.forEach((e) => avecEtiquette(e.ligne));
  const noms = new Set(restantes.map((e) => e.nom));
  supplantees.filter((x) => noms.has(x.nom)).forEach((x) => avecEtiquette(x.ligne));
  refus.forEach((r) => avecEtiquette(r.ligne));
  return [...gardees].sort((a, b) => a - b);
}

/**
 * Les lignes RETENUES qui attendent encore leur valeur (§55.9.1).
 *
 * Écartée, une demande ne bloque plus rien : c'est la sortie du §55.3.3, et elle
 * n'a pas de bouton à elle. Le blanc seul ne remplit pas : une valeur faite d'un
 * espace se lirait comme une saisie alors qu'elle n'en est pas une.
 */
export function enAttente(kind, entrees, ui) {
  return entrees.filter((e) => estDemande(kind, e)
    && retenue(ui, kind, e.ligne)
    && !valeurSaisie(ui, kind, e.ligne).trim());
}

/** Le verdict du serveur sur une ligne, ou `undefined` s'il n'en a pas (ou s'il date d'une autre version du fichier). */
export function verdictDe(ui, suggestion, ligne) {
  const v = ui.verdicts?.[suggestion?.kind];
  return v && v.sha === suggestion.sha256 ? v.parLigne?.[ligne] : undefined;
}

/**
 * Les lignes RETENUES que le serveur a refusées (SPK-186, DAT §75.9). Tant qu'il en reste, « Ajouter »
 * est indisponible : l'acceptation validerait tout, refuserait tout, et ferait payer un aller-retour
 * pour un fait déjà connu. Les décocher les laisse dans la cellule, pour que leur auteur les corrige.
 */
export function refusServeur(ui, suggestion, entrees) {
  return entrees.filter((e) => retenue(ui, suggestion.kind, e.ligne)
    && verdictDe(ui, suggestion, e.ligne)?.ok === false);
}

/** La cellule « vérification » d'une ligne de sonde : le verdict du serveur, en pastille ET en texte. */
function verdictLigne(verdict) {
  if (!verdict) return '<span class="badge badge--neutral">Vérification…</span>';
  return verdict.ok
    ? '<span class="badge badge--success"><span class="badge__point" aria-hidden="true"></span>Valide</span>'
    : `<span class="badge badge--danger"><span class="badge__point" aria-hidden="true"></span>Refusée</span>
       <p class="absence">${echapper(verdict.message)}</p>`;
}

/** Une ligne d'entrée, avec sa case de rétention et — pour l'env — sa case secret. */
function ligneEntree(kind, entree, ui, suggestion = null) {
  const gardee = retenue(ui, kind, entree.ligne);
  if (kind === 'firewall') {
    // SPK-194 · §78.7 : la sortie telle que la grammaire l'écrit, son étiquette (le POURQUOI, qu'on relit
    // avant d'ouvrir), sa destination en clair, et le verdict du serveur.
    const etiquetteId = entree.commentaire ? `sugg-note-${kind}-${entree.ligne}` : null;
    return `<tr>
      <td><input type="checkbox" data-sugg-garder="${kind}" data-ligne="${entree.ligne}"
        ${gardee ? 'checked' : ''} aria-label="Retenir la ligne ${entree.ligne}"></td>
      <th scope="row" class="nom-cellule"><span class="technique">${echapper(entree.nom)}</span>${
        renderEtiquette(entree.commentaire, etiquetteId)}</th>
      <td>${entree.destination ? `<span class="technique">${echapper(entree.destination)}</span>` : 'toute adresse'}</td>
      <td>${verdictLigne(suggestion ? verdictDe(ui, suggestion, entree.ligne) : undefined)}</td>
    </tr>`;
  }
  if (kind === 'health') {
    // SPK-186 · §75.9 : une ligne `script` se montre avec sa commande EXACTE, jamais résumée :
    // l'accepter autorise l'exécution répétée de ce texte. Une ligne http montre son adresse.
    const etiquetteId = entree.commentaire ? `sugg-note-${kind}-${entree.ligne}` : null;
    const cible = entree.kind === 'script'
      ? `<pre class="technique bloc-cle" aria-label="Commande exacte">${echapper(entree.target)}</pre>
         <p class="absence">s’exécutera dans la cellule, sous le compte de la pile</p>`
      : `<span class="technique">${echapper(entree.target)}</span>
         <p class="absence">statut attendu ${entree.expected}</p>`;
    return `<tr>
      <td><input type="checkbox" data-sugg-garder="${kind}" data-ligne="${entree.ligne}"
        ${gardee ? 'checked' : ''} aria-label="Retenir la ligne ${entree.ligne}"></td>
      <th scope="row" class="nom-cellule"><span class="technique">${echapper(entree.name)}</span>${
        renderEtiquette(entree.commentaire, etiquetteId)}</th>
      <td>${entree.kind === 'script' ? 'Script' : 'HTTPS'}<p class="absence technique cadence">${
        echapper(entree.schedule)}</p><p class="absence">seuil : ${entree.threshold} échec(s)</p></td>
      <td>${cible}</td>
      <td>${verdictLigne(suggestion ? verdictDe(ui, suggestion, entree.ligne) : undefined)}</td>
    </tr>`;
  }
  if (kind === 'routes') {
    // SPK-112 · §55.9.2 : la mention dit ce que la proposition DEMANDE, pas
    // l'état de la case. Rien ne se repeint au clic (§14.3) : une phrase qui
    // décrirait la case se démentirait sous les doigts.
    const mentionId = `sugg-tls-note-${kind}-${entree.ligne}`;
    const mention = entree.tls ? ''
      : `<p class="absence" id="${mentionId}">proposée sans TLS : http://, sans
          certificat</p>`;
    return `<tr>
      <td><input type="checkbox" data-sugg-garder="${kind}" data-ligne="${entree.ligne}"
        ${gardee ? 'checked' : ''} aria-label="Retenir la ligne ${entree.ligne}"></td>
      <th scope="row" class="technique nom-cellule">${echapper(entree.domaine)}</th>
      <td class="technique">${entree.port}</td>
      <td><input type="checkbox" data-sugg-tls="${kind}" data-ligne="${entree.ligne}"
        ${estTls(ui, kind, entree.ligne, entree.tls) ? 'checked' : ''}
        aria-label="Servir ${echapper(entree.domaine)} en TLS"${
          entree.tls ? '' : ` aria-describedby="${mentionId}"`}>${mention}</td>
    </tr>`;
  }
  const secret = estSecret(ui, kind, entree.ligne, entree.secret);
  const etiquetteId = entree.commentaire ? `sugg-note-${kind}-${entree.ligne}` : null;
  // §55.9.1 : une DEMANDE se complète sur place. Le champ prend la place de la
  // valeur, dans la ligne qu'il complète, et l'étiquette de l'auteur lui est
  // rattachée — au clavier, on entend ce qu'il faut taper EN ENTRANT dans le
  // champ, et non trois cellules plus tôt.
  const valeur = estDemande(kind, entree)
    ? `<label class="sr-only" for="sugg-valeur-${kind}-${entree.ligne}">Valeur de
        ${echapper(entree.nom)}, demandée par l’auteur de la proposition</label>
      <input type="text" class="controle" id="sugg-valeur-${kind}-${entree.ligne}"
        data-sugg-valeur="${kind}" data-ligne="${entree.ligne}" spellcheck="false"
        value="${echapper(valeurSaisie(ui, kind, entree.ligne))}"
        ${etiquetteId ? `aria-describedby="${etiquetteId}"` : ''}>
      <p class="absence">valeur demandée : son auteur ne la connaît pas</p>`
    : `<span class="technique">${echapper(entree.valeur)}</span>`;
  return `<tr>
    <td><input type="checkbox" data-sugg-garder="${kind}" data-ligne="${entree.ligne}"
      ${gardee ? 'checked' : ''} aria-label="Retenir la ligne ${entree.ligne}"></td>
    <th scope="row" class="nom-cellule"><span class="technique">${
      echapper(entree.nom)}</span>${renderEtiquette(entree.commentaire, etiquetteId)}</th>
    <td>${valeur}</td>
    <td><input type="checkbox" data-sugg-secret="${kind}" data-ligne="${entree.ligne}"
      ${secret ? 'checked' : ''} aria-label="Déclarer la ligne ${entree.ligne} secrète"></td>
  </tr>`;
}

/** Le tableau de relecture, ou le refus qui nomme la ligne fautive (§43.10.1). */
function relecture(suggestion, ui) {
  const { kind } = suggestion;
  const { entrees, refus } = comprendre(suggestion);
  const entetes = kind === 'health'
    ? '<th>Retenir</th><th>Nom</th><th>Type et cadence</th><th>Cible</th><th>Vérification</th>'
    : kind === 'firewall'
    ? '<th>Retenir</th><th>Sortie</th><th>Destination</th><th>Vérification</th>'
    : kind === 'routes'
    ? '<th>Retenir</th><th>Domaine</th><th>Port dans la cellule</th><th>TLS</th>'
    : '<th>Retenir</th><th>Nom</th><th>Valeur proposée</th><th>Secret</th>';
  const tableau = entrees.length
    // §14.2 : le débordement est ANNONCÉ en toutes lettres sous 1024 px. Il
    // l'était déjà par une ombre ; depuis SPK-107 ce qui sort de l'écran peut
    // être un CHAMP que le geste attend, et une ombre ne se lit pas comme « il
    // reste quelque chose à remplir par là ».
    ? `<div class="tableau-defilant">
        <p class="tableau-indice">Le tableau défile horizontalement.</p>
        <table>
        <thead><tr>${entetes}</tr></thead>
        <tbody>${entrees.map((e) => ligneEntree(kind, e, ui, suggestion)).join('')}</tbody>
      </table></div>`
    // §14.5 : rien de lisible n'est un FAIT, et il a un remède — corriger le
    // fichier. Le taire ferait croire à une panne de lecture.
    : `<p class="absence">Rien de lisible dans cette proposition : aucune ligne
       n’a pu être comprise.</p>`;
  // SPK-112 · §55.9.2 : une ligne proposée sans TLS publierait le site en
  // `http://`. L'avertissement COMPTE ces lignes et dit ce qu'elles demandent ;
  // il reste vrai quelle que soit la case, comme la mention de chaque ligne.
  const enClair = kind === 'routes' ? entrees.filter((e) => !e.tls) : [];
  const avertissementTls = enClair.length
    ? `<p class="avertissement" role="status"><strong>${enClair.length} route(s)
        proposée(s) sans TLS</strong> : ${echapper(enClair.map((e) => e.domaine)
        .join(', '))}. Acceptée(s) ainsi, elle(s) publierai(en)t le site en
        http://, sans certificat. Cochez « TLS » pour la servir en https://.</p>`
    : '';
  // SPK-186 · §75.5 : accepter une ligne `script`, c'est autoriser l'exécution répétée de sa commande.
  const scripts = kind === 'health'
    ? entrees.filter((e) => e.kind === 'script' && retenue(ui, kind, e.ligne)) : [];
  const avertissementScript = scripts.length
    ? `<p class="avertissement" role="status"><strong>${scripts.length} ligne(s) script</strong> :
        les accepter autorise l’exécution répétée de ces commandes, <strong>telles qu’elles sont écrites
        ci-dessus</strong>, dans la cellule, sous le compte de la pile. Relisez chaque commande.</p>`
    : '';
  const fautives = refus.length
    ? `<div class="refus" role="alert">
        <p><strong>${refus.length} ligne(s) refusée(s)</strong>, et elles ne
        seront pas appliquées. Leur auteur peut corriger le fichier dans la
        cellule — le refuser ici l’effacerait.</p>
        <ul>${refus.map((r) => `<li>ligne ${r.ligne} :
          <span class="technique">${echapper(r.texte)}</span> — ${echapper(r.raison)}</li>`).join('')}</ul>
      </div>`
    : '';
  return avertissementTls + avertissementScript + tableau + fautives;
}

/** Les natures dont l'acceptation écrit un fichier lu par `env_file:` (§43.7 bis.4). */
const NATURES_ENV = { variables: false, secrets: true };

/**
 * La case « Recréer ensuite » d'une nature d'environnement, ou rien.
 *
 * `ui.envDocker` est l'inventaire lu pour l'onglet ; `ui.recreer[kind]` ne vaut
 * `false` que si on l'a décochée — la case naît cochée (décision du responsable).
 */
function caseRecreer(kind, ui) {
  if (!(kind in NATURES_ENV)) return '';
  return renderCaseRecreer({ id: `recreer-${kind}`, fichiers: [fichierDe(NATURES_ENV[kind])],
                             envDocker: ui.envDocker, coche: ui.recreer?.[kind] !== false,
                             gele: Boolean(ui.gele) });
}

/** Ce que le bouton d'ajout fera, recréation comprise (§43.7 bis.4). */
export function libelleAjout(kind, gardees, ui) {
  const recree = kind in NATURES_ENV && ui.recreer?.[kind] !== false && !ui.gele
    && nommesParLaCase(ui.envDocker, [fichierDe(NATURES_ENV[kind])]).length > 0;
  return `Ajouter les ${gardees} retenue(s)${recree ? ' et recréer' : ''}`;
}

/** Le bloc d'une nature : la bannière, puis la relecture quand on l'ouvre. */
function bloc(suggestion, ui) {
  const { kind } = suggestion;
  const libelle = NATURES[kind] ?? { titre: kind, unite: 'entrée' };
  const { entrees } = comprendre(suggestion);
  const ouvert = ui.ouvert === kind;
  const enCours = ui.busy === kind;
  const issue = ui.issue?.kind === kind ? ui.issue : null;
  const gardees = entrees.filter((e) => retenue(ui, kind, e.ligne));
  // §55.9.1 : le bouton reste VISIBLE et refuse (§9.9), avec sa raison et son
  // compte à côté. Un bouton actif qui refuserait ensuite ferait payer un
  // aller-retour pour un fait connu avant le clic.
  const attente = enAttente(kind, entrees, ui);
  const refusees = NATURES_VERIFIEES.includes(kind) ? refusServeur(ui, suggestion, entrees) : [];
  return `<section class="carte bloc" data-proposition="${kind}"
    aria-labelledby="titre-sugg-${kind}">
    <h2 id="titre-sugg-${kind}">${echapper(libelle.titre)}</h2>
    <p class="avertissement" role="status">
      <strong>${entrees.length} ${echapper(libelle.unite)}(s) proposée(s) depuis la
      cellule.</strong> Rien n’est appliqué tant que vous n’avez pas tranché, et
      la lire ne l’efface pas.</p>
    <p class="note">Déposée dans
      <span class="technique">${echapper(suggestion.path)}</span> par quelqu’un qui
      travaille dans ce Spark. Le produit n’a pas vérifié ces valeurs : il les
      transporte.</p>
    ${issue
      ? `<p class="${issue.ok ? 'succes' : 'refus'}" role="${issue.ok ? 'status' : 'alert'}"
          >${echapper(issue.message)}</p>`
      : ''}
    <p class="formulaire__actions">
      <button type="button" class="bouton" data-sugg-ouvrir="${kind}"
        aria-expanded="${ouvert}">${ouvert ? 'Replier' : 'Relire ligne par ligne'}</button>
    </p>
    ${ouvert ? `${relecture(suggestion, ui)}
      <p class="formulaire__actions">
        <button type="button" class="bouton bouton--primaire"
          data-sugg-appliquer="${kind}" data-sha="${echapper(suggestion.sha256)}"
          aria-describedby="sugg-attente-${kind}"
          ${enCours || !gardees.length || attente.length || refusees.length ? 'disabled' : ''}>${
            enCours ? 'Application…' : libelleAjout(kind, gardees.length, ui)}</button>
        <button type="button" class="bouton" data-sugg-refuser="${kind}"
          data-sha="${echapper(suggestion.sha256)}"
          ${enCours ? 'disabled' : ''}>Tout refuser</button>
      </p>
      <p class="champ__aide" id="sugg-attente-${kind}" data-sugg-attente="${kind}">${
        attente.length ? `${attente.length} valeur(s) demandée(s) encore vide(s)
        : ${echapper(attente.map((e) => e.nom).join(', '))}. Complétez ces champs,
        ou décochez ces lignes : elles resteront en attente dans la cellule.` : ''}${
        refusees.length ? `${refusees.length} ligne(s) refusée(s) par le produit :
        ${echapper(refusees.map((e) => e.name ?? e.nom).join(', '))}. Décochez-les : elles resteront dans
        la cellule, pour que leur auteur les corrige.` : ''}</p>
      ${caseRecreer(kind, ui)}
      <p class="note">Ce que vous ajoutez sort du fichier de la cellule ;
      <strong>ce que vous ne retenez pas y reste, en attente</strong>, jusqu’à
      ce que vous l’ajoutiez ou choisissiez « Tout refuser ». C’est ainsi que
      son auteur apprend ce qui a été décidé.</p>` : ''}
  </section>`;
}

/**
 * Les propositions que CETTE facette montre.
 *
 * `natures` borne la liste : l'environnement montre les variables et les
 * secrets, les routes montrent les routes. Le geste se conclut là où vit
 * l'objet, jamais dans un écran à part (§55.9).
 *
 * Rien n'est rendu quand il n'y a rien : une bannière permanente « aucune
 * proposition » ajouterait du bruit à un écran déjà dense, pour un événement qui
 * se produit quelques fois dans la vie d'un Spark.
 */
export function renderPropositions(ui = PROPOSITIONS_VIDE, natures = []) {
  if (ui.status !== 'pret') return '';
  const vues = (ui.items ?? []).filter(
    (s) => natures.includes(s.kind) && s.present);
  const rendu = vues.map((s) => bloc(s, ui)).join('');
  // Vu à l'écran le 2026-09-14 : une fois la proposition appliquée, son bloc
  // disparaît — et le compte rendu avec lui. L'exploitant venait d'agir et
  // n'avait AUCUNE confirmation, ce que le §1.3 et le §6.11 refusent.
  //
  // Le compte rendu survit donc à la proposition qu'il décrit, seul, jusqu'à la
  // prochaine peinture qui le remplace.
  const orpheline = ui.issue && natures.includes(ui.issue.kind)
    && !vues.some((s) => s.kind === ui.issue.kind);
  return rendu + (orpheline ? comptRendu(ui.issue) : '');
}

/** Le compte rendu seul, quand la proposition qu'il décrit n'existe plus. */
function comptRendu(issue) {
  const libelle = NATURES[issue.kind] ?? { titre: issue.kind };
  return `<section class="carte bloc" data-proposition="${issue.kind}"
    aria-labelledby="titre-sugg-${issue.kind}">
    <h2 id="titre-sugg-${issue.kind}">${echapper(libelle.titre)}</h2>
    <p class="${issue.ok ? 'succes' : 'refus'}" role="${issue.ok ? 'status' : 'alert'}"
      >${echapper(issue.message)}</p>
  </section>`;
}
