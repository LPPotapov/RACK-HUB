// Running / finished tournament views: Swiss operation + round transition,
// Swiss -> KO transition, KO bracket operation, final table, TournamentResult
// and Series impact preview.

import { useState } from 'react';
import { ActionButton, Panel } from '../canaletto/ui.jsx';
import {
  assignMatchTable,
  buildNativeTournamentResult,
  canFinish,
  computeFinalTable,
  confirmKoResult,
  confirmSwissResult,
  currentStage,
  currentStageDef,
  finishTournament,
  generateNextSwissRound,
  koTransitionPreview,
  reopenTournament,
  roundTransitionPreview,
  setAvailability,
  setKoMatchDraft,
  setKoSeedOrder,
  setSwissMatchDraft,
  startKoFromSwiss,
  swissStandings
} from '../application/nativeTournament.js';
import { describeScoring, koWinProbability } from '../application/koStage.js';
import { isSwissRoundComplete, isSwissStageFinished } from '../application/swissStage.js';
import { finalizeTournamentInState } from '../application/builderState.js';
import { Field, Modal, NumberInput, OrderList, Select, TextInput } from './builderUi.jsx';
import { PlayerPicker } from './PlayerPicker.jsx';
import { findSeries, historicalResultsFor, seriesImpact } from './seriesCatalog.js';
import { TablesEditor } from './SetupView.jsx';

const fmt = (n, digits = 0) => (n == null ? '—' : Number(n).toFixed(digits));

const ScoreInputs = ({ value, onChange, disabled, total, label = 'Score' }) => {
  const set = (side, v) => {
    const next = { r1: value?.r1 ?? null, r2: value?.r2 ?? null, [side]: v };
    const other = side === 'r1' ? 'r2' : 'r1';
    if (total != null && v != null && next[other] == null && v <= total) next[other] = total - v;
    onChange(next);
  };
  return (
    <div className="flex items-center gap-1">
      <div className="w-16"><NumberInput aria-label={`${label} A`} min={0} disabled={disabled} value={value?.r1} onChange={(v) => set('r1', v)} /></div>
      <span className="text-canaletto-lavender">:</span>
      <div className="w-16"><NumberInput aria-label={`${label} B`} min={0} disabled={disabled} value={value?.r2} onChange={(v) => set('r2', v)} /></div>
    </div>
  );
};

const TableSelect = ({ inst, value, onChange, disabled, label = 'Table' }) => (
  <div className="w-24">
    <Select aria-label={label} disabled={disabled} value={value || ''} onChange={onChange} options={[{ value: '', label: '—' }, ...[...new Set([...(value ? [value] : []), ...inst.tables])].map((t) => ({ value: t, label: t }))]} />
  </div>
);

// ---------------------------------------------------------------------------
// Swiss
// ---------------------------------------------------------------------------

const SwissMatchRow = ({ inst, apply, round, match, racks }) => {
  const [editing, setEditing] = useState(false);
  if (match.bye) {
    return (
      <tr className="border-t border-canaletto-border text-canaletto-cream">
        <td className="py-2 text-canaletto-lavender">—</td>
        <td colSpan={3}>{match.p1.name} <span className="text-canaletto-lavender">— bye (FREILOS)</span></td>
        <td />
      </tr>
    );
  }
  const open = !match.done || editing;
  const draft = editing ? (match.draft || { r1: match.r1, r2: match.r2 }) : match.draft;
  return (
    <tr className="border-t border-canaletto-border text-canaletto-cream">
      <td className="py-2"><TableSelect label={`Table ${match.p1.name} v ${match.p2.name}`} inst={inst} value={match.tbl} disabled={match.done} onChange={(t) => apply((i) => assignMatchTable(i, { roundNumber: round, matchId: match.id, table: t }))} /></td>
      <td className="text-right">{match.p1.name}</td>
      <td className="px-3">
        {open
          ? <ScoreInputs label={`${match.p1.name} v ${match.p2.name}`} total={racks} value={draft} onChange={(d) => apply((i) => setSwissMatchDraft(i, round, match.id, d))} />
          : <span className="font-condensed text-xl font-black text-canaletto-gold">{match.r1} : {match.r2}</span>}
      </td>
      <td>{match.p2.name}</td>
      <td className="text-right">
        {open
          ? <ActionButton disabled={draft?.r1 == null || draft?.r2 == null} onClick={() => { if (apply((i) => confirmSwissResult(i, round, match.id, draft))) setEditing(false); }}>Confirm</ActionButton>
          : <ActionButton variant="outline" onClick={() => { apply((i) => setSwissMatchDraft(i, round, match.id, { r1: match.r1, r2: match.r2 })); setEditing(true); }}>Edit</ActionButton>}
      </td>
    </tr>
  );
};

