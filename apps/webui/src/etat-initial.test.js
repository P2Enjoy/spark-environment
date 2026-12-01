/**
 * @verifies docs/BACKLOG.md#SPK-195 · docs/DESIGN_SYSTEM_APP.md SPK-DS-60 (la facette « Sortie » d'un Spark) : l'état initial de la console ne porte jamais deux fois la même clé.
 *
 * Une clé répétée dans un littéral d'objet n'est PAS une erreur de JavaScript : la dernière écrase la première, en silence. C'est ce qui est arrivé — SPK-195 a ajouté `sortie` (l'état de la facette)
 * à côté de `sortie` (le message de sortie d'une destruction, SPK-164), le second `null` a écrasé le premier, et `Object.assign(etat.sortie, …)` a levé « Cannot convert undefined or null to object » à
 * l'ouverture de la fenêtre de n'importe quel Spark. Aucune preuve de rendu ne pouvait le voir : elles peignent une fiche à la fois, sans l'état de `app.js`. Mesuré sur la machine du banc, le 2026-12-01.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Les clés de PREMIER NIVEAU d'un littéral d'objet, dans l'ordre, doublons compris. Un petit balayeur, pas un analyseur : il suit les chaînes, les gabarits, les commentaires et la profondeur des
 * accolades, parenthèses et crochets, et lit `nom:` au début de chaque entrée du premier niveau.
 */
export function clesDePremierNiveau(texte, depart) {
  const cles = [];
  let i = texte.indexOf('{', depart);
  let profondeur = 0;
  let debutEntree = true;
  const fermants = { '{': '}', '(': ')', '[': ']' };
  for (; i < texte.length; i += 1) {
    const c = texte[i];
    if (c === '/' && texte[i + 1] === '/') { i = texte.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && texte[i + 1] === '*') { i = texte.indexOf('*/', i) + 1; continue; }
    if (c === '\'' || c === '"' || c === '`') {
      for (i += 1; i < texte.length && texte[i] !== c; i += 1) if (texte[i] === '\\') i += 1;
      debutEntree = false;
      continue;
    }
    if (fermants[c]) { profondeur += 1; if (profondeur > 1) debutEntree = false; continue; }
    if (c === '}' || c === ')' || c === ']') { profondeur -= 1; if (profondeur === 0) break; continue; }
    if (profondeur !== 1) continue;
    if (c === ',') { debutEntree = true; continue; }
    if (debutEntree && /[A-Za-z_$]/.test(c)) {
      const m = /^([A-Za-z_$][\w$]*)\s*:/.exec(texte.slice(i));
      if (m) { cles.push(m[1]); i += m[0].length - 1; }
      else { const id = /^[A-Za-z_$][\w$]*/.exec(texte.slice(i)); if (id) { cles.push(id[0]); i += id[0].length - 1; } }  // propriété abrégée
      debutEntree = false;
    }
  }
  return cles;
}

const doublons = (cles) => [...new Set(cles.filter((c, i) => cles.indexOf(c) !== i))];

test('le balayeur voit la collision qui a cassé la fenêtre des Sparks : deux fois « sortie », la seconde écrase la première', () => {
  const texte = `const etat = { a: 1, sortie: { ...VIDE, values: { x: 1 } },\n   b: [1, 2, { sortie: 'imbriquée, pas au premier niveau' }],\n   // sortie: en commentaire\n   c: \`gabarit \${x}, sortie: \`, sortie: null,\n};`;
  assert.deepEqual(clesDePremierNiveau(texte, 0), ['a', 'sortie', 'b', 'c', 'sortie']);
  assert.deepEqual(doublons(clesDePremierNiveau(texte, 0)), ['sortie']);
});

test('le balayeur ne confond pas une clé imbriquée, une chaîne ou un commentaire avec une clé du premier niveau', () => {
  const texte = `const etat = { a: { b: 1, b: 2 }, c: 'd: e', f: () => ({ g: 1, g: 2 }), h };`;
  assert.deepEqual(clesDePremierNiveau(texte, 0), ['a', 'c', 'f', 'h']);
  assert.deepEqual(doublons(clesDePremierNiveau(texte, 0)), []);
});

test('l’état initial de la console (app.js) ne porte jamais deux fois la même clé', () => {
  const source = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const debut = source.indexOf('const etat = {');
  assert.ok(debut >= 0, 'la déclaration de `etat` est introuvable : ce garde doit suivre son déplacement');
  const cles = clesDePremierNiveau(source, debut);
  assert.ok(cles.length > 40, `trop peu de clés lues (${cles.length}) : le balayeur ne lit plus l’état`);
  assert.deepEqual(doublons(cles), [], `clés répétées dans l’état initial (la dernière écrase la première, en silence) : ${doublons(cles).join(', ')}`);
});
