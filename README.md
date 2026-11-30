# pi-junie

Pi as an ACP agent for JetBrains AIR, and the Pi plugins it uses. An npm workspace: each package lives in
`packages/`, the root is not a Pi package.

Docs:
- [docs/development.md](docs/development.md): developing pi-junie with agents: the flow for a feature and `scripts/dev.sh setup` (not needed to use the agent)
- [docs/architecture.html](docs/architecture.html): the architecture as it is now, in one page (open it in a browser)
- [docs/overview.html](docs/overview.html): the whole approach in one page (open it in a browser)
- [packages/bridge/docs/spec.md](packages/bridge/docs/spec.md): design and behaviour of the bridge, kept current
- [docs/eval-parity-plan.md](docs/eval-parity-plan.md): plan to run pi-junie headless with Junie's eval configuration (proposal)
- [docs/air-pi-feature-map.md](docs/air-pi-feature-map.md): each AIR feature, and whether Pi core, a Pi plugin or the bridge provides it
- [docs/junie-proxy-triage.md](docs/junie-proxy-triage.md): how Junie calls LLMs through AIR's proxy
- [docs/gap-analysis.md](docs/gap-analysis.md): the first gap analysis (2026-11-17 snapshot)

## Pi in AIR

The agent is registered in `~/.jetbrains/acp.json` as `pi-junie`. A backup of the original file is at
`~/.jetbrains/acp.json.bak-pi-junie`.

```json
"pi-junie": { "command": "<repo>/bin/pi-air", "args": [], "env": {} }
```

Pick **pi-junie** in AIR. AIR configures its proxy through `providers/set`. The model picker then shows Junie's
Default group (Lite / Normal / Hard / Frontier) and the models discovered for the anthropic, openai, google and
ingrazzio (Junie Lite) slots. Each chat is a full Pi coding session: tools gated by Brave Mode, client MCP servers,
skills and commands, sessions that can be listed, reopened and resumed, and the AIR features in the docs.

Optional Pi plugins add features. Install them with Pi itself, then restart the agent; the welcome message of a
new chat says which ones were found:

```bash
pi install npm:@tintinweb/pi-subagents   # subagents as AIR child sessions
pi install npm:@juicesharp/rpiv-todo     # todo list as AIR's plan / Todo dock
pi install npm:@narumitw/pi-plan-mode    # plan mode with Junie's plan review
pi install npm:pi-web-access             # web search and fetch
```

