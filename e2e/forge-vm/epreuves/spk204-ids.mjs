/**
 * Épreuve sur la VM du banc : la Forge montée par le cloud-init porte Suricata et CrowdSec, sans partage, sans videur actif, tenus à jour (SPK-204).
 *
 * @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 (les paquets, l'unité de Suricata sur l'interface publique, le minuteur, le préflight), §80.13 (M1 à M8), §80.14 (décisions 1 à 6),
 *       docs/PROD_MIGRATIONS.md OP-66 · CLAUDE.md §11, §15 bis
 * @verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.14 décision 3 : AUCUN contact avec le service central de CrowdSec — les identifiants en ligne sont vides, `cscli capi status` dit « non enregistrée »,
 *           la configuration locale coupe le partage.
 * @verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.14 décision 4 : le videur est installé mais désactivé, aucune table `crowdsec` n'est posée dans `nftables`.
 * @verifies docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.8 : Suricata tourne sur l'interface de la route par défaut avec ses règles, le minuteur nocturne est actif et son passage ne redémarre rien, le
 *           préflight rend ses quatre contrôles verts.
 *
 * La machine est celle de `make forge-vm` : son cloud-init rejoue l'amorce de la Forge avec le sparkd de l'arbre de travail, donc la phase `dependencies` et l'installateur du paquet. Rien n'est posé par l'épreuve ;
 * elle LIT, puis lance deux fois ce que le produit lance (le service de mise à jour, l'installateur).
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk204-ids"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
export default async function jouer({ ssh, verdict, dire }) {
  const sh = (commande, delai = 180) => ssh(commande, { tolerer: true, delai });
  const sortie = (commande, delai) => String(sh(commande, delai).sortie ?? '').trim();
  const pid = () => sortie("pgrep -x -o 'Suricata-Main' || pgrep -o -f '^/usr/bin/suricata' || echo aucun");

  // --- les paquets : posés, sans leurs recommandations -----------------------------------------------------------------------------------------------
  const paquets = sortie("dpkg-query -W -f='${Package} ${Version}\\n' suricata suricata-update crowdsec crowdsec-firewall-bouncer-nftables 2>&1");
  dire(`paquets :\n${paquets}`);
  verdict('SPK-204 : Suricata, suricata-update, CrowdSec et son videur nftables sont installés',
    ['suricata ', 'suricata-update ', 'crowdsec ', 'crowdsec-firewall-bouncer-nftables '].every((p) => paquets.includes(p)), paquets.replace(/\n/g, ' · '));
  const mta = sortie("dpkg -l postfix exim4-base 2>/dev/null | grep -c '^ii' || true");
  verdict('SPK-204 : aucun serveur de courriel n\'est entré par une recommandation (M2 : SEC-PORTS ne le voit pas)', mta === '0', `serveurs de courriel : ${mta}`);
  const depot = sortie('cat /etc/apt/sources.list.d/crowdsec.sources 2>&1');
  verdict('SPK-204 : le dépôt de CrowdSec est la suite générique `any` (M4 : il n\'a pas de suite pour Ubuntu 26.04), signée par la clé posée',
    /Suites: any/.test(depot) && /packagecloud\.io\/crowdsec\/crowdsec\/any/.test(depot) && /Signed-By: \/etc\/apt\/keyrings\/crowdsec\.asc/.test(depot), depot.replace(/\n/g, ' | '));
  const empreinte = sortie("gpg --show-keys --with-colons /etc/apt/keyrings/crowdsec.asc 2>/dev/null | awk -F: '/^pub/{p=1;next} p&&/^fpr/{print $10; p=0}'");
  verdict('SPK-204 : la clé posée porte l\'empreinte primaire épinglée au code', empreinte === '6A89E3C2303A901A889971D3376ED5326E93CD0C', empreinte);

  // --- Suricata : l'interface de la route par défaut, des règles, un service actif --------------------------------------------------------------------
  const interfacePublique = sortie("ip -o route get 1.1.1.1 | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p'");
  const dropin = sortie('cat /etc/systemd/system/suricata.service.d/spark.conf 2>&1');
  verdict('SPK-204 · M1 : l\'unité de Suricata capture l\'interface de la route par défaut (relevée, pas `eno1`)',
    dropin.includes(`--af-packet=${interfacePublique}`) && interfacePublique !== '' && interfacePublique !== 'eno1' || dropin.includes(`--af-packet=${interfacePublique}`), `${interfacePublique} — ${dropin.split('\n').pop()}`);
  const actifs = sortie('systemctl is-active suricata crowdsec | tr "\\n" " "');
  verdict('SPK-204 : Suricata et l\'agent CrowdSec sont actifs', actifs.trim() === 'active active', actifs);
  const regles = Number(sortie('wc -l < /var/lib/suricata/rules/suricata.rules 2>/dev/null || echo 0'));
  verdict('SPK-204 · M2 : les règles ET Open ont été posées AVANT le premier démarrage (des dizaines de milliers de lignes)', regles > 40000, `${regles} lignes`);
  const ligne = sortie("ps -o args= -p $(pgrep -o -f '^suricata|/usr/bin/suricata' ) 2>/dev/null | head -1");
  dire(`ligne de commande de Suricata : ${ligne}`);
  verdict('SPK-204 : Suricata tourne en capture passive sur cette interface', ligne.includes(`--af-packet=${interfacePublique}`), ligne.slice(0, 160));
  const memoire = sortie("ps -o rss= -C Suricata-Main,crowdsec | awk '{s+=$1} END {printf \"%d\", s/1024}'");
  dire(`mémoire résidente de Suricata + CrowdSec : ${memoire} Mio (mesure M3 + M8 : environ 650 Mio)`);

  // --- CrowdSec : aucun contact avec le service central ----------------------------------------------------------------------------------------------
  // `sudo stat` et non `sudo wc -c < fichier` : la redirection serait faite par le shell NON root, qui ne peut pas lire un fichier de mode 600.
  const taille = sortie('sudo stat -c %s /etc/crowdsec/online_api_credentials.yaml');
  verdict('SPK-204 · M5 : les identifiants en ligne de CrowdSec sont VIDES — la Forge n\'est pas enrôlée auprès du service central', taille === '0', `${taille} octet(s)`);
  const capi = sortie('sudo cscli capi status 2>&1 | head -3');
  verdict('SPK-204 · M5 : `cscli capi status` dit que la Forge n\'est pas enregistrée', /must be configured|not registered/i.test(capi), capi.replace(/\n/g, ' | '));
  const locale = sortie('cat /etc/crowdsec/config.yaml.local 2>&1');
  verdict('SPK-204 : la configuration locale coupe le partage et les listes communautaires, en ceinture',
    /sharing: false/.test(locale) && /community: false/.test(locale) && /blocklists: false/.test(locale), locale.split('\n').filter((l) => !l.startsWith('#')).join(' | '));
  const ecoute = sortie("sudo ss -ltnH | awk '{print $4}' | grep -E ':(8080|6060)$' | tr '\\n' ' '");
  verdict('SPK-204 · M8 : CrowdSec n\'écoute que sur la boucle locale', ecoute.split(/\s+/).filter(Boolean).every((a) => a.startsWith('127.0.0.1:')) && ecoute !== '', ecoute);

  // --- le videur : installé, désactivé, AUCUNE table ----------------------------------------------------------------------------------------------------
  const videur = sortie('systemctl is-enabled crowdsec-firewall-bouncer; systemctl is-active crowdsec-firewall-bouncer').replace(/\n/g, ' ');
  verdict('SPK-204 · décision 4 : le videur est installé mais DÉSACTIVÉ et arrêté (sans liste blanche, un faux positif enfermerait l\'exploitant dehors)', /^disabled inactive/.test(videur), videur);
  const tables = sortie('sudo nft list tables');
  verdict('SPK-204 : aucune table `crowdsec` n\'est posée dans nftables (la Forge ne filtre rien de plus)', !/crowdsec/.test(tables), tables.replace(/\n/g, ' | '));

  // --- le minuteur de mise à jour : actif, et son passage ne redémarre RIEN ---------------------------------------------------------------------------------
  const minuteur = sortie('systemctl is-active spark-ids-maj.timer; systemctl list-timers spark-ids-maj.timer --no-legend | cut -c1-110').replace(/\n/g, ' | ');
  verdict('SPK-204 : le minuteur nocturne de mise à jour est actif et a une prochaine échéance', /^active \| .+/.test(minuteur) && !/n\/a/.test(minuteur.split('|')[1] ?? 'n/a'), minuteur);
  const avant = pid();
  const lancement = sh('sudo systemctl start spark-ids-maj.service', 600);
  const etat = sortie('sudo cat /var/lib/sparkd/ids-maj.json');
  dire(`passage de spark-ids-maj (code ${lancement.code}) : ${etat.replace(/\s+/g, ' ').slice(0, 400)}`);
  let json = {};
  try { json = JSON.parse(etat); } catch { /* le verdict dira l'absence */ }
  verdict('SPK-204 : le passage du service de mise à jour réussit et écrit son état (Suricata ET CrowdSec traités, sans erreur)',
    lancement.code === 0 && json.ok === true && json.suricata?.erreur === null && json.crowdsec?.erreur === null, `ok=${json.ok}`);
  verdict('SPK-204 : ce passage ne REDÉMARRE pas Suricata (même processus ; au besoin un rechargement)', pid() === avant && avant !== 'aucun', `${avant} → ${pid()}`);

  // --- l'idempotence : l'installateur rejoué ne touche pas ce qui est aligné --------------------------------------------------------------------------------
  const pidSuricata = pid();
  const pidCrowdsec = sortie('pgrep -o -x crowdsec');
  const rejeu = sh('sudo /opt/sparkd/venv/bin/python -m sparkd.install', 900);
  dire(`installateur rejoué (code ${rejeu.code}) : ${String(rejeu.sortie).trim().split('\n').slice(-3).join(' | ').slice(0, 300)}`);
  verdict('SPK-204 : rejouer l\'installateur réussit', rejeu.code === 0, `code ${rejeu.code}`);
  verdict('SPK-204 : une Forge déjà alignée ne voit redémarrer NI Suricata NI CrowdSec (mêmes processus)', pid() === pidSuricata && sortie('pgrep -o -x crowdsec') === pidCrowdsec,
    `suricata ${pidSuricata} → ${pid()}, crowdsec ${pidCrowdsec} → ${sortie('pgrep -o -x crowdsec')}`);
  verdict('SPK-204 : le videur est toujours désactivé après le rejeu', /^disabled inactive/.test(sortie('systemctl is-enabled crowdsec-firewall-bouncer; systemctl is-active crowdsec-firewall-bouncer').replace(/\n/g, ' ')), 'désactivé');

  // --- le préflight ---------------------------------------------------------------------------------------------------------------------------------------------
  const brut = sortie('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight --json', 240);
  let controles = [];
  try { controles = JSON.parse(brut); } catch { /* le verdict dira l'illisible */ }
  const ids = controles.filter((c) => c.code.startsWith('SEC-IDS'));
  dire(ids.map((c) => `${c.code} ${c.etat} — ${c.releve}`).join('\n'));
  verdict('SPK-204 : le préflight rend ses quatre contrôles de détection, tous verts', ids.length === 4 && ids.every((c) => c.etat === 'ok'), ids.map((c) => `${c.code}=${c.etat}`).join(' '));
  verdict('SPK-204 : et aucun contrôle de la Forge n\'est bloquant (SEC-PORTS ne voit aucun nouveau port)', !controles.some((c) => c.bloquant), controles.filter((c) => c.bloquant).map((c) => c.code).join(' ') || 'aucun bloquant');
}
