// The folders a person already has when Julix starts keeping its files under `.paperboat/`: a folder that still has
// only `.malachite/` is a plain folder (no hub, nothing read from it), and a hub's Boards from before are left where
// they were, not listed and not touched; a folder made a hub while Julix runs is a hub from the next time Julix is
// told, and a folder is a hub only when it has `.paperboat/hub.toml`, whatever a hub list says. Nothing is
// overwritten, moved or lost.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeCli, quietCli, tempDir } from "./helpers.ts";
import { startServer, type Started } from "./server.ts";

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

const list = (call: Started["call"]) => call("GET", "/api/boards").then((r) => r.json);
const names = (l: { boards: { file: string }[] }) => l.boards.map((b) => b.file);

/** Julix on `lab`, then closed (its own temporary folder goes; the folder it works in stays). */
async function julixOn(lab: string, then: (s: Started) => Promise<void>) {
  const tmp = tempDir("julix-run-");
  const s = await startServer(lab, { tmp, home: path.join(tmp, "pbhome"), bin: quietCli(path.join(tmp, "paperboat")) });
  try {
    await then(s);
  } finally {
    await s.close();
  }
}

test("a plain folder made a hub while Julix runs is a hub when Julix is told: its new Boards are found after a restart", {
  skip: process.platform === "win32",
}, async () => {
  const lab = path.join(tempDir("julix-madehub-"), "lab");
  put(lab, ".julix/boards/old.toml", BOARD);
  put(lab, ".julix/figures/r1/run.json", "{}\n");
  put(lab, "pendulum.jl", "x = 1\n");
  const old = under(lab, ".julix");
  try {
    await julixOn(lab, async ({ call }) => {
      assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "folder");
      assert.deepEqual(names(await list(call)), ["old"]);
      // Malachite's Make it a hub; then Julix is told: Open recent, Open folder or Connect to a hub on the same folder
      put(lab, ".paperboat/hub.toml", HUB);
      const w = (await call("POST", "/api/workspace", { kind: "folder", path: lab })).json;
      assert.deepEqual([w.kind, w.hub], ["hub", "h_furuta"]);
      const now = await list(call);
      assert.equal(now.dir, path.join(lab, ".paperboat", "julix", "boards"), "the hub's Boards");
      assert.deepEqual(names(now), [], "the plain folder's Board is not seen any more");
      assert.equal(
        (await call("PUT", "/api/boards/damping", { board: { name: "Damping", cards: [] }, rev: null })).status,
        200,
      );
      assert.deepEqual(names(await list(call)), ["damping"]);
      assert.ok(fs.existsSync(path.join(lab, ".paperboat", "julix", "boards", "damping.toml")));
      assert.equal(fs.existsSync(path.join(lab, ".julix", "boards", "damping.toml")), false, "not in .julix/");
    });
    // restarted: the folder opens as a hub, and the Board written after it became one is there
    await julixOn(lab, async ({ call }) => {
      assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "hub");
      assert.deepEqual(names(await list(call)), ["damping"]);
    });
    assert.deepEqual(under(lab, ".julix"), old, "what .julix/ held is as it was: not moved, changed or removed");
  } finally {
    fs.rmSync(path.dirname(lab), { recursive: true, force: true });
  }
});

test("a hub made a plain folder again while Julix runs writes to .julix/ from the next time it is told", {
  skip: process.platform === "win32",
}, async () => {
  const lab = path.join(tempDir("julix-losthub-"), "lab");
  put(lab, ".paperboat/hub.toml", HUB);
  put(lab, "pendulum.jl", "x = 1\n");
  try {
    await julixOn(lab, async ({ call }) => {
      assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "hub");
      fs.rmSync(path.join(lab, ".paperboat", "hub.toml"));
      assert.equal((await call("POST", "/api/workspace", { kind: "folder", path: lab })).json.kind, "folder");
      assert.equal((await list(call)).dir, path.join(lab, ".julix", "boards"));
    });
  } finally {
    fs.rmSync(path.dirname(lab), { recursive: true, force: true });
  }
});

