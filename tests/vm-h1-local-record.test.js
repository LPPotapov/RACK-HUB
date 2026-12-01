// PHASE 5 — deployment blocker H1: a stale builder tab must never pair its
// older state with a newer acknowledged cloud revision.
//
// Pure tests of the atomic local record, the linked-device decision and the
// editor lock. The Firebase transaction part uses the same in-memory model
// of RTDB transaction semantics as vm-cloud-phase5.test.js; the real
// Firebase run is scripts/vm-firebase-integration.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBuilderBackup, createBuilderState, parseBuilderBackup } from '../src/application/builderState.js';
import {
  canTakeHeartbeatLock, clearLocalRecord, editorLockName, legacyBuilderKey, loadLocalRecord, localRecordKey, saveLocalRecord
} from '../src/application/builderLocalRecord.js';
import { addParticipant, createTournamentInstance, setTables } from '../src/application/nativeTournament.js';
import { buildWorkspaceRecord, classifyLinkedRemote, decodeWorkspace, hashString, revisionCheckedUpdate, serializeBuilderState, transactionOutcome } from '../src/application/vmCloudWorkspace.js';
import { definitionFromPreset } from '../src/domain/tournamentDefinition.js';
import { VM_WORKSPACES } from '../src/firebase/vmCloudPaths.js';
import { requestEditorLock } from '../src/builder/editorLock.js';

const PROD = VM_WORKSPACES.production;
const TEST = VM_WORKSPACES.test;
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const memoryStorage = (initial = {}) => {
  const data = { ...initial };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
};
const load = (storage, ws = PROD) => loadLocalRecord(storage, ws, { createEmpty: createBuilderState });
const hashOf = (state) => hashString(serializeBuilderState(state));

// Distinct, valid builder states ("results") for the scenarios.
const stateWith = (players) => {
  let inst = createTournamentInstance({ id: 'h1', definition: { ...definitionFromPreset('swiss-4r-6racks', { id: 'h1-def' }), name: 'H1' } });
  players.forEach((name, i) => { inst = addParticipant(inst, { name, startingGbr: 1500 + i }); });
  return { ...createBuilderState(), tournament: setTables(inst, ['1']) };
};
const S0 = stateWith(['A', 'B']);
const S_A1 = stateWith(['A', 'B', 'C']); // tab A's newer results
const S_B = stateWith(['A', 'B', 'X']); // tab B's stale edit

// In-memory RTDB transaction model (see vm-cloud-phase5.test.js).
const fakeRtdb = () => {
  let server = null;
  return {
    get value() { return server; },
    transaction(update) {
      let base = server;
      for (let i = 0; i < 10; i++) {
        const next = update(base == null ? null : JSON.parse(JSON.stringify(base)));
        if (next === undefined) return { committed: false, snapshotValue: server };
        if (JSON.stringify(base) === JSON.stringify(server)) { server = next; return { committed: true, snapshotValue: server }; }
        base = server;
      }
      throw new Error('retries');
    }
  };
};
const commit = (db, expected, state) => {
  const r = db.transaction(revisionCheckedUpdate(expected, (rev) => buildWorkspaceRecord({ state, catalog: [], revision: rev })));
  return transactionOutcome({ committed: r.committed, committedValue: r.snapshotValue, expectedRevision: expected });
};

// What a freshly loaded tab does: classify its OWN record against the cloud.
const decideAfterLoad = (storage, db, ws = PROD) => {
  const rec = load(storage, ws);
  if (!rec.cloud) return { decision: 'local-only', rec };
  const link = { ackRevision: rec.cloud.baseRevision, ackHash: rec.cloud.ackHash };
  return { decision: classifyLinkedRemote({ link, localHash: hashOf(rec.state), remote: decodeWorkspace(db.value) }), rec };
};

// ---------------------------------------------------------------------------
// The exact H1 scenario
// ---------------------------------------------------------------------------

