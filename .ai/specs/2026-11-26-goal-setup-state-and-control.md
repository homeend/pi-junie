# Goal setup, state, and control in AIR
Status: implemented
Depends on: .ai/specs/2026-11-26-goal-runtime-controls.md

Type: Bridge change

## TLDR and owner decisions

Map the copied `pi-junie-goal` runtime to ACP v1 goal setup, AIR's native panel and
set/clear controls. The runtime exposes public observable controls; bridge core
uses neutral units/types; only ACP codecs know AIR envelopes and legacy field
names. CLI keeps its native plugin presentation. No generic plugin-IO framework.

Owner approved the recommendations with continue: preserve identity/accounting on
edit; a small maintained copy followed by a dependent bridge change; keep the
repository's Node minimum while gating this optional runtime to Node 24+; AIR-only
post-planning USD soft cap including managed children; clear stops future goal
continuation but not work already running; ACP v1 only. Owner subsequently approved
refreshing edits in the next already-scheduled continuation without an extra turn,
no model-callable edit_goal tool, and reserved AIR `/goal clear` for hidden records.
Explicit clear evidence remains a completion prerequisite, with the nonblocking
implementation fallback defined below. This supersedes unchanged adoption.

## Open questions

None. Seeking clear evidence is the first task, not a claim that the uncaptured
exchange happened or a blocker to the contract-derived implementation path below.
Any required change to these approved semantics
returns to the owner. The dependency must be merged and marked implemented before
this spec can be queued; do not combine both types into one implementation task.

## Shared requirements and surfaces

IDs G1–G7 match the dependency verbatim. Each spec delivers its assigned part.

| ID | Shared requirement | Surfaces; ownership |
| --- | --- | --- |
| G1 | Create and inspect goals without a terminal dependency; AIR config is translated, not forwarded as plugin settings. | All; runtime in dependency, AIR setup here |
| G2 | Editing objective preserves ID, status/reasons, usage, budget, creation time and continuation/recovery scheduling; only persisted objective/update time change, with deferred refresh of undelivered context and no new turn. | All; runtime in dependency, AIR set here |
| G3 | Clear is idempotent and remains reachable for retained hidden goals; it stops future owned continuation, not already-running work; Stop/Cancel is separate. | All; runtime in dependency, wire/command clear here |
| G4 | Observe live state and restore/dispose safely; no stale event revives cleared/replaced state. | All; runtime in dependency, publication/policy here |
| G5 | Keep runtime LLM tokens separate from USD/credits; enforce AIR's post-planning parent+child soft cap without changing native CLI budgeting. | All; native tokens in dependency, monetary policy here |
| G6 | Advertise/load only supported, enabled functionality; avoid upstream/copy collisions and preserve saved state. | All; packaging in dependency, bridge gating here |
| G7 | Native CLI rendering and native AIR rendering differ while preserving diagnostics, fallback and permission safety. | All; native rendering in dependency, AIR projection here |

| Surface | UI/provider | Saved state | Automated oracle | Hand check |
| --- | --- | --- | --- | --- |
| AIR v1 | Bridge typed setup, AIR panel, existing permission/plan-review presentation | Isolated bridge session transcript: native goal entries plus versioned policy entries | Recorded MemoryWire replay, real copied runtime + fake proxy, clocks/race/ledger tests | Setup, plan/start, edit, limits/children, clear, reopen, disabled |
| Plain Pi interactive | Copied plugin's native commands/tools/widgets; no AIR encoder/cap | Ordinary Pi session transcript; no bridge policy entries | Dependency's package harness; bridge isolation regression | Native create/edit/clear remains unchanged by bridge changes |
| Plain Pi headless | Copied plugin's native tools/argument commands/controller | Ordinary Pi session transcript | Dependency's no-UI fake-provider tests; bridge isolation regression | Configured cli-test provider; command/API edit, get/clear without AIR settings; small model cost expected |
| ACP v2 | Not implemented by this delivery | No v2 state added | Negative assertions: no advertised v2 goal support | Not claimed tested |

Bridge and native Pi transcripts remain isolated. No credential/config stores are
shared. The spec concerns interactive AIR use, not eval startup/config parity;
`docs/eval-parity-plan.md` is still a proposal and receives no headless-goal claim.

## Current behavior and reuse decision

Source of contract: `docs/acp-air-communication.md`, **Goal setup, state, and
control**, plus owner recording below. The linked companion goal-extension doc is
absent in this checkout; use available evidence. The feature map is not proof of
implementation. Current bridge negotiates v1, has no goal descriptor/control port,
and explicitly discovers/loads/allows plugin tools. Its generic QuestionForm emits
question_N strings, not the typed goal schema. `pi/plan-mode.ts` supplies existing
plan runtime/review infrastructure, but goal-specific review choices need wiring.
`junie-config/usage.ts` reports USD from parent transcript only; it is not cap
policy and does not include children.

