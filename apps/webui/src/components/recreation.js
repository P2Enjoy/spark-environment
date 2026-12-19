/**
 * Recréer les conteneurs qui n'ont pas encore l'environnement actuel : la
 * confirmation qui les nomme, puis les recréations une par une.
 *
 * @spec docs/BACKLOG.md#SPK-211 (tranches C et D) · docs/DAT.md §43.7 bis.3 (le
 *       repère et ses états), §43.7 bis.4 (les gestes : la confirmation qui nomme
 *       chaque conteneur et son fichier de composition, les recréations une par
 *       une par la route du §37.7.4, l'avancement par ligne, un refus qui n'arrête
 *       pas les suivantes, le Spark protégé) · §37.7.5 ·
 *       docs/DESIGN_SYSTEM.md §6.8 (une pastille qui signale un écart corrigeable
 *       porte sa sortie), §6.22 (confirmation dans le flux), §6.23 (destructif),
 *       §9.7 (avancement annoncé), §9.9, §1.3 (l'état relu, jamais l'espéré) ·
 *       docs/DESIGN_SYSTEM_APP.md SPK-DS-35, SPK-DS-65
 *
 * Partagé par l'onglet Docker et l'onglet Environnement : c'est le MÊME geste,
 * et deux copies de sa confirmation finiraient par ne plus dire la même chose.
 * Ce module ne parle à aucune API : `recreerEnSerie` reçoit la fonction qui
 * poste un geste, l'écran reçoit l'état.
 */

/** Le jeton que l'hôte console rend (`apps/webui/host/docker-env.js`). */
export const A_RECREER = 'a_recreer';
export const INDETERMINE = 'indetermine';

const echapper = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Les conteneurs d'un relevé qui sont à recréer. */
export function aRecreer(releve) {
  return (releve?.containers ?? []).filter((c) => c.env?.state === A_RECREER);
}

/** Les conteneurs dont la définition lit `chemin`, à recréer ou non (§43.7 bis.1). */
export function lecteurs(releve, chemin) {
  return (releve?.containers ?? []).filter((c) => (c.env?.reads ?? []).includes(chemin));
}

