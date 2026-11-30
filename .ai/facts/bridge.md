# pi-junie: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/bridge`, version 0.1.0
- Role: not a Pi package: the ACP agent that AIR starts
- Description: ACP bridge that runs Pi as an agent of JetBrains AIR
- Import paths: none (nothing imports this package)
- Uses packages of this repository: `pi-junie-config`, `pi-junie-cost`, `pi-junie-goal`, `pi-junie-jetbrains-ai`, `pi-junie-run-details`
- Uses Pi packages: `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`
- Scripts: `npm run check`, `npm run test`

## Tools it gives the model

| Name | Description | Where |
| --- | --- | --- |
| `ask_user` | Ask the user one or more questions simultaneously. Each question can be a free-form text question, a choice question (single or multi-select), or both. All que… | `src/pi/ask-user.ts` |
| `execute_tool` | Controls the connected JetBrains IDE. Use only when explicitly instructed by the user or by a skill you have already read because it is relevant to the user's … | `src/pi/junie-compat.ts` |

## Model providers it registers

| Name | Where |
| --- | --- |
| `AIR JetBrains AI` | `src/pi/backend.ts` |

## Pi events it listens to

| Event | Where |
| --- | --- |
| `before_agent_start` | `src/pi/subagents.ts` |
| `message_end` | `src/pi/stream-errors.ts` |
| `tool_call` | `src/pi/backend.ts` |

## Entries it saves in the session file

| Custom entry type | Where |
| --- | --- |
| `pi-junie-goal-policy` | `src/pi/goal-cost-policy.ts` |

## Entries of others it reads from the session file

| Custom entry type | Where |
| --- | --- |
| `plan-mode-state` | `src/pi/plan-mode.ts` |

## Commands it offers to the client (AIR's command list)

| Command | Kind | Description | Where |
| --- | --- | --- | --- |
| `/compact` | builtin | Summarize the conversation so far to free up context | `src/pi/backend.ts` |
| `/goal` | goal | Set a goal to keep pursuing. Clear saved goals with /goal clear. | `src/pi/backend.ts` |
| `/new` | new_session | Open a new empty chat | `src/pi/backend.ts` |
| `/plan` | plan_mode | Switch to plan mode with an optional task, or leave it with /plan off | `src/pi/backend.ts` |
| `/run-details` | builtin | Show process, session and logging details | `src/pi/backend.ts` |
| `/stats` | builtin | Tokens and cost of this chat: per model and per prompt | `src/pi/backend.ts` |

## Protocol methods named in its ACP layer

