// Series competition STANDINGS (RACK HUB PLATFORM — PHASE 3).
//
//   TournamentResult[]  ->  SeriesCompetition (config)  ->  standings
//
// Turns the per-player, per-tournament contributions resolved by
// seriesScoring.js into one competition's standings table: additive
// aggregation, participation count, ordering, completion state and
// config-driven awards. Nothing here knows about any specific series —
// every behavior comes from the competition's own configuration:
//
//   scoringConfig  -> what ONE event contributes per player (policy + params)
//   rankingConfig  -> { order: 'desc' (default) | 'asc' }
//   awardConfig    -> { medalPositions?, title? }
//
// AGGREGATION: total = SUM of a player's resolved per-event contributions;
// events = number of the competition's tournaments in which that player
// HAS a resolved contribution. Unresolved contributions are reported, never
// counted as 0.
//
// ORDERING: total (per rankingConfig.order), then playerKey (the canonical
// player id) ascending. The id fallback exists ONLY to give a stable,
// deterministic list when totals are equal — it is NOT a sporting
// tie-break and makes no claim that one tied player performed better.
// Deliberately NOT used: placement, best finish, latest result,
// head-to-head, GBR, MP, event count.
//
// COMPLETION: a competition is complete when a TournamentResult has been
// supplied for EVERY tournamentId it references (a TournamentResult is by
// definition a finished tournament's outcome — see tournamentResult.js).
// Standings are always computed; `provisional` is true until complete.
//
// AWARDS: only when complete. Positions 1..medalPositions get MEDAL_LABELS
// in order; `title` goes to position 1.
//
// Pure: no React, no storage, no I/O.

import { resolveCanonicalPlayerId } from '../domain/playerIdentity.js';
import { DEFAULT_SERIES_POLICY_REGISTRY, resolveTournamentContributionsForAllPlayers } from './seriesScoring.js';

export const MEDAL_LABELS = ['Gold', 'Silver', 'Bronze'];

export const isCompetitionComplete = (competition, resultsByTournamentId = {}) =>
  competition.tournamentIds.every((id) => resultsByTournamentId[id] != null);

const defaultResolvePlayerKey = (_tournamentId, playerRef) =>
  (playerRef.playerId != null ? playerRef.playerId : null);

// options:
//   policyRegistry     — method -> policy fn (default: generic registry)
//   resolvePlayerKey   — (tournamentId, { playerId, player }) => key | null.
//                        Identity mapping is the caller's (e.g. an alias
//                        table). When it returns null the trimmed source
//                        name is used as key and the name is reported in
//                        `unmappedPlayers` — never fuzzy-matched.
//   displayNameFor     — (key, fallbackName) => string
export const computeCompetitionStandings = (competition, resultsByTournamentId = {}, options = {}) => {
  const {
    policyRegistry = DEFAULT_SERIES_POLICY_REGISTRY,
    resolvePlayerKey = defaultResolvePlayerKey,
    displayNameFor = (_key, fallbackName) => fallbackName
  } = options;

  const direction = competition.rankingConfig?.order === 'asc' ? 1 : -1;

  const byKey = new Map();
  const unresolvedContributions = [];
  const unmappedPlayers = [];
  const missingTournamentIds = [];

  competition.tournamentIds.forEach((tournamentId) => {
    const result = resultsByTournamentId[tournamentId];
    if (!result) { missingTournamentIds.push(tournamentId); return; }

    resolveTournamentContributionsForAllPlayers(competition, result, policyRegistry).forEach((entry) => {
      const sourceName = typeof entry.player === 'string' ? entry.player : '';
      const trimmed = sourceName.trim();
      if (!entry.ok) {
        unresolvedContributions.push({ tournamentId, player: sourceName, reason: entry.reason });
        return;
      }
      let key = resolvePlayerKey(tournamentId, { playerId: entry.playerId, player: trimmed });
      if (key == null) {
        key = `name:${trimmed}`;
        unmappedPlayers.push({ tournamentId, player: sourceName });
      }
      if (!byKey.has(key)) byKey.set(key, { playerKey: key, player: displayNameFor(key, trimmed), total: 0, events: 0, contributions: [] });
      const row = byKey.get(key);
      row.total += entry.value;
      row.events += 1;
      row.contributions.push({ tournamentId, sourceName, value: entry.value, source: entry.source });
    });
  });

  const rows = [...byKey.values()].sort((a, b) => {
    if (a.total !== b.total) return direction * (a.total - b.total);
    return a.playerKey < b.playerKey ? -1 : a.playerKey > b.playerKey ? 1 : 0;
  });

  const complete = isCompetitionComplete(competition, resultsByTournamentId);
  const medalPositions = complete ? Math.min(competition.awardConfig?.medalPositions || 0, rows.length) : 0;
  const title = competition.awardConfig?.title || null;
  rows.forEach((r, i) => {
    r.position = i + 1;
    r.medal = i < medalPositions ? (MEDAL_LABELS[i] || null) : null;
    r.title = complete && title && i === 0 ? title : null;
  });

  return {
    competitionId: competition.id,
    name: competition.name,
    complete,
    provisional: !complete,
    title,
    titleHolder: complete && title && rows.length > 0 ? rows[0].playerKey : null,
    rows,
    missingTournamentIds,
    unresolvedContributions,
    unmappedPlayers
  };
};

export const computeSeriesStandings = (series, resultsByTournamentId = {}, options = {}) =>
  series.competitions.map((competition) => computeCompetitionStandings(competition, resultsByTournamentId, options));

// Identity helpers for imported results that only carry display names.
// Surrounding whitespace is trimmed before the EXACT alias lookup (raw names
// stay untouched on the TournamentResult); nothing is fuzzy-matched.

export const createAliasPlayerKeyResolver = (aliases) => (tournamentId, playerRef) => {
  if (playerRef.playerId != null) return playerRef.playerId;
  return resolveCanonicalPlayerId(aliases, tournamentId, String(playerRef.player).trim());
};

export const createAliasDisplayNameResolver = (aliases) => {
  const names = new Map();
  aliases.forEach((a) => { if (!names.has(a.canonicalPlayerId)) names.set(a.canonicalPlayerId, a.sourceName.trim()); });
  return (key, fallbackName) => names.get(key) || fallbackName;
};
