// Vereinsmeisterschaft 2026 — the real series configuration (RACK HUB
// PLATFORM — PHASE 2, updated PHASE 3). Pure data, built entirely from the
// generic seriesModel.js primitives.
//
// INVENTORY (Phase 3): 5 of the 7 tournaments are complete and exported
// under legacy/VM_2026/ (8-Ball P1, 9-Ball P1, 10-Ball P1, 14.1, 10-Ball
// P2). 8-Ball P2 and 9-Ball P2 are unplayed: their slots keep a clearly
// marked placeholder name and no result data is invented for them.
//
// CONFIRMED RULES (authoritative summary sheet legacy/VM_2026/JOES_VM_2026.csv),
// all expressed as configuration of generic policies:
//   - Master of the Joe's: SUM of per-event exported Prestige over all 7
//     events; title awarded only when all 7 are complete.
//   - 8/9/10-Ball Series: SUM of per-event Event Score (older exports'
//     second "Rank" column) over the discipline's 2 events; Top 3 medals
//     only when both are complete.
//   - 14.1: standalone, ordered by tournament placement (ascending); Top 3
//     medals as soon as the single event is complete.
//   - Canaletto (GBR only, Prestige = No) is not part of this series at
//     all, so it can never contribute to any competition here.
// Equal totals: ordered by canonical player id only for a stable list —
// not a sporting tie-break (see seriesStandings.js).
//
// This module defines STRUCTURE only — no TournamentResult data lives here.

import { SUM_POLICY } from '../application/seriesScoring.js';
import { createSeriesCompetition, createSeriesDefinition, createSeriesTournamentRef } from '../domain/seriesModel.js';

// Real tournamentIds used throughout this phase's tests/normalizers —
// kept as named exports so no other module has to retype/risk drifting
// from these exact strings.
export const VM2026_TOURNAMENT_IDS = {
  EIGHT_BALL_1: 'vm2026-8ball-1', // REAL — legacy/VM_2026/8_Ball_VM_part_1_Final_Results.csv
  EIGHT_BALL_2: 'vm2026-8ball-2', // not yet played
  NINE_BALL_1: 'vm2026-9ball-1', // REAL — legacy/VM_2026/9_Ball_VM_2026___Part_1_Final_Results.csv
  NINE_BALL_2: 'vm2026-9ball-2', // not yet played
  TEN_BALL_1: 'vm2026-10ball-1', // REAL — legacy/VM_2026/VM_10_Ball___Part_1_Final_Results.csv
  TEN_BALL_2: 'vm2026-10ball-2', // REAL — legacy/VM_2026/VM_10_Ball__Part_2__Final_Results.csv
  FOURTEEN_ONE: 'vm2026-14-1' // REAL — legacy/VM_2026/14_1_VM_2026_Final_Results.csv
};

// `name` is a clear, honest placeholder (not an invented event title) for
// the 2 unplayed slots. The 5 real slots use the exported tournament name.
export const vm2026Tournaments = () => [
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.EIGHT_BALL_1, discipline: '8-Ball', name: '8-Ball VM part 1' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.EIGHT_BALL_2, discipline: '8-Ball', name: 'UNKNOWN — no historical data available' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.NINE_BALL_1, discipline: '9-Ball', name: '9-Ball VM 2026 - Part 1' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.NINE_BALL_2, discipline: '9-Ball', name: 'UNKNOWN — no historical data available' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.TEN_BALL_1, discipline: '10-Ball', name: 'VM 10-Ball - Part 1' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.TEN_BALL_2, discipline: '10-Ball', name: 'VM 10-Ball (Part 2)' }),
  createSeriesTournamentRef({ tournamentId: VM2026_TOURNAMENT_IDS.FOURTEEN_ONE, discipline: '14.1', name: '14.1 VM 2026' })
];

export const VM2026_PRESTIGE_COMPETITION_ID = 'vm2026-overall-prestige';
export const VM2026_8BALL_RANK_COMPETITION_ID = 'vm2026-8ball-rank';
export const VM2026_9BALL_RANK_COMPETITION_ID = 'vm2026-9ball-rank';
export const VM2026_10BALL_RANK_COMPETITION_ID = 'vm2026-10ball-rank';
export const VM2026_14_1_COMPETITION_ID = 'vm2026-14-1-placement';

const sumOf = (metric) => ({ method: SUM_POLICY, params: { metric } });

const eventScoreSeries = (id, name, tournamentIds) => createSeriesCompetition({
  id,
  name,
  type: 'rank', // per-event "Event Score" (older exports: second "Rank" column)
  tournamentIds,
  scoringConfig: sumOf('eventScore'),
  rankingConfig: { order: 'desc' },
  awardConfig: { medalPositions: 3 }
});

export const vm2026Competitions = () => [
  createSeriesCompetition({
    id: VM2026_PRESTIGE_COMPETITION_ID,
    name: "Master of the Joe's",
    type: 'prestige',
    tournamentIds: Object.values(VM2026_TOURNAMENT_IDS),
    scoringConfig: sumOf('prestige'),
    rankingConfig: { order: 'desc' },
    awardConfig: { title: "Master of the Joe's" }
  }),
  eventScoreSeries(VM2026_8BALL_RANK_COMPETITION_ID, '8-Ball Series', [VM2026_TOURNAMENT_IDS.EIGHT_BALL_1, VM2026_TOURNAMENT_IDS.EIGHT_BALL_2]),
  eventScoreSeries(VM2026_9BALL_RANK_COMPETITION_ID, '9-Ball Series', [VM2026_TOURNAMENT_IDS.NINE_BALL_1, VM2026_TOURNAMENT_IDS.NINE_BALL_2]),
  eventScoreSeries(VM2026_10BALL_RANK_COMPETITION_ID, '10-Ball Series', [VM2026_TOURNAMENT_IDS.TEN_BALL_1, VM2026_TOURNAMENT_IDS.TEN_BALL_2]),
  // 14.1 has NO discipline Rank competition. Its podium is a standalone
  // one-event competition ordered by the tournament's own final placement,
  // complete (medals awarded) as soon as that single tournament is — pure
  // config, no discipline special case anywhere in the engine.
  createSeriesCompetition({
    id: VM2026_14_1_COMPETITION_ID,
    name: '14.1',
    type: 'placement',
    tournamentIds: [VM2026_TOURNAMENT_IDS.FOURTEEN_ONE],
    scoringConfig: sumOf('placement'),
    rankingConfig: { order: 'asc' },
    awardConfig: { medalPositions: 3 }
  })
];

export const vm2026Series = () => createSeriesDefinition({
  id: 'vm2026',
  name: 'Vereinsmeisterschaft 2026',
  season: '2026',
  tournaments: vm2026Tournaments(),
  competitions: vm2026Competitions()
});