test('H1: stale tab B persists after tab A saved newer results; tab A reloads -> conflict, never a push', () => {
  const storage = memoryStorage();
  const db = fakeRtdb();
  // A. Tab A has acknowledged revision N.
  assert.deepEqual(commit(db, 0, S0), { ok: true, revision: 1 });
  saveLocalRecord(storage, PROD, S0, { baseRevision: 1, ackHash: hashOf(S0) });
  // B. Tab B loaded the same record (revision 1) and edits it.
  const tabB = load(storage);
  assert.equal(tabB.cloud.baseRevision, 1);
  // C. Tab A saves newer results: revision 2, persisted with its provenance.
  assert.deepEqual(commit(db, 1, S_A1), { ok: true, revision: 2 });
  saveLocalRecord(storage, PROD, S_A1, { baseRevision: 2, ackHash: hashOf(S_A1) });
  // D. Tab B persists its stale state — atomically with ITS provenance.
  saveLocalRecord(storage, PROD, S_B, tabB.cloud);
  // E. Tab A reloads.
  const { decision, rec } = decideAfterLoad(storage, db);
  assert.deepEqual(rec.state, S_B, 'the stale local data is preserved for recovery');
  assert.equal(rec.cloud.baseRevision, 1, 'the stale state did NOT inherit revision 2');
  assert.equal(decision, 'conflict', 'newer remote + local changes -> explicit resolution');
  assert.deepEqual(decodeWorkspace(db.value).state, S_A1, 'the newer cloud results are intact');
  // Even a forced write based on the stale provenance is rejected by the transaction.
  assert.equal(commit(db, rec.cloud.baseRevision, rec.state).ok, false);
  assert.deepEqual(decodeWorkspace(db.value).state, S_A1);
});

test('H1 control: the pre-fix split storage WOULD have pushed the stale state (documents the vulnerability)', () => {
  // Old layout: link {2, hash(S_A1)} from tab A + state S_B from tab B.
  const db = fakeRtdb();
  commit(db, 0, S0);
  commit(db, 1, S_A1);
  const decision = classifyLinkedRemote({ link: { ackRevision: 2, ackHash: hashOf(S_A1) }, localHash: hashOf(S_B), remote: decodeWorkspace(db.value) });
  assert.equal(decision, 'push', 'this is exactly why the provenance must live in the same record');
});

test('H1: an unchanged stale tab only adopts the newer cloud version (no push)', () => {
  const storage = memoryStorage();
  const db = fakeRtdb();
  commit(db, 0, S0);
  const tabB = { state: S0, cloud: { baseRevision: 1, ackHash: hashOf(S0) } };
  commit(db, 1, S_A1);
  saveLocalRecord(storage, PROD, tabB.state, tabB.cloud);
  assert.equal(decideAfterLoad(storage, db).decision, 'adopt');
});

// ---------------------------------------------------------------------------
// Normal operation
// ---------------------------------------------------------------------------

test('single tab: reload with acknowledged state -> synced; with own unsent edits -> push succeeds', () => {
  const storage = memoryStorage();
  const db = fakeRtdb();
  commit(db, 0, S0);
  saveLocalRecord(storage, PROD, S0, { baseRevision: 1, ackHash: hashOf(S0) });
  assert.equal(decideAfterLoad(storage, db).decision, 'synced');
  saveLocalRecord(storage, PROD, S_A1, { baseRevision: 1, ackHash: hashOf(S0) });
  const { decision, rec } = decideAfterLoad(storage, db);
  assert.equal(decision, 'push');
  assert.deepEqual(commit(db, rec.cloud.baseRevision, rec.state), { ok: true, revision: 2 });
});

test('offline edits: reconnect pushes when the cloud did not move; conflict when another director saved meanwhile', () => {
  const db = fakeRtdb();
  commit(db, 0, S0);
  const offline = memoryStorage();
  saveLocalRecord(offline, PROD, S_B, { baseRevision: 1, ackHash: hashOf(S0) }); // edits made offline
  assert.equal(decideAfterLoad(offline, db).decision, 'push');
  commit(db, 1, S_A1); // another director saved while this device was offline
  assert.equal(decideAfterLoad(offline, db).decision, 'conflict');
  assert.deepEqual(load(offline).state, S_B, 'offline edits preserved locally');
});

// ---------------------------------------------------------------------------
// Atomic record, migration, isolation
// ---------------------------------------------------------------------------

