# Deployment

## Purpose

Deployment evolves in stages. RACK HUB should not lock its domain logic to a hosting provider before the local architecture and API are stable.

## CURRENT — M0/M1

Development is local only.

The immediate requirement is a reproducible local development/build environment. Production hosting is not part of M0 or M1.

## TARGET — M2/M3 local architecture

Frontend and backend run locally but communicate through the same explicit contract intended for later deployment.

The exact ports and process manager should be documented once implemented rather than guessed here.

A likely local topology is:

```text
Browser / OBS
      |
      v
Frontend
      |
      v
Local backend/API
      |
      v
Durable local tournament state
```

## TARGET — M5 event-ready topology

For the first real tournament, the intended operating model is:

```text
Tournament director machine
  - local admin UI
  - local tournament control
         |
         | internet publication/synchronization
         v
Public RACK HUB service
  - live scores
  - standings
  - bracket
  - browser/OBS views
```

The operator should be able to continue controlling/recovering the tournament even if public connectivity becomes temporarily unreliable.

## Hosting decision

No general-purpose production backend stack is considered final yet.

For the Canaletto Cup 2026 event specifically, Firebase (Realtime Database + Auth + Hosting) has been adopted as the concrete sync/hosting technology ahead of a general M2 backend — see `docs/decisions/0005-firebase-realtime-backend.md`. This is an event-scoped decision, not a claim that Firebase is RACK HUB's permanent backend.

Existing IONOS infrastructure remains a candidate for a later general-purpose deployment target, but that choice should still be made only after the M2 backend/API shape is known and the actual hosting capabilities are confirmed.

The architecture must avoid coupling the BBS/domain engine to IONOS, Firebase, a particular database, or a specific server runtime — ADR 0005 confirms `src/domain/`/`src/application/` remain free of any such dependency; only `src/firebase/` and the React layer know Firebase exists.

## CURRENT — Firebase Hosting targets

One Firebase project (`rack-hub-canaletto`) hosts two sites. Both serve the **same** `dist` build; the app decides what to render from the hostname (`resolveCanalettoRoute()` in `src/canaletto/publicDomain.js`).

| Target | Site | Hostnames | Behaviour |
|---|---|---|---|
| `main` | `rack-hub-canaletto` | `rack-hub-canaletto.web.app` | Canaletto director app (unchanged) |
| `main` | `rack-hub-canaletto` | `canaletto.bc-joes.de` | Canaletto landing / `/2026` archive / `?live=…` (unchanged) |
| `vm` | `rack-hub-vm` | `vm.bc-joes.de`, `rack-hub-vm.web.app`, `rack-hub-vm.firebaseapp.com` | Public VM app (Live Tournament, Tournament Series); `?builder=1` → authenticated Tournament Builder |

On any host, an explicit `?live=…` still wins. For local development, `?vm=1` opens the public VM app on a non-VM host (`?vm=1&builder=1` opens the builder).

Targets are mapped in `.firebaserc` (`main` → `rack-hub-canaletto`, `vm` → `rack-hub-vm`) and declared in `firebase.json`.

Deploy (after `npm test` and `npm run build`):

```bash
firebase deploy --only hosting:vm --project rack-hub-canaletto
firebase deploy --only hosting:main --project rack-hub-canaletto
```

**Never run an untargeted `firebase deploy` or `firebase deploy --only hosting`** — it deploys both sites (and, untargeted, database rules too). For the VM launch only `firebase deploy --only hosting:vm --project rack-hub-canaletto` is needed; `hosting:main` (Canaletto) stays untouched.

The `vm.bc-joes.de` custom domain and the Firebase Auth authorized domains are configured in the Firebase console, not in this repository.

## CURRENT — VM cloud workspace (PHASE 5)

Design: `docs/decisions/0006-vm-cloud-workspace.md`. Code: `src/application/vmCloudWorkspace.js`, `src/application/vmPublicProjection.js`, `src/firebase/vmCloud*.js`, `src/builder/useVmCloudSync.js`, `src/builder/CloudControls.jsx`, `src/vm/VmPublicEntry.jsx`.

