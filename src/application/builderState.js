// Tournament-builder state, local persistence and JSON backup/restore
// (RACK HUB PLATFORM — PHASE 4B). Pure except for the injected `storage`
// (anything with getItem/setItem/removeItem — window.localStorage in the UI).
//
//   BuilderState {
//     schema: 'rackhub.builder-state.v1',
//     tournament: TournamentInstance | null,   // the one local tournament
//     series: { [seriesId]: SeriesState },     // finalized native results + created players
//     clubDatabase: ClubDatabase | null,       // PHASE 4C: imported current club roster
//     seriesDefinitions: { [seriesId]: SeriesDefinition } // PHASE 4C: edited/created series
//   }
//   ClubDatabase { fileName, importedAt, players: [{ name, gbr }], average (integer|null),
//                  validGbrCount }
// Both PHASE 4C fields are optional in stored data (older saves load as
// null / {}), so the schema version is unchanged.
//
// Storage keys are builder-specific and versioned; Canaletto keys are never
// touched. A later cloud sync can persist the same BuilderState document.

import { buildNativeTournamentResult, isFinalized, markFinalized, NATIVE_TOURNAMENT_SCHEMA } from './nativeTournament.js';
import { addParticipant, updateDefinition } from './nativeTournament.js';
import { activeSeriesResults, createSeriesPlayer, createSeriesState, finalizeSeriesSlot } from './nativeSeries.js';
import { appendSeriesChangeLog, describeDestructiveChanges, seriesDestructiveChanges, validateSeriesForEditor } from './seriesEditor.js';
import { vm2026Series } from '../series/vm2026.js';

export const BUILDER_STATE_SCHEMA = 'rackhub.builder-state.v1';
export const BUILDER_BACKUP_SCHEMA = 'rackhub.builder-backup.v1';
export const BUILDER_STORAGE_KEY = 'rackhub.builder.state.v1';
// Phase 4 stored only the bare TournamentInstance here; read once, migrated.
export const LEGACY_PHASE4_STORAGE_KEY = 'rackhub.nativeTournament.v1';

export const createBuilderState = () => ({ schema: BUILDER_STATE_SCHEMA, tournament: null, series: {}, clubDatabase: null, seriesDefinitions: {} });

// Older saves predate the PHASE 4C fields.
const withDefaults = (state) => ({ ...createBuilderState(), ...state, clubDatabase: state.clubDatabase ?? null, seriesDefinitions: state.seriesDefinitions ?? {} });

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const STATUSES = ['setup', 'running', 'complete'];

// Structural check of a TournamentInstance; returns director-readable errors.
export const validateTournamentInstanceShape = (inst) => {
  const errors = [];
  if (!isObj(inst)) return ['The tournament is not an object.'];
  if (inst.schema !== NATIVE_TOURNAMENT_SCHEMA) errors.push(`Unknown tournament format "${inst.schema}".`);
  if (typeof inst.id !== 'string' || !inst.id) errors.push('The tournament has no id.');
  if (!STATUSES.includes(inst.status)) errors.push(`Unknown tournament status "${inst.status}".`);
  const def = inst.definition;
  if (!isObj(def) || !Array.isArray(def.stages) || !isObj(def.advanced)) errors.push('The tournament format is missing or damaged.');
  if (!Array.isArray(inst.participants) || !inst.participants.every((p) => isObj(p) && Number.isInteger(p.id) && typeof p.name === 'string')) errors.push('The player list is missing or damaged.');
  if (!isObj(inst.availability)) errors.push('Player availability is missing.');
  if (!Array.isArray(inst.tables)) errors.push('The table list is missing.');
  if (!isObj(inst.stages)) errors.push('Stage data is missing.');
  if (errors.length === 0 && inst.status !== 'setup') {
    if (!Number.isInteger(inst.currentStageIndex) || !def.stages[inst.currentStageIndex]) errors.push('The current stage is invalid.');
    def.stages.slice(0, (inst.currentStageIndex ?? -1) + 1).forEach((sd) => {
      const st = inst.stages[sd.id];
      if (!isObj(st)) { errors.push(`Stage "${sd.id}" has no data.`); return; }
      if (sd.type === 'swiss_bbs' && (!isObj(st.rounds) || !Array.isArray(st.players))) errors.push(`Swiss stage "${sd.id}" is damaged.`);
      if (sd.type === 'ko' && !Array.isArray(st.rounds)) errors.push(`KO stage "${sd.id}" is damaged.`);
    });
  }
  return errors;
};

