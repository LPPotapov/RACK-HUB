// Director cloud controls (PHASE 5): workspace label, cloud status, explicit
// Publish / Resume / Initialize actions, conflict resolution and public
// links. All decisions live in useVmCloudSync / application/vmCloudWorkspace.

import { useState } from 'react';
import { ActionButton, Panel } from '../canaletto/ui.jsx';
import { summarizeBuilderState } from '../application/vmPublicProjection.js';
import { seriesProgress } from '../application/seriesEditor.js';
import { publicPageUrl } from '../firebase/vmCloudPaths.js';
import { activeResultsFor, publicationCatalog } from './seriesCatalog.js';
import { Modal, TextInput } from './builderUi.jsx';

const STATUS = {
  local: { label: 'Local only', tone: 'text-canaletto-lavender border-canaletto-border' },
  connecting: { label: 'Connecting', tone: 'text-canaletto-lavender border-canaletto-border' },
  saving: { label: 'Saving', tone: 'text-canaletto-violet border-canaletto-violet/60' },
  synced: { label: 'Synced', tone: 'text-canaletto-gold border-canaletto-gold/60' },
  offline: { label: 'Offline — unsaved', tone: 'text-canaletto-magenta border-canaletto-magenta/60' },
  conflict: { label: 'Conflict', tone: 'text-canaletto-magenta border-canaletto-magenta' },
  error: { label: 'Error', tone: 'text-canaletto-magenta border-canaletto-magenta' }
};

const TOURNAMENT_STATUS = { setup: 'In setup', running: 'Running', complete: 'Finished' };

export const StateSummary = ({ state, title }) => {
  const s = summarizeBuilderState(state);
  const series = publicationCatalog(state).map((e) => ({ name: e.definition.name, ...seriesProgress(e.definition, activeResultsFor(e.id, state)) }));
  return (
    <div className="space-y-1 rounded border border-canaletto-border p-3 text-sm text-canaletto-cream" data-testid="state-summary">
      <div className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">{title}</div>
      <div>
        Tournament: {s.tournament
          ? <><b>{s.tournament.name}</b> · {TOURNAMENT_STATUS[s.tournament.status]}{s.tournament.finalized ? ' · finalized' : ''} · {s.tournament.players} registered players</>
          : <span className="text-canaletto-lavender">none</span>}
      </div>
      {series.map((x) => <div key={x.name}>Series: {x.name} · {x.played}/{x.total} events completed</div>)}
      <div>
        Finalized native results: {s.finalizedNativeResults.length === 0
          ? <span className="text-canaletto-lavender">none</span>
          : s.finalizedNativeResults.map((r) => `${r.name} (rev ${r.revision})`).join(', ')}
      </div>
      {s.editedSeriesDefinitions.length > 0 && <div className="text-canaletto-magenta">Edited series definitions: {s.editedSeriesDefinitions.join(', ')}</div>}
      {s.clubDatabasePlayers > 0 && <div className="text-canaletto-lavender">Club database: {s.clubDatabasePlayers} players (private, never public)</div>}
    </div>
  );
};

const ConfirmModal = ({ title, children, word, actionLabel, onConfirm, onClose }) => {
  const [typed, setTyped] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3 text-sm text-canaletto-cream">
        {children}
        {word && (
          <label className="block text-xs text-canaletto-lavender">Type <b className="text-canaletto-cream">{word}</b> to confirm
            <TextInput aria-label="Confirmation word" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        )}
        <div className="flex gap-2">
          <ActionButton variant="danger" disabled={!!word && typed.trim().toUpperCase() !== word} onClick={onConfirm}>{actionLabel}</ActionButton>
          <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
        </div>
      </div>
    </Modal>
  );
};

