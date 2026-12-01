/**
 * Épreuve sur la VM du banc : la facette « Sortie », de l'accueil de la console, à la souris et au clavier,
 * sur Incus réel — et la mise à jour d'une Forge qui portait déjà un Spark.
 *
 * @verifies docs/BACKLOG.md#SPK-195 · docs/DAT.md §78.9 (la facette : l'état, les sorties du Spark, le socle)
 *           · docs/DESIGN_SYSTEM_APP.md SPK-DS-60 · manuel M16 · CLAUDE.md §16 (depuis l'accueil, souris et clavier,
 *           captures observées)
 * @verifies docs/BACKLOG.md#SPK-202 · docs/DAT.md §78.5 bis, §78.11 (temps 1 : la mise à jour d'une Forge filtre un
 *           Spark qui existait, sans geste, et le journal le dit)
 * @verifies docs/BACKLOG.md#SPK-194 · docs/DAT.md §78.7 (une ligne écrite dans `firewall.?` par la cellule se
 *           relit à la console avec le verdict du serveur, une ligne refusée bloque « Ajouter » et reste dans la
 *           cellule, l'acceptation ouvre RÉELLEMENT la sortie)
 *
 * LANCEMENT : la Forge doit porter un `sparkd` d'AVANT la migration 032 — `make forge-vm ARGS="--rapide
 * --roue <roue d'avant> --epreuve spk195-sortie"`. L'épreuve le vérifie, puis installe elle-même la roue de HEAD,
 * construite depuis le commit (`git archive`) et non depuis l'arbre de travail : c'est le geste du déploiement,
 * et la seule façon d'éprouver un Spark qui EXISTAIT sans l'écrire en base. Les cibles hors socle sont des
 * écouteurs du poste, joints par `10.0.2.2`.
 */
import { createServer as serveurTcp } from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { capturer, ouvrirNavigateur, ouvrirSpark, attendreTexte } from './commun.mjs';

const SPARK = 'epreuve-sortie';
const POSTE = '10.0.2.2';
const RACINE = resolve(new URL('../../..', import.meta.url).pathname);

function ecouter(port) {
  const tenues = new Set();
  const serveur = serveurTcp((s) => { tenues.add(s); s.on('close', () => tenues.delete(s)); s.on('error', () => {}); });
  return new Promise((ok, ko) => {
    serveur.once('error', ko);
    serveur.listen(port, '127.0.0.1', () => ok({
      fermer: () => new Promise((fin) => { for (const s of tenues) s.destroy(); serveur.close(() => fin()); }),
    }));
  });
}

/** La roue de HEAD, construite depuis le commit : ce qu'un déploiement installerait. */
function roueDeHead() {
  const dossier = mkdtempSync(join(tmpdir(), 'spk195-'));
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RACINE, encoding: 'utf8' }).trim();
  execFileSync('sh', ['-c', `git archive HEAD services/sparkd | tar -x -C ${dossier}`], { cwd: RACINE });
  execFileSync(join(RACINE, 'services/sparkd/.venv/bin/python'),
    ['-m', 'pip', 'wheel', '-q', '--no-deps', '-w', join(dossier, 'roue'), join(dossier, 'services/sparkd')],
    { env: { ...process.env, SETUPTOOLS_SCM_PRETEND_VERSION: `0.post1.dev0+g${commit}` } });
  const nom = readdirSync(join(dossier, 'roue')).find((f) => f.endsWith('.whl'));
  return { chemin: join(dossier, 'roue', nom), nom, commit };
}

/**
 * Sert la roue depuis un PROCESSUS À PART. Pas depuis celui de l'épreuve : ses appels SSH sont synchrones et
 * gèlent sa boucle — vu le 2026-12-01, `pip` n'obtenait jamais la roue (« ReadTimeoutError »).
 */
function servir(dossier) {
  const port = 18600 + Math.floor(Math.random() * 300);
  const enfant = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', dossier],
                       { stdio: 'ignore' });
  return new Promise((ok) => setTimeout(() => ok({ port, fermer: async () => { enfant.kill(); } }), 1000));
}

