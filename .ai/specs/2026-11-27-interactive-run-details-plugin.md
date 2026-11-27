# Interactive run-details diagnostics plugin
Status: implemented

## TLDR
Add `/run-details` to interactive plain Pi: a copyable, read-only report of the running process, installation, session and existing logging locations. A small own Pi package provides the collector and formatter; a dependent bridge change supplies AIR's front end. There is no headless command, model request, new log, or latch infrastructure.

## Type of change
Own plugin package: `packages/run-details` (`pi-junie-run-details`). Process diagnostics are useful without AIR; the bridge is not a dependency of this package.

## Surfaces
| Surface | UI/provider | State and persistence | Hand check |
| --- | --- | --- | --- |
| Plain Pi interactive [CLI] | Extension command, scrollable read-only viewer through `ctx.ui.custom` and Pi TUI components | Read the active Pi agent/session locations; display only, no new persisted diagnostic entries or files | `scripts/dev.sh cli-test <worktree>`; invoke, scroll/copy, close with Esc, compare values to the running process |
| Plain Pi headless / RPC / eval | Not supported: user explicitly excluded this command in noninteractive Pi | None; require both `ctx.mode === "tui"` and `ctx.hasUI` before collection/display | No feature hand check; unit guard tests cover RPC (even with hasUI), JSON, print and no-UI invocation |
| AIR/ACP [AIR] | Deferred to the dependent bridge spec | Bridge-owned metadata supplied by that adapter; no new diagnostic store | Not testable from this spec alone |

After this spec: works in plain Pi interactive; nothing to try in AIR until `.ai/specs/2026-11-27-air-run-details-command.md`.

## Decisions and non-goals
The user chose interactive CLI only, AIR/ACP, all platforms with best-effort discovery, full local paths, and no new logs or latch files (chat, 2026-11-27). Following audit I1, the user chose a scrollable read-only viewer, selection copying and Esc to close; no file or session entry is saved (same chat/date). Following audit I5, the user explicitly accepted Pi's existing fullscreen selection/copy behaviour and native terminal selection in regular mode; no new clipboard code or mode restriction. These settle the scope gate; no blocking open questions remain. Exclude headless output/JSON mode, additional command arguments or aliases, custom clipboard integration, process trees, metrics/profiling, network diagnostics, automatic uploads, credential reporting, Git build probes, and creating Junie-compatible logging/latch infrastructure.

## Shared requirements
This is the canonical shared list. The dependent AIR spec implements these R-numbers for AIR and adds only bridge-specific requirements. An AIR tag describes the final combined result, not a feature delivered by this package alone.

| ID | Surfaces | Requirement |
| --- | --- | --- |
| R1 | CLI, AIR | `/run-details` returns one read-only report, with no tool/model request and no provider/login prerequisite. Empty arguments only; nonempty arguments produce usage without collecting data. |
| R2 | CLI, AIR | Show PID, parent PID, best-effort parent executable (not command-line arguments), ISO process start timestamp, process uptime in ms, platform and architecture. |
| R3 | CLI, AIR | Show Node version/executable, Pi version, diagnostic-package version/location, and host identity/location where available (CLI entry script or AIR bridge version/entry script). An unavailable value is explicit; do not invent a build hash/version. |
| R4 | CLI, AIR | Distinguish process working directory from session project path. Show the actual active Pi agent directory, session ID, transcript file and containing directory; use `not created yet` or `in-memory` when appropriate rather than a guessed transcript filename. |
| R5 | CLI, AIR | Report existing known application/wire/prompt-usage logging destinations with truthful status. Distinguish configured destination, file existence, disabled logging and unverified writer state. Never create a file to make a displayed path exist. |
| R6 | CLI, AIR | Support Windows, Linux (including WSL) and macOS. Optional discovery failures, missing utilities, permissions and timeouts must leave the rest of the report usable. Parent discovery completes within a 2-second total budget. |
| R7 | CLI, AIR | Show full local paths without home abbreviation. Allowlist metadata; never dump argv, environment, keys, headers, prompts, transcript/log contents or parent command arguments. Escape control characters in displayed values. No diagnostic state/files, configuration changes, network requests or working-directory changes. |
| R8 | CLI, AIR | Use one UI-independent collector/formatter implementation and stable field labels/order; each adapter contributes only metadata it owns. The package imports no bridge code and its collector works without a terminal UI. |
| R9 | CLI | Register through Pi's extension API. Display the full report in a bounded scrollable read-only `ctx.ui.custom` overlay, closed with Esc. Use Pi's existing selection/copy in fullscreen mode and native terminal selection in regular mode; add no clipboard implementation or mode restriction. Never put it in a notification, LLM-visible message or session entry. Require `ctx.mode === "tui" && ctx.hasUI` before collection/display; RPC, JSON, print and no-UI invocations return without a report or model call and are unsupported. |

