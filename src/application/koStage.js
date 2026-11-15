// Generic single-elimination KO stage runtime (RACK HUB PLATFORM — PHASE 4).
//
// Reuses, never re-derives, the proven pieces:
//   - race_to scoring validity: canalettoKo.js isValidKoScore()
//   - race_to GBR: the Canaletto KO method exactly — raw = gbrChange() on the
//     played rack counts, applied = Math.round(raw * koGbrWeight), opponent
//     gets exactly -applied (canalettoKo.js recordKoMatchResult()).
//   - fixed_racks GBR: the standard, unweighted BBS gbrChange() — the same
//     formula a Swiss/BBS fixed-rack match uses.
// Not reused (deliberately): Canaletto's A/B cross-block Top16 seed mapping
// and its fixed top16/QF/SF/final stage names. Seeding here is the generic
// standard bracket layout, and round names derive from the field size.
//
// Bracket model: the WHOLE bracket exists from the start. Round 1 slots are
// filled from the seed order; later-round slots are filled when the feeding
// match is confirmed (winner slot carries their post-match GBR, as in
// Canaletto). Scores stay as `draft` until confirmed. A confirmed match may
// be corrected only while the match it feeds is not yet confirmed, so a
// confirmed later round can never be invalidated.
//
// KO stage instance (JSON-safe):
//   { stageId, type: 'ko', status: 'running' | 'complete',
//     bracketSize, scoring, seedOrder: [playerId], entrants: [Slot],
//     rounds: [{ number, name, matches: [KoMatch] }] }
//   Slot    = { seed, playerId, name, gbr }   (gbr = pre-match GBR, integer)
//   KoMatch = { id, round, matchNumber, p1: Slot|null, p2: Slot|null, tbl,
//               draft: {r1, r2}|null, r1, r2, done, winnerPlayerId,
//               rawDelta, appliedDelta, p1PostGbr, p2PostGbr }

import { expectedScore, gbrChange } from '../domain/fixedRackBbs.js';
import { isValidKoScore } from './canalettoKo.js';

// Standard deterministic seed layout: [1] -> [1,2] -> [1,4,2,3] ->
// [1,8,4,5,2,7,3,6] ... (each seed s at a level is followed by size+1-s).
// Seeds 1 and 2 can only meet in the final, 1-4 only from the semifinals, etc.
export const standardBracketOrder = (size) => {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1)) !== 0) {
    throw new Error(`Bracket size must be a power of two (got ${size}).`);
  }
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
};

export const koRoundName = (entrantsInRound) => {
  if (entrantsInRound === 2) return 'Final';
  if (entrantsInRound === 4) return 'Semifinals';
  if (entrantsInRound === 8) return 'Quarterfinals';
  return `Round of ${entrantsInRound}`;
};

// Scoring-mode abstraction for one match result.
export const isValidMatchScore = (scoring, r1, r2, { requireWinner }) => {
  if (!Number.isInteger(r1) || !Number.isInteger(r2) || r1 < 0 || r2 < 0) return false;
  if (scoring.mode === 'race_to') return isValidKoScore(r1, r2, scoring.raceTo);
  if (scoring.mode === 'fixed_racks') {
    if (r1 + r2 !== scoring.racks) return false;
    return requireWinner ? r1 !== r2 : true;
  }
  return false;
};

export const describeScoring = (scoring) => (scoring.mode === 'race_to' ? `race to ${scoring.raceTo}` : `${scoring.racks} racks`);

export const koMatchGbr = (scoring, preA, preB, r1, r2, gbrConfig, koGbrWeight) => {
  const rawDelta = gbrChange(preA, preB, r1, r2, gbrConfig);
  const appliedDelta = scoring.mode === 'race_to' ? Math.round(rawDelta * koGbrWeight) : rawDelta;
  return { rawDelta, appliedDelta };
};

export const koWinProbability = (match, d) => (match.p1 && match.p2 ? expectedScore(match.p1.gbr, match.p2.gbr, d) : null);

const blankMatch = (stageId, round, matchNumber) => ({
  id: `${stageId}-r${round}-m${matchNumber}`,
  round,
  matchNumber,
  p1: null,
  p2: null,
  tbl: null,
  draft: null,
  r1: null,
  r2: null,
  done: false,
  winnerPlayerId: null,
  rawDelta: null,
  appliedDelta: null,
  p1PostGbr: null,
  p2PostGbr: null
});

