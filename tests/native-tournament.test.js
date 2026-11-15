// RACK HUB PLATFORM — PHASE 4: native tournament builder/runtime.
// Regression cases A–M from the phase brief, plus unit checks of the
// pieces they build on (presets, validation, seeding, Event Score).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_KO_GBR_WEIGHT as CANALETTO_WEIGHT } from '../src/application/canalettoKo.js';
import { koPlacements, standardBracketOrder } from '../src/application/koStage.js';
import {
  addParticipant,
  assignMatchTable,
  buildNativeTournamentResult,
  confirmKoResult,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  finishTournament,
  generateNextSwissRound,
  koTransitionPreview,
  projectLiveState,
  removeParticipant,
  roundTransitionPreview,
  setAvailability,
  setKoMatchDraft,
  setKoSeedOrder,
  setManualSeeds,
  setSwissMatchDraft,
  setTables,
  startKoFromSwiss,
  startTournament,
  swissStandings,
  updateDefinition,
  validateForStart
} from '../src/application/nativeTournament.js';
import { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../src/application/seriesStandings.js';
import { swissEngineConfig } from '../src/application/swissStage.js';
import { calculateEventScore } from '../src/domain/eventScore.js';
import { recalculateTournamentPlayers } from '../src/domain/tournamentRecalculation.js';
import {
  addKoStage,
  createKoStageDefinition,
  createSwissStage,
  createTournamentDefinition,
  DEFAULT_KO_GBR_WEIGHT,
  definitionFromPreset,
  emptyDefinition,
  removeStage,
  SWISS_PRESETS,
  updateStage,
  validateTournamentDefinition
} from '../src/domain/tournamentDefinition.js';
import { validateTournamentResult } from '../src/domain/tournamentResult.js';
import { parseBbsFinalResultsExport, tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_8BALL_RANK_COMPETITION_ID, VM2026_PRESTIGE_COMPETITION_ID, VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const seededRandom = (seed) => () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

const PLAYERS = [
  ['Ada', 1720], ['Ben', 1690], ['Cleo', 1660], ['Dan', 1640], ['Eva', 1610], ['Finn', 1590],
  ['Gus', 1570], ['Hana', 1550], ['Ivo', 1530], ['Jill', 1510], ['Kai', 1490], ['Lea', 1470]
];

const setupInstance = (definition, players = PLAYERS, tables = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']) => {
  let inst = createTournamentInstance({ id: 'native-test', definition });
  players.forEach(([name, gbr, canonicalPlayerId]) => { inst = addParticipant(inst, { name, startingGbr: gbr, canonicalPlayerId }); });
  return setTables(inst, tables);
};

const participantGbr = (inst, id) => inst.participants.find((p) => p.id === id).startingGbr;

// Deterministic fixed-rack score: higher starting GBR wins, margin by match index.
const fixedScore = (inst, m, racks, i) => {
  const p1Better = participantGbr(inst, m.p1.id) >= participantGbr(inst, m.p2.id);
  const winner = Math.min(racks, Math.ceil(racks / 2) + 1 + (i % 2));
  const loser = racks - winner;
  return p1Better ? { r1: winner, r2: loser } : { r1: loser, r2: winner };
};

const playSwissRound = (inst) => {
  const stage = currentStage(inst);
  const def = inst.definition.stages[inst.currentStageIndex];
  stage.rounds[stage.currentRound].matches.forEach((m, i) => {
    if (m.bye) return;
    inst = confirmSwissResult(inst, stage.currentRound, m.id, fixedScore(inst, m, def.scoring.racks, i));
  });
  return inst;
};

const playSwiss = (inst, rounds) => {
  for (let r = 1; r <= rounds; r += 1) {
    inst = playSwissRound(inst);
    if (r < rounds) inst = generateNextSwissRound(inst);
  }
  return inst;
};

const koScore = (scoring, p1Wins) => {
  if (scoring.mode === 'race_to') return p1Wins ? { r1: scoring.raceTo, r2: scoring.raceTo - 3 } : { r1: scoring.raceTo - 2, r2: scoring.raceTo };
  const win = Math.ceil(scoring.racks / 2) + 1;
  return p1Wins ? { r1: win, r2: scoring.racks - win } : { r1: scoring.racks - win, r2: win };
};

const playKo = (inst) => {
  const def = inst.definition.stages[inst.currentStageIndex];
  for (let guard = 0; guard < 10 && currentStage(inst).status !== 'complete'; guard += 1) {
    currentStage(inst).rounds.forEach((r) => r.matches.forEach((m) => {
      if (!m.p1 || !m.p2 || m.done) return;
      inst = confirmKoResult(inst, m.id, koScore(def.scoring, m.p1.seed < m.p2.seed));
    }));
  }
  return inst;
};

// Rank-enabled tournaments need the club average GBR (Phase 4B; a whole number since 4C); 1538 is
// the integer club average of the database that gave the 10-Ball Part 2 export (1537.5).
const withClubAverage = (def, clubAverageGbr = 1538) => ({ ...def, advanced: { ...def.advanced, clubAverageGbr } });
const swissDef = (rounds, racks, extra = {}) => withClubAverage(createTournamentDefinition({ id: 'def', name: 'Test Swiss', discipline: '8-Ball', stages: [createSwissStage({ rounds, racks, ...extra })] }));
const presetDef = (presetId, opts) => withClubAverage(definitionFromPreset(presetId, opts));
const koDef = (scoring, bracketSize = 8, seeding = 'gbr') => createTournamentDefinition({ id: 'def', name: 'Test KO', discipline: '10-Ball', stages: [createKoStageDefinition({ bracketSize, scoring, seeding })] });

// ---------------------------------------------------------------------------
// Presets / definition
// ---------------------------------------------------------------------------

test('exactly the four Swiss/BBS presets exist, all fixed racks', () => {
  assert.deepEqual(SWISS_PRESETS.map((p) => p.label), [
    'Swiss BBS · 4 Rounds · 8 Racks', 'Swiss BBS · 4 Rounds · 6 Racks', 'Swiss BBS · 5 Rounds · 6 Racks', 'Swiss BBS · 5 Rounds · 8 Racks'
  ]);
  const def = definitionFromPreset('swiss-4r-6racks', { id: 'x', name: 'VM 8-Ball Part 2', discipline: '8-Ball' });
  assert.deepEqual(def.stages[0].scoring, { mode: 'fixed_racks', racks: 6 });
  assert.equal(def.stages[0].round1Seeding, 'cross_gbr');
  assert.equal(def.stages[0].rounds, 4);
  assert.equal('presetId' in def, false, 'definition keeps no link to the preset');
  const edited = updateStage(def, 'swiss', { rounds: 7 });
  assert.equal(SWISS_PRESETS[1].rounds, 4, 'editing the copy never changes the preset');
  assert.equal(edited.stages[0].rounds, 7);
  assert.deepEqual(emptyDefinition({ id: 'y' }).stages, []);
});

test('stage list editing composes the three flows; hybrid is composition, not a type', () => {
  let def = presetDef('swiss-4r-6racks', { id: 'x', name: 'H', discipline: '9-Ball' });
  def = addKoStage(def);
  assert.deepEqual(def.stages.map((s) => s.type), ['swiss_bbs', 'ko']);
  assert.deepEqual(def.stages[0].advancement, { type: 'top_n', count: 8 });
  assert.deepEqual(def.stages[1].entrantSource, { type: 'stage', stageId: 'swiss' });
  assert.deepEqual(validateTournamentDefinition(def).errors, []);
  const pureKo = removeStage(def, 'swiss');
  assert.deepEqual(pureKo.stages.map((s) => s.type), ['ko']);
  assert.deepEqual(pureKo.stages[0].entrantSource, { type: 'registry' });
  assert.equal(pureKo.stages[0].seeding, 'gbr');
  assert.deepEqual(validateTournamentDefinition(pureKo).errors, []);
  const pureSwiss = removeStage(def, 'ko');
  assert.deepEqual(pureSwiss.stages[0].advancement, { type: 'none' });
});

test('validation rejects invalid configurations with readable messages', () => {
  const base = presetDef('swiss-4r-6racks', { id: 'x', name: 'V', discipline: '8-Ball' });
  const errorsFor = (def) => validateTournamentDefinition(def).errors.join(' | ');
  assert.match(errorsFor(updateStage(base, 'swiss', { rounds: 0 })), /rounds must be at least 1/);
  assert.match(errorsFor(updateStage(base, 'swiss', { scoring: { mode: 'fixed_racks' } })), /rack count/);
  assert.match(errorsFor(updateStage(base, 'swiss', { scoring: { mode: 'race_to', raceTo: 7 } })), /Swiss\/BBS uses fixed racks/);
  assert.match(errorsFor({ ...base, stages: [base.stages[0], { ...base.stages[0] }] }), /Duplicate stage id/);
  const hybrid = addKoStage(base);
  assert.match(errorsFor(updateStage(hybrid, 'swiss', { advancement: { type: 'top_n', count: 6 } })), /6 players advance, but the KO bracket has 8/);
  assert.match(errorsFor(updateStage(hybrid, 'ko', { entrantSource: { type: 'stage', stageId: 'nope' } })), /unknown stage "nope"/);
  assert.match(errorsFor(updateStage(hybrid, 'ko', { scoring: { mode: 'race_to' } })), /race-to needs a target/);
  assert.match(errorsFor(updateStage(hybrid, 'ko', { scoring: { mode: 'fixed_racks', racks: 8 } })), /odd rack count/);
  assert.match(errorsFor(updateStage(hybrid, 'ko', { bracketSize: 6 })), /bracket size must be one of/);
  assert.match(errorsFor(updateStage(base, 'swiss', { rankEnabled: 'yes' })), /Rank must be on or off/);
  assert.match(errorsFor({ ...base, name: '' }), /name/);

  // Instance-level checks.
  let inst = setupInstance(koDef({ mode: 'race_to', raceTo: 7 }), PLAYERS.slice(0, 6), []);
  const startErrors = validateForStart(inst).errors.join(' | ');
  assert.match(startErrors, /8 places but 6 players/);
  assert.match(startErrors, /at least one table/);
  assert.throws(() => addParticipant(inst, { name: 'Ada', startingGbr: 1500 }), /already registered/);
  inst = setupInstance(swissDef(4, 6, { round1Seeding: 'manual' }), PLAYERS.slice(0, 4));
  inst = setManualSeeds(inst, 'swiss', [1, 2, 2, 3]);
  assert.match(validateForStart(inst).errors.join(' | '), /listed twice/);
  assert.equal(DEFAULT_KO_GBR_WEIGHT, CANALETTO_WEIGHT);
});

test('structure is locked after start; players are never physically removed', () => {
  let inst = setupInstance(swissDef(4, 6));
  inst = startTournament(inst, { random: seededRandom(1) });
  assert.throws(() => updateDefinition(inst, inst.definition), /in setup/);
  assert.throws(() => removeParticipant(inst, 1), /in setup/);
});

// ---------------------------------------------------------------------------
// A / B — pure Swiss
// ---------------------------------------------------------------------------

const runPureSwiss = (rounds, racks) => {
  let inst = startTournament(setupInstance(swissDef(rounds, racks)), { random: seededRandom(7) });
  inst = playSwiss(inst, rounds);
  inst = finishTournament(inst, { finishedAt: '2026-11-20' });
  return inst;
};

test('A. pure Swiss, 4 rounds x 6 racks: cross-GBR round 1, every match sums to 6, result + standings', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6)));
  const r1 = currentStage(inst).rounds[1];
  // Cross GBR: sorted by GBR, top half vs bottom half (existing cross_elo method).
  assert.deepEqual(r1.matches.map((m) => [m.p1.name, m.p2.name]), [['Ada', 'Gus'], ['Ben', 'Hana'], ['Cleo', 'Ivo'], ['Dan', 'Jill'], ['Eva', 'Kai'], ['Finn', 'Lea']]);
  assert.deepEqual(r1.matches.map((m) => m.tbl), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
  assert.throws(() => confirmSwissResult(inst, 1, r1.matches[0].id, { r1: 4, r2: 3 }), /add up to 6/);
  inst = runPureSwiss(4, 6);
  const stage = inst.stages.swiss;
  Object.values(stage.rounds).forEach((r) => r.matches.forEach((m) => assert.equal(m.r1 + m.r2, 6)));
  assert.equal(stage.status, 'complete');
  const standings = swissStandings(inst, 'swiss');
  assert.equal(standings.length, 12);
  assert.ok(standings.every((s) => typeof s.prestige === 'number' && typeof s.eventScore === 'number'));
});

