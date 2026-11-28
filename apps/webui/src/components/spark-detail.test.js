/**
 * @verifies docs/BACKLOG.md#SPK-144 · docs/DAT.md §49.2 bis (valeurs exactes ;
 *           seuls les réglages changés partent)
 * @verifies docs/BACKLOG.md#SPK-142 · docs/DAT.md §49.7 · docs/DESIGN_SYSTEM_APP.md
 *           SPK-DS-37 (la réservation et le plafond réseau, deux champs)
 * @verifies docs/BACKLOG.md#SPK-19 · docs/DAT.md §24 ·
 *           docs/DESIGN_SYSTEM.md §6.4, §6.22, §6.23, §14.5, §14.9
 *
 * Le coeur de l'unite : les commandes viennent du RUNTIME. Ces tests verifient
 * que la vue n'en invente aucune et n'en cache aucune.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  renderSparkDetail, renderCommands, renderDetailNotFound, renderProtection,
  renderAuteur, renderAmorcage, renderCleConsole, AMORCAGE_VIDE, COMMANDES,
  renderQuotas, QUOTAS_VIDE, valeursDesQuotas, corpsDesQuotas,
} from './spark-detail.js';

const GIO = 1024 ** 3;
const SPARK = {
  name: 'crm-production', state: 'running', cpu_mode: 'shared', cpu_reservation: 0.5,
  memory_reservation_bytes: 2 * GIO, storage_bytes: 10 * GIO,
  network_burst_bps: 100_000_000, ipv4_address: '10.77.0.16', image: 'images:debian/13',
  allowed_commands: ['delete', 'restart', 'stop'], transient: false, last_error: null,
};

// --- les commandes viennent du runtime (§24.1) ------------------------------

test('seules les commandes publiees par le runtime sont rendues', () => {
  const html = renderCommands(SPARK);
  for (const attendu of ['Arrêter', 'Redémarrer', 'Supprimer'])
    assert.ok(html.includes(attendu), `${attendu} attendu`);
  // « Démarrer » n'est pas dans allowed_commands : il ne doit pas apparaitre,
  // meme desactive (§24.1).
  assert.equal(html.includes('Démarrer'), false);
  assert.equal(html.includes('disabled'), false);
});

test('la vue ne connait pas la machine a etats', () => {
  // Un etat inconnu du frontal, avec des commandes publiees : elles passent.
  const html = renderCommands({ ...SPARK, state: 'etat-futur', allowed_commands: ['delete'] });
  assert.ok(html.includes('Supprimer'));
  assert.equal(html.includes('Arrêter'), false);
});

test('un etat transitoire le DIT au lieu d afficher des boutons morts', () => {
  const html = renderCommands({ ...SPARK, state: 'creating', allowed_commands: [], transient: true });
  assert.match(html, /Une opération est en cours/);
  assert.match(html, /Aucune commande n’est acceptée/);
  assert.equal(html.includes('<button'), false);
  assert.match(html, /role="status"/);
});

test('aucune commande possible hors transitoire est dit aussi', () => {
  const html = renderCommands({ ...SPARK, allowed_commands: [], transient: false });
  assert.match(html, /Aucune commande disponible/);
});

// --- confirmations (§24.2, §6.22, §6.23) ------------------------------------

test('seule la suppression demande une confirmation', () => {
  const confirmantes = Object.entries(COMMANDES).filter(([, c]) => c.confirme).map(([n]) => n);
  assert.deepEqual(confirmantes, ['delete']);
});

test('la confirmation NOMME le Spark et la consequence', () => {
  const html = renderCommands(SPARK, { confirming: 'delete' });
  assert.match(html, /Supprimer « crm-production » \?/);
  assert.match(html, /disque et ses instantanés/);
  assert.match(html, /bouton--destructif/);
  assert.match(html, /Annuler/);
});

test('la confirmation est integree au flux, pas une modale', () => {
  const html = renderCommands(SPARK, { confirming: 'delete' });
  // Pas de voile, pas de dialog : §6.22 evite le piege de focus et l'Echap global.
  assert.equal(/role="dialog"|aria-modal|voile/.test(html), false);
  assert.match(html, /role="group"/);
});

test('sans confirmation en cours, aucun bouton destructif final', () => {
  assert.equal(renderCommands(SPARK).includes('bouton--destructif'), false);
});

// --- l identite d abord (§6.3, §24.3) ---------------------------------------

test('le nom et l etat precedent les ressources', () => {
  // Revise avec SPK-33 : la fenetre repartit ses facettes en onglets (§6.27), et
  // les instantanes ne sont plus sur l'apercu. Ce qui reste verifie — l'identite
  // avant le contenu — est le point du §24.3, et il ne change pas.
  const html = renderSparkDetail({ status: 'ready', spark: SPARK });
  assert.ok(html.indexOf('crm-production') < html.indexOf('Ressources'));
  assert.ok(html.indexOf('crm-production') < html.indexOf('Facettes'),
    'l’identite precede aussi les onglets');
});

test('les paires terme/valeur utilisent dl/dt/dd', () => {
  const html = renderSparkDetail({ status: 'ready', spark: SPARK });
  for (const balise of ['<dl', '<dt>', '<dd']) assert.ok(html.includes(balise));
});

// --- absences nommees (§6.4, §14.5) -----------------------------------------

test('une absence qui informe est NOMMEE', () => {
  // Revise avec SPK-33 : chaque absence se lit desormais dans SA facette. Une
  // surface a un sujet et un seul (§5.4, point 2).
  const rendu = (facette) => renderSparkDetail({
    status: 'ready', spark: SPARK, routes: [], keys: [], snapshots: [], facette });
  assert.match(rendu('routes'), /Aucune route publique/);
  assert.match(rendu('cles'), /Aucune clé n’est autorisée : personne ne peut s’y connecter/);
  assert.match(rendu('instantanes'), /Aucun instantané/);
});

/**
 * @verifies docs/BACKLOG.md#SPK-64 · docs/DAT.md §43.6 révisé (la Forge
 *           propose, le Spark choisit) · docs/DESIGN_SYSTEM.md §1.2
 */
test('la facette Environnement transmet le catalogue à ses cases', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK, facette: 'environnement',
    catalogue: [{ name: 'OBJECT_STORAGE_URL', is_secret: false }],
  });
  assert.match(html, /data-descend="OBJECT_STORAGE_URL"/);
});

test('une valeur absente n est simplement PAS rendue', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: { ...SPARK, ipv4_address: null, image: null },
  });
  assert.equal(html.includes('Adresse privée'), false);
  assert.equal(/—<\/dd>|N\/A/.test(html), false);
});

test('les trois absences de mesure restent distinctes', () => {
  const arrete = renderSparkDetail({ status: 'ready', spark: { ...SPARK, state: 'stopped' } });
  const attente = renderSparkDetail({ status: 'ready', spark: SPARK, usage: { cpu: { used: null } } });
  assert.match(arrete, /aucune mesure d’exécution/);
  assert.match(attente, /Mesure en cours/);
});

// --- etats de la vue --------------------------------------------------------

test('chargement, erreur et introuvable sont distincts', () => {
  assert.match(renderSparkDetail({ status: 'loading' }), /squelette/);
  assert.match(renderSparkDetail({ status: 'error', error: { message: 'tunnel rompu' } }), /tunnel rompu/);
  assert.match(renderDetailNotFound(), /n’existe pas/);
});

test('la derniere erreur du Spark est montree', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: { ...SPARK, state: 'error', last_error: 'image introuvable',
                              allowed_commands: ['delete', 'retry'] },
  });
  assert.match(html, /Dernière erreur : image introuvable/);
  assert.match(html, /Reprendre/);
});

test('le contenu venant du backend est echappe', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: { ...SPARK, name: '<img src=x onerror=alert(1)>' },
  });
  assert.equal(/<img src=x/.test(html), false);
});

// --- journal : forme distincte (§14.8) --------------------------------------

test('un evenement de journal est une ligne, pas une carte', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK,
    audit: [{ ts: '2026-08-19T10:00:00', action: 'spark.start', result: 'ok', message: 'démarré' }],
    facette: 'journal',
  });
  assert.match(html, /class="evenement"/);
  assert.equal(/class="carte"[^>]*>\s*<li/.test(html), false);
});


// --- ordre des commandes (defaut trouve en capture) -------------------------

test("l action destructive n est jamais la premiere", () => {
  // Le runtime publie allowed_commands trie alphabetiquement, ce qui placait
  // « Supprimer » en tete : l'action la plus dangereuse etait la plus
  // proeminente et la premiere atteinte au clavier.
  const html = renderCommands(SPARK);
  const positions = ['Arrêter', 'Redémarrer', 'Supprimer'].map((l) => html.indexOf(l));
  assert.equal(Math.max(...positions), html.indexOf('Supprimer'));
});

test("une action reparatrice vient en premier", () => {
  const html = renderCommands({ ...SPARK, state: 'error', allowed_commands: ['delete', 'retry'] });
  assert.ok(html.indexOf('Reprendre') < html.indexOf('Supprimer'));
});

// --- valeurs techniques traduites (§14.7) -----------------------------------

test("le resultat d audit est affiche en francais, pas en brut", () => {
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK,
    audit: [{ ts: '2026-08-19T10:00', action: 'a', result: 'denied', message: 'refus' }],
    facette: 'journal',
  });
  assert.match(html, /refusé/);
  assert.equal(/>denied</.test(html), false);
});

