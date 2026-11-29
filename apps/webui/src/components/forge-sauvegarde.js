/**
 * L'onglet « Sauvegarde externe » de la Forge : la destination S3, sa clé, et la modale qui les règle.
 *
 * @spec docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (la destination : cinq états, la batterie V1–V12, le mot de
 *       passe de garde), §67.4 (la clé : montrée une fois, retapée, réaffichée), §67.10 (la fenêtre de gestion :
 *       l'état vide, la modale « saisie → rapport → clé ») · docs/DESIGN_SYSTEM_APP.md SPK-DS-10 (l'avertissement de
 *       coquille), SPK-DS-17 (le message du S3, replié), SPK-DS-26 (un texte que le produit ne vérifie pas le dit),
 *       SPK-DS-56 · docs/DESIGN_SYSTEM.md §1.3 (pas de succès simulé), §1.5 (la couleur ne porte pas seule), §6.8
 *       (pastilles), §6.9 (champs), §6.13 (états d'une vue), §6.22 (confirmation dans le flux), §6.23, §6.27 (une
 *       modale limitée à une section), §14.6 (mesure indisponible) · docs/manuel/M15-sauvegarde-externe.md
 *
 * Des fonctions pures : elles rendent des chaînes HTML, sans lire l'horloge ni le réseau, donc éprouvables sans
 * navigateur. **Aucun secret n'y entre** : la clé secrète du S3 ne revient jamais du serveur, la clé de sauvegarde
 * n'est rendue que par l'unique réponse qui la génère et par le geste gardé « Afficher la clé » — et elle n'est
 * posée dans la page que le temps d'une modale.
 */

import { renderModale } from './modale.js';

export const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Le nom d'un onglet de ce degré, et celui du chapitre qui explique. */
export const MANUEL_SAUVEGARDE = '#/manuel/M15';

/** L'état de l'onglet. `modale` vaut `null` tant qu'aucune n'est ouverte : une seule à la fois (§6.27). */
export const SAUVEGARDE_VIDE = {
  status: 'loading',
  error: null,
  cible: null,        // la réponse de `GET /v1/backup/target`
  alertes: null,      // `true` / `false` : un canal d'alerte hors bande veille-t-il ? `null` : non lu
  luA: null,
  modale: null,
  refusGeste: null,   // le refus d'un geste de section, dit à côté de ses commandes
  // SPK-165 · §67.10 : la fenêtre de gestion — chaque section lit et se dit SEULE (chargement, vide, erreur), et garde sa dernière lecture datée.
  inventaire: { statut: 'idle', donnees: null, erreur: null },   // `POST /v1/backup/inventory` : ce que le S3 porte
  travaux: { statut: 'idle', donnees: null, erreur: null },      // `GET /v1/backup/jobs` : ce qui court, attend, les issues récentes
  gestion: { purge: null, verifs: {}, ouverts: {} },             // la confirmation de purge ouverte, les vérifications rendues, les listes dépliées
  // SPK-166 · §67.10 : les clés de lecture gardées (la section « Clé »), lues À PART — leur lecture échouée n'efface rien d'autre.
  cles: { statut: 'idle', donnees: null, erreur: null },
};

/** Cinq états, jamais confondus (§14.6). La couleur dit la nature ; le libellé, lui, ne change jamais. */
export const ETATS = {
  non_configuree: { libelle: 'Non configurée', badge: 'neutral' },
  a_finaliser: { libelle: 'À finaliser', badge: 'accent' },
  saine: { libelle: 'Saine', badge: 'success' },
  degradee: { libelle: 'Dégradée', badge: 'danger' },
  desactivee: { libelle: 'Désactivée', badge: 'neutral' },
};

const VERDICTS = {
  ok: { libelle: 'OK', badge: 'success' },
  avertissement: { libelle: 'Avertissement', badge: 'accent' },
  echec: { libelle: 'Échec', badge: 'danger' },
  non_verifiable: { libelle: 'Non vérifiable', badge: 'neutral' },
  non_execute: { libelle: 'Non exécuté', badge: 'neutral' },
  information: { libelle: 'À savoir', badge: 'brand' },
};

const ADRESSAGES = [
  { valeur: 'auto', libelle: 'Automatique' },
  { valeur: 'path', libelle: 'Dans le chemin (path)' },
  { valeur: 'virtual', libelle: 'Dans le nom d’hôte (virtual)' },
];