Exact package inspection/reuse is recorded fully in the dependency: source-only
`pi-codex-goal@0.7.8`, MIT, Node >=24, Pi dev 1.5.0 versus checkout 1.5.2, verified
npm integrity. Original replacement resets identity/accounting; its input+output
token counters are not USD, throttled entries are not live notifications, and
internal controllers are not public API. Public Pi handler capture/command dispatch
would solve reachability but not edit semantics. A maintained copy was approved
after independent Claude Sonnet challenged the original direct-token mapping,
missing smaller-option proof and premature generic policy abstraction.

Smaller options: Pi core/AIR renderers alone lack the goal runtime; plugin settings
only tune token policy; unchanged adoption resets edits; bridge conversion/add-on
cannot mutate private runtime correctly; upstream API would be preferable but is
not in inspected version. Copy owns minimal runtime changes; this bridge owns
presentation and external USD policy. Different `@narumitw/pi-goal@0.55.5` coverage
is unverified for equivalent edits, not a proven fallback. Build nothing leaves the
feature missing. No second runtime/RateCard/generic adapter framework is introduced.

## Recording evidence and prerequisite

Owner-provided raw wire log `junie-acp-2026-11-26_193458-pid-35512.log`, session
`session-261126-193459-1rm9`, Junie SNAPSHOT. Raw stays outside tracked files.
SHA-256 at inspection: `49bdd355ea4aa8e2a95b8dcd65c5f2930ce31cc44d5d208cb9b6b3de3150eac9`.

| Raw lines | Observed exchange |
| --- | --- |
| 2 | Initialize result carries identical `_meta.goal` and `_meta.jetbrains.air.goal` descriptors. |
| 60–63 | `/goal` prompt, typed setup, accepted cap 5 USD, Brave on, interactive planning true. |
| 118–121 | Plan permission options start-goal/revise/stop/back-to-goal-setup; owner selects start-goal. |
| 125 | Active dual-key snapshot, budget 5, usage 0, epoch-ms timestamps. |
| 411–412, 495–496 | Set controls succeed with `{}`. |
| 484, 498 | Updated active snapshots, usage 1, budget 5, elapsed 340/347 seconds; original start timestamp retained. |
| 511 | Both metadata locations null; cause unknown. No clear request captured. |

Additional owner-provided raw wire log:
`junie-acp-2026-11-27_182120-pid-25768.log`.
SHA-256 at inspection: `8ffb72cdff43b0825dff99c57005713f01d9fbe21951b5acdb5e1c36925b9cab`.
Structural inspection found the `Configure Goal Mode` elicitation at raw line 9
and an active goal snapshot at raw line 20. No `_session/goal` set or clear requests
were found in the parsed messages. This adds setup/start evidence only; it does
not satisfy the explicit-clear prerequisite or change the contract/fallback below.
Raw content remains outside tracked files. This evidence-only addition was made
after the third audit; no fourth audit was run.

Owner screenshot showed Goal panel pencil/trash controls, later gone after
retraction. This proves Junie↔AIR behavior, not pi-junie interoperability.
**First task:** ask for a wire-enabled explicit Junie clear exchange. If unavailable,
record that limitation and proceed through P1–P6 using clear tests explicitly
labeled contract-derived from `docs/acp-air-communication.md`; existing recorded
setup/start/set/retraction fixtures are still used. Never call line 511 a clear
response or fabricate a Junie fixture. G3 is only partially evidenced until AIR
hand check 5 captures a successful **pi-junie↔AIR** clear request/acknowledgment/null
exchange for the implemented branch. That hand evidence completes the remaining
clear oracle even without a Junie baseline; label its origin. Do not mark the spec
implemented before capturing it. Error paths without recordings remain clearly
labeled contract-derived tests.

Copy evidence to ignored `acp-examples/`, normalize timestamped IN/OUT lines to
`{direction,message}` JSONL, then extract named `junie-goal-setup-state-control`
fixture(s) with `packages/bridge/scripts/extract-fixture.ts`. Its current home
replacement covers Linux only; explicitly sanitize Windows home/project paths,
credentials and unrelated prompt/plan content before tracking fixtures. Keep
schemas/options/envelopes and relevant state transitions, not raw logs/headers.

### Confirmed legacy monetary field semantics

