/**
 * La facette « Sortie » d'un Spark : son état filtré ou non, ses sorties, le socle de la Forge, et la
 * modale qui ouvre une sortie.
 *
 * @spec docs/BACKLOG.md#SPK-195 · docs/DAT.md §78.9 (ce que la console en fait), §78.5 bis (l'état
 *       « sortie filtrée » et le geste « Filtrer la sortie »), §78.7 (ce qui est refusé, « déjà ouverte »),
 *       §78.8 (sur un Spark protégé : ouvrir se refuse, refermer et filtrer se confirment) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-60, SPK-DS-09 (une confirmation qui interrompt sans détruire est
 *       accent, avec un bouton ordinaire)
 * @spec docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.4 (les quatre champs d'une règle et la zone d'aperçu sont
 *       partagés avec l'onglet « Sortie » de la Forge ; le bloc « Socle de la Forge » mène à lui) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-63 · docs/DESIGN_SYSTEM.md §1.3 (l'état relu, jamais espéré),
 *       §1.5 (la couleur ne porte pas seule), §6.8 (la pastille d'un écart porte sa sortie), §6.13
 *       (l'absence se nomme), §6.19 (liste plate), §6.22 (confirmation dans le flux), §6.23 (une
 *       protection ne retient pas un geste qui réduit un risque), §6.27 (modale limitée à la section,
 *       une écriture composable), §14.6
 *
 * Des fonctions pures : des chaînes HTML, sans horloge ni réseau. La zone d'aperçu et le bouton
 * d'engagement sont séparés PARCE QUE l'écran les met à jour SUR PLACE pendant la frappe : repeindre
 * la modale arracherait le focus au champ en cours de saisie (§14.3).
 */

import { renderModale } from './modale.js';
import { dateUtc } from './sla-view.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** État de la modale et des gestes de la facette. */
export const SORTIE_VIDE = {
  open: false,
  values: { protocol: 'tcp', ports: '', destination: '', label: '' },
  apercu: null,        // la réponse de `POST …/egress/validate`
  erreur: null,        // le refus de la validation, avec sa raison
  chargement: false,
  busy: false,
  refusal: null,       // le refus de l'écriture, dans la modale
  confirmingRetrait: null,   // l'identifiant de la sortie dont le retrait attend confirmation
  confirmingFiltre: false,
  busyGeste: false,
  refusGeste: null,    // le refus d'un geste de ligne ou de « Filtrer », en tête de la facette
  issueGeste: null,    // ce que le dernier geste a fait, RELU du serveur
};

/** Le texte saisi → le corps de `POST …/egress` et de `validate`. */
export function definitionDe(values) {
  const icmp = values.protocol === 'icmp';
  const texte = (v) => String(v ?? '').trim();
  return {
    protocol: values.protocol,
    ports: icmp ? null : texte(values.ports),
    destination: texte(values.destination) || null,
    label: texte(values.label),
  };
}

/** Une sortie en une ligne, dans la grammaire de `firewall.?` : ce que l'agent écrirait. */
export const enLigne = (r) => [r.protocol, r.ports, r.destination].filter(Boolean).join(' ');
/**
 * La destination « en clair », seulement quand la règle n'en a pas : une règle qui en a une la porte déjà dans sa ligne
 * (`tcp 5432 203.0.113.10/32`), et la redire (« … vers 203.0.113.10/32 ») était du bruit — vu sur les captures de SPK-196.
 */
export const versOu = (r) => (r.destination ? '' : 'vers toute adresse');
/** Une suite de phrase qui commence par une espace, ou rien. */
const suite = (...morceaux) => { const m = morceaux.filter(Boolean).join(', '); return m ? ` ${m}` : ''; };

// --- la zone d'aperçu ----------------------------------------------------------------------------------

