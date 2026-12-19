/**
 * Parcours E2E : l'identité créée AVANT l'amorçage est remise au compte rootless
 * par l'amorçage, et la console nomme le compte tant qu'il n'est pas fixé.
 *
 * @verifies docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7 (la remise, ce que la
 *           console dit avant l'amorçage), §17.6, §42.7 (la ligne `identite`, le
 *           sort « repris »), §42.8 (le journal) · docs/DESIGN_SYSTEM.md §1.5 bis,
 *           §14.6, §1.5, §9.1 · docs/manuel/M6-acces.md · CLAUDE.md §16 (depuis
 *           l'accueil, à la souris et au clavier)
 *
 * Le défaut rejoué, tel que le responsable l'a constaté le 2026-12-19 : un Spark
 * NEUF, son identité créée d'abord, puis un premier amorçage en rootless. Avant
 * SPK-213, la clé restait sous `/root` et la console disait « Aucune identité ».
 *
 * Fichier À PART, avec sa propre pile : il lui faut « boutique » tel que le seed
 * le pose — arrêté, jamais amorcé, sans identité. Dans la campagne de
 * `parcours.test.mjs`, ce Spark sert à SPK-167 dans cet état précis.
 */
// CLAUDE.md §15 bis : le verrou se prend à l'import, avant le Chromium.
import { prendreLeVerrou } from './verrou.mjs';

prendreLeVerrou();

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { monterPile } from './pile.mjs';

const CAPTURES = new URL('./captures/', import.meta.url).pathname;
const SPARK = 'boutique';
const PRIVEE_ROOT = '/root/.ssh/id_ed25519';
const PRIVEE_COMPTE = '/home/spark-docker/.ssh/id_ed25519';
const JOURNAL_RESEAU = /^Failed to load resource: the server responded with a status of \d{3}/;

let pile;
let navigateur;
let page;
const bruits = [];

before(async () => {
  pile = await monterPile();
  navigateur = await chromium.launch();
  page = await navigateur.newPage({ viewport: { width: 1440, height: 1300 } });
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type())) return;
    if (JOURNAL_RESEAU.test(m.text())) return;
    bruits.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => bruits.push(`[pageerror] ${e.message}`));
});

after(async () => {
  await navigateur?.close();
  await pile?.demonter();
});

async function capturer(nom, { largeur = 1440, hauteur = 1300 } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.waitForTimeout(300);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg', quality: 82, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1300 });
}

async function facette(libelle, suffixe) {
  await page.click(`.onglets .onglet:text-is("${libelle}")`);
  const href = suffixe ? `/${SPARK}/${suffixe}` : `/${SPARK}`;
  await page.waitForSelector(`.onglet[href$="${href}"][aria-current="page"]`, { timeout: 10000 });
}

