# pi-junie-config: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/junie-config`, version 0.1.0
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: Junie's configuration (environment, keys, model profiles) applied to Pi
- Pi manifest: extensions `./src/index.ts`
- Import paths: `pi-junie-config` → `./src/index.ts`, `pi-junie-config/behavior` → `./src/behavior.ts`, `pi-junie-config/credentials` → `./src/credentials.ts`, `pi-junie-config/profile-provider` → `./src/profile-provider.ts`, `pi-junie-config/profiles` → `./src/profiles.ts`, `pi-junie-config/settings` → `./src/settings.ts`, `pi-junie-config/usage` → `./src/usage.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-coding-agent`
- Scripts: `npm run check`, `npm run test`

## Pi events it listens to

| Event | Where |
| --- | --- |
| `agent_settled` | `src/index.ts` |
| `agent_start` | `src/index.ts` |
| `before_agent_start` | `src/index.ts` |
| `before_provider_request` | `src/index.ts` |
| `session_start` | `src/index.ts` |
| `turn_end` | `src/index.ts` |

## Entries it saves in the session file

| Custom entry type | Where |
| --- | --- |
| `junie-config` | `src/index.ts` |
| `junie-exit` | `src/index.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `ADD_PROJECT_STR` | `src/behavior.ts` |
| `FETCH_URL_ENABLED` | `src/behavior.ts` |
| `JUNIE_ANTHROPIC_API_KEY` | `src/credentials.ts` |
| `JUNIE_API_KEY` | `src/credentials.ts` |
| `JUNIE_EFFORT` | `src/credentials.ts` |
| `JUNIE_EXECUTION_MODE` | `src/behavior.ts` |
| `JUNIE_GOOGLE_API_KEY` | `src/credentials.ts` |
| `JUNIE_HOME` | `src/index.ts`, `src/profiles.ts` |
| `JUNIE_LOG_PROMPT_USAGE` | `src/index.ts` |
| `JUNIE_MODEL` | `src/credentials.ts` |
| `JUNIE_OPENAI_API_KEY` | `src/credentials.ts` |
| `MAX_STEPS` | `src/behavior.ts` |
| `MODEL_MIX_ENABLED` | `src/credentials.ts` |
| `PRIMARY_MODEL` | `src/credentials.ts` |
| `PRIMARY_MODEL_MAX_TOKENS` | `src/behavior.ts` |
| `PRIMARY_MODEL_PARALLEL_TOOL_CALLS` | `src/behavior.ts` |
| `PRIMARY_MODEL_PROMPT_CACHE_ENABLED` | `src/behavior.ts` |
| `PRIMARY_MODEL_REASONING_EFFORT` | `src/credentials.ts` |
| `PRIMARY_MODEL_TEMPERATURE` | `src/behavior.ts` |
| `SUBAGENTS_ENABLED` | `src/behavior.ts` |
| `WEB_SEARCH_MODE` | `src/behavior.ts` |

## Names and lists the code declares as data

- `JUNIE_CONFIG_ENTRY` in `src/index.ts`: `junie-config`
- `JUNIE_EXIT_ENTRY` in `src/index.ts`: `junie-exit`
- `PROFILE_PROVIDER_PREFIX` in `src/profile-provider.ts`: `junie-custom-`
- `API_TYPES` in `src/profiles.ts`: `OpenAICompletion`, `OpenAIResponses`, `Google`, `Anthropic`
- `SECRET_PLACEHOLDER` in `src/settings.ts`: `<set>`
- `MAX_TRACKED_PROMPTS` in `src/usage.ts`: `100`

## Not resolved

The script could not turn these into a name; read the file.

- `environment read env[name]` in `src/credentials.ts`
- `environment read env[name]` in `src/profiles.ts`
- `environment read env[setting.env]` in `src/settings.ts`

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/behavior.ts` | Junie's behavior settings for Pi (plan step 4), resolved from the environment as Junie resolves them (`ej-core/.../agent/util/EjProperties.kt` setupFromEnvironment, junie-agent f38ae6e44c). | `APPLIED_SETTINGS`, `JunieBehavior`, `RequestSettings`, `junieBehavior`, `projectStructure` |
| `src/credentials.ts` | Junie's credentials and model choice from the environment (plan step 2), as plain data for whoever runs Pi. | `JunieCredentials`, `JunieModelChoice`, `Vendor`, `junieCredentials`, `junieModelChoice` |
| `src/index.ts` | Junie Config: runs Pi with Junie's configuration (docs/eval-parity-plan.md). - Records Junie's settings from the environment in the session, as Junie records `agent_configuration`. - Applies Junie's … | `default`, `JUNIE_CONFIG_ENTRY`, `JUNIE_EXIT_ENTRY` |
| `src/profile-provider.ts` | A Junie custom model profile as a Pi provider (plan step 3): one provider per profile, offering its primary model. | `PROFILE_PROVIDER_PREFIX`, `ProfileProvider`, `effortLevels`, `endpointBase`, `profileModelId`, `profileProvider`, `profileProviderId` |
| `src/profiles.ts` | Junie's custom model profiles (plan step 3): `<dir>/<profileId>.json` files describing a self-hosted or third-party model, loaded with Junie's rules and turned into a Pi provider. | `API_TYPES`, `ApiType`, `JunieProfile`, `ProfileDiscovery`, `ProfileModel`, `loadJunieProfiles`, `mergeBody`, `profileDirectories` |
| `src/request-options.ts` | Request options Junie applies to the body of every request (plan steps 3 and 4). | `withProfileOptions`, `withRequestSettings`, `withTemperature` |
| `src/settings.ts` | Junie's settings as Junie reads them: one environment variable each, the value as given, else the default. | `JUNIE_SETTINGS`, `JunieSetting`, `ResolvedSetting`, `SECRET_PLACEHOLDER`, `configurationRecord`, `describeJunieSettings`, `resolveJunieSettings` |
| `src/usage.ts` | Usage and cost of a Pi session, per session, per model and per prompt, computed from the session's entries (so it survives restarts and needs no storage of its own), with Junie's formats (JUNIE-6310,… | `MAX_TRACKED_PROMPTS`, `PromptUsage`, `SessionUsage`, `UsageTotals`, `emptyTotals`, `formatCost`, `formatCredits`, `formatStatsNumber`, `promptUsageLogMessage`, `reportedCost`, `sessionUsage`, `totalTokens` |
