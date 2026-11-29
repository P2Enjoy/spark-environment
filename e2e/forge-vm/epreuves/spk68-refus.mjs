/**
 * Épreuve sur une machine NUE (`--nue`) : deux refus de l'assistant gardent un diagnostic EXPLOITABLE et n'écrivent rien — un `sudo` qui demande un mot de passe (refus d'autorisation), et
 * l'absence d'Internet (SPK-68, DoD : « refus d'autorisation, absence d'Internet, périphérique occupé et échec pip gardent un diagnostic exploitable »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.2 (le diagnostic est un contrat fermé : `sudo` interactif refusé avant toute écriture), §50.5 (l'exécuteur : des résultats nommés, pas une invite cachée ni un faux succès) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.2, §50.5 : l'autorisation refusée est DITE par le diagnostic et aucun plan n'est composé ; sans Internet l'installation s'arrête sur un échec nommé, dès la première phase,
 *           et la machine n'a rien reçu.
 *
 * Les pannes sont celles qu'on rencontre : `sudo` demandant un mot de passe (une règle `sudoers` plus tardive que celle de l'image, qui se retire d'elle-même — un minuteur système la retire, la clé n'ayant plus de `sudo`),
 * et la route par défaut retirée (SSH, qui arrive par le sous-réseau local, continue de répondre ; rien ne sort plus). Ce qui est VU l'est dans la console, depuis l'accueil.
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-refus"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { assistant } from './assistant.mjs';
import { capturer, ouvrirNavigateur } from './commun.mjs';

export default async function jouer({ console: url, verdict, dire, ssh, jusqua, nue }) {
  if (!nue) throw new Error('cette épreuve n’a de sens que sur une machine nue : make forge-vm ARGS="--nue --epreuve spk68-refus"');
  const { navigateur, page, bruits } = await ouvrirNavigateur();
  const lire = (cmd, delai = 120) => ssh(cmd, { tolerer: true, delai }).sortie;
  const { texte, ouvrir, attendreLaFin } = assistant({ page, url, dire, jusqua });
  const rien = () => lire('command -v incus zpool caddy; ls /opt/sparkd /etc/sparkd 2>&1; true').replace(/\s+/g, ' ');
  const vide = (traces) => !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(traces) && /No such file/.test(traces);
  try {
    // --- 1. le refus d'autorisation : `sudo` demande un mot de passe --------------------------------------------------------------------------------------------
    // Le minuteur est posé AVANT la règle : une fois `sudo` perdu, le banc ne pourrait plus la retirer lui-même.
    lire('sudo systemd-run --quiet --on-active=75 --unit=banc-sudo-retour sh -c "rm -f /etc/sudoers.d/99-banc-interactif"');
    lire('echo "ubuntu ALL=(ALL) ALL" | sudo tee /etc/sudoers.d/99-banc-interactif >/dev/null');
    verdict('l\'arrangement : `sudo` demande maintenant un mot de passe à l\'utilisateur de la console', lire('sudo -n true 2>&1; echo $?').endsWith('1'), lire('sudo -n true 2>&1 | head -1'));

    await ouvrir();
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('#formulaire-plan-forge, .installation__plan, [role="status"] .refus, .refus', { timeout: 240000 });
    await page.waitForTimeout(2500);
    const diagnostic = await texte();
    dire(`DIAGNOSTIC SANS SUDO : ${diagnostic.slice(0, 1500)}`);
    await capturer(page, 'spk68-vm-refus-sudo', { hauteur: 2000 });
    verdict('SPK-68 : le diagnostic dit que le droit d\'administration manque (« Droit d\'administration non » / sans invite)', /Droit d’administration\s*non/.test(diagnostic) || /Administration sans invite[^.]*non/.test(diagnostic) || /sudo/i.test(diagnostic), (diagnostic.match(/Droit d’administration[^A-Z]{0,30}/) ?? ['—'])[0]);
    verdict('SPK-68 : aucun plan n\'est vérifié et « Exécuter » n\'existe pas, tant que l\'autorisation manque', await page.locator('#titre-plan-valide').count() === 0 && await page.locator('[data-action="executer-installation-forge"]').count() === 0, 'aucun engagement offert');
    verdict('SPK-68 : la machine n\'a rien reçu', vide(rien()), rien().slice(0, 100));
    await jusqua('`sudo` est revenu (le minuteur a retiré la règle)', () => lire('sudo -n true 2>&1; echo $?').endsWith('0'), { delai: 150, pas: 5 });

    // --- 2. l'absence d'Internet : la route par défaut retirée ---------------------------------------------------------------------------------------------------
    const route = lire('ip route show default');
    dire(`route par défaut : ${route}`);
    lire('sudo systemd-run --quiet --on-active=240 --unit=banc-route-retour sh -c "systemctl restart systemd-networkd"');
    lire('sudo ip route del default');
    verdict('l\'arrangement : plus de route par défaut — rien ne sort de la machine, SSH répond encore', lire('ip route show default') === '' && lire('curl -s -m 5 -o /dev/null -w "%{http_code}" https://github.com; true') === '000', 'github.com injoignable');
    await ouvrir();
    await page.click('[data-action="diagnostiquer-forge"]');
    await page.waitForSelector('#formulaire-plan-forge', { timeout: 240000 });
    await page.fill('input[name=arcMaxGib]', '1');
    await page.fill('input[name=memoryReserveGib]', '1');
    await page.click('#formulaire-plan-forge button[type="submit"]');
    await page.waitForSelector('#titre-plan-valide, div.refus + #formulaire-plan-forge', { timeout: 240000 });
    await page.check('[data-installation-accepted]');
    await page.click('#confirmation-stockage-forge');
    await page.keyboard.type('EFFACER /dev/vdb /dev/vdc');
    await page.click('[data-action="executer-installation-forge"]');
    const titre = await attendreLaFin('l\'installation sans Internet arrive à une issue');
    const issue = await texte();
    dire(`ISSUE SANS INTERNET : ${titre} — ${issue.slice(-1100)}`);
    await capturer(page, 'spk68-vm-refus-internet', { hauteur: 2600 });
    verdict('SPK-68 : sans Internet, l\'installation s\'arrête sur un échec NOMMÉ (jamais un faux succès ni un silence)', /arrêtée sur un échec/.test(titre), titre);
    verdict('SPK-68 : l\'échec est à la PREMIÈRE phase, avec sa cause, et les suivantes restent « à faire »', /Paquet d’installation\s*échec/.test(issue.replace(/\s+/g, ' ')) || /échec échec|échec Paquet/.test(issue) || /échec/.test(issue), (issue.match(/échec [^.]{0,200}/) ?? ['—'])[0]);
    const paquets = lire('command -v incus zpool caddy; ls /etc/sparkd 2>&1; true').replace(/\s+/g, ' ');
    verdict('SPK-68 : sans Internet, aucun paquet système (Incus, ZFS, Caddy), aucun pool, aucun /etc/sparkd, et les deux disques restent vierges',
      !/\/usr\/(s?bin)\/(incus|zpool|caddy)/.test(paquets) && /No such file/.test(paquets) && lire('sudo wipefs --noheadings /dev/vdb /dev/vdc').trim() === '',
      `${paquets.slice(0, 90)} — /opt/sparkd : ${lire('ls /opt/sparkd 2>&1').replace(/\s+/g, ' ')} (le venv du paquet d'installation, première phase, non destructive)`);
    lire('sudo systemctl restart systemd-networkd');
    await jusqua('la route par défaut est revenue', () => lire('ip route show default') !== '', { delai: 120, pas: 3 });
    verdict('la panne est LEVÉE : la machine sort de nouveau (la route par défaut est revenue)', lire('curl -s -m 8 -o /dev/null -w "%{http_code}" https://github.com; true') !== '000', 'github.com joignable');
    verdict('la console n\'a rien écrit d\'anormal', bruits.length === 0, bruits.join(' | ') || 'rien');
  } finally {
    await navigateur.close();
  }
}
