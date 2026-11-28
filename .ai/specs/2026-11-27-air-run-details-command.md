# AIR run-details command
Status: implemented
Depends on: .ai/specs/2026-11-27-interactive-run-details-plugin.md
Supersedes: .ai/specs/2026-11-26-run-details-command.md

## TLDR
Advertise and handle `/run-details` in AIR/ACP, with the same shared diagnostic report as interactive Pi and additional bridge/session/logging metadata. Handle it before provider/model validation without creating a Pi model session. This replaces the earlier AIR-only spec, whose implemented status is not supported by this checkout's code; it adds no headless runner or logging infrastructure.

## Type of change
Bridge change. The new Pi package is delivered by the dependency; this spec adds only its AIR adapter/loading and bridge-owned metadata.

## Surfaces
Surfaces: AIR only.

The full feature's interactive CLI UI and no-headless decision are specified in the dependency. Its R1–R8 apply here with the AIR tag; R9 is CLI-only. This spec does not enable headless Pi diagnostics, expose a generic extension-command front end, or change the CLI command.

## Prior spec drift
- `.ai/specs/2026-11-26-run-details-command.md`, Status/Requirements/Design: marked implemented and describes AIR advertisement/early dispatch. Current `packages/bridge/src/pi/backend.ts:886–899` advertises new/plan/compact/stats/skills only; `:1248–1289` handles compact/stats then validates a model. There is no run-details handler or dedicated test in this checkout. The old spec's implemented-status commit changes the spec, not the implementation. Treat source as current truth, not a bugfix to an existing command.
- The old spec repeats session cwd as both Working directory and Project path; the approved scope now distinguishes process cwd from project cwd (shared R4).
- The old spec suggests possible later headless exposure and guessed log locations. The user explicitly excluded headless support and new log/latch infrastructure. This spec plus its dependency replace the old intended design in full; keep the old document as history with a superseding annotation only.

## Requirements
Use shared R1–R8 from `.ai/specs/2026-11-27-interactive-run-details-plugin.md`, without renumbering or duplicating that list. Additional AIR-only requirements:

| ID | Surface | Requirement |
| --- | --- | --- |
| A1 | AIR | Include `{name: "run-details", kind: "builtin"}` in the bridge command source and advertise it through ordinary `available_commands_update` only when the bundled diagnostics integration is enabled/present. No alias, argument hint or custom AIR capability string. |
| A2 | AIR | Recognized invocation returns one complete assistant-text report and `stopReason: "end_turn"`; no tool events, model request, login prerequisite, Pi-session creation, title generation or diagnostic transcript entry. Works before the first model turn and after session load. |
| A3 | AIR | Supply bridge version/entry location, isolated Pi agent directory, bridge state directory, session metadata path and actual transcript state/path from the bridge's active session/store. Do not initialize a transcript or infer its filename for this command. |
| A4 | AIR | Supply application/wire logging metadata from the actual logger/transport configuration captured by `main.ts`, not from a fresh read of possibly changed environment variables. Wire logging shares the application destination when enabled; otherwise show disabled. No fictitious separate ACP wire-log file. |
| A5 | AIR | Default-bundle the package with `PI_AIR_RUN_DETAILS=0` as the standard opt-out. When omitted/disabled, remove the command from advertisement/recognized builtins; keep Pi's normal handling of unrelated text unchanged. |

## Source of behaviour and reuse decision
The dependency owns process collection, optional OS discovery, safety rules, prompt-usage path convention and formatting. Reuse its named UI-independent exports directly; do not copy helpers into the bridge or invoke the extension's TUI viewer handler. The bridge owns only its version, state/session facts, command mapping and actual logger/transport metadata. No new third-party adoption is involved here. The underlying core/candidate coverage, alternative costs and independent challenger's findings are recorded in the dependency; this spec only concerns presentation/integration of those diagnostics in AIR.

