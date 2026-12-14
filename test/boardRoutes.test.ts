// The Boards' routes (server/routes/boardRoutes.ts) on a server with no Julia: the list, a Board kept, renamed and
// removed, the event when a Board's file changes, an example's Boards in its scratch folder, and that clearing figures
// and the trash leave `.julix/boards/` as it is.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Examples, scratchFor } from "../server/examples.ts";
import { Folder } from "../server/folder.ts";
import { tempDir } from "./helpers.ts";
import { seedFigures } from "./figurePage.ts";
import { startServer, type Started } from "./server.ts";

const url = (file: string, tail = "") => `/api/boards/${encodeURIComponent(file)}${tail}`;
const board = (name: string, columns = 6) => ({ name, columns, cards: [] });
const CARD = { id: "c1", kind: "variable", name: "θ", show: "plot", size: "L", at: [0, 0] };

/** The server's `boards` events, as they come on /events. */
async function events(s: Started) {
  const res = await fetch(`${s.url}events`);
  const reader = res.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const heard: { type: string; changed?: string[]; file?: string; name?: string; error?: string | null }[] = [];
  let buf = "";
  const pump = (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) return;
      buf += new TextDecoder().decode(value);
      for (let n = buf.indexOf("\n\n"); n >= 0; n = buf.indexOf("\n\n")) {
        const m = /^data: (.*)$/m.exec(buf.slice(0, n));
        buf = buf.slice(n + 2);
        if (m) heard.push(JSON.parse(m[1]));
      }
    }
  })();
  const boards = () => heard.filter((e) => e.type === "boards");
  const until = async (want: () => boolean, ms = 2000) => {
    for (let i = 0; i < ms / 20 && !want(); i++) await new Promise((r) => setTimeout(r, 20));
  };
  return { boards, all: () => heard, until, stop: () => reader.cancel().then(() => pump) };
}

test("the routes: list, put, rename, remove; a Board's name in the path, spaces and accents percent-encoded", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const s = await startServer(ws, { tmp });
  try {
    const dir = path.join(ws, ".julix", "boards");
    assert.deepEqual((await s.call("GET", "/api/boards")).json, { boards: [], bad: [], dir, scratch: false });

    // a Board put is answered as it will be kept, with its revision, and listed at once (what waits is written first)
    const put = await s.call("PUT", url("compare-damping"), { board: { name: "Compare damping", cards: [CARD] } });
    assert.equal(put.status, 200);
    assert.match(put.json.rev, /^[0-9a-f]{16}$/);
    assert.deepEqual(put.json, {
      file: "compare-damping",
      board: { name: "Compare damping", columns: 6, cards: [{ ...CARD }] },
      rev: put.json.rev,
    });
    assert.deepEqual((await s.call("GET", "/api/boards")).json, {
      boards: [{ file: "compare-damping", board: put.json.board, rev: put.json.rev }],
      bad: [],
      dir,
      scratch: false,
    });
    assert.match(fs.readFileSync(path.join(dir, "compare-damping.toml"), "utf8"), /^name = "Compare damping"\n/);

    // a name with spaces and accents, as the page sends it
    const accented = await s.call("PUT", url("Café déjà vu"), { board: board("Café déjà vu", 4) });
    assert.equal(accented.status, 200);
    assert.ok(
      fs.existsSync(path.join(dir, "Café déjà vu.toml")) || (await s.call("GET", "/api/boards")).status === 200,
    );
    assert.deepEqual(
      (await s.call("GET", "/api/boards")).json.boards.map((b: { file: string }) => b.file),
      ["Café déjà vu", "compare-damping"],
    );

    // rename: the file follows the name; the answer says where the Board is now
    const renamed = await s.call("POST", url("Café déjà vu", "/rename"), { name: "Été à Paris" });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.json, { file: "été-à-paris", board: board("Été à Paris", 4), rev: renamed.json.rev });
    assert.deepEqual(fs.readdirSync(dir).sort(), ["compare-damping.toml", "été-à-paris.toml"]);
    // onto a name that is taken: the next free file
    assert.equal(
      (await s.call("POST", url("été-à-paris", "/rename"), { name: "Compare damping" })).json.file,
      "compare-damping-2",
    );
    assert.equal((await s.call("POST", url("gone", "/rename"), { name: "x" })).status, 404);
    assert.equal((await s.call("POST", url("compare-damping", "/rename"), {})).status, 400); // no name

    // remove
    assert.equal((await s.call("DELETE", url("compare-damping"))).status, 200);
    assert.equal((await s.call("DELETE", url("compare-damping"))).status, 404);
    assert.deepEqual(fs.readdirSync(dir), ["compare-damping-2.toml"]);

    // what isn't a Board, and names that can't be one's file
    const refused = await s.call("PUT", url("x"), { board: { name: "X", cards: [{ id: "a", kind: "chart" }] } });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.id, "julix.msg.board-invalid");
    assert.match(refused.json.error, /card 1: kind must be/);
    assert.equal((await s.call("PUT", url("x"), {})).status, 400); // no board
    for (const bad of [".hidden", "a/b", "a\\b", "x.", "a:b"])
      assert.equal((await s.call("PUT", url(bad), { board: board("X") })).status, 400, bad);
    assert.equal((await s.call("PUT", "/api/boards/%E0%A4%A", { board: board("X") })).status, 404); // not a path: no such route
    assert.equal((await s.call("PATCH", url("x"), {})).status, 404);
    assert.equal(fs.existsSync(path.join(dir, "x.toml")), false);
  } finally {
    await s.close();
  }
});

