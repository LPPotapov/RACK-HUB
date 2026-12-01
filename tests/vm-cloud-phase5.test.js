// RACK HUB PLATFORM — PHASE 5: VM cloud workspace, revision protocol and
// public projections.
//
// These are UNIT tests of the pure protocol and projections. The RTDB
// transaction is exercised against an in-memory model of Firebase's
// documented transaction semantics (fakeRtdb below) — NOT against real
// Firebase. Real synchronization and the security rules must still be
// verified against the emulator / the test workspace (docs/DEPLOYMENT.md).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBuilderState, finalizeTournamentInState, loadClubDatabaseInState, validateBuilderState } from '../src/application/builderState.js';
import {
  addParticipant,
  applyManualSwissPairings,
  confirmSwissResult,
  createTournamentInstance,
  currentStage,
  finishTournament,
  generateNextSwissRound,
  resetCurrentSwissRound,
  setSwissMatchDraft,
  setTables,
  startTournament
} from '../src/application/nativeTournament.js';
import { projectPublicSeries, projectPublicTournament, summarizeBuilderState } from '../src/application/vmPublicProjection.js';
import {
  buildBaselineRecord,
  buildWorkspaceRecord,
  classifyLinkedRemote,
  decodePublicNode,
  decodeWorkspace,
  hashString,
  revisionCheckedUpdate,
  serializeBuilderState,
  transactionOutcome
} from '../src/application/vmCloudWorkspace.js';
import { parseClubDatabaseCsv } from '../src/domain/eventScore.js';
import { applySeriesSlotDefaults, definitionFromPreset } from '../src/domain/tournamentDefinition.js';
import { tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { vm2026SlotDefaults } from '../src/series/vm2026BuilderDefaults.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';
import { builderStorageKeyFor, cloudLinkStorageKeyFor, publicPageUrl, resolveVmWorkspace, VM_WORKSPACES, workspacePaths } from '../src/firebase/vmCloudPaths.js';
import { DIRECTOR_UIDS } from '../src/firebase/authorizedUsers.js';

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

const CATALOG = [{ id: 'vm2026', definition: vm2026Series(), aliases: vm2026PlayerAliases(), historicalResults: HISTORICAL }];

const PILOT = [
  ['Richard Juros', 1776, 'vm-player-richard-juros'], ['Carsten Gäbler', 1687, 'vm-player-carsten-gaebler'],
  ['Paul Samuel Heim', 1769, 'vm-player-paul-samuel-heim'], ['Minh Hanh Doan', 1577, 'vm-player-minh-hanh-doan'],
  ['Peter Klepp', 1627, 'vm-player-peter-klepp'], ['Nico Drößler', 1596, 'vm-player-nico-droessler'],
  ['Leonid Potapov', 1662, 'vm-player-leonid-potapov'], ['Henry Zieger', 1501, 'vm-player-henry-zieger'],
  ['Greta Dahlmann', 1386, 'vm-player-greta-dahlmann'], ['Anton Schönberger', 1630, 'vm-player-anton-schoenberger']
];
const SLOT = { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 };

const pilotSetup = () => {
  const preset = definitionFromPreset('swiss-4r-6racks', { id: 'pilot-def' });
  const defaults = vm2026SlotDefaults(SLOT.seriesTournamentId);
  const def = applySeriesSlotDefaults({ ...preset, seriesLink: SLOT }, defaults);
  let inst = createTournamentInstance({ id: 'pilot', definition: { ...def, name: defaults.name, advanced: { ...def.advanced, clubAverageGbr: 1538, clubAverageSource: { type: 'manual' } } } });
  PILOT.forEach(([name, startingGbr, canonicalPlayerId]) => { inst = addParticipant(inst, { name, startingGbr, canonicalPlayerId }); });
  return setTables(inst, ['1', '2', '3', '4', '5']);
};
const gbrOf = (inst, id) => inst.participants.find((p) => p.id === id).startingGbr;
const playRound = (inst) => {
  const stage = currentStage(inst);
  stage.rounds[stage.currentRound].matches.forEach((m, i) => {
    if (m.bye) return;
    const w = 4 + (i % 2);
    inst = confirmSwissResult(inst, stage.currentRound, m.id, gbrOf(inst, m.p1.id) >= gbrOf(inst, m.p2.id) ? { r1: w, r2: 6 - w } : { r1: 6 - w, r2: w });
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
const running = () => startTournament(pilotSetup());
const stateWith = (tournament, extra = {}) => ({ ...createBuilderState(), tournament, ...extra });
const firstOpenMatch = (inst) => {
  const stage = currentStage(inst);
  return { round: stage.currentRound, match: stage.rounds[stage.currentRound].matches.find((m) => !m.bye && !m.done) };
};

// ---------------------------------------------------------------------------
// Workspace selection / browser-cache separation
// ---------------------------------------------------------------------------

test('workspace: VM hosts use production, every other host uses test, explicit ?workspace= wins', () => {
  ['vm.bc-joes.de', 'rack-hub-vm.web.app', 'rack-hub-vm.firebaseapp.com'].forEach((hostname) => {
    assert.equal(resolveVmWorkspace({ hostname, search: '?builder=1' }).id, 'production');
  });
  ['localhost', '127.0.0.1', 'rack-hub-canaletto.web.app', 'canaletto.bc-joes.de'].forEach((hostname) => {
    assert.equal(resolveVmWorkspace({ hostname, search: '?builder=1' }).id, 'test');
  });
  assert.equal(resolveVmWorkspace({ hostname: 'localhost', search: '?workspace=production' }).id, 'production');
  assert.equal(resolveVmWorkspace({ hostname: 'vm.bc-joes.de', search: '?workspace=test' }).id, 'test');
  assert.equal(resolveVmWorkspace({ hostname: 'localhost', search: '?workspace=../events/canaletto2026' }).id, 'test');
});

test('workspace paths are exactly /rackhub/vm2026 and /rackhub/vm2026Test — never a Canaletto namespace', () => {
  assert.deepEqual(workspacePaths(VM_WORKSPACES.production), {
    root: 'rackhub/vm2026', revision: 'rackhub/vm2026/revision', privateState: 'rackhub/vm2026/privateState',
    publicTournament: 'rackhub/vm2026/publicTournament', publicSeries: 'rackhub/vm2026/publicSeries'
  });
  assert.equal(workspacePaths(VM_WORKSPACES.test).root, 'rackhub/vm2026Test');
  const src = read('../src/firebase/vmCloudPaths.js') + read('../src/firebase/vmCloudSync.js');
  assert.ok(!/['`"]events\//.test(src), 'VM cloud code must not reference /events/...');
});

test('test and production keep separate browser caches; production keeps the existing builder key', () => {
  assert.equal(builderStorageKeyFor(VM_WORKSPACES.production, 'rackhub.builder.state.v1'), 'rackhub.builder.state.v1');
  assert.equal(builderStorageKeyFor(VM_WORKSPACES.test, 'rackhub.builder.state.v1'), 'rackhub.builder.state.v1:vm2026Test');
  assert.notEqual(cloudLinkStorageKeyFor(VM_WORKSPACES.production), cloudLinkStorageKeyFor(VM_WORKSPACES.test));
});

test('public links: VM host links are clean; local links carry ?vm=1 and the workspace', () => {
  assert.equal(publicPageUrl(VM_WORKSPACES.production, 'live', 'https://vm.bc-joes.de'), 'https://vm.bc-joes.de/?view=live');
  assert.equal(publicPageUrl(VM_WORKSPACES.test, 'series', 'https://vm.bc-joes.de'), 'https://vm.bc-joes.de/?view=series&workspace=test');
  assert.equal(publicPageUrl(VM_WORKSPACES.test, 'live', 'http://localhost:5173'), 'http://localhost:5173/?vm=1&view=live&workspace=test');
});

// ---------------------------------------------------------------------------
// Public Series projection
// ---------------------------------------------------------------------------

const comp = (pub, id) => pub.series[0].competitions.find((c) => c.id === id);
const statusText = (c) => `${c.complete ? 'COMPLETE' : 'RUNNING'} — ${c.played}/${c.total}`;

test('initial public Series = the five historical VM2026 events with the expected statuses', () => {
  const pub = projectPublicSeries(createBuilderState(), CATALOG);
  assert.equal(pub.schema, 'rackhub.vm.public-series.v1');
  assert.deepEqual(pub.series[0].competitions.map((c) => [c.name, statusText(c)]), [
    ["Master of the Joe's", 'RUNNING — 5/7'],
    ['8-Ball Series', 'RUNNING — 1/2'],
    ['9-Ball Series', 'RUNNING — 1/2'],
    ['10-Ball Series', 'COMPLETE — 2/2'],
    ['14.1', 'COMPLETE — 1/1']
  ]);
  // Medals only where the engine awarded them (complete competitions).
  assert.deepEqual(comp(pub, 'vm2026-10ball-rank').rows.slice(0, 3).map((r) => r.medal), ['Gold', 'Silver', 'Bronze']);
  assert.ok(comp(pub, 'vm2026-8ball-rank').rows.every((r) => r.medal == null));
  assert.ok(comp(pub, 'vm2026-overall-prestige').rows.every((r) => r.title == null));
});

test('public Series rows are exactly the Series engine standings (no second ranking)', async () => {
  const { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } = await import('../src/application/seriesStandings.js');
  const aliases = vm2026PlayerAliases();
  const opts = { resolvePlayerKey: createAliasPlayerKeyResolver(aliases), displayNameFor: createAliasDisplayNameResolver(aliases) };
  const pub = projectPublicSeries(createBuilderState(), CATALOG);
  vm2026Series().competitions.forEach((c) => {
    const engine = computeCompetitionStandings(c, HISTORICAL, opts);
    assert.deepEqual(comp(pub, c.id).rows, engine.rows.map((r) => ({ position: r.position, player: r.player, total: r.total, events: r.events, medal: r.medal || null, title: r.title || null })));
  });
});

test('finalizing 8-Ball Part 2: Master of the Joe\'s 6/7, 8-Ball COMPLETE with Gold/Silver/Bronze — in ONE record', () => {
  const finished = finishTournament(playAll(running()), { finishedAt: '2026-12-01T21:00:00.000Z' });
  const before = stateWith(finished);
  const beforePub = projectPublicSeries(before, CATALOG);
  assert.equal(statusText(comp(beforePub, 'vm2026-8ball-rank')), 'RUNNING — 1/2', 'a finished but not finalized tournament is not an official Series result');
  const after = finalizeTournamentInState(before, { date: '2026-12-01', finalizedAt: '2026-12-01T21:05:00.000Z', historicalResults: HISTORICAL });
  const record = buildWorkspaceRecord({ state: after, catalog: CATALOG, revision: 8});
  const pubSeries = JSON.parse(record.publicSeries.json);
  const pubTournament = JSON.parse(record.publicTournament.json);
  assert.equal(statusText(comp(pubSeries, 'vm2026-overall-prestige')), 'RUNNING — 6/7');
  assert.equal(statusText(comp(pubSeries, 'vm2026-8ball-rank')), 'COMPLETE — 2/2');
  assert.deepEqual(comp(pubSeries, 'vm2026-8ball-rank').rows.slice(0, 3).map((r) => r.medal), ['Gold', 'Silver', 'Bronze']);
  assert.equal(pubTournament.tournament.finalized, true);
  // Private state, public tournament and public Series share one revision.
  assert.equal(record.revision, 8);
  assert.equal(record.publicSeries.revision, 8);
  assert.equal(record.publicTournament.revision, 8);
  assert.equal(JSON.parse(record.privateState.json).series.vm2026.results[T.EIGHT_BALL_2].revision, 1);
});

// ---------------------------------------------------------------------------
// Public tournament projection
// ---------------------------------------------------------------------------

test('no tournament -> explicit null tournament (distinguishable from missing data)', () => {
  assert.deepEqual(projectPublicTournament(createBuilderState()), { schema: 'rackhub.vm.public-tournament.v1', tournament: null });
});

test('public tournament: players, rounds with GBR/win%/table, standings; allowlisted fields only', () => {
  const clubCsv = 'Name,GBR\nRichard Juros,1776\nSecret Clubmember,1500\n';
  let state = stateWith(running());
  state = loadClubDatabaseInState(state, { parsed: parseClubDatabaseCsv(clubCsv), fileName: 'club.csv', importedAt: '2026-12-01T10:00:00Z' });
  const pub = projectPublicTournament(state);
  const t = pub.tournament;
  assert.equal(t.status, 'running');
  assert.equal(t.players.length, 10);
  assert.equal(t.format, 'Swiss/BBS');
  const swiss = t.stageData[0];
  assert.equal(swiss.currentRound, 1);
  const m = swiss.rounds[0].matches.find((x) => !x.bye);
  assert.ok(Number.isInteger(m.p1.gbr) && typeof m.p1.winPct === 'number');
  assert.ok(Math.abs(m.p1.winPct + m.p2.winPct - 100) < 0.2);
  assert.ok(m.table);
  assert.ok(Array.isArray(swiss.rounds[0].standings) && swiss.results.length === 10);

  const json = JSON.stringify(pub);
  ['Secret Clubmember', 'club.csv', 'vm-player-', 'canonicalPlayerId', 'startingGbrSource', 'clubAverage', 'manualSeeds', 'finalization', 'corrections', 'diagnostics'].forEach((s) => {
    assert.ok(!json.includes(s), `public tournament must not contain "${s}"`);
  });
});

test('drafts are visible publicly but never change standings; confirming makes them official', () => {
  let inst = running();
  const { round, match } = firstOpenMatch(inst);
  const base = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  inst = setSwissMatchDraft(inst, round, match.id, { r1: 5, r2: null });
  const withDraft = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  const pm = withDraft.rounds[0].matches.find((x) => x.id === match.id);
  assert.deepEqual(pm.draft, { r1: 5, r2: null });
  assert.equal(pm.done, false);
  assert.equal(pm.r1, null);
  assert.deepEqual(withDraft.results, base.results, 'a draft must not change RESULTS');
  assert.deepEqual(withDraft.rounds[0].standings, base.rounds[0].standings, 'a draft must not change round standings');
  inst = confirmSwissResult(inst, round, match.id, { r1: 5, r2: 1 });
  const confirmed = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  const cm = confirmed.rounds[0].matches.find((x) => x.id === match.id);
  assert.equal(cm.done, true);
  assert.equal(cm.draft, null);
  assert.deepEqual([cm.r1, cm.r2], [5, 1]);
  assert.notDeepEqual(confirmed.results, base.results);
});

test('round reset + regeneration: old drafts and deleted matches disappear from the public projection', () => {
  let inst = playRound(running());
  inst = generateNextSwissRound(inst);
  const { round, match } = firstOpenMatch(inst);
  inst = setSwissMatchDraft(inst, round, match.id, { r1: 3, r2: 3 });
  const before = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  assert.ok(before.rounds.find((r) => r.number === 2).matches.some((m) => m.draft));
  inst = resetCurrentSwissRound(inst, { confirmed: true });
  const reset = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  assert.deepEqual(reset.rounds.map((r) => r.number), [1], 'the reset round is gone');
  inst = generateNextSwissRound(inst);
  const regen = projectPublicTournament(stateWith(inst)).tournament.stageData[0];
  const r2 = regen.rounds.find((r) => r.number === 2);
  assert.ok(r2.matches.every((m) => m.draft == null && !m.done || m.bye), 'a regenerated round starts without any draft, even where match ids repeat');
  // Historical round 1 is unchanged.
  assert.deepEqual(regen.rounds[0], before.rounds[0]);
});

test('manual reseed: replaced matches get new ids and a new pairingRevision; their drafts are gone', () => {
  let inst = running();
  const stage = currentStage(inst);
  const played = stage.rounds[1].matches.filter((m) => !m.bye);
  inst = setSwissMatchDraft(inst, 1, played[0].id, { r1: 2, r2: null });
  // Swap one player between the first two matches.
  const pairs = played.map((m) => [m.p1.id, m.p2.id]);
  [pairs[0][1], pairs[1][1]] = [pairs[1][1], pairs[0][1]];
  inst = applyManualSwissPairings(inst, pairs, { acceptRepeats: true, discardDrafts: true });
  const r1 = projectPublicTournament(stateWith(inst)).tournament.stageData[0].rounds[0];
  assert.equal(r1.pairingRevision, 1);
  assert.ok(!r1.matches.some((m) => m.id === String(played[0].id)), 'the replaced match id is gone');
  assert.ok(r1.matches.every((m) => m.draft == null));
});

test('finished tournament publishes final standings with Prestige and Rank', () => {
  const finished = finishTournament(playAll(running()), { finishedAt: '2026-12-01T21:00:00.000Z' });
  const t = projectPublicTournament(stateWith(finished)).tournament;
  assert.equal(t.status, 'complete');
  assert.equal(t.finalStandings.length, 10);
  assert.ok(t.finalStandings.every((r) => 'prestige' in r && 'rank' in r));
});

// ---------------------------------------------------------------------------
// Workspace record + revision protocol
// ---------------------------------------------------------------------------

test('record round-trips the complete BuilderState byte-for-byte (JSON string payloads)', () => {
  const state = stateWith(playRound(running()));
  const record = buildWorkspaceRecord({ state, catalog: CATALOG, revision: 3});
  assert.deepEqual(Object.keys(record).sort(), ['privateState', 'publicSeries', 'publicTournament', 'revision']);
  const decoded = decodeWorkspace(JSON.parse(JSON.stringify(record)));
  assert.equal(decoded.revision, 3);
  assert.deepEqual(decoded.state, state);
  assert.equal(decoded.hash, hashString(serializeBuilderState(state)));
  assert.equal(decodePublicNode(record.publicTournament, 'rackhub.vm.public-tournament.v1').status, 'ok');
  assert.equal(decodePublicNode(null, 'rackhub.vm.public-series.v1').status, 'missing');
  assert.equal(decodePublicNode({ schema: 'x', json: '{}' }, 'rackhub.vm.public-series.v1').status, 'invalid');
});

test('a damaged builder state is never published', () => {
  assert.throws(() => buildWorkspaceRecord({ state: { schema: 'nope' }, catalog: CATALOG, revision: 1 }), /damaged/);
});

test('baseline record: revision 1, no tournament, only historical Series results', () => {
  const record = buildBaselineRecord({ catalog: CATALOG});
  assert.equal(record.revision, 1);
  const priv = JSON.parse(record.privateState.json);
  assert.deepEqual(priv, createBuilderState());
  assert.deepEqual(validateBuilderState(priv), []);
  assert.equal(JSON.parse(record.publicTournament.json).tournament, null);
  assert.equal(statusText(comp(JSON.parse(record.publicSeries.json), 'vm2026-overall-prestige')), 'RUNNING — 5/7');
});

// In-memory model of Firebase RTDB transactions (documented semantics):
// the update function first runs against the CLIENT's cached value (null
// when nothing is cached); the server accepts only if its value still
// equals the value the update was computed from, otherwise the update
// function is re-run with the server value. Returning undefined aborts.
const fakeRtdb = (initial = null) => {
  let server = initial == null ? null : JSON.parse(JSON.stringify(initial));
  return {
    get value() { return server; },
    set(v) { server = v; },
    transaction(update, { cache = server } = {}) {
      let base = cache;
      for (let attempt = 0; attempt < 25; attempt++) {
        const next = update(base == null ? null : JSON.parse(JSON.stringify(base)));
        if (next === undefined) return { committed: false, snapshotValue: server };
        if (JSON.stringify(base) === JSON.stringify(server)) {
          server = next == null ? null : JSON.parse(JSON.stringify(next));
          return { committed: true, snapshotValue: server };
        }
        base = server; // rejected by the server: retry with the server value
      }
      throw new Error('too many retries');
    }
  };
};
const commit = (db, expected, state, opts = {}) => {
  const res = db.transaction(revisionCheckedUpdate(expected, (rev) => buildWorkspaceRecord({ state, catalog: CATALOG, revision: rev})), opts);
  return transactionOutcome({ committed: res.committed, committedValue: res.snapshotValue, expectedRevision: expected });
};

test('revision-checked writes: first publish creates revision 1; next write must name revision 1', () => {
  const db = fakeRtdb();
  const s1 = stateWith(running());
  assert.deepEqual(commit(db, 0, s1), { ok: true, revision: 1 });
  const s2 = stateWith(playRound(s1.tournament));
  assert.deepEqual(commit(db, 1, s2), { ok: true, revision: 2 });
  assert.deepEqual(decodeWorkspace(db.value).state, s2);
});

test('a stale device can never overwrite a newer revision (no rebase, no last-write-wins)', () => {
  const db = fakeRtdb();
  const base = stateWith(running());
  commit(db, 0, base);
  const deviceA = stateWith(playRound(base.tournament));
  const { round, match } = firstOpenMatch(base.tournament);
  const deviceB = stateWith(setSwissMatchDraft(base.tournament, round, match.id, { r1: 1, r2: 1 }));
  assert.deepEqual(commit(db, 1, deviceA), { ok: true, revision: 2 });
  const stale = commit(db, 1, deviceB);
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'conflict');
  assert.equal(stale.remoteRevision, 2);
  assert.deepEqual(decodeWorkspace(db.value).state, deviceA, 'the newer results survive');
});

test('stale local cache: the update aborts on the server retry instead of overwriting', () => {
  const db = fakeRtdb();
  const s = stateWith(running());
  commit(db, 0, s);
  const newer = stateWith(playRound(s.tournament));
  commit(db, 1, newer);
  const staleCache = JSON.parse(JSON.stringify(db.value));
  staleCache.revision = 1; // device thinks revision 1 is current
  const out = commit(db, 1, s, { cache: staleCache });
  assert.equal(out.ok, false);
  assert.deepEqual(decodeWorkspace(db.value).state, newer);
});

test('first transaction run with an EMPTY local cache never overwrites existing server data', () => {
  const db = fakeRtdb();
  const s = stateWith(running());
  commit(db, 0, s);
  commit(db, 1, stateWith(playRound(s.tournament)));
  const serverBefore = JSON.stringify(db.value);
  // Expected revision 2 (correct), but the client cache is empty: no write
  // may happen until the server value was checked.
  assert.deepEqual(commit(db, 2, s, { cache: null }), { ok: true, revision: 3 });
  // Expected revision 0 ("publish to an empty cloud") against existing data -> refused.
  const refused = commit(db, 0, s, { cache: null });
  assert.equal(refused.ok, false);
  assert.notEqual(JSON.stringify(db.value), serverBefore);
  assert.equal(db.value.revision, 3);
});

test('a linked workspace that vanished is a conflict, never silently recreated', () => {
  const db = fakeRtdb();
  const out = commit(db, 4, stateWith(running()), { cache: null });
  assert.equal(out.ok, false);
  assert.equal(db.value, null);
});

test('baseline initialization is refused when the workspace is not empty', () => {
  const db = fakeRtdb();
  commit(db, 0, stateWith(running()));
  const res = db.transaction(revisionCheckedUpdate(0, () => buildBaselineRecord({ catalog: CATALOG})));
  assert.equal(res.committed, false);
  assert.ok(decodeWorkspace(db.value).state.tournament, 'existing data untouched');
});

test('linked-device decision table', () => {
  const link = { ackRevision: 5, ackHash: 'A' };
  const remote = (revision, hash) => ({ revision, hash, state: {} });
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: remote(5, 'A') }), 'synced');
  assert.equal(classifyLinkedRemote({ link, localHash: 'B', remote: remote(5, 'A') }), 'push');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: remote(6, 'C') }), 'adopt', 'another device advanced; nothing unsynced here');
  assert.equal(classifyLinkedRemote({ link, localHash: 'B', remote: remote(6, 'C') }), 'conflict', 'unsynced local edits + newer remote');
  assert.equal(classifyLinkedRemote({ link, localHash: 'B', remote: remote(6, 'B') }), 'adopt', 'identical content (own echo)');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: remote(5, 'Z') }), 'conflict', 'same revision, different content');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: remote(4, 'Y') }), 'wait');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: null }), 'conflict');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: null, echoPending: true }), 'wait');
  assert.equal(classifyLinkedRemote({ link, localHash: 'A', remote: { error: 'x', revision: 6 } }), 'invalid');
});