test("un resultat inconnu ne casse pas l affichage", () => {
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK,
    audit: [{ ts: '2026-08-19T10:00', action: 'a', result: 'bizarre', message: 'x' }],
    facette: 'journal',
  });
  assert.match(html, /badge--neutral/);
  assert.equal(/undefined/.test(html), false);
});


// --- la protection (SPK-34, docs/DAT.md §35) --------------------------------

const PROTEGE = { ...SPARK, protected: true, protected_at: '2026-08-19T10:00:00',
                  allowed_commands: [] };

test('un Spark protege ne montre AUCUNE commande, et dit pourquoi', () => {
  // §24.1 : le runtime ne publie plus rien. Sans le cas explicite, l'ecran
  // dirait « aucune commande dans cet etat » — la mauvaise cause.
  const html = renderCommands(PROTEGE);
  for (const absent of ['Arrêter', 'Redémarrer', 'Supprimer'])
    assert.ok(!html.includes(absent), `${absent} ne doit pas etre propose`);
  assert.match(html, /protégé/);
  assert.ok(!html.includes('dans cet état'), 'la cause nommee doit etre la protection');
});

test("la section dit son etat DANS LES DEUX SENS", () => {
  // §35.4 : un Spark desarme le dit aussi clairement, pour que l'oubli de
  // rearmement se voie.
  assert.match(renderProtection(PROTEGE), /Armée/);
  assert.match(renderProtection(SPARK), /Désarmée/);
  assert.match(renderProtection(PROTEGE), /Lever la protection/);
  assert.match(renderProtection(SPARK), /Armer la protection/);
});

test("l'ecran ne presente JAMAIS la protection comme une frontiere de securite", () => {
  // §35.1 : c'est un garde-fou. L'ecran est le premier endroit ou l'on serait
  // tente de laisser croire le contraire.
  //
  // RÉVISÉE le 2026-08-20 par SPK-56 (§1.5 bis). La preuve gardait la règle en
  // exigeant le PARAGRAPHE qui la portait. La règle n'a pas changé ; l'endroit
  // où elle est expliquée, si — le manuel M8 la disait déjà, en plus complet, et
  // une explication écrite deux fois diverge.
  //
  // Ce que l'écran garde, et que cette preuve exige toujours : le mot qui
  // QUALIFIE (« garde-fou, pas un contrôle d'accès ») et le renvoi qui mène à
  // l'explication. Le renvoi remplace le paragraphe, jamais le mot juste.
  //
  // « Retirer un accès n'est jamais bloqué » n'est pas perdu pour autant : la
  // confirmation de révocation NOMME les Sparks protégés au moment où le geste
  // se pose (§35.2, §6.23), ce que `spark-admin.test.js` garde de son côté.
  const html = renderProtection(PROTEGE);
  assert.match(html, /garde-fou/);
  assert.match(html, /pas un contrôle d’accès/);
  assert.match(html, /href="#\/manuel\/M8"/, 'le renvoi remplace le paragraphe');
  // Et l'écran ne prétend toujours nulle part être une barrière.
  assert.ok(!/sécurisé|infranchissable|interdit l’accès/i.test(html));
});

test('la section Protection ne porte plus de raisonnement (§1.5 bis)', () => {
  // Le test du §1.5 bis : une phrase qui reste vraie quand toutes les valeurs de
  // l'écran changent appartient au manuel. Celles-ci y sont parties.
  const html = renderProtection(PROTEGE);
  assert.ok(!/geste accidentel/.test(html));
  assert.ok(!/atteint le serveur atteint le registre/.test(html));
  // …mais l'ÉTAT, lui, reste : c'est une valeur, pas un raisonnement.
  assert.match(html, /Armée/);
  assert.match(html, /Toute écriture visant ce/);
});

test('la saisie du mot de passe passe par la MODALE de la section (§6.27)', () => {
  const ferme = renderProtection(PROTEGE, { open: null, values: {} });
  assert.ok(!ferme.includes('<dialog'), 'rien tant qu’on n’a rien demande');
  const ouvert = renderProtection(PROTEGE,
    { open: 'protection', values: { password: '' } });
  assert.match(ouvert, /<dialog class="modale" id="protection"/);
  assert.match(ouvert, /id="protection-titre">Protection</);
  // Le champ est de type `password` : il ne s'affiche pas en clair a l'ecran.
  assert.match(ouvert, /id="protection-mot"[^>]*type="password"/s);
  assert.match(ouvert, /data-engage="protection"[^>]*>Lever la protection</s);
});

test("l'absence de recuperation est DITE, pas laissee a decouvrir", () => {
  // §35.3 : il n'y a aucune recuperation par l'API. Le taire ferait chercher un
  // mecanisme de secours qui n'existe pas.
  const html = renderProtection(PROTEGE, { open: 'protection', values: {} });
  assert.match(html, /aucune récupération/);
});


// --- qui a produit l'entree du journal (SPK-37, docs/DAT.md §36.4) ---------

test('un evenement du RUNTIME ne se confond pas avec un geste humain', () => {
  // Les afficher pareillement laisserait croire que le second est signe par
  // quelqu'un — il ne l'est par personne.
  const machine = renderAuteur({ actor: 'sparkd', actor_class: 'runtime' });
  const humain = renderAuteur({ actor: 'console/prod', actor_class: 'human' });
  assert.match(machine, /automatique/);
  assert.ok(!machine.includes('sparkd'), 'le nom interne n’apporte rien au lecteur');
  assert.match(humain, /déclaré par console\/prod/);
});

test("l'identite est presentee comme DECLAREE, jamais comme prouvee", () => {
  // §21.6.2 : elle attribue, elle ne prouve pas. Le jour ou la signature
  // existera (SPK-40), le libelle changera — pas avant.
  const html = renderAuteur({ actor: 'console/prod', actor_class: 'human' });
  assert.match(html, /déclarée par la console/);
  assert.ok(!/signé/.test(html), 'rien ne doit laisser croire a une signature');
});

test("une identite absente le DIT, elle ne s'invente pas", () => {
  const html = renderAuteur({ actor: 'inconnu', actor_class: 'human' });
  assert.match(html, /auteur non déclaré/);
  assert.ok(!html.includes('inconnu'), 'la valeur technique ne remonte pas telle quelle');
});

test("le journal d'un Spark porte l'auteur de chaque ligne", () => {
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK, facette: 'journal',
    audit: [{ ts: '2026-08-19T10:00:00', action: 'spark.create', result: 'ok',
              message: 'créé', actor: 'console/prod', actor_class: 'human' },
            { ts: '2026-08-19T10:00:01', action: 'spark.settle', result: 'ok',
              message: 'appliqué', actor: 'sparkd', actor_class: 'runtime' }],
  });
  assert.match(html, /déclaré par console\/prod/);
  assert.match(html, /automatique/);
});

// --- la traduction à l'affichage (SPK-46, docs/DAT.md §21.5 bis) -----------

test('une transition d’etats est TRADUITE dans la facette Journal d’un Spark', () => {
  // La DoD exige la preuve dans les DEUX surfaces : la traduction vit a un seul
  // endroit, mais elle doit etre BRANCHEE aux deux.
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK, facette: 'journal',
    audit: [{ ts: '2026-08-20T10:00:00', action: 'spark.start', result: 'ok',
              message: '« stopped » → « starting ».' }],
  });
  assert.ok(html.includes('« Arrêté » → « Démarrage… »'));
  assert.ok(!html.includes('stopped'));
});

test('un message inconnu traverse INTACT dans la facette Journal', () => {
  const brut = '4 route(s) appliquée(s).';
  const html = renderSparkDetail({
    status: 'ready', spark: SPARK, facette: 'journal',
    audit: [{ ts: '2026-08-20T10:00:00', action: 'ingress.reconcile',
              result: 'ok', message: brut }],
  });
  assert.ok(html.includes(brut));
});

// --- SPK-54 · L'AMORÇAGE (§41, §42) -----------------------------------------

const CELLULE = { ...SPARK, name: 'helo', incus_name: 'helo', state: 'running' };
const amorcage = (partiel = {}) => ({ ...AMORCAGE_VIDE, ...partiel });

test('sans relevé, l’écran ne PRÉTEND rien sur l’état de la cellule', () => {
  // §14.6 : « pas encore relevé » n'est ni « rien à faire », ni « tout va bien ».
  const rendu = renderAmorcage(CELLULE, amorcage());
  assert.match(rendu, /n’a pas encore été relevé/);
  assert.ok(!/complète/.test(rendu));
  assert.ok(!/en place/.test(rendu));
});

test('l’écran DIT que le relevé entre dans la cellule du locataire', () => {
  // C'est ce qui justifie qu'il ne parte pas tout seul. Le taire ferait passer
  // pour gratuit un geste qui ne l'est pas.
  const rendu = renderAmorcage(CELLULE, amorcage());
  assert.match(rendu, /exécute une commande <strong>dans<\/strong> le Spark/);
  assert.match(rendu, /demandé, jamais lancé de lui-même/);
});

test('la mesure EN COURS ne se confond pas avec son résultat', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({ releve: 'en-cours' }));
  assert.match(rendu, /Relevé de la cellule en cours/);
  assert.match(rendu, /aria-busy="true"/);
});