export const StandingsPanel = ({ inst, stageId }) => {
  const def = inst.definition.stages.find((s) => s.id === stageId);
  const rows = swissStandings(inst, stageId);
  const active = new Set(inst.participants.filter((p) => inst.availability[p.id] !== false).map((p) => p.id));
  return (
    <Panel title="Standings">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1">#</th><th>Player</th><th>MP</th><th>RD</th><th>PERF</th><th>GBR</th>{def.prestigeEnabled && <th>Prestige</th>}{def.rankEnabled && <th>Rank</th>}<th>G</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-canaletto-border text-canaletto-cream">
                <td className="py-1 text-canaletto-gold">{r.position}</td>
                <td>{r.name}{inst.status === 'running' && !active.has(r.id) && <span className="ml-2 text-xs text-canaletto-magenta">absent next round</span>}</td>
                <td>{r.mp}</td><td>{r.rackDifferential}</td><td>{fmt(r.avgPerf)}</td><td>{fmt(r.gbr)}</td>
                {def.prestigeEnabled && <td>{r.prestige}</td>}{def.rankEnabled && <td>{r.eventScore}</td>}<td>{r.games}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};

const SectionTitle = ({ children }) => <div className="mb-2 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">{children}</div>;

// Round transition: who plays the next round (immutable snapshot taken on
// Generate), late joins through the same player chooser, tables.
const RoundTransitionModal = ({ inst, state, apply, applyState, onClose }) => {
  const preview = roundTransitionPreview(inst);
  const [adding, setAdding] = useState(false);
  const active = preview.rows.filter((r) => r.active);
  const absent = preview.rows.filter((r) => !r.active);
  const playerRow = (r) => (
    <label key={r.id} className="flex cursor-pointer items-center justify-between gap-2 rounded border border-canaletto-border bg-canaletto-panel px-3 py-1.5 text-sm text-canaletto-cream">
      <span className="flex items-center gap-2">
        <input type="checkbox" aria-label={`Plays round ${preview.nextRound}: ${r.name}`} className="h-4 w-4 accent-canaletto-gold" checked={r.active} onChange={(e) => apply((i) => setAvailability(i, r.id, e.target.checked))} />
        {r.name}
      </span>
      <span className="text-xs text-canaletto-lavender">{r.isNew ? 'NEW' : r.active && !r.playedPreviousRound ? 'returns' : ''}</span>
    </label>
  );
  return (
    <Modal title={`Preparing Round ${preview.nextRound}`} onClose={onClose}>
      <div className="text-xs text-canaletto-lavender">Round {preview.completedRound} is complete. Untick a player who will not play Round {preview.nextRound}; they keep their results and can return later.</div>
      <div>
        <SectionTitle>Active for next round ({active.length})</SectionTitle>
        <div className="grid gap-1 sm:grid-cols-2">{active.map(playerRow)}</div>
      </div>
      <div>
        <SectionTitle>Absent next round ({absent.length})</SectionTitle>
        {absent.length ? <div className="grid gap-1 sm:grid-cols-2">{absent.map(playerRow)}</div> : <div className="text-sm text-canaletto-lavender">Nobody.</div>}
      </div>
      <div>
        <SectionTitle>New player</SectionTitle>
        {adding
          ? <PlayerPicker inst={inst} state={state} applyState={applyState} />
          : <ActionButton variant="outline" onClick={() => setAdding(true)}>+ Add Player</ActionButton>}
      </div>
      <div className="rounded border border-canaletto-border bg-canaletto-panel px-4 py-2 text-sm text-canaletto-cream">
        Active <b className="text-canaletto-gold">{preview.summary.active}</b> · Absent <b>{preview.summary.absent}</b> · New <b>{preview.summary.new}</b>
        {preview.summary.bye && <div className="mt-1 text-canaletto-gold">Odd number of active players: one BBS bye (FREILOS) will be generated.</div>}
      </div>
      <TablesEditor inst={inst} apply={apply} />
      <div className="flex justify-end gap-2">
        <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
        <ActionButton disabled={preview.summary.active < 2} onClick={() => { if (apply((i) => generateNextSwissRound(i))) onClose(); }}>
          {`Generate Round ${preview.nextRound} · ${preview.summary.active} players${preview.summary.bye ? ' + 1 bye' : ''}`}
        </ActionButton>
      </div>
    </Modal>
  );
};

const KoTransitionModal = ({ inst, apply, onClose }) => {
  const preview = koTransitionPreview(inst);
  return (
    <Modal title={`Qualifiers for ${preview.koStage.name}`} onClose={onClose}>
      <div className="text-sm text-canaletto-lavender">Top {preview.qualifiers.length} of the final Swiss standings. Review the seed order (seed 1 at the top) before the bracket is generated. After generation the field is locked.</div>
      <OrderList
        items={preview.seedOrder}
        render={(q) => <span>{q.name} <span className="text-xs text-canaletto-lavender">Swiss #{q.position} · {q.mp} MP · GBR {fmt(q.gbr)}</span></span>}
        onChange={(next) => apply((i) => setKoSeedOrder(i, preview.koStage.id, next.map((q) => q.id)))}
      />
      {preview.manuallyAdjusted && <div className="text-xs text-canaletto-magenta">Seed order manually adjusted — the order used will be recorded.</div>}
      <div className="flex justify-end gap-2">
        <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
        <ActionButton onClick={() => { if (apply((i) => startKoFromSwiss(i))) onClose(); }}>Generate KO bracket</ActionButton>
      </div>
    </Modal>
  );
};

const SwissView = ({ inst, state, apply, applyState }) => {
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  const [viewRound, setViewRound] = useState(null);
  const [modal, setModal] = useState(null);
  const round = stage.rounds[viewRound ?? stage.currentRound];
  const roundDone = isSwissRoundComplete(stage.rounds[stage.currentRound]);
  const finished = isSwissStageFinished(stage, def);
  const nextStage = inst.definition.stages[inst.currentStageIndex + 1];
  const pending = round.matches.filter((m) => !m.done && !m.bye).length;
  return (
    <div className="space-y-4">
      <Panel
        title={`${def.name} · Round ${round.number} / ${def.rounds}`}
        right={(
          <div className="flex gap-1">
            {Object.keys(stage.rounds).map(Number).map((n) => (
              <button key={n} type="button" className={`rounded px-2 py-1 font-condensed text-sm font-bold ${n === round.number ? 'bg-canaletto-gold text-black' : 'text-canaletto-lavender'}`} onClick={() => setViewRound(n === stage.currentRound ? null : n)}>R{n}</button>
            ))}
          </div>
        )}
      >
        <div className="mb-2 text-xs text-canaletto-lavender">{def.scoring.racks} racks · {round.activePlayerIds.length} active in this round · {pending} open</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1">Table</th><th className="text-right">Player A</th><th className="px-3">Score</th><th>Player B</th><th /></tr></thead>
            <tbody>{round.matches.map((m) => <SwissMatchRow key={m.id} inst={inst} apply={apply} round={round.number} match={m} racks={def.scoring.racks} />)}</tbody>
          </table>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          {!finished && <ActionButton disabled={!roundDone} onClick={() => setModal('round')}>Generate next round</ActionButton>}
          {finished && nextStage && <ActionButton onClick={() => setModal('ko')}>Proceed to {nextStage.name}</ActionButton>}
          {finished && !nextStage && <ActionButton disabled={!canFinish(inst)} onClick={() => apply((i) => finishTournament(i, { finishedAt: new Date().toISOString() }))}>Finish tournament</ActionButton>}
        </div>
      </Panel>
      <StandingsPanel inst={inst} stageId={def.id} />
      {modal === 'round' && <RoundTransitionModal inst={inst} state={state} apply={apply} applyState={applyState} onClose={() => setModal(null)} />}
      {modal === 'ko' && <KoTransitionModal inst={inst} apply={apply} onClose={() => setModal(null)} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// KO
// ---------------------------------------------------------------------------

const KoMatchCard = ({ inst, apply, match, scoring }) => {
  // A correction of a confirmed KO match is edited locally (confirmed
  // matches carry no draft) and only applied on Confirm.
  const [correction, setCorrection] = useState(null);
  const editing = correction != null;
  const ready = match.p1 && match.p2;
  const open = ready && (!match.done || editing);
  const draft = editing ? correction : match.draft;
  const pct = koWinProbability(match, inst.definition.advanced.d);
  const slot = (s, side) => (s
    ? <div className={`flex justify-between ${match.done && match.winnerPlayerId === s.playerId ? 'text-canaletto-gold' : ''}`}><span><span className="text-canaletto-lavender">({s.seed})</span> {s.name}</span><span className="text-xs text-canaletto-lavender">{s.gbr}{pct != null && ` · ${Math.round((side === 1 ? pct : 1 - pct) * 100)}%`}</span></div>
    : <div className="text-canaletto-lavender">TBD</div>);
  return (
    <div className="space-y-2 rounded border border-canaletto-border bg-canaletto-panel p-3 text-sm text-canaletto-cream">
      <div className="flex items-center justify-between text-xs text-canaletto-lavender">
        <span>Match {match.matchNumber}</span>
        {ready && <TableSelect label={`Table match ${match.matchNumber}`} inst={inst} value={match.tbl} disabled={match.done} onChange={(t) => apply((i) => assignMatchTable(i, { matchId: match.id, table: t }))} />}
      </div>
      {slot(match.p1, 1)}
      {slot(match.p2, 2)}
      {match.done && !editing && <div className="font-condensed text-lg font-black text-canaletto-gold">{match.r1} : {match.r2}</div>}
      {open && <ScoreInputs label={`Match ${match.matchNumber}`} total={scoring.mode === 'fixed_racks' ? scoring.racks : null} value={draft} onChange={(d) => (editing ? setCorrection(d) : apply((i) => setKoMatchDraft(i, match.id, d)))} />}
      {open && <ActionButton disabled={draft?.r1 == null || draft?.r2 == null} onClick={() => { if (apply((i) => confirmKoResult(i, match.id, draft))) setCorrection(null); }}>Confirm</ActionButton>}
      {editing && <button type="button" className="ml-2 text-xs text-canaletto-lavender underline" onClick={() => setCorrection(null)}>Cancel</button>}
      {match.done && !editing && inst.status === 'running' && <button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => setCorrection({ r1: match.r1, r2: match.r2 })}>Correct</button>}
    </div>
  );
};

export const KoBracket = ({ inst, apply, stageId }) => {
  const stage = inst.stages[stageId];
  return (
    <div className="grid gap-4 overflow-x-auto" style={{ gridTemplateColumns: `repeat(${stage.rounds.length}, minmax(14rem, 1fr))` }}>
      {stage.rounds.map((r) => (
        <div key={r.number} className="space-y-3">
          <div className="font-condensed text-lg font-black uppercase text-canaletto-gold">{r.name}</div>
          {r.matches.map((m) => <KoMatchCard key={m.id} inst={inst} apply={apply} match={m} scoring={stage.scoring} />)}
        </div>
      ))}
    </div>
  );
};

const KoView = ({ inst, apply }) => {
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  return (
    <Panel title={`${def.name} · ${describeScoring(def.scoring)}`} right={stage.status === 'complete' && <ActionButton onClick={() => apply((i) => finishTournament(i, { finishedAt: new Date().toISOString() }))}>Finish tournament</ActionButton>}>
      <div className="mb-3 text-xs text-canaletto-lavender">Field locked · seed order {stage.seedOrder.map((id) => inst.participants.find((p) => p.id === id).name).join(', ')}</div>
      <KoBracket inst={inst} apply={apply} stageId={def.id} />
    </Panel>
  );
};

// ---------------------------------------------------------------------------
// Result / Series preview
// ---------------------------------------------------------------------------

const FinalizePanel = ({ inst, state, applyState, date, setDate }) => {
  const link = inst.definition.seriesLink;
  const series = link && findSeries(link.seriesId);
  const existing = link && state.series[link.seriesId]?.results?.[link.seriesTournamentId];
  const lastCorrection = (inst.corrections || []).at(-1);
  const [reason, setReason] = useState(lastCorrection?.reason || '');
  const [correcting, setCorrecting] = useState(false);
  const now = () => new Date().toISOString();

  if (inst.finalization) {
    return (
      <Panel title="Finalized">
        <div className="space-y-3 text-sm text-canaletto-cream">
          <div>
            Finalized {inst.finalization.finalizedAt.slice(0, 16).replace('T', ' ')} · event date {inst.finalization.date}
            {link && existing && <> · in <b>{series?.definition.name}</b> as revision {existing.revision}</>}.
            {' '}Results are locked.
          </div>
          {!correcting
            ? <ActionButton variant="outline" onClick={() => setCorrecting(true)}>Correct finalized tournament…</ActionButton>
            : (
              <div className="space-y-2 rounded border border-canaletto-magenta/60 p-3">
                <div className="text-xs text-canaletto-lavender">Reopens the last stage for score corrections. {link ? 'The series keeps the current finalized result until you finalize again and confirm Replace.' : ''}</div>
                <Field label="Reason for the correction"><TextInput aria-label="Correction reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <div className="flex gap-2">
                  <ActionButton variant="danger" disabled={!reason.trim()} onClick={() => applyState((s) => ({ ...s, tournament: reopenTournament(s.tournament, { reason, startedAt: now() }) }))}>Reopen for correction</ActionButton>
                  <ActionButton variant="outline" onClick={() => setCorrecting(false)}>Cancel</ActionButton>
                </div>
              </div>
            )}
        </div>
      </Panel>
    );
  }

  const finalize = (mode) => applyState((s) => finalizeTournamentInState(s, { date, finalizedAt: now(), historicalResults: link ? historicalResultsFor(link.seriesId) : {}, mode, reason }));
  return (
    <Panel title="Finalize tournament">
      <div className="space-y-3 text-sm text-canaletto-cream">
        <div className="w-48"><Field label="Event date (YYYY-MM-DD)"><TextInput aria-label="Event date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
        {link
          ? <div className="text-canaletto-lavender">Finalizing locks the results and adds this tournament to <b className="text-canaletto-cream">{series?.definition.name}</b> (event {link.seriesTournamentId}). The series standings below are then the active standings.</div>
          : <div className="text-canaletto-lavender">Finalizing locks the results.</div>}
        {existing
          ? (
            <div className="space-y-2 rounded border border-canaletto-magenta/60 p-3">
              <div>This series event already has a finalized result (revision {existing.revision}, {existing.finalizedAt.slice(0, 10)}). Replacing it changes awarded series standings.</div>
              <Field label="Reason for replacing"><TextInput aria-label="Replace reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <ActionButton variant="danger" disabled={!reason.trim()} onClick={() => finalize('replace')}>Replace series result</ActionButton>
            </div>
          )
          : <ActionButton onClick={() => finalize('add')}>{link ? 'Finalize & add to series' : 'Finalize tournament'}</ActionButton>}
        <div>
          <button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => applyState((s) => ({ ...s, tournament: reopenTournament(s.tournament, { startedAt: now() }) }))}>Reopen to correct a score</button>
        </div>
      </div>
    </Panel>
  );
};

const ResultView = ({ inst, state, apply, applyState }) => {
  const [dateDraft, setDate] = useState((inst.finishedAt || new Date().toISOString()).slice(0, 10));
  const date = inst.finalization?.date || dateDraft;
  const table = computeFinalTable(inst);
  let result = null;
  let resultError = null;
  try { result = buildNativeTournamentResult(inst, { date }); } catch (e) { resultError = e.message; }
  const link = inst.definition.seriesLink;
  const impact = result ? seriesImpact(link, result, link ? state.series[link.seriesId] : null) : [];
  const swiss = inst.definition.stages.find((s) => s.type === 'swiss_bbs');
  const ko = inst.definition.stages.find((s) => s.type === 'ko');
  const finalized = !!inst.finalization;
  return (
    <div className="space-y-4">
      <FinalizePanel inst={inst} state={state} applyState={applyState} date={dateDraft} setDate={setDate} />
      <Panel title="Final table">
        <table className="w-full text-sm">
          <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1">Place</th><th>Player</th><th>MP</th>{swiss?.prestigeEnabled && <th>Prestige</th>}{swiss?.rankEnabled && <th>Rank</th>}{ko && <th>KO</th>}<th>GBR</th></tr></thead>
          <tbody>
            {table.map((r) => (
              <tr key={r.participant.id} className="border-t border-canaletto-border text-canaletto-cream">
                <td className="py-1 text-canaletto-gold">{r.placement}</td><td>{r.participant.name}</td><td>{r.matchPoints}</td>
                {swiss?.prestigeEnabled && <td>{r.prestige}</td>}{swiss?.rankEnabled && <td>{r.eventScore}</td>}
                {ko && <td className="text-xs text-canaletto-lavender">{r.koWins != null ? (r.placement === 1 ? 'Champion' : r.koEliminatedIn) : '—'}</td>}
                <td>{fmt(r.startingGbr)} → {fmt(r.finalGbr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      {ko && inst.stages[ko.id] && <Panel title="Bracket"><KoBracket inst={inst} apply={apply} stageId={ko.id} /></Panel>}
      {swiss && inst.stages[swiss.id] && <StandingsPanel inst={inst} stageId={swiss.id} />}
      {impact.map(({ competition, before, after }) => (
        <Panel key={competition.id} title={`${finalized ? 'Series standings' : 'Series impact preview'} · ${competition.name}`}>
          <div className="mb-2 text-xs text-canaletto-lavender">
            {after.complete ? (finalized ? 'Competition complete' : 'Competition complete with this result') : `Provisional — waiting for ${after.missingTournamentIds.length} more event(s)`}
            {after.unmappedPlayers.length > 0 && <span className="text-canaletto-magenta"> · players without a series id: {after.unmappedPlayers.map((u) => u.player).join(', ')}</span>}
          </div>
          <table className="w-full text-sm">
            <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1">Pos</th><th>Player</th><th>Total</th><th>This event</th><th>Events</th><th>Award</th></tr></thead>
            <tbody>
              {after.rows.slice(0, 15).map((r) => {
                const prev = before.rows.find((b) => b.playerKey === r.playerKey);
                return (
                  <tr key={r.playerKey} className="border-t border-canaletto-border text-canaletto-cream">
                    <td className="py-1 text-canaletto-gold">{r.position}</td><td>{r.player}</td><td>{r.total}</td>
                    <td className="text-canaletto-lavender">{prev ? `+${r.total - prev.total}${prev.position !== r.position ? ` (was #${prev.position})` : ''}` : 'new'}</td>
                    <td>{r.events}</td><td className="text-canaletto-gold">{r.title || r.medal || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      ))}
      <Panel title="TournamentResult">
        {resultError
          ? <div className="text-sm text-canaletto-magenta">{resultError}</div>
          : <textarea readOnly className="h-72 w-full rounded border border-canaletto-border bg-canaletto-bg p-3 font-mono text-xs text-canaletto-cream" value={JSON.stringify(result, null, 2)} />}
      </Panel>
    </div>
  );
};

export const RunView = ({ inst, state, apply, applyState }) => {
  if (inst.status === 'complete') return <ResultView inst={inst} state={state} apply={apply} applyState={applyState} />;
  const def = currentStageDef(inst);
  const correction = (inst.corrections || []).at(-1);
  return (
    <div className="space-y-4">
      {correction && (
        <div className="rounded border border-canaletto-magenta/60 bg-canaletto-magenta/10 px-4 py-3 text-sm text-canaletto-cream">
          Correction in progress — {correction.reason}. The series keeps revision {correction.previousFinalization.revision} until this tournament is finished and finalized again (Replace).
        </div>
      )}
      {def.type === 'swiss_bbs' ? <SwissView inst={inst} state={state} apply={apply} applyState={applyState} /> : <KoView inst={inst} apply={apply} />}
      <Panel title="Tables"><TablesEditor inst={inst} apply={apply} /></Panel>
    </div>
  );
};