test('B. pure Swiss, 5 rounds x 8 racks', () => {
  const inst = runPureSwiss(5, 8);
  assert.equal(Object.keys(inst.stages.swiss.rounds).length, 5);
  Object.values(inst.stages.swiss.rounds).forEach((r) => r.matches.forEach((m) => assert.equal(m.r1 + m.r2, 8)));
  const result = buildNativeTournamentResult(inst, { date: '2026-11-20' });
  assert.deepEqual(validateTournamentResult(result).errors, []);
  assert.equal(result.standings.length, 12);
});

test('Swiss standings equal a direct replay with the existing recalculation engine (no new formula)', () => {
  const inst = runPureSwiss(4, 6);
  const def = inst.definition.stages[0];
  const stage = inst.stages.swiss;
  const config = swissEngineConfig(def, inst.definition.advanced);
  const direct = recalculateTournamentPlayers({
    players: stage.players, roster: stage.players,
    rounds: Object.fromEntries(Object.values(stage.rounds).map((r) => [r.number, r.matches])),
    currentRound: 4, config
  });
  const standings = swissStandings(inst, 'swiss');
  direct.forEach((p) => {
    const s = standings.find((x) => x.id === p.id);
    assert.equal(s.mp, p.mp);
    assert.equal(s.gbr, p.elo);
    assert.equal(s.prestige, Math.round(p.rp));
  });
});

