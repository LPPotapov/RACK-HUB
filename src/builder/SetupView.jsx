// Tournament setup (status === 'setup'): general settings + Series event,
// stage list and per-stage config, Club Database (PHASE 4C: always visible —
// it is the player/GBR source, not a Rank feature), Rank club average,
// players, tables, Round 1 / KO seeds, Advanced Settings (collapsed).

import { useState } from 'react';
import { ActionButton, Panel } from '../canaletto/ui.jsx';
import {
  removeParticipant,
  setAvailability,
  setManualSeeds,
  setTables,
  updateDefinition,
  updateParticipant,
  validateForStart
} from '../application/nativeTournament.js';
import { applyClubAverageToSetup, clearClubDatabaseInState, isSeriesUsable, loadClubDatabaseInState } from '../application/builderState.js';
import { parseClubDatabaseCsv } from '../domain/eventScore.js';
import {
  addKoStage,
  addSwissStage,
  applySeriesSlotDefaults,
  KO_BRACKET_SIZES,
  KO_SEEDING_LABEL,
  RANKING_SYSTEMS,
  removeStage,
  ROUND1_SEEDING_LABEL,
  seriesSlotWarnings,
  updateStage
} from '../domain/tournamentDefinition.js';
import { ErrorList, Field, NumberInput, OrderList, Select, TextInput, Toggle, WarningList } from './builderUi.jsx';
import { GBR_SOURCE_LABEL, PlayerPicker } from './PlayerPicker.jsx';
import { findSeries, playedSlots, seriesEntries, slotDefaultsFor, slotDisplayName } from './seriesCatalog.js';

const DISCIPLINES = ['8-Ball', '9-Ball', '10-Ball'];

