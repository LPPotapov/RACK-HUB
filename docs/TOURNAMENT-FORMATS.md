# Tournament Formats

## Design objective

RACK HUB should support reusable tournament structures rather than a collection of event-specific forks.

A named event such as the Canaletto Cup should be represented primarily as a **preset/configuration** of supported stages and rules.

## Stable BBS fixed-rack format

The first protected format is the stable fixed-rack BBS workflow defined by the BBS whitepaper and legacy implementation.

Relevant concepts include:

- Swiss-style rounds;
- BBS pairing behavior;
- MP, PERF, and optional Rack Differential standings behavior;
- byes;
- GBR updates;
- fixed-rack match results.

Any refactoring of this format must pass the M1 reference-tournament baseline.

## TARGET — Multi-stage tournament model

M4 introduces tournaments composed of stages.

Conceptually:

```text
Tournament
  |
  +-- Stage 1: BBS / Swiss-style competition
  |
  +-- Qualification rule
  |
  +-- Stage 2: Single-elimination bracket
```

Stage configuration should carry the parameters needed by that stage instead of scattering tournament-name conditions across UI and engine code.

## CURRENT — Native tournament builder (Phase 4)

The `?builder=1` route is a director tool for native tournaments. It is a separate lazy chunk behind the existing `DirectorAuthGate` (`src/builder/BuilderEntry.jsx`), and it has no cloud sync yet. A tournament is a `TournamentDefinition`, which holds the configuration, plus a `TournamentInstance`, which holds the runtime state.

**Known limitations (deliberate):**

- Swiss/BBS uses fixed racks only. The BBS replay and Event Score/Rank are defined over a fixed rack count, so no race-to Swiss semantics exist.
- A KO stage supports fixed racks or race-to.
- A pure KO tournament produces no Prestige or Rank, because no established calculation exists for it.
- In a hybrid, the Swiss stage's Prestige and Rank carry into the `TournamentResult`.
- KO placements are shared (no 3rd-place match).

**Phase 4B — pilot hardening:**

- **Series event defaults:** choosing a series event (e.g. VM 2026 · 8-Ball Part 2, `src/series/vm2026BuilderDefaults.js`) applies its discipline, the Rack Differential standings order, Prestige and Rank, and a name. These are defaults, not locks. `seriesSlotWarnings()` lists every series-critical deviation, and Start asks for a second click when warnings exist.
- **Club average GBR:** Rank enabled without a club average blocks Start. The legacy app's only source was the mean GBR of the imported club database (`Name,GBR`); `clubAverageFromDatabaseCsv()` reproduces that import exactly. The director can alternatively enter the value directly. Its absence never silently becomes factor 1.
- **Series identity:** a series-linked tournament adds players from the series roster (searchable, GBR pre-filled from their latest series result) or creates a new series player (`vm-player-<slug>`, never merged with an existing name). Canonical ids are never typed or shown. Start and late joins require every player to be linked.
- **Finalization** (`application/builderState.js`, `application/nativeSeries.js`): Finish, then Finalize, writes the native `TournamentResult` into the active Series state (historical + finalized native). A slot is written once. A later write needs reopen with a reason plus an explicit Replace, recorded as a new revision. Historical slots can never be overwritten. A finalized tournament is locked.
- **Persistence:** the whole `BuilderState` (tournament, finalized series results, created players) is saved under `rackhub.builder.state.v1`. The Phase 4 key is migrated once. Corrupt data shows a recovery screen and is never overwritten silently. A JSON backup (`rackhub.builder-backup.v1`) can be exported and restored after validation.