test('un docker.io de distribution s’affiche « à corriger », pas « en place »', () => {
  // LE point de l'unité (§41.2) : il est présent ET inutilisable. L'afficher
  // comme présent ferait croire le Spark prêt alors qu'aucune pile n'y tournera.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: false, items: [
      { key: 'docker', label: 'moteur Docker', state: 'defect',
        detail: 'Docker version 26.1.5 — paquet « docker.io » de la distribution.' },
    ] } }));
  assert.match(rendu, /à corriger/);
  assert.match(rendu, /badge--danger/);
  assert.ok(!/en place/.test(rendu));
  assert.match(rendu, /docker\.io/, 'le détail nomme le paquet fautif');
});

test('les trois états ont chacun leur libellé, et jamais un jeton brut', () => {
  // §14.7 : « defect » est une valeur d'API, pas un mot d'interface.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: false, items: [
      { key: 'sshd', label: 'serveur SSH', state: 'present', detail: 'active' },
      { key: 'depot', label: 'dépôt Docker amont', state: 'absent', detail: 'absent' },
      { key: 'docker', label: 'moteur Docker', state: 'defect', detail: 'x' },
    ] } }));
  assert.match(rendu, /en place/);
  assert.match(rendu, /absent/);
  assert.match(rendu, /à corriger/);
  // « present » et « defect » sont des jetons d'API et ne doivent pas paraître.
  // « absent » est exclu de ce contrôle À DESSEIN : c'est aussi le mot français
  // juste, et le jeton coïncide avec le libellé. Le chercher ferait échouer la
  // preuve sur une bonne traduction.
  for (const jeton of ['>present<', '>defect<']) {
    assert.ok(!rendu.includes(jeton), jeton);
  }
});

test('une cellule COMPLÈTE le dit, et dit ce que cela veut dire', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: true, items: [
      { key: 'sshd', label: 'serveur SSH', state: 'present', detail: 'active' },
    ] } }));
  assert.match(rendu, /joignable\s+en SSH et capable de faire tourner une pile Compose/);
});

test('un amorçage qui ne change RIEN le dit en toutes lettres', () => {
  // §42.1 : c'est là qu'un geste bavard casserait la production du locataire.
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { changed: false, complete: true, items: [
      { key: 'sshd', label: 'serveur SSH', state: 'present',
        detail: 'active', action: 'aucune', outcome: 'inchangé' },
    ] } }));
  assert.match(rendu, /Rien n’a été fait : tout était déjà en place/);
  assert.match(rendu, /inchangé/);
});

test('le compte rendu rend le sort de CHAQUE ligne, jamais un verdict global', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { changed: true, complete: true, items: [
      { key: 'sshd', label: 'serveur SSH', state: 'present',
        detail: 'active', action: 'aucune', outcome: 'inchangé' },
      { key: 'docker', label: 'moteur Docker', state: 'present',
        detail: 'Docker version 29.7.2', action: 'amorcé', outcome: 'installé' },
    ] } }));
  assert.match(rendu, /serveur SSH/);
  assert.match(rendu, /inchangé/);
  assert.match(rendu, /moteur Docker/);
  assert.match(rendu, /installé/);
});

test('une ligne ÉCHOUÉE se voit, et n’est pas noyée dans un succès', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { changed: true, complete: false, items: [
      { key: 'docker', label: 'moteur Docker', state: 'absent',
        detail: 'absent', action: 'amorcé', outcome: 'échoué' },
    ] } }));
  assert.match(rendu, /échoué/);
  assert.match(rendu, /badge--danger/);
  assert.ok(!/Cette cellule est complète/.test(rendu));
});

test('l’amorçage se CONFIRME, et la confirmation nomme le pouvoir employé', () => {
  // §6.23 et §42.3. « Confirmer » ne dirait rien de ce qui va se passer.
  const rendu = renderAmorcage(CELLULE, amorcage({ confirme: true }));
  assert.match(rendu, /exécuter des commandes en root dans la\s+cellule/);
  assert.match(rendu, /sans passer par SSH/);
  assert.match(rendu, /« helo »/, 'elle nomme l’objet visé');
  assert.match(rendu, /bouton--destructif/);
  assert.match(rendu, /data-amorcage="annuler"/);
  // §6.22 : dans le flux, pas dans une seconde surface.
  assert.ok(!/<dialog/.test(rendu));
});

test('la confirmation dit que seuls les MANQUES sont installés', () => {
  // RÉVISÉE le 2026-08-20 par SPK-56 (§1.5 bis). La preuve exigeait aussi le
  // « pourquoi » — réinstaller au cas où redémarrerait le moteur Docker. Cette
  // phrase reste vraie quel que soit le relevé : c'est du raisonnement, et il
  // est au manuel M6.
  //
  // Ce que la confirmation doit dire pour qu'on décide reste : ce qu'elle va
  // FAIRE, et qu'elle ne touche pas à ce qui est en place.
  const rendu = renderAmorcage(CELLULE, amorcage({ confirme: true }));
  assert.match(rendu, /Seuls les éléments manquants sont installés/);
  assert.match(rendu, /déjà en place n’est pas touché/);
  assert.match(rendu, /exécuter des commandes en root/);
});

test('pendant la confirmation, la commande qui l’a ouverte disparaît', () => {
  // §14.3 : sinon on l'ouvre deux fois.
  const rendu = renderAmorcage(CELLULE, amorcage({ confirme: true }));
  assert.ok(!/data-amorcage="amorcer"/.test(rendu));
  assert.match(rendu, /data-amorcage="relever"/, 'relever reste possible');
});

test('un Spark SANS CELLULE nomme ce qui manque au lieu d’offrir le geste', () => {
  // §1.4 : une commande qui sera refusée à coup sûr est une commande morte.
  const rendu = renderAmorcage({ ...SPARK, incus_name: null }, amorcage());
  assert.match(rendu, /n’a pas encore de cellule/);
  assert.ok(!/data-amorcage="amorcer"/.test(rendu));
  assert.ok(!/data-amorcage="relever"/.test(rendu));
});

test('un refus du serveur s’affiche, avec le motif qu’il a NOMMÉ', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    erreur: '« helo » est protégé : bootstrap y est refusée.' }));
  assert.match(rendu, /est protégé/);
  assert.match(rendu, /role="alert"/);
});

test('la section vit sur la facette d’identité, avec les accès', () => {
  const rendu = renderSparkDetail({ status: 'ready', spark: CELLULE, facette: '' });
  assert.match(rendu, /id="titre-amorcage"/);
  assert.match(rendu, /id="titre-acces"/);
});

test('une absence est nommée UNE fois, pas deux sur la même ligne', () => {
  // §14.5 : le runtime rend « absent » comme détail d'un élément absent, et la
  // pastille le dit déjà. Trouvé en observant `docs/manuel/images/m6-amorcage.png`.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: false, items: [
      { key: 'depot', label: 'dépôt Docker amont', state: 'absent', detail: 'absent' },
    ] } }));
  assert.equal((rendu.match(/absent/g) ?? []).length, 1);
  // …mais un détail qui APPREND quelque chose reste affiché.
  const utile = renderAmorcage(CELLULE, amorcage({
    releve: { complete: false, items: [
      { key: 'sshd', label: 'serveur SSH', state: 'present', detail: 'active' },
    ] } }));
  assert.match(utile, /active/);
});

// --- SPK-54 · LE MODE ROOTLESS À L'ÉCRAN (§42.2, §42.2 bis) -----------------

test('l’option rootless est OFFERTE, et décochée par défaut', () => {
  // §42.2 : « enraciné, avec le rootless offert à qui le demande ». Annoncer
  // l'inverse ferait échouer la promesse centrale du produit sur la moitié des
  // piles Compose existantes.
  const rendu = renderAmorcage(CELLULE, amorcage({ confirme: true }));
  assert.match(rendu, /data-amorcage="rootless"/);
  assert.ok(!/data-amorcage="rootless"[^>]*checked/.test(rendu));
});

test('l’option ÉNONCE ses trois coûts, elle ne se vend pas', () => {
  // Ces trois coûts RESTENT à l'écran, et le §1.5 bis ne les en chasse pas :
  // ils sont la CONSÉQUENCE d'une action sensible et irréversible, et le §6.23
  // exige qu'une confirmation nomme sa conséquence. Le §1.5 bis vise le
  // raisonnement de fond, pas ce qu'une confirmation doit dire pour décider.
  //
  // Ce qui EST parti au manuel (M6, « Le mode rootless »), c'est l'argumentation
  // qui accompagnait chacun : pourquoi reprendre une pile sans la réécrire est
  // ce que le produit vend, pourquoi la seconde couche n'est pas la première.
  const rendu = renderAmorcage(CELLULE, amorcage({ confirme: true }));
  assert.match(rendu, /ports sous 1024/);
  assert.match(rendu, /ne fonctionnent pas telles quelles/);
  assert.match(rendu, /déjà<\/strong> non privilégiée sur la Forge/);
  assert.match(rendu, /ne se reprend\s+pas/, 'l’irréversibilité est dite');
  assert.match(rendu, /href="#\/manuel\/M6"/, 'et le reste est au manuel');
  // …et jamais un argument de vente.
  assert.ok(!/plus sûr|recommandé|conseillé/i.test(rendu));
});

test('quand un mode est DÉJÀ en place, l’option n’est plus offerte', () => {
  // §1.4 : offrir un geste que le serveur refusera à coup sûr est une commande
  // morte. Ce n'est pas le §14.9 : l'écran ne le SUPPOSE pas, il le tient du
  // relevé que le serveur vient de rendre.
  const rendu = renderAmorcage(CELLULE, amorcage({
    confirme: true,
    releve: { complete: true, items: [
      { key: 'docker', label: 'moteur Docker', state: 'present',
        detail: 'Docker version 29.7.2', mode: 'enracine' },
    ] } }));
  assert.ok(!/data-amorcage="rootless"/.test(rendu));
  assert.match(rendu, /fait déjà tourner un Docker/);
  assert.match(rendu, /enraciné/);
  assert.match(rendu, /basculer déplacerait le moteur sous un autre\s+compte/i);
});

