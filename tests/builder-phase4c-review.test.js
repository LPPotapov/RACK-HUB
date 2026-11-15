// RACK HUB PLATFORM — PHASE 4C review fixes. Regression tests A–J:
//   A Event Score field = participants only
//   B/C immutable registeredRound + frozen round standings membership/scores
//   D only Swiss participants qualify for KO
//   E bye follows the CONFIGURED standings order, not MP -> PERF
//   F completed-competition protection at the application seam
//   G removed slot restored with its original identity
//   H/I strict club database parsing
//   J Reset Round restores the transition state that generated the round

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createBuilderBackup,
  createBuilderState,
  loadClubDatabaseInState,
  parseBuilderBackup,
  saveSeriesDefinitionInState,
  SERIES_PROTECTED
} from '../src/application/builderState.js';
import {
  addParticipant,
  buildNativeTournamentResult,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  finishTournament,
  generateNextSwissRound,
  koTransitionPreview,
  resetCurrentSwissRound,
  setAvailability,
  setTables,
  startKoFromSwiss,
  startTournament,
  swissStandings
} from '../src/application/nativeTournament.js';
import { addSeriesSlot, competitionForm, removeSeriesCompetition, removeSeriesSlot, restoreSeriesSlot, updateSeriesCompetition, updateSeriesGeneral } from '../src/application/seriesEditor.js';
import { computeCompetitionStandings, computeSeriesStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../src/application/seriesStandings.js';
import { parseClubDatabaseCsv } from '../src/domain/eventScore.js';
import { addKoStage, createSwissStage, createTournamentDefinition, updateStage } from '../src/domain/tournamentDefinition.js';
import { tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const HISTORICAL = Object.fromEntries([
  [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv'],
  [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv'],
  [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv'],
  [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv'],
  [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv']
].map(([id, discipline, file]) => [id, tournamentResultFromBbsExport({ tournamentId: id, discipline, text: read(`../legacy/VM_2026/${file}`) })]));
const ALIASES = vm2026PlayerAliases();
const OPTS = { resolvePlayerKey: createAliasPlayerKeyResolver(ALIASES), displayNameFor: createAliasDisplayNameResolver(ALIASES) };

const swissDef = ({ rounds = 4, racks = 6, ranking = 'racks' } = {}) => {
  const base = createTournamentDefinition({ id: 'd', name: 'Review', discipline: '8-Ball', stages: [createSwissStage({ rounds, racks, rankEnabled: true })] });
  return { ...base, advanced: { ...base.advanced, ranking_system: ranking, clubAverageGbr: 1538 } };
};
const setup = (gbrs, def = swissDef()) => {
  let inst = createTournamentInstance({ id: 't', definition: def });
  gbrs.forEach((g, i) => { inst = addParticipant(inst, { name: `P${i + 1}`, startingGbr: g }); });
  return setTables(inst, ['1', '2', '3', '4']);
};
// Lower id wins, 6-0 / 4-2 alternately (deterministic).
const playRound = (inst, scoreFor = null) => {
  const stage = currentStage(inst);
  stage.rounds[stage.currentRound].matches.forEach((m, i) => {
    if (m.bye) return;
    const w = i % 2 ? 4 : 6;
    const score = scoreFor?.(m) || (m.p1.id < m.p2.id ? { r1: w, r2: 6 - w } : { r1: 6 - w, r2: w });
    inst = confirmSwissResult(inst, stage.currentRound, m.id, score);
  });
  return inst;
};
const byeOf = (inst, n) => currentStage(inst).rounds[n].matches.find((m) => m.bye)?.p1.id ?? null;

test('A. a registered-but-never-played low-GBR player changes no real participant\'s Event Score', () => {
  const run = (withGhost) => {
    let inst = setup([1700, 1650, 1600, 1550]);
    if (withGhost) inst = setAvailability(addParticipant(inst, { name: 'Ghost', startingGbr: 1000 }), 5, false);
    inst = startTournament(inst);
    for (let r = 1; r <= 4; r += 1) { inst = playRound(inst); if (r < 4) inst = generateNextSwissRound(inst); }
    return buildNativeTournamentResult(finishTournament(inst, { finishedAt: 'x' }), { date: '2026-11-27' })
      .standings.map((s) => [s.player, s.placement, s.eventScore, s.prestige, s.matchPoints]);
  };
  const plain = run(false);
  assert.deepEqual(run(true), plain, 'identical standings, Event Scores, Prestige and placements');
  assert.ok(plain.every(([, , es]) => typeof es === 'number'));
});

test('B. registered before R1, absent R1, first plays R2: Round 1 standings stay identical', () => {
  let inst = setAvailability(setup([1700, 1650, 1600, 1550, 1500, 1400]), 6, false);
  inst = playRound(startTournament(inst));
  const r1 = swissStandings(inst, 'swiss', { throughRound: 1 });
  const p6 = r1.find((s) => s.id === 6);
  assert.deepEqual([p6.mp, p6.games], [0, 0], 'visible in R1 standings at 0');
  inst = generateNextSwissRound(setAvailability(inst, 6, true));
  assert.equal(currentStage(inst).players.find((p) => p.id === 6).registeredRound, 1, 'registeredRound never moves');
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1, 'after R2 generation');
  inst = playRound(inst);
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1, 'after R2 is played (membership, order and Event Scores)');
  // Event Score through R1 used only R1 participants: P6's 1400 is not in that field.
  assert.ok(swissStandings(inst, 'swiss', { throughRound: 2 }).find((s) => s.id === 6).games === 1);
});

test('C. a late joiner before R2 is not in Round 1 standings and appears from Round 2', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550])));
  inst = addParticipant(inst, { name: 'Late', startingGbr: 1500 });
  assert.equal(currentStage(inst).players.find((p) => p.name === 'Late').registeredRound, 2);
  inst = playRound(generateNextSwissRound(inst));
  assert.ok(!swissStandings(inst, 'swiss', { throughRound: 1 }).some((s) => s.name === 'Late'));
  assert.ok(swissStandings(inst, 'swiss', { throughRound: 2 }).some((s) => s.name === 'Late'));
  assert.ok(swissStandings(inst, 'swiss').some((s) => s.name === 'Late'));
});

