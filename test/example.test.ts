// The JulixPlot example plots, opened as a user opens it: read-only, in a real Julia session (paperboatd, podman),
// with the example the paperboat CLI lists. A user has run Julix in a folder of their own first, so its packages are
// in the shared depot, installed and precompiled by a writable lease, where the depot is /work/deps; here a copy of the
// example puts them there. The example's read-only lease finds them at /work/shared-deps instead: a package that kept
// a path from its precompile (JulixPlot's fonts, before JulixPlot.jl#10) failed every figure there, and nothing was
// plotted. Skipped without paperboatd, or without the CLI; CI's example job runs it (and fails if it skips). The first
// run installs and precompiles JulixPlot: minutes, once.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Control } from "../server/control.ts";
import { Examples, scratchFor } from "../server/examples.ts";
import { Folder } from "../server/folder.ts";
import { examples } from "../server/hubs.ts";
import { JuliaSession } from "../server/session.ts";
import { FIGURE, type Run } from "../shared/types.ts";

const onPath = (b: string) =>
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((d) => path.join(d, b))
    .find((p) => fs.existsSync(p));
const daemon = process.env.PAPERBOATD ?? onPath("paperboatd");
const cli = process.env.PAPERBOAT_BIN ?? onPath("paperboat");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (`npm test` runs in one: scripts/sandbox.sh)
if (daemon) execFileSync(new URL("../scripts/sandbox.sh", import.meta.url).pathname, ["--check"], { stdio: "inherit" });
const done = async (r: Run) => {
  while (r.state !== "done" && r.state !== "failed") await new Promise((z) => setTimeout(z, 100));
  return r;
};
/** What the CLI prints for `args`, or how it failed (a test's message). */
const said = (args: string[]) => {
  try {
    return execFileSync(cli!, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).slice(
      0,
      2000,
    );
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message: string };
    return `${x.message}\n${x.stdout ?? ""}\n${x.stderr ?? ""}`.slice(0, 2000);
  }
};
/** Every file under `dir` with its size and time: what an example looks like before and after. */
const snapshot = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .sort()
    .map((p) => {
      const s = fs.statSync(p);
      return `${path.relative(dir, p)} ${s.isDirectory() ? "dir" : s.size} ${s.mtimeMs}`;
    });

test("the JulixPlot example plots: run whole (F5) and its figure cell, read-only as it opens", {
  skip: (!daemon && "no paperboatd") || (!cli && "no paperboat CLI"),
  timeout: 30 * 60_000,
}, async () => {
  const known = new Examples(examples);
  const ex = (await known.all()).find((e) => e.id === "julix/03-julixplot");
  assert.ok(ex, `the CLI lists julix/03-julixplot; it said: ${said(["example", "list", "--app", "julix"])}`);
  const root = fs.realpathSync(ex.path);
  const before = snapshot(root);
  const code = fs.readFileSync(path.join(root, "main.jl"), "utf8");
  const figures = (r: Run) => r.outputs.filter((o) => o.type === "figure");

  // a folder of the user's own with the same packages (the example copied): they install into the shared depot
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "julix-example-"));
  const copy = path.join(tmp, "03-julixplot");
  fs.cpSync(root, copy, { recursive: true });
  const own = new JuliaSession(new Folder(copy), new Control(), () => {});
  try {
    const r = await done(own.run("file", "main.jl", code));
    assert.equal(r.state, "done", JSON.stringify(r.outputs));
    assert.deepEqual(figures(r), [{ type: "figure", n: 1, mime: FIGURE }]);
  } finally {
    own.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const folder = new Folder(root, { locked: (p) => known.locked(p), scratch: scratchFor });
  assert.equal(folder.readOnly, true);
  const s = new JuliaSession(folder, new Control(), () => {});
  try {
    const scene = (r: Run, n: number) => JSON.parse(fs.readFileSync(s.figures.file(r.id, n), "utf8")).scene;

    const whole = await done(s.run("file", "main.jl", code));
    assert.equal(whole.state, "done", JSON.stringify(whole.outputs));
    assert.deepEqual(figures(whole), [{ type: "figure", n: 1, mime: FIGURE }]);
    assert.ok(scene(whole, 1)?.id, "a JulixPlot scene, drawn by the page");

    // the figure cell alone (Ctrl Enter), in the session the whole run left
    const lines = code.split("\n"),
      from = lines.findIndex((l) => l.startsWith("## The figure")),
      to = lines.findIndex((l, i) => i > from && l.startsWith("##"));
    assert.ok(from > 0 && to > from, "main.jl has its figure cell");
    const cell = await done(s.run("cell", "main.jl", lines.slice(from, to).join("\n"), from + 1));
    assert.equal(cell.state, "done", JSON.stringify(cell.outputs));
    assert.deepEqual(figures(cell), [{ type: "figure", n: 1, mime: FIGURE }]);
    assert.ok(scene(cell, 1)?.id);
  } finally {
    s.close();
  }
  assert.deepEqual(snapshot(root), before, "the example is never written");
});

