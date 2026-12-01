// RACK HUB PLATFORM — PHASE 4B: builder hardening for the VM 2026 8-Ball
// Part 2 pilot — slot defaults, club-average requirement, Series identity,
// real Series finalization (exactly once / explicit replace), locking,
// local persistence, JSON backup/restore and the builder auth gate.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  BUILDER_STORAGE_KEY,
  createBuilderBackup,
  createBuilderState,
  finalizeTournamentInState,
  LEGACY_PHASE4_STORAGE_KEY,
  loadBuilderState,
  parseBuilderBackup,
  saveBuilderState
} from '../src/application/builderState.js';
import { activeSeriesResults, createSeriesPlayer, finalizeSeriesSlot, latestKnownGbr, slugifyPlayerName } from '../src/application/nativeSeries.js';
import {
  addParticipant,
  buildNativeTournamentResult,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  finishTournament,
  generateNextSwissRound,
  reopenTournament,
  setAvailability,
  setSwissMatchDraft,
  setTables,
  startTournament,
  validateForStart
} from '../src/application/nativeTournament.js';
import { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../src/application/seriesStandings.js';
import { calculateEventScore, clubAverageFromDatabaseCsv } from '../src/domain/eventScore.js';
import { addKoStage, applySeriesSlotDefaults, createKoStageDefinition, createTournamentDefinition, definitionFromPreset, removeStage, seriesSlotWarnings, updateStage, validateTournamentDefinition } from '../src/domain/tournamentDefinition.js';
import { tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_8BALL_RANK_COMPETITION_ID, VM2026_PRESTIGE_COMPETITION_ID, VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { VM2026_PLAYER_ID_PREFIX, vm2026SlotDefaults } from '../src/series/vm2026BuilderDefaults.js';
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
const competition = (id) => vm2026Series().competitions.find((c) => c.id === id);
const KNOWN = [...new Map(ALIASES.map((a) => [a.canonicalPlayerId, { canonicalPlayerId: a.canonicalPlayerId, name: a.sourceName.trim() }])).values()];

const PILOT = [
  ['Richard Juros', 1776, 'vm-player-richard-juros'], ['Carsten Gäbler', 1687, 'vm-player-carsten-gaebler'],
  ['Paul Samuel Heim', 1769, 'vm-player-paul-samuel-heim'], ['Minh Hanh Doan', 1577, 'vm-player-minh-hanh-doan'],
  ['Peter Klepp', 1627, 'vm-player-peter-klepp'], ['Nico Drößler', 1596, 'vm-player-nico-droessler'],
  ['Leonid Potapov', 1662, 'vm-player-leonid-potapov'], ['Henry Zieger', 1501, 'vm-player-henry-zieger'],
  ['Greta Dahlmann', 1386, 'vm-player-greta-dahlmann'], ['Anton Schönberger', 1630, 'vm-player-anton-schoenberger']
];

const SLOT = { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 };

// The director's flow: preset -> choose VM 2026 / 8-Ball Part 2 -> club average.
const pilotDefinition = () => {
  const preset = definitionFromPreset('swiss-4r-6racks', { id: 'pilot-def' });
  const defaults = vm2026SlotDefaults(SLOT.seriesTournamentId);
  const def = applySeriesSlotDefaults({ ...preset, seriesLink: SLOT }, defaults);
  return { ...def, name: defaults.name, advanced: { ...def.advanced, clubAverageGbr: 1538, clubAverageSource: { type: 'manual' } } };
};

const pilotSetup = (players = PILOT) => {
  let inst = createTournamentInstance({ id: 'pilot', definition: pilotDefinition() });
  players.forEach(([name, startingGbr, canonicalPlayerId]) => { inst = addParticipant(inst, { name, startingGbr, canonicalPlayerId }); });
  return setTables(inst, ['1', '2', '3', '4', '5']);
};

const gbrOf = (inst, id) => inst.participants.find((p) => p.id === id).startingGbr;
const playRound = (inst) => {
  const stage = currentStage(inst);
  stage.rounds[stage.currentRound].matches.forEach((m, i) => {
    if (m.bye) return;
    const p1Better = gbrOf(inst, m.p1.id) >= gbrOf(inst, m.p2.id);
    const w = 4 + (i % 2);
    inst = confirmSwissResult(inst, stage.currentRound, m.id, p1Better ? { r1: w, r2: 6 - w } : { r1: 6 - w, r2: w });
  });
  return inst;
};
const playAll = (inst) => {
  for (let r = currentStage(inst).currentRound; r <= 4; r += 1) {
    inst = playRound(inst);
    if (r < 4) inst = generateNextSwissRound(inst);
  }
  return inst;
};
const finishedPilot = () => finishTournament(playAll(startTournament(pilotSetup())), { finishedAt: '2026-11-27T21:00:00.000Z' });
const stateWith = (tournament) => ({ ...createBuilderState(), tournament });

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; }
  };
};