export const CloudControls = ({ ws, cloud, state, migrated = false, onExport }) => {
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState(null); // publish | resume | init | overwrite | load
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = STATUS[cloud.status] || STATUS.local;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const liveUrl = publicPageUrl(ws, 'live', origin);
  const seriesUrl = publicPageUrl(ws, 'series', origin);
  const remote = cloud.remote;
  const remoteState = remote && !remote.error ? remote.state : null;
  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); setModal(null); } };
  const copy = async () => {
    try { await navigator.clipboard.writeText(liveUrl); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setCopied(false); }
  };
  const needsAttention = cloud.status === 'conflict' || cloud.status === 'error';

  return (
    <div className={`mb-4 rounded border ${ws.isTest ? 'border-canaletto-magenta/70' : 'border-canaletto-border'} bg-canaletto-panel/60`} data-testid="cloud-controls">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span data-testid="cloud-workspace" className={`rounded px-2 py-0.5 font-condensed text-xs font-black uppercase tracking-widest ${ws.isTest ? 'bg-canaletto-magenta text-white' : 'bg-canaletto-panel2 text-canaletto-cream'}`}>
          {ws.isTest ? 'TEST workspace' : 'Production'}
        </span>
        <span data-testid="cloud-status" className={`rounded border px-2 py-0.5 font-condensed text-xs font-bold uppercase tracking-widest ${st.tone}`}>
          Cloud: {st.label}{cloud.linked && cloud.ackRevision != null ? ` · rev ${cloud.ackRevision}` : ''}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <a className="text-xs text-canaletto-lavender underline" href={liveUrl} target="_blank" rel="noreferrer">Open Public Live Page</a>
          <a className="text-xs text-canaletto-lavender underline" href={seriesUrl} target="_blank" rel="noreferrer">Open Public Series Page</a>
          <button type="button" className="text-xs text-canaletto-lavender underline" onClick={copy}>{copied ? 'Copied ✓' : 'Copy Public Link'}</button>
          <button type="button" className="text-xs font-bold text-canaletto-cream underline" onClick={() => setOpen((v) => !v)}>{open || needsAttention ? 'Hide cloud' : 'Cloud…'}</button>
        </div>
      </div>

      {(open || needsAttention) && (
        <div className="space-y-3 border-t border-canaletto-border px-3 py-3 text-sm text-canaletto-cream">
          {!cloud.available && <div className="text-canaletto-lavender">Cloud is not configured in this build (no Firebase settings). Working locally only.</div>}
          {cloud.message && <div className="text-canaletto-magenta" data-testid="cloud-message">{cloud.message}</div>}

          {cloud.available && !cloud.linked && !cloud.remoteLoaded && <div className="text-canaletto-lavender">Checking the cloud workspace…</div>}

          {cloud.available && !cloud.linked && cloud.remoteLoaded && (
            <>
              <div className="text-canaletto-lavender">Cloud sync is off for this browser. Nothing local is published until you choose an action.</div>
              {migrated && <div className="text-canaletto-magenta" data-testid="cloud-migrated">This browser&apos;s builder data was saved before the cloud-safety update. Its cloud origin is unknown, so it is kept locally only — resume the cloud version or publish explicitly.</div>}
              {remote == null && (
                <>
                  <div>The {ws.label} cloud workspace is <b>empty</b>.</div>
                  <div className="flex flex-wrap gap-2">
                    <ActionButton variant="outline" disabled={busy} onClick={() => setModal('init')}>Initialize from VM2026 historical baseline</ActionButton>
                    <ActionButton disabled={busy} onClick={() => setModal('publish')}>Publish Current to Cloud</ActionButton>
                  </div>
                </>
              )}
              {remote?.error && <div className="text-canaletto-magenta">{remote.error}</div>}
              {remoteState && (
                <>
                  <StateSummary state={remoteState} title={`Cloud · revision ${remote.revision}`} />
                  {remote.hash === cloud.localHash && <div className="text-canaletto-gold">This browser holds exactly the cloud version.</div>}
                  <div className="flex flex-wrap gap-2">
                    <ActionButton disabled={busy} onClick={() => setModal('resume')}>Resume Cloud Tournament</ActionButton>
                    <ActionButton variant="danger" disabled={busy} onClick={() => setModal('overwrite')}>Publish Current to Cloud (replace)</ActionButton>
                  </div>
                </>
              )}
            </>
          )}

          {cloud.linked && cloud.status === 'conflict' && (
            <div className="space-y-2">
              <div>Automatic saving stopped. This browser&apos;s version is kept locally — download it before choosing.</div>
              {remoteState && <StateSummary state={remoteState} title={`Cloud · revision ${remote.revision}`} />}
              <StateSummary state={state} title="This browser (not saved to cloud)" />
              <div className="flex flex-wrap gap-2">
                <ActionButton variant="outline" onClick={onExport}>Download recovery backup</ActionButton>
                {remoteState && <ActionButton disabled={busy} onClick={() => setModal('load')}>Load current cloud version</ActionButton>}
                {remote && !remote.error && <ActionButton variant="danger" disabled={busy} onClick={() => setModal('overwrite')}>Replace cloud with this browser&apos;s version</ActionButton>}
              </div>
            </div>
          )}

          {cloud.linked && cloud.status === 'error' && (
            <div className="flex flex-wrap gap-2">
              <ActionButton variant="outline" onClick={onExport}>Download recovery backup</ActionButton>
              <ActionButton onClick={cloud.retry}>Retry</ActionButton>
            </div>
          )}

          {cloud.linked && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-canaletto-lavender">
              <span>{cloud.unsynced ? 'This browser has changes not yet acknowledged by the cloud.' : 'Every change is acknowledged by the cloud.'}</span>
              <button type="button" className="underline" onClick={cloud.unlink}>Stop cloud sync on this browser</button>
            </div>
          )}
        </div>
      )}

      {modal === 'publish' && (
        <ConfirmModal title={`Publish to ${ws.label}`} actionLabel="Publish" word={ws.isTest ? null : 'PUBLISH'} onClose={() => setModal(null)} onConfirm={() => run(() => cloud.publishCurrent(0))}>
          <div>This publishes the following to the empty {ws.label} workspace. Public visitors will see the tournament and the Series standings.</div>
          <StateSummary state={state} title="This browser — will be published" />
        </ConfirmModal>
      )}
      {modal === 'overwrite' && remote && !remote.error && (
        <ConfirmModal title={`Replace cloud revision ${remote.revision}`} actionLabel="Replace cloud version" word="REPLACE" onClose={() => setModal(null)} onConfirm={() => run(() => cloud.publishCurrent(remote.revision))}>
          <div className="text-canaletto-magenta">The cloud version below will be replaced by this browser&apos;s version. If anyone saved a newer revision meanwhile, nothing is replaced.</div>
          {remoteState && <StateSummary state={remoteState} title={`Cloud · revision ${remote.revision} — will be replaced`} />}
          <StateSummary state={state} title="This browser — will be published" />
          <ActionButton variant="outline" onClick={onExport}>Download backup of this browser first</ActionButton>
        </ConfirmModal>
      )}
      {(modal === 'resume' || modal === 'load') && remoteState && (
        <ConfirmModal title="Use the cloud version in this browser" actionLabel="Replace local data with cloud" word={null} onClose={() => setModal(null)} onConfirm={() => run(async () => cloud.resumeCloud())}>
          <div>The builder data in this browser is replaced by the cloud version. Download a backup first if you may need the local data.</div>
          <StateSummary state={remoteState} title={`Cloud · revision ${remote.revision} — will be loaded`} />
          <StateSummary state={state} title="This browser — will be replaced" />
          <ActionButton variant="outline" onClick={onExport}>Download backup of this browser first</ActionButton>
        </ConfirmModal>
      )}
      {modal === 'init' && (
        <ConfirmModal title={`Initialize ${ws.label} workspace`} actionLabel="Initialize" word={ws.isTest ? null : 'INITIALIZE'} onClose={() => setModal(null)} onConfirm={() => run(() => cloud.initializeBaseline())}>
          <div>Creates revision 1 with <b>only</b> the bundled historical VM2026 results: no tournament, no locally finalized results, no local Series edits, no club database. Refused if the workspace is not empty. This browser&apos;s data is not changed; use “Resume Cloud Tournament” afterwards to work on the cloud workspace.</div>
          <StateSummary state={{ schema: state.schema, tournament: null, series: {}, clubDatabase: null, seriesDefinitions: {} }} title="Will be published" />
        </ConfirmModal>
      )}
    </div>
  );
};