test('le mode observé s’affiche sur la ligne Docker, en français', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: true, items: [
      { key: 'docker', label: 'moteur Docker', state: 'present',
        detail: 'Docker version 29.7.2', mode: 'rootless' },
    ] } }));
  assert.match(rendu, />rootless</);
  assert.ok(!rendu.includes('enracine'), 'le jeton brut ne paraît pas');
});

test('un Docker sans mode n’affiche aucun mode', () => {
  // §42.2 bis : un Docker absent ou de distribution n'en a pas, et lui en prêter
  // un ferait croire à un choix là où rien ne tourne.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { complete: false, items: [
      { key: 'docker', label: 'moteur Docker', state: 'defect',
        detail: 'paquet « docker.io » de la distribution', mode: null },
    ] } }));
  assert.ok(!/enraciné|rootless/.test(rendu));
});

test('la section Ressources NOMME ses valeurs et renvoie pour le reste (§1.5 bis)', () => {
  // Les valeurs sont déjà QUALIFIÉES — « réservés », « au plus », « Plafond
  // réseau » —, donc le mot juste est à l'écran. Le paragraphe qui expliquait
  // ce qu'est un droit d'ordonnancement restait vrai quand toutes les valeurs
  // changent : il est au manuel M5, qui le disait déjà en plus complet.
  // Éprouvé par la SURFACE réelle, pas par une fonction interne exportée pour
  // l'occasion : c'est ce que l'exploitant lit qui doit tenir.
  const html = renderSparkDetail({ status: 'ready', spark: SPARK });
  assert.match(html, /CPU réservés/, 'la valeur porte son qualificatif');
  assert.match(html, /Plafond réseau/);
  assert.ok(!/droit d’ordonnancement/.test(html));
  assert.ok(!/consommer davantage quand la machine est libre/.test(html));
  // Le fait qui NE se déduit d'aucune valeur affichée reste, lui, à l'écran.
  assert.match(html, /Seul le plafond réseau est appliqué par le noyau/);
  assert.match(html, /href="#\/manuel\/M5"/);
});

// --- SPK-63 · FRAPPER LE NOM (§6.23) ---------------------------------------

const supprimer = (partiel = {}) =>
  renderCommands({ ...SPARK, allowed_commands: ['delete'] },
                 { confirming: 'delete', ...partiel });

test('la confirmation DIT quoi frapper, et montre le nom attendu', () => {
  const rendu = supprimer();
  assert.match(rendu, /Frappez <strong>crm-production<\/strong>/);
  assert.match(rendu, /id="suppression-nom"/);
});

test('tant que la frappe ne correspond pas, l’engagement est PRÉSENT et désactivé', () => {
  // §9.9 : l'action existe, elle est indisponible dans un état connu. La faire
  // disparaître ferait croire que le produit ne sait pas supprimer.
  const rendu = supprimer({ frappe: 'crm-produc' });
  const bouton = /<button[^>]*data-confirme="delete"[^>]*>/.exec(rendu)[0];
  assert.match(bouton, /disabled/);
  assert.match(bouton, /aria-describedby="suppression-aide"/);
});

test('la frappe EXACTE engage', () => {
  const rendu = supprimer({ frappe: 'crm-production' });
  const bouton = /<button[^>]*data-confirme="delete"[^>]*>/.exec(rendu)[0];
  assert.ok(!/disabled/.test(bouton));
  assert.match(rendu, /Le nom correspond/);
});

test('la comparaison est EXACTE : ni casse, ni espaces ignorés', () => {
  // Deux Sparks dont les noms ne diffèrent que par la casse existent. Les
  // confondre rendrait la frappe inutile précisément là où elle sert.
  for (const approche of ['CRM-PRODUCTION', 'Crm-Production',
                          ' crm-production', 'crm-production ']) {
    const rendu = supprimer({ frappe: approche });
    const bouton = /<button[^>]*data-confirme="delete"[^>]*>/.exec(rendu)[0];
    assert.match(bouton, /disabled/, approche);
  }
});

test('une frappe incomplète n’est PAS une erreur', () => {
  // Rien n'a encore été tenté : c'est un état d'attente, pas un échec. Lui
  // donner la couleur du refus apprendrait à ignorer cette couleur.
  const rendu = supprimer({ frappe: 'crm' });
  assert.ok(!/class="refus"/.test(rendu));
  assert.ok(!/role="alert"/.test(rendu));
  assert.match(rendu, /class="champ__aide"/);
});

test('la frappe saisie est CONSERVÉE au repeint', () => {
  // Un champ vidé à chaque frappe serait impossible à remplir.
  assert.match(supprimer({ frappe: 'crm-pro' }), /value="crm-pro"/);
});

test('la frappe saisie est ÉCHAPPÉE', () => {
  assert.ok(!/<img/.test(supprimer({ frappe: '<img src=x onerror=1>' })));
});

test('aucun AUTRE geste ne demande la frappe du nom', () => {
  // §6.24 : une confirmation systématique banalise les confirmations réellement
  // importantes, et une frappe demandée souvent devient un réflexe qui ne lit
  // plus. La suppression est le seul geste du produit à réunir les trois
  // conditions du §6.23.
  for (const geste of ['stop', 'restart', 'start']) {
    const rendu = renderCommands({ ...SPARK, allowed_commands: [geste] },
                                 { confirming: geste });
    assert.ok(!/data-frappe/.test(rendu), geste);
  }
});


/* --- SPK-57 · modifier les quotas (docs/DAT.md §49) ---------------------- */

const SPARK_LIBRE = {
  name: 'crm-production', state: 'running', cpu_mode: 'shared',
  cpu_reservation: 0.5, memory_reservation_bytes: 2 * 1024 ** 3,
  storage_bytes: 10 * 1024 ** 3, network_burst_bps: 100_000_000,
  ipv4_address: '10.77.0.10', image: 'images:debian/13', protected: false,
};

const QUOTAS_REMPLIS = {
  ...QUOTAS_VIDE, open: true,
  values: {
    memory_gib: '2', storage_gib: '10', network_mbps: '100',
    cpu_mode: 'shared', cpu_reservation: '0.5', cpu_max: '0.5', cpu_cores: '1',
  },
};

const CAPACITE = {
  pools: {
    cpu: { capacity: 8 }, memory: { capacity: 16 * GIO },
    storage: { capacity: 200 * GIO }, network: { capacity: 1_000_000_000 },
  },
  cores: 8,
};

test('la section Ressources porte SA commande, comme le §6.27 le veut', () => {
  const html = renderSparkDetail({ status: 'ready', spark: SPARK_LIBRE });
  assert.match(html, /data-ouvre="quotas"/);
  // Elle vit DANS la section Ressources, pas ailleurs : une commande de section
  // a pour sujet cette section, et rien d'autre.
  const section = html.slice(html.indexOf('titre-ressources'));
  assert.ok(section.indexOf('data-ouvre="quotas"') < section.indexOf('titre-acces')
            || !section.includes('titre-acces'));
});

test('un Spark PROTÉGÉ garde la commande, désactivée, avec sa raison', () => {
  // §9.9 : l'action existe et est indisponible dans un état connu. La faire
  // disparaître ferait croire que le produit ne sait pas redimensionner.
  const html = renderSparkDetail({
    status: 'ready', spark: { ...SPARK_LIBRE, protected: true } });
  assert.match(html, /data-ouvre="quotas"[^>]*disabled/);
  assert.match(html, /levez la protection/);
});

test('la modale a pour SUJET la section, et un seul point d’engagement', () => {
  const html = renderQuotas(SPARK_LIBRE, { ...QUOTAS_VIDE, open: true });
  assert.match(html, /<dialog class="modale" id="quotas"/);
  assert.match(html, /modale__titre[^>]*>Ressources</);
  assert.match(html, /data-engage="quotas"/);
  assert.equal((html.match(/bouton--primaire/g) || []).length, 1);
});

test('modifier emploie les MEMES curseurs et bornes que creer', () => {
  const html = renderQuotas(SPARK_LIBRE, QUOTAS_REMPLIS, CAPACITE);
  assert.match(html, /<input type="range"[^>]*id="quota-cpu_reservation"[^>]*max="8"/);
  assert.match(html, /<input type="range"[^>]*id="quota-memory"[^>]*max="16"/);
  assert.match(html, /<input type="range"[^>]*id="quota-storage"[^>]*max="200"/);
  assert.match(html, /<input type="range"[^>]*id="quota-network"[^>]*max="1000"/);
  assert.match(html, /data-valeur-de="memory" aria-hidden="true">2 Gio</);
});

test('modifier se replie en saisies si la capacite est inconnue', () => {
  const html = renderQuotas(SPARK_LIBRE, QUOTAS_REMPLIS);
  assert.equal(/<input[^>]*type="range"/.test(html), false);
  assert.match(html, /<input type="number"[^>]*id="quota-memory"/);
});

test('le mode epingle partage regle reservation ET coeurs', () => {
  const html = renderQuotas(SPARK_LIBRE, {
    ...QUOTAS_REMPLIS,
    values: { ...QUOTAS_REMPLIS.values, cpu_mode: 'shared-pinned' },
  }, CAPACITE);
  assert.match(html, /name="cpu_reservation"/);
  assert.match(html, /name="cpu_cores"/);
});

