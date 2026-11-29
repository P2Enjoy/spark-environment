/**
 * Épreuve sur une machine NUE (`--nue`) : deux garde-fous de l'assistant « Installer cette Forge » (SPK-68, DoD : « une clé SSH refusée, un périphérique occupé … gardent un diagnostic exploitable »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.2 (le diagnostic distingue SSH et sparkd), §50.4 (l'hôte refait un diagnostic au moment du geste : les supports qui ne sont plus ceux du relevé sont refusés avant toute écriture) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.2 : une clé que la machine REFUSE n'est pas un « sparkd sans réponse » — la console le dit, et l'assistant n'est pas offert.
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.4 : un support devenu occupé ENTRE le plan et l'exécution est refusé avant toute écriture, et ses données sont intactes.
 *
 * Les pannes sont réelles. La clé : les clés du poste sont retirées de `authorized_keys` de la machine (seule reste celle du banc, reconnue par son empreinte dans le journal de `sshd`),
 * puis rétablies. Le support : `/dev/vdc` reçoit un système de fichiers monté pendant que le plan vérifié est à l'écran.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-garde-fous"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { spawnSync } from 'node:child_process';
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

export default async function jouer({ console: url, verdict, dire, ssh, jusqua, nue }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-garde-fous"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir, composerLePlan } = assistant({ page, url, dire, jusqua });
  const corps = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
  try {
    // --- 1. la clé du poste REFUSÉE par la machine ---------------------------------------------------------------------------------------------------------------
    // Banc et console entrent avec la MÊME clé (celle de l'agent du poste, que OpenSSH offre avant la clé jetable) : on ne peut pas refuser l'une en gardant l'autre. `authorized_keys` est donc vidé
    // pendant une fenêtre BORNÉE — un minuteur de la machine le rétablit tout seul — et, pendant elle, seule la console est pilotée : le banc n'ouvre aucune connexion SSH.
    const avant = lire('grep -c "^ssh-" /home/ubuntu/.ssh/authorized_keys');
    lire('cp /home/ubuntu/.ssh/authorized_keys /tmp/authorized_keys.banc && sudo systemd-run --quiet --on-active=95 --unit=banc-cles-retour sh -c "cp /tmp/authorized_keys.banc /home/ubuntu/.ssh/authorized_keys && chown ubuntu:ubuntu /home/ubuntu/.ssh/authorized_keys && chmod 600 /home/ubuntu/.ssh/authorized_keys" && : > /home/ubuntu/.ssh/authorized_keys');
    const fenetre = Date.now();
    verdict('l\'arrangement : plus aucune clé autorisée (la machine refuse celle du poste), rétablie par un minuteur de la machine dans 95 s', Number(avant) > 1 && ssh('true', { tolerer: true, delai: 15 }).code !== 0, `${avant} clé(s) avant ; le banc lui-même est refusé`);

    // Le tunnel de la console est une connexion SSH PERSISTANTE, déjà authentifiée : retirer une clé ne la coupe pas. Il est coupé (le sien seul : `-L … -p 2222 ubuntu@127.0.0.1`, le banc),
    // et la console doit se reconnecter — avec la clé du poste, que la machine refuse maintenant.
    await page.setViewportSize({ width: 1440, height: 1200 });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('nav a[href="#/forge"]', { timeout: 60000 });
    await page.click('nav a[href="#/forge"]');
    await page.waitForSelector('[data-action="diagnostiquer-forge"]', { timeout: 120000 });
    const coupes = spawnSync('pkill', ['-f', '--', '-N -o LogLevel=DEBUG1 .*-L 127\\.0\\.0\\.1:[0-9]+:127\\.0\\.0\\.1:9876 -p 2222 ubuntu@127\\.0\\.0\\.1']).status;
    dire(`tunnel de la console coupé (pkill → ${coupes})`);
    await page.waitForTimeout(8000);
    dire(`TUNNEL ROMPU : ${(await corps()).slice(0, 400)}`);
    await page.getByText('Reconnecter', { exact: true }).first().click();
    await page.waitForTimeout(12000);
    const refuse = await corps();
    dire(`CLÉ REFUSÉE : ${refuse.slice(0, 900)}`);
    await capturer(page, 'spk68-vm-garde-cle-refusee', { hauteur: 1300 });
    verdict('SPK-68 : une clé que la machine refuse est DITE (clé / authentification), pas confondue avec « sparkd sans réponse »', /clé|authentif|refus|denied|permission/i.test(refuse) && !/SSH établi · sparkd sans réponse/.test(refuse), (refuse.match(/(Tunnel|SSH|clé|refus)[^.]{0,160}/i) ?? ['—'])[0]);
    // Le panneau reste offert (c'est le chemin de la conformité) : c'est son DIAGNOSTIC qui dit l'impossibilité, avec la cause, et que rien n'a été envoyé.
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('.avertissement:has-text("Diagnostic impossible")', { timeout: 40000 });
    const impossible = await texte();
    dire(`DIAGNOSTIC AVEC CLÉ REFUSÉE : ${impossible.slice(0, 500)}`);
    await capturer(page, 'spk68-vm-garde-diagnostic-impossible', { hauteur: 1300 });
    verdict('SPK-68 : le diagnostic demandé avec une clé refusée dit « Diagnostic impossible », nomme la cause (Permission denied) et que la Forge n\'a reçu aucune commande d\'installation',
      /Diagnostic impossible/.test(impossible) && /Permission denied|publickey/i.test(impossible) && /aucune commande d’installation/.test(impossible) && await page.locator('#formulaire-plan-forge').count() === 0, (impossible.match(/Diagnostic impossible[^.]*\.[^.]*\./) ?? ['—'])[0]);

    // La clé est rétablie : la console reprend, par son geste « Réessayer ».
    await jusqua('la machine a rétabli les clés (minuteur)', () => ssh('true', { tolerer: true, delai: 15 }).code === 0, { delai: 120, pas: 4 });
    dire(`clés rétablies par la machine après ${Math.round((Date.now() - fenetre) / 1000)} s`);
    const reessayer = page.locator('[data-action="reessayer"]');
    if (await reessayer.count()) await reessayer.first().click(); else await page.reload({ waitUntil: 'domcontentloaded' });
    await ouvrir();
    verdict('SPK-68 : rien n\'a été écrit sur la machine pendant que ses clés étaient refusées', !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(lire('command -v incus zpool caddy; true')) && lire('wc -c < /home/ubuntu/.ssh/authorized_keys') !== '0', 'rien d\'installé, clés rétablies');
    verdict('SPK-68 : la clé rétablie, la console reprend et offre de nouveau l\'assistant', await page.locator('[data-action="diagnostiquer-forge"]').count() === 1, 'bouton présent');

    // --- 2. un support devenu OCCUPÉ entre le plan et l'exécution -----------------------------------------------------------------------------------------------------
    await composerLePlan();
    verdict('le plan vérifié propose le miroir sur /dev/vdb et /dev/vdc', /créer le miroir sur \/dev\/vdb et \/dev\/vdc/.test(await texte()), 'plan vérifié à l\'écran');
    await page.check('[data-installation-accepted]');
    await page.click('#confirmation-stockage-forge');
    await page.keyboard.type('EFFACER /dev/vdb /dev/vdc');
    // Pendant que le plan est à l'écran, quelqu'un d'autre prend /dev/vdc : un système de fichiers, monté, avec des données.
    lire('sudo mkfs.ext4 -q -F /dev/vdc && sudo mkdir -p /mnt/donnees && sudo mount /dev/vdc /mnt/donnees && echo precieux | sudo tee /mnt/donnees/temoin >/dev/null');
    verdict('l\'arrangement : /dev/vdc est maintenant occupé, pendant que le plan est à l\'écran', lire('cat /mnt/donnees/temoin') === 'precieux', lire('findmnt -n /mnt/donnees'));
    await page.click('[data-action="executer-installation-forge"]');
    // L'hôte refait le diagnostic au moment du geste et refuse : l'écran doit RETIRER le plan périmé et refaire le relevé (SPK-DS-12, §6.11).
    await page.waitForFunction(() => !document.querySelector('#titre-plan-valide'), undefined, { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const reponse = await texte();
    dire(`APRÈS LE REFUS : ${reponse.slice(reponse.indexOf('Stockage relevé'), reponse.indexOf('Stockage relevé') + 1100)}`);
    await capturer(page, 'spk68-vm-garde-support-occupe', { hauteur: 2600 });
    verdict('SPK-68 : l\'engagement est REFUSÉ, avec une cause qui nomme le support (« un seul support libre ») et dit que le plan n\'est plus valable', /Le plan n’est plus valable/.test(reponse) && /un seul support libre/.test(reponse), (reponse.match(/Le plan n’est plus valable[^.]*\.[^.]*\./) ?? ['—'])[0]);
    verdict('SPK-68 : le plan périmé N\'EST PLUS à l\'écran — ni « Plan vérifié », ni « Exécuter », ni la frappe de confirmation', await page.locator('#titre-plan-valide').count() === 0 && await page.locator('[data-action="executer-installation-forge"]').count() === 0 && await page.locator('#confirmation-stockage-forge').count() === 0, 'aucun engagement offert');
    verdict('SPK-68 : le relevé est REFAIT : /dev/vdc porte maintenant son système de fichiers, et l\'écran ne dit plus « deux supports libres »', !/Deux supports libres sont détectés/.test(reponse) && /\/dev\/vdc\s+disque[^/]*porte \/mnt\/donnees/.test(reponse), (reponse.match(/\/dev\/vdc[^/]{0,100}/) ?? ['—'])[0]);
    verdict('SPK-68 : refusé AVANT toute écriture — aucun paquet, aucun pool, aucun /opt/sparkd — et les données de /dev/vdc sont intactes',
      !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(lire('command -v incus zpool caddy; true')) && /No such file/.test(lire('ls /opt/sparkd /etc/sparkd 2>&1; true')) && lire('cat /mnt/donnees/temoin') === 'precieux',
      lire('ls /opt/sparkd 2>&1').slice(0, 80));
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
