/**
 * @verifies docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (la grammaire d'une sortie ; l'étiquette posée
 *           juste au-dessus ; ce qui est refusé en FORME, le reste étant un verdict du serveur), §55.8
 *           (la grammaire vit dans la console, le serveur reçoit des entrées structurées)
 *
 * Ce que ces preuves verrouillent : une ligne illisible n'est jamais perdue en silence, chaque refus dit
 * sa raison, l'étiquette suit sa ligne, et ce qui part au serveur est structuré — jamais le texte.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lireLigne, lireProposition, definitionDe, decrire } from './sortie-import.js';

test('les trois formes de ports et une destination se lisent', () => {
  assert.deepEqual(lireLigne('tcp 587').entree, { protocol: 'tcp', ports: '587', destination: null });
  assert.deepEqual(lireLigne('udp 8000-8100').entree, { protocol: 'udp', ports: '8000-8100', destination: null });
  assert.deepEqual(lireLigne('  TCP   25,465,587   203.0.113.0/24 ').entree,
    { protocol: 'tcp', ports: '25,465,587', destination: '203.0.113.0/24' });
});

test('l’ICMP se lit sans port, avec ou sans destination', () => {
  assert.deepEqual(lireLigne('icmp').entree, { protocol: 'icmp', ports: null, destination: null });
  assert.deepEqual(lireLigne('icmp 198.51.100.7').entree, { protocol: 'icmp', ports: null, destination: '198.51.100.7' });
});

for (const [ligne, motif] of [
  ['sctp 1', /tcp, udp ou icmp/],
  ['tcp', /Format attendu : tcp ports \[destination\]/],
  ['tcp 0', /hors bornes/],
  ['udp 70000', /hors bornes/],
  ['tcp 9000-8000', /inversée/],
  ['tcp smtp', /n’est pas un port/],
  ['tcp 587 github.com', /un nom de domaine ne se filtre pas/],
  ['tcp 587 2001:db8::1', /pas d’IPv6/],
  ['tcp 587 300.1.1.1', /n’est pas une adresse IPv4/],
  ['tcp 587 10.0.0.0/40', /de 0 à 32/],
  ['icmp 8', /L’ICMP n’a pas de port/],
  ['tcp 1 2 3', /Format attendu/],
]) {
  test(`refusé, avec sa raison : « ${ligne} »`, () => {
    const lue = lireLigne(ligne);
    assert.equal(lue.entree, undefined);
    assert.match(lue.raison, motif);
  });
}

test('une proposition : l’étiquette suit la ligne qu’elle précède, une ligne vide rompt le lien', () => {
  const { entrees, refus } = lireProposition([
    '# Relais SMTP du fournisseur.',
    'tcp 587',
    '',
    '# orpheline',
    '',
    'tcp 5432 203.0.113.10',
    'tcp nimporte',
  ].join('\n'));
  assert.deepEqual(entrees.map((e) => [e.ligne, e.nom, e.commentaire]), [
    [2, 'tcp 587', 'Relais SMTP du fournisseur.'],
    [6, 'tcp 5432 203.0.113.10', null],
  ]);
  assert.deepEqual(refus.map((r) => [r.ligne, r.texte]), [[7, 'tcp nimporte']]);
});

test('ce qui part au serveur est structuré, étiquette comprise et bornée', () => {
  const [entree] = lireProposition(`# ${'x'.repeat(200)}\ntcp 587 203.0.113.10`).entrees;
  const definition = definitionDe(entree);
  assert.deepEqual(Object.keys(definition), ['protocol', 'ports', 'destination', 'label']);
  assert.equal(definition.label.length, 120);
  assert.equal(decrire(entree), 'tcp 587 203.0.113.10');
});

test('un corps vide ne contient rien, et ne refuse rien', () => {
  assert.deepEqual(lireProposition(''), { entrees: [], refus: [] });
  assert.deepEqual(lireProposition(null), { entrees: [], refus: [] });
});
