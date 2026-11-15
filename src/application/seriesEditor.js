// Tournament Series management (RACK HUB PLATFORM — PHASE 4C).
//
// Pure edit commands over the EXISTING generic SeriesDefinition
// (domain/seriesModel.js). There is no second series model and no second
// standings engine: standings always come from application/seriesStandings.js
// over the definition these commands produce.
//
// Director-facing vocabulary is mapped onto the generic model:
//   slot         = SeriesTournamentRef { tournamentId, discipline, name }
//   competition  = SeriesCompetition, edited through a simple form:
//     { name, slotIds, metric: 'prestige' | 'rank' | 'placement',
//       medals: boolean (Top 3), title: string | '' (position 1) }
//     metric -> type + scoringConfig (sum) + rankingConfig:
//       prestige  -> type 'prestige',  sum of Prestige,      higher first
//       rank      -> type 'rank',      sum of Event Score,   higher first
//       placement -> type 'placement', sum of placement,     lower first
//   Completion (engine rule, unchanged): a competition is complete when every
//   one of its slots has a result; medals/title are only awarded then.
//
// Ids are generated here and never shown to the director.
//
// PROTECTION (enforced at the save seam, builderState.saveSeriesDefinitionInState,
// using seriesDestructiveChanges below — never only in the UI):
//   - removing a slot that holds a result (historical or finalized), and
//   - any material change to a COMPLETE competition (its slots, metric,
//     aggregation, ranking order or awards, or removing it)
// are destructive edits: rejected unless the caller takes the explicit
// destructive path with a reason. Every destructive edit is recorded in the
// definition's `changeLog` ([{ revision, at, action, target, targetName,
// reason }]), which travels with the definition through local persistence
// and backup/restore.
// Removing a slot never deletes result data. The removed slot is kept in
// `removedTournaments` and can be RESTORED with its original stable id, so
// its result re-attaches; a new slot never reuses a removed slot's id.

import { SUM_POLICY } from './seriesScoring.js';
import { isCompetitionComplete } from './seriesStandings.js';
import { createSeriesCompetition, createSeriesDefinition, createSeriesTournamentRef, validateSeriesDefinition } from '../domain/seriesModel.js';

export const SERIES_METRICS = {
  prestige: { label: 'Prestige', type: 'prestige', metric: 'prestige', order: 'desc' },
  rank: { label: 'Rank (Event Score)', type: 'rank', metric: 'eventScore', order: 'desc' },
  placement: { label: 'Placement', type: 'placement', metric: 'placement', order: 'asc' }
};

export const SERIES_DISCIPLINES = ['8-Ball', '9-Ball', '10-Ball', '14.1'];

const slug = (text) => String(text ?? '').trim().toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const uniqueId = (base, taken) => {
  const root = base || 'item';
  let id = root;
  for (let n = 2; taken.has(id); n += 1) id = `${root}-${n}`;
  return id;
};

const requireText = (value, what) => {
  const t = String(value ?? '').trim();
  if (!t) throw new Error(`Enter the ${what}.`);
  return t;
};

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

export const createNewSeries = ({ name, season = '' }, existingIds = []) => {
  const n = requireText(name, 'series name');
  const id = uniqueId(`series-${slug(n)}`, new Set(existingIds));
  return createSeriesDefinition({ id, name: n, season: String(season ?? '').trim(), tournaments: [], competitions: [] });
};

// General metadata only. Never touches slots/competitions, so standings are
// unaffected.
export const updateSeriesGeneral = (def, { name = def.name, season = def.season } = {}) => ({
  ...def,
  name: requireText(name, 'series name'),
  season: String(season ?? '').trim()
});

// ---------------------------------------------------------------------------
// Slots (series tournaments)
// ---------------------------------------------------------------------------

export const addSeriesSlot = (def, { name, discipline }) => {
  const n = requireText(name, 'tournament name');
  const d = requireText(discipline, 'discipline');
  const taken = new Set([...def.tournaments.map((t) => t.tournamentId), ...(def.removedTournaments || []).map((r) => r.slot.tournamentId)]);
  const tournamentId = uniqueId(`${def.id}-${slug(n)}`, taken);
  return { ...def, tournaments: [...def.tournaments, createSeriesTournamentRef({ tournamentId, discipline: d, name: n })] };
};

export const updateSeriesSlot = (def, tournamentId, { name, discipline }) => {
  if (!def.tournaments.some((t) => t.tournamentId === tournamentId)) throw new Error('Unknown tournament slot.');
  return {
    ...def,
    tournaments: def.tournaments.map((t) => (t.tournamentId === tournamentId
      ? { ...t, ...(name !== undefined ? { name: requireText(name, 'tournament name') } : {}), ...(discipline !== undefined ? { discipline: requireText(discipline, 'discipline') } : {}) }
      : t))
  };
};

