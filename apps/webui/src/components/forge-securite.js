/**
 * Onglet « Sécurité » de la Forge : les analyses de sécurité, leurs rapports, et
 * « Analyser maintenant ».
 *
 * @spec docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (les sept états ; l'en-tête,
 *       les détections d'abord, les constats reconnus et les informations
 *       repliés, le périmètre, l'historique ; les deux gestes et leurs refus)
 *       · §79.6 (ce que le relevé porte) · §79.5 (les trois catégories)
 *       · docs/DESIGN_SYSTEM.md §1.3 (l'état relu, jamais espéré), §1.5 (la
 *       couleur ne porte pas seule), §1.5 bis (l'écran nomme, le manuel
 *       explique), §5.4 (l'onglet est une destination), §6.4, §6.13 (états de
 *       vue ; un relevé se date), §6.14, §9.7, §9.9 (un geste indisponible dans un
 *       état connu reste visible et dit pourquoi), §14.5, §14.6, §14.7
 *       · docs/DESIGN_SYSTEM_APP.md SPK-DS-61, SPK-DS-08 (trois blocs d'issue),
 *       SPK-DS-17 (un texte de tiers se replie), SPK-DS-46 (le patron de l'onglet)
 *       · docs/manuel/M8-exploiter.md
 *
 * @spec docs/BACKLOG.md#SPK-200 · docs/DAT.md §79.8 (mettre en quarantaine une détection de
 *       ClamAV, la restaurer ; les deux confirmations dans le flux, qui nomment le fichier) ·
 *       docs/DESIGN_SYSTEM.md §6.22, §6.23 · docs/DESIGN_SYSTEM_APP.md SPK-DS-62, SPK-DS-09
 */

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const SECURITE_VIDE = Object.freeze({
  status: 'loading', donnees: null, error: null,
  // Le rapport ouvert (le dernier par défaut) et sa lecture.
  rapport: null, rapportId: null, rapportErreur: null,
  // Le geste « Analyser maintenant » : en cours d'envoi, son issue, son refus.
  envoi: null, lancee: null, refus: null,
  // SPK-200 : la confirmation ouverte (une détection, ou une fiche à restaurer), le geste en cours, son issue.
  confirmerQuarantaine: null, confirmerRestauration: null, gesteQuarantaine: false, issueQuarantaine: null,
});

/** La minute, en UTC, telle que la Forge la date. */
const date = (iso) => (iso ? `${String(iso).slice(0, 16).replace('T', ' ')} UTC` : '');

const badge = (token, texte) =>
  `<span class="badge badge--${token}"><span class="badge__point" aria-hidden="true"></span>${
    echapper(texte)}</span>`;

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

export const TYPES = Object.freeze({ rapide: 'rapide', complete: 'complète' });
const libelleType = (t) => TYPES[t] ?? 'de type inconnu';

/** Le statut d'un rapport : la pastille ET le mot (§1.5) ; inconnu, neutre (§14.7). */
export const STATUTS = Object.freeze({
  propre: ['success', 'rien à signaler'],
  detection: ['danger', 'détection'],
  echec: ['accent', 'analyse en échec'],
});
const statut = (s) => badge(...(STATUTS[s] ?? ['neutral', 'statut inconnu']));

const OUTILS = Object.freeze({ clamav: 'ClamAV', chkrootkit: 'chkrootkit', debsums: 'debsums' });
const outil = (o) => echapper(OUTILS[o] ?? o ?? 'outil inconnu');

