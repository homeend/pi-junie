# pi-junie-plugin-manager: package facts

Generated from the source by `npm run facts`. Do not edit: change the code and run it again.
`npm run check` fails when this file no longer matches the code.

- Folder: `packages/plugin-manager`, version 0.1.0
- Role: Pi package: loads in plain Pi (`pi -e`), and in AIR when the bridge bundles it
- Description: /plugins: turn installed Pi packages on and off from inside Pi
- Pi manifest: extensions `./src/index.ts`
- Import paths: `pi-junie-plugin-manager` → `./src/index.ts`, `pi-junie-plugin-manager/packages` → `./src/packages.ts`
- Uses packages of this repository: none
- Uses Pi packages: `@earendil-works/pi-coding-agent`
- Scripts: `npm run check`, `npm run test`

## Slash commands it registers in Pi

| Name | Description | Where |
| --- | --- | --- |
| `plugins` | Turn installed Pi packages on or off: /plugins, /plugins off <name>, /plugins on <name>, /plugins list | `src/index.ts` |

## Files

| File | What its top comment says | Exports |
| --- | --- | --- |
| `src/index.ts` | `/plugins`: turn installed Pi packages on and off from inside Pi, without `pi config` or editing settings.json. | `default` |
| `src/packages.ts` | The installed Pi packages (settings.json `packages`, user and project scope) and their on/off state, as pure functions over the settings entries. | `InstalledPackage`, `PackageEntry`, `Scope`, `findPackages`, `isEnabled`, `packageName`, `sourceOf`, `withEnabled` |