/**
 * Ce que la validation du serveur dit de la saisie. Une sortie que le socle ou une règle ouvre DÉJÀ
 * n'écrirait rien : la zone le dit, et le point d'engagement se désactive (§6.27 : une écriture
 * composable, sinon pas d'engagement actif).
 */
export function renderZoneApercu(ui, { pour = null } = {}) {
  if (ui.erreur) return `<p class="refus" role="alert"><strong>${echapper(ui.erreur)}</strong></p>`;
  const a = ui.apercu;
  if (!a) return `<p class="note">${ui.chargement ? 'Vérification…' : 'Complétez la sortie.'}</p>`;
  if (a.already_open) {
    const par = a.open_by;
    const origine = par?.scope === 'forge' ? 'le socle de la Forge' : 'une sortie de ce Spark';
    return `<p class="avertissement" role="status"><strong>Déjà ouverte</strong> par ${origine} :
      <span class="technique">${echapper(enLigne(par ?? a))}</span>${echapper(suite(versOu(par ?? a)))}. Rien ne serait ajouté.</p>`;
  }
  return `<p class="note" role="status">Ouvrira <span class="technique">${echapper(enLigne(a))}</span>${echapper(suite(versOu(a), pour))}.</p>`;
}

/** La saisie compose-t-elle une écriture ? Un refus, une absence d'aperçu ou « déjà ouverte » : non. */
export const ecritureComposable = (ui) => !ui.erreur && Boolean(ui.apercu) && !ui.apercu.already_open;

// --- la modale --------------------------------------------------------------------------------------------

/**
 * Les quatre champs d'une règle et la zone d'aperçu, sous un préfixe d'identifiants (`sortie` pour la facette d'un
 * Spark, `socle` pour l'onglet de la Forge). Une seule définition : la grammaire de la règle est la même des deux
 * côtés (DAT §78.16.1), et deux copies diraient un jour deux choses.
 */
export function renderChampsRegle(ui, prefixe = 'sortie') {
  const v = ui.values;
  const icmp = v.protocol === 'icmp';
  return `
      <div class="champ">
        <label for="${prefixe}-protocol">Protocole</label>
        <select class="controle" id="${prefixe}-protocol" name="protocol">
          <option value="tcp"${v.protocol === 'tcp' ? ' selected' : ''}>TCP</option>
          <option value="udp"${v.protocol === 'udp' ? ' selected' : ''}>UDP</option>
          <option value="icmp"${icmp ? ' selected' : ''}>ICMP (ping, traceroute)</option>
        </select>
      </div>
      <div class="champ" data-${prefixe}-ports${icmp ? ' hidden' : ''}>
        <label for="${prefixe}-ports">Ports</label>
        <input class="controle technique" id="${prefixe}-ports" name="ports" type="text" autocomplete="off"
               spellcheck="false" value="${echapper(v.ports)}" aria-describedby="${prefixe}-ports-aide">
        <p class="champ__aide" id="${prefixe}-ports-aide">Un port (587), une plage (8000-8100) ou une liste (25,465,587).</p>
      </div>
      <div class="champ">
        <label for="${prefixe}-destination">Destination</label>
        <input class="controle technique" id="${prefixe}-destination" name="destination" type="text" autocomplete="off"
               spellcheck="false" value="${echapper(v.destination)}" aria-describedby="${prefixe}-destination-aide">
        <p class="champ__aide" id="${prefixe}-destination-aide">Une adresse IPv4 ou un réseau (203.0.113.0/24). Vide : toute adresse. Un nom de domaine ne se filtre pas.</p>
      </div>
      <div class="champ">
        <label for="${prefixe}-label">Étiquette</label>
        <input class="controle" id="${prefixe}-label" name="label" type="text" autocomplete="off" maxlength="120"
               value="${echapper(v.label)}" aria-describedby="${prefixe}-label-aide">
        <p class="champ__aide" id="${prefixe}-label-aide">À quoi sert cette sortie, en une ligne.</p>
      </div>
      <div id="${prefixe}-apercu" aria-live="polite">${renderZoneApercu(ui, prefixe === 'socle' ? { pour: 'pour tous les Sparks filtrés' } : {})}</div>`;
}

