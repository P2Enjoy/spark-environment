/**
 * @verifies docs/BACKLOG.md#SPK-161 · docs/DAT.md §67.6 (les cinq états, la batterie V1–V12, le mot de passe de
 *           garde), §67.4 (la clé montrée une fois, retapée), §67.10 (l'état vide, la modale « saisie → rapport
 *           → clé ») · docs/DESIGN_SYSTEM_APP.md SPK-DS-10, SPK-DS-17, SPK-DS-26, SPK-DS-56 ·
 *           docs/DESIGN_SYSTEM.md §1.3, §1.5 (la couleur ne porte pas seule), §6.9, §6.13, §6.23, §6.27, §14.6
 *
 * Ce que ces preuves verrouillent : un état ne se dit jamais par sa couleur seule ; une destination dégradée
 * dit POURQUOI et ce qu'il faut faire ; aucun secret n'entre dans la page ; chaque champ a son libellé ; la
 * clé affichée est en lecture seule ; l'engagement d'une modale dit ce qu'il fait.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SAUVEGARDE_VIDE, ETATS, badgeEtat, renderRapport, renderSauvegarde, renderModaleSauvegarde, saisieConfig,
} from './forge-sauvegarde.js';

const VERDICTS_OK = Array.from({ length: 12 }, (_, i) => ({
  code: `V${i + 1}`, titre: `Contrôle ${i + 1}`, etat: 'ok', bloquant: true, cause: null, message: `ligne ${i + 1}`,
  remede: '', brut: '', faits: {},
}));
const RAPPORT_OK = { at: '2026-11-28T10:00:00Z', reussi: true, cause: null, verdicts: VERDICTS_OK };

const CIBLE = {
  state: 'saine', state_since: '2026-11-28T10:00:00Z', state_cause: null, configured: true, forge_uid: 'a'.repeat(32),
  endpoint_url: 'https://s3.exemple.org', region: 'eu-west-3', bucket: 'archives', prefix: 'forge-un',
  addressing: 'path', access_key_id: 'AKIA…', secret_set: true, transport_clair: false,
  key: { id: 'abcdef012345', shown: true, confirmed: true, shown_at: '2026-11-28T10:00:00Z', confirmed_at: '2026-11-28T10:05:00Z' },
  bandwidth_limit_mbit: 0, last_check_at: '2026-11-28T10:00:00Z', next_check_at: '2026-11-28T11:00:00Z',
  last_ok_at: '2026-11-28T10:00:00Z', report: RAPPORT_OK, guard_set: true, guard_set_at: '2026-11-28T09:00:00Z',
  probe_interval_seconds: 3600,
};
const etat = (cible, extra = {}) => ({ ...SAUVEGARDE_VIDE, status: 'ready', cible, alertes: true, ...extra });

// --- les états de la vue -------------------------------------------------------------------------------------

test('chargement et erreur sont des états de la vue, pas un écran vide', () => {
  assert.match(renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'loading' }), /aria-busy="true"/);
  const erreur = renderSauvegarde({ ...SAUVEGARDE_VIDE, status: 'error', error: 'La Forge n’a pas répondu.' });
  assert.match(erreur, /role="alert"/);
  assert.match(erreur, /La Forge n’a pas répondu\./);
});

test('sans destination : un état vide qui nomme ce qui manque et offre la commande — et rien d’autre', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, state: 'non_configuree', configured: false }));
  assert.match(html, /Aucune destination de sauvegarde n’est configurée/);
  assert.match(html, /data-sauvegarde-ouvre="configurer"[^>]*>Configurer la destination/);
  assert.doesNotMatch(html, /Vérifier maintenant|Désactiver|Afficher la clé|Confirmer la clé/);
  assert.match(html, /#\/manuel\/M15/);
  assert.match(html, /<h1 id="titre-sauvegarde">Sauvegarde externe/);
});

test('chaque état porte son LIBELLÉ : la couleur ne le dit pas seule (§1.5)', () => {
  for (const [nom, { libelle }] of Object.entries(ETATS)) {
    assert.match(badgeEtat(nom), new RegExp(libelle));
  }
  assert.match(badgeEtat('inconnu-du-futur'), /inconnu-du-futur/, 'une valeur inconnue a un repli lisible (§14.7)');
});

test('une destination saine : trois sections titrées, les commandes de chacune, la clé confirmée', () => {
  const html = renderSauvegarde(etat(CIBLE));
  for (const titre of ['État', 'Réglages', 'Clé de sauvegarde']) assert.match(html, new RegExp(`<h2[^>]*>${titre}</h2>`));
  assert.doesNotMatch(html, /Clés de lecture/, 'sans insertion, la section Clé ne prétend pas porter des clés de lecture qu\'elle n\'a pas lues');
  assert.match(html, /data-sauvegarde-ouvre="verifier"/);
  assert.match(html, /data-sauvegarde-ouvre="configurer"[^>]*>Modifier la destination/);
  assert.match(html, /data-sauvegarde-desactiver/);
  assert.match(html, /data-sauvegarde-ouvre="reveler"/);
  assert.match(html, /Confirmée/);
  assert.doesNotMatch(html, /Confirmer la clé/, 'une clé confirmée n’offre pas de la confirmer');
  assert.doesNotMatch(html, /class="avertissement"/, 'saine, joignable en TLS, alertes actives : rien à avertir');
});

test('À finaliser : l’avertissement dit pourquoi rien ne part, et la sortie est sur la même ligne', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, state: 'a_finaliser', key: { ...CIBLE.key, confirmed: false, confirmed_at: null } }));
  assert.match(html, /La clé de sauvegarde n’est pas confirmée/);
  assert.match(html, /aucune sauvegarde ne part/);
  assert.match(html, /class="avertissement" role="status"/, 'un avertissement de coquille : role=status, jamais role=alert');
  assert.match(html, /À finaliser/);
  assert.match(html, /Non confirmée/);
  assert.match(html, /data-sauvegarde-ouvre="confirmer"/);
});

test('Dégradée : la cause typée, le remède et « depuis quand » — jamais seulement une pastille rouge', () => {
  const rapport = { ...RAPPORT_OK, reussi: false, cause: 'permission_ecriture', verdicts: [
    ...VERDICTS_OK.slice(0, 5),
    { code: 'V6', titre: 'Écriture', etat: 'echec', bloquant: true, cause: 'permission_ecriture',
      message: 'Ce compte ne peut pas écrire sous ce préfixe.', remede: 'Lui accorder s3:PutObject sur le bucket.',
      brut: 'AccessDenied: Access Denied.', faits: {} },
    ...VERDICTS_OK.slice(6)] };
  const html = renderSauvegarde(etat({ ...CIBLE, state: 'degradee', state_cause: 'permission_ecriture', report: rapport }));
  assert.match(html, /Dégradée/);
  assert.match(html, /Ce compte ne peut pas écrire sous ce préfixe\./);
  assert.match(html, /À faire :<\/strong> Lui accorder s3:PutObject/);
  assert.match(html, /Depuis <time[^>]*>2026-11-28 10:00 UTC/);
  assert.match(html, /<details class="repli"><summary>Message du S3<\/summary>/, 'le message du S3 est replié (SPK-DS-17)');
  assert.match(html, /permission_ecriture/);
});

test('Dégradée par ses envois : le texte dit les trois envois, pas une vérification qui aurait échoué', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, state: 'degradee', state_cause: 'generations' }));
  assert.match(html, /Trois envois de suite ont échoué/);
  assert.match(html, /se rétablira au premier envoi qui réussit/);
  assert.doesNotMatch(html, /La dernière vérification a échoué/);
  assert.match(html, /Depuis <time/);
});

test('Désactivée : les réglages restent, la sonde et la vérification disparaissent, « Réactiver » est offert', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, state: 'desactivee', next_check_at: null }));
  assert.match(html, /Désactivée/);
  assert.match(html, /Aucune : la destination est désactivée\./);
  assert.doesNotMatch(html, /data-sauvegarde-ouvre="verifier"|data-sauvegarde-desactiver/);
  assert.match(html, /data-sauvegarde-ouvre="reactiver"/);
  assert.match(html, /archives/, 'les réglages sont gardés et lisibles');
  assert.doesNotMatch(html, /Aucun canal d’alerte/, 'désactivée : plus rien à surveiller, donc rien à avertir');
});

test('le transport en clair se dit en permanence', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, transport_clair: true, endpoint_url: 'http://127.0.0.1:9000' }));
  assert.match(html, /Transport non chiffré/);
});

test('aucun canal d’alerte actif : l’écran le dit au lieu de laisser croire qu’on sera prévenu (SPK-DS-26)', () => {
  assert.match(renderSauvegarde(etat(CIBLE, { alertes: false })), /Aucun canal d’alerte n’est actif[\s\S]*#\/forge\/alertes/);
  assert.doesNotMatch(renderSauvegarde(etat(CIBLE, { alertes: true })), /Aucun canal d’alerte/);
  assert.doesNotMatch(renderSauvegarde(etat(CIBLE, { alertes: null })), /Aucun canal d’alerte/,
    'non lu : on ne prétend ni l’un ni l’autre');
});

test('la confirmation de désactivation est dans le flux, nomme la conséquence et ouvre le geste gardé', () => {
  const html = renderSauvegarde(etat(CIBLE, { confirmeDesactivation: true }));
  assert.match(html, /role="group" aria-label="Confirmer la désactivation"/);
  assert.match(html, /Plus aucune génération ne partira/);
  assert.match(html, /data-sauvegarde-ouvre="desactiver"/);
  assert.match(html, /data-sauvegarde-annule-desactivation/);
});

// --- aucun secret ----------------------------------------------------------------------------------------------------

test('aucun champ secret n’entre dans la page, même si le serveur en rendait un par erreur', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, secret_key_enc: 'SECRET-SCELLE-XYZ', backup_key_enc: 'CLE-SCELLEE-XYZ',
    guard_hash: 'HASH-XYZ', secret_access_key: 'CLE-SECRETE-XYZ', password: 'MOT-XYZ' }));
  for (const interdit of ['SECRET-SCELLE-XYZ', 'CLE-SCELLEE-XYZ', 'HASH-XYZ', 'CLE-SECRETE-XYZ', 'MOT-XYZ']) {
    assert.ok(!html.includes(interdit), `${interdit} est dans la page`);
  }
  assert.match(html, /Enregistrée — elle ne s’affiche jamais/);
});

test('une valeur venue du serveur est échappée, pas interprétée', () => {
  const html = renderSauvegarde(etat({ ...CIBLE, bucket: '<img src=x onerror=alert(1)>',
    report: { ...RAPPORT_OK, verdicts: [{ ...VERDICTS_OK[0], message: '<script>alert(1)</script>' }] } }));
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

// --- le rapport --------------------------------------------------------------------------------------------------------

test('le rapport est une LISTE (pas un tableau) : une ligne par vérification, son verdict en toutes lettres', () => {
  const html = renderRapport(RAPPORT_OK);
  assert.equal((html.match(/<li>/g) ?? []).length, 12, 'douze vérifications');
  assert.match(html, /<ul class="rapport-liste" aria-label="Vérifications de la destination, de V1 à V12">/);
  assert.doesNotMatch(html, /<table|<th /, 'un tableau rejetait le détail hors de l’écran à 390 px (§8.1)');
  assert.match(html, /<span class="badge badge--success">[\s\S]*OK/);
});

test('dans la modale, le rapport ne garde que ce qui explique : échecs et avertissements, et le compte du reste', () => {
  const rapport = { ...RAPPORT_OK, verdicts: [
    { ...VERDICTS_OK[0], etat: 'avertissement', message: 'Transport non chiffré' },
    ...VERDICTS_OK.slice(1, 3),
    { ...VERDICTS_OK[3], etat: 'echec', cause: 'signature', message: 'La clé secrète ne correspond pas.' },
    ...VERDICTS_OK.slice(4).map((v) => ({ ...v, etat: 'non_execute' })),
  ] };
  const html = renderRapport(rapport, { anomaliesSeulement: true });
  assert.equal((html.match(/<li>/g) ?? []).length, 2);
  assert.match(html, /La clé secrète ne correspond pas/);
  assert.match(html, /10 autres vérifications : OK, non vérifiables ou non exécutées\./);
  assert.match(renderRapport(RAPPORT_OK, { anomaliesSeulement: true }), /Aucune anomalie relevée/);
});

test('un rapport absent se dit, il ne se remplace pas par un tableau vide', () => {
  assert.match(renderRapport(null), /Aucune vérification n’a encore été faite/);
  assert.match(renderRapport({ verdicts: [] }), /Aucune vérification/);
});

test('chaque verdict a son libellé et le message du S3 ne s’affiche que s’il existe', () => {
  const html = renderRapport({ verdicts: [
    { code: 'V10', titre: 'Versionnage', etat: 'non_verifiable', bloquant: false, message: 'm', remede: '', brut: '' },
    { code: 'V12', titre: 'Ce qui ne se vérifie pas', etat: 'information', bloquant: false, message: 'espace libre', remede: '', brut: '' },
    { code: 'V7', titre: 'Relecture', etat: 'non_execute', bloquant: false, message: 'Non exécuté', remede: '', brut: '' },
  ] });
  for (const mot of ['Non vérifiable', 'À savoir', 'Non exécuté']) assert.match(html, new RegExp(mot));
  assert.doesNotMatch(html, /<details/);
});

// --- les modales --------------------------------------------------------------------------------------------------------

const ouvrir = (type, extra = {}, cible = CIBLE) => renderModaleSauvegarde({ type, etape: 'saisie', ...extra }, cible);

test('aucune modale tant qu’aucune n’est ouverte', () => {
  assert.equal(renderModaleSauvegarde(null, CIBLE), '');
  assert.equal(renderModaleSauvegarde({ type: 'inconnue' }, CIBLE), '');
});

test('chaque modale a pour nom accessible le titre de sa section, et un engagement qui dit ce qu’il fait', () => {
  const attendus = {
    configurer: ['Destination de la sauvegarde externe', 'Vérifier et enregistrer'],
    confirmer: ['Confirmer la clé de sauvegarde', 'Confirmer la clé'],
    reveler: ['Clé de sauvegarde', 'Afficher la clé'],
    verifier: ['Vérifier la destination', 'Vérifier maintenant'],
    desactiver: ['Désactiver la sauvegarde externe', 'Désactiver la sauvegarde'],
    reactiver: ['Réactiver la sauvegarde externe', 'Réactiver'],
  };
  for (const [type, [titre, engagement]] of Object.entries(attendus)) {
    const html = ouvrir(type);
    assert.match(html, new RegExp(`<h2[^>]*>${titre}</h2>`), type);
    assert.match(html, new RegExp(`data-engage="sauvegarde"[^>]*>${engagement}<`), type);
    assert.match(html, /aria-labelledby="sauvegarde-titre"/);
  }
});

test('chaque champ de saisie a un libellé relié, et les secrets sont des champs mot de passe', () => {
  for (const type of ['configurer', 'confirmer', 'verifier', 'desactiver', 'reactiver', 'reveler']) {
    const html = ouvrir(type);
    for (const [, id] of html.matchAll(/<(?:input|textarea)[^>]*\sid="([^"]+)"/g)) {
      assert.match(html, new RegExp(`<label for="${id}"`), `${type} : ${id} n’a pas de libellé`);
    }
  }
  const html = ouvrir('configurer');
  assert.match(html, /<input type="password" id="sauv-secret"/);
  assert.match(html, /<input type="password" id="sauv-mot"/);
  assert.match(html, /autocomplete="off"/);
});

test('configurer, première fois : champs vides, mot de passe à poser, clé secrète à saisir', () => {
  const html = ouvrir('configurer', {}, { ...CIBLE, state: 'non_configuree', guard_set: false, secret_set: false });
  assert.match(html, /Aucun mot de passe n’est encore fixé/);
  assert.match(html, /Elle est scellée par la Forge/);
  assert.match(html, /name="endpoint_url"[^>]*value=""/);
});

test('configurer, modification : les réglages préremplis, la clé secrète « inchangée », le mot de passe exigé', () => {
  const html = ouvrir('configurer');
  assert.match(html, /name="bucket"[^>]*value="archives"/);
  assert.match(html, /placeholder="inchangée"/);
  assert.match(html, /Exigé à chaque geste/);
  assert.doesNotMatch(html, /Aucun mot de passe n’est encore fixé/);
});

test('un refus reste DANS la modale avec le rapport, et la saisie reste (sauf les secrets)', () => {
  const rapport = { ...RAPPORT_OK, reussi: false, verdicts: [{ ...VERDICTS_OK[3], code: 'V4', etat: 'echec', cause: 'signature',
    message: 'La clé secrète ne correspond pas.', remede: 'Ressaisir la clé secrète.', brut: 'SignatureDoesNotMatch' }] };
  const html = ouvrir('configurer', { refus: 'La destination ne passe pas la vérification (signature).', rapport,
    saisie: { endpoint_url: 'https://s3.x.org', region: 'eu-west-3', bucket: 'mon-bucket', prefix: '', addressing: 'path', access_key_id: 'AKIAX' } });
  assert.match(html, /role="alert"[\s\S]*ne passe pas la vérification/);
  assert.match(html, /Ce que la vérification a relevé/);
  assert.match(html, /signature/);
  assert.match(html, /name="bucket"[^>]*value="mon-bucket"/);
  assert.doesNotMatch(html, /name="secret_access_key"[^>]*value=/, 'la clé secrète tapée ne revient jamais dans la page');
  assert.doesNotMatch(html, /name="password"[^>]*value=/);
});

test('l’étape « clé » : la clé en lecture seule, une seule fois, et le champ de confirmation', () => {
  const html = ouvrir('configurer', { etape: 'cle', cle: 'ABCD-EFGH-IJKL' });
  assert.match(html, /<textarea id="sauv-cle"[^>]*readonly[^>]*>ABCD-EFGH-IJKL<\/textarea>/, 'multiligne : la clé se lit EN ENTIER');
  assert.match(html, /Valeur définie par la Forge/);
  assert.match(html, /qu’<strong>une fois<\/strong>/);
  assert.match(html, /ailleurs que sur cette Forge/);
  assert.match(html, /name="cle_retapee"/);
  assert.match(html, /à finaliser<\/strong> et aucune sauvegarde ne part/);
  assert.match(html, /data-engage="sauvegarde"[^>]*>Confirmer la clé</);
});

test('« Afficher la clé » : d’abord le mot de passe, puis la clé et un bouton Fermer', () => {
  const avant = ouvrir('reveler');
  assert.match(avant, /journalisé et notifié/);
  assert.match(avant, /name="password"/);
  assert.doesNotMatch(avant, /id="sauv-cle"/);
  const apres = ouvrir('reveler', { etape: 'revelee', cle: 'ABCD-EFGH' });
  assert.match(apres, /<textarea id="sauv-cle"[^>]*readonly[^>]*>ABCD-EFGH<\/textarea>/);
  assert.doesNotMatch(apres, /data-engage=/, 'plus rien à engager : seulement Fermer');
  assert.match(apres, /data-annule-modale="sauvegarde"[^>]*>Fermer</);
  assert.doesNotMatch(apres, /name="password"/);
});

test('« Vérifier maintenant » prévient que la part de 5 Mio part, et « Désactiver » que le geste est notifié', () => {
  assert.match(ouvrir('verifier'), /une part de 5 Mio/);
  assert.match(ouvrir('desactiver'), /journalisée et notifiée/);
  assert.match(ouvrir('reactiver'), /revérifiée/);
});

test('une modale occupée désactive son engagement et dit « Envoi… »', () => {
  assert.match(ouvrir('verifier', { occupee: true }), /disabled[^>]*>Envoi…/);
});

test('saisieConfig lit les champs publics et JAMAIS la clé secrète ni les mots de passe', () => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ endpoint_url: ' https://s3.x.org ', region: 'eu', bucket: 'b', prefix: '',
    addressing: 'virtual', access_key_id: 'AK', secret_access_key: 'SECRET', password: 'MOT' })) f.set(k, v);
  const s = saisieConfig(f);
  assert.deepEqual(Object.keys(s).sort(), ['access_key_id', 'addressing', 'bucket', 'endpoint_url', 'prefix', 'region']);
  assert.equal(s.endpoint_url, 'https://s3.x.org');
  assert.ok(!JSON.stringify(s).includes('SECRET') && !JSON.stringify(s).includes('MOT'));
});


// --- SPK-166 · la section Clé porte les clés de lecture, et la fenêtre sait rendre la modale de récupération -----------------------------------------------

test('la section Clé accueille les clés de lecture insérées, SOUS sa clé — et la modale insérée remplace celle de l\'onglet', () => {
  const cible = { state: 'saine', key: { id: 'abc', confirmed: true, confirmed_at: '2026-11-28T10:00:00Z' }, guard_set: true };
  const etat = { ...SAUVEGARDE_VIDE, status: 'ready', cible, alertes: true, modale: { type: 'recuperer' } };
  const html = renderSauvegarde(etat, { cles: '<div data-test-cles>les clés</div>', modale: '<dialog data-test-modale></dialog>' });
  const cle = html.indexOf('titre-sauvegarde-cle');
  assert.ok(cle > 0 && html.indexOf('data-test-cles') > cle, 'les clés de lecture viennent après le titre de la section Clé');
  assert.match(html, /data-test-modale/);
  assert.doesNotMatch(html, /id="sauvegarde"/, 'une seule modale à la fois : celle de l\'onglet ne se rend pas en plus');
});
