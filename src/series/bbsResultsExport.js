// Generic parser for BBS "Final Results" CSV exports (RACK HUB PLATFORM —
// PHASE 3). Turns the CSV text of ONE exported tournament into a
// TournamentResult. Not specific to any series: it understands the export
// FORMAT (all known frontend revisions), not any event.
//
// Export layout (observed across 8-/9-/10-Ball and 14.1 exports):
//   "Key:,Value" metadata lines
//   blank line
//   standings header + one row per player
//   optional blank line + "Individual Matches" + header + match rows
//
// Header vocabulary differences between revisions are normalized here:
//   first "Rank" | "Placement"               -> placement
//   second "Rank" | "Event Score"            -> eventScore
//   "Start ELO" | "Start GBR"                -> startingGbr (same for Final/Change)
// Every raw cell is ALSO preserved verbatim under `sourceColumns`, and the
// raw player name is preserved exactly as exported (no trimming here —
// identity mapping trims only for alias lookup, see seriesStandings.js).
// No value is invented: an empty or "-" cell becomes null.
//
// Pure: takes text, returns data. Never reads files.

import { createParticipant, createStandingsRow, createTournamentResult } from '../domain/tournamentResult.js';

// Minimal RFC-4180-style CSV reader: quoted fields, doubled quotes, CRLF.
export const parseCsvText = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
};

export const parseExportNumber = (cell) => {
  if (cell == null) return null;
  const s = String(cell).trim();
  if (s === '' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const isBlankRow = (row) => row.every((c) => c.trim() === '');

const NUMERIC_COLUMNS = {
  'Match Points': 'matchPoints',
  Prestige: 'prestige',
  'Event Score': 'eventScore',
  Games: 'games',
  'Racks Won': 'racksWon',
  'Racks Lost': 'racksLost',
  'Rack Diff': 'rackDifferential',
  'Avg Performance': 'averagePerf',
  'Start ELO': 'startingGbr',
  'Start GBR': 'startingGbr',
  'Final ELO': 'finalGbr',
  'Final GBR': 'finalGbr',
  'ELO Change': 'gbrChange',
  'GBR Change': 'gbrChange'
};

// Returns { metadata, header, scoreSchema, standings, matches }.
// scoreSchema: 'second-rank-column' | 'event-score' | 'none' — which
// column (if any) carried the per-event score.
export const parseBbsFinalResultsExport = (text) => {
  const rows = parseCsvText(text);
  const metadata = {};
  let i = 0;
  for (; i < rows.length; i += 1) {
    const row = rows[i];
    if (isBlankRow(row)) { i += 1; break; }
    const key = row[0].trim().replace(/:$/, '');
    metadata[key] = (row[1] || '').trim();
  }
  while (i < rows.length && isBlankRow(rows[i])) i += 1;

  const header = rows[i].map((h) => h.trim());
  i += 1;
  const rankIdx = header.reduce((acc, h, idx) => (h === 'Rank' ? [...acc, idx] : acc), []);
  const placementIdx = header.indexOf('Placement') >= 0 ? header.indexOf('Placement') : rankIdx[0];
  const eventScoreIdx = header.indexOf('Event Score') >= 0 ? header.indexOf('Event Score') : (rankIdx.length > 1 ? rankIdx[1] : -1);
  const scoreSchema = header.includes('Event Score') ? 'event-score' : (rankIdx.length > 1 ? 'second-rank-column' : 'none');
  const nameIdx = header.indexOf('Name');
  const roundIdx = header.map((h, idx) => (/^R\d+$/.test(h) ? idx : -1)).filter((idx) => idx >= 0);

  const standings = [];
  for (; i < rows.length && !isBlankRow(rows[i]); i += 1) {
    const cells = rows[i];
    const sourceColumns = {};
    const seen = {};
    header.forEach((h, idx) => {
      seen[h] = (seen[h] || 0) + 1;
      sourceColumns[seen[h] > 1 ? `${h}#${seen[h]}` : h] = cells[idx] ?? '';
    });
    const fields = {};
    header.forEach((h, idx) => {
      if (idx === placementIdx || idx === eventScoreIdx) return;
      if (NUMERIC_COLUMNS[h]) fields[NUMERIC_COLUMNS[h]] = parseExportNumber(cells[idx]);
    });
    if (eventScoreIdx >= 0) fields.eventScore = parseExportNumber(cells[eventScoreIdx]);
    const roundResults = {};
    roundIdx.forEach((idx) => { roundResults[header[idx].toLowerCase()] = cells[idx] ?? ''; });
    standings.push({
      placement: parseExportNumber(cells[placementIdx]),
      player: cells[nameIdx] ?? '',
      ...fields,
      roundResults,
      sourceColumns
    });
  }

  let matches;
  const matchesTitle = rows.findIndex((r, idx) => idx >= i && r[0].trim() === 'Individual Matches');
  if (matchesTitle >= 0) {
    const mHeader = rows[matchesTitle + 1].map((h) => h.trim());
    matches = [];
    for (let j = matchesTitle + 2; j < rows.length && !isBlankRow(rows[j]); j += 1) {
      const m = {};
      mHeader.forEach((h, idx) => { m[h] = rows[j][idx] ?? ''; });
      matches.push(m);
    }
  }

  return { metadata, header, scoreSchema, standings, matches };
};

// Builds a TournamentResult from export text. `tournamentId` and
// `discipline` come from the caller (series configuration), never guessed
// from the file. Raw match rows (when present) are carried unmodified.
export const tournamentResultFromBbsExport = ({ tournamentId, discipline, text }) => {
  const parsed = parseBbsFinalResultsExport(text);
  return createTournamentResult({
    tournamentId,
    name: parsed.metadata['Tournament Name'] || null,
    date: parsed.metadata.Date || null,
    discipline,
    participants: parsed.standings.map((row) => createParticipant({ name: row.player })),
    standings: parsed.standings.map((row) => createStandingsRow(row)),
    matches: parsed.matches,
    source: {
      type: 'csv',
      completeness: parsed.matches ? 'full' : 'standings',
      format: 'bbs-final-results',
      scoreSchema: parsed.scoreSchema,
      metadata: parsed.metadata
    }
  });
};
