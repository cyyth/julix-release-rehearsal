import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Folder, FolderError, hashOf, watchTree } from "../server/folder.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "julix-"));

test("paths stay in the folder, symlinks too", () => {
  const f = new Folder(tmp()),
    out = tmp();
  fs.symlinkSync(out, path.join(f.root, "link"));
  for (const p of ["../x.jl", "../../etc/passwd", "a/../../x", "link/x.jl", "bad\0"])
    assert.throws(() => f.resolve(p), FolderError, p);
  assert.equal(f.resolve("a/b.jl"), path.join(f.root, "a", "b.jl"));
  assert.equal(f.resolve("/etc/passwd"), path.join(f.root, "etc", "passwd")); // absolute means from the folder
});

test("write, create a free name, rename, trash", () => {
  const f = new Folder(tmp());
  assert.equal(f.create("s.jl", "1"), "s.jl");
  assert.equal(f.create("s.jl", "2"), "s-2.jl");
  f.write("s.jl", "x = 1\n");
  assert.equal(f.read("s.jl"), "x = 1\n");
  f.rename("s-2.jl", "sub/t.jl");
  assert.deepEqual(
    f.tree().map((e) => e.path),
    ["sub", "s.jl"],
  );
  f.trash("s.jl");
  assert.equal(fs.existsSync(path.join(f.root, "s.jl")), false);
  assert.equal(fs.readdirSync(path.join(f.root, ".julix", "trash")).length, 1);
  assert.deepEqual(
    f.tree().map((e) => e.path),
    ["sub"],
  ); // .julix stays out of the tree
  fs.mkdirSync(path.join(f.root, ".paperboat"));
  fs.writeFileSync(path.join(f.root, ".paperboat", "hub.toml"), "schema = 3\n");
  assert.deepEqual(
    f.tree().map((e) => e.path),
    ["sub"],
  ); // a hub's own files too
});

test("Duplicate copies a file to a free name", () => {
  const f = new Folder(tmp());
  f.write("01.jl", "a = 1\n");
  assert.equal(f.copyIn("01.jl", "01.jl"), "01-2.jl");
  assert.equal(f.read("01-2.jl"), "a = 1\n");
});

test("the watch sees every write, in place or renamed over, ours or not, in new folders too (#53)", async () => {
  const f = new Folder(tmp());
  fs.writeFileSync(path.join(f.root, "a.jl"), "0\n");
  const seen: string[] = [];
  const w = watchTree(f.root, (rel) => seen.push(rel));
  const sees = async (rel: string, write: () => void) => {
    seen.length = 0;
    write();
    for (const end = Date.now() + 3000; !seen.includes(rel); await new Promise((r) => setTimeout(r, 20)))
      if (Date.now() > end) assert.fail(`no change seen for ${rel} (saw ${seen.join(", ") || "none"})`);
  };
  try {
    const a = path.join(f.root, "a.jl");
    for (let i = 0; i < 3; i++) {
      await sees("a.jl", () => f.write("a.jl", `${i}\n`)); // Julix's save: a temp file renamed over
      await sees("a.jl", () => fs.writeFileSync(a, `in place ${i}\n`)); // echo x > a.jl
      await sees("a.jl", () => {
        fs.writeFileSync(`${a}~`, `${i}\n`);
        fs.renameSync(`${a}~`, a);
      }); // another editor's atomic save
    }
    await sees("sub", () => fs.mkdirSync(path.join(f.root, "sub")));
    await sees("sub/b.jl", () => f.write("sub/b.jl", "1\n"));
    await sees("sub/b.jl", () => fs.writeFileSync(path.join(f.root, "sub", "b.jl"), "2\n"));
    await sees("moved", () => fs.renameSync(path.join(f.root, "sub"), path.join(f.root, "moved")));
    await sees("moved/b.jl", () => fs.writeFileSync(path.join(f.root, "moved", "b.jl"), "3\n"));
    // hidden folders and our temp files stay out
    fs.mkdirSync(path.join(f.root, ".julix"));
    await sees("a.jl", () => {
      fs.writeFileSync(path.join(f.root, ".julix", "x"), "1");
      fs.writeFileSync(a, "last\n");
    });
    assert.deepEqual(
      seen.filter((p) => p.startsWith(".") || p.endsWith(".tmp")),
      [],
    );
  } finally {
    w.close();
  }
});

