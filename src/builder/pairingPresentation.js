// Pairing notice / edit-slot presentation (PHASE 4D). Pure — no React.
//
// Turns swissPairingReview() / validateSwissManualPairings() output into what
// the director sees. Optimality is only ever claimed when the engine PROVED
// it (round.pairing.auto.minimumRepeats is a number equal to the repeats).

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export const OPTIMALITY_TEXT = {
  proven: 'Unavoidable: the pairing engine checked every possible pairing of this field — none has fewer repeats.',
  notEstablished: "The engine's search budget ran out; it could not establish whether these repeats were avoidable."
};

// -> { show, manual, repeats: [{ ...repeat, accepted }], optimality: 'proven' | 'notEstablished' | null }
// optimality null = no claim (no repeats, a manual round, or a round saved
// before PHASE 4D without engine diagnostics).
export const pairingNoticeModel = (review) => {
  const accepted = new Set((review.acceptedRepeats || []).map(([a, b]) => pairKey(a, b)));
  const manual = review.method === 'manual';
  const repeats = review.repeats.map((r) => ({ ...r, accepted: accepted.has(pairKey(r.p1Id, r.p2Id)) }));
  let optimality = null;
  if (!manual && repeats.length > 0 && review.auto) {
    if (review.auto.minimumRepeats == null) optimality = 'notEstablished';
    else if (review.auto.minimumRepeats === repeats.length) optimality = 'proven';
  }
  return { show: manual || repeats.length > 0, manual, repeats, optimality };
};

// Edit Pairings slot marker: 'new' (new opponent pairing), 'moved' (same
// matchup, moved to this slot — only its table changes) or null.
export const editSlotStatus = (check, index) => {
  if (check.changedSlots?.includes(index)) return 'new';
  if (check.movedSlots?.includes(index)) return 'moved';
  return null;
};
