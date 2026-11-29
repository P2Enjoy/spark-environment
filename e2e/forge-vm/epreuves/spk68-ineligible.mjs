/**
 * Épreuve sur une machine NUE (`--nue`) : une machine INÉLIGIBLE reçoit un refus nommé, sans proposition de repli, et rien n'y est écrit (SPK-68, DoD : « un seul support libre »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 (la proposition de stockage, sans choix implicite : deux supports libres sur deux disques distincts, sinon un refus qui dit lequel des cas on a sous les yeux) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 : un SEUL support libre — `/dev/vdc` porte un système de fichiers monté — n'ouvre aucun engagement, ne propose aucun repli, et n'écrit rien.
 *
 * L'arrangement (un disque occupé) passe par SSH sur la machine ; ce qui est VU l'est dans la console, depuis l'accueil.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-ineligible"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

export default async function jouer({ console: url, verdict, dire, ssh, jusqua, nue }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-ineligible"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir } = assistant({ page, url, dire, jusqua });
  try {
    // Un disque de données déjà occupé : un système de fichiers, monté, avec un fichier qu'on doit retrouver intact.
    lire('sudo mkfs.ext4 -q -F /dev/vdc && sudo mkdir -p /mnt/donnees && sudo mount /dev/vdc /mnt/donnees && echo precieux | sudo tee /mnt/donnees/temoin >/dev/null');
    verdict('l\'arrangement : /dev/vdc porte des données, montées', lire('cat /mnt/donnees/temoin') === 'precieux', lire('findmnt -n /mnt/donnees'));

    await ouvrir();
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('#titre-installation-stockage', { timeout: 240000 });
    await page.waitForTimeout(1500);
    const releve = await texte();
    dire(`RELEVÉ : ${releve.slice(releve.indexOf('Stockage relevé'), releve.indexOf('Stockage relevé') + 1500)}`);
    await capturer(page, 'spk68-vm-ineligible-releve', { hauteur: 2200 });
    verdict('SPK-68 : /dev/vdb est le SEUL support libre, et le refus du miroir le dit', /\/dev\/vdb\s+disque[^/]*support libre/.test(releve) && !/Deux supports libres sont détectés/.test(releve), (releve.match(/(Aucun|Un seul|Un unique)[^.]*\./) ?? ['—'])[0]);
    verdict('SPK-68 : /dev/vdc, qui porte des données montées, n\'est PAS proposé à l\'effacement', !/\/dev\/vdc\s+disque[^/]*support libre/.test(releve), (releve.match(/\/dev\/vdc[^/]{0,120}/) ?? ['—'])[0]);
    verdict('SPK-68 : aucune confirmation destructive n\'est offerte', await page.locator('#confirmation-stockage-forge').count() === 0 && !/EFFACER/.test(releve), 'aucun champ EFFACER');
    verdict('SPK-68 : aucune proposition de repli (pas de pool sur fichier, pas de « créer quand même »)', !/pool sur fichier|loop|créer quand même/i.test(releve), 'aucun repli');

    // Le plan, demandé quand même : il est refusé, et la machine n'a rien reçu.
    await page.fill('input[name=arcMaxGib]', '1');
    await page.fill('input[name=memoryReserveGib]', '1');
    await page.click('#formulaire-plan-forge button[type="submit"]');
    await page.waitForTimeout(8000);
    const plan = await texte();
    dire(`APRÈS LE PLAN DEMANDÉ : ${plan.slice(plan.indexOf('Plan d’installation'), plan.indexOf('Plan d’installation') + 900)}`);
    await capturer(page, 'spk68-vm-ineligible-plan', { hauteur: 2400 });
    verdict('SPK-68 : le plan n\'est PAS vérifié, et « Exécuter » n\'existe pas', await page.locator('#titre-plan-valide').count() === 0 && await page.locator('[data-action="executer-installation-forge"]').count() === 0, 'aucun plan vérifié');
    const traces = lire('command -v incus zpool caddy; ls /opt/sparkd /etc/sparkd 2>&1; true').replace(/\s+/g, ' ');
    verdict('SPK-68 : la machine n\'a rien reçu (ni Incus, ni zpool, ni sparkd) et les données de /dev/vdc sont intactes', !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(traces) && /No such file/.test(traces) && lire('cat /mnt/donnees/temoin') === 'precieux', traces.slice(0, 120));
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
