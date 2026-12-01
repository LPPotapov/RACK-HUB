// RACK HUB PLATFORM — PHASE 4D: Swiss repeat-matchup avoidance and manual
// round reseeding. Every "minimum repeats" claim is verified against an
// INDEPENDENT brute-force enumeration of all perfect matchings below — the
// engine is never tested against itself.

import assert from 'node:assert/strict';
import test from 'node:test';
import { createBuilderBackup, createBuilderState, loadBuilderState, parseBuilderBackup, saveBuilderState } from '../src/application/builderState.js';
import {
  addParticipant,
  applyManualSwissPairings,
  checkSwissManualPairings,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  generateNextSwissRound,
  resetCurrentSwissRound,
  setAvailability,
  setSwissMatchDraft,
  setTables,
  startTournament,
  swissPairingReview,
  swissStandings
} from '../src/application/nativeTournament.js';
import { recalculateSwissStage, selectSwissByeRecipient, stageThroughRound, swissEngineConfig } from '../src/application/swissStage.js';
import { compareFixedRackPairingOrder } from '../src/domain/fixedRackBbs.js';
import { generatePairings, generatePairingsWithDiagnostics } from '../src/domain/pairing.js';
import { editSlotStatus, OPTIMALITY_TEXT, pairingNoticeModel } from '../src/builder/pairingPresentation.js';
import { createSwissStage, createTournamentDefinition } from '../src/domain/tournamentDefinition.js';

// ---------------------------------------------------------------------------
// Independent oracle: minimum number of repeat matchups over ALL perfect
// matchings of `ids` (plain recursion, no pruning, no shared code).
// ---------------------------------------------------------------------------
const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const oracleMinRepeats = (ids, met) => {
  if (ids.length === 0) return 0;
  const [a, ...rest] = ids;
  let best = Infinity;
  rest.forEach((b, k) => {
    const remaining = rest.filter((_, j) => j !== k);
    best = Math.min(best, (met.has(key(a, b)) ? 1 : 0) + oracleMinRepeats(remaining, met));
  });
  return best;
};
const metBefore = (stage, n) => {
  const met = new Set();
  Object.values(stage.rounds).filter((r) => r.number < n).forEach((r) => r.matches.forEach((m) => { if (!m.bye) met.add(key(m.p1.id, m.p2.id)); }));
  return met;
};
const repeatsIn = (stage, n) => {
  const met = metBefore(stage, n);
  return stage.rounds[n].matches.filter((m) => !m.bye && met.has(key(m.p1.id, m.p2.id))).length;
};
const oracleForRound = (stage, n) => oracleMinRepeats(stage.rounds[n].matches.filter((m) => !m.bye).flatMap((m) => [m.p1.id, m.p2.id]), metBefore(stage, n));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const def = (rounds = 4) => createTournamentDefinition({ id: 'd', name: 'Phase 4D', discipline: '8-Ball', stages: [createSwissStage({ rounds, racks: 6, rankEnabled: false })] });
const setup = (gbrs, rounds = 4) => {
  let inst = createTournamentInstance({ id: 't', definition: def(rounds) });
  gbrs.forEach((g, i) => { inst = addParticipant(inst, { name: `P${i + 1}`, startingGbr: g }); });
  return setTables(inst, ['1', '2', '3', '4', '5']);
};
const lcg = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const playRandom = (inst, rnd) => {
  const stage = currentStage(inst);
  stage.rounds[stage.currentRound].matches.forEach((m) => {
    if (m.bye) return;
    const a = Math.floor(rnd() * 7);
    inst = confirmSwissResult(inst, stage.currentRound, m.id, { r1: a, r2: 6 - a });
  });
  return inst;
};
const randomField = (rnd, n) => Array.from({ length: n }, () => 1400 + Math.floor(rnd() * 400));
const runTournament = (seed, n, rounds = 4, hook = null) => {
  const rnd = lcg(seed);
  let inst = startTournament(setup(randomField(rnd, n), rounds));
  const seen = [];
  for (let r = 1; r <= rounds; r += 1) {
    seen.push(currentStage(inst));
    inst = playRandom(inst, rnd);
    if (r < rounds) {
      if (hook) inst = hook(inst, r + 1);
      inst = generateNextSwissRound(inst);
    }
  }
  return { inst, stage: currentStage(inst), seen };
};
const assertMinimal = (stage, label) => {
  Object.keys(stage.rounds).map(Number).forEach((n) => {
    assert.equal(repeatsIn(stage, n), oracleForRound(stage, n), `${label}: round ${n} has more repeats than necessary`);
  });
};