## Source of behaviour and current code
- Pi core 1.5.2: public `getAgentDir`, `VERSION`, `ctx.cwd`, `ctx.sessionManager.getSessionId/getSessionFile/getSessionDir`; `pi.registerCommand` dispatches before a model request (`dist/core/agent-session.js:1702–1710`). `ExtensionContext.mode` distinguishes TUI/RPC/JSON/print; `hasUI` alone also includes RPC (`dist/core/extensions/types.d.ts:232–239`). Reuse `ctx.ui.custom` overlays and Pi's width/keyboard utilities (`docs/tui.md`, “Use custom screens and overlays”), not a second terminal renderer or session store. `ScrollView` does not supply key handling or impose a viewport when mounted outside the layout engine, so do not rely on it for this viewer's height/scrolling (`pi-tui/dist/components/scroll-view.js`). The focused component must set `capturesViewportInput = true` so fullscreen transcript-scroll bindings reach it (`pi-tui/dist/tui-alt-screen.js`, focused-component routing). `notify(info)` is deliberately not used for reports: a later status message can replace it (`interactive-mode.js:3223–3248`).
- Pi's `/session` implementation (`dist/modes/interactive/interactive-mode.js:5737` onward) reports session/token/cost data, not process/log diagnostics; `dist/core/slash-commands.js:1–30` contains no run-details command.
- New collector/formatter code in this own package supplies the missing behaviour. Reference existing own-package layout in `packages/plugin-manager` and `packages/junie-config`; copy no third-party source.
- Existing `.ai/specs/2026-11-26-run-details-command.md` is replaced by the dependent AIR spec. Its implemented marker is not evidence that a command exists; see that spec's prior-spec drift section. This package does not depend on that historical spec.

## Reuse decision
Requirements evaluated: R1–R8 (R9 is the chosen CLI adapter). npm searches: `keywords:pi-package run-details diagnostics` and `keywords:pi-package session info` (2026-11-27).

Serious candidate: `@pi-unipi/info-screen@3.0.3`, declared MIT (no LICENSE file in the tarball), published 2026-11-04, 311 weekly downloads for 2026-11-20–26; peers Pi/Pi-TUI `^0.87.1`, typebox `^1.1.38`, dependency core `3.0.3`. Downloaded with `npm pack --ignore-scripts` and inspected without installing or executing it. Runtime compatibility with our Pi version was not tested. Source paths below refer to that pinned tarball and its pinned `@pi-unipi/core` dependency.

| Requirement | Pi core/client today | Candidate source coverage |
| --- | --- | --- |
| R1 | Command dispatch can avoid a model; no existing diagnostic command | Gap: `/unipi:info` (`index.ts:249–260`), providers persist snapshots (`registry.ts:239–256`) |
| R2 | Node primitives available; `/session` lacks process fields | Gap: session activity time, no PID/PPID/process uptime (`pages/session.ts:120–129,180–186`) |
| R3 | Public Pi `VERSION`; Node primitives | Partial: module and Pi versions (`index.ts:40,130–134`); missing process/install diagnostics |
| R4 | Public session getters/agent directory; not one report | Partial: one combined cwd (`pages/session.ts:186`), no active transcript/agent identity |
| R5 | No general active-logger registry | Gap: core providers contain no active app/wire log discovery (`core-groups.ts:147–328`) |
| R6 | APIs can be adapted per OS; no ready command | Gap: dashboard unconditionally opens custom UI (`index.ts:79–115`); no per-OS process discovery |
| R7 | Safe only when selecting metadata explicitly | Gap: reads session context/system prompt (`pages/session.ts:201–225`) and persists generic raw data (`registry.ts:239–256`); core settings migration also writes files (`core/src/settings/engine.ts:98–137`) |
| R8 | Extension APIs and Node primitives are reusable | Partial: exported registry hooks (`types.ts:59–81`, `registry.ts:104–119`), but none supplies the missing diagnostic facts |

