# pi-junie: Pi as an ACP agent for JetBrains AIR

Status: living spec, last updated 2026-11-27. Sections 1 and 6 record the original first milestone; everything
else describes the current code. Paths are relative to `packages/bridge/`.

## 1. Goal

AIR (the JetBrains AI client in the IDE) can start Pi as an ACP agent, the same way it starts Junie. The
first milestone is:

1. AIR starts Pi from `~/.jetbrains/acp.json`, and the ACP handshake succeeds.
2. AIR configures its LLM proxy through `providers/list`, `providers/set` and `providers/disable`.
3. AIR's model picker shows the models Pi offers for the providers AIR has set.
4. The user can chat with the selected model in a plain conversation, with no tools.

That milestone is done. The bridge has since become a full coding agent (tools, permissions, sessions, plugins,
plans, subagents, web access, the Default model group); §3.2 and §3.3 describe it.

ACP stays behind a driver. Pi stays behind a bridge. Neither leaks into the other.

## 2. What the wire shows (Junie <-> AIR, ACP v1)

Based on the recorded sessions in `acp-examples/` (not committed). The extracted, trimmed fixtures live in
`test/fixtures/`.

| # | Direction | Method | Notes |
|---|---|---|---|
| 1 | AIR -> agent | `initialize` | `protocolVersion: 1`, `clientCapabilities._meta.jetbrains.air {version, capabilities[]}`, `clientInfo.name = "air-plugin:<ide>"` |
| | agent -> AIR | result | `agentCapabilities.providers: {}` enables provider configuration. `_meta.jetbrains.air.capabilities[]` lists the AIR features the agent supports. Also `authMethods` and `agentInfo`. |
| 2 | AIR -> agent | `providers/list` | Agent returns its **fixed provider slots**: `{providerId, supported: [apiType...], required, current: {apiType, baseUrl} \| null}` |
| 3 | AIR -> agent | `providers/set` | `{providerId, apiType, baseUrl, headers}`. The baseUrl is AIR's local proxy (`http://127.0.0.1:<port>/jcp.acp.dynamic.<id>.<provider>`), and the headers carry the proxy key. Result `{}` |
| 4 | AIR -> agent | `providers/disable` | `{providerId}` for slots AIR cannot serve. Result `{}` |
| 5 | AIR -> agent | `session/new` | `{cwd, mcpServers, _meta}`. The result has `sessionId` and `configOptions`; the `model` option (`category: "model"`) is a grouped select |
| | agent -> AIR | `session/update` | `config_option_update`, `available_commands_update`, `session_info_update`, `usage_update` |
| 6 | AIR -> agent | `session/prompt` | `{sessionId, prompt: [{type:"text", text}]}` |
| | agent -> AIR | `session/update` | `agent_message_chunk` deltas, then the response `{stopReason: "end_turn", usage}` |
| 7 | AIR -> agent | `session/list` | Called repeatedly. The agent must answer, and `{sessions: []}` is valid |
| 8 | AIR -> agent | `session/close`, `session/cancel` | |

**How models reach AIR.** `providers/list` does not return models. The agent advertises fixed provider
*slots*. AIR binds its proxy to each slot with `providers/set`. The agent then publishes the models it can
reach through those bindings as the `model` config option on `session/new`, and as a
`config_option_update` when they change. Junie's option values look like
`v1:15:proxy:ingrazzio:claude-opus-5-5`, grouped by provider, with optional
`_meta.jetbrains.air {eco, badge, modelDisplayName}`. Pi follows the same pattern: fixed slots, plus a
curated model list per slot.