// ---------------------------------------------------------------------------
// A–C. Small fields: never an avoidable repeat
// ---------------------------------------------------------------------------

test('A. six players, four Swiss rounds: every round has the minimum possible repeats', () => {
  for (let seed = 1; seed <= 150; seed += 1) assertMinimal(runTournament(seed, 6).stage, `seed ${seed}`);
});

test('B. seven players, four rounds: byes rotate and repeats are minimal', () => {
  for (let seed = 1; seed <= 150; seed += 1) {
    const { stage } = runTournament(seed, 7);
    const byes = Object.values(stage.rounds).map((r) => r.matches.find((m) => m.bye).p1.id);
    assert.equal(new Set(byes).size, 4, `seed ${seed}: no repeated bye`);
    assertMinimal(stage, `seed ${seed}`);
  }
});

test('C. a bye in Round 2 followed by Round 3: no avoidable repeat (the reported scenario)', () => {
  let checked = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const { stage } = runTournament(seed, 7, 3);
    assert.ok(stage.rounds[2].matches.some((m) => m.bye));
    assert.equal(repeatsIn(stage, 3), oracleForRound(stage, 3), `seed ${seed}`);
    if (oracleForRound(stage, 3) === 0) { assert.equal(repeatsIn(stage, 3), 0); checked += 1; }
  }
  assert.ok(checked > 100, 'most fields admit a repeat-free Round 3');
});

test('C2. the old greedy DID produce avoidable repeats in these fields (root-cause evidence)', () => {
  let avoidable = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const { seen } = runTournament(seed, 6);
    // Re-pair each round's entering field exactly as the Builder orders it
    // (replayed standings, pairing order, bye removed) with the unchanged
    // greedy engine.
    seen.slice(1).forEach((stageAtRound) => {
      const n = stageAtRound.currentRound;
      const ids = stageAtRound.rounds[n].matches.filter((m) => !m.bye).map((m) => [m.p1.id, m.p2.id]).flat();
      const met = metBefore(stageAtRound, n);
      const config = swissEngineConfig(def().stages[0], def().advanced);
      const players = recalculateSwissStage(stageThroughRound(stageAtRound, n - 1), config)
        .filter((p) => ids.includes(p.id)).map((p) => ({ ...p, joinedRound: 1 })).sort(compareFixedRackPairingOrder);
      const greedy = generatePairings(players, { roundNum: n, config: { format: 'fixed_rack' } });
      const reps = greedy.filter((m) => met.has(key(m.p1.id, m.p2.id))).length;
      if (reps > oracleMinRepeats(ids, met)) avoidable += 1;
    });
  }
  assert.ok(avoidable > 0, 'greedy-only pairing can force an avoidable repeat');
});

// ---------------------------------------------------------------------------
// D–E. Absent/returning players and late joiners
// ---------------------------------------------------------------------------

test('D. a player absent in Round 2 and returning in Round 3 keeps history; repeats minimal', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const { stage } = runTournament(seed, 8, 4, (inst, next) => {
      const p8 = inst.participants[7].id;
      return setAvailability(inst, p8, next !== 2);
    });
    assert.equal(stage.rounds[2].activePlayerIds.length, 7);
    assert.ok(!stage.rounds[2].matches.some((m) => m.p1.id === 8 || m.p2.id === 8), 'absent player not paired, not the bye');
    assert.ok(stage.rounds[3].activePlayerIds.includes(8));
    assertMinimal(stage, `seed ${seed}`);
  }
});

test('E. a late joiner turns an even field odd: joiner is never the bye; repeats minimal', () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    const { stage } = runTournament(seed, 6, 4, (inst, next) => (next === 2 ? addParticipant(inst, { name: 'Late', startingGbr: 1550 }) : inst));
    const late = stage.players.find((p) => p.name === 'Late');
    assert.equal(late.registeredRound, 2);
    assert.notEqual(stage.rounds[2].matches.find((m) => m.bye).p1.id, late.id);
    assertMinimal(stage, `seed ${seed}`);
  }
});

