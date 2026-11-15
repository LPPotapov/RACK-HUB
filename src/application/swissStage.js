// Swiss/BBS stage runtime for native tournaments (RACK HUB PLATFORM — PHASE 4).
//
// A thin orchestration layer over the EXISTING, unchanged BBS engine:
//   - pairing:        domain/pairing.js generatePairings() (Round 1 seed
//                     methods, Swiss cost pairing, new-player handling, byes)
//   - standings/GBR:  domain/tournamentRecalculation.js recalculateTournamentPlayers()
//                     (full-history replay, canonical bye rule, Prestige/RP)
//   - order:          domain/fixedRackBbs.js compareFixedRackStandings() /
//                     compareFixedRackPairingOrder()
//   - Event Score:    domain/eventScore.js (extracted legacy calcRank())
// No formula lives here.
//
// What this layer adds is the PLAYER-REGISTRY / ELIGIBILITY model:
//   - nobody is ever removed from a stage; `players` only grows (late joins);
//   - every generated round stores `activePlayerIds`, an immutable snapshot
//     of who was eligible for pairing in that round;
//   - an absent player is excluded BEFORE pairing (never a bye), keeps all
//     history/standings/GBR, and is simply not in the next snapshot;
//   - a bye only arises from an odd ACTIVE field, exactly as today.
//
// Swiss stage instance (JSON-safe):
//   { stageId, type: 'swiss_bbs', status: 'running' | 'complete',
//     players: [{ id, name, elo, joinedRound }],   // elo = stage starting GBR
//     currentRound,
//     rounds: { [n]: { number, activePlayerIds: [id], matches: [SwissMatch] } } }
//   SwissMatch = the existing fixed-rack match shape ({ id, p1, p2, r1, r2,
//   done, cancelled, bye, tbl, format: 'fixed_rack' }) plus `draft`.

import { averagePerformance, compareFixedRackPairingOrder, compareFixedRackStandings } from '../domain/fixedRackBbs.js';
import { calculateEventScore } from '../domain/eventScore.js';
import { generatePairings } from '../domain/pairing.js';
import { ROUND1_SEED_METHOD } from '../domain/tournamentDefinition.js';
import { createConfig } from '../domain/tournamentModel.js';
import { recalculateTournamentPlayers } from '../domain/tournamentRecalculation.js';

// Existing engine config for this stage. Only existing fields are set.
export const swissEngineConfig = (stageDef, advanced) => createConfig({
  d: advanced.d,
  k_m: advanced.k_m,
  k_r: advanced.k_r,
  max_games: stageDef.scoring.racks,
  default_rounds: stageDef.rounds,
  use_rp: stageDef.prestigeEnabled,
  rp_per_round: advanced.rp_per_round,
  rp_per_mp: advanced.rp_per_mp,
  rp_elo_multiplier: advanced.rp_elo_multiplier,
  ranking_system: advanced.ranking_system,
  use_rank: stageDef.rankEnabled,
  format: 'fixed_rack'
});

const snapshot = (p) => ({ id: p.id, name: p.name, elo: p.elo });

const shuffle = (list, random) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

export const createSwissStageInstance = ({ stageId, players }) => ({
  stageId,
  type: 'swiss_bbs',
  status: 'running',
  players: players.map((p) => ({ id: p.id, name: p.name, elo: p.elo, joinedRound: 1 })),
  currentRound: 0,
  rounds: {}
});

export const addSwissLatePlayer = (stage, player) => {
  if (stage.players.some((p) => p.id === player.id)) throw new Error('This player is already in the stage.');
  return { ...stage, players: [...stage.players, { id: player.id, name: player.name, elo: player.elo, joinedRound: stage.currentRound + 1 }] };
};

const roundsAsMatchMap = (stage) => Object.fromEntries(Object.values(stage.rounds).map((r) => [r.number, r.matches]));

export const isSwissRoundComplete = (round) => !!round && round.matches.every((m) => m.done || m.cancelled);

// Current derived numbers for every stage player (absent ones included).
export const recalculateSwissStage = (stage, engineConfig) =>
  recalculateTournamentPlayers({
    players: stage.players,
    roster: stage.players,
    rounds: roundsAsMatchMap(stage),
    currentRound: stage.currentRound,
    config: engineConfig
  }).map((p) => ({ ...p, avgPerf: averagePerformance(p.perf, p.perfCount) }));

