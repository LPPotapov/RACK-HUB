// Cloud workspace record + revision protocol for the VM Tournament Builder
// (RACK HUB PLATFORM — PHASE 5). Pure: no Firebase, no React, no storage.
// src/firebase/vmCloudSync.js runs these functions inside a Firebase RTDB
// transaction; this module is the part that decides.
//
// RECORD (stored at /rackhub/<workspace>, one atomic node):
//
//   {
//     revision: n,                       // integer, +1 per acknowledged write
//     privateState: {                    // directors only
//       schema: 'rackhub.vm.private.v1',
//       json: '<BuilderState JSON>'      // the complete BuilderState
//     },                                 // (the rules reject any other child)
//     publicTournament: { schema, revision: n, json: '<PublicTournament JSON>' },
//     publicSeries:     { schema, revision: n, json: '<PublicSeries JSON>' }
//   }
//
// Payloads are stored as JSON STRINGS: RTDB silently turns numeric-keyed
// objects into arrays and drops empty arrays/objects (see
// firebase/canalettoCloudCodec.js); a string round-trips byte-for-byte, so
// the state a device resumes is exactly the state that was written.
//
// REVISION PROTOCOL (stale-write protection):
//   - every write names the revision it was based on (the last revision
//     this device saw acknowledged);
//   - the transaction update function aborts unless the CURRENT remote
//     revision equals that expected revision; it never rebases an old
//     full-state object onto a newer revision;
//   - private state and both public projections are written together,
//     under the same new revision, in one transaction.

import { createBuilderState, validateBuilderState } from './builderState.js';
import { projectPublicSeries, projectPublicTournament, summarizeBuilderState } from './vmPublicProjection.js';

export const VM_PRIVATE_SCHEMA = 'rackhub.vm.private.v1';

// Fast non-cryptographic 53-bit string hash (cyrb53) — only used to compare
// "is the local state still the one the cloud acknowledged", never for
// security.
export const hashString = (str, seed = 0) => {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
};

export const serializeBuilderState = (state) => JSON.stringify(state);

// The complete record for one revision. `catalog` as in projectPublicSeries.
export const buildWorkspaceRecord = ({ state, catalog, revision }) => {
  const errors = validateBuilderState(state);
  if (errors.length) throw new Error(`Refusing to publish a damaged builder state: ${errors.join(' ')}`);
  return {
    revision,
    privateState: { schema: VM_PRIVATE_SCHEMA, json: serializeBuilderState(state) },
    publicTournament: { schema: 'rackhub.vm.public-tournament.v1', revision, json: JSON.stringify(projectPublicTournament(state)) },
    publicSeries: { schema: 'rackhub.vm.public-series.v1', revision, json: JSON.stringify(projectPublicSeries(state, catalog)) }
  };
};

// The canonical initial workspace: no tournament, no native Series results,
// no edited Series definitions, no club database — public Series standings
// are exactly the bundled historical results passed in `catalog`.
export const buildBaselineRecord = ({ catalog }) =>
  buildWorkspaceRecord({ state: createBuilderState(), catalog, revision: 1 });

export const remoteRevisionOf = (raw) => (raw == null ? 0 : Number.isInteger(raw.revision) ? raw.revision : NaN);

// Transaction update function. Firebase semantics accounted for:
//   - it may run several times (each time with the latest value the client
//     knows); every run re-checks the revision, so a retry after the server
//     rejected the first attempt aborts instead of overwriting;
//   - the FIRST run may receive `null` merely because nothing is cached
//     locally. Returning `undefined` there would abort without ever asking
//     the server, and returning a new record would be wrong if the server
//     has data. When a non-empty workspace is expected we return `null`
//     (a no-op write of the cached value): the server rejects it if it has
//     data, which triggers a retry with the real value. If the server
//     really is empty the "write" commits as null, which the caller detects
//     (committed snapshot revision !== expected + 1) and treats as a
//     conflict — the workspace disappeared.
export const revisionCheckedUpdate = (expectedRevision, makeRecord) => (current) => {
  if (current == null && expectedRevision > 0) return null;
  if (remoteRevisionOf(current) !== expectedRevision) return undefined;
  return makeRecord(expectedRevision + 1);
};

// Interprets the result of the transaction. `committedValue` is the
// snapshot value after the transaction.
export const transactionOutcome = ({ committed, committedValue, expectedRevision }) => {
  if (!committed) return { ok: false, reason: 'conflict', remoteRevision: remoteRevisionOf(committedValue) };
  if (remoteRevisionOf(committedValue) !== expectedRevision + 1) return { ok: false, reason: 'conflict', remoteRevision: remoteRevisionOf(committedValue) };
  return { ok: true, revision: expectedRevision + 1 };
};

// Decodes a raw workspace value read by a director. Never throws.
// -> null (empty workspace) | { revision, json, hash, state, summary } | { error, revision }
export const decodeWorkspace = (raw) => {
  if (raw == null) return null;
  const revision = remoteRevisionOf(raw);
  const priv = raw.privateState;
  if (!Number.isInteger(revision) || !priv || priv.schema !== VM_PRIVATE_SCHEMA || typeof priv.json !== 'string') {
    return { error: 'The cloud workspace is not in a format this version understands.', revision };
  }
  let state;
  try {
    state = JSON.parse(priv.json);
  } catch (e) {
    return { error: `The cloud workspace could not be read (${e.message}).`, revision };
  }
  const errors = validateBuilderState(state);
  if (errors.length) return { error: `The cloud workspace is damaged: ${errors.join(' ')}`, revision };
  return { revision, json: priv.json, hash: hashString(priv.json), state, summary: summarizeBuilderState(state) };
};

// Decodes a public node ({ schema, revision, json }). Never throws.
// -> { status: 'missing' } | { status: 'ok', revision, data } | { status: 'invalid' }
export const decodePublicNode = (raw, schema) => {
  if (raw == null) return { status: 'missing' };
  if (raw.schema !== schema || typeof raw.json !== 'string') return { status: 'invalid' };
  try {
    const data = JSON.parse(raw.json);
    if (data?.schema !== schema) return { status: 'invalid' };
    return { status: 'ok', revision: raw.revision ?? null, data };
  } catch {
    return { status: 'invalid' };
  }
};

// What a LINKED device must do about a remote value. Pure decision table.
//   link: { ackRevision, ackHash } (the last write this device saw acknowledged)
//   localHash: hash of the current local BuilderState
//   remote: decodeWorkspace() result (null = empty)
//   echoPending: true right after this device's own write was acknowledged
//   but before the listener delivered it
// -> 'synced' | 'push' | 'adopt' | 'conflict' | 'invalid' | 'wait'
export const classifyLinkedRemote = ({ link, localHash, remote, echoPending = false }) => {
  const localChanged = localHash !== link.ackHash;
  if (remote == null) return echoPending ? 'wait' : 'conflict'; // a linked workspace vanished
  if (remote.error) return 'invalid';
  if (remote.revision === link.ackRevision) {
    // Same revision but different content can only mean someone rewrote
    // history outside the protocol — never overwrite it silently.
    if (remote.hash !== link.ackHash) return 'conflict';
    return localChanged ? 'push' : 'synced';
  }
  // Identical content (e.g. this device's own write echoed back) is safe to
  // adopt: it only advances the acknowledged revision.
  if (remote.revision > link.ackRevision) return !localChanged || remote.hash === localHash ? 'adopt' : 'conflict';
  // Lower than acknowledged: the listener has not delivered this device's
  // own acknowledged write yet (the security rules never let a revision go
  // backwards). Wait for it.
  return 'wait';
};
