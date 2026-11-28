# Run details command (/run-details)

Status: implemented

> Superseded by [Interactive run-details diagnostics plugin](2026-11-27-interactive-run-details-plugin.md)
> and [AIR run-details command](2026-11-27-air-run-details-command.md). Kept unchanged below as history: the
> historical implemented marker did not correspond to a handler in the audited checkout. It is not evidence
> of shipped behaviour. The replacement specs own the current contract and explicitly exclude headless Pi
> diagnostics; the old heading, duplicated cwd fields, guessed paths and future headless scope below do not apply.

Type: Bridge change (packages/bridge)

## Summary

Add a new chat command /run-details that prints a human‑readable report of the current bridge process and session — analogous to Junie’s Kotlin "Junie run details" — and works in AIR now and, when the headless runner exists, in CLI. The command is read‑only and must not invoke a model request.

## Surfaces (table)

| Surface | How it runs | Its UI | Its Pi folder | Hand test |
| --- | --- | --- | --- | --- |
| AIR | bridge (`bin/pi-air`) | Bridge command /run-details (Junie bullet format) | `~/.pi/pi-junie/agent` (isolated) | Open a chat → type /run-details → verify all fields and paths |
| Plain Pi, headless (pi-junie run) | not implemented yet (see `docs/eval-parity-plan.md` §3.2) | none; task is "/run-details" | same bridge store when implemented | Pending the headless runner spec |
| Plain Pi, interactive | `pi` | not supported | user’s `~/.pi/agent` | — |

After this spec: works in AIR; nothing to try headless until the headless runner spec lands (this spec’s headless acceptance moves to that spec).

## Requirements (tagged by surface)

- R1 [AIR] Provide a textual report when the user invokes /run-details; completes the turn without any model call. [CLI pending runner]
- R2 [AIR] Include PID and parent PID; include the parent command when available. [CLI pending runner]
- R3 [AIR] Include process start timestamp (ISO 8601) and uptime. [CLI pending runner]
- R4 [AIR] Include versions: pi-junie version, Pi SDK version, Node.js version. [CLI pending runner]
- R5 [AIR] Include process executable path (node) and working directory (session cwd); print project path explicitly (same as cwd). [CLI pending runner]
- R6 [AIR] Include Junie home path (JUNIE_HOME or default ~/.junie). [CLI pending runner]
- R7 [AIR] Include session ID and bridge session store paths: stateDir, session meta file, Pi transcript file if present. [CLI pending runner]
- R8 [AIR] Include detected plugins with versions and whether subagents are available; include subagent transcripts dir when set (PI_CODING_AGENT_SESSION_DIR). [CLI pending runner]
- R9 [AIR] Include application log file paths if configured; when JUNIE_LOG_PROMPT_USAGE=true, include the prompt‑usage log path for this PID and whether it exists. [CLI pending runner]
- R10 [AIR] No network; cross‑platform (Windows/macOS/Linux) with OS‑conditional fields (parent command may be unknown on some platforms). [CLI pending runner]
- R11 [AIR] Output matches Junie’s bullet format and labels (title "Junie run details"); omit JVM/Java/JAR fields, replace with plugin list and bridge store paths. [CLI pending runner]

## Wire contract (source evidence)

- Fixtures: `packages/bridge/test/fixtures/junie-hello.json`, `packages/bridge/test/fixtures/junie-multi-session.json` include:
  - A command entry `{ "name": "run-details", "description": "Show this Junie process, session, and log locations" }`.
  - A prompt `/run-details`.
  - A reply chunk with phase `final_answer` whose text starts with `## Junie run details` and bullet lines `- Label: \`value\``. The fixture is truncated after "Project path"; later fields (Junie home, session, logs, log instance ID) are not visible in this fixture and remain unverified here.
- Bridge will adopt this format exactly (heading and bullet list; backticked values), without aliases (Junie’s fixtures show none).

## Reuse decision

- Candidates
  - Pi core: No run-details command exists (bridge already codes /stats itself).
  - Third‑party plugins: None obviously provide this; even if one did, plugin commands have no AIR front end, so the bridge would still need to expose a command.
- Options
  - 0) Pi core or client already do it — Rejected: no such command/UI.
  - 1–2) Plugin settings or adopt as‑is — No suitable candidate.
  - 3–5) Add‑on, upstream change, local copy — Not applicable.
  - 6) Our own plugin — Possible but would still require a bridge command; higher complexity for no gain in AIR.
  - 7) Build nothing — Rejected; required capability.
- Recommendation: Implement as a bridge command so one implementation covers AIR, and add headless parity when the runner spec lands.
- Challenger notes addressed: prove no model calls; record plugin search; define cross‑platform and redaction; decide on logs; set exact labels and optional‑field rendering.

## Design

- Command wiring
  - Add a new command descriptor next to /stats in `packages/bridge/src/pi/backend.ts::commands()`: name "run-details", kind "builtin" (no aliases).
  - Handle it in `runPrompt()` like /stats: enter command phase, compute the bullet list, emit one text delta, `stop=end_turn`.
