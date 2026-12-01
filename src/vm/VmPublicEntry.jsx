// Public VM (Vereinsmeisterschaft) website (RACK HUB PLATFORM — PHASE 5).
// Served on vm.bc-joes.de / rack-hub-vm.web.app / rack-hub-vm.firebaseapp.com
// (Firebase Hosting target `vm`) and via `?vm=1` on any host for local
// development. Lazy-loaded from App.jsx. No director auth gate, no director
// controls; the Tournament Builder stays at `?builder=1`.
//
// Data: subscribes ONLY to the public projections
//   /rackhub/<workspace>/publicTournament
//   /rackhub/<workspace>/publicSeries
// (never privateState / the workspace root). Each update replaces the whole
// view — a deleted or replaced match can never linger. Nothing is ranked
// here: rows come pre-computed from the director's engines
// (application/vmPublicProjection.js).

import { useEffect, useMemo, useState } from 'react';
import { PlayerBlock } from '../canaletto/ui.jsx';
import { decodePublicNode } from '../application/vmCloudWorkspace.js';
import { PUBLIC_SERIES_SCHEMA, PUBLIC_TOURNAMENT_SCHEMA, projectPublicSeries } from '../application/vmPublicProjection.js';
import { isCloudAvailable, subscribeConnection, subscribePublicNode } from '../firebase/vmCloudSync.js';
import { currentVmWorkspace } from '../firebase/vmCloudPaths.js';
import { podiumStyleFor } from '../builder/seriesPresentation.js';
import { publicationCatalog } from '../builder/seriesCatalog.js';

export const VM_PUBLIC_SECTIONS = Object.freeze([
  { id: 'live', label: 'Live Tournament' },
  { id: 'series', label: 'Tournament Series' }
]);

const WORKSPACE = currentVmWorkspace();

// { status: 'loading' | 'ok' | 'missing' | 'invalid' | 'error', data, error }
const usePublicNode = (node, schema) => {
  const [value, setValue] = useState({ status: isCloudAvailable() ? 'loading' : 'error', error: isCloudAvailable() ? null : 'Live data is not configured in this build.' });
  useEffect(() => {
    if (!isCloudAvailable()) return undefined;
    return subscribePublicNode(WORKSPACE, node, (raw) => setValue(decodePublicNode(raw, schema)), (e) => setValue((prev) => ({
      ...prev,
      status: 'error',
      error: /permission/i.test(String(e?.code || e?.message)) ? 'Live data is not accessible (permission denied).' : `Live data could not be loaded (${e?.message || e}).`
    })));
  }, [node, schema]);
  return value;
};

const useConnected = () => {
  const [connected, setConnected] = useState(null);
  useEffect(() => (isCloudAvailable() ? subscribeConnection(setConnected) : undefined), []);
  return connected;
};

const initialView = () => {
  const v = new URLSearchParams(window.location.search).get('view');
  return v === 'live' || v === 'series' ? v : null;
};

const fmtSigned = (n) => (n == null ? '—' : n > 0 ? `+${n}` : `${n}`);
const dash = (v) => (v == null ? '—' : v);

const Tab = ({ active, onClick, children, testId }) => (
  <button type="button" role="tab" aria-selected={active} data-testid={testId} onClick={onClick}
    className={`shrink-0 rounded px-3 py-1.5 font-condensed text-sm font-bold uppercase tracking-wider ${active ? 'bg-canaletto-gold text-black' : 'border border-canaletto-border text-canaletto-lavender hover:text-canaletto-cream'}`}>
    {children}
  </button>
);

const Box = ({ title, right, children }) => (
  <section className="rounded border border-canaletto-border bg-canaletto-panel/70 p-3 sm:p-4">
    {(title || right) && (
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        {title && <h2 className="font-condensed text-lg font-black uppercase tracking-wide text-canaletto-cream">{title}</h2>}
        {right}
      </div>
    )}
    {children}
  </section>
);

