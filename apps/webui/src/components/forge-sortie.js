/**
 * L'onglet « Sortie » de la Forge : le socle de sortie, ce qu'il gouverne, « Retirer » confirmé dans le flux,
 * « Ajouter au socle » dans une modale limitée à la section.
 *
 * @spec docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.4 (ce que la console en fait), §78.16.2 (ce que le serveur
 *       refuse : ouvrir le socle tant qu'un Spark filtré est protégé ; retirer jamais), §78.16.1 (la lecture :
 *       le compte des Sparks gouvernés) · docs/DESIGN_SYSTEM_APP.md SPK-DS-63, SPK-DS-60 (la facette d'un Spark),
 *       SPK-DS-09 (une confirmation qui interrompt sans détruire est accent, avec un bouton ordinaire) ·
 *       docs/DESIGN_SYSTEM.md §1.3 (l'état relu, jamais espéré), §1.5, §1.5 bis (l'écran nomme, le manuel
 *       explique), §5.2 (l'onglet est une destination), §6.4 (paires terme / valeur), §6.13 (états de vue ; un
 *       relevé se date), §6.19 (liste plate), §6.22 (confirmation dans le flux), §6.23 (une protection ne retient
 *       pas un geste qui réduit un risque), §6.27 (modale limitée à la section), §9.7, §14.5, §14.6, §14.7,
 *       §14.9 (le serveur fait autorité : l'écran prévient, il ne désactive pas) · docs/manuel/M16-sortie.md
 *
 * Des fonctions pures : des chaînes HTML, sans horloge ni réseau. Les champs d'une règle, la zone d'aperçu et
 * la grammaire d'une ligne viennent de `sortie-view.js` : ce sont ceux de la facette d'un Spark, pas une copie.
 */

import { renderModale } from './modale.js';
import { dateUtc } from './sla-view.js';
import { SORTIE_VIDE, ecritureComposable, enLigne, renderChampsRegle, versOu } from './sortie-view.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** L'état de l'onglet : la lecture, la modale, le geste de ligne. */
export const SORTIE_FORGE_VIDE = Object.freeze({
  status: 'loading', donnees: null, error: null, luA: null,
  open: false,
  values: Object.freeze({ ...SORTIE_VIDE.values }),
  apercu: null,        // la réponse de `POST /v1/forge/egress/validate`
  erreur: null,        // le refus de la validation, avec sa raison
  chargement: false,
  busy: false,
  refusal: null,       // le refus de l'écriture, dans la modale
  confirmingRetrait: null,   // l'identifiant de la règle dont le retrait attend confirmation
  busyGeste: false,
  refusGeste: null,    // le refus d'un retrait, en tête de l'onglet
  issueGeste: null,    // ce que le dernier geste a fait, RELU du serveur
});

const nomme = (noms) => noms.map((n) => `« ${echapper(n)} »`).join(', ');

/** Ce qu'un retrait coupe, dit avec le compte du serveur (§78.16.2) : « 3 Sparks filtrés ». */
export function texteRetrait(sparks) {
  const n = sparks?.filtered ?? 0;
  if (n === 0) return 'Aucun Spark filtré n’est gouverné par le socle pour l’instant : rien ne serait coupé.';
  return `${n} Spark${n > 1 ? 's' : ''} filtré${n > 1 ? 's' : ''}`;
}

function renderRegle(r, ui, sparks) {
  const origine = r.origin === 'seed' ? 'd’origine' : 'posée depuis la console';
  const protegesNommes = sparks.protected_filtered ?? [];
  const confirmation = ui.confirmingRetrait === r.id
    ? `<div class="confirmation confirmation--sensible" role="group" aria-label="Confirmer la fermeture de la sortie du socle">
         <p><strong>Refermer la sortie « ${echapper(enLigne(r))} » au socle ?</strong></p>
         <p class="confirmation__consequence">Elle cesse de s’ouvrir pour ${sparks.filtered
           ? `${echapper(texteRetrait(sparks))} : ce qu’ils joignaient par elle sera refusé sur-le-champ, sauf s’ils l’ouvrent eux-mêmes`
           : 'aucun Spark filtré pour l’instant'}. Elle se rouvre par « Ajouter une sortie au socle ».</p>
         ${protegesNommes.length ? `<p class="confirmation__consequence">Parmi eux, protégés : ${nomme(protegesNommes)}. La protection ne retient pas ce
           geste, qui réduit ce qu’ils peuvent joindre, et elle reste en place.</p>` : ''}
         <p class="confirmation__actions">
           <button type="button" class="bouton" data-socle-confirme-retrait="${echapper(r.id)}"${ui.busyGeste ? ' disabled' : ''}>Refermer la sortie au socle</button>
           <button type="button" class="bouton" data-socle-annule-retrait>Annuler</button>
         </p>
       </div>`
    : '';
  return `<li data-socle-regle="${echapper(r.id)}">
    <span class="technique">${echapper(enLigne(r))}</span>${versOu(r) ? ` <span class="absence">${echapper(versOu(r))}</span>` : ''}
    <span class="actions-ligne">
      <button type="button" class="bouton bouton--compact" data-socle-retrait="${echapper(r.id)}"
        aria-label="Retirer du socle la sortie ${echapper(enLigne(r))}">Retirer</button>
    </span>
    <div class="sonde__corps">
      ${r.label ? `<p>${echapper(r.label)}</p>` : ''}
      <p class="note">${origine}, le ${echapper(dateUtc(r.created_at))}</p>
      ${confirmation}
    </div></li>`;
}

