> Maintained copy of **pi-codex-goal@0.7.8**, copied from its npm archive on
> **2026-11-27**. Upstream license: **MIT**, copyright Mitch Fultz; the complete
> upstream license and notices are retained in `LICENSE`.
>
> Archive integrity:
> `sha512-2jzx4QiUDrBd30HvT0VccAPFnOzpFc9O9RIIyKC49oWuvUzuiW+dw/ENW9roF6YMC/4hQ6pTxqU9RaGAz6YVsQ==`.
>
> **Changes in this copy**
> - Renamed the private workspace package to `pi-junie-goal`; added separate default
>   entry/control exports, shared-base tsconfig, tsc/Vitest scripts and workspace
>   lockfile integration. Removed upstream-only scripts/dev tooling/package-manager
>   pins; the archive omits its tests and `scripts/check.ts`.
> - Added the per-instance `createGoalExtension` factory and version-1 public
>   create/edit/pause/clear controller, cloned snapshots, listeners and context checks.
> - Added a dedicated objective-only transition and `/goal edit <objective>`;
>   existing queued start/resume/continuation deliveries refresh from authoritative
>   state without changing their identity, order or creating an extra turn. There
>   is no `edit_goal` model tool; native create/replacement guidance is unchanged.
> - API create requires clearing every retained record (including complete);
>   API clear is idempotent. Native create/replacement and clear warnings remain.
> - Goal timestamp writers do not rewind on clock rollback; runtime mutation
>   revisions prevent a pre-edit status tool from overwriting an intervening edit.
> - Added reconstruction/readiness/disposal hooks for host controls, plus shared
>   fail-closed mutation/dispatch handling for API, native commands/tools and owned
>   continuation/recovery timers; one diagnostic latches failure until reload.
> - Observe in-memory accounting and owned delivery/recovery changes with cloned,
>   ordered revisions; isolate throwing/reentrant listeners without subscriber timers.
> - Consult the optional host continuation policy at scheduling, delivery, startup,
>   recovery, waiting-reactivation and native resume boundaries; deny/throw retires
>   future ownership and pauses active/waiting goals without aborting current work.
>   Native budget wrap-up steering of the current run is not gated as new work.
> - Delivered full-objective command_start/command_resume messages also save
>   `details.objectiveRefresh:true` (upstream marks only refreshed continuations).
>   Ordinary version-1 goal entry shapes are unchanged; upstream ignores that
>   marker on start/resume messages.
> - Restore deferred objective refresh from selected-branch sets and delivered full
>   objective payloads, together with compaction; clear/replacement retires old causes.
> - Dispose controls/listeners in shutdown's finally path, reject stale contexts,
>   and cancel still-queued owned deliveries after disposal using native cleanup.
>   Cancellation never aborts unrelated input batched with an owned message.
> - Readiness callbacks run before autonomous dispatch; host-created goals during
>   initialization do not acquire an automatic initial turn.
> - Guard both entry and factory before importing runtime modules on Node <24;
>   register only a once-per-instance diagnostic there, never tools or commands.
> - Added reconstructed Vitest control/edit/lifecycle/package contracts and a fake
>   Pi/context/provider/clock harness, unsupported-runtime skips and bootstrap tests.
>   Delivery hook fields use workspace-compatible erasable TypeScript syntax.
> - Updated this README, workspace layout/architecture docs and the feature map;
>   documents the separate bridge-owned AIR adapter without adding AIR/USD logic here.
>
> The pristine reference baseline is the first goal-package commit, titled
> `chore(goal): preserve pi-codex-goal 0.7.8 reference baseline`. Native discovery
> `pi.extensions:["./extensions"]` and `pi.prompts:["./prompts"]` is retained:
> `extensions/index.ts` is the sole discovery entry and `/create-goal` remains a
> prompt template. The control export is not another extension discovery entry.

---

# pi-junie-goal

