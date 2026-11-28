# Goal runtime controls and observable state
Status: implemented

Type: Copied package
Companion: `.ai/specs/2026-11-26-goal-setup-state-and-control.md`

## TLDR and decision

Create `packages/goal` (package `pi-junie-goal`), a small maintained copy of
MIT-licensed `pi-codex-goal@0.7.8`. Preserve its native CLI, tools, continuation
engine and persisted state; add objective-preserving edits and a supported,
per-session observable control API. It must work without the bridge or a terminal.

The owner approved this direction by saying continue after the copy, Node policy,
AIR-only cost policy and clear semantics were presented. This replaces the earlier
unchanged-adoption recommendation. No implementation is authorized until the
specification audit and final owner approval. The owner subsequently approved
refreshing edited objectives in the next already-scheduled continuation, keeping
editing user-controlled (command/API, no edit_goal model tool), and AIR's reserved
clear subcommand. The dependent bridge spec owns ACP, AIR dialogs, permissions
and USD limits; none goes into this package.

## Recovery provenance

Restored on 2026-11-27 from Git revision `63fdd74`, after deletion in `611ccc0`
during replacement of the old implementation queue. The owner agreed to restore
this spec as a draft and resume the existing two-spec design; that is not approval
to implement. Preserve the earlier behavior decisions below. No implementation
branch, package or commit is created by this restoration.

The recovered text records three historical audits, with final APPROVED, but the
runtime audit reports are unavailable in this checkout. This is a historical
claim, not a newly verified audit verdict. Do not reset the audit count or run a
fourth audit because its run directory is absent. The companion's available third
audit corroborates the API/shared-requirement alignment at that time, not a complete
replacement for the missing runtime audit. Final owner approval is required again.

## Open questions

None about behavior. A missing upstream test suite or conflicting registration is an explicit
failure/limitation below, not permission to invent a private host API. Any change
to the shared requirements or owner-approved semantics must return to the owner.

## Shared requirements and surfaces

IDs G1–G7 are shared unchanged by the companion spec. Each spec delivers only its
assigned part; companion-only behavior is not this package's acceptance gate.

| ID | Shared requirement | Surfaces; ownership |
| --- | --- | --- |
| G1 | Create and inspect goals without a terminal dependency; AIR config is translated, not forwarded as plugin settings. | All; runtime here, AIR setup in companion |
| G2 | Editing objective preserves ID, status/reasons, usage, budget, creation time and continuation/recovery scheduling; only persisted objective/update time change, with deferred refresh of undelivered context and no new turn. | All; runtime here, AIR set in companion |
| G3 | Clear is idempotent and remains reachable for retained hidden goals; it stops future owned continuation, not already-running work; Stop/Cancel is separate. | All; runtime here, wire/command clear in companion |
| G4 | Observe live state and restore/dispose safely; no stale event revives cleared/replaced state. | All; runtime here, publication/policy in companion |
| G5 | Keep runtime LLM tokens separate from USD/credits; enforce AIR's post-planning parent+child soft cap without changing native CLI budgeting. | All; native tokens here, monetary policy in companion |
| G6 | Advertise/load only supported, enabled functionality; avoid upstream/copy collisions and preserve saved state. | All; packaging here, bridge gating in companion |
| G7 | Native CLI rendering and native AIR rendering differ while preserving diagnostics, fallback and permission safety. | All; native rendering here, AIR projection in companion |

| Surface | UI/provider | Saved state | Automated check | Hand check |
| --- | --- | --- | --- | --- |
| Plain Pi interactive | Copied upstream `/goal`, tools, confirmations/widgets; new edit path | Ordinary Pi session transcript, upstream-compatible entries | Factory/registration harness with UI stand-in | Create/edit/status/clear and native replacement confirmation |
| Plain Pi headless | Commands with arguments, existing tools and exported controller; no terminal dialogs required for new paths | Ordinary Pi session transcript | No-UI harness exercises create/edit/clear and observation | Create via existing tool, edit via command/API, inspect, clear |
| AIR backend, future companion | Exported controller only; no ACP/UI imports | Isolated bridge session transcript, same runtime entries | Host harness with no UI and continuation guard | Load through bridge after companion; not an AIR panel delivered here |