// ---------------------------------------------------------------------------
// Slot defaults
// ---------------------------------------------------------------------------

test('VM slot defaults: 8-Ball Part 2 -> 8-Ball, Rack Differential, Prestige + Rank on, name', () => {
  assert.deepEqual(vm2026SlotDefaults(T.EIGHT_BALL_2), { name: 'VM 2026 8-Ball Part 2', discipline: '8-Ball', ranking_system: 'racks', prestigeEnabled: true, rankEnabled: true });
  assert.equal(vm2026SlotDefaults(T.NINE_BALL_2).discipline, '9-Ball');
  assert.equal(vm2026SlotDefaults('nope'), null);

  const preset = definitionFromPreset('swiss-4r-6racks', { id: 'x' });
  assert.equal(preset.advanced.ranking_system, 'classic', 'engine default is Classic');
  const applied = applySeriesSlotDefaults({ ...preset, stages: [{ ...preset.stages[0], prestigeEnabled: false, rankEnabled: false }] }, vm2026SlotDefaults(T.EIGHT_BALL_2));
  assert.equal(applied.advanced.ranking_system, 'racks', 'Rack Differential applied without visiting Advanced Settings');
  assert.equal(applied.discipline, '8-Ball');
  assert.equal(applied.stages[0].prestigeEnabled, true);
  assert.equal(applied.stages[0].rankEnabled, true);
  assert.equal(applied.stages[0].rounds, 4, 'format stays the preset\'s');
  assert.deepEqual(seriesSlotWarnings(applied, vm2026SlotDefaults(T.EIGHT_BALL_2)), []);
});

test('changing a Series-critical setting produces a clear warning (not a silent change)', () => {
  const defaults = vm2026SlotDefaults(T.EIGHT_BALL_2);
  const def = pilotDefinition();
  const warn = (d) => seriesSlotWarnings(d, defaults).join(' | ');
  assert.match(warn({ ...def, advanced: { ...def.advanced, ranking_system: 'classic' } }), /ordered by Rack Differential, but this tournament uses Classic/);
  assert.match(warn(updateStage(def, 'swiss', { rankEnabled: false })), /Rank \(Event Score\) is switched off/);
  assert.match(warn(updateStage(def, 'swiss', { prestigeEnabled: false })), /Prestige is switched off/);
  assert.match(warn({ ...def, discipline: '9-Ball' }), /slot is 8-Ball/);
  assert.match(warn(removeStage(addKoStage(def), 'swiss')), /produces no Prestige or Rank/);
});

// ---------------------------------------------------------------------------
// Club average GBR / Event Score
// ---------------------------------------------------------------------------