const Notice = ({ children, tone = 'text-canaletto-lavender', testId }) => <div data-testid={testId} className={`rounded border border-canaletto-border bg-canaletto-panel/60 px-4 py-6 text-center text-sm ${tone}`}>{children}</div>;

// ---------------------------------------------------------------------------
// Live tournament
// ---------------------------------------------------------------------------

const MatchCard = ({ m }) => {
  if (m.bye) {
    return (
      <div className="flex items-center justify-between gap-3 rounded border border-canaletto-violet/50 bg-canaletto-panel2 px-3 py-3">
        <div className="font-condensed text-xs font-bold uppercase tracking-widest text-canaletto-violet">Bye · +1 MP</div>
        <div className="text-right font-semibold text-canaletto-cream">{m.p1.name}</div>
      </div>
    );
  }
  const hasDraft = !m.done && m.draft;
  const state = m.done ? '✓ Confirmed' : hasDraft ? 'Live' : 'Open';
  const scoreClass = m.done ? 'text-canaletto-gold' : 'text-canaletto-cream';
  const score = (v) => <div className={`w-10 text-center font-condensed text-2xl font-black ${scoreClass}`}>{v ?? '–'}</div>;
  const left = m.done ? m.r1 : m.draft?.r1;
  const right = m.done ? m.r2 : m.draft?.r2;
  const side = (p, align) => (p
    ? <PlayerBlock name={p.seed != null ? `(${p.seed}) ${p.name}` : p.name} gbr={p.gbr} winPct={p.winPct} align={align} />
    : <div className={`text-sm text-canaletto-lavender ${align === 'right' ? 'text-right' : ''}`}>TBD</div>);
  return (
    <div data-testid="public-match-card" className={`rounded border p-3 ${m.done ? 'border-canaletto-gold/50 bg-canaletto-gold/5' : hasDraft ? 'border-canaletto-magenta/50 bg-canaletto-panel2' : 'border-canaletto-border bg-canaletto-panel2'}`}>
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="font-condensed font-bold uppercase tracking-widest text-canaletto-gold">{m.matchNumber != null ? `Match ${m.matchNumber}` : ''}{m.table ? `${m.matchNumber != null ? ' · ' : ''}Table ${m.table}` : ''}</span>
        <span className={`font-condensed font-bold uppercase tracking-widest ${m.done ? 'text-canaletto-gold' : hasDraft ? 'text-canaletto-magenta' : 'text-canaletto-lavender'}`}>{state}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto_minmax(0,1fr)] items-center gap-x-1.5">
        {side(m.p1, 'left')}
        {m.done || hasDraft ? score(left) : <span />}
        <span className="text-canaletto-lavender">{m.done || hasDraft ? ':' : 'vs'}</span>
        {m.done || hasDraft ? score(right) : <span />}
        {side(m.p2, 'right')}
      </div>
    </div>
  );
};