## Wire contract and evidence
Existing fixture: `packages/bridge/test/fixtures/junie-hello.json` derives from a Junie ↔ AIR recording and already contains the feature's command/response:
- Command advertisement near lines 1234–1235: the `run-details` entry in `available_commands_update`.
- Prompt near line 227: ordinary `session/prompt` with `/run-details` text.
- Assistant reply near line 2467: `agent_message_chunk`, Markdown heading and labelled process diagnostics. The fixture's recorded response truncates at Project path; do not claim it establishes our session/log fields or copy its Java/JAR labels.
- General slash-command presentation: `docs/acp-air-communication.md`, “Command and skill invocation.” No dedicated dialog, extension method or capability gate is needed for an ordinary textual command.

The new adapter emits normal `session/update`/`agent_message_chunk` with a text content block and answers the original prompt with `{"stopReason":"end_turn"}`. Heading is `Pi-junie run details`, followed by the shared report groups/labels with escaped full paths. Argument errors return usage as assistant text without probing. ACP stdout remains newline-delimited protocol JSON only; never `console.log` or print the report outside the ACP sink.

Use the existing redacted fixture as source evidence; build a focused replay from its already-sanitized command/prompt/response sequence rather than requiring a new raw recording or copying user paths. Keep only the contract assertions relevant to this command and use synthetic diagnostic values. A fresh recording is not a prerequisite: the fixture establishes the advertisement/invocation/text-result shape. Actual report rendering still needs the AIR hand check below.

## Architecture and integration
### Loading and availability
- Add `"pi-junie-run-details": "*"` to `packages/bridge/package.json` and update the lockfile. Add the dependency package directory to `main.ts`'s `bundledPlugins`, subject to `PI_AIR_RUN_DETAILS !== "0"`. Preserve the existing Junie Config/Cost entries and plugin opt-outs. A static helper import requires the installed workspace dependency; bundling is the independent command availability switch.
- Availability means package name `pi-junie-run-details` was found in the backend's `this.plugins` via existing successful bundled-plugin detection/metadata, like the Junie Cost gate. Neither installation alone nor the environment flag alone enables advertisement. Do not confuse an installed-but-disabled or unreadable bundled manifest with available functionality. No tools are registered by this plugin; `pluginTools` requires no new tool name. Add an assertion proving that the existing tool set is unchanged.
- `commands()` adds run-details immediately after `stats`, with description `Show process, session and logging details`, when available. A narrow backend accessor may expose diagnostics availability, bridge paths and existing plugin metadata. Keep it independent of model/provider readiness. During an active turn, `steer()` gives this builtin the existing busy response, as for `/stats`; do not launch a concurrent probe.
- The shared collector/formatter and `sampleRunDetailsProcess`/`resolvePromptUsageLog` come from `pi-junie-run-details/diagnostics`, not from its TUI entrypoint. Use the dependency's exact Host/LogInfo/Snapshot contracts. Add optional `PiBackendOptions.runDetailsDeps?: Partial<RunDetailsDeps>` for deterministic clock/process/probe/file-status test overrides; production uses shared defaults and one sampled date/PID per report. The extension is bundled to follow workspace loading/opt-out conventions; its `ctx.mode === "tui" && ctx.hasUI` guard remains intact. Do not send an AIR command through `pi.prompt('/run-details')` or rely on lazy extension initialization.
- No new entry in `src/compat/features.ts`: run-details has no AIR capability string. Verify the current capability registry remains honest/unchanged; presence is communicated by the ordinary command list. Do not invent a capability just for this command.

### Early command handling and session locations
Handle the builtin beside `/stats`, before `currentModel`/`resolveModel` validation and before `createPiSession`. Use the session's current in-memory metadata plus read-only store lookup. The command should not need a model even if no provider has ever been bound.

