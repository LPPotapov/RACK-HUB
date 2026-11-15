// Active Series state for native tournaments (RACK HUB PLATFORM — PHASE 4B).
// Pure functions; persistence lives in builderState.js.
//
//   SeriesState {
//     results: { [seriesTournamentId]: FinalizedEntry },
//     players: [{ canonicalPlayerId, name }]   // players created in the builder
//   }
//   FinalizedEntry { result (TournamentResult), finalizedAt, sourceTournamentId,
//                    revision, history: [{ revision, finalizedAt, reason }] }
//
// The Series reads `activeSeriesResults()` = imported historical results +
// finalized native results. A slot is written exactly once by "add"; any
// later write must be an explicit "replace" with a reason. Imported
// historical slots are never overwritten from the builder.

export const createSeriesState = () => ({ results: {}, players: [] });

export const activeSeriesResults = (historicalResults = {}, seriesState = null) => {
  const out = { ...historicalResults };
  Object.entries(seriesState?.results || {}).forEach(([slotId, entry]) => { out[slotId] = entry.result; });
  return out;
};

// mode: 'add' (default) | 'replace' (explicit correction, reason required)
export const finalizeSeriesSlot = (seriesState, { historicalResults = {}, result, finalizedAt, sourceTournamentId, mode = 'add', reason = '' }) => {
  const state = seriesState || createSeriesState();
  const slotId = result?.tournamentId;
  if (!slotId) throw new Error('The result has no series event slot.');
  if (historicalResults[slotId]) throw new Error(`Series slot ${slotId} already holds an imported historical result; it cannot be overwritten from the builder.`);
  const existing = state.results[slotId];
  if (mode === 'add' && existing) throw new Error(`Series slot ${slotId} already has a finalized result (revision ${existing.revision}). Use the explicit Replace/Correct action to change it.`);
  if (mode === 'replace' && !existing) throw new Error(`Series slot ${slotId} has no finalized result to replace.`);
  if (mode === 'replace' && !String(reason).trim()) throw new Error('Replacing a finalized series result needs a reason.');
  if (!['add', 'replace'].includes(mode)) throw new Error(`Unknown finalization mode ${mode}.`);
  const revision = existing ? existing.revision + 1 : 1;
  const entry = {
    result,
    finalizedAt,
    sourceTournamentId,
    revision,
    history: [...(existing?.history || []), { revision, finalizedAt, reason: mode === 'replace' ? String(reason).trim() : null }]
  };
  return { ...state, results: { ...state.results, [slotId]: entry } };
};

// Canonical id slug: lowercase ASCII, German umlauts transliterated the way
// the VM alias table does (Gäbler -> gaebler, Schönberger -> schoenberger,
// Drößler -> droessler), other diacritics stripped (Janoš -> janos).
export const slugifyPlayerName = (name) => String(name)
  .trim()
  .toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

// Creates a new canonical Series player. `known`: [{ canonicalPlayerId, name }]
// of the series (aliases + previously created). An exact (trimmed,
// case-insensitive) name match is refused — the director must pick that
// existing player instead; nothing is merged automatically.
export const createSeriesPlayer = (seriesState, { name, known = [], idPrefix }) => {
  const trimmed = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) throw new Error('Enter the new player\'s name.');
  const state = seriesState || createSeriesState();
  const all = [...known, ...state.players];
  const same = all.find((k) => k.name.trim().toLowerCase() === trimmed.toLowerCase());
  if (same) throw new Error(`${same.name} already exists in the series. Choose them from the player list instead of creating a new player.`);
  const slug = slugifyPlayerName(trimmed);
  if (!slug) throw new Error('The name needs at least one letter or digit.');
  const taken = new Set(all.map((k) => k.canonicalPlayerId));
  let id = `${idPrefix}${slug}`;
  for (let n = 2; taken.has(id); n += 1) id = `${idPrefix}${slug}-${n}`;
  const player = { canonicalPlayerId: id, name: trimmed };
  return { seriesState: { ...state, players: [...state.players, player] }, player };
};

// Last known GBR per canonical player: finalGbr from the most recent (by
// date) result that has one. Used only to PRE-FILL the starting GBR field;
// the director sees the source and can change it.
export const latestKnownGbr = (resultsByTournamentId, resolvePlayerKey) => {
  const out = new Map();
  Object.entries(resultsByTournamentId)
    .sort(([, a], [, b]) => String(a.date || '').localeCompare(String(b.date || '')))
    .forEach(([tournamentId, result]) => {
      (result.standings || []).forEach((row) => {
        if (!(row.finalGbr > 0)) return;
        const key = resolvePlayerKey(tournamentId, { playerId: row.playerId ?? null, player: String(row.player).trim() });
        if (key) out.set(key, { gbr: Math.round(row.finalGbr), tournamentId, tournamentName: result.name, date: result.date });
      });
    });
  return out;
};
