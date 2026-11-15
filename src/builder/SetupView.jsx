// Tournament setup (status === 'setup'): general settings + Series event,
// stage list and per-stage config, Rank club average, players (Series roster
// or plain), tables, Round 1 / KO seeds, Advanced Settings (collapsed).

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
import { clubAverageFromDatabaseCsv } from '../domain/eventScore.js';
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
import { PlayerPicker } from './PlayerPicker.jsx';
import { playedSlots, SERIES_CATALOG, slotDefaultsFor } from './seriesCatalog.js';

const DISCIPLINES = ['8-Ball', '9-Ball', '10-Ball'];

const GeneralPanel = ({ inst, state, apply }) => {
  const def = inst.definition;
  const set = (patch) => apply((i) => updateDefinition(i, { ...i.definition, ...patch }));
  const series = SERIES_CATALOG.find((s) => s.id === def.seriesLink?.seriesId);
  const played = def.seriesLink ? playedSlots(def.seriesLink.seriesId) : new Set();
  const finalized = def.seriesLink ? state.series[def.seriesLink.seriesId]?.results || {} : {};
  const slotLabel = (t) => {
    const name = t.name.startsWith('UNKNOWN') ? (series.slotDefaults(t.tournamentId)?.name || t.tournamentId) : t.name;
    const status = played.has(t.tournamentId) ? ' (already played — imported)' : finalized[t.tournamentId] ? ' (finalized in builder)' : '';
    return `${t.discipline} · ${name}${status}`;
  };
  // Choosing an event applies its known defaults (discipline, Rack
  // Differential, Prestige, Rank, name if empty). They stay editable.
  const chooseSlot = (v) => apply((i) => {
    const link = { ...i.definition.seriesLink, seriesTournamentId: v };
    const defaults = slotDefaultsFor(link);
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
            options={[{ value: '', label: 'No series' }, ...SERIES_CATALOG.map((s) => ({ value: s.id, label: s.definition.name }))]}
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

// Rank (Event Score) needs the club average GBR (F = field avg / club avg).
// The legacy app took it from the imported club GBR database; the same file
// (Name,GBR) can be imported here, or the average entered directly.
const ClubAveragePanel = ({ inst, apply }) => {
  const [fileError, setFileError] = useState(null);
  const adv = inst.definition.advanced;
  if (!inst.definition.stages.some((s) => s.type === 'swiss_bbs' && s.rankEnabled)) return null;
  const set = (patch) => apply((i) => updateDefinition(i, { ...i.definition, advanced: { ...i.definition.advanced, ...patch } }));
  const missing = !(adv.clubAverageGbr > 0);
  const onFile = (file) => {
    if (!file) return;
    file.text().then((text) => {
      try {
        const { average, playerCount } = clubAverageFromDatabaseCsv(text);
        set({ clubAverageGbr: average, clubAverageSource: { type: 'club_database', playerCount, fileName: file.name } });
        setFileError(null);
      } catch (e) {
        setFileError(e.message);
      }
    });
  };
  const src = adv.clubAverageSource;
  return (
    <Panel title="Rank (Event Score) · club average GBR">
      <div className={`mb-3 text-sm ${missing ? 'text-canaletto-magenta' : 'text-canaletto-lavender'}`}>
        {missing
          ? 'Required before start. Event Score multiplies by field average ÷ club average GBR. Import the club GBR database file (Name,GBR — the same file the legacy app used) or enter the club average.'
          : `Club average ${Number(adv.clubAverageGbr).toFixed(1)}${src?.type === 'club_database' ? ` · from ${src.fileName} (${src.playerCount} players)` : ' · entered manually'}`}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <Field label="Import club GBR database (.csv)"><input type="file" accept=".csv,.txt,text/csv" className="block w-full text-sm text-canaletto-cream" onChange={(e) => onFile(e.target.files?.[0])} /></Field>
        <Field label="…or club average GBR"><NumberInput aria-label="Club average GBR" step="0.1" value={adv.clubAverageGbr} onChange={(v) => set({ clubAverageGbr: v, clubAverageSource: v == null ? null : { type: 'manual' } })} /></Field>
      </div>
      {fileError && <div className="mt-2 text-sm text-canaletto-magenta">{fileError}</div>}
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
          <Field label="Club average GBR" hint="Event Score field factor — required when Rank is on (see the Rank panel)"><NumberInput step="0.1" value={adv.clubAverageGbr} onChange={(clubAverageGbr) => set({ clubAverageGbr, clubAverageSource: clubAverageGbr == null ? null : { type: 'manual' } })} /></Field>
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
      <table className="w-full text-sm">
        <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1">#</th><th>Name</th><th>Starting GBR</th>{linked && <th>Series</th>}<th>Available</th><th /></tr></thead>
        <tbody>
          {inst.participants.map((p) => (
            <tr key={p.id} className="border-t border-canaletto-border text-canaletto-cream">
              <td className="py-1.5 text-canaletto-lavender">{p.id}</td>
              <td>{p.name}</td>
              <td className="w-28"><NumberInput aria-label={`Starting GBR ${p.name}`} value={p.startingGbr} onChange={(startingGbr) => apply((i) => updateParticipant(i, p.id, { startingGbr }))} /></td>
              {linked && <td className="text-xs">{p.canonicalPlayerId ? <span className="text-canaletto-lavender" title={p.canonicalPlayerId}>✓ series player</span> : <span className="text-canaletto-magenta">not linked</span>}</td>}
              <td><Toggle checked={inst.availability[p.id] !== false} onChange={(v) => apply((i) => setAvailability(i, p.id, v))} /></td>
              <td className="text-right"><button type="button" className="text-canaletto-magenta" onClick={() => apply((i) => removeParticipant(i, p.id))}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
};

export const TablesEditor = ({ inst, apply }) => {
  const [text, setText] = useState(inst.tables.join(', '));
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex-1"><Field label="Tables" hint="Comma or line separated. Changing tables never changes existing matches."><TextInput aria-label="Tables" value={text} onChange={(e) => setText(e.target.value)} /></Field></div>
      <ActionButton variant="outline" onClick={() => apply((i) => setTables(i, text.split(/[,\n]/)))}>Save tables</ActionButton>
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
  const warnings = seriesSlotWarnings(inst.definition, slotDefaultsFor(link));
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
      <ClubAveragePanel inst={inst} apply={apply} />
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