const validateSeriesShape = (series) => {
  if (!isObj(series)) return ['Series data is damaged.'];
  const errors = [];
  Object.entries(series).forEach(([id, s]) => {
    if (!isObj(s) || !isObj(s.results) || !Array.isArray(s.players)) errors.push(`Series "${id}" data is damaged.`);
  });
  return errors;
};

const validateClubDatabaseShape = (db) => {
  if (db == null) return [];
  if (!isObj(db) || !Array.isArray(db.players) || !db.players.every((p) => isObj(p) && typeof p.name === 'string' && (p.gbr == null || Number.isInteger(p.gbr)))) return ['The club database is damaged.'];
  if (db.average != null && !Number.isInteger(db.average)) return ['The club database average is damaged.'];
  return [];
};

const validateSeriesDefinitionsShape = (defs) => {
  if (defs == null) return [];
  if (!isObj(defs)) return ['Series definitions are damaged.'];
  return Object.entries(defs).filter(([id, d]) => !isObj(d) || d.id !== id || !Array.isArray(d.tournaments) || !Array.isArray(d.competitions)
    || (d.changeLog != null && !Array.isArray(d.changeLog)) || (d.removedTournaments != null && !Array.isArray(d.removedTournaments))).map(([id]) => `Series definition "${id}" is damaged.`);
};

export const validateBuilderState = (state) => {
  if (!isObj(state)) return ['The saved data is not a builder state.'];
  if (state.schema !== BUILDER_STATE_SCHEMA) return [`Unknown builder data format "${state.schema}".`];
  return [
    ...(state.tournament == null ? [] : validateTournamentInstanceShape(state.tournament)),
    ...validateSeriesShape(state.series),
    ...validateClubDatabaseShape(state.clubDatabase),
    ...validateSeriesDefinitionsShape(state.seriesDefinitions)
  ];
};

// Never throws. { state, error, raw }: `error` set (and state = fresh) when
// stored data exists but cannot be used; the raw text is returned so the UI
// can offer it for download before discarding.
// `key` (PHASE 5): the VM test workspace keeps its own browser cache; the
// default key (production / no workspace) is unchanged. The Phase 4 legacy
// key is only migrated into the default key.
export const loadBuilderState = (storage, { key = BUILDER_STORAGE_KEY } = {}) => {
  let raw = null;
  try {
    raw = storage.getItem(key);
    if (raw == null) {
      if (key !== BUILDER_STORAGE_KEY) return { state: createBuilderState(), error: null, raw: null };
      const legacy = storage.getItem(LEGACY_PHASE4_STORAGE_KEY);
      if (legacy == null) return { state: createBuilderState(), error: null, raw: null };
      raw = legacy;
      const inst = JSON.parse(legacy);
      const errors = validateTournamentInstanceShape(inst);
      if (errors.length) return { state: createBuilderState(), error: errors.join(' '), raw };
      return { state: { ...createBuilderState(), tournament: { finalization: null, corrections: [], ...inst } }, error: null, raw: null };
    }
    const state = JSON.parse(raw);
    const errors = validateBuilderState(state);
    if (errors.length) return { state: createBuilderState(), error: errors.join(' '), raw };
    return { state: withDefaults(state), error: null, raw: null };
  } catch (e) {
    return { state: createBuilderState(), error: `Saved builder data could not be read (${e.message}).`, raw };
  }
};

