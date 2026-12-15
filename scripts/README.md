# scripts

## Checks

Run `npm run check` before every commit: Biome's format check and lint, then the type check, in about 2 seconds.
CI's `check` job runs the same command. `npm run format` rewrites the files to Biome's format, and `npm run lint:fix`
applies Biome's safe lint fixes. A warning fails the check like an error does (the code has none: `--error-on-warnings`); the rules and the reason for each one turned
down or ignored are in `biome.jsonc`.

## Scripts

| script | what | when |
| --- | --- | --- |
| `lint-workflows.sh [<workflow>...]` | lint `.github/workflows/*.yml`: actionlint when installed, else a YAML parse | CI, on every pull request; before you push a workflow change |
| `build.ts` | the page into `dist/` (`--watch` rebuilds on change) | `npm run build`, `npm run dev` |
| `docs-export.ts [--check]` | `docs/export/` from the code (paperboat-ui `docs/export.md`): the help ids, keys, Ctrl K commands, settings and messages the docs' `reference` blocks read; `--check` fails when a file is stale | `npm run docs:export` after changing a command, a key, a panel or a message; CI on every pull request |
| `docs-offline.ts <export>` | the docs hub's export (`malachite hub site docs <export> --check`, as Julix would ship it) reads with no connection: no page, stylesheet or script loads from another host and every help page goes on inside the export; then, in Chrome (set `CHROME`) with every other host refused, the reader draws, moves between pages, searches, shows each theme's picture, lands on a heading and follows a help id. Prints the export's size | CI's `docs` job on every pull request |
| `pack.sh <out dir>` | the built app (`npm run build` first) as `<out dir>/julix-<version>.tar.gz`, the release asset: `bin/`, `server/`, `shared/`, `dist/` and the one kit module the server imports (`@paperboatlab/ui/trash-server`), its package.json saying which docs F1 opens (`docs`: the version when the commit is its tag, else `next`); fails if the server imports a package the tarball lacks | CI's `tarball` job on every pull request; the release (`release.yml`) |
| `pack-check.sh <tarball>` | under `sandbox.sh --`: unpacks the tarball alone in a fresh folder, starts its server in a folder and checks the page, the workspace (its version) and the trash answer | after `pack.sh`, in CI and in the release before journeys |
| `sandbox.sh -- <command>...` | a command against a private podman store, paperboatd (`PAPERBOAT_RUNTIME_DIR`), `PAPERBOAT_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `TMPDIR` and `HOME` (new hubs' `~/Documents/paperboat`, `XDG_DOCUMENTS_DIR`): the sandbox you are in, else this checkout's own in `~/.cache/pbs/<id>`, with its `XDG_RUNTIME_DIR` in `/run/user/<uid>/pb-sandbox` (paperboat's `scripts/sandbox.sh`, kept the same) | `npm test` runs in it; a test that starts paperboatd refuses to run outside one (`sandbox.sh --check`) |
| `sandbox-test.sh` | the guard's own test: with nothing set, `--check` refuses and `--` makes a sandbox where nothing is yours | `npm test` (`test/sandbox.test.ts`) |
| `fetch-handoff.sh <dir>` | the paperboat and Simplicial releases the script pins (`PAPERBOAT_VERSION`, `SIMPLICIAL_VERSION`, raised in a pull request that passes CI with them; the environment overrides them), unpacked, for `test/handoff.test.ts` (`PAPERBOATD`, `SIMPLICIAL_STATION`), `test/example.test.ts` (`PAPERBOATD`, `PAPERBOAT_BIN`) and `test/e2e.test.ts` (`PAPERBOATD`); it checks the daemon says the pinned version, in a sandbox. On macOS: paperboat's pkg, and Simplicial's darwin tarball when the release has one (none yet: the handoff test skips and says so) | CI's handoff, example and e2e jobs; locally the installed ones are found |
