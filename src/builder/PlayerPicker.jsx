// Player entry for setup and for late joins (round transition).
// Series-linked tournament: pick existing canonical Series players by name
// (searchable, checkable, GBR pre-filled from their last known result and
// editable) or create a new Series player. Canonical ids stay internal.
// Unlinked tournament: plain name + starting GBR.

import { useMemo, useState } from 'react';
import { ActionButton } from '../canaletto/ui.jsx';
import { addParticipant } from '../application/nativeTournament.js';
import { createSeriesPlayer } from '../application/nativeSeries.js';
import { Field, NumberInput, TextInput } from './builderUi.jsx';
import { findSeries, knownPlayers } from './seriesCatalog.js';

const PlainAdd = ({ applyState }) => {
  const [name, setName] = useState('');
  const [gbr, setGbr] = useState(null);
  const add = () => {
    if (applyState((s) => ({ ...s, tournament: addParticipant(s.tournament, { name, startingGbr: gbr }) }))) { setName(''); setGbr(null); }
  };
  return (
    <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
      <Field label="Player name"><TextInput aria-label="Player name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} /></Field>
      <Field label="Starting GBR"><NumberInput aria-label="Player starting GBR" value={gbr} onChange={setGbr} onKeyDown={(e) => e.key === 'Enter' && add()} /></Field>
      <ActionButton onClick={add}>Add player</ActionButton>
    </div>
  );
};

const NewSeriesPlayer = ({ seriesId, applyState }) => {
  const [name, setName] = useState('');
  const [gbr, setGbr] = useState(null);
  const create = () => {
    const ok = applyState((s) => {
      const series = findSeries(seriesId);
      const { seriesState, player } = createSeriesPlayer(s.series[seriesId], { name, known: knownPlayers(seriesId, s.series[seriesId]), idPrefix: series.playerIdPrefix });
      const tournament = addParticipant(s.tournament, { name: player.name, startingGbr: gbr, canonicalPlayerId: player.canonicalPlayerId });
      return { ...s, tournament, series: { ...s.series, [seriesId]: seriesState } };
    });
    if (ok) { setName(''); setGbr(null); }
  };
  return (
    <div className="rounded border border-dashed border-canaletto-border p-3">
      <div className="mb-2 font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-lavender">New series player (not in the list yet)</div>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
        <Field label="Full name"><TextInput aria-label="New series player name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Starting GBR"><NumberInput aria-label="New series player GBR" value={gbr} onChange={setGbr} /></Field>
        <ActionButton variant="outline" onClick={create}>Create &amp; add</ActionButton>
      </div>
    </div>
  );
};

const SeriesRosterPicker = ({ inst, state, applyState, seriesId }) => {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState({}); // canonicalPlayerId -> gbr
  const registered = new Set(inst.participants.map((p) => p.canonicalPlayerId).filter(Boolean));
  const known = useMemo(() => knownPlayers(seriesId, state.series[seriesId]), [seriesId, state.series]);
  const available = known.filter((k) => !registered.has(k.canonicalPlayerId));
  const q = query.trim().toLowerCase();
  const shown = q ? available.filter((k) => k.name.toLowerCase().includes(q)) : available;
  const isChecked = (k) => k.canonicalPlayerId in selected;
  const gbrOf = (k) => (k.canonicalPlayerId in selected ? selected[k.canonicalPlayerId] : (k.lastGbr?.gbr ?? null));
  const chosen = available.filter(isChecked);
  const toggle = (k, on) => setSelected((cur) => {
    const next = { ...cur };
    if (on) next[k.canonicalPlayerId] = k.lastGbr?.gbr ?? null;
    else delete next[k.canonicalPlayerId];
    return next;
  });
  // An exact (case-insensitive) name match pre-selects that player; nothing
  // else is ever matched automatically.
  const onQuery = (v) => {
    setQuery(v);
    const exact = available.find((k) => k.name.toLowerCase() === v.trim().toLowerCase());
    if (exact && !(exact.canonicalPlayerId in selected)) toggle(exact, true);
  };
  const addSelected = () => {
    const ok = applyState((s) => {
      let tournament = s.tournament;
      chosen.forEach((k) => { tournament = addParticipant(tournament, { name: k.name, startingGbr: gbrOf(k), canonicalPlayerId: k.canonicalPlayerId }); });
      return { ...s, tournament };
    });
    if (ok) { setSelected({}); setQuery(''); }
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Add players from the series roster" hint="Search, tick who is here, check the starting GBR. Pre-filled GBR = their final GBR in the latest series event.">
          <TextInput aria-label="Search series players" placeholder="Search by name…" value={query} onChange={(e) => onQuery(e.target.value)} />
        </Field>
        <ActionButton disabled={chosen.length === 0} onClick={addSelected}>Add selected ({chosen.length})</ActionButton>
      </div>
      <div className="max-h-72 overflow-y-auto rounded border border-canaletto-border">
        {shown.length === 0 && <div className="px-3 py-2 text-sm text-canaletto-lavender">{available.length === 0 ? 'Every series player is already registered.' : 'No series player matches. Create a new series player below.'}</div>}
        {shown.map((k) => (
          <div key={k.canonicalPlayerId} className="grid grid-cols-[auto_1fr_6rem] items-center gap-3 border-t border-canaletto-border px-3 py-1.5 first:border-t-0">
            <input type="checkbox" aria-label={`Select ${k.name}`} className="h-4 w-4 accent-canaletto-gold" checked={isChecked(k)} onChange={(e) => toggle(k, e.target.checked)} />
            <div className="text-sm text-canaletto-cream">
              {k.name}
              <span className="ml-2 text-xs text-canaletto-lavender">{k.lastGbr ? `last ${k.lastGbr.gbr} · ${k.lastGbr.tournamentName}` : 'no previous GBR'}</span>
            </div>
            {isChecked(k)
              ? <NumberInput aria-label={`GBR for ${k.name}`} value={gbrOf(k)} onChange={(v) => setSelected((cur) => ({ ...cur, [k.canonicalPlayerId]: v }))} />
              : <span />}
          </div>
        ))}
      </div>
      <NewSeriesPlayer seriesId={seriesId} applyState={applyState} />
    </div>
  );
};

export const PlayerPicker = ({ inst, state, applyState }) => {
  const seriesId = inst.definition.seriesLink?.seriesId;
  return seriesId && findSeries(seriesId)
    ? <SeriesRosterPicker inst={inst} state={state} applyState={applyState} seriesId={seriesId} />
    : <PlainAdd applyState={applyState} />;
};
