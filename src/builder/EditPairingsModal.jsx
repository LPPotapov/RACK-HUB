// Manual round reseeding and repeat-matchup notices (PHASE 4D).
//
// The director swaps players between matches of the CURRENT round: tap one
// player, then another — they trade places. The bye is fixed (approved bye
// rules) and never part of the edit. All validation, repeat detection and the
// apply step live in application/swissStage.js (via nativeTournament.js);
// this component only holds the unsaved proposal, so Cancel changes nothing.

import { useMemo, useState } from 'react';
import { ActionButton } from '../canaletto/ui.jsx';
import { applyManualSwissPairings, checkSwissManualPairings, swissPairingReview } from '../application/nativeTournament.js';
import { ErrorList, Modal, Toggle } from './builderUi.jsx';
import { editSlotStatus, OPTIMALITY_TEXT, pairingNoticeModel } from './pairingPresentation.js';

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const roundsText = (rounds) => `Round${rounds.length > 1 ? 's' : ''} ${rounds.join(', ')}`;

// Visible repeat-matchup notice for a round (current or historical).
export const PairingNotice = ({ inst, roundNumber }) => {
  const model = pairingNoticeModel(swissPairingReview(inst, roundNumber));
  const name = (id) => inst.participants.find((p) => p.id === id)?.name || `#${id}`;
  if (!model.show) return null;
  return (
    <div data-testid="pairing-notice" className="mb-3 space-y-1">
      {model.manual && (
        <div className="inline-block rounded border border-canaletto-violet/60 bg-canaletto-violet/10 px-2 py-0.5 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-violet">Pairings manually adjusted</div>
      )}
      {model.repeats.length > 0 && (
        <div className="rounded border border-canaletto-gold/60 bg-canaletto-gold/10 px-3 py-2 text-sm text-canaletto-cream">
          <ul className="space-y-0.5">
            {model.repeats.map((r) => (
              <li key={r.matchId} data-testid="repeat-warning">
                <b className="text-canaletto-gold">Repeat matchup</b> — {name(r.p1Id)} and {name(r.p2Id)} already met in {roundsText(r.rounds)}.
                {r.accepted && <span className="text-canaletto-lavender"> Manually accepted by the director.</span>}
              </li>
            ))}
          </ul>
          {model.optimality && <div className="mt-1 text-xs text-canaletto-lavender" data-testid="pairing-optimality">{OPTIMALITY_TEXT[model.optimality]}</div>}
        </div>
      )}
    </div>
  );
};

const PlayerChip = ({ label, selected, onClick, testId }) => (
  <button
    type="button"
    data-testid={testId}
    onClick={onClick}
    className={`min-h-[44px] w-full min-w-0 truncate rounded border px-3 py-2 text-left text-sm font-semibold transition ${selected ? 'border-canaletto-gold bg-canaletto-gold text-black' : 'border-canaletto-border bg-canaletto-panel text-canaletto-cream hover:border-canaletto-gold/70'}`}
  >
    {label}
  </button>
);

