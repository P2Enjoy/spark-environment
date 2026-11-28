/**
 * @verifies docs/BACKLOG.md#SPK-139 · docs/DESIGN_SYSTEM_APP.md SPK-DS-36 (le
 *           refus d'un geste de ligne s'affiche dans la ligne) ·
 *           docs/DESIGN_SYSTEM.md §7.1, §9.7
 * @verifies docs/BACKLOG.md#SPK-156 · docs/DAT.md §18.9.3 (pourquoi un certificat
 *           ne vient pas, sous sa route) · docs/DESIGN_SYSTEM_APP.md SPK-DS-43 ·
 *           docs/DESIGN_SYSTEM.md §1.5 bis, §6.13, §14.6 · SPK-DS-08, SPK-DS-17
 * @verifies docs/BACKLOG.md#SPK-130 · docs/DAT.md §18.7 (Caddy et le certificat,
 *           relevés à chaque visite) · docs/DESIGN_SYSTEM.md §6.8, §6.13, §14.6,
 *           §14.7 · docs/DESIGN_SYSTEM_APP.md SPK-DS-34
 * @verifies docs/BACKLOG.md#SPK-112 · docs/DAT.md §18.3 quater (une route sans
 *           TLS le dit, et se corrige d'un geste) · docs/DESIGN_SYSTEM.md §6.8,
 *           §6.24 · docs/DESIGN_SYSTEM_APP.md SPK-DS-31
 * @verifies docs/BACKLOG.md#SPK-49 · docs/DAT.md §39 (les ports publies),
 *           §39.2, §39.3, §39.5
 * @verifies docs/BACKLOG.md#SPK-89 · docs/DAT.md §18.3 ter (la cible d'une route
 *           se corrige : le port et le TLS, jamais le domaine ni le Spark),
 *           §18.5 (l'ecart reste visible)
 * @verifies docs/BACKLOG.md#SPK-149 · docs/DAT.md §38.6.6 (ce qui est écrit est
 *           ce que l'aperçu a montré) · docs/DESIGN_SYSTEM.md §6.27
 * @verifies docs/BACKLOG.md#SPK-153 · docs/DAT.md §38.6.4 (le « www » est une
 *           case, décochée par défaut ; elle entre dans la clé de l'aperçu) ·
 *           docs/DESIGN_SYSTEM.md §6.10 · docs/DESIGN_SYSTEM_APP.md SPK-DS-39
 * @verifies docs/BACKLOG.md#SPK-88 · docs/DAT.md §38.6.4 bis (une recette pose
 *           AUSSI sa route), §38.6.4 ter (un seul gabarit pour trois blocs)
 * @verifies docs/BACKLOG.md#SPK-48 · docs/DAT.md §18.3 bis (le joker, la
 *           preseance du plus specifique, la vue depuis le joker) · §14.7, §14.8
 * @verifies docs/BACKLOG.md#SPK-78 · docs/DAT.md §38.9 (une ecriture DNS se
 *           verifie), §38.9.1 (relire plutot que persister), §38.9.2 (conforme
 *           ne veut pas dire resolu) · docs/DESIGN_SYSTEM.md §14.5
 * @verifies docs/BACKLOG.md#SPK-47 · docs/DAT.md §38 (le DNS entre dans le
 *           perimetre), §38.1.1 (trois etats : sans jeton, refuse, sans zone),
 *           §38.3, §38.4, §38.5 — pour « Pointer le domaine ».
 * @verifies docs/BACKLOG.md#SPK-50 · docs/DAT.md §38.1.1 ·
 *           docs/DESIGN_SYSTEM.md §6.13 (« vide » et « erreur » sont deux
 *           etats), §14.5 (une absence utile est NOMMEE) — le selecteur de
 *           zones porte la raison de son vide.
 * @verifies docs/BACKLOG.md#SPK-21 · docs/DAT.md §26 (les trois surfaces),
 *           §26.2, §26.3, §26.4, §26.5 · §17.2, §18.4, §18.5, §19.3, §19.4 ·
 *           docs/DESIGN_SYSTEM.md §6.19, §6.22, §6.23, §6.24, §14.7
 *
 * Le coeur de l'unite : l'acceptation de perdre des instantanes plus recents
 * n'est offerte qu'APRES le refus du serveur, jamais avant (§26.5).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  renderRoutesPanel, renderKeysPanel, renderSnapshotsPanel,
  renderBlockedRestore, formatDate, ADMIN_VIDE, renderProtectedRevocation, zonePour,
  renderPortsPanel, refusZones, renderEtatDns, renderVerification,
  refusEcritureRecette, renderEtatCaddy, renderEtatCertificat, renderReleveRoutes,
  renderEmission,
  cleApercuRecette, apercuAJour,
} from './spark-admin.js';

const SPARK = { name: 'crm', ipv4_address: '10.77.0.16' };
const ui = (surcharge = {}) => ({ ...ADMIN_VIDE, ...surcharge,
                                  values: { ...ADMIN_VIDE.values, ...(surcharge.values ?? {}) } });

// --- L'ORDRE REFUS PUIS ACCEPTATION (§26.5) ---------------------------------
// C'est la regle a ne pas inverser : une case cochee d'avance le serait par
// habitude, et ferait perdre des instantanes jamais regardes.

const INSTANTANES = [
  { incus_name: 'avant-changement', created_at: '2026-08-19T10:00:00', size_bytes: 0 },
  { incus_name: 'apres-migration', created_at: '2026-08-19T14:30:00', size_bytes: 1024 ** 3 },
];

test("aucune acceptation de perte n'est offerte avant le refus du serveur", () => {
  const sansRefus = renderSnapshotsPanel(SPARK, INSTANTANES, ui());
  assert.ok(!sansRefus.includes('data-accepte-perte'),
    "l'acceptation ne doit exister nulle part tant que le serveur n'a rien refuse");
  assert.ok(!sansRefus.includes('accept_losing_newer'));

  // Meme en pleine confirmation de restauration : la case n'est pas la non plus.
  const enConfirmation = renderSnapshotsPanel(SPARK, INSTANTANES,
    ui({ confirming: { kind: 'snapshot-restore', id: 'avant-changement' } }));
  assert.ok(enConfirmation.includes('data-confirme-restauration'));
  assert.ok(!enConfirmation.includes('data-accepte-perte'),
    'la confirmation ordinaire ne doit pas anticiper la perte des plus recents');
});

test("le refus liste NOMMEMENT les instantanes bloquants, puis offre l'acceptation", () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui({
    refusal: { panel: 'snapshot', snapshot: 'avant-changement',
               message: 'Des instantanés plus récents existent.',
               blocking: ['apres-migration'] },
  }));
  assert.ok(rendu.includes('apres-migration'), 'le bloquant doit etre nomme');
  assert.ok(rendu.includes('data-accepte-perte="avant-changement"'));
  assert.ok(rendu.includes('Restaurer en perdant cet instantané'));
});

test('le decompte des bloquants s’accorde en nombre', () => {
  const un = renderBlockedRestore({ snapshot: 'a', blocking: ['x'] });
  assert.ok(un.includes('Restauration de « a » refusée'), 'le refus nomme SA cible');
  assert.ok(un.includes('1 instantané plus récent serait détruit'));
  const trois = renderBlockedRestore({ snapshot: 'a', blocking: ['x', 'y', 'z'] });
  assert.ok(trois.includes('3 instantanés plus récents seraient détruits'));
  assert.ok(trois.includes('Restaurer en perdant ces 3 instantanés'));
});

test('sans bloquant, le bloc de refus de restauration ne rend rien', () => {
  assert.equal(renderBlockedRestore(null), '');
  assert.equal(renderBlockedRestore({ blocking: [] }), '');
});

// --- INSTANTANES : ce qui confirme et ce qui ne confirme pas (§26.5) --------

test('prendre un instantane ne demande aucune confirmation', () => {
  // Revise avec SPK-33 : la saisie est recueillie par une modale (§6.27). Une
  // modale n'est PAS une confirmation et l'ouvrir n'en tient pas lieu ; ce que
  // ce test verifie — aucun bloc de confirmation pour un geste qui ne detruit
  // rien — est inchange.
  const rendu = renderSnapshotsPanel(SPARK, [], ui({ open: 'snapshot' }));
  assert.ok(rendu.includes('data-modale="snapshot"'));
  assert.ok(!rendu.includes('class="confirmation"'),
    'aucune confirmation pour un geste qui ne detruit rien');
});

test('supprimer et restaurer confirment, en nommant l’instantane', () => {
  const suppression = renderSnapshotsPanel(SPARK, INSTANTANES,
    ui({ confirming: { kind: 'snapshot-delete', id: 'apres-migration' } }));
  assert.ok(suppression.includes('Supprimer « apres-migration » ?'));
  assert.ok(suppression.includes('bouton--destructif'));

  const restauration = renderSnapshotsPanel(SPARK, INSTANTANES,
    ui({ confirming: { kind: 'snapshot-restore', id: 'avant-changement' } }));
  assert.ok(restauration.includes('Restaurer « avant-changement » ?'));
  assert.ok(restauration.includes('Ce qui a été écrit depuis est perdu'));
});

test("l'option stateful n'est jamais proposee (§19.3)", () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui({ open: 'snapshot' }));
  assert.ok(!/stateful/i.test(rendu), 'un bouton qui echoue a l’usage vaut moins que pas de bouton');
});

test('le formulaire enonce que l’instantane consomme le quota (§19.4)', () => {
  const rendu = renderSnapshotsPanel(SPARK, [], ui({ open: 'snapshot' }));
  assert.ok(rendu.includes('consomme le quota disque du Spark'));
});

test('un instantane n’est jamais presente comme une sauvegarde (§19.5)', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui());
  assert.ok(rendu.includes('ne protège ni de la perte du pool'));
  assert.ok(!/sauvegarde du Spark|sauvegarder/i.test(rendu));
});

test('une absence d’instantane est nommee, pas laissee vide', () => {
  assert.ok(renderSnapshotsPanel(SPARK, [], ui()).includes('Aucun instantané.'));
});

// --- ROUTES (§26.3) ---------------------------------------------------------

const ROUTE_APPLIQUEE = { domain: 'crm.example.com', target_port: 8080, tls: 1,
                          applied_at: '2026-08-19T12:00:00' };
const ROUTE_EN_ATTENTE = { domain: 'test.example.com', target_port: 3000, tls: 0,
                           applied_at: null };

test('une route non appliquee s’affiche en accent, jamais en danger (§18.5)', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE], ui());
  assert.ok(rendu.includes('badge--accent'), 'un retard n’est pas une panne');
  assert.ok(!rendu.includes('badge--danger'));
  assert.ok(rendu.includes('non appliquée'));
  assert.ok(rendu.includes('data-reapplique'), 'la reparation doit etre atteignable');
});

test('une route appliquee ne propose pas de reapplication', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui());
  assert.ok(!rendu.includes('data-reapplique'));
  assert.ok(!rendu.includes('non appliquée'));
});

test('reappliquer ne demande aucune confirmation (§6.24)', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE], ui());
  const apresBouton = rendu.slice(rendu.indexOf('data-reapplique'));
  assert.ok(!apresBouton.includes('Confirmer'), 'elle ne detruit rien et n’a aucun parametre');
});

test('retirer une route confirme en nommant le domaine', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE],
    ui({ confirming: { kind: 'route', id: 'crm.example.com' } }));
  assert.ok(rendu.includes('Retirer « crm.example.com » ?'));
  assert.ok(rendu.includes('Ce domaine cessera de répondre'));
  assert.ok(rendu.includes('data-confirme-route="crm.example.com"'));
});

test("le champ de port designe le port DU SPARK, pas celui de l'hote (§26.3)", () => {
  const rendu = renderRoutesPanel(SPARK, [], ui({ open: 'route' }));
  assert.ok(rendu.includes('Port du Spark'));
  assert.ok(rendu.includes('pas celui de la Forge'));
});

test('le formulaire enonce que le TLS depend du DNS (§18.3)', () => {
  // REVISE par SPK-47 : l'ecran disait « Le DNS est exterieur au produit ».
  // C'etait vrai, et c'etait l'obstacle — SPK-12 reste ouvert faute d'un domaine
  // qui resolve. Le produit pilote desormais le DNS (§38), donc la phrase est
  // devenue fausse et l'attente qui la figeait avec elle.
  //
  // Ce que la preuve etablit est INCHANGE, et double : le formulaire dit que
  // l'emission depend de la resolution, et il n'affirme JAMAIS qu'un certificat
  // est emis — l'ecran ne le sait pas.
  const rendu = renderRoutesPanel(SPARK, [], ui({ open: 'route' }));
  assert.ok(rendu.includes('résolve déjà vers'),
    'l’emission depend de la resolution, et le formulaire doit le dire');
  assert.ok(rendu.includes('soumise à la propagation'),
    'poser un enregistrement ne le fait pas resoudre (§38.4)');
  assert.ok(!rendu.includes('Le DNS est extérieur au produit'),
    'cette phrase a cesse d’etre vraie : le produit pilote le DNS (§38)');
  assert.ok(!/certificat actif|TLS actif/i.test(rendu),
    'l’ecran ne sait pas si un certificat est emis, il ne doit pas l’affirmer');
});

test("aucun controle d'unicite du domaine cote interface (§18.4, §26.3)", () => {
  // Le domaine saisi existe deja : le formulaire ne s'y oppose pas, et le
  // bouton reste actif. Le refus vient de la base, en 409.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE],
    ui({ open: 'route', values: { domain: 'crm.example.com', port: 8080, tls: true } }));
  const soumission = rendu.slice(rendu.indexOf('type="submit"'));
  assert.ok(!soumission.slice(0, 120).includes('disabled'),
    'un controle local ne protegerait de rien face a deux consoles simultanees');
  assert.ok(!/déjà utilisé|deja utilise|existe déjà/i.test(rendu));
});

test('une route sans TLS le dit', () => {
  assert.ok(renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE], ui()).includes('sans TLS'));
  assert.ok(!renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui()).includes('sans TLS'));
});

test('une route sans TLS porte sa sortie : « Activer le TLS », sur SA ligne (SPK-112)', () => {
  // §18.3 quater : la pastille seule etait une impasse. Le geste vit sur la
  // ligne qu'il corrige, et nomme le domaine pour le lecteur d'ecran (§10.2).
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE, ROUTE_EN_ATTENTE], ui());
  const lignes = rendu.split('<li>').slice(1);
  const enClair = lignes.find((l) => l.includes('test.example.com'));
  const chiffree = lignes.find((l) => l.includes('crm.example.com'));
  assert.ok(enClair.includes('data-active-tls="test.example.com"'));
  assert.ok(enClair.includes('aria-label="Activer le TLS pour test.example.com">Activer le TLS</button>'));
  assert.ok(!chiffree.includes('data-active-tls'), 'une route deja en TLS n’a rien a activer');
  // La pastille reste NEUTRE : une route en clair peut etre voulue (§18.3).
  assert.ok(enClair.includes('<span class="badge badge--neutral">sans TLS</span>'));
  // Reparateur, sans parametre, reversible : aucune confirmation (§6.24).
  assert.ok(!enClair.includes('class="confirmation'));
});

test('le refus d’« Activer le TLS » se lit dans la section, pas dans une modale fermee (SPK-112)', () => {
  const refuse = renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE],
    ui({ refusal: { panel: 'route-tls', message: 'Le Spark « crm » est protégé.' } }));
  assert.match(refuse, /<div class="refus" role="alert">\s*<p><strong>Le Spark « crm » est protégé\.<\/strong>/);
  assert.ok(!refuse.includes('<dialog'), 'aucune modale n’est ouverte pour le dire');
  // Le refus d'un AUTRE panneau ne s'y affiche pas.
  const autre = renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE],
    ui({ refusal: { panel: 'key', message: 'Refus de clé.' } }));
  assert.ok(!autre.includes('Refus de clé.'));
});

test('une absence de route est nommee', () => {
  assert.ok(renderRoutesPanel(SPARK, [], ui()).includes('Aucune route publique'));
});

// --- CLES (§26.4) -----------------------------------------------------------

const CLE = { label: 'poste-martino', fingerprint: 'SHA256:abc123def' };
const REGISTRE = [CLE, { label: 'ci-runner', fingerprint: 'SHA256:zzz999' }];

test("l'empreinte affichee est celle du serveur, pas un condensat recalcule (§17.2)", () => {
  const rendu = renderKeysPanel(SPARK, { keys: [CLE] }, ui());
  assert.ok(rendu.includes('SHA256:abc123def'));
});

test('le registre ne propose que les cles non deja accordees', () => {
  const rendu = renderKeysPanel(SPARK, { keys: [CLE], registry: REGISTRE }, ui({ open: 'key' }));
  assert.ok(rendu.includes('value="ci-runner"'));
  assert.ok(!rendu.includes('value="poste-martino"'),
    'proposer d’accorder une cle deja accordee serait une commande morte (§1.4)');
});

test('quand le registre n’a rien de neuf a proposer, l’absence est nommee', () => {
  const rendu = renderKeysPanel(SPARK, { keys: [CLE], registry: [CLE] }, ui({ open: 'key' }));
  assert.ok(rendu.includes('aucune clé que ce Spark n’ait déjà'));
  assert.ok(!rendu.includes('<select'));
});

test('revoquer ne confirme pas, mais la DERNIERE cle nomme sa consequence (§26.4)', () => {
  const seule = renderKeysPanel(SPARK, { keys: [CLE] }, ui());
  assert.ok(seule.includes('data-revoque="poste-martino"'));
  assert.ok(!seule.includes('Confirmer'), 'le geste est reversible : confirmer banaliserait');
  assert.ok(seule.includes('fermera ce Spark à tout le monde'));

  const deux = renderKeysPanel(SPARK, { keys: REGISTRE }, ui());
  assert.ok(!deux.includes('fermera ce Spark à tout le monde'),
    'la consequence ne vaut que lorsqu’elle est vraie');
});

test('une absence de cle dit ce qu’elle implique', () => {
  const rendu = renderKeysPanel(SPARK, { keys: [] }, ui());
  assert.ok(rendu.includes('personne ne peut s’y connecter'));
});

test('le fragment ssh_config vient du serveur et n’est pas reconstruit (§17.4)', () => {
  const config = 'Host crm\n    HostName 10.77.0.16\n    User root\n    ProxyJump spark-host\n';
  const rendu = renderKeysPanel(SPARK, { keys: [CLE], sshConfig: { config } }, ui());
  assert.ok(rendu.includes('ProxyJump spark-host'));
  assert.ok(rendu.includes('class="fragment technique"'), 'donnee technique (§3.1)');
  assert.ok(rendu.includes('n’expose jamais son port 22'));
});

test("sans fragment rendu par le serveur, l'ecran n'en invente pas", () => {
  const rendu = renderKeysPanel(SPARK, { keys: [CLE], sshConfig: null }, ui());
  assert.ok(!rendu.includes('ProxyJump'));
});

test("l'oubli d'une cle du registre commun est explicitement hors de cet ecran (§26.1)", () => {
  const rendu = renderKeysPanel(SPARK, { keys: [CLE] }, ui());
  assert.ok(rendu.includes('Retirer une clé du registre commun'));
});

test('le formulaire avertit qu’une cle privee est refusee par le registre (§17.2)', () => {
  const rendu = renderKeysPanel(SPARK, { keys: [], registry: REGISTRE }, ui({ open: 'key' }));
  assert.ok(rendu.includes('Seule une clé publique est acceptée'));
});

// --- CONTRAT D'INTERACTION COMMUN (§26.2) -----------------------------------

test('une seule modale a la fois', () => {
  // Revise avec SPK-33. Les declencheurs ne disparaissent plus : ils restent
  // visibles parce que ce sont EUX qui recoivent le focus a la fermeture, et un
  // declencheur disparu n'aurait rien a qui le rendre (§6.27).
  //
  // Ce qui reste verifie est l'invariant : une modale n'en ouvre pas une autre.
  const etat = ui({ open: 'route' });
  assert.ok(renderRoutesPanel(SPARK, [], etat).includes('<dialog'));
  assert.ok(!renderKeysPanel(SPARK, { keys: [] }, etat).includes('<dialog'));
  assert.ok(!renderSnapshotsPanel(SPARK, [], etat).includes('<dialog'));
});

test('le declencheur reste visible pendant la saisie', () => {
  // Il recoit le focus a la fermeture (§6.27) : le faire disparaitre romprait
  // le contrat.
  const rendu = renderRoutesPanel(SPARK, [], ui({ open: 'route' }));
  assert.ok(rendu.includes('data-ouvre="route"'));
});

test('chaque panneau ferme propose son declencheur', () => {
  assert.ok(renderRoutesPanel(SPARK, [], ui()).includes('data-ouvre="route"'));
  assert.ok(renderKeysPanel(SPARK, { keys: [] }, ui()).includes('data-ouvre="key"'));
  assert.ok(renderSnapshotsPanel(SPARK, [], ui()).includes('data-ouvre="snapshot"'));
});

test('un refus du serveur n’efface pas la saisie (§6.27)', () => {
  const rendu = renderRoutesPanel(SPARK, [], ui({
    open: 'route',
    values: { domain: 'nouveau.example.com', port: 9000, tls: false },
    refusal: { panel: 'route', message: 'Ce domaine est déjà pris.' },
  }));
  assert.ok(rendu.includes('value="nouveau.example.com"'));
  assert.ok(rendu.includes('value="9000"'));
  assert.ok(rendu.includes('Ce domaine est déjà pris.'));
});

test('un refus s’affiche DANS la modale qui l’a recu, et nulle part ailleurs', () => {
  // §6.27 : un refus du serveur s'affiche dans la modale, pres du bouton
  // d'engagement. Une modale qui se refermerait sur un refus ferait perdre la
  // saisie et cacherait la raison.
  const etat = ui({ open: 'route', refusal: { panel: 'route', message: 'Refus de route.' } });
  assert.ok(renderRoutesPanel(SPARK, [], etat).includes('Refus de route.'));
  assert.ok(!renderKeysPanel(SPARK, { keys: [] }, etat).includes('Refus de route.'));
  assert.ok(!renderSnapshotsPanel(SPARK, [], etat).includes('Refus de route.'));
});

test('pendant l’envoi, le point d’engagement est desactive et le dit', () => {
  const rendu = renderRoutesPanel(SPARK, [], ui({ open: 'route', busy: true }));
  assert.ok(rendu.includes('disabled'));
  assert.ok(rendu.includes('Envoi…'));
});

test('le point d’engagement NOMME l’action', () => {
  // « Enregistrer » ne dit pas ce qu'il couvre ; « Declarer la route » le dit.
  assert.ok(renderRoutesPanel(SPARK, [], ui({ open: 'route' })).includes('Déclarer la route'));
  assert.ok(renderSnapshotsPanel(SPARK, [], ui({ open: 'snapshot' })).includes('Prendre l’instantané'));
});

test('le nom accessible de la modale est le TITRE DE LA SECTION', () => {
  // §6.27 : c'est ce qui borne sa portee — une modale ouverte depuis « Routes »
  // ne touche que les routes.
  const rendu = renderRoutesPanel(SPARK, [], ui({ open: 'route' }));
  assert.ok(rendu.includes('aria-labelledby="route-titre"'));
  assert.ok(rendu.includes('id="route-titre">Routes publiques'));
});

test('les valeurs de l’utilisateur sont echappees', () => {
  const rendu = renderRoutesPanel(SPARK, [{ domain: '<script>x</script>', target_port: 1,
                                            tls: 1, applied_at: null }], ui());
  assert.ok(!rendu.includes('<script>'));
  assert.ok(rendu.includes('&lt;script&gt;'));
});

test('formatDate rend un horodatage lisible', () => {
  assert.equal(formatDate('2026-08-19T14:30:00.123456'), '2026-08-19 14:30');
  assert.equal(formatDate(null), '');
});


// --- revoquer traverse un Spark protege, et le NOMME (SPK-34) --------------

test('la confirmation NOMME les Sparks proteges, elle ne les compte pas', () => {
  // §6.23 : « les objets protégés concernés sont NOMMÉS, pas comptés ».
  const html = renderProtectedRevocation({
    label: 'poste-responsable', protected_sparks: ['postgres-dedie', 'crm-production'],
  });
  assert.match(html, /postgres-dedie/);
  assert.match(html, /crm-production/);
  assert.match(html, /2 Sparks protégés/);
});

test("la confirmation dit qu'AUCUNE protection ne sera levee", () => {
  // §35.2 : l'action aboutit sans qu'aucune protection ait a etre levee, et
  // sans en lever aucune. Le taire ferait croire a un desarmement au passage.
  const html = renderProtectedRevocation({ label: 'k', protected_sparks: ['a'] });
  assert.match(html, /Aucune protection ne sera levée/);
});

test("le bouton d'acceptation n'est PAS destructif", () => {
  // §6.23 : revoquer un acces REDUIT un risque. Ne pas employer `danger` parce
  // qu'une action est importante.
  const html = renderProtectedRevocation({ label: 'k', protected_sparks: ['a'] });
  assert.match(html, /data-accepte-protege="k"/);
  assert.ok(!html.includes('bouton--destructif'));
});

test("sans Spark protege, il n'y a AUCUNE confirmation a rendre", () => {
  // §35.5 : « s'il n'y a aucun Spark protégé, il n'y a pas de refus du tout ».
  assert.equal(renderProtectedRevocation({ label: 'k', protected_sparks: [] }), '');
  assert.equal(renderProtectedRevocation(null), '');
});

// --- « Pointer le domaine » (SPK-47, docs/DAT.md §38) -----------------------

const ROUTE_DNS = { domain: 'test.spark.lelabs.tech', target_port: 8080, tls: true,
                    applied_at: '2026-08-20T09:00:00' };
const ZONES = [{ zone: 'lelabs.tech', status: 'active' },
               { zone: 'staging.lelabs.tech', status: 'active' }];

test('un domaine sans zone au compte ne pre-choisit rien', () => {
  assert.equal(zonePour('app.autre.tech', ZONES), '');
});
const dnsUi = (dns = {}, valeurs = {}) => ui({
  open: 'dns',
  dns: { ...ADMIN_VIDE.dns, domain: ROUTE_DNS.domain, configured: true, zones: ZONES, ...dns },
  values: valeurs,
});

test('chaque route porte son propre bouton DNS', () => {
  // Deux routes d'un meme Spark ont deux domaines : un bouton de SECTION ne
  // saurait pas lequel pointer.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS, { ...ROUTE_DNS, domain: 'autre.lelabs.tech' }]);
  assert.equal((rendu.match(/data-dns-route=/g) ?? []).length, 2);
  assert.ok(rendu.includes('data-dns-route="test.spark.lelabs.tech"'));
});

test('la zone la plus SPECIFIQUE est retenue, pas la premiere trouvee', () => {
  // Ecrire « app.staging » dans la zone parente le rendrait invisible : la
  // delegation renvoie a la zone fille (§38.5).
  assert.equal(zonePour('app.staging.lelabs.tech', ZONES), 'staging.lelabs.tech');
  assert.equal(zonePour('test.spark.lelabs.tech', ZONES), 'lelabs.tech');
  assert.equal(zonePour('app.autre.tech', ZONES), '');
  // REVISE le 2026-08-20 : l'apex EST desormais pre-choisi. Le refus d'ecrire a
  // l'apex ayant ete leve (§38.5.1), ne pas pre-choisir la zone d'un site sur le
  // domaine nu obligeait a la chercher a la main dans une liste de quatorze —
  // pour une seule reponse possible. Mesure sur le compte reel.
  assert.equal(zonePour('lelabs.tech', ZONES), 'lelabs.tech');
});

test('le domaine de la modale est en LECTURE SEULE et vient de la route', () => {
  // Le rendre saisissable laisserait pointer un domaine que la Forge ne route
  // pas, donc un domaine qui resoudrait vers un 404.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi());
  const champ = rendu.slice(rendu.indexOf('id="dns-domaine"'));
  assert.ok(champ.slice(0, 200).includes('readonly'));
  assert.ok(rendu.includes('value="test.spark.lelabs.tech"'));
});

test('la modale montre ce qui SERA ecrit, nom relatif compris', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({}, { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' }));
  assert.ok(rendu.includes('Sera écrit'));
  assert.ok(rendu.includes('test.spark'), 'le nom RELATIF a la zone');
  assert.ok(rendu.includes('203.0.113.7'));
  assert.ok(rendu.includes('TTL 300'));
  assert.ok(rendu.includes('Rien d’autre n’est touché dans la zone'));
});

test('une adresse IPv6 annonce un AAAA', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({}, { dns_zone: 'lelabs.tech', dns_address: '2001:bc8:1200::1' }));
  assert.ok(/AAAA\s*\n?\s*→/.test(rendu) || rendu.includes('AAAA'));
});

test('sans jeton, la modale DIT que rien n’est configure et ne montre aucun champ', () => {
  // Une absence de configuration n'est pas une panne : l'ecran doit le dire, et
  // ne pas offrir une saisie qui ne pourrait aboutir (§38.1).
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({ configured: false, reason: 'Aucun jeton DNS sur ce poste.', zones: [] }));
  assert.ok(rendu.includes('Aucun jeton DNS sur ce poste.'));
  assert.ok(!rendu.includes('id="dns-zone"'));
  assert.ok(rendu.includes('jamais sur la Forge'));
});

test('un compte sans zone est NOMME, pas rendu par une liste vide', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({ zones: [] }));
  assert.ok(rendu.includes('aucune zone DNS'));
});

test('la lecture des zones a son etat, distinct de l’absence de jeton', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({ loading: true, configured: null, zones: [] }));
  assert.ok(rendu.includes('Lecture des zones'));
  assert.ok(!rendu.includes('Aucun jeton'));
});

test('ce qui est ECRIT est annonce avec sa propagation, jamais comme « pret »', () => {
  // §38.4 : annoncer « pret » ferait chercher la panne ailleurs pendant toute
  // la duree du TTL.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], ui({
    dns: { ...ADMIN_VIDE.dns, written: {
      type: 'A', fqdn: 'test.spark.lelabs.tech', data: '203.0.113.7',
      propagation: 'Enregistrement écrit. La résolution peut demander jusqu’à 300 secondes.',
    } },
  }));
  assert.ok(rendu.includes('test.spark.lelabs.tech'));
  assert.ok(rendu.includes('écrit chez le fournisseur'));
  assert.ok(rendu.includes('id="dns-ecrit"'),
    'l’annonce d’écriture doit se distinguer de l’avertissement de remplacement');
  assert.ok(rendu.includes('300 secondes'));
  assert.ok(!/domaine (est )?prêt|résout désormais/i.test(rendu));
});

test('un refus du fournisseur s’affiche DANS la modale, sans effacer la saisie', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], ui({
    open: 'dns',
    dns: { ...ADMIN_VIDE.dns, domain: ROUTE_DNS.domain, configured: true, zones: ZONES },
    refusal: { panel: 'dns', message: 'Le fournisseur DNS a refusé (HTTP 403).' },
    values: { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' },
  }));
  assert.ok(rendu.includes('Le fournisseur DNS a refusé (HTTP 403).'));
  assert.ok(rendu.includes('203.0.113.7'), 'la saisie survit au refus (§26.2)');
});

// --- ce qui est deja la (SPK-47 revise, docs/DAT.md §38.5.2) ---------------

test('un remplacement MONTRE la valeur remplacee, pas seulement son existence', () => {
  // §38.5.2 : c'est ce qui remplace le refus d'ecrire a l'apex. On ne retire pas
  // le pouvoir, on montre ce qu'il va faire.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({
    apercu: { effet: 'remplace', apex: false, data: '203.0.113.7',
              current: { data: '198.51.100.1', type: 'A' } },
  }, { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' }));
  assert.ok(rendu.includes('198.51.100.1'), 'la valeur REMPLACEE doit etre lisible');
  assert.ok(rendu.includes('remplacé'));
});

test('un remplacement a l’APEX dit que c’est le domaine NU', () => {
  // Ecraser le nom nu deplace tout ce qui repond sur le domaine, pas un
  // sous-domaine : le geste est permis, il n'est pas anodin (§38.5.1).
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({
    apercu: { effet: 'remplace', apex: true, data: '203.0.113.7',
              current: { data: '198.51.100.1', type: 'A' } },
  }, { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' }));
  assert.ok(/domaine <strong>nu<\/strong>/.test(rendu));
});

test('une valeur DEJA en place le dit, et n’alarme pas', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({
    apercu: { effet: 'inchange', apex: false, data: '203.0.113.7',
              current: { data: '203.0.113.7', type: 'A' } },
  }, { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' }));
  assert.ok(rendu.includes('ne changera rien'));
  assert.ok(!rendu.includes('avertissement'), 'rien a signaler n’est pas un avertissement');
});

test('une pose sur un nom libre le dit', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({
    apercu: { effet: 'pose', apex: false, data: '203.0.113.7', current: null },
  }, { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' }));
  assert.ok(rendu.includes('Rien n’occupe ce nom'));
});

test('tant que la lecture n’a pas eu lieu, l’ecran ne PRETEND rien', () => {
  // Ne pas avoir lu n'est pas « rien n'est la » : afficher « sera pose » avant
  // d'avoir lu serait affirmer ce qu'on ne sait pas (§33.3).
  const enCours = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({ apercuEnCours: true }));
  assert.ok(enCours.includes('Lecture de ce qui est déjà en place'));

  const rien = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({ apercu: null }));
  assert.ok(!rien.includes('Rien n’occupe ce nom'));
  assert.ok(!rien.includes('remplacé'));
});

test('l’apercu de l’APEX s’ecrit « @ », pas un tiret', () => {
  // Un tiret se lit « rien » la ou il faut lire « le domaine lui-meme ».
  const rendu = renderRoutesPanel(SPARK, [{ ...ROUTE_DNS, domain: 'lelabs.tech' }], ui({
    open: 'dns',
    dns: { ...ADMIN_VIDE.dns, domain: 'lelabs.tech', configured: true, zones: ZONES },
    values: { dns_zone: 'lelabs.tech', dns_address: '203.0.113.7' },
  }));
  assert.ok(rendu.includes('@ A'), 'la notation des fichiers de zone');
  assert.ok(!rendu.includes('— A'));
});

// --- le joker et la surcharge (SPK-48, docs/DAT.md §18.3 bis) --------------

const JOKER = { domain: '*.monapi.fr', target_port: 8080, tls: true,
                applied_at: '2026-08-20T09:00:00',
                superseded_by: [{ domain: 'api.monapi.fr', spark_name: 'dedie' }] };

test('un joker MONTRE les noms qui lui sont soustraits, et qui les sert', () => {
  // Sans cette liste, un exploitant qui constate qu'un sous-domaine ne repond
  // pas comme les autres cherche dans la configuration du Spark porteur, ou il
  // n'y a rien a trouver.
  const rendu = renderRoutesPanel(SPARK, [JOKER]);
  assert.ok(rendu.includes('*.monapi.fr'));
  assert.ok(rendu.includes('api.monapi.fr'));
  assert.ok(rendu.includes('dedie'));
  assert.ok(rendu.includes('est servi par le'));
});

test('un joker SANS surcharge n’affiche aucune liste', () => {
  const rendu = renderRoutesPanel(SPARK, [{ ...JOKER, superseded_by: [] }]);
  assert.ok(!rendu.includes('surcharges'));
});

test('une route exacte, qui ne porte pas la cle, ne fait rien apparaitre', () => {
  // §14.7 : une valeur absente ne doit jamais devenir « undefined » a l'ecran.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS]);
  assert.ok(!rendu.includes('undefined'));
  assert.ok(!rendu.includes('surcharges'));
});

test('la liste est IMBRIQUEE sous la route, pas un badge', () => {
  // §14.8 : deux natures differentes se distinguent par la STRUCTURE et pas
  // seulement par la couleur.
  const rendu = renderRoutesPanel(SPARK, [JOKER]);
  assert.ok(/<ul class="surcharges">/.test(rendu));
  assert.ok(!/badge[^"]*">[^<]*api\.monapi\.fr/.test(rendu));
});

test('la prise de pas s’annonce apres une declaration reussie', () => {
  // La declaration a REUSSI : accent, pas danger. Mais le silence produirait une
  // panne cherchee pendant des heures du mauvais cote.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], ui({
    supersedes: { domain: '*.monapi.fr', spark_name: 'general' },
  }));
  assert.ok(rendu.includes('prend'));
  assert.ok(rendu.includes('*.monapi.fr'));
  assert.ok(rendu.includes('general'));
  assert.ok(rendu.includes('id="prise-de-pas"'));
  assert.ok(!rendu.includes('class="refus"'), 'ce n’est pas un refus');
});

test('sans prise de pas, rien ne s’affiche', () => {
  assert.ok(!renderRoutesPanel(SPARK, [ROUTE_DNS]).includes('prise-de-pas'));
});

// --- les ports publiés (SPK-49, docs/DAT.md §39) ---------------------------

const PORT = { public_port: 2525, target_port: 25, protocol: 'tcp',
               note: 'SMTP entrant', applied_at: '2026-08-20T09:00:00' };
const RESERVES = [{ port: 22, reason: 'le sshd de la Forge, seule porte du système' },
                  { port: 443, reason: 'le proxy, qui sert les routes publiques en TLS' }];

test('un port publie se lit avec sa cible, son protocole et sa raison d’etre', () => {
  const rendu = renderPortsPanel(SPARK, [PORT]);
  assert.ok(rendu.includes('2525/tcp'));
  assert.ok(rendu.includes('port 25 du Spark'));
  assert.ok(rendu.includes('SMTP entrant'));
});

test('l’absence de port est NOMMEE, pas rendue par un tableau vide', () => {
  assert.ok(renderPortsPanel(SPARK, []).includes('Aucun port de la Forge'));
});

test('un port NON APPLIQUE se voit — accent, pas danger', () => {
  // C'est un retard, pas une panne : le §18.5 transpose au §39.5.
  const rendu = renderPortsPanel(SPARK, [{ ...PORT, applied_at: null }]);
  assert.ok(rendu.includes('non appliqué'));
  assert.ok(rendu.includes('badge--accent'));
  assert.ok(!rendu.includes('badge--danger'));
});

test('la modale DIT ce que le port fait perdre, et vers quoi se rabattre', () => {
  // §39.3 : publier un port pour une application qui parle HTTP est presque
  // toujours une erreur — on perd le certificat sans rien gagner. Le produit ne
  // l'interdit pas, il le dit.
  const rendu = renderPortsPanel(SPARK, [], ui({ open: 'port' }));
  assert.ok(rendu.includes('perd le'));
  assert.ok(rendu.includes('certificat automatique'));
  assert.ok(rendu.includes('route publique'));
  assert.ok(/messagerie|base de données/.test(rendu));
});

test('la modale ENUMERE les ports reserves et la raison de chacun', () => {
  // « réservé » seul laisserait chercher pourquoi, et un exploitant qui ne sait
  // pas ce qui occupe 443 essaiera de le libérer (§39.5).
  const rendu = renderPortsPanel(SPARK, [], ui({ open: 'port' }), RESERVES);
  assert.ok(rendu.includes('443'));
  assert.ok(rendu.includes('proxy'));
  assert.ok(rendu.includes('sshd'));
});

test('un port de la Forge est annonce comme une ressource de la MACHINE', () => {
  const rendu = renderPortsPanel(SPARK, [], ui({ open: 'port' }));
  assert.ok(rendu.includes('machine'));
  assert.ok(rendu.includes('premier qui le prend'));
});

test('le retrait d’un port se CONFIRME, en nommant le port et l’effet', () => {
  const rendu = renderPortsPanel(SPARK, [PORT],
    ui({ confirming: { kind: 'port', id: 'internet:2525' } }));
  assert.ok(rendu.includes('Retirer le port 2525 ?'));
  assert.ok(rendu.includes('cessera d’être joignable'));
  assert.ok(rendu.includes('bouton--destructif'));
});

test('SPK-111 · un lien privé se lit avec sa portée et l’adresse que ses membres emploient', () => {
  /** @verifies docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.4 · DESIGN_SYSTEM.md §6.22, §6.23 */
  const LIEN = { public_port: 5432, target_port: 5432, protocol: 'tcp', note: 'Postgres du CRM',
                 applied_at: 't', scope: 'backoffice', network: 'backoffice', address: '10.78.1.1:5432' };
  const rendu = renderPortsPanel(SPARK, [PORT, LIEN]);
  assert.match(rendu, /5432\/tcp<\/span> dans « backoffice » → port 5432 du Spark/);
  assert.match(rendu, /ses membres le joignent en <span class="technique">10\.78\.1\.1:5432/);
  assert.match(rendu, /2525\/tcp<\/span> de la Forge → port 25 du Spark/);
  assert.ok(rendu.includes('data-retire-port="internet:2525"'));
  assert.ok(rendu.includes('data-retire-port="backoffice:5432"'));
  const confirme = renderPortsPanel(SPARK, [LIEN], ui({ confirming: { kind: 'port', id: 'backoffice:5432' } }));
  assert.match(confirme, /Retirer le port 5432 de « backoffice » \?/);
  assert.match(confirme, /Les membres du réseau cesseront de le joindre/);
  assert.ok(confirme.includes('data-confirme-port="backoffice:5432"'));
});

