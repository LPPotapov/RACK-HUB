// TournamentInstance — the RUNTIME state of a native RACK HUB tournament
// (RACK HUB PLATFORM — PHASE 4). Configuration lives in the embedded
// TournamentDefinition (src/domain/tournamentDefinition.js); everything that
// happens while playing lives here.
//
//   TournamentInstance {
//     schema, id, status: 'setup' | 'running' | 'complete',
//     definition,                 // editable only while status === 'setup'
//     participants: [Participant],// permanent registry — never shrinks after start
//     availability: { [participantId]: boolean },  // for the NEXT Swiss round only
//     tables: [label],            // tournament resource, editable any time
//     stages: { [stageId]: StageInstance },
//     currentStageIndex,          // null before start
//     manualSeeds: { [stageId]: [participantId] },
//     koSeedOverride: { [stageId]: [participantId] } // reviewed order before KO generation
//     finishedAt
//   }
//   Participant { id (integer, tournament-local), name, startingGbr,
//                 canonicalPlayerId (cross-tournament identity for Series, optional),
//                 registeredBeforeStart }
//
// Locking: after start the definition (stage types, rounds, scoring, racks/
// race) is frozen. Still allowed: tables, next-round availability, late
// joins during Swiss, KO seed review before the KO bracket exists, drafts
// and confirmed results.
//
// All commands are pure: (instance, args) -> new instance, throwing a
// director-readable Error when the action is not allowed.

import { DEFAULT_KO_GBR_WEIGHT as CANALETTO_KO_GBR_WEIGHT } from './canalettoKo.js';
import { assignKoTable, confirmKoMatch, createKoBracket, isKoStageComplete, koChampion, koPlacements, koPlayerSummary, setKoDraft } from './koStage.js';
import {
  addSwissLatePlayer,
  assignSwissTable,
  closeSwissStage,
  computeSwissStandings,
  confirmSwissMatch,
  createSwissStageInstance,
  generateSwissRound,
  isSwissRoundComplete,
  isSwissStageFinished,
  setSwissDraft
} from './swissStage.js';
import { createParticipant, createStandingsRow, createTournamentResult } from '../domain/tournamentResult.js';
import { validateTournamentDefinition } from '../domain/tournamentDefinition.js';

export const NATIVE_TOURNAMENT_SCHEMA = 'rackhub.native-tournament.v1';
export { CANALETTO_KO_GBR_WEIGHT };

export const createTournamentInstance = ({ id, definition }) => ({
  schema: NATIVE_TOURNAMENT_SCHEMA,
  id,
  status: 'setup',
  definition,
  participants: [],
  availability: {},
  tables: [],
  stages: {},
  currentStageIndex: null,
  manualSeeds: {},
  koSeedOverride: {},
  finishedAt: null,
  finalization: null, // { finalizedAt, date, revision } once finalized
  corrections: [] // [{ reason, startedAt, previousFinalization }]
});

export const isFinalized = (inst) => !!inst?.finalization;

const stageDefs = (inst) => inst.definition.stages;
export const currentStageDef = (inst) => (inst.currentStageIndex == null ? null : stageDefs(inst)[inst.currentStageIndex]);
export const currentStage = (inst) => {
  const def = currentStageDef(inst);
  return def ? inst.stages[def.id] : null;
};
const gbrConfig = (inst) => ({ d: inst.definition.advanced.d, k_m: inst.definition.advanced.k_m, k_r: inst.definition.advanced.k_r });
const requireStatus = (inst, status, action) => {
  if (inst.status !== status) throw new Error(`${action} is only possible while the tournament is ${status === 'setup' ? 'in setup' : status}.`);
};

// ---------------------------------------------------------------------------
// Setup (definition editable)
// ---------------------------------------------------------------------------

export const updateDefinition = (inst, definition) => {
  requireStatus(inst, 'setup', 'Changing the format');
  return { ...inst, definition };
};

const nextParticipantId = (inst) => inst.participants.reduce((max, p) => Math.max(max, p.id), 0) + 1;