test('publish preview summary lists tournament, players and finalized native results', () => {
  const finished = finishTournament(playAll(running()), { finishedAt: '2026-12-01T21:00:00.000Z' });
  const after = finalizeTournamentInState(stateWith(finished), { date: '2026-12-01', finalizedAt: '2026-12-01T21:05:00.000Z', historicalResults: HISTORICAL });
  const s = summarizeBuilderState(after);
  assert.equal(s.tournament.players, 10);
  assert.equal(s.tournament.finalized, true);
  assert.deepEqual(s.finalizedNativeResults.map((r) => r.slotId), [T.EIGHT_BALL_2]);
});

// ---------------------------------------------------------------------------
// Public page boundary + rules fragment (static checks)
// ---------------------------------------------------------------------------

test('the public page subscribes only to public nodes, never privateState or the workspace root', () => {
  const src = read('../src/vm/VmPublicEntry.jsx');
  assert.ok(!/subscribeWorkspace|privateState['"]/.test(src.replace(/^\/\/.*$/gm, '')));
  assert.ok(/subscribePublicNode\(WORKSPACE, node/.test(src));
  const sync = read('../src/firebase/vmCloudSync.js');
  assert.ok(/node !== 'publicTournament' && node !== 'publicSeries'/.test(sync));
});

test('rules fragment: directors only at the workspace root, public read only on the two projections', () => {
  const rules = JSON.parse(read('../docs/firebase/vm-workspace.rules.json'));
  const ws = rules.rules.rackhub.$workspace;
  assert.equal(rules.rules['.read'], undefined);
  assert.equal(rules.rules.rackhub['.read'], undefined);
  assert.equal(rules.rules.rackhub['.write'], undefined);
  DIRECTOR_UIDS.forEach((uid) => {
    assert.ok(ws['.read'].includes(uid));
    assert.ok(ws['.write'].includes(uid));
  });
  assert.ok(!/\btrue\b/.test(ws['.read']) && ws['.read'].includes('auth != null'));
  assert.ok(ws['.write'].includes('newData.exists()'), 'the workspace cannot be deleted');
  assert.equal(ws.privateState['.read'], undefined, 'privateState is never public');
  assert.equal(ws.publicTournament['.write'], undefined);
  assert.equal(ws.publicSeries['.write'], undefined);
  assert.ok(ws.publicTournament['.read'] && ws.publicSeries['.read']);
  assert.ok(ws.revision['.validate'].includes('data.val() + 1'));
  assert.ok(ws['.validate'].includes("newData.child('publicTournament').child('revision').val() === newData.child('revision').val()"));
  ['privateState', 'publicTournament', 'publicSeries'].forEach((k) => assert.equal(ws[k].$other['.validate'], false));
  assert.equal(ws.$other['.validate'], false);
});

test('a record carries no child the deployed rules would reject', () => {
  const rules = JSON.parse(read('../docs/firebase/vm-workspace.rules.json')).rules.rackhub.$workspace;
  const record = buildWorkspaceRecord({ state: stateWith(running()), catalog: CATALOG, revision: 2 });
  assert.deepEqual(Object.keys(record).sort(), ['privateState', 'publicSeries', 'publicTournament', 'revision']);
  ['privateState', 'publicTournament', 'publicSeries'].forEach((k) => {
    Object.keys(record[k]).forEach((child) => assert.ok(rules[k][child], `${k}.${child} must be an allowed child`));
  });
});
