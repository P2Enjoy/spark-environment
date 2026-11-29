/**
 * Épreuve sur une machine NUE (`--nue`) : l'assistant « Installer cette Forge » de la console fait d'une machine Ubuntu accessible en SSH une Forge complète (SPK-68).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50 (l'assistant : deux vérités, diagnostic, stockage, plan, engagement, exécuteur) · docs/DESIGN_SYSTEM_APP.md SPK-DS-12 · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3, §50.4 : sur deux supports libres, le miroir natif ; l'engagement qui efface ne se donne que par la frappe de `EFFACER …`.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-installation"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

const CONFIRMATION = 'EFFACER /dev/vdb /dev/vdc';

export default async function jouer({ console: url, verdict, dire, ssh, jusqua, nue }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-installation"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir, composerLePlan, attendreLaFin } = assistant({ page, url, dire, jusqua });
  try {
    await ouvrir();
    // Le tunnel s'ouvre en quelques secondes : l'état « SSH établi · sparkd sans réponse » se lit après lui, pas dès la première peinture.
    await page.waitForFunction(() => /SSH établi · sparkd sans réponse/.test(document.body.innerText.replace(/\s+/g, ' ')), undefined, { timeout: 120000 });
    verdict('SPK-68 : sur une machine où SSH répond et sparkd non, la console le dit (deux états, pas un tunnel rompu) et offre l\'assistant',
      /SSH établi · sparkd sans réponse/.test((await page.locator('body').innerText()).replace(/\s+/g, ' ')) && /Installer cette Forge/.test(await texte()), (await texte()).slice(0, 160));
    await capturer(page, 'spk68-vm-01-avant', { hauteur: 1400 });

    // --- le diagnostic (lecture seule), puis le plan -------------------------------------------------------------------------------------------------------------
    await composerLePlan();
    const diagnostic = await texte();
    verdict('SPK-68 : le diagnostic ne dit rien d\'installé et propose DEUX supports libres sur deux disques distincts, sans en choisir un', /Deux supports libres sont détectés, sur deux disques physiques distincts : \/dev\/vdb, \/dev\/vdc/.test(diagnostic)
      && /Incus inconnu/.test(diagnostic) && !/porte la racine · monté sur \/ · signature ext4 · support libre/.test(diagnostic), (diagnostic.match(/Deux supports libres[^.]*\./) ?? ['—'])[0]);
    const traces = lire('command -v incus zpool caddy; ls /opt/sparkd /etc/sparkd 2>&1; true').replace(/\s+/g, ' ');
    verdict('SPK-68 : le diagnostic n\'a RIEN écrit sur la machine (ni Incus, ni zpool, ni Caddy, ni /opt/sparkd, ni /etc/sparkd)',
      !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(traces) && /No such file/.test(traces), traces.slice(0, 160));
    await capturer(page, 'spk68-vm-02-diagnostic', { hauteur: 2400 });
    const plan = await texte();
    verdict('SPK-68 : le plan annonce le miroir sur les deux supports, et exige une confirmation séparée', /créer le miroir sur \/dev\/vdb et \/dev\/vdc/.test(plan) && /Recopiez exactement EFFACER \/dev\/vdb \/dev\/vdc/.test(plan), (plan.match(/Stockage : [^.]*\./) ?? ['—'])[0]);
    await capturer(page, 'spk68-vm-03-plan', { hauteur: 2600 });

    // --- l'engagement : la case ne suffit pas, la frappe exacte l'ouvre -------------------------------------------------------------------------------------------
    const executer = page.locator('[data-action="executer-installation-forge"]');
    verdict('SPK-68 : avant toute confirmation, « Exécuter » est refusé', await executer.isDisabled(), 'désactivé');
    await page.check('[data-installation-accepted]');
    verdict('SPK-68 : la case relue ne suffit pas pour un miroir à créer : la frappe manque', await executer.isDisabled(), 'désactivé');
    await page.click('#confirmation-stockage-forge');
    await page.keyboard.type('EFFACER /dev/vdb');
    verdict('SPK-68 : une frappe partielle n\'ouvre pas l\'engagement', await executer.isDisabled(), 'désactivé');
    await page.keyboard.type(' /dev/vdc');
    verdict('SPK-68 : la frappe EXACTE de la confirmation ouvre l\'engagement', !(await executer.isDisabled()), CONFIRMATION);
    await capturer(page, 'spk68-vm-04-engagement', { hauteur: 2600 });

    // --- l'exécution RÉELLE : Incus, ZFS, bridge, Caddy, sparkd depuis main publié, préflight ----------------------------------------------------------------------
    const pool = () => lire('sudo zpool status -P spark 2>&1');
    await executer.click();
    dire('installation engagée — la console exécute le plan sur la machine nue');
    const titre = await attendreLaFin('l\'installation arrive à une issue');
    dire(`ISSUE : ${titre} — ${(await texte()).slice(-1200)}`);
    await capturer(page, 'spk68-vm-05-issue', { hauteur: 2600 });
    verdict('SPK-68 : l\'assistant rend « Forge prête — recette finale mesurée »', /Forge prête/.test(titre), titre);
    if (!/Forge prête/.test(titre)) return;

    // --- ce que la MACHINE dit, indépendamment de l'écran ---------------------------------------------------------------------------------------------------------
    const topologie = pool();
    verdict('SPK-68 : le pool est un MIROIR natif sur vdb et vdc, créé par l\'assistant', /^\s+mirror-0\s+ONLINE/m.test(topologie) && /\/dev\/vdb\S*\s+ONLINE/.test(topologie) && /\/dev\/vdc\S*\s+ONLINE/.test(topologie),
      topologie.split('\n').slice(0, 10).join(' | '));
    verdict('SPK-68 : sparkd tourne, /healthz et /readyz répondent', lire('systemctl is-active sparkd') === 'active' && /ok/.test(lire('curl -s -m 5 http://127.0.0.1:9876/healthz')) && /ready/.test(lire('curl -s -m 5 http://127.0.0.1:9876/readyz')),
      `${lire('systemctl is-active sparkd')} · ${lire('curl -s -m 5 http://127.0.0.1:9876/readyz').slice(0, 80)}`);
    const pf = ssh('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight', { tolerer: true, delai: 180 });
    verdict('SPK-68 : le préflight est vert sur la Forge installée par l\'assistant', pf.code === 0, pf.sortie.split('\n').pop());
    verdict('SPK-68 : le dépôt n\'a jamais été copié sur la Forge, et Incus est installé', !/spark-environment/.test(lire('ls / /home /opt /root 2>/dev/null; true')) && /\d/.test(lire('sudo incus version | head -3')), lire('sudo incus version | head -2').replace(/\s+/g, ' '));
    const guid = lire('sudo zpool get -H -o value guid spark');

    // --- le second passage : une Forge installée se relit, et ne se réécrit pas ------------------------------------------------------------------------------------------
    await ouvrir();
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('#formulaire-plan-forge', { timeout: 240000 });
    const second = await texte();
    dire(`SECOND DIAGNOSTIC : ${second.slice(0, 1600)}`);
    await capturer(page, 'spk68-vm-06-second-diagnostic', { hauteur: 2400 });
    verdict('SPK-68 : une Forge installée relit sa conformité : plus rien à faire, aucun support proposé à l\'effacement', !/à faire /.test(second.split('Conformité constatée')[1]?.split('Stockage relevé')[0] ?? 'à faire ') && !/EFFACER/.test(second), (second.split('Conformité constatée')[1] ?? '').slice(0, 200));
    verdict('SPK-68 : le pool est resté le MÊME (aucune recréation)', lire('sudo zpool get -H -o value guid spark') === guid, `guid ${guid}`);
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
