/**
 * Mesure sur la VM du banc : ce que Suricata installé depuis Ubuntu fait réellement d'une Forge (SPK-204, première moitié).
 *
 * @spec docs/BACKLOG.md#SPK-204 · docs/DAT.md §80.3, §80.8 (Suricata vient d'Ubuntu ; il écoute l'interface publique et `sparkbr0`), CLAUDE.md §15 bis
 *
 * Ce n'est PAS une épreuve du produit : une MESURE, qui ne rend aucun verdict. Elle relève ce que la spécification suppose et que personne n'a vu —
 * le nom de l'interface publique d'une machine (le §80.3 dit `eno1`, qui est celui de Scaleway, pas du banc), le paquet d'Ubuntu, les services et les ports
 * qu'il ouvre (le préflight SEC-PORTS les lira), la mémoire qu'il tient, ce que `suricata-update` demande à Internet et combien de temps il prend.
 *
 *   make forge-vm ARGS="--rapide --travail <dossier> --epreuve spk204-mesures-suricata"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
export default async function jouer({ ssh, dire }) {
  const mesure = (titre, commande, delai = 120, taille = 1500) => {
    const r = ssh(commande, { tolerer: true, delai });
    dire(`--- ${titre}\n$ ${commande}\n(code ${r.code}) ${String(r.sortie ?? '').trim().slice(0, taille)}`);
    return r;
  };

  mesure('la machine', "grep -E '^(VERSION_CODENAME|VERSION_ID)=' /etc/os-release; uname -r; nproc; free -m | head -2");
  mesure('les interfaces et la route par défaut', 'ip -o link | cut -d: -f2; echo ---; ip route show default; echo ---; ip -o -4 addr show | cut -c1-120');
  mesure('l\'interface de la route par défaut', "ip -o route get 1.1.1.1 | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p'");
  mesure('les ports qui écoutent AVANT', 'sudo ss -ltnupH | awk \'{print $1, $5, $7}\' | sort | head -30');

  mesure('apt : ce que les dépôts d\'Ubuntu proposent', 'apt-cache policy suricata crowdsec crowdsec-firewall-bouncer-nftables 2>&1 | head -30');
  mesure('apt : suricata sans recommandations, simulé', 'sudo apt-get install -s --no-install-recommends suricata 2>&1 | grep -E "^(Inst|Remv)|upgraded|newly" | head -40');

  const t0 = Date.now();
  mesure('INSTALLATION de suricata, sans recommandations', 'sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends suricata 2>&1 | tail -12', 900);
  dire(`durée de l'installation : ${Math.round((Date.now() - t0) / 1000)} s`);

  mesure('les services et leur état', 'systemctl is-enabled suricata; systemctl is-active suricata; systemctl list-unit-files "suricata*" "*suricata*" --no-legend | head; systemctl list-timers --all --no-legend | grep -i suric || echo "aucun minuteur suricata"');
  mesure('la version et les moteurs de capture', 'suricata -V; suricata --build-info 2>/dev/null | grep -iE "AF_PACKET|NFQueue|Rust|libpcap|PF_RING" | head');
  mesure('les ports qui écoutent APRÈS', 'sudo ss -ltnupH | awk \'{print $1, $5, $7}\' | sort | head -30');
  mesure('la configuration de capture par défaut', "grep -nE '^(af-packet|pcap):|^\\s+- interface:|^\\s+interface:|cluster-id|cluster-type|default-rule-path|rule-files:|^\\s+- suricata.rules|community-id' /etc/suricata/suricata.yaml | head -30");
  mesure('suricata-update (le paquet l\'apporte-t-il ?)', 'command -v suricata-update; suricata-update --version 2>&1 | head -2; ls /var/lib/suricata/rules 2>&1 | head; ls /etc/suricata | head -20');
  mesure('la configuration est-elle valide ?', 'sudo suricata -T -c /etc/suricata/suricata.yaml 2>&1 | tail -6', 300);

  const t1 = Date.now();
  mesure('suricata-update : les règles ET Open', 'sudo suricata-update 2>&1 | tail -15', 600, 2500);
  dire(`durée de suricata-update : ${Math.round((Date.now() - t1) / 1000)} s`);
  mesure('les règles posées', 'ls -la /var/lib/suricata/rules/ 2>&1 | head; wc -l /var/lib/suricata/rules/suricata.rules 2>&1; sudo suricata-update list-sources 2>&1 | head -5');

  mesure('suricata démarré sur l\'interface publique', "IF=$(ip -o route get 1.1.1.1 | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p'); echo interface=$IF; sudo systemctl restart suricata; sleep 25; systemctl is-active suricata; journalctl -u suricata --no-pager -n 15 | cut -c1-200", 300);
  mesure('la mémoire tenue par suricata, règles chargées', "ps -o pid,rss,vsz,cmd -C Suricata-Main 2>/dev/null | cut -c1-120; free -m | head -2");
  mesure('eve.json : où et quoi', 'ls -la /var/log/suricata/ 2>&1 | head; sudo tail -c 600 /var/log/suricata/eve.json 2>&1 | cut -c1-300');
  mesure('la rotation des journaux fournie par le paquet', 'ls /etc/logrotate.d | grep -i suric; cat /etc/logrotate.d/suricata 2>&1 | head -20');
}