// ---------------------------------------------------------------------------
// C / D / K — pure KO
// ---------------------------------------------------------------------------

test('standard bracket layout distributes seeds (1 and 2 only meet in the final)', () => {
  assert.deepEqual(standardBracketOrder(2), [1, 2]);
  assert.deepEqual(standardBracketOrder(4), [1, 4, 2, 3]);
  assert.deepEqual(standardBracketOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.equal(standardBracketOrder(32).length, 32);
  assert.throws(() => standardBracketOrder(6), /power of two/);
});

const runPureKo = (scoring) => {
  let inst = startTournament(setupInstance(koDef(scoring), PLAYERS.slice(0, 8)), { random: seededRandom(3) });
  return inst;
};

test('C. pure KO, 8 players race-to-7: GBR seeding, Canaletto-weighted GBR, champion', () => {
  let inst = runPureKo({ mode: 'race_to', raceTo: 7 });
  const ko = currentStage(inst);
  assert.deepEqual(ko.rounds.map((r) => r.name), ['Quarterfinals', 'Semifinals', 'Final']);
  assert.deepEqual(ko.rounds[0].matches.map((m) => [m.p1.seed, m.p2.seed]), [[1, 8], [4, 5], [2, 7], [3, 6]]);
  assert.deepEqual(ko.rounds[0].matches.map((m) => [m.p1.name, m.p2.name]), [['Ada', 'Hana'], ['Dan', 'Eva'], ['Ben', 'Gus'], ['Cleo', 'Finn']]);
  const m1 = ko.rounds[0].matches[0];
  assert.throws(() => confirmKoResult(inst, m1.id, { r1: 7, r2: 7 }), /needs a winner/);
  inst = setKoMatchDraft(inst, m1.id, { r1: 5, r2: 3 });
  assert.deepEqual(currentStage(inst).rounds[0].matches[0].draft, { r1: 5, r2: 3 });
  assert.equal(currentStage(inst).rounds[0].matches[0].done, false, 'a draft is not a result');
  inst = confirmKoResult(inst, m1.id, { r1: 7, r2: 4 });
  const done = currentStage(inst).rounds[0].matches[0];
  assert.equal(done.appliedDelta, Math.round(done.rawDelta * 0.5), 'race_to uses the Canaletto KO weighting');
  assert.equal(done.appliedDelta + -done.appliedDelta, 0);
  assert.equal(currentStage(inst).rounds[1].matches[0].p1.gbr, done.p1PostGbr, 'winner carries post-match GBR');
  inst = playKo(inst);
  assert.equal(currentStage(inst).status, 'complete');
  inst = finishTournament(inst, { finishedAt: '2026-11-21' });
  const result = buildNativeTournamentResult(inst, { date: '2026-11-21' });
  assert.deepEqual(validateTournamentResult(result).errors, []);
  assert.deepEqual(result.standings.slice(0, 4).map((r) => [r.player, r.placement]), [['Ada', 1], ['Ben', 2], ['Cleo', 3], ['Dan', 3]]);
  assert.equal(result.standings.filter((r) => r.placement === 5).length, 4);
  assert.ok(result.standings.every((r) => !('prestige' in r) && !('eventScore' in r)), 'KO-only has no Prestige/Rank calculation');
});

test('D. pure KO, 8 players fixed racks (odd): standard unweighted BBS GBR', () => {
  let inst = runPureKo({ mode: 'fixed_racks', racks: 9 });
  const m1 = currentStage(inst).rounds[0].matches[0];
  assert.throws(() => confirmKoResult(inst, m1.id, { r1: 5, r2: 3 }), /Invalid score/);
  inst = confirmKoResult(inst, m1.id, { r1: 6, r2: 3 });
  const done = currentStage(inst).rounds[0].matches[0];
  assert.equal(done.appliedDelta, done.rawDelta, 'fixed racks: no KO weighting');
  inst = playKo(inst);
  assert.equal(currentStage(inst).status, 'complete');
});

test('K. KO winner advancement to champion; corrections only while the next match is open', () => {
  let inst = runPureKo({ mode: 'race_to', raceTo: 5 });
  const [qf1, qf2] = currentStage(inst).rounds[0].matches;
  inst = confirmKoResult(inst, qf1.id, { r1: 5, r2: 1 });
  inst = confirmKoResult(inst, qf2.id, { r1: 5, r2: 2 });
  let sf1 = currentStage(inst).rounds[1].matches[0];
  assert.equal(sf1.p1.name, 'Ada');
  assert.equal(sf1.p2.name, 'Dan');
  assert.ok(sf1.tbl, 'a newly ready match gets a free table');
  // Correction flips QF1 winner while SF1 is still open.
  inst = confirmKoResult(inst, qf1.id, { r1: 2, r2: 5 });
  sf1 = currentStage(inst).rounds[1].matches[0];
  assert.equal(sf1.p1.name, 'Hana');
  inst = confirmKoResult(inst, sf1.id, { r1: 5, r2: 3 });
  assert.throws(() => confirmKoResult(inst, qf1.id, { r1: 5, r2: 0 }), /no longer be changed/);
  inst = playKo(inst);
  const live = projectLiveState(inst);
  assert.equal(live.bracket.champion, koPlacements(currentStage(inst))[0] && inst.participants.find((p) => p.id === koPlacements(currentStage(inst))[0].playerId).name);
  assert.throws(() => setAvailability(inst, 1, false), /locked/);
  assert.throws(() => addParticipant(inst, { name: 'Late', startingGbr: 1500 }), /field is locked/);
});

// ---------------------------------------------------------------------------
// E / J — hybrid
// ---------------------------------------------------------------------------

test('E + J. hybrid: 4-round Swiss -> top 8 -> KO; qualifiers seeded by Swiss placement, reviewable', () => {
  const def = addKoStage(presetDef('swiss-4r-6racks', { id: 'h', name: 'Hybrid', discipline: '9-Ball' }));
  let inst = startTournament(setupInstance(def));
  inst = playSwiss(inst, 4);
  const preview = koTransitionPreview(inst);
  assert.equal(preview.qualifiers.length, 8);
  assert.deepEqual(preview.qualifiers.map((q) => q.position), [1, 2, 3, 4, 5, 6, 7, 8]);
  const swapped = [preview.qualifiers[1].id, preview.qualifiers[0].id, ...preview.qualifiers.slice(2).map((q) => q.id)];
  assert.throws(() => setKoSeedOrder(inst, 'ko', swapped.slice(1)), /exactly once/);
  inst = setKoSeedOrder(inst, 'ko', swapped);
  inst = startKoFromSwiss(inst);
  const ko = currentStage(inst);
  assert.deepEqual(ko.seedOrder, swapped, 'the actual seed order used is recorded');
  assert.equal(inst.stages.swiss.status, 'complete');
  assert.equal(ko.entrants[0].gbr, Math.round(preview.qualifiers[1].gbr), 'KO starts from final Swiss GBR');
  inst = finishTournament(playKo(inst), { finishedAt: '2026-11-22' });
  const result = buildNativeTournamentResult(inst, { date: '2026-11-22' });
  assert.deepEqual(validateTournamentResult(result).errors, []);
  assert.equal(result.standings[0].placement, 1);
  assert.ok(result.standings.slice(0, 8).every((r) => r.koWins != null));
  assert.deepEqual(result.standings.slice(8).map((r) => r.placement), [9, 10, 11, 12], 'non-qualifiers keep their Swiss placement');
  assert.ok(result.standings.every((r) => typeof r.prestige === 'number' && typeof r.eventScore === 'number'), 'Swiss Prestige/Rank carried through');
  assert.ok(result.matches.some((m) => m.stageType === 'ko') && result.matches.some((m) => m.stageType === 'swiss_bbs'));
});

// ---------------------------------------------------------------------------
// F / G / H / I — registry, eligibility snapshots, byes
// ---------------------------------------------------------------------------

test('F. late join before R2: stable id, entered GBR, no fake rounds, eligible from R2', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 10)));
  inst = playSwissRound(inst);
  inst = addParticipant(inst, { name: 'Late Lou', startingGbr: 1600 });
  const lou = inst.participants.find((p) => p.name === 'Late Lou');
  assert.equal(lou.id, 11);
  const preview = roundTransitionPreview(inst);
  assert.equal(preview.summary.new, 1);
  assert.equal(preview.summary.active, 11);
  assert.equal(preview.summary.bye, true);
  inst = generateNextSwissRound(inst);
  const stage = currentStage(inst);
  assert.ok(!stage.rounds[1].activePlayerIds.includes(lou.id), 'round 1 snapshot unchanged');
  assert.ok(stage.rounds[2].activePlayerIds.includes(lou.id));
  const louMatch = stage.rounds[2].matches.find((m) => m.p1.id === lou.id || m.p2.id === lou.id);
  assert.equal(louMatch.bye, false, 'a new player is protected from an immediate bye (existing rule)');
  const louRow = swissStandings(inst, 'swiss').find((s) => s.id === lou.id);
  assert.equal(louRow.games, 0);
  assert.equal(louRow.gbr, 1600);
});