test('le DISQUE dit qu’il est pris en compte IMMÉDIATEMENT', () => {
  // RÉVISÉE le 2026-08-21, et le motif est une MESURE, pas un revirement.
  //
  // Cette preuve gardait l'annonce « exige un redémarrage ». Le §49.4 l'imposait
  // TANT QUE la prise à chaud n'était pas mesurée sur une Forge réelle : promettre
  // moins que ce qu'on fait est sans conséquence, l'inverse coupe un service.
  //
  // La mesure a été faite : Forge de validation, Incus 7.3 sur ZFS, Spark en
  // marche. Agrandir de 10 à 12 Gio se voit dans la cellule SANS redémarrage —
  // `df` rend la nouvelle taille —, et le rétrécissement aussi. L'annonce était
  // devenue fausse, et une annonce fausse dans ce sens-là fait renoncer à un
  // geste qui ne coûte rien.
  const html = renderQuotas(SPARK_LIBRE, { ...QUOTAS_VIDE, open: true });
  const disque = html.slice(html.indexOf('quota-storage'));
  assert.match(disque.slice(0, 400), /pris en compte immédiatement/);
  assert.doesNotMatch(disque.slice(0, 400), /exige un redémarrage/);
});

test('la modale DIT que ce qu’on retire doit être libre', () => {
  // §49.3 : « ce que vous voulez retirer est utilisé » n'est pas « il n'y a pas
  // la place ». L'écran prépare l'exploitant au refus qu'il peut recevoir.
  const html = renderQuotas(SPARK_LIBRE, { ...QUOTAS_VIDE, open: true });
  assert.match(html, /sous ce que la cellule emploie/);
  assert.match(html, /sous ce qu’il contient/);
});

test('un refus du serveur s’affiche DANS la modale', () => {
  // §6.27 : une modale qui se refermerait sur un refus ferait perdre la saisie
  // et cacherait la raison.
  const html = renderQuotas(SPARK_LIBRE, {
    ...QUOTAS_VIDE, open: true, refusal: 'Capacité insuffisante — memory.' });
  assert.match(html, /class="refus" role="alert"/);
  assert.match(html, /Capacité insuffisante/);
});

test('fermée, la modale ne rend RIEN', () => {
  assert.equal(renderQuotas(SPARK_LIBRE, QUOTAS_VIDE), '');
});

test('le MODE CPU est modifiable, et dit qu’il est pris immédiatement', () => {
  // RÉVISÉE le 2026-08-21 pour la même raison que le disque, ci-dessus : la
  // prise à chaud a été MESURÉE. Passer de `shared` à `capped` pose
  // `cpu.max = 50000 100000` dans le cgroup du NOYAU sans redémarrage, et le
  // retour rend `max`, donc le burst.
  const html = renderQuotas(SPARK_LIBRE, { ...QUOTAS_VIDE, open: true });
  assert.match(html, /name="cpu_mode"/);
  // Le CHAMP du mode, jusqu'à sa fin : une longueur fixe cassait dès qu'un
  // libellé de mode s'allongeait (SPK-152).
  const bloc = html.slice(html.indexOf('quota-cpu_mode'));
  assert.match(bloc.slice(0, bloc.indexOf('</div>')), /pris en compte immédiatement/);
});

test('les champs CPU SUIVENT le mode retenu', () => {
  // §1.4 : laisser saisir des valeurs que le produit ignorera est un contrôle
  // mort. Un mode partagé se règle par une réservation, un plafonné par un
  // plafond, un dédié par des cœurs.
  const pour = (cpu_mode) => renderQuotas(
    SPARK_LIBRE, { ...QUOTAS_VIDE, open: true,
                   values: { ...QUOTAS_VIDE.values, cpu_mode } });

  const partage = pour('shared');
  assert.match(partage, /name="cpu_reservation"/);
  assert.ok(!partage.includes('name="cpu_max"'));
  assert.ok(!partage.includes('name="cpu_cores"'));

  const plafonne = pour('capped');
  assert.match(plafonne, /name="cpu_max"/);
  assert.ok(!plafonne.includes('name="cpu_reservation"'));

  const dedie = pour('dedicated');
  assert.match(dedie, /name="cpu_cores"/);
  assert.ok(!dedie.includes('name="cpu_max"'));
});

test('sans mode SAISI, la modale part de celui du Spark', () => {
  // Faire choisir de mémoire un mode déjà affiché invite à se tromper.
  const html = renderQuotas({ ...SPARK_LIBRE, cpu_mode: 'capped' },
                            { ...QUOTAS_VIDE, open: true });
  assert.match(html, /value="capped" selected/);
  assert.match(html, /name="cpu_max"/);
});

test('les cinq modes du produit sont proposés, et aucun autre', () => {
  // §12.5 : la table vit à un seul endroit. Une copie locale finirait par
  // proposer un mode que le runtime ne connaît pas. SPK-152 : le cinquième.
  const html = renderQuotas(SPARK_LIBRE, { ...QUOTAS_VIDE, open: true });
  for (const mode of ['shared', 'capped', 'dedicated', 'shared-pinned', 'shared-capped']) {
    assert.match(html, new RegExp(`value="${mode}"`), mode);
  }
  assert.equal((html.match(/<option /g) || []).length, 5);
});

// --- SPK-76 · une famille non servie (docs/DAT.md §42.9.5, §42.9.7) --------
//
// @verifies docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.9.5 (le refus se lit),
//           §42.9.7 (l'échec porte sa cause) ·
//           docs/DESIGN_SYSTEM_APP.md SPK-DS-18

test('une cellule que l’amorçage ne sert pas le DIT, et NOMME sa distribution', () => {
  // §42.9.5 : c'est le défaut d'origine. L'écran laissait fuiter le refus brut
  // d'Incus — « Command not found » —, qui ne désigne pas sa cause.
  //
  // SPK-98 : le message ne dit plus « la famille Debian — Debian et Ubuntu »,
  // qui a cessé d'être vrai le 2026-09-08. Il nomme les cinq familles servies et
  // renvoie au catalogue, qui dit ce que chacune reçoit. Busybox tient ici le
  // rôle qu'Alpine tenait : elle n'a ni `/etc/os-release` ni gestionnaire de
  // paquets, ce qui a été mesuré sur la Forge.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { items: [], complete: false, supported: false, os: { id: 'busybox' } },
  }));
  assert.match(rendu, /ne sait pas servir/);
  assert.match(rendu, /busybox/);
  for (const famille of ['apt', 'apk', 'dnf', 'zypper', 'pacman']) {
    assert.match(rendu, new RegExp(famille), `la famille ${famille} n’est pas dite`);
  }
  assert.ok(!/Debian et Ubuntu/.test(rendu),
    'le message annonce encore une restriction qui n’existe plus');
});

test('sur une cellule non servie, le geste d’amorçage n’est PAS proposé', () => {
  // §1.4 : ne pas offrir un geste dont on tient du serveur qu'il sera refusé.
  // L'écran ne le SUPPOSE pas — il vient de le relever.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { items: [], complete: false, supported: false, os: { id: 'busybox' } },
  }));
  assert.ok(!/data-amorcage="amorcer"/.test(rendu),
    'proposer d’amorcer une cellule non servie invite à un refus certain');
  // …mais relever reste possible : regarder n'est pas agir (§42.7).
  assert.match(rendu, /data-amorcage="relever"/);
});

test('une cellule non servie n’est pas peinte comme une PANNE', () => {
  // §42.9.5 : elle tourne, elle répond, et rien n'est cassé. `.refus` est rouge
  // et réservé à une erreur du serveur (DESIGN_SYSTEM_APP.md §4).
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { items: [], complete: false, supported: false, os: { id: 'alpine' } },
  }));
  assert.ok(!/class="refus"/.test(rendu));
  assert.match(rendu, /reste utilisable/);
  // SPK-DS-08 : « un fait signalé qui n'est ni un refus ni un succès » prend
  // l'accent. Pas `.absence`, qui est l'italique gris d'une donnée MANQUANTE —
  // or rien ne manque ici : la cellule tourne et répond.
  assert.match(rendu, /class="avertissement"/);
  assert.ok(!/class="absence">L’amorçage ne sait pas/.test(rendu));
});

test('la sortie d’erreur d’une pose garde ses LIGNES', () => {
  // §42.9.7 et SPK-DS-18 : ce qui compte dans une sortie d'`apt`, c'est quelle
  // ligne porte l'erreur. Un `<p>` les écraserait en un pavé.
  const rendu = renderAmorcage(CELLULE, amorcage({
    erreur: 'L’installation de « moteur Docker » a échoué (code 100). '
      + 'La cellule a écrit :\nE: Impossible de trouver le paquet docker-ce\n'
      + 'E: Le paquet « containerd.io » n’a pas de version candidate',
  }));
  assert.match(rendu, /<pre class="refus__sortie">/);
  assert.match(rendu, /docker-ce/);
});

test('un refus d’une seule ligne reste une PHRASE, pas une sortie technique', () => {
  // SPK-DS-18 : lui donner une chasse fixe le ferait passer pour une sortie de
  // commande alors que c'est le produit qui parle.
  const rendu = renderAmorcage(CELLULE, amorcage({
    erreur: '« helo » n’est pas en marche.',
  }));
  assert.ok(!/refus__sortie/.test(rendu));
  assert.match(rendu, /<div class="refus" role="alert"><p>/);
});