/** Une date de changement, à la minute, dans le fuseau du poste. */
export function dateChangement(iso) {
  const d = new Date(String(iso ?? ''));
  if (Number.isNaN(d.getTime())) return null;
  const deux = (n) => String(n).padStart(2, '0');
  return `${deux(d.getDate())}/${deux(d.getMonth() + 1)} à ${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

/** Ce que le repère dit d'un conteneur : le fichier, et quand il a changé. */
export function motifRepere(env) {
  const fichiers = (env?.files ?? []).join(' et ');
  const quand = dateChangement(env?.changed_at);
  return `lit ${fichiers}${quand ? `, changé le ${quand}` : ''}, après sa création`;
}

/** L'état vide d'une recréation : rien n'est confirmé, rien n'est parti. */
export const RECREATION_VIDE = {
  cibles: null,     // les noms à recréer, tels que la confirmation les a NOMMÉS
  definitions: {},  // nom → { configFiles, files } relu au moment de la confirmation
  enCours: false,
  lignes: [],       // { name, statut: 'attente'|'en-cours'|'fait'|'refuse', detail }
};

/** Ouvre la confirmation pour ces conteneurs, en retenant ce qu'elle nomme. */
export function preparer(conteneurs) {
  return {
    ...RECREATION_VIDE,
    cibles: conteneurs.map((c) => c.name),
    definitions: Object.fromEntries(conteneurs.map((c) => [c.name, {
      configFiles: c.env?.definition?.configFiles ?? [], files: c.env?.files ?? [] }])),
  };
}

/**
 * Les recréations, UNE PAR UNE (§43.7 bis.4).
 *
 * Chacune passe par `poster(nom)` — la route du §37.7.4 —, donc chacune est
 * contrôlée, refusable et journalisée comme si on l'avait demandée seule. Un
 * refus n'arrête pas les suivantes : les services sont indépendants
 * (`--no-deps`). `surLigne` est appelé à chaque changement, pour que l'écran
 * montre l'avancement réel.
 */
export async function recreerEnSerie(noms, { poster, surLigne = () => {} }) {
  const lignes = noms.map((name) => ({ name, statut: 'attente', detail: '' }));
  surLigne(lignes);
  for (const ligne of lignes) {
    ligne.statut = 'en-cours';
    surLigne(lignes);
    try {
      const { ok, corps } = await poster(ligne.name);
      const abouti = ok && corps?.state === 'abouti';
      ligne.statut = abouti ? 'fait' : 'refuse';
      ligne.detail = abouti ? '' : [corps?.titre, corps?.detail].filter(Boolean).join(' — ')
        || 'Le geste n’a pas abouti.';
    } catch (erreur) {
      ligne.statut = 'refuse';
      ligne.detail = `La console n’a pas répondu : ${erreur?.message ?? erreur}. `
        + 'L’état de ce conteneur est inconnu : relisez-le avant de recommencer.';
    }
    surLigne(lignes);
  }
  return lignes;
}

const STATUTS = {
  attente: { libelle: 'en attente', token: 'neutral' },
  'en-cours': { libelle: 'en cours', token: 'brand' },
  fait: { libelle: 'recréé', token: 'success' },
  refuse: { libelle: 'refusé', token: 'danger' },
};

/**
 * La confirmation, dans le flux (§6.22), rouge (SPK-DS-35), qui NOMME chaque
 * conteneur et son fichier de composition, et dit la perte une fois pour toutes.
 *
 * `cle` distingue les surfaces qui la portent (« docker », « env ») : deux
 * confirmations ouvertes ne doivent pas partager un identifiant.
 */
export function renderConfirmation(recreation, { cle = 'docker', protege = false } = {}) {
  const noms = recreation?.cibles ?? [];
  if (!noms.length || recreation.enCours || recreation.lignes.length) return '';
  const n = noms.length;
  const titre = n === 1 ? `Recréer « ${noms[0]} » ?` : `Recréer ces ${n} conteneurs ?`;
  return `<div class="confirmation" role="group" aria-labelledby="titre-recreation-${cle}"
       data-recreation-confirmation="${cle}">
    <p id="titre-recreation-${cle}"><strong>${echapper(titre)}</strong></p>
    <ul class="liste-simple">${noms.map((nom) => {
      const d = recreation.definitions?.[nom] ?? {};
      return `<li><strong>${echapper(nom)}</strong> — d’après
        <span class="technique">${echapper((d.configFiles ?? []).join(', ') || 'son fichier de composition')}</span>${
        d.files?.length ? `, pour relire <span class="technique">${echapper(d.files.join(', '))}</span>` : ''}</li>`;
    }).join('')}</ul>
    <p>${n === 1 ? 'Il est supprimé puis recréé' : 'Chacun est supprimé puis recréé, l’un après l’autre,'}
      d’après son fichier de composition tel qu’il est aujourd’hui, et relit
      /etc/spark/env et /run/spark/secrets. Le service est interrompu le temps de
      la recréation, et ce qu’un conteneur avait écrit hors de ses volumes est
      perdu.</p>
    <p class="note">Chaque recréation est inscrite au journal de ce Spark.</p>
    <p class="confirmation__actions">
      <button type="button" class="bouton bouton--destructif"
              data-recreation-confirme="${cle}"
              ${protege ? `disabled aria-describedby="gel-recreation-${cle}"` : ''}>
        ${echapper(n === 1 ? 'Recréer ce conteneur' : `Recréer les ${n} conteneurs`)}</button>
      <button type="button" class="bouton" data-recreation-annule="${cle}">Annuler</button>
    </p>
    ${protege ? noteGel(cle) : ''}
  </div>`;
}

/** Le refus du gel, nommé avec sa levée (§9.9, §37.7.3). */
export function noteGel(cle) {
  return `<p class="avertissement" id="gel-recreation-${cle}" role="note">
    <strong>Ce Spark est protégé.</strong> Levez la protection sur l’onglet Infos
    pour recréer ses conteneurs. Le repère, lui, reste affiché.</p>`;
}

/** L'avancement, ligne par ligne, puis le bilan (§9.7, §1.3). */
export function renderAvancement(recreation, { cle = 'docker' } = {}) {
  const lignes = recreation?.lignes ?? [];
  if (!lignes.length) return '';
  const faits = lignes.filter((l) => l.statut === 'fait').length;
  const refuses = lignes.filter((l) => l.statut === 'refuse').length;
  const fini = !recreation.enCours;
  const bilan = fini
    ? `${faits} recréé(s)${refuses ? `, ${refuses} refusé(s)` : ''} sur ${lignes.length}.`
    : `Recréation ${Math.min(faits + refuses + 1, lignes.length)} sur ${lignes.length}…`;
  return `<div class="${fini ? (refuses ? 'refus' : 'succes') : 'avertissement'}"
       role="status" aria-live="polite" data-recreation-avancement="${cle}">
    <p><strong>${echapper(bilan)}</strong></p>
    <ul class="liste-simple">${lignes.map((l) => {
      const s = STATUTS[l.statut] ?? STATUTS.attente;
      return `<li data-recreation-ligne="${echapper(l.name)}"><strong>${echapper(l.name)}</strong>
        <span class="badge badge--${s.token}">${echapper(s.libelle)}</span>${
        l.detail ? ` <span class="note">${echapper(l.detail)}</span>` : ''}</li>`;
    }).join('')}</ul>
    ${fini ? `<p class="formulaire__actions"><button type="button" class="bouton bouton--compact"
       data-recreation-fermer="${cle}">Fermer ce compte rendu</button></p>` : ''}
  </div>`;
}

// --- L'onglet Environnement (tranche D) ------------------------------------
//
// @spec docs/BACKLOG.md#SPK-211 (tranche D) · docs/DAT.md §43.7 bis.4 (l'avis
//       après une écriture ; la case « Recréer ensuite », cochée par défaut, à
//       l'acceptation et à l'import ; absente — et dite — quand rien ne lit le
//       fichier ou que l'inventaire est illisible) · docs/DESIGN_SYSTEM.md §6.10,
//       §14.4, §14.5, §14.6

export const FICHIER_VARIABLES = '/etc/spark/env';
export const FICHIER_SECRETS = '/run/spark/secrets';

/** L'inventaire lu pour l'onglet Environnement : qui lit quoi. */
export const ENV_DOCKER_VIDE = { status: 'aucun', releve: null, erreur: null };

/** La recréation de l'onglet Environnement, plus l'avis qui la précède. */
export const RECREATION_ENV_VIDE = { ...RECREATION_VIDE, avis: null };

/** Le fichier qu'écrit une entrée, selon sa nature (§43.5.2). */
export const fichierDe = (secret) => (secret ? FICHIER_SECRETS : FICHIER_VARIABLES);

/** Les conteneurs à recréer pour ces fichiers, et pour eux seuls. */
export function enRetardPour(releve, fichiers, parmi = null) {
  return aRecreer(releve).filter((c) => (c.env?.files ?? []).some((f) => fichiers.includes(f))
    && (!parmi || parmi.includes(c.name)));
}

/** Ce qu'un inventaire illisible empêche, dit en une phrase (§14.6). */
function raisonIllisible(envDocker) {
  if (envDocker?.status === 'lecture' || envDocker?.status === 'aucun') {
    return 'La liste des conteneurs est en cours de lecture.';
  }
  if (envDocker?.status === 'erreur') {
    return `La liste des conteneurs n’a pas pu être lue (${envDocker.erreur ?? 'raison inconnue'}).`;
  }
  const r = envDocker?.releve;
  if (r && r.state !== 'ok') return `${r.titre ?? 'Aucun conteneur'}.`;
  return null;
}

/**
 * La case « Recréer ensuite » sous le bouton qui écrit (§43.7 bis.4).
 *
 * COCHÉE par défaut (décision du responsable) — `coche === false` seulement si on
 * l'a décochée. Elle nomme les conteneurs qui lisent ces fichiers. Quand aucun ne
 * les lit, ou que l'inventaire est illisible, elle n'est PAS rendue : une ligne
 * dit pourquoi, car une case cochée qui ne ferait rien mentirait (§14.4).
 */
export function renderCaseRecreer({ id, fichiers, envDocker, coche = true, gele = false }) {
  // Sans inventaire, la surface ne porte pas la recréation (le catalogue de la
  // Forge, une facette qui ne lit pas Docker) : rien n'est rendu.
  if (!envDocker) return '';
  const illisible = raisonIllisible(envDocker);
  const noms = fichiers.join(' et ');
  if (illisible) {
    return `<p class="note" data-recreer-absent="${echapper(id)}">${echapper(illisible)}
      Rien ne sera recréé : l’onglet Docker dira ensuite quels conteneurs recréer.</p>`;
  }
  const qui = [...new Set(fichiers.flatMap((f) => lecteurs(envDocker.releve, f).map((c) => c.name)))];
  if (!qui.length) {
    return `<p class="note" data-recreer-absent="${echapper(id)}">Aucun conteneur de ce Spark
      ne lit <span class="technique">${echapper(noms)}</span> : rien ne sera recréé.</p>`;
  }
  return `<div class="champ">
    <label for="${echapper(id)}">
      <input type="checkbox" id="${echapper(id)}" data-recreer-ensuite="${echapper(id)}"
             ${coche ? 'checked' : ''}${gele ? ' disabled' : ''}>
      Recréer ensuite les conteneurs qui lisent <span class="technique">${echapper(noms)}</span> :
      ${echapper(qui.join(', '))}</label>
    <p class="champ__aide">${gele
      ? 'Ce Spark est protégé : levez la protection sur l’onglet Infos pour recréer ses conteneurs.'
      : 'Chacun est supprimé puis recréé d’après son fichier de composition, et relit ses deux '
        + 'fichiers ; ce qu’il avait écrit hors de ses volumes est perdu.'}</p>
  </div>`;
}

/** Les noms qu'une case rendue nomme : ce que la recréation suivra (§43.7 bis.4). */
export function nommesParLaCase(envDocker, fichiers) {
  if (!envDocker || raisonIllisible(envDocker)) return [];
  return [...new Set(fichiers.flatMap((f) => lecteurs(envDocker.releve, f).map((c) => c.name)))];
}

/**
 * La carte de l'onglet Environnement : l'avis après une écriture, puis la
 * confirmation et l'avancement de la recréation, à la même place (§6.22).
 */
export function renderRecreationEnv(recreation = RECREATION_ENV_VIDE, envDocker = ENV_DOCKER_VIDE,
                                    { protege = false } = {}) {
  const avis = recreation.avis;
  const confirmation = renderConfirmation(recreation, { cle: 'env', protege });
  const avancement = renderAvancement(recreation, { cle: 'env' });
  if (!avis && !confirmation && !avancement) return '';
  let corps = '';
  if (avis && !confirmation && !avancement && !recreation.enCours) {
    const illisible = raisonIllisible(envDocker);
    const retard = illisible ? [] : enRetardPour(envDocker.releve, avis.fichiers);
    const lus = illisible ? [] : avis.fichiers.filter((f) => lecteurs(envDocker.releve, f).length);
    corps = illisible
      ? `<p class="note">${echapper(illisible)} L’onglet Docker dira quels conteneurs recréer.</p>`
      : retard.length
        ? `<p><strong>${retard.length} conteneur(s) n’ont pas encore cette valeur</strong> :
            ${echapper(retard.map((c) => c.name).join(', '))}. Ils ne la liront qu’une fois recréés.</p>
          <p class="formulaire__actions"><button type="button"
            class="bouton bouton--compact bouton--destructif" data-recreation="tous-env"
            ${protege ? 'disabled aria-describedby="gel-recreation-env"' : ''}>
            Recréer les ${retard.length}</button></p>
          ${protege ? noteGel('env') : ''}`
        : lus.length
          ? '<p class="note">Les conteneurs qui lisent ce fichier ont déjà la valeur actuelle.</p>'
          : `<p class="note">Aucun conteneur de ce Spark ne lit
              <span class="technique">${echapper(avis.fichiers.join(' et '))}</span> : rien à recréer.</p>`;
  }
  return `<section class="carte bloc" aria-labelledby="titre-recreation-env-carte"
      data-recreation-carte="env">
    <h2 id="titre-recreation-env-carte">Conteneurs à recréer</h2>
    ${avancement}${confirmation}${corps}
  </section>`;
}
