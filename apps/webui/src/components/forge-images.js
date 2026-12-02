/**
 * Écran « catalogue d'images » — onglet Images sous Forge.
 *
 * @spec docs/BACKLOG.md#SPK-32 · docs/BACKLOG.md#SPK-92 · docs/DAT.md §33.6 (le
 *       dépôt se lit en direct et le catalogue se coche), §33.7 (retirer une
 *       entrée, et ses deux refus) · docs/DESIGN_SYSTEM.md §6.22 (une
 *       confirmation reste dans le flux), §6.23 (une action sensible se
 *       confirme) · DESIGN_SYSTEM_APP.md SPK-DS-09 (accent, pas rouge) ·
 *       docs/DAT.md §33 (le catalogue), §33.2 (ajouter
 *       est un geste explicite), §33.3 (le relevé, ses trois états, sa date),
 *       §33.4 (ce que le catalogue n'est pas), §34.1 (l'onglet Images est la
 *       surface du catalogue : il décrit la Forge, pas un Spark) ·
 *       docs/DAT.md §26.2 (la saisie est recueillie par une modale limitée
 *       à la section), §34.2 · docs/DESIGN_SYSTEM.md §6.14, §6.24, §6.27,
 *       §5.4 (afficher et saisir ne partagent pas la même surface), §14.6, §14.7
 *
 * Le catalogue existait par l'API sans avoir d'écran : le relevé était daté et
 * ses trois états distingués, mais rien ne les affichait. Un exploitant ne
 * pouvait pas voir qu'une image avait disparu de son dépôt.
 */

import { formatDate } from './forge-view.js';
import { renderModale } from './modale.js';
import { renderDepotModale, DEPOT_VIDE } from './forge-depot.js';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Les trois états du §33.3, jamais confondus.
 *
 * `unknown` n'est pas une panne : c'est un relevé qui n'a pas eu lieu. Le
 * rendre en `danger` ferait croire à une image retirée du dépôt, ce qui est
 * précisément la confusion que le §14.6 interdit.
 */
export const ETATS = {
  verified: { label: 'Vérifiée', token: 'success',
              sens: 'présente chez son dépôt au dernier relevé' },
  missing: { label: 'Absente', token: 'danger',
             sens: 'le dépôt ne la publie plus' },
  unknown: { label: 'Non relevée', token: 'accent',
             sens: 'jamais relevée, ou relevé impossible' },
};

export function etatOf(valeur) {
  return ETATS[valeur] ?? { label: String(valeur ?? 'inconnu'), token: 'neutral', sens: '' };
}

/**
 * Date du dernier relevé, commune à toutes les entrées.
 *
 * Une capacité sans date serait crue à jour — c'est la règle du §27.8, et elle
 * vaut ici pour la même raison : le relevé est explicite, pas continu.
 */