// ---------------------------------------------------------------------------
// F–G. Constructed engine cases
// ---------------------------------------------------------------------------

const player = (id, mp, opps) => ({ id, name: `P${id}`, elo: 1500, mp, avgPerf: 1500 - id, opps });

test('F. greedy would repeat, a repeat-free round exists: the complete search finds it', () => {
  // Pairing order 1,2,3,4. Met before: 1-2, 2-4. Greedy: 1 takes 3 (cheapest
  // unmet), leaving 2-4 (repeat). Repeat-free: 1-4, 2-3.
  const players = [player(1, 2, [2]), player(2, 2, [1, 4]), player(3, 1, []), player(4, 1, [2])];
  const met = new Set([key(1, 2), key(2, 4)]);
  const greedy = generatePairings(players, { roundNum: 3, config: { format: 'fixed_rack' } });
  assert.equal(greedy.filter((m) => met.has(key(m.p1.id, m.p2.id))).length, 1, 'greedy repeats');
  assert.equal(oracleMinRepeats([1, 2, 3, 4], met), 0, 'oracle: repeat-free exists');
  const { matches, diagnostics } = generatePairingsWithDiagnostics(players, { roundNum: 3, config: { format: 'fixed_rack' }, repeatAvoidance: 'complete' });
  assert.deepEqual(matches.map((m) => [m.p1.id, m.p2.id]), [[1, 4], [2, 3]]);
  assert.deepEqual({ strategy: diagnostics.strategy, repeatCount: diagnostics.repeatCount, minimumRepeats: diagnostics.minimumRepeats }, { strategy: 'search', repeatCount: 0, minimumRepeats: 0 });
});

test('F2. repeat-free greedy results are kept unchanged by the complete mode (Swiss order preserved)', () => {
  const rnd = lcg(7);
  for (let t = 0; t < 400; t += 1) {
    const n = 2 * (2 + Math.floor(rnd() * 4));
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    const met = new Set();
    ids.forEach((a) => ids.forEach((b) => { if (a < b && rnd() < 0.3) met.add(key(a, b)); }));
    const players = ids.map((id) => ({ id, elo: 1400 + Math.floor(rnd() * 300), mp: Math.floor(rnd() * 4), avgPerf: 1400 + Math.floor(rnd() * 300), opps: ids.filter((o) => met.has(key(id, o))) }));
    const opts = { roundNum: 3, config: { format: 'fixed_rack' } };
    const greedy = generatePairings(players, opts).map((m) => [m.p1.id, m.p2.id]);
    const { matches, diagnostics } = generatePairingsWithDiagnostics(players, { ...opts, repeatAvoidance: 'complete' });
    const complete = matches.map((m) => [m.p1.id, m.p2.id]);
    const greedyReps = greedy.filter(([a, b]) => met.has(key(a, b))).length;
    const minimum = oracleMinRepeats(ids, met);
    assert.equal(diagnostics.repeatCount, minimum, `case ${t}: minimum repeats`);
    assert.equal(complete.filter(([a, b]) => met.has(key(a, b))).length, minimum);
    assert.equal(diagnostics.minimumRepeats, minimum, 'minimum proven');
    if (greedyReps === minimum) assert.deepEqual(complete, greedy, `case ${t}: optimal greedy is kept`);
  }
});

test('G. repeat-free pairing impossible: repeats minimized and impossibility established', () => {
  // 4 players who all met each other: every pairing has 2 repeats.
  const all = [player(1, 3, [2, 3, 4]), player(2, 2, [1, 3, 4]), player(3, 1, [1, 2, 4]), player(4, 0, [1, 2, 3])];
  const r = generatePairingsWithDiagnostics(all, { roundNum: 4, config: { format: 'fixed_rack' }, repeatAvoidance: 'complete' });
  assert.equal(r.diagnostics.minimumRepeats, 2);
  assert.equal(r.diagnostics.searchComplete, true);
  // 6 players, 1 and 2 met everyone else except each other ... min is 1.
  const met = new Set([key(1, 3), key(1, 4), key(1, 5), key(1, 6), key(2, 3), key(2, 4), key(2, 5), key(2, 6), key(1, 2), key(3, 4)]);
  const ids = [1, 2, 3, 4, 5, 6];
  const ps = ids.map((id) => player(id, 6 - id, ids.filter((o) => met.has(key(id, o)))));
  const minimum = oracleMinRepeats(ids, met);
  const out = generatePairingsWithDiagnostics(ps, { roundNum: 5, config: { format: 'fixed_rack' }, repeatAvoidance: 'complete' });
  assert.equal(out.diagnostics.repeatCount, minimum);
  assert.equal(out.diagnostics.minimumRepeats, minimum);
  assert.ok(minimum >= 1);
});

