/**
 * Parcours E2E : une route sur un domaine tenu ailleurs, son ancre DNS, et la consigne du propriétaire.
 *
 * @verifies docs/BACKLOG.md#SPK-214 · docs/DAT.md §82.5 (les verdicts, à l'écran), §82.6 (l'assistant de
 *           « Ajouter une route » : classer, demander l'ancre, montrer, la route d'abord, l'ancre ensuite),
 *           §82.7 (« Rattacher une ancre » depuis la ligne), §82.8 (l'inventaire de la Forge tient l'ancre pour
 *           servie, et la suppression la refuse), §82.9 (l'ancre n'est jamais un lien), §82.11 (les deux
 *           doublons : fournisseur et DNS public) · docs/DESIGN_SYSTEM.md §6.8, §6.27, §9.1 ·
 *           docs/DESIGN_SYSTEM_APP.md SPK-DS-64 · docs/manuel/M7-domaine.md · CLAUDE.md §16 (depuis l'accueil,
 *           à la souris et au clavier)
 *
 * Le monde d'essai : le seed pose sur « crm-production » `portail.client.test` (avec son ancre) et
 * `ancien.client.test` (sans ancre) ; le doublon UDP fait autorité pour `client.test` — `portail` et `app`
 * y portent un CNAME vers leur ancre, `ancien` un A direct vers la Forge.
 *
 * Fichier À PART, avec sa propre pile : il change la zone du fournisseur, et la campagne de
 * `parcours.test.mjs` part d'un état de zone qui lui appartient.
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
import { monterDoublonDns } from './dns-doublon.mjs';
import { monterDoublonDnsPublic } from './dns-public-doublon.mjs';

const CAPTURES = new URL('./captures/', import.meta.url).pathname;
const SPARK = 'crm-production';
const FORGE = '203.0.113.10';
const JOURNAL_RESEAU = /^Failed to load resource: the server responded with a status of \d{3}/;
const SECTION = 'section[aria-labelledby="titre-routes"]';

let pile;
let dns;
let dnsPublic;
let navigateur;
let page;
const bruits = [];

before(async () => {
  dns = await monterDoublonDns();
  dnsPublic = await monterDoublonDnsPublic();
  // L'ancre seedée de `portail.client.test` est posée dans la zone du fournisseur, à côté des voisins
  // qui ne doivent pas bouger.
  dns.poser([
    { name: '', type: 'MX', data: '10 mail.exemple.test.', ttl: 3600 },
    { name: '_verification', type: 'TXT', data: 'preuve-de-propriete', ttl: 3600 },
    { name: 'portail.client.ancres', type: 'A', data: FORGE },
  ]);
  pile = await monterPile({ dns, dnsPublic });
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
  await dnsPublic?.fermer();
  await dns?.demonter();
});

async function capturer(nom, { largeur = 1440, hauteur = 1300 } = {}) {
  await page.setViewportSize({ width: largeur, height: hauteur });
  await page.waitForTimeout(300);
  await mkdir(CAPTURES, { recursive: true });
  await page.screenshot({ path: join(CAPTURES, `${nom}.jpg`), type: 'jpeg', quality: 82, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1300 });
}

const ligne = (domaine) => `${SECTION} li:has(a.technique[href="https://${domaine}/"])`;

/** De l'accueil aux routes du Spark, à la souris ; rend la main quand DNS et Caddy sont relevés. */
async function ouvrirRoutes() {
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click(`tbody a:has-text("${SPARK}")`);
  await page.waitForSelector('.entete-entite', { timeout: 10000 });
  await page.click('.onglet[href$="/routes"]');
  await page.waitForFunction(() => {
    const s = document.querySelector('section[aria-labelledby="titre-routes"]');
    return s && /relevés à|non vérifiés/.test(s.textContent);
  }, null, { timeout: 20000 });
}

/** Attend le verdict externe d'une ligne. */
async function verdict(domaine, texte) {
  await page.waitForFunction(([d, t]) => {
    const a = [...document.querySelectorAll('section[aria-labelledby="titre-routes"] a.technique')]
      .find((x) => x.getAttribute('href') === `https://${d}/`);
    return a?.closest('li')?.textContent.includes(t);
  }, [domaine, texte], { timeout: 20000 });
}

test('les routes externes du seed : un CNAME conforme, une route sans ancre qui porte sa sortie', async () => {
  await ouvrirRoutes();
  await verdict('portail.client.test', 'CNAME → ancre');
  const portail = await page.textContent(ligne('portail.client.test'));
  assert.match(portail, /Ancre DNS : portail\.client\.ancres\.exemple\.test/);
  assert.equal(await page.locator(`${SECTION} a[href*="client.ancres"]`).count(), 0,
    'une ancre n’est jamais un lien');
  assert.equal(await page.locator(`${ligne('portail.client.test')} [data-dns-route]`).count(), 0,
    'le DNS du propriétaire n’est pas le nôtre : pas de bouton « DNS »');
  assert.ok(!portail.includes('Zone hors du compte'));

  await verdict('ancien.client.test', 'Sans ancre');
  assert.equal((await page.textContent(`${ligne('ancien.client.test')} [data-ancre-route]`)).trim(),
               'Rattacher une ancre');
  await capturer('spk214-routes-externes');
  await capturer('spk214-routes-externes-mobile', { largeur: 390, hauteur: 844 });
  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});

