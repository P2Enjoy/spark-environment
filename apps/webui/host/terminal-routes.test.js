/**
 * @verifies docs/BACKLOG.md#SPK-43, docs/BACKLOG.md#SPK-70 ·
 *           docs/DAT.md §37.4.4 (la surface d'API),
 *           §37.4.5 (ce que le journal reçoit), §37.2 (un Spark sans `sshd`),
 *           §37.5 (rien du contenu) · §15.1 (l'adresse vient du REGISTRE)
 *
 * Les routes du terminal ont leur fichier : elles montent une pile complète —
 * serveur HTTP, tunnel simulé, sessions — là où `main.test.js` éprouve
 * l'inventaire et le relais. Les mêler retenait le processus de test.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createConsoleHost } from './main.js';
import { SessionManager } from './terminal.js';

function fauxSsh() {
  const e = new EventEmitter();
  e.stdout = new EventEmitter();
  e.stderr = new EventEmitter();
  e.stdin = { ecrit: [], write(d) { this.ecrit.push(String(d)); } };
  e.tue = [];
  e.kill = (s) => e.tue.push(s);
  e.onData = (ecouter) => {
    const sortie = (data) => ecouter(String(data));
    e.stdout.on('data', sortie); e.stderr.on('data', sortie);
    return { dispose: () => { e.stdout.off('data', sortie); e.stderr.off('data', sortie); } };
  };
  e.onExit = (ecouter) => {
    const sortie = (code, signal) => ecouter({ exitCode: code ?? 0, signal: signal ?? null });
    e.on('exit', sortie);
    return { dispose: () => e.off('exit', sortie) };
  };
  e.write = (data) => e.stdin.write(data);
  e.redimensionnements = [];
  e.resize = (cols, rows) => e.redimensionnements.push({ cols, rows });
  return e;
}

/**
 * Une pile dont le tunnel est SIMULÉ : c'est le terminal qu'on éprouve, pas le
 * tunnel — celui-ci a ses propres preuves dans `tunnel.test.js`.
 */
async function pile({ spark = { name: 'crm', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.16',
                                incus_name: 'crm' },
                      statutSpark = 200, journalMuet = false,
                      sondage = { repond: true, motif: null } } = {}) {
  const sondages = [];
  const enfants = [];
  const declarees = [];
  let tunnelFerme = false;
  const dossier = await mkdtemp(join(tmpdir(), 'spark-term-'));
  const faux = { name: 'prod', localPort: 9876, actorHeader: 'console/prod',
                 jumpArgs: () => ['-J', 'ubuntu@203.0.113.10:22'],
                 forgeArgs: () => ['-p', '22', 'ubuntu@203.0.113.10'] };
  const { server } = createConsoleHost({
    tunnels: { require: () => faux, get: () => faux, list: () => [faux],
               close() { tunnelFerme = true; }, closeAll() {} },
    inventoryPath: join(dossier, 'servers.json'),
    anchorPath: join(dossier, 'anchors.json'),
    env: {},
    probeSshd: async (args) => { sondages.push(args); return sondage; },
    terminals: new SessionManager({
      ptySpawn: (commande, args) => {
        const enfant = fauxSsh();
        enfant.commande = commande; enfant.args = args;
        enfants.push(enfant); return enfant;
      },
    }),
    fetch: async (url, options = {}) => {
      if (String(url).includes('/v1/audit')) {
        if (journalMuet) throw new Error('sparkd injoignable');
        if (tunnelFerme) throw new Error('tunnel déjà fermé');
        declarees.push(JSON.parse(options.body));
        return new Response('{"recorded":"ok"}', { status: 201 });
      }
      if (String(url).includes('/v1/sparks/')) {
        return new Response(JSON.stringify(spark), { status: statutSpark });
      }
      return new Response('{}', { status: 200 });
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // `close()` cesse d'ACCEPTER mais laisse vivre les connexions persistantes que
  // `fetch` garde ouvertes : sans `closeAllConnections`, le processus de test ne
  // rend pas la main.
  const fermer = () => { server.closeAllConnections?.(); server.close(); };
  return { base: `http://127.0.0.1:${server.address().port}`,
           fermer, enfants, declarees, sondages };
}

const ouvrir = (base, path, account) => fetch(`${base}/api/terminal`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ server: 'prod', spark: 'crm', ...(path ? { path } : {}),
                         ...(account ? { account } : {}) }) });

