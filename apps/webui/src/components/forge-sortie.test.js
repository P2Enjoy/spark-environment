/**
 * @verifies docs/BACKLOG.md#SPK-196 · docs/DAT.md §78.16.4 (l'onglet « Sortie » de la Forge : le socle, ce qu'il gouverne, « Retirer » confirmé
 *           dans le flux qui nomme le compte et les protégés, « Ajouter » dans une modale limitée à la section, le refus du serveur affiché) ·
 *           §78.16.2 (l'écran prévient d'avance des Sparks protégés SANS désactiver le geste : le serveur décide) ·
 *           docs/DESIGN_SYSTEM.md §1.3, §1.5, §6.13, §6.19, §6.22, §6.23, §6.27, §14.9 · docs/DESIGN_SYSTEM_APP.md SPK-DS-63
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSortieForge, SORTIE_FORGE_VIDE, texteRetrait } from './forge-sortie.js';
import { ONGLETS_FORGE } from './forge-images.js';

const regle = (id, protocol, ports, extra = {}) => ({
  id, scope: 'forge', protocol, ports, destination: null, label: '', origin: 'seed', created_at: '2026-12-02T10:00:00+00:00', ...extra });

const SOCLE = [
  regle('socle-tcp-22', 'tcp', '22', { label: 'SSH sortant : git, déploiements.' }),
  regle('socle-tcp-443', 'tcp', '443', { label: 'HTTPS : API, registres, dépôts.' }),
  regle('socle-icmp', 'icmp', null, { label: 'ICMP : ping.' }),
  regle('r-ntp', 'udp', '123', { origin: 'console', label: 'Heure : NTP.' }),
];

const donnees = (surcharge = {}) => ({
  default: 'reject', rules: SOCLE, sparks: { filtered: 3, unfiltered: 1, protected_filtered: [] }, ...surcharge });

const ui = (surcharge = {}) => ({
  ...SORTIE_FORGE_VIDE, values: { ...SORTIE_FORGE_VIDE.values }, status: 'pret', donnees: donnees(), luA: '2026-12-02T10:05:00.000Z', ...surcharge });

test('l’onglet existe, après « Sécurité » : une destination de la Forge (§5.2)', () => {
  const i = ONGLETS_FORGE.findIndex(([href]) => href === '#/forge/sortie');
  assert.ok(i > 0, 'l’onglet « Sortie » doit exister');
  assert.equal(ONGLETS_FORGE[i][1], 'Sortie');
  assert.equal(ONGLETS_FORGE[i - 1][0], '#/forge/securite');
});

test('chargement : le texte dit ce qui se passe, sans liste ni geste (§6.13)', () => {
  const html = renderSortieForge({ ...SORTIE_FORGE_VIDE, status: 'loading' });
  assert.match(html, /role="status"[^>]*>Lecture du socle/);
  assert.doesNotMatch(html, /data-socle-regle|data-ouvre="socle"/);
});

test('erreur : le refus de lecture est une alerte, et rien ne dit ce que le socle ouvre (§14.6)', () => {
  const html = renderSortieForge({ ...SORTIE_FORGE_VIDE, status: 'erreur', error: 'Tunnel <rompu>' });
  assert.match(html, /role="alert"/);
  assert.match(html, /Le socle n’a pas pu être lu/);
  assert.match(html, /Tunnel &lt;rompu&gt;/);
  assert.match(html, /data-action="relire-sortie-forge"/);
  assert.doesNotMatch(html, /data-socle-regle|Ajouter une sortie au socle/);
});

test('le socle : une ligne par règle, dans la grammaire de la cellule, avec son étiquette et son origine (§6.19)', () => {
  const html = renderSortieForge(ui());
  assert.equal((html.match(/data-socle-regle="/g) ?? []).length, 4);
  assert.match(html, /<span class="technique">tcp 22<\/span>/);
  assert.match(html, /vers toute adresse/);
  assert.match(html, /SSH sortant : git, déploiements\./);
  assert.match(html, /d’origine/, 'une règle posée par la migration se dit d’origine');
  assert.match(html, /posée depuis la console/);
  assert.match(html, /aria-label="Retirer du socle la sortie tcp 22"/);
  assert.match(html, /aria-label="Retirer du socle la sortie icmp"/);
});

test('ce que le socle gouverne se lit en paires terme / valeur (§6.4)', () => {
  const html = renderSortieForge(ui());
  assert.match(html, /<dt>Sparks filtrés<\/dt>\s*<dd[^>]*>3<\/dd>/);
  assert.match(html, /<dt>Sparks non filtrés<\/dt>\s*<dd[^>]*>1<\/dd>/);
  assert.match(html, /Tout ce qu’il n’ouvre pas/);
});

test('un socle vide se nomme (§14.5) et le geste d’ajout reste là', () => {
  const html = renderSortieForge(ui({ donnees: donnees({ rules: [] }) }));
  assert.match(html, /Aucune sortie au socle/);
  assert.match(html, /data-ouvre="socle"/);
  assert.doesNotMatch(html, /data-socle-regle/);
});

test('des Sparks protégés et filtrés : l’écran les NOMME d’avance, sans désactiver « Ajouter » (§14.9 : le serveur décide)', () => {
  const html = renderSortieForge(ui({ donnees: donnees({ sparks: { filtered: 3, unfiltered: 0, protected_filtered: ['analytics', 'crm'] } }) }));
  assert.match(html, /« analytics »/);
  assert.match(html, /« crm »/);
  assert.match(html, /refusé tant que/);
  assert.match(html, /retirer une sortie reste possible/i);
  const ajout = html.match(/<button[^>]*data-ouvre="socle"[^>]*>/)[0];
  assert.doesNotMatch(ajout, /disabled/, 'un geste que le serveur peut refuser n’est pas désactivé par l’écran');
});

test('sans Spark protégé et filtré, aucun avertissement', () => {
  assert.doesNotMatch(renderSortieForge(ui()), /refusé tant que/);
});

test('retirer se confirme DANS LE FLUX : la règle nommée, le compte des Sparks filtrés, les protégés nommés (§6.22, §6.23)', () => {
  const html = renderSortieForge(ui({
    confirmingRetrait: 'socle-tcp-443',
    donnees: donnees({ sparks: { filtered: 3, unfiltered: 1, protected_filtered: ['analytics'] } }) }));
  const bloc = html.match(/<div class="confirmation confirmation--sensible"[\s\S]*?<\/div>/)[0];
  assert.match(bloc, /role="group"/);
  assert.match(bloc, /Refermer la sortie « tcp 443 » au socle/);
  assert.match(bloc, /3 Sparks filtrés/);
  assert.match(bloc, /« analytics »/);
  assert.match(bloc, /La protection ne retient pas ce\s+geste/);
  assert.match(bloc, /data-socle-confirme-retrait="socle-tcp-443"/);
  assert.match(bloc, /data-socle-annule-retrait/);
  assert.equal((html.match(/confirmation--sensible/g) ?? []).length, 1, 'une seule confirmation à la fois');
});

test('la confirmation sans protégé ne parle pas de protection', () => {
  const html = renderSortieForge(ui({ confirmingRetrait: 'socle-tcp-22' }));
  assert.doesNotMatch(html, /protégé/);
});

test('le texte du retrait s’accorde : un Spark filtré, aucun Spark filtré', () => {
  assert.equal(texteRetrait({ filtered: 1, protected_filtered: [] }), '1 Spark filtré');
  assert.equal(texteRetrait({ filtered: 3, protected_filtered: [] }), '3 Sparks filtrés');
  assert.match(texteRetrait({ filtered: 0, protected_filtered: [] }), /aucun Spark filtré/i);
});

test('la modale : fermée, rien ; ouverte, la section en titre, l’engagement nomme l’action, les champs sous le préfixe socle (§6.27)', () => {
  assert.doesNotMatch(renderSortieForge(ui()), /<dialog/);
  const html = renderSortieForge(ui({ open: 'neuve' }));
  assert.match(html, /<dialog class="modale" id="socle"/);
  assert.match(html, /aria-labelledby="socle-titre"/);
  assert.match(html, /<h2 class="modale__titre" id="socle-titre">Socle de sortie de la Forge<\/h2>/);
  assert.match(html, /data-engage="socle"[^>]*>Ajouter au socle</);
  for (const id of ['socle-protocol', 'socle-ports', 'socle-destination', 'socle-label', 'socle-apercu']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
});

test('l’engagement est désactivé tant que la saisie ne compose pas une écriture, et dit « pour tous les Sparks filtrés » une fois validée', () => {
  const vide = renderSortieForge(ui({ open: 'neuve' }));
  assert.match(vide.match(/<button[^>]*data-engage="socle"[^>]*>/)[0], /disabled/);
  const valide = renderSortieForge(ui({ open: 'neuve', apercu: { valid: true, protocol: 'tcp', ports: '587', destination: null, already_open: false } }));
  assert.doesNotMatch(valide.match(/<button[^>]*data-engage="socle"[^>]*>/)[0], /disabled/);
  assert.match(valide, /Ouvrira <span class="technique">tcp 587<\/span>\s*vers toute adresse, pour tous les Sparks filtrés\./);
});

test('« déjà ouverte » par le socle : rien ne serait ajouté, l’engagement reste inactif', () => {
  const html = renderSortieForge(ui({ open: 'neuve', apercu: { valid: true, protocol: 'tcp', ports: '443', destination: null, already_open: true, open_by: SOCLE[1] } }));
  assert.match(html, /Déjà ouverte<\/strong> par le socle de la Forge/);
  assert.match(html.match(/<button[^>]*data-engage="socle"[^>]*>/)[0], /disabled/);
});

test('le refus du serveur reste DANS la modale, avec les Sparks nommés, et la saisie avec lui (§6.27)', () => {
  const refus = 'Le Spark « analytics » est protégé et filtré : le socle lui est appliqué.';
  const html = renderSortieForge(ui({ open: 'neuve', refusal: refus, values: { protocol: 'tcp', ports: '8443', destination: '', label: 'essai' } }));
  assert.match(html, /<div class="refus" role="alert"><p><strong>Le Spark « analytics » est protégé/);
  assert.match(html, /value="8443"/);
  assert.match(html, /value="essai"/);
});

test('l’issue d’un geste est annoncée et prend le focus ; son refus est une alerte (§9.7)', () => {
  const ok = renderSortieForge(ui({ issueGeste: 'Sortie refermée au socle : tcp 80.' }));
  assert.match(ok, /<p class="succes" role="status" tabindex="-1" data-socle-issue>Sortie refermée au socle : tcp 80\.<\/p>/);
  const ko = renderSortieForge(ui({ refusGeste: 'Incus : ACL refusée' }));
  assert.match(ko, /<div class="refus" role="alert"><p><strong>Incus : ACL refusée/);
});

test('la lecture est datée (§6.13) et renvoie au manuel', () => {
  const html = renderSortieForge(ui());
  assert.match(html, /2026-12-02 10:05/);
  assert.match(html, /<a href="#\/manuel\/M16">Manuel M16/);
});

test('rien de ce que le serveur rend n’est interprété comme du HTML', () => {
  const html = renderSortieForge(ui({ donnees: donnees({
    rules: [regle('x', 'tcp', '9', { label: '<img src=x onerror=alert(1)>', origin: 'console' })],
    sparks: { filtered: 1, unfiltered: 0, protected_filtered: ['<b>x</b>'] } }) }));
  assert.doesNotMatch(html, /<img |<b>x<\/b>/);
  assert.match(html, /&lt;img src=x/);
});

test('une valeur inconnue du serveur ne devient jamais « undefined » (§14.7)', () => {
  const html = renderSortieForge(ui({ donnees: { rules: [regle('z', 'tcp', '9')], sparks: undefined } }));
  assert.doesNotMatch(html, /undefined|null/);
});

test('une règle à destination ne la redit pas : « vers … » n’existe que pour « toute adresse »', () => {
  const html = renderSortieForge(ui({ donnees: donnees({ rules: [regle('d', 'tcp', '18601', { destination: '10.0.2.2/32', origin: 'console' }), regle('t', 'tcp', '22')] }) }));
  assert.match(html, /<span class="technique">tcp 18601 10\.0\.2\.2\/32<\/span>\s*<span class="actions-ligne">/);
  assert.doesNotMatch(html, /vers 10\.0\.2\.2\/32/);
  assert.match(html, /<span class="technique">tcp 22<\/span> <span class="absence">vers toute adresse<\/span>/);
});

test('les compteurs suivent leur terme (`definitions`), sans `serrees` qui les rejetterait au bord d’une carte pleine largeur', () => {
  const html = renderSortieForge(ui());
  assert.match(html, /<dl class="definitions">/);
  assert.doesNotMatch(html, /definitions--serrees/);
});
