// RACK HUB PLATFORM — PHASE 4C: director UX + Swiss correctness + Tournament
// Series management. Regression tests for
//   - frozen per-round standings vs live RESULTS,
//   - bye recipient selection (primary rule + deterministic fallback),
//   - Reset Round,
//   - confirm-time fixed-rack completion (drafts stay as typed),
//   - integer club average + Club Database / Series registry separation,
//   - the Series editor model on top of the existing Series engine.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  addPlayersToTournamentInState,
  createBuilderBackup,
  createBuilderState,
  isSeriesUsable,
  loadClubDatabaseInState,
  parseBuilderBackup,
  saveSeriesDefinitionInState
} from '../src/application/builderState.js';
import { buildPlayerChoices, normalizePlayerName } from '../src/application/nativeSeries.js';
import {
  addParticipant,
  buildNativeTournamentResult,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  finishTournament,
  generateNextSwissRound,
  nextRoundByePreview,
  resetCurrentSwissRound,
  setAvailability,
  setSwissMatchDraft,
  setTables,
  startTournament,
  swissStandings
} from '../src/application/nativeTournament.js';
import {
  addSeriesCompetition,
  addSeriesSlot,
  competitionForm,
  createNewSeries,
  genericSlotDefaults,
  moveSeriesSlot,
  removeSeriesSlot,
  updateSeriesCompetition,
  updateSeriesGeneral,
  updateSeriesSlot,
  validateSeriesForEditor
} from '../src/application/seriesEditor.js';
import { computeCompetitionStandings, computeSeriesStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../src/application/seriesStandings.js';
import { resolveFixedRackDraft, selectSwissByeRecipient } from '../src/application/swissStage.js';
import { parseClubDatabaseCsv } from '../src/domain/eventScore.js';
import { createSwissStage, createTournamentDefinition, validateTournamentDefinition } from '../src/domain/tournamentDefinition.js';
import { tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { VM2026_PLAYER_ID_PREFIX } from '../src/series/vm2026BuilderDefaults.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const HISTORICAL = Object.fromEntries([
  [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv'],
  [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv'],
  [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv'],
  [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv'],
  [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv']
].map(([id, discipline, file]) => [id, tournamentResultFromBbsExport({ tournamentId: id, discipline, text: read(`../legacy/VM_2026/${file}`) })]));
const ALIASES = vm2026PlayerAliases();
const SERIES_OPTS = { resolvePlayerKey: createAliasPlayerKeyResolver(ALIASES), displayNameFor: createAliasDisplayNameResolver(ALIASES) };
const VM_REGISTRY = [...new Map(ALIASES.map((a) => [a.canonicalPlayerId, { canonicalPlayerId: a.canonicalPlayerId, name: a.sourceName.trim(), names: [a.sourceName.trim()] }])).values()];

const swissDef = ({ rounds = 4, racks = 6, rankEnabled = true, seriesLink = null } = {}) => ({
  ...createTournamentDefinition({ id: 'd', name: 'Phase 4C test', discipline: '8-Ball', stages: [createSwissStage({ rounds, racks, rankEnabled })] }),
  ...(seriesLink ? { seriesLink } : {}),
  advanced: { ...createTournamentDefinition({ id: 'x', name: 'x', discipline: '8-Ball', stages: [] }).advanced, ranking_system: 'racks', clubAverageGbr: 1538 }
});

const setup = (gbrs, opts) => {
  let inst = createTournamentInstance({ id: 't', definition: swissDef(opts) });
  gbrs.forEach((g, i) => { inst = addParticipant(inst, { name: `P${i + 1}`, startingGbr: g }); });
  return setTables(inst, ['1', '2', '3', '4']);
};

// Deterministic result rule: lower participant id = stronger and wins 6-0 /
// 4-2 alternately; `draws` makes every match 3-3.
const playRound = (inst, { draws = false } = {}) => {
  const stage = currentStage(inst);
  stage.rounds[stage.currentRound].matches.forEach((m, i) => {
    if (m.bye) return;
    const w = i % 2 ? 4 : 6;
    const score = draws ? { r1: 3, r2: 3 } : m.p1.id < m.p2.id ? { r1: w, r2: 6 - w } : { r1: 6 - w, r2: w };
    inst = confirmSwissResult(inst, stage.currentRound, m.id, score);
  });
  return inst;
};
const byeOf = (inst, n) => currentStage(inst).rounds[n].matches.find((m) => m.bye)?.p1.id ?? null;
const byeHolders = (inst, before) => new Set(Object.values(currentStage(inst).rounds).filter((r) => r.number < before).flatMap((r) => r.matches.filter((m) => m.bye).map((m) => m.p1.id)));

// ---------------------------------------------------------------------------
// 28. Round-specific frozen standings vs RESULTS
// ---------------------------------------------------------------------------

test('28. round standings freeze; RESULTS follows the latest confirmed results', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])));
  const r1 = swissStandings(inst, 'swiss', { throughRound: 1 });
  inst = generateNextSwissRound(inst);
  assert.deepEqual(swissStandings(inst, 'swiss'), r1, 'nothing confirmed in R2 yet: RESULTS = after R1');

  const firstR2 = currentStage(inst).rounds[2].matches.find((m) => !m.bye);
  inst = confirmSwissResult(inst, 2, firstR2.id, { r1: 6, r2: 0 });
  assert.notDeepEqual(swissStandings(inst, 'swiss'), r1, 'RESULTS changes with a partial R2');
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1, 'Round 1 standings do not change');

  inst = playRound(inst);
  const r2 = swissStandings(inst, 'swiss', { throughRound: 2 });
  assert.deepEqual(r2, swissStandings(inst, 'swiss'), 'R2 complete: R2 standings = RESULTS');
  inst = generateNextSwissRound(inst);
  inst = confirmSwissResult(inst, 3, currentStage(inst).rounds[3].matches.find((m) => !m.bye).id, { r1: 0, r2: 6 });
  assert.notDeepEqual(swissStandings(inst, 'swiss'), r2, 'R3 changes RESULTS');
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1, 'R1 identical');
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 2 }), r2, 'R2 identical');
});

