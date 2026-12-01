// Director-side cloud sync for the VM Tournament Builder (PHASE 5).
//
// Cloud is OFF for a browser until the director explicitly links it with
// "Publish Current to Cloud" or "Resume Cloud Tournament" — an existing
// local tournament is never published automatically, and an empty cloud
// never overwrites local state.
//
// While linked, the device remembers the last revision the server
// acknowledged (ackRevision) and the hash of the state it wrote/adopted
// (ackHash). H1: that link is saved in the SAME localStorage record as the
// state it belongs to (application/builderLocalRecord.js). Local edits are pushed with a
// revision-checked transaction, one at a time (never two writes in flight,
// so the director cannot conflict with their own pending change). A newer
// remote revision is adopted only when this device has no unsynced edits;
// otherwise the device enters CONFLICT: automatic writes stop, local data
// stays (localStorage + backup download), and only an explicit choice
// resolves it.
//
// Status: local | connecting | saving | synced | offline | conflict | error.
// "synced" requires the server-acknowledged revision to equal the current
// remote revision AND the local state hash to equal the acknowledged hash.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildBaselineRecord,
  buildWorkspaceRecord,
  classifyLinkedRemote,
  decodeWorkspace,
  hashString,
  serializeBuilderState
} from '../application/vmCloudWorkspace.js';
import { commitWorkspace, initializeWorkspace, isCloudAvailable, subscribeConnection, subscribeWorkspace } from '../firebase/vmCloudSync.js';
import { publicationCatalog } from './seriesCatalog.js';

const PUSH_DEBOUNCE_MS = 400;

const describeError = (e) => (/permission/i.test(String(e?.code || e?.message)) ? 'Permission denied by the database rules.' : String(e?.message || e));