Read-only javap inspection of owner's Junie jar, SHA-256
`bf9d574e3309202eb7c27075a606a0b32a286103ddaa8696912048cb53c45ac0`:
`bridge/JunieSessionStateSubscriptionKt.toGoalSnapshot` uses
`GoalRunSummaryKt.goalRunSpentCredits(currentCostUsd,startCostUsd)` = max(0,current-
start), then `toWholeCredits` = finite nonnegative round-to-long.
`toTokenBudget` converts finite totalCredits through that same function; unlimited
is omitted by `goal/GoalExtensionKt.goalMeta`. Finite serialized budget is positive.

Thus **AIR goal `tokensUsed`/`tokenBudget` are rounded credits, not LLM tokens**.
Existing Junie convention: 1 credit = 1 USD. Enforce unrounded USD. No token↔USD
conversion, guessed token cap or RateCard is justified. ACP's ordinary token usage
and session-level USD usage updates keep their existing meanings.

## Architecture, contracts and invariants

```text
AIR /goal + typed setup + set/clear
                 ↓
acp/goal codec + route + presentation   (AIR names, legacy credit fields)
                 ↓
core optional goal port + session observation (plain types, explicit units)
                 ↓
pi/goal adapter + ledger/policy        (no ACP imports)
                 ↓
pi-junie-goal/control API v1            (no bridge imports; no USD policy)
```

Layers remain enforced by architecture tests: core imports core only; ACP never
imports Pi; Pi never imports ACP; compat is standalone. The bridge imports the
copy's public API, not its internal runtime/controller. It does not capture private
handlers or dispatch model prompts for set/clear. Neutral snapshots are derived,
not another independent goal-state machine.

### Neutral ports/types

Add optional `BackendSession.goal` (absence means unsupported), with availability,
`snapshot()`, `subscribe(listener):unsubscribe`, `editObjective(string)` and
`clear()`. A separate neutral GoalSetupAsk port carries the typed configuration
and accepted/declined/cancelled outcome through core; add it as an optional final
prompt parameter or a named optional prompt-services object with all call sites/
test doubles updated together. Do not overload question_N or put wire JSON Schema
into core. Define neutral setup fields as approval choice, optional costLimitUsd
and optional reviewPlan; ACP encodes their documented wire names.

Neutral display snapshot: goalId, objective, runtime status/reason, epoch-ms
createdAtMs/updatedAtMs, elapsedActiveSeconds, llmTokensUsed, optional native
llmTokenBudget, goalCostUsd, optional costLimitUsd, policy state and generation.
Finite money must be finite/nonnegative; infinity is not serialized. Package API
revision plus bridge generation orders updates. The bridge owns cost fields and
cap latch; the package owns objective/lifecycle/token state.

The subscription lives for the loaded session, not a prompt. Publish initial state
on new/load after historical transcript ordering, and on runtime/controller/policy
changes. While a visible active goal is running, a 1-second host timer samples the
public live snapshot, publishes only changed elapsed seconds, and never writes
these interpolated values back to the plugin. No timer for complete/limited/hidden
state. Close/unload unsubscribes, clears timers, invalidates the generation and
awaits cleanup. Idle edits/clear notify without a running model prompt.

### Command/setup/execution state machine

1. Advertise prefix `/goal` with metadata documenting start and reserved `clear`,
   only when the copied runtime is available and the client supports elicitation
   forms. Normalize normal prompt/command metadata and strip the invocation prefix
   exactly once. **Before objective parsing or the ordinary busy check**, recognize
   `/goal clear` (trimmed exact subcommand with no extra arguments), call the same
   neutral clear operation as `_session/goal`, and finish this command prompt with
   the normal successful prompt result and visible confirmation: no setup form,
   model call or new goal. If present, cancel pending setup for that generation.
   Repetition succeeds even for absent state; hidden paused/waiting/blocked records
   can be cleared. Extra arguments to reserved clear are a visible invalid-command
   error, never a new objective. The command word clear is reserved; reword an
   intended objective beginning with that word. No native command is forwarded
   blindly through the plugin's different configuration/UI path.
   Other arguments start setup; reject blank/over-8,000-char objectives before any
   model call. Do not require double `/goal`; the earlier duplicate is not a contract.
   AIR editing is through the pencil/control API; native `/goal edit` belongs to
   the plugin CLI, not an advertised AIR subcommand in this delivery.
2. Reject a second start while a record exists, with actionable text:
   `A goal is already saved. Edit it in the panel, or run /goal clear before starting
   another.` For hidden state, explicitly say `Run /goal clear, then /goal <objective>`
   rather than pointing to a nonexistent pencil/trash control. Starting setup is
   not replacing/editing an active goal. Concurrent starts serialize; ordinary
   prompts during setup get busy, not silently treated as objectives/settings.
   Reserved clear remains usable during setup or execution through the control path.
