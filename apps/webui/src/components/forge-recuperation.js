/**
 * La récupération d'un Spark depuis la sauvegarde externe — la modale, ses trois étapes, et les clés de lecture de la section « Clé ».
 *
 * @spec docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (livraison D : UNE modale limitée à la section « Sparks sauvegardés », trois étapes dans la même surface — choix
 *       et contrôles, déroulé, rapport —, trois portes, l'engagement n'est pas offert tant que l'aperçu n'est pas ok pour la saisie courante, la clé d'une AUTRE Forge,
 *       la clé de lecture gardée sur coche explicite avec le mot de passe de garde), §67.10 (la section « Clé » : les clés de lecture, ajouter, retirer) ·
 *       docs/DESIGN_SYSTEM.md §1.3 (pas de succès simulé), §1.5 (la couleur ne porte pas seule), §6.9 (champs), §6.13 (états d'une vue), §6.22 (la confirmation dans le flux),
 *       §6.23, §6.27 (une modale limitée à une section ; elle n'en ouvre pas une autre), §9.7, §9.9 (une action indisponible dans un état connu reste visible et dit
 *       pourquoi) · docs/DESIGN_SYSTEM_APP.md SPK-DS-10, SPK-DS-17, SPK-DS-26, SPK-DS-56, SPK-DS-58, SPK-DS-59 · docs/manuel/M15-sauvegarde-externe.md
 *
 * Des fonctions pures : des chaînes HTML, sans horloge ni réseau. **L'écran ne décide d'aucune règle** : l'aperçu (les onze contrôles), le plan (le nom, l'identité,
 * les instantanés), le déroulé et le rapport viennent du service, qui REJOUE les mêmes contrôles à l'engagement — l'engagement désactivé n'est qu'une aide
 * (CLAUDE.md §10). **La clé saisie ne se rend que dans son champ** : jamais dans un message, un aperçu ou une indication.
 */

import { renderModale } from './modale.js';
import { MANUEL_SAUVEGARDE, badge, date, echapper, renderRapport } from './forge-sauvegarde.js';

/** Les étapes du déroulé, dans l'ordre où le service les rend (`backup_recovery.step`). */
export const ETAPES_RECUPERATION = [
  ['controles', 'Les contrôles sont rejoués'],
  ['registre', 'Le Spark est inscrit au registre'],
  ['import', 'Téléchargement, déchiffrement et import du disque'],
  ['instantanes', 'Les instantanés sont rattachés'],
  ['fiche', 'La fiche : clés, environnement, réseaux, routes, ports'],
  ['termine', 'Terminé'],
];

/** La lecture des clés de lecture : chargement, erreur et dernière lecture se disent, seuls (§6.13). */
export const CLES_VIDE = { statut: 'idle', donnees: null, erreur: null };

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

// --- l'ouverture, la signature, la saisie -----------------------------------------------------------------------------------------------

/**
 * L'état d'une modale de récupération sur CE Spark de CETTE Forge ou d'une AUTRE (`forge.own`). Rien n'est joué : l'aperçu est `idle`, la clé vide.
 * `clesGardees` : le nombre de clés de lecture déjà gardées (elles seront essayées si aucune clé n'est donnée).
 */
export function modaleRecuperation({ spark, forge, clesGardees = 0 }) {
  return {
    type: 'recuperer', etape: 'choix',
    spark_id: spark.spark_id, nom: spark.name, present: Boolean(spark.present),
    forge_uid: forge.uid, hostname: forge.hostname ?? null, propre: Boolean(forge.own),
    saisie: { snapshot: '', name: '', cle: '', garder: false },
    apercu: { statut: 'idle', corps: null, erreur: null, pour: null },
    occupee: false, refus: null, recup: null, clesGardees,
  };
}

/** Ce que l'aperçu a LU : le Spark, la Forge, l'instantané, le nom, la clé. Cocher « garder » ne change pas ce que les contrôles lisent. */
export function signatureRecuperation(m) {
  return JSON.stringify([m.spark_id, m.forge_uid, m.saisie.snapshot, m.saisie.name, m.saisie.cle]);
}

/** Les valeurs d'un formulaire de récupération (un `FormData`, ou ce qui a `.get`). Le mot de passe y est lu, jamais retenu par l'appelant. */
export function saisieRecuperation(donnees) {
  const lire = (n) => String(donnees.get(n) ?? '').trim();
  return { snapshot: String(donnees.get('snapshot') ?? ''), name: lire('name'), cle: lire('read_key'),
           garder: Boolean(donnees.get('keep_read_key')), password: String(donnees.get('password') ?? '') };
}