const GeneralPanel = ({ inst, state, apply }) => {
  const def = inst.definition;
  const set = (patch) => apply((i) => updateDefinition(i, { ...i.definition, ...patch }));
  const series = def.seriesLink ? findSeries(def.seriesLink.seriesId, state) : null;
  const usable = seriesEntries(state).filter((s) => isSeriesUsable(s.definition) || s.id === def.seriesLink?.seriesId);
  const played = def.seriesLink ? playedSlots(def.seriesLink.seriesId) : new Set();
  const finalized = def.seriesLink ? state.series[def.seriesLink.seriesId]?.results || {} : {};
  const slotLabel = (t) => {
    const name = slotDisplayName(series, t);
    const status = played.has(t.tournamentId) ? ' (already played — imported)' : finalized[t.tournamentId] ? ' (finalized in builder)' : '';
    return `${t.discipline} · ${name}${status}`;
  };
  // Choosing an event applies its known defaults (discipline, Rack
  // Differential, Prestige, Rank, name if empty). They stay editable.
  const chooseSlot = (v) => apply((i) => {
    const link = { ...i.definition.seriesLink, seriesTournamentId: v };
    const defaults = slotDefaultsFor(link, state);
    const applied = applySeriesSlotDefaults({ ...i.definition, seriesLink: link }, defaults);
    return updateDefinition(i, { ...applied, name: i.definition.name || defaults?.name || '' });
  });
  return (
    <Panel title="General">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Series (optional)">
          <Select
            aria-label="Series"
            value={def.seriesLink?.seriesId || ''}
            onChange={(v) => set({ seriesLink: v ? { seriesId: v, seriesTournamentId: '' } : null })}
            options={[{ value: '', label: 'No series' }, ...usable.map((s) => ({ value: s.id, label: s.definition.name }))]}
          />
        </Field>
        {series && (
          <Field label="Series event" hint="Sets the event defaults: discipline, Rack Differential order, Prestige and Rank.">
            <Select
              aria-label="Series event"
              value={def.seriesLink.seriesTournamentId}
              onChange={chooseSlot}
              options={[{ value: '', label: 'Choose event…' }, ...series.definition.tournaments.map((t) => ({ value: t.tournamentId, label: slotLabel(t) }))]}
            />
          </Field>
        )}
        <Field label="Tournament name"><TextInput aria-label="Tournament name" value={def.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. VM 2026 8-Ball Part 2" /></Field>
        <Field label="Discipline">
          <Select aria-label="Discipline" value={def.discipline} onChange={(v) => set({ discipline: v })} options={[{ value: '', label: 'Choose…' }, ...DISCIPLINES.map((d) => ({ value: d, label: d }))]} />
        </Field>
      </div>
      {series && def.seriesLink?.seriesTournamentId && (
        <div className="mt-3 text-xs text-canaletto-lavender">
          Feeds: {series.definition.competitions.filter((c) => c.tournamentIds.includes(def.seriesLink.seriesTournamentId)).map((c) => c.name).join(' · ')}
        </div>
      )}
    </Panel>
  );
};

const ScoringEditor = ({ scoring, onChange, allowRace }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    <Field label="Scoring mode">
      <Select
        value={scoring.mode}
        disabled={!allowRace}
        onChange={(mode) => onChange(mode === 'race_to' ? { mode, raceTo: 7 } : { mode, racks: allowRace ? 9 : 6 })}
        options={[{ value: 'fixed_racks', label: 'Fixed racks' }, ...(allowRace ? [{ value: 'race_to', label: 'Race to' }] : [])]}
      />
    </Field>
    {scoring.mode === 'fixed_racks'
      ? <Field label="Racks per match"><NumberInput min={1} value={scoring.racks} onChange={(racks) => onChange({ ...scoring, racks })} /></Field>
      : <Field label="Race to"><NumberInput min={1} value={scoring.raceTo} onChange={(raceTo) => onChange({ ...scoring, raceTo })} /></Field>}
  </div>
);

const SwissStageEditor = ({ stage, next, onChange }) => (
  <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Rounds"><NumberInput min={1} value={stage.rounds} onChange={(rounds) => onChange({ rounds })} /></Field>
      <Field label="Round 1 seeding">
        <Select value={stage.round1Seeding} onChange={(round1Seeding) => onChange({ round1Seeding })} options={Object.entries(ROUND1_SEEDING_LABEL).map(([value, label]) => ({ value, label: value === 'cross_gbr' ? `${label} (default)` : label }))} />
      </Field>
    </div>
    <ScoringEditor scoring={stage.scoring} allowRace={false} onChange={(scoring) => onChange({ scoring })} />
    <div className="flex flex-wrap gap-6">
      <Toggle label="Prestige enabled" checked={stage.prestigeEnabled} onChange={(prestigeEnabled) => onChange({ prestigeEnabled })} />
      <Toggle label="Rank (Event Score) enabled" checked={stage.rankEnabled} onChange={(rankEnabled) => onChange({ rankEnabled })} />
    </div>
    {next
      ? <Field label={`Advance to ${next.name}`} hint="Top N of the final Swiss standings. Must equal the KO bracket size."><NumberInput min={1} value={stage.advancement?.count} onChange={(count) => onChange({ advancement: { type: 'top_n', count } })} /></Field>
      : <div className="text-xs text-canaletto-lavender">Advancement: none (final stage)</div>}
  </div>
);

const KoStageEditor = ({ stage, fromStage, onChange }) => (
  <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Bracket size">
        <Select value={String(stage.bracketSize)} onChange={(v) => onChange({ bracketSize: Number(v) })} options={KO_BRACKET_SIZES.map((n) => ({ value: String(n), label: `${n} players` }))} />
      </Field>
      <Field label="Seeding">
        <Select
          value={stage.seeding}
          onChange={(seeding) => onChange({ seeding })}
          options={Object.entries(KO_SEEDING_LABEL).filter(([v]) => (fromStage ? v === 'stage_placement' : v !== 'stage_placement')).map(([value, label]) => ({ value, label }))}
        />
      </Field>
    </div>
    <ScoringEditor scoring={stage.scoring} allowRace onChange={(scoring) => onChange({ scoring })} />
    <div className="text-xs text-canaletto-lavender">
      Entrants: {fromStage ? `top ${stage.bracketSize} of ${fromStage.name}, seeded by final placement (reviewable before the bracket is generated)` : 'tournament player registry'}
      {stage.scoring.mode === 'fixed_racks' && ' · fixed racks must be an odd number so every match has a winner'}
      {' · KO stages produce no Prestige/Rank'}
    </div>
  </div>
);

const FormatPanel = ({ inst, apply }) => {
  const def = inst.definition;
  const edit = (fn) => apply((i) => updateDefinition(i, fn(i.definition)));
  const hasSwiss = def.stages.some((s) => s.type === 'swiss_bbs');
  const hasKo = def.stages.some((s) => s.type === 'ko');
  return (
    <Panel title="Format">
      <div className="space-y-4">
        {def.stages.length === 0 && <div className="text-sm text-canaletto-lavender">No stages yet. Add a Swiss/BBS stage, a KO stage, or both (Swiss → KO).</div>}
        {def.stages.map((stage, i) => (
          <div key={stage.id} className="rounded border border-canaletto-border bg-canaletto-bg p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="font-condensed text-lg font-black uppercase text-canaletto-cream">
                <span className="text-canaletto-gold">Stage {i + 1}</span> · {stage.type === 'ko' ? 'KO' : 'Swiss/BBS'}
              </div>
              <ActionButton variant="danger" onClick={() => edit((d) => removeStage(d, stage.id))}>Remove</ActionButton>
            </div>
            {stage.type === 'swiss_bbs'
              ? <SwissStageEditor stage={stage} next={def.stages[i + 1]} onChange={(patch) => edit((d) => updateStage(d, stage.id, patch))} />
              : (
                <KoStageEditor
                  stage={stage}
                  fromStage={stage.entrantSource?.type === 'stage' ? def.stages.find((s) => s.id === stage.entrantSource.stageId) : null}
                  onChange={(patch) => edit((d) => {
                    let next = updateStage(d, stage.id, patch);
                    const src = next.stages.find((s) => s.id === stage.entrantSource?.stageId);
                    if (patch.bracketSize && src) next = updateStage(next, src.id, { advancement: { type: 'top_n', count: patch.bracketSize } });
                    return next;
                  })}
                />
              )}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {!hasSwiss && !hasKo && <ActionButton variant="outline" onClick={() => edit(addSwissStage)}>+ Add Swiss/BBS Stage</ActionButton>}
          {!hasKo && <ActionButton variant="outline" onClick={() => edit(addKoStage)}>+ Add KO Stage</ActionButton>}
        </div>
      </div>
    </Panel>
  );
};

// CLUB DATABASE (PHASE 4C) — the imported current club roster (Name,GBR, the
// same file the legacy app used). Independent of Rank: it feeds player
// selection and starting GBR. Rank only USES its integer average.
// Stored once per browser (BuilderState.clubDatabase), so every tournament
// can use it.
export const ClubDatabasePanel = ({ state, applyState }) => {
  const [fileError, setFileError] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const db = state.clubDatabase;
  const onFile = (file) => {
    if (!file) return;
    file.text().then((text) => {
      try {
        const parsed = parseClubDatabaseCsv(text);
        // Duplicate names must be fixed in the file — never first-row-wins.
        if (parsed.duplicates.length) {
          setFileError(`Not loaded — the same player appears more than once: ${parsed.duplicates.map((d) => `${d.name} (lines ${d.lines.join(', ')})`).join('; ')}. Fix the file and load it again.`);
          return;
        }
        applyState((s) => loadClubDatabaseInState(s, { parsed, fileName: file.name, importedAt: new Date().toISOString() }));
        setFileError(null);
      } catch (e) {
        setFileError(e.message);
      }
    });
  };
  const missingGbr = db ? db.players.filter((p) => p.gbr == null).length : 0;
  return (
    <Panel title="Club Database">
      <div className="space-y-3 text-sm">
        {db
          ? (
            <div className="text-canaletto-cream">
              Loaded: <b className="text-canaletto-gold" data-testid="club-db-count">{db.players.length} players</b>
              <span className="text-canaletto-lavender"> · {db.fileName || 'club database'} · imported {String(db.importedAt).slice(0, 10)}</span>
              {db.average != null && <span className="text-canaletto-lavender"> · club average GBR <b className="text-canaletto-cream" data-testid="club-db-average">{db.average}</b></span>}
              {missingGbr > 0 && <div className="text-xs text-canaletto-magenta">{missingGbr} player(s) without a valid GBR in the file — enter their starting GBR when adding them.</div>}
              {db.invalidGbr?.length > 0 && <div className="text-xs text-canaletto-magenta">Invalid GBR values ignored: {db.invalidGbr.map((x) => `${x.name} “${x.value}” (line ${x.line})`).join('; ')}.</div>}
            </div>
          )
          : <div className="text-canaletto-lavender">No club database loaded. Load the club GBR file (Name,GBR) to choose club players with their current GBR.</div>}
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center rounded border border-canaletto-gold/70 px-4 py-2 font-condensed text-sm font-bold uppercase tracking-wider text-canaletto-gold hover:bg-canaletto-gold/10">
            {db ? 'Load newer club database' : 'Load club database'}
            <input type="file" aria-label="Club database file" accept=".csv,.txt,text/csv" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {db && (confirmClear
            ? <ActionButton variant="danger" onClick={() => { applyState(clearClubDatabaseInState); setConfirmClear(false); }}>Click again to unload</ActionButton>
            : <button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => setConfirmClear(true)}>Unload</button>)}
        </div>
        {fileError && <div className="text-canaletto-magenta">{fileError}</div>}
      </div>
    </Panel>
  );
};

// Rank (Event Score) needs the club average GBR (F = field avg / club avg):
// the club database's mean GBR rounded once to a whole number, or a whole
// number entered here. Never a silent factor 1.
const ClubAveragePanel = ({ inst, state, apply, applyState }) => {
  const adv = inst.definition.advanced;
  if (!inst.definition.stages.some((s) => s.type === 'swiss_bbs' && s.rankEnabled)) return null;
  const set = (patch) => apply((i) => updateDefinition(i, { ...i.definition, advanced: { ...i.definition.advanced, ...patch } }));
  const missing = !(adv.clubAverageGbr > 0);
  const src = adv.clubAverageSource;
  const db = state.clubDatabase;
  const differs = db?.average != null && adv.clubAverageGbr !== db.average;
  return (
    <Panel title="Rank (Event Score) · club average GBR">
      <div className={`mb-3 text-sm ${missing ? 'text-canaletto-magenta' : 'text-canaletto-lavender'}`}>
        {missing
          ? 'Required before start. Event Score multiplies by field average ÷ club average GBR. Load the club database above or enter the club average as a whole number.'
          : <>Club average <b className="text-canaletto-cream" data-testid="club-average">{adv.clubAverageGbr}</b>{src?.type === 'club_database' ? ` · from ${src.fileName || 'the club database'} (${src.playerCount} GBR values, rounded)` : ' · entered manually'}</>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <Field label="Club average GBR (whole number)">
          <NumberInput aria-label="Club average GBR" step="1" value={adv.clubAverageGbr} onChange={(v) => set({ clubAverageGbr: v == null ? null : Math.round(v), clubAverageSource: v == null ? null : { type: 'manual' } })} />
        </Field>
        {differs && <ActionButton variant="outline" onClick={() => applyState((s) => applyClubAverageToSetup({ ...s, tournament: { ...s.tournament, definition: { ...s.tournament.definition, advanced: { ...s.tournament.definition.advanced, clubAverageSource: null } } } }))}>Use club database average ({db.average})</ActionButton>}
      </div>
    </Panel>
  );
};

const AdvancedPanel = ({ inst, apply }) => {
  const [open, setOpen] = useState(false);
  const adv = inst.definition.advanced;
  const set = (patch) => apply((i) => updateDefinition(i, { ...i.definition, advanced: { ...i.definition.advanced, ...patch } }));
  return (
    <div className="rounded border border-canaletto-border bg-canaletto-panel">
      <button type="button" className="flex w-full items-center justify-between px-4 py-3 font-condensed text-lg font-black uppercase tracking-wide text-canaletto-cream" onClick={() => setOpen(!open)}>
        Advanced Settings <span className="text-canaletto-gold">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="grid gap-3 border-t border-canaletto-border p-4 sm:grid-cols-3">
          <Field label="GBR scale d" hint="Expected-score scale (default 330)"><NumberInput value={adv.d} onChange={(d) => set({ d })} /></Field>
          <Field label="K match (k_m)"><NumberInput value={adv.k_m} onChange={(k_m) => set({ k_m })} /></Field>
          <Field label="K racks (k_r)"><NumberInput value={adv.k_r} onChange={(k_r) => set({ k_r })} /></Field>
          <Field label="Prestige per round"><NumberInput value={adv.rp_per_round} onChange={(rp_per_round) => set({ rp_per_round })} /></Field>
          <Field label="Prestige per MP"><NumberInput value={adv.rp_per_mp} onChange={(rp_per_mp) => set({ rp_per_mp })} /></Field>
          <Field label="Prestige GBR-gain multiplier"><NumberInput step="0.01" value={adv.rp_elo_multiplier} onChange={(rp_elo_multiplier) => set({ rp_elo_multiplier })} /></Field>
          <Field label="Standings order" hint="A series event sets this automatically">
            <Select value={adv.ranking_system} onChange={(ranking_system) => set({ ranking_system })} options={RANKING_SYSTEMS.map((v) => ({ value: v, label: v === 'racks' ? 'Rack Differential (MP → RD → PERF)' : 'Classic (MP → PERF)' }))} />
          </Field>
          <Field label="KO race-to GBR weight" hint="Canaletto KO method (0–1, default 0.5)"><NumberInput step="0.05" value={adv.koGbrWeight} onChange={(koGbrWeight) => set({ koGbrWeight })} /></Field>
        </div>
      )}
    </div>
  );
};

const PlayersPanel = ({ inst, state, apply, applyState }) => {
  const linked = !!inst.definition.seriesLink;
  return (
    <Panel title={`Players (${inst.participants.length})`}>
      <div className="mb-4"><PlayerPicker inst={inst} state={state} applyState={applyState} /></div>
      {inst.participants.length > 0 && (
        <div className="space-y-1">
          {inst.participants.map((p) => (
            <div key={p.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-2 text-sm text-canaletto-cream sm:grid-cols-[1fr_7rem_auto_auto]">
              <div className="min-w-0">
                <div className="font-semibold">{p.name}</div>
                <div className="text-xs text-canaletto-lavender">
                  Starting GBR source: {GBR_SOURCE_LABEL[p.startingGbrSource] || 'Entered manually'}
                  {linked && (p.canonicalPlayerId ? ' · series player' : <span className="text-canaletto-magenta"> · not linked</span>)}
                </div>
              </div>
              <div className="row-start-2 sm:row-start-auto"><NumberInput aria-label={`Starting GBR ${p.name}`} value={p.startingGbr} onChange={(startingGbr) => apply((i) => updateParticipant(i, p.id, { startingGbr, startingGbrSource: 'manual' }))} /></div>
              <div className="row-start-2 sm:row-start-auto"><Toggle label="plays" checked={inst.availability[p.id] !== false} onChange={(v) => apply((i) => setAvailability(i, p.id, v))} /></div>
              <button type="button" className="text-right text-xs font-bold uppercase text-canaletto-magenta" onClick={() => apply((i) => removeParticipant(i, p.id))}>Remove</button>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
};

// TABLES (PHASE 4C): one field per table. The number of fields follows the
// likely need — ceil(active players / 2) simultaneous matches — and never
// drops below the tables already entered (a smaller field removes nothing).
// New fields start blank; the director types any label ("3", "Billard 1",
// "Stream Table"). "Number empty fields" fills blanks with unused numbers
// only on request. Spare tables can be added manually.
export const suggestedTableCount = (inst) => Math.ceil(inst.participants.filter((p) => inst.availability[p.id] !== false).length / 2);

export const TablesEditor = ({ inst, apply }) => {
  const [spare, setSpare] = useState(0);
  const [drafts, setDrafts] = useState({});
  const suggested = suggestedTableCount(inst);
  const base = Math.max(inst.tables.length, suggested, 1);
  const rows = base + spare;
  const valueAt = (i) => (i in drafts ? drafts[i] : (inst.tables[i] ?? ''));
  const commit = (i) => {
    if (!(i in drafts)) return;
    const list = Array.from({ length: rows }, (_, j) => valueAt(j));
    if (apply((x) => setTables(x, list))) {
      setDrafts((d) => { const n = { ...d }; delete n[i]; return n; });
      if (i >= base && String(drafts[i]).trim()) setSpare((s) => Math.max(0, s - 1));
    }
  };
  const numberBlanks = () => {
    const list = Array.from({ length: rows }, (_, j) => String(valueAt(j)).trim());
    const used = new Set(list.filter(Boolean));
    let n = 1;
    const filled = list.map((v) => {
      if (v) return v;
      while (used.has(String(n))) n += 1;
      used.add(String(n));
      return String(n);
    });
    if (apply((x) => setTables(x, filled))) { setDrafts({}); setSpare(0); }
  };
  const blanks = Array.from({ length: rows }, (_, j) => valueAt(j)).filter((v) => !String(v).trim()).length;
  return (
    <div className="space-y-3">
      <div className="text-xs text-canaletto-lavender">
        {suggested > 0 ? `${suggested} table${suggested > 1 ? 's' : ''} needed for ${suggested * 2 - 1}–${suggested * 2} active players. ` : ''}
        Labels are free text. Changing tables never changes a match already on a table.
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: rows }, (_, i) => (
          <label key={i} className="flex items-center gap-2 rounded border border-canaletto-border bg-canaletto-panel2 px-2 py-1.5">
            <span className="w-14 shrink-0 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">Table {i + 1}</span>
            <input
              type="text"
              aria-label={`Table ${i + 1}`}
              className="w-full min-w-0 rounded border border-canaletto-border bg-canaletto-panel px-2 py-1 text-sm text-canaletto-cream focus:border-canaletto-gold focus:outline-none"
              value={valueAt(i)}
              placeholder="—"
              onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))}
              onBlur={() => commit(i)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <ActionButton variant="outline" onClick={() => setSpare((s) => s + 1)}>+ Spare table</ActionButton>
        {blanks > 0 && <ActionButton variant="outline" onClick={numberBlanks}>Number empty fields</ActionButton>}
      </div>
    </div>
  );
};

const SeedPanel = ({ inst, apply }) => {
  const first = inst.definition.stages[0];
  if (!first) return null;
  const manual = (first.type === 'swiss_bbs' && first.round1Seeding === 'manual') || (first.type === 'ko' && first.seeding === 'manual');
  if (!manual) return null;
  const available = inst.participants.filter((p) => inst.availability[p.id] !== false);
  const stored = (inst.manualSeeds[first.id] || []).filter((id) => available.some((p) => p.id === id));
  const order = [...stored, ...available.map((p) => p.id).filter((id) => !stored.includes(id))];
  const items = order.map((id) => available.find((p) => p.id === id));
  return (
    <Panel title={first.type === 'ko' ? 'KO manual seeds' : 'Round 1 manual seeds'}>
      <div className="mb-2 text-xs text-canaletto-lavender">{first.type === 'ko' ? 'Seed 1 at the top; the bracket uses the standard seed layout.' : 'Round 1 pairs #1 v #2, #3 v #4, …'}</div>
      <OrderList items={items} render={(p) => `${p.name} (${p.startingGbr})`} onChange={(next) => apply((i) => setManualSeeds(i, first.id, next.map((p) => p.id)))} />
      {stored.length !== order.length && <ActionButton className="mt-2" variant="outline" onClick={() => apply((i) => setManualSeeds(i, first.id, order))}>Use this order</ActionButton>}
    </Panel>
  );
};

// Blocking/advisory checks that need the Series catalog or the builder
// state (the pure validateForStart() cannot see them).
const seriesStartErrors = (inst) => {
  const link = inst.definition.seriesLink;
  if (!link?.seriesTournamentId) return [];
  return playedSlots(link.seriesId).has(link.seriesTournamentId) ? ['This series event already holds an imported historical result. Choose the event this tournament is for.'] : [];
};

const seriesStartWarnings = (inst, state) => {
  const link = inst.definition.seriesLink;
  if (!link?.seriesTournamentId) return [];
  const warnings = seriesSlotWarnings(inst.definition, slotDefaultsFor(link, state));
  const existing = state.series[link.seriesId]?.results?.[link.seriesTournamentId];
  if (existing) warnings.push(`This series event already has a finalized builder result (revision ${existing.revision}). Finalizing this tournament will require an explicit Replace.`);
  return warnings;
};

export const SetupView = ({ inst, state, apply, applyState, onStart }) => {
  const [confirmWarnings, setConfirmWarnings] = useState(false);
  const errors = [...validateForStart(inst).errors, ...seriesStartErrors(inst)];
  const warnings = seriesStartWarnings(inst, state);
  const start = () => {
    if (warnings.length && !confirmWarnings) { setConfirmWarnings(true); return; }
    onStart();
  };
  return (
    <div className="space-y-4">
      <GeneralPanel inst={inst} state={state} apply={apply} />
      <FormatPanel inst={inst} apply={apply} />
      <ClubDatabasePanel state={state} applyState={applyState} />
      <ClubAveragePanel inst={inst} state={state} apply={apply} applyState={applyState} />
      <PlayersPanel inst={inst} state={state} apply={apply} applyState={applyState} />
      <Panel title="Tables"><TablesEditor inst={inst} apply={apply} /></Panel>
      <SeedPanel inst={inst} apply={apply} />
      <AdvancedPanel inst={inst} apply={apply} />
      <WarningList title="Series compatibility" warnings={warnings} />
      <ErrorList errors={errors} />
      <div className="flex justify-end">
        <ActionButton disabled={errors.length > 0} onClick={start}>{confirmWarnings && warnings.length ? `Start anyway (${warnings.length} warning${warnings.length > 1 ? 's' : ''})` : 'Start tournament'}</ActionButton>
      </div>
    </div>
  );
};
