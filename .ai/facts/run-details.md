# pi-junie-run-details: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/run-details`, version 0.1.0
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: Read-only interactive process, installation, session and log diagnostics for Pi
- Pi manifest: extensions `./src/index.ts`
- Import paths: `pi-junie-run-details` → `./src/index.ts`, `pi-junie-run-details/diagnostics` → `./src/diagnostics.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`
- Scripts: `npm run check`, `npm run test`

## Slash commands it registers in Pi

| Name | Description | Where |
| --- | --- | --- |
| `run-details` | Inspect process, installation, session and existing log locations (interactive Pi only) | `src/index.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `JUNIE_HOME` | `src/index.ts` |
| `JUNIE_LOG_PROMPT_USAGE` | `src/index.ts` |

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/diagnostics.ts` |  | `DetailState`, `DetailValue`, `LogInfo`, `ProcessSample`, `RunDetailsDeps`, `RunDetailsHost`, `RunDetailsSnapshot`, `collectRunDetails`, `formatRunDetails`, `resolvePromptUsageLog`, `sampleRunDetailsProcess` |
| `src/index.ts` |  | `default` |
| `src/parent-process.ts` |  | `parentExecutable` |
| `src/viewer.ts` |  | `RunDetailsViewer` |