test('« Ajouter une route » sur un domaine externe : l’assistant classe, demande l’ancre, montre, puis pose', async () => {
  await ouvrirRoutes();
  await page.click('[data-ouvre="route"]');
  await page.waitForSelector('dialog.modale[open] #route-domaine');

  // Au clavier : le domaine, puis Tab — son changement le CLASSE. Le port se tape AUSSITÔT, sans
  // attendre le classement : la repeinture qu'il provoque ne doit ni voler le focus ni verser la
  // frappe dans le domaine (DESIGN_SYSTEM §14.3). Rouge sur la première version : la campagne
  // déclarait « 8080boutique.exemple.test ».
  await page.focus('#route-domaine');
  await page.keyboard.type('app.client.test');
  await page.keyboard.press('Tab');
  await page.keyboard.type('30');
  await page.waitForSelector('dialog.modale[open] #ancre-zone', { timeout: 20000 });
  // La repeinture du classement est passée : le focus doit être RESTÉ au port.
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'route-port');
  await page.keyboard.type('00');
  assert.equal(await page.inputValue('#route-domaine'), 'app.client.test', 'la frappe du port reste au port');
  assert.equal(await page.inputValue('#route-port'), '3000');
  const bloc = await page.textContent('dialog.modale[open] fieldset.externe');
  assert.match(bloc, /Tenu hors du compte/);
  assert.match(bloc, /ns1\.client\.test/);
  assert.match(bloc, /CNAME → app\.client\.ancres\.exemple\.test/, 'ce que le nom porte maintenant');
  assert.equal(await page.inputValue('#ancre-libelle'), 'app.client', 'le libellé proposé');

  // Deux zones au compte du doublon : aucune n'est devinée. Sans zone, la modale DIT que la route
  // serait « sans ancre ».
  assert.equal(await page.inputValue('#ancre-zone'), '');
  assert.match(await page.textContent('#ancre-apercu'), /sans ancre/);

  // Une ancre à l'apex est refusée DANS la modale, saisie conservée.
  await page.selectOption('#ancre-zone', 'exemple.test');
  await page.fill('#ancre-libelle', '');
  await page.press('#ancre-libelle', 'Tab');
  await page.waitForSelector('#ancre-apercu .refus', { timeout: 15000 });
  assert.match(await page.textContent('#ancre-apercu .refus'), /apex/);

  // La bonne ancre : l'aperçu dit ce qui sera écrit chez nous, et la consigne du propriétaire.
  await page.fill('#ancre-libelle', 'app.client.ancres');
  await page.press('#ancre-libelle', 'Tab');
  await page.waitForSelector('#ancre-apercu .apercu-ancre', { timeout: 15000 });
  const apercu = await page.textContent('#ancre-apercu');
  assert.match(apercu, /Posera A app\.client\.ancres → 203\.0\.113\.10/);
  assert.match(apercu, /CNAME app\.client\.test\. app\.client\.ancres\.exemple\.test\./);
  assert.ok(!/\bA app\.client\.test\b/.test(apercu), 'jamais de A pour le propriétaire');
  assert.equal(dns.enregistrements().filter((r) => r.name === 'app.client.ancres').length, 0,
    'un aperçu n’écrit rien');
  await capturer('spk214-assistant');
  // L'illustration du manuel M7 : la même fenêtre, prise par cette preuve (JPEG, CLAUDE.md §16).
  await page.locator('dialog.modale[open]').screenshot({
    path: new URL('../docs/manuel/images/m7-domaine-externe.jpg', import.meta.url).pathname,
    type: 'jpeg', quality: 82 });
  await capturer('spk214-assistant-mobile', { largeur: 390, hauteur: 844 });

  // Engager, au clavier.
  await page.focus('[data-engage="route"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /posée pour/.test(document.querySelector(
    'section[aria-labelledby="titre-routes"] .succes')?.textContent ?? ''), null, { timeout: 20000 });
  const compteRendu = await page.textContent(`${SECTION} .succes`);
  assert.match(compteRendu, /Ancre app\.client\.ancres\.exemple\.test posée pour\s+app\.client\.test/);
  assert.match(compteRendu, /CNAME app\.client\.test\. app\.client\.ancres\.exemple\.test\./);
  await verdict('app.client.test', 'CNAME → ancre');
  await capturer('spk214-compte-rendu');

  // EFFETS : la route porte son ancre chez sparkd ; l'ancre est dans la zone du fournisseur, vers la
  // Forge ; les voisins n'ont pas bougé.
  const { corps } = await pile.lireSparkd('/v1/ingress');
  const route = corps.routes.find((r) => r.domain === 'app.client.test');
  assert.equal(route.dns_anchor, 'app.client.ancres.exemple.test');
  assert.equal(route.target_port, 3000);
  const zone = dns.enregistrements();
  assert.deepEqual(zone.filter((r) => r.name === 'app.client.ancres').map((r) => [r.type, r.data]),
                   [['A', FORGE]]);
  assert.ok(zone.some((r) => r.type === 'MX') && zone.some((r) => r.type === 'TXT'), 'les voisins restent');
  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});

