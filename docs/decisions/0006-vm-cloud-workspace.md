# ADR 0006 — VM cloud workspace with revision-checked writes

**Status:** Accepted (PHASE 5, VM 2026 launch)

## Context

The public VM website (`vm.bc-joes.de`) needs live scores and Tournament Series standings from the Tournament Builder, which until now was purely browser-local (`application/builderState.js`). ADR 0005's Canaletto sync uses plain last-write-wins, which is not acceptable here: a stale device must never overwrite newer results.

## Decision

- One Firebase RTDB node per workspace: `/rackhub/vm2026` (production) and `/rackhub/vm2026Test` (test), children `revision`, `privateState`, `publicTournament`, `publicSeries`. Canaletto's `/events/...` is never touched.
- `privateState.json` is the complete `BuilderState` as a JSON string; the public nodes hold JSON strings of `projectPublicTournament()` / `projectPublicSeries()` (`application/vmPublicProjection.js`) — explicit allowlists, standings from the existing engines. Strings avoid RTDB's array/empty-value rewriting.
- Every write is one `runTransaction` at the workspace root that aborts unless the remote revision equals the revision the device last saw acknowledged; private and public data are written together under `revision + 1`. No rebase, no automatic retry of a conflicting write. Writes are serialized (one in flight). The security rules additionally require `revision` to grow by exactly 1.
- Cloud is off per browser until the director explicitly chooses **Publish Current to Cloud**, **Resume Cloud Tournament** or **Initialize from VM2026 historical baseline**. A newer remote revision is adopted automatically only when the device has no unacknowledged edits; otherwise the device stops writing and shows a conflict (download backup / load cloud / explicitly replace cloud with typed confirmation, still revision-checked).
- localStorage stays the always-available local copy and JSON backup/restore is unchanged. The builder state and its cloud provenance (`baseRevision`, `ackHash`) are saved together in ONE record per workspace (`rackhub.builder.local.v2:<workspace>`, `application/builderLocalRecord.js`), so a stale tab can never pair its older state with a newer acknowledged revision. Data saved before this record (and a restored backup) has no provenance and stays local-only until the director explicitly resumes or publishes. Only one builder tab per browser and workspace may edit (`BuilderTabGuard.jsx`: Web Locks, localStorage-heartbeat fallback); other tabs mount nothing.
- Public visitors read only `publicTournament` / `publicSeries`. Rules: `docs/firebase/vm-workspace.rules.json` (merged manually in the Firebase Console).

## Consequences

- One actively editing director at a time; a second device can watch (and resume when the first stops), but concurrent edits end in an explicit conflict rather than a merge.
- The whole workspace is rewritten on every change (fine at VM scale: one tournament + one series).
- Public pages never compute rankings; they render the director-computed projection of the latest acknowledged revision, so deleted or replaced matches disappear with the next revision.