test('Rank enabled without a club average GBR blocks Start (no silent factor 1)', () => {
  const def = pilotDefinition();
  const missing = { ...def, advanced: { ...def.advanced, clubAverageGbr: null, clubAverageSource: null } };
  assert.match(validateTournamentDefinition(missing).errors.join(' '), /Rank \(Event Score\) needs the club average GBR/);
  let inst = createTournamentInstance({ id: 'x', definition: missing });
  PILOT.forEach(([name, startingGbr, canonicalPlayerId]) => { inst = addParticipant(inst, { name, startingGbr, canonicalPlayerId }); });
  inst = setTables(inst, ['1']);
  assert.throws(() => startTournament(inst), /club average GBR/);
  const rankOff = updateStage(missing, 'swiss', { rankEnabled: false });
  assert.deepEqual(validateTournamentDefinition(rankOff).errors, [], 'with Rank off no club average is needed');
});

test('club average is derived exactly like the legacy club-database import', () => {
  const csv = 'Name,GBR\n"Ada",1600\nBen,1500\n\nCleo,abc\n,1700\n';
  // Ada 1600, Ben 1500, Cleo -> parseInt fails -> 1500 (legacy), empty name dropped.
  assert.deepEqual(clubAverageFromDatabaseCsv(csv), { average: (1600 + 1500 + 1500) / 3, playerCount: 3 });
  assert.deepEqual(clubAverageFromDatabaseCsv('Name\tGBR\nA\t1400\nB\t1600'), { average: 1500, playerCount: 2 });
  assert.throws(() => clubAverageFromDatabaseCsv('Name,GBR\n'), /no player rows/);
  // A database averaging 1537.5 gives the factor that reproduced the 10-Ball Part 2 export.
  const { average } = clubAverageFromDatabaseCsv('Name,GBR\nA,1500\nB,1575');
  const args = { mp: 3.5, racksWon: 23, racksLost: 9, avgPerf: 1957, totalRounds: 4, maxGames: 8, fieldStartGbrs: [1600, 1500] };
  assert.equal(calculateEventScore({ ...args, clubAverageGbr: average }), calculateEventScore({ ...args, clubAverageGbr: 1537.5 }));
});

// ---------------------------------------------------------------------------
// Series player identity
// ---------------------------------------------------------------------------

test('canonical ids follow the VM alias convention; new players never merge with existing ones', () => {
  KNOWN.forEach((k) => assert.equal(`${VM2026_PLAYER_ID_PREFIX}${slugifyPlayerName(k.name)}`, k.canonicalPlayerId, k.name));
  const { seriesState, player } = createSeriesPlayer(null, { name: '  Erika   Mustermann ', known: KNOWN, idPrefix: VM2026_PLAYER_ID_PREFIX });
  assert.deepEqual(player, { canonicalPlayerId: 'vm-player-erika-mustermann', name: 'Erika Mustermann' });
  assert.deepEqual(seriesState.players, [player]);
  assert.throws(() => createSeriesPlayer(seriesState, { name: 'erika mustermann', known: KNOWN, idPrefix: VM2026_PLAYER_ID_PREFIX }), /already exists in the series/);
  assert.throws(() => createSeriesPlayer(null, { name: 'Carsten Gäbler', known: KNOWN, idPrefix: VM2026_PLAYER_ID_PREFIX }), /Choose them from the player list/);
  // Different person, same slug (accent-only difference) -> distinct id, no merge.
  const second = createSeriesPlayer(seriesState, { name: 'Erika Mustermänn', known: KNOWN, idPrefix: VM2026_PLAYER_ID_PREFIX });
  assert.equal(second.player.canonicalPlayerId, 'vm-player-erika-mustermaenn');
  const clash = createSeriesPlayer({ results: {}, players: [{ canonicalPlayerId: 'vm-player-x-y', name: 'X Y' }] }, { name: 'X-Y', known: [], idPrefix: VM2026_PLAYER_ID_PREFIX });
  assert.equal(clash.player.canonicalPlayerId, 'vm-player-x-y-2');
});