// Standings in the configured order (classic: MP -> PERF -> id; racks:
// MP -> rack diff -> PERF -> id), with Prestige and Event Score when enabled.
export const computeSwissStandings = (stage, stageDef, advanced) => {
  const config = swissEngineConfig(stageDef, advanced);
  const players = recalculateSwissStage(stage, config).sort((a, b) => compareFixedRackStandings(a, b, config.ranking_system));
  const fieldStartGbrs = stage.players.map((p) => p.elo);
  return players.map((p, i) => ({
    position: i + 1,
    id: p.id,
    name: p.name,
    mp: p.mp,
    games: p.games,
    racksWon: p.racksWon,
    racksLost: p.racksLost,
    rackDifferential: p.racksWon - p.racksLost,
    avgPerf: p.avgPerf,
    startingGbr: stage.players.find((sp) => sp.id === p.id).elo,
    gbr: p.elo,
    prestige: stageDef.prestigeEnabled ? Math.round(p.rp || 0) : null,
    // No club average -> no Event Score (null), never the legacy F = 1
    // fallback; validateTournamentDefinition() blocks such a start anyway.
    eventScore: stageDef.rankEnabled && advanced.clubAverageGbr > 0
      ? calculateEventScore({
        mp: p.mp,
        racksWon: p.racksWon,
        racksLost: p.racksLost,
        avgPerf: p.avgPerf,
        totalRounds: stageDef.rounds,
        maxGames: stageDef.scoring.racks,
        fieldStartGbrs,
        clubAverageGbr: advanced.clubAverageGbr
      })
      : null
  }));
};

// Generates round `currentRound + 1` from an explicit eligibility snapshot.
// options: { activePlayerIds, tableLabels, manualOrder, random }
export const generateSwissRound = (stage, stageDef, advanced, { activePlayerIds, tableLabels = [], manualOrder = null, random = Math.random }) => {
  const roundNum = stage.currentRound + 1;
  if (stage.status !== 'running') throw new Error('This Swiss stage is not running.');
  if (roundNum > stageDef.rounds) throw new Error(`All ${stageDef.rounds} rounds have already been generated.`);
  if (stage.currentRound > 0 && !isSwissRoundComplete(stage.rounds[stage.currentRound])) {
    throw new Error(`Round ${stage.currentRound} is not complete yet.`);
  }
  const known = new Set(stage.players.map((p) => p.id));
  const active = [...new Set(activePlayerIds)];
  active.forEach((id) => { if (!known.has(id)) throw new Error(`Player ${id} is not in this stage.`); });
  if (active.length < 2) throw new Error('At least two active players are needed to generate a round.');
  const activeSet = new Set(active);
  const config = swissEngineConfig(stageDef, advanced);
  // A "joiner" is an active player who has never been in any earlier round's
  // snapshot (late registration, or registered but absent until now). They
  // become eligible from this round on, with zero history — no fake rounds.
  const everActive = new Set(Object.values(stage.rounds).flatMap((r) => r.activePlayerIds));
  const isJoiner = (id) => roundNum > 1 && !everActive.has(id);

  let sorted;
  let seedMethod = null;
  if (roundNum === 1) {
    seedMethod = ROUND1_SEED_METHOD[stageDef.round1Seeding];
    const field = stage.players.filter((p) => activeSet.has(p.id));
    if (stageDef.round1Seeding === 'manual') {
      const order = manualOrder || [];
      if (order.length !== field.length || new Set(order).size !== order.length || !order.every((id) => activeSet.has(id))) {
        throw new Error('Manual seeding must list every active player exactly once.');
      }
      sorted = order.map((id) => field.find((p) => p.id === id));
    } else if (stageDef.round1Seeding === 'random') {
      sorted = shuffle(field, random);
    } else {
      // gbr / cross_gbr: same sort as startTournament() (GBR descending, stable).
      sorted = [...field].sort((a, b) => b.elo - a.elo);
    }
    sorted = sorted.map((p) => ({ ...p, mp: 0, perf: 0, perfCount: 0, games: 0, opps: [], joinedRound: 1 }));
  } else {
    // Same preparation as advanceTournamentRound(): recalculated standings in
    // pairing order, then late joiners spliced in after the player with the
    // closest average PERF to their starting GBR.
    const recalculated = recalculateSwissStage(stage, config);
    const established = recalculated
      .filter((p) => activeSet.has(p.id) && !isJoiner(p.id))
      .map((p) => ({ ...p, joinedRound: Math.min(p.joinedRound, roundNum - 1) }))
      .sort(compareFixedRackPairingOrder);
    const joiners = recalculated.filter((p) => activeSet.has(p.id) && isJoiner(p.id));
    sorted = [...established];
    joiners.forEach((j) => {
      const joiner = { ...j, joinedRound: roundNum, avgPerf: 0 };
      if (sorted.length === 0) { sorted.push(joiner); return; }
      let closestIndex = 0;
      let closestDiff = Math.abs(sorted[0].avgPerf - j.elo);
      for (let i = 1; i < sorted.length; i += 1) {
        const diff = Math.abs(sorted[i].avgPerf - j.elo);
        if (diff < closestDiff) { closestDiff = diff; closestIndex = i; }
      }
      sorted.splice(closestIndex + 1, 0, joiner);
    });
  }

  const generated = generatePairings(sorted, {
    startTableIndex: 0,
    roundNum,
    seedMethod,
    allRounds: roundsAsMatchMap(stage),
    tableNumbers: [],
    config
  });
  if (generated === null) throw new Error(`No legal bye is available for round ${roundNum} (every eligible player already had one).`);

  let tableIndex = 0;
  const matches = generated.map((m, i) => {
    const tbl = m.bye ? null : (tableLabels[tableIndex++] ?? null);
    return {
      ...m,
      id: `${stage.stageId}-r${roundNum}-m${i + 1}`,
      p1: snapshot(m.p1),
      p2: m.bye ? { ...m.p2 } : snapshot(m.p2),
      tbl,
      draft: null
    };
  });

  return {
    ...stage,
    players: stage.players.map((p) => (activeSet.has(p.id) && isJoiner(p.id) ? { ...p, joinedRound: roundNum } : p)),
    currentRound: roundNum,
    rounds: { ...stage.rounds, [roundNum]: { number: roundNum, activePlayerIds: active, matches } }
  };
};

