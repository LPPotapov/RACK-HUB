// TournamentDefinition — the CONFIGURATION of a native RACK HUB tournament
// (RACK HUB PLATFORM — PHASE 4). Pure, JSON-safe data: no scores, no
// results, no runtime state (that is TournamentInstance — see
// src/application/nativeTournament.js).
//
//   TournamentDefinition {
//     id, name, discipline,
//     seriesLink: { seriesId, seriesTournamentId } | null,
//     stages: [StageDefinition],
//     advanced: AdvancedSettings
//   }
//
// Exactly two stage types exist:
//   swiss_bbs — the existing Swiss/BBS engine (pairing.js, fixedRackBbs.js,
//               tournamentRecalculation.js), unchanged.
//   ko        — generic single elimination (src/application/koStage.js).
// A hybrid tournament is COMPOSITION ([swiss_bbs, ko]), never its own type.
// Supported flows: [swiss_bbs], [ko], [swiss_bbs, ko].
//
// Exactly two match scoring modes exist:
//   fixed_racks — { mode: 'fixed_racks', racks }
//   race_to     — { mode: 'race_to', raceTo }
// Swiss/BBS supports fixed_racks only: the BBS replay (recalculation,
// Event Score's RD_max = rounds * racks) is defined over a fixed rack count.
// KO supports both; a KO fixed_racks match needs an odd rack count so it
// always has a winner.
//
// StageDefinition (swiss_bbs) {
//   id, type: 'swiss_bbs', name,
//   rounds,
//   scoring,                       // fixed_racks
//   prestigeEnabled, rankEnabled,  // existing use_rp / use_rank
//   round1Seeding: 'cross_gbr' (default) | 'random' | 'gbr' | 'manual'
//   advancement: { type: 'none' } | { type: 'top_n', count }
// }
// Round 1 seeding maps onto the EXISTING pairing seed methods
// (generatePairings): cross_gbr -> 'cross_elo' (sort by GBR, top half vs
// bottom half), random -> 'random', gbr -> 'elo' (sort by GBR, then normal
// cost-based Swiss pairing), manual -> 'manual' (director order, paired
// 1v2, 3v4, ...). Round 2+ always uses normal Swiss/BBS pairing.
//
// StageDefinition (ko) {
//   id, type: 'ko', name,
//   bracketSize,                   // 2 | 4 | 8 | 16 | 32
//   scoring,                       // fixed_racks (odd racks) | race_to
//   entrantSource: { type: 'registry' } | { type: 'stage', stageId }
//   seeding: 'stage_placement' | 'gbr' | 'random' | 'manual'
// }
//
// AdvancedSettings — the existing BBS/GBR/Prestige engine parameters
// (tournamentModel.js createConfig() defaults) plus the existing Canaletto
// KO GBR weight; nothing new is invented here:
//   d, k_m, k_r, rp_per_round, rp_per_mp, rp_elo_multiplier,
//   ranking_system ('classic' | 'racks'), koGbrWeight, clubAverageGbr
//
// Presets are templates only: applying one COPIES its values into a new
// editable definition; the definition keeps no link to the preset.

import { createConfig } from './tournamentModel.js';

export const STAGE_TYPES = ['swiss_bbs', 'ko'];
export const SCORING_MODES = ['fixed_racks', 'race_to'];
export const ROUND1_SEEDINGS = ['cross_gbr', 'random', 'gbr', 'manual'];
export const KO_SEEDINGS = ['stage_placement', 'gbr', 'random', 'manual'];
export const KO_BRACKET_SIZES = [2, 4, 8, 16, 32];
export const RANKING_SYSTEMS = ['classic', 'racks'];

// Existing seed-method names understood by generatePairings()/startTournament().
export const ROUND1_SEED_METHOD = { cross_gbr: 'cross_elo', random: 'random', gbr: 'elo', manual: 'manual' };

export const ROUND1_SEEDING_LABEL = { cross_gbr: 'Cross GBR', random: 'Random', gbr: 'GBR', manual: 'Manual Seed' };
export const KO_SEEDING_LABEL = { stage_placement: 'Previous stage placement', gbr: 'GBR', random: 'Random', manual: 'Manual Seed' };

// Matches the Canaletto KO default (canalettoKo.js DEFAULT_KO_GBR_WEIGHT);
// duplicated as a literal only because src/domain must not import
// src/application. tests/native-tournament.test.js asserts they are equal.
export const DEFAULT_KO_GBR_WEIGHT = 0.5;