test('G2. an exhausted search budget never claims impossibility', () => {
  const all = [player(1, 3, [2, 3, 4]), player(2, 2, [1, 3, 4]), player(3, 1, [1, 2, 4]), player(4, 0, [1, 2, 3])];
  const r = generatePairingsWithDiagnostics(all, { roundNum: 4, config: { format: 'fixed_rack' }, repeatAvoidance: 'complete', nodeLimit: 1 });
  assert.equal(r.diagnostics.minimumRepeats, null);
  assert.equal(r.diagnostics.searchComplete, false);
});

test('G3. generated rounds record the engine diagnostics; the UI review lists the repeats', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const { inst, stage } = runTournament(seed, 6);
    const review = swissPairingReview(inst, 4);
    assert.equal(stage.rounds[4].pairing.method, 'auto');
    assert.equal(stage.rounds[4].pairing.auto.repeatCount, review.repeats.length);
    assert.equal(stage.rounds[4].pairing.auto.minimumRepeats, oracleForRound(stage, 4));
  }
});

test('performance: 32 / 64 player fields pair quickly', () => {
  [32, 64].forEach((n) => {
    const t0 = Date.now();
    runTournament(3, n, 7);
    assert.ok(Date.now() - t0 < 5000, `${n} players took ${Date.now() - t0} ms`);
  });
});

// ---------------------------------------------------------------------------
// H–M. Manual reseeding
// ---------------------------------------------------------------------------

const pairsOf = (inst) => currentStage(inst).rounds[currentStage(inst).currentRound].matches.filter((m) => !m.bye).map((m) => [m.p1.id, m.p2.id]);
const swapPlayers = (pairs, a, b) => pairs.map((p) => p.map((id) => (id === a ? b : id === b ? a : id)));

test('H. a valid swap between two matches is applied; tables stay with their slots', () => {
  let inst = playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(1));
  inst = generateNextSwissRound(inst);
  const before = currentStage(inst).rounds[2];
  const pairs = pairsOf(inst);
  const swapped = swapPlayers(pairs, pairs[0][1], pairs[1][1]);
  const check = checkSwissManualPairings(inst, swapped);
  assert.equal(check.valid, true);
  assert.deepEqual(check.changedSlots, [0, 1]);
  inst = applyManualSwissPairings(inst, swapped, { acceptRepeats: true });
  const after = currentStage(inst).rounds[2];
  assert.deepEqual(after.matches.filter((m) => !m.bye).map((m) => [m.p1.id, m.p2.id]), swapped);
  assert.deepEqual(after.matches.map((m) => m.tbl), before.matches.map((m) => m.tbl));
  assert.equal(after.pairing.method, 'manual');
  assert.deepEqual(after.activePlayerIds, before.activePlayerIds);
  assert.equal(after.matches[2].id, before.matches[2].id, 'unchanged match kept');
});

test('H2. cancelling (not applying) leaves the round unchanged; unchanged proposals are a no-op', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550])), lcg(2)));
  const pairs = pairsOf(inst);
  checkSwissManualPairings(inst, swapPlayers(pairs, pairs[0][0], pairs[1][0]));
  const stage = currentStage(inst);
  assert.equal(applyManualSwissPairings(inst, pairs).stages.swiss, stage);
});