**Ingrazzio slot** (`src/pi/ingrazzio.ts`). Like Junie, the agent also lists an `ingrazzio` slot (apiType
`ingrazzio`, JetBrains' own API). When AIR binds it, the bridge reads the account's feature
flags through that route, `GET <baseUrl>/api/feature-flags/ga` with the binding's headers, as Junie does
(`RemoteFeatureFlags.kt`). The flags include `JUNIE_MIXES` (Junie's Default model group: Lite/Normal/Hard/Frontier as
model + effort + Eco) and `ECO_MODE_IMPLEMENTATION`. The bridge logs them and builds the Default group from
`JUNIE_MIXES` (below); `ECO_MODE_IMPLEMENTATION` (`{modelId, effort}`) is Eco's implementation model (below).
It also offers **Junie Lite** (group "JetBrains AI") there, called like Junie does: Qwen3.6 27B
(`Qwen/Qwen3.6-27B-FP8`) as OpenAI chat completions at `<baseUrl>/llm/vllm/v1/chat/completions`, with Ingrazzio's
routing headers `X-LLM-Model: jbai`, `X-Keep-Path: true` and the free license (`X-Forced-License-Free: true`,
`X-Accept-EAP-License: false`, `X-Accept-Release-License: false`); no effort. Ingrazzio has no vLLM listing, so it is
offered without discovery (as in Junie).

**Default group** (`src/pi/mixes.ts`). From `JUNIE_MIXES` (schema 1: `recommended` plus presets `{id, label,
description, selection: {modelId, effort, ecoMode}}`) the bridge builds Junie's Default group: the first group of
the `model` option, `{group: "default", name: "Default", _meta.jetbrains.air: {version: 1, defaultGroup:
{description}}}`, with values `mix.<id>` carrying `_meta.jetbrains.air {eco: "on"|"off", modelDisplayName}`. A level is
listed only when its model is reachable (Junie's setting id, matched like discovery; `junie-lite` = Junie Lite) and
supports its effort. Picking a level sets its model and effort; a new chat starts on the recommended level; picking
a model or an effort by hand makes the choice manual (`currentValue` becomes the model). A level is Eco when its
preset says `ecoMode` and its model accepts Eco at its effort.

**Eco mode** (Junie's Model Mix; planner and router from `packages/junie-cost`). The selected model plans with
`create_plan` / `report_plan` (junie-cost's planner, read-only exploration), then the implementation model takes the
rest of the task: the `ECO_MODE_IMPLEMENTATION` flag's model and effort when a provider offers it, else GPT-6 Luna,
else Claude Haiku 5.5, at `high`, from any provider. The bridge registers a virtual model `eco/<slot>/<model>` per
Eco-capable model (Junie's ecoModeEfforts list, `ECO_MODELS`) when first used; junie-cost's router routes each request
from its conversation (the sessions share the runtime). Junie's ACP contract:
- explicit Eco-capable models carry `_meta.jetbrains.air {version: 1, eco: "toggle"}` in the model option;
- a boolean option `eco` (category `model_config`, `_meta.jetbrains.air {version: 1, kind: "eco"}`) is listed only
  while an explicit model is selected and its current effort accepts Eco; setting it elsewhere is `-32602`;
- the choice is remembered per model (`<stateDir>/eco.json`, like Junie's `acpEcoModePerModel`); a model without a
  remembered choice starts with `MODEL_MIX_ENABLED` (true/false), else off (Junie starts with Eco on wherever
  available; pi-junie keeps it off until chosen);
- a Default level runs in Eco when the level says so;
- the tool allowlist includes `create_plan` / `report_plan` with Junie Cost; its planner keeps them inactive unless the
  session's model is an Eco model.

ACP version: v1, matching the Junie examples. The codec keeps version-specific paths (v1
`clientCapabilities`/`agentCapabilities`, v2 `capabilities`) in one place so v2 can be added later.

## 3. Architecture (bridge pattern)

```
 AIR ──stdio/ndjson──► ┌──────────── ACP driver (src/acp) ─────────────┐
                       │ jsonrpc.ts   framing, request/response, errors │
                       │ wire.ts      raw v1 wire types + AIR _meta     │
                       │ codec.ts     wire  <->  core types            │
                       │ agent.ts     method dispatch, session/update   │
                       └───────────────▲───────────────────────────────┘
                                       │ core types + ports only
                       ┌───────────────┴──── core (src/core) ──────────┐
                       │ types.ts   ProviderSlot, ProviderBinding,     │
                       │            ModelChoice, TurnEvent, ...        │
                       │ ports.ts   AgentBackend (implemented by the   │
                       │            bridge), TurnSink                  │
                       └───────────────▲───────────────────────────────┘
                                       │
                       ┌───────────────┴──── Pi bridge (src/pi) ───────┐
                       │ catalog.ts   fixed slots + curated models     │
                       │ backend.ts   ModelRuntime providers,          │
                       │              AgentSession per ACP session     │
                       └───────────────────────────────────────────────┘
                       ┌──── compat (src/compat) ──────────────────────┐
                       │ AIR feature <-> required Pi extensions        │
                       └───────────────────────────────────────────────┘
```

Dependency rules, checked by test (`test/architecture.test.ts`):

- `src/core` imports nothing from `acp`, `pi`, ACP SDKs or `@earendil-works/*`.
- `src/acp` imports only `core` and `compat` (no Pi).
- `src/pi` imports only `core` and Pi packages (no ACP).
- `src/main.ts` is the composition root and the only file that wires everything together.

This is the same split the Obsidian plugin uses: `acp/` confines the protocol, and an internal
`SessionUpdate` union is the single channel to the rest.

### 3.1 Core ports (sketch)

```ts
interface AgentBackend {
  info(): AgentIdentity;
  providerSlots(): ProviderSlot[];                  // fixed list (anthropic, openai, google, ingrazzio)
  bindProvider(b: ProviderBinding): void;           // from providers/set
  unbindProvider(providerId: string): void;         // from providers/disable
  availableModels(): ModelGroup[];                  // only bound slots
  modelMixes(): ModelMix[];                         // the Default group's runnable levels
  openSession(req: { cwd: string }): Promise<BackendSession>;
}
interface BackendSession {
  id: string;
  currentModel(): ModelRef | undefined;
  selectModel(ref: ModelRef): Promise<void>;
  currentMix(): string | undefined;                 // Default group level, while its model and effort hold
  selectMix(id: string): Promise<void>;
  prompt(text: string, sink: TurnSink, signal: AbortSignal): Promise<TurnResult>;
  close(): Promise<void>;
}
```

The real ports (`src/core/ports.ts`) also cover effort, modes, steering, permissions, questions, session
list/load and titles. The driver owns everything ACP-specific: config option ids, the model value encoding (`pi:<slot>/<modelId>`),
group ids (`proxy:<slot>`), `_meta` shapes and stop reasons.

### 3.2 Pi bridge

- Default model for a new chat: the recommended Default group level when the ingrazzio slot is bound and the level
  is runnable, else `anthropic/claude-sonnet-5-5` when available, otherwise the first available.
- **Models come from proxy discovery** (`src/pi/discovery.ts`, same algorithm as Junie, see
  `docs/junie-proxy-triage.md` §4.1): the account catalog (`/models/user`), else the vendor listing, narrowed by
  `_meta.jetbrains.air.selectedModels`, limited to **Junie's picker policy** (its non-deprecated `ModelOption`
  entries, `picker` in `src/pi/catalog.ts`) for vendor listings, and matched to Pi's catalog. Unknown ids are dropped and logged as
  `[models-todo]`. Exception: a picker entry with `like` (Junie says it has the same capabilities as a model Pi
  knows, e.g. gemini-4-hydrogen/carbon like gemini-4-argon) is offered as a copy of that Pi model with Junie's
  prices, and still logged as `[models-todo]` until Pi knows it. A failed discovery offers no models (no fallback). `session/new` waits up to 10 s for discovery;
  later results arrive as `config_option_update`.
- Fixed slots, like Junie's: `anthropic` (apiType `anthropic`), `openai` (`openai`), `google`
  (`google`/`vertex`) and `ingrazzio` (`ingrazzio`, see §2).
- `bindProvider` registers a **separate** Pi provider `air-<slot>` with `baseUrl` and `headers` from AIR,
  a placeholder API key, and the curated models copied from Pi's built-in catalog. It never overrides the
  user's real `anthropic`/`openai` providers, so the user's own credentials are never sent to the AIR proxy.
- Each ACP session gets one Pi `AgentSession` with Pi's coding system prompt plus a client note (the client as it named itself in initialize `clientInfo`, never assumed; `@path` mentions are paths), the built-in
  tools `read grep find ls edit write bash`, the project's context files (`AGENTS.md`/`CLAUDE.md` in the
  working directory and its parents) and skills (`.agents/skills`, `.pi/skills`, `~/.agents/skills`; the
  project counts as trusted unless `PI_AIR_TRUST_PROJECT=0`), and Pi's default auto-compaction. No
  extensions besides the bridge's own and the detected plugins (§3.3), no prompt templates, and none of the user's
  own `~/.pi/agent` settings, instructions and skills (isolated `agentDir`). Each session logs the context files and skills it loaded.
- **Permissions:** an inline Pi extension handles `tool_call`. Read-only tools (`read grep find ls`) run;
  `edit write bash` ask the user through the core `PermissionAsk` port, which the driver maps to
  `session/request_permission` (Allow once / Allow for this chat / Reject). A rejection or cancellation
  blocks the call, and the model sees "The user rejected this tool call."
- **Client MCP servers:** `mcpServers` from `session/new` / `session/resume` / `session/load` (AIR passes
  its `jetbrains_air_ide` stdio server, and a private HTTP server because we advertise
  `mcpCapabilities.http`) become core `McpServerSpec`s. The bridge registers them with
  `pi.registerMcpServer` (exposure `direct`) and loads Pi's MCP extension, which connects them on
  `session_start`. Their tools reach the model as `mcp__<server>__<tool>`. Tools the server marks
  `readOnlyHint` run without asking; the others go through the permission gate. SSE servers are skipped.
- **AIR skill roots:** `additionalDirectories` (else `_meta.additionalRoots`) on new/resume/load; each root's
  `.agents/skills` and `.junie/skills` are loaded as Pi skills (AIR's IDE skills such as `ij-debugger`).
- **Junie compatibility profile** (`src/pi/junie-compat.ts`, explicit and switchable): AIR's IDE skills are
  written for Junie, which shows the IDE router as `execute_tool` with its own wrapper description. With
  `executeToolAlias` (default on, `PI_AIR_JUNIE_EXECUTE_TOOL=0` turns it off) Pi registers a tool named
  `execute_tool` with Junie's description that forwards to `mcp__jetbrains_air_ide__execute_tool`; the MCP
  router itself stays callable but is not declared (`toolExposure: codemode`). The forwarded call is approved
  with its parent and gets no separate tool card.
- **Config options** on session/new, resume and load: `mode` (Default / Plan, with the plan-mode plugin), `model`
  (Default group first, then one group per bound slot), `effort` (Junie's `thought_level` select with the selected
  model's Pi thinking levels, `off` left out, recommended `medium`; absent for models without reasoning) and
  `brave_mode`. Each change answers with the full option list.
- **Commands:** after `session/new` / resume / load the driver sends `available_commands_update` with the
  session's `CommandInfo`s: `new` (AIR `commandAction: openNewSession`), `plan` when available, `goal` when its
  guarded runtime is ready (§3.5), `compact` (free-text instructions), `stats` (aliases `usage`, `cost`, `credits`),
  `run-details` immediately after `stats` when the bundled diagnostics integration is available, and every loaded
  skill as `$<skill>` with AIR's
  `_meta.jetbrains.air {kind: "skill", skillPath}`. A prompt starting with `/name` or `$skill` (also `/skill:name`)
  is decoded into `PromptInput.command`; the bridge runs `/compact` as Pi compaction ("nothing to compact yet"
  for short chats), `/stats` as local usage text, `/run-details` as a read-only diagnostic report (§3.4), and skills
  through Pi's own `/skill:name args` invocation.
- **Steering (typing while Pi works)**, Junie's v1 contract: `initialize` advertises
  `_meta.steering.supported: true`, so AIR sends a message typed during a turn as `_session/steering
  {sessionId, prompt}` instead of queueing it. The driver asks the backend (`BackendSession.steer`):
  - running turn: the bridge queues it with Pi's `steer()` (read after the tools running now, before the next
    model call) and answers `{outcome: "injected"}`; the running `session/prompt` response still ends the turn.
    A message that reaches Pi after its last queue check is run in the same turn (never dropped). `$skill`
    expands into the running task.
  - no turn (the turn ended meanwhile): the driver starts a new turn with it, answers `startedNewTurn`, and
    ends that turn with Junie's carrier, an empty `agent_message_chunk` with top-level
    `_meta.lastRequestComplete: true`. A `session/prompt` during that turn gets -32000, steering joins it.
  - A non-skill builtin such as `/compact`, `/stats` or enabled `/run-details` during a running turn, or any
    message while a builtin command runs: -32602 with `data.reason: "steering_turn_busy"`; AIR keeps the message
    and sends it when the turn is idle. No concurrent diagnostic probe is launched.
  - Unknown session: -32002.
- **Tool events** (`src/pi/tools.ts`, ported from pi-acp, MIT) become neutral `ToolUpdate`s (title, kind,
  status, input, locations with the edit line, output text, edit/write diffs from a pre-execution snapshot).
  The driver turns the first update of an id into `tool_call` and later ones into `tool_call_update`.
- **Questions to the user** (`src/pi/ask-user.ts`): when the client advertises form elicitation
  (`clientCapabilities.elicitation.form`, AIR does), Pi gets Junie's `ask_user` tool (same name, schema,
  description and result text). It runs without a permission prompt and asks through the core `QuestionAsk`
  port; the driver sends `elicitation/create` (mode `form`) in Junie's shape: `question_<i>` as text, single
  choice (`oneOf`) or multi choice (array of `anyOf`), plus an "Other" text `question_<i>_custom` with AIR's
  `customAnswer` marker; nothing required. Accept returns the answers; decline/cancel tell the model not to ask
  again this turn. Cancelling the turn cancels the form. Shown as a "think" tool card "Asked: <names>".
- **Failures** (`src/pi/failures.ts`): a failed turn carries a neutral `TurnFailure` (category connection /
  access / limit / request / service / unknown, one-line title, the provider's message as details, actions
  retry / new_session), classified from Pi's error (HTTP status, network errors, Pi's context-overflow check).
  For a client with AIR's `sessionFailure` capability the driver sends Junie's typed row
  (`session_info_update` + `_meta.jetbrains.air.sessionFailure`, id `turn-<n>:error`, revision 1); otherwise
  an "**Error:**" message chunk. The prompt still ends with `end_turn`, like Junie v1.
- **Message phases** (`src/pi/phases.ts`), like Junie: each assistant text chunk is `commentary` (written while
  working, before tool calls) or `final_answer`, sent as `_meta.jetbrains.air.phase` (plus Junie's `codex` and
  `junie` keys). The first text of a message is held up to 1.5 s / 600 chars: a tool call starting meanwhile makes
  it commentary, OpenAI's own phase (Pi's text signature) decides when present, otherwise it streams as the
  answer. Replayed history uses the same rule (text of a message that called tools = commentary).
- Pi output is mapped to core `TurnEvent`s (`text`, `thought`, `usage`, `title`, `tool`) and nothing ACP-shaped.
- Sessions are persisted under `~/.pi/pi-junie/sessions` (metadata JSON + Pi transcript with the same id).
  `session/resume` reopens them; `session/list` returns prompted sessions (newest first, AIR's `list.limit`,
  `_meta.jetbrains.air` with `archived:false`, `lastPromptAt`); `session/load` replays the transcript's active
  branch as `user_message_chunk` / `agent_thought_chunk` / `agent_message_chunk` + the title, then answers. AIR restarts the agent whenever the LLM proxy identity changes (auth source
  switch, BYOK) and resumes the open chat; without resume it reports "This agent cannot resume the saved session".
- **Fork** (`session/fork`, Junie's v1 shape, advertised as `sessionCapabilities.fork`): AIR's "Open in New Session"
  (behind its registry key `air.sessions.fork`) into the current project or into a worktree AIR has just made, given
  as `cwd`. The bridge copies the source's Pi transcript into a new session working in that `cwd` (Pi's `forkFrom`)
  and its settings (model, effort, Default level, Brave Mode, title); the fork starts in Default mode and is live at
  once (`{sessionId, configOptions}`), AIR then loads it. List rows carry `_meta.jetbrains.air.forkedFrom`. Files are
  not rewound (as in Junie). Not yet: the fork point (`_meta.jetbrains.air.fork`, a response to fork at); the whole
  conversation is copied and the point is logged.
- stdout belongs to ACP. The host redirects `console.log` to stderr.

### 3.3 Compatibility layer (src/compat)

A registry of AIR features (`_meta.jetbrains.air.capabilities` strings) with the Pi-side requirements
that unlock each one:

```ts
{ feature: "nativeSubagentSessions", requires: [{ plugin: "@tintinweb/pi-subagents", minVersion: "0.26.0" }], status: "planned" }
{ feature: "customInstructions",     requires: [], status: "planned" }
```

- `resolve(installed: InstalledExtension[], clientFeatures: string[])` returns the features to advertise
  in the `initialize` result, plus a diagnostic list of features that are unavailable and why.
- Two directions: installed extensions decide what is advertised, and features AIR asks for that can't be
  met are reported as missing requirements.
- `available`: `nativeSubagentSessions` (advertised when `@tintinweb/pi-subagents` is installed) and
  `agentFileChangeReport` (always); the other entries are `planned`. Features that need no capability string (plans, plan review, Brave Mode, web access, the
  Default group) are not in the registry.
- Installed plugins come from `src/pi/plugins.ts`: the user installs a known Pi package with Pi itself
  (`pi install npm:@tintinweb/pi-subagents`); the bridge finds it where `pi install` puts it
  (`<pi agent dir>/npm/node_modules/<name>`, `~/.pi/agent` or `$PI_CODING_AGENT_DIR`), or, for a local package
  (`pi install <path>`), among the agent dir's `settings.json` `packages` (paths relative to the agent dir, matched by
  package.json name); it reports name + version,
  and loads it into every session by path (`additionalExtensionPaths`; other on-disk extensions stay off).
  `PI_AIR_PLUGINS=0` skips plugins. A package switched off in Pi itself (an entry with `extensions: []`, as
  `pi config` and the plugin manager's `/plugins off` write it) is skipped too; the change applies when the agent
  starts.
- Junie's keys and model choice (`junie` option, read by `packages/junie-config/src/credentials.ts` in main.ts):
  - `JUNIE_API_KEY` registers the copied jetbrains-ai provider (`registerNativeProvider`, provider `jetbrains-ai`)
    as the model group `jetbrains-ai` ("JetBrains AI"); the provider reads the key from the environment.
  - `JUNIE_<VENDOR>_API_KEY` (anthropic, openai, google) binds that slot as a client binding would, to the vendor's
    API (`VENDOR_ROUTES`) with `ProviderBinding.apiKey`: discovery sends the vendor's auth header, the Pi provider
    gets the real key instead of the placeholder. A later providers/set for the slot replaces it.
  - A prompt re-sets the session's model when its route (base URL, headers) changed, not only its id.
  - `JUNIE_MODEL` / `JUNIE_EFFORT` (else `PRIMARY_MODEL` / `PRIMARY_MODEL_REASONING_EFFORT`) are a new session's
    model and effort when the model is available (looked up like a Default level's model), before the
    recommended Default level.
- Junie's custom model profiles (`junie.profiles`, loaded in main.ts from the process's `.junie/models` and
  `$JUNIE_HOME/models`; load errors are logged per profile): each is a provider `junie-custom-<id>` with its primary
  model, slot `custom:<id>` (Junie's model id), shown in the "Custom models" group. `JUNIE_MODEL=custom:<id>` selects
  it; JUNIE_EFFORT may use the profile's own effort names; otherwise its `defaultEffort` applies. junie-config's
  extension adds the profile's `extraBody` and `temperature` to each request (`before_provider_request`).
- Junie's behavior settings, applied by junie-config's extension in every session (`behavior.ts`): `MAX_STEPS`
  aborts a run at the limit (`junie-exit` entry; 150 by default when `JUNIE_EXECUTION_MODE` is non-interactive),
  `ADD_PROJECT_STR=true` adds Junie's root listing as a system prompt section, `SUBAGENTS_ENABLED` / `WEB_SEARCH_MODE` /
  `FETCH_URL_ENABLED` deactivate plugin tools, `PRIMARY_MODEL_*` request options go into each request. main.ts logs
  Junie settings that are set but have no effect.
- Cost (Junie's JUNIE-6310, `packages/junie-config/src/usage.ts`): the chat's usage is computed from its Pi transcript
  (responses, Pi `usage` entries such as Junie Cost's summaries, compaction summaries), so it survives restarts.
  `usage_update.cost` is the chat's total in USD after every response (Junie's AcpCostPolicy: a 0 total is sent only
  when Junie Lite answered); it is saved as `SessionMeta.costUsd` and listed as `_meta.jetbrains.air.cost
  {amount, currency: "USD"}`. `/stats` (aliases `/usage`, `/cost`, `/credits`, `CommandInfo.aliases`) answers in
  Junie's layout: tokens, cost in credits (1 credit = 1 USD), usage by model, the last prompts (up to 100) with
  preview, tokens and credits; it does not reach the model or the transcript. AIR derives a turn's cost from the
  change of `usage_update.cost`, but shows it in the chat only for agents declaring `showsTurnCost` (Claude).
- Changed files per turn (`agentFileChangeReport`, `src/acp/file-changes.ts`, as Junie): advertised in `initialize`;
  when the client advertises it too and a prompt carries `_meta.jetbrains.air.agentFileChangeReportRequest =
  {version: 1, requestId}` (exactly these keys), the bridge answers before the prompt's response with a
  `session_info_update` whose `_meta.jetbrains.air.agentFileChangeReport` = `{version: 1, requestId, status:
  "reported", paths, declaredComplete: false, truncated, uncertainty}`. `paths`: the files the turn's own `edit` /
  `write` calls changed (a completed call with a diff), canonical (symlinks resolved), inside the session's cwd and
  additional directories, at most 1,024 paths / 256 KiB. Files changed by `bash`, subagents or the IDE's tools are
  not tracked (the `uncertainty` says so). AIR shows the "N files changed · Since last turn" card and the Last Turn
  diff from it, with its own line counts.
- Broken response streams (`src/pi/stream-errors.ts`): a response cut off mid-event (seen through AIR's proxy:
  `event: content_block_delta` with an empty `data:`, "Could not parse Anthropic SSE event ...: Unexpected end of JSON
  input") is not in Pi's retryable errors, so it ended the turn. The bridge rewords it at `message_end` as "Stream was
  interrupted (...)", which Pi retries with its own policy (3 attempts, 2/4/8 s).
- Built-in plugins: packages of this repository passed as `bundledPlugins` (main.ts) and loaded the same way:
  Junie Config (`packages/junie-config`: Junie's settings from the environment; inert without them, records them in
  the session as a `junie-config` custom entry and the startup log lists the ones set), Junie Cost
  (`packages/junie-cost`; `PI_AIR_JUNIE_COST=0` leaves it out), and run-details (`packages/run-details`;
  `PI_AIR_RUN_DETAILS=0` leaves it out). Run-details registers no tools; AIR uses its shared diagnostics exports,
  not its guarded TUI command handler. The opt-outs are independent.
- Welcome: a new chat (session/new only, not resume/load) opens with one `agent_message_chunk` from the agent,
  sent after the response: the Pi version and, for each known plugin (subagents, todo list, plan mode, web access,
  and Junie Cost as built in),
  whether it is available (with the install command when not). It is not part of the Pi transcript, so it is not replayed. `PI_AIR_WELCOME=0` turns it off. The
  startup log also says `subagents: available` / `subagents: not available`.
- Known plugins (`KNOWN_PLUGINS`): `@tintinweb/pi-subagents`, `@juicesharp/rpiv-todo`, `@narumitw/pi-plan-mode`,
  `pi-web-access`. Sessions enable only their listed tools (Pi's tool allowlist).
- Junie Cost (`pi-junie-cost`, built in from `packages/junie-cost`, a copy of junie-pi's package): works through Pi's hooks only,
  with no tools the bridge enables. `read` gets a 100-line default window; `bash` output over 10,000 characters is
  cut to head and tail with a 3–4-sentence summary from the slot's cheap model (`claude-haiku-5-5`, `gpt-6-luna`,
  Gemini Flash Lite; else the session model), the full output in `<session>.outputs/` next to the Pi transcript; old
  tool results are thinned when that is cheaper than re-caching; `/compact` between tasks uses a summary built from
  its task journal; cheap-model requests are recorded as Pi usage entries; a `bash` timeout over 3600 is read as
  milliseconds. AIR shows the cut output. Its journal and usage entries are not messages, so replay ignores them.
  Eco (`jetbrains-ai/<id>-eco` virtual models, `create_plan` / `report_plan`) needs Pi's `jetbrains-ai` provider:
  bridge sessions never offer those models, so Eco stays inert. Checked end to end against the real package in
  `test/junie-cost.test.ts`.
- Subagents (`@tintinweb/pi-subagents`, chosen because its children are in-process Pi sessions on the
  bridge's model runtime, reachable as live `AgentSession`s): sessions get its `Agent`, `get_subagent_result`
  and `steer_subagent` tools (they run without asking; the children's own tools are gated).
- Subagent child sessions (`src/pi/subagents.ts`): the plugin builds each child with `createAgentSession` +
  `bindExtensions` inside the parent's `Agent` call. The bridge observes `AgentSession.bindExtensions` once per
  process; a session bound inside a bridge turn (AsyncLocalStorage scope) that the bridge did not create is that
  turn's child. The child is announced with its `Agent` call (matched by prompt; `subagent_type` = name,
  `description` = task, `prompt`), its events go through the same `TranscriptStream` as the parent's, its tool
  calls pass the parent's permission gate (wrapped around Pi's `agent.beforeToolCall`, after the plugin's own
  hooks; "Allow for this chat" is shared with the parent), and it finishes when its `Agent` call returns.
  `Agent` calls are forced to the foreground (`run_in_background: false`), so children live within the turn and
  parallel `Agent` calls run concurrently (Pi's parallel tool execution).
- ACP (when the client lists `nativeSubagentSessions`, advertised once the plugin is present): `subagent_spawned`
  on the parent (`capabilities: {cancel:false, close:false}`), the child's transcript as ordinary updates on the
  child id (`<parent>:subagent-<n>`), child permission requests on the child id, `subagent_state_update` on the
  parent; the parent's `Agent` tool rows are hidden. Without the capability, only the `Agent` rows show.
  Not yet: background subagents, replay of children on session/load.
- Brave Mode (Junie's `brave_mode` select, category `mode`, values `brave-auto` / `on` / `off` labelled Auto / Brave /
  Safe, booleans accepted): per session, persisted in the session metadata, default Auto (Junie's default). Safe asks
  for every tool that is not read-only; Auto also runs read-only shell commands without asking
  (`src/pi/safe-commands.ts`: a quote-aware rule list of read-only commands and git subcommands, no redirection or
  substitution; Junie uses an LLM classifier instead); Brave asks for nothing. Subagents' tools follow the parent's
  mode.
- Subagent models: with the plugin present, every prompt's system prompt lists the session's available models
  (`provider/id`, display name, which one the session uses) for the `Agent` tool's `model` parameter, so the
  agent can offer them (e.g. through `ask_user`). A child run on a chosen model is named `<type> · <model id>`.
- Todo list as the plan (`@juicesharp/rpiv-todo`, `src/pi/todo.ts`): with the plugin installed, sessions get its
  `todo` tool (runs without asking). Each successful call returns the whole list (`details.tasks`); the bridge
  sends it as the plan (non-deleted tasks: subject + pending / in_progress / completed, priority `medium`) instead
  of the tool's rows. Clients with the standard `plan` client capability (AIR) get Junie's v1
  `plan_update {plan: {type: "items", id: "main", entries}}` and `plan_removed {id: "main"}` for an empty list;
  others get the standard `plan {entries}`. session/load replays the list as it was last. A subagent's list goes
  to its child session. The welcome message says whether the todo list is available.
- Plan mode (`@narumitw/pi-plan-mode`, `src/pi/plan-mode.ts`): the plugin owns the mode (read-only tools, the
  model hands in the plan with `plan_mode_complete` or a `<proposed_plan>` block, then waits for a decision; its
  state is the custom entry `plan-mode-state`). Its decision menu needs Pi's TUI, so the bridge drives it:
  - Junie's `mode` select (Default / Plan, listed first) and a `/plan` command whose `_meta.commandAction`
    (`setConfigOption` mode plan/default, `presentation: state`, top level and under `jetbrains.air`) is AIR's
    plan toggle. `/plan <task>` switches on and plans the task, `/plan off` leaves. The choice is kept in the
    session metadata and applied with the plugin's `/plan start` / `/plan exit` before the next prompt.
  - After a run, a new awaiting plan is sent as `plan_update {type: "markdown", id: "plan"}` (clients without plan
    updates: as a message) and reviewed like Junie v1: `session/request_permission`, tool call
    `plan-review:<uuid>` "Implement this plan?" with `rawInput.plan` (same Markdown, which AIR uses to attach the
    review to the plan card), options `implement` / `revise` / `stop`, then a `tool_call_update` completed.
  - implement: `/plan implement` (the plugin sends "Implement the plan." without awaiting it; the bridge waits for
    that run) in the same turn; stop: `/plan exit`; revise: the turn ends, the next message revises. Mode changes
    during a turn send `config_option_update`. Replay shows the plan card instead of the plan tool's row.
  - Limits: in plan mode the plugin allows only its read-only built-in tools (MCP, `ask_user`, subagents and todo
    need its `defaultPlanTools` setting); its question tool needs Pi's TUI. No plan file (`planFile`) yet.
- Web access (`pi-web-access`, `src/pi/web-access.ts`): sessions get `web_search`, `source_check`, `fetch_content`
  and `get_search_content` directly; the plugin's `web_enable` loader is left out, so the tools are always there.
  Rows: `web_search`/`source_check` kind `search` ("Search the web: \"…\"", "Check claim: \"…\""),
  `fetch_content`/`get_search_content` kind `fetch` ("Fetch <url>"); output is the plugin's Markdown text.
  Searching and stored results run without asking; `fetch_content` (pages, PDFs, GitHub clones with the user's `gh`
  login, local videos) asks in Safe mode and runs in Auto/Brave. `web_search`'s `includeContent` is forced off: its
  background fetch starts an agent run of its own when done, possibly after the turn. Without keys the plugin searches
  through Exa's hosted MCP; keys and providers go in `~/.pi/agent/web-search.json`. Its TUI commands (`/websearch`,
  `/curator`, `/search`) are not offered; renamed tools (`toolNames` in its config) are not supported. In plan mode
  the plan-mode plugin blocks the web tools unless its `defaultPlanTools` lists them.

### 3.4 Run-details command

`/run-details` is a bridge builtin backed by `pi-junie-run-details/diagnostics`, not a generic front end for
extension commands. Availability follows successful bundled-plugin detection/metadata for `pi-junie-run-details`.
Installation or an environment flag alone is insufficient. The default composition root bundles it unless
`PI_AIR_RUN_DETAILS=0`; an omitted/disabled or unreadable bundled package removes the command from both the
advertised list and recognized builtins. Other text retains its normal handling, including provider/model
requirements; disabled `/run-details` text is not a diagnostic command.

The command source entry is `{name: "run-details", kind: "builtin", description: "Show process, session and logging
details"}`, immediately after `stats`, with no alias or argument hint. The driver advertises it through ordinary
`available_commands_update`; there is no new capability in `src/compat/features.ts`, command action, custom ACP
method or diagnostic tool.

**Dispatch and output.** A recognized invocation is handled beside `/stats`, before model/provider validation or
Pi session creation. It returns one complete `agent_message_chunk` with a text content block, headed
`Pi-junie run details`, followed by the shared Markdown groups `Process`, `Runtime`, `Locations`, `Session`, `Logs`.
The original `session/prompt` response is `{"stopReason":"end_turn"}`. Nonempty arguments return only
`Usage: /run-details` and end-turn, before process sampling, parent discovery or transcript lookup. Running turns
use the existing busy response, not a simultaneous probe. There are no model/tool requests, login prerequisite,
title generation or diagnostic transcript entries. The command works before the first model turn and after
load/resume; it never calls `pi.prompt('/run-details')` or the package's TUI handler. stdout remains ACP NDJSON
only; the report goes through the normal text sink.

**Locations and identity.** The shared collector supplies process PID/parent executable/start estimate/uptime,
platform/architecture, Node/Pi and diagnostics package version/location. It samples clock/PID once per report and
bounds best-effort parent executable discovery to two seconds, with explicit unavailable fields on failure.
The bridge supplies its configured runtime version and actual entry script separately from the package version,
the effective bridge state directory, isolated active agent directory and current in-memory session ID/project
cwd. `Process working directory` is the process cwd, not the session's `Project path`.

`Session metadata file` is the store's actual `<effective-state>/sessions/<id>.json` path. A live session supplies
its actual transcript location; a loaded/lazy session uses read-only path/header lookup, including when its
current project cwd differs from the stored header. Diagnostics never creates a Pi session or opens a
`SessionManager` to find the file (opening could migrate/rewrite it). Metadata-only file status distinguishes an
existing transcript from a reserved/unwritten path (`not created yet`) or an unreadable path (`unavailable`);
in-memory state is explicit. With no transcript, show `Transcript file: not created yet` plus the existing
`Transcript root`, not a guessed JSONL filename or claimed per-session directory.

**Logging truth.** `main.ts` captures the actual application sink and wire-enabled flag at startup and uses the
pure `describeRunDetailsStartup` helper for both backend metadata and package bundling. Application logging is
the resolved `PI_AIR_LOG` file, or `stderr` when the composition root has no file configured. Relative paths are
resolved against the startup process cwd without changing the sink. Enabled wire logging uses that same sink;
`PI_AIR_WIRE=0` reports `disabled`, never a fictitious separate wire-log filename. Later environment changes do
not replace those captured logger facts. Custom embeddings that omit them show
`unavailable (not supplied by host)`, not an assumed stderr destination.

Each invocation refreshes configured file existence without opening/creating the file or claiming active writes.
The optional prompt-usage log uses the shared resolver and existing convention
`<effective JUNIE_HOME>/logs/log-prompt-<UTC date>-pid-<PID>.log`, with the same sampled UTC date/PID as the report.
It is disabled unless `JUNIE_LOG_PROMPT_USAGE` is true (trimmed/case-insensitive); enabled destinations distinguish
`exists`, `not created yet` and `existence unavailable`. Detected Junie Config metadata permits
`writer host-configured`, not proof of activity; otherwise writer status remains unavailable. No historical log
scan, new logger, latch or process registry is introduced.

**Privacy, persistence and surfaces.** Values retain full local paths, including spaces/Markdown characters,
with control characters escaped. No argv/environment dump, credentials, headers, prompts, transcript bodies or
log contents are included. Review a report before sharing: full paths can disclose local usernames/projects,
and AIR may retain the ordinary rendered response in its normal conversation/wire history. Diagnostics creates
no files, logs, configuration or Pi transcript entries; normal host logging continues. Plain Pi's separate
interactive viewer uses the same collector with different host metadata. Headless Pi, RPC and JSON diagnostics
are unsupported; this bridge command does not change those guards.

**Verification.** `test/run-details-replay.test.ts` focuses the existing sanitized `junie-hello` recording into
advertisement → invocation → assistant text/end-turn, with both fake and real backends. `test/run-details.test.ts`
uses the actual workspace package and shared collector, covering no-provider/new/loaded/live sessions,
no diagnostic writes, changed project cwd, disabled/missing bundles, arguments/busy turns, tool-set stability,
shared formatting, captured logger metadata and existence refresh. `test/run-details-host.test.ts` tests the
side-effect-free startup helper without importing `main.ts`. The unchanged unbundled `test/pi-bridge.test.ts`
replay still sends `/run-details` as ordinary model text to the fake proxy. Architecture tests keep the existing
layer boundaries. These offline checks do not establish AIR rendering, path copying or native-platform hand
results; the [AIR spec's hand check](../../../.ai/specs/2026-11-27-air-run-details-command.md#check-in-air) remains
required before owner merge approval.

### 3.5 Goal setup/control, USD policy and presentation (hand checks pending)

`core/goal.ts` defines optional session-lifetime goal observation/control and typed setup outcomes separately
from question forms, with native LLM tokens and USD policy in distinct fields. Existing backends remain valid
without these ports. `pi/goal-runtime.ts` preflights only the explicit maintained-copy package path/public API v1,
without instantiating the runtime. Node <24, `PI_AIR_GOAL=0`, `PI_AIR_PLUGINS=0`, the copy disabled by name in Pi
settings, missing files/import failure or an incompatible API fail closed before runtime import. Generic plugin
paths exclude both `pi-junie-goal` and `pi-codex-goal` regardless of bundle/discovery source.

The per-session factory host defaults continuation to denied, observes public controller revisions across prompts,
and invalidates/detaches observers on disposal. A successfully ready explicit host can enable only `get_goal`,
`create_goal` and `update_goal` (never `edit_goal`); a failed/unready factory leaves ordinary chat usable and goal
tools inactive. `test/goal-runtime.test.ts` exercises the actual copy inside bridge-created Pi sessions with an
offline fake proxy; these cases explicitly skip on Node <24. Availability/guard tests still run there.

`acp/goal.ts` provides the ACP v1 typed setup codec and dual-key descriptor/snapshot/retraction encoder;
`acp/agent.ts` serializes out-of-queue set/clear mutations. The codec supplies prefix command metadata. The wire
tests use both sanitized Junie recordings plus a separately labeled attended pi-junie↔AIR clear-success excerpt
from build `17cb95e` (`test/fixtures/pi-junie-goal-clear.json`). Repeated/hidden/absent clears, races and errors
remain contract-derived; the Junie unknown-cause retraction is not relabeled clear. A reserved `/goal clear` runs before the ordinary busy check, cancels
pending setup/review without aborting current tools, and remains reachable for hidden retained records. Only
active/limited displayed goals accept objective-only edits. Older revisions, retired generations and callbacks
from unloaded/replaced observations cannot restore a panel.

For an explicitly configured supported runtime and form-capable client, the Pi session installs its host before
startup recovery, observes it for the loaded session, and derives native lifecycle/token state via the public API.
An active-only one-second timer publishes changed elapsed seconds without persisting samples. Reopen/fork denies
continuation before reconstruction and removes Brave: active/waiting records are paused, already paused/blocked
records remain retained with a paused bridge policy and `/goal clear` recovery explanation. Native public controls
do not permit blocked→paused; the bridge does not rewrite native entries to fake that transition. Complete/native
limited records keep their final lifecycle. Close invalidates observation/timers before awaiting abort/disposal.

Accepted setup creates the runtime once (unlimited native tokens) and starts exactly one initial prompt.
Optional read-only planning reuses the plan plugin with start-goal/revise/stop/back-to-goal-setup choices, without
calling `/plan implement` as a second activation. Scoped Brave is in-memory only, shared with the existing child
permission gate, and removed on clear/complete/pause/cancel/error; the persisted owner approval choice is never
restored over a newer change. Goal mutation tools need no separate filesystem grant, but create_goal is blocked
in hosted sessions: only the user starts/edits objectives. No edit_goal is exposed. Parent/child transcript sinks
stay attached across native owned continuations, including an edited objective in the next scheduled provider input.

The runtime-gated descriptor/command/control route uses `GoalCostLedger` for monetary policy, never a native
LLM-token conversion. AIR's legacy `tokensUsed`/`tokenBudget` fields are rounded nonnegative whole USD credits
(1 credit = 1 USD); unlimited caps omit `tokenBudget`. Enforcement uses unrounded USD. `initialize` alone carries
the v1 descriptor at `_meta.goal` and `_meta.jetbrains.air.goal`; snapshots/retractions carry identical dual-key
state, not another descriptor or a new capability string. ACP v2 goals are not offered.

Version-1 `pi-junie-goal-policy` custom entries live only in the isolated bridge transcript:
public runtime API version, goal/generation, approved cap, accrued USD, hashed Pi source identities/checkpoints,
entry cursors and one-to-one response/entry aliases, policy state/cause and update time. The baseline uses one
checkpoint per source, not a hash per historical entry. After the initial record, version-1 deltas with
`chain: "entry"` hash the previous stored entry and append only dirty sources/cursors/aliases. Unchanged boundary
notifications do not serialize the ledger. Replay validates each delta into indexed source/observation maps,
then validates/clones final state once; hashing, cloning and persisted bytes grow with the entries, not cumulative
state multiplied by every save. Missing/corrupt links fail closed. Legacy state-hash deltas remain readable (their
old cumulative links still require validation), then one full checkpoint retires that chain at the next save.
Reopening/forking restores only the selected branch's chain, retains final child charges and never starts paid
work or restores Brave.
Missing, malformed or unknown policy disables execution with `/goal clear` recovery, not an assumed fresh budget.
Objective edits preserve the ledger; clear retires it; a new explicit goal checkpoints all prior planning/usage.

Instance-local guards on Pi's public model runtime cover ordinary/retry calls, registry helpers (including actual
Junie Cost summaries), cache warming and native compaction. Authoritative entries are refreshed at tool/provider
boundaries and helper completion. Assistant, standalone usage and compaction/branch summary categories count all
billing channels. Pending/stored observations and aggregated summaries are linked rather than double counted.
Registered in-process children/grandchildren get checkpoints before binding/session_start and before their first
request; their billing observers outlive visible relay completion for final drains. At the unrounded USD cap, the
persisted latch denies continuation and provider/tool dispatch, pauses the native runtime and aborts managed
parent/children plus helper request signals. Async provider payload transforms recheck the policy before dispatch.
Final in-flight charges may overshoot and increase the limited panel; edit/model tool changes cannot reset it.
Clear remains separate and does not abort current requests/tools. Paused, limited, disabled and completed
generations leave ordinary chat/tools usable outside the goal policy; their spend does not change retained goal
accounting. Goal-owned in-flight work keeps its original policy/latch and final drain. Reopening terminal/paused
state does not scan later ordinary-chat entries into that generation. Provider billing/usage exhaustion, including
depleted credit balances, persists a distinct provider-limited cause and panel (not a USD-cap claim). Explicit
request/token-rate quotas and retry-shortly throttles do not latch that state; ambiguous bare quota errors remain
ordinary failures. Transient errors/cancellation remain hidden.
Every awaited setup/plan handoff rechecks generation, cancellation, session identity/readiness and closure before
activation or returning to setup, so acknowledged clear cannot be undone by a late plan exit.
Close invalidates publication first, aborts/awaits managed work, then drains accounting before disposal.

Finite caps require explicit valid model prices (including explicit free zero) and observed usage. Unknown models,
missing usage, policy storage failures and external/unadopted child runtimes fail closed. A provider/helper rejection
without usage still disables execution: its bounded, credential-redacted provider diagnostic is retained in the
visible/persisted stop reason, not replaced by a pricing suggestion or secondary abort cleanup. A rejected request
is not assumed free. Web plugin model paths and image/classifier operations have no guaranteed bridge usage oracle
and are rejected under finite caps rather than treated as free; uncapped/native Pi policy is unchanged.
An owner-authorized local Junie Cost copy repair omits auxiliary temperature overrides (some reasoning models reject
them); it changes neither primary sampling nor the helper's plain-Pi fail-open fallback. The copied provider is
unchanged. `test/goal-helper.test.ts` covers ACP → actual goal/Junie Cost copies → fake OpenAI Responses proxy:
large-output summaries succeed without forced sampling, while a helper rejection disables the goal with a safe
cause, preserved parent spending and no further paid requests, including on reopen.
`test/goal-cost.test.ts` exercises the ledger plus the real runtime/fake proxy, actual Junie Cost helper, native
compaction, parallel children/grandchildren, pricing/usage failures, async pre-dispatch race, edit/reopen/clear and
no-post-latch-request oracles.

`pi/goal-presentation.ts` defines one pure predicate for live `TranscriptStream` and selected-branch history.
Only the hosted `get_goal`/`create_goal`/`update_goal` names are candidates. A result is redundant only when it
succeeded, its structured details contain no error/hidden-state reason, and a functioning panel displays that
same goal identity and objective. Active/complete results can be replaced; paused/waiting/blocked, native
budget-limit diagnostics (not replaced by USD-credit counters), absent, malformed or diagnostic results cannot.
Live candidate rows are held until completion; failure or an interrupted stream flushes the full retained row,
never an orphan update. Other tools and native tool text are
unchanged. Child streams never inherit a parent's goal projection. History applies the same predicate using the
currently restored panel; paused-on-load, cleared, disabled or unsupported sessions show their native historical
rows instead. Suppression never deletes or rewrites stored tool results. Goal command confirmations, setup/soft-cap
disclosures and recovery text are ordinary messages and stay visible.

`test/goal-projection.test.ts` covers successful replacement, failures, plugin-only statuses, stale identity/objective,
interrupted calls, child relay and non-panel/unavailable fallback. Its wire cases use the actual copy and fake proxy,
including load/clear and retained diagnostics, alongside `test/goal.test.ts`'s sanitized recorded setup/state tests.
These offline checks are not an AIR or native hand check. P6 attended evidence on reviewed build `17cb95e` now
preserves an implemented pi-junie↔AIR clear request, matching `{}` and both null metadata aliases; Junie clear
baseline evidence remains absent. The owner reported completion in the earlier session, with complete snapshots
verified by the coordinator, and clear in a separate new session. See `test/fixtures/goal-evidence.md` for exact
prefix/fixture hashes and raw line provenance. Only completion and explicit clear success are established here:
repeated clear, Stop-vs-clear during an active tool, other AIR scenarios and separate interactive/headless native
checks are not claimed passed. The spec is not marked implemented; remaining validation and owner merge remain
separate gates.

Subsequent owner validation adds attended objective-edit evidence: coordinator inspection of set/snapshot/ack
and native entries confirms preserved identity/start/status, policy generation/$5 cap and increasing precise
spend ($0.0091766 → $0.01715405), not a reset. This does not establish every edit/race path. Persisted
reopen/no-auto-resume is externally blocked by AIR's known duplicate-session UI (owner-directed external
scope), not passed or failed. Cap exhaustion, optional planning/cancel, managed-child live behavior, remaining
recovery/idempotency and separate native interactive/headless checks of this AIR branch remain unconfirmed.
The owner requested `lets merge it`, accepting these disclosed gaps as-is rather than asserting they passed.
Final supported-runtime/actual-Node22 automated gates and two fresh independent reviews still precede the
coordinator's authorized main merge; automated failures/new majors are not waived. Main integration changed
no production behavior from reviewed `17cb95e`. This status update is not a new live test or an implemented
status; `scripts/feature done` owns that after main merge.

## 4. Testing: replay simulator

- `scripts/extract-fixture.ts <acp-messages.jsonl> <name>` turns a recorded Junie session into
  `test/fixtures/<name>.json`:
  ```json
  { "name": "...", "source": "...", "client": [ /* AIR -> agent messages, in order */ ],
    "reference": [ /* Junie's replies, for reading only */ ] }
  ```
  It strips IDE-specific noise (MCP server env tokens, proxy keys are replaced with placeholders).
- `test/harness.ts` runs the real ACP driver over an in-memory transport against a `FakeBackend`, or
  against the real Pi bridge with a stubbed model. It replays the `client` messages in order and waits for
  each request's response.
- Tests check behaviour, not byte equality with Junie: every request gets a response with the same id,
  the right backend calls happen, the model option lists the bound slots' models, and prompts stream
  `agent_message_chunk` and end with `end_turn`.
- New AIR <-> Junie recordings become new fixtures, and failing tests show what is still missing.

## 5. Running in AIR

`bin/pi-air` (bash) runs `node src/main.ts`. It's registered in `~/.jetbrains/acp.json`:

```json
"pi-junie": { "command": "<repo>/bin/pi-air", "args": [], "env": {} }
```

The log goes to `.pi-dev/pi-air.log` (`PI_AIR_LOG=<file>` overrides it): the wire in both directions, secrets
redacted, plus diagnostics. It is the source for debugging and for future fixtures.

## 6. Milestones

1. Spec, repo layout, and fixture extraction.
2. ACP driver and core plus replay tests with `FakeBackend` (handshake, providers, session/new model list).
3. Pi bridge: provider binding and curated models; the model list comes from Pi's catalog.
4. Prompting: plain chat through the AIR proxy, streaming, cancel, model switch.
5. Launcher, the acp.json entry, and a live check in AIR.
6. Done since: tools and permissions, sessions (list, load, resume), effort, commands and skills, client MCP
   servers, steering, failures, phases, plugins (subagents, todo list, plan mode, web access), the ingrazzio slot
   with Junie Lite and the Default group.
7. Goal setup/state/control, USD soft caps and conditional presentation have offline coverage (§3.5); reviews and
   attended AIR/native checks remain outstanding. Not marked implemented until the required hand evidence.
8. Next (not started): plan file links, plan-mode `defaultPlanTools`, fork points, session archive / rename, session instructions, ACP v2 codec.

## 7. Out of scope for now

File/terminal client capabilities (AIR sends `fs:false`, `terminal:false`), auth methods, `_providers/models`,
ACP v2 steering (`session/prompt` during a turn), background subagents.