After this spec: works in plain Pi interactive and headless; nothing to try in AIR
until `.ai/specs/2026-11-26-goal-setup-state-and-control.md` is implemented.

Layers touched: no bridge layer changes; this package must not import the bridge.
The existing architecture test must continue enforcing that boundary.

Runtime support is Node >=24, matching inspected upstream 0.7.8. The repository
minimum remains Node >=22.19. Typechecking and non-runtime workspace tests must
still work there; runtime tests explicitly report unsupported-runtime skips on
Node 22 and must run fully on Node 24+. Do not hide a missing Node-24 validation.
No claim that editing engines alone makes upstream code Node-22 compatible.

## Source of behavior and exact package facts

Source inspected without install/import/execution: npm tarball
`pi-codex-goal@0.7.8`, integrity
`sha512-2jzx4QiUDrBd30HvT0VccAPFnOzpFc9O9RIIyKC49oWuvUzuiW+dw/ENW9roF6YMC/4hQ6pTxqU9RaGAz6YVsQ==`.
MIT copyright Mitch Fultz; retain full LICENSE and notices. Pi/AI/TUI/TypeBox peers
are optional wildcards; upstream dev Pi 1.5.0, checkout 1.5.2. Node >=24. Latest
0.7.11 was not source-audited and is not an implicit upgrade. Metadata as of
2026-11-26: package-wide 1,287 downloads November 19–25; 0.7.8 published November 5.
No install hooks or runtime network downloads found; native `/goal copy` invokes
platform clipboard helpers. No new keys, network access or file store is added.

Source references below are relative to the exact tarball:

| Behavior | Source-backed coverage |
| --- | --- |
| Runtime/commands/tools exist | `src/tools.ts:21–175`, `src/commands.ts:69–164`; keep create/get/update, `/create-goal` prompt template and native command behavior |
| Need dedicated edit | `src/state.ts:117–134,286–308`: replacement resets identity/accounting; controller set/transition also changes continuation/recovery, so setting a clone is not an edit |
| Native persistence/replay | `src/types.ts:1–62`, `src/state.ts:137–238`: `pi-codex-goal`, version 1 set/usage/clear/overflow entries, epoch seconds; active-branch replay |
| Need live observer | `src/goal-persistence.ts:49–77`, `src/goal-runtime-status.ts:44–96`: throttled persistence and UI footer are not structured live notifications |
| Clear/scheduler behavior | `src/goal-state-controller.ts:79–105`, `src/goal-delivery.ts:91–164`: clear invalidates owned future deliveries but not current work |
| Native budgeting is not USD | `src/goal-accounting.ts:40–48,147–166`, `src/state.ts:23–38,86–115`: input+output tokens, optional minimum, wrap-up steering |

### Reuse decision, smallest option first

1. Pi core and AIR client supply hosting/transport/UI, not these goal semantics.
2. Plugin settings adjust token-budget policy, not objective edits or structured events.
3. Unchanged adoption can reach registered controls through public Pi loading/command
   dispatch; it cannot preserve objective-only edits. `/goal <objective>` refuses
   replacement of an existing non-complete goal without UI, whereas create_goal
   with replace_existing:true replaces without UI. Both replacements reset identity.
4. Bridge conversion or a companion add-on cannot make the private runtime edit in
   place without an API. Writing persisted entries alone does not mutate live state.
5. Upstream edit/control/event API would be preferable long term, but is absent in
   inspected 0.7.8. Owner chose local divergence rather than waiting. This is a
   third-party upstream change, not a change to the junie-pi copies.
6. A small copy exposes that seam and reuses continuation/recovery. A new runtime
   would take on substantially more unneeded maintenance. Building nothing leaves
   parity missing. `@narumitw/pi-goal@0.55.5` has a different tool/state policy and
   unverified equivalent edit/control coverage, not a proven smaller solution.