export const defaultAdvancedSettings = () => {
  const c = createConfig();
  return {
    d: c.d,
    k_m: c.k_m,
    k_r: c.k_r,
    rp_per_round: c.rp_per_round,
    rp_per_mp: c.rp_per_mp,
    rp_elo_multiplier: c.rp_elo_multiplier,
    ranking_system: c.ranking_system,
    koGbrWeight: DEFAULT_KO_GBR_WEIGHT,
    clubAverageGbr: null,
    // Where clubAverageGbr came from: { type: 'club_database', playerCount,
    // fileName } (mean of an imported Name,GBR club database — the legacy
    // app's only source) or { type: 'manual' }. Informational only.
    clubAverageSource: null
  };
};

export const createSwissStage = ({ id = 'swiss', name = 'Swiss/BBS', rounds = 4, racks = 6, prestigeEnabled = true, rankEnabled = true, round1Seeding = 'cross_gbr', advancement = { type: 'none' } } = {}) => ({
  id,
  type: 'swiss_bbs',
  name,
  rounds,
  scoring: { mode: 'fixed_racks', racks },
  prestigeEnabled,
  rankEnabled,
  round1Seeding,
  advancement
});

export const createKoStageDefinition = ({ id = 'ko', name = 'Knockout', bracketSize = 8, scoring = { mode: 'race_to', raceTo: 7 }, entrantSource = { type: 'registry' }, seeding = 'gbr' } = {}) => ({
  id,
  type: 'ko',
  name,
  bracketSize,
  scoring,
  entrantSource,
  seeding
});

export const createTournamentDefinition = ({ id, name = '', discipline = '', seriesLink = null, stages = [], advanced = defaultAdvancedSettings() } = {}) => ({
  id,
  name,
  discipline,
  seriesLink,
  stages,
  advanced
});

export const SWISS_PRESETS = [
  { id: 'swiss-4r-8racks', label: 'Swiss BBS · 4 Rounds · 8 Racks', rounds: 4, racks: 8 },
  { id: 'swiss-4r-6racks', label: 'Swiss BBS · 4 Rounds · 6 Racks', rounds: 4, racks: 6 },
  { id: 'swiss-5r-6racks', label: 'Swiss BBS · 5 Rounds · 6 Racks', rounds: 5, racks: 6 },
  { id: 'swiss-5r-8racks', label: 'Swiss BBS · 5 Rounds · 8 Racks', rounds: 5, racks: 8 }
];

// Preset -> brand-new, fully editable definition (deep copy, no preset id kept).
export const definitionFromPreset = (presetId, { id, name = '', discipline = '' } = {}) => {
  const preset = SWISS_PRESETS.find((p) => p.id === presetId);
  if (!preset) throw new Error(`Unknown preset "${presetId}"`);
  return createTournamentDefinition({
    id,
    name,
    discipline,
    stages: [createSwissStage({ rounds: preset.rounds, racks: preset.racks })]
  });
};

// "Create From Scratch": no stages yet; the director adds them.
export const emptyDefinition = ({ id, name = '', discipline = '' } = {}) => createTournamentDefinition({ id, name, discipline, stages: [] });

// ---------------------------------------------------------------------------
// Stage-list editing (pre-start only; the instance layer enforces locking)
// ---------------------------------------------------------------------------

export const addSwissStage = (definition) => {
  if (definition.stages.some((s) => s.type === 'swiss_bbs')) throw new Error('This tournament already has a Swiss/BBS stage.');
  if (definition.stages.length > 0) throw new Error('A Swiss/BBS stage must be the first stage.');
  return { ...definition, stages: [createSwissStage()] };
};

export const addKoStage = (definition) => {
  if (definition.stages.some((s) => s.type === 'ko')) throw new Error('This tournament already has a KO stage.');
  const swiss = definition.stages.find((s) => s.type === 'swiss_bbs');
  if (swiss) {
    const ko = createKoStageDefinition({ entrantSource: { type: 'stage', stageId: swiss.id }, seeding: 'stage_placement' });
    return {
      ...definition,
      stages: [
        ...definition.stages.map((s) => (s.id === swiss.id ? { ...s, advancement: { type: 'top_n', count: ko.bracketSize } } : s)),
        ko
      ]
    };
  }
  return { ...definition, stages: [...definition.stages, createKoStageDefinition()] };
};

export const removeStage = (definition, stageId) => {
  const stages = definition.stages.filter((s) => s.id !== stageId);
  return {
    ...definition,
    stages: stages.map((s) => {
      if (s.type === 'swiss_bbs' && !stages.some((o) => o.type === 'ko')) return { ...s, advancement: { type: 'none' } };
      if (s.type === 'ko' && s.entrantSource?.type === 'stage' && !stages.some((o) => o.id === s.entrantSource.stageId)) {
        return { ...s, entrantSource: { type: 'registry' }, seeding: s.seeding === 'stage_placement' ? 'gbr' : s.seeding };
      }
      return s;
    })
  };
};