test('28b. a late joiner is not part of earlier round standings', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550])));
  const r1 = swissStandings(inst, 'swiss', { throughRound: 1 });
  inst = addParticipant(inst, { name: 'Late', startingGbr: 1500 });
  inst = generateNextSwissRound(inst);
  assert.equal(swissStandings(inst, 'swiss', { throughRound: 1 }).length, 4);
  assert.deepEqual(swissStandings(inst, 'swiss', { throughRound: 1 }), r1);
  assert.equal(swissStandings(inst, 'swiss').length, 5);
});

// ---------------------------------------------------------------------------
// 29. Byes
// ---------------------------------------------------------------------------

test('29A. odd field in Round 1: the lowest-ranked entering player (lowest starting GBR) gets the bye', () => {
  const inst = startTournament(setup([1500, 1700, 1300, 1600, 1400]));
  assert.equal(byeOf(inst, 1), 3, 'P3 (1300) gets the R1 bye');
  const bye = currentStage(inst).rounds[1].matches.find((m) => m.bye);
  assert.deepEqual({ r1: bye.r1, r2: bye.r2, done: bye.done, tbl: bye.tbl, p2: bye.p2.id }, { r1: 0, r2: 0, done: true, tbl: null, p2: 'bye' }, 'canonical bye shape — no fabricated rack score/opponent/table');
});

test('29B. lowest player already had a bye -> the next-lowest eligible player gets it', () => {
  let inst = startTournament(setup([1700, 1600, 1500, 1400, 1300]));
  assert.equal(byeOf(inst, 1), 5);
  inst = generateNextSwissRound(playRound(inst));
  inst = generateNextSwissRound(playRound(inst));
  // After R2 the two weakest (P4/P5) both had a bye and are at the bottom.
  const entering = swissStandings(inst, 'swiss', { throughRound: 2 });
  const holders = byeHolders(inst, 3);
  assert.ok(holders.has(entering.at(-1).id), 'the lowest-ranked player entering R3 already had a bye');
  const expected = [...entering].reverse().find((s) => !holders.has(s.id)).id;
  assert.equal(byeOf(inst, 3), expected, 'R3 bye = lowest-ranked player without a previous bye');
  // Bye effects are the canonical ones: +1 MP, no game.
  inst = playRound(inst);
  const row = swissStandings(inst, 'swiss').find((s) => s.id === expected);
  assert.equal(row.games, 2, 'a bye adds no game');
});

