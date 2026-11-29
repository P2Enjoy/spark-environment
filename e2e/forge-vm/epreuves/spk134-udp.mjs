/**
 * Épreuve sur la VM du banc : le préflight relève aussi les écoutes UDP (SPK-134) — sur une Forge d'installation fraîche, avec de VRAIS sockets d'écoute.
 *
 * @spec docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6 (la surface se relève aussi en UDP : seul le client DHCP, 68, est admis public) · CLAUDE.md §15 bis
 * @verifies docs/BACKLOG.md#SPK-134 · docs/DAT.md §31.6 : une écoute UDP PUBLIQUE nouvelle rougit `SEC-PORTS` en la nommant (`5555/udp`) ; la même écoute liée au bridge privé ou à la boucle
 *           locale ne l'est pas ; la Forge retirée du banc redevient verte.
 *
 * Aucune console n'est nécessaire : le préflight est la commande que l'exploitant lance sur la Forge (`python -m sparkd.preflight`). Les écoutes sont de vrais processus Python sur la machine.
 *
 *   make forge-vm ARGS="--travail <dossier> --epreuve spk134-udp"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
export default async function jouer({ verdict, ssh }) {
  const lire = (cmd, delai = 180) => ssh(cmd, { tolerer: true, delai });
  const preflight = () => lire('sudo /opt/sparkd/venv/bin/python -m sparkd.preflight');
  const ecoute = (nom, adresse, port) => lire(`sudo systemd-run --quiet --unit=${nom} python3 -c "import socket,time; s=socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(('${adresse}', ${port})); time.sleep(900)"`);
  const ligne = (sortie) => (sortie.match(/^\[(?:ECHEC |OK     |INCONNU)\s*\] SEC-PORTS.*$/m) ?? sortie.match(/SEC-PORTS.*/) ?? ['SEC-PORTS absent'])[0];
  const avant = preflight();
  verdict('référence : sans écoute de plus, SEC-PORTS est vert', /SEC-PORTS/.test(avant.sortie) && !/\[ECHEC \] SEC-PORTS/.test(avant.sortie), ligne(avant.sortie));

  // Une écoute UDP PUBLIQUE (toutes les adresses) : rouge, et nommée.
  ecoute('banc-udp-public', '0.0.0.0', 5555);
  const ecoutee = lire('ss -lnuH | grep 5555').sortie;
  const rouge = preflight();
  verdict('SPK-134 : une écoute UDP sur toutes les adresses rougit SEC-PORTS et nomme `5555/udp`', rouge.code !== 0 && /\[ECHEC \] SEC-PORTS/.test(rouge.sortie) && /5555\/udp/.test(rouge.sortie), `${ligne(rouge.sortie)} — ${ecoutee.replace(/\s+/g, ' ')}`);
  lire('sudo systemctl stop banc-udp-public');

  // La même écoute liée au bridge privé, puis à la boucle locale : pas exposée, donc pas dénoncée.
  const pont = lire("ip -4 -o addr show sparkbr0 | awk '{print $4}' | cut -d/ -f1").sortie;
  ecoute('banc-udp-pont', pont, 5556);
  ecoute('banc-udp-boucle', '127.0.0.1', 5557);
  const vert = preflight();
  verdict('SPK-134 : la même écoute liée au bridge privé (`sparkbr0`) ou à la boucle locale n\'est PAS dénoncée', !/\[ECHEC \] SEC-PORTS/.test(vert.sortie) && !/555[67]\/udp/.test(vert.sortie), `${ligne(vert.sortie)} — pont ${pont}`);
  lire('sudo systemctl stop banc-udp-pont banc-udp-boucle');

  const apres = preflight();
  verdict('SPK-134 : écoutes retirées, la Forge redevient verte', apres.code === 0 && !/\[ECHEC \] SEC-PORTS/.test(apres.sortie), ligne(apres.sortie));
}
