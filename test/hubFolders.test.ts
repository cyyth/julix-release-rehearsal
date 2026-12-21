// The folders a person already has when Julix starts keeping its files under `.paperboat/`: a folder that still has
// only `.malachite/` is a plain folder (no hub, nothing read from it), and a hub's Boards from before are left where
// they were, not listed and not touched. Nothing is overwritten, moved or lost.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

const HUB = 'id = "h_furuta"\nname = "Furuta Lab"\nschema = 3\n';
const BOARD = 'name = "Damping"\ncolumns = 6\n';

/** Every file under `dir` with its text, by its path: what a test checks was or wasn't changed. */
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => fs.statSync(path.join(dir, f)).isFile())
      .sort()
      .map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")]),
  );
/** The files under `dir/<top>`. */
const under = (dir: string, top: string) =>
  Object.fromEntries(Object.entries(files(dir)).filter(([f]) => f.startsWith(`${top}/`)));
const put = (dir: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

test("a folder that only has .malachite/ is a plain folder: Julix keeps .julix/ and leaves .malachite/ as it is", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-oldhub-");
  const lab = path.join(tmp, "lab");
  put(lab, ".malachite/hub.toml", HUB);
  put(lab, ".malachite/trash/2026-12-01T10-00-00-000Z-a1b2c3/old.jl", "1\n");
  put(lab, "pendulum.jl", "x = 1\n");
  put(lab, "gone.jl", "y = 2\n");
  const old = under(lab, ".malachite");
  // `paperboat hub list` names it, as a Paperboat that still lists it would: opened by its path it is no hub
  const list = JSON.stringify([{ id: "h_furuta", name: "Furuta Lab", path: lab, shown: lab, place: "local" }]);
  const cli = fakeCli(
    path.join(tmp, "paperboat"),
    `#!/bin/sh\ncase "$1 $2" in\n  "hub list") echo '${list}' ;;\n  *) echo '[]' ;;\nesac\n`,
  );
  const { call, close } = await startServer(lab, { tmp, home: path.join(tmp, "pbhome"), bin: cli });
  try {
    assert.deepEqual((await call("GET", "/api/workspace")).json.workspace, { kind: "folder", root: lab, name: "lab" });
    assert.equal(
      (await call("PUT", "/api/boards/damping", { board: { name: "Damping", cards: [] }, rev: null })).status,
      200,
    );
    assert.deepEqual((await call("GET", "/api/boards")).json.dir, path.join(lab, ".julix", "boards"));
    assert.equal((await call("POST", "/api/trash", { path: "gone.jl" })).status, 200);
    assert.ok(fs.existsSync(path.join(lab, ".julix", "boards", "damping.toml")));
    assert.equal(fs.readdirSync(path.join(lab, ".julix", "trash")).length, 1);
    assert.equal(fs.existsSync(path.join(lab, ".paperboat")), false, "no .paperboat/ made");
    assert.deepEqual(under(lab, ".malachite"), old, ".malachite/ is as it was");
  } finally {
    await close();
  }
});

test("a hub with Boards from before keeps them in .julix/, untouched: Julix lists and writes .paperboat/julix/", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-oldboards-");
  const lab = path.join(tmp, "lab");
  put(lab, ".paperboat/hub.toml", HUB);
  put(lab, ".julix/boards/old.toml", BOARD);
  put(lab, ".julix/boards/old/c1.json", '{"kind":"variable"}\n');
  put(lab, ".julix/figures/r1/run.json", "{}\n");
  put(lab, "pendulum.jl", "x = 1\n");
  put(lab, "gone.jl", "y = 2\n");
  const before = files(lab);
  const oldJulix = under(lab, ".julix");
  const cli = fakeCli(path.join(tmp, "paperboat"), `#!/bin/sh\necho '[]'\n`);
  const { call, close } = await startServer(lab, { tmp, home: path.join(tmp, "pbhome"), bin: cli });
  try {
    assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "hub");
    const list = (await call("GET", "/api/boards")).json;
    assert.deepEqual(list.boards, [], "the Board from before is not listed");
    assert.equal(list.dir, path.join(lab, ".paperboat", "julix", "boards"));
    assert.equal(
      (await call("PUT", "/api/boards/damping", { board: { name: "Damping", cards: [] }, rev: null })).status,
      200,
    );
    assert.deepEqual(
      (await call("GET", "/api/boards")).json.boards.map((b: { file: string }) => b.file),
      ["damping"],
    );
    assert.equal((await call("POST", "/api/trash", { path: "gone.jl" })).status, 200);
    assert.ok(fs.existsSync(path.join(lab, ".paperboat", "julix", "boards", "damping.toml")));
    assert.equal(fs.readdirSync(path.join(lab, ".paperboat", "trash")).length, 1, "the hub's trash");
    // what was there is as it was: every file from before, byte for byte, but the one trashed
    const after = files(lab);
    for (const [f, text] of Object.entries(before)) if (f !== "gone.jl") assert.equal(after[f], text, f);
    assert.deepEqual(under(lab, ".julix"), oldJulix, ".julix/ holds what it held: nothing added, changed or removed");
  } finally {
    await close();
  }
});