test('SPK-111 · la modale offre la portée : Internet, ou un réseau privé avec l’adresse de sa passerelle', () => {
  /** @verifies docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.4 · DESIGN_SYSTEM.md §6.27 */
  const reseaux = [{ name: 'backoffice', cidr: '10.78.1.0/24', gateway: '10.78.1.1' }];
  const rendu = renderPortsPanel(SPARK, [], ui({ open: 'port', values: { scope: 'backoffice' } }), [], reseaux);
  assert.match(rendu, /<select class="controle" id="port-portee" name="scope"/);
  assert.match(rendu, /<option value="internet">Internet — le port de la Forge, joignable de partout/);
  assert.match(rendu, /<option value="backoffice" selected>Réseau privé « backoffice » — ses membres joignent 10\.78\.1\.1:&lt;port&gt;/);
  assert.match(rendu, /Rien n’est publié sur Internet : seuls les\s+membres de « backoffice »/);
  const defaut = renderPortsPanel(SPARK, [], ui({ open: 'port' }), [], reseaux);
  assert.match(defaut, /<option value="internet" selected>/);
  // Sans réseau privé, la portée n'offre qu'Internet — et le geste reste le même.
  assert.ok(!/Réseau privé «/.test(renderPortsPanel(SPARK, [], ui({ open: 'port' }))));
});