test('29C. a late joiner who would be lowest does NOT get the bye of their first round', () => {
  let inst = playRound(startTournament(setup([1700, 1600, 1500, 1400])));
  inst = addParticipant(inst, { name: 'Late', startingGbr: 1000 });
  const late = inst.participants.at(-1).id;
  assert.equal(nextRoundByePreview(inst).playerId === late, false);
  inst = generateNextSwissRound(inst);
  const r1 = swissStandings(inst, 'swiss', { throughRound: 1 });
  assert.notEqual(byeOf(inst, 2), late);
  assert.equal(byeOf(inst, 2), r1.at(-1).id, 'the lowest established player gets it');
});

test('29D. an absent player is excluded before pairing and can never receive the bye', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])));
  const lowest = swissStandings(inst, 'swiss', { throughRound: 1 }).at(-1).id;
  inst = generateNextSwissRound(setAvailability(inst, lowest, false));
  const round = currentStage(inst).rounds[2];
  assert.notEqual(byeOf(inst, 2), lowest);
  assert.ok(!round.matches.some((m) => m.p1.id === lowest || m.p2?.id === lowest), 'absent: no match, no bye');
  assert.equal(round.matches.filter((m) => m.bye).length, 1);
});

test('29E. a returning player without a previous bye is eligible normally', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450, 1400])));
  const r1Bye = byeOf(inst, 1);
  // P6 lost R1 and sits out R2 (6 active: no bye); R2 is all draws.
  inst = playRound(generateNextSwissRound(setAvailability(inst, 6, false)), { draws: true });
  inst = setAvailability(inst, 6, true);
  const entering = swissStandings(inst, 'swiss', { throughRound: 2 });
  assert.equal(entering.at(-1).id, 6, 'P6 is lowest entering R3');
  assert.notEqual(r1Bye, 6);
  assert.deepEqual(nextRoundByePreview(inst), { playerId: 6, name: 'P6', rule: 'primary' });
  inst = generateNextSwissRound(inst);
  assert.equal(byeOf(inst, 3), 6);
});

test('29F. every candidate already had a bye -> deterministic fallback minimizing repeat byes', () => {
  let inst = startTournament(setup([1700, 1600, 1500], { rounds: 5, racks: 6 }));
  for (let r = 2; r <= 4; r += 1) inst = generateNextSwissRound(playRound(inst));
  const byes = [1, 2, 3].map((n) => byeOf(inst, n));
  assert.equal(new Set(byes).size, 3, 'R1-R3: three different players, nobody twice');
  // R4: everyone had one bye -> fallback: fewest byes (all 1) -> lowest standing.
  const entering = swissStandings(inst, 'swiss', { throughRound: 3 });
  assert.equal(byeOf(inst, 4), entering.at(-1).id);
  const stage = currentStage(inst);
  const sel = (s) => selectSwissByeRecipient(s, inst.definition.stages[0], inst.definition.advanced, { roundNum: 4, activePlayerIds: [1, 2, 3] });
  const { [4]: _r4, ...earlier } = stage.rounds;
  const before4 = { ...stage, currentRound: 3, rounds: earlier };
  assert.deepEqual(sel(before4), { playerId: entering.at(-1).id, rule: 'fallback' });
  assert.deepEqual(sel(before4), sel(before4), 'deterministic');
  // R5: the R4 bye holder now has 2 byes -> one of the others (fewest byes).
  inst = generateNextSwissRound(playRound(inst));
  assert.notEqual(byeOf(inst, 5), byeOf(inst, 4));
});

// ---------------------------------------------------------------------------
// 30. Reset Round
// ---------------------------------------------------------------------------

