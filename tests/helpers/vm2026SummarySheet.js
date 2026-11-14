// TEST-ONLY parser for the authoritative VM2026 summary sheet export
// (legacy/VM_2026/JOES_VM_2026.csv). The sheet is a historical source,
// migration reference and REGRESSION ORACLE — production code under src/
// must never import this file or read the sheet at runtime.
//
// The export is a flattened Google Sheet: several side-by-side tables share
// rows, and the first row is a banner, not a CSV header. Sections are
// located STRUCTURALLY (by their title/header cells), never by fixed
// row/column numbers:
//
//   A. Standings tables, side by side, under one title row:
//        "MASTER OF THE JOE'S" -> Pos, Player, Prestige, Events
//        "14.1"                -> Pos, Player, Place, Medal
//        "8-Ball Series"       -> Pos, Player, Score, Events, Medal
//        "9-Ball Series"       -> Pos, Player, Score, Events, Medal
//        "10-Ball Series"      -> Pos, Player, Score, Events, Medal
//      Pre-numbered empty slots (Pos with no Player) end each table.
//   B. "All players — participation, scores and current GBR" (per-player
//      cross-tab: MOTJ Events/Prestige, 14.1 Place, 8B/9B/10B Events/Score).
//   C. "Legacy GBR — end of 2025" (header only, empty in this export).
//   D. "Import checks" (per source event: declared/extracted player count,
//      score schema, GBR schema, status).
//   E. Source result block (no header row): one line per (event, slot):
//      Sheet, Date, Discipline, Prestige-enabled, Player, Place, Prestige,
//      Event Score, GBR, Slot, then spreadsheet helper columns (ignored).
//      Unfilled slots have an empty Player.

import { parseCsvText } from '../../src/series/bbsResultsExport.js';

const STANDINGS_TITLES = ["MASTER OF THE JOE'S", '14.1', '8-Ball Series', '9-Ball Series', '10-Ball Series'];

const num = (cell) => {
  const s = (cell ?? '').trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const findRow = (rows, predicate) => rows.findIndex(predicate);

const parseStandingsTables = (rows) => {
  const titleRow = findRow(rows, (r) => r[0].trim() === "MASTER OF THE JOE'S");
  if (titleRow < 0) throw new Error('summary sheet: standings title row not found');
  const header = rows[titleRow + 1].map((h) => h.trim());
  const tables = {};
  STANDINGS_TITLES.forEach((title) => {
    const col = rows[titleRow].findIndex((c) => c.trim() === title);
    if (col < 0) throw new Error(`summary sheet: section "${title}" not found`);
    if (header[col] !== 'Pos' || header[col + 1] !== 'Player') throw new Error(`summary sheet: unexpected header under "${title}"`);
    const columns = [];
    for (let c = col; c < header.length && header[c] !== ''; c += 1) columns.push(header[c]);
    const tableRows = [];
    for (let r = titleRow + 2; r < rows.length; r += 1) {
      const player = (rows[r][col + 1] ?? '').trim();
      if (player === '') break;
      const record = {};
      columns.forEach((name, k) => {
        const raw = (rows[r][col + k] ?? '').trim();
        record[name] = name === 'Player' || name === 'Medal' ? raw : num(raw);
      });
      tableRows.push(record);
    }
    tables[title] = { columns, rows: tableRows };
  });
  return tables;
};

const parseAllPlayers = (rows) => {
  const headerRow = findRow(rows, (r) => r[0].trim() === 'Player' && r.includes('MOTJ Prestige'));
  if (headerRow < 0) throw new Error('summary sheet: all-players section not found');
  const header = [];
  for (let c = 0; rows[headerRow][c].trim() !== ''; c += 1) header.push(rows[headerRow][c].trim());
  const out = [];
  for (let r = headerRow + 1; r < rows.length && rows[r][0].trim() !== ''; r += 1) {
    const rec = {};
    header.forEach((h, c) => { rec[h] = h === 'Player' ? rows[r][c].trim() : num(rows[r][c]); });
    out.push(rec);
  }
  return out;
};

const parseImportChecks = (rows) => {
  const titleRow = findRow(rows, (r) => r[0].trim() === 'Import checks');
  if (titleRow < 0) throw new Error('summary sheet: import checks not found');
  const header = [];
  for (let c = 0; rows[titleRow + 1][c].trim() !== ''; c += 1) header.push(rows[titleRow + 1][c].trim());
  const out = [];
  for (let r = titleRow + 2; r < rows.length && rows[r][0].trim() !== ''; r += 1) {
    const rec = {};
    header.forEach((h, c) => { rec[h] = rows[r][c].trim(); });
    out.push(rec);
  }
  return out;
};

// The source block has no header; it is found as the column where a
// Prestige-enabled flag ("Yes"/"No") sits 3 columns right of the sheet
// label on (nearly) every row.
const parseSourceBlock = (rows) => {
  const width = Math.max(...rows.map((r) => r.length));
  let start = -1;
  for (let c = 0; c + 9 < width && start < 0; c += 1) {
    const hits = rows.filter((r) => ['Yes', 'No'].includes((r[c + 3] ?? '').trim()) && num(r[c + 9]) != null).length;
    if (hits > rows.length * 0.9) start = c;
  }
  if (start < 0) throw new Error('summary sheet: source block not found');
  return rows
    .filter((r) => ['Yes', 'No'].includes((r[start + 3] ?? '').trim()))
    .map((r) => ({
      sheet: r[start].trim(),
      date: r[start + 1].trim() || null,
      discipline: r[start + 2].trim(),
      prestigeEnabled: r[start + 3].trim() === 'Yes',
      player: r[start + 4],
      place: num(r[start + 5]),
      prestige: num(r[start + 6]),
      eventScore: num(r[start + 7]),
      gbr: num(r[start + 8]),
      slot: num(r[start + 9])
    }));
};

export const parseVm2026SummarySheet = (text) => {
  const rows = parseCsvText(text);
  const width = Math.max(...rows.map((r) => r.length));
  rows.forEach((r) => { while (r.length < width) r.push(''); });
  const source = parseSourceBlock(rows);
  return {
    banner: rows[0].find((c) => c.trim() !== '').trim(),
    standings: parseStandingsTables(rows),
    allPlayers: parseAllPlayers(rows),
    importChecks: parseImportChecks(rows),
    sourceRows: source,
    sourceEvents: [...new Set(source.map((s) => s.sheet))].map((sheet) => {
      const slots = source.filter((s) => s.sheet === sheet);
      return {
        sheet,
        discipline: slots[0].discipline,
        date: slots[0].date,
        prestigeEnabled: slots[0].prestigeEnabled,
        results: slots.filter((s) => s.player.trim() !== '')
      };
    })
  };
};
