/**
 * Mesure sur la VM du banc : (1) comment empêcher CrowdSec de partager avec le service central dès l'installation, (2) comment le videur nftables se configure,
 * (3) Suricata avec ses règles, sur l'interface publique réelle (SPK-204, troisième mesure).
 *
 * @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.2 point 2 (le partage est désactivé par défaut, Forge par Forge), §80.3, §80.8 · CLAUDE.md §11 (une évolution qui change la
 *       posture de consentement est documentée et soumise à validation humaine), §15 bis
 *
 * Ce n'est PAS une épreuve du produit : une MESURE, qui ne rend aucun verdict. La première mesure a montré que le paquet amont ENRÔLE la machine auprès de l'API centrale
 * à l'installation et active le partage des signaux : contraire à l'arbitrage du §80.2. Celle-ci cherche comment l'éviter AVANT le premier envoi, et ce que l'on peut
 * prouver. Les identifiants de l'API centrale ne sont JAMAIS affichés : seules les clés de leur fichier le sont.
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk204-mesures-partage"
 */
export default async function jouer({ ssh, dire }) {
  const mesure = (titre, commande, delai = 120, taille = 2200) => {
    const r = ssh(commande, { tolerer: true, delai });
    dire(`--- ${titre}\n$ ${commande.slice(0, 400)}\n(code ${r.code}) ${String(r.sortie ?? '').trim().slice(0, taille)}`);
    return r;
  };
  const base = 'https://packagecloud.io/crowdsec/crowdsec';

  // ============================== SURICATA ==============================================================================================================================
  mesure('suricata-update : un paquet à part ?', 'apt-cache policy suricata-update python3-suricata-update 2>&1 | head -12');
  mesure('INSTALLATION de suricata et suricata-update', 'sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends suricata suricata-update 2>&1 | tail -4', 900, 600);
  mesure('suricata-update est là ?', 'command -v suricata-update; suricata-update --version 2>&1 | head -3');
  const t1 = Date.now();
  mesure('suricata-update : les règles ET Open (réseau requis)', 'sudo suricata-update 2>&1 | tail -14', 600, 2500);
  dire(`durée de suricata-update : ${Math.round((Date.now() - t1) / 1000)} s`);
  mesure('les règles posées', 'sudo ls -la /var/lib/suricata/rules/; sudo wc -l /var/lib/suricata/rules/suricata.rules; sudo suricata-update list-enabled-sources 2>&1 | head -6');
  mesure('suricata en capture sur l\'interface publique (lancé à la main, 40 s)',
    "IF=$(ip -o route get 1.1.1.1 | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p'); sudo systemctl stop suricata; sudo timeout 60 suricata -c /etc/suricata/suricata.yaml --af-packet=$IF -l /tmp/suri >/tmp/suri.out 2>&1 & sleep 40; ps -o pid,rss,etime,cmd -C Suricata-Main | cut -c1-140; free -m | head -2; sudo tail -5 /tmp/suri.out | cut -c1-200; sudo ls /tmp/suri", 200);
  mesure('le journal d\'eve de cette capture', 'sudo ls -la /tmp/suri 2>&1 | head; sudo tail -c 300 /tmp/suri/eve.json 2>&1 | cut -c1-300');

  // ============================== CROWDSEC ==============================================================================================================================
  // Le dépôt générique `any`, la clé reçue, comme le produit les posera (la vérification d'empreinte sera dans le code de l'exécuteur).
  mesure('la clé et le dépôt', `sudo install -d -m 0755 /etc/apt/keyrings && sudo curl -fsSL -m 30 ${base}/gpgkey -o /etc/apt/keyrings/crowdsec.asc && `
    + `printf 'Enabled: yes\\nTypes: deb\\nURIs: ${base}/any\\nSuites: any\\nComponents: main\\nSigned-By: /etc/apt/keyrings/crowdsec.asc\\n' | sudo tee /etc/apt/sources.list.d/crowdsec.sources >/dev/null && sudo apt-get update 2>&1 | tail -2`, 300, 500);
  // (a) ce que fait la POSTINST : enrôle-t-elle l'API centrale, sous quelle condition ?
  mesure('le script d\'installation du paquet : ce qu\'il dit de l\'API centrale', "apt-get download crowdsec 2>&1 | tail -1; D=$(mktemp -d); dpkg-deb -e crowdsec_*.deb $D 2>/dev/null; grep -nEi 'online|capi|DISABLE|register|share|ENROLL' $D/postinst $D/preinst 2>/dev/null | head -30; rm -rf $D crowdsec_*.deb", 180);
  // (b) l'installation, avec la variable que la postinst honore peut-être ; puis sans.
  mesure('INSTALLATION de crowdsec avec DISABLE_ONLINE_API=true', 'sudo DISABLE_ONLINE_API=true DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | tail -6', 900, 900);
  mesure('l\'API centrale : état APRÈS cette installation', 'sudo ls -la /etc/crowdsec/online_api_credentials.yaml 2>&1; sudo cscli capi status 2>&1 | head -8; echo ---; sudo cscli console status 2>&1 | head -6');
  mesure('les CLÉS (pas les valeurs) du fichier d\'identifiants en ligne', "sudo sed -E 's/:.*/: <masqué>/' /etc/crowdsec/online_api_credentials.yaml 2>&1");
  mesure('config.yaml : la section api', "sudo sed -n '/^api:/,/^[a-z]/p' /etc/crowdsec/config.yaml | head -50");
  mesure('config.yaml : la section de l\'API serveur et du client en ligne, avec le partage', "sudo grep -nE 'online_client|sharing|pull|community|blocklist|credentials_path|share_' /etc/crowdsec/config.yaml /etc/crowdsec/config.yaml.local 2>&1 | head -20");
  mesure('la configuration lue par crowdsec', 'sudo cscli config show --key Config.API.Server.OnlineClient 2>&1 | head -20');
  // (c) couper le partage : par la configuration locale
  mesure('couper le partage et les listes communautaires, par config.yaml.local', `printf 'api:\\n  server:\\n    online_client:\\n      sharing: false\\n      pull:\\n        community: false\\n        blocklists: false\\n' | sudo tee /etc/crowdsec/config.yaml.local >/dev/null; sudo systemctl restart crowdsec; sleep 8; sudo cscli capi status 2>&1 | head -8`, 120);
  mesure('CAPI après config.yaml.local', 'sudo cscli console status 2>&1 | head -12');
  // (d) le videur nftables
  mesure('le videur : son fichier de configuration', 'sudo cat /etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml 2>&1 | sed -E "s/(api_key:).*/\\1 <masqué>/" | head -50');
  mesure('le videur : son unité et son état', 'systemctl is-enabled crowdsec-firewall-bouncer; systemctl is-active crowdsec-firewall-bouncer; systemctl cat crowdsec-firewall-bouncer 2>&1 | head -20; sudo journalctl -u crowdsec-firewall-bouncer --no-pager -n 8 | cut -c1-200');
  mesure('les sources lues : acquis.d', 'for f in /etc/crowdsec/acquis.d/*.yaml; do echo "== $f"; sudo cat $f; done 2>&1 | head -40');
  mesure('où Caddy écrit-il ses accès ?', 'ls -la /var/log/caddy 2>&1 | head -5; systemctl cat caddy-api.service 2>&1 | grep -nE "ExecStart|StandardOutput|log" | head -5; journalctl -u caddy-api --no-pager -n 2 2>&1 | cut -c1-160');
  mesure('la collection pour lire les alertes de Suricata', 'sudo cscli collections inspect crowdsecurity/suricata 2>&1 | head -12; sudo cscli parsers list 2>&1 | grep -i suricata | head -3');
  mesure('l\'échelle : les profils acceptent-ils duration_expr et un type `throttle` ?', 'sudo crowdsec -c /etc/crowdsec/config.yaml -t 2>&1 | tail -3; sudo cscli decisions add --ip 203.0.113.99 --type throttle --duration 5m --reason "mesure" 2>&1 | tail -2; sudo cscli decisions list -o raw 2>&1 | head -4; sudo cscli decisions delete --ip 203.0.113.99 2>&1 | tail -1');
}