No candidate fully covers an R1–R8 requirement. Partial facts/hooks do not make a safe read-only command.

| Option | Decision, benefit, cost/ownership |
| --- | --- |
| 0. Core/client configuration or thin composition | Reuse core getters/custom-screen/command dispatch and Node process APIs. Still need our small collector; `/session` does not provide missing fields. AIR has command presentation, not agent process discovery. |
| 1. Candidate settings | Reject: display/stat settings do not add process/log providers (`config.ts:68–126`, `core-groups.ts:147–328`). |
| 2. Adopt unchanged and convert in bridge | Reject: absent facts cannot be converted into diagnostics; command is TUI-dependent and writes snapshots. |
| 3. Add-on beside candidate | Technically possible through registry hooks, but we would implement the same collector plus dashboard/core dependencies and disk side effects. More ownership, no missing-field benefit. |
| 4. Upstream candidate change | Optional future contribution, not a dependency: requires a new diagnostic subsystem and no-write mode before it fits. Waiting delivers no command. |
| 5. Alter a local copy | Reject: owns dashboard/core updates, with the same missing collector; disproportionate to this feature. |
| 6. Own small plugin using core APIs | Chosen recommendation: own collector, safe OS probe, formatter and minimal CLI adapter; use existing package structure, no copied candidate code. |
| 7. Build nothing | Leaves `/session` and manual OS inspection; avoids maintenance but does not provide the requested report. |

Maintenance estimate (not a cap): about 6 source/manifest/doc files plus 5 test files and TypeScript config, roughly 300–450 implementation lines excluding tests/docs. No saved schema, settings, tools or session-entry names to keep compatible; the public slash name and shared helper contract are ours. Existing Unipi sessions/settings remain untouched; both plugins can coexist because their commands differ. Upstream dashboard releases impose no update work because this package does not depend on it.

Independent reuse challenger agreed a small own plugin plus dependent bridge adapter is the smallest sufficient solution; warned about duplicated field/path logic and failure before model selection. Keep the collector shared and cover the no-provider path in tests. The user's scope answers accepted the proposal with headless support removed. The normal `scripts/feature approve` step after final user approval is still required before implementation; this is not an unresolved design question.

### External diagnostic reference
VS Code's documented [`--status`](https://code.visualstudio.com/docs/configure/command-line#_advanced-cli-options) separates process diagnostics from ordinary editing, and its `--version` exposes installation identity. Adopt the explicit process/runtime/location grouping. Do not copy its process-usage profiling, remote controls or log-upload features: those exceed the user's read-only local report. This comparison checks scope, not plugin compatibility; it was documentation research, not a VS Code runtime test. Junie's existing recorded report supplies the closer presentation reference in the AIR spec.