const presence = (inst, playerId) => Object.values(currentStage(inst).rounds).sort((a, b) => a.number - b.number).map((r) => r.activePlayerIds.includes(playerId));

test('G. temporary absence R1 yes / R2 no / R3 yes / R4 yes: one identity, history kept, no fake match', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 11)));
  const x = 5;
  inst = playSwissRound(inst);
  const gbrAfterR1 = swissStandings(inst, 'swiss').find((s) => s.id === x).gbr;
  inst = setAvailability(inst, x, false);
  inst = generateNextSwissRound(inst);
  assert.ok(currentStage(inst).rounds[2].matches.every((m) => m.p1.id !== x && m.p2.id !== x), 'absent is not a bye and has no match');
  assert.ok(swissStandings(inst, 'swiss').some((s) => s.id === x), 'still in standings');
  inst = playSwissRound(inst);
  assert.equal(swissStandings(inst, 'swiss').find((s) => s.id === x).gbr, gbrAfterR1, 'no rating change while absent');
  inst = setAvailability(inst, x, true);
  inst = generateNextSwissRound(inst);
  inst = playSwissRound(inst);
  inst = generateNextSwissRound(inst);
  inst = playSwissRound(inst);
  assert.deepEqual(presence(inst, x), [true, false, true, true]);
  assert.equal(swissStandings(inst, 'swiss').find((s) => s.id === x).games, 3);
  assert.equal(inst.participants.filter((p) => p.id === x).length, 1);
});

