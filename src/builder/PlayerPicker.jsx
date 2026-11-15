// Player entry for setup and for late joins (round transition) — PHASE 4C.
//
// One chooser over two separate sources (application/nativeSeries.js
// buildPlayerChoices):
//   A. the loaded Club Database (EVERY valid row, current GBR), and
//   B. for a series-linked tournament, the Series registry (canonical ids).
// A club player matching a series identity by exact normalized name is
// linked; a club-only player gets a series identity created automatically
// when added to a series-linked tournament. Canonical ids stay internal.
// Starting GBR default: club database, else latest series result; always
// editable, and the source is shown.
// A person in neither source: "New player" (name + GBR).

import { useMemo, useState } from 'react';
import { ActionButton } from '../canaletto/ui.jsx';
import { addPlayersToTournamentInState } from '../application/builderState.js';
import { buildPlayerChoices, normalizePlayerName } from '../application/nativeSeries.js';
import { Field, NumberInput, TextInput } from './builderUi.jsx';
import { findSeries, knownPlayers } from './seriesCatalog.js';

export const GBR_SOURCE_LABEL = {
  club_database: 'Club database',
  series_history: 'Last series result',
  manual: 'Entered manually'
};

const sourceText = (row) => {
  if (row.gbrSource === 'club_database') return `Club database · ${row.clubGbr}`;
  if (row.gbrSource === 'series_history') return `Last series result · ${row.lastGbr.gbr} (${row.lastGbr.tournamentName})`;
  return 'no GBR on file';
};

const seriesContext = (inst, state) => {
  const link = inst.definition.seriesLink;
  const entry = link ? findSeries(link.seriesId, state) : null;
  return entry ? { entry, known: knownPlayers(entry.id, state) } : { entry: null, known: [] };
};

const NewPlayer = ({ inst, state, applyState }) => {
  const [name, setName] = useState('');
  const [gbr, setGbr] = useState(null);
  const { entry, known } = seriesContext(inst, state);
  const create = () => {
    const ok = applyState((s) => addPlayersToTournamentInState(s, [{ name, canonicalPlayerId: null, startingGbr: gbr, startingGbrSource: 'manual' }], { known, idPrefix: entry?.playerIdPrefix }));
    if (ok) { setName(''); setGbr(null); }
  };
  return (
    <div className="rounded border border-dashed border-canaletto-border p-3">
      <div className="mb-2 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">
        New player (not in the club database{entry ? ' or the series' : ''})
      </div>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <Field label="Full name"><TextInput aria-label="New player name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} /></Field>
        <Field label="Starting GBR"><NumberInput aria-label="New player GBR" value={gbr} onChange={setGbr} onKeyDown={(e) => e.key === 'Enter' && create()} /></Field>
        <ActionButton variant="outline" onClick={create}>{entry ? 'Create & add' : 'Add player'}</ActionButton>
      </div>
    </div>
  );
};

export const PlayerPicker = ({ inst, state, applyState }) => {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState({}); // key -> starting GBR
  const { entry, known } = seriesContext(inst, state);
  const club = state.clubDatabase;
  const rows = useMemo(() => buildPlayerChoices({ clubPlayers: club?.players || [], seriesPlayers: known }), [club, known]);
  const registeredIds = new Set(inst.participants.map((p) => p.canonicalPlayerId).filter(Boolean));
  const registeredNames = new Set(inst.participants.map((p) => normalizePlayerName(p.name)));
  const available = rows.filter((r) => !(r.canonicalPlayerId && registeredIds.has(r.canonicalPlayerId)) && !registeredNames.has(normalizePlayerName(r.name)));
  const q = normalizePlayerName(query);
  const shown = q ? available.filter((r) => normalizePlayerName(r.name).includes(q) || (r.clubName && normalizePlayerName(r.clubName).includes(q))) : available;
  const isChecked = (r) => r.key in selected;
  const chosen = available.filter(isChecked);
  const toggle = (r, on) => setSelected((cur) => {
    const next = { ...cur };
    if (on) next[r.key] = r.defaultGbr;
    else delete next[r.key];
    return next;
  });
  // An exact (normalized) name match pre-selects that row; nothing else is
  // ever matched automatically.
  const onQuery = (v) => {
    setQuery(v);
    const exact = available.find((r) => normalizePlayerName(r.name) === normalizePlayerName(v));
    if (exact && !(exact.key in selected)) toggle(exact, true);
  };
  const addSelected = () => {
    const entries = chosen.map((r) => {
      const gbr = selected[r.key];
      const untouched = gbr === r.defaultGbr && gbr != null;
      return { name: r.name, canonicalPlayerId: r.canonicalPlayerId, startingGbr: gbr, startingGbrSource: untouched ? r.gbrSource : 'manual' };
    });
    const ok = applyState((s) => addPlayersToTournamentInState(s, entries, { known, idPrefix: entry?.playerIdPrefix }));
    if (ok) { setSelected({}); setQuery(''); }
  };
  const sourceLabel = entry ? (club ? 'club database + series players' : 'series players') : 'club database';
  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <Field label={`Add players · ${sourceLabel}`} hint={club ? 'Tick who is here. Starting GBR comes from the club database; check or change it before adding.' : 'Tick who is here. No club database loaded: GBR falls back to the latest series result.'}>
              <TextInput aria-label="Search players" placeholder="Search by name…" value={query} onChange={(e) => onQuery(e.target.value)} />
            </Field>
            <ActionButton disabled={chosen.length === 0} onClick={addSelected}>Add selected ({chosen.length})</ActionButton>
          </div>
          <div className="max-h-80 overflow-y-auto rounded border border-canaletto-border">
            {shown.length === 0 && <div className="px-3 py-2 text-sm text-canaletto-lavender">{available.length === 0 ? 'Everyone is already registered.' : 'Nobody matches. Add them as a new player below.'}</div>}
            {shown.map((r) => (
              <div key={r.key} data-testid="player-choice" className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 border-t border-canaletto-border px-3 py-2 first:border-t-0 sm:grid-cols-[auto_1fr_7rem]">
                <input type="checkbox" aria-label={`Select ${r.name}`} className="h-5 w-5 accent-canaletto-gold" checked={isChecked(r)} onChange={(e) => toggle(r, e.target.checked)} />
                <div className="min-w-0 text-sm text-canaletto-cream">
                  <span className="font-semibold">{r.name}</span>
                  {entry && <span className={`ml-2 text-[11px] font-bold uppercase tracking-wide ${r.canonicalPlayerId ? 'text-canaletto-gold' : 'text-canaletto-violet'}`}>{r.canonicalPlayerId ? 'series player' : 'new to series'}</span>}
                  <div className="text-xs text-canaletto-lavender">{sourceText(r)}</div>
                </div>
                {isChecked(r)
                  ? <div className="col-start-2 sm:col-start-auto"><NumberInput aria-label={`GBR for ${r.name}`} value={selected[r.key]} onChange={(v) => setSelected((cur) => ({ ...cur, [r.key]: v }))} /></div>
                  : <span className="hidden sm:block" />}
              </div>
            ))}
          </div>
        </>
      )}
      {rows.length === 0 && <div className="text-sm text-canaletto-lavender">Load the club database above to choose club players, or add players by name.</div>}
      <NewPlayer inst={inst} state={state} applyState={applyState} />
    </div>
  );
};