test('SPK-111 · les textes de la modale SUIVENT la portée : un lien n’est pas un port de la Forge sur Internet', () => {
  /** @verifies docs/BACKLOG.md#SPK-111 · docs/DAT.md §59.4 · DESIGN_SYSTEM.md §6.27, §14.3 ·
   *            DESIGN_SYSTEM_APP.md SPK-DS-30 — remarque du responsable, 2026-09-18 */
  const reseaux = [{ name: 'backoffice', cidr: '10.78.1.0/24', gateway: '10.78.1.1' }];
  const lien = renderPortsPanel(SPARK, [], ui({ open: 'port', values: { scope: 'backoffice' } }), RESERVES, reseaux);
  assert.match(lien, /<label for="port-public">Port sur le réseau « backoffice »<\/label>/);
  assert.match(lien, /ses membres le joindront en\s+<span class="technique">10\.78\.1\.1:&lt;port&gt;<\/span>/);
  assert.match(lien, /unique que dans ce réseau/);
  assert.ok(!lien.includes('certificat automatique'), 'le certificat du proxy ne concerne pas un lien');
  assert.ok(!/déclarez plutôt une <strong>route publique/.test(lien), 'ni le renvoi vers une route publique');
  assert.match(lien, /Rien n’est publié sur Internet : seuls les\s+membres de « backoffice » joignent ce port/);
  assert.match(lien, /Réservés dans ce réseau : .*443.*proxy.*53<\/span> \(le résolveur du réseau\) et <span class="technique">67<\/span> \(son DHCP\)/);
  assert.ok(!/appartient à la <strong>machine<\/strong>/.test(lien));

  const internet = renderPortsPanel(SPARK, [], ui({ open: 'port' }), RESERVES, reseaux);
  assert.match(internet, /<label for="port-public">Port de la Forge<\/label>/);
  assert.match(internet, /certificat automatique/);
  assert.match(internet, /appartient à la <strong>machine<\/strong>/);
  assert.match(internet, /Réservés sur cette Forge : /);
  assert.ok(!/Port sur le réseau/.test(internet) && !/résolveur du réseau/.test(internet));
});

