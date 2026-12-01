// Series the builder knows, plus the historical results needed for the
// Series pages and the impact preview. UI-layer only (uses Vite's
// import.meta.glob to bundle the five real VM2026 exports as text); the
// domain/application layers never read files.
//
// PHASE 4C: the catalog is state-aware. Built-in series (VM 2026) come from
// code; a director's edits to them, and series created in the builder, live
// in BuilderState.seriesDefinitions and take precedence. Historical results
// always come from the built-in files, so editing a definition can never
// make them disappear.
//
// The authoritative summary sheet (JOES_VM_2026.csv) is deliberately NOT
// loaded here — it is a regression oracle, not a data source.

import { isSeriesUsable } from '../application/builderState.js';
import { activeSeriesResults, latestKnownGbr } from '../application/nativeSeries.js';
import { genericSlotDefaults } from '../application/seriesEditor.js';
import { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from '../application/seriesStandings.js';
import { tournamentResultFromBbsExport } from '../series/bbsResultsExport.js';
import { VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../series/vm2026.js';
import { VM2026_PLAYER_ID_PREFIX, vm2026SlotDefaults } from '../series/vm2026BuilderDefaults.js';
import { vm2026PlayerAliases } from '../series/vm2026PlayerAliases.js';

const files = import.meta.glob('../../legacy/VM_2026/*_Final_Results.csv', { query: '?raw', import: 'default', eager: true });
const fileText = (name) => {
  const key = Object.keys(files).find((k) => k.endsWith(`/${name}`));
  return key ? files[key] : null;
};

const VM2026_HISTORICAL = [
  [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv'],
  [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv'],
  [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv'],
  [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv'],
  [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv']
];

let cachedVm2026Results = null;
const vm2026HistoricalResults = () => {
  if (!cachedVm2026Results) {
    cachedVm2026Results = Object.fromEntries(VM2026_HISTORICAL
      .map(([id, discipline, file]) => [id, discipline, fileText(file)])
      .filter(([, , text]) => text)
      .map(([id, discipline, text]) => [id, tournamentResultFromBbsExport({ tournamentId: id, discipline, text })]));
  }
  return cachedVm2026Results;
};

const BUILT_IN = [
  {
    id: 'vm2026',
    definition: vm2026Series(),
    aliases: vm2026PlayerAliases(),
    historicalResults: vm2026HistoricalResults,
    slotDefaults: (def, slotId) => {
      const vm = vm2026SlotDefaults(slotId);
      const generic = genericSlotDefaults(def, slotId);
      if (!vm) return generic;
      const slot = def.tournaments.find((t) => t.tournamentId === slotId);
      // A slot renamed in the series editor keeps the director's name.
      return { ...vm, ...(slot && !slot.name.startsWith('UNKNOWN') && slot.name !== vm2026Series().tournaments.find((t) => t.tournamentId === slotId)?.name ? { name: slot.name, discipline: slot.discipline } : {}) };
    },
    playerIdPrefix: VM2026_PLAYER_ID_PREFIX
  }
];

const NO_RESULTS = () => ({});

// [{ id, definition, aliases, historicalResults(), slotDefaults(def, slotId),
//    playerIdPrefix, builtIn }]
export const seriesEntries = (state = null) => {
  const defs = state?.seriesDefinitions || {};
  const structure = (d) => JSON.stringify({ ...d, changeLog: undefined, removedTournaments: undefined });
  const builtIns = BUILT_IN.map((b) => ({ ...b, builtIn: true, edited: !!defs[b.id] && (structure(defs[b.id]) !== structure(b.definition) || (defs[b.id].removedTournaments || []).length > 0), definition: defs[b.id] || b.definition }));
  const custom = Object.values(defs)
    .filter((d) => !BUILT_IN.some((b) => b.id === d.id))
    .map((d) => ({ id: d.id, definition: d, aliases: [], historicalResults: NO_RESULTS, slotDefaults: genericSlotDefaults, playerIdPrefix: `${d.id}-player-`, builtIn: false, edited: true }));
  return [...builtIns, ...custom];
};

export const findSeries = (seriesId, state = null) => seriesEntries(state).find((s) => s.id === seriesId) || null;
export const builtInDefinition = (seriesId) => BUILT_IN.find((b) => b.id === seriesId)?.definition || null;

export const historicalResultsFor = (seriesId) => BUILT_IN.find((b) => b.id === seriesId)?.historicalResults() || {};

export const slotDefaultsFor = (seriesLink, state = null) => {
  const s = seriesLink && findSeries(seriesLink.seriesId, state);
  return s && seriesLink.seriesTournamentId ? s.slotDefaults(s.definition, seriesLink.seriesTournamentId) : null;
};

// Director-facing slot name (VM placeholders show their builder default).
export const slotDisplayName = (entry, slot) => (slot.name.startsWith('UNKNOWN') ? (entry.slotDefaults(entry.definition, slot.tournamentId)?.name || slot.name) : slot.name);

const resolvers = (s) => ({ resolvePlayerKey: createAliasPlayerKeyResolver(s.aliases), displayNameFor: createAliasDisplayNameResolver(s.aliases) });

// Active results of a series: historical + finalized native.
export const activeResultsFor = (seriesId, state) => activeSeriesResults(historicalResultsFor(seriesId), state?.series?.[seriesId] || null);

// Canonical players of a series (registry): alias table plus players created
// in the builder: [{ canonicalPlayerId, name, names, lastGbr }].
// `lastGbr` ({ gbr, tournamentName, date }) is only a GBR fallback.
export const knownPlayers = (seriesId, state = null) => {
  const s = findSeries(seriesId, state);
  if (!s) return [];
  const seriesState = state?.series?.[seriesId] || null;
  const seen = new Map();
  const add = (id, name) => {
    const n = String(name).trim();
    if (!seen.has(id)) seen.set(id, { name: n, names: [n] });
    else if (!seen.get(id).names.includes(n)) seen.get(id).names.push(n);
  };
  s.aliases.forEach((a) => add(a.canonicalPlayerId, a.sourceName));
  (seriesState?.players || []).forEach((p) => add(p.canonicalPlayerId, p.name));
  const gbr = latestKnownGbr(activeSeriesResults(s.historicalResults(), seriesState), resolvers(s).resolvePlayerKey);
  return [...seen].map(([canonicalPlayerId, v]) => ({ canonicalPlayerId, name: v.name, names: v.names, lastGbr: gbr.get(canonicalPlayerId) || null })).sort((a, b) => a.name.localeCompare(b.name));
};

// Standings of every competition with the real Series engine.
export const seriesStandingsFor = (seriesId, state) => {
  const s = findSeries(seriesId, state);
  if (!s) return [];
  const results = activeResultsFor(seriesId, state);
  return s.definition.competitions.map((c) => ({ competition: c, standings: computeCompetitionStandings(c, results, resolvers(s)) }));
};

// Competitions the linked slot feeds: standings over the ACTIVE results
// (historical + finalized native) before and after applying `result`.
export const seriesImpact = (seriesLink, result, state = null) => {
  const s = seriesLink && findSeries(seriesLink.seriesId, state);
  if (!s) return [];
  const active = activeResultsFor(seriesLink.seriesId, state);
  const { [seriesLink.seriesTournamentId]: _current, ...withoutSlot } = active;
  const opts = resolvers(s);
  return s.definition.competitions
    .filter((c) => c.tournamentIds.includes(seriesLink.seriesTournamentId))
    .map((c) => ({
      competition: c,
      before: computeCompetitionStandings(c, withoutSlot, opts),
      after: result ? computeCompetitionStandings(c, { ...withoutSlot, [seriesLink.seriesTournamentId]: result }, opts) : null
    }));
};

// Slots holding an imported historical result (never writable from the builder).
export const playedSlots = (seriesId) => new Set(Object.keys(historicalResultsFor(seriesId)));

// Slots holding any result (historical or finalized) — protected in the editor.
export const slotsWithResults = (seriesId, state) => new Set(Object.keys(activeResultsFor(seriesId, state)));

// PHASE 5: the catalog the public Series projection is built from — every
// usable series (drafts are never published) with its bundled historical
// results and public slot names.
export const publicationCatalog = (state) => seriesEntries(state)
  .filter((e) => isSeriesUsable(e.definition))
  .map((e) => ({ id: e.id, definition: e.definition, aliases: e.aliases, historicalResults: e.historicalResults(), slotName: (slot) => slotDisplayName(e, slot) }));
