/**
 * @verifies docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (la proposition de sorties relue ligne par ligne,
 *           avec son étiquette, sa destination et le verdict du serveur ; une ligne refusée bloque
 *           « Ajouter »), §55.5 (ce qui n'est pas retenu reste en attente), §55.8 (ce que l'écran montre
 *           est ce que l'on applique) · docs/DESIGN_SYSTEM_APP.md SPK-DS-60
 *
 * Ce que ces preuves verrouillent : la sortie se montre telle que la grammaire l'écrit, son étiquette (le
 * POURQUOI) à côté ; une ligne refusée par le serveur se nomme et bloque l'acceptation ; ce qui part est
 * structuré, étiquette comprise ; ce qu'on écarte reste dans la cellule avec son étiquette.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROPOSITIONS_VIDE, comprendre, entreesAppliquees, lignesAConserver, renderPropositions, refusServeur,
} from './spark-suggestions.js';

const CORPS = [
  '# Relais SMTP du fournisseur.',
  'tcp 587',
  '',
  '# Base gérée, une seule adresse.',
  'tcp 5432 203.0.113.10',
  '',
  'tcp 80 10.77.0.20',
].join('\n');
const SUGGESTION = { kind: 'firewall', present: true, body: CORPS, sha256: 'abc', path: '/etc/spark/firewall.?' };
const ui = (extra = {}) => ({ ...PROPOSITIONS_VIDE, status: 'pret', items: [SUGGESTION], ouvert: 'firewall',
                              exclues: {}, verdicts: {}, ...extra });
const rendu = (u) => renderPropositions(u, ['firewall']);
const REFUS_LIGNE_7 = { firewall: { sha: 'abc', parLigne: { 2: { ok: true }, 5: { ok: true },
  7: { ok: false, message: '10.77.0.20/32 touche le réseau des Sparks.' } } } };

test('comprendre : trois sorties, avec leur ligne, leur étiquette et leur forme écrite', () => {
  const { entrees, refus } = comprendre(SUGGESTION);
  assert.deepEqual(entrees.map((e) => [e.ligne, e.nom, e.commentaire]), [
    [2, 'tcp 587', 'Relais SMTP du fournisseur.'],
    [5, 'tcp 5432 203.0.113.10', 'Base gérée, une seule adresse.'],
    [7, 'tcp 80 10.77.0.20', null]]);
  assert.equal(refus.length, 0);
});

test('la relecture : le titre en français, la sortie écrite, l’étiquette, la destination en clair', () => {
  const texte = rendu(ui());
  assert.match(texte, /Sorties proposées/);
  assert.match(texte, /<th>Sortie<\/th><th>Destination<\/th><th>Vérification<\/th>/);
  assert.match(texte, /<span class="technique">tcp 587<\/span>[^]*Relais SMTP du fournisseur\.[^]*toute adresse/);
  assert.match(texte, /<span class="technique">203\.0\.113\.10<\/span>/);
  assert.doesNotMatch(texte, /firewall</, 'une nature technique n’atteint pas l’écran (§14.7)');
});

test('une ligne que le serveur refuse se nomme, et bloque « Ajouter » tant qu’elle est retenue', () => {
  const avec = ui({ verdicts: REFUS_LIGNE_7 });
  assert.deepEqual(refusServeur(avec, SUGGESTION, comprendre(SUGGESTION).entrees).map((e) => e.ligne), [7]);
  const texte = rendu(avec);
  assert.match(texte, /Refusée[^]*touche le réseau des Sparks/);
  assert.match(texte, /1 ligne\(s\) refusée\(s\) par le produit :\s*tcp 80 10\.77\.0\.20/);
  // Décochée, elle ne bloque plus : elle reste dans la cellule pour son auteur.
  const decochee = ui({ verdicts: REFUS_LIGNE_7, exclues: { firewall: new Set([7]) } });
  assert.equal(refusServeur(decochee, SUGGESTION, comprendre(SUGGESTION).entrees).length, 0);
});

test('un verdict d’une autre version du fichier ne vaut rien', () => {
  const perime = ui({ verdicts: { firewall: { sha: 'autre', parLigne: { 7: { ok: false, message: 'x' } } } } });
  assert.equal(refusServeur(perime, SUGGESTION, comprendre(SUGGESTION).entrees).length, 0);
});

test('ce qui part : des sorties structurées, étiquette comprise ; jamais le texte', () => {
  const parties = entreesAppliquees(ui({ exclues: { firewall: new Set([7]) } }), 'firewall', comprendre(SUGGESTION).entrees);
  assert.deepEqual(parties, [
    { protocol: 'tcp', ports: '587', destination: null, label: 'Relais SMTP du fournisseur.' },
    { protocol: 'tcp', ports: '5432', destination: '203.0.113.10', label: 'Base gérée, une seule adresse.' }]);
});

test('ce qu’on écarte reste dans la cellule, avec son étiquette', () => {
  const garde = lignesAConserver(ui({ exclues: { firewall: new Set([5]) } }), SUGGESTION);
  assert.deepEqual(garde, [4, 5]);
});
