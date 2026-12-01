// Public projections of the Tournament Builder state for the public VM
// website (RACK HUB PLATFORM — PHASE 5).
//
//   projectPublicTournament(builderState)        -> PublicTournament
//   projectPublicSeries(builderState, catalog)   -> PublicSeries
//
// SECURITY BOUNDARY: everything returned here is published to a node any
// anonymous visitor can read. Every field is copied through an explicit
// allowlist below — the private BuilderState is never spread or passed
// through. Not published, by construction: the club database, Series
// player registries/created players, canonical player ids, starting-GBR
// sources, finalization/correction metadata, Series change logs, manual
// seed lists, pairing diagnostics, availability of players who are not
// part of the tournament, and anything authentication-related.
//
// Standings come from the existing engines (swissStandings /
// computeParticipantResultTable / computeCompetitionStandings); nothing is
// ranked here. Draft scores are copied as display data only — they never
// reach any standings computation (the engines only read confirmed
// results).
//
// Pure: no React, no Firebase, no storage, no clock.

import { activeSeriesResults } from './nativeSeries.js';
import { computeParticipantResultTable, currentStageDef } from './nativeTournament.js';
import { computeSwissStandings, isSwissRoundComplete, registeredRoundOf } from './swissStage.js';
import { describeScoring, koWinProbability } from './koStage.js';
import { competitionForm, SERIES_METRICS, seriesProgress } from './seriesEditor.js';
import { computeCompetitionStandings, createAliasDisplayNameResolver, createAliasPlayerKeyResolver } from './seriesStandings.js';
import { expectedScore } from '../domain/fixedRackBbs.js';

export const PUBLIC_TOURNAMENT_SCHEMA = 'rackhub.vm.public-tournament.v1';
export const PUBLIC_SERIES_SCHEMA = 'rackhub.vm.public-series.v1';

const round0 = (n) => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n)));
const pct = (p) => (p == null || !Number.isFinite(p) ? null : Math.round(p * 1000) / 10);
const draftOf = (d) => (d && (d.r1 != null || d.r2 != null) ? { r1: d.r1 ?? null, r2: d.r2 ?? null } : null);

const publicStageDef = (s) => ({
  id: s.id,
  type: s.type,
  name: s.name,
  scoring: describeScoring(s.scoring),
  ...(s.type === 'swiss_bbs'
    ? { rounds: s.rounds, prestigeEnabled: !!s.prestigeEnabled, rankEnabled: !!s.rankEnabled }
    : { bracketSize: s.bracketSize ?? null })
});

const publicSwissRow = (r, def) => ({
  position: r.position,
  playerId: r.id,
  name: r.name,
  mp: r.mp,
  rackDifferential: r.rackDifferential,
  perf: round0(r.avgPerf),
  gbr: round0(r.gbr),
  games: r.games,
  ...(def.prestigeEnabled ? { prestige: r.prestige ?? null } : {}),
  ...(def.rankEnabled ? { rank: r.eventScore ?? null } : {})
});

// Pairing-time GBR + win% (frozen at generation, like the director card).
const publicSwissMatch = (m, d) => {
  if (m.bye) return { id: String(m.id), bye: true, table: null, p1: { playerId: m.p1.id, name: m.p1.name }, p2: null, done: true, r1: null, r2: null, draft: null };
  return {
    id: String(m.id),
    bye: false,
    table: m.tbl ?? null,
    p1: { playerId: m.p1.id, name: m.p1.name, gbr: round0(m.p1.elo), winPct: pct(expectedScore(m.p1.elo, m.p2.elo, d)) },
    p2: { playerId: m.p2.id, name: m.p2.name, gbr: round0(m.p2.elo), winPct: pct(expectedScore(m.p2.elo, m.p1.elo, d)) },
    done: !!m.done,
    cancelled: !!m.cancelled,
    r1: m.done ? m.r1 : null,
    r2: m.done ? m.r2 : null,
    draft: m.done ? null : draftOf(m.draft)
  };
};

const publicSwissStage = (inst, def, stage) => {
  const adv = inst.definition.advanced;
  const numbers = Object.keys(stage.rounds || {}).map(Number).sort((a, b) => a - b);
  return {
    stageId: def.id,
    status: stage.status,
    currentRound: stage.currentRound,
    rounds: numbers.map((n) => {
      const round = stage.rounds[n];
      return {
        number: n,
        // Changes whenever the round's pairings are replaced (manual reseed);
        // public clients key match cards by it so a replaced match never
        // inherits an older card.
        pairingRevision: round.pairing?.manualEdits || 0,
        complete: isSwissRoundComplete(round),
        matches: round.matches.map((m) => publicSwissMatch(m, adv.d)),
        standings: computeSwissStandings(stage, def, adv, { throughRound: n }).map((r) => publicSwissRow(r, def))
      };
    }),
    results: computeSwissStandings(stage, def, adv).map((r) => publicSwissRow(r, def))
  };
};

const publicKoSide = (s, p) => (s ? { playerId: s.playerId, seed: s.seed ?? null, name: s.name, gbr: round0(s.gbr), winPct: pct(p) } : null);