## Architecture and contracts
- `packages/run-details/src/index.ts`: default extension registration only; first require `ctx.mode === "tui" && ctx.hasUI`, then validate arguments, adapt active Pi metadata, collect and open the viewer. Nonempty arguments may use a brief usage notification in TUI only. No custom/user message, `appendEntry`, new tool, or model turn.
- `src/viewer.ts`: use a read-only `ctx.ui.custom<void>` overlay (`overlay: true`, full available width, `maxHeight: "100%"`, zero outer margin), not an editor or second terminal renderer. Implement its own small bounded line window using Pi's `wrapTextWithAnsi`/visible-width utilities; do not assume `ScrollView` supplies layout or keys. Set `capturesViewportInput = true`. On each render, compute total height `H = max(1, terminal.rows - 2)`; reserve two single-line chrome rows (title and scroll/close instructions) when H >= 3, otherwise omit chrome. Body capacity is H minus those reserved rows. Wrap the complete report at the supplied width, slice only the visible body window, and clamp the offset after resize. Total returned lines must never exceed H, nor may any line exceed the supplied width; truncate chrome only, never report values. Small terminals still render a body row and accept Esc.
- Viewer `handleInput` implements Up/Down, PageUp/PageDown, Home/End and Esc: use injected `keybindings.matches` for `tui.select.up/down/pageUp/pageDown/cancel`, and Pi's `matchesKey`/`Key.home/end` for Home/End (no user-configurable list-start/end action exists). Move by one wrapped line or one body page, clamp to bounds, invalidate/request render. Esc/cancel completes via `done()`. Fullscreen transcript page scrolling must not consume these keys first. Do not intercept selection drags or Pi's copy keys: fullscreen uses Pi's copy-on-select or its normal explicit-copy action, regular mode uses native terminal selection. Do not implement clipboard access. A later informational notification must not replace the viewer data. Closing restores editor focus and discards the snapshot; normal Pi lifecycle cleanup leaves no overlay/widget behind.
- `src/diagnostics.ts`: UI-independent exports at `pi-junie-run-details/diagnostics`, defined below. Take explicit host/session/log metadata plus injectable process/probe dependencies for tests. Do not retain context between calls or enumerate arbitrary environment variables.
- `src/parent-process.ts`: best-effort executable discovery. Linux/WSL: read `/proc/<ppid>/exe`; macOS: a bounded, shell-free `ps` executable-name/path query, never `args`/`command`; Windows: a bounded PowerShell/CIM query of `ExecutablePath`, never `CommandLine`, with `windowsHide: true` and `-NoLogo -NoProfile -NonInteractive`. Use numeric PPID only, fixed query templates, small output bounds, no shell interpolation. Kill a spawned probe on timeout; no detached child. Missing executable, timeout, denied access, exit/reparent race or a nonabsolute/ambiguous result becomes `unavailable`. A cold Windows probe may exceed the accepted 2-second budget and legitimately return unavailable. Do not report a basename as a full executable path. No platform-specific native dependency or utility installation.
- Formatter accepts a plain transient snapshot. Render `text` for the viewer and `markdown` for AIR with the same labels/order/values, headed `Pi-junie run details`. Escape CR/LF/ESC, C0/C1 terminal controls, bidi overrides/isolates and invisible zero-width formatting characters visibly; ordinary printable path characters remain complete. For Markdown values prefer code spans with a delimiter longer than any contained backtick run, preserving literal paths. Include `Process`, `Runtime`, `Locations`, `Session`, `Logs` groups. One metadata failure produces an unavailable value, not a failed report or raw exception.
- Read process clock/uptime together: start estimate = sampled wall time minus `process.uptime()`; output UTC ISO start and integer uptime milliseconds. Tests inject both. No claim of OS-verified precision.
- `process.execPath` is Node's executable; selected `process.argv[1]` is an optional loaded entry-script path only when it is a verified path, never an argv dump. Diagnostic package location comes from its own module URL. Versions come from the runtime/package actually loaded, not the current repository directory or `git` output.
- CLI active agent directory is core's `getAgentDir()`; project cwd comes from the current command context/session, process cwd from `process.cwd()`. Prefer session manager's actual file and directory. `getSessionFile() === undefined` means in-memory; a defined but nonexistent file means not created yet, not an existing transcript. Use a metadata-only existence check; do not create or reopen a transcript just to report it.

### Public diagnostics export contract
Expose these named functions/types from `pi-junie-run-details/diagnostics` (no TUI imports or extension-registration side effects). Types below specify the boundary; internal decomposition remains the implementer's choice.

```typescript
export type DetailState = "known" | "unavailable" | "not-created" | "in-memory" | "not-applicable";
export interface DetailValue { state: DetailState; value?: string; reason?: string }
export interface LogInfo {
  configuration: "enabled" | "disabled" | "unknown" | "not-applicable";
  destination?: { kind: "file"; path: string } | { kind: "stderr" };
  existence: "exists" | "not-created" | "unavailable" | "not-applicable";
  writer: "host-configured" | "unknown";
  reason?: string;
}
export interface RunDetailsHost {
  surface: "cli" | "air";
  name: string;
  version: DetailValue;
  entrypoint: DetailValue;
  projectPath: string;
  agentDirectory: string;
  bridgeStateDirectory?: string;
  session: {
    id: string;
    transcriptFile: DetailValue;
    transcriptDirectory: DetailValue;
    transcriptRoot?: string;
    metadataFile?: string;
  };
  logs: { application: LogInfo; acpWire: LogInfo; promptUsage: LogInfo };
}
export interface ProcessSample {
  nowMs: number;
  uptimeMs: number;
  pid: number;
  ppid: number;
  cwd: string;
  execPath: string;
  nodeVersion: string;
  platform: NodeJS.Platform;
  arch: string;
}
export interface RunDetailsDeps {
  sampleProcess(): ProcessSample;
  parentExecutable(ppid: number, platform: NodeJS.Platform, timeoutMs: number): Promise<string | undefined>;
  fileStatus(path: string): "exists" | "missing" | "unavailable";
}
export interface RunDetailsSnapshot {
  groups: readonly {
    id: "process" | "runtime" | "locations" | "session" | "logs";
    fields: readonly { id: string; label: string; detail: DetailValue }[];
  }[];
}
export function sampleRunDetailsProcess(): ProcessSample;
export function collectRunDetails(host: RunDetailsHost, deps?: Partial<RunDetailsDeps>): Promise<RunDetailsSnapshot>;
export function formatRunDetails(snapshot: RunDetailsSnapshot, options: { format: "text" | "markdown" }): string;
export function resolvePromptUsageLog(input: {
  enabled: boolean;
  junieHome: string;
  nowMs: number;
  pid: number;
  writerKnown: boolean;
}, deps?: Pick<RunDetailsDeps, "fileStatus">): LogInfo;
```

