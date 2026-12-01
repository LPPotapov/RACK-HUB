// Web Locks acquisition for the single active builder tab (PHASE 5 — H1).
// No React; `locks` is navigator.locks (or a test double with the same
// request(name, [options], callback) contract).
//
// Tries the lock immediately; if another tab holds it, reports `blocked`
// and keeps waiting, then reports `held` once the other tab releases it
// (closed, reloaded or crashed — the browser releases a dead tab's locks).
// The returned function releases the lock / stops waiting.
export const requestEditorLock = (locks, name, { onHeld, onBlocked }) => {
  let cancelled = false;
  let release = null;
  const held = new Promise((resolve) => { release = resolve; });
  const waiting = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const hold = () => {
    if (!cancelled) onHeld();
    return held; // the lock is kept until `held` resolves
  };
  locks.request(name, { ifAvailable: true }, (lock) => {
    if (lock) return hold();
    if (cancelled) return undefined;
    onBlocked();
    locks.request(name, waiting ? { signal: waiting.signal } : {}, () => hold()).catch(() => {});
    return undefined;
  }).catch(() => { if (!cancelled) onBlocked(); });
  return () => {
    cancelled = true;
    waiting?.abort();
    release();
  };
};