| Method | Where |
| --- | --- |
| `_auth/status_update` | `src/acp/agent.ts` |
| `_session/goal` | `src/acp/goal.ts` |
| `_session/steering` | `src/acp/agent.ts` |
| `elicitation/create` | `src/acp/agent.ts` |
| `providers/disable` | `src/acp/agent.ts` |
| `providers/list` | `src/acp/agent.ts` |
| `providers/set` | `src/acp/agent.ts` |
| `session/cancel` | `src/acp/agent.ts` |
| `session/close` | `src/acp/agent.ts` |
| `session/fork` | `src/acp/agent.ts` |
| `session/list` | `src/acp/agent.ts` |
| `session/load` | `src/acp/agent.ts` |
| `session/new` | `src/acp/agent.ts` |
| `session/prompt` | `src/acp/agent.ts` |
| `session/request_permission` | `src/acp/agent.ts` |
| `session/resume` | `src/acp/agent.ts` |
| `session/set_config_option` | `src/acp/agent.ts` |
| `session/update` | `src/acp/agent.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `JUNIE_HOME` | `src/pi/backend.ts` |
| `JUNIE_LOG_PROMPT_USAGE` | `src/pi/backend.ts` |
| `PI_AIR_DEBUG` | `src/main.ts` |
| `PI_AIR_GOAL` | `src/main.ts`, `src/pi/goal-runtime.ts` |
| `PI_AIR_JUNIE_COST` | `src/main.ts` |
| `PI_AIR_JUNIE_EXECUTE_TOOL` | `src/main.ts` |
| `PI_AIR_LOG` | `src/main.ts` |
| `PI_AIR_PLUGINS` | `src/main.ts`, `src/pi/goal-runtime.ts` |
| `PI_AIR_RUN_DETAILS` | `src/main.ts` |
| `PI_AIR_TRUST_PROJECT` | `src/main.ts` |
| `PI_AIR_WELCOME` | `src/main.ts` |
| `PI_AIR_WIRE` | `src/main.ts` |
| `PI_CODING_AGENT_SESSION_DIR` | `src/pi/backend.ts` |

## Names and lists the code declares as data

- `STEERING_METHOD` in `src/acp/agent.ts`: `_session/steering`
- `BRAVE_CONFIG_ID` in `src/acp/codec.ts`: `brave_mode`
- `ECO_CONFIG_ID` in `src/acp/codec.ts`: `eco`
- `EFFORT_CONFIG_ID` in `src/acp/codec.ts`: `effort`
- `MODEL_CONFIG_ID` in `src/acp/codec.ts`: `model`
- `MODE_CONFIG_ID` in `src/acp/codec.ts`: `mode`
- `AGENT_FILE_CHANGE_REPORT` in `src/acp/file-changes.ts`: `agentFileChangeReport`
- `GOAL_METHOD` in `src/acp/goal.ts`: `_session/goal`
- `PROTOCOL_VERSION` in `src/acp/wire.ts`: `1`
- `ASK_USER_TOOL` in `src/pi/ask-user.ts`: `ask_user`
- `DEFAULT_DISCOVERY_TIMEOUT_MS` in `src/pi/discovery.ts`: `5000`
- `GOAL_POLICY_ENTRY` in `src/pi/goal-cost.ts`: `pi-junie-goal-policy`
- `FLAG_ECO_MODE_IMPLEMENTATION` in `src/pi/ingrazzio.ts`: `ECO_MODE_IMPLEMENTATION`
- `FLAG_JUNIE_MIXES` in `src/pi/ingrazzio.ts`: `JUNIE_MIXES`
- `IDE_ROUTER_MCP_NAME` in `src/pi/junie-compat.ts`: `mcp__jetbrains_air_ide__execute_tool`
- `IDE_ROUTER_TOOL` in `src/pi/junie-compat.ts`: `execute_tool`
- `IDE_SERVER` in `src/pi/junie-compat.ts`: `jetbrains_air_ide`
- `PLAN_COMPLETE_TOOL` in `src/pi/plan-mode.ts`: `plan_mode_complete`
- `PLAN_MODE_PLUGIN` in `src/pi/plan-mode.ts`: `@narumitw/pi-plan-mode`
- `PLAN_MODE_TOOLS` in `src/pi/plan-mode.ts`: `plan_mode_complete`, `plan_mode_question`
- `REVIEW_PLAN_ID` in `src/pi/plan-mode.ts`: `plan`
- `ECO_PLANNING_TOOLS` in `src/pi/plugins.ts`: `create_plan`, `report_plan`
- `GOAL_PLUGIN` in `src/pi/plugins.ts`: `pi-junie-goal`
- `GOAL_TOOLS` in `src/pi/plugins.ts`: `get_goal`, `create_goal`, `update_goal`
- `JUNIE_COST_PLUGIN` in `src/pi/plugins.ts`: `pi-junie-cost`
- `ORIGINAL_GOAL_PLUGIN` in `src/pi/plugins.ts`: `pi-codex-goal`
- `SUBAGENTS_PLUGIN` in `src/pi/plugins.ts`: `@tintinweb/pi-subagents`
- `SUBAGENT_TOOLS` in `src/pi/plugins.ts`: `Agent`, `get_subagent_result`, `steer_subagent`
- `TODO_PLUGIN` in `src/pi/plugins.ts`: `@juicesharp/rpiv-todo`
- `TODO_TOOLS` in `src/pi/plugins.ts`: `todo`
- `PLACEHOLDER_API_KEY` in `src/pi/proxy-auth.ts`: `air-proxy`
- `RETRYABLE_PREFIX` in `src/pi/stream-errors.ts`: `Stream was interrupted`
- `AGENT_TOOL` in `src/pi/subagents.ts`: `Agent`
- `TODO_PLAN_ID` in `src/pi/todo.ts`: `main`
- `TODO_TOOL` in `src/pi/todo.ts`: `todo`
- `BRIDGE_TOOLS` in `src/pi/tools.ts`: `read`, `grep`, `find`, `ls`, `edit`, `write`, `bash`
- `FETCH_CONTENT_TOOL` in `src/pi/web-access.ts`: `fetch_content`
- `SOURCE_CHECK_TOOL` in `src/pi/web-access.ts`: `source_check`
- `STORED_CONTENT_TOOL` in `src/pi/web-access.ts`: `get_search_content`
- `WEB_ACCESS_PLUGIN` in `src/pi/web-access.ts`: `pi-web-access`
- `WEB_ACCESS_TOOLS` in `src/pi/web-access.ts`: `web_search`, `source_check`, `fetch_content`, `get_search_content`
- `WEB_READ_TOOLS` in `src/pi/web-access.ts`: `web_search`, `source_check`, `get_search_content`
- `WEB_SEARCH_TOOL` in `src/pi/web-access.ts`: `web_search`

`PERMISSION_OPTIONS` in `src/acp/codec.ts`:

| optionId | name | kind |
| --- | --- | --- |
| allow_once | Allow once | allow_once |
| allow_always | Allow for this chat | allow_always |
| reject | Reject | reject_once |

`AIR_FEATURE_RULES` in `src/compat/features.ts`:

| feature | description | requires | status |
| --- | --- | --- | --- |
| nativeSubagentSessions | Child sessions for subagents | [{"plugin":"@tintinweb/pi-subagents","minVersion":"0.26.0"}] | available |
| customInstructions | Session instructions from AIR on session/new | [] | planned |
| providerModels | _providers/models catalog probe | [] | planned |
| sessionIndex | Session list with AIR metadata | [] | planned |
| planFile | Plan files linked to plan updates | [{"plugin":"plan-mode"}] | planned |
| agentFileChangeReport | Changed-file reports after a turn | [] | available |

## Not resolved

The script could not turn these into a name; read the file.

- `registerProvider(bridgeProviderId(slot.id))` in `src/pi/backend.ts`
- `registerProvider(provider.providerId)` in `src/pi/backend.ts`

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/acp/agent.ts` | ACP agent driver: dispatches ACP methods from the client (AIR) to an AgentBackend (core port). | `AcpAgent`, `AcpAgentOptions`, `STEERING_METHOD` |
| `src/acp/codec.ts` |  | `BRAVE_CONFIG_ID`, `ECO_CONFIG_ID`, `EFFORT_CONFIG_ID`, `EffortState`, `MODEL_CONFIG_ID`, `MODE_CONFIG_ID`, `MessageIds`, `PERMISSION_OPTIONS`, `decodeBraveValue`, `decodeClientProfile`, `decodeCommand`, `decodeEcoValue`, `decodeListLimit`, `decodeMcpServers`, `decodeMixValue`, `decodeModeValue`, `decodeModelValue`, `decodePermissionOutcome`, `decodePlanDecision`, `decodePrompt`, `decodeProviderBinding`, `decodeQuestionAnswers`, `decodeSkillRoots`, `encodeBraveOption`, `encodeCommands`, `encodeConfigOptions`, `encodeEffortOption`, `encodeHistory`, `encodeModeOption`, `encodeModelValue`, `encodePermissionRequest`, `encodePlan`, `encodePlanReview`, `encodePlanReviewDone`, `encodePromptResult`, `encodeProviderList`, `encodeQuestionForm`, `encodeSessionFailure`, `encodeSessionSummary`, `encodeToolUpdate`, `encodeTurnEvent`, `isAirClient`, `standaloneMessage` |
| `src/acp/file-changes.ts` | AIR's per-turn changed-files report (`agentFileChangeReport`, Junie's | `AGENT_FILE_CHANGE_REPORT`, `decodeFileChangeReportRequest`, `encodeFileChangeReport` |
| `src/acp/goal.ts` | ACP v1 goal envelopes and the recorded typed setup form. No Pi/runtime imports. | `GOAL_DESCRIPTOR`, `GOAL_METHOD`, `decodeGoalSetup`, `encodeGoalSetup`, `encodeGoalSnapshot` |
| `src/acp/jsonrpc.ts` | Minimal JSON-RPC 2.0 peer over a message transport (newline-delimited JSON on stdio in production, | `JsonObject`, `JsonRpcId`, `JsonRpcPeer`, `NotificationHandler`, `RequestHandler`, `RpcError`, `Transport` |
| `src/acp/wire.ts` | Raw ACP v1 wire shapes as AIR and Junie use them, including JetBrains `_meta` extensions. | `AirMetaEnvelope`, `BooleanConfigOption`, `ConfigOption`, `ContentBlock`, `InitializeParams`, `InitializeResult`, `PROTOCOL_VERSION`, `ProviderListEntry`, `ProvidersSetParams`, `SelectConfigOption`, `SelectGroup`, `SelectOption`, `SessionPromptParams`, `SessionUpdate`, `WithMeta` |
| `src/compat/features.ts` | Compatibility layer: maps client-side product features (AIR `_meta.jetbrains.air.capabilities`) | `AIR_FEATURE_RULES`, `FeatureResolution`, `FeatureRule`, `InstalledPlugin`, `PluginRequirement`, `compareVersions`, `resolveFeatures` |
| `src/compat/goal.ts` | Goal support uses descriptor metadata, NOT an invented AIR capability-array string. | `GoalAvailability`, `GoalAvailabilityFacts`, `resolveGoalAvailability` |
| `src/core/goal.ts` | Neutral goal contracts. Native token accounting and the bridge's USD policy are separate units. | `GoalControl`, `GoalPolicyState`, `GoalRuntimeStatus`, `GoalSetupRequest`, `GoalSetupResult`, `GoalSnapshot`, `displayedGoalStatus`, `validGoalObjective` |
| `src/core/log.ts` | Tiny structured logger shared by all layers. The sink is decided by the composition root. | `LogLevel`, `LogSink`, `Logger`, `createLogger`, `redactSecrets`, `silentLogger` |
| `src/core/ports.ts` | Ports: what the protocol side needs from an agent implementation. | `AgentBackend`, `BackendSession`, `GoalSetupAsk`, `PermissionAsk`, `PlanReviewAsk`, `QuestionAsk`, `SessionContext`, `TurnSink` |
| `src/core/types.ts` | Neutral domain types shared by the ACP driver and the Pi bridge. | `AgentIdentity`, `ApprovalMode`, `ClientProfile`, `CommandInfo`, `HistoryItem`, `McpServerSpec`, `MessagePhase`, `ModelChoice`, `ModelGroup`, `ModelMix`, `ModelRef`, `PermissionDecision`, `PermissionRequest`, `PlanDecision`, `PlanEntry`, `PlanEntryStatus`, `PlanReview`, `PlanUpdate`, `PromptImage`, `PromptInput`, `ProviderBinding`, `ProviderSlot`, `ProviderSlotState`, `Question`, `QuestionAnswers`, `QuestionForm`, `SessionSummary`, `SteerResult`, `SubagentEvent`, `SubagentState`, `ToolKind`, `ToolStatus`, `ToolUpdate`, `TurnEvent`, `TurnFailure`, `TurnResult`, `TurnStop` |
| `src/main.ts` | Composition root: ACP over stdio (driver) + Pi (bridge). Started by AIR via bin/pi-air. |  |
| `src/pi/ask-user.ts` | `ask_user`: the agent asks the user questions through a client form. Copied from Junie's AskUserAgentAction | `ASK_USER_DECLINED_NOTE`, `ASK_USER_DESCRIPTION`, `ASK_USER_TOOL`, `askUserTool`, `formatAnswers` |
| `src/pi/backend.ts` | Pi bridge: implements the core AgentBackend port with Pi's SDK. | `PiBackend`, `PiBackendOptions`, `titleFromPrompt` |
| `src/pi/catalog.ts` | Fixed provider slots offered to the client. Which models a slot offers is discovered from the bound proxy | `CUSTOM_MODELS_GROUP`, `DEFAULT_MODEL`, `JETBRAINS_AI_GROUP`, `PickerModel`, `SLOTS`, `SlotDefinition`, `VENDOR_ROUTES`, `VERTEX_PLACEHOLDER`, `bridgeProviderId`, `joinBaseUrl`, `keyAuthHeaders`, `vertexBaseUrl` |
| `src/pi/discovery.ts` | Proxy model discovery: asks AIR's proxy which models this binding may use (an ACL decided by the | `DEFAULT_DISCOVERY_TIMEOUT_MS`, `DiscoveryOptions`, `DiscoveryRequest`, `DiscoveryResult`, `ListedModel`, `discoverModels`, `listingIdMatches`, `parseAccountCatalog` |
| `src/pi/failures.ts` | Turns Pi's error texts into neutral TurnFailures (category, safe title, details, recovery), like Junie's | `classifyFailure`, `isProviderUsageLimit`, `safeProviderDiagnostic` |
| `src/pi/goal-cost-policy.ts` | Instance-local guards on Pi's public model runtime; copied plugins need no bridge-specific accounting hooks. | `GoalCostPolicy`, `installGoalCostGuard` |
| `src/pi/goal-cost.ts` | Bridge-owned USD ledger. Native goal tokens and AIR's rounded credits are never inputs here. | `GOAL_POLICY_ENTRY`, `GoalCostLedger`, `GoalPolicyRecord`, `goalModelPriced` |
| `src/pi/goal-presentation.ts` | A conservative, shared live/history projection. This never changes the native transcript or tool text. | `goalTool`, `redundantGoalTool` |
| `src/pi/goal-runtime.ts` | The only bridge boundary to the maintained goal copy. Runtime imports stay dynamic and Node-gated. | `GoalRuntimeHost`, `GoalRuntimePreflightOptions`, `GoalRuntimeSupport`, `goalAdapterAvailability`, `preflightGoalRuntime` |
| `src/pi/goal-session.ts` | Session-lifetime derivation of the public goal runtime. Native state is the sole lifecycle authority. | `GOAL_RECOVERY`, `GoalSession` |
| `src/pi/ingrazzio.ts` | JetBrains' Ingrazzio API, reached through the route the client gives for the `ingrazzio` provider slot (like the | `FLAG_ECO_MODE_IMPLEMENTATION`, `FLAG_JUNIE_MIXES`, `FeatureFlags`, `INGRAZZIO_SLOT`, `JUNIE_LITE`, `featureFlagsUrl`, `ingrazzioProvider`, `loadFeatureFlags` |
| `src/pi/junie-compat.ts` | Junie compatibility profile: things done only so AIR's Junie-oriented assets work unchanged in Pi. | `IDE_ROUTER_MCP_NAME`, `IDE_ROUTER_TOOL`, `IDE_SERVER`, `JUNIE_COMPAT_DEFAULTS`, `JUNIE_EXECUTE_TOOL_DESCRIPTION`, `JunieCompatOptions`, `ideRouterName`, `ideServerToolExposure`, `junieExecuteToolAlias` |
| `src/pi/mixes.ts` | Junie's model mixes (its Default model group): levels such as Lite / Normal / Hard / Frontier, each a model and an | `MixCatalog`, `MixPreset`, `parseMixCatalog` |
| `src/pi/phases.ts` | Splits an assistant message's streamed text into "commentary" (written while working, before tool calls) | `PhaseSplitter`, `PhaseSplitterOptions`, `signaturePhase` |
| `src/pi/plan-mode.ts` | Plan mode from the @narumitw/pi-plan-mode plugin, driven by the bridge. | `PLAN_COMPLETE_TOOL`, `PLAN_MODE_PLUGIN`, `PLAN_MODE_TOOLS`, `PluginPlanState`, `REVIEW_PLAN_ID`, `readPlanModeState`, `runPlanCommand` |
| `src/pi/plugins.ts` | Pi plugins (pi packages) the bridge knows how to use. The user installs them with Pi itself | `DetectedPlugin`, `ECO_PLANNING_TOOLS`, `GOAL_PLUGIN`, `GOAL_TOOLS`, `JUNIE_COST_PLUGIN`, `ORIGINAL_GOAL_PLUGIN`, `PLAN_MODE_PLUGIN`, `SUBAGENTS_PLUGIN`, `SUBAGENT_TOOLS`, `TODO_PLUGIN`, `TODO_TOOLS`, `WEB_ACCESS_PLUGIN`, `bundledPlugin`, `detectPlugins`, `genericBridgePlugins`, `has`, `pluginDisabled`, `pluginTools`, `pluginWelcomeLines` |
| `src/pi/proxy-auth.ts` | The AIR proxy authenticates the agent through the providers/set headers (`x-air-proxy-key`, ...) and injects | `PLACEHOLDER_API_KEY`, `withoutPlaceholderAuth` |
| `src/pi/run-details-host.ts` | Startup facts supplied by the composition root, never discovered from a later environment read. | `RunDetailsStartup`, `describeRunDetailsStartup` |
| `src/pi/safe-commands.ts` | Brave mode "Auto": shell commands that only read are run without asking. Junie decides this with an LLM safety | `isReadOnlyCommand` |
| `src/pi/session-store.ts` |  | `SessionMeta`, `SessionStore`, `openPiTranscript` |
| `src/pi/stream-errors.ts` | A response stream that breaks off mid-event is a transient failure: retry it like an interrupted stream. | `RETRYABLE_PREFIX`, `retryBrokenStreams` |
| `src/pi/subagents.ts` | Subagents from the @tintinweb/pi-subagents plugin, mirrored as neutral child sessions. | `AGENT_TOOL`, `ChildGate`, `ChildHost`, `RelayOptions`, `SubagentRelay`, `installChildSessionHook`, `markBridgeSession`, `subagentModelsNote`, `withChildHost` |
| `src/pi/todo.ts` | The todo list of the @juicesharp/rpiv-todo plugin as the session's plan. The plugin's `todo` tool returns the | `TODO_PLAN_ID`, `TODO_TOOL`, `todoPlan` |
| `src/pi/tools.ts` | Pi tool events -> neutral tool updates (titles, kinds, locations, output text, edit diffs). | `BRIDGE_TOOLS`, `READ_ONLY_TOOLS`, `ToolTracker`, `toolKind`, `toolLocations`, `toolPath`, `toolResultText`, `toolTitle`, `uniqueLineNumber` |
| `src/pi/transcript.ts` | One Pi session's live events -> neutral transcript events (text with phases, thoughts, tool updates). Used for the | `TranscriptOptions`, `TranscriptStream` |
| `src/pi/web-access.ts` | Web access from the pi-web-access plugin: web search, page/PDF/GitHub fetching, stored results, claim checks. | `FETCH_CONTENT_TOOL`, `SOURCE_CHECK_TOOL`, `STORED_CONTENT_TOOL`, `WEB_ACCESS_PLUGIN`, `WEB_ACCESS_TOOLS`, `WEB_READ_TOOLS`, `WEB_SEARCH_TOOL`, `webToolTitle`, `withoutBackgroundFetch` |
