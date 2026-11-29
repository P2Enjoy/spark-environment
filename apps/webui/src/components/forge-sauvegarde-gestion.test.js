/**
 * @verifies docs/BACKLOG.md#SPK-165 · docs/DAT.md §67.10 (Sparks sauvegardés : par Forge puis par Spark, présent ou absent ici, dernière génération, couverture,
 *           anciennes générations conservées et ce qu'elles portent seules, octets retenus ; le bandeau ; la purge dans le flux : ce qui disparaît, la frappe du
 *           nom, le mot de passe ; Travaux : ce qui court, attend, les issues récentes ; chargement, vide et erreur par section, la dernière lecture gardée) ·
 *           docs/DESIGN_SYSTEM.md §1.5, §6.13, §6.23 · docs/DESIGN_SYSTEM_APP.md SPK-DS-58
 *
 * Le composant ne calcule aucune règle : ces preuves lui donnent ce que le service rend, et regardent ce qui s'affiche.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LECTURE_VIDE, GESTION_VIDE, renderSparksSauvegardes, renderTravaux, instantanesPerdus,
} from './forge-sauvegarde-gestion.js';
import { renderSauvegarde, SAUVEGARDE_VIDE, saisiePlafond, renderModaleSauvegarde } from './forge-sauvegarde.js';

const MIO = 1024 * 1024;

const generation = (id, extra = {}) => ({
  id, complete: true, export_size: 5 * MIO, committed_at: '2026-11-28T10:05:00Z', kept: false,
  snapshots: null, carries_alone: null, retained_bytes: null, deep: null, ...extra,
});
const crm = (extra = {}) => ({
  name: 'crm', spark_id: 'S1', present: true, last: 'g2', bytes: 10 * MIO, retained_bytes: null,
  coverage: { status: 'a_jour', late_snapshots: 0 },
  generations: [generation('g1', { kept: true, snapshots: ['a', 'b'], carries_alone: ['b'], retained_bytes: 4096 }),
                generation('g2', { snapshots: ['a'] })],
  ...extra,
});
const inventaire = (sparks = [crm()], extra = {}) => ({
  statut: 'ready', erreur: null, donnees: {
    read_at: '2026-11-28T11:00:00Z', missing_here: 0, totals: { forges: 1, sparks: sparks.length, generations: 2, bytes: 10 * MIO },
    forges: [{ uid: 'uid-ici', hostname: 'forge-a', created_at: '2026-01-01T00:00:00Z', own: true, sparks }],
  }, ...extra,
});

// --- l'inventaire : états ------------------------------------------------------------------------------------------------------------

test('chargement, erreur sans lecture gardée, jamais lu, désactivée : chacun se dit, seul', () => {
  assert.match(renderSparksSauvegardes(LECTURE_VIDE), /Lecture du S3 en cours/);
  assert.match(renderSparksSauvegardes({ statut: 'loading', donnees: null, erreur: null }), /aria-busy="true"/);
  const erreur = renderSparksSauvegardes({ statut: 'error', donnees: null, erreur: 'Le S3 ne répond pas' });
  assert.match(erreur, /role="alert">Le S3 ne répond pas/);
  assert.match(erreur, /Aucune lecture réussie n’est gardée/);
  assert.match(erreur, /data-gestion-inventaire/);
  assert.match(renderSparksSauvegardes({ statut: 'ready', donnees: { read_at: null, forges: [], missing_here: 0, totals: {} } }), /n’a pas encore été lu/);
  assert.match(renderSparksSauvegardes({ statut: 'idle', donnees: { read_at: null, forges: [] } }, GESTION_VIDE, { actif: false }), /désactivée/);
});

test('une erreur de relecture GARDE la dernière lecture datée et la montre', () => {
  const html = renderSparksSauvegardes(inventaire([crm()], { statut: 'error', erreur: 'L’inventaire n’a pas pu être lu : le S3 est muet' }));
  assert.match(html, /role="alert"[^>]*>[\s\S]*le S3 est muet/);
  assert.match(html, /La dernière lecture réussie est montrée ci-dessous, avec sa date/);
  assert.match(html, /Lu sur le S3 le <time[^>]*>2026-11-28 11:00 UTC/);
  assert.match(html, /data-sauvegarde-spark="S1"/, 'et les Sparks de cette lecture sont là');
});

test('vide : aucune sauvegarde sur la destination, dit — pas un tableau sans ligne', () => {
  const html = renderSparksSauvegardes(inventaire([]));
  assert.match(html, /Aucun Spark sauvegardé par cette Forge/);
  const vide = renderSparksSauvegardes({ statut: 'ready', erreur: null, donnees: { read_at: '2026-11-28T11:00:00Z', missing_here: 0, forges: [], totals: { generations: 0, bytes: 0 } } });
  assert.match(vide, /Aucune sauvegarde sur la destination/);
});

// --- ce qu'on lit d'un Spark -----------------------------------------------------------------------------------------------------------

test('par Forge puis par Spark : présent ou absent, couverture en texte, dernière sauvegarde, octets retenus, générations', () => {
  const html = renderSparksSauvegardes(inventaire([crm({ retained_bytes: 4096 })]));
  assert.match(html, /<h2 id="titre-sauvegarde-sparks">Sparks sauvegardés<\/h2>/);
  assert.match(html, /<h3>Cette Forge : forge-a <span[^>]*>uid-ici<\/span><\/h3>/);
  assert.match(html, /<strong class="technique">crm<\/strong> <span class="badge badge--neutral">[\s\S]*?Présent ici/);
  assert.match(html, /badge--success[^>]*>[\s\S]*À jour/);
  assert.match(html, /Dernière sauvegarde<\/dt><dd><time[^>]*>2026-11-28 10:05 UTC<\/time> · 5(\.0|,0)? ?Mio/);
  assert.match(html, /2 complètes/);
  assert.match(html, /Octets retenus<\/dt><dd>4(\.0|,0)? ?Kio par des instantanés qui n’existent plus ici/);
});

test('un Spark détruit est « absent d\'ici » en accent, et n\'a pas de couverture', () => {
  const html = renderSparksSauvegardes(inventaire([crm({ present: false, coverage: null })]));
  assert.match(html, /badge--accent[^>]*>[\s\S]*Absent d’ici/);
  assert.doesNotMatch(html, /À jour|En retard|Jamais sauvegardé/);
  assert.doesNotMatch(html, /data-gestion-verifier|data-gestion-profonde/, 'un Spark détruit ne se vérifie pas par son nom : il n\'a plus de fiche');
  assert.match(html, /data-gestion-purger="S1"/, 'mais ses sauvegardes se purgent');
});

test('en retard dit de combien, en texte ; jamais sauvegardé aussi — la couleur ne porte pas seule', () => {
  assert.match(renderSparksSauvegardes(inventaire([crm({ coverage: { status: 'en_retard', late_snapshots: 2 } })])), /En retard : 2 instantanés/);
  assert.match(renderSparksSauvegardes(inventaire([crm({ coverage: { status: 'jamais', late_snapshots: 1 } })])), /Jamais sauvegardé/);
});

test('les générations : la dernière, l\'ancienne conservée avec ce qu\'elle porte seule et ce qu\'elle retient, l\'incomplète sans manifeste', () => {
  const orphelin = generation('g0', { complete: false, incomplete_cause: 'manifeste', committed_at: null, export_size: 999 });
  const html = renderSparksSauvegardes(inventaire([crm({ generations: [orphelin, ...crm().generations] })]));
  assert.match(html, /Ancienne, conservée/);
  assert.match(html, /Porte seule : <span class="technique">b<\/span> — retient 4(\.0|,0)? ?Kio/);
  assert.match(html, /Dernière<\/span>/);
  assert.match(html, /Incomplète : sans manifeste/);
  assert.match(html, /sans date : le manifeste manque/);
  assert.match(html, /1 incomplète \(manifeste ou export manquant\)/);
});

test('une génération dont l\'export a disparu dit sa cause propre, et le registre qui la tient pour valide est contredit EN TEXTE', () => {
  const sansExport = generation('g2', { complete: false, incomplete_cause: 'export', export_size: null });
  const html = renderSparksSauvegardes(inventaire([crm({ last: null, bytes: 0, generations: [sansExport] })]));
  assert.match(html, /Incomplète : export disparu du S3/);
  assert.match(html, /sans export/);
  assert.match(html, /Le registre de la Forge tient une sauvegarde pour valide, mais le S3 n’en porte aucune complète/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(renderSparksSauvegardes(inventaire()), /tient une sauvegarde pour valide, mais le S3/, 'rien à dire quand le S3 et le registre s\'accordent');
});

test('le résultat d\'une vérification en profondeur se lit sur la génération, conforme ou en écart, daté', () => {
  const sain = renderSparksSauvegardes(inventaire([crm({ generations: [generation('g2', { deep: { at: '2026-11-28T12:00:00Z', ok: true, cause: null } })] })]));
  assert.match(sain, /Vérifiée en profondeur : conforme/);
  assert.match(sain, /Vérifiée en profondeur le <time[^>]*>2026-11-28 12:00 UTC/);
  const ecart = renderSparksSauvegardes(inventaire([crm({ generations: [generation('g2', { deep: { at: '2026-11-28T12:00:00Z', ok: false, cause: 'dechiffrement' } })] })]));
  assert.match(ecart, /badge--danger[^>]*>[\s\S]*Vérifiée en profondeur : écart \(dechiffrement\)/);
});

test('une autre Forge se lit : jamais de geste, et la phrase qui dit pourquoi', () => {
  const autre = { uid: 'uid-autre', hostname: 'la-voisine', own: false, sparks: [crm({ name: 'api', spark_id: 'S9', present: false, coverage: null })] };
  const html = renderSparksSauvegardes({ statut: 'ready', erreur: null, donnees: { read_at: '2026-11-28T11:00:00Z', missing_here: 1, totals: { generations: 2, bytes: 10 * MIO }, forges: [autre] } });
  assert.match(html, /Une autre Forge : la-voisine/);
  assert.doesNotMatch(html, /data-gestion-purger|data-gestion-verifier|data-gestion-profonde/);
  assert.match(html, /une Forge ne purge que ses propres sauvegardes/);
});

test('le bandeau compte les Sparks sauvegardés qui ne sont pas sur cette Forge, avec l\'accord du nombre, et ne promet pas la récupération', () => {
  const un = renderSparksSauvegardes(inventaire([crm()], { donnees: { ...inventaire().donnees, missing_here: 1 } }));
  assert.match(un, /1 Spark sauvegardé n’est pas sur cette Forge\./);
  assert.match(un, /role="status"/);
  assert.doesNotMatch(un, /ne sait pas encore/, 'le geste existe : le bandeau ne promet plus rien, il offre');
  const trois = renderSparksSauvegardes(inventaire([crm()], { donnees: { ...inventaire().donnees, missing_here: 3 } }));
  assert.match(trois, /3 Sparks sauvegardés ne sont pas sur cette Forge\./);
  assert.doesNotMatch(renderSparksSauvegardes(inventaire()), /ne sont pas sur cette Forge|n’est pas sur cette Forge/);
});

// --- la récupération : les trois portes ------------------------------------------------------------------------------------------------

test('chaque Spark qui a une sauvegarde complète porte « Récupérer » — et « Récupérer une copie » s\'il est déjà là : le bouton dit ce qui se passe', () => {
  const absent = crm({ name: 'archive', spark_id: 'S2', present: false });
  const html = renderSparksSauvegardes(inventaire([crm(), absent]));
  assert.match(html, /<button[^>]*data-gestion-recuperer="S1"[^>]*data-forge="uid-ici"[^>]*>Récupérer une copie<\/button>/);
  assert.match(html, /<button[^>]*data-gestion-recuperer="S2"[^>]*data-forge="uid-ici"[^>]*>Récupérer<\/button>/);
  assert.match(html, /aria-label="Récupérer « archive » depuis sa dernière sauvegarde"/, 'le nom accessible nomme le Spark');
});

test('un Spark sans sauvegarde COMPLÈTE n\'offre rien à récupérer : jamais une commande morte (§1.4)', () => {
  const html = renderSparksSauvegardes(inventaire([crm({ last: null, generations: [generation('g1', { complete: false, incomplete_cause: 'manifeste' })] })]));
  assert.doesNotMatch(html, /data-gestion-recuperer/);
});

test('une AUTRE Forge offre aussi « Récupérer » : la clé se demande dans la modale — et la phrase qui dit pourquoi on ne purge pas reste', () => {
  const autre = { uid: 'uid-autre', hostname: 'la-voisine', own: false, sparks: [crm({ name: 'api', spark_id: 'S9', present: false, coverage: null })] };
  const html = renderSparksSauvegardes({ statut: 'ready', erreur: null, donnees: { read_at: '2026-11-28T11:00:00Z', missing_here: 1, totals: { generations: 2, bytes: 10 * MIO }, forges: [autre] } });
  assert.match(html, /data-gestion-recuperer="S9"[^>]*data-forge="uid-autre"/);
  assert.match(html, /une Forge ne purge que ses propres sauvegardes/);
});

test('le bandeau OFFRE de voir les Sparks absents (le focus ira au premier « Récupérer ») ; sans Spark absent à récupérer, pas de bouton', () => {
  const absent = crm({ name: 'archive', spark_id: 'S2', present: false });
  const avec = renderSparksSauvegardes(inventaire([crm(), absent], { donnees: { ...inventaire([crm(), absent]).donnees, missing_here: 1 } }));
  assert.match(avec, /<button[^>]*data-gestion-vers-absents[^>]*>Voir les Sparks absents<\/button>/);
  const sans = renderSparksSauvegardes(inventaire([crm()], { donnees: { ...inventaire().donnees, missing_here: 0 } }));
  assert.doesNotMatch(sans, /data-gestion-vers-absents/);
});

test('un geste occupé (une purge ou une vérification en cours) désactive « Récupérer » sans le faire disparaître', () => {
  const html = renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, purge: { spark_id: 'S1', nom: 'crm', generation: null, frappe: '', refus: null, occupee: true } });
  assert.match(html, /data-gestion-recuperer="S1"[^>]*disabled/);
});

test('les noms et les identifiants lus du S3 sont échappés', () => {
  const piege = '"><img src=x onerror=alert(1)>';
  const html = renderSparksSauvegardes(inventaire([crm({ name: piege, spark_id: piege })]));
  assert.doesNotMatch(html, /<img/);
});

// --- les gestes ------------------------------------------------------------------------------------------------------------------------

test('les gestes d\'un Spark d\'ici : Vérifier, Vérifier en profondeur, Purger — désactivés pendant un geste', () => {
  const html = renderSparksSauvegardes(inventaire());
  assert.match(html, /data-gestion-verifier="crm"[^>]*>Vérifier</);
  assert.match(html, /data-gestion-profonde="crm"[^>]*>Vérifier en profondeur</);
  assert.match(html, /data-gestion-purger="S1"[^>]*>Purger…</);
  const occupe = renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, verifs: { crm: { occupe: true } } });
  assert.match(occupe, /data-gestion-verifier="crm" disabled/);
  assert.match(occupe, /data-gestion-profonde="crm" disabled/);
});

test('chaque génération se purge seule : le bouton nomme la génération et le Spark', () => {
  const html = renderSparksSauvegardes(inventaire());
  assert.match(html, /data-gestion-purger="S1" data-generation="g1"[^>]*aria-label="Purger la génération g1 de crm">Purger</);
});

test('une vérification rendue se lit ligne par ligne, avec son verdict en texte', () => {
  const lines = [{ code: 'G1', titre: 'Manifeste', etat: 'ok', message: 'ok' }, { code: 'G4', titre: 'Export', etat: 'echec', cause: 'export_absent', message: 'Disparu.', remede: 'Relancer.' }];
  const html = renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, verifs: { crm: { simple: { ok: false, at: '2026-11-28T12:00:00Z', lines } } } });
  assert.match(html, /Écart constaté/);
  assert.match(html, /G4[\s\S]*Export[\s\S]*Échec[\s\S]*export_absent/);
  assert.match(html, /aria-live="polite"/);
  const demandee = renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, verifs: { crm: { profonde: 'Vérification en profondeur demandée : suivez-la dans Travaux.' } } });
  assert.match(demandee, /role="status">Vérification en profondeur demandée/);
});

// --- la purge, dans le flux ------------------------------------------------------------------------------------------------------------

const purge = (extra = {}) => ({ ...GESTION_VIDE, purge: { spark_id: 'S1', nom: 'crm', generation: null, frappe: '', refus: null, occupee: false, ...extra } });

test('la confirmation de purge nomme ce qui disparaît : les générations, et les instantanés qui ne seront plus sauvegardés nulle part', () => {
  const html = renderSparksSauvegardes(inventaire(), purge());
  assert.match(html, /role="group" aria-label="Confirmer la purge de crm"/);
  assert.match(html, /Purger TOUTES les sauvegardes de « crm » \?/);
  assert.match(html, /Détruit <strong>définitivement<\/strong> 2 générations sur le S3 — le manifeste, puis l’export\. Il n’y a pas de corbeille/);
  assert.match(html, /Ces instantanés ne seront plus sauvegardés <strong>nulle part<\/strong> : <span class="technique">a<\/span>, <span class="technique">b<\/span>/);
  assert.match(html, /Aucune autre sauvegarde n’est redemandée/);
  assert.match(html, /journalisée et notifiée/);
});

test('purger UNE génération ne perd que ce qu\'aucune autre ne porte', () => {
  const spark = crm();
  assert.deepEqual(instantanesPerdus(spark, 'g2'), [], 'g1 porte a et b : rien ne devient introuvable');
  assert.deepEqual(instantanesPerdus(spark, 'g1'), ['b'], 'g1 est SEULE à porter b');
  assert.deepEqual(instantanesPerdus(spark, null), ['a', 'b']);
  const html = renderSparksSauvegardes(inventaire(), purge({ generation: 'g2' }));
  assert.match(html, /la génération <span class="technique">g2<\/span> de « crm »/);
  assert.match(html, /1 génération sur le S3/);
  assert.match(html, /rien ne devient introuvable/);
});

test('la frappe du nom : le bouton destructif attend le nom EXACT — casse et espace en trop refusés — et dit pourquoi', () => {
  assert.match(renderSparksSauvegardes(inventaire(), purge()), /data-gestion-purge-confirme[^>]*disabled/);
  assert.match(renderSparksSauvegardes(inventaire(), purge()), /le nom n’est pas encore celui du Spark : la purge n’est pas engageable/i);
  for (const faux of ['CRM', 'crm ', ' crm', 'cr']) {
    assert.match(renderSparksSauvegardes(inventaire(), purge({ frappe: faux })), /data-gestion-purge-confirme[^>]*disabled/, faux);
  }
  const bon = renderSparksSauvegardes(inventaire(), purge({ frappe: 'crm' }));
  assert.doesNotMatch(bon, /data-gestion-purge-confirme[^>]*disabled/);
  assert.match(bon, /Le nom correspond\./);
  assert.match(bon, /data-frappe-purge value="crm"/, 'la frappe survit à une repeinture');
});

test('le mot de passe n\'est JAMAIS rendu dans la page, quoi que contienne l\'état', () => {
  const html = renderSparksSauvegardes(inventaire(), purge({ frappe: 'crm', password: 'secret-du-garde' }));
  assert.doesNotMatch(html, /secret-du-garde/);
  assert.match(html, /<input class="controle" id="purge-mot" type="password" autocomplete="off" data-mot-purge>/, 'un champ sans valeur');
});

test('un refus du serveur reste dans la confirmation, mot pour mot, en alerte ; un geste en cours désactive l\'engagement', () => {
  const refus = renderSparksSauvegardes(inventaire(), purge({ frappe: 'crm', refus: 'Mot de passe refusé : la sauvegarde externe n’est pas modifiée.' }));
  assert.match(refus, /role="alert"><p><strong>Mot de passe refusé : la sauvegarde externe n’est pas modifiée\./);
  assert.match(renderSparksSauvegardes(inventaire(), purge({ frappe: 'crm', occupee: true })), /data-gestion-purge-confirme[^>]*disabled/);
});

test('la confirmation n\'est rendue que sous le Spark visé', () => {
  const deux = inventaire([crm(), crm({ name: 'boutique', spark_id: 'S2' })]);
  const html = renderSparksSauvegardes(deux, purge());
  assert.equal((html.match(/role="group" aria-label="Confirmer la purge/g) ?? []).length, 1);
  assert.match(html.split('data-sauvegarde-spark="S2"')[1], /^(?!.*Confirmer la purge)/s);
});

test('l\'issue d\'un geste de section (une purge faite) se dit EN HAUT de la section : le bloc du Spark purgé n\'existe plus', () => {
  const ok = renderSparksSauvegardes(inventaire([]), { ...GESTION_VIDE, issue: { ton: 'success', texte: 'Purge faite : 1 génération de « alpine-demo » supprimée du S3.' } });
  assert.match(ok, /role="status">Purge faite : 1 génération de « alpine-demo » supprimée du S3\./);
  assert.doesNotMatch(ok, /alpine-demo<\/strong>/, 'et le bloc, lui, a disparu');
  assert.match(renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, issue: { ton: 'danger', texte: 'Refusé.' } }), /role="alert">Refusé\./);
  assert.doesNotMatch(renderSparksSauvegardes(inventaire()), /sauvegarde-issue/);
});

test('la liste des générations garde son état déplié', () => {
  assert.match(renderSparksSauvegardes(inventaire(), { ...GESTION_VIDE, ouverts: { S1: true } }), /data-gestion-details="S1" open/);
  assert.doesNotMatch(renderSparksSauvegardes(inventaire()), /data-gestion-details="S1" open/);
});

// --- les travaux -----------------------------------------------------------------------------------------------------------------------

const travaux = (extra = {}) => ({ statut: 'ready', erreur: null, donnees: { running: [], queued: [], recent: [], ...extra } });

test('travaux : chargement, erreur, vide — dits', () => {
  assert.match(renderTravaux(LECTURE_VIDE), /Lecture des travaux/);
  assert.match(renderTravaux({ statut: 'error', donnees: null, erreur: 'indisponible' }), /role="alert">indisponible/);
  assert.match(renderTravaux(travaux()), /Aucun travail en cours, en attente ou récent/);
});

test('ce qui court : l\'étape et les octets, annoncés poliment ; une vérification en profondeur dit des octets LUS', () => {
  const html = renderTravaux(travaux({ running: [
    { kind: 'generation', spark: 'crm', generation: 'g1', step: 'envoi', started_at: '2026-11-28T11:00:00Z', attempts: 1, progress: { bytes_sent: 12 * MIO } },
    { kind: 'verification_profonde', spark: 'boutique', generation: 'g2', step: null, started_at: null, attempts: 0, progress: { bytes_read: 3 * MIO } }] }));
  assert.match(html, /Sauvegarde de « crm »[\s\S]*En cours/);
  assert.match(html, /Étape : envoi vers le S3 — 12(\.0|,0)? ?Mio envoyés/);
  assert.match(html, /Vérification en profondeur de « boutique »/);
  assert.match(html, /3(\.0|,0)? ?Mio lus/);
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /%/, 'jamais un pourcentage');
});

test('ce qui attend : l\'heure, les essais, la dernière cause en clair ET typée, et « Réessayer maintenant » pour une sauvegarde', () => {
  const html = renderTravaux(travaux({ queued: [
    { kind: 'generation', spark: 'crm', generation: 'g1', not_before: '2026-11-28T11:05:00Z', attempts: 2, last_error: 'envoi' },
    { kind: 'verification_profonde', spark: 'crm', generation: 'g1', not_before: '2026-11-28T11:06:00Z', attempts: 0, last_error: null }] }));
  assert.match(html, /Prévu vers <time[^>]*>2026-11-28 11:05 UTC<\/time> — 2 tentatives déjà — dernière cause : l’envoi vers le S3 a échoué \(<span class="technique">envoi<\/span>\)/);
  assert.equal((html.match(/data-travail-reessayer="crm"/g) ?? []).length, 1, 'une vérification en profondeur ne se « réessaie » pas');
  assert.doesNotMatch(renderTravaux(travaux({ queued: [{ kind: 'generation', spark: 'crm', not_before: 'x', attempts: 0, last_error: null }] }), { actif: false }), /data-travail-reessayer/);
});

test('les issues récentes : une sauvegarde réussie, un échec avec sa cause et sa prochaine tentative, une vérification en écart — en texte', () => {
  const html = renderTravaux(travaux({ recent: [
    { kind: 'generation', spark: 'crm', state: 'validee', at: '2026-11-28T11:00:00Z', ok: true, bytes: 2 * MIO },
    { kind: 'generation', spark: 'boutique', state: 'echouee', at: '2026-11-28T10:55:00Z', ok: false, cause: 'export', message: 'Incus refuse l’export.', next_attempt_at: '2026-11-28T11:00:00Z' },
    { kind: 'verification_profonde', spark: 'crm', state: 'verifiee', at: '2026-11-28T10:50:00Z', ok: false, cause: 'dechiffrement', message: 'Un octet a été altéré.' }] }));
  assert.match(html, /Sauvegarde de « crm »[\s\S]*Réussie/);
  assert.match(html, /Sauvegarde de « boutique »[\s\S]*Échec[\s\S]*l’export du disque a échoué \(<span class="technique">export<\/span>\)\. Incus refuse l’export\. Prochaine tentative : <time/);
  assert.match(html, /Vérification en profondeur de « crm »[\s\S]*Échec[\s\S]*Écart : l’export ne se déchiffre pas/);
});

test('une erreur de relecture des travaux garde la dernière lecture', () => {
  const html = renderTravaux({ ...travaux({ recent: [{ kind: 'generation', spark: 'crm', state: 'validee', at: 'x', ok: true, bytes: 1 }] }), statut: 'error', erreur: 'Le service ne répond pas' });
  assert.match(html, /role="alert"[^>]*>[\s\S]*Le service ne répond pas/);
  assert.match(html, /La dernière lecture réussie est montrée/);
  assert.match(html, /Sauvegarde de « crm »/);
});

// --- la fenêtre : cinq sections, dans l'ordre, et les réglages ----------------------------------------------------------------------------------

const CIBLE = {
  state: 'saine', state_since: '2026-11-28T09:00:00Z', endpoint_url: 'http://127.0.0.1:19000', region: 'us-east-1', bucket: 'spark-dev', prefix: 'forge-e2e',
  addressing: 'path', access_key_id: 'spk1…', secret_set: true, guard_set: true, bandwidth_limit_mbit: 0, transport_clair: true,
  key: { id: '07ab672f7dce', confirmed: true, confirmed_at: '2026-11-28T09:00:00Z' }, report: { verdicts: [] },
};

test('la fenêtre porte CINQ sections titrées, dans l\'ordre de la spécification', () => {
  const html = renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'ready', cible: CIBLE },
    { sparks: renderSparksSauvegardes(inventaire()), travaux: renderTravaux(travaux()) });
  const titres = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(titres, ['État', 'Sparks sauvegardés', 'Travaux', 'Réglages', 'Clé de sauvegarde']);
});

test('sans insertion (les preuves d\'avant), la fenêtre garde ses trois sections et ne casse rien', () => {
  const html = renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'ready', cible: CIBLE });
  assert.deepEqual([...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1]), ['État', 'Réglages', 'Clé de sauvegarde']);
});

test('les réglages disent le plafond de débit — illimité, ou en Mbit/s — et offrent de le modifier', () => {
  assert.match(renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'ready', cible: CIBLE }), /Plafond de débit<\/dt><dd>Illimité/);
  const regle = renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'ready', cible: { ...CIBLE, bandwidth_limit_mbit: 40 } });
  assert.match(regle, /Plafond de débit<\/dt><dd><span class="technique">40 Mbit\/s<\/span>/);
  assert.match(regle, /data-sauvegarde-ouvre="plafond"[^>]*>Modifier le plafond de débit</);
});

test('la modale du plafond : un entier, le mot de passe, et elle dit ce que le réglage ne fait pas (notifier)', () => {
  const html = renderModaleSauvegarde({ type: 'plafond', saisie: null, refus: null, occupee: false }, { ...CIBLE, bandwidth_limit_mbit: 40 });
  assert.match(html, /Plafond de débit/);
  assert.match(html, /name="bandwidth_limit_mbit"[^>]*value="40"/);
  assert.match(html, /0 = illimité/);
  assert.match(html, /ne notifie personne/);
  assert.match(html, /name="password"/);
  const donnees = (v) => ({ get: () => v });
  assert.equal(saisiePlafond(donnees('40')), 40);
  assert.equal(saisiePlafond(donnees(' 0 ')), 0);
  for (const faux of ['', '-1', '1.5', 'abc', '4e2']) assert.equal(saisiePlafond(donnees(faux)), null, faux);
});

test('l\'issue d\'un geste sur les travaux se dit à côté d\'eux : un refus est une alerte, un succès un statut', () => {
  assert.match(renderTravaux(travaux(), { issue: { ton: 'danger', texte: 'Il n’y a rien à réessayer.' } }), /role="alert">Il n’y a rien à réessayer\./);
  assert.match(renderTravaux(travaux(), { issue: { ton: 'success', texte: 'Nouvelle tentative demandée.' } }), /role="status">Nouvelle tentative demandée\./);
});