function duree(debut, fin) {
  const ms = Date.parse(fin) - Date.parse(debut);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Un âge en clair : « moins d'une heure », « 5 h », « 4,2 jours ». Sous un jour, en heures — « 0,02 jour » ne
 * se lit pas (vu en capture le 2026-12-01).
 */
export function ageEnClair(jours) {
  if (jours < 1) {
    const heures = Math.floor(jours * 24);
    return heures < 1 ? 'moins d’une heure' : `${heures} h`;
  }
  const arrondi = Math.round(jours * 10) / 10;
  return `${String(arrondi).replace('.', ',')} jour${arrondi >= 2 ? 's' : ''}`;
}

function entete() {
  return `<header class="entete-entite">
  <div class="entete-entite__identite"><h1>Sécurité</h1></div>
  <p class="formulaire__actions"><button type="button" class="bouton" data-action="relire-securite">Relire</button></p>
</header>`;
}

/** L'analyse en cours, ou l'interrompue : un fait, en accent (SPK-DS-08), jamais un refus. */
function renderEnCours(enCours) {
  if (!enCours) return '';
  if (enCours.etat === 'interrompue') {
    return `<p class="avertissement" role="status">L’analyse ${echapper(libelleType(enCours.type))}
      commencée le <span class="technique">${echapper(date(enCours.debut))}</span> a été interrompue :
      elle n’a pas rendu de rapport.</p>`;
  }
  return `<p class="avertissement" role="status" aria-busy="true">Analyse ${echapper(libelleType(enCours.type))}
    en cours depuis le <span class="technique">${echapper(date(enCours.debut))}</span>${
    enCours.phase ? ` — étape : <span class="technique">${echapper(enCours.phase)}</span>` : ''}.</p>`;
}

/** Les signatures : version, date, âge ; périmées au-delà du seuil (§79.3). */
function renderSignatures(sig) {
  if (!sig?.installe) return '<span class="note">ClamAV n’est pas installé sur cette Forge</span>';
  const version = sig.signatures ? `base <span class="technique">${echapper(sig.signatures)}</span>` : 'base inconnue';
  const age = sig.age_jours === null || sig.age_jours === undefined
    ? 'date de mise à jour inconnue'
    : `mises à jour il y a ${echapper(ageEnClair(sig.age_jours))}`;
  return `${sig.perimees ? `${badge('accent', 'périmées')} ` : ''}${version}, ${age}`;
}

function renderMinuteurs(minuteurs = []) {
  if (!minuteurs.length) return '<span class="note">non relevées</span>';
  return `<ul class="liste-simple">${minuteurs.map((m) => `<li>Analyse ${echapper(libelleType(m.type))} :
    ${!m.installe ? badge('accent', 'minuteur absent')
      : !m.actif ? badge('accent', 'minuteur inactif')
        : m.prochaine ? `<span class="technique">${echapper(date(m.prochaine))}</span>` : '<span class="note">aucune échéance</span>'}
  </li>`).join('')}</ul>`;
}

/** Les deux gestes : présents, désactivés pendant une analyse avec leur raison (§9.9). */
function renderGestes(ui) {
  const tourne = ui.donnees?.en_cours?.etat === 'en_cours';
  const occupe = Boolean(ui.envoi) || tourne;
  const raison = tourne ? 'Une analyse tourne : attendez son rapport.' : '';
  const bouton = (type) => `<button type="button" class="bouton" data-action="analyser" data-type="${type}"${
    occupe ? ' disabled' : ''}${raison ? ' aria-describedby="securite-indisponible"' : ''}>${
    ui.envoi === type ? 'Lancement…' : `Analyse ${TYPES[type]}`}</button>`;
  const issue = ui.refus
    ? `<div class="refus" role="alert"><p>${echapper(ui.refus.message)}</p>${ui.refus.sortie
      ? `<pre class="technique refus__sortie">${echapper(ui.refus.sortie)}</pre>` : ''}</div>`
    : ui.lancee
      ? `<p class="succes" role="status" tabindex="-1" id="securite-lancee">Analyse ${echapper(libelleType(ui.lancee))}
        lancée : son avancement et son rapport s’affichent ici.</p>` : '';
  return `<p class="formulaire__actions">${bouton('rapide')} ${bouton('complete')}</p>
  ${raison ? `<p class="note" id="securite-indisponible">${raison}</p>` : `<p class="note">Une analyse complète lit
    aussi les disques des Sparks en service : elle dure souvent plus d’une heure.</p>`}
  ${issue}`;
}

function renderEtat(ui) {
  const d = ui.donnees;
  const dernier = d.dernier;
  const derniere = dernier
    ? `${statut(dernier.statut)} analyse ${echapper(libelleType(dernier.type))} du
      <span class="technique">${echapper(date(dernier.fin ?? dernier.debut))}</span>${
      duree(dernier.debut, dernier.fin) ? `, en ${echapper(duree(dernier.debut, dernier.fin))}` : ''}${
      dernier.declenchement === 'console' ? ' <span class="note">— lancée depuis la console</span>' : ''}`
    : `${badge('neutral', 'jamais analysée')} <span class="note">aucun rapport sur cette Forge</span>`;
  return `<section class="carte bloc" aria-labelledby="titre-analyses">
  <h2 id="titre-analyses" tabindex="-1">Analyses</h2>
  ${renderEnCours(d.en_cours)}
  <dl class="definitions">
    <div class="def"><dt>Dernière analyse</dt><dd data-securite-derniere>${derniere}</dd></div>
    <div class="def"><dt>Signatures de l’antivirus</dt><dd>${renderSignatures(d.signatures)}</dd></div>
    <div class="def"><dt>Prochaines analyses</dt><dd>${renderMinuteurs(d.minuteurs)}</dd></div>
  </dl>
  ${renderGestes(ui)}
  <p class="note">Ce que chaque outil cherche, et que faire d’une détection :
    <a href="#/manuel/M8">manuel M8 — Analyser la Forge</a>.</p>
</section>`;
}

/** Les détections d'abord (§79.7) : une table, cible et chemin relatifs à la cellule. */
/** La cellule « Quarantaine » d'une détection : le geste pour ClamAV, l'état sinon (§79.8, §1.4). */
function celluleQuarantaine(d, ui) {
  if (d.quarantaine) return badge('neutral', 'en quarantaine');
  if (d.outil !== 'clamav') return '<span class="note">sans objet</span>';
  return `<button type="button" class="bouton bouton--compact" data-action="demander-quarantaine"
    data-detection="${echapper(d.id)}"${ui.gesteQuarantaine ? ' disabled' : ''}
    aria-label="Mettre en quarantaine ${echapper(d.chemin)}">Mettre en quarantaine</button>`;
}

/** La confirmation, dans le flux, sous la table (§6.22) : sensible, pas destructive (SPK-DS-09). */
function confirmationQuarantaine(d, ui) {
  const cible = d.cible === 'forge' ? 'la Forge' : `le Spark ${String(d.cible ?? '').replace(/^spark:/, '')}`;
  return `<div class="confirmation confirmation--sensible" role="group" aria-labelledby="titre-confirmation-quarantaine">
    <p id="titre-confirmation-quarantaine"><strong>Mettre en quarantaine <span class="technique">${echapper(d.chemin)}</span> ?</strong></p>
    <p>Sur ${echapper(cible)}, signature <span class="technique">${echapper(d.signature)}</span>. Le fichier quitte son
      chemin et devient illisible ; un service ${d.cible === 'forge' ? 'de la Forge' : 'du Spark'} qui s’en sert peut cesser
      de fonctionner. Il se <strong>restaure</strong> à l’identique depuis la section Quarantaine.</p>
    <p class="confirmation__actions">
      <button type="button" class="bouton bouton--primaire" data-action="confirmer-quarantaine"${ui.gesteQuarantaine ? ' disabled' : ''}>${
        ui.gesteQuarantaine ? 'Déplacement…' : 'Mettre en quarantaine'}</button>
      <button type="button" class="bouton" data-action="annuler-quarantaine"${ui.gesteQuarantaine ? ' disabled' : ''}>Annuler</button>
    </p>
  </div>`;
}

/** L'issue d'un geste de quarantaine : relue, jamais espérée (§1.3). */
function issueQuarantaine(ui) {
  const i = ui.issueQuarantaine;
  if (!i) return '';
  return i.ok
    ? `<p class="succes" role="status" tabindex="-1" id="issue-quarantaine">${echapper(i.message)}</p>`
    : `<p class="refus" role="alert" tabindex="-1" id="issue-quarantaine">${echapper(i.message)}</p>`;
}

function renderDetections(r, ui = SECURITE_VIDE) {
  const n = r.nombres?.detections ?? (r.detections ?? []).length;
  const lignes = (r.detections ?? []).map((d) => `<tr>
      <td>${outil(d.outil)}</td>
      <td class="technique">${echapper(d.cible === 'forge' ? 'Forge' : String(d.cible ?? '').replace(/^spark:/, ''))}</td>
      <td class="technique cellule-repliee">${d.chemin ? echapper(d.chemin) : '<span class="note">sans chemin</span>'}</td>
      <td>${d.signature ? `<span class="technique">${echapper(d.signature)}</span>` : echapper(d.motif)}${
        d.ligne && !d.signature ? `<br><span class="note technique">${echapper(d.ligne)}</span>` : ''}</td>
      <td class="cellule-action">${celluleQuarantaine(d, ui)}</td>
    </tr>`).join('');
  const aConfirmer = (r.detections ?? []).find((d) => d.id === ui.confirmerQuarantaine && !d.quarantaine);
  const partiel = (r.detections ?? []).length < n
    ? `<p class="note">Les ${(r.detections ?? []).length} premières sur ${n}.</p>` : '';
  return `<section class="rapport__partie" aria-labelledby="titre-detections">
  <h3 id="titre-detections">Détections</h3>
  ${n === 0
    ? `<p>${badge('success', 'aucune')} Aucune détection dans ce rapport.</p>`
    : `<p>${badge('danger', pluriel(n, 'détection', 'détections'))} ${(r.detections ?? []).some((d) => d.quarantaine)
      ? 'Un fichier n’est touché que mis en quarantaine, par un geste.' : 'Aucun fichier n’a été touché.'}</p>${partiel}
  <div class="tableau-enveloppe">
    <p class="tableau-indice">Le tableau défile horizontalement.</p>
    <table>
      <thead><tr><th scope="col">Outil</th><th scope="col">Cible</th><th scope="col">Chemin</th>
        <th scope="col">Signature ou motif</th><th scope="col">Quarantaine</th></tr></thead>
      <tbody>${lignes}</tbody>
    </table>
  </div>
  ${aConfirmer ? confirmationQuarantaine(aConfirmer, ui) : ''}`}
</section>`;
}

/** Reconnus et informations : repliés, chacun avec sa preuve (§79.5). */
function renderReplis(r) {
  const reconnus = r.reconnus ?? [];
  const infos = r.informations ?? [];
  const nReconnus = r.nombres?.reconnus ?? reconnus.length;
  const nInfos = r.nombres?.informations ?? infos.length;
  const liste = (items, rendu) => `<ul class="liste-simple">${items.map(rendu).join('')}</ul>`;
  return `<section class="rapport__partie" aria-labelledby="titre-constats">
  <h3 id="titre-constats">Constats reconnus et informations</h3>
  ${nReconnus ? `<details><summary>${pluriel(nReconnus, 'faux positif connu, reconnu sur preuve',
    'faux positifs connus, reconnus sur preuve')}</summary>
    <ul class="constats">${reconnus.map((c) => `<li><span class="technique">${echapper(c.ligne)}</span>
      <span class="note">Preuve : ${echapper(c.preuve)}</span></li>`).join('')}</ul></details>`
    : '<p class="note">Aucun faux positif connu dans ce rapport.</p>'}
  ${nInfos ? `<details><summary>${pluriel(nInfos, 'information', 'informations')}</summary>
    ${liste(infos, (c) => `<li>${outil(c.outil)} — ${echapper(c.motif)}${c.chemin
      ? ` : <span class="technique cellule-repliee">${echapper(c.chemin)}</span>` : ''}${c.ligne
      ? ` <span class="technique">${echapper(c.ligne)}</span>` : ''}</li>`)}</details>`
    : '<p class="note">Aucune information dans ce rapport.</p>'}
  ${(r.erreurs ?? []).length ? `<div class="avertissement" role="status"><p><strong>Ce que l’analyse n’a pas
    pu faire</strong> :</p>${liste(r.erreurs, (e) => `<li>${echapper(e)}</li>`)}</div>` : ''}
</section>`;
}

/** Ce qui a été lu, et ce qui ne l'a pas été (§79.4). */
function renderPerimetre(r) {
  const p = r.perimetre ?? {};
  const sparks = p.sparks_analyses;
  const corps = sparks === null || sparks === undefined
    ? '<p>La Forge. <span class="note">Les disques des Sparks ne sont lus que par l’analyse complète.</span></p>'
    : `<p>La Forge, et ${sparks.length
      ? `${pluriel(sparks.length, 'Spark en service', 'Sparks en service')} : ${sparks
        .map((s) => `<a class="lien-spark" href="#/sparks/${encodeURIComponent(s)}">${echapper(s)}</a>`).join(', ')}`
      : 'aucun Spark en service'}.</p>${(p.sparks_non_analyses ?? []).length
      ? `<p>Non analysés : ${p.sparks_non_analyses.map((s) => `<span class="technique">${echapper(s.nom)}</span>
        <span class="note">(${echapper(s.motif)})</span>`).join(', ')}.</p>` : ''}`;
  const sautees = (r.sautees ?? []).length
    ? `<p class="note">${pluriel(r.sautees.length, 'analyse demandée pendant celle-ci a été sautée',
      'analyses demandées pendant celle-ci ont été sautées')} : ${r.sautees.map((s) =>
      `${echapper(libelleType(s.type))} (${s.declenchement === 'console' ? 'console' : 'minuteur'},
       <span class="technique">${echapper(date(s.a))}</span>)`).join(', ')}.</p>` : '';
  return `<section class="rapport__partie" aria-labelledby="titre-perimetre">
  <h3 id="titre-perimetre">Périmètre</h3>
  ${corps}
  ${sautees}
</section>`;
}

/** Le rapport ouvert, sous un titre qui dit lequel c'est. */
function renderRapport(ui) {
  if (!ui.donnees.dernier) return '';
  if (ui.rapportErreur) {
    return `<section class="carte bloc" role="alert"><h2>Le rapport n’a pas pu être lu</h2>
      <p>${echapper(ui.rapportErreur)}</p></section>`;
  }
  if (!ui.rapport) {
    return `<section class="carte bloc" aria-busy="true"><h2>Rapport</h2>
      <p class="note" role="status">Lecture du rapport…</p></section>`;
  }
  const r = ui.rapport;
  const titre = `Rapport de l’analyse ${libelleType(r.type)} du ${date(r.fin ?? r.debut)}`;
  return `<section class="carte bloc" aria-labelledby="titre-rapport">
  <h2 id="titre-rapport" tabindex="-1">${echapper(titre)}</h2>
  ${renderDetections(r, ui)}
  ${renderReplis(r)}
  ${renderPerimetre(r)}
</section>`;
}

/** Ce qui est en quarantaine, chaque fichier avec « Restaurer » (§79.8). Absent s'il n'y a rien (§14.4). */
function renderQuarantaine(ui) {
  const fiches = ui.donnees.quarantaine ?? [];
  if (!fiches.length) return '';
  const lignes = fiches.map((f) => {
    const confirmer = ui.confirmerRestauration === f.id;
    return `<li>
      <p><span class="technique cellule-repliee">${echapper(f.chemin)}</span>
        <span class="note">— ${echapper(f.cible === 'forge' ? 'Forge' : String(f.cible ?? '').replace(/^spark:/, ''))},
        <span class="technique">${echapper(f.signature)}</span>, depuis le <span class="technique">${echapper(date(f.date))}</span></span></p>
      ${confirmer ? `<div class="confirmation confirmation--sensible" role="group" aria-labelledby="titre-restaurer-${echapper(f.id)}">
        <p id="titre-restaurer-${echapper(f.id)}"><strong>Restaurer <span class="technique">${echapper(f.chemin)}</span> ?</strong></p>
        <p>Il a été détecté par la signature <span class="technique">${echapper(f.signature)}</span>. Il reprend son chemin,
          son propriétaire, son mode et sa date ; rien n’est écrasé si un fichier occupe déjà ce chemin.</p>
        <p class="confirmation__actions">
          <button type="button" class="bouton bouton--primaire" data-action="confirmer-restauration"${ui.gesteQuarantaine ? ' disabled' : ''}>${
            ui.gesteQuarantaine ? 'Restauration…' : 'Restaurer'}</button>
          <button type="button" class="bouton" data-action="annuler-restauration"${ui.gesteQuarantaine ? ' disabled' : ''}>Annuler</button>
        </p></div>`
        : `<p class="formulaire__actions"><button type="button" class="bouton bouton--compact" data-action="demander-restauration"
          data-quarantaine="${echapper(f.id)}"${ui.gesteQuarantaine ? ' disabled' : ''}
          aria-label="Restaurer ${echapper(f.chemin)}">Restaurer</button></p>`}
    </li>`;
  }).join('');
  return `<section class="carte bloc" aria-labelledby="titre-quarantaine">
  <h2 id="titre-quarantaine" tabindex="-1">Quarantaine</h2>
  <p class="note">${pluriel(fiches.length, 'fichier mis de côté, illisible, jamais supprimé',
    'fichiers mis de côté, illisibles, jamais supprimés')}.</p>
  <ul class="constats">${lignes}</ul>
</section>`;
}

/** Les 30 rapports gardés, du plus récent au plus ancien ; chacun s'ouvre. */
function renderHistorique(ui) {
  const rapports = ui.donnees.rapports ?? [];
  if (!rapports.length) return '';
  const lignes = rapports.map((r) => `<tr${r.id === ui.rapportId ? ' aria-current="true"' : ''}>
      <td class="technique cellule-date">${echapper(date(r.fin ?? r.debut))}</td>
      <td>${echapper(libelleType(r.type))}</td>
      <td>${r.declenchement === 'console' ? 'console' : 'minuteur'}</td>
      <td>${statut(r.statut)}</td>
      <td class="aligne-droite">${echapper(r.nombres?.detections ?? 0)}</td>
      <td class="cellule-action">${r.id === ui.rapportId ? '<span class="note">ouvert</span>'
        : `<button type="button" class="bouton bouton--compact" data-action="ouvrir-rapport" data-rapport="${
          echapper(r.id)}" aria-label="Ouvrir le rapport ${echapper(libelleType(r.type))} du ${echapper(date(r.fin ?? r.debut))}">Ouvrir</button>`}</td>
    </tr>`).join('');
  return `<section class="carte bloc" aria-labelledby="titre-historique">
  <h2 id="titre-historique">Historique</h2>
  <p class="note">${rapports.length === 1 ? 'Le seul rapport gardé par la Forge.'
    : `Les ${rapports.length} derniers rapports gardés par la Forge.`}</p>
  <div class="tableau-enveloppe">
    <p class="tableau-indice">Le tableau défile horizontalement.</p>
    <table>
      <thead><tr><th scope="col">Date</th><th scope="col">Analyse</th><th scope="col">Lancée par</th>
        <th scope="col">Statut</th><th scope="col" class="aligne-droite">Détections</th><th scope="col"><span class="sr-only">Ouvrir</span></th></tr></thead>
      <tbody>${lignes}</tbody>
    </table>
  </div>
</section>`;
}

export function renderSecurite(ui = SECURITE_VIDE) {
  if (ui.status === 'loading') {
    return `${entete()}<section class="carte bloc" aria-busy="true">
  <h2>Analyses</h2><p class="note" role="status">Lecture des analyses de sécurité…</p></section>`;
  }
  if (ui.status === 'erreur' || !ui.donnees) {
    return `${entete()}<section class="carte bloc" role="alert">
  <h2>Les analyses n’ont pas pu être lues</h2>
  <p>${echapper(ui.error || 'La Forge n’a pas répondu.')}</p>
</section>`;
  }
  return `${entete()}
<p class="note" role="status">Lu le <span class="technique">${echapper(date(ui.luA))}</span>.</p>
${renderEtat(ui)}
${issueQuarantaine(ui)}
${renderRapport(ui)}
${renderQuarantaine(ui)}
${renderHistorique(ui)}`;
}