test('I. duplicate, missing, self, absent and wrong-count pairings are rejected', () => {
  let inst = startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450, 1400, 1350]));
  inst = playRandom(inst, lcg(3));
  inst = setAvailability(inst, 8, false);
  inst = generateNextSwissRound(inst); // 7 active -> bye
  const pairs = pairsOf(inst);
  const bye = currentStage(inst).rounds[2].matches.find((m) => m.bye).p1.id;
  const bad = [
    [[pairs[0][0], pairs[0][0]], pairs[1], pairs[2]],
    [pairs[0], pairs[1], [pairs[2][0], pairs[0][0]]],
    [pairs[0], pairs[1]],
    [pairs[0], pairs[1], [pairs[2][0], 8]],
    [pairs[0], pairs[1], [pairs[2][0], bye]]
  ];
  bad.forEach((p, i) => {
    const check = checkSwissManualPairings(inst, p);
    assert.equal(check.valid, false, `case ${i}`);
    assert.throws(() => applyManualSwissPairings(inst, p, { acceptRepeats: true, discardDrafts: true }));
  });
  assert.match(checkSwissManualPairings(inst, bad[0]).errors.join(' '), /themselves/);
  assert.match(checkSwissManualPairings(inst, bad[1]).errors.join(' '), /assigned 2 times|missing/);
  assert.match(checkSwissManualPairings(inst, bad[3]).errors.join(' '), /not active/);
  assert.match(checkSwissManualPairings(inst, bad[4]).errors.join(' '), /bye/);
});

test('J. the bye recipient stays fixed (approved bye rules) through reseeding', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450, 1400])), lcg(4)));
  const stage = currentStage(inst);
  const bye = stage.rounds[2].matches.find((m) => m.bye);
  const pairs = pairsOf(inst);
  inst = applyManualSwissPairings(inst, swapPlayers(pairs, pairs[0][0], pairs[2][1]), { acceptRepeats: true });
  const after = currentStage(inst).rounds[2];
  assert.deepEqual(after.matches.find((m) => m.bye), bye);
  assert.equal(after.matches.filter((m) => m.bye).length, 1);
});

test('K. drafts: changed matchups lose drafts (explicitly), unchanged keep them; a confirmed match blocks reseeding', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(5)));
  const r2 = currentStage(inst).rounds[2].matches;
  inst = setSwissMatchDraft(inst, 2, r2[0].id, { r1: 4, r2: null });
  inst = setSwissMatchDraft(inst, 2, r2[2].id, { r1: 2, r2: 4 });
  const pairs = pairsOf(inst);
  const swapped = swapPlayers(pairs, pairs[0][1], pairs[1][1]);
  assert.deepEqual(checkSwissManualPairings(inst, swapped).discardedDrafts, [r2[0].id]);
  assert.throws(() => applyManualSwissPairings(inst, swapped, { acceptRepeats: true }), (e) => e.code === 'DRAFTS_NOT_CONFIRMED');
  inst = applyManualSwissPairings(inst, swapped, { acceptRepeats: true, discardDrafts: true });
  const after = currentStage(inst).rounds[2].matches;
  assert.equal(after[0].draft, null);
  assert.deepEqual(after[2].draft, { r1: 2, r2: 4 });

  inst = confirmSwissResult(inst, 2, after[2].id, { r1: 2, r2: 4 });
  const review = swissPairingReview(inst, 2);
  assert.equal(review.reseed.allowed, false);
  assert.match(review.reseed.reason, /Reset Round/);
  assert.throws(() => applyManualSwissPairings(inst, pairsOf(inst).reverse(), { acceptRepeats: true, discardDrafts: true }), /Reset Round/);
  assert.equal(swissPairingReview(inst, 1).reseed.allowed, false, 'historical round');
});