// --- l'aperçu ------------------------------------------------------------------------------------------------------------------------------

function etatEngagement(m) {
  const a = m.apercu;
  if (a.statut === 'loading') return { desactivee: true, indication: 'Les contrôles sont en cours : l’engagement est offert dès qu’ils passent.' };
  if (a.statut === 'error') return { desactivee: true, indication: 'Les contrôles n’ont pas pu être lus : corrigez, puis relancez-les avec « Contrôler ».' };
  if (a.statut !== 'ready') return { desactivee: true, indication: 'Les contrôles ne sont pas encore joués : lancez-les avec « Contrôler ».' };
  if (a.pour !== signatureRecuperation(m)) return { desactivee: true, indication: 'La saisie a changé depuis les contrôles : relancez-les avec « Contrôler ».' };
  if (!a.corps?.ok) return { desactivee: true, indication: 'Un contrôle échoue : la récupération n’est pas engageable tant qu’il échoue.' };
  return { desactivee: false, indication: null };
}

/** La zone de l'aperçu, rendue à part : l'écran la met à jour SUR PLACE, sans repeindre la modale — repeindre arracherait la saisie en cours (§14.3). */
export function renderZoneApercu(m) {
  const a = m.apercu;
  let corps;
  if (a.statut === 'loading') {
    return '<div id="recuperation-apercu" aria-live="polite" aria-busy="true"><p class="absence" role="status">Lecture de la sauvegarde sur le S3…</p></div>';
  }
  if (a.statut === 'error') {
    corps = `<p class="refus" role="alert">${echapper(a.erreur)}</p>`;
  } else if (a.statut === 'ready') {
    const perimes = a.pour !== signatureRecuperation(m);
    const ok = Boolean(a.corps?.ok);
    corps = `<p>${ok ? badge('success', 'Les contrôles passent') : badge('danger', 'Un contrôle échoue')}${
      ok ? '' : ' <span class="champ__aide">La récupération n’est pas engageable tant qu’il échoue.</span>'}</p>`
      + (perimes ? '<p class="champ__aide" role="status">Ces contrôles sont périmés : la saisie a changé depuis. Relancez-les.</p>' : '')
      + renderRapport({ verdicts: a.corps?.lines ?? [] }, { libelle: 'Contrôles de la récupération, de R1 à R11' });
  } else {
    corps = `<p class="absence">${m.propre
      ? 'Les contrôles ne sont pas encore joués. « Contrôler » les lit sur le S3, sans rien écrire.'
      : 'Les contrôles se jouent quand la clé est donnée : « Contrôler » les lit sur le S3, sans rien écrire.'}</p>`;
  }
  return `<div id="recuperation-apercu" aria-live="polite">${corps}</div>`;
}

// --- les champs ----------------------------------------------------------------------------------------------------------------------------------

function champCle(m) {
  return `<div class="champ">
    <label for="recup-cle">Clé de sauvegarde de cette Forge-là</label>
    <textarea id="recup-cle" name="read_key" class="controle technique" rows="3" autocomplete="off" spellcheck="false"
              aria-describedby="recup-cle-aide">${echapper(m.saisie.cle)}</textarea>
    <p class="champ__aide" id="recup-cle-aide">${m.clesGardees
      ? `${pluriel(m.clesGardees, 'clé de lecture gardée sera essayée', 'clés de lecture gardées seront essayées')} si vous ne tapez rien. `
      : ''}56 caractères ; majuscules, espaces et tirets n’importent pas. <strong>Elle n’est écrite nulle part</strong> : ni au registre, ni au journal.</p>
  </div>
  <div class="champ">
    <label for="recup-garder"><input type="checkbox" id="recup-garder" name="keep_read_key"${m.saisie.garder ? ' checked' : ''}
           aria-describedby="recup-garder-aide"> Garder comme clé de lecture</label>
    <p class="champ__aide" id="recup-garder-aide">Sans cela, la clé ne vit que le temps du geste. La garder la chiffre dans le coffre de cette Forge ; elle ouvre alors
    les archives de l’autre Forge sans être retapée. <strong>Ce geste est journalisé et notifié</strong>, et exige le mot de passe de la sauvegarde.</p>
  </div>${m.saisie.garder ? champMotDePasse('recup-mot') : ''}`;
}