Actual locations:
- Process cwd: `process.cwd()`; project path: this session's cwd, not the process launch directory.
- Bridge state and isolated agent directory: the backend's effective state directory and existing `agentDir`, respecting overrides. Do not use global `getAgentDir()` for the AIR session's isolated state.
- Session ID/metadata path: current metadata ID and the path used by `SessionStore` (`<effective-state>/sessions/<id>.json`), ideally via a read-only accessor owned by the store.
- Live Pi session: obtain its actual `sessionManager.getSessionFile/getSessionDir` without mutating it, then use a metadata-only stat to distinguish a real file from a path reserved but not yet written. Missing file means `not created yet`; unreadable existence means unavailable. Loaded/lazy session: use existing read-only lookup in `src/pi/session-store.ts` (`SessionManager.findById` / existing transcript header lookup), never `PiSessionStore.piSessionManager()`, which can create a session. Also do not reuse `openPiTranscript()` or `SessionManager.open()`: opening may migrate/rewrite an existing transcript. Add a path-only read accessor if needed, including a resumed session whose project cwd differs from its stored transcript header.
- No existing transcript: show `Transcript file: not created yet` and the existing transcript-root directory, explicitly a root and not a claimed per-session directory. Do not create a JSONL file or Pi session. If the project cwd has changed after loading, return the actual existing transcript path, not a guessed new one.
- Diagnostic package location/version comes from the shared package. Bridge version uses its configured runtime version and entry location from the actual composition root; do not report the diagnostics package's version as the bridge version.

### Actual logging metadata
`main.ts` currently captures `LOG_FILE` and `WIRE` at startup, and uses the same sink for app/wire output (`src/main.ts:21–30,88–108`). Add a side-effect-free helper in `src/pi/run-details-host.ts`, `describeRunDetailsStartup({ logFile, wireEnabled, processCwd, runDetailsFlag, packageDirectory })`, returning immutable application/wire `LogInfo` descriptions and the optional bundled package directory (`undefined` only when opt-out equals `"0"`). It receives the exact already-captured logger/transport values from `main.ts`; it does not enumerate/read the environment or initialize a logger. Test the helper directly rather than importing `main.ts`, which mutates stdout/signals and starts ACP. `main.ts` must use its result both for the diagnostics backend option and package bundling. File existence is refreshed at invocation through the shared collector's file-status dependency, not frozen at startup.

Pass these small explicit immutable descriptions into `PiBackend`:
- Application destination: resolved full `PI_AIR_LOG` path as used by the sink, otherwise `stderr`. If configuration accepts a relative path, describe its actual process-cwd resolution without changing where the logger writes.
- ACP wire destination: same destination plus `enabled`, or `disabled` for `PI_AIR_WIRE=0`. Never infer a different filename.
- A configured file's existence is only an existence check; do not open it, create it or claim exclusive ownership/active writes merely because it exists.
- Prompt-usage metadata follows the dependency's resolver and existing Junie Config behaviour, with its configured/enabled/not-created/unknown-writer distinctions. Use actual loaded plugin metadata to say whether Junie Config is present; do not present flag-only configuration as proof of a writer.

Missing injected logger metadata in a test/custom embedding means `unavailable (not supplied by host)`, not a guessed `stderr` destination. The composition root supplies the truthful default in production. No config, log, transcript, latch or process-registry file is created by diagnostics; normal ACP/AIR logging of a response can continue as before.

### Layer boundaries and persistence
`src/pi/backend.ts` integrates the package; `src/pi/session-store.ts` may gain read-only path accessors; `src/main.ts` owns loading and logger metadata. Existing neutral `CommandInfo` and text-event types already cross into ACP. No new cross-layer event or direct ACP↔Pi imports are needed; `src/core`, `src/acp` and standalone `src/compat` should not need changes. Keep `test/architecture.test.ts` passing. The diagnostics package never imports the bridge.

Do not append diagnostic custom messages to Pi's model transcript. AIR may store the ordinary rendered assistant response as part of its normal local conversation history; full-path disclosure is intentional and should be mentioned in documentation before sharing reports. No persistent entities, migrations or new stores are introduced.