// --- SPK-76 · deux défauts signalés sur la Forge le 2026-09-02 -------------
//
// @verifies docs/BACKLOG.md#SPK-76 · docs/DAT.md §42.2 bis (le mode observé),
//           §42.9.7 · docs/DESIGN_SYSTEM.md §14.6

test('un échec n’affiche PAS « cellule complète » juste en dessous', () => {
  // Signalé tel quel : « La reprise rootless a échoué (code 1). » suivi de
  // « Cette cellule est complète ». Le verdict venait du relevé PRÉCÉDENT, que
  // l'échec n'avait pas invalidé. Deux affirmations contraires sur le même
  // écran ne laissent pas choisir : elles font douter des deux.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: { items: [{ key: 'sshd', label: 'serveur SSH', state: 'present' }],
              complete: true, supported: true },
    erreur: 'La reprise rootless a échoué (code 1).',
  }));
  assert.match(rendu, /reprise rootless a échoué/);
  assert.ok(!/Cette cellule est complète/.test(rendu),
    'l’écran affirme la réussite et l’échec en même temps');
});

test('un second amorçage RATÉ ne dit pas « rien n’a été fait »', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { items: [], changed: false, complete: true },
    erreur: 'L’installation de « moteur Docker » a échoué (code 100).',
  }));
  assert.ok(!/Rien n’a été fait/.test(rendu));
});

test('un moteur présent dont le MODE est illisible le DIT', () => {
  // §14.6 : « pas su » n'est pas « pas de mode ». Signalé en ces termes :
  // « impossible de savoir s'il est en rootless ou pas ».
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: {
      items: [{ key: 'docker', label: 'moteur Docker', state: 'present',
                detail: 'Docker version 29.7.2', mode: null }],
      complete: false, supported: true,
    },
  }));
  assert.match(rendu, /mode indéterminé/);
  assert.match(rendu, /ni enraciné,\s*ni rootless/);
});

test('un moteur dont le mode EST connu ne dit pas « indéterminé »', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: {
      items: [{ key: 'docker', label: 'moteur Docker', state: 'present',
                detail: 'Docker version 29.7.2', mode: 'rootless' }],
      complete: true, supported: true,
    },
  }));
  assert.match(rendu, /rootless/);
  assert.ok(!/mode indéterminé/.test(rendu));
});

test('un moteur ABSENT ne réclame pas de mode', () => {
  // §42.2 bis : on n'attribue pas un mode à ce qui ne tourne pas, et on ne
  // s'étonne pas non plus de ne pas en trouver.
  const rendu = renderAmorcage(CELLULE, amorcage({
    releve: {
      items: [{ key: 'docker', label: 'moteur Docker', state: 'absent',
                detail: 'absent', mode: null }],
      complete: false, supported: true,
    },
  }));
  assert.ok(!/mode indéterminé/.test(rendu));
});

// --- SPK-82 · la clé que l'amorçage accorde (docs/DAT.md §42.10) -----------
//
// @verifies docs/BACKLOG.md#SPK-82 · docs/DAT.md §42.10.1, §42.10.2, §42.10.3

test('la confirmation DIT quelle clé sera accordée, avant le geste', () => {
  // §10 : accorder un accès sans qu'il se voie serait un octroi silencieux.
  const rendu = renderCleConsole({
    publicKey: 'ssh-ed25519 AAAA… poste', label: 'console-login', reason: null });
  assert.match(rendu, /sera <strong>accordée<\/strong>/);
  assert.match(rendu, /console-login/);
  // Et elle dit qu'elle passe par le REGISTRE, donc qu'elle reste révocable.
  assert.match(rendu, /registre/);
  assert.match(rendu, /révocable/);
});

test('la clé PUBLIQUE elle-même n’est pas recopiée à l’écran', () => {
  // Elle n'apprendrait rien : c'est le libellé qu'on retrouvera dans l'onglet
  // Clés, et une clé entière encombre un écran qui doit se lire d'un coup.
  const rendu = renderCleConsole({
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISECRETMATERIAL poste',
    label: 'console-login', reason: null });
  assert.ok(!/SECRETMATERIAL/.test(rendu));
});

test('quand AUCUNE clé ne sera accordée, l’écran le dit et dit la conséquence', () => {
  // §42.10.3 : un serveur local n'emploie pas de clé, un agent muet n'en donne
  // aucune. Taire le fait laisserait croire que le Spark sera joignable.
  const rendu = renderCleConsole({
    publicKey: null, reason: 'no_key',
    message: 'OpenSSH n’a déclaré aucune clé pour ce serveur.' });
  assert.match(rendu, /Aucune clé ne sera accordée/);
  assert.match(rendu, /vous ne pourrez pas vous y connecter/);
  assert.match(rendu, /class="avertissement"/);
  assert.ok(!/class="refus"/.test(rendu), 'ce n’est pas une panne du serveur');
});

test('tant que la clé n’est pas lue, l’écran ne PRÉTEND rien', () => {
  assert.match(renderCleConsole(null), /Lecture de la clé/);
});

test('le compte rendu DIT que la clé a été accordée', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { items: [], changed: true, complete: true },
    octroi: { accordee: true, label: 'console-login' },
  }));
  assert.match(rendu, /console-login<\/span> accordée/);
});

test('un octroi MANQUÉ est dit dans le compte rendu, pas passé sous silence', () => {
  const rendu = renderAmorcage(CELLULE, amorcage({
    resultat: { items: [], changed: true, complete: true },
    octroi: { accordee: false, raison: 'no_key' },
  }));
  assert.match(rendu, /Aucune clé n’a été accordée/);
  assert.match(rendu, /ne fonctionnera pas/);
});

// --- SPK-98 · une destination qui ne mène nulle part ne se rend pas ----------
//
// @verifies docs/BACKLOG.md#SPK-98 · docs/DAT.md §42.13 ·
//           docs/DESIGN_SYSTEM_APP.md SPK-DS-24

test('un Spark sans Docker n’a PAS d’onglet Docker', () => {
  const sansDocker = { ...SPARK, docker_enabled: 0 };
  const html = renderSparkDetail({ status: 'ready', spark: sansDocker });
  assert.ok(!html.includes('>Docker<'), 'l’onglet Docker est encore construit');
  assert.ok(!html.includes('/docker"'), 'son adresse figure encore dans la barre');
  // Ce qui ne dépend pas de Docker reste ENTIER : le produit sert des cellules,
  // et une cellule sans Docker reste une cellule.
  for (const facette of ['Routes', 'Clés', 'Instantanés', 'Mesures',
                         'Environnement', 'Terminal', 'Journal']) {
    assert.ok(html.includes(`>${facette}<`), `« ${facette} » a disparu avec Docker`);
  }
});

test('un Spark AVEC Docker garde son onglet — le retrait ne déborde pas', () => {
  const html = renderSparkDetail({ status: 'ready',
                                   spark: { ...SPARK, docker_enabled: 1 } });
  assert.ok(html.includes('>Docker<'));
});

test('l’ADRESSE de la facette Docker retombe sur la facette par défaut', () => {
  // Un favori pris sur un autre Spark, ou un lien partagé. Sans ce repli,
  // l'écran ouvrirait une destination que la barre ne propose plus (§6.13).
  const html = renderSparkDetail({ status: 'ready',
                                   spark: { ...SPARK, docker_enabled: 0 },
                                   facette: 'docker' });
  assert.ok(html.includes('id="titre-amorcage"'),
            'la facette par défaut n’est pas rendue');
  assert.ok(!html.includes('data-docker='), 'la facette Docker a été rendue');
});

test('sans Docker, l’option rootless n’est pas offerte et la raison est DITE', () => {
  const html = renderSparkDetail({
    status: 'ready', spark: { ...SPARK, docker_enabled: 0, incus_name: 'x' },
    amorcage: { ...AMORCAGE_VIDE, releve: { items: [], complete: false,
                                            supported: true } },
  });
  assert.ok(!html.includes('data-amorcage="rootless"'),
            'une case qui ne peut rien changer est encore offerte');
  assert.ok(html.includes('ne reçoit pas Docker'),
            'la raison n’est dite nulle part');
});

test('le verdict ne promet pas Compose là où il n’y a pas de Docker', () => {
  const complet = {
    ...AMORCAGE_VIDE,
    releve: { items: [{ key: 'sshd', label: 'serveur SSH', state: 'present' },
                      { key: 'cles', label: 'clés', state: 'present' }],
              complete: true, supported: true },
  };
  const sans = renderSparkDetail({ status: 'ready', amorcage: complet,
    spark: { ...SPARK, docker_enabled: 0, incus_name: 'x' } });
  assert.ok(sans.includes('joignable en SSH, avec ses clés'));
  assert.ok(!sans.includes('pile Compose'), 'le verdict promet ce qu’elle ne peut pas');

  const avec = renderSparkDetail({ status: 'ready', amorcage: complet,
    spark: { ...SPARK, docker_enabled: 1, incus_name: 'x' } });
  assert.ok(avec.includes('pile Compose'), 'le verdict a changé là où Docker existe');
});

// --- SPK-109 · la section Réseau du dossier -----------------------------------

