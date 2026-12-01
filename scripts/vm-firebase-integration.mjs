// REAL Firebase integration rehearsal for the VM cloud workspace (PHASE 5).
//
//   node scripts/vm-firebase-integration.mjs
//
// Writes ONLY to /rackhub/vm2026Test (hard-guarded below). Never touches
// /rackhub/vm2026 or /events/. Uses the same protocol functions as the app
// (application/vmCloudWorkspace.js + vmPublicProjection.js) and the same
// transaction call as firebase/vmCloudSync.js (which itself cannot be
// imported in Node because firebaseApp.js reads Vite's import.meta.env).
//
// Config: Firebase web config from .env.local (VITE_FIREBASE_*).
// Credentials (never committed — *.local is git-ignored), .env.integration.local:
//   VM_DIRECTOR_EMAIL=...        an authorized director account
//   VM_DIRECTOR_PASSWORD=...
//   VM_OTHER_EMAIL=...           optional: a signed-in NON-director account
//   VM_OTHER_PASSWORD=...        (e.g. the stream account) for denial checks

import { readFileSync, existsSync } from 'node:fs';
import { deleteApp, initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { get, getDatabase, goOffline, off, onValue, ref, runTransaction, set, update } from 'firebase/database';
import { createBuilderState, finalizeTournamentInState } from '../src/application/builderState.js';
import {
  addParticipant, applyManualSwissPairings, confirmSwissResult, createTournamentInstance, currentStage,
  finishTournament, generateNextSwissRound, resetCurrentSwissRound, setSwissMatchDraft, setTables, startTournament
} from '../src/application/nativeTournament.js';
import { buildBaselineRecord, buildWorkspaceRecord, decodePublicNode, decodeWorkspace, revisionCheckedUpdate, transactionOutcome } from '../src/application/vmCloudWorkspace.js';
import { applySeriesSlotDefaults, definitionFromPreset } from '../src/domain/tournamentDefinition.js';
import { loadLocalRecord, saveLocalRecord } from '../src/application/builderLocalRecord.js';
import { classifyLinkedRemote, hashString, serializeBuilderState } from '../src/application/vmCloudWorkspace.js';
import { tournamentResultFromBbsExport } from '../src/series/bbsResultsExport.js';
import { VM2026_TOURNAMENT_IDS as T, vm2026Series } from '../src/series/vm2026.js';
import { vm2026SlotDefaults } from '../src/series/vm2026BuilderDefaults.js';
import { vm2026PlayerAliases } from '../src/series/vm2026PlayerAliases.js';

const WS = 'rackhub/vm2026Test';
if (WS !== 'rackhub/vm2026Test') throw new Error('integration script must only use the test workspace');

const envFile = (f) => (existsSync(f) ? Object.fromEntries(readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => /^\s*[A-Z_]+=/.test(l)).map((l) => {
  const i = l.indexOf('=');
  return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
})) : {});
const viteEnv = envFile('.env.local');
const creds = { ...envFile('.env.integration.local'), ...process.env };
const config = {
  apiKey: viteEnv.VITE_FIREBASE_API_KEY, authDomain: viteEnv.VITE_FIREBASE_AUTH_DOMAIN, databaseURL: viteEnv.VITE_FIREBASE_DATABASE_URL,
  projectId: viteEnv.VITE_FIREBASE_PROJECT_ID, appId: viteEnv.VITE_FIREBASE_APP_ID
};
if (!config.apiKey || !config.databaseURL) { console.error('Missing VITE_FIREBASE_* in .env.local'); process.exit(2); }
if (!creds.VM_DIRECTOR_EMAIL || !creds.VM_DIRECTOR_PASSWORD) {
  console.error('Missing VM_DIRECTOR_EMAIL / VM_DIRECTOR_PASSWORD (.env.integration.local).');
  process.exit(2);
}

// ---------------------------------------------------------------------------

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const denied = async (fn) => { try { await fn(); return false; } catch (e) { return /permission/i.test(String(e?.code || e?.message)); } };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