export function badge(couleur, libelle, { point = true } = {}) {
  return `<span class="badge badge--${couleur}">${point ? '<span class="badge__point" aria-hidden="true"></span>' : ''}${echapper(libelle)}</span>`;
}

export const badgeEtat = (etat) => {
  const e = ETATS[etat] ?? { libelle: String(etat ?? 'inconnu'), badge: 'neutral' };
  return badge(e.badge, e.libelle);
};

/** Une date UTC ISO, en clair et en chiffres tabulaires (§3.1), ou l'absence NOMMÉE (§14.5). */
export function date(iso, absence) {
  if (!iso) return echapper(absence);
  return `<time class="technique" datetime="${echapper(iso)}">${echapper(String(iso).replace('T', ' ').replace(/:\d\dZ$/, '').replace('Z', ''))} UTC</time>`;
}

// --- le rapport de la batterie (V1–V12) ----------------------------------------------------------------------------

/**
 * La batterie, ligne par ligne : verdict, cause typée, remède, et le message du S3 **replié** (SPK-DS-17).
 * Un rapport absent se dit (§14.6) ; il ne se remplace pas par une liste vide.
 *
 * Une LISTE et non un tableau : le détail d'une ligne est ce qui compte, et un tableau à trois colonnes le
 * rejetait hors de l'écran à 390 px, derrière un défilement que rien ne signalait (§8.1 : aucun contenu
 * essentiel n'est masqué). `anomaliesSeulement` sert la modale, où douze lignes noieraient la seule qui
 * explique le refus : on n'y garde que les échecs et les avertissements, et on compte le reste.
 */
export function renderRapport(rapport, { anomaliesSeulement = false, libelle = 'Vérifications de la destination, de V1 à V12' } = {}) {
  if (!rapport?.verdicts?.length) {
    return '<p class="absence">Aucune vérification n’a encore été faite.</p>';
  }
  const gardes = anomaliesSeulement
    ? rapport.verdicts.filter((v) => v.etat === 'echec' || v.etat === 'avertissement')
    : rapport.verdicts;
  const autres = rapport.verdicts.length - gardes.length;
  const lignes = gardes.map((v) => {
    const e = VERDICTS[v.etat] ?? { libelle: String(v.etat ?? ''), badge: 'neutral' };
    return `<li>
      <p class="rapport-liste__titre"><span class="technique">${echapper(v.code)}</span>
        <strong>${echapper(v.titre)}</strong> ${badge(e.badge, e.libelle)}${
          v.cause ? ` <span class="champ__aide technique">${echapper(v.cause)}</span>` : ''}</p>
      ${v.message ? `<p>${echapper(v.message)}</p>` : ''}
      ${v.remede ? `<p class="champ__aide"><strong>À faire :</strong> ${echapper(v.remede)}</p>` : ''}
      ${v.brut
        ? `<details class="repli"><summary>Message du S3</summary><p class="technique">${echapper(v.brut)}</p></details>`
        : ''}
    </li>`;
  }).join('');
  const reste = anomaliesSeulement
    ? `<p class="champ__aide">${autres > 0
        ? `${autres} autre${autres > 1 ? 's' : ''} vérification${autres > 1 ? 's' : ''} : OK, non vérifiables ou non exécutées.`
        : ''}</p>`
    : '';
  if (!gardes.length) {
    return '<p class="absence">Aucune anomalie relevée.</p>';
  }
  return `<ul class="rapport-liste" aria-label="${echapper(libelle)}">${lignes}</ul>${reste}`;
}

// --- les avertissements de coquille ------------------------------------------------------------------------------------

/** Un avertissement qui dure tant que sa cause dure : accent, jamais rouge, `role="status"` (SPK-DS-10). */
export function avertissement(titre, texte, commande = '') {
  return `<div class="avertissement" role="status">
    <p><strong>${echapper(titre)}</strong></p>
    <p>${texte}</p>
    ${commande}
  </div>`;
}

/** La première ligne bloquante en échec du rapport, pour dire POURQUOI la destination est dégradée. */
function premiereCause(rapport) {
  return rapport?.verdicts?.find((v) => v.etat === 'echec' && v.bloquant) ?? null;
}

