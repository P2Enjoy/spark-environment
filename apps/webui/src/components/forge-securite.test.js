/**
 * @verifies docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (les sept états : chargement,
 *           erreur, jamais analysée, en cours, propre, détection, échec ; les
 *           détections d'abord ; reconnus et informations repliés ; le périmètre ;
 *           l'historique ; les deux gestes, indisponibles pendant une analyse, et
 *           leur issue) · docs/DESIGN_SYSTEM.md §1.5, §6.13, §9.9, §14.5, §14.7 ·
 *           docs/DESIGN_SYSTEM_APP.md SPK-DS-61
 *
 * Les relevés sont ceux que rend `GET /v1/forge/analyses`, et le rapport celui que
 * l'analyseur a écrit sur la machine du banc le 2026-12-01 (`spk198-analyse`).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SECURITE_VIDE, STATUTS, renderSecurite } from './forge-securite.js';

const MINUTEURS = [
  { nom: 'spark-analyse-rapide.timer', type: 'rapide', actif: true, installe: true,
    prochaine: '2026-12-02T03:30:45+00:00', derniere: null },
  { nom: 'spark-analyse-complete.timer', type: 'complete', actif: true, installe: true,
    prochaine: '2026-12-06T02:02:28+00:00', derniere: null },
];
const SIGNATURES = { installe: true, moteur: '1.5.4', signatures: 28198,
  signatures_date: '2026-12-01T06:26:42+00:00', mise_a_jour: '2026-12-01T16:28:24+00:00',
  age_jours: 0.5, perimees: false, seuil_jours: 3 };
const RESUME = { id: '20261201T163128Z-complete', type: 'complete', declenchement: 'console',
  debut: '2026-12-01T16:31:28+00:00', fin: '2026-12-01T16:52:22+00:00', statut: 'detection',
  nombres: { detections: 1, reconnus: 8, informations: 0 }, erreurs: [] };
const RAPPORT = { ...RESUME, version: 1,
  outils: { clamav: { moteur: '1.5.4', signatures: 28198 } },
  perimetre: { forge: true, sparks_analyses: ['temoin'], sparks_non_analyses: [{ nom: 'helo', motif: 'arrêté, non analysé' }] },
  detections: [{ id: 'd1', outil: 'clamav', cible: 'spark:temoin', chemin: '/root/spk198-eicar.com',
    motif: 'signature reconnue', signature: 'Eicar-Test-Signature', quarantaine: null }],
  reconnus: [{ outil: 'chkrootkit', cible: 'forge', chemin: '/usr/bin/date', ligne: "Checking `date'... INFECTED",
    preuve: '/usr/bin/date -> /usr/lib/cargo/bin/coreutils/date appartient à rust-coreutils, conforme à dpkg --verify' }],
  informations: [],
  sautees: [{ type: 'rapide', declenchement: 'console', a: '2026-12-01T16:59:38+00:00' }] };

const pret = (donnees, plus = {}) => renderSecurite({ ...SECURITE_VIDE, status: 'pret', luA: '2026-12-01T17:00:00Z',
  donnees: { en_cours: null, dernier: RESUME, rapports: [RESUME], signatures: SIGNATURES, minuteurs: MINUTEURS, ...donnees },
  rapport: RAPPORT, rapportId: RESUME.id, ...plus });

test('chargement et erreur : chacun se dit, rien de l’ancien relevé ne reste', () => {
  const charge = renderSecurite(SECURITE_VIDE);
  assert.match(charge, /aria-busy="true"/);
  assert.match(charge, /Lecture des analyses de sécurité/);
  const erreur = renderSecurite({ ...SECURITE_VIDE, status: 'erreur', error: 'Tunnel rompu' });
  assert.match(erreur, /role="alert"/);
  assert.match(erreur, /Tunnel rompu/);
  assert.doesNotMatch(erreur, /data-action="analyser"/);
});

test('jamais analysée : l’absence est nommée, et les deux gestes sont offerts', () => {
  const html = pret({ dernier: null, rapports: [] }, { rapport: null, rapportId: null });
  assert.match(html, /jamais analysée/);
  assert.match(html, /aucun rapport sur cette Forge/);
  assert.match(html, /data-type="rapide"[^>]*>Analyse rapide/);
  assert.match(html, /data-type="complete"[^>]*>Analyse complète/);
  assert.doesNotMatch(html, /Historique/, 'pas de table vide (§14.4)');
});

test('détection : les détections d’abord, cible et chemin relatifs à la cellule, rien touché', () => {
  const html = pret({});
  assert.match(html, /badge--danger[^]*détection/);
  assert.ok(html.indexOf('Détections') < html.indexOf('Constats reconnus'), 'détections d’abord');
  assert.match(html, /<td class="technique">temoin<\/td>/);
  assert.match(html, /\/root\/spk198-eicar\.com/);
  assert.match(html, /Eicar-Test-Signature/);
  assert.match(html, /Aucun fichier n’a été touché/);
});

test('les reconnus et les informations sont repliés, chaque reconnu avec sa preuve', () => {
  const html = pret({});
  assert.match(html, /<details><summary>8 faux positifs connus, reconnus sur preuve<\/summary>\s*<ul class="constats">/);
  assert.match(html, /Preuve : \/usr\/bin\/date -&gt; .*rust-coreutils/);
  assert.match(html, /Aucune information dans ce rapport/);
});

test('le périmètre nomme les Sparks lus, ceux qui ne l’ont pas été, et les analyses sautées', () => {
  const html = pret({});
  assert.match(html, /href="#\/sparks\/temoin">temoin/);
  assert.match(html, /helo<\/span>\s*<span class="note">\(arrêté, non analysé\)/);
  assert.match(html, /1 analyse demandée pendant celle-ci a été sautée/);
  const rapide = pret({}, { rapport: { ...RAPPORT, type: 'rapide', perimetre: { forge: true, sparks_analyses: null } } });
  assert.match(rapide, /ne sont lus que par l’analyse complète/);
});

test('propre et échec : le mot ET la couleur ; un statut inconnu retombe au neutre', () => {
  assert.match(pret({ dernier: { ...RESUME, statut: 'propre' } }), /badge--success[^]*rien à signaler/);
  assert.match(pret({ dernier: { ...RESUME, statut: 'echec' } }), /badge--accent[^]*analyse en échec/);
  assert.match(pret({ dernier: { ...RESUME, statut: 'futur' } }), /badge--neutral[^]*statut inconnu/);
  assert.deepEqual(Object.keys(STATUTS), ['propre', 'detection', 'echec']);
  const echec = pret({}, { rapport: { ...RAPPORT, erreurs: ['ClamAV n\'a pas terminé son analyse'] } });
  assert.match(echec, /Ce que l’analyse n’a pas\s+pu faire/);
});

test('une analyse en cours : dite, datée, et les gestes PRÉSENTS mais désactivés avec leur raison', () => {
  const html = pret({ en_cours: { type: 'complete', declenchement: 'minuteur', debut: '2026-12-06T02:05:00+00:00',
    phase: 'clamav', etat: 'en_cours' } });
  assert.match(html, /Analyse complète\s+en cours depuis le <span class="technique">2026-12-06 02:05 UTC/);
  assert.match(html, /étape : <span class="technique">clamav/);
  assert.equal((html.match(/data-action="analyser"[^>]*disabled/g) ?? []).length, 2);
  assert.match(html, /aria-describedby="securite-indisponible"/);
  assert.match(html, /id="securite-indisponible">Une analyse tourne : attendez son rapport/);
});

test('une analyse interrompue est dite, et ne retient pas les gestes', () => {
  const html = pret({ en_cours: { type: 'complete', debut: '2026-12-06T02:05:00+00:00', etat: 'interrompue' } });
  assert.match(html, /a été interrompue/);
  assert.doesNotMatch(html, /data-action="analyser"[^>]*disabled/);
});

test('des signatures périmées et un minuteur inactif se disent en accent', () => {
  const html = pret({ signatures: { ...SIGNATURES, age_jours: 4.2, perimees: true },
    minuteurs: [{ ...MINUTEURS[0], actif: false }, { ...MINUTEURS[1], installe: false }] });
  assert.match(html, /badge--accent[^]*périmées/);
  assert.match(html, /il y a 4,2 jours/);
  assert.match(pret({ signatures: { ...SIGNATURES, age_jours: 0.02 } }), /il y a moins d’une heure/);
  assert.match(pret({ signatures: { ...SIGNATURES, age_jours: 0.5 } }), /il y a 12 h/);
  assert.match(html, /minuteur inactif/);
  assert.match(html, /minuteur absent/);
  assert.match(pret({ signatures: { installe: false } }), /ClamAV n’est pas installé/);
});

test('l’issue d’un geste : lancée en succès, refusée en alerte avec la sortie de la Forge', () => {
  assert.match(pret({}, { lancee: 'rapide' }), /class="succes" role="status"[^>]*>Analyse rapide\s+lancée/);
  const refus = pret({}, { refus: { message: 'systemd a refusé de lancer l’analyse', sortie: 'Unit not found.' } });
  assert.match(refus, /class="refus" role="alert"/);
  assert.match(refus, /refus__sortie">Unit not found\./);
  const envoi = pret({}, { envoi: 'complete' });
  assert.match(envoi, /data-type="complete" disabled>Lancement…/);
});

test('l’historique : chaque rapport s’ouvre, l’ouvert le dit, et le bouton nomme le rapport', () => {
  const ancien = { ...RESUME, id: '20261130T033000Z-rapide', type: 'rapide', declenchement: 'minuteur',
    statut: 'propre', fin: '2026-11-30T03:31:00+00:00', nombres: { detections: 0 } };
  const html = pret({ rapports: [RESUME, ancien] });
  assert.match(html, /aria-current="true"[^]*<span class="note">ouvert<\/span>/);
  assert.match(html, /data-rapport="20261130T033000Z-rapide" aria-label="Ouvrir le rapport rapide du 2026-11-30 03:31 UTC"/);
  assert.match(html, /<td>minuteur<\/td>/);
  assert.match(html, /Les 2 derniers rapports gardés/);
  assert.match(pret({}), /Le seul rapport gardé par la Forge/, 'jamais « Les 1 derniers rapports »');
  assert.match(html, /class="technique cellule-date"/);
});

test('un rapport en lecture ou illisible se dit, sans faire disparaître l’état des analyses', () => {
  assert.match(pret({}, { rapport: null }), /Lecture du rapport…/);
  const illisible = pret({}, { rapport: null, rapportErreur: 'rapport introuvable' });
  assert.match(illisible, /Le rapport n’a pas pu être lu/);
  assert.match(illisible, /Dernière analyse/);
});

// --- SPK-200 · §79.8 : la quarantaine ------------------------------------------------------------------

test('SPK-200 : une détection de ClamAV porte « Mettre en quarantaine », les autres rien à faire', () => {
  const rapport = { ...RAPPORT, detections: [...RAPPORT.detections,
    { id: 'd2', outil: 'chkrootkit', cible: 'forge', chemin: '/proc/9/stack', motif: 'processus disparu', quarantaine: null }] };
  const html = pret({}, { rapport });
  assert.match(html, /data-action="demander-quarantaine"\s+data-detection="d1"[^>]*aria-label="Mettre en quarantaine \/root\/spk198-eicar\.com"/);
  assert.equal((html.match(/data-action="demander-quarantaine"/g) ?? []).length, 1, 'chkrootkit : sans objet');
  assert.match(html, /sans objet/);
});

test('SPK-200 : la confirmation, dans le flux et sensible, nomme le fichier, sa cible, sa signature et la restauration', () => {
  const html = pret({}, { confirmerQuarantaine: 'd1' });
  assert.match(html, /class="confirmation confirmation--sensible"/);
  assert.match(html, /Mettre en quarantaine <span class="technique">\/root\/spk198-eicar\.com<\/span> \?/);
  assert.match(html, /le Spark temoin, signature <span class="technique">Eicar-Test-Signature/);
  assert.match(html, /se <strong>restaure<\/strong> à l’identique/);
  assert.doesNotMatch(html, /bouton--destructif/, 'rien n’est détruit (SPK-DS-09)');
});

test('SPK-200 : en quarantaine, la détection le dit, et la section liste le fichier avec « Restaurer »', () => {
  const rapport = { ...RAPPORT, detections: [{ ...RAPPORT.detections[0], quarantaine: { id: 'q1', date: 'x' } }] };
  const fiche = { id: `${RESUME.id}-d1`, cible: 'spark:temoin', chemin: '/root/spk198-eicar.com',
                  signature: 'Eicar-Test-Signature', date: '2026-12-01T19:00:00+00:00' };
  const html = pret({ quarantaine: [fiche] }, { rapport });
  assert.match(html, /badge--neutral[^]*en quarantaine/);
  assert.doesNotMatch(html, /data-action="demander-quarantaine"/);
  assert.match(html, /Un fichier n’est touché que mis en quarantaine, par un geste/);
  assert.match(html, /<h2 id="titre-quarantaine"[^>]*>Quarantaine<\/h2>/);
  assert.match(html, /1 fichier mis de côté, illisible, jamais supprimé/);
  assert.match(html, /aria-label="Restaurer \/root\/spk198-eicar\.com">Restaurer/);
  const confirmer = pret({ quarantaine: [fiche] }, { rapport, confirmerRestauration: fiche.id });
  assert.match(confirmer, /Restaurer <span class="technique">\/root\/spk198-eicar\.com<\/span> \?/);
  assert.match(confirmer, /rien n’est écrasé/);
  assert.doesNotMatch(pret({}), /titre-quarantaine/, 'rien en quarantaine : pas de section (§14.4)');
});

test('SPK-200 : l’issue d’un geste se dit en succès ou en refus, et prend le focus', () => {
  assert.match(pret({}, { issueQuarantaine: { ok: true, message: 'Mis en quarantaine.' } }),
               /class="succes" role="status" tabindex="-1" id="issue-quarantaine">Mis en quarantaine\./);
  assert.match(pret({}, { issueQuarantaine: { ok: false, message: 'Le fichier a changé.' } }),
               /class="refus" role="alert" tabindex="-1" id="issue-quarantaine">Le fichier a changé\./);
  assert.match(pret({}, { confirmerQuarantaine: 'd1', gesteQuarantaine: true }), /Déplacement…/);
});