const apps = [];
const client = async (name, email, password) => {
  const app = initializeApp(config, name);
  apps.push(app);
  if (email) await signInWithEmailAndPassword(getAuth(app), email, password);
  return { app, db: getDatabase(app), uid: email ? getAuth(app).currentUser.uid : null };
};

const CATALOG = (() => {
  const read = (f) => readFileSync(new URL(`../legacy/VM_2026/${f}`, import.meta.url), 'utf8');
  const historical = Object.fromEntries([
    [T.EIGHT_BALL_1, '8-Ball', '8_Ball_VM_part_1_Final_Results.csv'], [T.NINE_BALL_1, '9-Ball', '9_Ball_VM_2026___Part_1_Final_Results.csv'],
    [T.TEN_BALL_1, '10-Ball', 'VM_10_Ball___Part_1_Final_Results.csv'], [T.FOURTEEN_ONE, '14.1', '14_1_VM_2026_Final_Results.csv'],
    [T.TEN_BALL_2, '10-Ball', 'VM_10_Ball__Part_2__Final_Results.csv']
  ].map(([id, d, f]) => [id, tournamentResultFromBbsExport({ tournamentId: id, discipline: d, text: read(f) })]));
  return [{ id: 'vm2026', definition: vm2026Series(), aliases: vm2026PlayerAliases(), historicalResults: historical, slotName: (s) => (s.name.startsWith('UNKNOWN') ? vm2026SlotDefaults(s.tournamentId)?.name || s.name : s.name) }];
})();
const HISTORICAL = CATALOG[0].historicalResults;

// Same call as firebase/vmCloudSync.js commitWorkspace().
const commit = async (db, expected, state) => {
  const res = await runTransaction(ref(db, WS), revisionCheckedUpdate(expected, (rev) => buildWorkspaceRecord({ state, catalog: CATALOG, revision: rev })), { applyLocally: false });
  return transactionOutcome({ committed: res.committed, committedValue: res.snapshot.val(), expectedRevision: expected });
};

// Anonymous live listener on one public node.
const listen = (db, node, schema) => {
  const box = { value: null, events: 0 };
  const r = ref(db, `${WS}/${node}`);
  const cb = onValue(r, (s) => { box.value = decodePublicNode(s.val(), schema); box.events += 1; }, (e) => { box.error = e; });
  box.stop = () => off(r, 'value', cb);
  return box;
};
const waitFor = async (pred, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (pred()) return Date.now() - t0; await sleep(50); }
  return null;
};

// Pilot tournament (synthetic — TEST workspace only).
const PILOT = [['Test Alpha', 1776, 'vm-player-richard-juros'], ['Test Bravo', 1687, 'vm-player-carsten-gaebler'], ['Test Charlie', 1769, 'vm-player-paul-samuel-heim'],
  ['Test Delta', 1577, 'vm-player-minh-hanh-doan'], ['Test Echo', 1627, 'vm-player-peter-klepp'], ['Test Foxtrot', 1596, 'vm-player-nico-droessler'],
  ['Test Golf', 1662, 'vm-player-leonid-potapov'], ['Test Hotel', 1501, 'vm-player-henry-zieger'], ['Test India', 1386, 'vm-player-greta-dahlmann']];
const pilot = () => {
  const slot = { seriesId: 'vm2026', seriesTournamentId: T.EIGHT_BALL_2 };
  const preset = definitionFromPreset('swiss-4r-6racks', { id: 'it-def' });
  const def = applySeriesSlotDefaults({ ...preset, seriesLink: slot }, vm2026SlotDefaults(slot.seriesTournamentId));
  let inst = createTournamentInstance({ id: `it-${Date.now().toString(36)}`, definition: { ...def, name: 'TEST — Phase 5 integration rehearsal', advanced: { ...def.advanced, clubAverageGbr: 1538, clubAverageSource: { type: 'manual' } } } });
  PILOT.forEach(([name, startingGbr, canonicalPlayerId]) => { inst = addParticipant(inst, { name, startingGbr, canonicalPlayerId }); });
  return setTables(inst, ['1', '2', '3', '4']);
};
const playRound = (inst) => {
  const st = currentStage(inst);
  st.rounds[st.currentRound].matches.forEach((m, i) => { if (!m.bye && !m.done) inst = confirmSwissResult(inst, st.currentRound, m.id, i % 2 ? { r1: 4, r2: 2 } : { r1: 2, r2: 4 }); });
  return inst;
};
const openMatch = (inst) => { const st = currentStage(inst); return { round: st.currentRound, match: st.rounds[st.currentRound].matches.find((m) => !m.bye && !m.done) }; };
const pubT = (box) => (box.value?.status === 'ok' ? box.value.data.tournament : null);
const swissOf = (t) => t?.stageData?.find((s) => s.type === 'swiss_bbs');