- Output format (exact labels and bullet format)
  - Heading: `## Junie run details`.
  - Bullet lines (values in backticks):
    - `- PID: \`<pid>\``
    - `- Parent PID: \`<ppid>\``
    - `- Parent command: \`<path>\`` (Linux only via `/proc/<ppid>/exe` or argv[0] from `/proc/<ppid>/cmdline`; otherwise the line is `- Parent command: \`unknown\``)
    - `- Process started: \`<ISO8601>\`` (computed as new Date(Date.now() - process.uptime()*1000).toISOString())
    - `- Uptime: \`<ms>ms\``
    - `- Version: \`pi-junie <bridgeVersion>; Pi <PI_VERSION>; Node <process.version>\``
    - `- Process executable: \`<process.execPath>\``
    - `- Working directory: \`<session.cwd>\``
    - `- Project path: \`<session.cwd>\``
    - `- Junie home: \`<JUNIE_HOME or ~/.junie>\``
    - `- Session ID: \`<session.id>\``
    - `- State dir: \`<stateDir>\``
    - `- Session meta file: \`<stateDir>/sessions/<id>.json\``
    - `- Pi transcript: \`<stateDir>/sessions/pi/<file>.jsonl\`` (if exists; else omit the line)
    - `- Log instance ID: \`pid-<pid>\``
    - `- Bridge log: \`<PI_AIR_LOG or stderr>\``
    - `- Prompt-usage log: \`<path>\`` (when `JUNIE_LOG_PROMPT_USAGE=true`; path uses today’s UTC date at render time and this PID; append ` (exists)`/` (missing)`)
    - `- Subagents transcript directory: \`<PI_CODING_AGENT_SESSION_DIR>\`` (if set)
    - `- Subagents available: \`<yes|no>\``
    - `- Plugins: \`name@version, ...\``
- Data sources and semantics
  - Parent command: do not shell out; Linux `/proc` only; on macOS/Windows print `unknown`.
  - Start time and uptime share the same anchor (`process.uptime()`), ensuring consistency.
  - Session/store paths: via `SessionStore`; transcript existence via `SessionManager.findById`/header read.
  - Bridge log: via `PI_AIR_LOG` (plumbed from `main.ts` into the backend) or literal `stderr`.
  - Prompt‑usage log path: duplicate the junie-config naming pattern inside the bridge (no cross‑package change) and add a drift test that fails on drift.
- Redaction and safety
  - Parent command path only; never print argv beyond argv[0]; never dump environment or any log contents.
- Headless (future spec)
  - When `pi-junie run` lands: ensure the same handler path returns the identical text without a model call.
- No network guarantee
  - The handler must not touch discovery or any provider/model route and must not call the model runtime.

## Tasks

1) Tests first
   - `packages/bridge/test/pi-backend.test.ts`: open a session, invoke `/run-details`, assert one assistant message, zero model/tool calls, and snapshot the heading + bullet labels with normalized values.
   - Fixture replay assertion: headings and bullet prefix match the Junie fixtures where visible.
   - Drift test: load `junie-config` with `JUNIE_LOG_PROMPT_USAGE=true` and a temp `JUNIE_HOME`, trigger one settle, and compare the log file the plugin writes (for this PID, today’s UTC date) to the bridge helper’s computed path.
2) Implementation in backend
   - Add the command descriptor and handler in `packages/bridge/src/pi/backend.ts`.
   - Pass `PI_AIR_LOG` from `packages/bridge/src/main.ts` into the backend options so it can be displayed.
   - Implement Linux `/proc` read (optional), argv[0] fallback, and cross‑platform `unknown`.
3) Docs
   - `packages/bridge/docs/spec.md` (Commands): add `/run-details`.
   - `README.md`: add `/run-details` to the command list.
   - `docs/air-pi-feature-map.md`: add a note that this is a bridge chat command (non‑contract feature).
4) Hand test in AIR
   - `scripts/dev.sh air-test <worktree>` → type `/run-details` → verify bullets and all expected paths/flags; repeat with `JUNIE_LOG_PROMPT_USAGE=true`.

## Check in AIR

- Start the agent with `scripts/dev.sh air-test <worktree>`.
- In a chat, type `/run-details`.
- Verify heading and bullets; confirm paths: `stateDir`, session meta file and (when a prompt was sent earlier) the transcript path; confirm bridge log path; confirm plugins and subagent flags; confirm prompt‑usage log presence marker when `JUNIE_LOG_PROMPT_USAGE=true`.

## Acceptance checks

- A1 [AIR] Typing /run-details completes the turn with a single assistant message and no tool/model calls.
- A2 [AIR] Output includes every R2–R9 field with platform‑appropriate omissions (e.g., Parent command on macOS/Windows shows `unknown`).
- A3 [AIR] When `JUNIE_LOG_PROMPT_USAGE=true`, the prompt‑usage log path shown uses today’s UTC date and this PID, and the existence marker matches the filesystem.
- A4 [Wire] Heading and bullet format match the Junie fixtures (within their visible subset).

## Layers and capability

- Layers: `packages/bridge/src/pi/backend.ts` only; core types unchanged. No ACP change. `compat/features.ts` unchanged. `main.ts` plumbs `PI_AIR_LOG` into the backend for display.

## Risks

- Cross‑platform differences limit parent command availability — mitigated by `unknown` fallback and optional line.
- Report might expose sensitive path components — mitigated by never printing argv args or env, and by not dumping logs.
- Test flakiness from PIDs/times/paths — normalized in tests; assert exact values only for controlled inputs.

## Open questions

- None.