function renderModaleSocle(ui) {
  return renderModale({
    ouverte: Boolean(ui.open), id: 'socle', titre: 'Socle de sortie de la Forge',
    engagement: 'Ajouter au socle',
    occupee: ui.busy, desactivee: !ecritureComposable(ui), refus: ui.refusal,
    corps: renderChampsRegle(ui, 'socle'),
  });
}

/** Ce que le socle gouverne, en paires terme / valeur (§6.4), et les Sparks protégés NOMMÉS d'avance (§14.9). */
function renderGouverne(sparks) {
  const proteges = sparks.protected_filtered ?? [];
  const avertissement = proteges.length
    ? `<p class="avertissement" role="status"><strong>Ouvrir une sortie au socle est refusé tant que ${proteges.length > 1 ? 'ces Sparks sont' : 'ce Spark est'} protégé${proteges.length > 1 ? 's' : ''} et filtré${proteges.length > 1 ? 's' : ''} :
         ${nomme(proteges)}.</strong> Le socle leur est appliqué : l’ouvrir élargirait ce qu’ils peuvent joindre. Retirer une sortie reste possible.</p>`
    : '';
  // Les valeurs suivent leur terme (`definitions`) : en pleine largeur, `definitions--serrees` les rejetterait à l'autre bout de la carte.
  return `<dl class="definitions">
      <div class="def"><dt>Sparks filtrés</dt><dd class="technique">${echapper(sparks.filtered ?? 0)}</dd></div>
      <div class="def"><dt>Sparks non filtrés</dt><dd class="technique">${echapper(sparks.unfiltered ?? 0)}</dd></div>
    </dl>${avertissement}`;
}

/**
 * L'onglet « Sortie » de la Forge (SPK-DS-63). `ui.status` : `loading`, `erreur` ou `pret`. Un socle qui n'a pas pu
 * être lu ne montre rien de ce qu'il ouvre (§14.6).
 */
export function renderSortieForge(ui) {
  if (ui.status === 'loading') {
    return `<section class="carte bloc" aria-labelledby="titre-socle-forge">
  <h2 id="titre-socle-forge">Socle de sortie de la Forge</h2>
  <p class="note" role="status">Lecture du socle…</p>
</section>`;
  }
  if (ui.status === 'erreur' || !ui.donnees) {
    return `<section class="carte bloc" aria-labelledby="titre-socle-forge">
  <h2 id="titre-socle-forge">Socle de sortie de la Forge</h2>
  <div class="refus" role="alert"><p><strong>Le socle n’a pas pu être lu :</strong> ${echapper(ui.error ?? 'réponse vide')}.
    Rien ne dit ce que les Sparks filtrés peuvent joindre.</p></div>
  <p><button type="button" class="bouton" data-action="relire-sortie-forge">Relire le socle</button></p>
</section>`;
  }
  const sparks = ui.donnees.sparks ?? {};
  const regles = ui.donnees.rules ?? [];
  const issue = ui.issueGeste
    ? `<p class="succes" role="status" tabindex="-1" data-socle-issue>${echapper(ui.issueGeste)}</p>` : '';
  const refus = ui.refusGeste
    ? `<div class="refus" role="alert"><p><strong>${echapper(ui.refusGeste)}</strong></p></div>` : '';
  const liste = regles.length
    ? `<ul class="liste-administrable">${regles.map((r) => renderRegle(r, ui, sparks)).join('')}</ul>`
    : '<p class="absence">Aucune sortie au socle : tout ce qui n’est pas ouvert par le Spark lui-même est refusé.</p>';
  return `
<section class="carte bloc" aria-labelledby="titre-socle-forge">
  <h2 id="titre-socle-forge">Socle de sortie de la Forge</h2>
  <p>Le socle s’applique à tous les Sparks filtrés. Tout ce qu’il n’ouvre pas, et que le Spark n’ouvre pas
    lui-même, est refusé. <a href="#/manuel/M16">Manuel M16 — La sortie des Sparks</a></p>
  ${renderGouverne(sparks)}
  <p class="note">Relevé le ${echapper(dateUtc(ui.luA))}.</p>
  ${refus}${issue}
  ${liste}
  <p class="actions-section"><button type="button" class="bouton" data-ouvre="socle">Ajouter une sortie au socle</button></p>
  ${renderModaleSocle(ui)}
</section>`;
}