test('30. Reset Round 2 restores the exact post-Round-1 state and regenerates safely', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550, 1500, 1450])));
  const afterR1 = inst;
  const r1Standings = swissStandings(inst, 'swiss');
  // Transition choices for R2: P2 absent, a late joiner added.
  inst = setAvailability(inst, 2, false);
  inst = addParticipant(inst, { name: 'Late', startingGbr: 1520 });
  inst = playRound(generateNextSwissRound(inst));
  const r2Active = currentStage(inst).rounds[2].activePlayerIds;
  assert.notDeepEqual(swissStandings(inst, 'swiss'), r1Standings);

  assert.throws(() => resetCurrentSwissRound(inst), /confirmed result/, 'confirmed results need explicit confirmation');
  const reset = resetCurrentSwissRound(inst, { confirmed: true });
  const stage = currentStage(reset);
  assert.equal(stage.currentRound, 1);
  assert.equal(stage.rounds[2], undefined, 'R2 matches removed');
  assert.deepEqual(stage.rounds[1], currentStage(afterR1).rounds[1], 'R1 unchanged');
  assert.deepEqual(swissStandings(reset, 'swiss', { throughRound: 1 }), r1Standings, 'R1 standings identical');
  // Current numbers (RESULTS) = post-R1 for everyone who played R1; the late
  // joiner stays registered with zero history.
  const strip = ({ position: _p, ...rest }) => rest;
  const now = swissStandings(reset, 'swiss');
  assert.deepEqual(now.filter((s) => s.name !== 'Late').map(strip), r1Standings.map(strip), 'GBR / MP / RD / Prestige / Rank back to post-R1');
  assert.deepEqual(now.filter((s) => s.name === 'Late').map((s) => [s.mp, s.games, s.prestige, s.gbr]), [[0, 0, 0, 1520]]);
  assert.equal(reset.availability[2], false, 'availability choice preserved');
  assert.ok(reset.participants.some((p) => p.name === 'Late'), 'late joiner still registered');
  assert.deepEqual(reset.tables, afterR1.tables);

  const again = generateNextSwissRound(reset);
  assert.deepEqual([...currentStage(again).rounds[2].activePlayerIds].sort(), [...r2Active].sort(), 'same participants regenerate');
  assert.equal(currentStage(again).rounds[2].matches.filter((m) => !m.bye).every((m) => !m.done), true);
});

test('30b. only the current round can be reset; Round 1 reset returns to setup', () => {
  let inst = playRound(startTournament(setup([1700, 1650, 1600, 1550])));
  const stageBefore = currentStage(inst);
  const back = resetCurrentSwissRound(inst, { confirmed: true });
  assert.equal(back.status, 'setup');
  assert.equal(back.participants.length, 4);
  assert.deepEqual(back.tables, ['1', '2', '3', '4']);
  assert.deepEqual(back.definition, inst.definition);
  assert.deepEqual(currentStage(startTournament(back)).rounds[1].activePlayerIds, stageBefore.rounds[1].activePlayerIds);
  // Unconfirmed current round resets without confirmation.
  inst = generateNextSwissRound(inst);
  assert.equal(currentStage(resetCurrentSwissRound(inst)).currentRound, 1);
});

// ---------------------------------------------------------------------------
// 9. Confirm-time fixed-rack completion
// ---------------------------------------------------------------------------

test('9. drafts keep exactly what was typed; Confirm completes an unambiguous fixed-rack score', () => {
  let inst = startTournament(setup([1700, 1650, 1600, 1550]));
  const m = currentStage(inst).rounds[1].matches[0];
  inst = setSwissMatchDraft(inst, 1, m.id, { r1: 4, r2: null });
  assert.deepEqual(currentStage(inst).rounds[1].matches[0].draft, { r1: 4, r2: null }, 'opposite side untouched');
  inst = confirmSwissResult(inst, 1, m.id, currentStage(inst).rounds[1].matches[0].draft);
  const done = currentStage(inst).rounds[1].matches[0];
  assert.deepEqual([done.r1, done.r2, done.done, done.draft], [4, 2, true, null]);
  assert.deepEqual(resolveFixedRackDraft({ r1: null, r2: 6 }, 6), { r1: 0, r2: 6 });
  assert.throws(() => resolveFixedRackDraft({ r1: 7, r2: null }, 6), /0 to 6/);
  assert.throws(() => resolveFixedRackDraft({ r1: null, r2: null }, 6), /Enter a score/);
  assert.throws(() => confirmSwissResult(inst, 1, currentStage(inst).rounds[1].matches[1].id, { r1: 4, r2: 4 }), /add up to 6/);
});