// --- SPK-95 : la seconde porte, jusqu'au journal (§37.4.9) -----------------

test('ouvrir par la SECONDE porte entre sous ce compte, et le journal le nomme', async () => {
  const { base, fermer, enfants, declarees } = await pile();
  const r = await ouvrir(base, null, 'spark-docker');
  assert.equal(r.status, 201);
  assert.equal(enfants[0].args.at(-1), 'spark-docker@10.77.0.16');
  const ouverture = declarees.find((d) => d.action === 'spark.terminal_open');
  assert.deepEqual(ouverture.payload, { path: 'ssh', account: 'spark-docker' });
  assert.match(ouverture.message, /en spark-docker\./);
  fermer();
});

test('un compte INCONNU n’ouvre rien d’arbitraire : il retombe sur root', async () => {
  // Le champ vient du navigateur et entre dans une ligne de commande. Le seul
  // traitement sûr d'un nom qu'on ne reconnaît pas est de ne pas l'écrire —
  // et retomber sur root plutôt que refuser, car un terminal administratif ne
  // doit pas devenir inatteignable à cause d'une valeur inconnue.
  const { base, fermer, enfants } = await pile();
  assert.equal((await ouvrir(base, null, 'postgres')).status, 201);
  assert.equal(enfants[0].args.at(-1), 'root@10.77.0.16');
  fermer();
});

test('ouvrir lance ssh vers le Spark et DÉCLARE l’ouverture au journal', async () => {
  const { base, fermer, enfants, declarees } = await pile();
  const r = await ouvrir(base);
  // Le corps se lit UNE fois : le passer aussi en message d'assertion le
  // consommait, et `json()` échouait ensuite sur « Body already read ».
  const brut = await r.text();
  assert.equal(r.status, 201, brut);
  const session = JSON.parse(brut);
  assert.equal(session.spark, 'crm');
  assert.equal(session.path, 'ssh');
  assert.equal(enfants[0].commande, 'ssh');
  assert.ok(enfants[0].args.includes('-tt'), 'le pseudo-terminal vient du Spark');

  const ouverture = declarees.find((d) => d.action === 'spark.terminal_open');
  assert.ok(ouverture, 'l’ouverture doit être déclarée');
  // SPK-95 · §37.4.9 : le COMPTE entre en charge. Sans lui, le journal ne
  // distinguerait plus une session administrative d'une session applicative —
  // et c'est ce qu'on cherchera le jour où une cellule aura changé sans qu'on
  // sache par où.
  assert.deepEqual(ouverture.payload, { path: 'ssh', account: 'root' });
  assert.match(ouverture.message, /en root\./);
  fermer();
});

