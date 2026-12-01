// TOURNAMENT SERIES area of the director app (PHASE 4C).
//
// UI over the existing generic SeriesDefinition and Series engine:
//   - edits go through application/seriesEditor.js and are stored with
//     saveSeriesDefinitionInState() (BuilderState.seriesDefinitions);
//   - standings come from application/seriesStandings.js via
//     seriesCatalog.seriesStandingsFor() — nothing is recomputed here;
//   - historical results are never touched by an edit.
// Internal ids (series, slots, competitions, players) are never shown.

import { useEffect, useRef, useState } from 'react';
import { ActionButton, Panel } from '../canaletto/ui.jsx';
import { BUILT_IN_SERIES, effectiveSeriesDefinition, saveSeriesDefinitionInState, SERIES_PROTECTED } from '../application/builderState.js';
import {
  addSeriesCompetition,
  addSeriesSlot,
  competitionForm,
  createNewSeries,
  moveSeriesSlot,
  removeSeriesCompetition,
  removeSeriesSlot,
  restoreSeriesSlot,
  SERIES_DISCIPLINES,
  SERIES_METRICS,
  seriesProgress,
  updateSeriesCompetition,
  updateSeriesGeneral,
  updateSeriesSlot,
  validateSeriesForEditor
} from '../application/seriesEditor.js';
import { ErrorList, Field, Select, TextInput, Toggle } from './builderUi.jsx';
import { competitionStatusLine, competitionTabs, podiumStyleFor, selectCompetition, seriesStatusLabel } from './seriesPresentation.js';
import { activeResultsFor, findSeries, historicalResultsFor, playedSlots, seriesEntries, seriesStandingsFor, slotDisplayName } from './seriesCatalog.js';