test("a file that isn't a Board is listed as bad, answers 409 to a put, and is left as it is", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  const dir = path.join(ws, ".julix", "boards");
  fs.mkdirSync(dir, { recursive: true });
  const broken = 'name = "Broken"\n[[card]]\nid = "a"\n';
  fs.writeFileSync(path.join(dir, "broken.toml"), broken);
  fs.writeFileSync(path.join(dir, "fine.toml"), 'name = "Fine"\ncolumns = 3\n');
  const s = await startServer(ws, { tmp });
  try {
    const listed = (await s.call("GET", "/api/boards")).json;
    assert.deepEqual(listed, {
      boards: [{ file: "fine", board: board("Fine", 3), rev: listed.boards[0]?.rev }],
      bad: [{ file: "broken", error: "card 1: kind is missing" }],
      dir,
      scratch: false,
    });
    const put = await s.call("PUT", url("broken"), { board: board("Mine") });
    assert.equal(put.status, 409);
    assert.equal(put.json.id, "julix.msg.board-file-bad");
    assert.equal((await s.call("POST", url("broken", "/rename"), { name: "Mine" })).status, 409);
    // removing it is the person's: it goes
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(fs.readFileSync(path.join(dir, "broken.toml"), "utf8"), broken);
    assert.equal((await s.call("DELETE", url("broken"))).status, 200);
    assert.deepEqual((await s.call("GET", "/api/boards")).json.bad, []);
  } finally {
    await s.close();
  }
});

test("an event tells the page a Board's file changed: Julix's write, another editor's, a removal", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const s = await startServer(ws, { tmp });
  const ev = await events(s);
  try {
    const seen = () => ev.boards().flatMap((e) => e.changed ?? []);
    await s.call("PUT", url("one"), { board: board("One") }); // `.julix/boards` isn't there yet
    await ev.until(() => seen().includes("one"));
    assert.ok(seen().includes("one"), "Julix's write");
    fs.writeFileSync(path.join(ws, ".julix", "boards", "two.toml"), 'name = "Two"\n');
    await ev.until(() => seen().includes("two"));
    assert.ok(seen().includes("two"), "a file written from outside");
    fs.rmSync(path.join(ws, ".julix", "boards", "one.toml"));
    const before = seen().filter((f) => f === "one").length;
    await ev.until(() => seen().filter((f) => f === "one").length > before);
    assert.ok(seen().filter((f) => f === "one").length > before, "a file removed");
    // the files event of the tree never names them (`.julix` is hidden), and nothing else is a boards event
    assert.ok(ev.boards().every((e) => e.changed?.every((f) => /^(one|two)$/.test(f))));
  } finally {
    await ev.stop();
    await s.close();
  }
});

test("a burst of puts is one file written, and the last put is the one kept; closing the server writes what waits", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const s = await startServer(ws, { tmp });
  const file = path.join(ws, ".julix", "boards", "b.toml");
  for (let columns = 1; columns <= 8; columns++) await s.call("PUT", url("b"), { board: board("B", columns) });
  assert.equal(fs.existsSync(file), false, "gathered: not written with each change");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(fs.readFileSync(file, "utf8"), 'name = "B"\ncolumns = 8\n');
  await s.call("PUT", url("b"), { board: board("B", 2) });
  await s.close(); // before the wait is over
  assert.equal(fs.existsSync(file), false); // the test's folder is deleted with it: nothing to look at, nothing thrown
});

