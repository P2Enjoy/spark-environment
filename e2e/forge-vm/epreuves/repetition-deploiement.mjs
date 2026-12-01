/**
 * Épreuve sur la VM du banc : la RÉPÉTITION DU DÉPLOIEMENT — la Forge porte le `sparkd` de la baseline de production (`a003ac285`, schéma 022) et un locataire réel ; le geste du responsable
 * — « Mettre à jour sparkd », dans le bloc « Code déployé » de la console — la porte à HEAD (schéma 033) ; puis tout est revérifié, et le retour arrière est joué.
 *
 * @spec docs/BACKLOG.md#SPK-69 · docs/DAT.md §40.6, §40.7 (la mise à jour distante, mesurée ; le retour arrière qui rétablit le registre sauvegardé juste avant) · docs/PROD_MIGRATIONS.md (OP-30 à OP-64) · CLAUDE.md §9, §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-69 · docs/DAT.md §40.6 : la mise à jour se fait par la console, la build servie est prouvée, les migrations 023 à 033 passent sur un registre PEUPLÉ (un Spark qui tourne, une route servie
 *           par Caddy, une variable et un secret, une note, une clé, un instantané) sans rien perdre.
 * @verifies docs/BACKLOG.md#SPK-210 · la console de HEAD fonctionne face au `sparkd` de PRODUCTION : elle ouvre la fenêtre d'un Spark et offre la mise à jour.
 * @verifies docs/BACKLOG.md#SPK-193 · docs/DAT.md §78.11 : le Spark qui existait avant le filtre est filtré à la mise à jour, sans geste, et le journal le dit.
 *
 * Le geste est celui que le responsable fera : la mise à jour tire `git+https://github.com/P2Enjoy/spark-environment.git` au commit de HEAD, qui doit donc être PUBLIÉ (la console refuse sinon).
 *
 *   make forge-vm ARGS="--rapide --roue <roue de a003ac285> --travail <dossier> --epreuve repetition-deploiement"
 *   (la roue d'avant : `git archive a003ac285 services/sparkd`, construite avec `SETUPTOOLS_SCM_PRETEND_VERSION=0.post1.dev0+ga003ac285`)
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { capturer, ouvrirNavigateur, ouvrirSpark } from './commun.mjs';

const SPARK = 'locataire';
const DOMAINE = 'locataire.banc.test';
const CLE = 'ci-locataire';
const PAGE = 'TEMOIN-DEPLOIEMENT';

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai });
  const dans = (cmd, delai = 300) => lire(`sudo incus exec ${SPARK} -- sh -c '${cmd.replace(/'/g, "'\\''")}'`, delai);
  const readyz = () => { try { return JSON.parse(lire('curl -s -m 5 http://127.0.0.1:9876/readyz').sortie); } catch { return {}; } };
  const servie = () => lire(`curl -s -m 5 -H 'Host: ${DOMAINE}' http://127.0.0.1/`).sortie;
  /** Ce que le locataire doit retrouver, quoi qu'il arrive à `sparkd`. */
  const etat = () => {
    const spark = api('GET', `/v1/sparks/${SPARK}`);
    const noms = (api('GET', `/v1/sparks/${SPARK}/env`).env ?? []).map((e) => e.name).sort();
    return {
      spark: spark.state, route: servie().includes(PAGE), env: noms.join(','),
      note: JSON.stringify(api('GET', `/v1/sparks/${SPARK}/notes`)).includes('Locataire du banc'),
      cle: JSON.stringify(api('GET', `/v1/sparks/${SPARK}/ssh-config`)).includes(CLE),
      instantane: JSON.stringify(api('GET', `/v1/sparks/${SPARK}/snapshots`)).includes('avant-maj'),
    };
  };
  try {
    // --- 0. la Forge porte le sparkd de la baseline de production --------------------------------------------------------------------------------------------
    const avant = readyz();
    dire(`baseline : ${JSON.stringify(avant).slice(0, 200)}`);
    verdict('la Forge porte le sparkd de PRODUCTION : schéma 022 ou moins, build a003ac285', Number(avant.schema_version) <= 22, `schéma ${avant.schema_version}`);

    // --- 1. un locataire RÉEL, avec tout ce que le registre garde ---------------------------------------------------------------------------------------------
    api('POST', '/v1/images/verify');
    const cree = api('POST', '/v1/sparks', { name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25, memory_bytes: 512 * 1024 ** 2, storage_bytes: 3 * 1024 ** 3, network_bps: 50_000_000 });
    if (!cree.id) throw new Error(`création refusée : ${JSON.stringify(cree).slice(0, 300)}`);
    api('POST', `/v1/sparks/${SPARK}/apply`);
    api('POST', `/v1/sparks/${SPARK}/start`);
    await jusqua('le locataire tourne', () => api('GET', `/v1/sparks/${SPARK}`).state === 'running' && dans('true').code === 0, { delai: 600, pas: 5 });
    dans('command -v python3 >/dev/null || (apt-get update -q && apt-get install -y -q python3-minimal) >/dev/null 2>&1; mkdir -p /srv/t && echo ' + PAGE + ' > /srv/t/index.html && systemd-run --unit=pile --quiet python3 -m http.server 8080 --directory /srv/t');
    api('POST', '/v1/ingress', { spark: SPARK, domain: DOMAINE, port: 8080, tls: false });
    api('PUT', `/v1/sparks/${SPARK}/env/MA_VARIABLE`, { value: 'valeur-du-banc', secret: false });
    api('PUT', `/v1/sparks/${SPARK}/env/MON_SECRET`, { value: 'secret-du-banc', secret: true });
    api('PUT', `/v1/sparks/${SPARK}/notes/readme`, { body: 'Locataire du banc de déploiement.', revision: 0 });
    const publique = lire(`rm -f /tmp/cle-dep /tmp/cle-dep.pub; ssh-keygen -q -t ed25519 -N '' -C ${CLE} -f /tmp/cle-dep && cat /tmp/cle-dep.pub`).sortie;
    api('POST', '/v1/ssh-keys', { label: CLE, public_key: publique });
    api('POST', `/v1/sparks/${SPARK}/ssh-keys/${CLE}`);
    api('POST', `/v1/sparks/${SPARK}/snapshots`, { name: 'avant-maj' });
    await jusqua('la route est servie par Caddy', () => servie().includes(PAGE), { delai: 120, pas: 3 });
    const e0 = etat();
    dire(`état du locataire avant : ${JSON.stringify(e0)}`);
    verdict('l\'arrangement : un locataire qui tourne, sa route servie, une variable et un secret, une note, une clé, un instantané', e0.spark === 'running' && e0.route && e0.env === 'MA_VARIABLE,MON_SECRET' && e0.note && e0.cle && e0.instantane, JSON.stringify(e0));

    // --- 2. la console de HEAD face au sparkd de PRODUCTION (SPK-210) : la fenêtre s'ouvre, la mise à jour est offerte -------------------------------------------------
    let ouverte = true;
    try { await ouvrirSpark(page, url, SPARK); } catch { ouverte = false; }
    verdict('SPK-210 : la console de HEAD ouvre la fenêtre d\'un Spark face au sparkd de PRODUCTION', ouverte && bruits.length === 0, ouverte ? 'fenêtre ouverte' : `fenêtre NON ouverte — ${bruits.join(' | ')}`);
    // La création par la console face au sparkd de PRODUCTION : le constat de SPK-210 (« Création… sans fin ») ne doit plus se reproduire.
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('a[href="#/creer"]', { timeout: 60000 });
    await page.click('a[href="#/creer"]');
    await page.waitForSelector('#formulaire-spark', { timeout: 30000 });
    await page.fill('#name', 'creation-ui');
    await page.selectOption('#image', 'images:ubuntu/24.04');
    await page.fill('#memory_gib', '0.5');
    await page.fill('#storage_gib', '2');
    await page.fill('#network_mbit', '50');
    await page.click('#formulaire-spark button[type="submit"]');
    let creee = true;
    try { await page.waitForSelector('.entete-entite', { timeout: 60000 }); } catch { creee = false; }
    verdict('SPK-210 : créer un Spark PAR LA CONSOLE face au sparkd de PRODUCTION aboutit (la fenêtre du Spark neuf s\'ouvre)', creee && api('GET', '/v1/sparks/creation-ui').name === 'creation-ui' && bruits.length === 0, creee ? 'créé et ouvert' : `création sans fin — ${bruits.join(' | ')}`);
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-action="demander-update"]', { timeout: 120000 });
    const constat = (await page.innerText('#titre-build ~ *')).replace(/\s+/g, ' ');
    dire(`« Code déployé » : ${constat.slice(0, 300)}`);
    await capturer(page, 'repetition-1-code-deploye');
    verdict('la console constate que la Forge est EN RETARD et offre « Mettre à jour sparkd »', /retard/i.test(constat) && await page.locator('[data-action="demander-update"]').count() === 1, constat.slice(0, 160));

    // --- 3. LE GESTE du responsable : Mettre à jour sparkd ---------------------------------------------------------------------------------------------------------------
    await page.click('[data-action="demander-update"]');
    await page.waitForSelector('[data-action="confirmer-update"]', { timeout: 30000 });
    await capturer(page, 'repetition-2-confirmation');
    await page.click('[data-action="confirmer-update"]');
    dire('mise à jour engagée par la console — sparkd est tiré de GitHub au commit de HEAD');
    // L'issue se reconnaît à SA phrase : un `.refus` existe déjà dans le bloc tant que la Forge est « en retard », et l'attendre rendait la main avant la fin de la mise à jour.
    await page.waitForSelector('.succes:has-text("Mise à jour prouvée"), .refus:has-text("Mise à jour en échec")', { timeout: 900000 });
    const issue = (await page.innerText('main')).replace(/\s+/g, ' ');
    await capturer(page, 'repetition-3-mise-a-jour');
    verdict('« Mise à jour prouvée » : la build servie est celle de HEAD et ses dépendances répondent', /Mise à jour prouvée/.test(issue) && !/Mise à jour en échec/.test(issue), (issue.match(/Mise à jour (prouvée|en échec)[^.]*\.[^.]*\./) ?? ['—'])[0]);

    // --- 4. APRÈS : tout ce que le locataire avait est là, et ce que HEAD apporte aussi -----------------------------------------------------------------------------------
    await jusqua('sparkd mis à jour est prêt', () => readyz().status === 'ready', { delai: 120, pas: 3 });
    const apres = readyz();
    verdict('les migrations 023 à 033 sont passées sur le registre peuplé (schéma 033)', Number(apres.schema_version) >= 33, `schéma ${avant.schema_version} → ${apres.schema_version}`);
    verdict('le Spark créé par la console, sans cellule (pending), traverse aussi les migrations', api('GET', '/v1/sparks/creation-ui').name === 'creation-ui', 'présent');
    const e1 = etat();
    verdict('le locataire a TOUT retrouvé : il tourne, sa route est servie, la variable et le secret, la note, la clé, l\'instantané', JSON.stringify(e1) === JSON.stringify(e0), JSON.stringify(e1));
    const egress = api('GET', `/v1/sparks/${SPARK}/egress`);
    verdict('SPK-193/202 : le locataire d\'avant est FILTRÉ à la mise à jour, sans geste, sa cellule le porte, et le journal le dit', egress.filtered === true && (api('GET', '/v1/audit?limit=200').entries ?? []).some((e) => e.action === 'egress.reconcile'), JSON.stringify(egress).slice(0, 140));
    const pf = lire('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight', 180);
    const bloquants = (pf.sortie.match(/^\[ECHEC \] \S+/gm) || []).map((l) => l.split(/\s+/).pop());
    dire(`préflight après mise à jour : ${pf.sortie.split('\n').slice(-2).join(' | ')}`);
    // Ce que le responsable doit s'attendre à lire au préflight du déploiement : tout contrôle qui n'est pas vert, nommé.
    dire(`préflight — contrôles NON verts : ${pf.sortie.split('\n').filter((l) => /^\[/.test(l) && !/^\[\s*ok\s*\]/.test(l)).map((l) => l.replace(/\s+/g, ' ').slice(0, 170)).join(' || ') || 'aucun'}`);
    verdict('le préflight n\'a AUCUN bloquant après la mise à jour', pf.code !== 1 && bloquants.length === 0, bloquants.length ? bloquants.join(', ') : pf.sortie.split('\n').pop());
    const analyses = lire('curl -s -m 5 http://127.0.0.1:9876/v1/forge/analyses').sortie;
    verdict('les routes nouvelles répondent (analyses de sécurité, sortie, récupération)', /analyses|reports|rapports|\[\]/.test(analyses) && JSON.stringify(api('GET', '/v1/backup/recoveries/inconnue')).length > 0, analyses.slice(0, 100));
    await ouvrirSpark(page, url, SPARK);
    const facettes = await page.$$eval('.onglets a', (a) => a.map((x) => x.getAttribute('href')));
    for (const href of facettes) { await page.click(`.onglets a[href="${href}"]`); await page.waitForTimeout(900); }
    await capturer(page, 'repetition-4-fenetre-apres');
    verdict(`APRÈS : la fenêtre du locataire et ses ${facettes.length} facettes s'ouvrent, sans erreur du navigateur`, bruits.length === 0 && facettes.some((h) => h.endsWith('/sortie')), facettes.map((h) => h.split('/').pop()).join(', '));

    // --- 5. LE RETOUR ARRIÈRE : « Revenir à la build précédente », qui rétablit le registre sauvegardé juste avant --------------------------------------------------------
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-action="demander-rollback"]', { timeout: 120000 });
    await page.click('[data-action="demander-rollback"]');
    await page.waitForSelector('[data-action="confirmer-rollback"]', { timeout: 30000 });
    const promesse = (await page.innerText('[aria-labelledby="titre-confirmation-rollback"]')).replace(/\s+/g, ' ');
    await capturer(page, 'repetition-5-confirmation-retour');
    verdict('le retour arrière dit ce qu\'il rétablit : « Tout sera rétabli tel qu\'au … » — la sauvegarde du registre prise juste avant', /Tout sera rétabli tel qu/.test(promesse), promesse.slice(0, 160));
    await page.click('[data-action="confirmer-rollback"]');
    await page.waitForSelector('.succes:has-text("Retour arrière prouvé"), .refus:has-text("Retour arrière en échec")', { timeout: 720000 });
    await capturer(page, 'repetition-6-retour-arriere');
    verdict('« Retour arrière prouvé » : la build de production est de nouveau servie', await page.locator('.succes:has-text("Retour arrière prouvé")').count() === 1, 'build précédente rétablie');
    await jusqua('sparkd est prêt après le retour arrière', () => readyz().status === 'ready', { delai: 120, pas: 3 });
    const retour = readyz();
    const e2 = etat();
    verdict('le registre est celui d\'AVANT : schéma de production rétabli, et le locataire a tout retrouvé', Number(retour.schema_version) <= 22 && JSON.stringify(e2) === JSON.stringify(e0), `schéma ${retour.schema_version} — ${JSON.stringify(e2)}`);
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