test('une identité créée AVANT l’amorçage rootless est remise au compte qui clone', async () => {
  // De l'accueil au Spark, à la souris, comme un exploitant.
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click(`tbody a:has-text("${SPARK}")`);
  await page.waitForSelector('.entete-entite', { timeout: 10000 });
  await page.click('[data-commande="start"]');
  await page.waitForFunction(
    () => document.body.innerText.includes('En marche'), { timeout: 20000 });

  // 1. L'identité, d'abord : le compte n'est pas encore fixé, et l'écran le DIT.
  await facette('Clés', 'cles');
  await page.waitForSelector('[data-identite-creer]', { timeout: 20000 });
  const absente = await page.textContent('section.identite');
  assert.match(absente, /Aucune identité/);
  assert.match(absente, /Le compte qui la portera est fixé par l’amorçage : root, ou\s+spark-docker en rootless\./);
  await capturer('spk213-identite-avant-amorcage-absente');

  // Au clavier : le bouton reçoit le focus, Entrée engage le geste.
  await page.focus('[data-identite-creer]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.bloc-cle', { timeout: 20000 });
  const cle = (await page.textContent('.bloc-cle')).trim();
  assert.match(cle, /^ssh-ed25519 \S+ spark:boutique$/);
  const empreinte = (await page.textContent(
    'section.identite .def:has(dt:text-is("Empreinte")) dd')).trim();
  assert.equal((await page.textContent(
    'section.identite .def:has(dt:text-is("Dans la cellule")) dd')).trim(), PRIVEE_ROOT);
  assert.equal((await page.textContent(
    'section.identite .def:has(dt:text-is("Compte")) dd')).trim(), 'root, jusqu’à l’amorçage');
  const presente = await page.textContent('section.identite');
  assert.match(presente, /Un amorçage rootless remet cette clé, inchangée, au compte\s+spark-docker\./);
  assert.ok(await page.$('section.identite a[href="#/manuel/M6"]'), 'le renvoi au manuel');
  await capturer('spk213-identite-avant-amorcage');
  await capturer('spk213-identite-avant-amorcage-mobile', { largeur: 390, hauteur: 844 });

  // 2. Le premier amorçage, en rootless, coché dans la confirmation.
  await facette('Infos', '');
  await page.waitForSelector('#titre-amorcage');
  await page.click('[data-amorcage="amorcer"]');
  await page.waitForSelector('[data-amorcage="engager"]', { timeout: 10000 });
  await page.check('#amorcage-rootless');
  await page.click('[data-amorcage="engager"]');
  await page.waitForSelector('.liste-amorcage', { timeout: 20000 });

  // La remise a SA ligne, avec un sort écrit — ni « installé », ni « inchangé ».
  const lignes = await page.$$eval('.ligne-amorcage', (l) => l.map((x) => x.textContent));
  const remise = lignes.find((l) => l.includes('identité SSH du compte rootless'));
  assert.ok(remise, `la ligne de la remise manque : ${JSON.stringify(lignes)}`);
  assert.match(remise, /repris/);
  assert.match(remise, /clé de root remise à spark-docker/);
  assert.ok(remise.includes(empreinte), 'la même empreinte que celle posée chez le tiers');
  await page.locator('.ligne-amorcage:has-text("identité SSH du compte rootless")')
    .scrollIntoViewIfNeeded();
  await capturer('spk213-amorcage-remise');
  await capturer('spk213-amorcage-remise-mobile', { largeur: 390, hauteur: 844 });

  // 3. De retour sur les clés : la MÊME clé, chez le compte, et plus de « jusqu'à ».
  await facette('Clés', 'cles');
  await page.waitForFunction((attendu) => {
    const dd = [...document.querySelectorAll('section.identite .def')]
      .find((d) => d.querySelector('dt')?.textContent === 'Dans la cellule');
    return dd?.querySelector('dd')?.textContent.trim() === attendu;
  }, PRIVEE_COMPTE, { timeout: 20000 });
  assert.equal((await page.textContent('.bloc-cle')).trim(), cle, 'la clé n’a pas changé');
  const apres = await page.textContent('section.identite');
  assert.ok(!/jusqu’à l’amorçage/.test(apres), 'le compte est fixé : la ligne disparaît');
  assert.ok(!/<dt>Compte<\/dt>/.test(await page.innerHTML('section.identite')));
  await capturer('spk213-identite-apres-amorcage');

  // EFFETS constatés sur `sparkd` (lecture seule) : le relevé, et le journal.
  const { corps: releve } = await pile.lireSparkd(`/v1/sparks/${SPARK}/identity`);
  assert.equal(releve.path, PRIVEE_COMPTE);
  assert.equal(releve.public_key, cle);
  assert.equal(releve.account_settled, true);
  const { corps: journal } = await pile.lireSparkd(
    '/v1/audit?action=spark.identity.create&limit=20');
  const parAmorcage = journal.entries.filter((e) => JSON.parse(e.payload).by === 'bootstrap');
  assert.equal(parAmorcage.length, 1, JSON.stringify(journal.entries.map((e) => e.payload)));
  assert.deepEqual(JSON.parse(parAmorcage[0].payload), {
    fingerprint: empreinte, replaced: false, adopted: true, path: PRIVEE_COMPTE, by: 'bootstrap',
  });

  // EFFET dans la cellule : la remise a été JOUÉE, une fois, et rien n'a été généré
  // par l'amorçage (une seule création : celle du geste de l'exploitant).
  const { corps: fiche } = await pile.lireSparkd(`/v1/sparks/${SPARK}`);
  const commandes = await pile.commandesCellule(fiche.incus_name);
  assert.equal(commandes.filter((c) => c.includes('spark:remise-identite')).length, 1);
  assert.equal(commandes.filter((c) => c.includes('ssh-keygen -t ed25519')).length, 1);

  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});