const isReady = (m) => !!(m.p1 && m.p2) && !m.done;

// Gives each ready match without a table the first table label not already
// used by another ready, unconfirmed match. Never touches a match that
// already has a table.
export const autoAssignKoTables = (stage, tableLabels) => {
  const busy = new Set();
  stage.rounds.forEach((r) => r.matches.forEach((m) => { if (isReady(m) && m.tbl) busy.add(m.tbl); }));
  return {
    ...stage,
    rounds: stage.rounds.map((r) => ({
      ...r,
      matches: r.matches.map((m) => {
        if (!isReady(m) || m.tbl) return m;
        const free = tableLabels.find((t) => !busy.has(t));
        if (!free) return m;
        busy.add(free);
        return { ...m, tbl: free };
      })
    }))
  };
};

// `seededEntrants`: [{ playerId, name, gbr }] already in seed order (seed 1 first).
export const createKoBracket = ({ stageId, bracketSize, scoring, seededEntrants, tableLabels = [] }) => {
  if (seededEntrants.length !== bracketSize) {
    throw new Error(`The KO bracket needs exactly ${bracketSize} entrants (got ${seededEntrants.length}).`);
  }
  const ids = new Set(seededEntrants.map((e) => e.playerId));
  if (ids.size !== seededEntrants.length) throw new Error('A player appears twice in the KO seed order.');

  const entrants = seededEntrants.map((e, i) => ({ seed: i + 1, playerId: e.playerId, name: e.name, gbr: Math.round(e.gbr) }));
  const bySeed = new Map(entrants.map((e) => [e.seed, e]));
  const order = standardBracketOrder(bracketSize);

  const rounds = [];
  let size = bracketSize;
  let roundNumber = 1;
  while (size >= 2) {
    const matches = [];
    for (let i = 0; i < size / 2; i += 1) matches.push(blankMatch(stageId, roundNumber, i + 1));
    rounds.push({ number: roundNumber, name: koRoundName(size), matches });
    size /= 2;
    roundNumber += 1;
  }
  rounds[0].matches = rounds[0].matches.map((m, i) => ({ ...m, p1: { ...bySeed.get(order[2 * i]) }, p2: { ...bySeed.get(order[2 * i + 1]) } }));

  const stage = {
    stageId,
    type: 'ko',
    status: 'running',
    bracketSize,
    scoring,
    seedOrder: entrants.map((e) => e.playerId),
    entrants,
    rounds
  };
  return autoAssignKoTables(stage, tableLabels);
};

const findMatch = (stage, matchId) => {
  for (const r of stage.rounds) {
    const m = r.matches.find((x) => x.id === matchId);
    if (m) return m;
  }
  return null;
};

const nextMatchOf = (stage, match) => {
  const next = stage.rounds.find((r) => r.number === match.round + 1);
  if (!next) return null;
  return { match: next.matches[Math.ceil(match.matchNumber / 2) - 1], side: match.matchNumber % 2 === 1 ? 'p1' : 'p2' };
};

const replaceMatch = (stage, updated) => ({
  ...stage,
  rounds: stage.rounds.map((r) => ({ ...r, matches: r.matches.map((m) => (m.id === updated.id ? updated : m)) }))
});

export const setKoDraft = (stage, matchId, draft) => {
  const match = findMatch(stage, matchId);
  if (!match) throw new Error(`KO match ${matchId} does not exist.`);
  if (match.done) throw new Error('This KO match is already confirmed.');
  return replaceMatch(stage, { ...match, draft: draft ? { r1: draft.r1, r2: draft.r2 } : null });
};

export const assignKoTable = (stage, matchId, table) => {
  const match = findMatch(stage, matchId);
  if (!match) throw new Error(`KO match ${matchId} does not exist.`);
  if (match.done) throw new Error('A confirmed match keeps its table.');
  return replaceMatch(stage, { ...match, tbl: table || null });
};

