/**
 * Mesure sur la VM du banc : ce que CrowdSec et son videur nftables, depuis le dépôt amont, font réellement d'une Forge (SPK-204, seconde moitié).
 *
 * @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.3, §80.8 (le dépôt amont, à empreinte de clé vérifiée AVANT toute confiance, comme Zabbly), §80.2 point 2
 *       (le partage est désactivé par défaut), CLAUDE.md §15 bis
 *
 * Ce n'est PAS une épreuve du produit : une MESURE, qui ne rend aucun verdict. Elle relève ce que la spécification suppose — le dépôt publie-t-il pour la
 * distribution de la machine ? quelle est l'empreinte de sa clé ? quels ports et services les paquets ouvrent-ils (SEC-PORTS les lira) ? la table nftables du
 * videur est-elle bien à part ? **et surtout : le paquet partage-t-il quelque chose avec le service central dès l'installation ?** (§80.2 : désactivé par défaut).
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk204-mesures-crowdsec"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
export default async function jouer({ ssh, dire }) {
  const mesure = (titre, commande, delai = 120, taille = 1800) => {
    const r = ssh(commande, { tolerer: true, delai });
    dire(`--- ${titre}\n$ ${commande}\n(code ${r.code}) ${String(r.sortie ?? '').trim().slice(0, taille)}`);
    return r;
  };

  mesure('la machine', "grep -E '^(VERSION_CODENAME|VERSION_ID)=' /etc/os-release; dpkg --print-architecture");
  mesure('les ports qui écoutent AVANT', 'sudo ss -ltnupH | awk \'{print $1, $5, $7}\' | sort | head -30');

  // --- le dépôt : publie-t-il pour cette distribution ? ---------------------------------------------------------------------------------------------------
  const code = ssh("sed -n 's/^VERSION_CODENAME=//p' /etc/os-release", { tolerer: true }).sortie.trim();
  const base = 'https://packagecloud.io/crowdsec/crowdsec';
  for (const [dist, suite] of [['ubuntu', code], ['ubuntu', 'noble'], ['ubuntu', 'jammy'], ['any', 'any']]) {
    mesure(`dépôt ${dist}/${suite} : Release`, `curl -sSL -o /dev/null -w '%{http_code}' -m 30 ${base}/${dist}/dists/${suite}/InRelease; echo; curl -sSL -m 30 ${base}/${dist}/dists/${suite}/InRelease | head -8`, 90, 700);
  }
  mesure('la clé du dépôt : ses empreintes', `curl -fsSL -m 30 ${base}/gpgkey -o /tmp/crowdsec.key && gpg --show-keys --with-colons /tmp/crowdsec.key | grep -E '^(pub|fpr|uid)' | cut -c1-160`, 90);
  mesure('ce que le script officiel écrit (lecture seule : on ne l\'exécute pas)', `curl -fsSL -m 30 https://install.crowdsec.net | grep -nE 'packagecloud|gpg|keyring|deb |codename|\\.list|\\.sources' | head -30`, 90, 3000);

  // --- l'installation, avec la suite qui répond ------------------------------------------------------------------------------------------------------------
  // La suite d'Ubuntu qui porte le nom de la machine d'abord ; sinon la suite générique `any`, que le dépôt publie pour toute distribution.
  const candidats = [['ubuntu', code], ['any', 'any']];
  let choisie = null;
  for (const [dist, suite] of candidats) {
    const r = ssh(`curl -sSL -o /dev/null -w '%{http_code}' -m 30 ${base}/${dist}/dists/${suite}/InRelease`, { tolerer: true, delai: 60 });
    if (r.sortie.trim() === '200') { choisie = { dist, suite }; break; }
  }
  dire(`suite retenue pour l'installation de mesure : ${choisie ? `${choisie.dist}/${choisie.suite}` : 'AUCUNE'} (codename de la machine : ${code})`);
  if (!choisie) return;
  mesure('la clé et le dépôt, posés comme le produit les posera', `sudo install -d -m 0755 /etc/apt/keyrings && sudo curl -fsSL -m 30 ${base}/gpgkey -o /etc/apt/keyrings/crowdsec.asc && `
    + `printf 'Enabled: yes\\nTypes: deb\\nURIs: ${base}/${choisie.dist}\\nSuites: ${choisie.suite}\\nComponents: main\\nSigned-By: /etc/apt/keyrings/crowdsec.asc\\n' | sudo tee /etc/apt/sources.list.d/crowdsec.sources && sudo apt-get update 2>&1 | tail -5`, 300);
  mesure('apt : ce que le dépôt propose', 'apt-cache policy crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | head -20');
  mesure('apt : l\'installation simulée', 'sudo apt-get install -s --no-install-recommends crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | grep -E "^(Inst|Remv)|upgraded|newly" | head -30');

  const t0 = Date.now();
  mesure('INSTALLATION de crowdsec et du videur nftables, sans recommandations', 'sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | tail -15', 900);
  dire(`durée de l'installation : ${Math.round((Date.now() - t0) / 1000)} s`);

  mesure('les services', 'systemctl is-enabled crowdsec crowdsec-firewall-bouncer; systemctl is-active crowdsec crowdsec-firewall-bouncer; cscli version 2>&1 | head -4');
  mesure('les ports qui écoutent APRÈS', 'sudo ss -ltnupH | awk \'{print $1, $5, $7}\' | sort | head -30');
  mesure('les sources lues par l\'agent (acquisitions)', 'cat /etc/crowdsec/acquis.yaml 2>&1 | head -30; echo ---; ls /etc/crowdsec/acquis.d 2>&1; echo ---; sudo cscli metrics show acquisition 2>&1 | head -20');
  mesure('les collections et analyseurs installés', 'sudo cscli collections list 2>&1 | head -20; sudo cscli scenarios list 2>&1 | head -20', 120, 2500);
  mesure('le videur : son enregistrement et sa table nftables', 'sudo cscli bouncers list 2>&1 | head; echo ---; sudo nft list tables; echo ---; sudo nft list table ip crowdsec 2>&1 | head -30; echo ---; grep -nE "mode:|nftables|table|chain|priority|blacklists|set-only|api_url|update_frequency" /etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml | head -30');
  // --- LE POINT DU §80.2 : que partage le paquet, de lui-même ? ---------------------------------------------------------------------------------------
  mesure('LE PARTAGE : l\'API centrale est-elle enrôlée de l\'installation ? (identifiants en ligne, console)', 'ls -la /etc/crowdsec/online_api_credentials.yaml 2>&1; sudo cscli capi status 2>&1 | head -10; echo ---; sudo cscli console status 2>&1 | head -12', 120, 2500);
  mesure('LE PARTAGE : la configuration (online_client, partage des signaux)', 'grep -nE -B1 -A8 "online_client" /etc/crowdsec/config.yaml | head -40; echo ---; grep -n "share" /etc/crowdsec/config.yaml /etc/crowdsec/profiles.yaml 2>&1 | head', 60, 2500);
  mesure('les profils : ce que l\'agent fait d\'une alerte', 'cat /etc/crowdsec/profiles.yaml 2>&1 | head -30');
  mesure('les décisions de départ (listes communautaires ?)', 'sudo cscli decisions list 2>&1 | head -8; sudo cscli metrics 2>&1 | head -30', 120, 2500);
  mesure('la mémoire tenue', 'ps -o pid,rss,cmd -C crowdsec,crowdsec-firewall-bouncer 2>/dev/null | cut -c1-110; free -m | head -2');
  mesure('mises à jour : le hub', 'sudo cscli hub update 2>&1 | tail -5; sudo cscli hub upgrade 2>&1 | tail -5', 300);
  mesure('journal du service', 'journalctl -u crowdsec --no-pager -n 12 | cut -c1-200');
}