Independent Claude Sonnet challenger found the earlier token mapping incorrect,
private/reachable control assumptions unproven, smaller options insufficiently
recorded, and a generic policy framework premature. Accepted: keep a narrow public
goal API, separate money from tokens and copy only because inspected edit semantics
cannot be adapted unchanged. Follow-up source inspection also showed `host.setGoal`
is not side-effect-free and display snapshots must not be persisted as stored usage.

## Public API and state contract

Export types/factory from `pi-junie-goal/control` and a default Pi extension entry
from `src/index.ts`. Exact method signatures are:

```ts
createGoalExtension(options?: {
  onReady?: (controller: GoalController) => void;
  onDispose?: () => void;
  continuationAllowed?: () => boolean;
}): ExtensionFactory

interface GoalController {
  snapshot(): GoalControlSnapshot;
  subscribe(listener: (s: GoalControlSnapshot) => void): () => void;
  create(objective: string, tokenBudget?: number | null): GoalControlResult;
  editObjective(objective: string): GoalControlResult;
  pause(): GoalControlResult;
  clear(): GoalControlResult;
}
```

Also export `GOAL_CONTROL_API_VERSION = 1`, the native `ThreadGoal` type and a
recursive `DeepReadonly<T>` type. Exact result and snapshot shapes:

```ts
type GoalControlErrorCode =
  | "not_ready" | "disposed" | "invalid_objective" | "invalid_budget"
  | "goal_exists" | "no_goal" | "invalid_transition" | "operation_failed";
type GoalControlResult =
  | { ok: true; snapshot: GoalControlSnapshot }
  | { ok: false; code: GoalControlErrorCode; message: string };
interface GoalControlSnapshot {
  revision: number;
  lifecycle: "ready" | "disposed";
  goal: DeepReadonly<ThreadGoal> | null;
  liveActiveSeconds: number;
  continuation: Readonly<{
    queued: boolean;
    running: boolean;
    autoResumeScheduled: boolean;
  }>;
}
```

All snapshots are deep-cloned/read-only, including nested usage and reasons.
`revision` is session-local, starts at zero and increases on authoritative state/
delivery/lifecycle changes, not mere reads or interpolated time. `goal` contains
stored native usage and epoch-second timestamps. `liveActiveSeconds` is cumulative
active seconds including uncommitted current elapsed time, zero without a goal.
Continuation flags describe owned work; `running` can remain true after clear
until already-running work finishes. Never persist interpolated usage.

Error meanings: not_ready during reconstruction/no valid current context; disposed
after shutdown or irrecoverably stale context; invalid_objective for blank/too-long
input; invalid_budget for native token-policy rejection; goal_exists for API create
when **any** record exists, including complete; no_goal for edit/pause without one;
invalid_transition for pause except native active/waiting states; operation_failed
for unexpected persistence/runtime failure. Fail closed on operation_failed: deny
further owned continuation, expose a diagnostic, never report false success.
Validation failure leaves state/revision/persistence unchanged. Pausing an already
paused or complete goal is invalid_transition; edit may change any existing status
without resuming it. API create requires explicit clear even for a complete record,
whereas existing native create_goal/replacement behavior stays unchanged.

API clear without a goal succeeds with the current snapshot and writes/emits
nothing, without a revision bump. First clear of a record writes the ordinary
clear entry, bumps revision and emits. Native `/goal clear` keeps its existing
second-clear warning/no write; both paths leave the goal absent. Controller create
mutates/persists only and never queues an initial model turn. Default CLI entry
uses the factory with no host callbacks and native create/replacement scheduling.

Host methods use the latest valid context from `session_start` and `session_tree`,
not the registration-time context. Pi 1.5.2 has no session_switch event: switching,
forking or reloading disposes the old extension/controller; the new extension
instance reconstructs state and calls onReady with a **new controller**. The host
must unsubscribe from the old one and bind the new one. Within a live instance,
block mutations with not_ready during session_tree reconstruction, replace context
atomically with the reconstructed branch, then expose ready state. Verify current
session-manager/session identity before mutation; an irrecoverably stale/replaced
session invalidates this controller as disposed. Host calls never open a dialog or
invoke UI-only functions; native commands use their current command context.
`snapshot()` after disposal returns the last cloned state with lifecycle disposed;
mutations fail disposed and subscriptions are inert.