test('un Spark sans CELLULE est NOMMÉ, pas rendu par une erreur technique', async () => {
  // §37.2 : l'écran doit dire ce qui manque. Et le signal est `incus_name`, pas
  // l'adresse — elle est attribuée dès l'écriture au registre, bien avant qu'une
  // cellule existe. Mesuré : un Spark « pending » porte déjà la sienne, et s'y
  // fier laissait ouvrir un terminal vers rien.
  const { base, fermer } = await pile({
    spark: { name: 'neuf', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.19', incus_name: null } });
  const r = await ouvrir(base);
  assert.equal(r.status, 409);
  const corps = await r.json();
  assert.equal(corps.error, 'spark_not_reachable');
  assert.match(corps.message, /pas encore de cellule/);
  fermer();
});

test('un Spark inconnu du serveur rend 404', async () => {
  const { base, fermer } = await pile({ statutSpark: 404 });
  assert.equal((await ouvrir(base)).status, 404);
  fermer();
});

test('les octets traversent, et le redimensionnement ne devient pas une frappe', async () => {
  const { base, fermer, enfants } = await pile();
  const { id } = await (await ouvrir(base)).json();
  assert.equal((await fetch(`${base}/api/terminal/entree?id=${id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: 'ls -la\n' }) })).status, 204);
  assert.equal((await fetch(`${base}/api/terminal/taille?id=${id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: 40, cols: 120 }) })).status, 204);
  assert.deepEqual(enfants[0].stdin.ecrit, ['ls -la\n']);
  assert.deepEqual(enfants[0].redimensionnements, [{ cols: 120, rows: 40 }]);
  fermer();
});

test('le registre ne rend que les métadonnées d’une session encore vivante', async () => {
  const { base, fermer, enfants } = await pile();
  const { id } = await (await ouvrir(base)).json();
  enfants[0].stdout.emit('data', Buffer.from('mot-de-passe-qui-ne-doit-pas-sortir'));
  const sessions = await (await fetch(`${base}/api/terminal/sessions`)).json();
  assert.equal(sessions.sessions.length, 1);
  const session = sessions.sessions[0];
  assert.equal(session.id, id);
  assert.equal(session.forge, 'prod');
  assert.equal(session.type, 'spark');
  assert.equal(session.state, 'open');
  assert.ok(typeof session.openedAt === 'string');
  assert.ok(typeof session.lastActivity === 'string');
  assert.ok(!JSON.stringify(sessions).includes('mot-de-passe-qui-ne-doit-pas-sortir'));
  enfants[0].emit('exit', 0);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual((await (await fetch(`${base}/api/terminal/sessions`)).json()).sessions, []);
  fermer();
});

test('déconnecter une Forge tue ses sessions et les retire du registre', async () => {
  const { base, fermer, enfants, declarees } = await pile();
  await ouvrir(base);
  const r = await fetch(`${base}/api/tunnels`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'prod' }),
  });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sessionsClosed, 1);
  assert.deepEqual(enfants[0].tue, ['SIGKILL']);
  assert.deepEqual((await (await fetch(`${base}/api/terminal/sessions`)).json()).sessions, []);
  assert.ok(declarees.some((d) => d.action === 'spark.terminal_close'),
    'la fermeture doit être déclarée avant de couper son tunnel');
  fermer();
});

test('fermer TUE le distant et déclare la fermeture avec sa durée', async () => {
  const { base, fermer, enfants, declarees } = await pile();
  const { id } = await (await ouvrir(base)).json();
  assert.equal((await fetch(`${base}/api/terminal?id=${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' } })).status, 200);
  assert.deepEqual(enfants[0].tue, ['SIGKILL']);
  const fermeture = declarees.find((d) => d.action === 'spark.terminal_close');
  assert.ok(fermeture);
  assert.equal(fermeture.payload.reason, 'sortie');
  assert.equal(typeof fermeture.payload.duration_seconds, 'number');
  fermer();
});

test('le journal cible l’identifiant immuable du Spark, jamais son nom', async () => {
  const { base, fermer, declarees } = await pile({
    spark: { name: 'crm', id: 'spark-immutable-42', ipv4_address: '10.77.0.16',
             incus_name: 'crm' },
  });
  const { id } = await (await ouvrir(base)).json();
  await fetch(`${base}/api/terminal?id=${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' } });

  const terminal = declarees.filter((d) => d.action.startsWith('spark.terminal_'));
  assert.deepEqual(terminal.map((d) => d.target_id),
    ['spark-immutable-42', 'spark-immutable-42']);
  fermer();
});

test('la fin du shell déclare elle aussi UNE fermeture, sans retenir son contenu', async () => {
  // Le shell peut rendre la main sans que le navigateur clique « Fermer ».
  // Cette voie était la seule à contourner le journal : elle doit maintenant
  // partager la déclaration unique de toutes les fermetures.
  const { base, fermer, enfants, declarees } = await pile();
  await ouvrir(base);
  enfants[0].stdout.emit('data', Buffer.from('sortie qui ne doit pas être journalisée'));
  enfants[0].emit('exit', 0);
  await new Promise((resolve) => setImmediate(resolve));

  const fermetures = declarees.filter((d) => d.action === 'spark.terminal_close');
  assert.equal(fermetures.length, 1);
  assert.equal(fermetures[0].payload.reason, 'distant_termine');
  assert.ok(!JSON.stringify(fermetures).includes('sortie qui ne doit pas être journalisée'));
  fermer();
});

test('AUCUN octet de la session n’atteint le journal', async () => {
  // §37.5, et c'est LA règle : le journal dira qu'une session a eu lieu, jamais
  // ce qui y a été fait.
  const { base, fermer, enfants, declarees } = await pile();
  const { id } = await (await ouvrir(base)).json();
  await fetch(`${base}/api/terminal/entree?id=${id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: 'mysql -u root -pSECRET-EN-CLAIR\n' }) });
  enfants[0].stdout.emit('data', Buffer.from('base ouverte, 42 tables'));
  await fetch(`${base}/api/terminal?id=${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' } });

  const tout = JSON.stringify(declarees);
  assert.ok(!tout.includes('SECRET-EN-CLAIR'), 'aucune frappe ne doit atteindre le journal');
  assert.ok(!tout.includes('42 tables'), 'aucune sortie non plus');
  fermer();
});

test('une session inconnue est refusée sur chaque route', async () => {
  const { base, fermer } = await pile();
  assert.equal((await fetch(`${base}/api/terminal/entree?id=nulle`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: 'x' }) })).status, 409);
  assert.equal((await fetch(`${base}/api/terminal/taille?id=nulle`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: 24, cols: 80 }) })).status, 409);
  assert.equal((await fetch(`${base}/api/terminal?id=nulle`, { method: 'DELETE', headers: { 'content-type': 'application/json' } })).status, 404);
  fermer();
});