test('D. a non-participant at 0 MP / 0 RD above a losing player cannot qualify for KO', () => {
  let def = addKoStage(swissDef({ rounds: 1 }));
  def = updateStage(def, def.stages[1].id, { bracketSize: 4 });
  def = updateStage(def, def.stages[0].id, { advancement: { type: 'top_n', count: 4 } });
  let inst = setup([1700, 1650, 1600, 1550], def);
  inst = setAvailability(addParticipant(inst, { name: 'Ghost', startingGbr: 1800 }), 5, false);
  inst = playRound(startTournament(inst));
  const standings = swissStandings(inst, 'swiss');
  const ghost = standings.find((s) => s.name === 'Ghost');
  const losers = standings.filter((s) => s.mp === 0 && s.rackDifferential < 0);
  assert.ok(losers.some((l) => l.position > ghost.position), 'the ghost ranks above a player who played and lost');
  assert.ok(ghost.position <= 4, 'numerically inside the top 4');
  const preview = koTransitionPreview(inst);
  assert.deepEqual(preview.qualifiers.map((q) => q.name).sort(), ['P1', 'P2', 'P3', 'P4']);
  assert.deepEqual(preview.qualifiers.map((q) => q.id), standings.filter((s) => s.name !== 'Ghost').map((s) => s.id), 'configured standings order among participants');
  const ko = currentStage(startKoFromSwiss(inst));
  assert.ok(!ko.seedOrder.includes(ghost.id));
});

test('E. the bye follows the configured standings order where MP -> PERF would choose differently', () => {
  // R1: P5 (lowest GBR) bye; P1 v P3 and P2 v P4.
  let inst = startTournament(setup([2200, 1500, 1500, 1400, 1300]));
  assert.equal(byeOf(inst, 1), 5);
  // P3 loses 1-5 to the strong P1 (RD -4, high PERF); P4 loses 2-4 to P2 (RD -2, lower PERF).
  inst = playRound(inst, (m) => {
    const ids = [m.p1.id, m.p2.id].sort().join('-');
    const want = ids === '1-3' ? { 1: 5, 3: 1 } : { 2: 4, 4: 2 };
    return { r1: want[m.p1.id], r2: want[m.p2.id] };
  });
  const eligible = (rows) => rows.filter((s) => s.id !== 5);
  const configured = eligible(swissStandings(inst, 'swiss', { throughRound: 1 })).at(-1).id;
  const classicInst = { ...inst, definition: { ...inst.definition, advanced: { ...inst.definition.advanced, ranking_system: 'classic' } } };
  const mpPerf = eligible(swissStandings(classicInst, 'swiss', { throughRound: 1 })).at(-1).id;
  assert.equal(configured, 3, 'Rack Differential: P3 (RD -4) is lowest');
  assert.equal(mpPerf, 4, 'MP -> PERF would pick P4');
  assert.equal(byeOf(generateNextSwissRound(inst), 2), 3, 'configured standings order wins');
});