test('H. multiple absence R1 yes / R2 no / R3 yes / R4 no; past snapshots never change', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 10)));
  const x = 3;
  inst = playSwissRound(inst);
  inst = setAvailability(inst, x, false);
  inst = generateNextSwissRound(inst);
  const r2Snapshot = [...currentStage(inst).rounds[2].activePlayerIds];
  inst = playSwissRound(inst);
  inst = setAvailability(inst, x, true);
  inst = generateNextSwissRound(inst);
  inst = playSwissRound(inst);
  inst = setAvailability(inst, x, false);
  inst = generateNextSwissRound(inst);
  inst = playSwissRound(inst);
  assert.deepEqual(presence(inst, x), [true, false, true, false]);
  assert.deepEqual(currentStage(inst).rounds[2].activePlayerIds, r2Snapshot);
  assert.equal(swissStandings(inst, 'swiss').find((s) => s.id === x).games, 2);
});

test('I. odd active field: existing bye behaviour (lowest eligible, +1 MP, no games, never repeated)', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 7)));
  const byes = [];
  for (let r = 1; r <= 4; r += 1) {
    const round = currentStage(inst).rounds[r];
    const bye = round.matches.filter((m) => m.bye);
    assert.equal(bye.length, 1);
    assert.equal(bye[0].tbl, null, 'a bye needs no table');
    byes.push(bye[0].p1.id);
    inst = playSwissRound(inst);
    if (r < 4) inst = generateNextSwissRound(inst);
  }
  assert.equal(new Set(byes).size, 4, 'no player receives a second bye');
  const standings = swissStandings(inst, 'swiss');
  byes.forEach((id) => assert.equal(standings.find((s) => s.id === id).games, 3, 'bye adds no game'));
});