const SwissTable = ({ rows, stage, testId }) => (
  <div className="overflow-x-auto" data-testid={testId}>
    <table className="w-full min-w-[22rem] text-sm">
      <thead>
        <tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender">
          <th className="py-1 pr-2">#</th><th>Player</th><th className="text-right">MP</th><th className="text-right">RD</th><th className="text-right">Perf</th><th className="text-right">GBR</th>
          {stage?.prestigeEnabled && <th className="text-right">Prestige</th>}{stage?.rankEnabled && <th className="text-right">Rank</th>}<th className="pr-1 text-right">G</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.playerId} className="border-t border-canaletto-border text-canaletto-cream">
            <td className="py-1.5 pr-2 font-condensed text-base font-black text-canaletto-gold">{r.position}</td>
            <td className="font-semibold">{r.name}</td>
            <td className="text-right">{r.mp}</td>
            <td className={`text-right font-bold ${r.rackDifferential > 0 ? 'text-canaletto-gold' : 'text-canaletto-lavender'}`}>{fmtSigned(r.rackDifferential)}</td>
            <td className="text-right">{dash(r.perf)}</td>
            <td className="text-right">{dash(r.gbr)}</td>
            {stage?.prestigeEnabled && <td className="text-right">{dash(r.prestige)}</td>}
            {stage?.rankEnabled && <td className="text-right">{dash(r.rank)}</td>}
            <td className="pr-1 text-right text-canaletto-lavender">{r.games}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const FinalTable = ({ rows, swiss, hasKo }) => (
  <div className="overflow-x-auto" data-testid="public-final-standings">
    <table className="w-full min-w-[22rem] text-sm">
      <thead>
        <tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender">
          <th className="py-1 pr-2">Place</th><th>Player</th><th className="text-right">MP</th><th className="text-right">RD</th>
          {swiss?.prestigeEnabled && <th className="text-right">Prestige</th>}{swiss?.rankEnabled && <th className="text-right">Rank</th>}
          {hasKo && <th className="pl-2">KO</th>}<th className="pr-1 text-right">GBR</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.playerId} className="border-t border-canaletto-border text-canaletto-cream">
            <td className="py-1.5 pr-2 font-condensed text-base font-black text-canaletto-gold">{r.placement}</td>
            <td className="font-semibold">{r.name}</td>
            <td className="text-right">{r.mp}</td>
            <td className="text-right">{fmtSigned(r.rackDifferential)}</td>
            {swiss?.prestigeEnabled && <td className="text-right">{dash(r.prestige)}</td>}
            {swiss?.rankEnabled && <td className="text-right">{dash(r.rank)}</td>}
            {hasKo && <td className="pl-2 text-xs text-canaletto-lavender">{r.koWins != null ? (r.placement === 1 ? 'Champion' : r.koEliminatedIn) : '—'}</td>}
            <td className="pr-1 text-right">{dash(r.startingGbr)} → <b>{dash(r.finalGbr)}</b></td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const Bracket = ({ ko }) => (
  <div className="grid gap-4 overflow-x-auto" style={{ gridTemplateColumns: `repeat(${ko.rounds.length}, minmax(15rem, 1fr))` }} data-testid="public-bracket">
    {ko.rounds.map((r) => (
      <div key={r.number} className="space-y-3">
        <div className="font-condensed text-lg font-black uppercase text-canaletto-gold">{r.name}</div>
        {r.matches.map((m) => <MatchCard key={m.id} m={m} />)}
      </div>
    ))}
  </div>
);

const STATUS_TEXT = { setup: 'Starting soon', running: 'Live', complete: 'Finished' };