// ---------------------------------------------------------------------------

const main = async () => {
  console.log(`Workspace: /${WS} (test only)\n`);

  // 1. Director auth ---------------------------------------------------------
  const A = await client('directorA', creds.VM_DIRECTOR_EMAIL, creds.VM_DIRECTOR_PASSWORD);
  const B = await client('directorB', creds.VM_DIRECTOR_EMAIL, creds.VM_DIRECTOR_PASSWORD);
  const anon = await client('anon');
  check('1. director sign-in (two independent clients)', A.uid && B.uid);
  const rootA = await get(ref(A.db, WS));
  check('1. director can read the whole test workspace', true, rootA.exists() ? `existing revision ${rootA.val().revision}` : 'empty');

  // 5/6 before anything: anonymous private reads / writes denied ------------
  check('5. anonymous read of privateState denied', await denied(() => get(ref(anon.db, `${WS}/privateState`))));
  check('5. anonymous read of workspace root denied', await denied(() => get(ref(anon.db, WS))));
  check('5. anonymous read of production privateState denied', await denied(() => get(ref(anon.db, 'rackhub/vm2026/privateState'))));
  check('6. anonymous write of publicSeries denied', await denied(() => set(ref(anon.db, `${WS}/publicSeries`), { schema: 'x', revision: 1, json: '{}' })));
  check('6. anonymous write of workspace root denied', await denied(() => set(ref(anon.db, WS), { revision: 999 })));

  // 2. Initialize --------------------------------------------------------------
  let rev = rootA.exists() ? rootA.val().revision : 0;
  if (rev === 0) {
    const res = await runTransaction(ref(A.db, WS), revisionCheckedUpdate(0, () => buildBaselineRecord({ catalog: CATALOG })), { applyLocally: false });
    const out = transactionOutcome({ committed: res.committed, committedValue: res.snapshot.val(), expectedRevision: 0 });
    check('2. initialize empty test workspace from historical baseline -> revision 1', out.ok && out.revision === 1);
    rev = 1;
  } else {
    check('2. workspace already initialized (earlier run) — continuing at its revision', true, `revision ${rev}`);
  }
  const reinit = await runTransaction(ref(A.db, WS), revisionCheckedUpdate(0, () => buildBaselineRecord({ catalog: CATALOG })), { applyLocally: false });
  check('2. re-initialization of a non-empty workspace refused', !transactionOutcome({ committed: reinit.committed, committedValue: reinit.snapshot.val(), expectedRevision: 0 }).ok);

  // 4. Anonymous public reads + live listeners --------------------------------
  const tBox = listen(anon.db, 'publicTournament', 'rackhub.vm.public-tournament.v1');
  const sBox = listen(anon.db, 'publicSeries', 'rackhub.vm.public-series.v1');
  await waitFor(() => tBox.value && sBox.value);
  check('4. anonymous read of publicTournament', tBox.value?.status === 'ok' && !tBox.error, tBox.error?.message || '');
  check('4. anonymous read of publicSeries', sBox.value?.status === 'ok' && !sBox.error, sBox.error?.message || '');

  // 3. Publish a test tournament --------------------------------------------
  let state = { ...createBuilderState(), tournament: startTournament(pilot()) };
  let out = await commit(A.db, rev, state);
  check('3. publish running test tournament (revision-checked transaction)', out.ok, `revision ${out.revision ?? out.remoteRevision}`);
  rev = out.revision;
  const seen = await waitFor(() => tBox.value?.revision === rev && pubT(tBox)?.name?.startsWith('TEST'));
  check('4. anonymous listener receives the published tournament', seen != null, seen != null ? `${seen} ms` : 'timeout');

  // 8. Draft propagation -------------------------------------------------------
  let { round, match } = openMatch(state.tournament);
  state = { ...state, tournament: setSwissMatchDraft(state.tournament, round, match.id, { r1: 3, r2: null }) };
  const resultsBefore = JSON.stringify(swissOf(pubT(tBox)).results);
  out = await commit(A.db, rev, state); rev = out.revision;
  const draftMs = await waitFor(() => swissOf(pubT(tBox))?.rounds[0].matches.find((m) => m.id === String(match.id))?.draft?.r1 === 3);
  check('8. draft score reaches the anonymous listener in real time', out.ok && draftMs != null, draftMs != null ? `${draftMs} ms after ack` : 'timeout');
  check('8. draft does not change public standings', JSON.stringify(swissOf(pubT(tBox)).results) === resultsBefore);

  // 9. Confirm --------------------------------------------------------------
  state = { ...state, tournament: confirmSwissResult(state.tournament, round, match.id, { r1: 4, r2: 2 }) };
  out = await commit(A.db, rev, state); rev = out.revision;
  const confMs = await waitFor(() => { const m = swissOf(pubT(tBox))?.rounds[0].matches.find((x) => x.id === String(match.id)); return m?.done && m.r1 === 4 && m.draft == null; });
  check('9. confirmed score published and official', out.ok && confMs != null, confMs != null ? `${confMs} ms` : 'timeout');
  check('9. standings updated by the confirmed score', JSON.stringify(swissOf(pubT(tBox)).results) !== resultsBefore);

  // 10. Next round, reset, regenerate, manual reseed ---------------------------
  state = { ...state, tournament: generateNextSwissRound(playRound(state.tournament)) };
  ({ round, match } = openMatch(state.tournament));
  state = { ...state, tournament: setSwissMatchDraft(state.tournament, round, match.id, { r1: 1, r2: 1 }) };
  out = await commit(A.db, rev, state); rev = out.revision;
  await waitFor(() => tBox.value?.revision === rev);
  check('10. round 2 with draft published', swissOf(pubT(tBox))?.rounds.length === 2 && swissOf(pubT(tBox)).rounds[1].matches.some((m) => m.draft));
  state = { ...state, tournament: resetCurrentSwissRound(state.tournament, { confirmed: true }) };
  out = await commit(A.db, rev, state); rev = out.revision;
  await waitFor(() => tBox.value?.revision === rev);
  check('10. reset round disappears from public view (with its draft)', swissOf(pubT(tBox))?.rounds.length === 1);
  state = { ...state, tournament: generateNextSwissRound(state.tournament) };
  out = await commit(A.db, rev, state); rev = out.revision;
  await waitFor(() => tBox.value?.revision === rev);
  const regen = swissOf(pubT(tBox))?.rounds[1];
  check('10. regenerated round has no stale drafts', regen && regen.matches.every((m) => m.draft == null));
  const st = currentStage(state.tournament);
  const played = st.rounds[st.currentRound].matches.filter((m) => !m.bye);
  const pairs = played.map((m) => [m.p1.id, m.p2.id]);
  [pairs[0][1], pairs[1][1]] = [pairs[1][1], pairs[0][1]];
  state = { ...state, tournament: applyManualSwissPairings(state.tournament, pairs, { acceptRepeats: true, discardDrafts: true }) };
  out = await commit(A.db, rev, state); rev = out.revision;
  await waitFor(() => tBox.value?.revision === rev);
  const reseeded = swissOf(pubT(tBox))?.rounds[1];
  check('10. manual reseed published (new pairingRevision, replaced id gone)', reseeded?.pairingRevision === 1 && !reseeded.matches.some((m) => m.id === String(played[0].id)));

  // 11. Resume on a second director client -----------------------------------
  const remoteB = decodeWorkspace((await get(ref(B.db, WS))).val());
  check('11. second director client resumes the exact cloud state', remoteB?.revision === rev && JSON.stringify(remoteB.state) === JSON.stringify(state));

  // 12. Stale revision write rejection ---------------------------------------
  const staleBase = rev;
  state = { ...state, tournament: playRound(state.tournament) };
  out = await commit(A.db, rev, state); rev = out.revision;
  const bStale = { ...remoteB.state, tournament: setSwissMatchDraft(remoteB.state.tournament, 2, openMatch(remoteB.state.tournament).match.id, { r1: 6, r2: 0 }) };
  const staleOut = await commit(B.db, staleBase, bStale);
  const after = decodeWorkspace((await get(ref(A.db, WS))).val());
  check('12. stale device write rejected by the transaction', !staleOut.ok && staleOut.remoteRevision === rev);
  check('12. newer results survive the stale attempt', after.revision === rev && JSON.stringify(after.state) === JSON.stringify(state));

  // H1 replay against real Firebase: two tabs sharing one browser storage.
  {
    const mem = {}; const storage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
    const WS_TEST = { key: 'vm2026Test', isTest: true };
    const h = (x) => hashString(serializeBuilderState(x));
    const cur = decodeWorkspace((await get(ref(A.db, WS))).val());
    saveLocalRecord(storage, WS_TEST, cur.state, { baseRevision: cur.revision, ackHash: cur.hash });   // A acknowledged N
    const tabB = loadLocalRecord(storage, WS_TEST, { createEmpty: createBuilderState });                // B loads N
    const newer = { ...cur.state, tournament: setTables(cur.state.tournament, ['1', '2', '3', '4', 'A-newer']) };
    const okA = await commit(A.db, cur.revision, newer);                                                // A saves N+1
    saveLocalRecord(storage, WS_TEST, newer, { baseRevision: okA.revision, ackHash: h(newer) });
    const staleB = { ...tabB.state, tournament: setTables(tabB.state.tournament, ['1', '2', '3', '4', 'B-stale']) };
    saveLocalRecord(storage, WS_TEST, staleB, tabB.cloud);                                              // B persists stale
    const reloaded = loadLocalRecord(storage, WS_TEST, { createEmpty: createBuilderState });            // A reloads
    const remoteNow = decodeWorkspace((await get(ref(A.db, WS))).val());
    const decision = classifyLinkedRemote({ link: { ackRevision: reloaded.cloud.baseRevision, ackHash: reloaded.cloud.ackHash }, localHash: h(reloaded.state), remote: remoteNow });
    check('H1 replay: stale tab state keeps its own older base revision', okA.ok && reloaded.cloud.baseRevision === cur.revision);
    check('H1 replay: reloaded tab classifies as conflict (no automatic push)', decision === 'conflict', decision);
    const forced = await commit(A.db, reloaded.cloud.baseRevision, reloaded.state);
    const afterH1 = decodeWorkspace((await get(ref(A.db, WS))).val());
    check('H1 replay: a write based on the stale provenance is rejected by Firebase', !forced.ok && afterH1.revision === okA.revision && afterH1.hash === h(newer));
    rev = okA.revision;
    state = newer;
  }

  // Rules enforcement of the revision protocol (raw writes bypassing the app)
  const raw = (await get(ref(A.db, WS))).val();
  const goodNext = buildWorkspaceRecord({ state, catalog: CATALOG, revision: rev + 1 });
  check('rules: root write with unchanged revision denied', await denied(() => set(ref(A.db, WS), { ...goodNext, revision: rev, publicTournament: { ...goodNext.publicTournament, revision: rev }, publicSeries: { ...goodNext.publicSeries, revision: rev } })));
  check('rules: root write skipping a revision denied', await denied(() => set(ref(A.db, WS), buildWorkspaceRecord({ state, catalog: CATALOG, revision: rev + 2 }))));
  check('rules: public projection revision mismatch denied', await denied(() => set(ref(A.db, WS), { ...goodNext, publicSeries: { ...goodNext.publicSeries, revision: rev } })));
  check('rules: extra child in privateState denied', await denied(() => set(ref(A.db, WS), { ...goodNext, privateState: { ...goodNext.privateState, updatedAt: 'x' } })));
  check('rules: extra top-level child denied', await denied(() => set(ref(A.db, WS), { ...goodNext, extra: 1 })));
  check('rules: partial write of publicTournament alone denied', await denied(() => set(ref(A.db, `${WS}/publicTournament`), goodNext.publicTournament)));
  check('rules: multi-path update without full envelope denied', await denied(() => update(ref(A.db, WS), { revision: rev + 1, 'publicTournament/json': '{}' })));
  check('rules: deleting the workspace denied', await denied(() => set(ref(A.db, WS), null)));
  const unchanged = (await get(ref(A.db, WS))).val();
  check('rules: workspace unchanged after all rejected raw writes', JSON.stringify(unchanged) === JSON.stringify(raw));

  // 13. Finish + finalize into the (test) Series, atomically -----------------
  let inst = state.tournament;
  for (let r = currentStage(inst).currentRound; r <= 4; r += 1) { inst = playRound(inst); if (r < 4) inst = generateNextSwissRound(inst); }
  inst = finishTournament(inst, { finishedAt: new Date().toISOString() });
  state = finalizeTournamentInState({ ...state, tournament: inst }, { date: '2026-12-01', finalizedAt: new Date().toISOString(), historicalResults: HISTORICAL });
  out = await commit(A.db, rev, state); rev = out.revision;
  await waitFor(() => tBox.value?.revision === rev && sBox.value?.revision === rev);
  const series = sBox.value.data.series[0].competitions;
  const c = (id) => series.find((x) => x.id === id);
  check('13. finalization committed', out.ok, `revision ${rev}`);
  check('13. public Series updated: Master of the Joe\'s 6/7', c('vm2026-overall-prestige').played === 6 && !c('vm2026-overall-prestige').complete);
  check('13. public Series updated: 8-Ball COMPLETE with Gold/Silver/Bronze', c('vm2026-8ball-rank').complete && c('vm2026-8ball-rank').rows.slice(0, 3).map((r) => r.medal).join() === 'Gold,Silver,Bronze');
  check('13. public tournament shows finalized with the SAME revision as the Series', pubT(tBox)?.finalized === true && tBox.value.revision === sBox.value.revision && sBox.value.revision === rev);
  const root = (await get(ref(A.db, WS))).val();
  check('13. root, privateState, publicTournament and publicSeries share one revision', root.revision === rev && root.publicTournament.revision === rev && root.publicSeries.revision === rev && JSON.parse(root.privateState.json).tournament.finalization != null);

  // 7. Unauthorized authenticated account ------------------------------------
  if (creds.VM_OTHER_EMAIL && creds.VM_OTHER_PASSWORD) {
    const O = await client('other', creds.VM_OTHER_EMAIL, creds.VM_OTHER_PASSWORD);
    check('7. non-director: read of privateState denied', await denied(() => get(ref(O.db, `${WS}/privateState`))));
    check('7. non-director: write of workspace denied', await denied(() => set(ref(O.db, WS), buildWorkspaceRecord({ state, catalog: CATALOG, revision: rev + 1 }))));
    check('7. non-director: public read allowed', !(await denied(() => get(ref(O.db, `${WS}/publicSeries`)))));
  } else {
    check('7. non-director account checks', false, 'SKIPPED — set VM_OTHER_EMAIL / VM_OTHER_PASSWORD to run');
  }

  // 20. Canaletto untouched: this script never references /events (static) —
  // and production VM workspace still unreadable anonymously.
  tBox.stop(); sBox.stop();
};

main()
  .catch((e) => { check('unexpected error', false, e?.stack || String(e)); })
  .finally(async () => {
    await Promise.all(apps.map((a) => { try { goOffline(getDatabase(a)); } catch { /* ignore */ } return deleteApp(a).catch(() => {}); }));
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
    process.exit(failed.length ? 1 : 0);
  });