function renderModaleSortie(ui) {
  return renderModale({
    ouverte: Boolean(ui.open), id: 'sortie', titre: 'Sorties de ce Spark',
    engagement: 'Ouvrir cette sortie',
    occupee: ui.busy, desactivee: !ecritureComposable(ui), refus: ui.refusal,
    corps: renderChampsRegle(ui, 'sortie'),
  });
}

// --- les listes ---------------------------------------------------------------------------------------------

function renderRegle(r, ui, { protege }) {
  const origine = r.origin === 'suggestion' ? 'proposée depuis la cellule' : 'posée depuis la console';
  const retrait = ui.confirmingRetrait === r.id
    ? `<div class="confirmation confirmation--sensible" role="group" aria-label="Confirmer la fermeture de la sortie">
         <p><strong>Refermer la sortie « ${echapper(enLigne(r))} » ?</strong></p>
         <p class="confirmation__consequence">Si la sortie de ce Spark est filtrée, ce qu’il joignait par elle
           sera refusé sur-le-champ. Elle se rouvre par « Ajouter une sortie ».</p>
         ${protege ? `<p class="confirmation__consequence">Ce Spark est protégé : la protection ne retient pas ce
           geste, qui réduit ce qu’il peut joindre, et elle reste en place.</p>` : ''}
         <p class="confirmation__actions">
           <button type="button" class="bouton" data-sortie-confirme-retrait="${echapper(r.id)}"${ui.busyGeste ? ' disabled' : ''}>Refermer la sortie</button>
           <button type="button" class="bouton" data-sortie-annule-retrait>Annuler</button>
         </p>
       </div>`
    : '';
  return `<li data-sortie-regle="${echapper(r.id)}">
    <span class="technique">${echapper(enLigne(r))}</span>${versOu(r) ? ` <span class="absence">${echapper(versOu(r))}</span>` : ''}
    <span class="actions-ligne">
      <button type="button" class="bouton bouton--compact" data-sortie-retrait="${echapper(r.id)}"
        aria-label="Retirer la sortie ${echapper(enLigne(r))}">Retirer</button>
    </span>
    <div class="sonde__corps">
      ${r.label ? `<p>${echapper(r.label)}</p>` : ''}
      <p class="note">${origine}, le ${echapper(dateUtc(r.created_at))}</p>
      ${retrait}
    </div></li>`;
}

function renderSocle(socle) {
  if (!socle.length) {
    return '<p class="absence">Le socle de la Forge est vide : seules les sorties de ce Spark passent.</p>';
  }
  return `<ul class="liste-administrable">${socle.map((r) => `<li>
    <span class="technique">${echapper(enLigne(r))}</span>${versOu(r) ? ` <span class="absence">${echapper(versOu(r))}</span>` : ''}
    ${r.label ? `<div class="sonde__corps"><p class="note">${echapper(r.label)}</p></div>` : ''}</li>`).join('')}</ul>`;
}