- **Definition:** `src/domain/tournamentDefinition.js`. Exactly two stage types exist: `swiss_bbs` and `ko`. The supported flows are `[swiss_bbs]`, `[ko]` and `[swiss_bbs, ko]`. A hybrid is a composition of the two, never its own type.
- **Scoring modes:** `fixed_racks` (`racks`) and `race_to` (`raceTo`). Swiss/BBS supports `fixed_racks` only, because the BBS replay and Event Score's RD_max are defined over a fixed rack count. A KO stage supports both. A KO `fixed_racks` match needs an odd rack count so it always has a winner.
- **Presets:** Swiss BBS 4×8, 4×6, 5×6 and 5×8, all fixed racks. A preset is copied into an editable draft and keeps no link. "Create from scratch" starts with no stages.
- **Swiss/BBS stage** (`src/application/swissStage.js`): orchestration only. It uses the existing `generatePairings()`, `recalculateTournamentPlayers()` (including the canonical bye rule and Prestige), the fixed-rack comparators and Event Score.
  - Round 1 seeding maps onto the existing seed methods: Cross GBR (default) → `cross_elo`, GBR → `elo`, Random → `random`, Manual → `manual`.
  - Every round stores an immutable `activePlayerIds` snapshot. Absent players are excluded before pairing; absence is never a bye. Absent players keep their history, standings and GBR.
  - A late joiner becomes eligible from their first round with zero history. They are placed into the pairing order with the same closest-average-PERF splice that `advanceTournamentRound()` uses.
  - Nobody is ever removed after start.
- **Event Score** (`src/domain/eventScore.js`): a faithful extraction of the legacy `calcRank()`. A test shows it reproduces all 16 exported Event Scores of VM 10-Ball Part 2 with a club average of 1537.5. The three older VM exports came from an earlier formula, so their values stay imported as-is.
- **KO stage** (`src/application/koStage.js`): generic single elimination with 2, 4, 8, 16 or 32 entrants.
  - Seeds follow the standard layout (`[1,8,4,5,2,7,3,6]` for 8). Canaletto's A/B cross-block mapping is not used.
  - The whole bracket exists from the start. Winners carry their post-match GBR forward. Scores stay drafts until confirmed. A confirmed match can be corrected only while the match it feeds is unconfirmed.
  - GBR for `race_to` uses the Canaletto KO method: `round(gbrChange × koGbrWeight)`, weight 0.5 by default. GBR for `fixed_racks` uses plain, unweighted `gbrChange`.
  - Placements are shared in the absence of a 3rd-place match: 1, 2, 3, 3, 5, 5, 5, 5, 9, ….
- **Swiss → KO:** the top N of the final Swiss standings are seeded by placement. The director can reorder them before the bracket is generated, and the order actually used is recorded. After that the KO field is locked.
- **Tables:** a tournament-level list of labels. Each match keeps its own explicit table, and editing the list never changes an existing match.
- **Output:** `buildNativeTournamentResult()` emits the generic `TournamentResult` (`source.type: 'native'`, `completeness: 'full'`). When the tournament is linked to a series slot, its `tournamentId` is that slot's id. `projectLiveState()` is the boundary a future live/public view will consume.

## Canaletto preset

The agreed Canaletto direction is:

```text
Group / BBS Swiss-style stage
            |
            | qualify Top N
            v
Single-elimination knockout stage
```

For the current event:

- `N = 16`;
- the knockout phase is single elimination.

The precise cross-group qualification/seeding algorithm must be documented when finalized. Until then it is **TBD** and must not be silently invented in code.

## Knockout stage requirements

The knockout model should support:

- generated bracket slots;
- seeds/qualifiers entering the bracket;
- round-of-16, quarterfinal, semifinal, and final progression for a 16-player bracket;
- match result correction before progression is irreversibly committed;
- public bracket representation;
- admin bracket controls;
- later use with different Top-N sizes where structurally valid.

## Presets versus engine

A preset should provide convenient defaults, for example:

```text
Canaletto 2026
  -> BBS-stage configuration
  -> qualification count
  -> knockout-stage configuration
  -> display defaults
```

It should not duplicate the BBS engine or bracket engine.

## FUTURE formats

Possible future presets/formats include:

- standard BBS tournament;
- BBS + single KO;
- additional fixed-rack configurations;
- straight-pool/14.1 after its rules/model become stable;
- other cue-sports tournament stages.

These are future possibilities, not promises for the event-ready release.
