// RACK HUB native Tournament Builder (RACK HUB PLATFORM — PHASE 4/4B/4C).
// PHASE 4C: director platform navigation — TOURNAMENTS | TOURNAMENT SERIES —
// and the Vereinsmeisterschaft visual theme (.theme-vm, BuilderEntry.jsx).
// Route: ?builder=1 (lazy chunk behind DirectorAuthGate — BuilderEntry.jsx).
// Director workflow:
//   Home (New / Resume / Discard / Backup / Restore)
//   -> preset or scratch -> setup -> start -> operate -> finish
//   -> final result + Series impact -> Finalize (adds to the active Series)
//
// Persistence: the whole BuilderState (tournament + finalized Series results
// + builder-created Series players) is saved to this browser's localStorage
// under a versioned builder key (application/builderState.js) after every
// change, and can be exported/restored as a JSON backup.
// PHASE 5: optional, explicitly activated cloud sync of the same BuilderState
// document to the VM workspace (useVmCloudSync / CloudControls). The
// workspace (production / test) is resolved from the URL. H1: the state and
// its cloud provenance are saved together in ONE localStorage record per
// workspace (application/builderLocalRecord.js), and only one tab per
// browser and workspace may edit (BuilderTabGuard.jsx).

import { Component, useCallback, useEffect, useRef, useState } from 'react';
import { ActionButton, PageHeader, Panel, StatusBadge } from '../canaletto/ui.jsx';
import {
  applyClubAverageToSetup,
  backupFileName,
  createBuilderBackup,
  createBuilderState,
  parseBuilderBackup
} from '../application/builderState.js';
import { clearLocalRecord, loadLocalRecord, saveLocalRecord } from '../application/builderLocalRecord.js';
import { createTournamentInstance, currentStage, currentStageDef, startTournament } from '../application/nativeTournament.js';
import { definitionFromPreset, emptyDefinition, SWISS_PRESETS } from '../domain/tournamentDefinition.js';
import { Banner } from './builderUi.jsx';
import { SeriesDetail, SeriesOverview } from './SeriesViews.jsx';
import { RunView } from './RunView.jsx';
import { SetupView } from './SetupView.jsx';
import { CloudControls } from './CloudControls.jsx';
import { useVmCloudSync } from './useVmCloudSync.js';
import { currentVmWorkspace } from '../firebase/vmCloudPaths.js';
import { isFirebaseConfigured } from '../firebase/firebaseApp.js';
import { useFirebaseAuth } from '../firebase/useFirebaseAuth.js';

const WORKSPACE = currentVmWorkspace();

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const newId = () => `native-${Date.now().toString(36)}`;

const download = (fileName, text) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const exportBackup = (state) => {
  const exportedAt = new Date().toISOString();
  download(backupFileName(state, exportedAt), JSON.stringify(createBuilderBackup(state, { exportedAt }), null, 2));
};

// Last line of defence: a render error never white-screens the director;
// the saved state stays in storage and can still be exported.
class BuilderErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Panel title="Something went wrong">
        <div className="space-y-3 text-sm text-canaletto-cream">
          <div>The builder hit an unexpected error: <span className="text-canaletto-magenta">{String(this.state.error.message || this.state.error)}</span></div>
          <div className="text-canaletto-lavender">Your tournament is still saved in this browser. Export a backup, then go back to the start screen.</div>
          <div className="flex gap-2">
            <ActionButton variant="outline" onClick={this.props.onExport}>Export backup (JSON)</ActionButton>
            <ActionButton onClick={() => { this.setState({ error: null }); this.props.onReset(); }}>Back to start screen</ActionButton>
          </div>
        </div>
      </Panel>
    );
  }
}

const statusLine = (inst) => {
  if (inst.status === 'setup') return `Setup · ${inst.participants.length} players`;
  if (inst.status === 'complete') return inst.finalization ? `Finalized ${inst.finalization.date}` : 'Finished — not finalized yet';
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  return def.type === 'swiss_bbs' ? `Running · ${def.name} round ${stage.currentRound} / ${def.rounds}` : `Running · ${def.name}`;
};