const Tab = ({ active, onClick, children }) => (
  <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`shrink-0 rounded px-3 py-1.5 font-condensed text-sm font-bold uppercase tracking-wider ${active ? 'bg-canaletto-gold text-black' : 'border border-canaletto-border text-canaletto-lavender hover:text-canaletto-cream'}`}>{children}</button>
);

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export const SeriesOverview = ({ state, applyState, onOpen }) => {
  const [name, setName] = useState('');
  const [season, setSeason] = useState('');
  const [creating, setCreating] = useState(false);
  const entries = seriesEntries(state);
  const create = () => {
    let createdId = null;
    const ok = applyState((s) => {
      const def = createNewSeries({ name, season }, seriesEntries(s).map((e) => e.id));
      createdId = def.id;
      return saveSeriesDefinitionInState(s, def, { historicalResults: {} });
    });
    if (ok) { setName(''); setSeason(''); setCreating(false); onOpen(createdId); }
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        {entries.map((e) => {
          const progress = seriesProgress(e.definition, activeResultsFor(e.id, state));
          const { valid } = validateSeriesForEditor(e.definition);
          return (
            <button key={e.id} type="button" onClick={() => onOpen(e.id)} className="rounded border border-canaletto-border bg-canaletto-panel p-4 text-left transition hover:border-canaletto-gold">
              <div className="font-condensed text-2xl font-black uppercase tracking-wide text-canaletto-cream">{e.definition.name}</div>
              <div className="mt-1 text-sm text-canaletto-lavender">{[e.definition.season, `${progress.played}/${progress.total} tournaments played`, `${e.definition.competitions.length} competitions`].filter(Boolean).join(' · ')}</div>
              <div className={`mt-2 font-condensed text-xs font-bold uppercase tracking-widest ${!valid ? 'text-canaletto-magenta' : progress.complete ? 'text-canaletto-gold' : 'text-canaletto-violet'}`}>
                {!valid ? 'Draft — incomplete configuration' : seriesStatusLabel(progress.complete)}
              </div>
            </button>
          );
        })}
      </div>
      <Panel title="New Tournament Series">
        {creating
          ? (
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
              <Field label="Series name"><TextInput aria-label="New series name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Club League 2027" /></Field>
              <Field label="Season / year"><TextInput aria-label="New series season" value={season} onChange={(e) => setSeason(e.target.value)} placeholder="2027" /></Field>
              <ActionButton onClick={create}>Create series</ActionButton>
            </div>
          )
          : <ActionButton variant="outline" onClick={() => setCreating(true)}>+ New Tournament Series</ActionButton>}
      </Panel>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

const slotStatus = (seriesId, state, slotId) => {
  if (playedSlots(seriesId).has(slotId)) return { label: 'Result imported', tone: 'text-canaletto-gold', hasResult: true };
  if (state.series?.[seriesId]?.results?.[slotId]) return { label: 'Finalized in builder', tone: 'text-canaletto-gold', hasResult: true };
  return { label: 'Not played yet', tone: 'text-canaletto-lavender', hasResult: false };
};

const GeneralTab = ({ entry, edit }) => {
  const def = entry.definition;
  const [name, setName] = useState(def.name);
  const [season, setSeason] = useState(def.season || '');
  return (
    <Panel title="General">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <Field label="Series name"><TextInput aria-label="Series name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Season / year"><TextInput aria-label="Series season" value={season} onChange={(e) => setSeason(e.target.value)} /></Field>
        <ActionButton disabled={name === def.name && season === (def.season || '')} onClick={() => edit((d) => updateSeriesGeneral(d, { name, season }))}>Save</ActionButton>
      </div>
      <div className="mt-3 text-xs text-canaletto-lavender">
        Titles are awarded per competition (Competitions tab), e.g. “Master of the Joe’s” for position 1 once the competition is complete.
      </div>
    </Panel>
  );
};

const SlotRow = ({ entry, state, slot, index, count, edit }) => {
  const [name, setName] = useState(slotDisplayName(entry, slot));
  const status = slotStatus(entry.id, state, slot.tournamentId);
  return (
    <div className="space-y-2 rounded border border-canaletto-border bg-canaletto-panel2 p-3" data-testid="series-slot">
      <div className="grid gap-2 sm:grid-cols-[2rem_2fr_1fr_auto] sm:items-center">
        <span className="font-condensed text-lg font-black text-canaletto-gold">{index + 1}</span>
        <TextInput aria-label={`Tournament ${index + 1} name`} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name !== slotDisplayName(entry, slot)) edit((d) => updateSeriesSlot(d, slot.tournamentId, { name })); }} />
        <Select aria-label={`Tournament ${index + 1} discipline`} value={slot.discipline} onChange={(discipline) => edit((d) => updateSeriesSlot(d, slot.tournamentId, { discipline }))} options={[...new Set([...SERIES_DISCIPLINES, slot.discipline])].map((v) => ({ value: v, label: v }))} />
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Move up" disabled={index === 0} className="px-2 text-canaletto-lavender disabled:opacity-30" onClick={() => edit((d) => moveSeriesSlot(d, slot.tournamentId, -1))}>▲</button>
          <button type="button" aria-label="Move down" disabled={index === count - 1} className="px-2 text-canaletto-lavender disabled:opacity-30" onClick={() => edit((d) => moveSeriesSlot(d, slot.tournamentId, 1))}>▼</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className={`font-condensed font-bold uppercase tracking-widest ${status.tone}`}>{status.label}</span>
        <button type="button" className={status.hasResult ? 'text-canaletto-lavender underline' : 'text-canaletto-magenta underline'} onClick={() => edit((d) => removeSeriesSlot(d, slot.tournamentId))}>
          {status.hasResult ? 'Remove slot with result…' : 'Remove'}
        </button>
      </div>
    </div>
  );
};