Persistent goals and native automatic continuation for [Pi](https://github.com/earendil-works/pi),
with a UI-independent, per-session control API. This is a maintained local copy of
[pi-codex-goal](https://github.com/fitchmultz/pi-codex-goal), not an upstream release.
It works in interactive and headless Pi on **Node >=24**. This package alone has
no AIR setup/panel or USD policy. The bridge now explicitly hosts this public API
for AIR v1 setup, scoped permissions, state/control and USD soft caps; see
[the companion bridge spec](../../.ai/specs/2026-11-26-goal-setup-state-and-control.md).
That mapping has offline coverage, but AIR/native hand checks remain separate gates.
Native Pi rendering/token budgeting and ordinary transcripts are unchanged.

## Load in plain Pi

**Remove or disable the original `pi-codex-goal` before launch**, including any local
or git copy and any auto-discovered extension. For an npm installation, use
`pi remove npm:pi-codex-goal`; inspect `pi list` and `pi config` for other sources.
Never run the original and this copy together. They deliberately share `/goal`,
`create_goal`/`get_goal`/`update_goal`, and the `pi-codex-goal` saved-entry identifier.
Pi 1.5.2 reports tool collisions but keeps both runtimes and their event handlers
loaded: they can schedule duplicate work against the same state. There is no safe
load-order winner or preflight collision guard in this package.

From the repository root, with dependencies installed and Node 24+:

```sh
npm ci
pi -e ./packages/goal
# Or use the workspace's Pi binary:
./node_modules/.bin/pi -e ./packages/goal
```

The local package path loads both its extension and prompts. Load it **once**; do
not also pass `-e ./packages/goal/src/index.ts` or `-e ./packages/goal/extensions`.
To persist a local installation, use `pi install ./packages/goal`, then start Pi
without an additional `-e` for the same package. This private workspace package is
not published as `npm:pi-junie-goal`.

The repository's isolated hand-test launcher already includes every local Pi
package, including this one:

```sh
scripts/dev.sh cli-test <worktree>
```

Do **not** add another `-e` there. It uses the worktree's Pi folder and configured
test provider; see the runtime spec for controlled live-model checks.

### Node 22 workspace support is not runtime support

The repository still supports Node >=22.19 for typechecking and non-runtime tests.
On Node <24, the default entry and public factory do not import the runtime or
register commands/tools, and `onReady` is not called. At session start they issue
one warning per instance (terminal UI when available, otherwise **stderr**, never
stdout). Pi's static prompt discovery still lists `/create-goal`: **do not use it
until Node 24+**, because `create_goal` is unavailable. An engine declaration or a
simulated-version test is not a successful runtime run on Node 22.

## Native commands and tools

Start with an exact objective or ask the retained prompt template to turn a task
into an evidence-based completion contract:

```text
/goal Add CSV export; test it and document its use.
/create-goal Add CSV export to the reports page. Test the export. Document its use.
```

`/create-goal` asks the model to create/replace a goal, preserving all requirements
in the supplied task. Goal work makes additional model calls; keep test tasks small.

| Command | Action |
| --- | --- |
| `/goal` | Show objective, status, token budget, usage and active time. |
| `/goal <objective>` | Set an exact objective; confirm replacement of an unfinished goal in the UI. |
| `/goal edit <objective>` | Edit only the trimmed objective/update time, preserving identity, status, accounting and scheduling. |
| `/goal pause` | Pause an active or waiting goal; cancel future owned continuation/recovery. |
| `/goal resume` | Continue a paused, blocked or waiting goal. |
| `/goal resume cancel` | Cancel a scheduled provider-limit retry. |
| `/goal copy` | Copy the objective with the native platform clipboard helper. |
| `/goal clear` | Remove the goal and stop future owned continuation; a second invocation warns and writes nothing. |

`/goal edit` without text returns guidance. An objective starting with the literal
reserved subcommand `edit` must instead be passed to `create_goal`'s objective field.
Editing never starts a turn or recalls already-delivered model context. The next
already-scheduled owned start/resume/continuation carries the latest full objective;
multiple edits coalesce. Paused/complete/idle goals stay unscheduled. Reload, fork,
resume and tree reconstruction retain pending refresh from selected-branch history.

The model tools remain **`create_goal`, `get_goal`, `update_goal`**; there is no
`edit_goal` tool. Edit is user-controlled through the command or host API.
`create_goal` with `replace_existing:true` still replaces without UI and resets
identity/accounting. `/goal <objective>` still refuses replacement of an unfinished
record without UI. API create is stricter: clear any retained record first.

Clear does not abort a running provider request/tool; Stop/Cancel is separate.
Pressing Esc in the interactive UI stops the current assistant turn and pauses an
active goal. Goal-generated follow-ups are hidden custom messages, not queued user
input; Alt+Up only restores genuine queued user text.

A blocked goal needs input/external work: inspect `/goal`, resolve the dependency,
then `/goal resume`. A `waiting` goal names background work that will deliver its
own result. It does not poll; new user input, steering or another extension's result
can reactivate it. `/goal pause` keeps it paused even when a result arrives.
Completed goals stay complete; an edit does not resume them.

## Headless use

Use commands with arguments, the three existing tools, or the controller below;
new control paths do not require a terminal dialog. For example, with a configured
provider/model and a small controlled task:

```sh
scripts/dev.sh cli-test <worktree> -- --mode json -p "Create a small goal with create_goal, inspect it with get_goal, then pause it."
# Retain the session ID from that run, then edit the same saved goal:
scripts/dev.sh cli-test <worktree> -- --mode json --session <id> -p "/goal edit Verify the small controlled task."
scripts/dev.sh cli-test <worktree> -- --mode json --session <id> -p "/goal clear"
```

Real-model hand checks have a small cost. Print mode can exit before a goal turn
finishes and leave the goal paused. The offline fake-provider contracts are not a
live headless hand run.

## Host control API (version 1)

Import `createGoalExtension`, `GOAL_CONTROL_API_VERSION`, `GoalController`,
`GoalControlResult`, `GoalControlSnapshot`, `ThreadGoal` and `DeepReadonly<T>` from
`pi-junie-goal/control` (types use `import type`). The factory returns Pi's
`ExtensionFactory`. A host passes it to Pi instead of loading the default entry;
never load both in one session. For an embedding extension, for example:

```ts
import { createGoalExtension } from "pi-junie-goal/control";

let unsubscribe: (() => void) | undefined;
export default createGoalExtension({
  onReady(controller) {
    // Reconstruction is complete; automatic continuation has not dispatched yet.
    unsubscribe = controller.subscribe((snapshot) => {
      // Publish an immutable live snapshot to the host's own UI/state adapter.
    });
    const initial = controller.snapshot(); // subscribe does not invoke immediately
    // controller.create("A user-supplied objective", null); // persists; no initial turn
  },
  onDispose() { unsubscribe?.(); unsubscribe = undefined; },
  continuationAllowed: () => true, // omit for native behavior; false/throw fails closed
});
```

| Method | Contract |
| --- | --- |
| `snapshot()` | Cloned read-only state; no write, revision bump or new timer. |
| `subscribe(listener)` | Future authoritative changes only; returns idempotent unsubscribe. Listener exceptions are isolated. |
| `create(objective, tokenBudget?)` | Mutates/persists only, never queues an initial turn; any retained record returns `goal_exists`. Omitted/null budget means unlimited native tokens. |
| `editObjective(objective)` | Same objective-only transition as `/goal edit`; blank or >8,000 characters is rejected. |
| `pause()` | Only active/waiting states; cancels future owned continuation/recovery, not current work. |
| `clear()` | Clears/persists/emits once; absent goal is successful without writes/events/revision bump. |

Mutations return `{ok:true, snapshot}` or `{ok:false, code, message}`. Error codes:
`not_ready`, `disposed`, `invalid_objective`, `invalid_budget`, `goal_exists`,
`no_goal`, `invalid_transition`, `operation_failed`. Validation failures do not
write or emit. Unexpected runtime/persistence failure fails closed on further
owned continuation instead of reporting success. This boundary is shared by the
API and native command/tool mutations and owned dispatches, including timer-driven
recovery. Native failures propagate as command/tool errors; timer failures retire
future ownership without an uncaught timer error. The runtime exposes one generic
failure diagnostic, rejects later controller mutations with `operation_failed`
until reload, and never aborts unrelated or already-running work. A partially
applied in-memory mutation is not rolled back or reported as durably saved.

A snapshot contains session-local `revision` (initially zero), `lifecycle`
(`ready` or `disposed`), deep-read-only native `goal` (or null),
`liveActiveSeconds`, and `continuation:{queued,running,autoResumeScheduled}`.
`goal.usage` is stored native accounting; `liveActiveSeconds` also interpolates
uncommitted elapsed active time and must not be persisted as stored usage. Reads
do not increase revision. `running` describes owned work and can remain true
after clear until already-running work finishes.

Each loaded extension instance owns its controller/listeners. Tree navigation
reconstructs the selected branch on the same controller; mutations during rebuild
return `not_ready`. Switching/reloading/forking replaces the instance: unsubscribe
from the old controller and bind the new `onReady` controller. Irrecoverably stale
contexts fail `disposed`. Shutdown flushes accounting, disposes in finally and
calls `onDispose` once; later mutations fail and subscriptions are inert.

`continuationAllowed` is checked before scheduling/delivery, startup recovery,
provider-limit auto-resume, waiting reactivation and native command/tool resume.
False/throw prevents future owned provider work and pauses active/waiting state
where valid. It does not abort current work or alter a completed goal. The native
token-budget wrap-up message still steers the current run when its budget is
crossed, even under host denial; it is not permission to schedule a new owned
continuation. The guard knows nothing about AIR, USD or permissions.

## Native token policy, sessions and recovery

New goals have no token limit. Explicit budgets count **assistant input + output
tokens**, not USD/credits; default minimum is 500,000. Native
`PI_CODEX_GOAL_TOKEN_BUDGET_POLICY` retains its meaning: a positive safe integer
sets that minimum; `disabled` rejects explicit budgets while omitted/null remains
unlimited. Invalid policy values are rejected. Budget exhaustion stops automatic
continuation with native wrap-up behavior. Provider cache accounting/host
maintenance and monetary limits are separate concerns.

State stays in the ordinary Pi session transcript with the existing
`pi-codex-goal` identifier and version-1 set/usage/clear/overflow entries. No new
entry kind, settings store, credentials or automatic cross-session import is
added. Original sessions are readable here; this copy's objective edits are normal
full-set entries readable by original 0.7.8. Unknown future versions are not
silently migrated; corrupt records use native validation. Timestamps remain
nondecreasing epoch seconds, not revision counters.

The goal survives resume, reload, fork, tree navigation and compaction. With UI,
the footer reports goal status/usage and the native editor line condenses an
unfinished objective; `/goal` shows the full text. Complete/clear hides that line.
Pi owns compaction. Native bounded retries handle transient provider failures;
recognized provider usage limits may schedule a retry. Exhausted context-overflow
recovery pauses with an explanation rather than forcing another attempt: reduce
context/switch models, send genuine user input, then `/goal resume`.

## Checks and maintenance

```sh
npm run check
npm test
# Or this package only:
npm run check --workspace pi-junie-goal
npm test --workspace pi-junie-goal
```

Tests run offline with no model, keys or network. They reconstruct contracts from
the actual copied extension plus fake Pi/context/provider/clock; the npm archive
contains **no upstream test suite**, so no upstream-suite success is claimed.
On Node 24+ all runtime contracts must run. On Node 22 they explicitly report
unsupported-runtime skips; bootstrap/package tests and workspace typechecking
still run. A real Node-22 workspace smoke and interactive/headless plain-Pi hand
checks are separate validation gates, not satisfied by simulated-version tests.
Owner hand checks and independent reviews are not claimed here. The companion
bridge now has offline-tested AIR setup/state/control and presentation; its AIR
hand evidence (including explicit clear) is still required before completion.

Before **every goal-runtime change**, the maintainer checks upstream manually.
Compare the new source with the pristine first goal-package commit named above,
inspect without running unreviewed scripts, apply selected changes by hand, update
the divergence note, and rerun contracts. No automatic network updater is added. A new upstream release
is not an implicit upgrade from 0.7.8. If upstream gains compatible API/edit
semantics, retire this copy in a reviewed migration. Rollback disables this copy
and loads original alone on its supported Node; ordinary saved entries need no
destructive migration.

Upstream's [reference](https://github.com/fitchmultz/pi-codex-goal/blob/main/docs/reference.md)
and retained [changelog](CHANGELOG.md) describe native behavior/history, not this
copy's control API or validation. Report local divergences to this repository's
maintainer, not as verified upstream defects.

## License

MIT, copyright [Mitch Fultz](https://github.com/fitchmultz). Full text: [LICENSE](LICENSE).
