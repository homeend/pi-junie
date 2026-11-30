# pi-junie-cost: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/junie-cost`, version 0.1.0
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: Junie's cost savings for Pi, copied from junie-pi's pi-extension-junie-cost and adapted for pi-junie
- Pi manifest: extensions `./src/index.ts`
- Import paths: `pi-junie-cost` → `./src/index.ts`, `pi-junie-cost/router` → `./src/model-mix/router.ts`, `pi-junie-cost/summarization-client` → `./src/summarization-client.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`
- Scripts: `npm run check`, `npm run test`

## Slash commands it registers in Pi

| Name | Description | Where |
| --- | --- | --- |
| `junie-cost` | Show the summarization model used by Junie cost optimizations (no LLM call) | `src/index.ts` |

## Tools it gives the model

| Name | Description | Where |
| --- | --- | --- |
| `create_plan` |  | `src/index.ts` |
| `report_plan` | Report the implementation plan and proceed to the next phase. | `src/index.ts` |

## Pi events it listens to

| Event | Where |
| --- | --- |
| `agent_before_settle` | `src/index.ts` |
| `agent_settled` | `src/index.ts` |
| `before_agent_start` | `src/index.ts` |
| `before_provider_request` | `src/index.ts` |
| `context` | `src/index.ts` |
| `input` | `src/index.ts` |
| `message_end` | `src/index.ts` |
| `session_before_compact` | `src/index.ts` |
| `session_shutdown` | `src/index.ts` |
| `session_start` | `src/index.ts` |
| `tool_call` | `src/index.ts` |
| `tool_result` | `src/index.ts` |
| `turn_end` | `src/index.ts` |

## Entries it saves in the session file