/** L'état filtré ou non, avec son geste quand il en a un (§6.8), et sa confirmation dans le flux (§6.22). */
function renderEtat(egress, ui, { nom, protege }) {
  if (egress.filtered) {
    const ecart = egress.cell_filtered === false
      ? `<p class="avertissement" role="status"><strong>La cellule ne porte pas le filtre</strong> : Incus la
          laisse sortir librement, quoi que dise le registre.</p>` : '';
    return `<p><span class="badge badge--success"><span class="badge__point" aria-hidden="true"></span>Filtrée</span>
      Seul ce qui est listé ci-dessous sort. <strong>Tout le reste est refusé.</strong></p>${ecart}`;
  }
  const n = egress.socle.length;
  const m = egress.rules.length;
  const confirmation = ui.confirmingFiltre
    ? `<div class="confirmation confirmation--sensible" role="group" aria-label="Confirmer le filtrage de la sortie">
         <p><strong>Filtrer la sortie de « ${echapper(nom)} » ?</strong></p>
         <p class="confirmation__consequence">Ne passeront plus que le socle de la Forge (${n} sortie${n > 1 ? 's' : ''})
           et ${m === 0 ? 'aucune sortie propre à ce Spark' : m === 1 ? 'la sortie de ce Spark' : `les ${m} sorties de ce Spark`}. Toute autre
           connexion sortante sera refusée sur-le-champ : ce que la pile emploie et qui n’est pas listé cessera de
           marcher. Ouvrez-le d’abord.</p>
         ${protege ? `<p class="confirmation__consequence">Ce Spark est protégé : la protection ne retient pas ce
           geste, qui réduit ce qu’il peut joindre, et elle reste en place.</p>` : ''}
         <p class="confirmation__actions">
           <button type="button" class="bouton" data-sortie-confirme-filtre${ui.busyGeste ? ' disabled' : ''}>Filtrer maintenant</button>
           <button type="button" class="bouton" data-sortie-annule-filtre>Annuler</button>
         </p>
       </div>`
    : '';
  return `<p><span class="badge badge--neutral"><span class="badge__point" aria-hidden="true"></span>Non filtrée</span>
      Tout sort : aucun filtre n’est posé sur ce Spark.
      ${ui.confirmingFiltre ? '' : '<button type="button" class="bouton bouton--compact" data-sortie-filtrer>Filtrer la sortie</button>'}</p>
    ${confirmation}`;
}

/**
 * La facette Sortie (SPK-DS-60). `egress` vaut `null` quand sa lecture a échoué : l'écran le dit, il ne
 * montre ni « filtrée » ni « non filtrée » (§14.6).
 */
export function renderSortieFacette(egress, ui = SORTIE_VIDE, { nom = '', protege = false } = {}) {
  if (egress == null) {
    return `<section class="carte bloc" aria-labelledby="titre-sortie">
  <h2 id="titre-sortie">Sortie</h2>
  <p class="absence" role="status">La sortie n’a pas pu être lue : rien ne dit ce que ce Spark peut joindre.</p>
</section>`;
  }
  const issue = ui.issueGeste
    ? `<p class="succes" role="status" tabindex="-1" data-sortie-issue>${echapper(ui.issueGeste)}</p>` : '';
  const refus = ui.refusGeste
    ? `<div class="refus" role="alert"><p><strong>${echapper(ui.refusGeste)}</strong></p></div>` : '';
  const regles = egress.rules.length
    ? `<ul class="liste-administrable">${egress.rules.map((r) => renderRegle(r, ui, { protege })).join('')}</ul>`
    : '<p class="absence">Aucune sortie propre à ce Spark : seul le socle de la Forge s’applique.</p>';
  return `
<section class="carte bloc" aria-labelledby="titre-sortie">
  <h2 id="titre-sortie">Sortie</h2>
  ${refus}${issue}
  ${renderEtat(egress, ui, { nom, protege })}
</section>
<section class="carte bloc" aria-labelledby="titre-sorties-spark">
  <h2 id="titre-sorties-spark">Sorties de ce Spark</h2>
  ${regles}
  <p class="actions-section"><button type="button" class="bouton" data-ouvre="sortie">Ajouter une sortie</button></p>
  ${renderModaleSortie(ui)}
</section>
<section class="carte bloc" aria-labelledby="titre-socle">
  <h2 id="titre-socle">Socle de la Forge</h2>
  <p class="note">Pour tous les Sparks de la Forge ; il ne se modifie pas d’ici, mais à l’onglet
    <a href="#/forge/sortie">Sortie de la Forge</a>.</p>
  ${renderSocle(egress.socle)}
</section>`;
}
