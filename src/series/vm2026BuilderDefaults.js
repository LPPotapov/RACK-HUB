// Builder defaults for VM 2026 event slots (RACK HUB PLATFORM — PHASE 4B).
// Every real VM 2026 export (legacy/VM_2026/*_Final_Results.csv) states
// "Ranking System: Rack Differential", Prestige/RP Enabled and Rank/Event
// Score Enabled; the Series sums exactly those two columns. A native event
// for a VM slot must produce the same, so selecting the slot applies them.
// Defaults, not locks: tournamentDefinition.seriesSlotWarnings() names any
// deviation before start.

import { vm2026Tournaments } from './vm2026.js';

// Canonical player ids of this series look like `vm-player-<slug>`
// (vm2026PlayerAliases.js); new players created from the builder follow it.
export const VM2026_PLAYER_ID_PREFIX = 'vm-player-';

export const vm2026SlotDefaults = (seriesTournamentId) => {
  const slot = vm2026Tournaments().find((t) => t.tournamentId === seriesTournamentId);
  if (!slot) return null;
  const part = /ball-(\d)$/.exec(seriesTournamentId)?.[1];
  return {
    name: `VM 2026 ${slot.discipline}${part ? ` Part ${part}` : ''}`,
    discipline: slot.discipline,
    ranking_system: 'racks',
    prestigeEnabled: true,
    rankEnabled: true
  };
};