test("a save names the text it was made over: refused once the file holds something else", () => {
  const f = new Folder(tmp());
  f.write("a.jl", "1\n");
  f.write("a.jl", "2\n", hashOf("1\n"));
  assert.equal(f.read("a.jl"), "2\n");
  fs.writeFileSync(path.join(f.root, "a.jl"), "theirs\n"); // changed elsewhere
  assert.throws(
    () => f.write("a.jl", "mine\n", hashOf("2\n")),
    (e: FolderError) => e.status === 409,
  );
  assert.equal(f.read("a.jl"), "theirs\n");
  assert.deepEqual(
    fs.readdirSync(f.root).filter((n) => n.endsWith(".tmp")),
    [],
  ); // the refused text's temp file is gone
  f.write("a.jl", "mine\n"); // Keep mine: no base
  assert.equal(f.read("a.jl"), "mine\n");
  f.write("new.jl", "x\n", hashOf("gone")); // nothing there: nothing to write over
  assert.equal(f.read("new.jl"), "x\n");
});

/** What `watchTree` reports while `act` runs, once it has gone quiet. */
async function seenDuring(w: (changed: (rel: string) => void) => { close(): void }, act: () => void, ms = 400) {
  const seen: string[] = [];
  const h = w((rel) => seen.push(rel));
  try {
    act();
    await new Promise((r) => setTimeout(r, ms));
    return seen;
  } finally {
    h.close();
  }
}

test("the watch doesn't follow a symlinked folder out of the workspace", {
  skip: process.platform !== "linux" && "Linux's watch",
}, async () => {
  const f = new Folder(tmp()),
    out = tmp();
  fs.mkdirSync(path.join(out, "deep", "er"), { recursive: true });
  const watches: string[] = [];
  const counting = ((p: string, ...rest: unknown[]) => {
    watches.push(p);
    return (fs.watch as (...a: unknown[]) => fs.FSWatcher)(p, ...rest);
  }) as typeof fs.watch;
  const linked = path.join(f.root, "link");
  let seen = await seenDuring(
    (c) => watchTree(f.root, c, counting),
    () => fs.symlinkSync(out, linked),
  );
  assert.deepEqual(seen, ["link"]); // the link itself is news, what is behind it is not
  seen = await seenDuring(
    (c) => watchTree(f.root, c, counting),
    () => fs.writeFileSync(path.join(out, "deep", "er", "secret.txt"), "x"),
  );
  assert.deepEqual(seen, []);
  assert.deepEqual([...new Set(watches)], [f.root]); // a link there at the start isn't followed either
});

test("out of watches (EMFILE): said in the log, and the folder is scanned instead", {
  skip: process.platform !== "linux" && "Linux's watch",
}, async (t) => {
  const f = new Folder(tmp());
  fs.mkdirSync(path.join(f.root, "sub"));
  const full = (() => {
    throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
  }) as typeof fs.watch;
  const log = t.mock.method(console, "error", () => {});
  const seen = await seenDuring(
    (c) => watchTree(f.root, c, full),
    () => setTimeout(() => fs.writeFileSync(path.join(f.root, "sub", "a.jl"), "1\n"), 100),
    4500,
  );
  assert.ok(seen.includes("sub/a.jl"), seen.join(", "));
  assert.match(String(log.mock.calls[0]?.arguments[0]), /EMFILE.*scanning it every 2 s/);
});

test("on macOS and Windows: fs.watch's recursive, the same paths left out", async () => {
  const f = new Folder(tmp());
  fs.mkdirSync(path.join(f.root, ".julix"));
  fs.mkdirSync(path.join(f.root, "sub"));
  const seen = await seenDuring(
    (c) => watchTree(f.root, c, fs.watch, "darwin"),
    () => {
      fs.writeFileSync(path.join(f.root, ".julix", "x"), "1");
      f.write("sub/a.jl", "1\n");
    },
  );
  assert.ok(seen.includes("sub/a.jl"), seen.join(", "));
  assert.deepEqual(
    seen.filter((p) => p.startsWith(".") || p.endsWith(".tmp")),
    [],
  );
});