// Confirm (or correct) one KO result. `gbrConfig` = { d, k_m, k_r }.
export const confirmKoMatch = (stage, matchId, { r1, r2 }, { gbrConfig, koGbrWeight, tableLabels = [] }) => {
  const match = findMatch(stage, matchId);
  if (!match) throw new Error(`KO match ${matchId} does not exist.`);
  if (!match.p1 || !match.p2) throw new Error('Both players must be known before this match can be scored.');
  if (!isValidMatchScore(stage.scoring, r1, r2, { requireWinner: true })) {
    throw new Error(`Invalid score ${r1}-${r2} for ${describeScoring(stage.scoring)} (a KO match needs a winner).`);
  }
  const next = nextMatchOf(stage, match);
  if (match.done && next?.match.done) {
    throw new Error('The next KO match is already confirmed; this result can no longer be changed.');
  }

  const { rawDelta, appliedDelta } = koMatchGbr(stage.scoring, match.p1.gbr, match.p2.gbr, r1, r2, gbrConfig, koGbrWeight);
  const winnerIsP1 = r1 > r2;
  const updated = {
    ...match,
    draft: null,
    r1,
    r2,
    done: true,
    winnerPlayerId: winnerIsP1 ? match.p1.playerId : match.p2.playerId,
    rawDelta,
    appliedDelta,
    p1PostGbr: match.p1.gbr + appliedDelta,
    p2PostGbr: match.p2.gbr - appliedDelta
  };
  let result = replaceMatch(stage, updated);

  if (next) {
    const winner = winnerIsP1
      ? { ...match.p1, gbr: updated.p1PostGbr }
      : { ...match.p2, gbr: updated.p2PostGbr };
    const target = findMatch(result, next.match.id);
    const changedPlayer = target[next.side]?.playerId !== winner.playerId;
    result = replaceMatch(result, { ...target, [next.side]: winner, ...(changedPlayer ? { draft: null } : {}) });
    result = autoAssignKoTables(result, tableLabels);
  }

  const final = result.rounds[result.rounds.length - 1].matches[0];
  return { ...result, status: final.done ? 'complete' : 'running' };
};

export const isKoStageComplete = (stage) => stage?.status === 'complete';

export const koChampion = (stage) => {
  const final = stage.rounds[stage.rounds.length - 1].matches[0];
  if (!final.done) return null;
  return final.winnerPlayerId === final.p1.playerId ? final.p1 : final.p2;
};

// Placement convention for single elimination without a 3rd-place match:
// champion 1, finalist 2, both semifinal losers 3, quarterfinal losers 5,
// round-of-16 losers 9, ... (shared placements). Losers of the same round
// are listed by seed for display only — the shared placement is the result.
export const koPlacements = (stage) => {
  if (!isKoStageComplete(stage)) throw new Error('The KO stage is not complete yet.');
  const out = [];
  const champion = koChampion(stage);
  out.push({ playerId: champion.playerId, placement: 1, eliminatedIn: null, seed: champion.seed });
  for (let i = stage.rounds.length - 1; i >= 0; i -= 1) {
    const round = stage.rounds[i];
    const placement = round.matches.length + 1;
    round.matches
      .map((m) => (m.winnerPlayerId === m.p1.playerId ? m.p2 : m.p1))
      .sort((a, b) => a.seed - b.seed)
      .forEach((loser) => out.push({ playerId: loser.playerId, placement, eliminatedIn: round.name, seed: loser.seed }));
  }
  return out;
};

// Per player: KO matches won/played, racks, and the GBR they finished the KO with.
export const koPlayerSummary = (stage) => {
  const summary = new Map(stage.entrants.map((e) => [e.playerId, { playerId: e.playerId, seed: e.seed, wins: 0, played: 0, racksWon: 0, racksLost: 0, startGbr: e.gbr, finalGbr: e.gbr }]));
  stage.rounds.forEach((r) => r.matches.forEach((m) => {
    if (!m.done) return;
    [[m.p1, m.r1, m.r2, m.p1PostGbr], [m.p2, m.r2, m.r1, m.p2PostGbr]].forEach(([slot, mine, theirs, post]) => {
      const s = summary.get(slot.playerId);
      s.played += 1;
      s.racksWon += mine;
      s.racksLost += theirs;
      s.finalGbr = post;
      if (m.winnerPlayerId === slot.playerId) s.wins += 1;
    });
  }));
  return summary;
};