test('un refus du serveur s’affiche DANS la modale du port', () => {
  const rendu = renderPortsPanel(SPARK, [], ui({
    open: 'port', refusal: { panel: 'port', message: 'Le port 443 est tenu par le proxy.' },
  }));
  assert.ok(rendu.includes('Le port 443 est tenu par le proxy.'));
});

// --- les recettes DNS (SPK-50, docs/DAT.md §38.6) --------------------------

const CATALOGUE = [{
  id: 'site-web', label: 'Site web sur le domaine nu',
  description: 'Fait répondre le domaine lui-même et son « www ».',
  parametres: [{ nom: 'domain', label: 'Domaine', aide: 'Le domaine nu.' },
               { nom: 'address', label: 'Adresse publique de la Forge' }],
  actionsHumaines: [],
}, {
  id: 'relais-transactionnel', label: 'Émission par le relais',
  description: 'ATTENTION : ce sous-domaine ÉMET et NE REÇOIT PAS.',
  parametres: [{ nom: 'domain', label: 'Sous-domaine émetteur' },
               { nom: 'dkim', label: 'Clé publique DKIM', facultatif: true,
                 aide: 'À LIRE dans la console du fournisseur.' }],
  actionsHumaines: ['Le DNS inverse (PTR) ne vit pas dans la zone.'],
}];
const recetteUi = (recettes = {}, valeurs = {}) => ui({
  open: 'recette',
  recettes: { ...ADMIN_VIDE.recettes, catalogue: CATALOGUE,
              zones: [{ zone: 'exemple.tech' }], ...recettes },
  values: valeurs,
});

test('la modale enumere les recettes et decrit celle qui est choisie', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({}, { recette: 'relais-transactionnel' }));
  assert.ok(rendu.includes('Site web sur le domaine nu'));
  assert.ok(rendu.includes('ÉMET et NE REÇOIT PAS'),
    'l’avertissement de la recette doit etre lisible AVANT de l’appliquer');
});

test('les parametres SUIVENT la recette choisie', () => {
  const web = renderRoutesPanel(SPARK, [], recetteUi({}, { recette: 'site-web' }));
  assert.ok(web.includes('data-param="address"'));
  assert.ok(!web.includes('data-param="dkim"'));

  const relais = renderRoutesPanel(SPARK, [], recetteUi({}, { recette: 'relais-transactionnel' }));
  assert.ok(relais.includes('data-param="dkim"'));
  assert.ok(relais.includes('(facultatif)'));
  assert.ok(relais.includes('console du fournisseur'), 'l’aide doit dire OU lire la cle');
});

test('une option à cocher se rend en CASE, décochée tant qu’on ne la demande pas (SPK-153)', () => {
  // SPK-DS-39 : une option qui ajoute des lignes est une case du composant
  // `.case` (§6.10), et le produit ne la coche pas à la place de l'exploitant.
  const catalogue = [{ ...CATALOGUE[0], parametres: [
    CATALOGUE[0].parametres[0],
    { nom: 'www', label: 'Poser aussi le «\u00a0www\u00a0»', aCocher: true,
      aide: 'Un enregistrement et une route de plus.' },
    CATALOGUE[0].parametres[1]] }];
  const rendre = (params) => renderRoutesPanel(SPARK, [], recetteUi({ catalogue },
    { recette: 'site-web', recette_zone: 'exemple.tech', recette_params: params }));

  const vierge = rendre({});
  const caseWww = vierge.match(/<input type="checkbox" id="recette-p-www"[^>]*>/)?.[0];
  assert.ok(caseWww, 'la case est un vrai input de type checkbox');
  assert.ok(caseWww.includes('data-param="www"'), 'elle voyage avec les autres paramètres');
  assert.ok(!caseWww.includes('checked'), 'décochée à l’ouverture');
  assert.ok(caseWww.includes('aria-describedby="recette-p-www-aide"'));
  assert.ok(vierge.includes('id="recette-p-www-aide"'), 'l’aide est associée à la case');
  assert.match(vierge, /<label class="case" for="recette-p-www">/,
               'le libellé étend la cible de la case (§6.10)');
  assert.ok(vierge.indexOf('data-param="domain"') < vierge.indexOf('data-param="www"')
            && vierge.indexOf('data-param="www"') < vierge.indexOf('data-param="address"'),
            'la case suit le champ du nom qu’elle prolonge');

  assert.ok(/id="recette-p-www"[^>]* checked/.test(rendre({ www: true })),
            'cochée quand la saisie dit `true`');
  for (const pasOui of [false, 'true', 'on']) {
    assert.ok(!/id="recette-p-www"[^>]* checked/.test(rendre({ www: pasOui })),
              `« ${pasOui} » ne coche pas : seul \`true\` vaut « oui » pour l’hôte`);
  }
});

test('les actions HUMAINES restantes sont montrees avec la recette', () => {
  // §38.7 : le produit fait sa part et dit precisement ou s'arrete son pouvoir.
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({}, { recette: 'relais-transactionnel' }));
  assert.ok(rendu.includes('ne peut pas faire'));
  assert.ok(rendu.includes('PTR'));
});

