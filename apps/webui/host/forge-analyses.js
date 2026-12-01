/**
 * Lancer une analyse de sécurité de la Forge : l'hôte console, par SSH.
 *
 * @spec docs/BACKLOG.md#SPK-199 · docs/DAT.md §79.7 (« Analyser maintenant » :
 *       par où passe le geste ; `422` type hors liste, `409` une analyse
 *       tourne, `202` lancée ; l'audit `forge.scan`, signé) · §79.4 (l'unité
 *       `spark-analyse@<type>-console.service`, seule instance admise pour un
 *       geste de la console) · §73.2 (le patron : un script fermé, lu sur
 *       stdin, dont le seul argument est une valeur validée)
 *
 * Ni le navigateur ni sparkd ne lancent l'unité : sparkd est durci, et le
 * navigateur ne fournit qu'un TYPE, choisi dans une liste fermée, qui devient le
 * seul argument positionnel d'un script figé. `--no-block` : l'analyse dure
 * jusqu'à des heures ; le geste rend la main dès que systemd l'a acceptée.
 */

import { spawn } from 'node:child_process';

import { sshArgs } from './forge-paquets.js';

export const TYPES_ANALYSE = Object.freeze(['rapide', 'complete']);
export const LANCEMENT_TIMEOUT_MS = 60 * 1000;
const OCTETS_GARDES = 4 * 1024;

export class AnalyseRefusee extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Le type, s'il est l'un des deux de l'analyseur (§79.4). */
export function validerType(type) {
  if (!TYPES_ANALYSE.includes(type)) {
    throw new AnalyseRefusee(422, 'refused',
      `Type d’analyse inconnu : « ${String(type).slice(0, 40)} ». Admis : ${TYPES_ANALYSE.join(', ')}.`);
  }
  return type;
}

/**
 * Script fermé, lu sur stdin par `sh -s`. Il revalide son argument — la
 * console n'est pas la seule à pouvoir l'appeler — et dit son issue sur une
 * dernière ligne `marqueur=…`, la seule qu'on interprète.
 */
export const LANCEMENT_SCRIPT = String.raw`#!/bin/sh
set -u
[ "$#" -eq 1 ] || { printf 'marqueur=refuse\n'; exit 0; }
case "$1" in
  rapide|complete) ;;
  *) printf 'marqueur=refuse\n'; exit 0 ;;
esac
if [ "$(id -u 2>/dev/null || printf x)" = 0 ]; then
  admin() { "$@"; }
elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  admin() { sudo -n "$@"; }
else
  printf 'marqueur=sans_droit\n'
  exit 0
fi
sortie=$(admin systemctl start --no-block "spark-analyse@$1-console.service" 2>&1)
code=$?
printf '%s\n' "$sortie" | tail -n 10
printf 'marqueur=code:%s\n' "$code"
`;

/** La sortie du script devient une issue fermée. */
export function lireLancement(sortie, codeProcessus = 0) {
  const lignes = String(sortie ?? '').replace(/\r/g, '').split('\n');
  while (lignes.length && lignes[lignes.length - 1] === '') lignes.pop();
  const marqueur = lignes.length && /^marqueur=/.test(lignes[lignes.length - 1]) ? lignes.pop() : null;
  const texte = lignes.join('\n').slice(-OCTETS_GARDES);
  if (marqueur === 'marqueur=sans_droit') return { lancee: false, motif: 'sans_droit', sortie: '' };
  if (marqueur === 'marqueur=refuse') return { lancee: false, motif: 'refuse', sortie: '' };
  const code = /^marqueur=code:(\d+)$/.exec(marqueur ?? '');
  if (!code) {
    return { lancee: false, motif: 'transport', sortie: texte || `La Forge n’a pas rendu son issue (code ${codeProcessus}).` };
  }
  return Number(code[1]) === 0
    ? { lancee: true, motif: null, sortie: texte }
    : { lancee: false, motif: 'systemd', sortie: texte || `systemctl a rendu le code ${code[1]}.` };
}

/** Lance le script ; ne lève jamais : l'échec est une ISSUE. */
export function lancerAnalyse(server, type, { spawnFn = spawn, timeoutMs = LANCEMENT_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let enfant;
    try {
      enfant = spawnFn('ssh', sshArgs(server, [type]), { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (erreur) {
      resolve({ lancee: false, motif: 'transport', sortie: `OpenSSH n’a pas pu démarrer : ${erreur.message}` });
      return;
    }
    let sortie = '';
    let fini = false;
    const finir = (issue) => { if (!fini) { fini = true; clearTimeout(minuteur); resolve(issue); } };
    const minuteur = setTimeout(() => {
      enfant.kill?.('SIGTERM');
      finir({ lancee: false, motif: 'transport', sortie: 'La Forge n’a pas répondu en une minute.' });
    }, timeoutMs);
    const prendre = (morceau) => { sortie = (sortie + String(morceau)).slice(-4 * OCTETS_GARDES); };
    enfant.stdout?.on('data', prendre);
    enfant.stderr?.on('data', prendre);
    enfant.on('error', (erreur) => finir({ lancee: false, motif: 'transport', sortie: erreur.message }));
    enfant.on('close', (code) => finir(lireLancement(sortie, code)));
    enfant.stdin?.end(LANCEMENT_SCRIPT);
  });
}

/** Ce qu'une issue non lancée veut dire, en une phrase ; le manuel M8 dit quoi faire. */
export const MOTIFS_LANCEMENT = Object.freeze({
  sans_droit: 'Le compte SSH de la console n’a ni root ni sudo sans invite sur cette Forge.',
  refuse: 'La Forge a refusé le type d’analyse.',
  systemd: 'systemd a refusé de lancer l’analyse : l’unité est-elle installée ? (rejouer l’installation de sparkd)',
  transport: 'La Forge n’a pas pu être jointe par SSH.',
});
