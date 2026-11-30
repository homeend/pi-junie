# Package facts

Generated from the source by `npm run facts`. Do not edit. `npm run check` fails when these files no longer match the code.

One sheet per package: what it registers in Pi (commands, tools, providers, events), what it saves in the session
file, which environment variables it reads, what it exports, and what each file is for. Read the sheet of a
package before you read its code; read the code for how something works. `packages.json` holds the same facts
for scripts.

| Package | Folder | Sheet | Commands | Tools | Uses |
| --- | --- | --- | --- | --- | --- |
| `pi-junie` | `packages/bridge` | [bridge.md](bridge.md) | `/compact (AIR)`, `/goal (AIR)`, `/new (AIR)`, `/plan (AIR)`, `/run-details (AIR)`, `/stats (AIR)` | `ask_user`, `execute_tool` | `pi-junie-config`, `pi-junie-cost`, `pi-junie-goal`, `pi-junie-jetbrains-ai`, `pi-junie-run-details` |
| `pi-junie-goal` | `packages/goal` | [goal.md](goal.md) | `/goal` | `create_goal`, `get_goal`, `update_goal` |  |
| `pi-junie-jetbrains-ai` | `packages/jetbrains-ai` | [jetbrains-ai.md](jetbrains-ai.md) |  |  |  |
| `pi-junie-config` | `packages/junie-config` | [junie-config.md](junie-config.md) |  |  |  |
| `pi-junie-cost` | `packages/junie-cost` | [junie-cost.md](junie-cost.md) | `/junie-cost` | `create_plan`, `report_plan` |  |
| `pi-junie-plugin-manager` | `packages/plugin-manager` | [plugin-manager.md](plugin-manager.md) | `/plugins` |  |  |
| `pi-junie-run-details` | `packages/run-details` | [run-details.md](run-details.md) | `/run-details` |  |  |

## Where a name lives