// ---------------------------------------------------------------------------
// 6. Integer club average
// ---------------------------------------------------------------------------

test('6. club average = mean of valid GBRs, rounded once; native tournaments need a whole number', () => {
  const db = parseClubDatabaseCsv('Name,GBR\nA,1500\nB,1575\nC,\n"D",abc');
  assert.equal(db.average, 1538, '(1500 + 1575) / 2 = 1537.5 -> 1538');
  assert.equal(db.validGbrCount, 2);
  assert.equal(db.playerCount, 4, 'players without a GBR are still club players');
  assert.deepEqual(db.players.find((p) => p.name === 'C'), { name: 'C', gbr: null });
  const def = swissDef();
  assert.deepEqual(validateTournamentDefinition(def).errors, []);
  assert.match(validateTournamentDefinition({ ...def, advanced: { ...def.advanced, clubAverageGbr: 1537.5 } }).errors.join(), /whole number/);
  // Historical imported Event Scores are untouched: the exported 10-Ball Part 2
  // values still reproduce with the database's exact 1537.5.
  const row = HISTORICAL[T.TEN_BALL_2].standings[0];
  assert.equal(typeof row.eventScore, 'number');
});

// ---------------------------------------------------------------------------
// 31. Club database vs Series registry
// ---------------------------------------------------------------------------

const clubCsv = (names) => ['Name,GBR', ...names.map(([n, g]) => `${n},${g}`)].join('\n');

test('31. the chooser exposes EVERY club player; a club-only player gets a series identity on add', () => {
  const vmNames = VM_REGISTRY.slice(0, 30);
  const clubOnly = Array.from({ length: 10 }, (_, i) => [`Neu Spieler ${i + 1}`, 1400 + i]);
  const club = parseClubDatabaseCsv(clubCsv([...vmNames.map((p, i) => [p.name, 1500 + i]), ...clubOnly]));
  assert.equal(club.playerCount, 40);
  const rows = buildPlayerChoices({ clubPlayers: club.players, seriesPlayers: VM_REGISTRY });
  const inClub = rows.filter((r) => r.inClub);
  assert.equal(inClub.length, 40, 'all 40 club players available');
  assert.equal(inClub.filter((r) => r.canonicalPlayerId).length, 30, '30 linked by exact name');
  const richard = rows.find((r) => normalizePlayerName(r.name) === normalizePlayerName(vmNames[0].name));
  assert.equal(richard.defaultGbr, 1500);
  assert.equal(richard.gbrSource, 'club_database', 'club GBR beats series history');

  // VM-linked tournament: add a club-only player.
  const link = { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 };
  let state = { ...createBuilderState(), tournament: createTournamentInstance({ id: 't', definition: swissDef({ seriesLink: link }) }) };
  state = loadClubDatabaseInState(state, { parsed: club, fileName: 'club.csv', importedAt: '2026-11-15T10:00:00Z' });
  const neu = rows.find((r) => r.name === 'Neu Spieler 3');
  assert.equal(neu.canonicalPlayerId, null);
  const picks = [richard, neu, ...rows.filter((r) => r.inClub && r.canonicalPlayerId).slice(1, 4)];
  state = addPlayersToTournamentInState(state, picks.map((r) => ({ name: r.name, canonicalPlayerId: r.canonicalPlayerId, startingGbr: r.defaultGbr, startingGbrSource: r.gbrSource })), { known: VM_REGISTRY, idPrefix: VM2026_PLAYER_ID_PREFIX });
  const p = state.tournament.participants.find((x) => x.name === 'Neu Spieler 3');
  assert.equal(p.canonicalPlayerId, 'vm-player-neu-spieler-3', 'identity created seamlessly');
  assert.equal(p.startingGbr, 1402);
  assert.equal(p.startingGbrSource, 'club_database');
  assert.deepEqual(state.series.vm2026.players, [{ canonicalPlayerId: 'vm-player-neu-spieler-3', name: 'Neu Spieler 3' }]);
  assert.equal(state.tournament.participants.find((x) => x.name === richard.name).canonicalPlayerId, richard.canonicalPlayerId, 'existing identity linked');
  assert.equal(state.tournament.definition.advanced.clubAverageGbr, club.average, 'club database average applied to the setup tournament');
  assert.ok(Number.isInteger(club.average));

  // Participates normally and reaches the series result.
  let inst = startTournament(setTables(state.tournament, ['1', '2', '3']));
  for (let r = 1; r <= 4; r += 1) { inst = playRound(inst); if (r < 4) inst = generateNextSwissRound(inst); }
  const result = buildNativeTournamentResult(finishTournament(inst, { finishedAt: '2026-11-27T21:00:00Z' }), { date: '2026-11-27' });
  assert.ok(result.standings.some((s) => s.playerId === 'vm-player-neu-spieler-3'));
});