Defaults use the running Node process, shared bounded probe and metadata-only file stat; partial dependency overrides support deterministic bridge/package tests without replacing the collector. `junieHome` is the effective absolute directory (trimmed environment override or the existing home-directory default, resolving a relative override against process cwd). `writerKnown` means only host-configured integration, not proof of activity; CLI passes false. Each adapter obtains a single sample through `sampleRunDetailsProcess` for its logging description and passes that same sample through the collector's `sampleProcess` override so UTC rollover cannot mix dates within one report. Do not copy the sampler into adapters.

Stable field IDs/order, with labels shared by both format modes: process (`pid`, `parentPid`, `parentExecutable`, `startedAt`, `uptimeMs`, `platform`, `architecture`); runtime (`nodeVersion`, `nodeExecutable`, `piVersion`, `diagnosticsVersion`, `diagnosticsLocation`, `hostVersion`, `hostEntrypoint`); locations (`processCwd`, `projectPath`, `agentDirectory`, optional `bridgeStateDirectory`); session (`sessionId`, optional `metadataFile`, `transcriptFile`, `transcriptDirectory`, optional `transcriptRoot`); logs (`application`, `acpWire`, `promptUsage`). `name` labels host identity, not an arbitrary extra field. Omit AIR-only optional fields in CLI; keep unavailable required fields visible. Version/package-location values are read from the actually loaded package/runtime rather than supplied as arbitrary environment-derived metadata.

For transcript values, `known` requires an actual existing file. If stat says missing/unavailable, retain truthful `not-created`/`unavailable` state instead; display the root separately and never pretend a reserved-but-unwritten file exists. Format DetailState as a literal value for known, `not created yet`, `in-memory`, `not applicable`, or `unavailable` with an allowlisted reason. LogInfo renders enabled destinations as `configured` plus `exists`/`not created yet`/`existence unavailable`; append `writer status unavailable` when unknown. Disabled, not-applicable and unknown render explicitly; absent injected metadata uses reason `not supplied by host`. The collector refreshes existence for known file destinations using `fileStatus` on each invocation, without re-reading host logger configuration. No state is ever rendered as `active` based only on configuration/existence. Raw exceptions are not reason strings.

### Logging truth and persistence
The collector does not discover logs by scanning home directories or opening them. Each host supplies only known logging metadata. In ordinary CLI, show `Application log: unavailable (not exposed by this host)` and `ACP wire log: not applicable (CLI)`; an inherited `PI_AIR_LOG` must not be presented as an active CLI logger.

For optional Junie prompt-usage logging, the adapter may read only `JUNIE_LOG_PROMPT_USAGE` (trim/case semantics matching `packages/junie-config/src/index.ts:36–49`) and `JUNIE_HOME` to resolve the existing configured convention using sampled UTC date and PID. CLI always labels it `configured; writer status unavailable`: there is no reliable loaded-writer registry here. AIR may identify host configuration via its plugin metadata, but never claim active writes. Independently mark whether the file exists or is not created yet; existence proves no writer activity. Without enabled configuration report `disabled`. This describes current configuration, not historical log inventory; at UTC midnight today's configured path changes and may be uncreated while yesterday's file exists. Do not scan for that file or claim the new path is active.