const LiveTournament = ({ node }) => {
  const [tab, setTab] = useState(null);
  if (node.status === 'loading') return <Notice testId="live-loading">Loading live tournament…</Notice>;
  if (node.status === 'error') return <Notice tone="text-canaletto-magenta" testId="live-error">{node.error}</Notice>;
  if (node.status === 'invalid') return <Notice tone="text-canaletto-magenta" testId="live-error">Live data has an unexpected format.</Notice>;
  const t = node.status === 'ok' ? node.data.tournament : null;
  if (!t) return <Notice testId="live-none">No live tournament currently</Notice>;

  const swissDef = t.stages.find((s) => s.type === 'swiss_bbs');
  const swiss = t.stageData.find((s) => s.type === 'swiss_bbs');
  const ko = t.stageData.find((s) => s.type === 'ko');
  const currentType = t.stages.find((s) => s.id === t.currentStageId)?.type;
  const defaultTab = t.status === 'complete' ? 'results'
    : currentType === 'ko' ? 'bracket'
      : swiss && swiss.currentRound > 0 ? `round-${swiss.currentRound}` : 'players';
  const roundNumbers = swiss ? swiss.rounds.map((r) => r.number) : [];
  const valid = (k) => k === 'players' || k === 'results' || (k === 'bracket' && !!ko) || roundNumbers.some((n) => `round-${n}` === k);
  const active = tab && valid(tab) ? tab : defaultTab;
  const round = swiss && active.startsWith('round-') ? swiss.rounds.find((r) => `round-${r.number}` === active) : null;

  return (
    <div className="space-y-4">
      <div>
        <div className="font-condensed text-xs font-bold uppercase tracking-[0.3em] text-canaletto-lavender">{[t.discipline, t.format].filter(Boolean).join(' · ')}</div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-condensed text-2xl font-black uppercase text-canaletto-cream sm:text-3xl" data-testid="live-name">{t.name || 'Tournament'}</h1>
          <span className={`rounded border px-2 py-0.5 font-condensed text-xs font-bold uppercase tracking-widest ${t.status === 'running' ? 'border-canaletto-magenta text-canaletto-magenta' : 'border-canaletto-gold/60 text-canaletto-gold'}`}>{STATUS_TEXT[t.status] || t.status}</span>
        </div>
      </div>
      <div className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Tournament views">
        <Tab testId="live-tab-players" active={active === 'players'} onClick={() => setTab('players')}>Players</Tab>
        {roundNumbers.map((n) => <Tab key={n} testId={`live-tab-round-${n}`} active={active === `round-${n}`} onClick={() => setTab(`round-${n}`)}>Round {n}</Tab>)}
        {ko && <Tab testId="live-tab-bracket" active={active === 'bracket'} onClick={() => setTab('bracket')}>KO</Tab>}
        <Tab testId="live-tab-results" active={active === 'results'} onClick={() => setTab('results')}>Results</Tab>
      </div>

      {active === 'players' && (
        <Box title={`Players · ${t.players.length}`}>
          {t.players.length === 0
            ? <div className="text-sm text-canaletto-lavender">No players registered yet.</div>
            : (
              <ul className="grid gap-1 text-sm text-canaletto-cream sm:grid-cols-2" data-testid="public-players">
                {[...t.players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
                  <li key={p.playerId} className="flex justify-between gap-2 border-b border-canaletto-border/60 py-1">
                    <span className="font-semibold">{p.name}{p.registeredRound > 1 ? <span className="ml-2 text-xs text-canaletto-lavender">from round {p.registeredRound}</span> : null}</span>
                    <span className="text-canaletto-lavender">GBR {dash(p.startingGbr)}</span>
                  </li>
                ))}
              </ul>
            )}
        </Box>
      )}

      {round && (
        <>
          <Box title={`Round ${round.number}${swissDef ? ` / ${swissDef.rounds}` : ''}`} right={<span className="text-xs text-canaletto-lavender">{swissDef?.scoring} · {round.matches.filter((m) => m.done && !m.bye).length}/{round.matches.filter((m) => !m.bye).length} confirmed</span>}>
            <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
              {round.matches.map((m) => <MatchCard key={`${round.number}.${round.pairingRevision}.${m.id}`} m={m} />)}
            </div>
          </Box>
          <Box title={`Standings after Round ${round.number}`} right={<span className="text-xs text-canaletto-lavender">{round.complete ? 'final for this round' : 'round in progress — confirmed results only'}</span>}>
            <SwissTable rows={round.standings} stage={swissDef} testId={`public-standings-round-${round.number}`} />
          </Box>
        </>
      )}

      {active === 'bracket' && ko && <Box title="KO bracket"><Bracket ko={ko} /></Box>}

      {active === 'results' && (
        t.finalStandings
          ? <Box title="Final standings"><FinalTable rows={t.finalStandings} swiss={swissDef} hasKo={!!ko} /></Box>
          : swiss
            ? <Box title="Results · current standings" right={<span className="text-xs text-canaletto-lavender">confirmed results only</span>}><SwissTable rows={swiss.results} stage={swissDef} testId="public-results" /></Box>
            : <Notice>Results appear when the tournament finishes.</Notice>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Tournament Series
// ---------------------------------------------------------------------------

const CompetitionView = ({ competition: c }) => (
  <Box
    title={c.name}
    right={<span data-testid="public-competition-status" className={`font-condensed text-xs font-bold uppercase tracking-widest ${c.complete ? 'text-canaletto-gold' : 'text-canaletto-violet'}`}>{`${c.complete ? 'COMPLETE' : 'RUNNING'} — ${c.played}/${c.total} events`}</span>}
  >
    <div className="mb-2 text-xs text-canaletto-lavender">
      {c.metric}
      {c.complete && c.rows.some((r) => r.title || r.medal) && <> · {c.rows.filter((r) => r.title || r.medal).map((r) => `${r.title || r.medal}: ${r.player}`).join(' · ')}</>}
    </div>
    {c.rows.length === 0
      ? <div className="text-sm text-canaletto-lavender">No results yet.</div>
      : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[20rem] text-sm" data-testid={`public-series-standings-${c.id}`}>
            <thead><tr className="text-left font-condensed text-xs uppercase tracking-widest text-canaletto-lavender"><th className="py-1 pl-2 pr-2">Pos</th><th>Player</th><th className="text-right">Total</th><th className="text-right">Events</th><th className="pl-3">Award</th></tr></thead>
            <tbody>
              {c.rows.map((r) => {
                const podium = podiumStyleFor({ complete: c.complete }, r);
                return (
                  <tr key={`${r.position}-${r.player}`} data-medal={podium?.kind === 'medal' ? podium.medal : undefined} data-title={podium?.kind === 'title' ? podium.title : undefined}
                    className="border-t border-canaletto-border text-canaletto-cream"
                    style={podium ? { boxShadow: `inset 3px 0 0 ${podium.color}`, backgroundColor: `${podium.color}14` } : undefined}>
                    <td className="py-1 pl-2 pr-2 font-condensed font-black text-canaletto-gold" style={podium ? { color: podium.color } : undefined}>{r.position}</td>
                    <td className={podium ? 'font-bold' : ''} style={podium ? { color: podium.color } : undefined}>{r.player}</td>
                    <td className="text-right">{r.total}</td>
                    <td className="text-right">{r.events}</td>
                    <td className="whitespace-nowrap pl-3 font-bold text-canaletto-gold" style={podium ? { color: podium.color } : undefined}>
                      {podium && <span aria-hidden="true" className="mr-1 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ backgroundColor: podium.color }} />}
                      {[r.title, r.medal].filter(Boolean).join(' · ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
  </Box>
);

const SeriesBlock = ({ series }) => {
  const [selected, setSelected] = useState(null);
  const current = series.competitions.find((c) => c.id === selected) || series.competitions[0] || null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-condensed text-xl font-black uppercase text-canaletto-cream">{series.name}</h2>
        <span className="text-xs text-canaletto-lavender">{series.played}/{series.total} tournaments played</span>
      </div>
      <div className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Competitions" data-testid="public-competition-tabs">
        {series.competitions.map((c) => <Tab key={c.id} active={current?.id === c.id} onClick={() => setSelected(c.id)}>{c.name}</Tab>)}
      </div>
      {current ? <CompetitionView competition={current} /> : <Notice>No competitions configured.</Notice>}
      <Box title="Events">
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {series.tournaments.map((t) => (
            <li key={t.id} className="flex justify-between gap-2 border-b border-canaletto-border/60 py-1">
              <span className="text-canaletto-cream">{t.name}</span>
              <span className={t.played ? 'text-canaletto-gold' : 'text-canaletto-lavender'}>{t.played ? 'Played' : 'Upcoming'}</span>
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
};

const TournamentSeries = ({ node, connected }) => {
  // The bundled historical baseline is used ONLY when no cloud snapshot was
  // ever published (node missing), or — clearly labelled as possibly
  // outdated — when live data cannot be reached at all.
  const baseline = useMemo(() => (node.status === 'missing' || node.status === 'error' || node.status === 'invalid' ? projectPublicSeries(null, publicationCatalog(null)) : null), [node.status]);
  if (node.status === 'loading') return <Notice testId="series-loading">Loading Tournament Series…</Notice>;
  const data = node.status === 'ok' ? node.data : baseline;
  return (
    <div className="space-y-4">
      {node.status === 'missing' && <div data-testid="series-baseline" className="text-xs text-canaletto-lavender">Standings from the completed VM 2026 events.</div>}
      {(node.status === 'error' || node.status === 'invalid') && (
        <div data-testid="series-error" className="rounded border border-canaletto-magenta/60 px-3 py-2 text-xs text-canaletto-magenta">
          {node.error || 'Live Series data has an unexpected format.'} Showing the historical VM 2026 baseline — it may not include the latest results.
        </div>
      )}
      {node.status === 'ok' && connected === false && <div className="text-xs text-canaletto-magenta">Connection lost — showing the last received standings.</div>}
      {data.series.length === 0 ? <Notice>No Tournament Series published.</Notice> : data.series.map((s) => <SeriesBlock key={s.id} series={s} />)}
    </div>
  );
};

// ---------------------------------------------------------------------------

const VmPublicEntry = () => {
  const tournamentNode = usePublicNode('publicTournament', PUBLIC_TOURNAMENT_SCHEMA);
  const seriesNode = usePublicNode('publicSeries', PUBLIC_SERIES_SCHEMA);
  const connected = useConnected();
  const [chosen, setChosen] = useState(initialView);
  const active = tournamentNode.status === 'ok' && ['setup', 'running'].includes(tournamentNode.data.tournament?.status);
  const section = chosen || (tournamentNode.status === 'loading' ? null : active ? 'live' : 'series');
  const choose = (id) => {
    setChosen(id);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', id);
      window.history.replaceState(null, '', url);
    } catch {
      // ignore
    }
  };

  return (
    <div className="theme-vm min-h-screen text-canaletto-cream">
      {WORKSPACE.isTest && <div className="bg-canaletto-magenta px-4 py-1 text-center font-condensed text-xs font-black uppercase tracking-widest text-white" data-testid="test-workspace-banner">Test workspace — not official results</div>}
      <header className="border-b border-canaletto-border">
        <div className="mx-auto max-w-6xl px-4 pb-0 pt-5">
          <div className="font-condensed text-xs font-bold uppercase tracking-[0.3em] text-canaletto-lavender">RACK HUB</div>
          <div className="vm-gradient-text font-condensed text-3xl font-black uppercase tracking-tight sm:text-4xl">Vereinsmeisterschaft 2026</div>
          <nav className="mt-3 flex gap-5" aria-label="VM sections">
            {VM_PUBLIC_SECTIONS.map((s) => (
              <button key={s.id} type="button" onClick={() => choose(s.id)} aria-current={section === s.id ? 'page' : undefined} data-testid={`nav-${s.id}`}
                className={`relative px-1 pb-2 font-condensed text-base font-black uppercase tracking-wider sm:text-lg ${section === s.id ? 'text-canaletto-cream' : 'text-canaletto-lavender hover:text-canaletto-cream'}`}>
                {s.label}
                {section === s.id && <span className="vm-gradient-bar absolute inset-x-0 bottom-0 h-0.5 rounded" />}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-5">
        {connected === false && section === 'live' && tournamentNode.status === 'ok' && <div className="mb-3 text-xs text-canaletto-magenta">Connection lost — showing the last received scores.</div>}
        {section === null && <Notice>Loading…</Notice>}
        {section === 'live' && <LiveTournament node={tournamentNode} />}
        {section === 'series' && <TournamentSeries node={seriesNode} connected={connected} />}
      </main>
    </div>
  );
};

export default VmPublicEntry;
