import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { test } from "node:test";
import { CANVAS_WIRE_VERSION } from "@paperboatlab/collab/canvas";
import { Folder } from "../server/folder.ts";
import { destination, liveDocument } from "../server/liveDocument.ts";
import { serveShared } from "../server/shared.ts";
import { writeBoard, parseToml } from "../server/boardToml.ts";
import { readBoard } from "../shared/boards.ts";
import { boardAdapter, isBoard, vertex } from "../shared/live.ts";
import { listening, portOf } from "./server.ts";
import { heldReply } from "./heldReply.ts";

for (const success of [false, true])
  test(`a rejoin supersedes a delayed Save ${success ? "success" : "failure"} with missed notices`, async (t) => {
    const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "reply-")), { hub: true });
    const file = "example.jl";
    folder.create(file, "\ufeffa = 1\r\nb = 2");
    const cookies: string[] = [crypto.randomUUID(), crypto.randomUUID()];
    const shared = serveShared(folder, (req) => {
      const cookie = req.headers.cookie;
      return cookie && cookies.includes(cookie)
        ? { session: cookie, name: "Test", color: 1, files: [file] }
        : undefined;
    });
    t.after(() => {
      shared.close();
      fs.rmSync(folder.root, { recursive: true, force: true });
    });
    await listening(shared.server);
    await heldReply(`http://127.0.0.1:${portOf(shared.server)}/`, cookies, folder.root, file, success);
  });

test("Board structural edits require the current decoder before any part of the batch is accepted", (t) => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "wire-")), { hub: true });
  t.after(() => fs.rmSync(folder.root, { recursive: true, force: true }));
  const board = ".paperboat/julix/boards/plots.toml";
  const initial = writeBoard({ name: "Plots", columns: 6, cards: [] });
  folder.create(board, initial);
  const scope = { workspace: folder.root, window: "one", actor: "first", document: board };
  const doc = liveDocument(
    folder,
    board,
    () => true,
    () => {},
  );
  const card = vertex({ id: "card:speed", name: "speed", kind: "variable", size: "M" }, 1);
  const add = boardAdapter.encode({ op: { kind: "add", ...card } });
  const remove = boardAdapter.encode({ op: { kind: "remove", id: card.id } });
  assert.equal(CANVAS_WIRE_VERSION, 2);
  const submit = (...steps: unknown[]) => doc.handle(scope, "steps", { ...doc.head(), steps });
  for (const kind of ["add", "remove", "disconnect"])
    for (const wireVersion of [undefined, 1]) {
      const stale = { kind, ...card, wireVersion };
      assert.equal(submit(stale).status, 422);
      assert.equal(submit(add, stale).status, 422);
      assert.equal(doc.head().version, 0);
      assert.equal(folder.read(board), initial);
    }
  assert.equal(submit(add).status, 200);
  assert.equal(readBoard(parseToml(folder.read(board))).cards[0].name, "speed");
  assert.equal(submit(remove).status, 200);
  assert.equal(doc.head().version, 2);
  assert.equal(folder.read(board), initial);
});

test("hub board destinations require .paperboat/julix/boards/ with no .julix/boards/ fallback", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-dest-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".paperboat"), { recursive: true });
  fs.writeFileSync(path.join(root, ".paperboat", "hub.toml"), 'id = "h_dest"\nschema = 3\n');
  const hub = new Folder(root, { hub: true });
  const hubBoard = ".paperboat/julix/boards/plots.toml";
  const legacyBoard = ".julix/boards/plots.toml";
  hub.create(hubBoard, writeBoard({ name: "Plots", columns: 6, cards: [] }));
  hub.create(legacyBoard, writeBoard({ name: "Legacy", columns: 6, cards: [] }));
  assert.equal(destination(hub, hubBoard), path.join(hub.root, hubBoard));
  // an old grant is named, with where a Board is granted now
  assert.throws(
    () => destination(hub, legacyBoard),
    /^Error: Invalid destination: \.julix\/boards\/plots\.toml .*\.paperboat\/julix\/boards\/<name>\.toml/,
  );
  assert.equal(isBoard(hubBoard), true);
  assert.equal(isBoard(legacyBoard), false, "no .julix/boards/ form: a share is always a hub's");
  assert.equal(isBoard(".malachite/julix/boards/plots.toml"), false);
});

test("a grant never reaches the hub's own files: only a script and a Board of Julix's folder can be shared", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-own-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hub = new Folder(root, { hub: true });
  const own = [
    ".paperboat/hub.toml",
    ".paperboat/reader.toml",
    ".paperboat/trash/2026-12-21T10-00-00-000Z-a1b2c3/gone.jl",
    ".paperboat/trash/2026-12-21T10-00-00-000Z-a1b2c3/trashed.json",
    ".paperboat/julix/figures/r1/run.json",
    ".paperboat/julix/recovery/a1/b2.jl",
    ".paperboat/julix/boards/plots/c1.json",
    ".paperboat/julix/boards/plots.json",
    ".paperboat/julix/boards/../../hub.toml",
    ".paperboat/julix/boards/.toml",
    ".paperboat/x.jl",
    ".julix/boards/plots.toml",
    ".malachite/hub.toml",
  ];
  for (const file of own) {
    hub.create(file, "a = 1\n");
    assert.throws(
      () => destination(hub, file),
      (e: Error) => e.message.startsWith("Invalid destination: ") && e.message.includes(file),
      file,
    );
  }
});