| Custom entry type | Where |
| --- | --- |
| `junie-cost-plan-exhausted` | `src/model-mix/history.ts` |
| `task-journal` | `src/task-journal.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `JUNIE_BENCHMARK_RULES` | `src/benchmark-rules.ts` |

## Names and lists the code declares as data

- `BENCHMARK_RULES_ENV` in `src/benchmark-rules.ts`: `JUNIE_BENCHMARK_RULES`
- `CREATE_PLAN` in `src/model-mix/prompts.ts`: `create_plan`
- `ECO_MODEL_REQUIRED_ERROR` in `src/model-mix/prompts.ts`: `Planning mode requires an Eco model to be selected.`
- `EMPTY_PLAN_ERROR` in `src/model-mix/prompts.ts`: `The plan must not be empty.`
- `NO_ACTIVE_PLANNING_ERROR` in `src/model-mix/prompts.ts`: `There is no active planning phase. Start one with create_plan before reporting a plan.`
- `PLAN_ALREADY_USED_ERROR` in `src/model-mix/prompts.ts`: `Tool "create_plan" is not available. It was already used earlier in this task. Implement from the existing plan instead.`
- `PLAN_EXHAUSTED_ERROR` in `src/model-mix/prompts.ts`: `ERROR: create_plan ran out of steps before reporting a plan`
- `PLAN_PARAMETER_DESCRIPTION` in `src/model-mix/prompts.ts`: `Implementation plan`
- `REPORT_PLAN` in `src/model-mix/prompts.ts`: `report_plan`
- `REPORT_PLAN_DESCRIPTION` in `src/model-mix/prompts.ts`: `Report the implementation plan and proceed to the next phase.`
- `ECO_PROVIDER` in `src/model-mix/router.ts`: `eco`
- `IMPLEMENTATION_MODEL_IDS` in `src/model-mix/router.ts`: `gpt-6-luna`, `claude-haiku-5-5`
- `TASK_JOURNAL` in `src/task-journal.ts`: `task-journal`

`ECO_MODELS` in `src/model-mix/router.ts`:

| id | contextWindow | thinkingLevels |
| --- | --- | --- |
| claude-fable-5-1 | 1000000 | ["low","medium","high"] |
| claude-fable-5-2 | 1000000 | ["low","medium","high"] |
| claude-opus-5 | 1000000 | ["low","medium","high"] |
| claude-opus-5-5 | 1000000 | ["medium","high"] |
| gpt-5.6-sol | 1000000 | ["low","medium","high"] |
| gpt-5.6-terra | 1000000 | ["low","medium","high"] |
| gpt-6-sol | 1000000 | ["low","medium","high"] |
| gpt-6-astra | 1000000 | ["low","medium","high"] |
| gpt-6.1-sol | 1000000 | ["low","medium","high"] |
| gpt-6.1-terra | 1050000 | ["medium","high"] |
| grok-4.6 | 500000 | ["low","medium","high"] |
| grok-4.7 | 500000 | ["low","medium","high"] |

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/benchmark-rules.ts` |  | `BENCHMARK_RULES_ENV`, `appendBenchmarkRules` |
| `src/compaction-summary.ts` |  | `createCompactionHandler`, `renderSummary` |
| `src/history-processor.ts` |  | `createUnlimitedHistoryProcessor`, `historyCategory`, `planHistoryEdits`, `shouldThinHistory` |
| `src/index.ts` |  | `default`, `SummarizationOptions`, `createSummarizationClient`, `selectSummarizationModel` |
| `src/model-mix/history.ts` | Eco planning in the message history (COST-06): the context fold that leaves the implementation model only the plan (R12, R15), and the tools to restore when a saved session stopped mid-planning. | `CreatePlanDetails`, `PLAN_EXHAUSTED_MARKER`, `foldPlanning`, `toolsBeforeUnfinishedPlanning` |
| `src/model-mix/planner.ts` | Eco planning (COST-06): `create_plan` turns the start of a task into a read-only planning phase of the main session, and `report_plan` hands the plan over to the implementation. Junie runs this phase… | `createModelMixPlanner` |
| `src/model-mix/prompts.ts` | What the model reads during Eco planning (COST-06): the planning tools, the `model_mix` section of the system prompt, the instructions of both phases and the errors. Each text says what it is for, wh… | `CREATE_PLAN`, `CREATE_PLAN_DESCRIPTION`, `ECO_MODEL_REQUIRED_ERROR`, `EMPTY_PLAN_ERROR`, `IMPLEMENT_FROM_PLAN`, `MODEL_MIX_GUIDANCE`, `MODEL_MIX_NO_PLAN_GUIDANCE`, `NO_ACTIVE_PLANNING_ERROR`, `OUT_OF_TURNS_WARNING`, `PLANNING_INSTRUCTIONS`, `PLAN_ALREADY_USED_ERROR`, `PLAN_EXHAUSTED_ERROR`, `PLAN_PARAMETER_DESCRIPTION`, `READ_ONLY_ERROR`, `REPORT_PLAN`, `REPORT_PLAN_DESCRIPTION`, `SUMMARY_PARAMETER_DESCRIPTION` |
| `src/model-mix/router.ts` | Eco virtual models (COST-06): an Eco model stays the session model, and each request goes to a physical model of its pair. The primary model works on a task until the planner accepts a plan; then the… | `ECO_MODELS`, `ECO_PROVIDER`, `EcoTarget`, `IMPLEMENTATION_MODEL_IDS`, `ecoModels`, `ecoRoute`, `ecoTargetFor`, `implementationTurn`, `isEcoModel`, `registerEcoTarget` |
| `src/summarization-client.ts` |  | `SummarizationOptions`, `createSummarizationClient`, `selectSummarizationModel` |
| `src/task-journal.ts` |  | `TASK_JOURNAL`, `TaskRecord`, `collectTask`, `compactionRetellings`, `createTaskJournal`, `displayPath`, `journalRecords` |
| `src/tool-output-processor.ts` |  | `createToolOutputProcessor`, `limitOutput`, `limitToolInput` |
| `src/utils.ts` |  | `firstAvailable` |