test("Julix started on a folder that becomes a hub is told when something is opened in it from another app", {
  skip: process.platform === "win32",
}, async () => {
  const lab = path.join(tempDir("julix-handoff-hub-"), "lab");
  put(lab, "pendulum.jl", "x = 1\n");
  try {
    await julixOn(lab, async ({ call, url }) => {
      assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "folder");
      put(lab, ".paperboat/hub.toml", HUB);
      // Malachite's Open in Julix: the page at ?open=<a file of the folder>
      await fetch(`${url}?open=pendulum.jl`);
      assert.equal((await call("GET", "/api/workspace")).json.workspace.kind, "hub");
      assert.equal((await list(call)).dir, path.join(lab, ".paperboat", "julix", "boards"));
    });
  } finally {
    fs.rmSync(path.dirname(lab), { recursive: true, force: true });
  }
});

/** A Paperboat older than 0.12 still lists a hub whose folder only has `.malachite/`, and makes new hubs there. */
function oldPaperboat(tmp: string, lab: string, made: string, meta: ".malachite" | ".paperboat") {
  const listed = JSON.stringify([{ id: "h_furuta", name: "Furuta Lab", path: lab, shown: lab, place: "local" }]);
  return fakeCli(
    path.join(tmp, "paperboat"),
    `#!/bin/sh
case "$1 $2" in
  "hub list") echo '${listed}' ;;
  "hub new") mkdir -p "${made}/${meta}" && printf 'id = "h_new"\nname = "New lab"\n' > "${made}/${meta}/hub.toml" && echo '{"id":"h_new","path":"${made}"}' ;;
  *) echo '[]' ;;
esac
`,
  );
}

test("a hub list never makes a hub: a folder with only .malachite/ stays a plain folder through every way in", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-listed-");
  const lab = path.join(tmp, "lab"),
    other = path.join(tmp, "other"),
    made = path.join(tmp, "made");
  put(lab, ".malachite/hub.toml", HUB);
  put(lab, "pendulum.jl", "x = 1\n");
  fs.mkdirSync(other);
  const old = under(lab, ".malachite");
  const bin = oldPaperboat(tmp, lab, made, ".malachite");
  const { call, close } = await startServer(other, { tmp, home: path.join(tmp, "pbhome"), bin });
  try {
    const plain = async (what: string, w: { kind: string }, at: string) => {
      assert.equal(w.kind, "folder", what);
      assert.equal((await list(call)).dir, path.join(at, ".julix", "boards"), what);
      await call("PUT", "/api/boards/damping", { board: { name: "Damping", cards: [] }, rev: null });
      await list(call);
      assert.equal(fs.existsSync(path.join(at, ".paperboat")), false, `${what}: no .paperboat/ made`);
    };
    // Connect to a hub: by the id the list gives
    await plain("by id", (await call("POST", "/api/workspace", { kind: "hub", id: "h_furuta" })).json, lab);
    // a file of the folder, from another folder
    await call("POST", "/api/workspace", { kind: "folder", path: other });
    await plain(
      "by a file",
      (await call("POST", "/api/open", { path: path.join(lab, "pendulum.jl") })).json.workspace,
      lab,
    );
    // New hub…: the old Paperboat made it with a .malachite/
    await plain("a new hub", (await call("POST", "/api/hubs/new", { name: "New lab" })).json, made);
    assert.deepEqual(under(lab, ".malachite"), old, ".malachite/ is as it was");
  } finally {
    await close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a hub list still makes a hub of a folder that has its own .paperboat/hub.toml, by id and by New hub…", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-listed-own-");
  const lab = path.join(tmp, "lab"),
    other = path.join(tmp, "other"),
    made = path.join(tmp, "made");
  put(lab, ".paperboat/hub.toml", HUB);
  fs.mkdirSync(other);
  const bin = oldPaperboat(tmp, lab, made, ".paperboat");
  const { call, close } = await startServer(other, { tmp, home: path.join(tmp, "pbhome"), bin });
  try {
    const byId = (await call("POST", "/api/workspace", { kind: "hub", id: "h_furuta" })).json;
    assert.deepEqual([byId.kind, byId.hub, byId.name], ["hub", "h_furuta", "Furuta Lab"]);
    const fresh = (await call("POST", "/api/hubs/new", { name: "New lab" })).json;
    assert.deepEqual([fresh.kind, fresh.hub, fresh.name], ["hub", "h_new", "New lab"]);
    assert.equal((await list(call)).dir, path.join(made, ".paperboat", "julix", "boards"));
  } finally {
    await close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