- Allocate one runtime/controller/listener set per extension instance, no global
  session singleton. Ready is after branch reconstruction and session-start
  initialization but **before any autonomous resume/continuation dispatch**.
  The host can install guards/subscribers before work starts. A throwing readiness
  callback fails closed: no automatic continuation.
- `continuationAllowed` defaults true for native Pi. When supplied, consult it
  before scheduling, delivery, startup recovery, provider-limit auto-resume and
  command/tool resume paths. False/throw blocks new owned provider work and pauses
  active/waiting state where that native transition is valid; otherwise it preserves
  already-inactive state. It does not abort current work or change a complete goal.
  It contains no AIR/USD concepts.
- Serialize mutations with runtime transition ordering. Emit after authoritative
  state changes, including in-memory accounting changes before persistence flush,
  reloads and delivery-state changes. Notify before scheduling consequent work.
  Listeners get clones; one throwing listener is isolated and cannot prevent
  other notifications, persistence or cleanup. No listener can mutate runtime state.
- Subscribe does not invoke immediately; host calls snapshot after subscribing in
  the same synchronous critical section. Subscribe/unsubscribe/dispose are safe
  and idempotent. Explicit host snapshot reads interpolate elapsed time; there is
  **no new timer solely for subscriber ticks**. Existing terminal timer stays native.
- Tree/branch changes reconstruct and emit on the same controller. Shutdown first
  flushes accounting, then invalidates controller/listeners and calls onDispose
  once in finally; all later controller mutations fail disposed. No callback after
  disposal. Pending owned deliveries observe generation/disposal checks.

### Dedicated edit transition

Add an internal edit transition, not `setGoal` with a cloned snapshot. Validate
trimmed nonempty objective using native MAX_OBJECTIVE_CHARS (8,000); reject invalid
input without persistence or events. Edit stored goal's objective/update timestamp
only; preserve ID, createdAt, token budget, usage, status/reasons, accounting anchors,
continuation ownership/order, auto-resume/recovery scheduling and warning markers.
It neither queues another turn nor aborts work. The owner-approved propagation is:

- Mark the existing goal for full-objective refresh on the next **already scheduled**
  owned continuation, reusing/expanding fullGoalNeededFor/objectiveRefresh. Normal
  compact continuation prompts alone do not carry the objective.
- Re-render any not-yet-started owned command_start, command_resume or continuation
  delivery from authoritative state before provider dispatch. A previously captured
  prompt must not deliver the old objective. If the queue needs invalidation and
  requeueing, preserve one logical delivery and its order: no extra model turn.
- Already-running/delivered model context is not recalled or interrupted. If no
  continuation is scheduled (paused/complete/idle), edit starts none; the next
  explicitly permitted owned run carries the latest objective. Multiple edits
  before delivery coalesce to the latest objective. Clear discards pending refresh
  for the cleared goal. Dispose clears its in-memory flag/listeners, but a new
  instance must reconstruct any still-needed refresh from the surviving branch;
  it must not lose an edit on reload or create a delivery on its own.

**Restore the refresh from selected-branch history**, not only the in-memory flag.
During session_start (including reload/resume/fork) and session_tree reconstruction,
find the last actually delivered full-objective message for the current goal ID:
command_start, command_resume or a delivery with objectiveRefresh:true. Establish
its delivered objective from that payload/the authoritative set in effect at that
delivery. A later ordinary version-1 set for the same ID with a different objective
means a pending edit refresh. Multiple sets coalesce to the latest selected-branch
objective; do not compare only updatedAt, since edits can share a second. If no
reliable full-objective baseline exists, conservatively refresh the next permitted
owned delivery. Ignore cleared/other-ID/abandoned-branch records. Merge this edit
rule with restoreCompactionRefresh rather than replacing the compaction rule.
A newly delivered full-objective message clears both satisfied refresh causes;
its existing delivery metadata permits the next reconstruction to recognize that
it already carried the edited objective. Add no new persisted entry kind and
schedule no new turn merely to restore a refresh.