function renderAvertissements(cible, alertes) {
  const morceaux = [];
  if (cible.state === 'a_finaliser') {
    morceaux.push(avertissement(
      'La clé de sauvegarde n’est pas confirmée.',
      'Tant que vous ne l’avez pas retapée pour prouver que vous la gardez ailleurs que sur cette Forge, '
      + 'aucune sauvegarde ne part.',
      '<p><button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="confirmer">Confirmer la clé</button></p>'));
  }
  if (cible.state === 'degradee') {
    const v = premiereCause(cible.report);
    // SPK-163 : une destination dégradée PAR SES ENVOIS (trois de suite ont échoué) n'a pas de vérification en échec à citer :
    // dire « la dernière vérification a échoué » serait faux. La Forge réessaie, et se rétablit au premier envoi réussi.
    const cause = cible.state_cause === 'generations' && !v
      ? 'Trois envois de suite ont échoué. La Forge réessaie ; la destination se rétablira au premier envoi qui réussit.'
      : (v?.message ?? 'La dernière vérification a échoué.');
    morceaux.push(avertissement(
      'La destination ne répond plus comme attendu.',
      `${echapper(cause)}${
        cible.state_since ? ` Depuis ${date(cible.state_since, '')}.` : ''}${
        v?.remede ? ` <strong>À faire :</strong> ${echapper(v.remede)}` : ''}`));
  }
  if (cible.transport_clair) {
    morceaux.push(avertissement(
      'Transport non chiffré.',
      'Ce point d’accès est joint en <code>http</code>, sur une adresse locale ou privée. '
      + 'Acceptable pour un S3 interne ; jamais pour un fournisseur public.'));
  }
  if (cible.state !== 'desactivee' && alertes === false) {
    morceaux.push(avertissement(
      'Aucun canal d’alerte n’est actif.',
      'Une panne de la destination ne se verra qu’ici : vous ne serez pas prévenu hors de cette console. '
      + '<a href="#/forge/alertes">Régler les alertes</a>.'));
  }
  return morceaux.join('');
}

// --- l'onglet --------------------------------------------------------------------------------------------------------------

function renderVide() {
  return `
<section class="carte bloc" aria-labelledby="titre-sauvegarde">
  <h1 id="titre-sauvegarde">Sauvegarde externe</h1>
  <p class="absence">Aucune destination de sauvegarde n’est configurée : les disques de cette Forge
  ne quittent pas cette machine, et rien n’est sauvegardé ailleurs.</p>
  <p class="note">Une destination est un S3 — chez un fournisseur ou le vôtre —, où la Forge envoie des archives
  <strong>chiffrées avant l’envoi</strong>. <a href="${MANUEL_SAUVEGARDE}">Manuel M15 — Sauvegarde externe</a></p>
  <p class="actions-section"><button type="button" class="bouton bouton--primaire" data-sauvegarde-ouvre="configurer">Configurer la destination</button></p>
</section>`;
}

function renderSectionEtat(cible, alertes, refusGeste) {
  const actif = cible.state !== 'desactivee';
  const refus = refusGeste
    ? `<div class="refus" role="alert"><p><strong>${echapper(refusGeste)}</strong></p></div>` : '';
  return `
<section class="carte bloc" aria-labelledby="titre-sauvegarde">
  <h1 id="titre-sauvegarde">Sauvegarde externe</h1>
  <h2 id="titre-sauvegarde-etat">État</h2>
  <dl class="definitions">
    <div class="def"><dt>État</dt><dd>${badgeEtat(cible.state)}${
      cible.state_since ? ` <span class="champ__aide">depuis ${date(cible.state_since, '')}</span>` : ''}</dd></div>
    <div class="def"><dt>Dernière vérification</dt><dd>${date(cible.last_check_at, 'Aucune vérification pour l’instant.')}</dd></div>
    <div class="def"><dt>Prochaine vérification</dt><dd>${actif
      ? date(cible.next_check_at, 'À la prochaine passe de la sonde.')
      : 'Aucune : la destination est désactivée.'}</dd></div>
    ${cible.last_ok_at ? `<div class="def"><dt>Dernier succès</dt><dd>${date(cible.last_ok_at, '')}</dd></div>` : ''}
  </dl>
  ${renderAvertissements(cible, alertes)}
  ${refus}
  <h3>Vérifications</h3>
  ${renderRapport(cible.report)}
  ${actif
    ? '<p class="actions-section"><button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="verifier">Vérifier maintenant</button></p>'
    : ''}
</section>`;
}

