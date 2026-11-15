// Event Score (internally "Rank": `calcRank` / `config.use_rank`) — pure,
// faithful extraction of PoolTournamentApp.jsx's `calcRank()` (whitepaper
// §7.11). RACK HUB PLATFORM — PHASE 4 needs this outside React so a native
// tournament can produce the same Rank/Event Score the legacy app exports.
// This is NOT a formula change. Every constant, clamp and fallback below is
// copied from the component; the component itself is untouched.
//
//   Event Score = round(100 * Q * F)
//   Q = 0.70 * MP/R + 0.20 * RDnorm + 0.10 * PERFnorm
//   R        = tournament total rounds
//   RDnorm   = clamp((racksWon - racksLost) / (R * max_games), 0, 1)
//   PERFnorm = clamp(0.5 + (avgPerf - fieldAvgStartGbr) / 800, 0, 1)
//              (0.5 when the field average is not > 0)
//   F        = fieldAvgStartGbr / clubAvgGbr when both > 0, else 1
//
// Legacy inputs this mirrors exactly:
//   - `fieldStartGbrs`: the STARTING GBR of every player in the final table
//     (legacy: `players.find(pl => pl.id === p.id)?.elo || p.elo` over
//     `tournament.players`).
//   - `clubAverageGbr`: the average GBR of the imported club database
//     (legacy: mean of `clubDatabase[].elo`). Optional; absent -> F = 1.
//   - `avgPerf`: perf / perfCount (0 when no rated match).
// Descriptive only: never affects pairing, standings order, tie-breaking or
// GBR (whitepaper §7.11).

export const calculateEventScore = ({ mp = 0, racksWon = 0, racksLost = 0, avgPerf = 0, totalRounds, maxGames, fieldStartGbrs = [], clubAverageGbr = null }) => {
  const R = totalRounds;
  const RD = (racksWon || 0) - (racksLost || 0);
  const RD_max = R * maxGames;

  let rdComponent = 0;
  if (RD_max > 0) rdComponent = Math.max(0, Math.min(1, RD / RD_max));

  let avgEloField = 0;
  if (fieldStartGbrs.length > 0) avgEloField = fieldStartGbrs.reduce((sum, g) => sum + g, 0) / fieldStartGbrs.length;

  let fieldFactor = 1;
  if (clubAverageGbr > 0 && avgEloField > 0) fieldFactor = avgEloField / clubAverageGbr;

  let perfComponent = 0.5;
  if (avgEloField > 0) perfComponent = Math.max(0, Math.min(1, 0.5 + ((avgPerf || 0) - avgEloField) / 800));

  let mpComponent = 0;
  if (R > 0) mpComponent = (mp || 0) / R;

  const baseScore = 0.70 * mpComponent + 0.20 * rdComponent + 0.10 * perfComponent;
  return Math.round(100 * baseScore * fieldFactor);
};

// Club average GBR exactly as the legacy app derived it: the arithmetic mean
// of the `elo` column of the imported club database (PoolTournamentApp.jsx
// club-database upload: first line is a header, tab or comma separated,
// surrounding quotes stripped, `name = parts[0]`, `elo = parseInt(parts[1])
// || 1500`, rows without a name dropped). Returns { average, playerCount }
// or throws when the file holds no player row.
export const clubAverageFromDatabaseCsv = (text) => {
  const lines = String(text ?? '').split('\n').filter((line) => line.trim());
  if (lines.length < 2) throw new Error('The club database file has no player rows (expected a header line, then Name,GBR rows).');
  const separator = lines[0].includes('\t') ? '\t' : ',';
  const stripQuotes = (str) => {
    const trimmed = str.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) return trimmed.slice(1, -1);
    return trimmed;
  };
  const players = lines.slice(1).map((line) => {
    const parts = line.split(separator).map(stripQuotes);
    return { name: parts[0] || '', elo: parseInt(parts[1], 10) || 1500 };
  }).filter((p) => p.name);
  if (players.length === 0) throw new Error('The club database file has no player rows.');
  return { average: players.reduce((sum, p) => sum + (p.elo || 0), 0) / players.length, playerCount: players.length };
};
