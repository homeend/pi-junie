# pi-junie-jetbrains-ai: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/jetbrains-ai`, version 1.0.0
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: JetBrains AI provider for Pi (Junie's models through Ingrazzio), copied from junie-pi's pi-extension-jetbrains-ai
- Pi manifest: extensions `./src/index.ts`
- Import paths: `pi-junie-jetbrains-ai` → `./src/index.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-ai`
- Scripts: `npm run check`

## Model providers it registers

| Name | Where |
| --- | --- |
| `jetbrains-ai` | `src/index.ts` |

## Environment variables it reads

| Variable | Where |
| --- | --- |
| `JUNIE_API_KEY` | `src/oauth.ts` |

## Names and lists the code declares as data

- `JUNIE_API_KEY_ENV` in `src/api-key.ts`: `JUNIE_API_KEY`

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/api-key.ts` |  | `JUNIE_API_KEY_ENV`, `jetbrainsAiApiKey`, `junieApiKeyToAuth` |
| `src/callback-server.ts` |  | `OAuthCallbackServer`, `startOAuthCallbackServer` |
| `src/index.ts` |  | `default`, `ExtensionRegistrationApi`, `jetbrainsAiProvider`, `registerJetbrainsAiExtension` |
| `src/models.ts` |  | `JETBRAINS_AI_MODELS` |
| `src/oauth.ts` |  | `jetbrainsAiOAuth` |
| `src/provider.ts` |  | `jetbrainsAiProvider` |
| `src/streams.ts` |  | `jetbrainsStreams` |