Stale tool status updates must not overwrite an intervening edit; use runtime
revisions in addition to the existing goal ID check. Persisting the edit alone is
not an implementation of propagation: provider-input tests assert the new text.

Persist an ordinary version-1 full set entry with existing source values (command,
tool, runtime). Do not add a persisted edit kind. All goal updatedAt writers become
nondecreasing in epoch seconds: max(previous updatedAt, current epoch second).
Same-second edits may share updatedAt; the revision distinguishes their order.
Do not advance timestamps into the future just to distinguish edits. Set/usage
writers must not rewind the timestamp after an edit or a clock rollback.

New native `/goal edit <objective>` and host editObjective call the same transition.
There is **no edit_goal model tool**, no new tool description encouraging self-edit,
and no change to the original create_goal tool's user-request-only replacement
guidance. Reserve edit explicitly; `/goal edit` without text fails with guidance.
A replacement objective beginning with literal edit must use create_goal's objective
field. The edit command returns normal text/state feedback, needs no dialog, and
has no filesystem/provider side effects. `/goal <objective>` keeps its confirmation
and no-UI restriction for replacing a non-complete record; create_goal with
replace_existing:true still works without UI, resetting state as upstream does.

### Clear, pause and failure

Clear of a present goal retains native invalidation of future owned deliveries and
auto-resume, persists the ordinary clear entry and emits null; API repetition is a
successful no-op as specified above. It does not abort an already running provider
request/tool. Pause of an active/waiting goal deliberately cancels future owned
continuation/recovery and persists paused state. Disposed/not-ready methods never
fall back to a model prompt. No new AIR-safe/trust bypasses.

Wire contract: none (plugin package). The companion owns all ACP methods/schema.

## Packaging, collision, persistence and updates

1. **Two implementation commits:** first copy the exact unpacked archive into
   `packages/goal` unchanged, preserving LICENSE, adding only the required top
   README provenance note. No npm install or upstream scripts during acquisition.
   Second commit renames to `pi-junie-goal`, adapts workspace tooling/exports,
   adds controls/tests and records every divergence. Commit 1 is an intentionally
   non-buildable reference baseline: workspace lockfile and omitted upstream check/
   test scripts are fixed only in commit 2. Validation gates apply from commit 2;
   never alter the pristine baseline just to make its workspace checks pass.
2. Workspace package: keyword pi-package; retain upstream manifest discovery
   `pi.extensions:["./extensions"]` and `pi.prompts:["./prompts"]`, including the
   `/create-goal` prompt template. Retain `extensions/index.ts` as the sole discovery
   entry reexporting guarded `src/index.ts`; do not also list src/index.ts and load
   twice. Export control API through a separate package export. tsconfig extends
   `../../tsconfig.base.json`, check uses tsc, tests use Vitest. Keep Node >=24 for
   runtime. Preserve source paths for diffing; no bridge imports. Root lockfile
   updates in commit 2 only.
   Entry/control factory bootstrap imports only types/safe support code initially,
   checks process.versions.node **before dynamically importing runtime modules**,
   and on Node major <24 registers no goal commands/tools/runtime. Register at most
   a once-per-instance session-start diagnostic: UI notification when available,
   otherwise stderr (never stdout/JSON protocol). Public factory/entry share this
   guard; host onReady is not called unsupported. Pi's static prompt discovery
   still lists /create-goal on unsupported Node: the diagnostic/README must say
   not to use it because create_goal is unavailable until Node 24+. Do not claim
   engines or this guard hides static prompt templates. Test stubbed Node versions
   and prove unsupported import never evaluates the runtime module.
3. Bridge companion loads the copy by explicit path/factory, with
   `PI_AIR_GOAL=0` and global `PI_AIR_PLUGINS=0` disabling it. This package alone
   does not activate an AIR feature or modify bridge source.
4. Keep native `/goal`, existing tool names and custom entry identifier for saved
   state compatibility. Never run original and copy in one session. Bridge must
   exclude original; native README requires disabling/uninstalling original first.
   Pi 1.5.2 does not disable a clashing extension: both runtimes stay loaded, tool
   conflicts are diagnostics and duplicate event handlers can schedule twice on
   the same entries. This is a known unsupported/dangerous configuration, not a
   safe load-order winner. Do not promise an unverified preflight guard. Bridge
   must enforce exclusion; native setup must remove the original before launch.
   Test host exclusion and loading the copy exactly once in the companion.