test('SPK-109 · le dossier DIT si le Spark est isolé, non encore isolé, ou non relevé', () => {
  /** @verifies docs/BACKLOG.md#SPK-109 · docs/DAT.md §57.3 · DESIGN_SYSTEM.md §14.6 */
  const spark = { name: 'x', state: 'running', cpu_mode: 'shared', cpu_reservation: 0.5,
                  memory_reservation_bytes: 1024 ** 3, storage_bytes: 10 * 1024 ** 3,
                  network_burst_bps: 1e8, image: 'images:debian/13', ipv4_address: '10.77.0.5',
                  allowed_commands: [], protected: false };
  const rendu = (isolation) => renderSparkDetail({ status: 'ready', spark, isolation });
  assert.match(rendu({ isolated: true, missing: [] }), /Isolé du réseau des autres Sparks/);
  assert.match(rendu({ isolated: false, missing: ['security.port_isolation'] }),
               /Non encore isolé — cellule créée avant la règle ; se rattrape depuis la Forge/);
  assert.match(rendu({ isolated: null, reason: 'cellule absente' }), /Non relevée — cellule absente/);
  assert.match(rendu(undefined), /Relevé en cours/);
  assert.match(rendu(null), /Non relevée/);
  assert.match(rendu({ isolated: true, missing: [] }), /id="titre-reseau"/);
});

// --- SPK-110 · les réseaux privés dans la section Réseau ----------------------

import { ADMIN_VIDE } from './spark-admin.js';

test('SPK-110 · le dossier NOMME chaque adhésion, son interface, son adresse, et offre d’attacher', () => {
  /** @verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.5, §58.6 · DESIGN_SYSTEM.md §6.19, §14.5 */
  const spark = { ...SPARK, protected: false };
  const memberships = [
    { network: 'backoffice', interface: 'spn0', ipv4_address: '10.78.0.16', applied_at: 't',
      cell_configured: true, cell_note: null },
    { network: 'labo', interface: 'spn1', ipv4_address: '10.78.1.16', applied_at: null,
      cell_configured: false, cell_note: null },
    { network: 'legacy', interface: 'spn2', ipv4_address: '10.78.2.16', applied_at: 't',
      cell_configured: false, cell_note: 'famille alpine : configuration manuelle' },
  ];
  const reseaux = [{ name: 'backoffice', cidr: '10.78.0.0/24' }, { name: 'labo', cidr: '10.78.1.0/24' },
                   { name: 'legacy', cidr: '10.78.2.0/24' }, { name: 'compta', cidr: '10.78.3.0/24' }];
  const rendu = renderSparkDetail({ status: 'ready', spark, isolation: { isolated: true, missing: [] },
                                    memberships, reseaux });
  assert.match(rendu, /id="titre-reseaux-prives">Réseaux privés/);
  // Configurée avec une précision (cellule arrêtée) : une note, pas un avertissement.
  const arretee = renderSparkDetail({ status: 'ready', spark, reseaux,
    memberships: [{ network: 'labo', interface: 'spn1', ipv4_address: '10.78.1.16', applied_at: 't',
                    cell_configured: true, cell_note: 'cellule arrêtée : configuration posée, prise au démarrage' }] });
  assert.match(arretee, /<span class="precision">cellule arrêtée : configuration posée, prise au démarrage<\/span>/);
  assert.ok(!/class="avertissement"/.test(arretee));
  assert.match(rendu, /<strong>backoffice<\/strong> · <span class="technique">spn0 · 10\.78\.0\.16<\/span>/);
  assert.match(rendu, /&lt;spark&gt;\.backoffice/);
  // Une adhésion pas encore appliquée à la cellule le dit (§14.5).
  assert.match(rendu, /<strong>labo<\/strong>[^]*?non appliquée/);
  // Une cellule que le produit n'a pas su configurer le dit, avec sa raison, et
  // ce qu'il reste à faire (§58.6).
  assert.match(rendu, /famille alpine : configuration manuelle\.\s+Configurez <span class="technique">spn2<\/span> en DHCP/);
  assert.ok(!/<strong>backoffice<\/strong>[^]*?Configurez <span class="technique">spn0/.test(rendu));
  assert.ok(rendu.includes('data-detache-reseau="backoffice"'));
  assert.ok(rendu.includes('data-ouvre="reseau"'));
  assert.match(rendu, /href="#\/manuel\/M13"/);
});

test('SPK-110 · sans adhésion, la section le dit ; protégé, les gestes sont indisponibles (§9.9)', () => {
  /** @verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.4 · DESIGN_SYSTEM.md §9.9, §14.6 */
  const libre = renderSparkDetail({ status: 'ready', spark: { ...SPARK, protected: false },
                                    memberships: [], reseaux: [{ name: 'labo', cidr: '10.78.1.0/24' }] });
  assert.match(libre, /Ce Spark n’est membre d’aucun réseau privé\./);
  assert.match(libre, /<button type="button" class="bouton" data-ouvre="reseau"\s*>Attacher à un réseau</);
  const protege = renderSparkDetail({ status: 'ready', spark: { ...SPARK, protected: true },
    memberships: [{ network: 'labo', interface: 'spn1', ipv4_address: '10.78.1.16', applied_at: 't',
                    cell_configured: true, cell_note: null }],
    reseaux: [{ name: 'labo', cidr: '10.78.1.0/24' }] });
  assert.match(protege, /data-ouvre="reseau"\s+disabled/);
  assert.match(protege, /data-detache-reseau="labo"\s+disabled/);
  assert.match(protege, /Ce Spark est protégé : levez la protection d’abord\./);
});

test('SPK-110 · la modale d’attachement ne propose que les réseaux dont le Spark n’est pas membre', () => {
  /** @verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.4 · DESIGN_SYSTEM.md §6.27 */
  const spark = { ...SPARK, protected: false };
  const memberships = [{ network: 'backoffice', interface: 'spn0', ipv4_address: '10.78.0.16',
                         applied_at: 't', cell_configured: true, cell_note: null }];
  const reseaux = [{ name: 'backoffice', cidr: '10.78.0.0/24' }, { name: 'labo', cidr: '10.78.1.0/24' }];
  const admin = { ...ADMIN_VIDE, open: 'reseau', values: { ...ADMIN_VIDE.values, reseau: 'labo' } };
  const ouverte = renderSparkDetail({ status: 'ready', spark, memberships, reseaux, admin });
  assert.match(ouverte, /data-modale="reseau"/);
  assert.match(ouverte, /Attacher à un réseau privé/);
  assert.match(ouverte, /<option value="labo" selected>labo — 10\.78\.1\.0\/24<\/option>/);
  assert.ok(!ouverte.includes('<option value="backoffice"'));
  assert.match(ouverte, />Attacher</);
  // Membre de tout : la modale explique et se ferme, elle ne s'engage pas (§6.27).
  const complet = renderSparkDetail({ status: 'ready', spark, reseaux, admin,
    memberships: [...memberships, { network: 'labo', interface: 'spn1', ipv4_address: '10.78.1.16',
                                    applied_at: 't', cell_configured: true, cell_note: null }] });
  assert.match(complet, /Aucun réseau privé disponible pour ce Spark/);
  assert.ok(!complet.includes('name="reseau"'));
  assert.ok(!/>Attacher</.test(complet));
  // Le refus du serveur se lit dans la modale.
  const refus = renderSparkDetail({ status: 'ready', spark, memberships, reseaux,
    admin: { ...admin, refusal: { panel: 'reseau', message: 'le pool est épuisé' } } });
  assert.match(refus, /le pool est épuisé/);
});