function renderSectionReglages(cible, confirmeDesactivation) {
  const actif = cible.state !== 'desactivee';
  const desactivation = confirmeDesactivation
    ? `<div class="confirmation" role="group" aria-label="Confirmer la désactivation">
         <p><strong>Désactiver la sauvegarde externe ?</strong></p>
         <p class="confirmation__consequence">Plus aucune génération ne partira et la sonde s’arrête. Les réglages
         sont gardés, et les archives déjà sur le S3 y restent. Le mot de passe de la sauvegarde est demandé.</p>
         <p class="confirmation__actions">
           <button type="button" class="bouton bouton--primaire" data-sauvegarde-ouvre="desactiver">Continuer</button>
           <button type="button" class="bouton" data-sauvegarde-annule-desactivation>Annuler</button>
         </p>
       </div>`
    : '';
  return `
<section class="carte bloc" aria-labelledby="titre-sauvegarde-reglages">
  <h2 id="titre-sauvegarde-reglages">Réglages</h2>
  <dl class="definitions">
    <div class="def"><dt>Point d’accès</dt><dd><span class="technique">${echapper(cible.endpoint_url)}</span></dd></div>
    <div class="def"><dt>Région</dt><dd><span class="technique">${echapper(cible.region)}</span></dd></div>
    <div class="def"><dt>Bucket</dt><dd><span class="technique">${echapper(cible.bucket)}</span></dd></div>
    <div class="def"><dt>Préfixe</dt><dd>${cible.prefix ? `<span class="technique">${echapper(cible.prefix)}</span>` : 'Aucun préfixe : à la racine du bucket.'}</dd></div>
    <div class="def"><dt>Adressage</dt><dd>${echapper(ADRESSAGES.find((a) => a.valeur === cible.addressing)?.libelle ?? cible.addressing)}</dd></div>
    <div class="def"><dt>Identifiant d’accès</dt><dd><span class="technique">${echapper(cible.access_key_id ?? '')}</span></dd></div>
    <div class="def"><dt>Clé secrète</dt><dd>${cible.secret_set ? 'Enregistrée — elle ne s’affiche jamais.' : 'Absente.'}</dd></div>
    <div class="def"><dt>Plafond de débit</dt><dd>${Number(cible.bandwidth_limit_mbit) > 0
      ? `<span class="technique">${echapper(cible.bandwidth_limit_mbit)} Mbit/s</span> — tenu dans l’envoi, dès la génération suivante`
      : 'Illimité — l’envoi prend tout le lien qu’il trouve.'}</dd></div>
  </dl>
  <p class="actions-section">
    <button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="configurer">Modifier la destination</button>
    <button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="plafond">Modifier le plafond de débit</button>
    ${actif
      ? '<button type="button" class="bouton bouton--compact" data-sauvegarde-desactiver>Désactiver</button>'
      : '<button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="reactiver">Réactiver</button>'}
  </p>
  ${desactivation}
</section>`;
}

function renderSectionCle(cible, cles = '') {
  const cle = cible.key ?? {};
  return `
<section class="carte bloc" aria-labelledby="titre-sauvegarde-cle">
  <h2 id="titre-sauvegarde-cle">Clé de sauvegarde</h2>
  <dl class="definitions">
    <div class="def"><dt>Identifiant</dt><dd><span class="technique">${echapper(cle.id ?? '')}</span></dd></div>
    <div class="def"><dt>Confirmation</dt><dd>${cle.confirmed
      ? `${badge('success', 'Confirmée')} ${date(cle.confirmed_at, '')}`
      : badge('accent', 'Non confirmée')}</dd></div>
  </dl>
  <p class="note">Perdre la Forge <strong>et</strong> cette clé, c’est perdre toutes les archives : elles sont
  chiffrées avant l’envoi, et le fournisseur ne peut pas les lire.</p>
  <p class="actions-section">
    ${cle.confirmed ? '' : '<button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="confirmer">Confirmer la clé</button>'}
    <button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="reveler">Afficher la clé</button>
  </p>
  ${cles}
</section>`;
}