// Returns true when written. Never throws (storage full/blocked).
export const saveBuilderState = (storage, state, { key = BUILDER_STORAGE_KEY } = {}) => {
  try {
    storage.setItem(key, JSON.stringify(state));
    if (key === BUILDER_STORAGE_KEY) storage.removeItem(LEGACY_PHASE4_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
};

export const clearBuilderStorage = (storage, { key = BUILDER_STORAGE_KEY } = {}) => {
  try {
    storage.removeItem(key);
    if (key === BUILDER_STORAGE_KEY) storage.removeItem(LEGACY_PHASE4_STORAGE_KEY);
  } catch {
    // nothing to clear
  }
};

// ---------------------------------------------------------------------------
// JSON backup / restore
// ---------------------------------------------------------------------------

export const createBuilderBackup = (state, { exportedAt }) => ({
  schema: BUILDER_BACKUP_SCHEMA,
  exportedAt,
  state
});

export const backupFileName = (state, exportedAt) => {
  const name = state.tournament?.definition?.name || 'builder';
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'builder';
  return `rackhub-${slug}-${String(exportedAt).replace(/[:.]/g, '-')}.json`;
};

// Parses + validates a backup file's text. Throws a readable Error; never
// returns a partially valid state.
export const parseBuilderBackup = (text) => {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`This is not a JSON backup file (${e.message}).`);
  }
  if (!isObj(parsed) || parsed.schema !== BUILDER_BACKUP_SCHEMA) throw new Error('This file is not a RACK HUB builder backup.');
  const errors = validateBuilderState(parsed.state);
  if (errors.length) throw new Error(`The backup is damaged: ${errors.join(' ')}`);
  return withDefaults(parsed.state);
};

// ---------------------------------------------------------------------------
// Finalization: tournament -> TournamentResult -> active Series state
// ---------------------------------------------------------------------------

// options: { date (YYYY-MM-DD), finalizedAt (ISO), historicalResults (of the
// linked series), mode: 'add' | 'replace', reason }
export const finalizeTournamentInState = (state, { date, finalizedAt, historicalResults = {}, mode = 'add', reason = '' }) => {
  const inst = state.tournament;
  if (!inst) throw new Error('There is no tournament to finalize.');
  if (inst.status !== 'complete') throw new Error('Finish the tournament before finalizing it.');
  if (isFinalized(inst)) throw new Error('This tournament is already finalized.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Enter the event date as YYYY-MM-DD.');
  const link = inst.definition.seriesLink;
  if (link) {
    const unmapped = inst.participants.filter((p) => !p.canonicalPlayerId);
    if (unmapped.length) throw new Error(`Cannot add to the series: no series identity for ${unmapped.map((p) => p.name).join(', ')}.`);
  }
  const finalized = markFinalized(inst, { finalizedAt, date });
  if (!link) return { ...state, tournament: finalized };
  const result = buildNativeTournamentResult(finalized, { date });
  const series = finalizeSeriesSlot(state.series[link.seriesId] || createSeriesState(), {
    historicalResults,
    result,
    finalizedAt,
    sourceTournamentId: inst.id,
    mode,
    reason
  });
  return { ...state, tournament: finalized, series: { ...state.series, [link.seriesId]: series } };
};

// ---------------------------------------------------------------------------
// Club database (PHASE 4C)
// ---------------------------------------------------------------------------

// Rank-enabled Swiss stage in this definition?
const usesRank = (definition) => definition.stages.some((s) => s.type === 'swiss_bbs' && s.rankEnabled);

// Stores the imported roster (from parseClubDatabaseCsv) and, while the local
// tournament is in setup, uses its INTEGER average as the club average GBR
// unless the director entered a value manually.
export const loadClubDatabaseInState = (state, { parsed, fileName, importedAt }) => {
  if (parsed.duplicates?.length) {
    throw new Error(`The club database lists the same player more than once: ${parsed.duplicates.map((d) => `${d.name} (lines ${d.lines.join(', ')})`).join('; ')}. Fix the file and load it again.`);
  }
  const clubDatabase = { fileName: fileName || null, importedAt, players: parsed.players, average: parsed.average, validGbrCount: parsed.validGbrCount, invalidGbr: parsed.invalidGbr || [] };
  return applyClubAverageToSetup({ ...state, clubDatabase });
};

// Applies the club database average to a tournament still in setup, unless
// the director's own manual value is set.
export const applyClubAverageToSetup = (state) => {
  const inst = state.tournament;
  const db = state.clubDatabase;
  if (!inst || inst.status !== 'setup' || !db || db.average == null) return state;
  const adv = inst.definition.advanced;
  if (adv.clubAverageSource?.type === 'manual' && adv.clubAverageGbr != null) return state;
  const advanced = { ...adv, clubAverageGbr: db.average, clubAverageSource: { type: 'club_database', playerCount: db.validGbrCount, fileName: db.fileName } };
  return { ...state, tournament: updateDefinition(inst, { ...inst.definition, advanced }) };
};

