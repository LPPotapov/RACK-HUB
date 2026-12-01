// Running / finished tournament views (PHASE 4/4B/4C): Swiss operation with
// per-round tabs + RESULTS, round transition and Reset Round, Swiss -> KO
// transition, KO bracket operation, final standings and Series impact.

import { useState } from 'react';
import { ActionButton, Panel, PlayerBlock } from '../canaletto/ui.jsx';
import {
  assignMatchTable,
  buildNativeTournamentResult,
  canFinish,
  computeParticipantResultTable,
  confirmKoResult,
  confirmSwissResult,
  currentStage,
  currentStageDef,
  finishTournament,
  generateNextSwissRound,
  koTransitionPreview,
  nextRoundByePreview,
  reopenTournament,
  resetCurrentSwissRound,
  roundTransitionPreview,
  setAvailability,
  setKoMatchDraft,
  setKoSeedOrder,
  setSwissMatchDraft,
  startKoFromSwiss,
  swissPairingReview,
  swissStandings
} from '../application/nativeTournament.js';
import { describeScoring, koWinProbability } from '../application/koStage.js';
import { isSwissRoundComplete, isSwissStageFinished } from '../application/swissStage.js';
import { finalizeTournamentInState } from '../application/builderState.js';
import { Field, Modal, OrderList, TextInput } from './builderUi.jsx';
import { PlayerPicker } from './PlayerPicker.jsx';
import { findSeries, historicalResultsFor, seriesImpact, slotDisplayName } from './seriesCatalog.js';
import { TablesEditor } from './SetupView.jsx';
import { SwissMatchCard, TableChoice } from './SwissMatchCard.jsx';
import { EditPairingsModal, PairingNotice } from './EditPairingsModal.jsx';

const fmt = (n, digits = 0) => (n == null ? '—' : Number(n).toFixed(digits));
const signed = (n) => (n > 0 ? `+${n}` : `${n}`);

const SectionTitle = ({ children }) => <div className="mb-2 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">{children}</div>;

// ---------------------------------------------------------------------------
// Swiss standings table (round snapshot or live RESULTS)
// ---------------------------------------------------------------------------

