# The folder and its session

Julix works in one folder at a time, and holds one Julia session for it. The folder is the Julia project; the session is where every run goes.

## What it is

The folder you open (or a Malachite hub) holds your scripts and is the Julia project: its `Project.toml` and `Manifest.toml`, when it has them, say which packages it uses. As the folder opens, Julix asks Paperboat for a Julia session for it, and Paperboat starts Julia from its Julia runtime, in a container. Every run, from any script of the folder or the console, goes to that one session, one after the other.

```text
your folder ──────── mounted, writable ───────┐
  main.jl, data.csv                           │
  Project.toml, Manifest.toml          ┌──────┴──────────────────┐
                                       │ Julia session           │
Julix ── runs, one at a time ────────▶ │ (Paperboat's Julia      │
      ◀── output, variables, figures ─ │  runtime, a container)  │
                                       └─────────────────────────┘
```

## Why it works this way

- **Julia is not installed on your computer.** Paperboat keeps it, at a known version, with the packages you installed. The container has no network and a read-only system; the folder you opened is the one place it writes.
- **One session per folder** keeps what a script defines for the next run, as Julia's REPL does: run a cell that loads data once, then the cells that fit and draw as often as you like.
- **The folder is the project**, so a folder you copy or share carries what it needs.

## What it means for you

- **Variables live until the session ends.** They stay across runs and scripts of the folder. A restart, or `clear()` on a line of its own, starts afresh: see [Stop a run or start Julia afresh](../guides/stop-or-restart.md).
- **The first start takes a while.** Before the first session of a folder, Julix gets the folder's packages ready (it may install JulixPlot, its figures, once for you), and warms Julia up, so the first run doesn't pay Julia's compile time. Runs you start meanwhile wait. A session that didn't start says why, with **Retry**.
- **A script runs in its own folder.** Its relative paths, `@__DIR__` and `include` are its file's, as with `julia file.jl`. The console runs in the folder's top.
- **What a script writes lands in your folder, as you** (from 0.3.0, with Paperboat 0.5.0): `save("figure.svg", fig)` or a CSV appears beside the script. See [Write results into your folder](../guides/write-files.md).
- **Packages are Paperboat's.** Julix has no package manager of its own. A package installed for you is ready in the open session, with no restart; an update takes effect after a restart. See [Use a Julia package](../guides/use-a-package.md).
- **Julix keeps what it makes in** `.julix/` (in a hub, `.paperboat/julix/`): the Boards, the figures of each run and, in a plain folder, the trash. You can delete it.

## Related

- [Open a folder or a hub](../guides/open-a-folder.md)
- [Run a script, a cell or a line](../guides/run-code.md)
- [Examples](examples.md): an example is a folder you can't change.