Choose the real-extension test route, not a source refactor of Junie Config: `test/prompt-usage-log.test.ts` uses a devDependency on workspace `pi-junie-config`, a fake ExtensionAPI, `vi.setSystemTime`, temporary `JUNIE_HOME`, enabled flag set before registering that extension, and real usage-bearing assistant entries. Trigger its `agent_settled` handler and compare the produced filename (real `process.pid`) with `resolvePromptUsageLog`. Cover disabled and UTC-rollover cases; restore environment/time and remove temporary files. Its other hooks must not be invoked. Test-generated log files from the existing writer are permitted; invoking diagnostics must write none. No production logger/path API change is needed in `junie-config`.

No persistent entities or schema migrations are introduced. Reports are transient local display data. Full paths intentionally disclose local usernames/directories to the person invoking the command; document this before sharing a report. AIR may persist its normal conversation/wire history in the follow-up, but the collector never persists anything.

## Wire contract
No ACP messages or capabilities change in this spec. See `.ai/specs/2026-11-27-air-run-details-command.md` for the recorded Junie command/response and AIR mapping. A plugin command alone is not AIR support.

## Delta
### Capability: run-details
#### ADDED Requirement: Interactive diagnostic report
The system SHALL fulfil R1–R9 on interactive plain Pi, using the shared collector for R1–R8.
##### Scenario: Inspect a credential-free interactive session
- WHEN the user invokes `/run-details` in interactive Pi without configured model credentials
- THEN one scrollable read-only viewer shows the process/session fields and truthful unavailable logging fields, with no model request or diagnostic file creation; Esc closes it without saving.
##### Scenario: Attempt invocation outside interactive Pi
- WHEN the extension handler is invoked with mode RPC (including `hasUI === true`), JSON, print, or a no-UI context
- THEN it returns before collection or display, without invoking a model; these are not supported command surfaces.
##### Scenario: Optional metadata fails
- WHEN parent lookup is denied, absent, malformed or timed out
- THEN its field is unavailable and all other fields remain readable within the discovery budget.
##### Scenario: Session changes
- WHEN the user changes/resumes the active session then invokes the command
- THEN the report reflects that session's current ID/project/transcript rather than cached data.
##### Scenario: Unsafe or unexpected input
- WHEN metadata contains terminal controls, paths contain spaces/Markdown characters, or command arguments are nonempty
- THEN metadata is safely rendered with complete paths, or only command usage is displayed for invalid arguments; no secrets/arguments are dumped.

## First test and layers touched
First write `packages/run-details/test/command.test.ts`: register with a fake ExtensionAPI, invoke against TUI context with model-call methods that throw, assert one custom viewer and no model/context/file writes. Assert RPC with `hasUI === true`, JSON, print and TUI/no-UI guards before any collection/display; assert nonempty arguments give only usage without probing. `test/viewer.test.ts` exercises a long report with fake terminal dimensions and the actual viewer component: total rendered lines <= H and each line fits width, `capturesViewportInput === true`, Up/Down/page/Home/End change the visible window, offsets clamp on shrink/grow, tiny terminals omit chrome without hiding every body row, and Esc completes. Assert overlay options and viewport-key capture so the fake cannot hide fullscreen routing/layout errors; exercise fullscreen routing through a small real TUI fixture or the existing Pi selector-routing harness if available, without substituting a ScrollView mock. A later status notification must not replace the snapshot. Copy behaviour is covered by the two-renderer hand check; no fake clipboard implementation is added.

No bridge layer changes in this spec. The package never imports `packages/bridge`; `packages/bridge/test/architecture.test.ts` must remain green. Exports used by AIR are UI-independent. No tools are registered, so no `pluginTools` entry is needed. Bundling/loading/switch/advertisement in AIR are tasks of the dependent spec, not implied by adding a workspace package.

## Check in plain Pi
1. `scripts/dev.sh cli-test <worktree>` loads workspace Pi packages; alternatively `pi -e ./packages/run-details`.
2. Run this step in both `tuiMode: fullscreen` (the default) and `tuiMode: regular`. Invoke `/run-details`; compare PID/Node executable and full package/agent/transcript paths. Use Up/Down, PageUp/PageDown and Home/End to reach the last/first report fields; fullscreen must scroll the viewer, not the underlying transcript. Resize to a narrow/short terminal and verify all values remain reachable. Copy a path containing spaces/Unicode using Pi's existing selection/copy in fullscreen (copy-on-select, or its configured explicit-copy action when disabled) and native selection in regular mode; record both actual gestures/results and any wrapping line breaks. While open, trigger an informational status notification from a test extension and confirm the viewer retains its report. Esc closes the overlay/restores focus; invoke again for a fresh snapshot.
3. Launch from a different process cwd/project path where the launcher permits it; verify those labels do not incorrectly coincide. Resume a different session and repeat.
4. Without credentials, verify the command still works without a model response. Repeat with prompt-usage logging disabled/enabled and before any file exists; the command must not create it.
5. Check native Windows, Linux/WSL and macOS when available. Record each actual platform checked and any unavailable platform plainly; simulated probes do not count as a native hand test.