test('l’apercu montre CHAQUE ligne, son role et son effet', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    apercu: { label: 'Site web', incomplete: null, records: [
      { name: '', type: 'A', data: '203.0.113.7', role: 'Le domaine lui-même.',
        effet: 'remplace', current: { data: '198.51.100.1' } },
      { name: 'www', type: 'A', data: '203.0.113.7', role: 'Le « www ».', effet: 'pose' },
    ] },
  }, { recette: 'site-web', recette_zone: 'exemple.tech' }));
  assert.ok(rendu.includes('@ A'), 'l’apex se note « @ »');
  assert.ok(rendu.includes('Le domaine lui-même.'));
  // §38.6.4 ter : l'etat prend un badge, aux memes places dans les trois blocs.
  assert.ok(rendu.includes('remplace 198.51.100.1'),
    'la valeur remplacee doit etre LUE dans l’etat');
  assert.ok(rendu.includes('à poser'));
  assert.ok(rendu.includes('recette-ligne__etat'));
});

test('l’apercu montre les ROUTES avant les enregistrements (§38.6.4 bis)', () => {
  // L'ordre affiche est l'ordre REEL : la route d'abord, le DNS ensuite. Montrer
  // l'inverse ferait mal lire un echec.
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    apercu: { label: 'Site web', incomplete: null,
      routes: [{ domain: 'exemple.tech', port: 8080, role: 'Le domaine nu.',
                 etat: 'poser' }],
      records: [{ name: '', type: 'A', data: '203.0.113.7', role: 'Le domaine.',
                  effet: 'pose' }] },
  }, { recette: 'site-web', recette_zone: 'exemple.tech' }));
  assert.ok(rendu.includes('route exemple.tech'));
  assert.ok(rendu.includes('port 8080'));
  assert.ok(rendu.includes('à déclarer'));
  assert.ok(rendu.indexOf('route exemple.tech') < rendu.indexOf('@ A'),
    'la route se lit AVANT l’enregistrement');
});

test('une route deja tenue par un AUTRE Spark est nommee comme telle', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    apercu: { label: 'Site web', incomplete: null,
      routes: [{ domain: 'exemple.tech', port: 8080, role: 'Le domaine nu.',
                 etat: 'occupee', spark: 'vitrine' }],
      records: [] },
  }, { recette: 'site-web', recette_zone: 'exemple.tech' }));
  assert.ok(rendu.includes('tenue par vitrine'));
});

test('une route DEJA en place vers le meme Spark n’est pas un refus', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    apercu: { label: 'Site web', incomplete: null,
      routes: [{ domain: 'exemple.tech', port: 8080, role: 'Le domaine nu.',
                 etat: 'deja' }],
      records: [] },
  }, { recette: 'site-web', recette_zone: 'exemple.tech' }));
  assert.ok(rendu.includes('déjà en place'));
  assert.ok(!rendu.includes('badge--danger'), 'un etat atteint n’est pas un echec');
});

test('une recette INCOMPLETE le dit des l’apercu', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    apercu: { label: 'Relais', records: [],
              incomplete: 'La clé DKIM n’a pas été fournie : SANS SIGNATURE.' },
  }, { recette: 'relais-transactionnel', recette_zone: 'exemple.tech' }));
  assert.ok(rendu.includes('SANS SIGNATURE'));
});

test('le compte rendu rend le sort de CHAQUE ligne, jamais un verdict global', () => {
  // §38.6.3 : un « succes » sur une recette a moitie posee serait le pire des
  // mensonges possibles ici. DESIGN_SYSTEM §6.13 : « resultat partiel » est un
  // etat a traiter.
  const rendu = renderRoutesPanel(SPARK, [], ui({
    recettes: { ...ADMIN_VIDE.recettes, resultat: {
      label: 'Site web', written: 1, failed: 1,
      incomplete: 'Recette incomplète : A www n’a pas été écrit.',
      propagation: 'La résolution peut demander jusqu’à 300 secondes.',
      records: [{ name: '', type: 'A', written: true },
                { name: 'www', type: 'A', written: false, error: 'HTTP 429' }],
    } },
  }));
  assert.ok(rendu.includes('1 écrit(s), 1 en échec'));
  assert.ok(rendu.includes('HTTP 429'));
  assert.ok(rendu.includes('Recette incomplète'));
  assert.ok(rendu.includes('avertissement'), 'un resultat partiel s’annonce en accent');
});

test('une recette ENTIEREMENT ecrite n’est pas presentee comme un avertissement', () => {
  const rendu = renderRoutesPanel(SPARK, [], ui({
    recettes: { ...ADMIN_VIDE.recettes, resultat: {
      label: 'Site web', written: 2, failed: 0, incomplete: null,
      propagation: 'La résolution peut demander jusqu’à 300 secondes.',
      records: [{ name: '', type: 'A', written: true },
                { name: 'www', type: 'A', written: true }],
    } },
  }));
  assert.ok(rendu.includes('2 écrit(s)'));
  assert.ok(!rendu.includes('en échec'));
});

test('tant que la lecture n’a pas eu lieu, l’apercu ne PRETEND rien', () => {
  // `lu` porte la demande en cours : un apercu qui se lit en a TOUJOURS une.
  const enCours = renderRoutesPanel(SPARK, [],
    recetteUi({ chargement: true, lu: 'site-web|exemple.tech|{}' }));
  assert.ok(enCours.includes('Lecture de ce qui est déjà en place'));
  const rien = renderRoutesPanel(SPARK, [], recetteUi());
  assert.ok(!rien.includes('Sera écrit'));
});

test('la lecture des ZONES ne se fait pas passer pour celle de l’apercu', () => {
  // §38.1.1 : les deux lectures portent le meme drapeau `chargement`. Sans
  // garde, la modale annoncait « lecture de ce qui est deja en place » avant
  // meme qu'une zone soit choisie — et le disait en double, le champ « Zone »
  // annoncant deja la sienne.
  const rendu = renderRoutesPanel(SPARK, [],
    recetteUi({ zones: [], chargement: true, lu: null }));
  assert.ok(rendu.includes('Lecture des zones du compte'));
  assert.ok(!rendu.includes('Lecture de ce qui est déjà en place'),
    'une seule lecture est en cours, et l’ecran n’en annonce qu’une');
});

// --- un port n'est PAS un curseur (SPK-59, DESIGN_SYSTEM.md §6.9 bis) -------

test('les ports publies restent des SAISIES, jamais des curseurs', () => {
  // Contre-exemple du §6.9 bis : bornes connues, mais 65 534 crans a l'unite et
  // aucun arrondi possible. Un port se recopie, il ne se fait pas glisser.
  const html = renderPortsPanel(SPARK, [], ui({ open: 'port' }));
  assert.equal(/<input[^>]*type="range"/.test(html), false);
  assert.match(html, /<input[^>]*id="port-public"[^>]*type="number"[^>]*max="65535"/);
});

test('le fragment SSH dit pourquoi il porte un rebond, et renvoie (§1.5 bis)', () => {
  // Le fait QUALIFIE le fragment affiché : sans lui, le « ProxyJump » se lit
  // comme une bizarrerie. C'est le « mot juste » que le §1.5 bis conserve, et
  // le renvoi mène à l'explication au lieu de la recopier.
  const rendu = renderKeysPanel(SPARK,
    { keys: [CLE], sshConfig: { config: 'Host crm\n  ProxyJump forge' } }, ui());
  assert.match(rendu, /n’expose jamais son port 22/);
  assert.match(rendu, /href="#\/manuel\/M6"/);
});

// --- LE VIDE DIT SA RAISON (SPK-47/SPK-50 revises, docs/DAT.md §38.1.1) -----
// Mesure le 2026-09-02 : la cle du poste avait EXPIRE, le fournisseur refusait,
// et le selecteur de zones restait vide SANS un mot. Une liste vide n'est pas
// une reponse.

test('un refus du fournisseur est lu comme tel, pas comme une absence de zones', () => {
  // Le corps d'un 502 ne porte PAS de champ `configured` : c'est exactement ce
  // qu'un `configured === false` laissait passer.
  assert.equal(
    refusZones({ error: 'dns_unavailable',
                 message: 'Le fournisseur DNS a refusé (HTTP 401) : expired' }),
    'Le fournisseur DNS a refusé (HTTP 401) : expired');
});

test('un poste sans jeton garde sa raison propre', () => {
  assert.equal(refusZones({ configured: false, reason: 'Aucun jeton DNS sur ce poste.' }),
    'Aucun jeton DNS sur ce poste.');
});

test('un compte qui n’a REELLEMENT aucune zone n’est pas un refus', () => {
  assert.equal(refusZones({ configured: true, zones: [] }), null);
  assert.equal(refusZones(null), null);
});

test('le selecteur de zones vide PORTE la raison de son vide', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi(
    { zones: [], zonesRefus: 'Le fournisseur DNS a refusé (HTTP 401) : expired' },
    { recette: 'site-web' }));
  assert.ok(rendu.includes('id="recette-zones-vides"'));
  assert.ok(rendu.includes('HTTP 401'), 'le message du fournisseur est rendu TEL QUEL');
  assert.ok(rendu.includes('aria-describedby="recette-zones-vides"'),
    'le champ doit decrire son propre vide');
});

test('un compte sans zone le DIT, et ne prend pas la couleur du refus', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({ zones: [] }, { recette: 'site-web' }));
  assert.ok(rendu.includes('ne porte aucune zone DNS'));
  assert.ok(!rendu.includes('champ__erreur'), 'un fait n’est pas une erreur');
});

test('tant qu’on lit les zones, l’ecran ne conclut PAS a leur absence', () => {
  const rendu = renderRoutesPanel(SPARK, [],
    recetteUi({ zones: [], chargement: true }, { recette: 'site-web' }));
  assert.ok(rendu.includes('Lecture des zones du compte'));
  assert.ok(!rendu.includes('ne porte aucune zone DNS'));
});

test('la raison du vide SURVIT a la remise a zero de l’apercu', () => {
  // C'est le coeur du defaut : `erreur` est remise a null avant chaque
  // relecture d'apercu. Une raison logee la disparaissait au premier
  // changement de recette, et le selecteur redevenait vide et muet.
  const rendu = renderRoutesPanel(SPARK, [], recetteUi(
    { zones: [], zonesRefus: 'Le fournisseur DNS a refusé (HTTP 401) : expired',
      erreur: null, apercu: null },
    { recette: 'site-web' }));
  assert.ok(rendu.includes('HTTP 401'));
});

test('un refus du fournisseur n’envoie PAS poser un jeton qui est deja la', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], ui({
    open: 'dns',
    dns: { ...ADMIN_VIDE.dns, domain: ROUTE_DNS.domain, configured: null, zones: [],
           refus: 'Le fournisseur DNS a refusé (HTTP 401) : expired' },
  }));
  assert.ok(rendu.includes('id="dns-refus"'));
  assert.ok(rendu.includes('HTTP 401'));
  assert.ok(!rendu.includes('Le jeton vit sur ce poste'),
    'conseiller de poser un jeton enverrait chercher au mauvais endroit');
  assert.ok(!rendu.includes('ne porte aucune zone DNS'),
    'un refus n’est pas un compte vide');
});

// --- SPK-78 · L'ETAT DNS D'UNE ROUTE, ET LA VERIFICATION (§38.9) -----------

test('tant que rien n’est relevé, la route n’affiche AUCUN etat', () => {
  // « pas encore su » n'est pas « aucun enregistrement » : afficher un etat
  // avant la lecture ferait croire a un fait mesure.
  assert.equal(renderEtatDns({ etats: {} }, 'crm.exemple.tech'), '');
  assert.equal(renderEtatDns(undefined, 'crm.exemple.tech'), '');
});

test('les quatre etats DNS d’une route se distinguent, et nomment ce qu’ils savent', () => {
  const etats = {
    'a.exemple.tech': { domain: 'a.exemple.tech', etat: 'ici' },
    'b.exemple.tech': { domain: 'b.exemple.tech', etat: 'ailleurs', data: '198.51.100.9' },
    'c.exemple.tech': { domain: 'c.exemple.tech', etat: 'absent', zone: 'exemple.tech' },
    'd.autre.fr': { domain: 'd.autre.fr', etat: 'hors-zone' },
  };
  assert.match(renderEtatDns({ etats }, 'a.exemple.tech'), /DNS ici/);
  const ailleurs = renderEtatDns({ etats }, 'b.exemple.tech');
  assert.match(ailleurs, /198\.51\.100\.9/, 'pointer ailleurs SANS dire ou n’apprend rien');
  assert.match(ailleurs, /badge--danger/, 'le trafic n’arrive pas ici : c’est un defaut');
  assert.match(renderEtatDns({ etats }, 'c.exemple.tech'), /Aucun enregistrement/);
  const dehors = renderEtatDns({ etats }, 'd.autre.fr');
  assert.match(dehors, /hors du compte/);
  assert.ok(!/Aucun enregistrement/.test(dehors),
    'un nom dont la zone est ailleurs n’est pas un oubli');
});