export const addParticipant = (inst, { name, startingGbr, canonicalPlayerId = null }) => {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) throw new Error('Enter a player name.');
  if (!(typeof startingGbr === 'number' && Number.isFinite(startingGbr) && startingGbr > 0)) throw new Error(`Enter a starting GBR for ${trimmed}.`);
  if (inst.participants.some((p) => p.name.trim().toLowerCase() === trimmed.toLowerCase())) throw new Error(`${trimmed} is already registered.`);
  if (canonicalPlayerId && inst.participants.some((p) => p.canonicalPlayerId === canonicalPlayerId)) throw new Error(`Player id ${canonicalPlayerId} is already registered.`);
  if (inst.status === 'complete') throw new Error('The tournament is finished.');

  const participant = { id: nextParticipantId(inst), name: trimmed, startingGbr, canonicalPlayerId: canonicalPlayerId || null, registeredBeforeStart: inst.status === 'setup' };
  if (inst.status === 'setup') {
    return { ...inst, participants: [...inst.participants, participant], availability: { ...inst.availability, [participant.id]: true } };
  }

  // Late join: only into a running Swiss stage, before its next round.
  if (inst.definition.seriesLink && !canonicalPlayerId) throw new Error(`${trimmed} has no series player identity. Choose a series player or create a new one.`);
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  if (!def || def.type !== 'swiss_bbs' || stage.status !== 'running') throw new Error('Players can only join while a Swiss/BBS stage is running. Once KO starts the field is locked.');
  if (stage.currentRound >= def.rounds) throw new Error('All Swiss rounds have been generated; it is too late to join.');
  return {
    ...inst,
    participants: [...inst.participants, participant],
    availability: { ...inst.availability, [participant.id]: true },
    stages: { ...inst.stages, [def.id]: addSwissLatePlayer(stage, { id: participant.id, name: participant.name, elo: startingGbr }) }
  };
};

export const removeParticipant = (inst, participantId) => {
  requireStatus(inst, 'setup', 'Removing a player');
  const { [participantId]: _omit, ...availability } = inst.availability;
  return { ...inst, participants: inst.participants.filter((p) => p.id !== participantId), availability };
};

export const updateParticipant = (inst, participantId, patch) => {
  requireStatus(inst, 'setup', 'Editing a player');
  return { ...inst, participants: inst.participants.map((p) => (p.id === participantId ? { ...p, ...patch } : p)) };
};

// Next-round availability. Never touches already generated rounds.
export const setAvailability = (inst, participantId, active) => {
  if (!inst.participants.some((p) => p.id === participantId)) throw new Error('Unknown player.');
  const def = currentStageDef(inst);
  if (inst.status === 'running' && def?.type === 'ko') throw new Error('The KO field is locked; availability cannot change.');
  if (inst.status === 'complete') throw new Error('The tournament is finished.');
  return { ...inst, availability: { ...inst.availability, [participantId]: !!active } };
};

// Tables are a tournament resource. Changing the list never touches a match.
export const setTables = (inst, labels) => {
  const clean = [];
  labels.map((l) => String(l).trim()).filter(Boolean).forEach((l) => { if (!clean.includes(l)) clean.push(l); });
  return { ...inst, tables: clean };
};

export const setManualSeeds = (inst, stageId, order) => ({ ...inst, manualSeeds: { ...inst.manualSeeds, [stageId]: [...order] } });

// ---------------------------------------------------------------------------
// Validation before start (director-readable)
// ---------------------------------------------------------------------------