3. Send `elicitation/create` with form mode/message `Configure Goal Mode`, the
   recorded title/description and schema: braveMode string enum auto/on required;
   maxSessionCostUsd optional finite number >=1.0; interactivePlan boolean required
   **only when its property is offered**. Offer planning only when the existing
   plan plugin and plan-review path are available. Match fixture text/schema.
4. Accept only correctly typed requested fields. Decline/cancel, malformed content,
   disconnect or abort produces no goal and no permission/budget mutation. A finite
   cap on an unknown-cost parent model fails before execution with an actionable
   retry-without-cap/choose-priced-model message, not a silently ignored setting.
5. `braveMode:auto` retains the session's current approval policy; `on` applies an
   explicit temporary Brave override for this goal's execution (including managed
   children). Planning remains read-only. Never persist this override as the base
   approval mode or restore an old mode over a newer owner change. Clear, complete,
   pause/limit, cancel, error or unload removes the override; native stored mode
   remains authoritative. Goal tools managing in-memory state may run without a
   filesystem approval, but model execution under them cannot bypass gates.
6. If interactivePlan is false/absent, activate the runtime and execute the objective
   in the same logical prompt. If true, use existing read-only plan mode, publish
   its plan, and request recorded options start-goal/revise/stop/back-to-goal-setup.
   Revise stays planning, back returns to setup retaining objective, stop/rejection
   ends without goal activation. No goal model execution before explicit start-goal.
7. Activation after planning creates the native goal without automatically queuing
   another initial prompt, initializes monetary cursors/baseline and starts exactly
   one execution prompt. Reuse existing plan handoff once: never both controller
   create and native `/goal` scheduling. Keep the parent run/child relay and live
   sinks attached across owned continuation turns; a returned initial Pi prompt is
   not permission to drop events for a queued continuation. Quiescent paused/waiting/
   complete state ends the logical run; idle continuation uses session-lifetime
   policy/observation, not a disposed TurnSink.

Eligibility intentionally differs from Junie branding: use the configured Pi
model if its provider works; do not copy Junie Lite/model-tier restrictions into
Pi. A finite cap additionally requires reliable pricing/accounting for each
managed model. Do not enter goal mode with Eco enabled in this delivery; show an
actionable disable-Eco message, and block enabling Eco during an active goal. This
avoids pretending Junie's existing eligibility is automatically implemented.

### USD soft-cap policy and ledger

Scope: bridge-managed model calls during goal execution, including parent,
descendants and internal summaries/compaction calls with recorded usage. Excludes
planning before start-goal and arbitrary external charges incurred by shell/MCP
tools. This is not a billing-provider hard limit. UI/explanatory text must call it
a soft cap and disclose in-flight overshoot.

- At activation, persist the parent branch checkpoint and per-source cursors;
  goal spend starts at zero. Sum **new** priced observations after that baseline,
  not rounded panel counters or native plugin tokens. Planning costs still count
  in the normal session total but not goal budget. Objective edit preserves this
  ledger, cap, baseline and start time. Clear ends that generation; a new explicit
  goal gets a new baseline. Completion retains final cost for display.
- Introduce bridge-owned GoalCostLedger, reusing the entry categories in
  `junie-config/usage.ts` without modifying that copied-reporting contract: assistant
  usage, standalone usage and compaction/branch summary usage. Deduplicate by stable
  session+entry/request identity, including replay and assistant pending-vs-stored
  representations. Use all billing channels (input/output/cache), not the plugin's
  smaller token counter. Never count the same completed response twice because
  both live notification and entry scan report it.
- Extend SubagentRelay with explicit cost-source registration/checkpoints before
  any child request, usage updates and final drain before unsubscribe. Use Pi
  session identity, not ephemeral AIR child IDs, and recurse for descendants.
  Root policy persists attributed cumulative child costs/cursors so reopened
  sessions cannot drop spending. Child sessions predating the goal contribute only
  new requests attributable to this generation. Unadopted/external children cannot
  be launched under a finite cap; fail that tool visibly instead of assuming zero.
- Refresh authoritative entry deltas on usage completion, after helper/compaction
  work and before each managed provider request/tool dispatch. Integrate with
  bridge-owned provider/session hooks so internal helper calls are either observed
  and guarded or rejected before starting under a finite cap. Test this against
  fake-proxy request counts, not merely a calculated total. Do not edit the
  junie-cost or jetbrains-ai copies in this bridge-type change; if a hook cannot
  cover them, fail closed for that execution path and document it, rather than
  accepting an unenforced cap or widening the type silently.