test('series-linked tournament: start needs every player linked; the director never types an id', () => {
  let inst = pilotSetup();
  assert.deepEqual(validateForStart(inst).errors, []);
  inst = addParticipant(inst, { name: 'Walk In', startingGbr: 1500 });
  const errors = validateForStart(inst).errors.join(' ');
  assert.match(errors, /Not linked to a series player: Walk In/);
  assert.doesNotMatch(errors, /vm-player/, 'messages name players, not internal ids');
  // An unlinked tournament needs no ids at all.
  let plain = createTournamentInstance({ id: 'p', definition: { ...pilotDefinition(), seriesLink: null } });
  plain = setTables(addParticipant(addParticipant(plain, { name: 'A', startingGbr: 1500 }), { name: 'B', startingGbr: 1600 }), ['1']);
  assert.deepEqual(validateForStart(plain).errors, []);
});

test('last known GBR pre-fill comes from the latest series result of that player', () => {
  const gbr = latestKnownGbr(HISTORICAL, SERIES_OPTS.resolvePlayerKey);
  const heim = gbr.get('vm-player-paul-samuel-heim');
  assert.equal(heim.tournamentId, T.TEN_BALL_2, 'latest by date');
  assert.equal(heim.gbr, 1769);
});

// ---------------------------------------------------------------------------
// Finalization into the active Series
// ---------------------------------------------------------------------------

test('PILOT: finalize native 8-Ball Part 2 -> 6 VM events; 8-Ball complete with Gold/Silver/Bronze', () => {
  const state = finalizeTournamentInState(stateWith(finishedPilot()), { date: '2026-11-27', finalizedAt: '2026-11-27T22:00:00.000Z', historicalResults: HISTORICAL });
  const entry = state.series.vm2026.results[T.EIGHT_BALL_2];
  assert.equal(entry.revision, 1);
  assert.equal(entry.result.tournamentId, T.EIGHT_BALL_2);
  assert.equal(entry.result.source.type, 'native');
  assert.deepEqual(state.tournament.finalization, { finalizedAt: '2026-11-27T22:00:00.000Z', date: '2026-11-27', revision: 1 });

  const active = activeSeriesResults(HISTORICAL, state.series.vm2026);
  assert.equal(Object.keys(active).length, 6);
  const motj = computeCompetitionStandings(competition(VM2026_PRESTIGE_COMPETITION_ID), active, SERIES_OPTS);
  assert.deepEqual(motj.missingTournamentIds, [T.NINE_BALL_2], 'only 9-Ball Part 2 is still missing');
  assert.equal(motj.titleHolder, null);
  const eight = computeCompetitionStandings(competition(VM2026_8BALL_RANK_COMPETITION_ID), active, SERIES_OPTS);
  assert.equal(eight.complete, true);
  assert.deepEqual(eight.rows.slice(0, 3).map((r) => r.medal), ['Gold', 'Silver', 'Bronze']);
  assert.deepEqual(eight.unmappedPlayers, []);
});

test('a slot is inserted exactly once; duplicates and historical slots are rejected', () => {
  const finished = finishedPilot();
  const state = finalizeTournamentInState(stateWith(finished), { date: '2026-11-27', finalizedAt: 't1', historicalResults: HISTORICAL });
  const result = state.series.vm2026.results[T.EIGHT_BALL_2].result;
  assert.throws(() => finalizeSeriesSlot(state.series.vm2026, { historicalResults: HISTORICAL, result, finalizedAt: 't2' }), /already has a finalized result \(revision 1\)/);
  // Another tournament for the same slot cannot add a second copy either.
  assert.throws(() => finalizeTournamentInState({ ...state, tournament: finished }, { date: '2026-11-27', finalizedAt: 't2', historicalResults: HISTORICAL }), /already has a finalized result/);
  assert.throws(() => finalizeSeriesSlot(null, { historicalResults: HISTORICAL, result: { ...result, tournamentId: T.EIGHT_BALL_1 }, finalizedAt: 't' }), /imported historical result/);
  assert.throws(() => finalizeTournamentInState(stateWith(finished), { date: '27.11.2026', finalizedAt: 't', historicalResults: HISTORICAL }), /YYYY-MM-DD/);
  assert.throws(() => finalizeTournamentInState(stateWith(startTournament(pilotSetup())), { date: '2026-11-27', finalizedAt: 't' }), /Finish the tournament/);
});