// `link` ({ ackRevision, ackHash } | null) is owned by the caller and
// persisted TOGETHER with the state it belongs to (builderLocalRecord.js);
// `onLinkChange` reports a new link. This hook never stores it separately.
export const useVmCloudSync = ({ ws, state, enabled, onAdopt, link, onLinkChange }) => {
  const available = isCloudAvailable();
  const [remoteRaw, setRemoteRaw] = useState(undefined); // undefined = not loaded yet
  const [connected, setConnected] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | saving | conflict | error
  const [message, setMessage] = useState(null);
  const [subscribeError, setSubscribeError] = useState(null);
  const inFlight = useRef(false);
  const echoPending = useRef(false); // own acknowledged write not yet seen by the listener
  const stateRef = useRef(state);
  stateRef.current = state;

  const localJson = useMemo(() => serializeBuilderState(state), [state]);
  const localHash = useMemo(() => hashString(localJson), [localJson]);
  const remote = useMemo(() => (remoteRaw === undefined ? undefined : decodeWorkspace(remoteRaw)), [remoteRaw]);
  const remoteRef = useRef(remote);
  remoteRef.current = remote;
  const linkRef = useRef(link);
  linkRef.current = link;

  const setLink = useCallback((next) => { linkRef.current = next; onLinkChange(next); }, [onLinkChange]);

  useEffect(() => {
    if (!enabled || !available) return undefined;
    setRemoteRaw(undefined);
    setSubscribeError(null);
    const offWs = subscribeWorkspace(ws, (v) => { setSubscribeError(null); setRemoteRaw(v); }, (e) => setSubscribeError(describeError(e)));
    const offConn = subscribeConnection(setConnected);
    return () => { offWs(); offConn(); };
  }, [ws, enabled, available]);

  const record = useCallback((snapshotState) => (revision) => buildWorkspaceRecord({
    state: snapshotState,
    catalog: publicationCatalog(snapshotState),
    revision
  }), []);

  // One revision-checked write of a captured state. Never runs twice at once.
  const write = useCallback(async (expectedRevision, { linkOnSuccess = true } = {}) => {
    if (inFlight.current) return { ok: false, reason: 'busy' };
    inFlight.current = true;
    setPhase('saving');
    const snapshotState = stateRef.current;
    const hash = hashString(serializeBuilderState(snapshotState));
    try {
      const out = await commitWorkspace(ws, expectedRevision, record(snapshotState));
      if (out.ok) {
        if (linkOnSuccess) {
          echoPending.current = true;
          setLink({ ackRevision: out.revision, ackHash: hash });
        }
        setPhase('idle');
        setMessage(null);
      } else {
        setPhase('conflict');
        setMessage(`The cloud already holds a newer version (revision ${out.remoteRevision}). Nothing was overwritten.`);
      }
      return out;
    } catch (e) {
      setPhase('error');
      setMessage(`Cloud write failed: ${describeError(e)} Your data is still saved in this browser.`);
      return { ok: false, reason: 'error' };
    } finally {
      inFlight.current = false;
    }
  }, [ws, record, setLink]);

  // React to remote changes / local edits while linked.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled || !available || !link || remote === undefined) return undefined;
    if (inFlight.current || phase === 'conflict' || phase === 'error') return undefined;
    if (remote && !remote.error && remote.revision >= link.ackRevision) echoPending.current = false;
    const decision = classifyLinkedRemote({ link, localHash, remote, echoPending: echoPending.current });
    if (decision === 'adopt') {
      if (remote.hash !== localHash) onAdopt(remote.state);
      setLink({ ackRevision: remote.revision, ackHash: remote.hash });
      return undefined;
    }
    if (decision === 'conflict' || decision === 'invalid') {
      setPhase('conflict');
      setMessage(remote == null
        ? 'The cloud workspace no longer exists. Automatic saving stopped.'
        : remote.error || `Another device saved revision ${remote.revision} while this browser has unsaved changes (based on revision ${link.ackRevision}). Automatic saving stopped.`);
      return undefined;
    }
    if (decision === 'push') {
      const t = setTimeout(() => { write(linkRef.current.ackRevision).then(() => setTick((n) => n + 1)); }, PUSH_DEBOUNCE_MS);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [enabled, available, link, localHash, remote, phase, write, onAdopt, setLink, tick]);

  // Explicit actions --------------------------------------------------------

  // Publishes the current local state, based on the remote revision the
  // director was shown (0 = empty cloud). Revision-checked like every write.
  const publishCurrent = useCallback(async (expectedRevision) => {
    setPhase('idle');
    return write(expectedRevision);
  }, [write]);

  const resumeCloud = useCallback(() => {
    const r = remoteRef.current;
    if (!r || r.error) return false;
    onAdopt(r.state);
    setLink({ ackRevision: r.revision, ackHash: r.hash });
    setPhase('idle');
    setMessage(null);
    return true;
  }, [onAdopt, setLink]);

  const initializeBaseline = useCallback(async () => {
    if (inFlight.current) return { ok: false, reason: 'busy' };
    inFlight.current = true;
    try {
      const out = await initializeWorkspace(ws, () => buildBaselineRecord({
        catalog: publicationCatalog(null)
      }));
      if (!out.ok) setMessage('The cloud workspace is not empty — initialization refused, nothing was changed.');
      return out;
    } catch (e) {
      setMessage(`Initialization failed: ${describeError(e)}`);
      return { ok: false, reason: 'error' };
    } finally {
      inFlight.current = false;
    }
  }, [ws]);

  const unlink = useCallback(() => { setLink(null); setPhase('idle'); setMessage(null); }, [setLink]);

  let status;
  if (!available) status = 'local';
  else if (!link) status = subscribeError ? 'error' : 'local';
  else if (phase === 'conflict') status = 'conflict';
  else if (phase === 'error' || subscribeError) status = 'error';
  else if (connected === false) status = 'offline';
  else if (remote === undefined || connected === null) status = 'connecting';
  else if (phase === 'saving' || localHash !== link.ackHash || remote?.revision !== link.ackRevision) status = 'saving';
  else status = 'synced';

  return {
    available,
    status,
    linked: !!link,
    ackRevision: link?.ackRevision ?? null,
    unsynced: !!link && localHash !== link.ackHash,
    localHash,
    connected,
    remote,
    remoteLoaded: remote !== undefined,
    message: message || subscribeError,
    publishCurrent,
    resumeCloud,
    initializeBaseline,
    unlink,
    retry: () => { setPhase('idle'); setMessage(null); }
  };
};