5. Copy reads original version-1 entries. Original reads copied entries because
   edits use its existing full-set format, accepting normal forward-only behavior
   for unknown future versions. No keys/settings store is added. Native
   PI_CODEX_GOAL_TOKEN_BUDGET_POLICY retains upstream meaning. Unknown/corrupt
   state fails safely using native validation; no automatic cross-session import.
6. Top README note lists original name/version/integrity/MIT/date, then Changes
   in this copy: package/tooling changes, public factory/control/events,
   continuation guard/readiness ordering, edit transition/command and deferred
   delivery refresh (no new edit tool), guarded entry, API create/idempotence rules,
   monotonic timestamps/stale-tool protection, and test/tooling adaptations.
   Explicitly state that native prompt discovery and extensions entry are retained.
7. Owner/maintainer checks upstream before each goal-runtime change, not an
   automatic network updater. Compare a new version with the pristine baseline,
   inspect its source, apply changes by hand and rerun contracts. If upstream
   gains compatible API/edit semantics, retire the copy in a reviewed migration.

## Test-first implementation breakdown

| Phase | Dependency | Tasks and exit gate |
| --- | --- | --- |
| P0 Baseline | Owner approval | Pack exact source without running; verify integrity/license; first pristine-copy reference commit with README note. Tarball omits tests and scripts/check.ts: reconstruct behavior tests, do not claim an upstream suite passed. No checks required of this non-buildable baseline. |
| P1 Contracts first | P0 | Add failing `packages/goal/test/control.test.ts`, `edit.test.ts`, `lifecycle.test.ts` using fake Pi/context/clock. First assertion: editing preserves identity/usage while create/replacement does not. No network/model/keys. |
| P2 Controls/edit | P1 | Export instance factory/exact result+snapshot contracts, dedicated edit and native command only. Test preserved scheduler/recovery/reason fields, API create over complete, invalid transitions, idempotent clear, valid/latest context, same-second/rollback timestamps, stale tools and two-way replay. Given queued command_start/command_resume/continuation, edit before dispatch: provider receives latest full objective exactly once, no extra turn. Assert no edit_goal registration. |
| P3 Observation/lifecycle | P2 | Observe snapshots/readiness/subscriptions and guard all continuation paths. Restore edit-refresh from branch plus compaction metadata. Test edit → new instance/reload/resume/fork or session_tree → next existing continuation contains latest full objective exactly once; a second rebuild does not repeat a satisfied refresh. Cover same-second edits, multiple edits, clear/other IDs/abandoned branches and compaction+edit together. Old controllers dispose/new ones call onReady; no queued provider call after clear/guard denial or callbacks after disposal, current work not aborted. |
| P4 Package/docs | P3 | Workspace scripts/exports/lockfile, guarded entry, retained /create-goal discovery, top README divergences/collision warning and runnable CLI instructions. Root README layout, architecture list and feature-map row state runtime available but AIR mapping pending. Complete functional commit after checks. |
| P5 Validation/reviews | P4 | `npm run check` and `npm test` pass on supported Node 24+. Node 22 workspace smoke explicitly reports runtime skips and bridge unaffected. Two reviews, plain-Pi hand checks, owner merge; mark this spec implemented only after merge. |

Traceability: G1 → P1/P2 create/no-UI tests; G2 → P1/P2 edit/replay/stale tests;
G3 → P3 clear/delivery tests; G4 → P3 ready/tree/dispose/observation tests;
G5 → P2 native-token regressions (money belongs to companion); G6 → P0/P4/P5
integrity/engines/packaging/state compatibility; G7 → P2/P4 native command/tool
outputs and plain-Pi hand checks. Required automated harness loads the actual
copied extension and fake Pi API, not only a controller reimplementation.

## Acceptance and hand checks