test('tables: editing the table list never changes existing matches; manual reassignment works', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 8), ['T1', 'T2']));
  const r1 = currentStage(inst).rounds[1].matches;
  assert.deepEqual(r1.map((m) => m.tbl), ['T1', 'T2', null, null], 'more matches than tables: the rest wait for a table');
  inst = setTables(inst, ['A', 'B', 'C', 'D']);
  assert.deepEqual(currentStage(inst).rounds[1].matches.map((m) => m.tbl), ['T1', 'T2', null, null]);
  inst = assignMatchTable(inst, { roundNumber: 1, matchId: r1[2].id, table: 'C' });
  assert.equal(currentStage(inst).rounds[1].matches[2].tbl, 'C');
  inst = setSwissMatchDraft(inst, 1, r1[0].id, { r1: 4, r2: 1 });
  assert.deepEqual(currentStage(inst).rounds[1].matches[0].draft, { r1: 4, r2: 1 });
  inst = confirmSwissResult(inst, 1, r1[0].id, { r1: 4, r2: 2 });
  assert.throws(() => assignMatchTable(inst, { roundNumber: 1, matchId: r1[0].id, table: 'D' }), /keeps its table/);
  inst = setTables(inst, []);
  assert.equal(currentStage(inst).rounds[1].matches[0].r1, 4, 'removing every table destroys nothing');
});