- Known free models count explicit zero. Missing/invalid price or missing usage
  is unknown, not zero. Block selecting/spawning a model with unknown pricing
  under a finite cap; if accounting becomes unknown after a request, pause/abort
  and report why. Do not extrapolate USD from AIR's rounded credit fields.
- At observed spend >= cap: atomically persist a limited latch, make the runtime's
  continuationAllowed predicate false, pause it, abort current managed parent/
  descendants via supported public abort APIs, preserve final observed charges and
  publish limited. No new managed request/tool starts after the latch. A request
  already in flight may finish/be billed; final drain can increase displayed cost.
  This is the owner-approved cap cancellation policy, distinct from clear.
- Model tools cannot bypass the latch by create_goal, resume, replacement or token
  policy changes. While a bridge goal exists, block create_goal replacement and
  explain that objective edits require the user's AIR pencil/control action. No
  edit_goal tool is registered/allowlisted: this feature does not let the model
  rewrite its own objective. Before any new execution, recheck policy
  regardless of how a native command/tool/runtime callback requested it. Limited
  state cannot resume by edit; owner clears then explicitly starts a new goal.
- Native token budgets remain unlimited for AIR-created goals unless a separate
  deliberate runtime token setting exists. Never translate USD to tokens. If native
  token/provider usage limits occur, project limited with a diagnostic but do not
  confuse that cause with the USD ledger.

Persist only a version-1 custom `pi-junie-goal-policy` entry in the isolated bridge
transcript: goalId/generation, runtime API version, approved cap, accrued USD,
source identities/cursors, policy state/cause and last update. It contains no key,
header or persisted Brave grant. Store source IDs, not user/home paths. Reconstruct
from the selected branch. A malformed/unknown policy version pauses/disables goal
execution and explains recovery; no assumed zero spending. Ledger follows a goal
branch's selected checkpoints, never sums both sides of a fork.

On load/fork, subscribe and install continuationAllowed=false **before startup
recovery**. Reconcile native state/ledger; restore limited as limited, complete as
complete; other unfinished goals become paused with text explanation and null
panel. Never resume paid work or Brave on load/fork. The explanation gives the
reachable recovery sequence `/goal clear` then `/goal <objective>`, even without
a panel. Clearing preserves ordinary transcript/cost history but ends that goal's
execution policy; new setup creates a new generation/baseline. No new wire resume
action. Native plain-Pi restoration remains the dependency's documented behavior.

## ACP descriptor, snapshots and controls

Initialize descriptor, only when supported runtime/package/API and implementation
are available (no invented capability-array string):

```json
{"_meta":{"goal":{"version":1,"controlMethod":"_session/goal","actions":["set","clear"]},"jetbrains":{"air":{"goal":{"version":1,"controlMethod":"_session/goal","actions":["set","clear"]}}}}}
```

This is result metadata, not a snapshot. Recording establishes initialize as its
carrier; do not add unobserved descriptor fields to every lifecycle response.
Preflight the trusted copy import/API version before initialize advertisement;
per-session command availability additionally requires successful controller
readiness. If a later session fails runtime load, provide ordinary chat plus a
visible unavailable diagnostic and no goal command/state. The route remains
implemented; requests to that loaded session fail invalid-params/unavailable
instead of executing any fallback. Restart re-evaluates disabled/plugin switches.

Snapshot example (both goal objects must be identical):

```json
{"method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"session_info_update","_meta":{"goal":{"objective":"Example goal","status":"active","createdAt":1795719000000,"updatedAt":1795719000000,"timeUsedSeconds":1,"tokensUsed":0,"tokenBudget":5,"controlMethod":"_session/goal"},"jetbrains":{"air":{"goal":{"objective":"Example goal","status":"active","createdAt":1795719000000,"updatedAt":1795719000000,"timeUsedSeconds":1,"tokensUsed":0,"tokenBudget":5,"controlMethod":"_session/goal"}}}}}}}
```

Encoder converts native epoch seconds to epoch-ms, uses live active seconds, rounds
finite nonnegative goalCostUsd/cap to whole credits using Junie's rule and omits
tokenBudget when unlimited. Use a single shared encoded object to prevent aliases
from diverging. Do not add a version/actions descriptor inside state snapshots.
Snapshot updatedAt includes authoritative monetary changes without rewinding time.

Retraction:

```json
{"method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"session_info_update","_meta":{"goal":null,"jetbrains":{"air":{"goal":null}}}}}}
```