export const moveSeriesSlot = (def, tournamentId, direction) => {
  const i = def.tournaments.findIndex((t) => t.tournamentId === tournamentId);
  if (i < 0) throw new Error('Unknown tournament slot.');
  const j = i + (direction < 0 ? -1 : 1);
  if (j < 0 || j >= def.tournaments.length) return def;
  const tournaments = [...def.tournaments];
  [tournaments[i], tournaments[j]] = [tournaments[j], tournaments[i]];
  return { ...def, tournaments };
};

// Removes the slot from the series and from every competition, remembering
// where it was (removedTournaments) so restoreSeriesSlot() can put it back
// with the SAME id. Whether this is destructive (slot has a result) is
// decided at the save seam. A competition left without slots is reported by
// validation, never silently deleted.
export const removeSeriesSlot = (def, tournamentId) => {
  const index = def.tournaments.findIndex((t) => t.tournamentId === tournamentId);
  if (index < 0) throw new Error('Unknown tournament slot.');
  const slot = def.tournaments[index];
  const competitionIds = def.competitions.filter((c) => c.tournamentIds.includes(tournamentId)).map((c) => c.id);
  return {
    ...def,
    tournaments: def.tournaments.filter((t) => t.tournamentId !== tournamentId),
    competitions: def.competitions.map((c) => ({ ...c, tournamentIds: c.tournamentIds.filter((id) => id !== tournamentId) })),
    removedTournaments: [...(def.removedTournaments || []).filter((r) => r.slot.tournamentId !== tournamentId), { slot, index, competitionIds }]
  };
};

// Puts a removed slot back with its ORIGINAL id (so its historical/finalized
// result re-attaches), at its old position, and back into the competitions
// that counted it (those that still exist).
export const restoreSeriesSlot = (def, tournamentId) => {
  const removed = (def.removedTournaments || []).find((r) => r.slot.tournamentId === tournamentId);
  if (!removed) throw new Error('This tournament slot was not removed.');
  if (def.tournaments.some((t) => t.tournamentId === tournamentId)) throw new Error('This tournament slot is already in the series.');
  const tournaments = [...def.tournaments];
  tournaments.splice(Math.min(removed.index, tournaments.length), 0, removed.slot);
  const order = tournaments.map((t) => t.tournamentId);
  return {
    ...def,
    tournaments,
    competitions: def.competitions.map((c) => (removed.competitionIds.includes(c.id) && !c.tournamentIds.includes(tournamentId)
      ? { ...c, tournamentIds: order.filter((id) => id === tournamentId || c.tournamentIds.includes(id)) }
      : c)),
    removedTournaments: def.removedTournaments.filter((r) => r.slot.tournamentId !== tournamentId)
  };
};

// ---------------------------------------------------------------------------
// Competitions
// ---------------------------------------------------------------------------

export const competitionForm = (c) => {
  const metric = Object.entries(SERIES_METRICS).find(([, m]) => m.type === c.type)?.[0] || 'prestige';
  return {
    id: c.id,
    name: c.name,
    slotIds: [...c.tournamentIds],
    metric,
    medals: (c.awardConfig?.medalPositions || 0) >= 3,
    title: c.awardConfig?.title || ''
  };
};

const competitionFromForm = (id, { name, slotIds = [], metric, medals = false, title = '' }) => {
  const m = SERIES_METRICS[metric];
  if (!m) throw new Error('Choose what the competition counts: Prestige, Rank or Placement.');
  const t = String(title ?? '').trim();
  return createSeriesCompetition({
    id,
    name: requireText(name, 'competition name'),
    type: m.type,
    tournamentIds: [...slotIds],
    scoringConfig: { method: SUM_POLICY, params: { metric: m.metric } },
    rankingConfig: { order: m.order },
    awardConfig: { ...(t ? { title: t } : {}), ...(medals ? { medalPositions: 3 } : {}) }
  });
};

const checkSlots = (def, slotIds) => {
  const known = new Set(def.tournaments.map((t) => t.tournamentId));
  const missing = slotIds.filter((id) => !known.has(id));
  if (missing.length) throw new Error('A competition can only count tournaments of this series.');
  if (slotIds.length === 0) throw new Error('Tick at least one tournament this competition counts.');
};

export const addSeriesCompetition = (def, form) => {
  checkSlots(def, form.slotIds || []);
  const id = uniqueId(`${def.id}-${slug(form.name)}`, new Set(def.competitions.map((c) => c.id)));
  return { ...def, competitions: [...def.competitions, competitionFromForm(id, form)] };
};

// Keeps the competition id (and so its identity) stable.
export const updateSeriesCompetition = (def, competitionId, form) => {
  if (!def.competitions.some((c) => c.id === competitionId)) throw new Error('Unknown competition.');
  checkSlots(def, form.slotIds || []);
  return { ...def, competitions: def.competitions.map((c) => (c.id === competitionId ? competitionFromForm(c.id, form) : c)) };
};