const publicKoStage = (inst, def, stage) => ({
  stageId: def.id,
  status: stage.status,
  rounds: stage.rounds.map((r) => ({
    number: r.number,
    name: r.name,
    matches: r.matches.map((m) => {
      const p = koWinProbability(m, inst.definition.advanced.d);
      return {
        id: String(m.id),
        matchNumber: m.matchNumber ?? null,
        table: m.tbl ?? null,
        p1: publicKoSide(m.p1, p),
        p2: publicKoSide(m.p2, p == null ? null : 1 - p),
        done: !!m.done,
        r1: m.done ? m.r1 : null,
        r2: m.done ? m.r2 : null,
        winnerPlayerId: m.done ? (m.winnerPlayerId ?? null) : null,
        draft: m.done ? null : draftOf(m.draft)
      };
    })
  }))
});

const publicFinalRow = (r, swiss) => ({
  placement: r.placement,
  playerId: r.participant.id,
  name: r.participant.name,
  mp: r.matchPoints,
  rackDifferential: r.racksWon - r.racksLost,
  perf: round0(r.averagePerf),
  ...(swiss?.prestigeEnabled ? { prestige: r.prestige ?? null } : {}),
  ...(swiss?.rankEnabled ? { rank: r.eventScore ?? null } : {}),
  koWins: r.koWins ?? null,
  koEliminatedIn: r.koEliminatedIn ?? null,
  startingGbr: round0(r.startingGbr),
  finalGbr: round0(r.finalGbr)
});

export const projectPublicTournament = (builderState) => {
  const inst = builderState?.tournament || null;
  if (!inst) return { schema: PUBLIC_TOURNAMENT_SCHEMA, tournament: null };
  const defs = inst.definition.stages;
  const swissDef = defs.find((s) => s.type === 'swiss_bbs');
  const firstSwiss = swissDef && inst.stages?.[swissDef.id];
  const current = inst.status === 'setup' ? null : currentStageDef(inst);
  const registeredRound = new Map((firstSwiss?.players || []).map((p) => [p.id, registeredRoundOf(p)]));
  return {
    schema: PUBLIC_TOURNAMENT_SCHEMA,
    tournament: {
      id: inst.id,
      name: inst.definition.name || '',
      discipline: inst.definition.discipline || '',
      status: inst.status,
      finalized: !!inst.finalization,
      format: defs.map((s) => (s.type === 'ko' ? 'KO' : 'Swiss/BBS')).join(' → '),
      stages: defs.map(publicStageDef),
      currentStageId: current?.id ?? null,
      players: inst.participants.map((p) => ({
        playerId: p.id,
        name: p.name,
        startingGbr: round0(p.startingGbr),
        activeNextRound: inst.availability?.[p.id] !== false,
        registeredRound: registeredRound.get(p.id) ?? 1
      })),
      stageData: defs.filter((def) => inst.stages?.[def.id]).map((def) => (def.type === 'swiss_bbs'
        ? { type: 'swiss_bbs', ...publicSwissStage(inst, def, inst.stages[def.id]) }
        : { type: 'ko', ...publicKoStage(inst, def, inst.stages[def.id]) })),
      finalStandings: inst.status === 'complete' ? computeParticipantResultTable(inst).map((r) => publicFinalRow(r, swissDef)) : null
    }
  };
};

// catalog: [{ id, definition, aliases, historicalResults (object),
//             slotName?(slot) -> display name }]
// The caller (UI layer) supplies the bundled historical results; the
// application layer never reads files.
export const projectPublicSeries = (builderState, catalog) => ({
  schema: PUBLIC_SERIES_SCHEMA,
  series: (catalog || []).map((entry) => {
    const def = entry.definition;
    const results = activeSeriesResults(entry.historicalResults || {}, builderState?.series?.[entry.id] || null);
    const opts = { resolvePlayerKey: createAliasPlayerKeyResolver(entry.aliases || []), displayNameFor: createAliasDisplayNameResolver(entry.aliases || []) };
    const progress = seriesProgress(def, results);
    return {
      id: entry.id,
      name: def.name || '',
      season: def.season ?? null,
      complete: progress.complete,
      played: progress.played,
      total: progress.total,
      tournaments: def.tournaments.map((t) => ({
        id: t.tournamentId,
        name: entry.slotName ? entry.slotName(t) : t.name,
        discipline: t.discipline ?? null,
        played: results[t.tournamentId] != null
      })),
      competitions: def.competitions.map((c) => {
        const s = computeCompetitionStandings(c, results, opts);
        const total = c.tournamentIds.length;
        return {
          id: c.id,
          name: c.name,
          metric: SERIES_METRICS[competitionForm(c).metric]?.label || null,
          complete: s.complete,
          played: total - s.missingTournamentIds.length,
          total,
          title: s.title || null,
          rows: s.rows.map((r) => ({ position: r.position, player: r.player, total: r.total, events: r.events, medal: r.medal || null, title: r.title || null }))
        };
      })
    };
  })
});

// What "Publish Current to Cloud" would publish — shown to the director
// before any publication.
export const summarizeBuilderState = (builderState) => {
  const inst = builderState?.tournament || null;
  const finalized = Object.entries(builderState?.series || {}).flatMap(([seriesId, s]) => Object.entries(s.results || {}).map(([slotId, e]) => ({
    seriesId, slotId, name: e.result?.name || slotId, revision: e.revision ?? null
  })));
  return {
    tournament: inst ? { name: inst.definition.name || 'Unnamed tournament', status: inst.status, finalized: !!inst.finalization, players: inst.participants.length } : null,
    finalizedNativeResults: finalized,
    editedSeriesDefinitions: Object.keys(builderState?.seriesDefinitions || {}),
    clubDatabasePlayers: builderState?.clubDatabase?.players?.length ?? 0
  };
};