Built in, no install: Junie Cost (`packages/junie-cost`, a copy of junie-pi's package). It cuts long tool output
(with a cheap-model summary of big `bash` output and the full log next to the session), thins old tool results when
that beats re-caching the prompt, builds `/compact` summaries from a task journal, and fixes millisecond `bash`
timeouts. Its Eco mode still needs Pi's `jetbrains-ai` provider, which bridge sessions do not have, so it stays off
for now. `PI_AIR_JUNIE_COST=0` leaves it out.

- Log: `.pi-dev/pi-air.log` (override with `PI_AIR_LOG`). Format: `<time> <LEVEL> <scope> <message>`:
  - `pi-junie`: process start, exit, signals, crashes
  - `pi-junie:acp`: one line per ACP request (params, result, duration)
  - `pi-junie:pi`: provider bind/unbind (final baseUrl), sessions, model switches, prompt start/end/error
  - `pi-junie:http`: every LLM HTTP call with status and duration; on failure, the response body
  - `pi-junie:wire`: raw JSON-RPC (`<<` in, `>>` out), secrets redacted. `PI_AIR_WIRE=0` turns it off; `PI_AIR_DEBUG=1` adds debug lines.

  Readable summary: `grep -v ':wire ' .pi-dev/pi-air.log`
- Switches: `PI_AIR_TRUST_PROJECT=0` (no project skills), `PI_AIR_JUNIE_EXECUTE_TOOL=0` (IDE router keeps its
  MCP name instead of Junie's `execute_tool`; see `packages/bridge/src/pi/junie-compat.ts`), `PI_AIR_PLUGINS=0` (no plugins),
  `PI_AIR_WELCOME=0` (no welcome message), `PI_AIR_JUNIE_COST=0` (no Junie Cost),
  `PI_AIR_RUN_DETAILS=0` (no bundled run-details integration or diagnostic command),
  `PI_AIR_GOAL=0` (no bundled goal runtime, descriptor or command; also off with `PI_AIR_PLUGINS=0`).
- Junie's keys, set in the `env` of the `acp.json` entry or the environment: `JUNIE_API_KEY` adds a JetBrains AI
  model group; `JUNIE_ANTHROPIC_API_KEY` / `JUNIE_OPENAI_API_KEY` / `JUNIE_GOOGLE_API_KEY` give that vendor's models
  without AIR; `JUNIE_MODEL` / `JUNIE_EFFORT` pick new chats' model. Junie's custom model profiles (`~/.junie/models/*.json`)
  appear as "Custom models" (`JUNIE_MODEL=custom:<profile>`). See `packages/junie-config/README.md`.
- `/stats` (or `/usage`, `/cost`, `/credits`) in a chat: tokens and cost (credits = USD) per model and per prompt,
  as in Junie. AIR shows the chat's total cost on its session row.
- `/run-details` (built in, no arguments): one read-only `Pi-junie run details` report in AIR's chat, including
  process/runtime identity, distinct process/project paths, isolated bridge/session locations and configured logs.
  It works before the first model turn without a provider/login, model/tool call or Pi transcript creation.
  Application and enabled ACP wire logging share the startup-configured sink; `PI_AIR_WIRE=0` shows wire logging
  as disabled. Diagnostics create no files or logs, but AIR's normal conversation/wire history may retain the
  response. **Full local paths are included: review before sharing.** `PI_AIR_RUN_DETAILS=0` removes the command
  from the list; disabled command text is not a diagnostic interface. Offline replay/backend tests cover this
  integration; attended AIR rendering/platform checks are still pending.
- Goal Mode (bundled `pi-junie-goal`, no install, **Node 24+ and form elicitation required**):
  `/goal <objective>` opens AIR's typed setup for an optional USD soft cap, temporary Brave override and,
  when the plan plugin is available, read-only plan review. Start only after accepting setup and any plan review.
  The panel shows active/limited/complete state; its pencil edits only the objective, preserving identity,
  elapsed time and accounting, without adding a model turn. Editing limited state intentionally differs from
  Junie and never resumes it. `/goal clear` is reserved, idempotent and works even when a paused/waiting/blocked
  goal has no panel; clear stops future goal continuation, **not** already-running work. Stop/Cancel is separate.
  Reopened/forked unfinished goals do not resume paid work or Brave; run `/goal clear`, then `/goal <objective>`
  to start goal work again. Ordinary chat and its tools remain usable with retained paused/limited goals, outside
  their cost ledger. Provider billing/usage exhaustion (including depleted credits) keeps a limited panel;
  temporary request/token-rate quotas, other transient failures and Cancel do not.
  The cap counts unrounded post-planning parent/managed-child/helper USD, not native LLM tokens. AIR's legacy
  `tokensUsed`/`tokenBudget` goal fields display rounded credits (1 credit = 1 USD). It is a **soft cap**:
  in-flight billing may overshoot; shell/MCP external charges are excluded. Finite caps require known pricing
  and tracked usage; web plugin tools, untracked children and image/classifier helpers fail closed under a cap.
  Disable Eco before starting a goal. Only successful redundant native goal rows with a functioning same-session
  panel are hidden; errors, hidden-state reasons, children and non-panel/history fallback remain visible.
  `PI_AIR_GOAL=0`, `PI_AIR_PLUGINS=0`, or disabling `pi-junie-goal` by name in `/plugins` takes effect on restart.
  The bridge excludes the original `pi-codex-goal` from its plugin paths; never load the original alongside the
  copy in plain Pi. ACP v2 goal support is not offered. Offline wire/actual-copy/fake-proxy tests cover the bridge.
  On reviewed build `17cb95e`, the owner reported AIR goal completion (coordinator verified complete snapshots)
  and explicit clear in a separate new session; the sanitized clear exchange is preserved in
  `packages/bridge/test/fixtures/pi-junie-goal-clear.json`. A subsequent attended objective edit preserved
  identity, start and precise spending (coordinator verified wire/transcript evidence). Persisted reopen is
  externally blocked by a known AIR duplicate-session UI issue; cap exhaustion, planning/cancel, managed-child
  live behavior, remaining recovery/idempotency and separate native interactive/headless checks of this AIR
  branch remain unconfirmed. The owner requested merge with these disclosed gaps accepted as-is, not passed;
  final automated checks and two fresh reviews remain required. This is not a full hand-test pass or an
  implemented-status declaration.
- Node binary: taken from `PATH`, otherwise the newest `~/.nvm` Node 24+. Override with `PI_AIR_NODE`.
- Pi state for the bridge is kept apart from your `~/.pi/agent` (in `~/.pi/pi-junie/`), so your own Pi
  logins are never sent to AIR's proxy.

## Plain Pi plugins

The workspace also contains plugins that work without AIR. From the repository root, after installing dependencies:

```bash
pi -e ./packages/plugin-manager   # /plugins: enable or disable installed Pi packages
pi -e ./packages/run-details      # /run-details: read-only process/session/log-location snapshot
pi -e ./packages/goal             # Node 24+: native goals, tools and /goal edit; remove pi-codex-goal first
```

`/run-details` takes no arguments and opens a scrollable viewer: Up/Down, PageUp/PageDown, Home/End; Esc closes it.
Copy with Pi's existing selection/copy in fullscreen mode or the terminal's native selection in regular mode.
It needs no model credentials, creates no diagnostic files/logs, and shows full local paths: review before sharing.
The plain-Pi command is TUI-only; `pi -p "/run-details"`, RPC and JSON are not diagnostic interfaces. AIR uses
its own built-in bridge command, not the plugin's TUI handler, with the same shared collector/formatter and
additional bridge metadata. See [Run details](packages/run-details/README.md) for fields, truthful logging states
and copying limitations.

[Goal runtime](packages/goal/README.md) (`pi-junie-goal`, maintained copy of `pi-codex-goal@0.7.8`) supports
interactive and headless Pi on Node 24+, with native `/goal`, `/create-goal`, existing tools, objective-preserving
`/goal edit` and an observable host control API. Disable/uninstall the original first: loading both keeps two
runtimes alive and can duplicate continuation. Load the copy only once; `scripts/dev.sh cli-test <worktree>`
already includes it. Node 22 workspace checks remain supported, but runtime tests explicitly skip there and the
entry warns without registering tools/commands. Static `/create-goal` discovery still appears on Node <24;
do not use it until Node 24+. The package alone has no AIR UI or USD policy: the bridge now supplies the guarded
AIR v1 mapping described above and in `.ai/specs/2026-11-26-goal-setup-state-and-control.md`. Native Pi still uses
its own rendering/token budgeting and ordinary transcript, never bridge USD policy entries. Independent reviews
and remaining AIR/plain-Pi hand checks remain separate gates; no native hand checks are claimed here.

## Layout

```
bin/pi-air                 launcher used by AIR (runs packages/bridge/src/main.ts)
docs/                      docs about the whole project (overview, AIR feature map, proxy triage, plans)
packages/bridge/           pi-junie, the ACP bridge (package "pi-junie")
  src/core/                neutral types + ports (no ACP, no Pi)
  src/acp/                 ACP driver: JSON-RPC, v1 wire types, codec, method dispatch
  src/pi/                  Pi bridge: provider slots, proxy discovery, Ingrazzio and the Default group,
                           AgentSession per ACP session, tools and permissions, plugin adapters
  src/compat/              AIR feature <-> Pi plugin requirement registry
  src/main.ts              composition root (stdio)
  test/                    replay simulator + fixtures extracted from Junie <-> AIR recordings
  scripts/                 fixture extraction
  docs/spec.md             the bridge's spec
packages/junie-cost/       Junie Cost, built-in plugin (copy of junie-pi's package, adapted here)
packages/junie-config/     Junie Config, built-in plugin: Junie's settings, keys and model profiles applied to Pi
packages/jetbrains-ai/     JetBrains AI provider (copy of junie-pi's package), used with JUNIE_API_KEY
packages/goal/             pi-junie-goal, maintained pi-codex-goal copy: Node 24+ native runtime/control API;
                           explicitly hosted by the AIR bridge (setup/panel/USD policy live in the bridge)
packages/plugin-manager/   /plugins for Pi in the terminal: switch installed Pi packages on and off from inside Pi
packages/run-details/      /run-details for interactive Pi; shared read-only diagnostics used by AIR's bridge command
```

## Developing

To work on pi-junie with the agent process (specs, audits, sub-agents), from a fresh checkout:

1. **Tools on the machine:** Node 22.19 or newer with npm (for example `nvm install 24`), git, jq, curl and bash.
   On Windows, use WSL: the scripts are bash and have only been run there.
2. **Set up:** `scripts/dev.sh setup`. It installs the dependencies, the skills, the links for Claude
   Code and Pi, and the development agent (a separate copy of pi-junie with its plugins, to work with) into
   git-ignored folders of the checkout, all at fixed versions. `scripts/dev.sh check` shows
   what is there without changing anything.
3. **JetBrains AI key:** put `JUNIE_API_KEY=<key>` (from <https://junie.jetbrains.com/cli>) into
   `~/.config/pi-junie/env`, mode 600.
4. **Start a feature:** `scripts/pi-jbai`, pick a `jetbrains-ai/...` model with `/model`, then
   `/skill:new-feature <what you want>`. In Claude Code: `/new-feature <what you want>`.
5. **The implementation step** needs nothing more: after you approve the spec, the `implement-spec` skill runs
   in the same chat, with sub-agents, in a worktree next to the checkout.

The whole flow is in [docs/development.md](docs/development.md). The package manager is npm.

## Tests and the replay workflow

```bash
npm install --ignore-scripts
npm run check            # types in all packages
npm test                 # all packages; the bridge: driver, replay (fake backend), Pi bridge (fake proxy), boundaries
npm test --workspace pi-junie   # one package
```

New recording (a Junie `acp-messages.jsonl`) to a fixture (redacts headers, tokens and home paths):

```bash
node packages/bridge/scripts/extract-fixture.ts acp-examples/<session>/derived/acp-messages.jsonl <name> [--max-prompts N]
```

Then add a test in `packages/bridge/test/replay.test.ts` that replays it and asserts the behaviour.
`acp-examples/` holds raw recordings and is git-ignored, because it contains keys.
