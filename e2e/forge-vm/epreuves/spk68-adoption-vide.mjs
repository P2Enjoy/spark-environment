/**
 * Épreuve sur une machine NUE (`--nue`) : l'adoption d'un zpool VIDE, exporté — le cas le plus simple de SPK-68 (« le zpool est là, Incus ne l'a jamais vu »).
 *
 * @spec docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 (adopter un zpool existant) · CLAUDE.md §15 bis, §16
 * @verifies docs/BACKLOG.md#SPK-68 · docs/DAT.md §50.3 : un zpool vide est importé puis déclaré à Incus ; c'est la limite entre ce qui marche et le cas du zpool qui PORTE des données (`spk68-adoption`).
 *
 *   make forge-vm ARGS="--nue --travail <dossier> --epreuve spk68-adoption-vide"
 *
 * Tourne dans le processus du banc, qui tient déjà le verrou des épreuves lourdes. Aucune variable d'environnement.
 */
import { adopter } from './spk68-adoption.mjs';

export default (contexte) => adopter(contexte, { avecDonnees: false });