test('le journal INJOIGNABLE n’empêche pas d’ouvrir un terminal', async () => {
  // §37.4.5 : refuser un terminal parce que le journal est indisponible
  // transformerait une panne de traçabilité en panne d'exploitation, au moment
  // précis où l'on cherche à réparer.
  const { base, fermer } = await pile({ journalMuet: true });
  assert.equal((await ouvrir(base)).status, 201,
    'la session doit s’ouvrir malgré le journal muet');
  fermer();
});

test('le flux porte la sortie, et sa fermeture NE TUE PLUS la session', async () => {
  // SPK-75 · §37.4.2 RÉVISÉ. La règle d'avant tuait ici, pour éviter un shell
  // root oublié ; ce risque est désormais couvert par le widget permanent
  // (§37.4.8) et par l'inactivité. Ce que la révision achète est mesurable :
  // le travail n'est plus perdu au moindre changement de page.
  const { base, fermer, enfants } = await pile();
  const { id } = await (await ouvrir(base)).json();

  const flux = await fetch(`${base}/api/terminal/flux?id=${id}`);
  assert.equal(flux.status, 200);
  assert.match(flux.headers.get('content-type'), /text\/event-stream/);

  const lecteur = flux.body.getReader();
  const decodeur = new TextDecoder();
  // Le premier morceau est le commentaire d'amorce : il PROUVE que le flux est
  // ouvert, il ne porte aucun évènement. On lit donc jusqu'à l'évènement.
  let texte = '';
  const premier = await lecteur.read();
  texte += decodeur.decode(premier.value, { stream: true });
  assert.match(texte, /^: ouvert/, 'le flux s’annonce ouvert avant tout évènement');

  enfants[0].stdout.emit('data', Buffer.from('bonjour'));
  while (!texte.includes('event: sortie')) {
    const { value, done } = await lecteur.read();
    if (done) break;
    texte += decodeur.decode(value, { stream: true });
  }
  assert.match(texte, /event: sortie/);
  assert.match(texte, /"bonjour"/);

  // `cancel` LIBÈRE le corps et ferme la connexion. Un `AbortController` laisse
  // le lecteur attaché, et le processus de test ne rend alors jamais la main.
  await lecteur.cancel();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(enfants[0].tue, [], 'le flux fermé ne tue plus le distant');

  // Et la session est TOUJOURS LÀ : c'est ce qui rend la reprise possible.
  const listees = await (await fetch(`${base}/api/terminal/sessions`)).json();
  assert.equal(listees.sessions.length, 1, 'la session survit à son flux');
  assert.equal(listees.sessions[0].id, id);

  // Un second abonnement la RETROUVE, telle qu'on l'a laissée.
  const repris = await fetch(`${base}/api/terminal/flux?id=${id}`);
  assert.equal(repris.status, 200, 'on se réabonne à la même session');
  await repris.body.getReader().cancel();
  fermer();
});

