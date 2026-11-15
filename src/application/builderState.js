// Tournament-builder state, local persistence and JSON backup/restore
// (RACK HUB PLATFORM — PHASE 4B). Pure except for the injected `storage`
// (anything with getItem/setItem/removeItem — window.localStorage in the UI).
//
//   BuilderState {
//     schema: 'rackhub.builder-state.v1',
//     tournament: TournamentInstance | null,   // the one local tournament
//     series: { [seriesId]: SeriesState }      // finalized native results + created players
//   }
//
// Storage keys are builder-specific and versioned; Canaletto keys are never
// touched. A later cloud sync can persist the same BuilderState document.

import { buildNativeTournamentResult, isFinalized, markFinalized, NATIVE_TOURNAMENT_SCHEMA } from './nativeTournament.js';
import { createSeriesState, finalizeSeriesSlot } from './nativeSeries.js';

export const BUILDER_STATE_SCHEMA = 'rackhub.builder-state.v1';
export const BUILDER_BACKUP_SCHEMA = 'rackhub.builder-backup.v1';
export const BUILDER_STORAGE_KEY = 'rackhub.builder.state.v1';
// Phase 4 stored only the bare TournamentInstance here; read once, migrated.
export const LEGACY_PHASE4_STORAGE_KEY = 'rackhub.nativeTournament.v1';

export const createBuilderState = () => ({ schema: BUILDER_STATE_SCHEMA, tournament: null, series: {} });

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

export const validateBuilderState = (state) => {
  if (!isObj(state)) return ['The saved data is not a builder state.'];
  if (state.schema !== BUILDER_STATE_SCHEMA) return [`Unknown builder data format "${state.schema}".`];
  return [
    ...(state.tournament == null ? [] : validateTournamentInstanceShape(state.tournament)),
    ...validateSeriesShape(state.series)
  ];
};

// Never throws. { state, error, raw }: `error` set (and state = fresh) when
// stored data exists but cannot be used; the raw text is returned so the UI
// can offer it for download before discarding.
export const loadBuilderState = (storage) => {
  let raw = null;
  try {
    raw = storage.getItem(BUILDER_STORAGE_KEY);
    if (raw == null) {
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
    return { state, error: null, raw: null };
  } catch (e) {
    return { state: createBuilderState(), error: `Saved builder data could not be read (${e.message}).`, raw };
  }
};

// Returns true when written. Never throws (storage full/blocked).
export const saveBuilderState = (storage, state) => {
  try {
    storage.setItem(BUILDER_STORAGE_KEY, JSON.stringify(state));
    storage.removeItem(LEGACY_PHASE4_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
};

export const clearBuilderStorage = (storage) => {
  try {
    storage.removeItem(BUILDER_STORAGE_KEY);
    storage.removeItem(LEGACY_PHASE4_STORAGE_KEY);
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
  return parsed.state;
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