Projection: runtime active → active; successful complete → complete; USD/provider/
native budget limit → limited; paused/waiting/blocked → null plus visible explanatory
text and unsuppressed relevant tool result; cancel/unrecoverable failure → null.
Do not invent paused/failed states or silently call waiting active. A limited latch
wins over resulting abort events, so the panel does not disappear as a generic
cancellation. Clear always retracts, without aborting current work. Late completion
of work that survived clear updates normal usage, never recreates goal state.

Requests and responses:

```json
{"id":1,"method":"_session/goal","params":{"sessionId":"s","action":"set","objective":"Edited goal"}}
{"id":1,"result":{}}
{"id":2,"method":"_session/goal","params":{"sessionId":"s","action":"clear"}}
{"id":2,"result":{}}
```

- Validate loaded session first: unknown/unloaded → -32002, data type
  session_not_loaded. Invalid action, objective type/blank/too long or set with no
  editable displayed goal → -32602. An active/limited displayed goal can be edited;
  complete/hidden/absent cannot. Edit never resumes a limit or starts a model turn.
  The copied runtime refreshes the latest objective in the next already-scheduled
  owned continuation, including an undelivered initial/resume prompt, without
  interrupting current work. Provider-input tests verify that it reaches the model.
- Clear without a goal on a supported loaded session is idempotent `{}`; even a
  hidden paused record can be cleared. API failure never returns false success.
  Globally disabled/unsupported integration exposes no descriptor/command and the
  uninstalled extension route returns method-not-found, not model fallback.
- Controls run outside the ordinary prompt queue; serialize their state mutations
  with the runtime event generation/revision. A set ordered before clear may emit
  then retract; after clear it fails inactive. Late older revision notifications
  cannot revive old state. Close invalidates pending publication; unknown-session
  behavior applies after unload. Acknowledgment ordering may precede snapshot,
  as recording shows; tests await observed state, not immediate adjacent frames.

## Presentation, capability gating and compatibility

Load copy through its public factory by explicit package path, dynamically only
on Node >=24. Switches `PI_AIR_GOAL=0` or `PI_AIR_PLUGINS=0` leave it out; `/plugins`
configuration must respect the named goal package disabled state. Exclude original
pi-codex-goal from discovery/loading/allowlists when copy selected. Never load both.
No external install is required for the bundled copy. Unsupported API/version,
missing files/import error or readiness failure fail closed with no goal command.
Compat owns the internal availability predicate/descriptor support, not a new AIR
capability string or a dependency on Pi implementation modules.

List only existing get_goal/create_goal/update_goal in appropriate active tool lists;
never add edit_goal. Read/status mutation tools need no separate filesystem approval,
but
native clipboard/copy is not exposed as an AIR control. All spawned work retains
existing parent/child tool permissions and configured approvals.

Hide only successful redundant goal tool/command rows where an active functioning
panel replaces the information. Errors, waiting/blocked/paused explanations,
children, non-panel clients and unavailable/failed runtime paths remain visible.
Define the same pure projection predicate for live TranscriptStream and replayed
history. Do not suppress a child's tool because the parent happens to have a panel.
Other native tool text and CLI rendering are unchanged.

No existing config-option IDs/values, Plan/Default behavior, RPC payloads or saved
upstream entry formats are removed. Optional goal ports leave old backends/test
doubles valid. Bridge policy schema is additive and isolated; unknown versions
pause rather than execute. Root Node >=22.19 remains, with module import guarded
so Node 22 does not evaluate Node-24-only code. Node-22 workspace validation reports
supported-runtime tests skipped explicitly; complete goal tests run on Node 24+.
Turning feature off retracts its state on a loaded session and forbids new runtime
work; current work follows existing stop/close rules, never silently gains a goal.

Rollback disables goal loading/advertisement, not user sessions. Preserve runtime
entries for native reading; do not migrate bridge USD policy into original token
fields. No auth.json/models.json/header/API-key values are stored in policy state,
fixtures, logs or errors. Tests use fake keys and search extracted fixture/log/session
outputs for those fake values where relevant to setup/control handling.

## Test-first implementation breakdown