test('la fermeture EXPLICITE tue toujours le distant', async () => {
  // SPK-75 : ce qui tue devient la fermeture explicite, l'inactivité, la mort
  // du shell, l'arrêt de la console. Retirer la mort à la navigation ne doit
  // pas retirer celle-ci — sans elle, plus rien ne fermerait à la demande.
  const { base, fermer, enfants } = await pile();
  const { id } = await (await ouvrir(base)).json();
  const flux = await fetch(`${base}/api/terminal/flux?id=${id}`);
  await flux.body.getReader().read();

  await fetch(`${base}/api/terminal?id=${id}`, { method: 'DELETE', headers: { 'content-type': 'application/json' } });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(enfants[0].tue, ['SIGKILL'], 'la demande explicite tue');
  const listees = await (await fetch(`${base}/api/terminal/sessions`)).json();
  assert.equal(listees.sessions.length, 0, 'et la session disparaît du registre');
  fermer();
});

test('AUCUN flux quitté ne tue la session, même le dernier', async () => {
  // SPK-75 : le cas « une autre grille regarde encore » n'est plus un cas
  // particulier — plus aucun départ de flux ne tue, qu'il reste des abonnés ou
  // non. C'est ce qui permet de fermer l'onglet du navigateur et de retrouver
  // son terminal à la reconnexion.
  const { base, fermer, enfants } = await pile();
  const { id } = await (await ouvrir(base)).json();
  const premier = await fetch(`${base}/api/terminal/flux?id=${id}`);
  const second = await fetch(`${base}/api/terminal/flux?id=${id}`);
  const lecteurPremier = premier.body.getReader();
  const lecteurSecond = second.body.getReader();
  await lecteurPremier.read();
  await lecteurSecond.read();

  await lecteurPremier.cancel();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(enfants[0].tue, []);

  await lecteurSecond.cancel();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(enfants[0].tue, [], 'le dernier flux ne ferme plus le shell');
  const listees = await (await fetch(`${base}/api/terminal/sessions`)).json();
  assert.equal(listees.sessions.length, 1, 'la session attend qu\'on revienne');
  fermer();
});

test('le flux d’une session inconnue rend 404, pas un flux vide', async () => {
  const { base, fermer } = await pile();
  const r = await fetch(`${base}/api/terminal/flux?id=nulle`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'unknown_session');
  fermer();
});

test('le dépannage est REFUSÉ quand le chemin normal est disponible', async () => {
  const { base, fermer, enfants, declarees } = await pile({
    sondage: { repond: true, motif: null } });
  const r = await ouvrir(base, 'rescue');
  const corps = await r.json();
  assert.equal(r.status, 409);
  assert.equal(corps.error, 'rescue_refused');
  assert.equal(corps.reason, 'ssh_disponible');
  assert.equal(enfants.length, 0, 'aucun incus exec ne doit avoir été lancé');
  assert.deepEqual(declarees, [], 'un refus n’ouvre rien, donc ne déclare rien');
  fermer();
});

test('un sshd MUET ouvre le dépannage, et lance incus exec sur la FORGE', async () => {
  const { base, fermer, enfants, declarees, sondages } = await pile({
    sondage: { repond: false, motif: 'sshd_muet' } });
  const r = await ouvrir(base, 'rescue');
  const session = JSON.parse(await r.text());
  assert.equal(r.status, 201);
  assert.equal(session.path, 'rescue');
  assert.equal(session.rescueReason, 'sshd_muet');
  assert.equal(sondages.length, 1, 'la règle se fonde sur une MESURE, pas une supposition');
  assert.equal(enfants[0].commande, 'ssh');
  assert.ok(enfants[0].args.includes('incus'));
  assert.ok(enfants[0].args.includes('exec'));
  assert.ok(!enfants[0].args.some((a) => String(a).includes('10.77.0.16')),
    'on ne se connecte pas au Spark : c’est lui qui ne répond pas');
  fermer();
});