export const updateStage = (definition, stageId, patch) => ({
  ...definition,
  stages: definition.stages.map((s) => (s.id === stageId ? { ...s, ...patch } : s))
});

// ---------------------------------------------------------------------------
// Validation (director-readable messages)
// ---------------------------------------------------------------------------

const isPosInt = (n) => Number.isInteger(n) && n > 0;

export const validateScoring = (scoring, { stageLabel, requireWinner }) => {
  const errors = [];
  if (!scoring || !SCORING_MODES.includes(scoring.mode)) {
    errors.push(`${stageLabel}: choose a scoring mode (fixed racks or race-to).`);
    return errors;
  }
  if (scoring.mode === 'fixed_racks') {
    if (!isPosInt(scoring.racks)) errors.push(`${stageLabel}: fixed racks needs a rack count of at least 1.`);
    else if (requireWinner && scoring.racks % 2 === 0) errors.push(`${stageLabel}: a KO match with fixed racks needs an odd rack count (${scoring.racks} racks could end in a draw). Use an odd number or race-to.`);
  }
  if (scoring.mode === 'race_to' && !isPosInt(scoring.raceTo)) errors.push(`${stageLabel}: race-to needs a target of at least 1.`);
  return errors;
};

// Structural validation of the definition alone (no players/tables).
export const validateTournamentDefinition = (definition) => {
  const errors = [];
  if (!definition || typeof definition !== 'object') return { valid: false, errors: ['Tournament definition is missing.'] };
  if (typeof definition.name !== 'string' || definition.name.trim() === '') errors.push('Give the tournament a name.');
  if (typeof definition.discipline !== 'string' || definition.discipline.trim() === '') errors.push('Choose a discipline.');
  if (definition.seriesLink && (!definition.seriesLink.seriesId || !definition.seriesLink.seriesTournamentId)) {
    errors.push('Series link needs both a series and an event slot (or remove the link).');
  }

  const stages = Array.isArray(definition.stages) ? definition.stages : [];
  if (stages.length === 0) errors.push('Add at least one stage (Swiss/BBS or KO).');

  const seen = new Set();
  stages.forEach((s) => {
    if (seen.has(s.id)) errors.push(`Duplicate stage id "${s.id}".`);
    seen.add(s.id);
    if (!STAGE_TYPES.includes(s.type)) errors.push(`Unknown stage type "${s.type}".`);
  });

  const types = stages.map((s) => s.type).join('>');
  if (stages.length > 0 && !['swiss_bbs', 'ko', 'swiss_bbs>ko'].includes(types)) {
    errors.push('Supported formats are: Swiss/BBS only, KO only, or Swiss/BBS followed by KO.');
  }

  stages.forEach((s, index) => {
    const label = `Stage ${index + 1} (${s.type === 'ko' ? 'KO' : 'Swiss/BBS'})`;
    if (s.type === 'swiss_bbs') {
      if (!isPosInt(s.rounds)) errors.push(`${label}: number of rounds must be at least 1.`);
      if (s.scoring?.mode !== 'fixed_racks') errors.push(`${label}: Swiss/BBS uses fixed racks (race-to is only available for KO stages).`);
      errors.push(...validateScoring(s.scoring, { stageLabel: label, requireWinner: false }));
      if (typeof s.prestigeEnabled !== 'boolean') errors.push(`${label}: Prestige must be on or off.`);
      if (typeof s.rankEnabled !== 'boolean') errors.push(`${label}: Rank must be on or off.`);
      if (!ROUND1_SEEDINGS.includes(s.round1Seeding)) errors.push(`${label}: choose a Round 1 seeding.`);
      const next = stages[index + 1];
      if (next) {
        if (s.advancement?.type !== 'top_n' || !isPosInt(s.advancement.count)) {
          errors.push(`${label}: choose how many players advance to the next stage.`);
        } else if (next.type === 'ko' && s.advancement.count !== next.bracketSize) {
          errors.push(`${label}: ${s.advancement.count} players advance, but the KO bracket has ${next.bracketSize} places. They must match.`);
        }
      } else if (s.advancement && s.advancement.type !== 'none') {
        errors.push(`${label}: there is no later stage, so advancement must be "none".`);
      }
    }
    if (s.type === 'ko') {
      if (!KO_BRACKET_SIZES.includes(s.bracketSize)) errors.push(`${label}: bracket size must be one of ${KO_BRACKET_SIZES.join(', ')}.`);
      errors.push(...validateScoring(s.scoring, { stageLabel: label, requireWinner: true }));
      if (!KO_SEEDINGS.includes(s.seeding)) errors.push(`${label}: choose a KO seeding method.`);
      const src = s.entrantSource;
      if (src?.type === 'stage') {
        const source = stages.find((o) => o.id === src.stageId);
        if (!source) errors.push(`${label}: entrants come from an unknown stage "${src.stageId}".`);
        else if (stages.indexOf(source) >= index) errors.push(`${label}: entrants must come from an earlier stage.`);
      } else if (src?.type === 'registry') {
        if (s.seeding === 'stage_placement') errors.push(`${label}: "previous stage placement" seeding needs a previous stage. Use GBR, Random or Manual.`);
        if (index !== 0) errors.push(`${label}: a KO that takes players from the registry must be the first stage.`);
      } else {
        errors.push(`${label}: choose where KO entrants come from.`);
      }
    }
  });

  const adv = definition.advanced || {};
  ['d', 'k_m', 'k_r'].forEach((k) => { if (!(typeof adv[k] === 'number' && adv[k] > 0)) errors.push(`Advanced: ${k} must be a positive number.`); });
  ['rp_per_round', 'rp_per_mp', 'rp_elo_multiplier'].forEach((k) => { if (!(typeof adv[k] === 'number' && adv[k] >= 0)) errors.push(`Advanced: ${k} must be zero or more.`); });
  if (!RANKING_SYSTEMS.includes(adv.ranking_system)) errors.push('Advanced: standings order must be Classic or Rack Differential.');
  if (!(typeof adv.koGbrWeight === 'number' && adv.koGbrWeight >= 0 && adv.koGbrWeight <= 1)) errors.push('Advanced: KO GBR weight must be between 0 and 1.');
  if (adv.clubAverageGbr != null && !(Number.isInteger(adv.clubAverageGbr) && adv.clubAverageGbr > 0)) errors.push('Club average GBR must be a positive whole number (e.g. 1538) or empty.');
  // Event Score's field factor F = field average / club average. The legacy
  // app silently used F = 1 when no club database was imported; a real
  // tournament must not, so Rank cannot start without the club average.
  if (stages.some((s) => s.type === 'swiss_bbs' && s.rankEnabled) && !(typeof adv.clubAverageGbr === 'number' && adv.clubAverageGbr > 0)) {
    errors.push('Rank (Event Score) needs the club average GBR: import the club GBR database or enter the average. Without it the Event Score would be wrong.');
  }

  return { valid: errors.length === 0, errors };
};

