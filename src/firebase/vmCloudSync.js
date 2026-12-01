// Firebase RTDB I/O for the VM workspace (RACK HUB PLATFORM — PHASE 5).
// Thin wrappers only; every decision lives in application/vmCloudWorkspace.js.
//
// Directors: subscribeWorkspace (whole workspace — needs director read
// access), commitWorkspace (revision-checked transaction at the workspace
// root), initializeWorkspace (baseline, only when empty).
// Public visitors: subscribePublicNode — ONLY publicTournament /
// publicSeries, never the workspace root or privateState.
//
// Every function is a safe no-op when Firebase is not configured.

import { off, onValue, ref, runTransaction } from 'firebase/database';
import { db } from './firebaseApp.js';
import { workspacePaths } from './vmCloudPaths.js';
import { revisionCheckedUpdate, transactionOutcome } from '../application/vmCloudWorkspace.js';

export const isCloudAvailable = () => !!db;

const subscribe = (path, onData, onError) => {
  if (!db) return () => {};
  const nodeRef = ref(db, path);
  const listener = onValue(nodeRef, (snap) => onData(snap.val()), (error) => onError?.(error));
  return () => off(nodeRef, 'value', listener);
};

export const subscribeWorkspace = (ws, onData, onError) => subscribe(workspacePaths(ws).root, onData, onError);

// node: 'publicTournament' | 'publicSeries'
export const subscribePublicNode = (ws, node, onData, onError) => {
  if (node !== 'publicTournament' && node !== 'publicSeries') throw new Error(`Not a public node: ${node}`);
  return subscribe(workspacePaths(ws)[node], onData, onError);
};

export const subscribeConnection = (onChange) => subscribe('.info/connected', (v) => onChange(v === true));

// One revision-checked atomic write. makeRecord(newRevision) -> record.
// Resolves { ok: true, revision } | { ok: false, reason: 'conflict', remoteRevision };
// rejects on permission/network errors.
export const commitWorkspace = async (ws, expectedRevision, makeRecord) => {
  if (!db) throw new Error('Cloud is not configured in this build.');
  const result = await runTransaction(ref(db, workspacePaths(ws).root), revisionCheckedUpdate(expectedRevision, makeRecord), { applyLocally: false });
  return transactionOutcome({ committed: result.committed, committedValue: result.snapshot.val(), expectedRevision });
};

// Creates revision 1 ONLY if the workspace is empty (expected revision 0).
export const initializeWorkspace = (ws, makeBaseline) => commitWorkspace(ws, 0, () => makeBaseline());