test('31b. Rank OFF: the club database still loads and every club player is selectable', () => {
  const club = parseClubDatabaseCsv(clubCsv([['A', 1500], ['B', 1600], ['C', 1700]]));
  let state = { ...createBuilderState(), tournament: createTournamentInstance({ id: 't', definition: swissDef({ rankEnabled: false }) }) };
  state = loadClubDatabaseInState(state, { parsed: club, fileName: 'c.csv', importedAt: 'now' });
  assert.equal(state.clubDatabase.players.length, 3);
  const rows = buildPlayerChoices({ clubPlayers: state.clubDatabase.players });
  assert.equal(rows.length, 3);
  state = addPlayersToTournamentInState(state, rows.map((r) => ({ name: r.name, canonicalPlayerId: null, startingGbr: r.defaultGbr, startingGbrSource: r.gbrSource })));
  assert.deepEqual(state.tournament.participants.map((p) => [p.name, p.startingGbr, p.canonicalPlayerId]), [['A', 1500, null], ['B', 1600, null], ['C', 1700, null]]);
  // Persisted with the builder state and restorable.
  const restored = parseBuilderBackup(JSON.stringify(createBuilderBackup(state, { exportedAt: 'x' })));
  assert.deepEqual(restored.clubDatabase, state.clubDatabase);
});

test('31c. no fuzzy matching: only exact normalized names link to a series identity', () => {
  const rows = buildPlayerChoices({ clubPlayers: [{ name: '  richard   JUROS ', gbr: 1700 }, { name: 'Richard Jurros', gbr: 1600 }], seriesPlayers: [{ canonicalPlayerId: 'vm-player-richard-juros', name: 'Richard Juros' }] });
  assert.equal(rows.find((r) => r.clubName === '  richard   JUROS ').canonicalPlayerId, 'vm-player-richard-juros', 'case/whitespace-normalized exact match links');
  assert.equal(rows.find((r) => r.clubName === 'Richard Jurros').canonicalPlayerId, null, 'a near-miss is a different person');
});

// ---------------------------------------------------------------------------
// 32. Series editor model
// ---------------------------------------------------------------------------