const RestorePanel = ({ onRestore }) => {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const onFile = (file) => {
    if (!file) return;
    file.text().then((text) => {
      try {
        setPending({ state: parseBuilderBackup(text), fileName: file.name });
        setError(null);
      } catch (e) {
        setPending(null);
        setError(e.message);
      }
    });
  };
  return (
    <Panel title="Restore from backup">
      <div className="space-y-3 text-sm text-canaletto-cream">
        <input type="file" aria-label="Backup file" accept=".json,application/json" className="block text-sm" onChange={(e) => onFile(e.target.files?.[0])} />
        {error && <div className="text-canaletto-magenta">{error}</div>}
        {pending && (
          <div className="space-y-2 rounded border border-canaletto-gold/60 p-3">
            <div>
              {pending.fileName}: {pending.state.tournament ? <><b>{pending.state.tournament.definition.name || 'Unnamed tournament'}</b> · {statusLine(pending.state.tournament)}</> : 'no tournament'}
              {' '}· {Object.values(pending.state.series).reduce((n, s) => n + Object.keys(s.results).length, 0)} finalized series result(s)
            </div>
            <div className="text-xs text-canaletto-lavender">Restoring replaces everything the builder has saved in this browser.</div>
            <div className="flex gap-2">
              <ActionButton variant="danger" onClick={() => { onRestore(pending.state); setPending(null); }}>Replace local data with this backup</ActionButton>
              <ActionButton variant="outline" onClick={() => setPending(null)}>Cancel</ActionButton>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
};

const Home = ({ state, onResume, onCreate, onDiscard, onExport, onRestore }) => {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inst = state.tournament;
  const finalizedSeries = Object.entries(state.series).flatMap(([seriesId, s]) => Object.entries(s.results).map(([slotId, e]) => ({ seriesId, slotId, ...e })));
  return (
    <div className="space-y-4">
      {inst && (
        <Panel title="Active tournament">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="font-condensed text-xl font-black uppercase text-canaletto-cream">{inst.definition.name || 'Unnamed tournament'}</div>
              <div className="text-sm text-canaletto-lavender">{statusLine(inst)}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <ActionButton onClick={onResume}>Resume tournament</ActionButton>
              <ActionButton variant="outline" onClick={onExport}>Export backup (JSON)</ActionButton>
              {confirmDiscard
                ? <ActionButton variant="danger" onClick={() => { onDiscard(); setConfirmDiscard(false); }}>Click again to discard</ActionButton>
                : <ActionButton variant="outline" onClick={() => setConfirmDiscard(true)}>Discard local tournament</ActionButton>}
            </div>
          </div>
          {confirmDiscard && <div className="mt-2 text-xs text-canaletto-magenta">Discarding deletes this tournament from this browser. {inst.finalization ? 'Its finalized series result stays.' : 'It is not finalized — export a backup first if you may need it.'}</div>}
        </Panel>
      )}
      {!inst && (
        <>
          <Panel title="New tournament · start from preset">
            <div className="grid gap-3 sm:grid-cols-2">
              {SWISS_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="rounded border border-canaletto-border bg-canaletto-panel2 px-4 py-4 text-left transition hover:border-canaletto-gold"
                  onClick={() => onCreate(definitionFromPreset(p.id, { id: newId() }))}
                >
                  <div className="font-condensed text-lg font-black uppercase text-canaletto-cream">{p.label}</div>
                  <div className="text-xs text-canaletto-lavender">Copied into an editable draft — every field can be changed afterwards.</div>
                </button>
              ))}
            </div>
          </Panel>
          <Panel title="New tournament · create from scratch">
            <div className="flex items-center justify-between gap-4">
              <div className="text-sm text-canaletto-lavender">Build the format yourself: Swiss/BBS only, KO only, or Swiss/BBS → KO.</div>
              <ActionButton variant="outline" onClick={() => onCreate(emptyDefinition({ id: newId() }))}>Create from scratch</ActionButton>
            </div>
          </Panel>
        </>
      )}
      {finalizedSeries.length > 0 && (
        <Panel title="Finalized series results (this browser)">
          <ul className="space-y-1 text-sm text-canaletto-cream">
            {finalizedSeries.map((e) => <li key={`${e.seriesId}/${e.slotId}`}>{e.result.name} · {e.slotId} · revision {e.revision} · finalized {e.finalizedAt.slice(0, 10)}</li>)}
          </ul>
          {!inst && <div className="mt-3"><ActionButton variant="outline" onClick={onExport}>Export backup (JSON)</ActionButton></div>}
        </Panel>
      )}
      <RestorePanel onRestore={onRestore} />
    </div>
  );
};

const initial = () => {
  const s = storage();
  return s ? loadLocalRecord(s, WORKSPACE, { createEmpty: createBuilderState }) : { state: createBuilderState(), cloud: null, error: null, raw: null, migrated: false };
};

const TournamentBuilderApp = () => {
  const [boot] = useState(initial);
  const [state, setState] = useState(boot.state);
  const [loadProblem, setLoadProblem] = useState(boot.error ? { error: boot.error, raw: boot.raw } : null);
  // 'home' (Tournaments) | 'tournament' | 'series' | { seriesId }
  const [view, setView] = useState('home');
  const [error, setError] = useState(null);
  const stateRef = useRef(state);
  // Cloud provenance of `state` ({ ackRevision, ackHash } | null) — always
  // saved in the same record as the state.
  const [cloudLink, setCloudLink] = useState(boot.cloud ? { ackRevision: boot.cloud.baseRevision, ackHash: boot.cloud.ackHash } : null);

  // Never overwrite unreadable stored data until the director decided.
  useEffect(() => {
    if (loadProblem) return;
    const s = storage();
    const cloudMeta = cloudLink ? { baseRevision: cloudLink.ackRevision, ackHash: cloudLink.ackHash } : null;
    if (s && !saveLocalRecord(s, WORKSPACE, state, cloudMeta)) setError('This browser refused to save the tournament (storage full or blocked). Export a backup now.');
  }, [state, cloudLink, loadProblem]);

  const commit = (next) => { stateRef.current = next; setState(next); };
  const auth = useFirebaseAuth();
  // Adopting a cloud version replaces the whole local BuilderState exactly
  // as stored (like a backup restore) — no command runs over it.
  const adopt = useCallback((next) => { stateRef.current = next; setState(next); }, []);
  const cloud = useVmCloudSync({ ws: WORKSPACE, state, enabled: isFirebaseConfigured && auth.isDirector && !loadProblem, onAdopt: adopt, link: cloudLink, onLinkChange: setCloudLink });
  // Runs a pure command on the whole BuilderState; shows its error instead.
  const applyState = (command) => {
    try {
      // A tournament in setup always picks up the club database average
      // (never over a manually entered value).
      commit(applyClubAverageToSetup(command(stateRef.current)));
      setError(null);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  const apply = (command) => applyState((s) => ({ ...s, tournament: command(s.tournament) }));

  const inst = state.tournament;
  const working = view === 'tournament' && inst;
  const section = view === 'series' || typeof view === 'object' ? 'series' : 'tournaments';
  const stageDef = inst ? currentStageDef(inst) : null;
  const status = !inst ? null : inst.status === 'setup' ? 'NOT_STARTED' : inst.status === 'complete' ? 'COMPLETE' : 'RUNNING';

  if (loadProblem) {
    return (
      <div className="min-h-screen px-4 py-6 text-canaletto-cream sm:px-8">
        <div className="mx-auto max-w-3xl">
          <PageHeader eyebrow="RACK HUB · Tournament Director" title="Saved data could not be loaded" />
          <Panel title="Recovery">
            <div className="space-y-3 text-sm">
              <div className="text-canaletto-magenta">{loadProblem.error}</div>
              <div className="text-canaletto-lavender">Nothing has been changed. Download the saved data for inspection, then discard it to start fresh (or restore a backup afterwards).</div>
              <div className="flex gap-2">
                {loadProblem.raw && <ActionButton variant="outline" onClick={() => download('rackhub-builder-unreadable.json', loadProblem.raw)}>Download saved data</ActionButton>}
                <ActionButton variant="danger" onClick={() => { const s = storage(); if (s) clearLocalRecord(s, WORKSPACE); setLoadProblem(null); }}>Discard saved data</ActionButton>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    );
  }

  const navButton = (key, label, onClick) => (
    <button
      type="button"
      onClick={onClick}
      className={`relative px-1 pb-2 font-condensed text-base font-black uppercase tracking-wider transition sm:text-lg ${section === key ? 'text-canaletto-cream' : 'text-canaletto-lavender hover:text-canaletto-cream'}`}
    >
      {label}
      {section === key && <span className="vm-gradient-bar absolute inset-x-0 bottom-0 h-0.5 rounded" />}
    </button>
  );

  return (
    <div className="min-h-screen px-4 py-5 text-canaletto-cream sm:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="font-condensed text-xs font-bold uppercase tracking-[0.3em] text-canaletto-lavender">RACK HUB</div>
            <div className="vm-gradient-text font-condensed text-3xl font-black uppercase tracking-tight sm:text-4xl">Tournament Director</div>
          </div>
          <nav className="flex gap-5 border-b border-canaletto-border" aria-label="Director sections">
            {navButton('tournaments', 'Tournaments', () => setView(inst && view === 'tournament' ? 'tournament' : 'home'))}
            {navButton('series', 'Tournament Series', () => setView('series'))}
          </nav>
        </header>
        {working && (
          <PageHeader
            eyebrow="Tournament"
            title={inst.definition.name || 'New tournament'}
            subtitle={[inst.definition.discipline, inst.definition.stages.map((s) => (s.type === 'ko' ? 'KO' : 'Swiss/BBS')).join(' → '), inst.status === 'running' && stageDef && `now: ${stageDef.name}`, inst.finalization && 'finalized'].filter(Boolean).join(' · ')}
            right={(
              <>
                <StatusBadge status={status} />
                <ActionButton variant="outline" onClick={() => exportBackup(stateRef.current)}>Backup</ActionButton>
                <ActionButton variant="outline" onClick={() => setView('home')}>Overview</ActionButton>
              </>
            )}
          />
        )}
        <CloudControls ws={WORKSPACE} cloud={cloud} state={state} migrated={boot.migrated} onExport={() => exportBackup(stateRef.current)} />
        <Banner message={error} onClose={() => setError(null)} />
        <BuilderErrorBoundary onExport={() => exportBackup(stateRef.current)} onReset={() => setView('home')}>
          {section === 'tournaments' && !working && (
            <Home
              state={state}
              onResume={() => setView('tournament')}
              onCreate={(definition) => { commit(applyClubAverageToSetup({ ...stateRef.current, tournament: createTournamentInstance({ id: definition.id, definition }) })); setView('tournament'); }}
              onDiscard={() => commit({ ...stateRef.current, tournament: null })}
              onExport={() => exportBackup(stateRef.current)}
              // A restored backup has no cloud provenance: cloud sync turns
              // off until the director explicitly publishes or resumes.
              onRestore={(restored) => { commit(restored); setCloudLink(null); setError(null); setView('home'); }}
            />
          )}
          {working && inst.status === 'setup' && <SetupView inst={inst} state={state} apply={apply} applyState={applyState} onStart={() => apply((i) => startTournament(i))} />}
          {working && inst.status !== 'setup' && <RunView inst={inst} state={state} apply={apply} applyState={applyState} />}
          {view === 'series' && <SeriesOverview state={state} applyState={applyState} onOpen={(seriesId) => setView({ seriesId })} />}
          {typeof view === 'object' && view?.seriesId && <SeriesDetail key={view.seriesId} seriesId={view.seriesId} state={state} applyState={applyState} onBack={() => setView('series')} />}
        </BuilderErrorBoundary>
      </div>
    </div>
  );
};

export default TournamentBuilderApp;