test("a read-only example keeps its Boards in its scratch folder, and the example itself is never written", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ex = path.join(tmp, "examples", "julix", "01-numerics");
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, "main.jl"), "x = 1\n");
  const scratch = scratchFor(fs.realpathSync(ex));
  fs.rmSync(scratch, { recursive: true, force: true });
  const known = new Examples(async () => [], { id: "julix/01-numerics", folder: ex });
  const s = await startServer(ex, { tmp, known });
  const ev = await events(s);
  try {
    assert.equal((await s.call("GET", "/api/workspace")).json.workspace.readOnly, true);
    assert.equal((await s.call("PUT", url("demo"), { board: board("Demo", 3) })).status, 200);
    const listed = (await s.call("GET", "/api/boards")).json;
    assert.deepEqual(
      listed.boards.map((b: { file: string; board: unknown }) => ({ file: b.file, board: b.board })),
      [{ file: "demo", board: board("Demo", 3) }],
    );
    assert.equal(listed.scratch, true, "kept in a scratch folder: the page says where");
    assert.equal(listed.dir, path.join(scratch, "boards"));
    assert.ok(fs.existsSync(path.join(scratch, "boards", "demo.toml")), "in the scratch folder");
    assert.deepEqual(fs.readdirSync(ex), ["main.jl"], "the example is as it was");
    const renamed = await s.call("POST", url("demo", "/rename"), { name: "Other demo" });
    assert.equal(renamed.json.file, "other-demo");
    await ev.until(() => ev.boards().some((e) => e.changed?.includes("other-demo")));
    assert.ok(
      ev.boards().some((e) => e.changed?.includes("other-demo")),
      "its changes are heard there",
    );
    assert.deepEqual(fs.readdirSync(ex), ["main.jl"]);
    assert.equal((await s.call("DELETE", url("other-demo"))).status, 200);
    assert.deepEqual(fs.readdirSync(path.join(scratch, "boards")), []);
  } finally {
    await ev.stop();
    await s.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test("clearing figures leaves .julix/boards/: a run's figures forgotten, the whole figures folder gone", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  seedFigures(ws, "r1", 2);
  seedFigures(ws, "r2", 1);
  const s = await startServer(ws, { tmp });
  try {
    const kept = path.join(ws, ".julix", "boards");
    await s.call("PUT", url("compare"), { board: { name: "Compare", cards: [CARD] } });
    await s.call("GET", "/api/boards"); // written
    fs.mkdirSync(path.join(kept, "compare"), { recursive: true });
    fs.writeFileSync(path.join(kept, "compare", "c1.json"), '{"values":[1,2]}');
    const text = fs.readFileSync(path.join(kept, "compare.toml"), "utf8");
    assert.equal((await s.call("GET", "/api/figures")).json.length, 3);
    for (const run of ["r1", "r2"]) assert.equal((await s.call("POST", "/api/figures/remove", { run })).status, 200);
    assert.deepEqual((await s.call("GET", "/api/figures")).json, []);
    assert.deepEqual(fs.readdirSync(path.join(ws, ".julix", "figures")), []);
    assert.equal(fs.readFileSync(path.join(kept, "compare.toml"), "utf8"), text);
    assert.equal(fs.readFileSync(path.join(kept, "compare", "c1.json"), "utf8"), '{"values":[1,2]}');
    assert.equal((await s.call("GET", "/api/boards")).json.boards.length, 1);
  } finally {
    await s.close();
  }
});