test('la casse d’un domaine ne fait pas perdre son etat', () => {
  const etats = { 'crm.exemple.tech': { domain: 'crm.exemple.tech', etat: 'ici' } };
  assert.match(renderEtatDns({ etats }, 'CRM.Exemple.tech'), /DNS ici/);
});

test('la verification dit ce que la zone PORTE, sans promettre la resolution', () => {
  const rendu = renderVerification({ verification: [
    { name: 'www', type: 'A', etat: 'conforme' },
    { name: '', type: 'A', etat: 'different', trouve: '198.51.100.9' },
    { name: 'vieux', type: 'A', etat: 'absent' },
  ] });
  assert.ok(rendu.includes('des écarts subsistent'));
  assert.ok(rendu.includes('198.51.100.9'), 'la valeur trouvee est NOMMEE');
  assert.ok(rendu.includes('@ A'), 'l’apex se note « @ »');
  assert.ok(rendu.includes('TTL'), '§38.9.2 : conforme ne veut pas dire resolu');
  assert.ok(!/en ligne|résout|prêt/i.test(rendu));
});

test('une verification SANS ecart n’est pas presentee comme un avertissement', () => {
  const rendu = renderVerification({ verification: [
    { name: 'www', type: 'A', etat: 'conforme' }] });
  assert.ok(rendu.includes('chaque ligne est en place'));
  assert.ok(!rendu.includes('avertissement'));
});

test('une relecture IMPOSSIBLE le dit, et ne conclut pas a la conformite', () => {
  const rendu = renderVerification({
    verificationErreur: 'Le fournisseur DNS a refusé (HTTP 401) : expired' });
  assert.ok(rendu.includes('HTTP 401'));
  assert.ok(!/conforme|en place/.test(rendu));
});

test('tant que la relecture court, l’ecran ne conclut RIEN', () => {
  const rendu = renderVerification({ verifieEnCours: true });
  assert.ok(rendu.includes('Relecture de la zone'));
  assert.ok(!/conforme|absent/.test(rendu));
});

// --- SPK-89 · CORRIGER LA CIBLE D'UNE ROUTE (docs/DAT.md §18.3 ter) --------

const ROUTE_A_CORRIGER = { domain: 'crm.exemple.tech', target_port: 8080, tls: 1,
                           applied_at: '2026-09-02T10:00' };

test('chaque route offre de CORRIGER sa cible', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_A_CORRIGER], ui());
  assert.ok(rendu.includes('data-modifie-route="crm.exemple.tech"'));
});

test('la correction porte le port et le TLS, JAMAIS le domaine', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_A_CORRIGER], ui({
    editing: 'crm.exemple.tech',
    values: { route_port: 8080, route_tls: true } }));
  assert.ok(rendu.includes('id="route-edition"'));
  assert.ok(rendu.includes('id="edit-port"'));
  assert.ok(rendu.includes('id="edit-tls"'));
  // Le domaine est MONTRE et non saisissable : le changer ne serait pas une
  // correction mais une autre route.
  assert.ok(/id="edit-domaine"[^>]*readonly/.test(rendu));
  assert.ok(/ne se corrige\s+pas/.test(rendu));
  // Le Spark n'y figure pas du tout : ce geste-la se fait en retirant et en
  // declarant, pour qu'il se voie dans le journal des DEUX.
  assert.ok(!rendu.includes('id="edit-spark"'));
});

test('la correction ANNONCE que la route redevient non appliquee', () => {
  // §18.5 : un succes annonce avant la reprise de Caddy ferait chercher la
  // panne du mauvais cote.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_A_CORRIGER], ui({
    editing: 'crm.exemple.tech', values: { route_port: 9000, route_tls: true } }));
  assert.ok(/non appliquée/.test(rendu));
});

test('un refus de la correction s’affiche DANS sa modale', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_A_CORRIGER], ui({
    editing: 'crm.exemple.tech',
    values: { route_port: 9000, route_tls: true },
    refusal: { panel: 'route-edition', message: '« crm » est protégé.' } }));
  assert.ok(rendu.includes('« crm » est protégé.'));
  assert.ok(rendu.includes('value="9000"'), 'la saisie survit au refus');
});

// --- SPK-88 · LE PORT D'UNE RECETTE (docs/DAT.md §38.6.4 bis) --------------

test('un parametre de PORT se saisit comme un port, avec ses bornes', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({
    catalogue: [{ id: 'site-web', label: 'Site web', description: 'x',
                  parametres: [{ nom: 'port', label: 'Port du Spark', port: true,
                                 defaut: '8080' }],
                  actionsHumaines: [] }],
  }, { recette: 'site-web', recette_zone: 'exemple.tech' }));
  assert.ok(/data-param="port"[^>]*type="number"/.test(rendu));
  assert.ok(/max="65535"/.test(rendu));
});

/** L'état d'un aperçu LU pour ces valeurs-là, et rien en cours (SPK-149). */
const luPour = (values, extra = {}) => ({ lu: cleApercuRecette(values), chargement: false,
                                          ...extra });

test('ecrire une recette a routes SANS apercu est refuse, et le DIT', () => {
  // §38.6.4 bis : sans apercu, on n'ecrirait que le DNS — donc un nom qui pointe
  // vers une Forge qui ne le sert pas. C'est l'ordre que la regle refuse.
  const catalogue = [{ id: 'site-web', label: 'Site web', poseDesRoutes: true }];
  const values = { recette: 'site-web', recette_zone: 'exemple.tech' };
  const refus = refusEcritureRecette({ catalogue, apercu: null, ...luPour(values) }, values);
  assert.match(refus, /déclare des routes/);
  assert.match(refus, /ne le\s+sert pas/);
});

test('une recette SANS route n’exige pas d’apercu', () => {
  const catalogue = [{ id: 'relais', label: 'Relais', poseDesRoutes: false }];
  const values = { recette: 'relais', recette_zone: 'exemple.tech' };
  assert.equal(refusEcritureRecette({ catalogue, apercu: null, ...luPour(values) }, values),
               null);
});

test('l’apercu present leve la garde', () => {
  const catalogue = [{ id: 'site-web', label: 'Site web', poseDesRoutes: true }];
  const values = { recette: 'site-web', recette_zone: 'exemple.tech' };
  assert.equal(refusEcritureRecette(
    { catalogue, apercu: { records: [], routes: [] }, ...luPour(values) }, values), null);
});

// --- SPK-149 · CE QUI EST ÉCRIT EST CE QUE L'APERÇU A MONTRÉ (DAT §38.6.6) -----

test('un aperçu lu pour une AUTRE saisie n’autorise pas l’écriture (SPK-149)', () => {
  // Le défaut mesuré le 2026-10-06 : l'aperçu affiché avait été composé AVANT la
  // saisie du sous-domaine — libellé vide, donc l'apex. L'écriture prenait ses
  // routes, et l'hôte écrivait le DNS de la saisie courante : deux noms.
  const catalogue = [{ id: 'site-web', label: 'Site web', poseDesRoutes: true }];
  const avant = { recette: 'site-web', recette_zone: 'exemple.tech', recette_params: {} };
  const maintenant = { ...avant, recette_params: { domain: 'evoliz-mcp' } };
  const refus = refusEcritureRecette(
    { catalogue, apercu: { records: [], routes: [{ domain: 'exemple.tech' }] },
      ...luPour(avant) }, maintenant);
  assert.match(refus, /aperçu/);
  assert.match(refus, /Vérifiez-le, puis écrivez/);
  assert.equal(apercuAJour({ ...luPour(avant) }, maintenant), false);
});

test('pendant la relecture de l’aperçu, l’écriture attend — même pour SA saisie', () => {
  // `change` part à la perte du focus, donc au clic : la relecture est EN COURS
  // quand le clic arrive, et l'aperçu encore affiché est l'ancien.
  const catalogue = [{ id: 'site-web', label: 'Site web', poseDesRoutes: true }];
  const values = { recette: 'site-web', recette_zone: 'exemple.tech',
                   recette_params: { domain: 'evoliz-mcp' } };
  const refus = refusEcritureRecette(
    { catalogue, apercu: { records: [], routes: [] }, ...luPour(values, { chargement: true }) },
    values);
  assert.match(refus, /aperçu/);
});

test('une recette SANS route n’écrit pas non plus un DNS que l’aperçu n’a pas montré', () => {
  const catalogue = [{ id: 'relais', label: 'Relais', poseDesRoutes: false }];
  const avant = { recette: 'relais', recette_zone: 'exemple.tech',
                  recette_params: { domain: 'noreply' } };
  const maintenant = { ...avant, recette_params: { domain: 'envoi' } };
  assert.match(refusEcritureRecette({ catalogue, apercu: null, ...luPour(avant) }, maintenant),
               /aperçu/);
});

test('la clé d’un aperçu suit la recette, la zone ET chaque paramètre', () => {
  const base = { recette: 'site-web', recette_zone: 'exemple.tech',
                 recette_params: { domain: 'a', port: '8080' } };
  assert.equal(cleApercuRecette(base), cleApercuRecette({ ...base }));
  for (const autre of [{ ...base, recette: 'relais' },
                       { ...base, recette_zone: 'autre.tech' },
                       { ...base, recette_params: { domain: 'b', port: '8080' } },
                       { ...base, recette_params: { domain: 'a', port: '9000' } }]) {
    assert.notEqual(cleApercuRecette(autre), cleApercuRecette(base));
  }
});

test('cocher la case « www » périme l’aperçu : rien ne part sur celui d’avant (SPK-153)', () => {
  // La case ajoute un enregistrement et une route : un aperçu lu sans elle ne
  // montre pas ce qu'une écriture avec elle poserait (§38.6.6).
  const catalogue = [{ id: 'site-web', label: 'Site web', poseDesRoutes: true }];
  const sans = { recette: 'site-web', recette_zone: 'exemple.tech',
                 recette_params: { domain: 'boutique' } };
  const avec = { ...sans, recette_params: { domain: 'boutique', www: true } };
  assert.notEqual(cleApercuRecette(avec), cleApercuRecette(sans));
  assert.equal(apercuAJour({ ...luPour(sans) }, avec), false);
  assert.match(refusEcritureRecette(
    { catalogue, apercu: { records: [], routes: [{ domain: 'boutique.exemple.tech' }] },
      ...luPour(sans) }, avec), /aperçu/);
});

test('une ROUTE refusée compte dans le total des échecs du compte rendu', () => {
  // SPK-88 · §38.6.4 ter, DESIGN_SYSTEM §1.3 (pas de succès simulé).
  //
  // Mesuré au parcours le 2026-09-07 : `failed` ne porte que les
  // enregistrements DNS. Une recette dont une ROUTE est refusée et dont les
  // deux enregistrements passent affichait donc « 2 écrit(s), 0 en échec » —
  // au-dessus d'une ligne rouge « refusée ». Le bloc était bien en
  // avertissement, mais son titre disait l'inverse de ce qu'il surmontait.
  //
  // Un exploitant lit le titre. C'est exactement le « succès sur une recette à
  // moitié posée » que le §38.6.3 nomme comme le pire mensonge possible ici.
  const rendu = renderRoutesPanel(SPARK, [], ui({
    recettes: { ...ADMIN_VIDE.recettes, resultat: {
      label: 'Site web', written: 2, failed: 0, incomplete: null,
      propagation: 'La résolution peut demander jusqu’à 300 secondes.',
      routes: [
        { domain: 'prise.exemple.test', port: 9400, declared: false,
          error: 'Le domaine « prise.exemple.test » est déjà routé vers le '
                 + 'Spark « crm-production ».' },
        { domain: 'www.prise.exemple.test', port: 9400, declared: true },
      ],
      records: [{ name: 'prise', type: 'A', written: true },
                { name: 'www.prise', type: 'A', written: true }],
    } },
  }));
  assert.ok(rendu.includes('2 écrit(s), 1 en échec'),
    'le titre doit compter la route refusée');
  assert.ok(rendu.includes('crm-production'), 'et le refus NOMME toujours le Spark');
  assert.ok(rendu.includes('avertissement'));
});