test('F. completed-competition edits are rejected by the save seam unless destructive with a reason', () => {
  const state = createBuilderState();
  const vm = vm2026Series();
  const tenBall = vm.competitions.find((c) => c.name === '10-Ball Series');
  const cases = [
    ['remove an event', updateSeriesCompetition(vm, tenBall.id, { ...competitionForm(tenBall), slotIds: [T.TEN_BALL_1] })],
    ['change the metric', updateSeriesCompetition(vm, tenBall.id, { ...competitionForm(tenBall), metric: 'prestige' })],
    ['change the awards', updateSeriesCompetition(vm, tenBall.id, { ...competitionForm(tenBall), medals: false })],
    ['remove the competition', removeSeriesCompetition(vm, tenBall.id)],
    ['remove a result-bearing slot', removeSeriesSlot(vm, T.FOURTEEN_ONE)]
  ];
  cases.forEach(([what, next]) => {
    assert.throws(() => saveSeriesDefinitionInState(state, next, { historicalResults: HISTORICAL }), (e) => e.code === SERIES_PROTECTED, what);
    assert.throws(() => saveSeriesDefinitionInState(state, next, { historicalResults: HISTORICAL, destructive: { reason: '  ' } }), (e) => e.code === SERIES_PROTECTED, `${what}: blank reason`);
  });
  assert.throws(() => saveSeriesDefinitionInState(state, cases[0][1]), /historical results/, 'the seam cannot be called without the results context');
  // Non-destructive: renames and incomplete competitions.
  const eight = vm.competitions.find((c) => c.name === '8-Ball Series');
  const ok = saveSeriesDefinitionInState(state, updateSeriesCompetition(updateSeriesGeneral(vm, { name: 'VM 26' }), eight.id, { ...competitionForm(eight), medals: false }), { historicalResults: HISTORICAL });
  assert.equal(ok.seriesDefinitions.vm2026.changeLog, undefined);
  // Explicit destructive path: applied and logged; survives backup/restore.
  const done = saveSeriesDefinitionInState(state, cases[0][1], { historicalResults: HISTORICAL, destructive: { reason: 'Part 2 annulled' }, at: '2026-11-15T12:00:00Z' });
  assert.deepEqual(done.seriesDefinitions.vm2026.changeLog, [{ revision: 1, at: '2026-11-15T12:00:00Z', action: 'change_completed_competition', target: tenBall.id, targetName: '10-Ball Series', reason: 'Part 2 annulled' }]);
  assert.deepEqual(parseBuilderBackup(JSON.stringify(createBuilderBackup(done, { exportedAt: 'x' }))).seriesDefinitions.vm2026.changeLog, done.seriesDefinitions.vm2026.changeLog);
  // The log only grows; a caller cannot rewrite it.
  const forged = saveSeriesDefinitionInState(done, { ...done.seriesDefinitions.vm2026, name: 'x', changeLog: [] }, { historicalResults: HISTORICAL });
  assert.equal(forged.seriesDefinitions.vm2026.changeLog.length, 1);
  // A finalized native result protects its slot too (state results count).
  const withNative = { ...state, series: { vm2026: { results: { [T.EIGHT_BALL_2]: { result: { tournamentId: T.EIGHT_BALL_2, standings: [] }, revision: 1 } }, players: [] } } };
  assert.throws(() => saveSeriesDefinitionInState(withNative, removeSeriesSlot(vm, T.EIGHT_BALL_2), { historicalResults: HISTORICAL }), (e) => e.code === SERIES_PROTECTED);
  // Historical standings untouched by any of this.
  assert.deepEqual(computeSeriesStandings(vm, HISTORICAL, OPTS), computeSeriesStandings(vm2026Series(), HISTORICAL, OPTS));
});