export const validateForStart = (inst) => {
  const errors = [...validateTournamentDefinition(inst.definition).errors];
  const stages = stageDefs(inst);
  const first = stages[0];
  const ids = new Set();
  inst.participants.forEach((p) => {
    if (ids.has(p.id)) errors.push(`Duplicate player id ${p.id}.`);
    ids.add(p.id);
    if (!(p.startingGbr > 0)) errors.push(`${p.name}: starting GBR is missing.`);
  });
  const canonical = inst.participants.map((p) => p.canonicalPlayerId).filter(Boolean);
  if (new Set(canonical).size !== canonical.length) errors.push('Two players share the same player id.');
  const available = inst.participants.filter((p) => inst.availability[p.id] !== false);

  if (first?.type === 'swiss_bbs') {
    if (available.length < 2) errors.push('Register at least two available players.');
    const ko = stages[1];
    if (ko && inst.participants.length < ko.bracketSize) errors.push(`The KO stage needs ${ko.bracketSize} qualifiers, but only ${inst.participants.length} players are registered.`);
    if (first.round1Seeding === 'manual') errors.push(...validateSeedOrder(inst.manualSeeds[first.id], available.map((p) => p.id), 'Round 1 manual seeding'));
  }
  if (first?.type === 'ko') {
    if (available.length !== first.bracketSize) errors.push(`The KO bracket has ${first.bracketSize} places but ${available.length} players are available. Register exactly ${first.bracketSize}.`);
    if (first.seeding === 'manual') errors.push(...validateSeedOrder(inst.manualSeeds[first.id], available.map((p) => p.id), 'KO manual seeding'));
  }
  if (inst.tables.length === 0) errors.push('Add at least one table.');
  const link = inst.definition.seriesLink;
  if (link) {
    if (!link.seriesTournamentId) errors.push('Choose the series event slot this tournament is for.');
    const unmapped = inst.participants.filter((p) => !p.canonicalPlayerId);
    if (unmapped.length) errors.push(`Not linked to a series player: ${unmapped.map((p) => p.name).join(', ')}. Remove them and add them through the series player list.`);
  }
  return { valid: errors.length === 0, errors };
};

