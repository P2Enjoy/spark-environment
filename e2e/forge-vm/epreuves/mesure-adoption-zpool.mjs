/**
 * MESURE sur la VM du banc, pas une preuve du produit : que font réellement les remèdes possibles à l'adoption d'un zpool qui PORTE des données (docs/INCONSISTENCY_REPORT.md, 2026-11-29) ?
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 (les trois constats de pool, dont « le zpool est là, Incus l'ignore ») · docs/INCONSISTENCY_REPORT.md (l'arbitrage demandé) · CLAUDE.md §15 bis
 *
 * Le scénario est celui d'une réinstallation de l'OS qui garde les disques : Incus perd sa base (`/var/lib/incus` vidé), le zpool `spark` reste IMPORTÉ avec ses datasets (`spark/containers/<cellule>`…).
 * Trois gestes sont mesurés, sur Incus réel : (1) ce que fait le produit aujourd'hui, `incus storage create … source=<zpool>` ; (2) déclarer le pool sur un dataset enfant VIDE ; (3) `incus admin recover`.
 * Chaque mesure DIT ce qu'Incus a répondu et ce qui est advenu de la cellule et de son fichier témoin. Rien n'est asserté sur le produit : c'est de la matière pour l'arbitrage du responsable.
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve mesure-adoption-zpool"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
export default async function jouer({ verdict, dire, ssh, jusqua }) {
  const sh = (cmd, delai = 300) => ssh(cmd, { tolerer: true, delai }).sortie;
  const bref = (t, n = 700) => t.replace(/\s+/g, ' ').slice(0, n);

  // --- l'état d'avant : une cellule posée DIRECTEMENT chez Incus (le produit n'est pas le sujet), avec un témoin ---------------------------------------------------------------
  dire(`lancement : ${bref(sh('sudo incus launch images:alpine/3.21 ancien -s spark 2>&1 | tail -2'))}`);
  await jusqua('la cellule tourne', () => /RUNNING/.test(sh('sudo incus list ancien -f csv -c s')), { delai: 180, pas: 3 });
  sh("sudo incus exec ancien -- sh -c 'echo precieux > /root/temoin && sync'");
  const avant = sh("sudo zfs list -r -H -o name spark | head -30");
  dire(`datasets d'avant : ${bref(avant, 500)}`);
  verdict('l\'arrangement : une cellule Incus réelle, son témoin écrit, des datasets `spark/containers/…` sur le zpool', /spark\/containers\/ancien/.test(avant) && sh("sudo incus exec ancien -- cat /root/temoin") === 'precieux', bref(avant, 160));

  // --- la perte : réinstallation de l'OS qui garde les disques — Incus et sparkd arrêtés, la base d'Incus vidée, le zpool toujours IMPORTÉ --------------------------------------------
  // Un redémarrage de la machine, comme une vraie réinstallation : Incus et sparkd arrêtés, l'ancienne base d'Incus mise de côté — pas supprimée —, puis `reboot`. Sans lui, la cellule survit à `incusd`
  // (son `lxc monitor` reste) et retient l'interface du pont : Incus ne peut plus créer un réseau de ce nom (mesuré). Le zpool se réimporte au démarrage ; Incus repart sur une base vierge.
  sh('sudo systemctl stop sparkd 2>&1; sudo systemctl stop incus.service incus.socket incus-user.service incus-user.socket 2>&1; sleep 2; sudo mv /var/lib/incus /var/lib/incus.perdu 2>&1; sudo mkdir -p /var/lib/incus; sudo chmod 711 /var/lib/incus; true');
  dire(`base mise de côté : ${bref(sh('sudo ls /var/lib/incus.perdu | head -6 | tr "\\n" " "; echo "--- nouvelle base : $(sudo ls -A /var/lib/incus | wc -l) entrée(s)"'), 140)}`);
  ssh('sudo reboot', { tolerer: true, delai: 15 });
  await new Promise((r) => setTimeout(r, 20000));
  await jusqua('la machine est revenue (SSH)', () => ssh('true', { tolerer: true, delai: 10 }).code === 0, { delai: 300, pas: 5 });
  await jusqua('le zpool `spark` est réimporté avec ses datasets', () => /spark\/containers\/ancien/.test(sh('sudo zfs list -r -H -o name spark 2>&1')), { delai: 180, pas: 5 });
  sh('sudo systemctl start incus.socket incus.service 2>&1; sleep 8; sudo incus admin init --minimal 2>&1 | tail -3');
  dire(`Incus après la perte : pools ${bref(sh('sudo incus storage list -f csv 2>&1'), 120)} | instances ${bref(sh('sudo incus list -f csv 2>&1'), 80) || 'aucune'}`);
  verdict('la perte : Incus ne connaît plus la cellule, le zpool `spark` est importé et porte toujours ses datasets', !/ancien/.test(sh('sudo incus list -f csv 2>&1')) && /spark\/containers\/ancien/.test(sh('sudo zfs list -r -H -o name spark')), 'cellule inconnue, datasets présents');

  // --- M1 : ce que le produit fait aujourd'hui --------------------------------------------------------------------------------------------------------------------------------
  const m1 = sh('sudo incus storage create spark zfs source=spark 2>&1');
  dire(`M1 — storage create spark zfs source=spark : ${bref(m1, 300)}`);
  verdict('M1 : Incus REFUSE de déclarer le pool sur un zpool qui porte déjà des datasets (le défaut du produit, sur un zpool structuré par Incus)', /isn.t empty|not empty/i.test(m1), bref(m1, 200));

  // --- M2 : un dataset enfant VIDE : non destructif, mais n'adopte rien -----------------------------------------------------------------------------------------------------
  const m2 = sh('sudo incus storage create neuf zfs source=spark/neuf 2>&1');
  dire(`M2 — storage create neuf zfs source=spark/neuf : ${bref(m2, 300)} | datasets : ${bref(sh('sudo zfs list -r -H -o name spark | grep -c .; sudo zfs list -H -o name spark/neuf 2>&1'), 120)}`);
  dire(`M2 — la cellule d'avant est-elle revenue ? incus list : ${bref(sh('sudo incus list -f csv 2>&1'), 80) || 'aucune'} ; son dataset : ${bref(sh('sudo zfs list -H -o name spark/containers/ancien 2>&1'), 80)}`);
  verdict('M2 : un dataset enfant vide est accepté par Incus, sans toucher aux datasets d\'avant — et la cellule N\'EST PAS revenue', /Storage pool neuf created|created/i.test(m2) && !/ancien/.test(sh('sudo incus list -f csv 2>&1')) && /spark\/containers\/ancien/.test(sh('sudo zfs list -r -H -o name spark')), bref(m2, 160));
  sh('sudo incus storage delete neuf 2>&1; true');

  // --- M3 : `incus admin recover` — la voie qu'Incus documente --------------------------------------------------------------------------------------------------------------------
  // Les réponses du questionnaire sont données sur l'entrée standard : pool « spark », pilote zfs, source « spark », aucune propriété, aucun autre pool, on scanne, puis ENTRÉE pour ce qui manque.
  // Première passe (mesurée) : `incus admin recover` retrouve le pool et la cellule MAIS exige que le réseau qu'elle référence existe (« You are currently missing: Network sparkbr0 »). Le bridge est donc recréé
  // d'abord — ce que fait déjà la phase « socle réseau » de l'assistant — puis la récupération est confirmée.
  dire(`bridge recréé avant la récupération : ${bref(sh('sudo incus network create sparkbr0 ipv4.address=10.77.0.1/24 ipv4.nat=true ipv6.address=none 2>&1'), 120)}`);
  const reponses = ['yes', 'spark', 'zfs', 'spark', '', 'no', 'yes', 'yes', '', ''].join('\n');
  const m3 = sh(`printf '${reponses.replace(/\n/g, '\\n')}' | sudo timeout 120 incus admin recover 2>&1`, 180);
  dire(`M3 — incus admin recover (sortie) : ${bref(m3.slice(m3.indexOf('Scanning for unknown volumes')), 1500)}`);
  const liste = sh('sudo incus list -f csv -c ns 2>&1');
  dire(`M3 — incus list après : ${bref(liste, 160)} ; pools : ${bref(sh('sudo incus storage list -f csv 2>&1'), 160)}`);
  const demarre = /ancien/.test(liste) ? sh('sudo incus start ancien 2>&1; sleep 4; sudo incus exec ancien -- cat /root/temoin 2>&1') : '(la cellule n\'est pas revenue)';
  dire(`M3 — la cellule démarre-t-elle, et son témoin ? : ${bref(demarre, 200)}`);
  verdict('M3 : `incus admin recover` rend la cellule à Incus, avec son témoin intact', /ancien/.test(liste) && /precieux/.test(demarre), `${bref(liste, 100)} — ${bref(demarre, 80)}`);
}