## Delta
### Capability: run-details
#### ADDED Requirement: AIR diagnostic command advertisement
The system SHALL advertise A1/A5 only when the loaded diagnostics integration can fulfil shared R1–R8.
##### Scenario: Package enabled or disabled
- WHEN the bridge publishes available commands with a valid enabled bundled package
- THEN run-details is present; with `PI_AIR_RUN_DETAILS=0` or no valid package it is absent and no diagnostic capability is invented.

#### ADDED Requirement: Provider-independent AIR report
The system SHALL fulfil A2–A4 and shared R1–R8 through ordinary ACP assistant text.
##### Scenario: Before a first model turn
- WHEN AIR invokes `/run-details` in a new session with no bound provider
- THEN it receives the report and end-turn result, without a model/tool request or a created Pi transcript.
##### Scenario: Loaded session, separated paths and shared logging sink
- WHEN AIR invokes the command after loading a session, with process cwd distinct from project cwd and an explicitly configured application/wire destination
- THEN the report names the actual current/stored session paths separately from process cwd, shows that same logger destination for enabled wire logging, and performs no diagnostic writes.
##### Scenario: Optional data unavailable
- WHEN parent lookup fails or logger metadata is not supplied
- THEN the report retains the shared fields and explicit unavailable values rather than failing or inventing paths.
##### Scenario: Command arguments
- WHEN AIR invokes `/run-details unexpected`
- THEN it receives usage and end-turn without model requests or diagnostic probes.

This adds a new command; it does not claim that a shipped implementation of the old spec is being modified. Existing unrelated command/provider behaviour must remain covered by regression tests.

## First tests
1. `packages/bridge/test/run-details-replay.test.ts`: focused replay based on the recorded Junie fixture. Assert command advertisement, `/run-details` decoding, one assistant text report and `end_turn`, with no tool lifecycle events. Use the existing replay harness with deterministic diagnostics, then a real-backend variant so a FakeBackend response alone cannot make this pass.
2. `packages/bridge/test/run-details.test.ts`: real PiBackend, bundled package enabled, no bound providers; assert the shared report, zero fake-proxy model requests and no created Pi session/JSONL transcript. Cover loaded/live/new sessions, actual isolated paths, changed project cwd, clock/parent fallback, nonempty args, disabled/unavailable integration and injected logger metadata.
3. Cross-package test in that file: load the actual workspace package through `bundledPlugins`, assert the command works through the bridge without calling the TUI handler, and compare shared field labels/normalized values with the package collector output. Assert no run-details tool was added to active tools.
4. `packages/bridge/test/run-details-host.test.ts` directly imports the pure `src/pi/run-details-host.ts` helper (never `main.ts`) and checks the captured logger/transport values, relative log-file resolution, `stderr`, wire-disabled and package opt-out return values. Real-backend tests inject the returned descriptions and assert their rendering plus file-existence refresh; review checks that `main.ts` wires the helper result into both options and bundle list. Model calls, when exercised by unrelated regression cases, go only to `test/fake-proxy.ts`.
5. Keep `test/pi-bridge.test.ts`'s existing real-backend `junie-hello` replay without bundled plugins unchanged: run-details remains ordinary model text there (two fake-proxy POSTs/two end-turns). This proves static installation/environment alone does not turn on the command. Add enabled-bundle coverage separately, plus busy-turn and argument tests. Use `runDetailsDeps` to freeze clock/process/parent/file results in real-backend tests; do not mock away the shared collector.

All recorded sample paths, IDs and values in new fixtures are synthetic/redacted. Do not copy raw user paths/headers/tokens from `acp-examples/` or the user's example.