test('the record stores state, workspace, base revision and ack hash in ONE key', () => {
  const storage = memoryStorage();
  saveLocalRecord(storage, PROD, S0, { baseRevision: 7, ackHash: 'h7' });
  assert.deepEqual(Object.keys(storage.data), [localRecordKey(PROD)]);
  const rec = JSON.parse(storage.data[localRecordKey(PROD)]);
  assert.deepEqual(Object.keys(rec).sort(), ['cloud', 'schema', 'state', 'workspace']);
  assert.deepEqual(rec.cloud, { baseRevision: 7, ackHash: 'h7' });
  assert.equal(rec.workspace, 'vm2026');
  assert.deepEqual(load(storage).cloud, { baseRevision: 7, ackHash: 'h7' });
});

test('migration: pre-H1 state loads as local-only, the old cloud link is ignored, old keys stay recoverable', () => {
  const storage = memoryStorage({
    'rackhub.builder.state.v1': JSON.stringify(S_B),
    'rackhub.vmcloud.link.v1:vm2026': JSON.stringify({ ackRevision: 5, ackHash: 'whatever' })
  });
  const rec = load(storage);
  assert.deepEqual(rec.state, S_B);
  assert.equal(rec.cloud, null, 'provenance cannot be established -> never auto-published');
  assert.equal(rec.migrated, true);
  saveLocalRecord(storage, PROD, rec.state, rec.cloud);
  assert.ok(storage.data['rackhub.builder.state.v1'], 'old state key left in place');
  assert.ok(storage.data['rackhub.vmcloud.link.v1:vm2026'], 'old link key left in place (never read)');
  assert.equal(load(storage).migrated, false, 'afterwards the new record is used');
});

test('migration: the test workspace migrates from its own pre-H1 key only', () => {
  const storage = memoryStorage({ 'rackhub.builder.state.v1': JSON.stringify(S0), 'rackhub.builder.state.v1:vm2026Test': JSON.stringify(S_B) });
  assert.deepEqual(load(storage, TEST).state, S_B);
  assert.deepEqual(load(storage, PROD).state, S0);
  assert.equal(legacyBuilderKey(TEST), 'rackhub.builder.state.v1:vm2026Test');
});

test('damaged record or wrong workspace -> load problem with raw data for download, nothing auto-published', () => {
  const bad = memoryStorage({ [localRecordKey(PROD)]: '{not json' });
  const r1 = load(bad);
  assert.ok(r1.error && r1.raw === '{not json' && r1.cloud === null);
  const wrong = memoryStorage({ [localRecordKey(PROD)]: JSON.stringify({ schema: 'rackhub.builder.local.v2', workspace: 'vm2026Test', state: S0, cloud: null }) });
  assert.match(load(wrong).error, /belongs to workspace "vm2026Test"/);
  const badCloud = memoryStorage({ [localRecordKey(PROD)]: JSON.stringify({ schema: 'rackhub.builder.local.v2', workspace: 'vm2026', state: S0, cloud: { baseRevision: 0, ackHash: '' } }) });
  assert.match(load(badCloud).error, /provenance/);
});

test('production and test records are isolated', () => {
  const storage = memoryStorage();
  saveLocalRecord(storage, PROD, S0, { baseRevision: 3, ackHash: 'p' });
  saveLocalRecord(storage, TEST, S_B, { baseRevision: 9, ackHash: 't' });
  assert.notEqual(localRecordKey(PROD), localRecordKey(TEST));
  assert.deepEqual(load(storage, PROD).state, S0);
  assert.deepEqual(load(storage, TEST).cloud, { baseRevision: 9, ackHash: 't' });
  clearLocalRecord(storage, TEST);
  assert.deepEqual(load(storage, PROD).cloud, { baseRevision: 3, ackHash: 'p' }, 'clearing test never touches production');
  assert.notEqual(editorLockName(PROD), editorLockName(TEST));
});