// ---------------------------------------------------------------------------
// Series slot defaults (e.g. VM 2026 · 8-Ball Part 2)
// ---------------------------------------------------------------------------
// SlotDefaults { discipline, ranking_system, prestigeEnabled, rankEnabled }.
// Applying them is a convenience, not a lock: the director may still change
// anything, and seriesSlotWarnings() names every Series-critical deviation.

export const applySeriesSlotDefaults = (definition, defaults) => {
  if (!defaults) return definition;
  return {
    ...definition,
    discipline: defaults.discipline ?? definition.discipline,
    advanced: { ...definition.advanced, ...(defaults.ranking_system ? { ranking_system: defaults.ranking_system } : {}) },
    stages: definition.stages.map((s) => (s.type === 'swiss_bbs'
      ? { ...s, ...(defaults.prestigeEnabled != null ? { prestigeEnabled: defaults.prestigeEnabled } : {}), ...(defaults.rankEnabled != null ? { rankEnabled: defaults.rankEnabled } : {}) }
      : s))
  };
};

const RANKING_LABEL = { classic: 'Classic', racks: 'Rack Differential' };

export const seriesSlotWarnings = (definition, defaults) => {
  if (!defaults) return [];
  const warnings = [];
  const swiss = definition.stages.filter((s) => s.type === 'swiss_bbs');
  if (defaults.discipline && definition.discipline !== defaults.discipline) warnings.push(`This series slot is ${defaults.discipline}, but the tournament discipline is ${definition.discipline || 'not set'}.`);
  if (defaults.ranking_system && definition.advanced?.ranking_system !== defaults.ranking_system) warnings.push(`The series events are ordered by ${RANKING_LABEL[defaults.ranking_system]}, but this tournament uses ${RANKING_LABEL[definition.advanced?.ranking_system] || 'another order'}.`);
  if ((defaults.prestigeEnabled || defaults.rankEnabled) && swiss.length === 0) warnings.push('Without a Swiss/BBS stage this tournament produces no Prestige or Rank, so it adds nothing to the series totals.');
  if (defaults.prestigeEnabled && swiss.some((s) => !s.prestigeEnabled)) warnings.push('Prestige is switched off, but the series sums Prestige from this event.');
  if (defaults.rankEnabled && swiss.some((s) => !s.rankEnabled)) warnings.push('Rank (Event Score) is switched off, but the series sums Rank from this event.');
  return warnings;
};