export function dernierReleve(images = []) {
  const dates = images.map((i) => i.verified_at).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/**
 * La confirmation du retrait, RENDUE DANS LE FLUX du tableau (§6.22).
 *
 * Retirer une entrée est une action **sensible** au sens du §6.23 : son effet
 * porte au-delà de la surface courante, puisque l'image cesse d'être proposée à
 * la création. Elle n'est pas destructive pour autant — l'entrée se recoche
 * depuis le dépôt —, donc l'accent et un bouton ordinaire, jamais le rouge de ce
 * qui détruit (SPK-DS-09).
 */
function renderRetrait(image, refus) {
  return `<tr class="ligne-retrait"><td colspan="7">
  <div class="confirmation confirmation--sensible" role="group"
       aria-label="Confirmer le retrait de ${echapper(image.label)}">
    <p><strong>Retirer « ${echapper(image.label)} » du catalogue ?</strong></p>
    <p class="confirmation__consequence">Elle ne sera plus proposée à la création.
    Les Sparks qui l’emploient déjà ne sont pas touchés, et l’entrée se recoche
    depuis le dépôt.</p>
    ${refus ? `<p class="refus" role="alert"><strong>${echapper(refus)}</strong></p>` : ''}
    <p class="confirmation__actions">
      <button type="button" class="bouton" data-confirme-retrait="${echapper(image.id)}">
        Retirer du catalogue</button>
      <button type="button" class="bouton" data-annule-retrait>Annuler</button>
    </p>
  </div>
</td></tr>`;
}

/**
 * Ce que l'amorçage sait poser sur une image, dit PAR le catalogue (SPK-98).
 *
 * @spec docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.14 (le catalogue publie une
 *       table, pas un booléen), §42.11 (la table des familles) ·
 *       docs/DESIGN_SYSTEM.md §14.5 (une absence se nomme), §14.6, §14.7
 *
 * Demandé par le responsable : « il faut signaler dans le registre des images
 * chaque famille avec quoi elle est compatible ou pas ». Un « amorçage non pris
 * en charge » ne suffisait plus dès lors qu'une famille peut être servie sans
 * avoir Docker — il faut dire **laquelle**.
 *
 * La colonne nomme donc ce qui SERA posé, et se tait sur le reste. Elle
 * n'énumère pas les absences : lister « pas de Docker, pas de Compose » sur une
 * Alpine écrirait deux fois le même fait, et le §14.5 veut qu'une absence soit
 * nommée une fois. C'est le libellé « SSH seul » qui la porte.
 */
export function renderCapacites(image) {
  const capacites = image.capabilities;
  // §14.6 : un catalogue plus ancien que ce code ne rend pas ce bloc. « Pas
  // relevé » n'est ni « servi » ni « non servi » — on ne prétend pas savoir.
  if (!capacites) return '<span class="note">—</span>';
  const famille = image.family
    ? `<span class="technique">${echapper(image.family)}</span>` : '';
  if (!capacites.ssh) {
    return `<span class="badge badge--neutral">non servie</span>
      <span class="note">la cellule tourne ; à équiper soi-même</span>`;
  }
  const posee = capacites.docker
    ? '<span class="badge badge--success">SSH + Docker</span>'
    : '<span class="badge badge--accent">SSH seul</span>';
  const pourquoi = capacites.docker ? ''
    : '<span class="note">aucun dépôt Docker amont pour cette famille</span>';
  return `${posee} ${famille} ${pourquoi}`;
}

function renderLigne(image, ui) {
  const { label, token, sens } = etatOf(image.state);
  const ligne = `<tr>
  <td class="cellule-nom">${echapper(image.label)}${
    /* SPK-174 · §69.3 : l'état « par défaut » et sa commande occupent le MÊME emplacement, sous le nom :
       la pastille sur la ligne qui l'est, le bouton sur toute autre ligne VÉRIFIÉE. Pour une entrée
       absente ou non relevée, ce n'est pas une commande morte (§1.4) : son objet n'existe pas, la
       création ne les propose pas. Le bouton n'est PAS dans la colonne des actions : il l'élargissait
       jusqu'à rogner « Retirer » à 1280 et 1440 px (vu en capture). */
    image.is_default
      ? '<div><span class="badge badge--neutral">Par défaut</span></div>'
      : (image.state === 'verified'
        ? `<div><button type="button" class="bouton bouton--compact" data-defaut="${echapper(image.id)}"
      aria-label="Définir ${echapper(image.label)} comme image par défaut">Définir par défaut</button></div>`
        : '')}</td>
  <td class="technique cellule-dense">${echapper(image.reference)}</td>
  <td><span class="badge badge--${token}" title="${echapper(sens)}">` +
    `<span class="badge__point" aria-hidden="true"></span>${echapper(label)}</span></td>
  <td>${renderCapacites(image)}</td>
  <td class="technique">${echapper(formatDate(image.verified_at)) || '—'}</td>
  <td>${echapper(image.detail)}</td>
  ${/* Pas de `.actions-ligne` ici : elle pose `display:flex`, ce qui sort la
       cellule du modèle de tableau. MESURÉ — la cellule tombait à 40 px dans une
       ligne de 68, et le bouton chevauchait le séparateur de la ligne suivante
       (DESIGN_SYSTEM.md §13.2 : le genre de défaut que seule la capture montre). */ ''}
  <td class="cellule-action">
    <button type="button" class="bouton bouton--compact" data-retire="${echapper(image.id)}"
      aria-label="Retirer ${echapper(image.label)} du catalogue">Retirer</button>
  </td>
</tr>`;
  return ui.retrait === image.id
    ? ligne + renderRetrait(image, ui.retraitRefus)
    : ligne;
}

/**
 * Commande de la section « Catalogue », et la modale qu'elle ouvre.
 *
 * §33.2 : ajouter est un geste EXPLICITE, jamais le formulaire de création.
 * §5.4 point 1 : le catalogue AFFICHE, la modale RECUEILLE — ils ne partagent
 * pas la même surface. Le formulaire s'ouvrait auparavant dans le flux, sous le
 * tableau qu'il décrit : la section portait alors deux sujets, et l'on pouvait
 * tabuler hors de la saisie sans s'en apercevoir.
 *
 * Insérer un élément DANS une section reste une modale (§6.27) — c'est l'écran
 * de création d'un Spark, objet de premier plan, qui garde sa destination.
 *
 * Le déclencheur reste visible pendant la saisie : c'est lui qui reçoit le focus
 * à la fermeture.
 */
function renderAjout(ui) {
  const modale = renderModale({
    ouverte: Boolean(ui.open), id: 'image', titre: 'Catalogue',
    engagement: 'Ajouter au catalogue', refus: ui.refusal, occupee: ui.busy,
    corps: `
    <div class="champ">
      <label for="image-reference">Référence</label>
      <input class="controle technique" id="image-reference" name="reference" type="text"
             autocomplete="off" placeholder="images:debian/13"
             value="${echapper(ui.values.reference)}">
      <p class="champ__aide">Forme « dépôt:alias ». L’entrée naît non relevée :
      elle ne devient utilisable qu’après un relevé.</p>
    </div>
    <div class="champ">
      <label for="image-label">Libellé</label>
      <input class="controle" id="image-label" name="label" type="text"
             autocomplete="off" value="${echapper(ui.values.label)}">
    </div>`,
  });
  return modale;
}

/**
 * Les deux commandes de la section « Catalogue », et rien d'autre (§6.27).
 *
 * Elles ne prouvent pas la même chose, et c'est pourquoi elles restent deux
 * (§33.6). Cocher dans le dépôt ne peut produire qu'une référence publiée, et le
 * serveur la reconfirme : l'entrée naît vérifiée. Saisir une référence est une
 * **déclaration**, qui ne prouve rien : l'entrée naît non relevée.
 *
 * La saisie libre ne disparaît pas pour autant. Elle reste la seule voie quand le
 * dépôt ne répond pas, et vers un alias publié depuis la dernière lecture.
 */
function renderCommandes() {
  return `<p class="formulaire__actions">
    <button type="button" class="bouton bouton--primaire" data-ouvre="depot">
      Ajouter depuis le dépôt</button>
    <button type="button" class="bouton" data-ouvre="image">
      Saisir une référence</button>
  </p>`;
}

export const CATALOGUE_VIDE = {
  open: false, busy: false, refusal: null, syncing: false,
  values: { reference: '', label: '' },
  // §33.7 : le retrait se confirme DANS le flux, ligne par ligne. On retient
  // donc quelle ligne est en cours de confirmation, et le refus qu'elle a reçu.
  retrait: null, retraitRefus: null,
  // SPK-174 · DAT §69.3 : le résultat du dernier « Définir par défaut » — le refus mot pour mot, ou la
  // phrase qui confirme ce que le serveur a RELU (jamais un succès simulé, design system §1.3).
  defautRefus: null, defautInfo: null,
};

/** Vue complète du catalogue. */
export function renderCatalogue({ status = 'loading', images = [], error = null,
                                  ui = CATALOGUE_VIDE, depot = DEPOT_VIDE } = {}) {
  if (status === 'loading') {
    return `<div class="carte bloc" aria-busy="true">
      <p class="sr-only" role="status">Chargement du catalogue…</p>
      ${Array.from({ length: 4 }, (_, i) =>
        `<span class="squelette" style="display:block;width:${70 - i * 8}%;margin-bottom:var(--space-3)"></span>`).join('')}
    </div>`;
  }
  if (status === 'error') {
    return `<div class="carte"><div class="etat-vue etat-vue--erreur" role="alert">
      <h2>Le catalogue n’a pas pu être lu</h2>
      <p>${echapper(error?.message ?? 'Cause inconnue.')}</p>
      <p style="margin-top:var(--space-4)"><button type="button" class="bouton" data-action="reessayer">Réessayer</button></p>
    </div></div>`;
  }

  const releve = dernierReleve(images);
  const compte = images.reduce((acc, i) => ({ ...acc, [i.state]: (acc[i.state] ?? 0) + 1 }), {});

  const corps = images.length
    ? `<div class="tableau-enveloppe">
    <p class="tableau-indice">Le tableau défile horizontalement.</p>
    <table>
      <thead><tr>
        <th scope="col">Image</th><th scope="col">Référence</th>
        <th scope="col">État</th>
        <th scope="col">Ce que l’amorçage y pose</th>
        <th scope="col">Dernier relevé</th>
        <th scope="col">Ce que le relevé a constaté</th>
        <th scope="col"><span class="sr-only">Actions</span></th>
      </tr></thead>
      <tbody>${images.map((i) => renderLigne(i, ui)).join('')}</tbody>
    </table>
  </div>`
    : `<div class="etat-vue">
      <h2>Le catalogue est vide</h2>
      <p>Aucune image n’est enregistrée : aucun Spark ne peut être créé.</p>
    </div>`;

  return `
<header class="entete-entite">
  <div class="entete-entite__identite"><h1>Images</h1></div>
  <p class="note">
    ${releve
      ? `Dernier relevé le <span class="technique">${echapper(formatDate(releve))}</span>.`
      : 'Aucun relevé n’a encore eu lieu.'}
    Les images ne sont pas revérifiées à chaque ouverture : interroger le dépôt à
    chaque fois rendrait la création tributaire d’un service extérieur.
    <button type="button" class="bouton bouton--compact" data-action="relever-images"
      ${ui.syncing ? 'disabled' : ''}>${ui.syncing ? 'Relevé…' : 'Relever le catalogue'}</button>
  </p>
</header>
<section class="carte bloc" aria-labelledby="titre-catalogue">
  <h2 id="titre-catalogue">Catalogue</h2>
  ${ui.defautRefus ? `<p class="refus" role="alert">${echapper(ui.defautRefus)}</p>` : ''}
  ${ui.defautInfo ? `<p class="succes" role="status" tabindex="-1" data-defaut-info>${echapper(ui.defautInfo)}</p>` : ''}
  ${corps}
  ${(compte.missing || compte.unknown)
    ? `<p class="avertissement" role="status">${
        [compte.missing ? `${compte.missing} image(s) absente(s) du dépôt` : null,
         compte.unknown ? `${compte.unknown} non relevée(s)` : null]
          .filter(Boolean).join(' et ')} : elles restent affichées, mais ne sont
      pas proposées à la création. Les faire disparaître ferait croire qu’elles
      n’ont jamais existé.</p>`
    : ''}
  ${renderCommandes()}
  ${/* Une seule modale à la fois (§6.27) : l'état garantit l'exclusivité, le
       rendu ne fait que la refléter. */ ''}
  ${depot.open ? renderDepotModale(depot) : renderAjout(ui)}
  <p class="note">Les images <strong>système</strong> avec lesquelles une cellule
  se crée — pas un registre, et pas les images Docker de vos piles.
  <a href="#/manuel/M5">Manuel M5 — Ce catalogue n’est pas un registre d’images</a></p>
</section>`;
}

/**
 * Onglets de second degré (docs/DAT.md §34.1, DESIGN_SYSTEM.md §5.4).
 *
 * Ce sont de **véritables destinations** — on doit pouvoir recharger la page sur
 * « Images » ou sur « Instantanés » —, donc des liens dans un `nav` avec
 * `aria-current="page"`, et surtout **pas** un `tablist`. Le critère est l'URL,
 * jamais l'apparence.
 *
 * Un onglet change ce que l'on REGARDE : il ne porte aucune action, car les
 * actions appartiennent à la section qu'il révèle.
 */
export function renderOnglets(onglets, courant, etiquette) {
  return `<nav class="onglets" aria-label="${echapper(etiquette)}">${
    onglets.map(([href, libelle]) =>
      `<a href="${echapper(href)}" class="onglet${href === courant ? ' onglet--courant' : ''}"${
        href === courant ? ' aria-current="page"' : ''}>${echapper(libelle)}</a>`).join('')}</nav>`;
}

// SPK-39 : le journal est une destination sous Forge, pas une facette d'un
// Spark — il couvre TOUS les Sparks (docs/DAT.md §36.8.1).
export const ONGLETS_FORGE = [['#/forge', 'Pools'], ['#/forge/images', 'Images'],
                             // SPK-64 · §43.6 : le CATALOGUE vit ici, parce
                             // qu'il décrit la Forge et non un Spark. Ce qui
                             // descend se décide en revanche Spark par Spark.
                             ['#/forge/environnement', 'Environnement'],
                             // SPK-77 · §38.8.5 : le DNS décrit la Forge, pas un
                             // Spark — la page couvre TOUS les Sparks, et
                             // surtout les noms qui n'appartiennent à aucun.
                             ['#/forge/dns', 'DNS'],
                             // SPK-115 · §60 : ce qui attend dans TOUS les
                             // Sparks. Un index : chaque ligne mène au Spark.
                             ['#/forge/propositions', 'Propositions'],
                             // SPK-93 · §52.11 : la supervision decrit la FORGE
                             // — la somme de ses Sparks et leur repartition. Ce
                             // qu'un Spark consomme se regarde dans sa fenetre.
                             ['#/forge/supervision', 'Supervision'],
                             // SPK-188 · §76 : tous les SLA d'instantanés et toutes
                             // les sondes de santé de la FORGE, en un tableau de bord
                             // qui MÈNE au Spark. Aucun geste ici : il reste à la
                             // fenêtre du Spark (un seul endroit pour décider).
                             ['#/forge/sla', 'SLA'],
                             ['#/forge/sante', 'Santé'],
                             // SPK-171 · §70.5 : ce que le SYSTÈME de la Forge
                             // attend — paquets, redémarrage, version, pools.
                             ['#/forge/mises-a-jour', 'Mises à jour'],
                             // SPK-199 · §79.7 : ce que les analyses de sécurité de la
                             // Forge ont trouvé — sur elle et sur les disques de ses
                             // Sparks. Elle suit les mises à jour : c'est aussi le système.
                             ['#/forge/securite', 'Sécurité'],
                             // SPK-196 · §78.16.4 : le SOCLE de sortie décrit la FORGE — il vaut pour
                             // tous les Sparks filtrés. Ce qu'un Spark ouvre en plus se règle
                             // dans sa fenêtre, à sa facette « Sortie » (SPK-195).
                             ['#/forge/sortie', 'Sortie'],
                             // SPK-62 · §47.3.0 bis : un canal d'alerte décrit
                             // la FORGE, et les gestes qu'il rapporte portent
                             // sur n'importe lequel de ses Sparks. Il vient
                             // avant le journal : on règle ce qui veille, puis
                             // on lit ce qui s'est passé.
                             ['#/forge/alertes', 'Alertes'],
                             // SPK-161 · §67.10 : où partent les disques de la FORGE — une
                             // destination S3, sa clé, sa vérification. Ce n'est pas la
                             // surveillance d'un Spark : c'est ce qui sort de la machine.
                             ['#/forge/sauvegarde', 'Sauvegarde'],
                             ['#/forge/journal', 'Journal']];

/**
 * Facettes d'un Spark (DESIGN_SYSTEM.md §6.27) : ce qui se lit ensemble.
 *
 * SPK-98 · SPK-DS-24 : certaines facettes n'existent que si le Spark a de quoi
 * les remplir. `capacite` nomme ce qu'il faut pour que la destination existe ;
 * une facette sans `capacite` est offerte à tous les Sparks.
 */
export const FACETTES_SPARK = [
  ['', 'Infos'],
  // SPK-104 · §54.10 : trois textes longs qui s'éditent sont une DESTINATION,
  // pas un encart de la facette Infos — la règle qui a déjà sorti le terminal
  // (§34.1, SPK-DS-04). Elle vient en second parce qu'elle répond à « qu'est-ce
  // que ce Spark », la question qu'on se pose avant toutes les autres.
  ['notes', 'Notes'],
  ['routes', 'Routes'],
  // SPK-195 · §78.9 : ce qui SORT du Spark, juste après ce qui y entre (les routes). Un onglet est une
  // ADRESSE : la facette d'un Spark non filtré se met en favori pendant qu'on prépare son filtre.
  ['sortie', 'Sortie'],
  ['cles', 'Clés'],
  ['instantanes', 'Instantanés'],
  // SPK-93 · §52.11 : les courbes de CE Spark, comparees a SES quotas. Elles
  // se lisent, comme les infos ; la facette vient donc avant celles qui
  // s'emploient.
  ['mesures', 'Mesures'],
  // SPK-186 · §75.10 : la santé de CE Spark. Elle suit les mesures — ce que consomme le Spark — et
  // précède l'environnement : elle se lit, et se règle par une modale. Un onglet est une ADRESSE :
  // une sonde en panne se met en favori et se partage.
  ['sante', 'Santé'],
  // SPK-58 · §43 : ce que la pile du locataire RECEVRA. La facette vient après
  // les instantanés et avant le terminal : elle se lit, quand celui-ci s'emploie.
  ['environnement', 'Environnement'],
  // SPK-43 · SPK-DS-04 : le terminal est une DESTINATION, avec sa propre
  // adresse — ni une section, ni une modale.
  ['terminal', 'Terminal'],
  // SPK-44 · §37.6 : ce que le locataire fait tourner, en LECTURE. La facette
  // vient après le terminal parce qu'elle s'observe, quand celui-ci s'emploie.
  // SPK-98 · SPK-DS-24 : la famille de l'image décide. Une Alpine n'aura jamais
  // de Docker — Docker n'y publie aucun dépôt amont —, et un onglet est une
  // ADRESSE : il se recharge, se met en favori, se partage, et promet un sujet.
  // Le laisser en place ferait promettre au produit ce qu'il vient de refuser
  // d'installer.
  ['docker', 'Docker', 'docker'],
  ['journal', 'Journal'],
];

/**
 * Les facettes que CE Spark offre réellement (SPK-DS-24).
 *
 * @spec docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.13 ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-24
 *
 * `docker_enabled` vient du registre, où la création l'a posé depuis la famille
 * de l'image et où le relevé le corrige (§42.13). On le lit plutôt que le
 * relevé d'amorçage : la barre doit être juste à l'ouverture de l'écran, avant
 * qu'aucune commande n'ait été exécutée dans la cellule.
 *
 * Une valeur ABSENTE vaut « oui ». C'est délibéré : un `undefined` vient d'un
 * appelant qui n'a pas encore la fiche, et retirer l'onglet sur cette base le
 * ferait clignoter à chaque chargement. Le registre, lui, rend toujours 0 ou 1.
 */
export function facettesDe(spark = null) {
  const offertes = {
    docker: spark == null || spark.docker_enabled == null
      || Boolean(spark.docker_enabled),
  };
  return FACETTES_SPARK.filter(([, , capacite]) =>
    !capacite || offertes[capacite]);
}

/** Une facette demandée que ce Spark n'offre pas retombe sur la première. */
export function facetteOffertes(spark, facette) {
  return facettesDe(spark).some(([suffixe]) => suffixe === (facette || ''))
    ? (facette || '') : '';
}

export function renderOngletsSpark(nom, courant, spark = null) {
  const base = `#/sparks/${encodeURIComponent(nom)}`;
  return renderOnglets(
    facettesDe(spark).map(([suffixe, libelle]) =>
      [suffixe ? `${base}/${suffixe}` : base, libelle]),
    courant ? `${base}/${courant}` : base,
    `Facettes de ${nom}`);
}

export function renderOngletsForge(courant) {
  return renderOnglets(ONGLETS_FORGE, courant, 'Sections de la Forge');
}
