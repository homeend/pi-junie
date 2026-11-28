# Capability: run-details

Sources:
- [Interactive run-details diagnostics plugin](../2026-11-27-interactive-run-details-plugin.md), approved
  2026-11-27: canonical shared R1–R8, CLI-only R9, public diagnostics contract and interactive hand check.
- [AIR run-details command](../2026-11-27-air-run-details-command.md), approved 2026-11-27: AIR adapter A1–A5,
  shared R1–R8 on AIR, wire contract and AIR hand check.

Scope: interactive plain Pi viewer plus AIR's bridge-owned assistant-text command, using the same collector and
formatter. No headless Pi/RPC/JSON diagnostic interface or new ACP capability string is introduced. The Deltas
below are archived during implementation; this records requirements, not review verdicts, hand-check results
or owner merge approval. AIR rendering/native-platform hand checks remain pending.

## Interactive Delta — 2026-11-27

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

## AIR Delta — 2026-11-27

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
