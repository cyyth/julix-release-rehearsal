> [!NOTE]
> Versions before 1.0.0 are pre-release software and may change.

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/banner-dark.webp">
    <img src=".github/readme/banner-light.webp" width="324" alt="Paperboat Julix">
  </picture>
</h1>

Julix is a Julia workbench: scripts, a console, the session's variables and the figures your code draws, in one
window. The code runs in Paperboat's Julia runtime. Part of [Paperboat](https://github.com/paperboatlab/paperboat).

## Build

Needs Node 22.18 or later.

```sh
npm ci
npm run build        # the page into dist/
npm run typecheck
```

## Run

```sh
bin/julix ~/work/my-folder           # http://127.0.0.1:30473/
bin/julix . --port 30500
```

Running code needs the Paperboat runtime daemon: `paperboatd` on `PATH` (the `paperboat-cli` package) or
`PAPERBOATD=/path/to/paperboatd`. It starts on demand and pulls the Julia image the first time.

## Test

```sh
npm test                         # every test, in a sandbox
node --test test/cells.test.ts   # one unit test file
```

What each kind of test needs: [ARCHITECTURE.md › Tests](ARCHITECTURE.md#tests). What CI runs:
[scripts/README.md](scripts/README.md).

## Where next

- [User docs](https://paperboatlab.org/apps/julix/) (sources in [`docs/`](docs/), a Malachite hub read in Malachite reader)
- [ARCHITECTURE.md](ARCHITECTURE.md): the map of the code, and where to make a change
- [Working on the docs](docs/technical/index.md): help ids, the docs export, screenshots, docs fixes after a release
- [@paperboatlab/ui](https://github.com/paperboatlab/paperboat-ui): the UI kit Julix is built on

## Licence

GNU General Public License version 3 (see [LICENSE](LICENSE)).