test("a folder whose Manifest doesn't parse still starts Julia: its include says where, nothing reinstalled (QA 0.4.2, F9)", {
  skip: (!daemon && "no paperboatd") || (!cli && "no paperboat CLI"),
  timeout: 15 * 60_000,
}, async () => {
  const ex = (await new Examples(examples).all()).find((e) => e.id === "julix/03-julixplot");
  assert.ok(ex);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "julix-conflict-"));
  /** The example copied as `name`; a merge's conflict markers around JulixPlot's version once `broken`. */
  const copy = (name: string) => {
    const dir = path.join(tmp, name);
    fs.cpSync(fs.realpathSync(ex.path), dir, { recursive: true });
    return dir;
  };
  const conflict = (dir: string) => {
    const file = path.join(dir, "Manifest.toml");
    const m = fs.readFileSync(file, "utf8");
    const v = m.indexOf("version = ", m.indexOf("[[deps.JulixPlot]]"));
    const end = m.indexOf("\n", v);
    fs.writeFileSync(
      file,
      `${m.slice(0, v)}<<<<<<< HEAD\n${m.slice(v, end)}\n=======\nversion = "0.2.0"\n>>>>>>> other${m.slice(end)}`,
    );
  };
  /** A session on `dir`: Julia answers, and `include("main.jl")` fails with the TOML error; the steps it took. */
  const opens = async (dir: string) => {
    const steps: string[] = [];
    const s = new JuliaSession(new Folder(dir), new Control(), (e) => {
      if (e.type === "session" && e.detail) steps.push(e.detail);
    });
    try {
      const one = await done(s.run("console", "console", "1 + 1"));
      assert.equal(one.state, "done", `Julia started; ${JSON.stringify(one.outputs)} after ${steps.join(" / ")}`);
      const inc = await done(s.run("console", "console", 'include("main.jl")'));
      assert.equal(inc.state, "failed");
      assert.match(JSON.stringify(inc.outputs), /TOML/);
      return steps;
    } finally {
      s.close();
    }
  };
  try {
    // a folder that ran (its packages installed), then a merge left markers in its Manifest: the warm-up's JulixPlot
    // fails on the Manifest, which no reinstall can mend, so none is tried
    const ran = copy("ran");
    const own = new JuliaSession(new Folder(ran), new Control(), () => {});
    try {
      assert.equal((await done(own.run("console", "console", "using JulixPlot"))).state, "done");
    } finally {
      own.close();
    }
    conflict(ran);
    const steps = await opens(ran);
    assert.ok(!steps.some((x) => /Reinstalling|Installing/.test(x)), steps.join(" / "));
    // the markers there before its first session: the install before it fails on the Manifest, and Julia starts anyway
    const fresh = copy("fresh");
    conflict(fresh);
    await opens(fresh);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