test('finalization locks the tournament; correction needs reopen + reason + explicit Replace', () => {
  let state = finalizeTournamentInState(stateWith(finishedPilot()), { date: '2026-11-27', finalizedAt: 't1', historicalResults: HISTORICAL });
  const locked = state.tournament;
  const lastMatch = locked.stages.swiss.rounds[4].matches.find((m) => !m.bye);
  assert.throws(() => confirmSwissResult(locked, 4, lastMatch.id, { r1: 6, r2: 0 }), /only possible while the tournament is running/);
  assert.throws(() => setSwissMatchDraft(locked, 4, lastMatch.id, { r1: 1, r2: 5 }), /running/);
  assert.throws(() => finalizeTournamentInState(state, { date: '2026-11-27', finalizedAt: 't2', historicalResults: HISTORICAL }), /already finalized/);
  assert.throws(() => reopenTournament(locked, { reason: '  ' }), /reason/);

  const before = state.series.vm2026.results[T.EIGHT_BALL_2];
  let reopened = reopenTournament(locked, { reason: 'Table 3 score swapped', startedAt: 't3' });
  assert.equal(reopened.status, 'running');
  assert.equal(reopened.finalization, null);
  assert.equal(reopened.corrections[0].previousFinalization.revision, 1);
  state = { ...state, tournament: reopened };
  assert.equal(state.series.vm2026.results[T.EIGHT_BALL_2], before, 'series keeps the finalized result during the correction');

  reopened = confirmSwissResult(reopened, 4, lastMatch.id, { r1: lastMatch.r2, r2: lastMatch.r1 });
  state = { ...state, tournament: finishTournament(reopened, { finishedAt: 't4' }) };
  assert.throws(() => finalizeTournamentInState(state, { date: '2026-11-27', finalizedAt: 't5', historicalResults: HISTORICAL }), /explicit Replace/);
  assert.throws(() => finalizeTournamentInState(state, { date: '2026-11-27', finalizedAt: 't5', historicalResults: HISTORICAL, mode: 'replace' }), /needs a reason/);
  state = finalizeTournamentInState(state, { date: '2026-11-27', finalizedAt: 't5', historicalResults: HISTORICAL, mode: 'replace', reason: 'Table 3 score swapped' });
  const after = state.series.vm2026.results[T.EIGHT_BALL_2];
  assert.equal(after.revision, 2);
  assert.deepEqual(after.history.map((h) => h.reason), [null, 'Table 3 score swapped']);
  assert.equal(state.tournament.finalization.revision, 2);
  const corrected = after.result.matches.find((m) => m.matchId === lastMatch.id);
  assert.deepEqual([corrected.r1, corrected.r2], [lastMatch.r2, lastMatch.r1]);
});

// ---------------------------------------------------------------------------
// Persistence, backup / restore
// ---------------------------------------------------------------------------

test('local persistence round trip, legacy-key migration, never touches other keys', () => {
  const storage = memoryStorage({ 'canaletto.something': 'keep' });
  const state = { ...stateWith(playRound(startTournament(pilotSetup()))), series: { vm2026: { results: {}, players: [{ canonicalPlayerId: 'vm-player-x', name: 'X' }] } } };
  assert.equal(saveBuilderState(storage, state), true);
  assert.deepEqual(Object.keys(storage.data).sort(), [BUILDER_STORAGE_KEY, 'canaletto.something'].sort());
  const loaded = loadBuilderState(storage);
  assert.equal(loaded.error, null);
  assert.deepEqual(loaded.state, JSON.parse(JSON.stringify(state)));
  assert.deepEqual(loadBuilderState(memoryStorage()).state, createBuilderState(), 'empty storage -> fresh state');

  const phase4 = memoryStorage({ [LEGACY_PHASE4_STORAGE_KEY]: JSON.stringify(state.tournament) });
  const migrated = loadBuilderState(phase4);
  assert.equal(migrated.error, null);
  assert.equal(migrated.state.tournament.id, 'pilot');
});