| Workspace | RTDB path | Selected when |
|---|---|---|
| production | `/rackhub/vm2026` | VM hosts (`vm.bc-joes.de`, `rack-hub-vm.*`), or `?workspace=production` |
| test | `/rackhub/vm2026Test` | every other host (localhost, LAN, `rack-hub-canaletto.web.app`), or `?workspace=test` |

Local development therefore always uses the TEST workspace unless `?workspace=production` is given explicitly. The test workspace has its own builder localStorage key (`rackhub.builder.state.v1:vm2026Test`); production keeps the existing key.

Local URLs:

- public live: `http://localhost:5173/?vm=1&view=live` (test workspace)
- public series: `http://localhost:5173/?vm=1&view=series`
- director: `http://localhost:5173/?builder=1` (test workspace)

### Firebase Console rules (manual — never deployed from this repo)

The deployed RTDB rules are **not** in this repository. As of this change an anonymous read of `/rackhub/vm2026Test/publicTournament` returns `Permission denied`, i.e. the VM paths are not yet configured.

Merge the `rackhub` block of `docs/firebase/vm-workspace.rules.json` into the existing rules **as a new sibling of `events`** (do not change anything under `events`):

1. Firebase Console → Realtime Database → Rules. Copy the current rules to a backup first.
2. Add the `"rackhub": { ... }` object from the fragment inside the top-level `"rules"` object.
3. Check that **no ancestor** grants more: there must be no `".read"`/`".write"` at the root of `rules` (RTDB permissions cascade — a root `.read: true` would expose `privateState`).
4. Use the Rules Playground to verify: anonymous read of `/rackhub/vm2026/publicSeries` allowed; anonymous read of `/rackhub/vm2026/privateState` and `/rackhub/vm2026` denied; anonymous write anywhere under `/rackhub` denied; director write of `/rackhub/vm2026Test` with `revision: 1` (empty node) allowed.
5. Publish.

The director UIDs in the fragment are the two `DIRECTOR_UIDS` from `src/firebase/authorizedUsers.js`. The stream UID gets no VM access.

### Initial production publication

1. Configure the rules (above). Rehearse first with the test workspace (any non-VM host or `?workspace=test`).
2. Open `https://vm.bc-joes.de/?builder=1`, sign in as a director. The cloud bar shows **Production**, status **Local only**.
3. Cloud… → the production workspace is empty → **Initialize from VM2026 historical baseline** (type `INITIALIZE`). This writes revision 1 with only the five historical results — no tournament, no local Series edits, no club database. It is refused if the workspace is not empty.
4. Check `https://vm.bc-joes.de/?view=series`: Master of the Joe's RUNNING 5/7, 8-Ball 1/2, 9-Ball 1/2, 10-Ball COMPLETE 2/2, 14.1 COMPLETE 1/1.
5. Back in the builder: download a backup of the browser's local data if needed, then **Resume Cloud Tournament** (this replaces the browser's local builder data with the clean cloud baseline and turns on sync).
6. Create *VM 2026 — 8-Ball Part 2* with the existing builder flow. From now on every change is saved to the cloud (status **Synced** only after the server acknowledged the revision).

## Data protection and recovery

By M5, deployment documentation must include tested procedures for:

- backing up authoritative tournament state;
- restoring that state on the tournament machine;
- exporting completed tournament results;
- preserving rating/history data required for later import;
- recovering public publication after connectivity/service interruption.

Recommended event practice should eventually include backups before the event, during major stage transitions, and after completion.

## Security

Before public deployment:

- public endpoints must not expose administrative mutation controls without protection;
- secrets/credentials must never be committed to Git;
- environment-specific configuration should be externalized;
- administrative access must be deliberately scoped.

Specific authentication technology is FUTURE until the deployed architecture requires it.

## FUTURE — Permanent platform

M6+ introduces persistent tournament archives and player/rating history. At that point production deployment will require durable database storage, migration/backup strategy, and long-lived public URLs.
