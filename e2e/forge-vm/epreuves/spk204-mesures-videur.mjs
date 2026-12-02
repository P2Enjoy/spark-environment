/**
 * Mesure sur la VM du banc : (1) l'enrôlement auprès de l'API centrale est-il évité par une réponse `debconf` prépositionnée, (2) comment le videur nftables s'enregistre et
 * pose sa table, (3) comment lancer Suricata sur l'interface publique réelle, et ce qu'il tient en mémoire (SPK-204, quatrième mesure).
 *
 * @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.2 point 2, §80.3, §80.4 (un ban couvre aussi les Sparks), §80.8 · CLAUDE.md §11, §15 bis
 *
 * Ce n'est PAS une épreuve du produit : une MESURE, qui ne rend aucun verdict. Les identifiants de l'API centrale et la clé du videur ne sont JAMAIS affichés.
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk204-mesures-videur"
 */
export default async function jouer({ ssh, dire }) {
  const mesure = (titre, commande, delai = 120, taille = 2200) => {
    const r = ssh(commande, { tolerer: true, delai });
    dire(`--- ${titre}\n$ ${commande.slice(0, 380)}\n(code ${r.code}) ${String(r.sortie ?? '').trim().slice(0, taille)}`);
    return r;
  };
  const base = 'https://packagecloud.io/crowdsec/crowdsec';

  // ============================== SURICATA : l'unité, l'interface, la mémoire ==================================================================================================
  mesure('INSTALLATION de suricata et suricata-update', 'sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends suricata suricata-update 2>&1 | tail -2; sudo suricata-update 2>&1 | tail -3', 900, 700);
  mesure('l\'unité de suricata', 'systemctl cat suricata 2>&1 | head -30; echo ---; cat /etc/default/suricata 2>&1 | head -20');
  mesure('suricata en capture sur l\'interface publique (60 s, journaux dans un dossier qui existe)',
    "IF=$(ip -o route get 1.1.1.1 | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p'); sudo systemctl stop suricata; sudo install -d /tmp/suri; (sudo timeout 90 suricata -c /etc/suricata/suricata.yaml --af-packet=$IF -l /tmp/suri >/tmp/suri.out 2>&1 &) ; sleep 45; ps -o pid,rss,etime,nlwp,cmd -C Suricata-Main | cut -c1-120; free -m | head -2; sudo tail -4 /tmp/suri.out | cut -c1-220; sudo ls /tmp/suri", 200);
  mesure('de l\'activité sur l\'interface, puis un événement', 'curl -sS -m 10 -o /dev/null http://testmynids.org/uid/index.html; sleep 5; sudo grep -c . /tmp/suri/eve.json; sudo grep -m2 \'"event_type":"alert"\' /tmp/suri/eve.json | cut -c1-400; sudo tail -3 /tmp/suri/suricata.log | cut -c1-200');

  // ============================== CROWDSEC : sans enrôlement ===================================================================================================================
  mesure('la clé et le dépôt', `sudo install -d -m 0755 /etc/apt/keyrings && sudo curl -fsSL -m 30 ${base}/gpgkey -o /etc/apt/keyrings/crowdsec.asc && `
    + `printf 'Enabled: yes\\nTypes: deb\\nURIs: ${base}/any\\nSuites: any\\nComponents: main\\nSigned-By: /etc/apt/keyrings/crowdsec.asc\\n' | sudo tee /etc/apt/sources.list.d/crowdsec.sources >/dev/null && sudo apt-get update 2>&1 | tail -1`, 300, 300);
  mesure('la question debconf de la postinst', 'apt-get download crowdsec >/dev/null 2>&1; D=$(mktemp -d); dpkg-deb -e crowdsec_*.deb $D; cat $D/templates 2>/dev/null | head -20; sed -n 17,52p $D/postinst; rm -rf $D crowdsec_*.deb', 200, 3500);
  mesure('INSTALLATION avec `crowdsec crowdsec/capi boolean false` prépositionné',
    "echo 'crowdsec crowdsec/capi boolean false' | sudo debconf-set-selections && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | tail -3", 900, 500);
  mesure('L\'API centrale : enrôlée ? (identifiants, statut)', 'sudo ls -la /etc/crowdsec/online_api_credentials.yaml 2>&1; sudo wc -c /etc/crowdsec/online_api_credentials.yaml; sudo cscli capi status 2>&1 | head -6; echo ---; sudo cscli console status 2>&1 | head -4');
  mesure('l\'agent fonctionne-t-il sans API centrale ?', 'systemctl is-active crowdsec; sudo journalctl -u crowdsec --no-pager -n 12 | cut -c1-200; sudo cscli lapi status 2>&1 | head -4; sudo ss -ltnH | grep -E ":(8080|6060) "');
  mesure('le videur : l\'enregistrement d\'une clé, SANS l\'afficher', "sudo cscli bouncers add spark-firewall -o raw > /tmp/cle.txt 2>/tmp/cle.err; echo \"code=$? taille=$(wc -c < /tmp/cle.txt) \"; cat /tmp/cle.err | head -3; sudo cscli bouncers list 2>&1 | head -6");
  mesure('le videur : la clé posée, la table nommée, démarré', "K=$(cat /tmp/cle.txt); sudo sed -i -E \"s|^api_key:.*|api_key: $K|\" /etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml; shred -u /tmp/cle.txt 2>/dev/null; sudo systemctl restart crowdsec-firewall-bouncer; sleep 6; systemctl is-active crowdsec-firewall-bouncer; sudo journalctl -u crowdsec-firewall-bouncer --no-pager -n 8 | sed -E 's/api_key=[^ ]*/api_key=<masqué>/' | cut -c1-200; sudo nft list tables", 120);
  mesure('la table du videur : ses chaînes et ses crochets', 'sudo nft list table ip crowdsec 2>&1 | head -30');
  mesure('le videur : les options de crochets disponibles (nftables_hooks ?)', 'sudo grep -nE "nftables_hooks|hook|forward" /etc/crowdsec/bouncers/crowdsec-firewall-bouncer.yaml | head; crowdsec-firewall-bouncer -h 2>&1 | head -12; crowdsec-firewall-bouncer -V 2>&1 | head -2');
  mesure('une décision de ban : atteint-elle la table, puis est-elle levée ?', 'sudo cscli decisions add --ip 203.0.113.99 --type ban --duration 10m --reason mesure 2>&1 | tail -1; sleep 14; sudo nft list set ip crowdsec crowdsec-blacklists 2>&1 | head -12; sudo cscli decisions delete --ip 203.0.113.99 2>&1 | tail -1; sleep 14; sudo nft list set ip crowdsec crowdsec-blacklists 2>&1 | head -8', 120);
  mesure('Caddy de la Forge : unité et journal', 'systemctl list-units --type=service --no-legend | grep -i caddy; journalctl -u caddy-api --no-pager -n 3 2>&1 | cut -c1-200');
}