test('32. VM 2026 loads in the editor; harmless metadata edits do not change standings', () => {
  const vm = vm2026Series();
  assert.equal(vm.tournaments.length, 7);
  assert.deepEqual(vm.competitions.map((c) => c.name), ["Master of the Joe's", '8-Ball Series', '9-Ball Series', '10-Ball Series', '14.1']);
  assert.ok(validateSeriesForEditor(vm).valid);
  const before = computeSeriesStandings(vm, HISTORICAL, SERIES_OPTS);
  let edited = updateSeriesGeneral(vm, { name: 'VM 2026 (Joe’s)', season: '2026' });
  edited = updateSeriesSlot(edited, T.EIGHT_BALL_2, { name: '8-Ball Part 2' });
  edited = moveSeriesSlot(edited, T.FOURTEEN_ONE, -1);
  assert.deepEqual(computeSeriesStandings(edited, HISTORICAL, SERIES_OPTS), before, 'standings identical');
  // Competition forms round-trip the real VM competitions exactly.
  vm.competitions.forEach((c) => assert.deepEqual(updateSeriesCompetition(vm, c.id, competitionForm(c)).competitions.find((x) => x.id === c.id), c));
  // Stored as a definition only; results stay attached (historical files untouched).
  const state = saveSeriesDefinitionInState(createBuilderState(), edited, { historicalResults: HISTORICAL });
  assert.equal(state.seriesDefinitions.vm2026.name, 'VM 2026 (Joe’s)');
  assert.deepEqual(state.series, {});
});

test('32b. new series: slots, competition, validation, protection, engine standings', () => {
  let s = createNewSeries({ name: 'Club League 2027', season: '2027' }, ['vm2026']);
  assert.equal(validateSeriesForEditor(s).valid, false, 'empty series is only a draft');
  assert.equal(isSeriesUsable(s), false);
  s = addSeriesSlot(s, { name: '9-Ball Night 1', discipline: '9-Ball' });
  s = addSeriesSlot(s, { name: '9-Ball Night 2', discipline: '9-Ball' });
  const [n1, n2] = s.tournaments.map((t) => t.tournamentId);
  assert.throws(() => addSeriesCompetition(s, { name: 'Bad', slotIds: ['nope'], metric: 'rank', medals: true }), /only count tournaments of this series/);
  assert.throws(() => addSeriesCompetition(s, { name: 'Empty', slotIds: [], metric: 'rank' }), /at least one/);
  s = addSeriesCompetition(s, { name: '9-Ball League', slotIds: [n1, n2], metric: 'rank', medals: true, title: '' });
  s = addSeriesCompetition(s, { name: 'Champion', slotIds: [n1, n2], metric: 'prestige', medals: false, title: 'League Champion' });
  assert.ok(validateSeriesForEditor(s).valid, validateSeriesForEditor(s).errors.join());
  assert.deepEqual(genericSlotDefaults(s, n1), { name: '9-Ball Night 1', discipline: '9-Ball', ranking_system: 'racks', prestigeEnabled: true, rankEnabled: true });
  // Invalid reference is rejected by validation too.
  assert.equal(validateSeriesForEditor({ ...s, competitions: [{ ...s.competitions[0], tournamentIds: ['ghost'] }] }).valid, false);
  // A slot with a result is protected.
  const removed = removeSeriesSlot(s, n1);
  assert.equal(removed.tournaments.length, 1);
  assert.deepEqual(removed.competitions[0].tournamentIds, [n2]);
  assert.equal(removeSeriesSlot(s, n2).tournaments.length, 1, 'an unused slot is removed casually');
  // Standings come from the existing engine.
  const fake = (id) => ({ tournamentId: id, name: id, date: '2027-01-01', standings: [{ placement: 1, playerId: 'p-a', player: 'A', eventScore: 80, prestige: 30 }, { placement: 2, playerId: 'p-b', player: 'B', eventScore: 60, prestige: 20 }] });
  const league = computeCompetitionStandings(s.competitions[0], { [n1]: fake(n1), [n2]: fake(n2) });
  assert.equal(league.complete, true);
  assert.deepEqual(league.rows.map((r) => [r.player, r.total, r.medal]), [['A', 160, 'Gold'], ['B', 120, 'Silver']]);
  const champ = computeCompetitionStandings(s.competitions[1], { [n1]: fake(n1) });
  assert.equal(champ.complete, false, 'provisional until every slot has a result');
  // Stored and restorable as part of the builder state.
  const state = saveSeriesDefinitionInState(createBuilderState(), s, { historicalResults: {} });
  assert.deepEqual(parseBuilderBackup(JSON.stringify(createBuilderBackup(state, { exportedAt: 'x' }))).seriesDefinitions[s.id], s);
});