test('une recette dont TOUT passe, routes comprises, ne dit aucun échec', () => {
  // La symétrie de la preuve ci-dessus : ajouter les routes au compte ne doit
  // pas inventer un échec là où il n'y en a pas.
  const rendu = renderRoutesPanel(SPARK, [], ui({
    recettes: { ...ADMIN_VIDE.recettes, resultat: {
      label: 'Site web', written: 2, failed: 0, incomplete: null,
      propagation: 'La résolution peut demander jusqu’à 300 secondes.',
      routes: [{ domain: 'neuf.exemple.test', port: 8080, declared: true },
               { domain: 'www.neuf.exemple.test', port: 8080, declared: true }],
      records: [{ name: 'neuf', type: 'A', written: true },
                { name: 'www.neuf', type: 'A', written: true }],
    } },
  }));
  assert.ok(rendu.includes('2 écrit(s)'));
  assert.ok(!rendu.includes('en échec'));
});

// --- Une modale qui ne recueille RIEN n'offre pas de l'engager --------------
//
// @verifies docs/DESIGN_SYSTEM.md §6.27 (« une modale qui ne recueille rien
//           n'offre pas de l'engager », arbitré le 2026-09-08), §6.13 (un état
//           vide ne propose une action que si une action existe) ·
//           docs/BACKLOG.md#SPK-47

test('sans jeton, « Pointer le domaine » n’offre PAS de poser l’enregistrement', () => {
  // Le bouton envoyait une écriture sans zone ni adresse, que le serveur
  // refusait. Ce refus n'apprenait rien : il n'y avait rien à écrire.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({ configured: false, reason: 'Aucun jeton DNS n’est configuré.' }));
  assert.match(rendu, /Aucun jeton DNS/);
  assert.ok(!/data-engage="dns"/.test(rendu),
    'aucun point d’engagement là où rien ne peut être composé');
  // La modale reste une modale, et on peut en sortir.
  assert.match(rendu, /data-annule-modale="dns"/);
  assert.match(rendu, /Fermer<\/button>/, 'il n’y a rien à annuler');
});

test('un REFUS du fournisseur n’offre pas davantage d’engager', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS],
    dnsUi({ refus: 'Le fournisseur a refusé le jeton (401).' }));
  assert.match(rendu, /a refusé le jeton/);
  assert.ok(!/data-engage="dns"/.test(rendu));
});

test('un compte SANS ZONE n’offre pas d’engager', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi({ zones: [] }));
  assert.match(rendu, /ne porte aucune zone/);
  assert.ok(!/data-engage="dns"/.test(rendu));
});

test('dès qu’il y a une zone, l’engagement REVIENT', () => {
  // La symétrie : retirer le bouton là où il sert serait le défaut inverse.
  const rendu = renderRoutesPanel(SPARK, [ROUTE_DNS], dnsUi());
  assert.match(rendu, /data-engage="dns"/);
  assert.match(rendu, /Poser l’enregistrement/);
  assert.ok(!/Fermer<\/button>/.test(rendu), 'là où l’on saisit, on ANNULE');
});

test('« Écrire la recette » disparaît quand aucune zone ne peut la recevoir', () => {
  // Même règle, même cause : la modale porte encore ses champs — le choix de la
  // recette —, mais aucune combinaison d'entre eux ne compose une écriture sans
  // zone. Le critère est « une écriture est-elle composable ? », pas « le corps
  // est-il vide ? ».
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({ zones: [] },
    { recette: 'site-web' }));
  assert.match(rendu, /ne porte aucune zone/);
  assert.ok(!/data-engage="recette"/.test(rendu));
  assert.match(rendu, /Fermer<\/button>/);
});

test('un fournisseur qui REFUSE retire aussi l’engagement de la recette', () => {
  const rendu = renderRoutesPanel(SPARK, [],
    recetteUi({ zones: [], zonesRefus: 'Le fournisseur a refusé le jeton (401).' },
              { recette: 'site-web' }));
  assert.match(rendu, /a refusé le jeton/);
  assert.ok(!/data-engage="recette"/.test(rendu));
});

test('avec une zone, la recette s’engage normalement', () => {
  const rendu = renderRoutesPanel(SPARK, [], recetteUi({}, { recette: 'site-web' }));
  assert.match(rendu, /data-engage="recette"/);
  assert.match(rendu, /Écrire la recette/);
});


// --- SPK-130 · §18.7 : Caddy et le certificat, relevés à chaque visite ------

const releve = (routes, surcharge = {}) => ({
  ...ADMIN_VIDE.diagRoutes, probes: 'real', releveA: '2026-09-30T10:42:07+00:00',
  routes, ...surcharge });
const servie = { state: 'served', expected: '10.77.0.16:8080', found: '10.77.0.16:8080',
                 status: 302, reason: null };
const valide = { state: 'valid', issuer: "Let's Encrypt", not_after: '2026-11-29T00:00:00+00:00',
                 days_left: 60, reason: null };

test('SPK-130 : une route servie et un certificat valide se disent, valeurs comprises', () => {
  const diag = releve({ 'crm.example.com': { caddy: servie, certificate: valide } });
  const caddy = renderEtatCaddy(diag, ROUTE_APPLIQUEE);
  assert.match(caddy, /badge--success/);
  assert.match(caddy, /Caddy ici · 302/, 'le statut RELEVÉ est à l’écran');
  const tls = renderEtatCertificat(diag, ROUTE_APPLIQUEE);
  assert.match(tls, /badge--success[^>]*>TLS valide · 60 j/);
  assert.match(tls, /Let&#39;s Encrypt|Let's Encrypt/);
});

test('SPK-130 : chaque état de Caddy a son texte et sa couleur, jamais la couleur seule', () => {
  const cas = [
    [{ ...servie, state: 'silent_stack', status: 502 }, 'badge--danger', /pile muette \(502\)/],
    [{ ...servie, state: 'absent', found: null, status: null }, 'badge--danger', /route absente/],
    [{ ...servie, state: 'other_target', found: '10.77.0.9:8080' }, 'badge--danger',
     /Caddy → 10\.77\.0\.9:8080/],
    [{ ...servie, state: 'not_served', reason: 'route désactivée' }, 'badge--neutral',
     /non servie/],
    [{ ...servie, state: 'unreachable' }, 'badge--danger', /Caddy injoignable/],
    [{ ...servie, state: 'probe_failed', reason: 'timed out' }, 'badge--danger', /sans réponse/],
  ];
  for (const [etat, classe, texte] of cas) {
    const rendu = renderEtatCaddy(releve({ 'crm.example.com': { caddy: etat } }), ROUTE_APPLIQUEE);
    assert.ok(rendu.includes(classe), `${etat.state} → ${classe}`);
    assert.match(rendu, texte);
  }
});

test('SPK-130 : un état inconnu du contrat retombe au neutre, jamais sur « undefined »', () => {
  const rendu = renderEtatCaddy(releve({ 'crm.example.com': { caddy: { state: 'nouveau' } } }),
                                ROUTE_APPLIQUEE);
  assert.match(rendu, /badge--neutral/);
  assert.ok(!rendu.includes('undefined'));
  const tls = renderEtatCertificat(releve({ 'crm.example.com': { certificate: {} } }),
                                   ROUTE_APPLIQUEE);
  assert.ok(!tls.includes('undefined'));
});

test('SPK-130 : chaque état du certificat a son texte et sa couleur', () => {
  const cas = [
    [{ ...valide, state: 'expiring', days_left: 9 }, 'badge--accent', /TLS expire dans 9 j/],
    [{ state: 'invalid', reason: 'unable to get local issuer certificate' }, 'badge--danger',
     /TLS invalide/],
    [{ state: 'missing', reason: 'TLSV1_ALERT_INTERNAL_ERROR' }, 'badge--danger', /TLS absent/],
    [{ state: 'unreachable', reason: 'Connection refused' }, 'badge--danger', /TLS injoignable/],
    [{ state: 'wildcard', reason: 'joker' }, 'badge--neutral', /joker non sondé/],
  ];
  for (const [etat, classe, texte] of cas) {
    const rendu = renderEtatCertificat(releve({ 'crm.example.com': { certificate: etat } }),
                                       ROUTE_APPLIQUEE);
    assert.ok(rendu.includes(classe), `${etat.state} → ${classe}`);
    assert.match(rendu, texte);
  }
  // La raison de la vérification voyage TELLE QUELLE, dans le titre.
  assert.match(renderEtatCertificat(releve({ 'crm.example.com': { certificate: cas[1][0] } }),
                                    ROUTE_APPLIQUEE), /unable to get local issuer certificate/);
});

test('SPK-130 : une route sans TLS n’a pas de badge de certificat', () => {
  const diag = releve({ 'test.example.com': { caddy: servie,
                                              certificate: { state: 'not_applicable' } } });
  assert.equal(renderEtatCertificat(diag, ROUTE_EN_ATTENTE), '');
  assert.ok(renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE], ui({ diagRoutes: diag }))
    .includes('sans TLS'));
});

test('SPK-130 : Réappliquer est offert quand Caddy ne porte pas la route, même « appliquée »', () => {
  for (const state of ['absent', 'other_target']) {
    const diag = releve({ 'crm.example.com': { caddy: { ...servie, state } } });
    const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui({ diagRoutes: diag }));
    assert.ok(rendu.includes('data-reapplique'), `${state} : la pastille porte sa sortie`);
    assert.ok(!rendu.includes('non appliquée'), 'la date, elle, reste exacte');
  }
  const saine = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE],
    ui({ diagRoutes: releve({ 'crm.example.com': { caddy: servie, certificate: valide } }) }));
  assert.ok(!saine.includes('data-reapplique'));
});

test('SPK-130 : pendant le relevé, ni badge ni ancien état — une ligne qui le dit', () => {
  const diag = { ...ADMIN_VIDE.diagRoutes, chargement: true,
                 routes: { 'crm.example.com': { caddy: servie, certificate: valide } } };
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui({ diagRoutes: diag }));
  assert.ok(!rendu.includes('Caddy ici'), 'un relevé en cours n’affiche pas le précédent');
  assert.match(rendu, /role="status"[^>]*>Relevé de Caddy et des certificats…/);
});

test('SPK-130 : un relevé impossible se DIT, une fois, et n’invente aucun badge', () => {
  const diag = { ...ADMIN_VIDE.diagRoutes, erreur: 'Aucun tunnel ouvert vers « prod ».' };
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui({ diagRoutes: diag }));
  assert.match(rendu, /Caddy et certificats non vérifiés : Aucun tunnel ouvert/);
  assert.ok(!rendu.includes('Caddy ici') && !rendu.includes('TLS valide'));
});

test('SPK-130 : des sondes factices se disent factices', () => {
  const rendu = renderReleveRoutes(releve({}, { probes: 'fake' }));
  assert.match(rendu, /relevés à /);
  assert.match(rendu, /Sondes factices/);
  assert.ok(!renderReleveRoutes(releve({})).includes('factices'));
});

test('SPK-130 : Revérifier n’apparaît que s’il y a des routes à relever', () => {
  assert.ok(renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui()).includes('data-reverifie-routes'));
  assert.ok(!renderRoutesPanel(SPARK, [], ui()).includes('data-reverifie-routes'));
});

// --- SPK-156 · §18.9 : pourquoi un certificat ne vient pas -------------------

const heureFr = (iso) => new Date(iso).toLocaleTimeString('fr-FR');
// L'état relevé pendant l'incident du 2026-10-11, tel que sparkd le rend.
const enEchec = {
  state: 'failing', since: '2026-09-30T10:19:25+00:00',
  last_attempt_at: '2026-09-30T10:22:49+00:00', next_retry_at: '2026-09-30T10:24:59+00:00',
  challenges: [
    { type: 'http-01', at: '2026-09-30T10:20:45+00:00', address: '203.0.113.50',
      error: '203.0.113.50: Error reading HTTP response body' },
    { type: 'tls-alpn-01', at: '2026-09-30T10:20:48+00:00', address: '203.0.113.50',
      error: '203.0.113.50: remote error: tls: internal error' }],
  issuers: [{ issuer: 'acme-v02.api.letsencrypt.org-directory', name: "Let's Encrypt",
              at: '2026-09-30T10:22:59+00:00',
              error: 'HTTP 429 urn:ietf:params:acme:error:rateLimited - too many failed '
                + 'authorizations (5) for "crm.example.com" in the last 1h0m0s' }],
  rate_limited_until: '2026-09-30T10:31:34+00:00',
};
const absent = { state: 'missing', reason: 'TLSV1_ALERT_INTERNAL_ERROR' };

