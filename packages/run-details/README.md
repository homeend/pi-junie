# Run details

`/run-details` opens a scrollable, read-only snapshot of the running Pi process, installation, active session and
known logging destinations. It needs no model credentials or login and makes no model or tool request.

## Load in plain Pi

From the repository root, with dependencies installed:

```bash
pi -e ./packages/run-details
```

Then type `/run-details` with no arguments. Nonempty arguments show only `Usage: /run-details`, without collecting
diagnostics. For an isolated development session with all workspace packages:

```bash
scripts/dev.sh cli-test <worktree>
```

This command is **interactive TUI only**: collection and display require both `ctx.mode === "tui"` and
`ctx.hasUI`. RPC (even with a UI), JSON, print and no-UI invocations are unsupported. The extension emits no
diagnostic output for `pi -p "/run-details"`; it is not a headless report/export interface.

## AIR adapter

The bridge now bundles this package and provides its own `/run-details` command using the shared diagnostics
exports, never the TUI handler. It advertises the command only when the bundled integration is available;
`PI_AIR_RUN_DETAILS=0` opts out. Installing the package alone does not provide an AIR command or a new ACP
capability. See the [bridge contract](../bridge/docs/spec.md#34-run-details-command).

AIR receives one assistant-text report with the same groups plus the bridge's version/entry script, isolated
state/agent directories, session metadata path and transcript root. It works before a provider or Pi model
session exists and after session load, without creating a transcript or adding the report to Pi's model history.
Application/wire destinations come from the bridge's startup configuration (the same sink when wire logging is
enabled); file existence is refreshed at invocation. Missing host metadata stays unavailable. Prompt-log writer
configuration uses the bridge's detected Junie Config metadata, not the environment flag alone.

The AIR report includes full local paths, and AIR's normal conversation/wire history may retain it: review before
sharing. This adapter does not enable headless Pi, RPC or JSON diagnostics. Offline bridge tests cover the wire
contract and real package integration; attended AIR rendering and native-platform hand checks remain pending.

## Viewer and copying

- Up/Down move one wrapped line; PageUp/PageDown move one visible body page. These use Pi's configured selection
  bindings. Home/End reach the first/last page.
- The overlay stays within the terminal, hard-wraps full values without dropping spaces, and adjusts after resize.
  Very short terminals omit the title/instructions but retain a report row.
- Esc (or Pi's configured selection-cancel binding) closes it and restores editor focus. Reopening collects a
  fresh snapshot, including the current session after a switch or resume.
- A later informational status notification does not replace the report. Nothing is put into a chat message,
  model context or session entry, and the snapshot is discarded on close.

Both Pi renderers are supported, with no mode restriction or new clipboard code:

- **fullscreen:** use Pi's existing text selection/copy-on-select; when copy-on-select is disabled, use Pi's
  configured explicit-copy action after selecting.
- **regular:** use the terminal's native text selection and copy gesture.

Selection and copying belong to Pi or the terminal, not this extension. Soft-wrapped paths may acquire line
breaks when copied, depending on renderer and terminal; inspect the pasted result before using it. Actual
clipboard gestures and narrow-width copying still need the two-renderer hand check described in the
[implementation spec](../../.ai/specs/2026-11-27-interactive-run-details-plugin.md#check-in-plain-pi); unit tests
are not clipboard verification.

## Report fields

The heading is `Pi-junie run details`, followed by these groups in order:

| Group | Fields |
| --- | --- |
| Process | PID, parent PID, best-effort parent executable (never its command arguments), estimated UTC ISO start time, uptime in integer milliseconds, platform, architecture |
| Runtime | Node version/executable, loaded Pi version, diagnostic-package version/location, Pi CLI version and verified entry-script path |
| Locations | Process working directory, session project path, actual active Pi agent directory |
| Session | Current session ID, actual transcript file and containing directory |
| Logs | Application log, ACP wire log, optional Junie prompt usage log |

Missing facts remain explicit: `unavailable`, `not created yet`, `in-memory` or `not applicable`. A reserved
transcript filename is not called an existing file, and no guessed transcript name is constructed. The transcript
directory is its containing path, not a claim that the directory already exists. Start time is an estimate from
one wall-clock/uptime sample, not an OS-verified timestamp.

Parent executable discovery uses `/proc` on Linux/WSL, a shell-free `ps` query on macOS, or PowerShell/CIM's
`ExecutablePath` on Windows. The total probe budget is at most two seconds; denied permissions, missing utilities,
ambiguous output or timeouts yield `unavailable` without preventing the rest of the report. Simulated tests cover
all three OS branches; native Windows/macOS discovery and attended viewer behaviour are not established by them.

## Logging truth

The command describes known configuration and file metadata; it never creates or opens a log to make a displayed
path exist, scans log directories, or claims that a configured destination has an active writer.

The following defaults describe the plain-Pi adapter; AIR supplies its own host metadata as described above.

- Application log: `unavailable (not exposed by this host)` in plain Pi.
- ACP wire log: `not applicable (CLI)`. Inheriting `PI_AIR_LOG` does not turn it into a CLI logger.
- Prompt usage log: `disabled` unless the trimmed, case-insensitive value of `JUNIE_LOG_PROMPT_USAGE` is `true`.
  When enabled, report the existing Junie convention:
  `<effective JUNIE_HOME>/logs/log-prompt-<UTC date>-pid-<PID>.log`, plus `exists`, `not created yet` or
  `existence unavailable`, and always `writer status unavailable` in CLI. This does not prove that Junie Config's
  writer is loaded or writing. `JUNIE_HOME` is trimmed, defaults to `~/.junie`, and a relative override is resolved
  against the process working directory; the report displays the full resolved path.

At UTC midnight the configured prompt-log path changes to today's date even if yesterday's file exists. No
historical files are searched. Enabling logging is an existing Junie Config feature, not a side effect of
`/run-details`; diagnostics alone create no logs or directories.

## Privacy and state

**The report shows full local paths**, which may disclose usernames, project names and directory structure.
Review it before sharing or pasting it elsewhere. Control characters (including terminal escapes and invisible
formatting characters) are displayed as visible escapes. No environment/argument dump, keys, headers, prompts,
transcript contents or log contents are included. Only the optional verified CLI entry-script path is selected
from the process arguments; parent command arguments are never queried.

Settings: none in this package. The collector creates no diagnostic files, new logs, saved reports, session
entries, configuration changes, network requests or working-directory changes. Closing the plain-Pi viewer
removes its transient snapshot. AIR may retain its ordinary rendered assistant response in local history/logging,
not Pi's model transcript. Disabling or removing the extension leaves existing sessions and settings untouched.

## Shared helpers and tests

`pi-junie-run-details/diagnostics` exports the UI-independent collector, text/Markdown formatter, process sampler,
prompt-log resolver and their types. Adapters supply only metadata they own; the package imports no bridge code.
See [the approved contract](../../.ai/specs/2026-11-27-interactive-run-details-plugin.md#public-diagnostics-export-contract)
and [source](src/diagnostics.ts).

```bash
npm run check --workspace pi-junie-run-details
npm test --workspace pi-junie-run-details
```

The five test files cover command guards/no model or diagnostic writes, stable and escaped output, session/log
states, cross-platform probe failure/timeout paths, bounded scrolling/resizing and real Pi fullscreen key routing.
The prompt-log test invokes the existing Junie Config writer and compares its actual filenames, including UTC
rollover; test-generated logs are cleaned up. These offline tests do not replace attended fullscreen/regular
selection/copy checks or native checks on unavailable platforms.