test('G. a removed slot is restored with its original id and its historical result re-attaches', () => {
  const vm = vm2026Series();
  const tenBall = vm.competitions.find((c) => c.name === '10-Ball Series');
  const before = computeCompetitionStandings(tenBall, HISTORICAL, OPTS);
  let state = saveSeriesDefinitionInState(createBuilderState(), removeSeriesSlot(vm, T.TEN_BALL_2), { historicalResults: HISTORICAL, destructive: { reason: 'test' } });
  let def = state.seriesDefinitions.vm2026;
  assert.ok(!def.tournaments.some((t) => t.tournamentId === T.TEN_BALL_2));
  assert.deepEqual(def.removedTournaments.map((r) => r.slot.tournamentId), [T.TEN_BALL_2]);
  assert.notEqual(addSeriesSlot(def, { name: 'VM 10-Ball (Part 2)', discipline: '10-Ball' }).tournaments.at(-1).tournamentId, T.TEN_BALL_2, 'a new slot never reuses the removed id');
  state = saveSeriesDefinitionInState(state, restoreSeriesSlot(def, T.TEN_BALL_2), { historicalResults: HISTORICAL, destructive: { reason: 'restored' } });
  def = state.seriesDefinitions.vm2026;
  assert.deepEqual(def.tournaments.map((t) => t.tournamentId), vm.tournaments.map((t) => t.tournamentId), 'same ids, same order');
  assert.deepEqual(def.competitions, vm.competitions, 'competitions count it again');
  assert.deepEqual(computeCompetitionStandings(def.competitions.find((c) => c.id === tenBall.id), HISTORICAL, OPTS), before, 'result attached again');
  assert.ok(def.changeLog.some((c) => c.action === 'remove_slot_with_result' && c.target === T.TEN_BALL_2 && c.reason === 'test'), 'removal logged with its reason');
  assert.ok(def.changeLog.some((c) => c.reason === 'restored'), 'restore logged');
  assert.deepEqual(def.changeLog.map((c) => c.revision), def.changeLog.map((_, i) => i + 1));
});

test('H. club GBR "1500abc" is invalid (no numeric prefix)', () => {
  const db = parseClubDatabaseCsv('Name,GBR\nA,1500abc\nB,1600\nC,15.5');
  assert.deepEqual(db.players.map((p) => p.gbr), [null, 1600, null]);
  assert.deepEqual(db.invalidGbr.map((x) => [x.name, x.value]), [['A', '1500abc'], ['C', '15.5']]);
  assert.equal(db.average, 1600);
});

test('I. duplicate normalized club names are reported and the file is refused', () => {
  const db = parseClubDatabaseCsv('Name,GBR\nRichard Juros,1584\n richard  JUROS ,1600\nB,1500');
  assert.deepEqual(db.duplicates, [{ name: 'Richard Juros', lines: [2, 3] }]);
  assert.throws(() => loadClubDatabaseInState(createBuilderState(), { parsed: db, fileName: 'c.csv', importedAt: 'now' }), /more than once: Richard Juros \(lines 2, 3\)/);
});

test('J. Reset Round restores the selection that generated the round; future choices do not leak back', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])));
  inst = setAvailability(inst, 2, false); // R2 selection: P2 absent
  inst = playRound(generateNextSwissRound(inst));
  const r2Active = [...currentStage(inst).rounds[2].activePlayerIds];
  // Tentative R3 choices: P3 absent, P2 back, a late joiner for R3.
  inst = setAvailability(setAvailability(inst, 3, false), 2, true);
  inst = addParticipant(inst, { name: 'Late', startingGbr: 1500 });
  const reset = resetCurrentSwissRound(inst, { confirmed: true });
  assert.equal(reset.availability[2], false, 'P2 absent again, as when R2 was generated');
  assert.equal(reset.availability[3], true, 'P3 plays, as when R2 was generated');
  assert.ok(!reset.participants.some((p) => p.name === 'Late'), 'the R3 late joiner (never played) is withdrawn');
  assert.ok(!currentStage(reset).players.some((p) => p.name === 'Late'));
  assert.deepEqual(currentStage(reset).rounds[1], currentStage(inst).rounds[1], 'R1 untouched');
  const again = generateNextSwissRound(reset);
  assert.deepEqual([...currentStage(again).rounds[2].activePlayerIds].sort(), r2Active.sort());
});