test('SPK-156 : une émission en échec se lit sous sa route, datée, en accent', () => {
  const diag = releve({ 'crm.example.com': { caddy: servie, certificate: absent,
                                             issuance: enEchec } });
  const rendu = renderEmission(diag, ROUTE_APPLIQUEE);
  assert.match(rendu, /class="avertissement emission"/, 'un défaut constaté : l’accent (SPK-DS-08)');
  assert.ok(!rendu.includes('class="refus'), 'jamais le rouge d’un refus');
  assert.ok(rendu.includes(`Émission du certificat en échec depuis ${heureFr(enEchec.since)}`));
  assert.ok(rendu.includes(`dernière tentative à ${heureFr(enEchec.last_attempt_at)}`));
  assert.ok(rendu.includes(`prochaine vers ${heureFr(enEchec.next_retry_at)}`));
});

test('SPK-156 : l’adresse jointe se dit une fois, avec la date de la validation refusée', () => {
  const rendu = renderEmission(releve({ 'crm.example.com': { issuance: enEchec } }),
                               ROUTE_APPLIQUEE);
  assert.equal(rendu.split('203.0.113.50</span>').length - 1, 1, 'une seule fois, deux validations');
  assert.ok(rendu.includes(`dernière validation refusée à ${heureFr('2026-09-30T10:20:48+00:00')}`));
});

test('SPK-156 : la limite de débit et l’erreur de l’émetteur, telle quelle et repliée', () => {
  const rendu = renderEmission(releve({ 'crm.example.com': { issuance: enEchec } }),
                               ROUTE_APPLIQUEE);
  assert.ok(rendu.includes(`Let&#39;s Encrypt a limité ce nom jusqu’à ${heureFr(enEchec.rate_limited_until)}`)
    || rendu.includes(`Let's Encrypt a limité ce nom jusqu’à ${heureFr(enEchec.rate_limited_until)}`));
  assert.match(rendu, /class="technique emission__erreur"[^>]*>HTTP 429 urn:ietf:params:acme:error:rateLimited/);
  assert.match(rendu, /href="#\/manuel\/M7"/, 'le pourquoi est au manuel (§1.5 bis)');
  assert.ok(!rendu.includes('<button'), 'aucun geste de la console ne lève une limite');
});

test('SPK-156 : sans annonce, ni adresse, ni limite, rien n’est inventé', () => {
  const nu = { ...enEchec, next_retry_at: null, rate_limited_until: null,
               challenges: [{ type: 'http-01', at: enEchec.since, address: null,
                              error: 'DNS problem: NXDOMAIN' }] };
  const rendu = renderEmission(releve({ 'crm.example.com': { issuance: nu } }), ROUTE_APPLIQUEE);
  assert.ok(!rendu.includes('prochaine'));
  assert.ok(!rendu.includes('a joint'));
  assert.ok(!rendu.includes('limité'));
  assert.ok(!rendu.includes('undefined') && !rendu.includes('null'));
});

test('SPK-156 : une date d’un autre jour porte son jour', () => {
  const hier = { ...enEchec, since: '2026-09-29T08:00:00+00:00' };
  const rendu = renderEmission(releve({ 'crm.example.com': { issuance: hier } }), ROUTE_APPLIQUEE);
  assert.ok(rendu.includes(new Date(hier.since).toLocaleDateString('fr-FR',
    { day: 'numeric', month: 'long' })), 'sans son jour, hier se lirait aujourd’hui');
});

test('SPK-156 : rien sous une route saine, en clair, ou pendant un relevé', () => {
  for (const issuance of [{ state: 'ok', obtained_at: enEchec.since }, { state: 'none' },
                          { state: 'pending' }, undefined]) {
    assert.equal(renderEmission(releve({ 'crm.example.com': { issuance } }), ROUTE_APPLIQUEE), '');
  }
  const enCours = { ...ADMIN_VIDE.diagRoutes, chargement: true,
                    routes: { 'crm.example.com': { issuance: enEchec } } };
  assert.equal(renderEmission(enCours, ROUTE_APPLIQUEE), '');
});

test('SPK-156 : le bloc est rendu DANS la ligne de sa route', () => {
  const diag = releve({ 'crm.example.com': { caddy: servie, certificate: absent,
                                             issuance: enEchec } });
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui({ diagRoutes: diag }));
  const ligne = rendu.slice(rendu.indexOf('crm.example.com'));
  assert.ok(ligne.indexOf('emission') < ligne.indexOf('</li>'));
});

test('SPK-156 : un journal d’émission illisible se dit une fois, sur la ligne du relevé', () => {
  const diag = releve({}, { journalEmission: { readable: false, reason: 'Permission denied' } });
  assert.match(renderReleveRoutes(diag),
    /Journal d’émission de Caddy illisible : Permission denied\./);
  assert.ok(!renderReleveRoutes(releve({}, { journalEmission: { readable: true, reason: null } }))
    .includes('illisible'));
});

test('SPK-156 : une erreur venue de l’autorité est échappée', () => {
  const piege = { ...enEchec, issuers: [{ ...enEchec.issuers[0], error: '<img src=x onerror=1>' }] };
  const rendu = renderEmission(releve({ 'crm.example.com': { issuance: piege } }), ROUTE_APPLIQUEE);
  assert.ok(!rendu.includes('<img'));
});

test('SPK-130 : une raison venue du réseau est échappée', () => {
  const diag = releve({ 'crm.example.com': { caddy: { ...servie, state: 'probe_failed',
                                                      reason: '<img src=x onerror=1>' } } });
  const rendu = renderEtatCaddy(diag, ROUTE_APPLIQUEE);
  assert.ok(!rendu.includes('<img'));
});


// --- SPK-139 · SPK-DS-36 : le refus d'un geste de ligne, dans la ligne --------

/** La ligne `<li>` d'une route, telle que rendue. */
function ligneDe(rendu, domaine) {
  // SPK-179 : le domaine est un lien (ou du texte, pour un joker) ; la ligne se
  // retrouve par son nom, quel que soit le balisage qui le porte.
  const debut = rendu.search(new RegExp(
    `<li>(<span class="technique">|<a class="technique lien-externe"[^>]*>)${domaine.replace(/[.*]/g, '\\$&')}`));
  assert.ok(debut >= 0, `la ligne de ${domaine} est rendue`);
  return rendu.slice(debut, rendu.indexOf('</li>', debut));
}

const REFUS_PROTEGE = 'Le Spark « crm » est protégé : levez la protection avant ce geste.';

test('le refus de « Retirer la route » s’affiche dans SA ligne, modale fermée', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE, ROUTE_EN_ATTENTE], ui({
    open: null,
    refusal: { panel: 'route-ligne', target: 'crm.example.com', message: REFUS_PROTEGE } }));
  const ligne = ligneDe(rendu, 'crm.example.com');
  assert.match(ligne, /class="refus" role="alert"/);
  assert.ok(ligne.includes('Le Spark « crm » est protégé'), 'le message du serveur, tel quel');
  assert.ok(!ligneDe(rendu, 'test.example.com').includes('protégé'),
            'aucune ligne ne porte le refus d’une autre');
});

test('le refus de « Réappliquer » s’affiche sous la ligne où l’on a cliqué', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE, ROUTE_EN_ATTENTE], ui({
    refusal: { panel: 'route-ligne', target: 'test.example.com',
               message: 'Caddy injoignable sur 127.0.0.1:2019.' } }));
  assert.ok(ligneDe(rendu, 'test.example.com').includes('Caddy injoignable sur 127.0.0.1:2019.'));
  assert.ok(!ligneDe(rendu, 'crm.example.com').includes('Caddy injoignable sur'));
});

test('« Réappliquer » dit sur quelle ligne on l’a cliqué', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_EN_ATTENTE], ui());
  assert.match(rendu, /data-reapplique="test\.example\.com"/);
});

test('le refus de la DÉCLARATION reste dans la modale, et seulement là', () => {
  const rendu = renderRoutesPanel(SPARK, [ROUTE_APPLIQUEE], ui({
    open: 'route', refusal: { panel: 'route', message: 'Domaine déjà pris.' } }));
  assert.ok(!ligneDe(rendu, 'crm.example.com').includes('Domaine déjà pris.'));
  assert.ok(rendu.includes('Domaine déjà pris.'));
});

// --- SPK-164 · DAT §67.8 : la marque de sauvegarde externe de chaque instantané ---------------------------------------------------
// @verifies docs/BACKLOG.md#SPK-164 · docs/DAT.md §67.8, §19.5 (l'instantané reste un instantané) · docs/DESIGN_SYSTEM.md §1.5

const SAUV = (extra = {}) => ({
  statut: 'ready', spark: SPARK.name, ouvert: null, occupe: false, verification: null, issue: null, erreur: null,
  coverage: {
    status: 'en_retard', late_snapshots: 1, current: null,
    destination: { state: 'saine', visible: true, cause: null, since: null },
    snapshots: [
      { name: 'avant-changement', saved: true, mark: 'sauvegarde',
        detail: { generation: 'g1', committed_at: '2026-08-19T11:00:00Z', size_encrypted: 4096, key_id: 'cle-aaaaaaaaaaaa' } },
      { name: 'apres-migration', saved: false, mark: 'non_sauvegarde', detail: { raison: 'planifie', next_attempt_at: '2026-08-19T14:40:00Z' } },
    ],
  },
  ...extra,
});

test('chaque instantané porte sa marque, à côté de son nom, et la coche globale vient sous le titre', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), SAUV());
  assert.equal((rendu.match(/data-sauvegarde-marque=/g) ?? []).length, 2, 'une marque par instantané');
  assert.ok(rendu.includes('data-sauvegarde-marque="avant-changement"') && rendu.includes('data-sauvegarde-marque="apres-migration"'));
  assert.match(rendu, /<h2 id="titre-instantanes">Instantanés<\/h2>\s*<div class="sauvegarde-globale"/);
  assert.match(rendu, /En retard : 1 instantané non sauvegardé/);
  assert.match(rendu, /Sauvegardé/);
  assert.match(rendu, /Non sauvegardé/);
});

test('les gestes existants de la ligne restent, et la marque est AVANT eux : le groupe d’actions garde sa place', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), SAUV());
  const ligne = rendu.split('<li>')[1];
  assert.ok(ligne.indexOf('data-sauvegarde-marque') < ligne.indexOf('class="actions-ligne"'));
  assert.ok(ligne.includes('data-restaure') && ligne.includes('data-supprime-instantane'));
});

test('sans service lu (chargement, erreur, destination non finalisée), aucune marque — et l’écran le dit', () => {
  const chargement = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), { ...SAUV(), statut: 'loading' });
  assert.ok(!chargement.includes('data-sauvegarde-marque') && chargement.includes('lecture en cours'));
  const erreur = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), { ...SAUV(), statut: 'error', erreur: 'indisponible' });
  assert.ok(!erreur.includes('data-sauvegarde-marque') && erreur.includes('n’a pas pu être lu'));
  const invisible = SAUV();
  invisible.coverage.destination = { state: 'a_finaliser', visible: false };
  invisible.coverage.snapshots.forEach((i) => { i.mark = null; i.detail = null; });
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), invisible);
  assert.ok(!rendu.includes('data-sauvegarde-marque') && !rendu.includes('sauvegarde-globale'));
});

test('par défaut (aucune lecture), le panneau ne marque rien et ne prétend rien', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui());
  assert.ok(!rendu.includes('data-sauvegarde-marque'));
});

test('le détail se déplie sous la ligne de l’instantané ouvert, et seulement sous elle', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), SAUV({ ouvert: 'apres-migration' }));
  assert.equal((rendu.match(/class="sauvegarde-detail"/g) ?? []).length, 1);
  const [premiere, seconde] = rendu.split('<li>').slice(1);
  assert.ok(!premiere.includes('class="sauvegarde-detail"'));
  assert.ok(seconde.includes('class="sauvegarde-detail"') && seconde.includes('data-sauvegarde-maintenant'));
  assert.match(seconde, /aria-expanded="true"/);
  assert.match(premiere, /aria-expanded="false"/);
});

test('l’instantané reste un instantané : le libellé de la section ne le rebaptise pas « sauvegarde »', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui(), SAUV({ ouvert: 'avant-changement' }));
  assert.ok(rendu.includes('Prendre un instantané'));
  assert.match(rendu, /l’instantané reste un instantané/);
});

test('la confirmation de suppression d’un instantané reste celle de §26.5 : la marque ne la remplace pas', () => {
  const rendu = renderSnapshotsPanel(SPARK, INSTANTANES, ui({ confirming: { kind: 'snapshot-delete', id: 'apres-migration' } }), SAUV());
  assert.ok(rendu.includes('data-confirme-suppression="apres-migration"'));
});
