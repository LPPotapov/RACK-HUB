// Atomic local persistence of the Tournament Builder per VM workspace
// (PHASE 5 — deployment blocker H1). Pure except for the injected storage
// (getItem/setItem/removeItem).
//
//   LocalBuilderRecord {
//     schema: 'rackhub.builder.local.v2',
//     workspace: 'vm2026' | 'vm2026Test',
//     state: BuilderState,
//     cloud: { baseRevision, ackHash } | null
//   }
//
// `cloud` is the provenance of THIS state: the last cloud revision it was
// derived from and the hash of the state that revision acknowledged. Both
// are written in the same setItem() as the state, so a tab can never pair
// its (older) state with a revision another tab acknowledged. A state whose
// provenance is unknown (cloud: null) is never published automatically.
//
// MIGRATION: data saved before this record existed (the plain BuilderState
// key, and the separate cloud-link key) is loaded as local-only state
// (cloud: null): its provenance cannot be established, so cloud sync stays
// off until the director explicitly resumes or publishes. The old keys are
// left in place (recoverable); they are never written again.

import { BUILDER_STORAGE_KEY, loadBuilderState, validateBuilderState } from './builderState.js';

export const LOCAL_RECORD_SCHEMA = 'rackhub.builder.local.v2';

// ws: { key } — the workspace identity ('vm2026' / 'vm2026Test').
export const localRecordKey = (ws) => `${LOCAL_RECORD_SCHEMA}:${ws.key}`;
// Where the same workspace stored its BuilderState before this record.
export const legacyBuilderKey = (ws) => (ws.isTest ? `${BUILDER_STORAGE_KEY}:${ws.key}` : BUILDER_STORAGE_KEY);

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const validCloud = (c) => c === null || (isObj(c) && Number.isInteger(c.baseRevision) && c.baseRevision >= 1 && typeof c.ackHash === 'string' && c.ackHash.length > 0);

export const createLocalRecord = (ws, state, cloud = null) => ({ schema: LOCAL_RECORD_SCHEMA, workspace: ws.key, state, cloud: cloud ? { baseRevision: cloud.baseRevision, ackHash: cloud.ackHash } : null });

// Never throws. -> { state, cloud, error, raw, migrated }
//   error/raw: stored data exists but cannot be used (state = fresh, cloud = null)
//   migrated: true when the state came from a pre-H1 key (cloud is then null)
export const loadLocalRecord = (storage, ws, { createEmpty }) => {
  let raw = null;
  try {
    raw = storage.getItem(localRecordKey(ws));
    if (raw != null) {
      const rec = JSON.parse(raw);
      const problems = [];
      if (!isObj(rec) || rec.schema !== LOCAL_RECORD_SCHEMA) problems.push('Unknown saved-data format.');
      else {
        if (rec.workspace !== ws.key) problems.push(`The saved data belongs to workspace "${rec.workspace}", not "${ws.key}".`);
        if (!validCloud(rec.cloud ?? null)) problems.push('The saved cloud provenance is damaged.');
        problems.push(...validateBuilderState(rec.state));
      }
      if (problems.length) return { state: createEmpty(), cloud: null, error: problems.join(' '), raw, migrated: false };
      return { state: rec.state, cloud: rec.cloud ?? null, error: null, raw: null, migrated: false };
    }
  } catch (e) {
    return { state: createEmpty(), cloud: null, error: `Saved builder data could not be read (${e.message}).`, raw, migrated: false };
  }
  // No record yet: migrate the pre-H1 state as local-only.
  const legacy = loadBuilderState(storage, { key: legacyBuilderKey(ws) });
  const hadLegacy = (() => { try { return storage.getItem(legacyBuilderKey(ws)) != null; } catch { return false; } })();
  return { state: legacy.state, cloud: null, error: legacy.error, raw: legacy.raw, migrated: hadLegacy && !legacy.error };
};

// Returns true when written. Never throws.
export const saveLocalRecord = (storage, ws, state, cloud) => {
  try {
    storage.setItem(localRecordKey(ws), JSON.stringify(createLocalRecord(ws, state, cloud)));
    return true;
  } catch {
    return false;
  }
};

// Explicit "discard saved data": removes the record and the pre-H1 key
// (otherwise the old data would be migrated again on the next load).
export const clearLocalRecord = (storage, ws) => {
  try {
    storage.removeItem(localRecordKey(ws));
    storage.removeItem(legacyBuilderKey(ws));
  } catch {
    // nothing to clear
  }
};

// ---------------------------------------------------------------------------
// Single active builder tab — fallback lock decision (used when the Web
// Locks API is unavailable). A heartbeat record { owner, at } in
// localStorage; a holder that stopped beating for `staleMs` (closed or
// crashed tab) no longer blocks.
// ---------------------------------------------------------------------------

export const editorLockName = (ws) => `rackhub.builder.editor:${ws.key}`;

export const canTakeHeartbeatLock = (record, { owner, now, staleMs }) => {
  if (!isObj(record) || typeof record.owner !== 'string' || !Number.isFinite(record.at)) return true;
  if (record.owner === owner) return true;
  return now - record.at > staleMs;
};