export const removeSeriesCompetition = (def, competitionId) => ({ ...def, competitions: def.competitions.filter((c) => c.id !== competitionId) });

// ---------------------------------------------------------------------------
// Validation (director-readable, on top of the generic structural check)
// ---------------------------------------------------------------------------

export const validateSeriesForEditor = (def) => {
  const errors = [];
  const slotName = new Map(def.tournaments.map((t) => [t.tournamentId, t.name]));
  if (!String(def.name ?? '').trim()) errors.push('The series needs a name.');
  if (def.tournaments.length === 0) errors.push('Add at least one tournament slot.');
  def.tournaments.forEach((t, i) => {
    if (!String(t.name ?? '').trim()) errors.push(`Tournament ${i + 1} needs a name.`);
    if (!String(t.discipline ?? '').trim()) errors.push(`${t.name || `Tournament ${i + 1}`} needs a discipline.`);
  });
  if (def.competitions.length === 0) errors.push('Add at least one competition.');
  def.competitions.forEach((c) => {
    if (c.tournamentIds.length === 0) errors.push(`${c.name}: tick at least one tournament.`);
    c.tournamentIds.filter((id) => !slotName.has(id)).forEach(() => errors.push(`${c.name} counts a tournament that is not in this series.`));
  });
  const generic = validateSeriesDefinition(def);
  // Report generic errors only when the friendly checks found nothing, so a
  // director never sees internal ids for a problem already explained.
  return { valid: errors.length === 0 && generic.valid, errors: errors.length ? errors : generic.errors };
};

// Builder defaults for a slot of ANY series, derived from its configuration:
// the slot's discipline and name, Rack Differential order (the BBS standings
// order every series export used), Prestige on when a Prestige competition
// counts the slot, Rank on when a Rank competition does.
export const genericSlotDefaults = (def, tournamentId) => {
  const slot = def.tournaments.find((t) => t.tournamentId === tournamentId);
  if (!slot) return null;
  const counting = def.competitions.filter((c) => c.tournamentIds.includes(tournamentId));
  return {
    name: slot.name,
    discipline: slot.discipline,
    ranking_system: 'racks',
    prestigeEnabled: counting.some((c) => c.type === 'prestige'),
    rankEnabled: counting.some((c) => c.type === 'rank')
  };
};

// Which slots each competition needs and how far it is (for overviews).
export const seriesProgress = (def, resultsBySlot) => {
  const played = def.tournaments.filter((t) => resultsBySlot[t.tournamentId] != null).length;
  return { played, total: def.tournaments.length, complete: def.tournaments.length > 0 && played === def.tournaments.length };
};

// ---------------------------------------------------------------------------
// Destructive-edit detection + change log
// ---------------------------------------------------------------------------

const material = (c) => JSON.stringify({ t: [...c.tournamentIds].sort(), type: c.type, s: c.scoringConfig, r: c.rankingConfig ?? null, a: c.awardConfig ?? null });

// Destructive differences between the stored definition and a proposed one,
// given the series' ACTIVE results (historical + finalized), keyed by slot id:
//   remove_slot_with_result, remove_completed_competition,
//   change_completed_competition
// Returns [{ action, target, targetName }]. Renames, season, slot order and
// changes to incomplete competitions are not destructive.
export const seriesDestructiveChanges = (previous, next, resultsBySlot = {}) => {
  if (!previous) return [];
  const changes = [];
  const nextSlots = new Set(next.tournaments.map((t) => t.tournamentId));
  previous.tournaments.forEach((t) => {
    if (!nextSlots.has(t.tournamentId) && resultsBySlot[t.tournamentId] != null) {
      changes.push({ action: 'remove_slot_with_result', target: t.tournamentId, targetName: t.name });
    }
  });
  previous.competitions.forEach((c) => {
    if (!isCompetitionComplete(c, resultsBySlot)) return;
    const after = next.competitions.find((x) => x.id === c.id);
    if (!after) changes.push({ action: 'remove_completed_competition', target: c.id, targetName: c.name });
    else if (material(after) !== material(c)) changes.push({ action: 'change_completed_competition', target: c.id, targetName: c.name });
  });
  return changes;
};

export const DESTRUCTIVE_ACTION_LABEL = {
  remove_slot_with_result: 'removes a tournament that has a result',
  remove_completed_competition: 'removes a completed competition',
  change_completed_competition: 'changes a completed competition (its awards may change)'
};

export const describeDestructiveChanges = (changes) => changes.map((c) => `"${c.targetName}" — ${DESTRUCTIVE_ACTION_LABEL[c.action]}`);

// Appends the destructive changes to the definition's change log.
export const appendSeriesChangeLog = (def, changes, { reason, at }) => {
  const log = [...(def.changeLog || [])];
  changes.forEach((c) => log.push({ revision: log.length + 1, at: at || null, action: c.action, target: c.target, targetName: c.targetName, reason: String(reason).trim() }));
  return { ...def, changeLog: log };
};