const updateMatch = (stage, roundNumber, matchId, fn) => {
  const round = stage.rounds[roundNumber];
  if (!round) throw new Error(`Round ${roundNumber} does not exist.`);
  const match = round.matches.find((m) => m.id === matchId);
  if (!match) throw new Error(`Match ${matchId} does not exist in round ${roundNumber}.`);
  if (match.bye) throw new Error('A bye has no score to enter.');
  return { ...stage, rounds: { ...stage.rounds, [roundNumber]: { ...round, matches: round.matches.map((m) => (m.id === matchId ? fn(m) : m)) } } };
};

export const setSwissDraft = (stage, roundNumber, matchId, draft) =>
  updateMatch(stage, roundNumber, matchId, (m) => ({ ...m, draft: draft ? { r1: draft.r1, r2: draft.r2 } : null }));

// Confirm or correct a result. Corrections of earlier rounds are allowed
// (the full-history replay recomputes everything) but never re-pair.
export const confirmSwissMatch = (stage, stageDef, roundNumber, matchId, { r1, r2 }) => {
  if (stage.status !== 'running') throw new Error('This Swiss stage is already closed.');
  const racks = stageDef.scoring.racks;
  if (!Number.isInteger(r1) || !Number.isInteger(r2) || r1 < 0 || r2 < 0 || r1 + r2 !== racks) {
    throw new Error(`Invalid score ${r1}-${r2}: the racks must add up to ${racks}.`);
  }
  return updateMatch(stage, roundNumber, matchId, (m) => ({ ...m, r1, r2, done: true, draft: null }));
};

export const assignSwissTable = (stage, roundNumber, matchId, table) =>
  updateMatch(stage, roundNumber, matchId, (m) => {
    if (m.done) throw new Error('A confirmed match keeps its table.');
    return { ...m, tbl: table || null };
  });

export const isSwissStageFinished = (stage, stageDef) =>
  stage.currentRound === stageDef.rounds && isSwissRoundComplete(stage.rounds[stage.currentRound]);

export const closeSwissStage = (stage, stageDef) => {
  if (!isSwissStageFinished(stage, stageDef)) throw new Error(`All ${stageDef.rounds} rounds must be completed first.`);
  return { ...stage, status: 'complete' };
};
