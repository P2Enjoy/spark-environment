/**
 * Épreuve sur une machine NUE (`--nue`) : un zpool qui a survécu à une réinstallation de l'OS est ADOPTÉ — importé puis déclaré à Incus — sans rien effacer (SPK-68, DoD : « le pool ZFS existe déjà »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3, §8.5 (le stockage n'a que deux branches : un pool existe et il est réutilisé, ou deux supports libres forment le miroir ; le premier test porte sur le zpool, non sur le pool Incus) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 : trois constats, trois gestes non destructifs — ici « le zpool est là, EXPORTÉ, et Incus ne l'a jamais vu » : le plan l'adopte, aucune confirmation destructive n'est demandée, les données sont retrouvées.
 *
 * L'arrangement rejoue ce que laisse une réinstallation : les outils ZFS, un pool miroir sur les deux disques avec des données dedans, puis exporté. Ce qui est VU l'est dans la console, depuis l'accueil.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-adoption"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

/** Le cas rejoué : un zpool qui porte des données (`avecDonnees`), ou un zpool VIDE — deux constats distincts, que l'épreuve `spk68-adoption-vide` rejoue sur le second. */
export async function adopter({ console: url, verdict, dire, ssh, jusqua, nue }, { avecDonnees }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-adoption"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 300) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir, composerLePlan, attendreLaFin } = assistant({ page, url, dire, jusqua });
  try {
    // --- l'arrangement : ce qu'une réinstallation de l'OS laisse derrière elle ------------------------------------------------------------------------------------
    const prepare = ssh(`sudo DEBIAN_FRONTEND=noninteractive apt-get update -q >/dev/null && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q zfsutils-linux >/dev/null 2>&1; sudo zpool create -f -o ashift=12 spark mirror /dev/vdb /dev/vdc ${avecDonnees ? '&& sudo zfs create spark/donnees && echo precieux | sudo tee /spark/donnees/temoin >/dev/null && sync ' : ''}&& sudo zpool get -H -o value guid spark && sudo zpool export spark`, { tolerer: true, delai: 900 });
    const guid = prepare.sortie.split('\n').filter((l) => /^\d+$/.test(l.trim())).pop();
    verdict(`l'arrangement : un zpool « spark » en miroir, ${avecDonnees ? 'avec des données' : 'VIDE'}, EXPORTÉ — Incus n'est pas installé`, Boolean(guid) && /exported|no pools/i.test(lire('sudo zpool list 2>&1; true')) && !/incus/.test(lire('command -v incus; true')),
      `guid ${guid ?? '?'} — ${lire('sudo zpool import 2>&1 | head -4').replace(/\s+/g, ' ')}`);

    await ouvrir();
    await composerLePlan();
    const plan = await texte();
    dire(`PLAN : ${plan.slice(plan.indexOf('Stockage relevé'), plan.indexOf('Stockage relevé') + 1800)}`);
    await capturer(page, `spk68-vm-adoption-${avecDonnees ? 'donnees' : 'vide'}-plan`, { hauteur: 2600 });
    verdict('SPK-68 : le plan ADOPTE le zpool (après l\'avoir importé) et dit qu\'aucune donnée n\'est touchée', /adopter le zpool « spark » déjà présent, après l’avoir importé — aucune donnée n’est touchée/.test(plan), (plan.match(/Stockage : [^.]*\./) ?? ['—'])[0]);
    verdict('SPK-68 : aucune confirmation destructive n\'est demandée (rien n\'est effacé)', await page.locator('#confirmation-stockage-forge').count() === 0 && !/EFFACER/.test(plan.split('Plan vérifié')[1] ?? ''), 'aucun champ EFFACER');

    const executer = page.locator('[data-action="executer-installation-forge"]');
    await page.check('[data-installation-accepted]');
    verdict('SPK-68 : la case relue suffit pour un pool existant', !(await executer.isDisabled()), 'engagement ouvert');
    await executer.click();
    dire('installation engagée — la console adopte le zpool puis installe');
    const titre = await attendreLaFin('l\'installation arrive à une issue');
    dire(`ISSUE : ${titre} — ${(await texte()).slice(-900)}`);
    await capturer(page, `spk68-vm-adoption-${avecDonnees ? 'donnees' : 'vide'}-issue`, { hauteur: 2600 });
    verdict('SPK-68 : l\'assistant rend « Forge prête — recette finale mesurée »', /Forge prête/.test(titre), titre);
    if (!/Forge prête/.test(titre)) return;

    verdict('SPK-68 : le zpool adopté est le MÊME (même guid) et en ligne', lire('sudo zpool get -H -o value guid spark') === guid && /ONLINE/.test(lire('sudo zpool list -H -o health spark')), `guid ${lire('sudo zpool get -H -o value guid spark')}`);
    if (avecDonnees) verdict('SPK-68 : les données du pool sont intactes (rien n\'a été effacé)', lire('sudo cat /spark/donnees/temoin') === 'precieux', lire('sudo cat /spark/donnees/temoin'));
    verdict('SPK-68 : Incus connaît maintenant le pool « spark » (pool déclaré sur le zpool adopté)', /spark/.test(lire('sudo incus storage list -f csv')) , lire('sudo incus storage list -f csv').replace(/\s+/g, ' ').slice(0, 120));
    const pf = ssh('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight', { tolerer: true, delai: 180 });
    verdict('SPK-68 : le préflight est vert sur la Forge issue de l\'adoption', pf.code === 0, pf.sortie.split('\n').pop());
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}

export default (contexte) => adopter(contexte, { avecDonnees: true });