const TournamentsTab = ({ entry, state, edit }) => {
  const def = entry.definition;
  const [name, setName] = useState('');
  const [discipline, setDiscipline] = useState(SERIES_DISCIPLINES[0]);
  return (
    <Panel title={`Tournaments (${def.tournaments.length})`}>
      <div className="space-y-2">
        {def.tournaments.map((t, i) => <SlotRow key={`${t.tournamentId}:${t.name}`} entry={entry} state={state} slot={t} index={i} count={def.tournaments.length} edit={edit} />)}
        {def.tournaments.length === 0 && <div className="text-sm text-canaletto-lavender">No tournaments yet.</div>}
      </div>
      {(def.removedTournaments || []).length > 0 && (
        <div className="mt-4 space-y-1">
          <div className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">Removed tournaments</div>
          {def.removedTournaments.map((r) => (
            <div key={r.slot.tournamentId} className="flex items-center justify-between gap-2 rounded border border-dashed border-canaletto-border px-3 py-2 text-sm text-canaletto-lavender" data-testid="removed-slot">
              <span>{slotDisplayName(entry, r.slot)} ({r.slot.discipline}){slotStatus(entry.id, state, r.slot.tournamentId).hasResult ? ' · result kept' : ''}</span>
              <button type="button" className="text-canaletto-gold underline" onClick={() => edit((d) => restoreSeriesSlot(d, r.slot.tournamentId))}>Restore</button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4 grid gap-3 rounded border border-dashed border-canaletto-border p-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <Field label="New tournament"><TextInput aria-label="New tournament name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 9-Ball Part 3" /></Field>
        <Field label="Discipline"><Select aria-label="New tournament discipline" value={discipline} onChange={setDiscipline} options={SERIES_DISCIPLINES.map((v) => ({ value: v, label: v }))} /></Field>
        <ActionButton variant="outline" onClick={() => { if (edit((d) => addSeriesSlot(d, { name, discipline }))) setName(''); }}>+ Add tournament</ActionButton>
      </div>
    </Panel>
  );
};

const CompetitionForm = ({ entry, initial, onSave, onCancel, saveLabel }) => {
  const [form, setForm] = useState(initial);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const def = entry.definition;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Competition name"><TextInput aria-label="Competition name" value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Counts">
          <Select aria-label="Competition metric" value={form.metric} onChange={(metric) => set({ metric })} options={Object.entries(SERIES_METRICS).map(([value, m]) => ({ value, label: `${m.label} · sum${m.order === 'asc' ? ' (lower is better)' : ''}` }))} />
        </Field>
      </div>
      <div>
        <div className="mb-1 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">Tournaments</div>
        <div className="grid gap-1 sm:grid-cols-2">
          {def.tournaments.map((t) => (
            <Toggle
              key={t.tournamentId}
              label={`${slotDisplayName(entry, t)} (${t.discipline})`}
              checked={form.slotIds.includes(t.tournamentId)}
              onChange={(on) => set({ slotIds: on ? [...form.slotIds, t.tournamentId] : form.slotIds.filter((id) => id !== t.tournamentId) })}
            />
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Toggle label="Top 3 medals (Gold / Silver / Bronze)" checked={form.medals} onChange={(medals) => set({ medals })} />
        <div className="w-64"><Field label="Title for position 1 (optional)"><TextInput aria-label="Competition title" value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field></div>
      </div>
      <div className="text-xs text-canaletto-lavender">Method: sum over the ticked tournaments. Medals and title are awarded once every ticked tournament has a result.</div>
      <div className="flex gap-2">
        <ActionButton onClick={() => onSave(form)}>{saveLabel}</ActionButton>
        {onCancel && <ActionButton variant="outline" onClick={onCancel}>Cancel</ActionButton>}
      </div>
    </div>
  );
};

const CompetitionCard = ({ entry, competition, edit }) => {
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const form = competitionForm(competition);
  const names = competition.tournamentIds.map((id) => entry.definition.tournaments.find((t) => t.tournamentId === id)).filter(Boolean).map((t) => slotDisplayName(entry, t));
  const awards = [form.title && `${form.title} (position 1)`, form.medals && 'Top 3 medals'].filter(Boolean).join(' · ') || 'no awards';
  return (
    <div className="rounded border border-canaletto-border bg-canaletto-panel2 p-3" data-testid="series-competition">
      {editing
        ? <CompetitionForm entry={entry} initial={form} saveLabel="Save competition" onCancel={() => setEditing(false)} onSave={(f) => { if (edit((d) => updateSeriesCompetition(d, competition.id, f))) setEditing(false); }} />
        : (
          <div className="space-y-1 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="font-condensed text-lg font-black uppercase text-canaletto-cream">{competition.name}</div>
              <div className="flex shrink-0 gap-3 text-xs">
                <button type="button" className="text-canaletto-gold underline" onClick={() => setEditing(true)}>Edit</button>
                {confirmRemove
                  ? <button type="button" className="font-bold text-canaletto-magenta underline" onClick={() => edit((d) => removeSeriesCompetition(d, competition.id))}>Click again to remove</button>
                  : <button type="button" className="text-canaletto-lavender underline" onClick={() => setConfirmRemove(true)}>Remove</button>}
              </div>
            </div>
            <div className="text-canaletto-lavender">Counts <b className="text-canaletto-cream">{SERIES_METRICS[form.metric].label}</b> · sum · {awards}</div>
            <div className="text-xs text-canaletto-lavender">Tournaments: {names.join(' · ') || '—'}</div>
          </div>
        )}
    </div>
  );
};

const CompetitionsTab = ({ entry, edit }) => {
  const [adding, setAdding] = useState(false);
  return (
    <Panel title={`Competitions (${entry.definition.competitions.length})`}>
      <div className="space-y-2">
        {entry.definition.competitions.map((c) => <CompetitionCard key={`${c.id}:${JSON.stringify(c)}`} entry={entry} competition={c} edit={edit} />)}
        {entry.definition.competitions.length === 0 && <div className="text-sm text-canaletto-lavender">No competitions yet.</div>}
      </div>
      <div className="mt-4 rounded border border-dashed border-canaletto-border p-3">
        {adding
          ? <CompetitionForm entry={entry} initial={{ name: '', slotIds: [], metric: 'rank', medals: true, title: '' }} saveLabel="Add competition" onCancel={() => setAdding(false)} onSave={(f) => { if (edit((d) => addSeriesCompetition(d, f))) setAdding(false); }} />
          : <ActionButton variant="outline" onClick={() => setAdding(true)}>+ Add competition</ActionButton>}
      </div>
    </Panel>
  );
};

// PHASE 4D: one competition at a time, chosen from tabs generated from the
// Series definition (configured order). Podium colors only for medals the
// Series engine awarded (seriesPresentation.podiumStyleFor).
const StandingsTab = ({ entry, state, selectedId, onSelect }) => {
  const all = seriesStandingsFor(entry.id, state);
  const tabBar = useRef(null);
  const shownId = selectCompetition(all, selectedId)?.competition.id;
  useEffect(() => {
    // Keep the active competition tab visible in the scrollable tab bar (phones).
    const el = tabBar.current?.querySelector('[aria-selected="true"]');
    if (el && tabBar.current) tabBar.current.scrollLeft = el.offsetLeft - tabBar.current.offsetLeft - 8;
  }, [shownId]);
  if (all.length === 0) return <Panel title="Standings"><div className="text-sm text-canaletto-lavender">No competitions configured.</div></Panel>;
  const tabs = competitionTabs(all);
  const current = selectCompetition(all, selectedId);
  const { competition, standings } = current;
  const status = competitionStatusLine(competition, standings);
  return (
    <div className="space-y-3">
      <div ref={tabBar} className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Competitions" data-testid="competition-tabs">
        {tabs.map((t) => (
          <Tab key={t.id} active={t.id === competition.id} onClick={() => onSelect(t.id)}>{t.name}</Tab>
        ))}
      </div>
      <Panel
        title={competition.name}
        right={<span data-testid="competition-status" className={`font-condensed text-xs font-bold uppercase tracking-widest ${standings.complete ? 'text-canaletto-gold' : 'text-canaletto-violet'}`}>{status.text}</span>}
      >
        <div className="mb-2 text-xs text-canaletto-lavender" data-testid={`series-standings-${competition.id}`}>
          {status.played}/{status.total} events · {SERIES_METRICS[competitionForm(competition).metric].label} · sum
          {standings.complete && standings.rows.some((r) => r.title || r.medal) && <> · {standings.rows.filter((r) => r.title || r.medal).map((r) => `${r.title || r.medal}: ${r.player}`).join(' · ')}</>}
        </div>
        {standings.rows.length === 0
          ? <div className="text-sm text-canaletto-lavender">No results yet.</div>
          : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[22rem] text-sm">
                <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1 pl-2 pr-2">Pos</th><th>Player</th><th className="text-right">Total</th><th className="text-right">Events</th><th className="pl-3">Award</th></tr></thead>
                <tbody>
                  {standings.rows.map((r) => {
                    const podium = podiumStyleFor(standings, r);
                    return (
                      <tr
                        key={r.playerKey}
                        data-medal={podium?.kind === 'medal' ? podium.medal : undefined}
                        data-title={podium?.kind === 'title' ? podium.title : undefined}
                        className="border-t border-canaletto-border text-canaletto-cream"
                        style={podium ? { boxShadow: `inset 3px 0 0 ${podium.color}`, backgroundColor: `${podium.color}14` } : undefined}
                      >
                        <td className="py-1 pl-2 pr-2 font-condensed font-black text-canaletto-gold" style={podium ? { color: podium.color } : undefined}>{r.position}</td>
                        <td className={podium ? 'font-bold' : ''} style={podium ? { color: podium.color } : undefined}>{r.player}</td>
                        <td className="text-right">{r.total}</td>
                        <td className="text-right">{r.events}</td>
                        <td className="whitespace-nowrap pl-3 font-bold text-canaletto-gold" style={podium ? { color: podium.color } : undefined}>
                          {podium && <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ backgroundColor: podium.color }} />}
                          {[r.title, r.medal].filter(Boolean).join(' · ')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Panel>
    </div>
  );
};

export const SeriesDetail = ({ seriesId, state, applyState, onBack }) => {
  const [tab, setTab] = useState('general');
  const [competitionId, setCompetitionId] = useState(null); // selected standings tab, kept across sections
  const [pending, setPending] = useState(null); // { next, message } — destructive edit awaiting a reason
  const [reason, setReason] = useState('');
  const entry = findSeries(seriesId, state);
  if (!entry) return <Panel title="Series not found"><ActionButton variant="outline" onClick={onBack}>Back</ActionButton></Panel>;
  const historicalResults = historicalResultsFor(seriesId);
  const save = (next, destructive = null) => applyState((s) => saveSeriesDefinitionInState(s, next, { historicalResults, destructive, at: new Date().toISOString() }));
  // Every edit: current definition -> pure editor command -> the save seam.
  // A destructive edit (protected by the seam) opens the confirmation below
  // instead of being applied.
  const edit = (fn) => {
    let next;
    try { next = fn(effectiveSeriesDefinition(state, seriesId)); } catch (e) { return applyState(() => { throw e; }); }
    try {
      saveSeriesDefinitionInState(state, next, { historicalResults });
    } catch (e) {
      if (e.code === SERIES_PROTECTED) { setPending({ next, message: e.message }); setReason(''); return false; }
    }
    return save(next);
  };
  const confirmDestructive = () => { if (save(pending.next, { reason })) setPending(null); };
  const changeLog = entry.definition.changeLog || [];
  const { errors } = validateSeriesForEditor(entry.definition);
  const progress = seriesProgress(entry.definition, activeResultsFor(seriesId, state));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <button type="button" className="text-xs text-canaletto-lavender underline" onClick={onBack}>← All series</button>
          <div className="font-condensed text-3xl font-black uppercase tracking-tight text-canaletto-cream">{entry.definition.name}</div>
          <div className="text-sm text-canaletto-lavender">{[entry.definition.season, `${progress.played}/${progress.total} tournaments played`].filter(Boolean).join(' · ')}</div>
        </div>
        {entry.builtIn && entry.edited && <button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => edit(() => ({ ...BUILT_IN_SERIES[seriesId](), removedTournaments: [] }))}>Restore original configuration</button>}
      </div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {[['general', 'General'], ['tournaments', 'Tournaments'], ['competitions', 'Competitions'], ['standings', 'Standings']].map(([k, label]) => <Tab key={k} active={tab === k} onClick={() => setTab(k)}>{label}</Tab>)}
      </div>
      {errors.length > 0 && (
        <div>
          <ErrorList title="Configuration incomplete" errors={errors} />
          <div className="mt-1 text-xs text-canaletto-lavender">A series with open problems is saved as a draft and cannot be chosen for a tournament yet.</div>
        </div>
      )}
      {pending && (
        <div className="space-y-2 rounded border border-canaletto-magenta/70 bg-canaletto-magenta/10 p-3 text-sm text-canaletto-cream" data-testid="destructive-confirm">
          <div className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-magenta">Destructive change</div>
          <div>{pending.message}</div>
          <div className="text-xs text-canaletto-lavender">Result data is never deleted; the reason is stored in the series change log.</div>
          <Field label="Reason"><TextInput aria-label="Destructive change reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex gap-2">
            <ActionButton variant="danger" disabled={!reason.trim()} onClick={confirmDestructive}>Apply destructive change</ActionButton>
            <ActionButton variant="outline" onClick={() => setPending(null)}>Cancel</ActionButton>
          </div>
        </div>
      )}
      {tab === 'general' && <GeneralTab key={`${entry.definition.name}:${entry.definition.season}`} entry={entry} edit={edit} />}
      {tab === 'tournaments' && <TournamentsTab entry={entry} state={state} edit={edit} />}
      {tab === 'competitions' && <CompetitionsTab entry={entry} edit={edit} />}
      {tab === 'standings' && <StandingsTab entry={entry} state={state} selectedId={competitionId} onSelect={setCompetitionId} />}
      {changeLog.length > 0 && (
        <Panel title="Change log">
          <ul className="space-y-1 text-xs text-canaletto-lavender" data-testid="series-change-log">
            {changeLog.map((c) => <li key={c.revision}>#{c.revision} · {String(c.at || '').slice(0, 16).replace('T', ' ')} · {c.targetName}: {c.action.replace(/_/g, ' ')} — <span className="text-canaletto-cream">{c.reason}</span></li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
};