function champMotDePasse(id, aide = 'Exigé à chaque geste — il n’est jamais retenu ni rendu.') {
  return `<div class="champ">
    <label for="${id}">Mot de passe de la sauvegarde</label>
    <input type="password" id="${id}" name="password" class="controle" autocomplete="off" aria-describedby="${id}-aide">
    <p class="champ__aide" id="${id}-aide">${aide}</p>
  </div>`;
}

function choixInstantane(m) {
  const plan = m.apercu.corps?.plan;
  const noms = plan?.snapshots ?? [];
  if (m.apercu.statut !== 'ready' || !noms.length) return '';
  const courant = m.saisie.snapshot;
  const radio = (valeur, libelle) => `<label class="choix"><input type="radio" name="snapshot" value="${echapper(valeur)}"${courant === valeur ? ' checked' : ''}> ${libelle}</label>`;
  return `<fieldset class="champ recuperation-choix">
    <legend>Ce qu’on récupère</legend>
    ${radio('', 'L’état au moment de la sauvegarde, avec tous ses instantanés')}
    ${noms.map((n) => radio(n, `Revenir à l’instantané <span class="technique">${echapper(n)}</span>`)).join('')}
    <p class="champ__aide">Un instantané plus ancien ramène la copie à lui : les plus récents n’y sont pas, et restent sur le S3 — les contrôles ci-dessous le disent.</p>
  </fieldset>`;
}

function champNom(m) {
  // La proposition est celle du PREMIER aperçu (`nomPropose`) : le plan de l'aperçu courant porte le nom TAPÉ, et le rendre comme proposition effacerait la différence entre
  // « je n'ai rien tapé » et « j'ai tapé ce nom ».
  const propose = m.nomPropose ?? m.apercu.corps?.plan?.name ?? '';
  return `<div class="champ">
    <label for="recup-nom">Nom du Spark récupéré</label>
    <input type="text" id="recup-nom" name="name" class="controle technique" autocomplete="off" spellcheck="false"
           aria-describedby="recup-nom-aide" value="${echapper(m.saisie.name || propose)}" placeholder="${echapper(propose)}">
    <p class="champ__aide" id="recup-nom-aide">Celui de la sauvegarde s’il est libre, sinon « nom-recupere ». Les mêmes règles qu’à la création ; le nom pris est refusé par les contrôles.</p>
  </div>`;
}

// --- les trois étapes ----------------------------------------------------------------------------------------------------------------------

function corpsChoix(m) {
  const intro = `<p class="note">Récupérer <strong>lit</strong> la sauvegarde sur le S3 et <strong>ne l’écrit jamais</strong>. Le Spark est rendu <strong>arrêté</strong> :
    le démarrer est un geste ordinaire, une fois le rapport lu. <a href="${MANUEL_SAUVEGARDE}">Manuel M15</a></p>`;
  const identite = m.propre
    ? (m.present
      ? `<p class="note">« ${echapper(m.nom)} » existe déjà sur cette Forge : la récupération en fait une <strong>copie</strong>, à côté de l’original, avec une identité neuve.</p>`
      : `<p class="note">« ${echapper(m.nom)} » n’est plus sur cette Forge : il reprend son identité d’origine, et ses sauvegardes redeviennent son historique.</p>`)
    : `<p class="note">Cette sauvegarde a été faite par une <strong>AUTRE Forge</strong>${m.hostname ? ` (« ${echapper(m.hostname)} »)` : ''}
       — <span class="technique">${echapper(m.forge_uid)}</span>. Elle ne s’ouvre qu’avec la clé de sauvegarde de cette Forge-là, que vous gardez ailleurs.</p>`;
  return `${intro}${identite}${m.propre ? '' : champCle(m)}${choixInstantane(m)}${champNom(m)}
    <p class="actions-section"><button type="button" class="bouton bouton--compact" data-recuperation-controler>${
      m.apercu.statut === 'ready' || m.apercu.statut === 'error' ? 'Relancer les contrôles' : 'Contrôler'}</button></p>
    ${renderZoneApercu(m)}`;
}

function etatDeLEtape(indice, courant) {
  if (courant < 0) return ['neutral', 'À venir'];
  if (indice < courant) return ['success', 'Fait'];
  if (indice === courant) return ['brand', 'En cours'];
  return ['neutral', 'À venir'];
}

