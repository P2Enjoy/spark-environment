/**
 * @verifies docs/BACKLOG.md#SPK-195 · docs/DAT.md §78.9 (la facette : l'état, les sorties du Spark, le socle,
 *           « Tout le reste est refusé »), §78.5 bis (« Filtrer la sortie » sur un Spark non filtré, confirmé
 *           dans le flux), §78.8 (sur un Spark protégé, refermer et filtrer se confirment en NOMMANT la
 *           protection) · docs/DESIGN_SYSTEM_APP.md SPK-DS-60 · docs/DESIGN_SYSTEM.md §1.5, §6.8, §6.13,
 *           §6.22, §6.23, §6.27, §14.6
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SORTIE_VIDE, renderSortieFacette, renderZoneApercu, ecritureComposable, definitionDe, versOu }
  from './sortie-view.js';

const SOCLE = [
  { id: 'socle-tcp-443', scope: 'forge', protocol: 'tcp', ports: '443', destination: null, label: 'HTTPS', origin: 'seed', created_at: '2026-12-01T10:00:00+00:00' },
  { id: 'socle-icmp', scope: 'forge', protocol: 'icmp', ports: null, destination: null, label: '', origin: 'seed', created_at: '2026-12-01T10:00:00+00:00' },
];
const REGLE = { id: 'r1', scope: 'spark', protocol: 'tcp', ports: '5432', destination: '203.0.113.10/32',
                label: 'Base gérée.', origin: 'suggestion', created_at: '2026-12-01T11:00:00+00:00' };
const egress = (extra = {}) => ({ filtered: true, cell_filtered: true, default: 'reject', socle: SOCLE, rules: [REGLE], ...extra });
const ui = (extra = {}) => ({ ...SORTIE_VIDE, ...extra });

test('illisible : l’écran ne dit ni filtrée ni non filtrée, et ne propose aucun geste', () => {
  const rendu = renderSortieFacette(null, ui());
  assert.match(rendu, /La sortie n’a pas pu être lue/);
  assert.doesNotMatch(rendu, /Filtrée|Non filtrée|data-ouvre="sortie"|data-sortie-filtrer/);
});

test('filtrée : la pastille ET le texte, « Tout le reste est refusé », aucun geste de filtre', () => {
  const rendu = renderSortieFacette(egress(), ui(), { nom: 'crm' });
  assert.match(rendu, /badge--success[^]*Filtrée/);
  assert.match(rendu, /Tout le reste est refusé/);
  assert.doesNotMatch(rendu, /data-sortie-filtrer/);
  assert.doesNotMatch(rendu, /La cellule ne porte pas le filtre/);
});

test('filtrée au registre mais pas dans la cellule : l’écart est DIT', () => {
  const rendu = renderSortieFacette(egress({ cell_filtered: false }), ui(), { nom: 'crm' });
  assert.match(rendu, /La cellule ne porte pas le filtre/);
});

test('non filtrée : neutre, et la pastille porte sa sortie sur la même ligne (§6.8)', () => {
  const rendu = renderSortieFacette(egress({ filtered: false, cell_filtered: false }), ui(), { nom: 'crm' });
  assert.match(rendu, /badge--neutral[^]*Non filtrée[^]*Tout sort : aucun filtre n’est posé sur ce Spark\.[^]*data-sortie-filtrer[^]*Filtrer la sortie/);
  assert.doesNotMatch(rendu, /Tout le reste est refusé/);
});

test('la confirmation du filtre compte ce qui passera et dit ce qui cessera de marcher', () => {
  const rendu = renderSortieFacette(egress({ filtered: false }), ui({ confirmingFiltre: true }), { nom: 'crm' });
  assert.match(rendu, /Filtrer la sortie de « crm » \?/);
  assert.match(rendu, /le socle de la Forge \(2 sorties\)/);
  assert.match(rendu, /et la sortie de ce Spark\./);
  const deux = renderSortieFacette(egress({ filtered: false, rules: [REGLE, { ...REGLE, id: 'r2', ports: '587' }] }),
                                   ui({ confirmingFiltre: true }), { nom: 'crm' });
  assert.match(deux, /et les 2 sorties de ce Spark\./);
  const aucune = renderSortieFacette(egress({ filtered: false, rules: [] }), ui({ confirmingFiltre: true }), { nom: 'crm' });
  assert.match(aucune, /et aucune sortie propre à ce Spark\./);
  assert.match(rendu, /cessera de\s+marcher/);
  assert.match(rendu, /data-sortie-confirme-filtre[^>]*>Filtrer maintenant/);
  assert.doesNotMatch(rendu, /data-sortie-filtrer>/, 'le bouton d’ouverture cède la place à la confirmation');
  assert.doesNotMatch(rendu, /Ce Spark est protégé/);
});

test('les deux confirmations sont SENSIBLES (accent), avec un bouton ordinaire : elles interrompent, ne détruisent pas', () => {
  const filtre = renderSortieFacette(egress({ filtered: false }), ui({ confirmingFiltre: true }), { nom: 'crm' });
  const retrait = renderSortieFacette(egress(), ui({ confirmingRetrait: 'r1' }), { nom: 'crm' });
  for (const rendu of [filtre, retrait]) {
    assert.match(rendu, /class="confirmation confirmation--sensible"/);
    assert.doesNotMatch(rendu, /bouton--destructif|bouton--primaire" data-sortie-confirme/);
  }
});

test('protégé : la confirmation NOMME la protection, qui ne retient pas le geste (§6.23)', () => {
  const filtre = renderSortieFacette(egress({ filtered: false }), ui({ confirmingFiltre: true }), { nom: 'crm', protege: true });
  assert.match(filtre, /Ce Spark est protégé : la protection ne retient pas ce\s+geste/);
  const retrait = renderSortieFacette(egress(), ui({ confirmingRetrait: 'r1' }), { nom: 'crm', protege: true });
  assert.match(retrait, /Refermer la sortie « tcp 5432 203\.0\.113\.10\/32 » \?/);
  assert.match(retrait, /Ce Spark est protégé/);
});

test('une sortie du Spark : la grammaire, la destination en clair, l’étiquette, l’origine, un Retirer nommé', () => {
  const rendu = renderSortieFacette(egress(), ui(), { nom: 'crm' });
  assert.match(rendu, /<span class="technique">tcp 5432 203\.0\.113\.10\/32<\/span>/);
  assert.doesNotMatch(rendu, /vers 203\.0\.113\.10\/32/, 'la destination est dans la ligne : la redire est du bruit');
  assert.match(rendu, /Base gérée\./);
  assert.match(rendu, /proposée depuis la cellule/);
  assert.match(rendu, /aria-label="Retirer la sortie tcp 5432 203\.0\.113\.10\/32"/);
});

test('aucune sortie propre : l’absence est nommée, et « Ajouter une sortie » reste', () => {
  const rendu = renderSortieFacette(egress({ rules: [] }), ui(), { nom: 'crm' });
  assert.match(rendu, /Aucune sortie propre à ce Spark : seul le socle de la Forge s’applique/);
  assert.match(rendu, /data-ouvre="sortie"[^>]*>Ajouter une sortie/);
});

test('le socle se lit, sans aucun geste', () => {
  const rendu = renderSortieFacette(egress(), ui(), { nom: 'crm' });
  const socle = rendu.slice(rendu.indexOf('id="titre-socle"'));
  assert.match(socle, /tcp 443[^]*vers toute adresse[^]*HTTPS/);
  assert.match(socle, /icmp/);
  assert.doesNotMatch(socle, /<button/);
});

test('un refus de geste et une issue relue se disent en tête', () => {
  const refus = renderSortieFacette(egress(), ui({ refusGeste: 'Incus a refusé.' }), { nom: 'crm' });
  assert.match(refus, /role="alert"[^]*Incus a refusé\./);
  const issue = renderSortieFacette(egress(), ui({ issueGeste: 'Sortie ouverte : tcp 587.' }), { nom: 'crm' });
  assert.match(issue, /role="status"[^]*data-sortie-issue[^]*Sortie ouverte : tcp 587\./);
});

test('la modale : quatre champs, les ports cachés pour l’ICMP, un engagement qui nomme l’action', () => {
  const ouverte = renderSortieFacette(egress(), ui({ open: 'neuve' }), { nom: 'crm' });
  assert.match(ouverte, /data-modale="sortie"/);
  for (const id of ['sortie-protocol', 'sortie-ports', 'sortie-destination', 'sortie-label']) {
    assert.match(ouverte, new RegExp(`id="${id}"`));
  }
  assert.match(ouverte, /data-engage="sortie"[^>]*disabled[^>]*>Ouvrir cette sortie|disabled[^>]*data-engage="sortie"/);
  const icmp = renderSortieFacette(egress(), ui({ open: 'neuve', values: { ...SORTIE_VIDE.values, protocol: 'icmp' } }), { nom: 'crm' });
  assert.match(icmp, /data-sortie-ports hidden/);
});

test('l’aperçu : un refus, « déjà ouverte » qui NOMME ce qui ouvre, ou ce qui sera ouvert', () => {
  assert.match(renderZoneApercu(ui({ erreur: 'Le port 0 est hors bornes.' })), /role="alert"[^]*hors bornes/);
  const deja = renderZoneApercu(ui({ apercu: { valid: true, protocol: 'tcp', ports: '443', destination: null,
                                                already_open: true, open_by: SOCLE[0] } }));
  assert.match(deja, /Déjà ouverte<\/strong> par le socle de la Forge[^]*tcp 443[^]*Rien ne serait ajouté/);
  const neuve = renderZoneApercu(ui({ apercu: { valid: true, protocol: 'tcp', ports: '587', destination: null, already_open: false } }));
  assert.match(neuve, /Ouvrira <span class="technique">tcp 587<\/span>\s*vers toute adresse/);
});

test('une écriture n’est composable que validée, et pas déjà ouverte (§6.27)', () => {
  assert.equal(ecritureComposable(ui()), false);
  assert.equal(ecritureComposable(ui({ erreur: 'x' })), false);
  assert.equal(ecritureComposable(ui({ apercu: { already_open: true } })), false);
  assert.equal(ecritureComposable(ui({ apercu: { already_open: false } })), true);
});

test('la saisie devient un corps structuré ; l’ICMP n’envoie pas de port', () => {
  assert.deepEqual(definitionDe({ protocol: 'tcp', ports: ' 587 ', destination: ' ', label: ' SMTP ' }),
    { protocol: 'tcp', ports: '587', destination: null, label: 'SMTP' });
  assert.equal(definitionDe({ protocol: 'icmp', ports: '9', destination: '', label: '' }).ports, null);
});

test('la destination n’est jamais dite deux fois : en clair seulement quand la règle n’en a pas', () => {
  const avec = { id: 'a', protocol: 'tcp', ports: '5432', destination: '203.0.113.10/32', label: '', origin: 'console', created_at: '2026-12-02T10:00:00+00:00' };
  const sans = { ...avec, id: 'b', ports: '587', destination: null };
  assert.equal(versOu(avec), '');
  assert.equal(versOu(sans), 'vers toute adresse');
  // L'aperçu et « déjà ouverte » : pas de « vers 203… » après la ligne, ni de virgule ou d'espace orphelins.
  assert.match(renderZoneApercu({ apercu: { ...avec, already_open: false } }), /Ouvrira <span class="technique">tcp 5432 203\.0\.113\.10\/32<\/span>\./);
  assert.match(renderZoneApercu({ apercu: { ...avec, already_open: false } }, { pour: 'pour tous les Sparks filtrés' }),
    /<\/span> pour tous les Sparks filtrés\./);   // pas de virgule orpheline devant « pour »
  assert.match(renderZoneApercu({ apercu: { ...sans, already_open: false } }, { pour: 'pour tous les Sparks filtrés' }),
    /<\/span> vers toute adresse, pour tous les Sparks filtrés\./);
  assert.match(renderZoneApercu({ apercu: { ...avec, already_open: true, open_by: { ...avec, scope: 'forge' } } }),
    /<\/span>\. Rien ne serait ajouté\./);
});