test('K2. a bye alone does not block reseeding; a repeat must be accepted explicitly', () => {
  let inst = startTournament(setup([1700, 1650, 1600, 1550, 1500]));
  assert.equal(swissPairingReview(inst, 1).reseed.allowed, true, 'Round 1 with its bye is editable');
  inst = generateNextSwissRound(playRandom(inst, lcg(6)));
  const r1 = currentStage(inst).rounds[1].matches.find((m) => !m.bye);
  const others = pairsOf(inst).flat().filter((id) => id !== r1.p1.id && id !== r1.p2.id);
  const repeatPairs = [[r1.p1.id, r1.p2.id], [others[0], others[1]]];
  const check = checkSwissManualPairings(inst, repeatPairs);
  if (check.valid) {
    assert.ok(check.repeats.some((r) => key(r.p1Id, r.p2Id) === key(r1.p1.id, r1.p2.id)));
    assert.throws(() => applyManualSwissPairings(inst, repeatPairs), (e) => e.code === 'REPEATS_NOT_ACCEPTED');
    inst = applyManualSwissPairings(inst, repeatPairs, { acceptRepeats: true });
    const review = swissPairingReview(inst, 2);
    assert.equal(review.method, 'manual');
    assert.ok(review.acceptedRepeats.some(([a, b]) => key(a, b) === key(r1.p1.id, r1.p2.id)));
    assert.ok(review.repeats.length >= 1);
  }
});

test('L. manually adjusted opponents are history for the next automatic round', () => {
  let inst = startTournament(setup([1700, 1650, 1600, 1550]));
  // Round 1 (cross GBR): 1-3, 2-4. Reseed to 1-2, 3-4.
  inst = applyManualSwissPairings(inst, [[1, 2], [3, 4]]);
  inst = playRandom(inst, lcg(8));
  const opps = swissStandings(inst, 'swiss');
  assert.ok(opps.length === 4);
  inst = generateNextSwissRound(inst);
  const r2 = pairsOf(inst).map(([a, b]) => key(a, b));
  assert.ok(!r2.includes(key(1, 2)) && !r2.includes(key(3, 4)), 'manual Round 1 opponents are not re-paired');
  assert.equal(repeatsIn(currentStage(inst), 2), 0);
});

test('M. manual pairing metadata survives local persistence and JSON backup/restore', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(9)));
  const pairs = pairsOf(inst);
  inst = applyManualSwissPairings(inst, swapPlayers(pairs, pairs[0][1], pairs[1][1]), { acceptRepeats: true });
  const state = { ...createBuilderState(), tournament: inst };
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  assert.equal(saveBuilderState(storage, state), true);
  const loaded = loadBuilderState(storage);
  assert.equal(loaded.error, null);
  assert.deepEqual(loaded.state.tournament.stages.swiss.rounds[2], inst.stages.swiss.rounds[2]);
  const restored = parseBuilderBackup(JSON.stringify(createBuilderBackup(state, { exportedAt: '2026-12-01T00:00:00Z' })));
  assert.deepEqual(restored.tournament.stages.swiss.rounds[2].pairing, inst.stages.swiss.rounds[2].pairing);
  assert.equal(restored.tournament.stages.swiss.rounds[2].pairing.method, 'manual');
});

test('bye selection is not affected by repeat avoidance', () => {
  const { stage } = runTournament(11, 7);
  [2, 3, 4].forEach((n) => {
    const before = { ...stage, currentRound: n - 1, rounds: Object.fromEntries(Object.entries(stage.rounds).filter(([k]) => Number(k) < n)) };
    const expected = selectSwissByeRecipient(before, def().stages[0], def().advanced, { roundNum: n, activePlayerIds: stage.rounds[n].activePlayerIds }).playerId;
    assert.equal(stage.rounds[n].matches.find((m) => m.bye).p1.id, expected);
  });
});

// ---------------------------------------------------------------------------
// Final regression coverage (PHASE 4D review)
// ---------------------------------------------------------------------------