test('« Rattacher une ancre » depuis la ligne : l’ancre se pose, et le A direct se signale', async () => {
  await ouvrirRoutes();
  await verdict('ancien.client.test', 'Sans ancre');
  await page.click(`${ligne('ancien.client.test')} [data-ancre-route]`);
  await page.waitForSelector('dialog.modale[open] #ancre-libelle', { timeout: 20000 });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'ancre-libelle',
    'le geste amène au champ de l’ancre');
  await page.selectOption('#ancre-zone', 'exemple.test');
  await page.fill('#ancre-libelle', 'ancien.client.ancres');
  await page.press('#ancre-libelle', 'Tab');
  await page.waitForSelector('#ancre-apercu .apercu-ancre', { timeout: 15000 });
  await capturer('spk214-rattacher');
  await page.click('[data-engage="route-edition"]');
  try {
    await page.waitForFunction(() => /posée pour/.test(document.querySelector(
      'section[aria-labelledby="titre-routes"] .succes')?.textContent ?? ''), null, { timeout: 20000 });
  } catch (erreur) {
    // Ce que l'écran montrait au moment de l'échec : le diagnostic, pas une supposition.
    await capturer('spk214-rattacher-echec');
    throw erreur;
  }

  // Le propriétaire a posé un A direct : la route marche, mais l'écran le dit et rappelle la consigne.
  await verdict('ancien.client.test', 'A direct — à remplacer par un CNAME');
  const l = await page.textContent(ligne('ancien.client.test'));
  assert.match(l, /À poser chez le propriétaire/);
  assert.match(l, /CNAME ancien\.client\.test\. ancien\.client\.ancres\.exemple\.test\./);
  await capturer('spk214-a-direct');
  await capturer('spk214-a-direct-mobile', { largeur: 390, hauteur: 844 });

  const { corps } = await pile.lireSparkd('/v1/ingress');
  assert.equal(corps.routes.find((r) => r.domain === 'ancien.client.test').dns_anchor,
               'ancien.client.ancres.exemple.test');
  assert.ok(dns.enregistrements().some((r) => r.name === 'ancien.client.ancres' && r.data === FORGE));

  // Le propriétaire pose son CNAME : « Revérifier » le relit, sans quitter la page.
  dnsPublic.retirer('ancien.client.test');
  dnsPublic.poser({ name: 'ancien.client.test', type: 'CNAME', data: 'ancien.client.ancres.exemple.test' });
  await page.click('[data-reverifie-routes]');
  await verdict('ancien.client.test', 'CNAME → ancre');
  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});

test('l’inventaire de la Forge range l’ancre parmi les noms servis, et le serveur refuse de la retirer', async () => {
  await page.goto(pile.base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('tbody a', { timeout: 20000 });
  await page.click('nav a[href="#/forge"]');
  await page.waitForSelector('.onglet[href="#/forge/dns"]', { timeout: 15000 });
  await page.click('.onglet[href="#/forge/dns"]');
  await page.waitForSelector('table tbody tr', { timeout: 20000 });
  const ligneAncre = 'tr:has-text("app.client.ancres.exemple.test")';
  const texte = await page.textContent(ligneAncre);
  assert.match(texte, /Ancre de/);
  assert.match(texte, /app\.client\.test/);
  assert.match(texte, /crm-production/);
  assert.equal(await page.locator(`${ligneAncre} input[type=checkbox]`).count(), 0,
    'une ancre servie n’est pas désignable');
  await capturer('spk214-inventaire');

  // Le refus vit DERRIÈRE l'API : une requête directe, sans l'écran, est refusée et ne retire rien.
  const reponse = await fetch(`${pile.base}/api/dns/record`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ zone: 'exemple.test', name: 'app.client.ancres', type: 'A' }) });
  assert.equal(reponse.status, 409);
  assert.match((await reponse.json()).message, /app\.client\.test/);
  assert.ok(dns.enregistrements().some((r) => r.name === 'app.client.ancres'), 'rien n’est retiré');
  assert.deepEqual(bruits, [], 'aucune erreur du navigateur');
});
