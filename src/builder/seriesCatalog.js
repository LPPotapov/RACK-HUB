// Series the builder can link a tournament to, plus the historical results
// needed for the Series impact preview. UI-layer only (uses Vite's
// import.meta.glob to bundle the five real VM2026 exports as text); the
// domain/application layers never read files.
//
// The authoritative summary sheet (JOES_VM_2026.csv) is deliberately NOT
// loaded here — it is a regression oracle, not a data source.

import { activeSeriesResults, latestKnownGbr } from '../application/nativeSeries.js';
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

export const SERIES_CATALOG = [
  {
    id: 'vm2026',
    definition: vm2026Series(),
    aliases: vm2026PlayerAliases(),
    historicalResults: vm2026HistoricalResults,
    slotDefaults: vm2026SlotDefaults,
    playerIdPrefix: VM2026_PLAYER_ID_PREFIX
  }
];

export const findSeries = (seriesId) => SERIES_CATALOG.find((s) => s.id === seriesId) || null;

export const historicalResultsFor = (seriesId) => findSeries(seriesId)?.historicalResults() || {};
export const slotDefaultsFor = (seriesLink) => {
  const s = seriesLink && findSeries(seriesLink.seriesId);
  return s && seriesLink.seriesTournamentId ? s.slotDefaults(seriesLink.seriesTournamentId) : null;
};

const resolvers = (s) => ({ resolvePlayerKey: createAliasPlayerKeyResolver(s.aliases), displayNameFor: createAliasDisplayNameResolver(s.aliases) });

// Canonical players of a series — alias table plus players created in the
// builder (seriesState.players): [{ canonicalPlayerId, name, lastGbr }].
// `lastGbr` ({ gbr, tournamentName, date }) only pre-fills the GBR field.
export const knownPlayers = (seriesId, seriesState = null) => {
  const s = findSeries(seriesId);
  if (!s) return [];
  const seen = new Map();
  s.aliases.forEach((a) => { if (!seen.has(a.canonicalPlayerId)) seen.set(a.canonicalPlayerId, a.sourceName.trim()); });
  (seriesState?.players || []).forEach((p) => { if (!seen.has(p.canonicalPlayerId)) seen.set(p.canonicalPlayerId, p.name); });
  const gbr = latestKnownGbr(activeSeriesResults(s.historicalResults(), seriesState), resolvers(s).resolvePlayerKey);
  return [...seen].map(([canonicalPlayerId, name]) => ({ canonicalPlayerId, name, lastGbr: gbr.get(canonicalPlayerId) || null })).sort((a, b) => a.name.localeCompare(b.name));
};

// Competitions the linked slot feeds: standings over the ACTIVE results
// (historical + finalized native) before and after applying `result`.
export const seriesImpact = (seriesLink, result, seriesState = null) => {
  const s = seriesLink && findSeries(seriesLink.seriesId);
  if (!s) return [];
  const active = activeSeriesResults(s.historicalResults(), seriesState);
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

export const playedSlots = (seriesId) => {
  const s = findSeries(seriesId);
  return s ? new Set(Object.keys(s.historicalResults())) : new Set();
};