test('R1. reseed -> confirm -> Reset Round -> regenerate leaves no stale state', () => {
  let inst = playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(21));
  const r1Standings = swissStandings(inst, 'swiss', { throughRound: 1 });
  inst = generateNextSwissRound(inst);
  const pairs = pairsOf(inst);
  inst = setSwissMatchDraft(inst, 2, currentStage(inst).rounds[2].matches[2].id, { r1: 3, r2: 3 });
  const manual = swapPlayers(pairs, pairs[0][1], pairs[1][1]);
  inst = applyManualSwissPairings(inst, manual, { acceptRepeats: true });
  assert.equal(currentStage(inst).rounds[2].pairing.method, 'manual');
  inst = playRandom(inst, lcg(22));
  const manualKeys = manual.map(([a, b]) => key(a, b));

  inst = resetCurrentSwissRound(inst, { confirmed: true });
  assert.equal(currentStage(inst).rounds[2], undefined);
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1Standings, 'Round 1 standings identical');
  assert.deepEqual(swissStandings(inst, 'swiss'), r1Standings, 'no result of the reset round survives');

  inst = generateNextSwissRound(inst);
  const r2 = currentStage(inst).rounds[2];
  assert.equal(r2.pairing.method, 'auto');
  assert.equal(r2.pairing.manualEdits, undefined);
  assert.equal(r2.pairing.acceptedRepeats, undefined);
  assert.ok(r2.matches.every((m) => m.draft == null || m.bye), 'no stale drafts');
  assert.ok(r2.matches.every((m) => !/-e\d+$/.test(m.id)), 'fresh automatic match ids');
  const review = swissPairingReview(inst, 2);
  assert.deepEqual([...review.meetings.values()].flat().filter((n) => n !== 1), [], 'only Round 1 meetings are history');
  assert.equal(review.repeats.length, 0);
  assert.ok(manualKeys.every((k) => !review.meetings.has(k) || metBefore(currentStage(inst), 2).has(k)), 'deleted manual opponents are not history');
  assert.equal(pairingNoticeModel(review).show, false, 'no stale warnings or manual badge');
});

test('R2. swapping only the two sides of a match is a no-op; drafts stay with their players', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(23)));
  const m0 = currentStage(inst).rounds[2].matches[0];
  inst = setSwissMatchDraft(inst, 2, m0.id, { r1: 5, r2: null });
  const pairs = pairsOf(inst);
  const flipped = [[pairs[0][1], pairs[0][0]], ...pairs.slice(1)];
  const check = checkSwissManualPairings(inst, flipped);
  assert.equal(check.unchanged, true);
  assert.deepEqual(check.changedSlots, []);
  assert.deepEqual(check.movedSlots, []);
  assert.deepEqual(check.discardedDrafts, []);
  const after = applyManualSwissPairings(inst, flipped);
  assert.equal(after.stages.swiss, inst.stages.swiss, 'stage returned unchanged');
  const kept = currentStage(after).rounds[2].matches[0];
  assert.equal(kept.id, m0.id, 'match identity preserved');
  assert.deepEqual([kept.p1.id, kept.p2.id], [m0.p1.id, m0.p2.id], 'orientation preserved');
  assert.deepEqual(kept.draft, { r1: 5, r2: null }, 'draft still belongs to p1');
});

test('R3. a tournament saved before Phase 4D (no pairing metadata) loads, makes no claims, can be reseeded', () => {
  // 4 players: Round 4 must contain rematches (everyone met everyone).
  let inst = startTournament(setup([1700, 1650, 1600, 1550]));
  for (let r = 1; r < 4; r += 1) inst = generateNextSwissRound(playRandom(inst, lcg(30 + r)));
  const stage = currentStage(inst);
  const pre4d = { ...inst, stages: { swiss: { ...stage, rounds: Object.fromEntries(Object.entries(stage.rounds).map(([k, { pairing, ...round }]) => [k, round])) } } };
  const mem = new Map([['rackhub.builder.state.v1', JSON.stringify({ ...createBuilderState(), tournament: pre4d })]]);
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const loaded = loadBuilderState(storage);
  assert.equal(loaded.error, null);
  const t = loaded.state.tournament;
  assert.equal(t.stages.swiss.rounds[4].pairing, undefined);
  const review = swissPairingReview(t, 4);
  assert.equal(review.method, 'auto');
  assert.equal(review.auto, null);
  assert.ok(review.repeats.length > 0);
  const model = pairingNoticeModel(review);
  assert.equal(model.show, true, 'the rematches are still shown');
  assert.equal(model.optimality, null, 'no optimality claim without engine diagnostics');
  assert.equal(review.reseed.allowed, true);
  const pairs = t.stages.swiss.rounds[4].matches.filter((m) => !m.bye).map((m) => [m.p1.id, m.p2.id]);
  const next = applyManualSwissPairings(t, [[pairs[0][0], pairs[1][0]], [pairs[0][1], pairs[1][1]]], { acceptRepeats: true });
  assert.equal(next.stages.swiss.rounds[4].pairing.method, 'manual');
  assert.equal(next.stages.swiss.rounds[4].pairing.auto, null);
});

