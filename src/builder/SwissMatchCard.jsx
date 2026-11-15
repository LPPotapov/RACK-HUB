// Swiss match card for the Tournament Builder (PHASE 4C).
//
// Reuses the proven Canaletto pieces rather than copying the card:
//   - PlayerBlock (canaletto/ui.jsx): mirrored "name / GBR · win%" layout
//   - frozenMatchDisplay (canaletto/matchDisplay.js): pairing-time GBR and
//     win% from the existing expectedScore() — no second win formula
//   - matchScoreDisplay (canaletto/matchDisplay.js): confirmed vs draft score
// What differs from Canaletto's MatchRow, deliberately:
//   - the draft is stored in the tournament instance exactly as typed (a
//     blank side stays blank; nothing is auto-completed while typing);
//   - Confirm completes a one-sided fixed-rack score (resolveFixedRackDraft
//     inside confirmSwissMatch), never earlier;
//   - large touch targets: big score inputs and a full-width Confirm on phones.

import { useState } from 'react';
import { ActionButton, PlayerBlock } from '../canaletto/ui.jsx';
import { frozenMatchDisplay, matchScoreDisplay } from '../canaletto/matchDisplay.js';

const toInt = (raw) => {
  const t = String(raw ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

const ScoreBox = ({ label, value, onChange, disabled }) => (
  <input
    type="number"
    inputMode="numeric"
    min={0}
    aria-label={label}
    disabled={disabled}
    value={value ?? ''}
    placeholder="–"
    onChange={(e) => onChange(toInt(e.target.value))}
    className="h-12 w-14 rounded border border-canaletto-border bg-canaletto-panel text-center font-condensed text-2xl font-black text-canaletto-cream focus:border-canaletto-gold focus:outline-none disabled:opacity-50 sm:h-11 sm:w-12 sm:text-xl"
  />
);

const ScoreValue = ({ value, confirmed }) => (
  <div className={`w-14 text-center font-condensed text-2xl font-black sm:w-12 ${confirmed ? 'text-canaletto-gold' : 'text-canaletto-lavender'}`}>{value ?? '–'}</div>
);

export const TableChoice =({ value, options, onChange, disabled, label }) => (
  <select
    aria-label={label}
    value={value ?? ''}
    disabled={disabled}
    onChange={(e) => onChange(e.target.value)}
    className="max-w-[9rem] rounded border border-canaletto-border bg-canaletto-panel px-1.5 py-1 font-condensed text-xs font-bold text-canaletto-gold disabled:opacity-60"
  >
    <option value="">— Table —</option>
    {[...new Set([...(value ? [String(value)] : []), ...options])].map((t) => <option key={t} value={t}>{t}</option>)}
  </select>
);

// props: match, d (GBR scale), tables, editable (current round & running),
//        onDraft(draft), onConfirm(draft) -> bool, onTable(label)
export const SwissMatchCard = ({ match, d, tables, editable, onDraft, onConfirm, onTable }) => {
  const [correcting, setCorrecting] = useState(null); // local edit of a confirmed result
  if (match.bye) {
    return (
      <div data-testid="bye-card" className="flex items-center self-start justify-between gap-3 rounded border border-canaletto-violet/50 bg-canaletto-panel2 px-3 py-3">
        <div className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-violet">Bye · +1 MP</div>
        <div className="text-right font-semibold text-canaletto-cream">{match.p1.name}</div>
      </div>
    );
  }
  const shown = frozenMatchDisplay(match, { d });
  const label = `${match.p1.name} v ${match.p2.name}`;
  const editing = correcting != null;
  const open = editable && (!match.done || editing);
  const draft = editing ? correcting : (match.draft || { r1: null, r2: null });
  const setSide = (side, v) => {
    const next = { r1: draft.r1 ?? null, r2: draft.r2 ?? null, [side]: Number.isNaN(v) ? null : v };
    if (editing) setCorrecting(next);
    else onDraft(next);
  };
  const confirm = () => { if (onConfirm(draft)) setCorrecting(null); };
  const score = matchScoreDisplay(match, null);
  const state = match.done ? (editing ? 'Correcting' : 'Confirmed') : (draft.r1 != null || draft.r2 != null) ? 'Entering' : 'Open';
  return (
    <div data-testid="match-card" className={`rounded border p-3 ${match.done && !editing ? 'border-canaletto-gold/50 bg-canaletto-gold/5' : 'border-canaletto-border bg-canaletto-panel2'}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <TableChoice label={`Table ${label}`} value={match.tbl} options={tables} disabled={!editable || match.done} onChange={onTable} />
        <span className={`font-condensed text-xs font-bold uppercase tracking-widest ${match.done && !editing ? 'text-canaletto-gold' : state === 'Entering' || editing ? 'text-canaletto-magenta' : 'text-canaletto-lavender'}`}>
          {match.done && !editing ? '✓ Confirmed' : state}
        </span>
      </div>
      {/* One grid, two layouts (no duplicated inputs):
          phone  — 2 columns, one row per player: [player · score]
          ≥ sm   — Canaletto row: [player 1 · score : score · player 2] */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto_minmax(0,1fr)] sm:gap-x-1.5">
        <div className="order-1 min-w-0"><PlayerBlock name={match.p1.name} gbr={shown.p1Gbr} winPct={shown.p1WinPct} align="left" /></div>
        <div className="order-2">
          {open ? <ScoreBox label={`${label} A`} value={draft.r1} onChange={(v) => setSide('r1', v)} /> : <ScoreValue value={score.confirmed ? match.r1 : null} confirmed={score.confirmed} />}
        </div>
        <span className="hidden text-canaletto-lavender sm:order-3 sm:block">:</span>
        <div className="order-4">
          {open ? <ScoreBox label={`${label} B`} value={draft.r2} onChange={(v) => setSide('r2', v)} /> : <ScoreValue value={score.confirmed ? match.r2 : null} confirmed={score.confirmed} />}
        </div>
        <div className="order-3 min-w-0 sm:order-5 [&>div]:text-left sm:[&>div]:text-right"><PlayerBlock name={match.p2.name} gbr={shown.p2Gbr} winPct={shown.p2WinPct} align="right" /></div>
      </div>
      {open && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-end">
          {editing && <ActionButton variant="outline" className="w-full sm:w-auto" onClick={() => setCorrecting(null)}>Cancel</ActionButton>}
          <ActionButton className="w-full py-3 sm:w-auto sm:py-2" disabled={draft.r1 == null && draft.r2 == null} onClick={confirm}>{editing ? 'Save correction' : 'Confirm'}</ActionButton>
        </div>
      )}
      {editable && match.done && !editing && (
        <div className="mt-2 text-right">
          <button type="button" className="text-xs text-canaletto-lavender underline" onClick={() => setCorrecting({ r1: match.r1, r2: match.r2 })}>Correct result</button>
        </div>
      )}
    </div>
  );
};
