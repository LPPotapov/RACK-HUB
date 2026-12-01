// Single active Tournament Builder tab per browser origin and VM workspace
// (PHASE 5 — deployment blocker H1).
//
// The builder (and with it local persistence and cloud writes) is mounted
// ONLY while this tab holds the editor lock. A second tab shows a message
// and mounts nothing — it cannot edit, save locally or write to the cloud.
// When the holder closes, reloads or crashes, the lock is released and a
// waiting tab acquires it and mounts the builder, which then loads the
// latest saved record from storage.
//
// Preferred: Web Locks API (released by the browser when the tab or its
// process goes away). Fallback: a localStorage heartbeat lock
// (application/builderLocalRecord.js canTakeHeartbeatLock).
//
// This is an additional guard; revision provenance in the saved record and
// the revision-checked Firebase transactions protect the data on their own.

import { useEffect, useState } from 'react';
import { canTakeHeartbeatLock, editorLockName } from '../application/builderLocalRecord.js';
import { requestEditorLock } from './editorLock.js';

const HEARTBEAT_MS = 2000;
const STALE_MS = 7000;

const useEditorLock = (ws) => {
  const [status, setStatus] = useState('pending'); // pending | held | blocked
  useEffect(() => {
    const name = editorLockName(ws);
    let cancelled = false;

    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return requestEditorLock(navigator.locks, name, {
        onHeld: () => { if (!cancelled) setStatus('held'); },
        onBlocked: () => { if (!cancelled) setStatus('blocked'); }
      });
    }

    // Fallback: localStorage heartbeat.
    let storage = null;
    try { storage = window.localStorage; } catch { storage = null; }
    if (!storage) { setStatus('held'); return undefined; } // no shared storage => no other tab can persist either
    const owner = `t-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    const read = () => { try { return JSON.parse(storage.getItem(name) || 'null'); } catch { return null; } };
    const write = () => { try { storage.setItem(name, JSON.stringify({ owner, at: Date.now() })); } catch { /* ignore */ } };
    let holding = false;
    const tick = () => {
      if (cancelled) return;
      if (holding) {
        if (!canTakeHeartbeatLock(read(), { owner, now: Date.now(), staleMs: STALE_MS })) {
          // Another tab took over a lock we considered ours (clock/timer stall): stop editing.
          holding = false;
          setStatus('blocked');
          return;
        }
        write();
        return;
      }
      if (canTakeHeartbeatLock(read(), { owner, now: Date.now(), staleMs: STALE_MS })) {
        write();
        // Confirm after a short delay (two tabs racing for the same key).
        setTimeout(() => {
          if (cancelled) return;
          if (read()?.owner === owner) { holding = true; setStatus('held'); } else setStatus('blocked');
        }, 150);
      } else {
        setStatus('blocked');
      }
    };
    tick();
    const timer = setInterval(tick, HEARTBEAT_MS);
    const releaseLock = () => { if (holding && read()?.owner === owner) { try { storage.removeItem(name); } catch { /* ignore */ } } holding = false; };
    window.addEventListener('pagehide', releaseLock);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('pagehide', releaseLock); releaseLock(); };
  }, [ws]);
  return status;
};

export const BuilderTabGuard = ({ ws, children }) => {
  const status = useEditorLock(ws);
  if (status === 'held') return children;
  return (
    <div className="flex min-h-screen items-center justify-center px-4 text-canaletto-cream" data-testid="builder-tab-guard">
      <div className="max-w-md space-y-3 rounded border border-canaletto-border bg-canaletto-panel p-5 text-center">
        <div className="font-condensed text-xs font-bold uppercase tracking-[0.3em] text-canaletto-lavender">RACK HUB · Tournament Director · {ws.isTest ? 'TEST workspace' : 'Production'}</div>
        {status === 'pending'
          ? <div className="text-sm text-canaletto-lavender">Opening the builder…</div>
          : (
            <>
              <div className="font-condensed text-xl font-black uppercase">The builder is open in another tab</div>
              <div className="text-sm text-canaletto-lavender">Only one tab per browser can edit this workspace. Close the other tab — this tab then takes over automatically and loads the latest saved data. Nothing is edited or saved here meanwhile.</div>
            </>
          )}
      </div>
    </div>
  );
};
