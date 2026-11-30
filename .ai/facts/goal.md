# pi-junie-goal: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/goal`, version 0.7.8
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: Persistent Pi goals with observable session controls, maintained copy of pi-codex-goal 0.7.8.
- Pi manifest: extensions `./extensions`; prompts `./prompts`
- Import paths: `pi-junie-goal` → `./src/index.ts`, `pi-junie-goal/control` → `./src/control.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`
- Node: `>=24.0.0`
- Scripts: `npm run check`, `npm run test`

## Slash commands it registers in Pi

| Name | Description | Where |
| --- | --- | --- |
| `goal` | Show or manage the current Codex-style goal. | `src/commands.ts` |

## Tools it gives the model

| Name | Description | Where |
| --- | --- | --- |
| `create_goal` | Create a Codex-style long-running goal for this pi session. | `src/tools.ts` |
| `get_goal` | Get the current Codex-style goal and usage for this pi session. | `src/tools.ts` |
| `update_goal` | Mark the goal complete only after the objective is achieved, waiting with a reason naming background work that will deliver its own message, or blocked with a … | `src/tools.ts` |

## Pi events it listens to

| Event | Where |
| --- | --- |
| `agent_end` | `src/goal-runtime-events.ts` |
| `agent_start` | `src/goal-runtime-events.ts` |
| `before_agent_start` | `src/goal-runtime-events.ts` |
| `context` | `src/goal-runtime-events.ts` |
| `input` | `src/goal-runtime-events.ts` |
| `message_end` | `src/goal-runtime-events.ts` |
| `message_start` | `src/goal-runtime-events.ts` |
| `session_before_compact` | `src/goal-runtime-events.ts` |
| `session_compact` | `src/goal-runtime-events.ts` |
| `session_compact_failed` | `src/goal-runtime-events.ts` |
| `session_shutdown` | `src/goal-runtime-events.ts` |
| `session_start` | `src/control.ts`, `src/goal-runtime-events.ts` |
| `session_tree` | `src/goal-runtime-events.ts` |
| `tool_execution_end` | `src/goal-runtime-events.ts` |
| `turn_end` | `src/goal-runtime-events.ts` |
| `turn_start` | `src/goal-runtime-events.ts` |

## Entries it saves in the session file