- Given an active/paused/blocked/waiting/limited/complete native record, when edited,
  then persisted change is only trimmed objective/nondecreasing updatedAt, revision
  increases, full-set replay retains accounting and no new provider call is
  scheduled. The next already-scheduled owned delivery contains the latest full
  objective, including a queued command_start/resume; running context is untouched.
  After reload/resume/fork or selected-tree rebuild, an undelivered edit is derived
  from branch entries and the next existing continuation refreshes exactly once.
  A subsequent reconstruction recognizes the delivered full objective and does
  not refresh it again unless a new edit/compaction requires it.
- Given a scheduled continuation, clear/guard denial prevents its dispatch; when
  a call is already in flight, clear does not abort it or resurrect state on return.
- Given deferred usage not yet persisted, subscription/snapshot reflects live state;
  after shutdown/reopen, flushed persisted accounting reconstructs correctly.
- Given no terminal UI, exported create/edit/pause/clear and `/goal edit` work;
  `/goal <objective>` replacement of a non-complete record reports its native no-UI
  restriction; create_goal replace_existing:true still resets without UI. No
  edit_goal tool is registered. Repeated API clear is a no-op success; repeated
  native `/goal clear` warns once per invocation when absent and writes nothing.
- No AIR imports, USD ledger, configuration protocol or credential persistence.

Plain Pi interactive: use `scripts/dev.sh cli-test <worktree>` on Node 24+; it
already loads every local pi.extensions package, so **do not add -e again**.
Disable the original first, create a small goal, record ID/usage, `/goal edit` it,
verify preserved state/native rendering, clear twice (second warns without write).
Verify native replacement confirmation and `/create-goal` prompt availability.
Plain Pi headless: use the same configured cli-test provider/environment with
`scripts/dev.sh cli-test <worktree> -- --mode json -p "<small controlled task>"`.
Request native create_goal/get_goal; retain its session ID, then use
`scripts/dev.sh cli-test <worktree> -- --mode json --session <id> -p "/goal edit <new objective>"`
and inspect persisted state/get_goal, followed by `/goal clear`. Use a valid
configured model; **small real-model cost is expected for this hand check**.
This does not import/run the bridge fake-proxy helper from the plugin. Automated
no-UI/propagation checks instead use the package's fake Pi/provider harness, with
no network/model keys. Never describe that unit harness as a live headless hand run.
AIR handoff follows only in the companion after its checks/reviews.

Node-22 validation needs a maintainer-provided Node >=22.19 <23 binary, e.g. an
existing node named node in `$NODE22_DIR`. Run root checks/tests with that directory
prepended to PATH and verify `node --version` first. Do not fetch a runtime as part
of tests. If not provisioned, report baseline validation NOT RUN and leave that
exit gate outstanding; a simulated version test does not replace it. The current
local Node is v26. Audit 1 typechecked upstream sources with Node-22 type definitions
successfully, but did not execute them on Node 22.

## Compatibility and rollback

Additive package/public API/new command reservation; no existing bridge port or
ACP route changed here. Preserve source/entry constants and native token policy.
Node minimum of repository unchanged; unsupported runtime must not execute this
extension. Exported API version is 1; future incompatible API changes need an
explicit version bump and dependent bridge gating. Rollback disables the copy,
loads original alone on its supported Node, and reads ordinary compatible entries;
no destructive migration. This spec changes no product credentials or models.

## Validation status

Source/metadata and relevant runtime seams inspected; independent reuse challenge
completed. No plugin code executed, no implementation/check suite/hand test run.
Audits 1 and 2 returned CHANGES. Owner-approved behavior choices, branch-restored
objective refresh and lifecycle/unsupported-prompt corrections are reflected.
The recovered text records final audit 3 as APPROVED, formerly at
`.ai/runs/2026-11-26-goal-runtime-controls/audit.3.md`; that report is unavailable
in this checkout. All three historical rounds are consumed; no new audit was run
on this restored draft. The available companion report is
`.ai/runs/2026-11-26-goal-setup-state-and-control/audit.3.md`; it confirms historical
alignment, not runtime implementation or current approval.
Root validation and all supported-runtime tests remain mandatory before
implementation is called done.