// props: inst, round (current round), apply(fn) -> bool, onClose
export const EditPairingsModal = ({ inst, round, apply, onClose }) => {
  const original = useMemo(() => round.matches.filter((m) => !m.bye).map((m) => [m.p1.id, m.p2.id]), [round]);
  const [slots, setSlots] = useState(original);
  const [selected, setSelected] = useState(null); // { slot, side }
  const [acceptRepeats, setAcceptRepeats] = useState(false);
  const [discardDrafts, setDiscardDrafts] = useState(false);
  const review = swissPairingReview(inst, round.number);
  const check = checkSwissManualPairings(inst, slots);
  const bye = round.matches.find((m) => m.bye);
  const played = round.matches.filter((m) => !m.bye);
  const name = (id) => inst.participants.find((p) => p.id === id)?.name || `#${id}`;
  const history = (id) => [...review.meetings.entries()]
    .filter(([k]) => k.split('|').map(Number).includes(id))
    .map(([k, rounds]) => ({ opponent: k.split('|').map(Number).find((x) => x !== id), rounds }));

  const tap = (slot, side) => {
    if (!selected) { setSelected({ slot, side }); return; }
    if (selected.slot === slot && selected.side === side) { setSelected(null); return; }
    const next = slots.map((p) => [...p]);
    const a = next[selected.slot][selected.side];
    next[selected.slot][selected.side] = next[slot][side];
    next[slot][side] = a;
    setSlots(next);
    setSelected(null);
    setAcceptRepeats(false);
  };
  const selectedId = selected ? slots[selected.slot][selected.side] : null;
  const blocked = check.valid && ((check.repeats.length > 0 && !acceptRepeats) || (check.discardedDrafts.length > 0 && !discardDrafts));

  return (
    <Modal title={`Edit Pairings · Round ${round.number}`} onClose={onClose}>
      <div className="text-sm text-canaletto-lavender">Tap a player, then tap another player to swap them. Changes are only saved when you apply them.</div>
      {bye && (
        <div className="flex items-center justify-between gap-3 rounded border border-canaletto-violet/50 bg-canaletto-panel2 px-3 py-2 text-sm">
          <span className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-violet">Bye (fixed)</span>
          <span className="truncate font-semibold text-canaletto-cream">{bye.p1.name}</span>
        </div>
      )}
      <ol className="space-y-2" data-testid="edit-pairings-list">
        {slots.map(([a, b], i) => {
          const met = review.meetings.get(pairKey(a, b));
          const slotStatus = editSlotStatus(check, i);
          return (
            <li key={played[i].id} className={`rounded border p-2 ${met ? 'border-canaletto-magenta/70' : slotStatus === 'new' ? 'border-canaletto-violet/70' : 'border-canaletto-border'} bg-canaletto-panel2`}>
              <div className="mb-1 flex items-center justify-between gap-2 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">
                <span>Match {i + 1}{played[i].tbl ? ` · Table ${played[i].tbl}` : ''}</span>
                {slotStatus === 'new' && <span className="text-canaletto-violet" data-testid={`slot-status-${i}`}>new opponents</span>}
                {slotStatus === 'moved' && <span data-testid={`slot-status-${i}`}>same match · table moved</span>}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <PlayerChip testId={`chip-${i}-0`} label={name(a)} selected={selected?.slot === i && selected.side === 0} onClick={() => tap(i, 0)} />
                <span className="text-xs text-canaletto-lavender">v</span>
                <PlayerChip testId={`chip-${i}-1`} label={name(b)} selected={selected?.slot === i && selected.side === 1} onClick={() => tap(i, 1)} />
              </div>
              {met && <div className="mt-1 text-xs font-semibold text-canaletto-magenta">Repeat matchup — already met in {roundsText(met)}.</div>}
              {played[i].draft && (played[i].draft.r1 != null || played[i].draft.r2 != null) && check.discardedDrafts.includes(played[i].id) && (
                <div className="mt-1 text-xs text-canaletto-magenta">The draft score of {played[i].p1.name} v {played[i].p2.name} will be discarded.</div>
              )}
            </li>
          );
        })}
      </ol>
      {selectedId != null && (
        <div className="rounded border border-canaletto-border bg-canaletto-panel px-3 py-2 text-xs text-canaletto-lavender" data-testid="opponent-history">
          <b className="text-canaletto-cream">{name(selectedId)}</b> — previous opponents: {history(selectedId).length
            ? history(selectedId).map((h) => `${name(h.opponent)} (R${h.rounds.join(', R')})`).join(' · ')
            : 'none'}
        </div>
      )}
      <ErrorList errors={check.valid ? [] : check.errors} title="These pairings are not valid" />
      {check.valid && check.repeats.length > 0 && (
        <Toggle checked={acceptRepeats} onChange={setAcceptRepeats} label={`Accept ${check.repeats.length} repeat matchup${check.repeats.length > 1 ? 's' : ''}`} />
      )}
      {check.valid && check.discardedDrafts.length > 0 && (
        <Toggle checked={discardDrafts} onChange={setDiscardDrafts} label={`Discard ${check.discardedDrafts.length} draft score${check.discardedDrafts.length > 1 ? 's' : ''} of changed matches`} />
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <ActionButton variant="outline" disabled={slots.every((p, i) => p[0] === original[i][0] && p[1] === original[i][1])} onClick={() => { setSlots(original); setSelected(null); }}>Undo changes</ActionButton>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <ActionButton variant="outline" onClick={onClose}>Cancel</ActionButton>
          <ActionButton
            disabled={!check.valid || blocked}
            onClick={() => { if (check.unchanged || apply((i) => applyManualSwissPairings(i, slots, { acceptRepeats, discardDrafts }))) onClose(); }}
          >
            Apply pairings
          </ActionButton>
        </div>
      </div>
    </Modal>
  );
};