test('JSON backup/restore still round-trips, and a restore turns cloud sync off (no provenance)', () => {
  const backup = createBuilderBackup(S_A1, { exportedAt: '2026-12-01T12:00:00Z' });
  assert.deepEqual(parseBuilderBackup(JSON.stringify(backup)), S_A1);
  const app = read('../src/builder/TournamentBuilderApp.jsx');
  assert.ok(/onRestore=\{\(restored\) => \{ commit\(restored\); setCloudLink\(null\);/.test(app));
});

// ---------------------------------------------------------------------------
// Single active tab
// ---------------------------------------------------------------------------

// Minimal Web Locks double: exclusive locks, ifAvailable, AbortSignal, FIFO waiters.
const fakeLocks = () => {
  const held = new Map();
  const queue = new Map();
  const grant = (name, cb) => {
    held.set(name, true);
    return Promise.resolve(cb({ name })).finally(() => {
      held.delete(name);
      const next = (queue.get(name) || []).shift();
      if (next) next();
    });
  };
  return {
    isHeld: (name) => held.has(name),
    request(name, opts, cb) {
      if (!held.has(name)) return grant(name, cb);
      if (opts.ifAvailable) return Promise.resolve(cb(null));
      return new Promise((resolve, reject) => {
        const run = () => grant(name, cb).then(resolve, reject);
        const q = queue.get(name) || [];
        q.push(run);
        queue.set(name, q);
        opts.signal?.addEventListener('abort', () => { const i = q.indexOf(run); if (i >= 0) q.splice(i, 1); reject(new Error('AbortError')); });
      });
    }
  };
};
const tick = () => new Promise((r) => { setTimeout(r, 0); });

test('editor lock: second tab is blocked; when the first tab closes it takes over', async () => {
  const locks = fakeLocks();
  const name = editorLockName(PROD);
  const a = { status: 'pending' };
  const b = { status: 'pending' };
  const releaseA = requestEditorLock(locks, name, { onHeld: () => { a.status = 'held'; }, onBlocked: () => { a.status = 'blocked'; } });
  await tick();
  const releaseB = requestEditorLock(locks, name, { onHeld: () => { b.status = 'held'; }, onBlocked: () => { b.status = 'blocked'; } });
  await tick();
  assert.equal(a.status, 'held');
  assert.equal(b.status, 'blocked', 'tab B cannot edit, persist or write while tab A holds the lock');
  releaseA(); // tab A closes / reloads
  await tick(); await tick();
  assert.equal(b.status, 'held', 'tab B reacquires the lock');
  releaseB();
  await tick();
  assert.equal(locks.isHeld(name), false);
});

test('editor lock: production and test locks are independent', async () => {
  const locks = fakeLocks();
  const p = { s: null };
  const t = { s: null };
  requestEditorLock(locks, editorLockName(PROD), { onHeld: () => { p.s = 'held'; }, onBlocked: () => { p.s = 'blocked'; } });
  requestEditorLock(locks, editorLockName(TEST), { onHeld: () => { t.s = 'held'; }, onBlocked: () => { t.s = 'blocked'; } });
  await tick();
  assert.deepEqual([p.s, t.s], ['held', 'held']);
});

test('heartbeat fallback lock: fresh foreign holder blocks; stale (crashed) holder does not', () => {
  const now = 100000;
  assert.equal(canTakeHeartbeatLock(null, { owner: 'me', now, staleMs: 7000 }), true);
  assert.equal(canTakeHeartbeatLock({ owner: 'me', at: now - 100 }, { owner: 'me', now, staleMs: 7000 }), true);
  assert.equal(canTakeHeartbeatLock({ owner: 'other', at: now - 1000 }, { owner: 'me', now, staleMs: 7000 }), false);
  assert.equal(canTakeHeartbeatLock({ owner: 'other', at: now - 8000 }, { owner: 'me', now, staleMs: 7000 }), true);
});

test('wiring: the builder only mounts inside the tab guard; persistence goes only through the atomic record', () => {
  const entry = read('../src/builder/BuilderEntry.jsx');
  assert.ok(/<BuilderTabGuard ws=\{currentVmWorkspace\(\)\}>\s*<TournamentBuilderApp \/>\s*<\/BuilderTabGuard>/.test(entry));
  const app = read('../src/builder/TournamentBuilderApp.jsx');
  assert.ok(!/saveBuilderState|loadBuilderState|clearBuilderStorage/.test(app), 'no separate state persistence path');
  assert.ok(/saveLocalRecord\(s, WORKSPACE, state, cloudMeta\)/.test(app));
  const hook = read('../src/builder/useVmCloudSync.js');
  assert.ok(!/localStorage/.test(hook.replace(/^\/\/.*$/gm, '')), 'the sync hook never persists the link separately');
  const pub = read('../src/vm/VmPublicEntry.jsx');
  assert.ok(!/BuilderTabGuard|editorLock/.test(pub), 'public pages are unaffected by the editor lock');
});
