// Vereinsmeisterschaft 2026 — canonical player identity for the 5 real
// completed events (RACK HUB PLATFORM — PHASE 3; supersedes the Phase 2
// 3-event table).
//
// METHOD: every player name in the five exports under legacy/VM_2026/ was
// cross-referenced EXACTLY after trimming surrounding whitespace, and
// cross-checked against the 30 player rows of the authoritative summary
// sheet legacy/VM_2026/JOES_VM_2026.csv. Every player has an alias row for
// every event they played (a complete standings table needs every
// participant mapped, not only multi-event ones).
//
// SPELLING-DISCREPANCY FINDINGS:
//   - 8-Ball Part 1 exports "Peter Klepp " (trailing space). The raw name
//     is preserved on the TournamentResult; alias lookup trims first
//     (seriesStandings.js createAliasPlayerKeyResolver), so it maps to
//     vm-player-peter-klepp. No other discrepancy found.
//   - Family members sharing a surname ("Greta/Thomas/Viktoria Dahlmann",
//     "Henry Heim"/"Paul Samuel Heim", "Janoš Nuck"/"Michael Nuck") are
//     different people and are deliberately NOT merged.
// No fuzzy matching is used anywhere (playerIdentity.js rule).

import { createPlayerAlias } from '../domain/playerIdentity.js';
import { VM2026_TOURNAMENT_IDS } from './vm2026.js';

const { EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, TEN_BALL_2, FOURTEEN_ONE } = VM2026_TOURNAMENT_IDS;

// [canonicalPlayerId, canonical (trimmed) source name, [tournamentIds]]
const PLAYERS = [
  ['vm-player-anton-schoenberger', 'Anton Schönberger', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-carsten-gaebler', 'Carsten Gäbler', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-christian-walter', 'Christian Walter', [TEN_BALL_2]],
  ['vm-player-conny-martin-schwabe', 'Conny Martin-Schwabe', [EIGHT_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-dat-thang-vu', 'Dat Thang Vu', [EIGHT_BALL_1, NINE_BALL_1]],
  ['vm-player-feras-abou-al-fadel', 'Feras Abou Al Fadel', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_2]],
  ['vm-player-greta-dahlmann', 'Greta Dahlmann', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-henry-heim', 'Henry Heim', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-henry-zieger', 'Henry Zieger', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-janos-nuck', 'Janoš Nuck', [TEN_BALL_1, FOURTEEN_ONE]],
  ['vm-player-leonid-potapov', 'Leonid Potapov', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE]],
  ['vm-player-maik-schlegel', 'Maik Schlegel', [TEN_BALL_1]],
  ['vm-player-mark-allner', 'Mark Allner', [EIGHT_BALL_1]],
  ['vm-player-michael-nuck', 'Michael Nuck', [TEN_BALL_1]],
  ['vm-player-minh-hanh-doan', 'Minh Hanh Doan', [EIGHT_BALL_1, NINE_BALL_1]],
  ['vm-player-nico-droessler', 'Nico Drößler', [EIGHT_BALL_1, NINE_BALL_1]],
  ['vm-player-oskar-roemer', 'Oskar Römer', [EIGHT_BALL_1, NINE_BALL_1]],
  ['vm-player-paul-kuehn', 'Paul Kühn', [NINE_BALL_1]],
  ['vm-player-paul-samuel-heim', 'Paul Samuel Heim', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-paul-weissbach', 'Paul Weißbach', [NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-peter-klepp', 'Peter Klepp', [EIGHT_BALL_1]],
  ['vm-player-quang-anh-tran', 'Quang Anh Tran', [NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-renato-tupas', 'Renato Tupas', [NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-richard-juros', 'Richard Juros', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, FOURTEEN_ONE, TEN_BALL_2]],
  ['vm-player-roberto-stephan', 'Roberto Stephan', [EIGHT_BALL_1, NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-sebastian-bellmann', 'Sebastian Bellmann', [NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-stefan-loreck', 'Stefan Loreck', [FOURTEEN_ONE]],
  ['vm-player-thomas-dahlmann', 'Thomas Dahlmann', [NINE_BALL_1, TEN_BALL_1, TEN_BALL_2]],
  ['vm-player-uwe-draeger', 'Uwe Draeger', [NINE_BALL_1, TEN_BALL_1]],
  ['vm-player-viktoria-dahlmann', 'Viktoria Dahlmann', [EIGHT_BALL_1, NINE_BALL_1]]
];

export const vm2026PlayerAliases = () =>
  PLAYERS.flatMap(([canonicalPlayerId, sourceName, tournamentIds]) =>
    tournamentIds.map((tournamentId) => createPlayerAlias({ canonicalPlayerId, tournamentId, sourceName }))
  );
