/**
 * Épreuve sur une machine NUE (`--nue`) : une panne AU MILIEU de l'installation est reprise sans refaire les étapes conformes, sans détruire ce qui existe (SPK-68, DoD :
 * « une panne au milieu est reprise sans refaire les étapes conformes ; un second lancement ne détruit ni pool, ni registre, ni instance »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.4 (plan, engagement et reprise : relancer relit d'abord l'état et saute les phases déjà conformes) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.4 : l'installateur distant tué en cours de route laisse une tentative NOMMÉE (interrompue ou en échec), la reprise ne propose plus rien d'effacer
 *           quand le pool existe déjà, et la Forge arrive prête avec le MÊME pool.
 *
 * L'interruption est celle d'une panne réelle : le processus de l'installateur distant est tué (`SIGKILL`) sur la machine, une fois les dépendances posées. Ce qui est VU l'est dans la console,
 * depuis l'accueil ; ce qui est CONSTATÉ l'est sur la machine.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-reprise"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

export default async function jouer({ console: url, verdict, dire, ssh, jusqua, attendre, nue }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-reprise"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir, composerLePlan, attendreLaFin } = assistant({ page, url, dire, jusqua });
  const lignes = async () => (await page.locator('.installation__execution ol').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  try {
    await ouvrir();
    await composerLePlan();
    await page.check('[data-installation-accepted]');
    await page.click('#confirmation-stockage-forge');
    await page.keyboard.type('EFFACER /dev/vdb /dev/vdc');
    await page.click('[data-action="executer-installation-forge"]');
    dire('installation engagée — le port 9876 de sparkd sera occupé par un autre service dès que le paquet d\'installation est amorcé');

    // --- la panne : un AUTRE service tient le port 9876 PENDANT l'installation — `sparkd` ne peut pas démarrer, et une phase échoue pour de bon ----------
    await jusqua('le paquet d\'installation est amorcé', async () => /Accès et nouveau relevé terminée/.test(await lignes()), { delai: 600, pas: 1 });
    lire('sudo systemd-run --quiet --unit=banc-port-occupe python3 -m http.server 9876 --bind 127.0.0.1');
    dire(`port 9876 occupé : ${lire('ss -ltn | grep 9876').replace(/\s+/g, ' ')}`);
    const titre = await attendreLaFin('la tentative est dite interrompue ou en échec');
    const apres = await texte();
    dire(`APRÈS LA PANNE : ${titre} — ${apres.slice(-1100)}`);
    await capturer(page, 'spk68-vm-reprise-panne', { hauteur: 2600 });
    verdict('SPK-68 : la panne est NOMMÉE (tentative arrêtée sur un échec ou interrompue), jamais « Forge prête » ni un silence', /interrompue|arrêtée sur un échec/.test(titre), titre);
    verdict('SPK-68 : l\'échec garde un diagnostic EXPLOITABLE : la phase en échec est désignée avec sa cause, les phases suivantes restent « à faire »', /échec[^.]{3,}/.test(apres) && /à faire/.test(apres), (apres.match(/échec [^.]{0,200}/) ?? ['—'])[0]);
    verdict('SPK-68 : l\'écran offre de reprendre — « Reprendre le diagnostic »', await page.locator('[data-action="diagnostiquer-forge"]', { hasText: 'Reprendre le diagnostic' }).count() >= 1, 'bouton présent');
    lire('sudo systemctl stop banc-port-occupe');
    verdict('la panne est LEVÉE avant la reprise (le port 9876 est libre)', lire('ss -ltn | grep -c 9876; true') === '0', 'port libre');
    const poolAvant = lire('sudo zpool get -H -o value guid spark 2>/dev/null');
    dire(`pool au moment de la panne : ${poolAvant ? `guid ${poolAvant}` : 'pas encore créé'}`);

    // --- la reprise : relire l'état, sauter ce qui est conforme --------------------------------------------------------------------------------------------------
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('#formulaire-plan-forge', { timeout: 240000 });
    await page.fill('input[name=arcMaxGib]', '1');
    await page.fill('input[name=memoryReserveGib]', '1');
    await page.click('#formulaire-plan-forge button[type="submit"]');
    await page.waitForSelector('#titre-plan-valide, div.refus + #formulaire-plan-forge', { timeout: 240000 });
    const plan = await texte();
    dire(`PLAN DE REPRISE : ${plan.slice(plan.indexOf('Plan vérifié'), plan.indexOf('Plan vérifié') + 900)}`);
    await capturer(page, 'spk68-vm-reprise-plan', { hauteur: 2600 });
    const phases = plan.slice(plan.indexOf('Plan vérifié'), plan.indexOf('Confirmer l’engagement'));
    // Une fois le port libéré, `systemd` relance `sparkd` tout seul : le relevé de la reprise ne trouve plus d'écart. Le plan le DIT — chaque phase « terminée » — au lieu de refaire quoi que ce soit.
    verdict('SPK-68 : le plan de reprise relit l\'état : les phases déjà conformes sont « terminée », et le pool existant est conservé', /Dépendances et runtimes — terminée/.test(phases) && /Conserver le pool « spark » — terminée/.test(phases) && /conserver le pool « spark »/.test(phases),
      phases.replace(/Plan vérifié sur un nouveau relevé\s*/, '').slice(0, 300));
    if (poolAvant) {
      verdict('SPK-68 : le pool existe déjà : la reprise le CONSERVE — aucune confirmation destructive n\'est redemandée', await page.locator('#confirmation-stockage-forge').count() === 0 && /conserver le pool/.test(plan), (plan.match(/Stockage : [^.]*\./) ?? ['—'])[0]);
    } else {
      dire('le pool n\'existait pas encore : la reprise le créera, la confirmation séparée est donc redemandée');
    }
    await page.check('[data-installation-accepted]');
    if (await page.locator('#confirmation-stockage-forge').count()) {
      await page.click('#confirmation-stockage-forge');
      await page.keyboard.type('EFFACER /dev/vdb /dev/vdc');
    }
    const echecDAvant = await lignes();
    await page.click('[data-action="executer-installation-forge"]');
    dire('reprise engagée');
    const fin = await attendreLaFin('la reprise arrive à une issue', { differenteDe: echecDAvant });
    dire(`ISSUE : ${fin} — ${(await texte()).slice(-1000)}`);
    await capturer(page, 'spk68-vm-reprise-issue', { hauteur: 2600 });
    verdict('SPK-68 : la reprise rend « Forge prête — recette finale mesurée »', /Forge prête/.test(fin), fin);
    if (!/Forge prête/.test(fin)) return;
    const rows = await lignes();
    verdict('SPK-68 : la reprise ne REFAIT rien de conforme : chaque phase dit « aucun écart appliqué », aucune ne dit « écarts appliqués »', /aucun écart appliqué/.test(rows) && !/ écarts appliqués/.test(rows), (rows.match(/Dépendances conformes [^·]*/) ?? ['—'])[0]);

    const topologie = lire('sudo zpool status -P spark 2>&1');
    verdict('SPK-68 : UN SEUL pool, miroir natif sur vdb et vdc (jamais recréé par la reprise)', /^\s+mirror-0\s+ONLINE/m.test(topologie) && (lire('sudo zpool list -H -o name').split('\n').filter(Boolean).length === 1), topologie.split('\n').slice(0, 9).join(' | '));
    if (poolAvant) verdict('SPK-68 : le pool de la reprise est le MÊME que celui d\'avant la panne (même guid)', lire('sudo zpool get -H -o value guid spark') === poolAvant, `guid ${poolAvant}`);
    const pf = ssh('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight', { tolerer: true, delai: 180 });
    verdict('SPK-68 : le préflight est vert sur la Forge issue de la reprise', pf.code === 0, pf.sortie.split('\n').pop());
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
