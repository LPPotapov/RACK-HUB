// Series standings presentation helpers (PHASE 4D). Pure — no React.
//
// Presentation only: completion and awards come from the Series engine
// (application/seriesStandings.js). Nothing here decides who gets a medal;
// a podium color is shown only for a medal the engine actually awarded
// (row.medal), which the engine sets only for a COMPLETE competition that
// is configured with medals.

import { MEDAL_LABELS } from '../application/seriesStandings.js';

// Director-facing status word. Internal values (complete / provisional) are
// unchanged; "Provisional" is shown as "Running".
export const seriesStatusLabel = (complete) => (complete ? 'Complete' : 'Running');

export const competitionStatusLine = (competition, standings) => {
  const total = competition.tournamentIds.length;
  const played = total - standings.missingTournamentIds.length;
  return { label: seriesStatusLabel(standings.complete), played, total, text: `${seriesStatusLabel(standings.complete).toUpperCase()} — ${played}/${total} events` };
};

export const MEDAL_COLORS = { Gold: '#FFD700', Silver: '#C0C0C0', Bronze: '#CD7F32' };

// Title winners (e.g. a competition's position-1 title) use the VM cyan
// accent (--cl-gold in .theme-vm).
export const TITLE_COLOR = '#00EAF2';

// Award highlight for a standings row, derived ONLY from what the Series
// engine awarded (row.medal / row.title, which it sets only for a COMPLETE
// competition):
//   { kind: 'medal', medal, color }  — Gold/Silver/Bronze (takes precedence,
//                                      so medal styling is never replaced)
//   { kind: 'title', title, color }  — a title holder without a medal
//   null                             — no award
export const podiumStyleFor = (standings, row) => {
  if (!standings?.complete || !row) return null;
  if (row.medal && MEDAL_LABELS.includes(row.medal)) return { kind: 'medal', medal: row.medal, color: MEDAL_COLORS[row.medal] };
  if (row.title) return { kind: 'title', title: row.title, color: TITLE_COLOR };
  return null;
};

// Tabs in the configured competition order (as returned by the engine
// helper seriesStandingsFor(), which follows definition.competitions).
export const competitionTabs = (all) => all.map(({ competition, standings }) => ({ id: competition.id, name: competition.name, complete: standings.complete }));

// The competition shown for a selected tab id; an unknown/removed id (or
// none yet) falls back to the first configured competition.
export const selectCompetition = (all, selectedId) => all.find((c) => c.competition.id === selectedId) || all[0] || null;