export const clearClubDatabaseInState = (state) => ({ ...state, clubDatabase: null });

// Adds chosen players (rows of buildPlayerChoices, plus the director's
// starting GBR) to the local tournament. Series-linked: a player without a
// series identity gets one created now (exact-name refusal and id rules of
// createSeriesPlayer); an existing identity is linked. Unlinked tournament:
// plain participants. `known` = the series registry rows, `idPrefix` its
// canonical id prefix.
// entries: [{ name, canonicalPlayerId|null, startingGbr, startingGbrSource }]
export const addPlayersToTournamentInState = (state, entries, { known = [], idPrefix = null } = {}) => {
  const link = state.tournament?.definition.seriesLink;
  let tournament = state.tournament;
  let series = state.series;
  entries.forEach((e) => {
    let canonicalPlayerId = null;
    if (link) {
      canonicalPlayerId = e.canonicalPlayerId || null;
      if (!canonicalPlayerId) {
        if (!idPrefix) throw new Error('This series has no player id scheme.');
        const created = createSeriesPlayer(series[link.seriesId] || createSeriesState(), { name: e.name, known, idPrefix });
        series = { ...series, [link.seriesId]: created.seriesState };
        canonicalPlayerId = created.player.canonicalPlayerId;
      }
    }
    tournament = addParticipant(tournament, { name: e.name, startingGbr: e.startingGbr, canonicalPlayerId, startingGbrSource: e.startingGbrSource });
  });
  return { ...state, tournament, series };
};

// ---------------------------------------------------------------------------
// Series definitions (PHASE 4C)
// ---------------------------------------------------------------------------

// Built-in series configurations (code). A stored definition overrides them.
export const BUILT_IN_SERIES = { vm2026: vm2026Series };

export const effectiveSeriesDefinition = (state, seriesId) => state.seriesDefinitions?.[seriesId] || BUILT_IN_SERIES[seriesId]?.() || null;

// Only a definition passing validateSeriesForEditor() can be linked to a
// tournament; an incomplete one (e.g. a new series without competitions yet)
// is stored as a draft.
export const isSeriesUsable = (definition) => validateSeriesForEditor(definition).valid;

export const SERIES_PROTECTED = 'SERIES_PROTECTED';

// THE save seam for series definitions (PHASE 4C). Protection is enforced
// HERE, not in the UI: compared with the currently effective definition and
// the series' ACTIVE results (the caller's imported historical results — the
// application layer cannot read the bundled files — plus this state's
// finalized native results), a destructive edit (removing a result-bearing
// slot; materially changing or removing a complete competition) is rejected
// with error.code SERIES_PROTECTED unless `destructive: { reason }` is given.
// Accepted destructive edits are appended to the definition's changeLog; the
// stored log can only grow (a caller cannot rewrite earlier entries).
// options: { historicalResults (required object), destructive: { reason } | null, at }
export const saveSeriesDefinitionInState = (state, definition, { historicalResults, destructive = null, at = null } = {}) => {
  if (!isObj(definition) || typeof definition.id !== 'string' || !definition.id || !Array.isArray(definition.tournaments) || !Array.isArray(definition.competitions)) {
    throw new Error('The series definition is damaged.');
  }
  if (!isObj(historicalResults)) throw new Error('Saving a series needs its historical results to check protected tournaments and competitions.');
  const previous = effectiveSeriesDefinition(state, definition.id);
  const results = activeSeriesResults(historicalResults, state.series?.[definition.id] || null);
  const changes = seriesDestructiveChanges(previous, definition, results);
  // The stored log is always the previous one (never caller-supplied).
  const { changeLog: _ignored, ...body } = definition;
  let stored = previous?.changeLog?.length ? { ...body, changeLog: [...previous.changeLog] } : body;
  if (changes.length) {
    if (!destructive || !String(destructive.reason ?? '').trim()) {
      const error = new Error(`This edit is destructive and needs an explicit confirmation with a reason: ${describeDestructiveChanges(changes).join('; ')}.`);
      error.code = SERIES_PROTECTED;
      error.changes = changes;
      throw error;
    }
    stored = appendSeriesChangeLog(stored, changes, { reason: destructive.reason, at });
  }
  return { ...state, seriesDefinitions: { ...(state.seriesDefinitions || {}), [definition.id]: stored } };
};