| Phase | Dependencies | Tasks and exit gate |
| --- | --- | --- |
| P0 Evidence/prerequisites | Runtime spec merged/implemented | Attempt missing Junie clear recording, sanitize existing evidence and extract named fixture. If clear is unavailable, log the gap and proceed with contract-derived clear tests; final pi-junie AIR hand evidence remains mandatory. No fabricated fixture or assumed interoperability. |
| P1 First wire failures | P0 attempt/sanitized available evidence | `packages/bridge/test/goal.test.ts` MemoryWire/fake-backend fixture assertions for initialize descriptor, typed setup, plan/start, set/snapshot, retraction; first assertion fails because descriptor absent. Add labeled contract-derived clear/idempotent/invalid-param tests when no recording exists. |
| P2 Availability/core contracts | P1 | Test then implement runtime/API/Node/switch/disabled/load-failure checks, copy-vs-original exclusion, optional neutral ports, typed setup result and session subscription. `goal-runtime.test.ts` loads actual copied factory against fake proxy; stand-in contract checks alone are insufficient here. |
| P3 Setup/control/state | P2 | Implement eligibility/schema/outcomes, scoped Brave, plan choices, exactly-once activation, notifications/timer, idle/busy set/clear, reserved /goal clear before parsing/busy checks, generations and close/load/fork. Test hidden waiting/blocked/paused → clear → fresh setup, no paid auto-resume, no edit_goal, latest objective delivered without an extra request. |
| P4 Ledger/cap/children | P3 | `goal-cost.test.ts` tests fractional rounding separately from unrounded cap, all usage categories, unknown/free pricing, planning exclusion, parent+child/grandchild, helpers/compaction, dedup/replay/fork, concurrent final usage, overshoot, abort and blocked bypass attempts. Fake proxy verifies no new request after latch and no untracked helper path starts under finite cap. |
| P5 Projection/history/docs | P4 | Live/history conditional suppression, plugin-only statuses/errors/children/fallback regression tests; update README plugin/switch/runtime notes, bridge spec, feature-map row and architecture list. Runtime-only previous status becomes AIR mapping implemented only after checks/hand evidence. |
| P6 Validation/reviews/hand | P5 | `npm run check`, `npm test` pass on supported Node 24+. Node 22 baseline smoke remains passing with explicit goal-runtime skips. Two implementation reviews, then AIR and separate native interactive/headless checks below. Owner alone authorizes merge; mark implemented only after merge. |

Every phase begins with the named failing assertions and ends with their passing
oracle; never put the first tests after implementation. No network/model keys in
automated tests. Required actual-copy fake-proxy integration is additional to
unit/stub checks; opt-in live-package tests are not a replacement.

| Requirement | Tasks | Acceptance scenario / oracle |
| --- | --- | --- |
| G1 | P1–P3 | Accept form starts exactly one execution; decline/cancel/bad types start zero requests; schema matches fixture and prefix is stripped once. |
| G2 | P2/P3 | Busy/idle edits preserve ID/start/cap/cost/tokens/status; `{}` then observed snapshot; next scheduled provider input has latest objective, no extra call and no model edit tool. |
| G3 | P1/P3/P6 | Contract-derived clear tests until recording available; repeated wire clear `{}` and /goal clear success, including hidden state; future continuation gone, current tool not aborted, late completion cannot revive. Oracle completes only when AIR hand check 5 captures implemented clear exchange. |
| G4 | P2/P3/P4 | Idle observer, changed-time tick, stale revision rejection and cleanup; load/fork paused with /goal clear recovery before fresh setup, including hidden waiting/blocked records. |
| G5 | P3/P4 | Fractional USD never becomes plugin token budget; child/helper costs count once; baseline excludes planning; limit survives edit/reload and prevents new requests. |
| G6 | P2/P5/P6 | No descriptor/command on unsupported runtime/off/missing implementation; one runtime loaded; Node 22 baseline remains functional. |
| G7 | P3/P5/P6 | Scoped permissions removed on terminal paths; only replacement-backed successful rows hidden live/history; diagnostics/children/native CLI remain visible. |

## Hand checks and exit gates

AIR v1, after both reviews approve:
1. Confirm initialize/session show the goal command only with supported Node and
   enabled copied runtime; turn off each switch and repeat ordinary chat.
2. `/goal <small safe objective>`: inspect form, try decline/cancel, then accept.
   With planning enabled verify revise/back/stop never implement; start-goal does.
3. See panel active usage/time; pencil edits preserve start/accounting; a busy edit
   doesn't queue another goal. Observe native rows are not duplicated.
4. With known prices/fake small cap, exercise parent and child spending, limited
   state, no continuation/resume bypass and fractional display rounding. Explain
   soft-cap overshoot; do not incur real spending merely for automated coverage.
5. Capture trash clear while panel exists, see `{}` and null state, verify repeated
   clear via test client, and distinguish Stop from clear during an active tool.