/**
 * La fenêtre de gestion (§67.10, §6.27) : cinq sections — *État*, *Sparks sauvegardés*, *Travaux*, *Réglages*, *Clé* —, chacune titrée et seule dans
 * ses états. Les deux sections qui lisent le S3 sont composées à part (`forge-sauvegarde-gestion.js`) et passées en `insertions` : ce fichier ne dépend pas
 * d'elles, elles dépendent de lui.
 */
export function renderSauvegarde(etat = SAUVEGARDE_VIDE, insertions = {}) {
  if (etat.status === 'loading') {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde" aria-busy="true">
  <h1 id="titre-sauvegarde">Sauvegarde externe</h1><p class="sr-only" role="status">Chargement…</p></section>`;
  }
  if (etat.status === 'error') {
    return `<section class="carte bloc" aria-labelledby="titre-sauvegarde">
  <h1 id="titre-sauvegarde">Sauvegarde externe</h1><p class="refus" role="alert">${echapper(etat.error)}</p></section>`;
  }
  const cible = etat.cible ?? {};
  const corps = cible.state === 'non_configuree' || !cible.state
    ? renderVide()
    : renderSectionEtat(cible, etat.alertes, etat.refusGeste)
      + (insertions.sparks ?? '') + (insertions.travaux ?? '')
      + renderSectionReglages(cible, Boolean(etat.confirmeDesactivation))
      + renderSectionCle(cible, insertions.cles ?? '');
  // SPK-166 : la modale de récupération et celle des clés de lecture sont composées à part (`forge-recuperation.js`) ; il n'y en a jamais deux (§6.27).
  return `${corps}${insertions.modale ?? renderModaleSauvegarde(etat.modale, cible)}`;
}

// --- les modales ---------------------------------------------------------------------------------------------------------------

function champMotDePasse(cible, id) {
  const garde = cible?.guard_set;
  return `<div class="champ">
    <label for="${id}">Mot de passe de la sauvegarde</label>
    <input type="password" id="${id}" name="password" class="controle" autocomplete="off" aria-describedby="${id}-aide">
    <p class="champ__aide" id="${id}-aide">${garde
      ? 'Exigé à chaque geste — il n’y a pas de session déverrouillée.'
      : '<strong>Aucun mot de passe n’est encore fixé.</strong> Celui que vous donnez ici deviendra le mot de passe '
        + 'de la sauvegarde, et sera exigé ensuite. Il ne se confond pas avec celui des alertes.'}</p>
  </div>`;
}

function champ(id, nom, libelle, valeur, { aide = '', type = 'text', placeholder = '', autocomplete = 'off' } = {}) {
  return `<div class="champ">
    <label for="${id}">${echapper(libelle)}</label>
    <input type="${type}" id="${id}" name="${nom}" class="controle" value="${echapper(valeur ?? '')}"
           autocomplete="${autocomplete}"${placeholder ? ` placeholder="${echapper(placeholder)}"` : ''}${
             aide ? ` aria-describedby="${id}-aide"` : ''}>
    ${aide ? `<p class="champ__aide" id="${id}-aide">${aide}</p>` : ''}
  </div>`;
}

/** Les valeurs d'un formulaire de configuration, lues d'un `FormData` — sans la clé secrète ni les mots de passe. */
export function saisieConfig(donnees) {
  const lire = (n) => String(donnees.get(n) ?? '').trim();
  return {
    endpoint_url: lire('endpoint_url'), region: lire('region'), bucket: lire('bucket'),
    prefix: lire('prefix'), addressing: lire('addressing') || 'auto', access_key_id: lire('access_key_id'),
  };
}

function corpsConfigurer(modale, cible) {
  const deja = cible?.state && cible.state !== 'non_configuree';
  const v = modale.saisie ?? {
    endpoint_url: deja ? cible.endpoint_url : '', region: deja ? cible.region : '', bucket: deja ? cible.bucket : '',
    prefix: deja ? cible.prefix : '', addressing: deja ? cible.addressing : 'auto',
    access_key_id: '',
  };
  return `
    <p class="note">La Forge vérifie la destination <strong>avant</strong> de l’enregistrer : si une vérification
    échoue, rien n’est gardé et la raison s’affiche ici. <a href="${MANUEL_SAUVEGARDE}">Manuel M15</a></p>
    ${champ('sauv-url', 'endpoint_url', 'Point d’accès (URL)', v.endpoint_url, {
      type: 'url', placeholder: 'https://s3.exemple.org',
      aide: 'En <code>https</code>. Le <code>http</code> n’est admis que vers une adresse locale ou privée.' })}
    ${champ('sauv-region', 'region', 'Région', v.region, { placeholder: 'eu-west-3' })}
    ${champ('sauv-bucket', 'bucket', 'Bucket', v.bucket)}
    ${champ('sauv-prefixe', 'prefix', 'Préfixe (facultatif)', v.prefix, {
      aide: 'Un dossier de base dans le bucket, si le bucket sert à autre chose.' })}
    <div class="champ">
      <label for="sauv-adressage">Adressage</label>
      <select id="sauv-adressage" name="addressing" class="controle">
        ${ADRESSAGES.map((a) => `<option value="${a.valeur}"${v.addressing === a.valeur ? ' selected' : ''}>${echapper(a.libelle)}</option>`).join('')}
      </select>
    </div>
    ${champ('sauv-acces', 'access_key_id', 'Identifiant d’accès', v.access_key_id, {
      placeholder: deja ? `${cible.access_key_id ?? ''} (à ressaisir)` : '', autocomplete: 'off' })}
    <div class="champ">
      <label for="sauv-secret">Clé secrète</label>
      <input type="password" id="sauv-secret" name="secret_access_key" class="controle" autocomplete="off"
             placeholder="${deja && cible.secret_set ? 'inchangée' : ''}" aria-describedby="sauv-secret-aide">
      <p class="champ__aide" id="sauv-secret-aide">${deja && cible.secret_set
        ? 'Laissez vide pour conserver celle qui est enregistrée : elle ne s’affiche jamais.'
        : 'Elle est scellée par la Forge dès l’enregistrement et ne s’affiche plus jamais.'}</p>
    </div>
    ${champMotDePasse(cible, 'sauv-mot')}
    ${modale.rapport ? `<h3>Ce que la vérification a relevé</h3>${renderRapport(modale.rapport, { anomaliesSeulement: true })}` : ''}`;
}

function corpsCle(modale) {
  return `
    <p class="note"><strong>Voici la clé de sauvegarde.</strong> Elle n’est montrée qu’<strong>une fois</strong> ici.
    Perdre la Forge <strong>et</strong> cette clé, c’est perdre toutes les archives. Copiez-la
    <strong>ailleurs que sur cette Forge</strong>.</p>
    <div class="champ">
      <label for="sauv-cle">Clé de sauvegarde</label>
      <textarea id="sauv-cle" class="controle technique" readonly rows="3" spellcheck="false"
                aria-describedby="sauv-cle-aide">${echapper(modale.cle ?? '')}</textarea>
      <p class="champ__aide" id="sauv-cle-aide">Valeur définie par la Forge : elle se copie, elle ne se modifie pas.</p>
    </div>
    <div class="champ">
      <label for="sauv-retape">Retapez ou recollez la clé pour confirmer</label>
      <input type="text" id="sauv-retape" name="cle_retapee" class="controle technique" autocomplete="off"
             spellcheck="false" aria-describedby="sauv-retape-aide" value="${echapper(modale.saisie?.cle_retapee ?? '')}">
      <p class="champ__aide" id="sauv-retape-aide">Tant que vous ne l’avez pas fait, la destination reste
      <strong>à finaliser</strong> et aucune sauvegarde ne part. Majuscules, espaces et tirets n’importent pas.</p>
    </div>`;
}

function corpsConfirmer(modale, cible) {
  return `
    <p class="note">Retapez la clé de sauvegarde pour prouver que vous la gardez ailleurs que sur cette Forge.
    Si vous ne l’avez plus, « Afficher la clé » la montre de nouveau.</p>
    <div class="champ">
      <label for="sauv-retape">Clé de sauvegarde</label>
      <input type="text" id="sauv-retape" name="cle_retapee" class="controle technique" autocomplete="off"
             spellcheck="false" value="${echapper(modale.saisie?.cle_retapee ?? '')}">
    </div>
    ${champMotDePasse(cible, 'sauv-mot')}`;
}

function corpsReveler(modale, cible) {
  if (modale.etape === 'revelee') {
    return `
    <p class="note">Cette clé ouvre <strong>toutes</strong> les archives. Cet affichage est journalisé et notifié.</p>
    <div class="champ">
      <label for="sauv-cle">Clé de sauvegarde</label>
      <textarea id="sauv-cle" class="controle technique" readonly rows="3" spellcheck="false">${echapper(modale.cle ?? '')}</textarea>
    </div>`;
  }
  return `
    <p class="note">La clé de sauvegarde ouvre toutes les archives. Son affichage est <strong>journalisé et notifié</strong>
    hors bande.</p>
    ${champMotDePasse(cible, 'sauv-mot')}`;
}

const MODALES = {
  configurer: { titre: 'Destination de la sauvegarde externe', engagement: 'Vérifier et enregistrer' },
  confirmer: { titre: 'Confirmer la clé de sauvegarde', engagement: 'Confirmer la clé' },
  reveler: { titre: 'Clé de sauvegarde', engagement: 'Afficher la clé' },
  verifier: { titre: 'Vérifier la destination', engagement: 'Vérifier maintenant' },
  desactiver: { titre: 'Désactiver la sauvegarde externe', engagement: 'Désactiver la sauvegarde' },
  reactiver: { titre: 'Réactiver la sauvegarde externe', engagement: 'Réactiver' },
  plafond: { titre: 'Plafond de débit', engagement: 'Régler le plafond' },
};

/** La valeur du plafond saisie, en entier — `null` si le champ est vide ou n'est pas un entier : le serveur refuse de toute façon (`422`). */
export function saisiePlafond(donnees) {
  const brut = String(donnees.get('bandwidth_limit_mbit') ?? '').trim();
  return /^[0-9]+$/.test(brut) ? Number(brut) : null;
}

export function renderModaleSauvegarde(modale, cible) {
  if (!modale?.type) return '';
  const def = MODALES[modale.type];
  if (!def) return '';
  let titre = def.titre;
  let engagement = def.engagement;
  let corps;
  if (modale.type === 'configurer') {
    if (modale.etape === 'cle') {
      titre = 'Clé de sauvegarde';
      engagement = 'Confirmer la clé';
      corps = corpsCle(modale);
    } else {
      corps = corpsConfigurer(modale, cible);
    }
  } else if (modale.type === 'confirmer') {
    corps = corpsConfirmer(modale, cible);
  } else if (modale.type === 'reveler') {
    corps = corpsReveler(modale, cible);
    // La clé est affichée : il n'y a plus rien à engager, la modale dit « Fermer ».
    if (modale.etape === 'revelee') engagement = null;
  } else if (modale.type === 'verifier') {
    corps = `<p class="note">La batterie entière est rejouée, <strong>y compris l’envoi d’une part de 5 Mio</strong>
    (une écriture de sonde, aussitôt supprimée).</p>${champMotDePasse(cible, 'sauv-mot')}`;
  } else if (modale.type === 'plafond') {
    const actuel = Number(cible?.bandwidth_limit_mbit) || 0;
    corps = `<p class="note">Le plafond limite le débit de l’<strong>envoi</strong> d’une sauvegarde, pour ne pas saturer le lien de la Forge.
    Il vaut dès la génération suivante ; une génération en cours garde le sien. Le réglage est journalisé, mais ne notifie personne : il ne change ni vers où partent les disques ni leur sécurité.</p>
    ${champ('sauv-plafond', 'bandwidth_limit_mbit', 'Plafond (Mbit/s)', String(modale.saisie?.plafond ?? actuel), {
      type: 'number', aide: '0 = illimité. Un entier de 0 à 100 000.' })}${champMotDePasse(cible, 'sauv-mot')}`;
  } else if (modale.type === 'desactiver') {
    corps = `<p class="note">Plus aucune génération ne partira et la sonde s’arrête. Les réglages sont gardés.
    <strong>Cette désactivation est journalisée et notifiée</strong> hors bande.</p>${champMotDePasse(cible, 'sauv-mot')}`;
  } else {
    corps = `<p class="note">La destination est <strong>revérifiée</strong> avant d’être rétablie : elle ne se déclare
    pas saine sur la foi de ce qu’elle était avant de s’éteindre.</p>${champMotDePasse(cible, 'sauv-mot')}`;
  }
  return renderModale({
    ouverte: true, id: 'sauvegarde', titre, corps, engagement,
    refus: modale.refus ?? null, occupee: Boolean(modale.occupee),
  });
}