test('un Spark EN ERREUR ouvre le dépannage SANS sonder', async () => {
  // Attendre cinq secondes de plus pour apprendre ce que l'état dit déjà
  // retarderait le geste au moment précis où l'on cherche à réparer.
  const { base, fermer, sondages, declarees } = await pile({
    spark: { name: 'crm', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.16', incus_name: 'crm', state: 'error' },
    sondage: { repond: true, motif: null } });
  const r = await ouvrir(base, 'rescue');
  assert.equal(r.status, 201);
  assert.deepEqual(sondages, [], 'l’état suffit : aucun sondage');
  const entree = declarees.find((d) => d.action === 'spark.rescue_exec');
  assert.equal(entree.payload.reason, 'spark_en_erreur');
  fermer();
});

test('le dépannage écrit une action DISTINCTE, qui NOMME le pouvoir employé', async () => {
  // §37.3 : « pour qu'un relevé du journal montre combien de fois cette voie a
  // servi ». Et le message dit ce qui a été employé, comme la confirmation à
  // l'écran — un « mode dégradé » laisserait croire à quelque chose d'anodin.
  const { base, fermer, declarees } = await pile({
    sondage: { repond: false, motif: 'sshd_muet' } });
  await ouvrir(base, 'rescue');
  assert.equal(declarees.filter((d) => d.action === 'spark.terminal_open').length, 0,
    'le dépannage ne se compte pas comme une session SSH');
  const entree = declarees.find((d) => d.action === 'spark.rescue_exec');
  assert.ok(entree, 'l’action distincte est écrite');
  assert.match(entree.message, /exécution en root dans la cellule, depuis le plan de contrôle/);
  // SPK-95 · §37.4.9 : le dépannage ne porte PAS de compte. Il passe par
  // `incus exec`, et son message nomme déjà l'exécution en root.
  assert.deepEqual(entree.payload, { path: 'rescue', reason: 'sshd_muet' });
  fermer();
});

test('une clé refusée NE donne PAS le dépannage, et dit quoi faire', async () => {
  const { base, fermer, enfants } = await pile({
    sondage: { repond: true, motif: 'cle_refusee' } });
  const r = await ouvrir(base, 'rescue');
  const corps = await r.json();
  assert.equal(r.status, 409);
  assert.equal(corps.reason, 'cle_refusee');
  assert.match(corps.message, /onglet Clés/);
  assert.equal(enfants.length, 0);
  fermer();
});

test('un Spark SANS CELLULE ne passe pas non plus par le dépannage', async () => {
  const { base, fermer } = await pile({
    spark: { name: 'neuf', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.19', incus_name: null } });
  const r = await ouvrir(base, 'rescue');
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, 'spark_not_reachable',
    'le refus de cellule prime : il n’y a rien où exécuter');
  fermer();
});

test('un chemin INCONNU retombe sur ssh, il n’invente pas un troisième chemin', async () => {
  const { base, fermer } = await pile();
  const r = await ouvrir(base, 'root');
  assert.equal(r.status, 201);
  assert.equal(JSON.parse(await r.text()).path, 'ssh');
  fermer();
});

// --- SPK-43 · POURQUOI LE CHEMIN NORMAL N'A PAS ABOUTI (§37.2, §37.3.1) -----

const diagnostiquer = (base, spark = 'crm', account = null) =>
  fetch(`${base}/api/terminal/diagnostic?server=prod&spark=${spark}`
        + (account ? `&account=${encodeURIComponent(account)}` : ''));

test('le diagnostic MESURE le sshd au lieu de deviner, et ne journalise rien', async () => {
  // §37.5 : la console ne retient aucun octet de la session, donc elle ne peut
  // pas inspecter la sortie pour en déduire la cause. Elle sonde.
  // §36.7 : une lecture ne se journalise pas.
  const { base, fermer, sondages, declarees } = await pile({
    sondage: { repond: false, motif: 'sshd_muet' } });
  const corps = await (await diagnostiquer(base)).json();
  assert.equal(sondages.length, 1, 'le verdict vient d’une mesure');
  // §37.4.9 : la mesure porte AUSSI la porte empruntée. Sans compte demandé,
  // c'est root, le défaut partout.
  assert.deepEqual(corps.sshd, { repond: false, motif: 'sshd_muet', compte: 'root' });
  assert.equal(corps.rescue.ouvert, true);
  assert.match(corps.rescue.explication, /rien ne répond sur le port 22/i);
  assert.deepEqual(declarees, [], 'un diagnostic est une lecture');
  fermer();
});

test('le diagnostic n’OUVRE aucune session', async () => {
  // Il informe. Ouvrir au passage priverait l'exploitant de la confirmation que
  // le §37.3 exige avant d'employer le dépannage.
  const { base, fermer, enfants } = await pile({
    sondage: { repond: false, motif: 'sshd_muet' } });
  await diagnostiquer(base);
  assert.equal(enfants.length, 0);
  fermer();
});

test('un sshd qui REFUSE LA CLÉ est distingué d’un sshd muet', async () => {
  const { base, fermer } = await pile({ sondage: { repond: true, motif: 'cle_refusee' } });
  const corps = await (await diagnostiquer(base)).json();
  assert.equal(corps.sshd.repond, true);
  assert.equal(corps.rescue.ouvert, false);
  assert.match(corps.rescue.explication, /onglet Clés/);
  fermer();
});

test('le diagnostic sonde la PORTE EMPLOYÉE, pas root', async () => {
  // SPK-95 · §37.4.9 : « le compte est un argument de la sonde comme de la
  // session, et les deux reçoivent le même ». MESURÉ le 2026-09-08 sur la Forge
  // de test : cette route ne le passait pas. Une session ouverte en
  // `spark-docker` sur un Spark dont la seconde porte est absente mourait
  // aussitôt, et l'écran répondait « le serveur SSH de ce Spark répond »,
  // depuis la clé de root. Le verdict était juste — pour l'autre porte.
  const { base, fermer, sondages } = await pile({
    sondage: { repond: true, motif: 'cle_refusee' } });
  const corps = await (await diagnostiquer(base, 'crm', 'spark-docker')).json();
  assert.equal(sondages.length, 1);
  assert.equal(sondages[0].compte, 'spark-docker',
    'la sonde emprunte la porte dont on demande le verdict');
  assert.equal(corps.sshd.compte, 'spark-docker',
    'la mesure DIT quelle porte elle a empruntée');
  fermer();
});

test('sans compte demandé, le diagnostic reste sur root', async () => {
  // Root est le défaut PARTOUT (§42.2 quater). Un diagnostic est une lecture :
  // il ne doit pas devenir inatteignable parce qu'aucune porte n'est nommée.
  const { base, fermer, sondages } = await pile();
  const corps = await (await diagnostiquer(base)).json();
  assert.equal(sondages[0].compte, 'root');
  assert.equal(corps.sshd.compte, 'root');
  fermer();
});

test('un compte INCONNU ne se glisse pas dans la ligne de commande du sondage', async () => {
  // Le champ vient du navigateur et finit dans un argument de `ssh`. Même règle
  // qu'à l'ouverture : on ne l'écrit pas, on retombe sur root.
  const { base, fermer, sondages } = await pile();
  await diagnostiquer(base, 'crm', 'nobody; rm -rf /');
  assert.equal(sondages[0].compte, 'root');
  fermer();
});

test('un Spark EN ERREUR est diagnostiqué sans sonder', async () => {
  const { base, fermer, sondages } = await pile({
    spark: { name: 'crm', id: 'a1b2c3d4e5f6a7b8c9d0e1f2', ipv4_address: '10.77.0.16', incus_name: 'crm', state: 'error' } });
  const corps = await (await diagnostiquer(base)).json();
  assert.deepEqual(sondages, []);
  assert.equal(corps.sshd, null, 'aucune mesure n’est prétendue');
  assert.equal(corps.rescue.ouvert, true);
  assert.equal(corps.rescue.motif, 'spark_en_erreur');
  fermer();
});

test('un Spark INCONNU rend 404, pas un diagnostic inventé', async () => {
  const { base, fermer } = await pile({ statutSpark: 404 });
  const r = await diagnostiquer(base);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'unknown_spark');
  fermer();
});

test('un distant mort AVANT le flux fait quand même arriver la fin', async () => {
  // MESURÉ : `fermer()` diffuse à ses abonnés puis vide la liste. Un distant qui
  // meurt entre le POST et l'ouverture du flux émettait donc sa fin dans le
  // vide, et l'écran restait sur « session ouverte » pour une session morte.
  // C'est la course exacte d'un `sshd` muet, où `ssh` sort en quelques
  // millisecondes (§37.2).
  const { base, fermer, enfants } = await pile();
  const session = JSON.parse(await (await ouvrir(base)).text());

  // Le distant meurt AVANT que quiconque écoute.
  enfants[0].emit('exit', 255);

  const flux = await fetch(`${base}/api/terminal/flux?id=${session.id}`);
  const texte = await flux.text();
  assert.match(texte, /event: fin/, 'la fin est rejouée à l’abonnement');
  assert.match(texte, /distant_termine/);
  fermer();
});