const SwissStandingsTable = ({ inst, stageId, throughRound = null, showAbsent = false, testId }) => {
  const def = inst.definition.stages.find((s) => s.id === stageId);
  const rows = swissStandings(inst, stageId, { throughRound });
  const active = new Set(inst.participants.filter((p) => inst.availability[p.id] !== false).map((p) => p.id));
  return (
    <div className="overflow-x-auto" data-testid={testId}>
      <table className="w-full min-w-[30rem] text-sm">
        <thead>
          <tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender">
            <th className="py-1 pr-2">#</th><th>Player</th><th className="text-right">MP</th><th className="text-right">RD</th><th className="text-right">Perf</th><th className="text-right">GBR</th>
            {def.prestigeEnabled && <th className="text-right">Prestige</th>}{def.rankEnabled && <th className="text-right">Rank</th>}<th className="pr-1 text-right">G</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-canaletto-border text-canaletto-cream">
              <td className="py-1.5 pr-2 font-condensed text-base font-black text-canaletto-gold">{r.position}</td>
              <td className="font-semibold">{r.name}{showAbsent && inst.status === 'running' && !active.has(r.id) && <span className="ml-2 text-xs font-normal text-canaletto-magenta">absent next round</span>}</td>
              <td className="text-right">{r.mp}</td>
              <td className={`text-right font-bold ${r.rackDifferential > 0 ? 'text-canaletto-gold' : 'text-canaletto-lavender'}`}>{signed(r.rackDifferential)}</td>
              <td className="text-right">{fmt(r.avgPerf)}</td>
              <td className="text-right">{fmt(r.gbr)}</td>
              {def.prestigeEnabled && <td className="text-right">{r.prestige}</td>}
              {def.rankEnabled && <td className="text-right">{r.eventScore ?? '—'}</td>}
              <td className="pr-1 text-right text-canaletto-lavender">{r.games}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Round transition (next round) and Reset Round
// ---------------------------------------------------------------------------

const RoundTransitionModal = ({ inst, state, apply, applyState, onClose }) => {
  const preview = roundTransitionPreview(inst);
  const [adding, setAdding] = useState(false);
  const active = preview.rows.filter((r) => r.active);
  const absent = preview.rows.filter((r) => !r.active);
  let bye = null;
  try { bye = nextRoundByePreview(inst); } catch { bye = null; }
  const playerRow = (r) => (
    <label key={r.id} className="flex cursor-pointer items-center justify-between gap-2 rounded border border-canaletto-border bg-canaletto-panel px-3 py-2 text-sm text-canaletto-cream">
      <span className="flex items-center gap-2">
        <input type="checkbox" aria-label={`Plays round ${preview.nextRound}: ${r.name}`} className="h-5 w-5 accent-canaletto-gold" checked={r.active} onChange={(e) => apply((i) => setAvailability(i, r.id, e.target.checked))} />
        {r.name}
      </span>
      <span className="text-xs text-canaletto-lavender">{r.isNew ? 'NEW' : r.active && !r.playedPreviousRound ? 'returns' : ''}</span>
    </label>
  );
  return (
    <Modal title={`Preparing Round ${preview.nextRound}`} onClose={onClose}>
      <div className="text-xs text-canaletto-lavender">
        {preview.completedRound > 0 ? `Round ${preview.completedRound} is complete. ` : ''}Untick a player who will not play Round {preview.nextRound}; they keep their results and can return later. Absent is never a bye.
      </div>
      <div>
        <SectionTitle>Active for Round {preview.nextRound} ({active.length})</SectionTitle>
        <div className="grid gap-1 sm:grid-cols-2">{active.map(playerRow)}</div>
      </div>
      <div>
        <SectionTitle>Absent ({absent.length})</SectionTitle>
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
        {bye && (
          <div className="mt-1 text-canaletto-violet" data-testid="bye-preview">
            Odd field: the bye (FREILOS, +1 MP) goes to <b className="text-canaletto-cream">{bye.name}</b>
            {bye.rule === 'primary' ? ' — lowest-ranked eligible player (no previous bye, not new this round).' : ' — every player is new or already had a bye; fewest previous byes, then lowest standing.'}
          </div>
        )}
      </div>
      <div>
        <SectionTitle>Tables</SectionTitle>
        <TablesEditor inst={inst} apply={apply} />
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
        <ActionButton disabled={preview.summary.active < 2} onClick={() => { if (apply((i) => generateNextSwissRound(i))) onClose(); }}>
          {`Generate Round ${preview.nextRound} · ${preview.summary.active} players${preview.summary.bye ? ' + 1 bye' : ''}`}
        </ActionButton>
      </div>
    </Modal>
  );
};

const ResetRoundModal = ({ inst, round, apply, onClose, onDone }) => {
  const results = round.matches.filter((m) => m.done && !m.bye).length;
  const toSetup = round.number === 1;
  return (
    <Modal title={`Reset Round ${round.number}?`} onClose={onClose}>
      <div className="space-y-2 text-sm text-canaletto-cream">
        <div>Deletes the Round {round.number} pairings{results ? <> and <b className="text-canaletto-magenta">{results} confirmed result{results > 1 ? 's' : ''}</b></> : ''}. GBR, Prestige, Rank and standings return to {toSetup ? 'the starting values' : `the state after Round ${round.number - 1}`}; {toSetup ? 'nothing else changes' : 'earlier rounds stay exactly as they are'}.</div>
        <div className="text-canaletto-lavender">Players, availability and tables are kept. {toSetup ? 'You return to setup and can start again.' : `You return to “Preparing Round ${round.number}” to adjust and regenerate.`}</div>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <ActionButton variant="outline" onClick={onClose}>Keep Round {round.number}</ActionButton>
        <ActionButton variant="danger" onClick={() => { if (apply((i) => resetCurrentSwissRound(i, { confirmed: true }))) onDone(toSetup); }}>
          {results ? `Reset Round ${round.number} and delete ${results} result${results > 1 ? 's' : ''}` : `Reset Round ${round.number}`}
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

// ---------------------------------------------------------------------------
// Swiss operation: round tabs R1..Rn (+ frozen standings) and RESULTS (live)
// ---------------------------------------------------------------------------

const TabButton = ({ active, onClick, children, testId }) => (
  <button
    type="button"
    data-testid={testId}
    onClick={onClick}
    className={`shrink-0 rounded px-3 py-1.5 font-condensed text-sm font-bold uppercase tracking-wider transition ${active ? 'bg-canaletto-gold text-black' : 'border border-canaletto-border text-canaletto-lavender hover:text-canaletto-cream'}`}
  >
    {children}
  </button>
);

const SwissView = ({ inst, state, apply, applyState }) => {
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  const [tab, setTab] = useState(null); // null = current round, number = round, 'results'
  const [modal, setModal] = useState(null);
  const current = stage.currentRound;
  const viewing = tab === 'results' ? null : (tab ?? current);
  const round = viewing != null ? stage.rounds[viewing] : null;
  const roundDone = isSwissRoundComplete(stage.rounds[current]);
  const finished = isSwissStageFinished(stage, def);
  const nextStage = inst.definition.stages[inst.currentStageIndex + 1];
  const d = inst.definition.advanced.d;
  const reseed = swissPairingReview(inst, current).reseed;

  return (
    <div className="space-y-4">
      <div className="flex gap-1 overflow-x-auto pb-1" role="tablist">
        {Object.keys(stage.rounds).map(Number).sort((a, b) => a - b).map((n) => (
          <TabButton key={n} testId={`tab-round-${n}`} active={viewing === n} onClick={() => setTab(n === current ? null : n)}>Round {n}</TabButton>
        ))}
        <TabButton testId="tab-results" active={tab === 'results'} onClick={() => setTab('results')}>Results</TabButton>
      </div>

      {round && (
        <>
          <Panel
            title={`${def.name} · Round ${round.number} / ${def.rounds}`}
            right={<span className="hidden text-xs text-canaletto-lavender sm:inline">{def.scoring.racks} racks · {round.activePlayerIds.length} players</span>}
          >
            <div className="mb-3 text-xs text-canaletto-lavender">
              {round.matches.filter((m) => !m.done && !m.bye).length} open · {round.matches.filter((m) => m.done && !m.bye).length} confirmed{round.number !== current ? ' · earlier round (results can still be corrected)' : ''}
            </div>
            <PairingNotice inst={inst} roundNumber={round.number} />
            <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
              {round.matches.map((m) => (
                <SwissMatchCard
                  key={m.id}
                  match={m}
                  d={d}
                  tables={inst.tables}
                  editable={stage.status === 'running'}
                  onDraft={(draft) => apply((i) => setSwissMatchDraft(i, round.number, m.id, draft))}
                  onConfirm={(draft) => apply((i) => confirmSwissResult(i, round.number, m.id, draft))}
                  onTable={(t) => apply((i) => assignMatchTable(i, { roundNumber: round.number, matchId: m.id, table: t }))}
                />
              ))}
            </div>
            {round.number === current && (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <ActionButton variant="danger" onClick={() => setModal('reset')}>Reset Round {current}</ActionButton>
                  <ActionButton variant="outline" disabled={!reseed.allowed} onClick={() => setModal('edit')}>Edit Pairings</ActionButton>
                  {!reseed.allowed && <span className="text-xs text-canaletto-lavender" data-testid="reseed-blocked">{reseed.reason}</span>}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  {!finished && <ActionButton disabled={!roundDone} onClick={() => setModal('round')}>{roundDone ? `Prepare Round ${current + 1}` : 'Confirm every match to continue'}</ActionButton>}
                  {finished && nextStage && <ActionButton onClick={() => setModal('ko')}>Proceed to {nextStage.name}</ActionButton>}
                  {finished && !nextStage && <ActionButton disabled={!canFinish(inst)} onClick={() => apply((i) => finishTournament(i, { finishedAt: new Date().toISOString() }))}>Finish tournament</ActionButton>}
                </div>
              </div>
            )}
          </Panel>
          <Panel title={`Standings after Round ${round.number}`} right={<span className="text-xs text-canaletto-lavender">{isSwissRoundComplete(round) ? 'frozen' : 'updating — round in progress'}</span>}>
            <SwissStandingsTable inst={inst} stageId={def.id} throughRound={round.number} testId={`standings-round-${round.number}`} />
          </Panel>
        </>
      )}

      {tab === 'results' && (
        <Panel title="Results · current standings" right={<span className="text-xs text-canaletto-lavender">all confirmed results so far</span>}>
          <SwissStandingsTable inst={inst} stageId={def.id} showAbsent testId="standings-results" />
        </Panel>
      )}

      {modal === 'round' && <RoundTransitionModal inst={inst} state={state} apply={apply} applyState={applyState} onClose={() => setModal(null)} />}
      {modal === 'reset' && (
        <ResetRoundModal
          inst={inst}
          round={stage.rounds[current]}
          apply={apply}
          onClose={() => setModal(null)}
          onDone={(toSetup) => { setTab(null); setModal(toSetup ? null : 'round'); }}
        />
      )}
      {modal === 'ko' && <KoTransitionModal inst={inst} apply={apply} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditPairingsModal inst={inst} round={stage.rounds[current]} apply={apply} onClose={() => setModal(null)} />}
    </div>
  );
};

// ---------------------------------------------------------------------------
// KO
// ---------------------------------------------------------------------------

const KoScoreInputs = ({ value, onChange, label }) => {
  const set = (side, raw) => {
    const t = String(raw).trim();
    const n = t === '' ? null : Number(t);
    onChange({ r1: value?.r1 ?? null, r2: value?.r2 ?? null, [side]: Number.isFinite(n) ? n : null });
  };
  const box = (side, aria) => (
    <input type="number" inputMode="numeric" min={0} aria-label={aria} value={value?.[side] ?? ''} placeholder="–" onChange={(e) => set(side, e.target.value)}
      className="h-11 w-14 rounded border border-canaletto-border bg-canaletto-panel text-center font-condensed text-xl font-black text-canaletto-cream focus:border-canaletto-gold focus:outline-none" />
  );
  return <div className="flex items-center justify-center gap-1">{box('r1', `${label} A`)}<span className="text-canaletto-lavender">:</span>{box('r2', `${label} B`)}</div>;
};

const KoMatchCard = ({ inst, apply, match, scoring }) => {
  // A correction of a confirmed KO match is edited locally and only applied on Confirm.
  const [correction, setCorrection] = useState(null);
  const editing = correction != null;
  const ready = match.p1 && match.p2;
  const open = ready && inst.status === 'running' && (!match.done || editing);
  const draft = editing ? correction : match.draft;
  const pct = koWinProbability(match, inst.definition.advanced.d);
  const side = (s, p, align) => (s
    ? <div className={match.done && match.winnerPlayerId === s.playerId ? '[&_div:first-child]:text-canaletto-gold' : ''}><PlayerBlock name={`(${s.seed}) ${s.name}`} gbr={s.gbr} winPct={p == null ? null : p * 100} align={align} /></div>
    : <div className={`text-sm text-canaletto-lavender ${align === 'right' ? 'text-right' : ''}`}>TBD</div>);
  return (
    <div className={`space-y-2 rounded border p-3 text-sm text-canaletto-cream ${match.done && !editing ? 'border-canaletto-gold/50 bg-canaletto-gold/5' : 'border-canaletto-border bg-canaletto-panel2'}`}>
      <div className="flex items-center justify-between text-xs text-canaletto-lavender">
        <span className="font-condensed font-bold uppercase tracking-widest">Match {match.matchNumber}</span>
        {ready && <TableChoice label={`Table match ${match.matchNumber}`} value={match.tbl} options={inst.tables} disabled={match.done} onChange={(t) => apply((i) => assignMatchTable(i, { matchId: match.id, table: t }))} />}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {side(match.p1, pct, 'left')}
        {open
          ? <KoScoreInputs label={`Match ${match.matchNumber}`} value={draft} onChange={(d) => (editing ? setCorrection(d) : apply((i) => setKoMatchDraft(i, match.id, d)))} />
          : <div className={`text-center font-condensed text-xl font-black ${match.done ? 'text-canaletto-gold' : 'text-canaletto-lavender'}`}>{match.done ? `${match.r1} : ${match.r2}` : 'vs'}</div>}
        {side(match.p2, pct == null ? null : 1 - pct, 'right')}
      </div>
      {open && (
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          {editing && <ActionButton variant="outline" onClick={() => setCorrection(null)}>Cancel</ActionButton>}
          <ActionButton className="w-full sm:w-auto" disabled={draft?.r1 == null && draft?.r2 == null} onClick={() => { if (apply((i) => confirmKoResult(i, match.id, draft))) setCorrection(null); }}>Confirm</ActionButton>
        </div>
      )}
      {match.done && !editing && inst.status === 'running' && <div className="text-right"><button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => setCorrection({ r1: match.r1, r2: match.r2 })}>Correct</button></div>}
      {scoring.mode === 'race_to' && open && <div className="text-[11px] text-canaletto-lavender">Race to {scoring.raceTo}: enter both scores.</div>}
    </div>
  );
};

export const KoBracket = ({ inst, apply, stageId }) => {
  const stage = inst.stages[stageId];
  return (
    <div className="grid gap-4 overflow-x-auto" style={{ gridTemplateColumns: `repeat(${stage.rounds.length}, minmax(16rem, 1fr))` }}>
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
// Tournament complete: Finalize, one STANDINGS table, Series impact
// ---------------------------------------------------------------------------

const FinalizePanel = ({ inst, state, applyState, date, setDate }) => {
  const link = inst.definition.seriesLink;
  const series = link && findSeries(link.seriesId, state);
  const slot = series?.definition.tournaments.find((t) => t.tournamentId === link.seriesTournamentId);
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
    <Panel title="Finalize">
      <div className="space-y-3 text-sm text-canaletto-cream">
        <div className="w-48"><Field label="Event date (YYYY-MM-DD)"><TextInput aria-label="Event date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
        {link
          ? <div className="text-canaletto-lavender">Finalizing locks the results and adds this tournament to <b className="text-canaletto-cream">{series?.definition.name}</b>{slot ? <> as <b className="text-canaletto-cream">{slotDisplayName(series, slot)}</b></> : ''}.</div>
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

// The one authoritative final table: placement + the values that matter.
const FinalStandings = ({ inst }) => {
  const table = computeParticipantResultTable(inst);
  const swiss = inst.definition.stages.find((s) => s.type === 'swiss_bbs');
  const ko = inst.definition.stages.find((s) => s.type === 'ko');
  return (
    <Panel title="Standings">
      <div className="overflow-x-auto" data-testid="final-standings">
        <table className="w-full min-w-[32rem] text-sm">
          <thead>
            <tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender">
              <th className="py-1 pr-2">Place</th><th>Player</th><th className="text-right">MP</th><th className="text-right">RD</th>
              {swiss && <th className="text-right">Perf</th>}{swiss?.prestigeEnabled && <th className="text-right">Prestige</th>}{swiss?.rankEnabled && <th className="text-right">Rank</th>}
              {ko && <th className="pl-2">KO</th>}<th className="pr-1 text-right">GBR</th>
            </tr>
          </thead>
          <tbody>
            {table.map((r) => (
              <tr key={r.participant.id} className="border-t border-canaletto-border text-canaletto-cream">
                <td className="py-1.5 pr-2 font-condensed text-base font-black text-canaletto-gold">{r.placement}</td>
                <td className="font-semibold">{r.participant.name}</td>
                <td className="text-right">{r.matchPoints}</td>
                <td className="text-right">{signed(r.racksWon - r.racksLost)}</td>
                {swiss && <td className="text-right">{fmt(r.averagePerf)}</td>}
                {swiss?.prestigeEnabled && <td className="text-right">{r.prestige ?? '—'}</td>}
                {swiss?.rankEnabled && <td className="text-right">{r.eventScore ?? '—'}</td>}
                {ko && <td className="pl-2 text-xs text-canaletto-lavender">{r.koWins != null ? (r.placement === 1 ? 'Champion' : r.koEliminatedIn) : '—'}</td>}
                <td className="pr-1 text-right">{fmt(r.startingGbr)} → <b>{fmt(r.finalGbr)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};

// Before/After of every competition the linked event feeds.
const SeriesImpact = ({ impact, finalized }) => impact.map(({ competition, before, after }) => {
  const total = competition.tournamentIds.length;
  const beforeEvents = total - before.missingTournamentIds.length;
  const afterEvents = total - after.missingTournamentIds.length;
  const awards = after.rows.filter((r) => r.title || r.medal);
  return (
    <Panel key={competition.id} title={`${finalized ? 'Series standings' : 'Series impact'} · ${competition.name}`}>
      <div className="mb-3 grid gap-2 text-sm sm:grid-cols-3" data-testid={`impact-${competition.id}`}>
        <div className="rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-2">
          <div className="font-condensed text-[11px] font-bold uppercase tracking-widest text-canaletto-lavender">Events</div>
          <div className="text-canaletto-cream">{finalized ? `${afterEvents} / ${total}` : <>{beforeEvents} / {total} → <b className="text-canaletto-gold">{afterEvents} / {total}</b></>}</div>
        </div>
        <div className="rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-2">
          <div className="font-condensed text-[11px] font-bold uppercase tracking-widest text-canaletto-lavender">Status</div>
          <div className={after.complete ? 'font-bold text-canaletto-gold' : 'text-canaletto-cream'}>
            {after.complete ? (before.complete || finalized ? 'COMPLETE' : 'becomes COMPLETE') : `RUNNING · ${after.missingTournamentIds.length} event(s) to go`}
          </div>
        </div>
        <div className="rounded border border-canaletto-border bg-canaletto-panel2 px-3 py-2">
          <div className="font-condensed text-[11px] font-bold uppercase tracking-widest text-canaletto-lavender">Awards</div>
          <div className="text-canaletto-cream">{awards.length ? awards.map((r) => `${r.title || r.medal}: ${r.player}`).join(' · ') : 'awarded when complete'}</div>
        </div>
      </div>
      {after.unmappedPlayers.length > 0 && <div className="mb-2 text-xs text-canaletto-magenta">Players without a series id: {after.unmappedPlayers.map((u) => u.player).join(', ')}</div>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm">
          <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1 pr-2">Pos</th><th>Player</th><th className="text-right">Total</th><th className="pl-3">This event</th><th className="text-right">Events</th><th className="pl-3">Award</th></tr></thead>
          <tbody>
            {after.rows.slice(0, 15).map((r) => {
              const prev = before.rows.find((b) => b.playerKey === r.playerKey);
              const moved = prev && prev.position !== r.position;
              return (
                <tr key={r.playerKey} className="border-t border-canaletto-border text-canaletto-cream">
                  <td className="py-1 pr-2 font-condensed font-black text-canaletto-gold">{r.position}</td><td>{r.player}</td><td className="text-right">{r.total}</td>
                  <td className="pl-3 text-canaletto-lavender">{prev ? `${signed(r.total - prev.total)}${moved ? ` (was #${prev.position})` : ''}` : 'new'}</td>
                  <td className="text-right">{r.events}</td><td className="pl-3 font-bold text-canaletto-gold">{r.title || r.medal || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
});

const ResultView = ({ inst, state, apply, applyState }) => {
  const [dateDraft, setDate] = useState((inst.finishedAt || new Date().toISOString()).slice(0, 10));
  const date = inst.finalization?.date || dateDraft;
  let result = null;
  let resultError = null;
  try { result = buildNativeTournamentResult(inst, { date }); } catch (e) { resultError = e.message; }
  const link = inst.definition.seriesLink;
  const impact = result && link ? seriesImpact(link, result, state) : [];
  const ko = inst.definition.stages.find((s) => s.type === 'ko');
  return (
    <div className="space-y-4">
      <div className="rounded border border-canaletto-gold/50 bg-canaletto-panel px-4 py-3">
        <div className="vm-gradient-text font-condensed text-2xl font-black uppercase tracking-wide">Tournament complete</div>
        <div className="text-sm text-canaletto-lavender">{inst.finalization ? 'Finalized and locked.' : 'Check the standings and the series impact, then finalize.'}</div>
      </div>
      <FinalStandings inst={inst} />
      {ko && inst.stages[ko.id] && <Panel title="Bracket"><KoBracket inst={inst} apply={apply} stageId={ko.id} /></Panel>}
      <SeriesImpact impact={impact} finalized={!!inst.finalization} />
      <FinalizePanel inst={inst} state={state} applyState={applyState} date={dateDraft} setDate={setDate} />
      <details className="rounded border border-canaletto-border bg-canaletto-panel px-4 py-3">
        <summary className="cursor-pointer font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">Technical · TournamentResult (JSON)</summary>
        {resultError
          ? <div className="mt-2 text-sm text-canaletto-magenta">{resultError}</div>
          : <textarea readOnly className="mt-2 h-72 w-full rounded border border-canaletto-border bg-canaletto-bg p-3 font-mono text-xs text-canaletto-cream" value={JSON.stringify(result, null, 2)} />}
      </details>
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