function corpsDeroule(m) {
  const step = m.recup?.step ?? null;
  const courant = ETAPES_RECUPERATION.findIndex(([k]) => k === step);
  return `<p class="note">La récupération court en arrière-plan : un import se compte en Gio. <strong>Fermer cette fenêtre ne l’arrête pas</strong> ; le Spark apparaît dans la liste
    quand elle est finie. Aucun pourcentage n’est annoncé : le disque est importé d’un flux, sa taille n’est pas connue d’avance.</p>
    <div aria-live="polite">
      ${courant < 0 ? '<p class="absence" role="status">Demande envoyée : la Forge commence.</p>' : ''}
      <ol class="recuperation-etapes" aria-label="Étapes de la récupération">
        ${ETAPES_RECUPERATION.map(([cle, libelle], i) => {
    const [couleur, mot] = etatDeLEtape(i, courant);
    return `<li data-etape="${cle}"><span>${echapper(libelle)}</span> ${badge(couleur, mot)}</li>`;
  }).join('')}
      </ol>
    </div>`;
}

function corpsRapport(m) {
  const r = m.recup ?? {};
  const nom = r.spark ?? m.nom;
  const lignes = r.report?.lines?.length ? renderRapport({ verdicts: r.report.lines }, { libelle: 'Rapport de la récupération' }) : '';
  if (r.state === 'terminee') {
    return `<div class="succes" role="status"><p><strong>« ${echapper(nom)} » est récupéré.</strong></p>
      <p>Il est <strong>arrêté</strong> : lisez le rapport ci-dessous, puis démarrez-le quand vous le voulez.</p>
      <p><a class="bouton bouton--compact" href="#/sparks/${encodeURIComponent(nom)}">Ouvrir le Spark</a></p></div>
      <h3>Rapport</h3>${lignes}`;
  }
  return `<div class="refus" role="alert"><p><strong>La récupération a échoué</strong> — cause : <span class="technique">${echapper(r.error_cause ?? 'inconnue')}</span>.</p>
      <p>${echapper(r.error_message ?? 'La Forge n’a pas donné de raison.')}</p></div>
    ${r.spark_id ? `<p class="champ__aide">Le Spark à moitié récupéré <strong>reste en erreur</strong> : supprimez-le depuis la liste des Sparks, puis relancez la récupération. Le S3 n’a pas été modifié.</p>`
      : '<p class="champ__aide">Rien n’a été écrit sur la Forge ni sur le S3.</p>'}
    ${lignes ? `<h3>Ce qui a été fait avant l’échec</h3>${lignes}` : ''}`;
}

/** Le contenu de la modale d'une récupération : `{titre, corps, engagement, desactivee, indication}` — `engagement: null` quand il n'y a plus rien à engager (« Fermer »). */
export function corpsRecuperation(m) {
  const titre = `Récupérer « ${m.nom} »`;
  if (m.etape === 'deroule') return { titre, corps: corpsDeroule(m), engagement: null, desactivee: false, indication: null };
  if (m.etape === 'rapport') return { titre, corps: corpsRapport(m), engagement: null, desactivee: false, indication: null };
  const copie = m.apercu.corps?.plan?.identity === 'copie' || (m.apercu.statut !== 'ready' && m.present);
  return { titre, corps: corpsChoix(m), engagement: copie ? 'Récupérer une copie' : 'Récupérer ce Spark', ...etatEngagement(m) };
}

// --- ajouter une clé de lecture ----------------------------------------------------------------------------------------------------------------

export const modaleCleDeLecture = () => ({ type: 'cle-lecture', etape: 'saisie', saisie: { cle: '' }, refus: null, occupee: false });

export function corpsCleDeLecture(m, cible) {
  return {
    titre: 'Ajouter une clé de lecture', engagement: 'Garder la clé', desactivee: false, indication: null,
    corps: `<p class="note">Une clé de lecture est la clé de sauvegarde d’une <strong>AUTRE Forge</strong> — ou d’une Forge d’avant celle-ci : elle ouvre ses archives sans être retapée à chaque récupération.
      Elle n’est gardée que si elle ouvre au moins une archive de ce bucket. <strong>Ce geste est journalisé et notifié</strong> : qui la détient lit tout ce que cette Forge-là a sauvegardé.</p>
      <div class="champ">
        <label for="cle-lecture-cle">Clé de sauvegarde</label>
        <textarea id="cle-lecture-cle" name="read_key" class="controle technique" rows="3" autocomplete="off" spellcheck="false">${echapper(m.saisie?.cle ?? '')}</textarea>
      </div>
      ${champMotDePasse('cle-lecture-mot', cible?.guard_set === false ? 'Aucun mot de passe n’est encore fixé pour la sauvegarde externe.' : undefined)}`,
  };
}