// Undo in Files (julix#118, paperboat-ui#205): the kit's trash format, a list that restores and deletes for good, and
// moves checked on disk (a refusal changes nothing and says why, with the HTTP status the page reads its reason from)
test("the trash: <trash>/<id>/<path> with trashed.json, listed newest first, restored where it was, deleted for good", () => {
  const f = new Folder(tmp());
  f.write("data/a.csv", "x");
  f.write("b.jl", "b");
  // a second apart: entries of one millisecond have the same time, and their order is then the folder's (the ids' random part)
  const now = Date.now(),
    a = f.trash("data/a.csv", undefined, new Date(now - 1000)),
    b = f.trash("b.jl", undefined, new Date(now));
  assert.ok(fs.existsSync(path.join(f.root, ".julix", "trash", a.id, "trashed.json")));
  assert.deepEqual(
    f.trashed().map((t) => [t.path, t.actor]),
    [
      ["b.jl", "Julix"],
      ["data/a.csv", "Julix"],
    ],
  );
  assert.equal(f.restore(a.id).path, "data/a.csv");
  assert.equal(f.read("data/a.csv"), "x");
  f.purge(b.id);
  assert.deepEqual(f.trashed(), []);
  assert.throws(
    () => f.restore(b.id),
    (e: FolderError) => e.status === 410,
  );
});

test("in a hub, the trash is the hub's (.paperboat/trash) and Julix data lives under .paperboat/julix", () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, ".paperboat"));
  fs.writeFileSync(path.join(root, ".paperboat", "hub.toml"), 'id = "h_x"\nkeep = "90d"\n');
  const f = new Folder(root, { hub: true });
  assert.equal(f.data, path.join(f.root, ".paperboat", "julix"));
  f.write("s.jl", "1");
  const r = f.trash("s.jl");
  assert.ok(fs.existsSync(path.join(f.root, ".paperboat", "trash", r.id, "s.jl")));
  assert.equal(fs.existsSync(path.join(f.root, ".julix")), false);
  assert.equal(fs.existsSync(path.join(f.root, ".malachite")), false);
});

test("a checked move: a file in the way is 409, a file gone 404, the trash refused; nothing changes", () => {
  const f = new Folder(tmp());
  f.write("a.jl", "a");
  f.write("b.jl", "b");
  assert.throws(
    () => f.rename("a.jl", "b.jl"),
    (e: FolderError) => e.status === 409 && /b\.jl is there now/.test(e.message),
  );
  assert.throws(
    () => f.rename("gone.jl", "c.jl"),
    (e: FolderError) => e.status === 404,
  );
  assert.throws(
    () => f.rename("a.jl", ".julix/trash/a.jl"),
    (e: FolderError) => e.status === 403,
  );
  const r = f.rename("a.jl", "sub/a.jl");
  assert.equal(f.read("sub/a.jl"), "a");
  assert.equal(r.changed, false);
  assert.equal(f.rename("sub/a.jl", "a.jl", { size: 99, mtime: 0 }).changed, true, "it changed since the step");
});

test("old trash leaves when the folder opens: 30 days in a plain folder, the hub's keep in a hub", () => {
  const f = new Folder(tmp());
  f.write("old.jl", "o");
  f.write("new.jl", "n");
  f.trash("old.jl", undefined, new Date(Date.now() - 40 * 86400_000));
  f.trash("new.jl");
  assert.equal(f.clearTrash(), 1);
  assert.deepEqual(
    f.trashed().map((t) => t.path),
    ["new.jl"],
  );
  const root = tmp();
  fs.mkdirSync(path.join(root, ".paperboat"));
  fs.writeFileSync(path.join(root, ".paperboat", "hub.toml"), 'keep = "always"\n');
  const h = new Folder(root, { hub: true });
  h.write("old.jl", "o");
  h.trash("old.jl", undefined, new Date(Date.now() - 400 * 86400_000));
  assert.equal(h.clearTrash(), 0, "always: until you empty it");
});