test('corrupt persisted state falls back safely and keeps the raw text', () => {
  const cases = [
    '{not json',
    JSON.stringify({ schema: 'something-else', tournament: null, series: {} }),
    JSON.stringify({ ...createBuilderState(), tournament: { schema: 'rackhub.native-tournament.v1', id: 'x', status: 'running', definition: { stages: [], advanced: {} }, participants: 'nope', availability: {}, tables: [], stages: {} } }),
    JSON.stringify({ ...createBuilderState(), series: { vm2026: { results: [] } } })
  ];
  cases.forEach((raw) => {
    const out = loadBuilderState(memoryStorage({ [BUILDER_STORAGE_KEY]: raw }));
    assert.ok(out.error, raw.slice(0, 40));
    assert.equal(out.raw, raw);
    assert.deepEqual(out.state, createBuilderState());
  });
  const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
  assert.match(loadBuilderState(throwing).error, /could not be read/);
  assert.equal(saveBuilderState(throwing, createBuilderState()), false);
});

test('JSON backup/restore round trip; the restored tournament continues and produces an identical result', () => {
  let inst = startTournament(pilotSetup(), { random: () => 0.3 });
  inst = playRound(inst);
  inst = generateNextSwissRound(inst);
  inst = setSwissMatchDraft(inst, 2, currentStage(inst).rounds[2].matches.find((m) => !m.bye).id, { r1: 3, r2: 2 });
  const state = { ...stateWith(inst), series: { vm2026: { results: {}, players: [] } } };
  const text = JSON.stringify(createBuilderBackup(state, { exportedAt: '2026-11-27T19:00:00.000Z' }));
  const restored = parseBuilderBackup(text);
  assert.deepEqual(restored, JSON.parse(JSON.stringify(state)));

  const finishOriginal = finishTournament(playAll(state.tournament), { finishedAt: 'f' });
  const finishRestored = finishTournament(playAll(restored.tournament), { finishedAt: 'f' });
  assert.deepEqual(buildNativeTournamentResult(finishRestored, { date: '2026-11-27' }), buildNativeTournamentResult(finishOriginal, { date: '2026-11-27' }));

  assert.throws(() => parseBuilderBackup('nope'), /not a JSON backup/);
  assert.throws(() => parseBuilderBackup(JSON.stringify({ schema: 'x' })), /not a RACK HUB builder backup/);
  assert.throws(() => parseBuilderBackup(JSON.stringify({ schema: 'rackhub.builder-backup.v1', state: { schema: 'rackhub.builder-state.v1', tournament: { id: 1 }, series: {} } })), /damaged/);
});

// ---------------------------------------------------------------------------
// Late join + absence identity in a series-linked tournament
// ---------------------------------------------------------------------------

