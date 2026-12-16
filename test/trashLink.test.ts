// The trash never goes through a link (paperboat-ui#464): with `.julix/trash` a link to a folder outside the opened
// one, nothing in that folder changes and Delete says why it can't. An ordinary Delete, Undo and Restore work.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

/** Everything under `dir`: each path, and a file's text and time. */
const snapshot = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .sort()
    .map((p) => {
      const at = path.join(dir, p),
        st = fs.lstatSync(at);
      return st.isFile() ? [p, fs.readFileSync(at, "utf8"), st.mtimeMs] : [p];
    });

/** A test's folder `tmp`, the workspace `tmp/ws` with a.jl in it, and the server on it. */
async function open(prepare: (tmp: string, ws: string) => void = () => {}) {
  const tmp = tempDir("julix-trash-"),
    ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "a = 1\n");
  quietCli(cli);
  prepare(tmp, ws);
  return { tmp, ws, app: await startServer(ws, { tmp, bin: cli }) };
}

test("the trash folder a link: the folder it leads to stays as it is, and Delete says why it can't", async () => {
  let outside = "",
    before: unknown[] = [];
  const { ws, app } = await open((tmp, ws) => {
    outside = path.join(tmp, "outside");
    // what a trash holds, one entry past the 30 days a plain folder keeps, and a file that is no entry
    for (const [id, days] of [
      ["recent", 0],
      ["expired", 40],
    ] as const) {
      fs.mkdirSync(path.join(outside, id), { recursive: true });
      fs.writeFileSync(path.join(outside, id, "b.jl"), id);
      const time = new Date(Date.now() - days * 86400_000).toISOString();
      fs.writeFileSync(
        path.join(outside, id, "trashed.json"),
        JSON.stringify({ path: "b.jl", kind: "file", time, actor: "Julix" }),
      );
    }
    fs.writeFileSync(path.join(outside, "notes.txt"), "kept\n");
    before = snapshot(outside);
    fs.mkdirSync(path.join(ws, ".julix"));
    fs.symlinkSync(outside, path.join(ws, ".julix", "trash"));
  });
  try {
    assert.deepEqual(snapshot(outside), before, "opening the folder");
    const listed = await app.call("GET", "/api/trash");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.list, []);
    for (const id of ["recent", "expired"]) {
      assert.equal((await app.call("POST", "/api/trash/restore", { id })).status, 410);
      assert.equal((await app.call("POST", "/api/trash/delete", { id })).status, 410);
    }
    assert.equal((await app.call("POST", "/api/trash/empty", {})).status, 200);
    const refused = await app.call("POST", "/api/trash", { path: "a.jl" });
    assert.equal(refused.status, 403);
    assert.equal(refused.json.id, "julix.msg.file-refused");
    assert.equal(refused.json.error, "a.jl couldn't go to the trash: .julix/trash is a link, not a folder");
    assert.equal(fs.readFileSync(path.join(ws, "a.jl"), "utf8"), "a = 1\n");
    assert.deepEqual(snapshot(outside), before);
  } finally {
    await app.close();
  }
});

test("Delete, Undo, Redo and the trash's Restore", async () => {
  const { ws, app } = await open();
  const file = path.join(ws, "a.jl"),
    text = () => fs.readFileSync(file, "utf8");
  const listed = async () => (await app.call("GET", "/api/trash")).json.list.map((t: { path: string }) => t.path);
  try {
    const gone = await app.call("POST", "/api/trash", { path: "a.jl" });
    assert.equal(gone.status, 200);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(await listed(), ["a.jl"]);

    const undone = await app.call("POST", "/api/trash/restore", { id: gone.json.id, to: "a.jl" }); // Undo in Files
    assert.equal(undone.status, 200);
    assert.equal(text(), "a = 1\n");
    assert.deepEqual(await listed(), []);

    const redone = await app.call("POST", "/api/trash", { path: "a.jl", expect: undone.json.expect });
    assert.equal(redone.status, 200);
    const restored = await app.call("POST", "/api/trash/restore", { id: redone.json.id }); // the trash's Restore
    assert.equal(restored.status, 200);
    assert.equal(restored.json.path, "a.jl");
    assert.equal(text(), "a = 1\n");
    assert.deepEqual(await listed(), []);
  } finally {
    await app.close();
  }
});
