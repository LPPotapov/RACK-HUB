// RACK HUB PLATFORM — PHASE 4D: Series standings presentation — "Running"
// terminology, dynamic competition tabs, podium colors only for medals the
// Series engine actually awarded.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addSeriesCompetition, addSeriesSlot, createNewSeries } from '../src/application/seriesEditor.js';
import { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../src/application/seriesStandings.js';
import { competitionStatusLine, competitionTabs, MEDAL_COLORS, podiumStyleFor, selectCompetition, seriesStatusLabel } from '../src/builder/seriesPresentation.js';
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
const vmAll = () => vm2026Series().competitions.map((c) => ({ competition: c, standings: computeCompetitionStandings(c, HISTORICAL, OPTS) }));

test('Running replaces Provisional in the director Series UI; internal values unchanged', () => {
  assert.equal(seriesStatusLabel(false), 'Running');
  assert.equal(seriesStatusLabel(true), 'Complete');
  const views = read('../src/builder/SeriesViews.jsx');
  assert.doesNotMatch(views, /Provisional/);
  assert.doesNotMatch(views, /'In progress'/);
  assert.doesNotMatch(read('../src/builder/RunView.jsx'), /provisional ·/);
  const s = vmAll().find((c) => !c.standings.complete).standings;
  assert.equal(s.provisional, true, 'engine field unchanged');
});

test('VM 2026: five tabs in configured order, with Running/Complete status lines', () => {
  const all = vmAll();
  const tabs = competitionTabs(all);
  assert.deepEqual(tabs.map((t) => t.name), vm2026Series().competitions.map((c) => c.name));
  assert.equal(tabs.length, 5);
  const lines = Object.fromEntries(all.map(({ competition, standings }) => [competition.name, competitionStatusLine(competition, standings).text]));
  Object.entries(lines).forEach(([name, text]) => assert.match(text, /^(RUNNING|COMPLETE) — \d+\/\d+ events$/, name));
  const complete = all.filter((c) => c.standings.complete).map((c) => c.competition.name);
  assert.ok(complete.some((n) => /10/.test(n)) && complete.some((n) => /14/.test(n)), `10-Ball and 14.1 complete: ${complete}`);
  assert.match(lines[all.find((c) => /Joe/.test(c.competition.name)).competition.name], /^RUNNING/);
});

test('switching tabs selects the matching competition; unknown ids fall back to the first', () => {
  const all = vmAll();
  all.forEach(({ competition }) => assert.equal(selectCompetition(all, competition.id).competition.id, competition.id));
  assert.equal(selectCompetition(all, null).competition.id, all[0].competition.id);
  assert.equal(selectCompetition(all, 'removed').competition.id, all[0].competition.id);
  assert.equal(selectCompetition([], 'x'), null);
});

test('completed medal competitions get Gold/Silver/Bronze from the engine; running ones get none', () => {
  vmAll().forEach(({ competition, standings }) => {
    const styled = standings.rows.map((r) => podiumStyleFor(standings, r));
    if (!standings.complete) {
      assert.ok(styled.every((x) => x === null), `${competition.name}: running competition has no podium`);
      return;
    }
    standings.rows.forEach((r, i) => {
      assert.deepEqual(styled[i], r.medal ? { medal: r.medal, color: MEDAL_COLORS[r.medal] } : null, `${competition.name} row ${i + 1}`);
    });
    if (competition.awardConfig?.medalPositions >= 3) {
      assert.deepEqual(styled.slice(0, 3).map((x) => x.color), ['#FFD700', '#C0C0C0', '#CD7F32']);
      assert.ok(styled.slice(3).every((x) => x === null));
    }
  });
});

test('a custom Series gets its own tabs; a non-medal competition gets no podium styling', () => {
  let s = createNewSeries({ name: 'Club League 2027', season: '2027' }, ['vm2026']);
  s = addSeriesSlot(s, { name: 'Night 1', discipline: '9-Ball' });
  const [n1] = s.tournaments.map((t) => t.tournamentId);
  s = addSeriesCompetition(s, { name: 'Medal League', slotIds: [n1], metric: 'rank', medals: true, title: '' });
  s = addSeriesCompetition(s, { name: 'Plain League', slotIds: [n1], metric: 'rank', medals: false, title: '' });
  const fake = { [n1]: { tournamentId: n1, name: n1, date: '2027-01-01', standings: ['A', 'B', 'C', 'D'].map((p, i) => ({ placement: i + 1, playerId: `p-${p}`, player: p, eventScore: 90 - i * 10, prestige: 0 })) } };
  const all = s.competitions.map((c) => ({ competition: c, standings: computeCompetitionStandings(c, fake) }));
  assert.deepEqual(competitionTabs(all).map((t) => t.name), ['Medal League', 'Plain League']);
  const [medal, plain] = all;
  assert.deepEqual(medal.standings.rows.map((r) => podiumStyleFor(medal.standings, r)?.medal ?? null), ['Gold', 'Silver', 'Bronze', null]);
  assert.ok(plain.standings.rows.every((r) => podiumStyleFor(plain.standings, r) === null));
  // The component itself has no VM-specific names.
  const views = read('../src/builder/SeriesViews.jsx');
  const standingsTab = views.slice(views.indexOf('const StandingsTab'), views.indexOf('export const SeriesDetail'));
  assert.ok(standingsTab.length > 100);
  assert.doesNotMatch(standingsTab, /Master of the Joe|8-Ball|9-Ball|10-Ball|14\.1|vm2026/i);
});

test('the presentation never infers a medal the engine did not award', () => {
  const standings = { complete: true, rows: [{ position: 1, medal: null }] };
  assert.equal(podiumStyleFor(standings, standings.rows[0]), null);
  assert.equal(podiumStyleFor({ complete: false }, { position: 1, medal: 'Gold' }), null);
});