test('SPK-110 · détacher se confirme dans le flux, en NOMMANT le Spark et le réseau (§6.22)', () => {
  /** @verifies docs/BACKLOG.md#SPK-110 · docs/DAT.md §58.4 · DESIGN_SYSTEM.md §6.22 · DESIGN_SYSTEM_APP.md SPK-DS-09 */
  const spark = { ...SPARK, protected: false };
  const memberships = [{ network: 'backoffice', interface: 'spn0', ipv4_address: '10.78.0.16',
                         applied_at: 't', cell_configured: true, cell_note: null }];
  const admin = { ...ADMIN_VIDE, confirming: { kind: 'reseau', id: 'backoffice' } };
  const rendu = renderSparkDetail({ status: 'ready', spark, memberships, reseaux: [], admin });
  assert.match(rendu, /Détacher « crm-production » de « backoffice » \?/);
  assert.match(rendu, /L’interface <span class="technique">spn0<\/span>\s+disparaît de la cellule/);
  assert.ok(rendu.includes('data-confirme-detachement="backoffice"'));
  assert.ok(rendu.includes('data-annule="reseau"'));
  // Détacher interrompt, il ne détruit pas : le bouton n'est pas destructif (SPK-DS-09).
  assert.ok(!/data-confirme-detachement="backoffice"[^>]*bouton--destructif/.test(rendu));
  assert.ok(!/bouton--destructif" data-confirme-detachement/.test(rendu));
});

// --- SPK-111 · les liens privés dans la section Réseau ------------------------

test('SPK-111 · la section Réseau liste ce que le Spark expose et ce qu’il peut joindre, avec l’adresse', () => {
  /** @verifies docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.4 · DESIGN_SYSTEM.md §6.19, §14.5 */
  const spark = { ...SPARK, protected: false };
  const exposed = [{ public_port: 5432, protocol: 'tcp', target_port: 5432, scope: 'backoffice',
                     address: '10.78.1.1:5432', note: 'Postgres du CRM' }];
  const consumable = [{ spark_name: 'postgres-dedie', public_port: 5432, protocol: 'tcp',
                        scope: 'backoffice', address: '10.78.1.1:5432', note: '' }];
  const rendu = renderSparkDetail({ status: 'ready', spark, memberships: [], reseaux: [], exposed, consumable });
  assert.match(rendu, /id="titre-liens-prives">Liens privés/);
  assert.match(rendu, /Ce Spark expose, à ses membres seulement :/);
  assert.match(rendu, /5432\/tcp<\/span> dans « backoffice » → port 5432 du Spark, joignable en <span class="technique">10\.78\.1\.1:5432/);
  assert.match(rendu, /Postgres du CRM/);
  assert.match(rendu, /Ce Spark peut joindre :/);
  assert.match(rendu, /href="#\/sparks\/postgres-dedie">postgres-dedie<\/a> · <span class="technique">5432\/tcp<\/span> — en <span class="technique">10\.78\.1\.1:5432<\/span>, par « backoffice »/);
  assert.ok(!/Aucun lien privé/.test(rendu));
  const rien = renderSparkDetail({ status: 'ready', spark, memberships: [], reseaux: [] });
  assert.match(rien, /Aucun lien privé : ce Spark n’expose rien dans un réseau/);
});


// --- SPK-142 · SPK-DS-37 : la réservation et le plafond réseau, séparés ---------

const SPARK_RESEAU = { ...SPARK_LIBRE, network_reservation_bps: 10_000_000,
                       network_burst_bps: 80_000_000 };

test('la modale porte DEUX champs réseau : la réservation, puis le plafond', () => {
  const html = renderQuotas(SPARK_RESEAU, {
    ...QUOTAS_REMPLIS, values: { ...QUOTAS_REMPLIS.values, network_mbps: '10', burst_mbps: '80' },
  }, CAPACITE);
  const reservation = html.indexOf('Réservation réseau');
  const plafond = html.indexOf('Plafond réseau');
  assert.ok(reservation >= 0 && plafond > reservation, 'la réservation, puis le plafond');
  assert.match(html, /id="quota-network"[^>]*name="network"[^>]*value="10"|name="network"[^>]*value="10"/);
  assert.match(html, /id="quota-burst"/);
  assert.match(html, /name="burst"[^>]*value="80"|value="80"[^>]*name="burst"/);
  assert.match(html, /posée nulle part/);
  assert.match(html, /Posé sur la carte du Spark/);
});

test('la fiche montre la réservation ET le plafond réseau', () => {
  const html = renderSparkDetail({ status: 'ready', spark: SPARK_RESEAU });
  const section = html.slice(html.indexOf('titre-ressources'), html.indexOf('data-ouvre="quotas"'));
  assert.match(section, /Réservation réseau/);
  assert.match(section, /Plafond réseau/);
  assert.match(section, /10 Mbit\/s/);
  assert.match(section, /80 Mbit\/s/);
});


// --- SPK-144 · §49.2 bis : des valeurs exactes, et seulement ce qui change -----

const MIO = 1024 ** 2;
const SPARK_512 = { name: 'petit', cpu_mode: 'shared', cpu_reservation: 0.5,
                    cpu_max: null, cpu_cores: null,
                    memory_reservation_bytes: 512 * MIO, storage_bytes: 2 * GIO,
                    network_reservation_bps: 10_000_000, network_burst_bps: 10_000_000 };

test('la fenêtre pré-remplit la mémoire EXACTE, pas arrondie au gibioctet', () => {
  assert.equal(valeursDesQuotas(SPARK_512).memory_gib, '0.5');
  assert.equal(valeursDesQuotas({ ...SPARK_512, memory_reservation_bytes: 1280 * MIO })
    .memory_gib, '1.25');
  assert.equal(valeursDesQuotas(SPARK_512).network_mbps, '10');
});

test('LE cas constaté : ne changer que le réseau n’envoie ni la mémoire, ni rien d’autre', () => {
  const origine = valeursDesQuotas(SPARK_512);
  const corps = corpsDesQuotas(origine, { ...origine, burst_mbps: '200' });
  assert.deepEqual(corps, { network_burst_bps: 200_000_000 });
});

test('rien de changé : un corps VIDE, que la Forge refuse en le disant', () => {
  const origine = valeursDesQuotas(SPARK_512);
  assert.deepEqual(corpsDesQuotas(origine, { ...origine }), {});
});

test('un réglage CPU changé envoie le mode et ses seuls réglages', () => {
  const origine = valeursDesQuotas(SPARK_512);
  assert.deepEqual(corpsDesQuotas(origine, { ...origine, cpu_reservation: '0.75' }), {
    cpu_mode: 'shared', cpu_reservation: 0.75, cpu_max: null, cpu_cores: null });
  assert.deepEqual(corpsDesQuotas(origine, { ...origine, cpu_mode: 'capped', cpu_max: '1' }), {
    cpu_mode: 'capped', cpu_max: 1, cpu_reservation: null, cpu_cores: null });
});

test('une mémoire hors grille, non touchée, n’est jamais réécrite', () => {
  const bizarre = { ...SPARK_512, memory_reservation_bytes: 1_181_116_006 };
  const origine = valeursDesQuotas(bizarre);
  assert.equal(corpsDesQuotas(origine, { ...origine, network_mbps: '20' }).memory_reservation_bytes,
               undefined);
});

// --- SPK-164 C · la confirmation de suppression lit la sauvegarde externe (docs/DAT.md §67.8) -------------------------------------
// @verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (la confirmation de suppression liste chaque instantané avec sa marque et offre
//           « Prendre un dernier instantané et le sauvegarder » ; détruire quand même reste possible) · docs/DESIGN_SYSTEM.md §6.23

import { SAUVEGARDE_INSTANTANES_VIDE } from './instantane-sauvegarde.js';

const SAUVEGARDE_PRETE = (marques) => ({
  ...SAUVEGARDE_INSTANTANES_VIDE, statut: 'ready', spark: SPARK.name,
  coverage: {
    status: marques.every((m) => m === 'sauvegarde') ? 'a_jour' : 'en_retard', late_snapshots: 0, last_generation: 'g1', last_committed_at: '2026-11-28T10:00:00Z',
    destination: { state: 'saine', visible: true }, current: null,
    snapshots: marques.map((mark, i) => ({ name: `snap-${i}`, mark, saved: mark === 'sauvegarde', detail: {} })),
  },
});

test('la confirmation de suppression dit ce qui se perd : chaque instantané avec sa marque, et le geste séparé', () => {
  const html = renderCommands(SPARK, { confirming: 'delete', sauvegarde: SAUVEGARDE_PRETE(['sauvegarde', 'non_sauvegarde']) });
  assert.match(html, /data-sauvegarde-avant-suppression/);
  assert.match(html, /1 instantané n’est pas sauvegardé hors de la Forge/);
  assert.match(html, /data-sauvegarde-dernier/);
  // Le geste destructif reste celui du §6.23 : la frappe du nom, un bouton désactivé tant qu'elle ne correspond pas.
  assert.match(html, /data-confirme="delete"[^>]*disabled/);
  assert.match(html, /data-frappe="delete"/);
});

test('détruire quand même reste possible : le geste destructif n\'attend ni la sauvegarde ni sa lecture', () => {
  for (const sauvegarde of [SAUVEGARDE_INSTANTANES_VIDE, { ...SAUVEGARDE_INSTANTANES_VIDE, statut: 'error', erreur: 'x' },
                            SAUVEGARDE_PRETE(['non_sauvegarde'])]) {
    const html = renderCommands(SPARK, { confirming: 'delete', frappe: SPARK.name, sauvegarde });
    assert.match(html, /data-confirme="delete"/);
    assert.doesNotMatch(html, /data-confirme="delete"[^>]*disabled/, 'le nom est frappé : le bouton est engageable, quoi qu\'en dise la sauvegarde');
  }
});

test('sans confirmation en cours, la sauvegarde externe n\'est pas rendue dans la barre de commandes', () => {
  assert.doesNotMatch(renderCommands(SPARK, { sauvegarde: SAUVEGARDE_PRETE(['non_sauvegarde']) }), /data-sauvegarde-avant-suppression/);
});

test('sans destination finalisée, la confirmation de suppression est celle d\'avant : rien de la sauvegarde externe', () => {
  const sauvegarde = SAUVEGARDE_PRETE(['non_sauvegarde']);
  sauvegarde.coverage.destination = { state: 'a_finaliser', visible: false };
  const html = renderCommands(SPARK, { confirming: 'delete', sauvegarde });
  assert.doesNotMatch(html, /data-sauvegarde-avant-suppression|Sauvegarde externe/);
});

test('la frappe du nom survit à une repeinture : la fiche la reçoit et la rend (la lecture de la sauvegarde arrive pendant qu\'on tape)', () => {
  const html = renderSparkDetail({ status: 'ready', spark: SPARK, confirming: 'delete', frappe: SPARK.name,
                                   sauvegardeSpark: SAUVEGARDE_PRETE(['sauvegarde']) });
  assert.match(html, new RegExp(`data-frappe="delete" value="${SPARK.name}"`));
  assert.match(html, /Le nom correspond\./);
  assert.doesNotMatch(html, /data-confirme="delete"[^>]*disabled/);
});

test('la lecture d\'un AUTRE Spark n\'est jamais montrée dans la confirmation de celui-ci', () => {
  const html = renderSparkDetail({ status: 'ready', spark: SPARK, confirming: 'delete',
                                   sauvegardeSpark: { ...SAUVEGARDE_PRETE(['non_sauvegarde']), spark: 'un-autre-spark' } });
  assert.doesNotMatch(html, /data-sauvegarde-avant-suppression|snap-0/);
});
