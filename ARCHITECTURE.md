# Architecture

A map of Julix's code for a new contributor: what each folder and module does, how a run flows through them, and
where to make the common changes. How to use Julix is in the [user docs](https://paperboatlab.org/apps/julix/);
how to build, run and test it is in the [README](README.md).

## What Julix is, in one paragraph

Julix is an app server (Node, `server/`) and a page (React, `client/`). The server opens a **workspace** (a folder,
a hub, or none) and serves the page on 127.0.0.1. It runs no Julia itself: it asks `paperboatd`, Paperboat's runtime
daemon, for a **lease** of a Julia session (protocol `paperboat-control/0`) and sends code to that session
(protocol `paperboat-runtime/0`). The page talks only to the server: HTTP JSON for requests, Server-Sent Events for
what changes. Most of the interface (editor, file tree, plots, menus, dialogs, settings) comes from the shared UI
kit, [`@paperboatlab/ui`](https://github.com/paperboatlab/paperboat-ui); Julix adds what is its own. The two
protocols are specified in [paperboat](https://github.com/paperboatlab/paperboat)'s `docs/control.md` and
`docs/runtime.md`.

```mermaid
flowchart LR
  P[page: client/] -- "HTTP JSON + /events (SSE)" --> M
  subgraph S[server/]
    M[main.ts: routes, workspace] --> F[folder.ts: files]
    M --> X[session.ts: runs, variables]
    X --> G[figures.ts]
    X --> C[control.ts]
    X --> R[runtime.ts]
  end
  C -- paperboat-control/0 --> D[paperboatd]
  R -- paperboat-runtime/0 --> K[(Julia session)]
  D --> K
  F --- W[(the folder)]
  M --- H[($PAPERBOAT_HOME: recent.json, settings.json)]
  M -- "paperboat CLI" --> CLI[hubs, examples, packages, apps]
```

## Folders

| Folder | What it holds |
| --- | --- |
| `bin/julix` | The command: runs `server/main.ts` with Node. `julix [<folder>] [--port N]`. |
| `server/` | The app server. TypeScript run directly by Node 22: no build step, and no package at run time but a few server modules of the kit (`@paperboatlab/ui/messages-server`, `trash-server`, `app-server`). |
| `client/` | The page: React on `@paperboatlab/ui`, bundled by `scripts/build.ts` into `dist/`. |
| `client/figure/` | Drawing a figure; a separate bundle, loaded with the first figure shown (it carries three.js). |
| `shared/` | Code the page and the server both use: the message catalogue and the wire types. The page imports nothing from `server/`, and `shared/` nothing from either side (`test/layers.test.ts`). |
| `test/` | `node --test` files: unit tests, browser tests and end-to-end tests (see [Tests](#tests)). |
| `scripts/` | Build, docs export, packing and the test sandbox; [scripts/README.md](scripts/README.md) lists each and when CI runs it. |
| `docs/` | The user docs: a Malachite hub (Markdown notes, `toctree` blocks for the contents), exported by `malachite hub site` for the [site](https://github.com/paperboatlab/paperboatlab.github.io) and read in Malachite reader. `docs/export/` is generated from the code; `docs/shots/` holds the screenshots; `docs/technical/` is for contributors. |
| `shots/` | The docs' screenshot scenes, replayed by Shots into `docs/shots/` ([shots/README.md](shots/README.md)). |

## Server modules

| Module | Owns |
| --- | --- |
| `server/main.ts` | The HTTP server: the Host and Origin checks, the `/events` stream, the route tables (those that work with no folder open, then those that need one), and the workspace: `workIn` switches it at runtime (a new `Folder`, `JuliaSession` and file watcher). |
| `server/routes/` | The API routes, one table of `"METHOD /path"` to a handler per file: `workspaceRoutes.ts` (the workspace, opening, Save as, recent, settings, the other apps), `hubRoutes.ts` (hubs, the Launcher), `exampleRoutes.ts`, `makeRoutes.ts` (Make a package, Save as .pbpkg), and the open folder's: `fileRoutes.ts` (files, the trash, screenshots), `runRoutes.ts` (runs, debugging, variables, Help), `figureRoutes.ts`. `context.ts` says what a handler is given (`Ctx`, or `FolderCtx` with the folder open) and may answer (`Reply`). |
| `server/responses.ts` | Writing a response: JSON (`send`), a refusal's body, a request's JSON body, and the page's own files from `dist/`. |
| `server/version.ts` | Julix's version and the docs version F1 opens, from `package.json`. |
| `server/paths.ts` | Paths the server is given: a whole path the page typed (`absolute`, `~` the home folder), `real`, `within`, the documents folder. |
| `server/folder.ts` | `Folder`: every path from the page goes through `resolve` (kept inside the workspace); the tree, read, atomic write, create, rename, duplicate, trash (`.julix/trash` in a plain folder, the hub's `.paperboat/trash` in a hub; Julix's own folder, `Folder.data`, is `.julix/`, in a hub `.paperboat/julix/`). A hub is a folder with its own `.paperboat/hub.toml` (`hubAt`: a hub, none, or unreadable), whatever the hub list says; a file that can't be read now (no access, busy, empty) is an error to the person (`HubUnreadable`), never a plain folder. Errors are `FolderError`, with an HTTP status and a message id. |
| `server/session.ts` | `JuliaSession`: the one Julia session lease of the workspace. Starts and warms it (`WARMUP`), queues runs (a file, a cell, a line or a console expression; `run` queues one, `execute` runs it in parts at its `clear()` and `clc()`), streams output (`RunOutput`; each image a figure, `Figures`), lists variables, interrupts, restarts, and steers a debug run. |
| `server/figures.ts` | `Figures`: a session's figures in `figures/<run>/` of Julix's folder (`.julix/`, in a hub `.paperboat/julix/`), one file each with the run's record beside it, the page's previews, and what each saves as. The session keeps the newest JulixPlot figures (`KEEP`) so JulixPlot can draw one as SVG or PNG for Save. |
| `server/julia.ts`, `server/julia/*.jl` | The Julia code `JuliaSession` sends: the warm-up, the figure keeper, a variable's numbers, the shared variables, Help. Each `.jl` file's leading comments say what it does; `julia(name, values)` reads it and fills in its `{{KEY}}`s. |
| `server/control.ts` | The `paperboat-control/0` client: one connection to `paperboatd` for the server's life; leases belong to it. |
| `server/runtime.ts` | The `paperboat-runtime/0` client: length-prefixed JSON frames on the session's socket. |
| `server/packages.ts` | A folder's packages before its first session: adds JulixPlot or instantiates the Manifest, in a short lease with the network. It skips that when the depots hold every package the Manifest records and the artifacts each one needs (`missing`). A warm-up whose JulixPlot then fails to load, with a Manifest that parses, instantiates and starts again, once (`server/session.ts`); a reinstall that fails starts Julia anyway. |
| `server/changes.ts` | `paperboatd`'s `packages.changed` events, turned into the page's package notices. |
| `server/examples.ts` | `Examples`: which folders are examples. An example is read-only: the `Folder` refuses writes there, its lease is read-only, its runs and figures go to a scratch copy. |
| `server/hubs.ts` | Calls to the `paperboat` CLI (`paperboat`, and `cli`/`cliFailed`, its refusal as a 502): hubs, examples, package install plans, installed apps. A missing CLI means no hubs and no examples. |
| `server/make.ts` | Make a package from chosen files: gathers them; the `paperboat package make` / `install` commands do the work. |
| `server/share.ts` | `Share`: sends the session's variables to every running Simplicial station over a WebSocket. |
| `server/store.ts` | The files every Paperboat app shares under `$PAPERBOAT_HOME`: `recent.json` (folders, hubs and files opened) and `settings.json` (theme, scale, editor settings). Writes to `settings.json` go through `paperboat settings set` (see `PUT /api/settings` in `server/routes/workspaceRoutes.ts`). |

## Page modules

| Module | Owns |
| --- | --- |
| `client/main.tsx` | The entry: the kit's styles, `app.css`, then `App` inside `PageProvider`. |
| `client/App.tsx` | The window and what ties its parts together: the workspace, the commands, menus, dialogs, the Start page with no workspace. |
| `client/useDocument.ts` | The script shown as a document: read from disk and again as it changes there, saved over the text it was read with (a change from elsewhere asks first), autosave, the save before another script shows, and the Unsaved guard. |
| `client/useServerEvents.ts` | The server's events to the page: the page's reducer takes runs, output, variables and the session; the hook reads the tree, the open file and the figures again, and shows the toasts. |
| `client/useDraft.ts` | The open script's unsaved typing (`useDraft`) and a change on disk waiting for an answer (`useTheirs`), which save, autosave and reread in `App.tsx` use. |
| `client/SettingsDialog.tsx`, `client/AboutJulix.tsx` | Settings (General, Julix, Editor, the hub's page, Shortcuts) and Help › About Julix. |
| `client/state/` | The page's shared state: one reducer (`page.tsx`: `PageProvider`, `usePage()`) over pure parts, each with its own unit test. `session.ts`: the runs and what they printed, whether Julia is up, the variables, a debug run's stop, each file's inline results. `tabs.ts`: the tab strip (open, preview, pinned). `figures.ts`: the session's figures and the one shown. `starting.ts`: what each session event does to the "Starting Julia" toast. `search.ts`: Ctrl K's items (files, variables, figures, commands) and its footer for an example to install. |
| `client/api.ts` | Every server call, typed (`api`), the event stream (`listen`), and the session the editor lints and completes through. |
| `client/commands.ts` | The command registry (`julixCommands`): the menu bar, Ctrl K, shortcuts and Settings › Shortcuts all read it. Pure, so the docs export can run it. It also lists the panels that show and hide (`PANELS`, by `PanelId`: `l` Files, `f` Figure, `b` Console, `r` Workspace). |
| `client/Code.tsx` | The script editor: the kit's `Editor` plus cells, run keys, inline results, breakpoints. |
| `client/TopBar.tsx` | The window's bar: the mark, the menu bar, the workspace well, the runtimes key, the notifications, the Panels key, the window keys. |
| `client/FilesPanel.tsx` | The Files panel: the workspace's tree, New script, New folder and Files' ⋯ in its head, where the files live at its foot. |
| `client/ScriptPanel.tsx` | The script panel: the editor's tabs, the open script (`Code`) and its footer (line, column, cell), the breakpoint gutter's menu. |
| `client/DocumentDialogs.tsx` | The open script's two questions: unsaved changes before it closes, and a change on disk while it has unsaved typing. |
| `client/WindowDialogs.tsx` | The window's other dialogs: Switch app, Ctrl K's search, a question, the offer to install an example's package, Make a package, a typed folder, Settings, the trash, Help (with Julia's docs as its provider) and About. |
| `client/OpenDialogs.tsx` | The dialogs that open and save: Connect to a hub, Open file…, a hub's own pickers, and a whole path typed. |
| `client/useWorkspace.ts` | The one file workflow: switching the workspace (a folder, a hub, none) and reloading in it; Open folder…, Open file…, a whole path, the examples (open, offer, install, copy), the hubs and the recent list (`useHubsAndRecent`). |
| `client/useRuns.ts` | Runs and the debugger: a file, a cell or a line run (saved first), the console's line, breakpoints and their gutter menu (`useRuns`); the run and debug keys (`useRunKeys`). |
| `client/useStartup.ts` | The page as it opens (`useFirstLoad`: the workspace, the session, the tabs kept, the tree, the runs so far), a deep link that opens a file (`useDeepLink`), and a session that didn't start (`useNotStarted`). |
| `client/useOpen.ts` | Opening a file in the tab strip (a look, a kept tab, beside), keeping the preview, and a debug run's stop showing its file. |
| `client/useFiles.ts` | Files' steps (new, rename, move, duplicate, the trash), each one to undo; the tree's actions and menus, a tab's menu, Make a package, Switch app, and a file another app opens. |
| `client/entries.ts` | The server's records as the kit's pieces take them: the tree's rows and files, a hub, when a file changed. |
| `client/panelLayout.ts` | The window's layout: the Panels key's sketch, the side cards' widths, the script's minimum, the panels' stored state. |
| `client/store.ts` | A small store outside React: the editor's cursor, which only its footer redraws for. |
| `client/FigurePanel.tsx` | The Figure panel: the figure shown, Reset view and Save; the figure code loads with the first figure. |
| `client/cells.ts`, `client/results.ts` | Pure helpers: where cells start and end; what each top-level line of a run made. |
| `client/Console.tsx`, `client/complete.ts`, `client/traceback.ts` | The console: every run's output and a REPL line; Tab completion; tracebacks cut to the user's code. |
| `client/RunNotch.tsx`, `client/notchState.ts` | The run notch (Run, Interrupt, Restart, a debug run's keys) on the bottom edge of the middle bay; `notchState.ts` is its pure state. |
| `client/WorkspacePanel.tsx`, `client/Debug.tsx` | The Workspace card (`WorkspacePanel`): Variables, the Debug tab, Figures. |
| `client/JuliaRuntimes.tsx` | The runtimes key in the top bar (`JuliaRuntimes`). |
| `client/MakePackage.tsx`, `client/makeWords.ts` | Make a package: the kit's dialog with Julix's calls and words. |
| `client/help.ts` | Help ids for every panel, page and dialog (`INTERFACE`), and F1 and Learn more into the docs. |
| `client/figure/` | `Figure.tsx` (one figure: a JulixPlot scene or an image), `FigureView.tsx`, `Axis3Cell.tsx` (one 3D axis on the stage: its view's state, the stage, its foot) and `axis3.ts` (the view it reports, pure), `layout.ts` (where each block of a figure goes in its grid) and `scene.ts` (drawing a JulixPlot scene, 2D and 3D; `scene.ts`'s `PLOT2D` unpacks each 2D plot kind, tested on real figures in `test/fixtures/scenes/`), `save.ts` and `saveFigure.ts` (the Figure panel's Save: where, as SVG or PNG, and the dialog; both load with the page, not with the figure code). |
| `shared/messages.ts` | The message catalogue: every toast the page shows and every error the server sends, each with an id, what it means and what to do. |
| `shared/types.ts` | What the server sends the page, declared once: the workspace, the tree, runs and their output, variables, figures (and `FIGURE`, a JulixPlot figure's MIME), breakpoints, hubs and made packages, and every event on `/events` (`ServerEvent`). `client/api.ts` re-exports them. |

## A run, end to end

What happens when the user presses F5:

1. `client/App.tsx` handles the key and calls `api.run("file", …)` in `client/api.ts`: `POST /api/run`.
2. `POST /api/run` (`server/routes/runRoutes.ts`) resolves the path through the `Folder` and calls `JuliaSession.run` in `server/session.ts`, which
   queues the run and answers at once with its id.
3. `JuliaSession` sends the code to the Julia session through `server/runtime.ts`, with blank lines before it so the
   line numbers match the editor (`atLine`). The session was leased from `paperboatd` through `server/control.ts`
   when the workspace opened.
4. Output and displays arrive as runtime notifications. `JuliaSession` emits `output`, `run`, `debug` and `variables`
   events, and `Figures` (`server/figures.ts`) writes each image or JulixPlot figure under `figures/<run>/` of Julix's folder (`.julix/`, in a hub `.paperboat/julix/`).
5. `main.ts` sends the events on `/events`; the page's `listen` (in `api.ts`) hands them to `useServerEvents`, which passes the
   run's events to the page's reducer (`client/state/session.ts`: the Console, the inline results, the variables;
   `client/state/figures.ts`: the figure shown) and shows the Figure panel. Every event is one case of `ServerEvent` in
   `shared/types.ts`: a new event, or a new field, is added there and both sides are checked against it.

Every other feature follows the same path: a call in `api.ts`, a route in `server/routes/`, the work in a server module,
and events back when something changes.

## Where to change things

- **Add a server call.** A `"METHOD /api/…"` entry in the route table in `server/routes/` it belongs to, the work in
  the module that owns it, and one
  line in `api` in `client/api.ts` with its response type (in `shared/types.ts` when the server builds it too).
- **Add a command, menu item or shortcut.** `julixCommands` in `client/commands.ts`; `App.tsx` passes what it does.
  Then `npm run docs:export`: the docs' shortcut and command pages read `docs/export/`.
- **Add a toast or a server error.** An entry in `shared/messages.ts`; the page calls `toast(id, values)`, the server
  `say(id, values)`. Then `npm run docs:export`, and the message appears in the docs' Messages page.
- **Add a panel or dialog.** Its help id in `INTERFACE` in `client/help.ts`, and the id in the `help:` front matter of
  the page that documents it (see [docs/technical/index.md](docs/technical/index.md)); the docs check fails without it.
- **Change how code runs** (queueing, output, variables, debugging). `server/session.ts`; a run's figures, `server/figures.ts`. The Julia it sends is in `server/julia/`.
- **Change file actions or which paths are allowed.** `server/folder.ts`; read-only examples in `server/examples.ts`.
- **Change how a figure is drawn or saved.** `client/figure/`; the saved file is written by `POST /api/figure/save`. A change to `unpackScene` shows in `test/scene.test.ts`'s snapshots (`UPDATE_SCENES=1` rewrites them).
- **Change something in the editor, file tree, plots, dialogs or settings window.** Usually the kit,
  `@paperboatlab/ui`; Julix pins it by commit in `package.json`.

## Rules the code keeps

1. **The files are the record.** `.julix/` (Boards, figures, a plain folder's trash; in a hub `.paperboat/julix/`) can be deleted; nothing a script needs lives only there
   or in the server's memory.
2. **Julix runs no code.** Code runs in the session leased from `paperboatd`; the server only speaks the protocols.
3. **Paths stay in the workspace.** Every path from the page goes through `Folder.resolve`. The one exception is a
   whole path the user picked (Open folder…, Open file…, Save as…): it moves the workspace there.
4. **An error points at the user's line.** Code run from line n is sent with n − 1 blank lines before it and labelled
   with its file, so Julia's traceback names the line in the editor.
5. **A figure is data or an image, never a page.** A JulixPlot figure is JSON the page draws; any other figure is
   served with a CSP that allows no script and shown as an image.
6. **Local only.** The server listens on 127.0.0.1 and answers only its own Host and Origin.
7. **An example is never written.** Nothing Julix does writes under the examples' folders; only Copy makes a folder
   to change (`test/readonly.test.ts`).

## Tests

`npm test` runs every `test/*.test.ts` with `node --test`, inside `scripts/sandbox.sh` so no test touches your own
Paperboat home. There are three kinds:

- **Unit tests** of pure modules (`cells.test.ts`, `results.test.ts`, `notchState.test.ts`, `sessionState.test.ts`, `tabsState.test.ts`, `folder.test.ts`, …): no
  build, no browser. The pattern to follow for new logic. A page module that imports the kit is bundled with it first
  (`test/bundle.ts`), since node doesn't strip the kit's TypeScript.
- **Browser tests** that drive the built page in Chrome with `playwright-core` (`keys.test.ts`, `notch.test.ts`, …):
  they need `npm run build` and a Chrome or Chromium (`CHROME=` to point at one), and skip otherwise. Their setup is
  `test/browser.ts`: `skip`, and `startApp`, which adds a browser to `startServer`.
- **Shared helpers:** `test/server.ts` has `startServer` (the server on a free port, its environment kept inside the
  test's folder and put back on `close()`) and `caller`, a JSON call to its API; `test/helpers.ts` has a temporary
  folder, `setEnv`, and stand-ins for the `paperboat` CLI.
- **End-to-end tests** with a real Julia session (`e2e.test.ts`, `handoff.test.ts`, `example.test.ts`): they need
  `paperboatd` and skip without it. CI's `handoff` job runs `handoff.test.ts`, its `example` job `example.test.ts` (the
  JulixPlot example plots, read-only as it opens) and its `e2e` job `e2e.test.ts`, each against the paperboat and
  Simplicial releases `scripts/fetch-handoff.sh` pins.

## Words used in the code

- **kit**: `@paperboatlab/ui`, the UI library every Paperboat app shares.
- **workspace**: what Julix has open: a folder, a hub, or nothing (the Start page).
- **hub**: a shared project folder made and managed by Malachite, Paperboat's project app; Julix can open one.
- **lease**: a running runtime that `paperboatd` grants to a connection, here the Julia session.
- **bay**: the middle of the window, between Files and the Workspace card.
- **notch**: the run controls on the bay's bottom edge.
- **well**: the workspace's name and switcher in the top bar (the kit's `WorkspaceWell`).
- **ponytail**: a code comment tag that marks a deliberate shortcut and what would replace it.
- **paperboat#N**, **julix#N**: issue numbers in those GitHub repositories.

## Further reading

- [docs/technical/index.md](docs/technical/index.md): the docs hub, help ids, the docs export, the docs check,
  screenshots and docs fixes after a release.
- [scripts/README.md](scripts/README.md): every script, and what CI runs.
- [paperboat-ui](https://github.com/paperboatlab/paperboat-ui): the kit, and its `docs/export.md` on help ids and the
  docs export.
- [paperboat](https://github.com/paperboatlab/paperboat): `paperboatd`, the CLI, and the protocols in `docs/`.