## Check in AIR
1. Prerequisite: dependency merged and marked implemented; both workspace checks and implementation reviews passed for this branch. Prepare the worktree using `scripts/dev.sh air-test <worktree>`; Windows AIR/WSL setup uses the existing `scripts/dev.sh win-test <worktree>` handoff.
2. Open a new AIR chat and discover `/run-details` in the command list. Invoke before the first model turn; test no-provider state if AIR allows opening such a chat. Otherwise record that hand-test limitation and rely on the automated no-provider test, not a false claim of manual coverage.
3. Verify `Pi-junie run details`, PID/parent/runtime/package information, distinct process/project paths, isolated agent/state locations and metadata ID/path. No Java/JVM/JAR labels. A never-prompted session says transcript not created yet and has no new JSONL solely due to this command.
4. After a normal turn, invoke again; verify the actual transcript path. Reload/resume a session and repeat, including a project-cwd change where supported.
5. With an existing configured log destination, verify application/wire fields describe the same sink. Repeat with `PI_AIR_WIRE=0` and stderr default; no new log is created by diagnostics. Check prompt-usage configured/uncreated/disabled wording against the existing writer configuration.
6. Launch with `PI_AIR_RUN_DETAILS=0`; command is not advertised. Do not test disabled text as though it remains a diagnostic command.
7. Check Windows, Linux/WSL and macOS where available; record actual hosts and unavailable hosts. Full paths with spaces remain copyable. Parent discovery failures are explicit and do not break the rest of the report.

There is no new plain-Pi feature in this spec. Run the dependency package's interactive regression tests, but do not claim CLI/AIR behaviour is interchangeable or send the user to headless Pi.

## Risks, compatibility and rollback
The largest risks are duplicate field/path logic, creating a transcript during lookup, stale log environment assumptions, and resolving a model before dispatch. Direct shared-helper reuse, read-only store accessors and no-provider/no-transcript tests address them. ACP shapes are additive and existing clients can ignore the new command. Disabling the new integration restores the old command list without data migration; normal unknown-text behaviour remains unchanged. No wire capability is claimed beyond the existing text/command mechanism.

## Docs to update
Update the dependency's newly added run-details row in `docs/air-pi-feature-map.md` (Summary, beside Usage and cost) with actual AIR support and the CLI/plugin/AIR split and no-headless scope. No row exists on the pre-dependency baseline; add one at that location if it is still missing, rather than assuming it already exists. Add command/output rules in `packages/bridge/docs/spec.md`; update root README command list and `PI_AIR_RUN_DETAILS=0` opt-out; update `docs/acp-air-communication.md` only if verified bridge-specific mapping needs a note, without changing its recorded Junie reference. The superseding annotation in the historical spec is documentation provenance, not proof this implementation has landed.

## Implementation Plan
### Phase 1 — Freeze the wire-facing expectations and integrate
Depends on: dependency merged/marked implemented, user approval and implementation worktree prepared.
Exit gate: all new replay/backend/host tests and unchanged regressions pass, together with workspace `npm run check` and `npm test`. Test-first substeps may start red; never hand off or mark a phase complete while tests fail.

1. Confirm the dependency is merged/implemented before approval/start (the feature script enforces the dependency). Read the existing sanitized fixture and add the focused replay plus real-backend failing tests listed above before implementation; no new user recording is needed for the established text contract.
2. Add immutable host/logger descriptions via the pure startup helper, optional `runDetailsDeps`, and read-only store/path accessors; exercise them without creating/opening a Pi session/transcript. Add the workspace package dependency, default package bundling and its opt-out, preserving plugin/tool behaviour and the unbundled replay regression.
3. Add availability-gated command advertisement and early command dispatch through the shared collector/formatter. No duplicated process/path formatter or model/provider lookup. Ensure all new tests pass, including the actual-loaded-package integration test.
### Phase 2 — Verify, document and hand off
Depends on: Phase 1 exit gate passed.
Exit gate: listed docs/capability archive updated, workspace checks green, reviews passed and actual AIR hand-check results recorded (with unavailable hosts explicit) before owner merge approval.

4. Update the listed docs without overstating support. Run `npm run check` and `npm test` for the whole workspace, including architecture/replay tests; both must pass.
5. Complete two implementation reviews and AIR handoff via repository process. Record platform/manual-test limits. Owner decides merge; never merge or push automatically.
6. Archive the added AIR Delta into `.ai/specs/capabilities/run-details.md`, preserving the dependency's interactive requirements and adding this dated source for AIR; do not create or alter the capability document during drafting.
