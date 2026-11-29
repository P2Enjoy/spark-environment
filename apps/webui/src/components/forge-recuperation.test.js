/**
 * @verifies docs/BACKLOG.md#SPK-166 · docs/DAT.md §67.11 (livraison D : une modale limitée à la section Sparks sauvegardés, trois étapes dans la même surface — choix
 *           et contrôles, déroulé, rapport —, l'engagement n'est pas offert tant que l'aperçu n'est pas ok pour la saisie courante, la clé d'une autre Forge, la clé de
 *           lecture gardée sur coche avec le mot de passe), §67.10 (la section Clé : les clés de lecture, ajouter, retirer) · docs/DESIGN_SYSTEM.md §1.3, §1.5, §6.9, §6.13,
 *           §6.22, §6.27, §9.9 · docs/DESIGN_SYSTEM_APP.md SPK-DS-59
 *
 * Des fonctions pures : le composant ne calcule aucune règle — l'aperçu, le plan, le déroulé et le rapport viennent du service ; ces preuves lui donnent ce que le
 * service rend et regardent ce qui s'affiche.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ETAPES_RECUPERATION, modaleRecuperation, signatureRecuperation, corpsRecuperation, saisieRecuperation, renderZoneApercu,
  modaleCleDeLecture, corpsCleDeLecture, renderClesDeLecture, CLES_VIDE, renderModaleRecuperation,
} from './forge-recuperation.js';

const ligne = (code, titre, etat, message = '', remede = '') => ({ code, titre, etat, message, remede });
const LIGNES_OK = [
  ligne('R1', 'Destination', 'ok', 'La destination répond.'), ligne('R2', 'Clé', 'ok', 'La clé de sauvegarde de cette Forge est au coffre (« abc »).'),
  ligne('R3', 'Manifeste', 'ok', 'Le manifeste est présent.'), ligne('R4', 'Versions', 'ok', 'Les versions sont celles de la sauvegarde.'),
  ligne('R5', 'Instantané', 'information', 'L’état au moment de la sauvegarde, avec tous ses instantanés.'),
  ligne('R6', 'Nom', 'ok', 'Le Spark sera « crm ».'), ligne('R7', 'Identité', 'information', 'Le Spark reprend son identité d’origine : ses sauvegardes redeviennent son historique.'),
  ligne('R8', 'Admission', 'ok', 'Les ressources de la fiche tiennent dans ce qui reste.'), ligne('R9', 'Adresse', 'information', 'L’adresse d’origine est reprise.'),
  ligne('R10', 'Espace de travail', 'information', 'L’import se fait en flux.'), ligne('R11', 'Réseau et exposition', 'ok', 'Rien ne s’oppose.'),
];
const PLAN = { generation: 'g1', identity: 'reprise', name: 'crm', snapshots: ['a', 'b', 'c'], key_origin: 'coffre' };
const apercuPret = (modale, extra = {}) => ({ statut: 'ready', erreur: null, pour: signatureRecuperation(modale),
                                              corps: { ok: true, lines: LIGNES_OK, plan: PLAN, ...extra } });
const sparkAbsent = { spark_id: 'S1', name: 'crm', present: false };
const forgeIci = { uid: 'uid-ici', hostname: 'forge-a', own: true };
const forgeAutre = { uid: 'uid-autre', hostname: 'forge-b', own: false };

// --- l'ouverture ----------------------------------------------------------------------------------------------------------------------

test('une modale s’ouvre sur le choix : ni aperçu joué, ni clé, ni mot de passe', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  assert.equal(m.type, 'recuperer');
  assert.equal(m.etape, 'choix');
  assert.deepEqual({ ...m.saisie }, { snapshot: '', name: '', cle: '', garder: false });
  assert.equal(m.apercu.statut, 'idle');
  assert.equal(m.propre, true);
  assert.equal(m.forge_uid, 'uid-ici');
  assert.equal(modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre }).propre, false);
});

test('la signature de la saisie change avec chaque champ qui change ce que l’aperçu a vu — jamais avec le mot de passe', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre });
  const base = signatureRecuperation(m);
  for (const changement of [{ snapshot: 'a' }, { name: 'autre' }, { cle: 'XXXX' }]) {
    assert.notEqual(signatureRecuperation({ ...m, saisie: { ...m.saisie, ...changement } }), base, JSON.stringify(changement));
  }
  assert.equal(signatureRecuperation({ ...m, saisie: { ...m.saisie, garder: true } }), base, 'cocher « garder » ne change pas ce que les contrôles lisent');
});

// --- étape 1 : le choix et les contrôles ----------------------------------------------------------------------------------------------

test('pour cette Forge : pas de champ de clé, un nom, un bouton « Contrôler » ; l’engagement est PRÉSENT et désactivé tant que rien n’est contrôlé', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  const { titre, corps, engagement, desactivee, indication } = corpsRecuperation(m);
  assert.equal(titre, 'Récupérer « crm »');
  assert.doesNotMatch(corps, /name="read_key"/);
  assert.match(corps, /name="name"/);
  assert.match(corps, /data-recuperation-controler/);
  assert.equal(engagement, 'Récupérer ce Spark');
  assert.equal(desactivee, true, '§9.9 : l’action existe, indisponible dans un état connu — présente, désactivée, avec sa raison');
  assert.match(indication, /contrôles ne sont pas encore joués/);
  assert.match(corps, /ne l’écrit jamais/, 'récupérer lit le S3 : la modale le dit');
  assert.match(corps, /arrêté/);
});

test('les contrôles en cours se disent (aria-busy), et l’engagement reste indisponible', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }) };
  m.apercu = { statut: 'loading', corps: null, erreur: null, pour: null };
  const { corps, desactivee } = corpsRecuperation(m);
  assert.match(corps, /aria-busy="true"/);
  assert.match(corps, /Lecture de la sauvegarde sur le S3/);
  assert.equal(desactivee, true);
});

test('des contrôles qui passent : onze lignes en LISTE, le verdict en toutes lettres, l’engagement offert', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.apercu = apercuPret(m);
  const { corps, engagement, desactivee, indication } = corpsRecuperation(m);
  assert.equal((corps.match(/<li>/g) ?? []).length >= 11, true, 'une liste, pas un tableau');
  assert.doesNotMatch(corps, /<table/);
  assert.match(corps, /Les contrôles passent/);
  assert.equal(engagement, 'Récupérer ce Spark');
  assert.equal(desactivee, false);
  assert.equal(indication, null);
});

test('un contrôle qui échoue : la ligne et son remède, et l’engagement reste indisponible avec sa raison — l’écran n’est qu’une aide, le serveur refuse aussi', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  const lignes = LIGNES_OK.map((l) => (l.code === 'R8' ? ligne('R8', 'Admission', 'echec', 'Mémoire : 2,0 Gio demandés, 1,0 Gio disponibles.', 'Libérer des ressources.') : l));
  m.apercu = apercuPret(m, { ok: false, lines: lignes });
  const { corps, desactivee, indication } = corpsRecuperation(m);
  assert.match(corps, /Un contrôle échoue/);
  assert.match(corps, /Mémoire : 2,0 Gio demandés/);
  assert.match(corps, /Libérer des ressources/);
  assert.equal(desactivee, true);
  assert.match(indication, /Un contrôle échoue/);
});

test('une saisie changée depuis les contrôles les périme : « relancez-les », jamais un engagement sur un aperçu d’une autre saisie', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.apercu = apercuPret(m);
  m.saisie = { ...m.saisie, snapshot: 'b' };
  const { corps, desactivee, indication } = corpsRecuperation(m);
  assert.equal(desactivee, true);
  assert.match(indication, /saisie a changé/);
  assert.match(corps, /périmés/, 'et la zone le dit aussi : les contrôles affichés ne sont plus ceux de cette saisie');
});

test('le choix : l’état au moment de la sauvegarde, ou un instantané NOMMÉ — la liste vient de l’aperçu, et la coche suit la saisie', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.apercu = apercuPret(m);
  const { corps } = corpsRecuperation(m);
  assert.match(corps, /<legend[^>]*>Ce qu’on récupère<\/legend>/);
  assert.match(corps, /name="snapshot" value="" checked/);
  for (const nom of ['a', 'b', 'c']) assert.match(corps, new RegExp(`name="snapshot" value="${nom}"`));
  m.saisie = { ...m.saisie, snapshot: 'b' };
  const suite = corpsRecuperation(m).corps;
  assert.match(suite, /name="snapshot" value="b" checked/);
  assert.doesNotMatch(suite, /name="snapshot" value="" checked/);
});

test('sans aperçu, aucun instantané n’est offert : la liste est lue de la sauvegarde, jamais devinée', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  assert.doesNotMatch(corpsRecuperation(m).corps, /name="snapshot"/);
});

test('le nom se propose depuis le plan, et la frappe l’emporte sur la proposition', () => {
  const m = modaleRecuperation({ spark: { ...sparkAbsent, present: true }, forge: forgeIci });
  m.apercu = apercuPret(m, { plan: { ...PLAN, identity: 'copie', name: 'crm-recupere' } });
  assert.match(corpsRecuperation(m).corps, /name="name"[^>]*value="crm-recupere"/);
  assert.equal(corpsRecuperation(m).engagement, 'Récupérer une copie', 'le bouton nomme ce qui se passe');
  m.saisie = { ...m.saisie, name: 'copie-de-crm' };
  assert.match(corpsRecuperation(m).corps, /name="name"[^>]*value="copie-de-crm"/);
});

test('la proposition de nom reste celle du PREMIER aperçu, même quand l\'aperçu courant porte le nom tapé', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), nomPropose: 'crm' };
  m.saisie = { ...m.saisie, name: 'autre-nom' };
  m.apercu = apercuPret(m, { plan: { ...PLAN, name: 'autre-nom' } });
  const corps = corpsRecuperation(m).corps;
  assert.match(corps, /name="name"[^>]*value="autre-nom"[^>]*placeholder="crm"|name="name"[^>]*placeholder="crm"[^>]*value="autre-nom"/);
  m.saisie = { ...m.saisie, name: '' };
  assert.match(corpsRecuperation(m).corps, /name="name"[^>]*value="crm"/, 'rien de tapé : la proposition d\'origine, pas le nom du dernier aperçu');
});

test('une AUTRE Forge : la clé à retaper (chasse fixe, ni complétion ni correction), jamais d’aperçu avant qu’elle soit donnée', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre });
  const { titre, corps, desactivee } = corpsRecuperation(m);
  assert.equal(titre, 'Récupérer « crm »');
  assert.match(corps, /AUTRE Forge/);
  assert.match(corps, /forge-b/);
  // Un champ MULTILIGNE à chasse fixe : un champ d'une ligne rognait la fin de la clé collée, et on ne pouvait plus vérifier ce qu'on avait mis (SPK-DS-56).
  assert.match(corps, /<textarea[^>]*name="read_key"[^>]*class="[^"]*technique[^"]*"|<textarea[^>]*class="[^"]*technique[^"]*"[^>]*name="read_key"/);
  assert.doesNotMatch(corps, /<input[^>]*name="read_key"/);
  assert.match(corps, /autocomplete="off"/);
  assert.match(corps, /spellcheck="false"/);
  assert.match(corps, /Les contrôles se jouent quand la clé est donnée/);
  assert.equal(desactivee, true);
});

test('la case « Garder comme clé de lecture » demande le mot de passe, et seulement cochée', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre });
  const sans = corpsRecuperation(m).corps;
  assert.match(sans, /name="keep_read_key"/);
  assert.doesNotMatch(sans, /name="password"/);
  m.saisie = { ...m.saisie, garder: true };
  const avec = corpsRecuperation(m).corps;
  assert.match(avec, /name="keep_read_key"[^>]*checked/);
  assert.match(avec, /type="password"[^>]*name="password"|name="password"[^>]*type="password"/);
  assert.match(avec, /journalisé et notifié/);
});

test('des clés de lecture déjà gardées : la modale dit qu’elles seront essayées, et la clé reste facultative', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre }), clesGardees: 2 };
  assert.match(corpsRecuperation(m).corps, /2 clés de lecture gardées seront essayées/);
});

test('la clé saisie ne se rend QUE dans son champ — jamais dans un message, un aperçu ou une indication', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeAutre });
  m.saisie = { ...m.saisie, cle: 'ABCD-EFGH-IJKL' };
  m.apercu = { statut: 'ready', erreur: null, pour: signatureRecuperation(m),
               corps: { ok: false, lines: [ligne('R2', 'Clé', 'echec', 'Aucune archive de ce bucket n’a été chiffrée avec cette clé.')], plan: {} } };
  const { corps, indication } = corpsRecuperation(m);
  const hors = corps.replace(/<textarea[^>]*name="read_key"[^>]*>[\s\S]*?<\/textarea>/, '');
  assert.doesNotMatch(hors + String(indication), /ABCD-EFGH-IJKL/);
});

test('une erreur de lecture de l’aperçu se dit, sans effacer la saisie', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.saisie = { ...m.saisie, name: 'mon-nom' };
  m.apercu = { statut: 'error', corps: null, pour: null, erreur: 'La Forge a répondu 404 : rien à récupérer.' };
  const { corps, desactivee } = corpsRecuperation(m);
  assert.match(corps, /role="alert"[^>]*>[\s\S]*rien à récupérer/);
  assert.match(corps, /value="mon-nom"/);
  assert.equal(desactivee, true);
});

test('un refus du serveur à l’engagement se dit DANS la modale (porté par `renderModale`) et garde la saisie', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.apercu = apercuPret(m);
  m.refus = 'Une sauvegarde est en cours : elle tient le lien et le disque.';
  const html = renderModaleRecuperation(m, { guard_set: true });
  assert.match(html, /<dialog/);
  assert.match(html, /role="alert"[^>]*>\s*<p><strong>Une sauvegarde est en cours/);
});

test('saisieRecuperation lit le formulaire : l’instantané, le nom, la clé, la coche, le mot de passe — sans rien inventer', () => {
  const donnees = new Map([['snapshot', 'b'], ['name', ' crm-2 '], ['read_key', ' ABCD '], ['keep_read_key', 'on'], ['password', 'mot']]);
  donnees.get = Map.prototype.get.bind(donnees);
  assert.deepEqual(saisieRecuperation(donnees), { snapshot: 'b', name: 'crm-2', cle: 'ABCD', garder: true, password: 'mot' });
  assert.deepEqual(saisieRecuperation(new Map()), { snapshot: '', name: '', cle: '', garder: false, password: '' });
});

// --- étape 2 : le déroulé -------------------------------------------------------------------------------------------------------------

test('le déroulé : les étapes en LISTE ORDONNÉE, l’étape courante dite en texte, jamais un pourcentage', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), etape: 'deroule', recup: { id: 'r1', state: 'en_cours', step: 'import' } };
  const { corps, engagement } = corpsRecuperation(m);
  assert.equal(engagement, null, 'rien à engager : « Fermer » seul (§6.27)');
  assert.match(corps, /<ol[^>]*aria-label="Étapes de la récupération"/);
  assert.equal(ETAPES_RECUPERATION.length, 6);
  const lis = corps.match(/<li[^>]*>[\s\S]*?<\/li>/g);
  assert.equal(lis.length, 6);
  assert.match(lis[0], /Fait/);
  assert.match(lis[1], /Fait/);
  assert.match(lis[2], /En cours/);
  assert.match(lis[3], /À venir/);
  assert.match(corps, /aria-live="polite"/);
  assert.doesNotMatch(corps, /%/);
  assert.match(corps, /Fermer cette fenêtre ne l’arrête pas/);
});

test('avant la première relecture, le déroulé ne prétend aucune étape', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), etape: 'deroule', recup: { id: 'r1', state: 'en_cours', step: null } };
  const { corps } = corpsRecuperation(m);
  assert.match(corps, /Demande envoyée/);
  assert.doesNotMatch(corps, /En cours<\/span>/);
});

// --- étape 3 : le rapport -------------------------------------------------------------------------------------------------------------

const RAPPORT = { lines: [ligne('F1', 'Spark', 'ok', 'Enregistré sous « crm ».'), ligne('F11', 'Réseaux privés', 'avertissement', 'Le réseau « interne » n’existe pas sur cette Forge.'),
                          ligne('F14', 'Protection', 'information', 'Ce Spark n’était pas protégé.')] };

test('un succès : le Spark est récupéré ET ARRÊTÉ, le rapport ligne par ligne, et le lien pour l’ouvrir', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), etape: 'rapport',
              recup: { id: 'r1', state: 'terminee', step: 'termine', spark: 'crm', report: RAPPORT, error_cause: null, error_message: null } };
  const { corps, engagement } = corpsRecuperation(m);
  assert.equal(engagement, null);
  assert.match(corps, /role="status"[^>]*>[\s\S]*« crm » est récupéré/);
  assert.match(corps, /arrêté/);
  assert.match(corps, /href="#\/sparks\/crm"/);
  assert.match(corps, /Le réseau « interne » n’existe pas sur cette Forge/);
  assert.match(corps, /Avertissement/, 'le verdict en toutes lettres, jamais la couleur seule');
});

test('un échec : la cause typée et le message tels quels, ce que devient le Spark à moitié récupéré, et le rapport', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), etape: 'rapport',
              recup: { id: 'r1', state: 'echouee', step: null, spark: 'crm', spark_id: 'S1', report: RAPPORT,
                       error_cause: 'empreinte', error_message: 'L’empreinte du contenu importé n’est pas celle du manifeste.' } };
  const { corps } = corpsRecuperation(m);
  assert.match(corps, /role="alert"[^>]*>[\s\S]*La récupération a échoué/);
  assert.match(corps, /empreinte/);
  assert.match(corps, /L’empreinte du contenu importé n’est pas celle du manifeste/);
  assert.match(corps, /reste en erreur/);
  assert.doesNotMatch(corps, /est récupéré/);
});

test('un échec avant toute écriture ne parle pas d’un Spark à moitié récupéré', () => {
  const m = { ...modaleRecuperation({ spark: sparkAbsent, forge: forgeIci }), etape: 'rapport',
              recup: { id: 'r1', state: 'echouee', spark: 'crm', spark_id: null, report: null, error_cause: 'controles', error_message: 'Les contrôles ne passent plus.' } };
  const { corps } = corpsRecuperation(m);
  assert.doesNotMatch(corps, /reste en erreur/);
  assert.match(corps, /Les contrôles ne passent plus/);
});

test('l’aperçu se rend à part pour se mettre à jour sur place, sans repeindre ni arracher la saisie', () => {
  const m = modaleRecuperation({ spark: sparkAbsent, forge: forgeIci });
  m.apercu = apercuPret(m);
  assert.match(renderZoneApercu(m), /^<div id="recuperation-apercu"/);
});

// --- la section Clé : les clés de lecture ---------------------------------------------------------------------------------------------

test('les clés de lecture : chargement, erreur, vide — chacun se dit, seul', () => {
  assert.match(renderClesDeLecture(CLES_VIDE), /Lecture des clés de lecture/);
  assert.match(renderClesDeLecture({ statut: 'error', donnees: null, erreur: 'Illisible' }), /role="alert">Illisible/);
  const vide = renderClesDeLecture({ statut: 'ready', donnees: { keys: [] }, erreur: null });
  assert.match(vide, /Aucune clé de lecture n’est gardée/);
  assert.match(vide, /data-sauvegarde-ouvre="cle-lecture"/);
});

test('une clé de lecture se montre par son IDENTIFIANT — jamais la clé —, qui l’a gardée et quand ; « Retirer » nomme la clé', () => {
  const html = renderClesDeLecture({ statut: 'ready', erreur: null, donnees: { keys: [{ id: 'ab12cd34ef56', created_at: '2026-11-29T10:00:00Z', created_by: 'martino' }] } });
  assert.match(html, /ab12cd34ef56/);
  assert.match(html, /martino/);
  assert.match(html, /aria-label="Retirer la clé de lecture ab12cd34ef56"/);
  assert.doesNotMatch(html, /key_enc/);
});

test('retirer une clé se confirme DANS LE FLUX avec le mot de passe, refus du serveur compris ; le champ revient vide', () => {
  const lecture = { statut: 'ready', erreur: null, donnees: { keys: [{ id: 'ab12cd34ef56', created_at: '2026-11-29T10:00:00Z', created_by: null }] } };
  const html = renderClesDeLecture(lecture, { id: 'ab12cd34ef56', refus: 'Mot de passe refusé : la sauvegarde externe n’est pas modifiée.', occupee: false });
  assert.match(html, /role="group" aria-label="Confirmer le retrait de la clé de lecture/);
  assert.match(html, /type="password"/);
  assert.match(html, /role="alert"[^>]*>[\s\S]*Mot de passe refusé/);
  assert.doesNotMatch(html, /value="[^"]+"[^>]*data-mot-retrait|data-mot-retrait[^>]*value="[^"]+"/, 'le mot de passe n’est jamais rendu');
});

test('la modale « Ajouter une clé de lecture » : la clé, le mot de passe, le rôle de la clé — et le refus reste dans la modale', () => {
  const m = modaleCleDeLecture();
  assert.equal(m.type, 'cle-lecture');
  const { titre, corps, engagement } = corpsCleDeLecture(m, { guard_set: true });
  assert.equal(titre, 'Ajouter une clé de lecture');
  assert.equal(engagement, 'Garder la clé');
  assert.match(corps, /<textarea[^>]*name="read_key"/);
  assert.match(corps, /name="password"/);
  assert.match(corps, /AUTRE Forge|d’autres Forges/);
  assert.match(corps, /journalisé et notifié/);
  const html = renderModaleRecuperation({ ...m, refus: 'Aucune archive de ce bucket n’a été chiffrée avec cette clé : elle n’est pas gardée.' }, { guard_set: true });
  assert.match(html, /role="alert"[^>]*>\s*<p><strong>Aucune archive de ce bucket/);
  assert.match(html, /Ajouter une clé de lecture/);
});
