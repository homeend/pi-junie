# AIR features ↔ Pi: plugin or bridge code

Every feature in Junie's AIR contract (`junie-agent/docs/acp-air-communication.md`, feature table), mapped to where
pi-junie gets the agent-side behaviour:

- **Pi core**: the SDK already does it; the bridge only maps it to ACP.
- **Pi plugin**: an existing pi package (`pi install npm:<name>`) does it; the bridge detects it (`packages/bridge/src/pi/plugins.ts`),
  loads it, and maps its state/events to ACP (`packages/bridge/src/compat/features.ts` advertises the AIR capability only when present).
- **Bridge**: nothing in Pi or its ecosystem fits; coded in pi-junie.

Plugin candidates were checked on npm on 2026-11-17 (version, weekly downloads). "Done" = implemented and checked in
AIR.

## Summary

| AIR feature | Source | pi-junie status |
|---|---|---|
| Initialize / client identity | Bridge (ACP driver) | Done |
| Auth status | Bridge | Done (`_auth/status_update`, JetBrains AI label) |
| Eco mode (Junie's Model Mix) | Bridge + Junie Cost (copied plugin: planner, router) | Done (Junie's `eco` switch and markers, Default levels' Eco, per-model memory; implementation model from the account flag) |
| Provider model discovery + provider config | Bridge (Pi core model runtime) | Partly: provider config done (`providers/list`/`set`, proxy discovery, all providers incl. Vertex and Ingrazzio; Junie's Default group and Junie Lite, Eco reported off); AIR's BYOK catalog probe `_providers/models` (capability `providerModels`) not yet |
| Session instructions | Pi core (`appendSystemPrompt`) | Not yet; trivial |
| Additional skill roots | Pi core (`additionalSkillPaths`) | Done |
| Session index / list / load / resume | Pi core (`SessionManager`) + bridge store | Done (list, load, resume, loadReplayEnd) |
| Session archive / rename / delete | Bridge (file level); Pi core has names | Not yet; archive has no Pi equivalent |
| Session fork | Pi core (`forkFrom`, branching) | Partly (whole conversation, into the project or an AIR worktree); fork point not yet |
| Steering | Pi core (`steer`) | Done (AIR does not send it yet) |
| Goal mode | **Copied Pi plugin**: `pi-junie-goal` (from `pi-codex-goal@0.7.8`) + bridge adapter | Node 24+ native Pi runtime/control API available; AIR v1 setup/state/control, scoped permissions, post-planning parent/child USD soft caps and conditional live/history presentation have offline coverage. AIR panel counters are rounded USD credits, not LLM tokens. Provider depletion is limited; explicit temporary rate quotas are not. Auxiliary summaries omit forced sampling; a rejected helper without usage disables the goal with a redacted causal diagnostic. Entry-linked policy replay has a 2,500-request linear-work regression. Editing displayed limited state is an intentional Junie-parity divergence and never resumes it. Owner-reported AIR completion (coordinator verified complete snapshots) and explicit clear in a separate new session are evidenced on reviewed build `17cb95e`; the clear-only fixture has pi-junie↔AIR provenance, not Junie baseline provenance. Subsequent attended objective editing is wire/transcript-verified with identity/accounting preserved. Persisted reopen is externally blocked by AIR's known duplicate-session UI; other AIR scenarios and separate native interactive/headless checks of this AIR branch remain unconfirmed. Owner requested merge accepting those disclosed gaps as-is, not as passed tests. Not labelled Done here; final automated gates/two fresh reviews precede authorized main merge (`.ai/specs/2026-11-26-goal-setup-state-and-control.md`). |
| Plans / plan review / plan files | **Plugin**: todo list `@juicesharp/rpiv-todo`; plan mode `@narumitw/pi-plan-mode` | Todo list and plan mode + review done; plan files not yet |
| Permission requests | Bridge (Pi has no permissions) | Done |
| Brave mode (Safe / Auto / Brave) | Bridge (our gate); optional rules plugin `@gotgenes/pi-permission-system` | Done (Auto = rule-based read-only commands) |
| Elicitation forms | Bridge (`ask_user`, Junie's tool) | Done |
| Unattended interaction | — | AIR does not negotiate it; skip |
| Commands and skills | Pi core (skills, `/compact`) | Done |
| Native subagent sessions | **Plugin**: `@tintinweb/pi-subagents` | Done (foreground, parallel, chosen models) |
| Legacy subagent blocks | — | Not needed (AIR uses native sessions) |
| Terminal output | Bridge (bash tool → live terminal) | Done |
| Message phases | Bridge (Pi text signatures + heuristic) | Done |
| Skill and MCP tool presentation | Bridge | Done (MCP, IDE router) |
| Context compaction | Pi core (`compact`, `compaction_start/end`) | Partly (`/compact`); auto-compaction events not mapped |
| Typed session failures | Bridge | Done |
| Changed-file reports | Bridge (from edit/write/bash tool results) | Not yet |
| Prompt suggestions | Bridge (no usable plugin: the only ones are TUI ghost text) | Not yet |
| Usage and cost | Pi core (message usage) + junie-config (`usage.ts`) + bridge | Done: `usage_update` with the chat's cost from its transcript (continues after a restart, Junie Cost's summaries included, Junie Lite free), cost on session list rows, Junie's `/stats` (`/usage`, `/cost`, `/credits`) per model and per prompt in credits, `JUNIE_LOG_PROMPT_USAGE` log. Turn cost in AIR's chat needs AIR: it shows it only for agents declaring `showsTurnCost` (Claude) with `air.sessions.turn.cost` on |
| Run details | Own Pi plugin: `pi-junie-run-details` (shared collector/formatter + interactive TUI viewer); bridge command supplies AIR/session/startup-logger metadata | Implemented and offline-tested: interactive Pi viewer and AIR `/run-details` assistant-text report. AIR advertises it only with the enabled valid bundled package (`PI_AIR_RUN_DETAILS=0` opts out); no custom capability string or new tools. No provider/login, model request, diagnostic files or Pi-session/transcript creation. Full paths are intentional. Headless Pi/RPC/JSON unsupported. AIR hand check pending; interactive selection/copy and native-platform hand checks remain separate. See the [package README](../packages/run-details/README.md) and [bridge contract](../packages/bridge/docs/spec.md#34-run-details-command). |

**Source breakdown (original 25-feature comparison)**: 4 come from Pi plugins (subagents done; goal, plan/todo, optional permission rules), 9 are
Pi core with a bridge mapping, and the rest are protocol work the bridge must do anyway (ACP shapes, IDE proxy,
presentation). Plugins matter most for *agent behaviour* (subagents, goals, plans); most AIR features are
*presentation* of things Pi already does. The added run-details row tracks a shared plugin plus an AIR bridge
adapter outside that original count; it is not labelled Done until its AIR hand check is recorded.

## Per feature

### Plugin-backed

- **Native subagent sessions**: `@tintinweb/pi-subagents` 0.26 (24k/wk). In-process children on the bridge's model
  runtime; the bridge adopts each child session, mirrors it to AIR's child session, gates its tools. Done.
- **Goal mode** (AIR: goal setup form → goal state/control, Brave Mode + cost cap in the setup form):
  - Selected runtime: local `packages/goal` (`pi-junie-goal`), maintained MIT copy of inspected
    `pi-codex-goal@0.7.8`. Native `/goal`, `/create-goal`, `get_goal`/`create_goal`/`update_goal` and version-1
    `pi-codex-goal` entries are retained; adds user-controlled objective-preserving edit and observable,
    per-session controls. No `edit_goal` tool. Native budgeting remains input+output tokens, never USD.
  - Smaller options (Pi core, unchanged adoption/settings, conversion and add-on) cannot provide the private
    objective-only transition plus live control API; the [runtime spec](../.ai/specs/2026-11-26-goal-runtime-controls.md)
    records the source evidence, alternative `@narumitw/pi-goal@0.55.5` and owner-approved copy decision.
  - Interactive/headless Pi works on Node 24+; Node 22 workspace tooling still runs, but runtime contracts
    explicitly skip and the guarded entry registers no goal tools/commands. Static `/create-goal` remains
    discoverable there and must not be used. The original and copy must never run together: Pi leaves both
    handlers alive despite tool-conflict diagnostics, risking duplicate work. See the [package README](../packages/goal/README.md).
  - **AIR v1 mapping offline-tested; completion/edit/explicit-clear evidence, not a full hand-test pass**: neutral setup/control contracts,
    trusted-copy API preflight and a per-session factory/observer host. Node <24, `PI_AIR_GOAL=0`,
    `PI_AIR_PLUGINS=0` and the copy disabled by name fail closed. Neither original nor copy enters generic
    plugin-path loading; only the trusted copy's public factory/API is hosted. No invented goal capability string
    or ACP v2 goal support. Typed setup, serialized idle/busy controls, hidden-record `/goal clear` recovery,
    objective-preserving edits, scoped Brave, read-only plan review, live observation and active-only elapsed
    timers are covered by wire and actual-copy/fake-proxy tests. Edits reach the next owned continuation without
    an extra request. Clear retains current work; load/fork never resumes paid work or restores Brave.
    Editing a displayed limited goal is an intentional Junie-parity divergence and never resumes it.
  - Bridge `GoalCostLedger` policy entries preserve a selected-branch post-planning baseline and parent/managed
    child/grandchild/helper usage. The soft cap uses unrounded USD; AIR's legacy `tokensUsed`/`tokenBudget`
    display rounded USD credits (1 credit = 1 USD), not native input/output tokens. Native AIR-created token
    budgets remain unlimited. In-flight billing may overshoot; shell/MCP external charges are excluded. Unknown
    prices/usage and unsupported external children fail closed. Dirty-only, previous-entry-hashed policy deltas
    preserve checkpoints without cumulative-state serialization; indexed replay has linear hashing/cloning work
    (2,500-request regression). Legacy cumulative-hash chains are read and retired at the next save.
    Paused/limited/completed generations exclude later ordinary-chat spend, including after reload; retaining a
    goal does not lock ordinary chat or its tools. Provider billing/usage exhaustion (including depleted credit
    balances) projects limited separately from USD caps. Explicit temporary request/token-rate quotas do not latch
    a provider limit; ambiguous bare quota errors remain ordinary failures. Owner-authorized Junie Cost copy repair
    leaves auxiliary sampling at the provider default without changing primary requests or native fail-open behavior.
    Actual-copy/fake-OpenAI-proxy large-output coverage checks both successful summaries and rejected helpers without
    usage: the latter retain a bounded, redacted causal diagnostic, disable execution and start no further paid work.
    Web plugin tools and image/classifier helpers
    are rejected under finite caps because their accounting cannot be guaranteed. Eco must be off.
  - A shared pure predicate projects live/history goal tool rows: hide only successful redundant results with
    the same goal identity/objective and a functioning panel. Pending calls are held until success is known;
    errors/interrupted calls, paused/waiting/blocked reasons, child tools and non-panel/unavailable paths remain
    visible. Cleared or paused-on-load goals fall back to their native historical rows; no transcript is erased.
    Native CLI rendering/token budgeting remain unchanged; native Pi sessions have no bridge USD policy.
    The [companion spec](../.ai/specs/2026-11-26-goal-setup-state-and-control.md) owns the AIR mapping. Junie explicit-clear evidence is absent;
    its original null retraction remains unknown-cause. Clear success now replays the separate attended
    [pi-junie↔AIR clear fixture](../packages/bridge/test/fixtures/goal-evidence.md#p6-attended-implemented-pi-junie--air-clear-not-a-junie-baseline)
    from reviewed build `17cb95e`, with request, matching `{}` and both null aliases. The owner also reported
    completion in the earlier session (coordinator verified complete snapshots); clear was in a new session,
    not of that completed goal. Repeated/hidden/absent clear, races and errors remain contract-derived.
    Subsequent attended objective edit is also verified: wire set/snapshot/ack plus native entries preserve
    identity, creation/status, generation/$5 cap and increasing precise spend. Persisted reopen/no-auto-resume
    is externally blocked by AIR's known duplicate-session UI, not passed or failed; no bridge fix is requested.
    Cap exhaustion, optional planning/cancel, managed-child live behavior, remaining recovery/idempotency
    (including repeated clear and Stop-vs-clear during an active tool) and separate plain-Pi interactive/headless
    hand checks of this AIR branch remain unconfirmed. Owner requested merge accepting those disclosed gaps
    as-is, not asserting they passed. Final automated checks/two fresh reviews still precede main merge;
    no full attended pass or implemented/Done status is claimed here.
- **Plans** (AIR: `plan` session updates with entries/status, plan review via permission, plan file link):
  - Todo/plan entries: `@juicesharp/rpiv-todo` 2.15 (15.7k/wk), tool `todo` with
    `details.tasks: {id, subject, status: pending|in_progress|completed|deleted}[]`, almost 1:1 to ACP plan entries.
  - Plan mode (plan first, approve, then implement): `@narumitw/pi-plan-mode` 0.60 (10.4k/wk, markdown plan in a
    custom entry, `PLAN.md` export) or `@plannotator/pi-extension` 0.28 (21.7k/wk, browser approval UI; too much
    surface for AIR). Their plans are markdown, so entries must be parsed. Likely simpler: bridge plan mode
    (read-only tools + "submit plan" tool approved through AIR's plan review) with rpiv-todo for execution tracking.
- **Web access** (not an AIR contract feature; Junie has its own web search/fetch tools, shown as `search`/`fetch`
  rows): `pi-web-access` 0.48: `web_search`, `fetch_content` (pages, PDFs, GitHub clones, video), `source_check`,
  `get_search_content`. Done: tools enabled without its loader, search/fetch rows, fetching asks in Safe mode.
- **Permission rules** (optional, for Brave "Auto"): `@gotgenes/pi-permission-system` 42 (9.6k/wk) allow/ask/deny per
  tool, bash pattern and path, `getPermissionsService(sessionId)`. Pi itself never asks; the bridge's gate is what asks
  AIR, so Brave mode is bridge code either way.

### Pi core, mapped by the bridge

Session list/load/resume, fork (`SessionManager.forkFrom`, branches), names, steering (`steer`/`followUp`), compaction
(`compact`, auto-compaction events `compaction_start{reason}`/`compaction_end`), usage and cost
(`getSessionStats`, message usage), session instructions and skill roots (resource-loader options,
`before_agent_start`).

### Bridge only

ACP driver and AIR metadata, provider discovery through AIR's proxy, auth status, permissions + Brave mode,
elicitation (`ask_user`), terminal output, phases, typed failures, changed-file reports (`agentFileChangeReport`
from the turn's edit/write diffs, as Junie; no usable plugin: `pi-diff-widget` is TUI-only), prompt suggestions (only TUI ghost-text plugins exist), session
archive/delete (file level).

## Prior art

`pi-acp` (508k/wk) runs `pi --mode rpc` as a subprocess and maps compaction, steering and context usage to ACP; it has
no plans, goals, todos or subagents. Our tool-presentation code is ported from it.
