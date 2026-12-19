/**
 * @verifies docs/BACKLOG.md#SPK-213 · docs/DAT.md §17.7 (ce que la console dit
 * avant l'amorçage ; le sort « repris »), §42.7 (le compte rendu) ·
 * docs/DESIGN_SYSTEM.md §1.5 bis (l'écran nomme, le manuel explique), §14.6
 * (états distincts), §1.5 (jamais la couleur seule) · docs/manuel/M6-acces.md
 *
 * Ce que ces preuves gardent : avant le premier amorçage, le compte qui portera
 * l'identité n'est pas fixé, et la section « Identité du Spark » le NOMME — au
 * lieu de montrer `/root/.ssh/id_ed25519` comme s'il était définitif. Et la
 * remise faite par l'amorçage a sa ligne, avec un sort qui n'est ni « installé »
 * ni « inchangé ».
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { IDENTITE_VIDE, renderIdentityPanel } from './spark-identity.js';
import { AMORCAGE_VIDE, renderAmorcage } from './spark-detail.js';

const SPARK = { name: 'crm' };
const PRESENTE = {
  state: 'presente',
  public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJ1YQr7 spark:crm',
  fingerprint: 'SHA256:6EGw/1AFGadCLeO6pkpi6K2X40kw1MIVh9jDK0XT4q8',
  comment: 'spark:crm', key_type: 'ssh-ed25519', path: '/root/.ssh/id_ed25519',
};
const ABSENTE = { state: 'absente', public_key: null, fingerprint: null,
  comment: null, key_type: null, path: '/root/.ssh/id_ed25519' };
const ui = (releve) => ({ ...IDENTITE_VIDE, status: 'pret', releve });

test('avant l’amorçage, une identité PRÉSENTE dit que le compte est provisoire', () => {
  const rendu = renderIdentityPanel(SPARK, ui({ ...PRESENTE, account_settled: false }));
  assert.match(rendu, /<dt>Compte<\/dt>\s*<dd><span class="technique">root<\/span>, jusqu’à l’amorçage<\/dd>/);
  assert.match(rendu, /Un amorçage rootless remet cette clé, inchangée, au compte\s+<span class="technique">spark-docker<\/span>/);
  assert.match(rendu, /<a href="#\/manuel\/M6">Manuel M6 — Cloner un dépôt privé<\/a>/);
  // Le geste reste offert : créer avant d'amorcer n'est plus un piège.
  assert.match(rendu, /Copier la clé publique/);
});

test('avant l’amorçage, une identité ABSENTE nomme le compte à venir et laisse créer', () => {
  const rendu = renderIdentityPanel(SPARK, ui({ ...ABSENTE, account_settled: false }));
  assert.match(rendu, /Le compte qui la portera est fixé par l’amorçage : <span class="technique">root<\/span>, ou\s+<span class="technique">spark-docker<\/span> en rootless\./);
  assert.match(rendu, /data-identite-creer/);
  assert.ok(!/disabled/.test(rendu.match(/<button[^>]*data-identite-creer[^>]*>/)[0]));
});

test('une fois le compte FIXÉ, aucune des deux phrases n’apparaît', () => {
  for (const releve of [{ ...PRESENTE, account_settled: true },
    { ...ABSENTE, account_settled: true }]) {
    const rendu = renderIdentityPanel(SPARK, ui(releve));
    assert.ok(!/jusqu’à l’amorçage/.test(rendu));
    assert.ok(!/fixé par l’amorçage/.test(rendu));
    assert.ok(!/<dt>Compte<\/dt>/.test(rendu));
  }
});

test('un runtime qui ne rend pas le champ ne fait RIEN dire (§14.7)', () => {
  // Un `sparkd` d'avant SPK-213 ne connaît pas `account_settled` : son absence
  // n'est pas « non fixé », c'est « inconnu », et l'écran se tait.
  const rendu = renderIdentityPanel(SPARK, ui({ ...PRESENTE }));
  assert.ok(!/jusqu’à l’amorçage/.test(rendu));
  assert.ok(!/undefined/.test(rendu));
});

test('un Spark ARRÊTÉ reste « illisible », même avant l’amorçage', () => {
  const rendu = renderIdentityPanel(SPARK, ui({ state: 'indisponible',
    path: '/root/.ssh/id_ed25519', account_settled: false }));
  assert.match(rendu, /Identité <strong>illisible<\/strong>/);
  assert.ok(!/fixé par l’amorçage/.test(rendu));
});

test('la remise de l’amorçage a sa ligne et son sort « repris », en toutes lettres', () => {
  const cellule = { name: 'crm', incus_name: 'crm', state: 'running' };
  const rendu = renderAmorcage(cellule, { ...AMORCAGE_VIDE, resultat: {
    changed: true, complete: true, items: [
      { key: 'identite', label: 'identité SSH du compte rootless', state: 'present',
        detail: 'clé de root remise à spark-docker (SHA256:6EGw)',
        action: 'amorcé', outcome: 'repris' },
    ] } });
  assert.match(rendu, /identité SSH du compte rootless/);
  assert.match(rendu, /clé de root remise à spark-docker \(SHA256:6EGw\)/);
  // §1.5 : le sort est ÉCRIT, la couleur l'accompagne.
  assert.match(rendu, /badge--success[^>]*>\s*repris/);
});