// --- la modale ------------------------------------------------------------------------------------------------------------------------------------

/** La modale de récupération ou d'ajout d'une clé de lecture — le MÊME identifiant de modale que le reste de l'onglet : une seule à la fois (§6.27). */
export function renderModaleRecuperation(modale, cible) {
  if (!modale?.type) return '';
  const def = modale.type === 'cle-lecture' ? corpsCleDeLecture(modale, cible) : corpsRecuperation(modale);
  return renderModale({ ouverte: true, id: 'sauvegarde', titre: def.titre, corps: def.corps, engagement: def.engagement,
                        desactivee: def.desactivee, indication: def.indication, refus: modale.refus ?? null, occupee: Boolean(modale.occupee) });
}

// --- les clés de lecture, dans la section « Clé » -----------------------------------------------------------------------------------------------

function ligneCle(k, retrait) {
  const confirmation = retrait && retrait.id === k.id
    ? `<div class="confirmation confirmation--sensible" role="group" aria-label="Confirmer le retrait de la clé de lecture ${echapper(k.id)}">
         <p><strong>Retirer la clé de lecture ${echapper(k.id)} ?</strong></p>
         <p class="confirmation__consequence">Cette Forge ne saura plus ouvrir les archives de l’autre Forge sans que vous retapiez sa clé. Rien n’est supprimé sur le S3. Le mot de passe de la sauvegarde est demandé.</p>
         <div class="champ">
           <label for="retrait-mot">Mot de passe de la sauvegarde</label>
           <input class="controle" id="retrait-mot" type="password" autocomplete="off" data-mot-retrait>
         </div>
         ${retrait.refus ? `<div class="refus" role="alert"><p><strong>${echapper(retrait.refus)}</strong></p></div>` : ''}
         <p class="confirmation__actions">
           <button type="button" class="bouton bouton--primaire" data-cle-retrait-confirme ${retrait.occupee ? 'disabled' : ''}>Retirer la clé</button>
           <button type="button" class="bouton" data-cle-retrait-annule>Annuler</button>
         </p>
       </div>` : '';
  return `<li class="cle-lecture"><p><span class="technique">${echapper(k.id)}</span>
      <span class="champ__aide">gardée${k.created_by ? ` par ${echapper(k.created_by)}` : ''} le ${date(k.created_at, '')}</span>
      <button type="button" class="bouton bouton--compact" data-cle-retirer="${echapper(k.id)}" aria-label="Retirer la clé de lecture ${echapper(k.id)}">Retirer</button></p>
      ${confirmation}</li>`;
}

/** Les clés de lecture gardées : leur IDENTIFIANT seulement — jamais la clé —, qui les a gardées, quand. Chargement, erreur et vide se disent. */
export function renderClesDeLecture(lecture = CLES_VIDE, retrait = null) {
  const entete = '<h3 id="titre-cles-de-lecture">Clés de lecture</h3>';
  const d = lecture.donnees;
  if (!d && (lecture.statut === 'idle' || lecture.statut === 'loading')) {
    return `<div aria-labelledby="titre-cles-de-lecture" aria-busy="true">${entete}<p class="absence" role="status">Lecture des clés de lecture…</p></div>`;
  }
  if (!d) return `<div aria-labelledby="titre-cles-de-lecture">${entete}<p class="refus" role="alert">${echapper(lecture.erreur)}</p></div>`;
  const erreur = lecture.statut === 'error' ? `<div class="refus" role="alert"><p><strong>${echapper(lecture.erreur)}</strong></p><p>La dernière lecture réussie est montrée.</p></div>` : '';
  const corps = d.keys.length
    ? `<ul class="liste-cles">${d.keys.map((k) => ligneCle(k, retrait)).join('')}</ul>`
    : '<p class="absence">Aucune clé de lecture n’est gardée : cette Forge ne sait ouvrir que les archives chiffrées avec sa propre clé.</p>';
  return `<div aria-labelledby="titre-cles-de-lecture">${entete}${erreur}
    <p class="note">La clé de sauvegarde d’une autre Forge, gardée au coffre de celle-ci pour ouvrir ses archives sans la retaper. Une clé de lecture n’est jamais affichée.</p>
    ${corps}
    <p class="actions-section"><button type="button" class="bouton bouton--compact" data-sauvegarde-ouvre="cle-lecture">Ajouter une clé de lecture</button></p></div>`;
}