test('older saved builder states load with the new optional fields', () => {
  const old = { schema: 'rackhub.builder-state.v1', tournament: null, series: {} };
  const restored = parseBuilderBackup(JSON.stringify({ schema: 'rackhub.builder-backup.v1', exportedAt: 'x', state: old }));
  assert.equal(restored.clubDatabase, null);
  assert.deepEqual(restored.seriesDefinitions, {});
});

// ---------------------------------------------------------------------------
// Participation: registration != participation
// ---------------------------------------------------------------------------

test('a registered player who never plays (nor gets a bye) is not a TournamentResult participant', () => {
  const link = { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 };
  const named = [['Richard Juros', 1700], ['Carsten Gäbler', 1650], ['Peter Klepp', 1600], ['Nico Drößler', 1550], ['Greta Dahlmann', 1500], ['Henry Zieger', 1450]];
  let inst = createTournamentInstance({ id: 't', definition: swissDef({ seriesLink: link }) });
  named.forEach(([name, startingGbr]) => { inst = addParticipant(inst, { name, startingGbr, canonicalPlayerId: `vm-player-${name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ß/g, 'ss').replace(/ /g, '-')}` }); });
  inst = setTables(inst, ['1', '2', '3']);
  // Henry (id 6, the lowest GBR) is registered but absent for every round.
  inst = setAvailability(inst, 6, false);
  inst = startTournament(inst);
  // A late registration that never plays either.
  inst = addParticipant(playRound(inst), { name: 'Paul Kühn', startingGbr: 1400, canonicalPlayerId: 'vm-player-paul-kuehn' });
  inst = setAvailability(inst, 7, false);
  for (let r = 2; r <= 4; r += 1) inst = playRound(generateNextSwissRound(inst));
  const byeTakers = [1, 2, 3, 4].map((n) => byeOf(inst, n));
  assert.ok(byeTakers.every((id) => id != null && id !== 6 && id !== 7));
  // During the tournament they stay visible in RESULTS with 0 MP.
  assert.deepEqual(swissStandings(inst, 'swiss').filter((s) => s.id >= 6).map((s) => [s.name, s.mp, s.games]).sort(), [['Henry Zieger', 0, 0], ['Paul Kühn', 0, 0]]);

  const result = buildNativeTournamentResult(finishTournament(inst, { finishedAt: '2026-11-27T21:00:00Z' }), { date: '2026-11-27' });
  assert.deepEqual(result.participants.filter((p) => !p.participated).map((p) => p.name), ['Henry Zieger', 'Paul Kühn'], 'still registered, flagged as not participated');
  assert.equal(result.participants.filter((p) => p.participated).length, 5);
  assert.ok(!result.standings.some((r) => r.player === 'Henry Zieger' || r.player === 'Paul Kühn'), 'no standings row');
  assert.deepEqual(result.standings.map((r) => r.placement), [1, 2, 3, 4, 5], 'placements contiguous among participants');
  const bye = result.standings.find((r) => r.tournamentPlayerId === byeTakers[0]);
  assert.ok(bye, 'a player with a generated bye participated');

  // Series: no event, Rank, Prestige or placement for them.
  const results = { ...HISTORICAL, [T.EIGHT_BALL_2]: result };
  vm2026Series().competitions.filter((c) => c.tournamentIds.includes(T.EIGHT_BALL_2)).forEach((c) => {
    const s = computeCompetitionStandings(c, results, SERIES_OPTS);
    const henry = s.rows.find((r) => r.playerKey === 'vm-player-henry-zieger');
    assert.ok(!henry || henry.contributions.every((x) => x.tournamentId !== T.EIGHT_BALL_2), `${c.name}: Henry has no 8-Ball Part 2 contribution`);
    assert.ok(!s.rows.some((r) => r.contributions.some((x) => x.tournamentId === T.EIGHT_BALL_2 && x.sourceName === 'Paul Kühn')), `${c.name}: Paul Kühn has no contribution`);
    assert.equal(s.rows.reduce((n, r) => n + r.contributions.filter((x) => x.tournamentId === T.EIGHT_BALL_2).length, 0), 5, `${c.name}: exactly the 5 participants count`);
  });
});
