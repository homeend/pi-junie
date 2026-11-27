# Capability: run-details

Source: [Interactive run-details diagnostics plugin](../2026-11-27-interactive-run-details-plugin.md), approved
2026-11-27. The added Delta below is archived during implementation; the dated spec retains the canonical
R1–R9 requirements, public diagnostics contract and hand-check procedure.

Scope at this stage: interactive plain Pi only. No headless/RPC/JSON output or new ACP capability is introduced.
AIR's front end remains pending the dependent spec `.ai/specs/2026-11-27-air-run-details-command.md` (not included
in this branch). This archive describes requirements, not hand-check results.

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