const validateSeedOrder = (order, requiredIds, label) => {
  const errors = [];
  if (!Array.isArray(order) || order.length === 0) return [`${label}: put every player in order first.`];
  if (new Set(order).size !== order.length) errors.push(`${label}: a player is listed twice.`);
  const req = new Set(requiredIds);
  if (order.length !== req.size || !order.every((id) => req.has(id))) errors.push(`${label}: the order must contain each available player exactly once.`);
  return errors;
};

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const seededFromRegistry = (inst, stageDef, random) => {
  const field = inst.participants.filter((p) => inst.availability[p.id] !== false);
  let ordered;
  if (stageDef.seeding === 'manual') ordered = inst.manualSeeds[stageDef.id].map((id) => field.find((p) => p.id === id));
  else if (stageDef.seeding === 'random') {
    ordered = [...field];
    for (let i = ordered.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
  } else ordered = [...field].sort((a, b) => (b.startingGbr - a.startingGbr) || (a.id - b.id));
  return ordered.map((p) => ({ playerId: p.id, name: p.name, gbr: p.startingGbr }));
};

export const startTournament = (inst, { random = Math.random } = {}) => {
  requireStatus(inst, 'setup', 'Starting');
  const { valid, errors } = validateForStart(inst);
  if (!valid) throw new Error(errors.join('\n'));
  const first = stageDefs(inst)[0];
  let stage;
  if (first.type === 'swiss_bbs') {
    const base = createSwissStageInstance({ stageId: first.id, players: inst.participants.map((p) => ({ id: p.id, name: p.name, elo: p.startingGbr })) });
    stage = generateSwissRound(base, first, inst.definition.advanced, {
      activePlayerIds: inst.participants.filter((p) => inst.availability[p.id] !== false).map((p) => p.id),
      tableLabels: inst.tables,
      manualOrder: inst.manualSeeds[first.id],
      random
    });
  } else {
    stage = createKoBracket({ stageId: first.id, bracketSize: first.bracketSize, scoring: first.scoring, seededEntrants: seededFromRegistry(inst, first, random), tableLabels: inst.tables });
  }
  return { ...inst, status: 'running', currentStageIndex: 0, stages: { [first.id]: stage } };
};

// ---------------------------------------------------------------------------
// Swiss operation
// ---------------------------------------------------------------------------

const requireSwiss = (inst) => {
  requireStatus(inst, 'running', 'This action');
  const def = currentStageDef(inst);
  if (def.type !== 'swiss_bbs') throw new Error('The current stage is not Swiss/BBS.');
  return { def, stage: currentStage(inst) };
};

const putStage = (inst, stage) => ({ ...inst, stages: { ...inst.stages, [stage.stageId]: stage } });

export const setSwissMatchDraft = (inst, roundNumber, matchId, draft) => {
  const { stage } = requireSwiss(inst);
  return putStage(inst, setSwissDraft(stage, roundNumber, matchId, draft));
};

export const confirmSwissResult = (inst, roundNumber, matchId, score) => {
  const { def, stage } = requireSwiss(inst);
  return putStage(inst, confirmSwissMatch(stage, def, roundNumber, matchId, score));
};

// Round-transition data for the director's "Generate next round" screen.
export const roundTransitionPreview = (inst) => {
  const { def, stage } = requireSwiss(inst);
  const nextRound = stage.currentRound + 1;
  const previous = stage.rounds[stage.currentRound];
  const everActive = new Set(Object.values(stage.rounds).flatMap((r) => r.activePlayerIds));
  const rows = inst.participants.map((p) => ({
    id: p.id,
    name: p.name,
    active: inst.availability[p.id] !== false,
    isNew: !everActive.has(p.id),
    playedPreviousRound: !!previous?.activePlayerIds.includes(p.id)
  }));
  const active = rows.filter((r) => r.active);
  return {
    completedRound: stage.currentRound,
    nextRound,
    canGenerate: nextRound <= def.rounds && isSwissRoundComplete(previous),
    rows,
    summary: { active: active.length, absent: rows.length - active.length, new: active.filter((r) => r.isNew).length, bye: active.length % 2 === 1 },
    tables: inst.tables
  };
};

// Snapshot active ids -> pairing engine -> matches.
export const generateNextSwissRound = (inst, { random = Math.random } = {}) => {
  const { def, stage } = requireSwiss(inst);
  const activePlayerIds = inst.participants.filter((p) => inst.availability[p.id] !== false).map((p) => p.id);
  return putStage(inst, generateSwissRound(stage, def, inst.definition.advanced, { activePlayerIds, tableLabels: inst.tables, random }));
};

export const swissStandings = (inst, stageId) => {
  const def = stageDefs(inst).find((s) => s.id === stageId);
  return computeSwissStandings(inst.stages[stageId], def, inst.definition.advanced);
};

// ---------------------------------------------------------------------------
// Swiss -> KO
// ---------------------------------------------------------------------------

// Qualifiers for the stage after the current Swiss stage, in seed order
// (final Swiss placement, or the director's reviewed order).
export const koTransitionPreview = (inst) => {
  const { def, stage } = requireSwiss(inst);
  const ko = stageDefs(inst)[inst.currentStageIndex + 1];
  if (!ko) throw new Error('There is no stage after this Swiss stage.');
  if (!isSwissStageFinished(stage, def)) throw new Error(`Finish all ${def.rounds} Swiss rounds first.`);
  const standings = computeSwissStandings(stage, def, inst.definition.advanced);
  const qualifiers = standings.slice(0, def.advancement.count);
  const override = inst.koSeedOverride[ko.id];
  const ordered = override ? override.map((id) => qualifiers.find((q) => q.id === id)) : qualifiers;
  return { koStage: ko, standings, qualifiers, seedOrder: ordered, manuallyAdjusted: !!override };
};

export const setKoSeedOrder = (inst, stageId, order) => {
  const preview = koTransitionPreview(inst);
  if (preview.koStage.id !== stageId) throw new Error('Unknown KO stage.');
  const errors = validateSeedOrder(order, preview.qualifiers.map((q) => q.id), 'KO seed order');
  if (errors.length) throw new Error(errors.join('\n'));
  return { ...inst, koSeedOverride: { ...inst.koSeedOverride, [stageId]: [...order] } };
};

export const startKoFromSwiss = (inst) => {
  const preview = koTransitionPreview(inst);
  const { def, stage } = requireSwiss(inst);
  const closed = closeSwissStage(stage, def);
  const ko = preview.koStage;
  const bracket = createKoBracket({
    stageId: ko.id,
    bracketSize: ko.bracketSize,
    scoring: ko.scoring,
    seededEntrants: preview.seedOrder.map((q) => ({ playerId: q.id, name: q.name, gbr: q.gbr })),
    tableLabels: inst.tables
  });
  return {
    ...inst,
    currentStageIndex: inst.currentStageIndex + 1,
    stages: { ...inst.stages, [closed.stageId]: closed, [ko.id]: bracket }
  };
};

// ---------------------------------------------------------------------------
// KO operation
// ---------------------------------------------------------------------------

const requireKo = (inst) => {
  requireStatus(inst, 'running', 'This action');
  const def = currentStageDef(inst);
  if (def.type !== 'ko') throw new Error('The current stage is not a KO stage.');
  return { def, stage: currentStage(inst) };
};

export const setKoMatchDraft = (inst, matchId, draft) => putStage(inst, setKoDraft(requireKo(inst).stage, matchId, draft));

export const confirmKoResult = (inst, matchId, score) => {
  const { stage } = requireKo(inst);
  return putStage(inst, confirmKoMatch(stage, matchId, score, { gbrConfig: gbrConfig(inst), koGbrWeight: inst.definition.advanced.koGbrWeight, tableLabels: inst.tables }));
};

// Manual table reassignment for any unconfirmed match of the current stage.
export const assignMatchTable = (inst, { roundNumber, matchId, table }) => {
  requireStatus(inst, 'running', 'Assigning a table');
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  return putStage(inst, def.type === 'ko' ? assignKoTable(stage, matchId, table) : assignSwissTable(stage, roundNumber, matchId, table));
};

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------

export const canFinish = (inst) => {
  if (inst.status !== 'running') return false;
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  if (inst.currentStageIndex !== stageDefs(inst).length - 1) return false;
  return def.type === 'ko' ? isKoStageComplete(stage) : isSwissStageFinished(stage, def);
};

// Reopen a finished tournament to correct a result of its final stage.
// A finalized tournament needs an explicit correction with a reason; its
// Series result stays in force until the corrected result is finalized
// again with an explicit Replace.
export const reopenTournament = (inst, { reason = '', startedAt } = {}) => {
  requireStatus(inst, 'complete', 'Reopening');
  if (inst.finalization && !String(reason).trim()) throw new Error('Give a reason for correcting a finalized tournament.');
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  const reopened = def.type === 'swiss_bbs' ? { ...stage, status: 'running' } : stage;
  return {
    ...inst,
    status: 'running',
    finishedAt: null,
    finalization: null,
    corrections: inst.finalization ? [...(inst.corrections || []), { reason: String(reason).trim(), startedAt, previousFinalization: inst.finalization }] : (inst.corrections || []),
    stages: { ...inst.stages, [reopened.stageId]: reopened }
  };
};

// Marks a complete tournament finalized; `date` is frozen for its result.
export const markFinalized = (inst, { finalizedAt, date }) => {
  requireStatus(inst, 'complete', 'Finalizing');
  if (inst.finalization) throw new Error('This tournament is already finalized.');
  const revision = (inst.corrections || []).length + 1;
  return { ...inst, finalization: { finalizedAt, date, revision } };
};

export const finishTournament = (inst, { finishedAt }) => {
  if (!canFinish(inst)) throw new Error('The final stage is not complete yet.');
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  const closed = def.type === 'swiss_bbs' ? closeSwissStage(stage, def) : stage;
  return { ...inst, status: 'complete', finishedAt, stages: { ...inst.stages, [closed.stageId]: closed } };
};

// ---------------------------------------------------------------------------
// Final table (shared by result + UI)
// ---------------------------------------------------------------------------

// Rows: { placement, participant, matchPoints, prestige, eventScore, racksWon,
// racksLost, startingGbr, finalGbr, swissPosition, koWins, koEliminatedIn }
export const computeFinalTable = (inst) => {
  const defs = stageDefs(inst);
  const swissDef = defs.find((d) => d.type === 'swiss_bbs');
  const koDef = defs.find((d) => d.type === 'ko');
  const byId = new Map(inst.participants.map((p) => [p.id, p]));
  const rows = new Map();

  if (swissDef && inst.stages[swissDef.id]) {
    computeSwissStandings(inst.stages[swissDef.id], swissDef, inst.definition.advanced).forEach((s) => {
      rows.set(s.id, {
        placement: s.position,
        participant: byId.get(s.id),
        matchPoints: s.mp,
        prestige: s.prestige,
        eventScore: s.eventScore,
        racksWon: s.racksWon,
        racksLost: s.racksLost,
        averagePerf: s.avgPerf,
        games: s.games,
        startingGbr: s.startingGbr,
        finalGbr: s.gbr,
        swissPosition: s.position,
        koWins: null,
        koEliminatedIn: null
      });
    });
  }

  const ko = koDef ? inst.stages[koDef.id] : null;
  if (ko && isKoStageComplete(ko)) {
    const summary = koPlayerSummary(ko);
    koPlacements(ko).forEach(({ playerId, placement, eliminatedIn }) => {
      const s = summary.get(playerId);
      const existing = rows.get(playerId);
      const p = byId.get(playerId);
      rows.set(playerId, {
        ...(existing || {
          participant: p,
          matchPoints: s.wins,
          prestige: null,
          eventScore: null,
          racksWon: s.racksWon,
          racksLost: s.racksLost,
          averagePerf: null,
          games: s.played,
          startingGbr: p.startingGbr,
          swissPosition: null
        }),
        placement,
        finalGbr: s.finalGbr,
        koWins: s.wins,
        koEliminatedIn: eliminatedIn
      });
    });
  }

  return [...rows.values()].sort((a, b) => (a.placement - b.placement) || ((a.swissPosition ?? 0) - (b.swissPosition ?? 0)) || (a.participant.id - b.participant.id));
};

// ---------------------------------------------------------------------------
// Native TournamentResult — the same generic schema Series consumes
// ---------------------------------------------------------------------------

const matchHistory = (inst) => {
  const out = [];
  stageDefs(inst).forEach((def) => {
    const stage = inst.stages[def.id];
    if (!stage) return;
    if (def.type === 'swiss_bbs') {
      Object.values(stage.rounds).sort((a, b) => a.number - b.number).forEach((r) => r.matches.forEach((m) => out.push({
        stageId: def.id, stageType: def.type, round: r.number, matchId: m.id, table: m.tbl,
        p1: m.p1.id, p1Name: m.p1.name, p2: m.bye ? null : m.p2.id, p2Name: m.bye ? null : m.p2.name,
        r1: m.r1, r2: m.r2, bye: !!m.bye, done: !!m.done, cancelled: !!m.cancelled
      })));
    } else {
      stage.rounds.forEach((r) => r.matches.forEach((m) => out.push({
        stageId: def.id, stageType: def.type, round: r.number, roundName: r.name, matchId: m.id, table: m.tbl,
        p1: m.p1?.playerId ?? null, p1Name: m.p1?.name ?? null, p1Seed: m.p1?.seed ?? null,
        p2: m.p2?.playerId ?? null, p2Name: m.p2?.name ?? null, p2Seed: m.p2?.seed ?? null,
        r1: m.r1, r2: m.r2, bye: false, done: m.done, winner: m.winnerPlayerId,
        p1PreGbr: m.p1?.gbr ?? null, p2PreGbr: m.p2?.gbr ?? null, rawDelta: m.rawDelta, appliedDelta: m.appliedDelta
      })));
    }
  });
  return out;
};

// `date`: YYYY-MM-DD of the event. tournamentId is the Series slot id when
// linked (so a Series finds it), else the instance id.
export const buildNativeTournamentResult = (inst, { date }) => {
  if (inst.status !== 'complete') throw new Error('Finish the tournament before producing its result.');
  const table = computeFinalTable(inst);
  const swissDef = stageDefs(inst).find((d) => d.type === 'swiss_bbs');
  return createTournamentResult({
    tournamentId: inst.definition.seriesLink?.seriesTournamentId || inst.id,
    name: inst.definition.name,
    date,
    discipline: inst.definition.discipline,
    participants: inst.participants.map((p) => createParticipant({ playerId: p.canonicalPlayerId, name: p.name })),
    standings: table.map((row) => createStandingsRow({
      placement: row.placement,
      playerId: row.participant.canonicalPlayerId,
      player: row.participant.name,
      matchPoints: row.matchPoints,
      ...(swissDef?.prestigeEnabled && row.prestige != null ? { prestige: row.prestige } : {}),
      ...(swissDef?.rankEnabled && row.eventScore != null ? { eventScore: row.eventScore } : {}),
      games: row.games,
      racksWon: row.racksWon,
      racksLost: row.racksLost,
      rackDifferential: row.racksWon - row.racksLost,
      ...(row.averagePerf != null ? { averagePerf: Math.round(row.averagePerf) } : {}),
      startingGbr: Math.round(row.startingGbr),
      finalGbr: Math.round(row.finalGbr),
      gbrChange: Math.round(row.finalGbr) - Math.round(row.startingGbr),
      tournamentPlayerId: row.participant.id,
      ...(row.swissPosition != null ? { swissPosition: row.swissPosition } : {}),
      ...(row.koWins != null ? { koWins: row.koWins, koEliminatedIn: row.koEliminatedIn } : {})
    })),
    matches: matchHistory(inst),
    source: {
      type: 'native',
      completeness: 'full',
      format: 'rackhub-native',
      stages: stageDefs(inst).map((d) => ({ id: d.id, type: d.type, scoring: d.scoring, ...(d.type === 'swiss_bbs' ? { rounds: d.rounds } : { bracketSize: d.bracketSize }) })),
      seriesLink: inst.definition.seriesLink || null
    }
  });
};

// ---------------------------------------------------------------------------
// Public/live projection boundary (no Firebase, no UI)
// ---------------------------------------------------------------------------

export const projectLiveState = (inst) => {
  const def = currentStageDef(inst);
  const stage = currentStage(inst);
  const base = {
    tournament: { id: inst.id, name: inst.definition.name, discipline: inst.definition.discipline, status: inst.status },
    stage: null,
    matches: [],
    standings: null,
    bracket: null
  };
  if (!def || !stage) return base;
  if (def.type === 'swiss_bbs') {
    const round = stage.rounds[stage.currentRound];
    return {
      ...base,
      stage: { id: def.id, type: def.type, name: def.name, round: stage.currentRound, totalRounds: def.rounds },
      matches: (round?.matches || []).map((m) => ({ id: m.id, table: m.tbl, p1: m.p1.name, p2: m.bye ? null : m.p2.name, bye: !!m.bye, done: !!m.done, score: m.done ? { r1: m.r1, r2: m.r2 } : null, draft: m.draft })),
      standings: computeSwissStandings(stage, def, inst.definition.advanced).map((s) => ({ position: s.position, name: s.name, mp: s.mp, rackDifferential: s.rackDifferential, gbr: Math.round(s.gbr), prestige: s.prestige, eventScore: s.eventScore }))
    };
  }
  const champion = isKoStageComplete(stage) ? koChampion(stage) : null;
  return {
    ...base,
    stage: { id: def.id, type: def.type, name: def.name },
    matches: stage.rounds.flatMap((r) => r.matches.filter((m) => m.p1 && m.p2 && !m.done).map((m) => ({ id: m.id, round: r.name, table: m.tbl, p1: m.p1.name, p2: m.p2.name, draft: m.draft }))),
    bracket: { rounds: stage.rounds.map((r) => ({ name: r.name, matches: r.matches.map((m) => ({ id: m.id, p1: m.p1 && { seed: m.p1.seed, name: m.p1.name }, p2: m.p2 && { seed: m.p2.seed, name: m.p2.name }, score: m.done ? { r1: m.r1, r2: m.r2 } : null, draft: m.draft, winner: m.winnerPlayerId })) })), champion: champion?.name || null }
  };
};
