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

// ---------------------------------------------------------------------------
// Player chooser model (PHASE 4C): Club Database x Series registry
// ---------------------------------------------------------------------------
//
// Three separate things:
//   A. Club Database      — the imported current roster (Name + GBR)
//   B. Series registry    — canonical identities known to a Series
//   C. Tournament players — participants of this tournament
// A club player is NOT a series player until they first play a series-linked
// tournament; then a canonical identity is created (or an existing one is
// linked by EXACT normalized name — never fuzzy).

// Exact-match key: Unicode NFC, trimmed, inner whitespace collapsed,
// case-insensitive. Nothing else (no umlaut folding, no fuzzy matching).
export const normalizePlayerName = (name) => String(name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// clubPlayers:   [{ name, gbr }]                       (A, may be empty)
// seriesPlayers: [{ canonicalPlayerId, name, names?, lastGbr? }] (B, may be empty;
//                `names` = every known spelling of that identity)
// Returns one row per person, sorted by name:
//   { key, name, clubGbr, canonicalPlayerId, lastGbr, inClub, defaultGbr,
//     gbrSource: 'club_database' | 'series_history' | null }
// Starting GBR default: the current club-database GBR; the latest series
// result only when the club database has no GBR for that person.
export const buildPlayerChoices = ({ clubPlayers = [], seriesPlayers = [] }) => {
  const byName = new Map();
  seriesPlayers.forEach((sp) => {
    [sp.name, ...(sp.names || [])].forEach((n) => {
      const k = normalizePlayerName(n);
      if (k && !byName.has(k)) byName.set(k, sp);
    });
  });
  const rows = [];
  const linked = new Set();
  clubPlayers.forEach((cp) => {
    const sp = byName.get(normalizePlayerName(cp.name)) || null;
    if (sp) linked.add(sp.canonicalPlayerId);
    rows.push({
      key: sp ? `series:${sp.canonicalPlayerId}` : `club:${normalizePlayerName(cp.name)}`,
      name: sp ? sp.name : cp.name,
      clubName: cp.name,
      clubGbr: cp.gbr ?? null,
      canonicalPlayerId: sp?.canonicalPlayerId || null,
      lastGbr: sp?.lastGbr || null,
      inClub: true
    });
  });
  seriesPlayers.forEach((sp) => {
    if (linked.has(sp.canonicalPlayerId)) return;
    rows.push({ key: `series:${sp.canonicalPlayerId}`, name: sp.name, clubName: null, clubGbr: null, canonicalPlayerId: sp.canonicalPlayerId, lastGbr: sp.lastGbr || null, inClub: false });
  });
  return rows
    .map((r) => ({
      ...r,
      defaultGbr: r.clubGbr ?? r.lastGbr?.gbr ?? null,
      gbrSource: r.clubGbr != null ? 'club_database' : r.lastGbr ? 'series_history' : null
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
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