| Custom entry type | Where |
| --- | --- |
| `pi-codex-goal` | `src/goal-accounting.ts`, `src/goal-delivery.ts`, `src/goal-persistence.ts`, `src/goal-state-controller.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `PI_CODEX_GOAL_TOKEN_BUDGET_POLICY` | `src/goal-runtime-controller.ts`, `src/tools.ts` |

## Names and lists the code declares as data

- `GOAL_CONTROL_API_VERSION` in `src/control.ts`: `1`
- `GOAL_COMPACTION_INPUT_EVENT` in `src/goal-compaction.ts`: `pi-codex-goal:compaction-input`
- `STATUS_INSPECTION_ONLY_CONTINUATION_REASON` in `src/goal-runtime-event-utils.ts`: `continuation only re-inspected goal status with no actionable progress`
- `CONTEXT_OVERFLOW_SIGNATURE` in `src/recovery.ts`: `context_overflow`
- `HOST_OVERFLOW_RECOVERY_REASON` in `src/recovery.ts`: `recovering from context overflow`
- `MAX_CONTEXT_COMPACTION_RETRIES` in `src/recovery.ts`: `1`
- `CONTINUATION_RETRY_MS` in `src/runtime-config.ts`: `50`
- `RUNTIME_PERSIST_INTERVAL_MS` in `src/runtime-config.ts`: `60000`
- `MIN_TOKEN_BUDGET` in `src/state.ts`: `500000`
- `CUSTOM_ENTRY_TYPE` in `src/types.ts`: `pi-codex-goal`
- `MAX_OBJECTIVE_CHARS` in `src/types.ts`: `8000`

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/clipboard.ts` |  | `ClipboardCopyResult`, `copyTextToClipboard` |
| `src/commands.ts` |  | `CommandHost`, `GoalCommandContext`, `GoalCommandPi`, `handleGoalCommand`, `registerGoalCommand` |
| `src/continuation-scheduler.ts` |  | `createContinuationScheduler` |
| `src/control.ts` |  | `DeepReadonly`, `GOAL_CONTROL_API_VERSION`, `GoalControlErrorCode`, `GoalControlResult`, `GoalControlSnapshot`, `GoalController`, `GoalExtensionOptions`, `ThreadGoal`, `createGoalExtension` |
| `src/format.ts` |  | `GoalToolRecord`, `GoalToolResponse`, `completionBudgetReport`, `formatBudget`, `formatCompactTokenValue`, `formatDuration`, `formatFooterStatus`, `formatGoalObjective`, `formatGoalSummary`, `formatInteger`, `formatTokenValue`, `goalToolResponse`, `remainingTokens`, `toToolGoal`, `toToolText` |
| `src/goal-accounting.ts` |  | `AccountingState`, `AssistantTurnMessage`, `AssistantUsage`, `assistantTurnTokens`, `assistantTurnTokensForToolCall`, `createAccountingState`, `createGoalAccounting`, `isAbortedAssistantMessage`, `isToolUseAssistantMessage` |
| `src/goal-compaction.ts` |  | `GOAL_COMPACTION_INPUT_EVENT`, `filterGoalCompactionInput`, `registerGoalCompactionFilter` |
| `src/goal-delivery.ts` |  | `ActiveGoalQueuedDetails`, `CancelledQueuedGoalWorkDetails`, `GoalDeliveries`, `GoalDeliveryDetails`, `GoalDeliveryIdentity`, `GoalDeliveryKind`, `GoalDeliveryMessage`, `createGoalDeliveries`, `goalDeliveryDetails` |
| `src/goal-persistence.ts` |  | `GoalPersistence`, `createGoalPersistence` |
| `src/goal-runtime-agent-handlers.ts` |  | `createAgentEventHandlers` |
| `src/goal-runtime-controller.ts` |  | `GoalRuntimeController`, `createGoalRuntimeController`, `registerGoalRuntimeController` |
| `src/goal-runtime-event-handler-types.ts` |  | `GoalAccountingPort`, `GoalRuntimeAgentHandlerContext`, `GoalRuntimeContinuationPort`, `GoalRuntimeEventContext`, `GoalRuntimeEventHandlers`, `GoalRuntimeInputContextHandlerContext`, `GoalRuntimeOverflowRecoveryContext`, `GoalRuntimeSessionHandlerContext`, `GoalRuntimeStatusPort`, `GoalRuntimeTurnHandlerContext`, `MessageEndEvent`, `MessageEndEventResult`, `MessageStartEvent`, `ProviderLimitAutoResumePort`, `RecoveryRuntimePort`, `StaleQueuedWorkEffectContext`, `ToolExecutionEndEvent` |
| `src/goal-runtime-event-handlers.ts` |  | `GoalRuntimeEventHandlers`, `MessageEndEvent`, `MessageStartEvent`, `ToolExecutionEndEvent`, `createGoalRuntimeEventHandlers` |
| `src/goal-runtime-event-utils.ts` |  | `STATUS_INSPECTION_ONLY_CONTINUATION_REASON`, `applyStaleQueuedWorkEffects`, `getContextWindow`, `handleAgentErrorMessage`, `isGoalStatusInspectionToolName`, `isStatusInspectionOnlyToolRun`, `recordAssistantContextOverflow`, `runStaleQueuedWorkPlan`, `shouldPauseStatusInspectionOnlyContinuation` |
| `src/goal-runtime-events.ts` |  | `registerGoalRuntimeEvents` |
| `src/goal-runtime-input-context-handlers.ts` |  | `createInputContextEventHandlers` |
| `src/goal-runtime-session-handlers.ts` |  | `createSessionEventHandlers`, `pendingRecoveryShutdownReason` |
| `src/goal-runtime-state.ts` |  | `GoalRuntimeState`, `createGoalRuntimeState` |
| `src/goal-runtime-status.ts` |  | `StatusContext`, `createGoalRuntimeStatus` |
| `src/goal-runtime-turn-handlers.ts` |  | `createTurnEventHandlers` |
| `src/goal-state-controller.ts` |  | `GoalStateController`, `createGoalStateController` |
| `src/goal-transition-effects.ts` |  | `GoalTransitionEffect`, `GoalTransitionEffectHandlers`, `appendGoalTransitionEffectOnce`, `applyGoalTransitionEffects`, `mergeGoalTransitionEffects` |
| `src/goal-transition.ts` |  | `GoalTransitionEffect`, `GoalTransitionEffectHandlers`, `GoalTransitionPlan`, `GoalTransitionRequest`, `applyGoalTransitionEffects`, `planGoalTransition`, `reloadGoalRuntimeEffects` |
| `src/goal-validation.ts` |  | `isGoalCustomEntry`, `isGoalStatus`, `isGoalUsage`, `isRuntimeUsageGoalStatus`, `isThreadGoal` |
| `src/index.ts` |  | `default` |
| `src/prompts.ts` |  | `GOAL_TOOL_NAME_GUIDANCE`, `TOOL_PROMPT_GUIDELINES`, `budgetLimitPrompt`, `compactContinuationPrompt`, `continuationPrompt`, `escapeXmlText`, `goalToolReference` |
| `src/provider-limit-auto-resume.ts` |  | `createProviderLimitAutoResumeScheduler` |
| `src/queued-goal-work.ts` |  | `QueuedGoalWorkCancellation`, `agentEndMessagesIncludeQueuedGoalWork`, `cancelQueuedGoalWork`, `pendingStaleQueuedGoalWorkIdsFromMessages`, `queuedGoalDeliveryId` |
| `src/recovery-adapters.ts` |  | `OverflowCheckAssistantMessage`, `assistantMessageForOverflowCheck` |
| `src/recovery-machine.ts` |  | `GoalRecoveryMachineState`, `RecoveryAction`, `RecoveryPhase`, `createGoalRecoveryMachine`, `isRepeatOverflowCompactionDue`, `recoveryPhaseBlocksContinuation`, `recoveryPhaseNeedsUserStartTurn` |
| `src/recovery-phase.ts` |  | `RecoveryPhase`, `applyPersistedHostOverflowUserReset`, `clearHostOverflowRecoveryActive`, `clearHostOverflowUserReset`, `hostOverflowRecoveringNeedsUserStartPhase`, `idleRecoveryPhase`, `recoveryPhaseBlocksContinuation`, `recoveryPhaseNeedsUserStartTurn` |
| `src/recovery-runtime.ts` |  | `createGoalRecoveryRuntime` |
| `src/recovery.ts` |  | `AssistantErrorMessage`, `CONTEXT_OVERFLOW_SIGNATURE`, `ErrorRecoveryCounters`, `HOST_OVERFLOW_RECOVERY_REASON`, `MAX_CONTEXT_COMPACTION_RETRIES`, `RecoveryAttention`, `countersForFailureSignature`, `createErrorRecoveryCounters`, `createRecoveryPausedAttention`, `createRecoveryPendingAttention`, `failureSignature`, `formatRecoveryAttention`, `isAssistantContextOverflow`, `isContextOverflowError`, `isErrorAssistantMessage`, `isProviderLimitError`, `isRecoveryPendingAttention`, `isRetryableTransientError`, `isSuccessfulAssistantTurn`, `reasonFromRecoveryPendingAttention`, `recoveryAttentionMessage`, `recoveryPausedAttentionMessage`, `recoveryPendingAttentionMessage` |
| `src/runtime-config.ts` |  | `CONTINUATION_RETRY_MS`, `PROVIDER_LIMIT_AUTO_RESUME_MS`, `RUNTIME_PERSIST_INTERVAL_MS` |
| `src/stale-queued-work-guard.ts` |  | `AgentEndMessage`, `StaleQueuedWorkEffect`, `StaleQueuedWorkGuard`, `StaleQueuedWorkLifecycleKind`, `StaleQueuedWorkPlan`, `createStaleQueuedWorkGuard` |
| `src/stale-queued-work-obligations.ts` |  | `AbortingAgentEndConsumption`, `consumeAbortingAgentEnd`, `consumePendingStaleAgentEnd`, `markAllObligationsOlder`, `obligationsForStaleAbort`, `setAnonymousMatching` |
| `src/stale-queued-work-reducer-defaults.ts` |  | `ABORTING_TURN_EVENT_DEFAULTS`, `AWAITING_TERMINAL_CLEANUP_EVENT_DEFAULTS`, `EventDefaultAction`, `IDLE_EVENT_DEFAULTS`, `LifecycleEventDefaults`, `OBSERVING_TURN_EVENT_DEFAULTS` |
| `src/stale-queued-work-reducer.ts` |  | `AgentEndMessage`, `StaleQueuedWorkEffect`, `StaleQueuedWorkEvent`, `StaleQueuedWorkLifecycleKind`, `StaleQueuedWorkPlan`, `StaleQueuedWorkState`, `StaleQueuedWorkTransitionResult`, `createInitialStaleQueuedWorkState`, `lifecycleKindFromState`, `reduceStaleQueuedWork` |
| `src/stale-queued-work-terminal-cleanup.ts` |  | `awaitingFromCleanup`, `cloneTerminalCleanup`, `consumePendingStaleTurnEnd`, `noteTerminalEvents`, `resolveLifecycleAfterTerminalCleanup`, `terminalCleanupHasPending` |
| `src/stale-queued-work-types.ts` |  | `AbortingTurnState`, `AgentEndMessage`, `AgentEndObligation`, `AwaitingTerminalCleanupState`, `ObservingTurnState`, `StaleQueuedWorkEffect`, `StaleQueuedWorkEvent`, `StaleQueuedWorkLifecycleKind`, `StaleQueuedWorkPlan`, `StaleQueuedWorkState`, `StaleQueuedWorkTransitionResult`, `TerminalCleanup`, `TerminalObligationPhase` |
| `src/state.ts` |  | `ApplyUsageOptions`, `MIN_TOKEN_BUDGET`, `TokenBudgetPolicy`, `applyUsage`, `canResumeGoal`, `clearEntry`, `cloneGoal`, `cloneUsage`, `createGoal`, `createThreadGoal`, `goalWithLiveUsage`, `goalsEquivalent`, `hostOverflowCapResetEntry`, `isAccountableGoal`, `isGoalCustomEntry`, `isGoalStatus`, `isGoalUsage`, `isRuntimeUsageGoalStatus`, `isThreadGoal`, `parseTokenBudgetPolicy`, `reconstructGoal`, `reconstructHostOverflowCapNeedsUserReset`, `replaceGoal`, `runtimeUsageEntry`, `setEntry`, `statusAfterBudgetLimit`, `unixSeconds`, `updateGoalStatus`, `validateObjective`, `validateTokenBudget` |
| `src/tools.ts` |  | `ToolHost`, `registerGoalTools` |
| `src/types.ts` |  | `CUSTOM_ENTRY_TYPE`, `GoalCustomEntry`, `GoalEntrySource`, `GoalResult`, `GoalSnapshot`, `GoalStatus`, `GoalUsage`, `MAX_OBJECTIVE_CHARS`, `RuntimeUsageGoalStatus`, `SessionEntryLike`, `ThreadGoal` |
| `src/validation.ts` | Object-shaped input at JSON and extension-event boundaries, including legacy arrays. | `isRecord` |
| `extensions/index.ts` |  | `default` |