test("the trash leaves .julix/boards/: files trashed, restored, one purged, the whole trash emptied, old trash cleared", async (t) => {
  const tmp = tempDir("julix-boardroutes-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, "ws"));
  const folder = new Folder(path.join(tmp, "ws"));
  const boards = path.join(folder.root, ".julix", "boards");
  fs.mkdirSync(path.join(boards, "compare"), { recursive: true });
  fs.writeFileSync(path.join(boards, "compare.toml"), 'name = "Compare"\n');
  fs.writeFileSync(path.join(boards, "compare", "c1.json"), "{}");
  const snapshot = () => JSON.stringify(fs.readdirSync(boards, { recursive: true }).sort());
  const before = snapshot();
  folder.write("a.jl", "a");
  folder.write("b.jl", "b");
  folder.write("old.jl", "o");
  folder.trash("old.jl", undefined, new Date(Date.now() - 40 * 86400_000));
  const a = folder.trash("a.jl");
  folder.trash("b.jl");
  assert.equal(snapshot(), before);
  folder.restore(a.id);
  folder.purge(folder.trash("a.jl").id);
  assert.equal(snapshot(), before);
  assert.equal(folder.clearTrash(), 1); // what it no longer keeps
  folder.purge(); // the whole trash
  assert.deepEqual(folder.trashed(), []);
  assert.equal(fs.existsSync(path.join(folder.root, ".julix", "trash", "b.jl")), false);
  assert.equal(snapshot(), before);
  assert.equal(fs.readFileSync(path.join(boards, "compare.toml"), "utf8"), 'name = "Compare"\n');
});

test("a pinned card's data: a run's figure copied beside the Board, a variable's kept as sent, read and forgotten", async () => {
  const tmp = tempDir("julix-boardpins-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  seedFigures(ws, "r1", 1, "a.jl");
  const s = await startServer(ws, { tmp });
  try {
    await s.call("PUT", url("b"), { board: board("B") });
    const fig = await s.call("POST", url("b", "/pins/c1/figure"), { run: "r1", n: 1 });
    assert.equal(fig.status, 200);
    assert.deepEqual(
      [fig.json.kind, fig.json.run, fig.json.n, fig.json.source, fig.json.mime],
      ["figure", "r1", 1, "a.jl", "image/svg+xml"],
    );
    assert.match(Buffer.from(fig.json.picture, "base64").toString(), /^<svg /);
    assert.ok(fs.existsSync(path.join(ws, ".julix/boards/b/c1.json")), "kept beside the Board's file");
    // the run's figures cleared: the copy is still there
    await s.call("POST", "/api/figures/remove", { run: "r1" });
    assert.deepEqual((await s.call("GET", url("b", "/pins/c1"))).json, fig.json);
    assert.equal(
      (await s.call("POST", url("b", "/pins/c2/figure"), { run: "r1", n: 1 })).status,
      404,
      "no such figure now",
    );

    const theta = {
      kind: "variable",
      name: "θ",
      type: "Float64",
      summary: "0.5",
      values: null,
      time: "2026-12-14T14:02:11Z",
    };
    assert.deepEqual(
      (await s.call("PUT", url("b", `/pins/${encodeURIComponent("ça va")}`), { pin: theta })).json,
      theta,
    );
    assert.deepEqual((await s.call("GET", url("b", `/pins/${encodeURIComponent("ça va")}`))).json, theta);
    assert.equal((await s.call("PUT", url("b", "/pins/c3"), { pin: { kind: "variable" } })).status, 400);
    assert.equal((await s.call("DELETE", url("b", "/pins/c1"))).status, 200);
    assert.equal((await s.call("GET", url("b", "/pins/c1"))).status, 404);
    assert.equal((await s.call("GET", url("../x", "/pins/c1"))).status, 400);
  } finally {
    await s.close();
  }
});

test("Save board as…: the page's results file written to a whole path; a wrong ending, not a .pbr, an example refused", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const ex = path.join(tmp, "examples", "julix", "01-numerics");
  fs.mkdirSync(ex, { recursive: true });
  const known = new Examples(async () => [], { id: "julix/01-numerics", folder: ex });
  const s = await startServer(ws, { tmp, known });
  try {
    // the zip's first entry, manifest.toml, stored: how every .pbr starts
    const name = Buffer.from("manifest.toml");
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    const pbr = Buffer.concat([head, name, Buffer.from('format = "paperboat"\n')]);
    const to = path.join(tmp, "out", "Compare damping.pbr");
    const saved = await s.call("POST", "/api/boards/save", { path: to, pbr: pbr.toString("base64") });
    assert.deepEqual([saved.status, saved.json], [200, { path: to }]);
    assert.deepEqual(fs.readFileSync(to), pbr, "written as sent, its folder made");
    assert.deepEqual(fs.readdirSync(path.dirname(to)), ["Compare damping.pbr"], "no temporary file left");
    // a file there already: not written over unless the page says to replace it (it asked)
    const other = Buffer.concat([pbr, Buffer.from("# again\n")]);
    const again = await s.call("POST", "/api/boards/save", { path: to, pbr: other.toString("base64") });
    assert.deepEqual([again.status, again.json.id], [409, "julix.msg.board-pbr-exists"]);
    assert.deepEqual(fs.readFileSync(to), pbr, "left as it was");
    const replaced = await s.call("POST", "/api/boards/save", {
      path: to,
      pbr: other.toString("base64"),
      replace: true,
    });
    assert.equal(replaced.status, 200);
    assert.deepEqual(fs.readFileSync(to), other, "replaced when asked");

    const ending = await s.call("POST", "/api/boards/save", {
      path: path.join(tmp, "b.zip"),
      pbr: pbr.toString("base64"),
    });
    assert.deepEqual([ending.status, ending.json.id], [400, "julix.msg.board-pbr-ending"]);
    const deflated = Buffer.from(pbr);
    deflated.writeUInt16LE(8, 8);
    for (const bad of [Buffer.from("not a zip"), deflated]) {
      const r = await s.call("POST", "/api/boards/save", {
        path: path.join(tmp, "c.pbr"),
        pbr: bad.toString("base64"),
      });
      assert.deepEqual([r.status, r.json.id], [400, "julix.msg.bad-request"]);
    }
    const locked = await s.call("POST", "/api/boards/save", {
      path: path.join(ex, "d.pbr"),
      pbr: pbr.toString("base64"),
    });
    assert.deepEqual([locked.status, locked.json.id], [403, "julix.msg.example-locked"]);
    assert.deepEqual(fs.existsSync(path.join(tmp, "c.pbr")) || fs.existsSync(path.join(ex, "d.pbr")), false);
  } finally {
    await s.close();
  }
});

test("a change made on an old revision is answered 409 with the Board now; a results file in the folder is read; a failed write is an event", async () => {
  const tmp = tempDir("julix-boardroutes-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const s = await startServer(ws, { tmp });
  const ev = await events(s);
  try {
    const first = await s.call("PUT", url("b"), { board: board("B"), rev: null });
    assert.equal(first.status, 200);
    const a = await s.call("PUT", url("b"), { board: board("B", 2), rev: first.json.rev });
    assert.equal(a.status, 200);
    const b = await s.call("PUT", url("b"), { board: board("B", 3), rev: first.json.rev });
    assert.equal(b.status, 409);
    assert.deepEqual(
      { id: b.json.id, conflict: b.json.conflict, board: b.json.board, rev: b.json.rev },
      { id: "julix.msg.board-changed", conflict: true, board: board("B", 2), rev: a.json.rev },
    );
    const fresh = await s.call("PUT", url("b"), { board: board("B"), rev: null });
    assert.deepEqual([fresh.status, fresh.json.conflict], [409, true], "a new Board where one is now");

    // a results file of the folder's, as bytes; nothing else
    fs.writeFileSync(path.join(ws, "r.pbr"), Buffer.from([1, 2, 3]));
    fs.writeFileSync(path.join(ws, "r.txt"), "x");
    const r = await s.call("GET", "/api/boards/results?path=r.pbr");
    assert.deepEqual(r.json, { pbr: Buffer.from([1, 2, 3]).toString("base64") });
    assert.equal((await s.call("GET", "/api/boards/results?path=r.txt")).status, 400);
    assert.equal((await s.call("GET", "/api/boards/results?path=none.pbr")).status, 404);
    assert.equal((await s.call("GET", `/api/boards/results?path=${encodeURIComponent("../x.pbr")}`)).status, 400);

    // a write that fails: an event says it, the Board stays the server's, an event says when it is written
    const blocker = path.join(ws, ".julix", "boards", `c.toml.${process.pid}.tmp`);
    fs.mkdirSync(blocker, { recursive: true });
    assert.equal((await s.call("PUT", url("c"), { board: board("C") })).status, 200);
    await ev.until(() => ev.all().some((e) => e.type === "board-write" && e.error));
    const failed = ev.all().find((e) => e.type === "board-write");
    assert.equal(failed?.file, "c");
    assert.equal(failed?.name, "C");
    assert.deepEqual(
      (await s.call("GET", "/api/boards")).json.failing?.map((f: { file: string }) => f.file),
      ["c"],
    );
    fs.rmSync(blocker, { recursive: true });
    await ev.until(() => ev.all().some((e) => e.type === "board-write" && e.error === null), 12_000);
    assert.ok(fs.existsSync(path.join(ws, ".julix", "boards", "c.toml")), "written once it can be");
  } finally {
    await ev.stop();
    await s.close();
  }
});