| Name | What | Package |
| --- | --- | --- |
| `ADD_PROJECT_STR` | environment variable | `pi-junie-config` |
| `AIR JetBrains AI` | model provider | `pi-junie` |
| `FETCH_URL_ENABLED` | environment variable | `pi-junie-config` |
| `JUNIE_ANTHROPIC_API_KEY` | environment variable | `pi-junie-config` |
| `JUNIE_API_KEY` | environment variable | `pi-junie-config` |
| `JUNIE_API_KEY` | environment variable | `pi-junie-jetbrains-ai` |
| `JUNIE_BENCHMARK_RULES` | environment variable | `pi-junie-cost` |
| `JUNIE_EFFORT` | environment variable | `pi-junie-config` |
| `JUNIE_EXECUTION_MODE` | environment variable | `pi-junie-config` |
| `JUNIE_GOOGLE_API_KEY` | environment variable | `pi-junie-config` |
| `JUNIE_HOME` | environment variable | `pi-junie` |
| `JUNIE_HOME` | environment variable | `pi-junie-config` |
| `JUNIE_HOME` | environment variable | `pi-junie-run-details` |
| `JUNIE_LOG_PROMPT_USAGE` | environment variable | `pi-junie` |
| `JUNIE_LOG_PROMPT_USAGE` | environment variable | `pi-junie-config` |
| `JUNIE_LOG_PROMPT_USAGE` | environment variable | `pi-junie-run-details` |
| `JUNIE_MODEL` | environment variable | `pi-junie-config` |
| `JUNIE_OPENAI_API_KEY` | environment variable | `pi-junie-config` |
| `MAX_STEPS` | environment variable | `pi-junie-config` |
| `MODEL_MIX_ENABLED` | environment variable | `pi-junie-config` |
| `PI_AIR_DEBUG` | environment variable | `pi-junie` |
| `PI_AIR_GOAL` | environment variable | `pi-junie` |
| `PI_AIR_JUNIE_COST` | environment variable | `pi-junie` |
| `PI_AIR_JUNIE_EXECUTE_TOOL` | environment variable | `pi-junie` |
| `PI_AIR_LOG` | environment variable (launcher script) | `bin/pi-air` |
| `PI_AIR_LOG` | environment variable | `pi-junie` |
| `PI_AIR_NODE` | environment variable (launcher script) | `bin/pi-air` |
| `PI_AIR_PLUGINS` | environment variable | `pi-junie` |
| `PI_AIR_RUN_DETAILS` | environment variable | `pi-junie` |
| `PI_AIR_TRUST_PROJECT` | environment variable | `pi-junie` |
| `PI_AIR_WELCOME` | environment variable | `pi-junie` |
| `PI_AIR_WIRE` | environment variable | `pi-junie` |
| `PI_CODEX_GOAL_TOKEN_BUDGET_POLICY` | environment variable | `pi-junie-goal` |
| `PI_CODING_AGENT_SESSION_DIR` | environment variable | `pi-junie` |
| `PRIMARY_MODEL_MAX_TOKENS` | environment variable | `pi-junie-config` |
| `PRIMARY_MODEL_PARALLEL_TOOL_CALLS` | environment variable | `pi-junie-config` |
| `PRIMARY_MODEL_PROMPT_CACHE_ENABLED` | environment variable | `pi-junie-config` |
| `PRIMARY_MODEL_REASONING_EFFORT` | environment variable | `pi-junie-config` |
| `PRIMARY_MODEL_TEMPERATURE` | environment variable | `pi-junie-config` |
| `PRIMARY_MODEL` | environment variable | `pi-junie-config` |
| `SUBAGENTS_ENABLED` | environment variable | `pi-junie-config` |
| `WEB_SEARCH_MODE` | environment variable | `pi-junie-config` |
| `ask_user` | tool | `pi-junie` |
| `/compact` | command offered to AIR (builtin) | `pi-junie` |
| `create_goal` | tool | `pi-junie-goal` |
| `create_plan` | tool | `pi-junie-cost` |
| `execute_tool` | tool | `pi-junie` |
| `get_goal` | tool | `pi-junie-goal` |
| `/goal` | command offered to AIR (goal) | `pi-junie` |
| `/goal` | Pi slash command | `pi-junie-goal` |
| `jetbrains-ai` | model provider | `pi-junie-jetbrains-ai` |
| `junie-config` | session entry type | `pi-junie-config` |
| `junie-cost-plan-exhausted` | session entry type | `pi-junie-cost` |
| `/junie-cost` | Pi slash command | `pi-junie-cost` |
| `junie-exit` | session entry type | `pi-junie-config` |
| `/new` | command offered to AIR (new_session) | `pi-junie` |
| `pi-codex-goal` | session entry type | `pi-junie-goal` |
| `pi-junie-goal-policy` | session entry type | `pi-junie` |
| `/plan` | command offered to AIR (plan_mode) | `pi-junie` |
| `/plugins` | Pi slash command | `pi-junie-plugin-manager` |
| `report_plan` | tool | `pi-junie-cost` |
| `/run-details` | command offered to AIR (builtin) | `pi-junie` |
| `/run-details` | Pi slash command | `pi-junie-run-details` |
| `/stats` | command offered to AIR (builtin) | `pi-junie` |
| `task-journal` | session entry type | `pi-junie-cost` |
| `update_goal` | tool | `pi-junie-goal` |

A name in this table is taken. A name that is not in it is not proven free: the script lists only what it
can read from the code, and each sheet says under "Not resolved" which reads and registrations it could not
name (a provider id built at run time, a setting whose variable comes from a table). Search the code before
you claim a name is unused.

## Launchers

| Script | What its top comment says | Environment variables |
| --- | --- | --- |
| `bin/pi-air` | ACP entry point for JetBrains AIR. Register in ~/.jetbrains/acp.json: | `PI_AIR_LOG`, `PI_AIR_NODE` |
