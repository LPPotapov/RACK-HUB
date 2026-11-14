// VM2026 regression: 5 real TournamentResults -> generic SeriesDefinition
// -> simple sum aggregation -> must reproduce the authoritative summary
// sheet legacy/VM_2026/JOES_VM_2026.csv (the regression ORACLE — read
// here only, never by src/).
//
// Ordering: total, then canonical player id (a stable list order, not a
// sporting tie-break). No historical ordering is injected — the engine's
// own order must reproduce the sheet.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateTournamentResult } from '../src/domain/tournamentResult.js';
import { validateSeriesDefinition } from '../src/domain/seriesModel.js';
import { validatePlayerAliases } from '../src/domain/playerIdentity.js';
import {
  computeCompetitionStandings,
  createAliasDisplayNameResolver,
  createAliasPlayerKeyResolver,
  isCompetitionComplete
} from '../src/application/seriesStandings.js';
import { parseBbsFinalResultsExport, tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import {
  VM2026_10BALL_RANK_COMPETITION_ID,
  VM2026_14_1_COMPETITION_ID,
  VM2026_8BALL_RANK_COMPETITION_ID,
  VM2026_9BALL_RANK_COMPETITION_ID,
  VM2026_PRESTIGE_COMPETITION_ID,
  VM2026_TOURNAMENT_IDS as T,
  vm2026Series
} from '../src/series/vm2026.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';
import { parseVm2026SummarySheet } from './helpers/vm2026SummarySheet.js';

const legacy = (file) => readFileSync(new URL(`../legacy/VM_2026/${file}`, import.meta.url), 'utf8');

// The 5 completed events: [tournamentId, discipline, export file, summary-sheet label]
const EVENTS = [
  [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv', '8-Ball P1'],
  [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv', '9-Ball P1'],
  [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv', '10-Ball P1'],
  [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv', '14.1'],
  [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv', '10-Ball P2']
];

const summary = parseVm2026SummarySheet(legacy('JOES_VM_2026.csv'));
const results = Object.fromEntries(EVENTS.map(([tournamentId, discipline, file]) =>
  [tournamentId, tournamentResultFromBbsExport({ tournamentId, discipline, text: legacy(file) })]));
const series = vm2026Series();
const aliases = vm2026PlayerAliases();
const resolvePlayerKey = createAliasPlayerKeyResolver(aliases);
const displayNameFor = createAliasDisplayNameResolver(aliases);
const keyByName = new Map(aliases.map((a) => [a.sourceName, a.canonicalPlayerId]));
const competition = (id) => series.competitions.find((c) => c.id === id);

const standingsFor = (id) => computeCompetitionStandings(competition(id), results, { resolvePlayerKey, displayNameFor });

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

test('summary sheet: all structural sections are identified', () => {
  assert.equal(summary.banner, 'VEREINSMEISTERSCHAFT 2026');
  assert.deepEqual(Object.keys(summary.standings), ["MASTER OF THE JOE'S", '14.1', '8-Ball Series', '9-Ball Series', '10-Ball Series']);
  assert.deepEqual(
    Object.values(summary.standings).map((t) => t.rows.length),
    [30, 10, 18, 22, 21]
  );
  assert.equal(summary.allPlayers.length, 30);
  assert.deepEqual(summary.importChecks.map((c) => [c.Sheet, c.Status]), [
    ['8-Ball P1', 'OK'], ['9-Ball P1', 'OK'], ['10-Ball P1', 'OK'], ['14.1', 'OK'], ['10-Ball P2', 'OK'],
    ['8-Ball P2', 'Not loaded'], ['9-Ball P2', 'Not loaded']
  ]);
  assert.deepEqual(summary.sourceEvents.map((e) => [e.sheet, e.prestigeEnabled, e.results.length]), [
    ['8-Ball P1', true, 18], ['9-Ball P1', true, 22], ['10-Ball P1', true, 19], ['14.1', true, 10],
    ['10-Ball P2', true, 16], ['8-Ball P2', true, 0], ['9-Ball P2', true, 0], ['Canaletto', false, 0]
  ]);
});

test('the 5 real exports normalize to valid TournamentResults with the declared player counts and score schema', () => {
  const expected = { [T.EIGHT_BALL_1]: [18, 'second-rank-column'], [T.NINE_BALL_1]: [22, 'second-rank-column'], [T.TEN_BALL_1]: [19, 'second-rank-column'], [T.FOURTEEN_ONE]: [10, 'none'], [T.TEN_BALL_2]: [16, 'event-score'] };
  EVENTS.forEach(([id, , , label]) => {
    const r = results[id];
    assert.deepEqual(validateTournamentResult(r).errors, [], id);
    assert.equal(r.standings.length, expected[id][0], id);
    assert.equal(r.source.scoreSchema, expected[id][1], id);
    const check = summary.importChecks.find((c) => c.Sheet === label);
    assert.equal(Number(check.Extracted), r.standings.length, `${label} import-check count`);
  });
  // Matches are carried only where the export actually has them; none are invented.
  assert.ok(Array.isArray(results[T.FOURTEEN_ONE].matches));
  assert.ok(Array.isArray(results[T.TEN_BALL_2].matches));
  [T.EIGHT_BALL_1, T.NINE_BALL_1, T.TEN_BALL_1].forEach((id) => assert.equal('matches' in results[id], false));
});

test('old second "Rank" and new "Event Score" normalize to the same eventScore field', () => {
  const p = parseBbsFinalResultsExport(legacy('8_Ball_VM_part_1_Final_Results.csv'));
  assert.equal(p.standings[0].placement, 1);
  assert.equal(p.standings[0].eventScore, 82);
  assert.equal(p.standings[0].sourceColumns['Rank#2'], '82');
  assert.equal(results[T.TEN_BALL_2].standings[0].eventScore, 82);
  assert.equal(results[T.FOURTEEN_ONE].standings[0].eventScore, undefined, '14.1 has Event Score disabled');
});

test('every exported placement/Prestige/Event Score/final GBR equals the summary sheet source block exactly', () => {
  EVENTS.forEach(([id, , , label]) => {
    const sheet = summary.sourceEvents.find((e) => e.sheet === label).results;
    const exported = results[id].standings;
    assert.equal(sheet.length, exported.length, label);
    exported.forEach((row, i) => {
      const s = sheet[i];
      assert.equal(s.player, row.player.trim(), `${label} row ${i}`);
      assert.equal(s.place, row.placement, `${label} ${s.player} place`);
      assert.equal(s.prestige, row.prestige, `${label} ${s.player} prestige`);
      assert.equal(s.eventScore, row.eventScore ?? null, `${label} ${s.player} eventScore`);
      assert.equal(s.gbr, row.finalGbr, `${label} ${s.player} GBR`);
    });
  });
});

test('player identity: raw names preserved, "Peter Klepp " trims to the canonical player, every player maps', () => {
  assert.deepEqual(validatePlayerAliases(aliases).errors, []);
  const klepp = results[T.EIGHT_BALL_1].standings.find((r) => r.player.startsWith('Peter Klepp'));
  assert.equal(klepp.player, 'Peter Klepp ', 'raw source name is preserved');
  assert.equal(resolvePlayerKey(T.EIGHT_BALL_1, { player: klepp.player }), 'vm-player-peter-klepp');
  EVENTS.forEach(([id]) => results[id].standings.forEach((row) => {
    assert.ok(resolvePlayerKey(id, { player: row.player }), `${id}: "${row.player}" has no canonical mapping`);
  }));
  assert.equal(new Set(aliases.map((a) => a.canonicalPlayerId)).size, 30);
  assert.equal(resolvePlayerKey(T.EIGHT_BALL_1, { player: 'Peter Klep' }), null, 'no fuzzy matching');
});

test('series definition is valid and expresses the confirmed sum rules as configuration', () => {
  assert.deepEqual(validateSeriesDefinition(series).errors, []);
  const metric = (id) => [competition(id).scoringConfig.method, competition(id).scoringConfig.params.metric];
  assert.deepEqual(metric(VM2026_PRESTIGE_COMPETITION_ID), ['sum', 'prestige']);
  [VM2026_8BALL_RANK_COMPETITION_ID, VM2026_9BALL_RANK_COMPETITION_ID, VM2026_10BALL_RANK_COMPETITION_ID]
    .forEach((id) => assert.deepEqual(metric(id), ['sum', 'eventScore']));
  assert.deepEqual(competition(VM2026_14_1_COMPETITION_ID).tournamentIds, [T.FOURTEEN_ONE]);
  assert.equal(competition(VM2026_14_1_COMPETITION_ID).rankingConfig.order, 'asc');
});

// ---------------------------------------------------------------------------
// Full-table regression against the oracle
// ---------------------------------------------------------------------------

const project = (rows, scoreColumn, withEvents, withMedal) => rows.map((r) => ({
  Pos: r.position,
  Player: r.player,
  [scoreColumn]: r.total,
  ...(withEvents ? { Events: r.events } : {}),
  ...(withMedal ? { Medal: r.medal || '' } : {})
}));

test("Master of the Joe's: all 30 rows match the summary sheet exactly (provisional, no title yet)", () => {
  const s = standingsFor(VM2026_PRESTIGE_COMPETITION_ID);
  assert.deepEqual(project(s.rows, 'Prestige', true, false), summary.standings["MASTER OF THE JOE'S"].rows);
  assert.equal(s.complete, false);
  assert.equal(s.provisional, true);
  assert.equal(s.titleHolder, null);
  assert.deepEqual(s.missingTournamentIds, [T.EIGHT_BALL_2, T.NINE_BALL_2]);
  assert.deepEqual(s.unresolvedContributions, []);
  assert.deepEqual(s.unmappedPlayers, []);
});

test("Master of the Joe's: explicit Top 5", () => {
  const s = standingsFor(VM2026_PRESTIGE_COMPETITION_ID);
  assert.deepEqual(s.rows.slice(0, 5).map((r) => [r.position, r.player, r.total, r.events]), [
    [1, 'Richard Juros', 397, 5],
    [2, 'Carsten Gäbler', 376, 5],
    [3, 'Paul Weißbach', 334, 4],
    [4, 'Paul Samuel Heim', 321, 5],
    [5, 'Henry Zieger', 303, 5]
  ]);
});

test('8-Ball Series: all 18 rows match (provisional, no medals)', () => {
  const s = standingsFor(VM2026_8BALL_RANK_COMPETITION_ID);
  assert.deepEqual(project(s.rows, 'Score', true, true), summary.standings['8-Ball Series'].rows);
  assert.equal(s.complete, false);
  assert.ok(s.rows.every((r) => r.medal === null));
});

test('9-Ball Series: all 22 rows match (provisional, no medals)', () => {
  const s = standingsFor(VM2026_9BALL_RANK_COMPETITION_ID);
  assert.deepEqual(project(s.rows, 'Score', true, true), summary.standings['9-Ball Series'].rows);
  assert.equal(s.complete, false);
  assert.ok(s.rows.every((r) => r.medal === null));
});

test('10-Ball Series: all 21 rows match (complete, Gold/Silver/Bronze awarded)', () => {
  const s = standingsFor(VM2026_10BALL_RANK_COMPETITION_ID);
  assert.deepEqual(project(s.rows, 'Score', true, true), summary.standings['10-Ball Series'].rows);
  assert.equal(s.complete, true);
  assert.deepEqual(s.rows.slice(0, 5).map((r) => [r.position, r.player, r.total, r.events, r.medal]), [
    [1, 'Paul Weißbach', 161, 2, 'Gold'],
    [2, 'Renato Tupas', 146, 2, 'Silver'],
    [3, 'Paul Samuel Heim', 126, 2, 'Bronze'],
    [4, 'Carsten Gäbler', 122, 2, null],
    [5, 'Richard Juros', 121, 2, null]
  ]);
});

test('14.1: all 10 rows match by tournament placement, podium awarded immediately', () => {
  const s = standingsFor(VM2026_14_1_COMPETITION_ID);
  assert.deepEqual(
    s.rows.map((r) => ({ Pos: r.position, Player: r.player, Place: r.total, Medal: r.medal || '' })),
    summary.standings['14.1'].rows
  );
  assert.equal(s.complete, true);
  assert.deepEqual(s.rows.slice(0, 3).map((r) => [r.player, r.medal]), [['Paul Weißbach', 'Gold'], ['Janoš Nuck', 'Silver'], ['Richard Juros', 'Bronze']]);
});

test('all-players cross-tab in the summary sheet agrees with every computed competition', () => {
  const byKey = (id) => new Map(standingsFor(id).rows.map((r) => [r.playerKey, r]));
  const motj = byKey(VM2026_PRESTIGE_COMPETITION_ID);
  const b8 = byKey(VM2026_8BALL_RANK_COMPETITION_ID);
  const b9 = byKey(VM2026_9BALL_RANK_COMPETITION_ID);
  const b10 = byKey(VM2026_10BALL_RANK_COMPETITION_ID);
  const p141 = byKey(VM2026_14_1_COMPETITION_ID);
  summary.allPlayers.forEach((row) => {
    const k = keyByName.get(row.Player);
    assert.ok(k, row.Player);
    const ev = (m) => [m.get(k)?.events ?? 0, m.get(k)?.total ?? 0];
    assert.deepEqual(
      [row['MOTJ Events'], row['MOTJ Prestige'], row['14.1 Place'], row['8B Events'], row['8B Score'], row['9B Events'], row['9B Score'], row['10B Events'], row['10B Score']],
      [...ev(motj), p141.get(k)?.total ?? null, ...ev(b8), ...ev(b9), ...ev(b10)],
      row.Player
    );
  });
});

// ---------------------------------------------------------------------------
// Equal totals
// ---------------------------------------------------------------------------

test('equal totals are ordered by canonical player id, and that alone reproduces every tied group in the sheet', () => {
  const tiedGroups = (id) => {
    const rows = standingsFor(id).rows;
    const counts = new Map();
    rows.forEach((r) => counts.set(r.total, (counts.get(r.total) || 0) + 1));
    return [...counts].filter(([, n]) => n > 1).map(([total]) => [total, rows.filter((r) => r.total === total).map((r) => r.playerKey)]);
  };
  assert.deepEqual(tiedGroups(VM2026_PRESTIGE_COMPETITION_ID), []);
  assert.deepEqual(tiedGroups(VM2026_8BALL_RANK_COMPETITION_ID), [[43, ['vm-player-anton-schoenberger', 'vm-player-feras-abou-al-fadel']]]);
  assert.deepEqual(tiedGroups(VM2026_9BALL_RANK_COMPETITION_ID), [
    [75, ['vm-player-carsten-gaebler', 'vm-player-feras-abou-al-fadel', 'vm-player-paul-weissbach']],
    [61, ['vm-player-henry-heim', 'vm-player-leonid-potapov']],
    [53, ['vm-player-anton-schoenberger', 'vm-player-paul-kuehn']],
    [49, ['vm-player-minh-hanh-doan', 'vm-player-viktoria-dahlmann']],
    [41, ['vm-player-quang-anh-tran', 'vm-player-thomas-dahlmann']]
  ]);
  assert.deepEqual(tiedGroups(VM2026_10BALL_RANK_COMPETITION_ID), [[62, ['vm-player-anton-schoenberger', 'vm-player-conny-martin-schwabe']]]);
});

test('the id fallback is used, not placement: Anton (8-Ball place 13) stays ahead of Feras (place 12) on equal 43', () => {
  const rows = standingsFor(VM2026_8BALL_RANK_COMPETITION_ID).rows;
  const anton = rows.find((r) => r.player === 'Anton Schönberger');
  const feras = rows.find((r) => r.player === 'Feras Abou Al Fadel');
  assert.equal(anton.total, feras.total);
  assert.ok(anton.position < feras.position);
});

test('ordering is independent of input order (deterministic)', () => {
  const reversed = Object.fromEntries(Object.entries(results).map(([id, r]) => [id, { ...r, standings: [...r.standings].reverse() }]));
  series.competitions.forEach((c) => {
    const a = computeCompetitionStandings(c, results, { resolvePlayerKey, displayNameFor }).rows.map((r) => r.playerKey);
    const b = computeCompetitionStandings(c, reversed, { resolvePlayerKey, displayNameFor }).rows.map((r) => r.playerKey);
    assert.deepEqual(b, a, c.id);
  });
});

test('medals follow list positions once complete, including within equal totals', () => {
  const comp = { ...competition(VM2026_9BALL_RANK_COMPETITION_ID), tournamentIds: [T.NINE_BALL_1] }; // pretend complete
  const s = computeCompetitionStandings(comp, results, { resolvePlayerKey, displayNameFor });
  assert.equal(s.complete, true);
  assert.deepEqual(s.rows.slice(0, 4).map((r) => [r.player, r.total, r.medal]), [
    ['Richard Juros', 94, 'Gold'],
    ['Carsten Gäbler', 75, 'Silver'],
    ['Feras Abou Al Fadel', 75, 'Bronze'],
    ['Paul Weißbach', 75, null]
  ]);
});

// ---------------------------------------------------------------------------
// Completion, title and exclusion behavior
// ---------------------------------------------------------------------------

test('competition completeness is derived from configured tournaments only', () => {
  assert.equal(isCompetitionComplete(competition(VM2026_PRESTIGE_COMPETITION_ID), results), false);
  assert.equal(isCompetitionComplete(competition(VM2026_8BALL_RANK_COMPETITION_ID), results), false);
  assert.equal(isCompetitionComplete(competition(VM2026_9BALL_RANK_COMPETITION_ID), results), false);
  assert.equal(isCompetitionComplete(competition(VM2026_10BALL_RANK_COMPETITION_ID), results), true);
  assert.equal(isCompetitionComplete(competition(VM2026_14_1_COMPETITION_ID), results), true);
});

test("the Master of the Joe's title comes from configuration and is awarded only once all configured events are complete", () => {
  const fiveEventsOnly = { ...competition(VM2026_PRESTIGE_COMPETITION_ID), tournamentIds: EVENTS.map(([id]) => id) };
  const s = computeCompetitionStandings(fiveEventsOnly, results, { resolvePlayerKey, displayNameFor });
  assert.equal(s.complete, true);
  assert.equal(s.rows[0].title, "Master of the Joe's");
  assert.equal(s.titleHolder, 'vm-player-richard-juros');
  assert.equal(standingsFor(VM2026_PRESTIGE_COMPETITION_ID).rows[0].title, null);
});

test('a GBR-only / Prestige-disabled event (e.g. Canaletto) contributes nothing to any VM competition', () => {
  const canaletto = { ...results[T.TEN_BALL_2], tournamentId: 'canaletto-2026', name: 'Canaletto' };
  const withCanaletto = { ...results, 'canaletto-2026': canaletto };
  series.competitions.forEach((c) => {
    const a = computeCompetitionStandings(c, results, { resolvePlayerKey, displayNameFor });
    const b = computeCompetitionStandings(c, withCanaletto, { resolvePlayerKey, displayNameFor });
    assert.deepEqual(b.rows, a.rows, c.id);
  });
  // And a Prestige-disabled export (no Prestige column) can never contribute Prestige.
  const noPrestige = { ...results[T.FOURTEEN_ONE], standings: results[T.FOURTEEN_ONE].standings.map(({ prestige, ...rest }) => rest) };
  const s = computeCompetitionStandings(competition(VM2026_PRESTIGE_COMPETITION_ID), { ...results, [T.FOURTEEN_ONE]: noPrestige }, { resolvePlayerKey, displayNameFor });
  assert.equal(s.rows.find((r) => r.player === 'Stefan Loreck'), undefined);
  assert.equal(s.unresolvedContributions.length, 10);
});

test('the series engine never depends on the summary sheet at runtime', () => {
  const srcFiles = ['application/seriesStandings.js', 'application/seriesScoring.js', 'series/bbsResultsExport.js', 'series/vm2026.js', 'series/vm2026PlayerAliases.js'];
  srcFiles.forEach((f) => {
    const text = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /from ['"].*(JOES_VM_2026|tests\/)/, f);
  });
});