test('series-linked late join + absence: one identity each, history kept, finalized once', () => {
  let inst = startTournament(pilotSetup(PILOT.slice(0, 9)));
  inst = playRound(inst);
  assert.throws(() => addParticipant(inst, { name: 'Walk In', startingGbr: 1500 }), /no series player identity/);
  const { seriesState, player } = createSeriesPlayer(null, { name: 'Walk In', known: KNOWN, idPrefix: VM2026_PLAYER_ID_PREFIX });
  inst = addParticipant(inst, { name: player.name, startingGbr: 1520, canonicalPlayerId: player.canonicalPlayerId });
  const greta = inst.participants.find((p) => p.name === 'Greta Dahlmann').id;
  inst = setAvailability(inst, greta, false);
  inst = playRound(generateNextSwissRound(inst));
  assert.ok(!currentStage(inst).rounds[2].matches.some((m) => m.p1.id === greta || m.p2?.id === greta), 'absent player has no R2 match or bye');
  inst = setAvailability(inst, greta, true);
  inst = playAll(generateNextSwissRound(inst));
  const finished = finishTournament(inst, { finishedAt: 'f' });
  const state = finalizeTournamentInState({ ...stateWith(finished), series: { vm2026: seriesState } }, { date: '2026-11-27', finalizedAt: 't', historicalResults: HISTORICAL });
  const result = state.series.vm2026.results[T.EIGHT_BALL_2].result;
  const ids = result.standings.map((r) => r.playerId);
  assert.equal(ids.length, 10);
  assert.equal(new Set(ids).size, 10, 'no duplicate player');
  const gretaRow = result.standings.find((r) => r.playerId === 'vm-player-greta-dahlmann');
  const gretaRounds = result.matches.filter((m) => m.p1 === gretaRow.tournamentPlayerId || m.p2 === gretaRow.tournamentPlayerId).map((m) => m.round);
  assert.deepEqual(gretaRounds, [1, 3, 4], 'R1, R3, R4 kept (match or bye); no fabricated R2');
  assert.equal(gretaRow.startingGbr, 1386, 'GBR never reset');
  assert.equal(result.standings.find((r) => r.playerId === 'vm-player-walk-in').games, 3);
});

// ---------------------------------------------------------------------------
// Auth gate (static: the builder route only renders inside DirectorAuthGate)
// ---------------------------------------------------------------------------

test('?builder=1 is served through the existing DirectorAuthGate', () => {
  const app = read('../src/App.jsx');
  const entry = read('../src/builder/BuilderEntry.jsx');
  assert.match(app, /lazy\(\(\) => import\('\.\/builder\/BuilderEntry\.jsx'\)\)/);
  assert.doesNotMatch(app, /TournamentBuilderApp/, 'App never renders the builder without the gate');
  assert.match(entry, /import \{ DirectorAuthGate \} from '\.\.\/canaletto\/DirectorAuthGate\.jsx';/);
  // PHASE 5 (H1): the single-active-tab guard sits inside the gate.
  assert.match(entry, /<DirectorAuthGate brand=\{BUILDER_LOGIN_BRAND\}>[\s\S]*?<BuilderTabGuard ws=\{currentVmWorkspace\(\)\}>\s*<TournamentBuilderApp \/>\s*<\/BuilderTabGuard>\s*<\/DirectorAuthGate>/);
  // PHASE 4C: the builder login says "Tournament Builder"; Canaletto keeps its default.
  assert.match(entry, /BUILDER_LOGIN_BRAND = \{ title: 'RACK HUB', subtitle: 'Tournament Builder' \}/);
  const gate = read('../src/canaletto/DirectorAuthGate.jsx');
  assert.match(gate, /CANALETTO_LOGIN_BRAND = \{ title: 'RACK HUB', subtitle: 'Canaletto Cup' \}/);
  assert.match(gate, /brand = CANALETTO_LOGIN_BRAND/);
  assert.match(read('../src/canaletto/CanalettoDirectorEntry.jsx'), /<DirectorAuthGate>/, 'the Canaletto entry keeps the default branding');
  // Public-domain landing/archive and ?live= routes are resolved before the builder branch.
  assert.ok(app.indexOf("route.kind === 'live'") < app.indexOf("params.has('builder')"));
  assert.ok(app.indexOf("route.kind === 'landing'") < app.indexOf("params.has('builder')"));
});

test('pure KO definition stays valid without a club average (no Rank in KO)', () => {
  const ko = createTournamentDefinition({ id: 'k', name: 'KO', discipline: '10-Ball', stages: [createKoStageDefinition({ bracketSize: 8 })] });
  assert.deepEqual(validateTournamentDefinition(ko).errors, []);
});