6. Reopen/fork: no paid/Brave auto-resume, paused explanation and preserved ledger.
   With the panel absent, run `/goal clear` then `/goal <objective>`; verify a new
   setup and generation, no busy/hidden-record dead end and no unintended model
   request from clear. Repeat recovery for waiting/blocked; repeat clear when absent.
   Check error explanations, history and unsupported-client fallback.

Plain Pi interactive/headless: use the dependency's exact cli-test commands on
Node 24+, disable the original and let cli-test load the local copy once (do not
add -e again). Create/edit/get/clear; confirm native rendering/no-UI paths and no AIR
setup/USD policy entries. Headless edits use command/API, not a model edit tool.
Hand checks use the configured provider and can incur a small model cost;
automated package/bridge fake-provider harnesses stay separate and offline.
These are distinct surface checks, not coverage inferred from AIR.

Completion requires runtime dependency merged, evidence/fixtures, automated gates,
two reviews, owner hand checks and owner merge. Missing Junie clear evidence does
not block implementation, but hand check 5 must record the implemented pi-junie
clear exchange before this spec is marked implemented; do not silently waive or
fake it. Node-22 baseline uses a maintainer-provided `$NODE22_DIR` with Node >=22.19
<23 prepended to PATH (verify version); do not download runtimes during tests.
If unavailable, report NOT RUN and leave that validation gate outstanding.
Record editing in limited state as an intentional Junie-parity divergence in the
feature-map row; it does not resume a limit. This spec cannot be queued until the
runtime spec is marked implemented.

### P6 attended evidence status (build `17cb95e`)

The owner reported the repaired goal finished; the coordinator verified complete
snapshots. That completed session had no goal action panel. The owner then opened
a new session, created another goal and reported clearing it. The implemented
pi-junie↔AIR clear request, matching `{}` acknowledgment and both null metadata
aliases are preserved in `packages/bridge/test/fixtures/pi-junie-goal-clear.json`;
`goal-evidence.md` beside it records the frozen-prefix SHA-256 and exact raw lines.
This satisfies the explicit-clear evidence prerequisite only, without supplying
a Junie clear baseline or changing the old unknown-cause retraction. Negative,
idempotency, hidden/absent clear and error/race cases remain contract-derived.
Only owner-reported completion (coordinator snapshot verification) and explicit
clear success are proven by these attended observations. Repeated clear,
Stop-vs-clear during an active tool, remaining AIR scenarios and separate native
interactive/headless hand checks are not claimed passed. The spec remains
approved, not implemented; remaining gates and owner merge are still required.

### P6 subsequent owner validation and merge authorization

After the completion/clear evidence above, the owner reported an objective edit.
Coordinator inspection confirmed the set request, updated active snapshot and
matching `{}` (raw lines 3052/3053/3055), preserving goal identity, creation time,
status, policy generation and $5 cap. Precise spending increased from $0.0091766
to $0.01715405 rather than resetting; AIR's rounded-credit panel still displayed
zero. This is attended edit evidence, not proof of every edit/race scenario.

Persisted reopen/no-auto-resume remains **externally blocked**, not passed or
failed: the owner identifies AIR's duplicate-session UI as a known external bug
outside this task and instructs us not to fix it. Creating a different session
was not a persisted reopen. Cap exhaustion, optional planning/cancel paths,
managed-child live behavior, remaining recovery/idempotency and separate native
interactive/headless hand checks of this AIR branch remain **unconfirmed**.

The owner subsequently requested `lets merge it`, accepting these disclosed gaps
as-is. This is acceptance to proceed, not evidence that missing checks passed.
Current main `731ad7c` was integrated into the feature branch without conflicts or
production changes from reviewed `17cb95e`. Final supported-runtime/actual-Node22
automated gates and two fresh independent reviews remain required before the
coordinator's authorized main merge; no automated failure or new major is waived.
The spec remains approved here: post-merge `scripts/feature done` owns the
implemented status. No additional live test is claimed by this preparation.

## Deferred work and research limits

ACP v2; alternate goal backends; generic rendering/policy bus; CLI USD budgeting;
conversion between tokens/prices/credits; migration of native Pi credentials or
sessions; unrelated plan-file workflows. Research covered exact npm source/metadata,
Pi SDK control seams and owner Junie wire/jar evidence, not a market-wide feature
comparison. Audit 2 confirmed all nine audit-1 findings resolved and requested
hidden-goal clear recovery plus an explicit recording fallback. Owner approved
reserved /goal clear; this revision implements both and aligns the dependency's
approved user-only edit/next-continuation refresh. Audit 3 is the final allowed
bridge-spec audit; if it still requests changes, revise once and report any open
findings and that the final revision was not audited.
