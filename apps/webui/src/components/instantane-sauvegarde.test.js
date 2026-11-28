/**
 * @verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8 (quatre marques, jamais de vert par anticipation ; ✗ engage « Sauvegarder
 *           maintenant » et dit que le geste n'est pas par instantané ; ✓ montre la génération, la date, la taille, la clé et
 *           « Vérifier » ; une coche globale par Spark ; visible dès que la destination est finalisée) · docs/DESIGN_SYSTEM.md §1.5
 *           (la couleur ne porte jamais seule), §6.13 (chargement, erreur) · docs/DESIGN_SYSTEM_APP.md SPK-DS-57
 *
 * Le composant ne calcule aucune marque : ces preuves lui donnent ce que le service rend, et regardent ce qui s'affiche.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SAUVEGARDE_INSTANTANES_VIDE, MARQUES, renderMarque, renderDetailMarque, renderSauvegardeGlobale, delaiDeSuivi,
} from './instantane-sauvegarde.js';

const marque = (mark, detail = {}) => ({ name: 'avant', saved: mark === 'sauvegarde', mark, detail });
const etat = (extra = {}) => ({ ...SAUVEGARDE_INSTANTANES_VIDE, statut: 'ready', ...extra });
const couverture = (extra = {}) => ({
  status: 'a_jour', late_snapshots: 0, snapshots: [{ name: 'avant' }],
  destination: { state: 'saine', visible: true, cause: null, since: null }, current: null, ...extra,
});

// --- la marque : forme, texte, accessibilité — jamais la couleur seule -----------------------------------------------------

test('les quatre marques disent leur état en TEXTE et par la forme de leur icône, la couleur ne porte pas seule', () => {
  for (const [cle, m] of Object.entries(MARQUES)) {
    const html = renderMarque(marque(cle), 'avant', 0, false);
    assert.match(html, new RegExp(m.libelle), `${cle} : le libellé est du texte`);
    assert.match(html, /<svg class="icone-marque"[^>]*aria-hidden="true"/, `${cle} : une icône décorative`);
    assert.match(html, /aria-label="Sauvegarde externe de l’instantané avant : /, `${cle} : le nom accessible dit de quoi il s'agit`);
  }
  assert.notEqual(MARQUES.sauvegarde.icone, MARQUES.non_sauvegarde.icone, 'une coche et une croix : deux formes');
  assert.notEqual(MARQUES.en_cours.icone, MARQUES.sauvegarde.icone);
});

test('seule la marque « sauvegardé » est verte : jamais de vert par anticipation', () => {
  assert.equal(MARQUES.sauvegarde.ton, 'success');
  for (const cle of ['non_sauvegarde', 'en_cours', 'destination_en_panne']) {
    assert.notEqual(MARQUES[cle].ton, 'success', `${cle} n'est pas verte`);
  }
});

test('le bouton annonce son état déplié et le détail qu\'il commande', () => {
  assert.match(renderMarque(marque('sauvegarde'), 'avant', 3, false), /aria-expanded="false"[^>]*aria-controls="sauvegarde-detail-3"/);
  assert.match(renderMarque(marque('sauvegarde'), 'avant', 3, true), /aria-expanded="true"/);
});

test('sans marque (destination non finalisée) rien n\'est rendu', () => {
  assert.equal(renderMarque({ name: 'avant', mark: null, detail: null }, 'avant', 0, false), '');
  assert.equal(renderMarque(undefined, 'avant', 0, false), '');
  assert.equal(renderDetailMarque({ mark: null }, 'avant', 0, etat()), '');
});

test('un nom d\'instantané piégé est échappé partout', () => {
  const piege = '"><img src=x onerror=alert(1)>';
  const html = renderMarque(marque('sauvegarde'), piege, 0, true) + renderDetailMarque(marque('sauvegarde', { generation: 'g1' }), piege, 0, etat());
  assert.doesNotMatch(html, /<img/);
});

// --- ✓ : la génération, la date, la taille, la clé, « Vérifier » ------------------------------------------------------------

test('✓ montre la génération, la date, la taille, l\'identifiant de la clé et « Vérifier » — pas « Sauvegarder maintenant »', () => {
  const html = renderDetailMarque(
    marque('sauvegarde', { generation: 'g20261128T100000Z-abc123', committed_at: '2026-11-28T10:05:09Z', size_encrypted: 5 * 1024 * 1024, key_id: 'cle-0123456789ab' }),
    'avant', 0, etat());
  assert.match(html, /Sauvegardé<\/strong> le <time[^>]*>2026-11-28 10:05 UTC/);
  assert.match(html, /g20261128T100000Z-abc123/);
  assert.match(html, /5(\.0)? ?Mio|5 MiB|5,0 Mio/i, 'la taille est lisible');
  assert.match(html, /cle-0123456789ab/);
  assert.match(html, /data-sauvegarde-verifie[^>]*>Vérifier</);
  assert.doesNotMatch(html, /data-sauvegarde-maintenant/);
  assert.match(html, /l’instantané reste un instantané/, 'le §19.5 : une archive n\'est pas un instantané');
});

test('« Vérifier » est désactivé pendant un geste', () => {
  const html = renderDetailMarque(marque('sauvegarde', { generation: 'g1' }), 'avant', 0, etat({ occupe: true }));
  assert.match(html, /data-sauvegarde-verifie disabled/);
});

test('le résultat d\'une vérification se lit ligne par ligne, et un écart se dit sans la couleur', () => {
  const verification = { ok: false, at: '2026-11-28T11:00:00Z', lines: [
    { code: 'G1', titre: 'Manifeste', etat: 'ok', message: 'Le manifeste est présent.' },
    { code: 'G4', titre: 'Export', etat: 'echec', cause: 'export_absent', message: 'L\'objet d\'export n\'est plus sur le S3.', remede: 'Relancer « Sauvegarder maintenant ».' },
    { code: 'G5', titre: 'Taille', etat: 'non_execute', message: 'Non exécuté : G4.' },
  ] };
  const html = renderDetailMarque(marque('sauvegarde', { generation: 'g1' }), 'avant', 0, etat({ verification }));
  assert.match(html, /Écart constaté/);
  assert.match(html, /aria-label="Vérifications de la sauvegarde, de G1 à G5"/);
  assert.match(html, /G4[\s\S]*Export[\s\S]*Échec[\s\S]*export_absent/);
  assert.match(html, /À faire :<\/strong> Relancer/);
  assert.match(html, /tient toujours cette sauvegarde pour valide/, 'un écart ne contredit pas la marque en silence : l\'écran dit pourquoi elle reste verte');
  const conforme = renderDetailMarque(marque('sauvegarde', { generation: 'g1' }), 'avant', 0,
    etat({ verification: { ok: true, at: '2026-11-28T11:00:00Z', lines: [{ code: 'G1', titre: 'Manifeste', etat: 'ok', message: 'ok' }] } }));
  assert.match(conforme, /Conforme/);
  assert.doesNotMatch(conforme, /tient toujours cette sauvegarde pour valide/, 'conforme : rien à expliquer');
});

test('la vérification n\'est rendue que sous une marque verte', () => {
  const verification = { ok: true, at: '2026-11-28T11:00:00Z', lines: [] };
  assert.doesNotMatch(renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie' }), 'avant', 0, etat({ verification })), /Vérification/);
});

// --- ✗ : pourquoi, et « Sauvegarder maintenant » avec la phrase qui dit que le geste est celui du Spark entier ---------------

test('✗ planifié dit quand elle part, offre « Sauvegarder maintenant » et dit que le geste couvre le Spark entier', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie', next_attempt_at: '2026-11-28T10:10:00Z' }), 'avant', 0, etat());
  assert.match(html, /Planifié\.<\/strong> La sauvegarde part vers <time[^>]*>2026-11-28 10:10 UTC/);
  assert.match(html, /data-sauvegarde-maintenant[^>]*>Sauvegarder maintenant</);
  assert.match(html, /sauvegarde le <strong>Spark entier<\/strong>[\s\S]*pas celui-ci seul/);
});

test('✗ après un échec dit la cause en clair ET typée, le message du serveur tel quel, et la prochaine tentative', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'echec', cause: 'permission_ecriture', message: 'AccessDenied : le compte ne peut pas écrire.', next_attempt_at: '2026-11-28T10:15:00Z', attempts: 2 }), 'avant', 0, etat());
  assert.match(html, /Échec :<\/strong> le S3 refuse l’écriture/);
  assert.match(html, /<span class="technique">permission_ecriture<\/span>/);
  assert.match(html, /AccessDenied : le compte ne peut pas écrire\./);
  assert.match(html, /Prochaine tentative : <time[^>]*>2026-11-28 10:15 UTC/);
});

test('une cause inconnue s\'affiche telle quelle plutôt que d\'être devinée', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'echec', cause: 'cause_nouvelle', message: '', next_attempt_at: null }), 'avant', 0, etat());
  assert.match(html, /cause_nouvelle/);
});

test('✗ faute de place : une attente, pas un échec', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'espace', message: 'Pas assez d\'espace : 3 octets libres, 9 nécessaires.', next_attempt_at: '2026-11-28T10:10:00Z' }), 'avant', 0, etat());
  assert.match(html, /En attente de place/);
  assert.doesNotMatch(html, /Échec/);
  assert.match(html, /3 octets libres/);
});

test('✗ pris pendant une sauvegarde : la suivante le couvrira', () => {
  assert.match(renderDetailMarque(marque('non_sauvegarde', { raison: 'suivant' }), 'avant', 0, etat()), /la suivante le fera/);
});

test('✗ destination désactivée : rien ne part, aucun geste faux, un renvoi vers la Forge', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'desactivee' }), 'avant', 0, etat());
  assert.match(html, /rien ne part/);
  assert.match(html, /href="#\/forge\/sauvegarde"/);
  assert.doesNotMatch(html, /data-sauvegarde-maintenant/, 'un geste qui ne partirait pas ne s\'offre pas');
});

test('✗ aucune demande : l\'écran le dit', () => {
  assert.match(renderDetailMarque(marque('non_sauvegarde', { raison: 'non_demande' }), 'avant', 0, etat()), /Aucune sauvegarde n’est demandée/);
});

// --- en cours et en panne ----------------------------------------------------------------------------------------------------

test('en cours : l\'étape et les octets envoyés, annoncés poliment — jamais un pourcentage', () => {
  const html = renderDetailMarque(marque('en_cours', { generation: 'g1', step: 'envoi', started_at: '2026-11-28T10:30:00Z', attempts: 1 }), 'avant', 0, etat(),
    { courante: { progress: { bytes_sent: 12 * 1024 * 1024 } } });
  assert.match(html, /role="status" aria-live="polite"/);
  assert.match(html, /étape : envoi vers le S3/);
  assert.match(html, /12(\.0)? ?Mio|12 MiB|12,0 Mio/i);
  assert.doesNotMatch(html, /%/, 'l\'estimation est une borne haute : un pourcentage mentirait');
  assert.match(html, /pas de pourcentage/, 'et l\'écran le dit (SPK-DS-26)');
  assert.doesNotMatch(html, /data-sauvegarde-maintenant/, 'rien à demander : elle court');
});

test('en cours sans octets connus : l\'étape seule, sans inventer de mesure', () => {
  const html = renderDetailMarque(marque('en_cours', { step: 'export', started_at: '2026-11-28T10:30:00Z', attempts: 2 }), 'avant', 0, etat());
  assert.match(html, /étape : export du disque\./);
  assert.match(html, /tentative 2/);
  assert.doesNotMatch(html, /envoyés/);
});

test('destination en panne : la cause typée, depuis quand, le lien, et le geste qui peut la rétablir', () => {
  const html = renderDetailMarque(marque('destination_en_panne', { cause: 'connexion', since: '2026-11-28T09:00:00Z' }), 'avant', 0, etat());
  assert.match(html, /Destination dégradée<\/strong> : <span class="technique">connexion<\/span>, depuis <time/);
  assert.match(html, /href="#\/forge\/sauvegarde"/);
  assert.match(html, /data-sauvegarde-maintenant/);
});

// --- ce que le dernier geste a donné -----------------------------------------------------------------------------------------

test('l\'issue d\'un geste se dit à côté de lui : un refus est une alerte, un succès un statut', () => {
  const ok = renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie' }), 'avant', 0, etat({ issue: { ton: 'success', texte: 'Demande envoyée.' } }));
  assert.match(ok, /role="status">Demande envoyée\./);
  const ko = renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie' }), 'avant', 0, etat({ issue: { ton: 'danger', texte: 'La destination n\'est pas saine.' } }));
  assert.match(ko, /role="alert">La destination n&#39;est pas saine\./);
});

test('le détail se ferme, et ses commandes sont de vrais boutons', () => {
  const html = renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie' }), 'avant', 0, etat());
  assert.match(html, /<button type="button" class="bouton bouton--compact" data-sauvegarde-ferme>Fermer<\/button>/);
  assert.match(html, /role="group"/);
});

// --- la coche globale --------------------------------------------------------------------------------------------------------

test('la coche globale : à jour, en retard (N instantanés), jamais sauvegardé — chacune en texte', () => {
  assert.match(renderSauvegardeGlobale(etat({ coverage: couverture({ status: 'a_jour' }) })), /badge--success[^>]*>[\s\S]*À jour/);
  const retard = renderSauvegardeGlobale(etat({ coverage: couverture({ status: 'en_retard', late_snapshots: 1 }) }));
  assert.match(retard, /En retard : 1 instantané non sauvegardé/);
  assert.doesNotMatch(retard, /badge--success/, 'en retard n\'est pas vert');
  assert.match(renderSauvegardeGlobale(etat({ coverage: couverture({ status: 'en_retard', late_snapshots: 3 }) })), /3 instantanés non sauvegardés/);
  const jamais = renderSauvegardeGlobale(etat({ coverage: couverture({ status: 'jamais' }) }));
  assert.match(jamais, /Jamais sauvegardé/);
  assert.doesNotMatch(jamais, /badge--success/);
});

test('un Spark sans instantané n\'est pas « à jour » : il n\'y a rien à sauvegarder, et l\'écran le dit', () => {
  const html = renderSauvegardeGlobale(etat({ coverage: couverture({ status: 'jamais', snapshots: [] }) }));
  assert.match(html, /Rien à sauvegarder : aucun instantané/);
  assert.doesNotMatch(html, /badge--success/);
});

test('la coche globale ne se rend pas tant que la destination n\'est pas finalisée', () => {
  const c = couverture({ destination: { state: 'a_finaliser', visible: false } });
  assert.equal(renderSauvegardeGlobale(etat({ coverage: c })), '');
});

test('une destination dégradée ou désactivée se dit sous la coche, avec le renvoi vers la Forge', () => {
  const degradee = renderSauvegardeGlobale(etat({ coverage: couverture({ destination: { state: 'degradee', visible: true, cause: 'connexion' } }) }));
  assert.match(degradee, /Destination dégradée : <span class="technique">connexion<\/span>/);
  assert.match(degradee, /href="#\/forge\/sauvegarde"/);
  const desactivee = renderSauvegardeGlobale(etat({ coverage: couverture({ destination: { state: 'desactivee', visible: true } }) }));
  assert.match(desactivee, /désactivée : rien ne part/);
});

test('chargement et erreur sont dits (§6.13), l\'erreur sans prétendre que rien n\'est sauvegardé', () => {
  assert.match(renderSauvegardeGlobale(etat({ statut: 'loading' })), /lecture en cours/);
  assert.match(renderSauvegardeGlobale(SAUVEGARDE_INSTANTANES_VIDE), /lecture en cours/);
  const erreur = renderSauvegardeGlobale(etat({ statut: 'error', erreur: 'Le service ne répond pas' }));
  assert.match(erreur, /n’a pas pu être lu : Le service ne répond pas/);
  assert.match(erreur, /role="status"/);
  assert.match(erreur, /ne disent rien de leur sauvegarde/);
});


test('une date absente se dit sans phrase bancale', () => {
  const planifie = renderDetailMarque(marque('non_sauvegarde', { raison: 'planifie', next_attempt_at: null }), 'avant', 0, etat());
  assert.match(planifie, /part dès que la Forge est libre/);
  assert.doesNotMatch(planifie, /inconnue/);
  const echec = renderDetailMarque(marque('non_sauvegarde', { raison: 'echec', cause: 'envoi', message: '', next_attempt_at: null }), 'avant', 0, etat());
  assert.match(echec, /Une nouvelle tentative est prévue/);
});


// --- le rythme du suivi ----------------------------------------------------------------------------------------------------------

test('le suivi : vite quand une sauvegarde court ou qu\'une demande est proche, lentement quand elle attend, jamais sinon', () => {
  const T = Date.parse('2026-11-28T10:00:00Z');
  assert.equal(delaiDeSuivi(null, T), null, 'rien en route : on ne relit pas');
  assert.equal(delaiDeSuivi({ state: 'en_cours' }, T), 3000);
  assert.equal(delaiDeSuivi({ state: 'planifiee', next_attempt_at: '2026-11-28T10:00:30Z' }, T), 3000, 'dans la minute : vite');
  assert.equal(delaiDeSuivi({ state: 'planifiee', next_attempt_at: '2026-11-28T09:59:00Z' }, T), 3000, 'échue : vite');
  assert.equal(delaiDeSuivi({ state: 'planifiee', next_attempt_at: '2026-11-28T10:10:00Z' }, T), 15000, 'dix minutes de calme : lentement');
  assert.equal(delaiDeSuivi({ state: 'echouee', next_attempt_at: '2026-11-28T10:05:00Z' }, T), 15000, 'une reprise lointaine : lentement');
  assert.equal(delaiDeSuivi({ state: 'planifiee', next_attempt_at: null }, T), 3000, 'sans heure connue : vite plutôt que jamais');
  assert.equal(delaiDeSuivi({ state: 'validee' }, T), null);
});