## Scope-cohesion review
A fresh-context reviewer confirmed one independently deployable capability and suggested splitting prompt-usage log resolution because of convention drift. Keep it here: existing log locations are an explicit part of the user's requested report (R5), not a new logger or independently exposed feature. Its resolver is optional/failure-isolated, with a separate test/task; an unavailable log field must not block process/session reporting. The required reuse tables are due-diligence evidence, not implementation work. The separate AIR scope review found no cohesion blockers.

## Risks, compatibility and rollback
OS executable discovery is best effort, especially macOS permissions and Windows CIM availability; explicit unavailable values are accepted, silent hangs are not. Pi may suffix colliding extension command names; use Pi's ordinary collision behaviour, not command takeover. With the inspected dashboard both commands remain distinct. Viewer output is copyable terminal text, is discarded on Esc, and is not persisted across Pi restarts. Selection conventions and soft-wrap copying differ: Pi owns selection/copy in fullscreen, the terminal owns it in regular mode. Document both existing behaviours and observed narrow-width line-break limitations; add no custom clipboard integration. Rollback removes/disables this extension; existing sessions/settings are unaffected. No credential-store access or new dependencies are required beyond existing Pi/Node APIs.

## Docs to update
New package README (load command, fields, viewer navigation/selection/Esc, Pi fullscreen copy-on-select/explicit copy versus regular-mode native selection with no mode restriction, TUI-only guard, no output for `pi -p "/run-details"`, path-sharing caution, UTC prompt-log rollover, settings: none, no new logs); root README layout/interactive commands; `docs/architecture.html` package list and per-package test counts; add a run-details row in the feature-map Summary beside Usage and cost showing CLI support and AIR pending the dependent spec. Do not advertise AIR support before it exists. No bridge behavioural spec change here.

## Implementation Plan
### Phase 1 — Characterize the contract, then deliver interactive diagnostics
Depends on: no implementation phase; user approval and the normal implementation worktree are prerequisites.
Exit gate: all five named test files plus workspace `npm run check` and `npm test` pass. Tests are intentionally red only during the test-first substep, never at a phase/task handoff or a done claim.

1. Add package manifest (`pi.extensions`, `pi-package`, public diagnostics subpath, `check`/`test` scripts) and tsconfig extending the root base. Add failing first tests before behavioural implementation. Use existing workspace/package conventions and update lockfile without installing third-party candidate code.
2. Add `test/diagnostics.test.ts`, `test/parent-process.test.ts` and `test/viewer.test.ts` for process identity, start/uptime, actual versus absent/uncreated/in-memory paths, disabled/configured/uncreated logs, escape safety, live session replacement, all OS success/failure/timeout paths, bounded output and the viewer lifecycle described above. Fake OS probes on any CI host; no network, keys or live model.
3. Implement collector, bounded parent probe and shared formatter with the defined diagnostics subpath contract. Add the fifth test file, `test/prompt-usage-log.test.ts`, driving the real existing writer as described above; no additional production logger, file search, or guessed transcript name.
4. Implement the thin TUI-only guarded command and read-only viewer rather than model-visible/session-persisted messages. Keep existing application behaviour working when the package is absent.
### Phase 2 — Verify and document
Depends on: Phase 1 exit gate passed.
Exit gate: listed docs and capability archive updated, workspace checks still green, implementation reviews completed, and interactive hand-check results recorded (including explicit unavailable platforms) before owner merge approval.

5. Update the listed docs, including explicit AIR/headless exclusions at this stage. Run `npm run check` and `npm test` for the entire workspace; both must pass.
6. Complete implementation reviews and interactive hand checks using the repository process. Record what was actually checked on each platform; no AIR test is requested yet.
7. Archive the added Delta into `.ai/specs/capabilities/run-details.md` as part of implementation, using this dated spec as its source; do not create a capability document during drafting.