// ---------------------------------------------------------------------------
// Event Score extraction
// ---------------------------------------------------------------------------

test('Event Score extraction reproduces all 16 exported 10-Ball Part 2 Event Scores (current exporter)', () => {
  const p = parseBbsFinalResultsExport(readFileSync(new URL('../legacy/VM_2026/VM_10_Ball__Part_2__Final_Results.csv', import.meta.url), 'utf8'));
  const field = p.standings.map((r) => r.startingGbr);
  p.standings.forEach((r) => {
    assert.equal(calculateEventScore({
      mp: r.matchPoints, racksWon: r.racksWon, racksLost: r.racksLost, avgPerf: r.averagePerf,
      totalRounds: 4, maxGames: 8, fieldStartGbrs: field, clubAverageGbr: 1537.5
    }), r.eventScore, r.player);
  });
});

// ---------------------------------------------------------------------------
// L / M — native result and the VM2026 pilot
// ---------------------------------------------------------------------------

const VM_EXPORTS = [
  [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv'],
  [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv'],
  [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv'],
  [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv'],
  [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv']
];
const historical = Object.fromEntries(VM_EXPORTS.map(([id, discipline, file]) => [id, tournamentResultFromBbsExport({
  tournamentId: id, discipline, text: readFileSync(new URL(`../legacy/VM_2026/${file}`, import.meta.url), 'utf8')
})]));

// Pilot field: real VM players (canonical ids) plus one new series player
// (its canonical id created the way the builder creates it).
const PILOT_PLAYERS = [
  ['Richard Juros', 1776, 'vm-player-richard-juros'], ['Carsten Gäbler', 1687, 'vm-player-carsten-gaebler'],
  ['Paul Samuel Heim', 1769, 'vm-player-paul-samuel-heim'], ['Minh Hanh Doan', 1577, 'vm-player-minh-hanh-doan'],
  ['Peter Klepp', 1627, 'vm-player-peter-klepp'], ['Nico Drößler', 1596, 'vm-player-nico-droessler'],
  ['Leonid Potapov', 1662, 'vm-player-leonid-potapov'], ['Henry Zieger', 1501, 'vm-player-henry-zieger'],
  ['Greta Dahlmann', 1386, 'vm-player-greta-dahlmann'], ['Anton Schönberger', 1630, 'vm-player-anton-schoenberger'],
  ['Paul Weißbach', 1796, 'vm-player-paul-weissbach'], ['New Player', 1500, 'vm-player-new-player']
];

const runPilot = () => {
  const def = {
    ...presetDef('swiss-4r-6racks', { id: 'vm2026-8ball-2-def', name: 'VM 2026 8-Ball Part 2', discipline: '8-Ball' }),
    seriesLink: { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 }
  };
  let inst = startTournament(setupInstance(def, PILOT_PLAYERS));
  inst = playSwiss(inst, 4);
  return finishTournament(inst, { finishedAt: '2026-11-27' });
};

test('L. native result: valid generic TournamentResult, Series slot id, canonical ids, full history', () => {
  const result = buildNativeTournamentResult(runPilot(), { date: '2026-11-27' });
  assert.deepEqual(validateTournamentResult(result).errors, []);
  assert.equal(result.tournamentId, T.EIGHT_BALL_2);
  assert.deepEqual(result.source, { ...result.source, type: 'native', completeness: 'full' });
  assert.equal(result.standings[0].placement, 1);
  assert.ok(result.standings.every((r) => Number.isInteger(r.prestige) && Number.isInteger(r.eventScore) && Number.isInteger(r.finalGbr)));
  assert.equal(result.standings.find((r) => r.player === 'Richard Juros').playerId, 'vm-player-richard-juros');
  assert.equal(result.matches.filter((m) => m.stageType === 'swiss_bbs').length, 24);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result, 'JSON-safe');
});

test('M. pilot: 5 historical + native 8-Ball Part 2 -> MOTJ Prestige updates; 8-Ball competition completes with medals', () => {
  const native = buildNativeTournamentResult(runPilot(), { date: '2026-11-27' });
  const series = vm2026Series();
  const aliases = vm2026PlayerAliases();
  const opts = { resolvePlayerKey: createAliasPlayerKeyResolver(aliases), displayNameFor: createAliasDisplayNameResolver(aliases) };
  const comp = (id) => series.competitions.find((c) => c.id === id);

  const before = computeCompetitionStandings(comp(VM2026_PRESTIGE_COMPETITION_ID), historical, opts);
  const after = computeCompetitionStandings(comp(VM2026_PRESTIGE_COMPETITION_ID), { ...historical, [T.EIGHT_BALL_2]: native }, opts);
  const juros = (s) => s.rows.find((r) => r.playerKey === 'vm-player-richard-juros');
  const nativeJuros = native.standings.find((r) => r.playerId === 'vm-player-richard-juros');
  assert.equal(juros(after).total, juros(before).total + nativeJuros.prestige);
  assert.equal(juros(after).events, juros(before).events + 1);
  assert.equal(after.complete, false, 'Master of the Joe\'s still waits for 9-Ball Part 2');
  assert.equal(after.titleHolder, null);
  assert.deepEqual(after.unmappedPlayers, [], 'every native player carries a canonical id');
  assert.equal(after.rows.find((r) => r.playerKey === 'vm-player-new-player').player, 'New Player', 'a builder-created player keeps its display name');

  const eightBefore = computeCompetitionStandings(comp(VM2026_8BALL_RANK_COMPETITION_ID), historical, opts);
  const eight = computeCompetitionStandings(comp(VM2026_8BALL_RANK_COMPETITION_ID), { ...historical, [T.EIGHT_BALL_2]: native }, opts);
  assert.equal(eightBefore.complete, false);
  assert.equal(eight.complete, true);
  assert.deepEqual(eight.rows.slice(0, 3).map((r) => r.medal), ['Gold', 'Silver', 'Bronze']);
  assert.ok(eight.rows.slice(3).every((r) => r.medal === null));
  const carsten = eight.rows.find((r) => r.playerKey === 'vm-player-carsten-gaebler');
  assert.equal(carsten.total, 76 + native.standings.find((r) => r.playerId === 'vm-player-carsten-gaebler').eventScore);
  assert.equal(carsten.events, 2);
});

test('live projection exposes stage, matches, drafts, standings and bracket without Firebase', () => {
  let inst = startTournament(setupInstance(swissDef(4, 6), PLAYERS.slice(0, 6)));
  const m = currentStage(inst).rounds[1].matches[0];
  inst = setSwissMatchDraft(inst, 1, m.id, { r1: 3, r2: 1 });
  const live = projectLiveState(inst);
  assert.deepEqual(live.stage, { id: 'swiss', type: 'swiss_bbs', name: 'Swiss/BBS', round: 1, totalRounds: 4 });
  assert.deepEqual(live.matches[0].draft, { r1: 3, r2: 1 });
  assert.equal(live.standings.length, 6);
  assert.equal(live.bracket, null);
});