test('R4. search budget exhausted: complete valid pairing, minimumRepeats null, "not established" shown', () => {
  // Deterministic field (as in F): greedy gives 1 rematch, a repeat-free
  // pairing exists, and a 1-node budget stops the search before finding it.
  const ids = [1, 2, 3, 4];
  const met = new Set([key(1, 2), key(2, 4)]);
  const field = () => [player(1, 2, [2]), player(2, 2, [1, 4]), player(3, 1, []), player(4, 1, [2])];
  const opts = { roundNum: 3, config: { format: 'fixed_rack' }, repeatAvoidance: 'complete', nodeLimit: 1 };
  const a = generatePairingsWithDiagnostics(field(), opts);
  const b = generatePairingsWithDiagnostics(field(), opts);
  assert.deepEqual(a.matches.flatMap((m) => [m.p1.id, m.p2.id]).sort(), ids, 'every player exactly once');
  assert.equal(a.matches.length, 2);
  assert.equal(a.diagnostics.searchComplete, false);
  assert.equal(a.diagnostics.minimumRepeats, null);
  assert.equal(a.diagnostics.repeatCount, a.matches.filter((m) => met.has(key(m.p1.id, m.p2.id))).length);
  assert.deepEqual(a.matches.map((m) => [m.p1.id, m.p2.id]), b.matches.map((m) => [m.p1.id, m.p2.id]), 'deterministic');
  assert.deepEqual(a.diagnostics, b.diagnostics);
  // With the normal budget the same field proves its (oracle) minimum.
  const full = generatePairingsWithDiagnostics(field(), { ...opts, nodeLimit: undefined });
  assert.equal(full.diagnostics.minimumRepeats, oracleMinRepeats(ids, met));

  // Presentation of a stored budget-exhausted round.
  const review = { method: 'auto', auto: { repeatCount: a.diagnostics.repeatCount, minimumRepeats: null }, acceptedRepeats: [], repeats: [{ matchId: 'm', p1Id: 2, p2Id: 4, rounds: [2] }] };
  const model = pairingNoticeModel(review);
  assert.equal(model.optimality, 'notEstablished');
  assert.match(OPTIMALITY_TEXT[model.optimality], /could not establish/);
  assert.equal(pairingNoticeModel({ ...review, auto: { repeatCount: 1, minimumRepeats: 1 } }).optimality, 'proven');
  assert.equal(pairingNoticeModel({ ...review, method: 'manual', acceptedRepeats: [[2, 4]] }).optimality, null, 'manual rounds make no engine claim');
});

test('R5. a matchup moved to another slot is "moved" (table only), not a new pairing', () => {
  let inst = generateNextSwissRound(playRandom(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])), lcg(25)));
  const before = currentStage(inst).rounds[2].matches;
  inst = setSwissMatchDraft(inst, 2, before[0].id, { r1: 4, r2: 2 });
  const pairs = pairsOf(inst);
  const permuted = [pairs[1], pairs[0], pairs[2]];
  const check = checkSwissManualPairings(inst, permuted);
  assert.deepEqual(check.changedSlots, []);
  assert.deepEqual(check.movedSlots, [0, 1]);
  assert.deepEqual(check.discardedDrafts, []);
  assert.equal(check.unchanged, false, 'table moves are applied');
  assert.deepEqual([0, 1, 2].map((i) => editSlotStatus(check, i)), ['moved', 'moved', null]);
  inst = applyManualSwissPairings(inst, permuted);
  const after = currentStage(inst).rounds[2].matches;
  assert.equal(after[1].id, before[0].id, 'match identity kept');
  assert.deepEqual(after[1].draft, { r1: 4, r2: 2 }, 'draft kept');
  assert.equal(after[1].tbl, before[1].tbl, 'takes the slot table');
  assert.equal(after[0].tbl, before[0].tbl);
  // A real opponent change is "new".
  const swapped = swapPlayers(pairsOf(inst), pairsOf(inst)[0][1], pairsOf(inst)[2][1]);
  const c2 = checkSwissManualPairings(inst, swapped);
  assert.deepEqual(c2.changedSlots, [0, 2]);
  assert.equal(editSlotStatus(c2, 0), 'new');
});