export default async function jouer({ console: url, verdict, dire, ssh, api, jusqua }) {
  const sh = (commande, delai = 120) => ssh(commande, { tolerer: true, delai });
  const tcp = (port) => {
    const r = sh(`sudo incus exec ${SPARK} -- bash -c 'd=$(date +%s%N); `
      + `timeout 8 bash -c "exec 3<>/dev/tcp/${POSTE}/${port}" 2>/dev/null; c=$?; `
      + `echo "$c $(( ($(date +%s%N) - d) / 1000000 ))"'`, 60);
    const [code, ms] = r.sortie.trim().split(/\s+/).map(Number);
    const issue = code === 0 ? 'ouverte' : code === 124 ? 'expirée' : 'refusée';
    dire(`TCP ${SPARK} → ${POSTE}:${port} : ${issue} (code ${code}, ${ms} ms)`);
    return issue;
  };
  const ecouteurs = [await ecouter(18587), await ecouter(18588)];
  const { navigateur, page } = await ouvrirNavigateur();
  const facette = async () => {
    await ouvrirSpark(page, url, SPARK, 'sortie');
    await page.waitForSelector('#titre-sortie', { timeout: 30000 });
  };
  const texteFacette = async () => (await page.innerText('main')).replace(/\s+/g, ' ');
  let http = null;
  try {
    // --- 0. le Spark D'AVANT, posé sur le sparkd d'avant -----------------------------------------------------
    // PRÉPARATION, et non le sujet de l'épreuve : un Spark qui existait avant le filtre ne peut être créé que
    // par le sparkd d'avant. Il l'est par son API, car la console courante ne crée pas de Spark sur ce sparkd-là
    // (constaté le 2026-12-01 : la requête de création n'atteint jamais le sparkd d'avant ; consigné au journal).
    // Tout ce qui suit la mise à jour se fait depuis l'accueil, à la souris et au clavier.
    dire(`relevé du catalogue : ${JSON.stringify(api('POST', '/v1/images/verify')).slice(0, 160)}`);
    api('POST', '/v1/forge/sync');
    const cree = api('POST', '/v1/sparks', {
      name: SPARK, image: 'images:ubuntu/24.04', cpu_mode: 'shared', cpu_reservation: 0.25,
      memory_bytes: 512 * 1024 ** 2, storage_bytes: 2 * 1024 ** 3, network_bps: 10_000_000 });
    if (!cree.id) throw new Error(`création refusée par le sparkd d'avant : ${JSON.stringify(cree).slice(0, 300)}`);
    dire(`application : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/apply`)).slice(0, 120)}`);
    dire(`démarrage : ${JSON.stringify(api('POST', `/v1/sparks/${SPARK}/start`)).slice(0, 120)}`);
    await jusqua('la cellule résout un nom', () => sh(
      `sudo incus exec ${SPARK} -- getent hosts deb.debian.org`, 30).code === 0, { delai: 300, pas: 3 });

    // --- 1. AVANT la mise à jour : la sortie est libre ---------------------------------------------------------
    // La console n'est PAS ouverte sur le sparkd d'avant : constaté le 2026-12-01, la console courante n'y
    // ouvre ni la création ni la fenêtre d'un Spark (la requête n'atteint jamais sparkd ; consigné au journal).
    // L'état « illisible » de la facette est éprouvé par `sortie-view.test.js`.
    verdict('avant la mise à jour, le sparkd d’avant ne connaît pas la sortie',
      api('GET', `/v1/sparks/${SPARK}/egress`).detail !== undefined);
    verdict('avant la mise à jour, la sortie du Spark est libre', tcp(18588) === 'ouverte');

    // --- 2. la mise à jour de sparkd : la migration 032 sur un registre qui porte un Spark -------------------------
    const roue = roueDeHead();
    http = await servir(join(roue.chemin, '..'));
    dire(`roue de HEAD : ${roue.nom}`);
    const pose = sh(`sudo /opt/sparkd/venv/bin/pip install -q --no-deps --force-reinstall `
      + `http://${POSTE}:${http.port}/${roue.nom} 2>&1 && sudo systemctl restart sparkd`, 300);
    dire(`mise à jour → code ${pose.code} ${pose.sortie.slice(-300)}`);
    await jusqua('sparkd mis à jour répond', () => /ready/.test(sh('curl -s -m 5 http://127.0.0.1:9876/readyz', 10).sortie),
                 { delai: 120, pas: 2 });
    const etat = api('GET', `/v1/sparks/${SPARK}/egress`);
    verdict('SPK-202 : après la mise à jour, le Spark existant est FILTRÉ, sans geste, et sa cellule le porte',
      etat.filtered === true && etat.cell_filtered === true, JSON.stringify(etat).slice(0, 200));
    verdict('SPK-202 : la sortie hors socle est coupée (la coupure acceptée de l’arbitrage 4)', tcp(18588) === 'refusée');
    const journal = api('GET', '/v1/audit?limit=50');
    verdict('SPK-202 : le rattrapage est au journal', (journal.entries ?? []).some((e) =>
      e.action === 'egress.reconcile' && e.result === 'ok'), JSON.stringify(journal).slice(0, 200));

    // --- 3. la facette d'un Spark filtré, sans sortie propre ---------------------------------------------------------
    await facette();
    const filtreeVide = await texteFacette();
    verdict('« Filtrée », « Tout le reste est refusé », et l’absence de sortie propre nommée',
      /Filtrée Seul ce qui est listé ci-dessous sort\. Tout le reste est refusé\.[^]*Aucune sortie propre à ce Spark/.test(filtreeVide),
      filtreeVide.slice(0, 400));
    verdict('le socle de la Forge se lit, sans geste', /Socle de la Forge[^]*tcp 443 vers toute adresse/.test(filtreeVide));
    await capturer(page, 'spk195-sortie-filtree-vide');
    await capturer(page, 'spk195-sortie-filtree-vide-mobile', { largeur: 390, hauteur: 844 });
    await page.setViewportSize({ width: 1440, height: 1000 });

    // --- 4. ouvrir une sortie, AU CLAVIER : déjà ouverte, puis ouverte -----------------------------------------------
    await page.focus('[data-ouvre="sortie"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open] #sortie-ports');
    const focusEntrant = await page.evaluate(() => document.activeElement?.id);
    verdict('à l’ouverture, le focus entre dans le premier contrôle (le protocole)', focusEntrant === 'sortie-protocol', focusEntrant);
    await page.keyboard.press('Tab');
    await page.keyboard.type('443');
    await attendreTexte(page, '#sortie-apercu', /Déjà ouverte/, 20000);
    verdict('« tcp 443 » : déjà ouverte par le socle, et l’engagement est désactivé',
      await page.isDisabled('dialog.modale[open] [data-engage="sortie"]'));
    await page.locator('dialog.modale[open]').screenshot({ path: await capturer(page, 'spk195-sortie-deja-ouverte') });
    await page.fill('#sortie-ports', '');
    await page.keyboard.type('18587');
    await page.fill('#sortie-label', 'Épreuve du banc');
    await attendreTexte(page, '#sortie-apercu', /Ouvrira tcp 18587/, 20000);
    await page.locator('dialog.modale[open]').screenshot({ path: await capturer(page, 'spk195-sortie-modale') });
    await page.focus('#sortie-label');
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog.modale[open]', { state: 'detached', timeout: 30000 });
    await attendreTexte(page, '[data-sortie-issue]', /Sortie ouverte : tcp 18587\./, 30000);
    // Le texte de l'issue paraît à la PREMIÈRE peinture ; le focus lui est donné juste après, quand le détail est rechargé (`app.js`, `.focus()` après `chargerDetail`). On l'attend — borné —,
    // au lieu de le lire à l'instant où le texte apparaît : un focus qui n'arrive jamais, lui, rougit.
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-sortie-issue'), undefined, { timeout: 5000 }).catch(() => {});
    const focusIssue = await page.evaluate(() => document.activeElement?.hasAttribute('data-sortie-issue'));
    verdict('l’issue, relue, prend le focus', focusIssue === true);
    verdict('la sortie apparaît dans « Sorties de ce Spark », avec son étiquette et son origine',
      /tcp 18587 vers toute adresse[^]*Épreuve du banc[^]*posée depuis la console/.test(await texteFacette()));

    // --- 5. la sortie ouverte passe ; le reste reste refusé ---------------------------------------------------------
    // « Filtrer la sortie » ne s'éprouve pas ici : depuis SPK-202, un Spark non filtré ne naît que d'une archive
    // d'avant la sortie (§78.15). Son rendu et sa confirmation sont éprouvés par `sortie-view.test.js`.
    verdict('dans la cellule : la sortie ouverte passe', tcp(18587) === 'ouverte');
    verdict('dans la cellule : le reste est refusé', tcp(18588) === 'refusée');
    await capturer(page, 'spk195-sortie-ouverte');

    // --- 6. refermer ------------------------------------------------------------------------------------------------------
    await page.click('[aria-label="Retirer la sortie tcp 18587"]');
    await page.waitForSelector('[data-sortie-confirme-retrait]');
    await capturer(page, 'spk195-sortie-confirmation-retrait');
    await page.click('[data-sortie-confirme-retrait]');
    await attendreTexte(page, '[data-sortie-issue]', /Sortie refermée : tcp 18587\./, 60000);
    verdict('la liste dit l’absence', /Aucune sortie propre à ce Spark/.test(await texteFacette()));
    verdict('dans la cellule : la sortie refermée est refusée', tcp(18587) === 'refusée');

    // --- 7. une proposition écrite PAR LA CELLULE ----------------------------------------------------------------------------
    sh(`sudo incus exec ${SPARK} -- sh -c 'printf "%s\\n" "# Relais pour l’épreuve." "tcp 18588" "tcp 80 10.77.0.20" >> "/etc/spark/firewall.?"'`, 30);
    await facette();
    await page.click('[data-sugg-ouvrir="firewall"]');
    await attendreTexte(page, '[data-proposition="firewall"]', /Refusée/, 30000);
    const proposee = (await page.innerText('[data-proposition="firewall"]')).replace(/\s+/g, ' ');
    verdict('la proposition se relit : la sortie, son étiquette, et la ligne refusée NOMMÉE',
      /Sorties proposées[^]*tcp 18588[^]*Relais pour l’épreuve\.[^]*tcp 80 10\.77\.0\.20[^]*réseau des Sparks/.test(proposee), proposee.slice(0, 500));
    verdict('« Ajouter » est inactif tant que la ligne refusée est retenue',
      await page.isDisabled('[data-sugg-appliquer="firewall"]'));
    await capturer(page, 'spk195-sortie-proposition');
    const refusee = page.locator('[data-proposition="firewall"] tr', { hasText: '10.77.0.20' }).locator('[data-sugg-garder]');
    await refusee.uncheck();
    await page.click('[data-sugg-appliquer="firewall"]');
    await attendreTexte(page, 'main', /Proposition appliquée en partie/, 60000);
    verdict('dans la cellule : la sortie acceptée passe', tcp(18588) === 'ouverte');
    const reste = sh(`sudo incus exec ${SPARK} -- cat "/etc/spark/firewall.?"`, 30).sortie;
    verdict('la ligne écartée reste dans la cellule, pour son auteur', /tcp 80 10\.77\.0\.20/.test(reste) && !/^tcp 18588$/m.test(reste));
    const reel = sh(`sudo incus exec ${SPARK} -- cat /etc/spark/firewall`, 30).sortie;
    verdict('/etc/spark/firewall dit ce qui a été accordé', /^tcp 18588$/m.test(reel) && /SORTIE FILTRÉE/.test(reel), reel.slice(-200));
    await capturer(page, 'spk195-sortie-acceptee');
    await capturer(page, 'spk195-sortie-acceptee-mobile', { largeur: 390, hauteur: 844 });
  } catch (erreur) {
    // Le diagnostic d'abord : l'écran tel qu'il était, et ce qu'il disait.
    await capturer(page, 'spk195-echec').catch(() => {});
    dire(`écran au moment de l’échec : ${(await page.innerText('main').catch(() => '')).replace(/\s+/g, ' ').slice(0, 800)}`);
    dire(`journal de sparkd : ${sh('sudo journalctl -u sparkd --no-pager -n 40 2>&1', 30).sortie.slice(-3000)}`);
    throw erreur;
  } finally {
    await navigateur.close();
    for (const e of ecouteurs) await e.fermer();
    if (http) await http.fermer();
  }
}
