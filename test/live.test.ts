import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { test } from "node:test";
import { ChangeSet } from "@codemirror/state";
import { execFileSync } from "node:child_process";
import { Control } from "../server/control.ts";
import { Folder } from "../server/folder.ts";
import { liveDocument } from "../server/liveDocument.ts";
import { serveShared, type Access } from "../server/shared.ts";
import { parseToml, writeBoard } from "../server/boardToml.ts";
import { readBoard } from "../shared/boards.ts";
import { download, twoEdits } from "./draftCopy.ts";
import { drop, row, figureCard, workspace } from "./boardPage.ts";
import { launch, skip } from "./browser.ts";
import { listening, portOf } from "./server.ts";

const file = "script.jl",
  board = ".paperboat/julix/boards/plots.toml";
const start = "\ufeffx = 1\r\ny = 2\nz = 3";
function fixture() {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "live-")), { hub: true });
  folder.create(file, start);
  folder.create("other.jl", "a = 3\n");
  folder.create("src/third.jl", "z = 4\n");
  folder.create(board, writeBoard({ name: "Plots", columns: 6, cards: [] }));
  return folder;
}

test("a peer replacement maps Undo in the deleted text's coordinates", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const original = `\ufeffa\r\nb\n${"x".repeat(150)}\rc\n`;
  w.folder.write(file, original);
  const a = await w.open("Rae", 1),
    b = await w.open("Sam", 2);
  const saved = async (p: typeof a) => p.getByText("saved", { exact: true }).waitFor();
  await b.locator(".cm-content").waitFor();
  await a.locator(".cm-content").focus();
  await a.keyboard.press("ControlOrMeta+a");
  await a.keyboard.insertText("short");
  await saved(a);
  await b.locator(".cm-line").filter({ hasText: "short" }).waitFor();
  await b.locator(".cm-content").focus();
  await b.keyboard.press("ControlOrMeta+End");
  await b.keyboard.insertText("peer");
  await saved(b);
  await a.locator(".cm-line").filter({ hasText: "shortpeer" }).waitFor();
  await a.locator(".cm-content").focus();
  await a.keyboard.press("ControlOrMeta+z");
  await saved(a);
  assert.equal(w.folder.read(file), `${original}peer`);
  await b.locator(".cm-line").filter({ hasText: "xxx" }).waitFor();
});
test("mixed separators survive a joined empty line and a fresh editor", (t) => {
  const folder = fixture();
  t.after(() => fs.rmSync(folder.root, { recursive: true, force: true }));
  const scope = { workspace: folder.root, window: "one", actor: "first", document: file };
  for (const bom of ["", "\ufeff"])
    for (const tail of ["", "\r\n"]) {
      folder.write(file, `${bom}a\rb\nc${tail}`);
      const doc = liveDocument(
        folder,
        file,
        () => true,
        () => {},
      );
      function edit(from: number, to: number, insert: string, length: number) {
        const change = ChangeSet.of({ from, to, insert }, length);
        assert.equal(doc.handle(scope, "steps", { ...doc.head(), steps: [change.toJSON()] }).status, 200);
        assert.equal(doc.head().saved, true);
      }
      edit(2, 3, "", doc.size());
      const raw = folder.read(file);
      assert.equal(raw, `${bom}a\r\n\nc${tail}`);
      const reopened = liveDocument(
        folder,
        file,
        () => true,
        () => {},
      );
      assert.equal(reopened.size(), doc.size());
      edit(2, 2, "x", reopened.size());
      assert.equal(folder.read(file), `${bom}a\r\nx\nc${tail}`);
    }
});

test("Undo after acknowledgement restores LF and new joins agree after removing CRLF", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const original = "\ufeffa\r\nb\nc";
  w.folder.write(file, original);
  const a = await w.open("Rae", 1);
  const saved = async (p: typeof a) => p.getByText("saved", { exact: true }).waitFor();
  await a.locator(".cm-content").focus();
  await a.keyboard.press("ControlOrMeta+End");
  await a.keyboard.press("ArrowLeft");
  await a.keyboard.press("Backspace");
  await saved(a);
  assert.equal(w.folder.read(file), "\ufeffa\r\nbc");
  await a.keyboard.press("ControlOrMeta+z");
  await saved(a);
  assert.equal(w.folder.read(file), original);
  await a.keyboard.press("ControlOrMeta+Home");
  await a.keyboard.press("End");
  await a.keyboard.press("Delete");
  await saved(a);
  const b = await w.open("Sam", 2);
  await b.locator(".cm-content").focus();
  await b.keyboard.press("ControlOrMeta+End");
  await b.keyboard.press("Enter");
  await saved(b);
  assert.equal(w.folder.read(file), "\ufeffab\nc\n");
  await a.reload();
  await a.locator(".cm-line").nth(2).waitFor();
});

for (const name of [file, board])
  for (const held of [false, true])
    test(`two ${held ? "held" : "offline"} edits stay downloadable through revocation of ${name}`, {
      skip,
    }, async (t) => {
      const w = await windows();
      t.after(() => w.close());
      const a = await w.open("Rae", 1);
      await a.locator(".cm-content").focus();
      if (name === board) {
        await chooseFile(a, board);
        await a.getByLabel("Variable name").waitFor();
      }
      const disk = w.folder.read(name);
      if (held) fs.chmodSync(w.folder.resolve(name), 0o444);
      else {
        await a.context().setOffline(true);
        await a.getByText("Disconnected").waitFor();
      }
      const verify = await twoEdits(a, name === file ? start : undefined, held);
      w.sessions.clear();
      if (!held) await a.context().setOffline(false);
      await a.getByText(/Access ended/).waitFor({ timeout: 15000 });
      assert.equal(await a.locator(".cm-content").count(), 0);
      assert.equal(
        await a.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
        false,
      );
      await verify();
      assert.equal(w.folder.read(name), disk);
    });

test("an initially identical recovery snapshot stays separate from the live download", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 1);
  await a.locator(".cm-content").focus();
  await a.context().setOffline(true);
  await a.getByText("Disconnected").waitFor();
  await a.keyboard.insertText("first");
  const original = Buffer.from(start.replace("x", "firstx"));
  w.folder.write(file, "replacement");
  let reject!: () => void;
  const held = new Promise<void>((resolve) => {
    reject = resolve;
  });
  await a.route("**/keep", async (route) => {
    await held;
    await route.fulfill({ status: 403, json: {} });
  });
  const keeping = a.waitForRequest("**/keep");
  await a.context().setOffline(false);
  assert.deepEqual(Buffer.from((await keeping).postDataJSON().text), original);
  const snapshot = "Download recovery 1";
  assert.deepEqual(await download(a, snapshot), original);
  assert.deepEqual(await download(a), original);
  await a.locator(".cm-content").focus();
  await a.keyboard.insertText("second");
  const current = Buffer.from(start.replace("x", "firstsecondx"));
  assert.deepEqual(await download(a), current);
  assert.deepEqual(await download(a, snapshot), original);
  reject();
  await a.getByText(/Access ended/).waitFor();
  assert.deepEqual(await download(a), current);
  assert.deepEqual(await download(a, snapshot), original);
  assert.equal(w.folder.read(file), "replacement");
});

test("a missing stream registration can rejoin without losing a draft", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 1);
  await a.locator(".cm-content").focus();
  await a.route(
    "**/save",
    async (route) => {
      const response = await route.fetch({
        postData: { ...route.request().postDataJSON(), window: crypto.randomUUID() },
      });
      assert.equal(response.status(), 409);
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const joined = a.waitForResponse("**/join");
  await a.keyboard.press("ControlOrMeta+s");
  await joined;
  await a.locator(".cm-content").focus();
  await a.keyboard.insertText("back");
  await a.getByText("saved", { exact: true }).waitFor();
  assert.equal(w.folder.read(file), start.replace("x", "backx"));
});

for (const outcome of ["success", "retry", "newer"])
  test(`switch waits for checked leave and reconciles ${outcome}`, { skip, timeout: 30000 }, async (t) => {
    const w = await windows();
    t.after(() => w.close());
    const a = await w.open("Rae", 1),
      b = await w.open("Sam", 2);
    let deliver: (() => void) | undefined;
    await b.routeWebSocket("**/socket?*", (ws) => {
      const server = ws.connectToServer();
      server.onMessage((msg) => {
        if (typeof msg === "string" && msg.includes('"live-held"') && !deliver) deliver = () => ws.send(msg);
        else if (outcome !== "success" || typeof msg !== "string" || !msg.includes('"live-saved"')) ws.send(msg);
      });
    });
    const connected = b.waitForEvent("websocket");
    await b.reload();
    await connected;
    await b.getByText("saved", { exact: true }).waitFor();
    const target = w.folder.resolve(file);
    fs.chmodSync(target, 0o444);
    await a.locator(".cm-content").focus();
    await a.keyboard.insertText("held");
    await a.getByText(/Write failed/).waitFor();
    await b.getByText("saving", { exact: true }).waitFor();
    if (outcome === "success") fs.chmodSync(target, 0o644);
    const leaves: boolean[] = [];
    let release!: () => void;
    const wait = new Promise<void>((r) => {
      release = r;
    });
    let delayed!: (ok: boolean) => void;
    const pending = new Promise<boolean>((r) => {
      delayed = r;
    });
    await b.route("**/leave", async (route) => {
      leaves.push(route.request().postDataJSON().flush);
      const response = await route.fetch();
      if (leaves.length === 1) {
        delayed((await response.json()).saved);
        await wait;
      }
      await route.fulfill({ response });
    });
    await chooseFile(b, "other.jl");
    try {
      assert.equal(await pending, outcome === "success");
      await b.locator(".cm-line").filter({ hasText: "held" }).waitFor();
      assert.ok(deliver);
      deliver();
      await b.getByText(/Write failed/).waitFor();
      if (outcome !== "success") {
        fs.chmodSync(target, 0o644);
        await a.getByText("Retry save", { exact: true }).click();
        await b.getByText("saved", { exact: true }).waitFor();
        if (outcome === "newer") {
          fs.chmodSync(target, 0o444);
          await a.locator(".cm-content").focus();
          await a.keyboard.insertText("next");
          await b.getByText(/Write failed/).waitFor();
        }
      }
    } finally {
      release();
    }
    const disk = start.replace("x", "heldx");
    if (outcome === "newer") {
      await b.getByText("Retry save", { exact: true }).click();
      await b.getByText(/Write failed/).waitFor();
      assert.equal(w.folder.read(file), disk);
      await b.getByText("Download copy").waitFor();
      fs.chmodSync(target, 0o644);
      await b.getByText("Retry save", { exact: true }).click();
      await b.getByText("saved", { exact: true }).waitFor();
      await chooseFile(b, "other.jl");
    }
    await b.locator(".cm-line").filter({ hasText: "a = 3" }).waitFor();
    assert.deepEqual(leaves, [true, false]);
    await chooseFile(b, file);
    await b.locator(".cm-line").filter({ hasText: "held" }).waitFor();
    assert.equal(w.folder.read(file), outcome === "newer" ? disk.replace("held", "heldnext") : disk);
  });
test("a failed write is held, retried and recovered before replacement", (t) => {
  const folder = fixture();
  t.after(() => fs.rmSync(folder.root, { recursive: true, force: true }));
  const scope = { workspace: folder.root, window: "one", actor: "first", document: file };
  const doc = liveDocument(
    folder,
    file,
    (s) => s.actor === scope.actor,
    () => {},
  );
  const body = { ...doc.head(), steps: [ChangeSet.of({ from: 0, insert: "a" }, doc.size()).toJSON()], batch: "one" };
  assert.equal(doc.handle({ ...scope, actor: "peer" }, "steps", body).status, 403);
  fs.chmodSync(folder.resolve(file), 0o444);
  const acceptance = doc.handle(scope, "steps", body);
  assert.equal(acceptance.status, 200);
  assert.deepEqual(acceptance.body, { session: body.session, epoch: body.epoch, version: body.version + 1 });
  assert.equal(doc.handle(scope, "steps", body).status, 200);
  assert.equal(doc.handle(scope, "join", {}).body?.saved, false);
  assert.equal(folder.read(file), start);
  fs.chmodSync(folder.resolve(file), 0o644);
  assert.equal(doc.handle(scope, "save", body).status, 409);
  assert.equal(doc.handle(scope, "leave", { ...body, flush: true }).status, 409);
  assert.equal(folder.read(file), start);
  assert.equal(doc.handle(scope, "save", doc.head()).body?.saved, true);
  assert.equal(folder.read(file), start.replace("x", "ax"));
  fs.chmodSync(folder.resolve(file), 0o444);
  doc.handle(scope, "steps", { ...doc.head(), steps: [ChangeSet.of({ from: 0, insert: "b" }, doc.size()).toJSON()] });
  const held = doc.head();
  const failure = doc.handle(scope, "leave", { ...held, flush: true });
  assert.deepEqual(failure.body, doc.head());
  assert.equal(failure.body?.saved, false);
  fs.chmodSync(folder.resolve(file), 0o644);
  folder.write(file, "replaced");
  assert.equal(doc.handle(scope, "leave", { ...held, flush: true }).status, 409);
  assert.equal(doc.handle(scope, "save", { ...held, version: 0 }).status, 409);
  assert.equal(folder.read(file), "replaced");
  const success = doc.handle(scope, "leave", { ...doc.head(), flush: true });
  assert.deepEqual(success.body, doc.head());
  assert.equal(success.body?.saved, true);
  assert.equal(doc.head().epoch, 2);
  assert.equal(doc.content(), "replaced");
  const drafts = path.join(folder.data, "recovery");
  assert.ok(
    fs
      .readdirSync(drafts, { recursive: true, encoding: "utf8" })
      .some((n) => n.endsWith(".jl") && fs.readFileSync(path.join(drafts, n), "utf8") === start.replace("x", "bax")),
  );
  assert.equal(doc.handle(scope, "steps", body).body?.resync, true);
  fs.unlinkSync(folder.resolve(file));
  assert.equal(doc.handle(scope, "steps", body).status, 409);
  assert.ok(!fs.existsSync(folder.resolve(file)));
});

async function windows(real = false) {
  const browser = await launch();
  const folder = fixture();
  const sessions = new Map<string, Access>();
  const shared = serveShared(folder, (req) => sessions.get(req.headers.cookie ?? ""), real ? new Control() : undefined);
  await listening(shared.server);
  const url = `http://127.0.0.1:${portOf(shared.server)}/`;
  async function open(name: string, color: number, before?: (page: import("playwright-core").Page) => Promise<void>) {
    const value = crypto.randomUUID();
    sessions.set(`session=${value}`, {
      name,
      color,
      execute: real,
      session: crypto.randomUUID(),
      files: [file, "other.jl", "src/third.jl", board],
    });
    const ctx = await browser.newContext({ viewport: { width: color === 1 ? 950 : 1250, height: 540 } });
    await ctx.addCookies([{ name: "session", value, url, httpOnly: true }]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => console.error(e.message));
    await before?.(page);
    await page.goto(url);
    return page;
  }
  return {
    url,
    folder,
    sessions,
    open,
    async close() {
      await browser.close();
      shared.close();
      fs.rmSync(folder.root, { recursive: true, force: true });
    },
  };
}
async function chooseFile(page: import("playwright-core").Page, name: string) {
  const key = page.locator("header .board-key");
  if (name === board || (await key.getAttribute("aria-pressed")) === "true") {
    await key.click();
    if (name === board) return;
    await page.locator(".ed .cm-content").waitFor();
  }
  await page.locator(".filesp").getByText(name, { exact: true }).first().click();
}
test("two signed-in windows type, undo locally, reconnect, edit a Board and reopen", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  assert.equal((await fetch(`${w.url}access`)).status, 401);
  const [a, b] = await Promise.all([w.open("Rae", 1), w.open("Sam", 2)]);
  const editor = ".cm-content";
  const wait = async () => {
    for (const page of [a, b])
      await page
        .locator("header [role=status]")
        .filter({ hasText: /^saved$/ })
        .waitFor();
  };
  const text = async (page: typeof a) => page.locator(".cm-line").allTextContents();
  const until = async (page: typeof a, word: string) =>
    page.waitForFunction((word) => document.querySelector(".cm-content")?.textContent?.includes(word), word);
  await Promise.all([a, b].map((p) => p.locator(editor).waitFor()));
  await Promise.all(
    [a, b].map(async (p, i) => {
      await p.locator(editor).focus();
      await p.keyboard.press(i ? "ControlOrMeta+End" : "ControlOrMeta+Home");
      await p.keyboard.insertText(i ? "beta" : "alpha");
    }),
  );
  await until(a, "beta");
  await until(b, "alpha");
  await wait();
  assert.deepEqual(await text(a), await text(b));
  assert.equal(w.folder.read(file), `${start.replace("x", "alphax")}beta`);
  await a.keyboard.press("ControlOrMeta+z");
  await b.waitForFunction(() => !document.querySelector(".cm-content")?.textContent?.includes("alpha"));
  await wait();
  assert.equal(w.folder.read(file), `${start}beta`);
  await b.context().setOffline(true);
  await b.keyboard.insertText("offline");
  await a.keyboard.insertText("peer");
  await a.waitForTimeout(300);
  await b.context().setOffline(false);
  await until(a, "offline");
  await until(b, "peer");
  await wait();
  assert.deepEqual(await text(a), await text(b));
  assert.equal(w.folder.read(file), `${start.replace("x", "peerx")}betaoffline`);
  for (const p of [a, b]) await chooseFile(p, board);
  await a.getByLabel("Variable name").fill("speed");
  await Promise.all([a.getByText("Add variable").click(), b.getByText("Add figure").click()]);
  await b.getByText("speed").first().waitFor();
  await wait();
  const cards = () => readBoard(parseToml(w.folder.read(board))).cards;
  assert.equal(cards().length, 2);
  assert.equal(await a.getByRole("button", { name: "Undo", exact: true }).count(), 0);
  await a.getByRole("menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
  await a.getByRole("menuitem", { name: /Undo Board change/ }).click();
  await wait();
  assert.deepEqual(
    cards().map((c) => c.kind),
    ["figure"],
  );
  await a.reload();
  await a.locator(".board-layer-board").waitFor();
  assert.equal(new URL(a.url()).searchParams.get("open"), board);
  assert.equal(await a.locator("header .board-key").getAttribute("aria-pressed"), "true");
  await chooseFile(a, file);
  await until(a, "offline");
  assert.deepEqual(await text(a), ["peerx = 1", "y = 2", "z = 3betaoffline"]);
});

test("a replacement during Save survives a delayed failure, retry and reopen", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 1),
    b = await w.open("Sam", 2);
  const target = w.folder.resolve(file);
  await b.locator(".cm-content").waitFor();
  await a.locator(".cm-content").focus();
  fs.chmodSync(target, 0o444);
  await a.keyboard.insertText("pending");
  for (const p of [a, b]) await p.getByText(/Write failed/).waitFor();
  fs.chmodSync(target, 0o644);
  const rename = fs.renameSync;
  const replacement = "fresh = 2\r\n";
  let replace = true;
  t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
    rename(from, to);
    if (replace && to === target) {
      replace = false;
      fs.writeFileSync(target, replacement);
    }
  });
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failed!: (receipt: Record<string, unknown>) => void;
  const waiting = new Promise<Record<string, unknown>>((resolve) => {
    failed = resolve;
  });
  await a.route(
    "**/save",
    async (route) => {
      const response = await route.fetch();
      failed(await response.json());
      await delay;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const sent = a.waitForRequest("**/save");
  const delivered = a.waitForResponse("**/save");
  await a.getByText("Retry save", { exact: true }).click();
  const request = (await sent).postDataJSON(),
    failure = await waiting;
  try {
    assert.equal(replace, false);
    assert.equal(failure.saved, false);
    assert.equal(failure.session, request.session);
    assert.equal(failure.epoch, request.epoch);
    assert.equal(failure.version, 1);
    assert.equal(failure.version, request.version);
    assert.equal(w.folder.read(file), replacement);
    for (const p of [a, b]) await p.locator(".cm-line").filter({ hasText: "fresh" }).waitFor();
    await b.locator(".cm-content").focus();
    await b.keyboard.press("ControlOrMeta+Home");
    fs.chmodSync(target, 0o444);
    await b.keyboard.insertText("next");
    await b.getByText(/Write failed/).waitFor();
    fs.chmodSync(target, 0o644);
    const retried = b.waitForResponse("**/save");
    await b.getByText("Retry save", { exact: true }).click();
    const success = await (await retried).json();
    assert.equal(success.saved, true);
    assert.equal(success.session, request.session);
    assert.equal(success.epoch, request.epoch + 1);
    assert.equal(success.version, request.version);
    await a.getByText("saved", { exact: true }).waitFor();
  } finally {
    release();
  }
  await (await delivered).finished();
  await a.getByText("saved", { exact: true }).waitFor();
  await a.reload();
  await a.locator(".cm-line").filter({ hasText: "nextfresh" }).waitFor();
  assert.equal(w.folder.read(file), `next${replacement}`);
});

test("an older Board operation stops with a downloadable draft and a refresh prompt", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 1);
  const original = w.folder.read(board);
  let legacy = 0;
  await a.routeWebSocket("**/socket?*", (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((value) => {
      if (typeof value === "string" && value.includes('"wireVersion":2')) {
        legacy++;
        server.send(value.replace('"wireVersion":2', '"wireVersion":1'));
      } else server.send(value);
    });
  });
  const socket = a.waitForEvent("websocket");
  await chooseFile(a, board);
  await socket;
  await a.getByLabel("Variable name").fill("speed");
  await a.getByText("Add variable").click();
  await a.getByText(/refresh Julix/).waitFor();
  assert.equal(legacy, 1);
  assert.equal(w.folder.read(board), original);
  const getting = a.waitForEvent("download");
  await a.getByText("Download copy").click();
  const copy = await getting;
  assert.ok(fs.readFileSync(await copy.path(), "utf8").includes("speed"));
  await copy.delete();
});

test("joining a held edit cannot claim Saved and a replacement wins after retry", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 1);
  await a.locator(".cm-content").focus();
  fs.chmodSync(w.folder.resolve(file), 0o444);
  await a.keyboard.insertText("pending");
  await a.getByText(/Write failed/).waitFor();
  const b = await w.open("Sam", 2);
  await b.getByText(/Write failed/).waitFor();
  assert.equal(w.folder.read(file), start);
  fs.chmodSync(w.folder.resolve(file), 0o644);
  await a.getByText("Retry save", { exact: true }).click();
  await b.getByText("saved", { exact: true }).waitFor();
  assert.equal(w.folder.read(file), start.replace("x", "pendingx"));
  w.folder.write(file, "newfile = 2\r\n");
  for (const p of [a, b])
    await p.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("newfile"));
  await a.locator(".cm-content").focus();
  await a.keyboard.press("ControlOrMeta+z");
  await b.locator(".cm-content").focus();
  await b.keyboard.insertText("p");
  await a.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("pnewfile"));
  assert.equal(w.folder.read(file), "pnewfile = 2\r\n");
});

test("real shared Julia queue pins code, checks grants, and survives a lost reply", {
  skip: skip || !process.env.JULIX_LIVE_RUNTIME,
  timeout: 240000,
}, async (t) => {
  execFileSync("scripts/sandbox.sh", ["--check"]);
  const w = await windows(true);
  t.after(() => w.close());
  const [a, b] = await Promise.all([w.open("Rae", 1), w.open("Sam", 2)]);
  const edit = async (p: typeof a, code: string) => {
    await p.locator(".cm-content").focus();
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.insertText(code);
    await p
      .locator("header [role=status]")
      .filter({ hasText: /^saved$/ })
      .waitFor();
  };
  const run = async (p: typeof a) => p.keyboard.press("F5");
  await edit(a, 'write("started.txt","start")\nsleep(4)\nx = 40\nopen("once.txt","a") do io\n print(io, "1")\nend');
  assert.equal(await b.locator(".crun pre").count(), 0);
  let original: Record<string, unknown> = {};
  await a.route(
    "**/run",
    async (route) => {
      original = route.request().postDataJSON();
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await run(a);
  await a.getByText(/Reply unavailable/).waitFor();
  const post = (body: Record<string, unknown>) =>
    a.evaluate(async (data) => (await fetch("run", { method: "POST", body: JSON.stringify(data) })).status, body);
  assert.equal(await post(original), 200);
  assert.equal(await post({ ...original, request: crypto.randomUUID(), session: "other" }), 409);
  await a.reload();
  await a.getByText(/v1 · (queued|running)/).waitFor();
  await edit(b, "x = x + 2");
  await run(b);
  await a.getByText(/v2 · queued/).waitFor();
  await edit(a, "bad = 1");
  await run(a);
  await a.getByText(/v3 · queued/).waitFor();
  await a
    .locator(".crun")
    .filter({ hasText: /v3 · queued/ })
    .getByText("Cancel", { exact: true })
    .click();
  await b.getByText(/v3 · cancelled/).waitFor();
  await edit(a, "denied = 1");
  await run(a);
  await b.getByText(/v4 · queued/).waitFor();
  const rae = [...w.sessions.values()].find((s) => s.name === "Rae");
  assert.ok(rae);
  await b.getByText(/v1 · running/).waitFor({ timeout: 180000 });
  while (!fs.existsSync(w.folder.resolve("started.txt"))) await b.waitForTimeout(50);
  rae.execute = false;
  await b.getByText(/v4 · failed/).waitFor({ timeout: 180000 });
  await b.getByTitle("x = 42", { exact: true }).waitFor();
  assert.equal(w.folder.read("once.txt"), "1");
  assert.equal(await b.locator(".var-row-head").count(), 1);
  await edit(b, 'error("expected failure")');
  await run(b);
  await b.getByText(/v5 · failed/).waitFor();
  await edit(b, "@assert x == 42\ny = 7");
  await run(b);
  await b.getByText(/v6 · done/).waitFor();
  await b.getByTitle("y = 7", { exact: true }).waitFor();
  assert.equal(await b.locator(".var-row-head").count(), 2);
  await edit(
    b,
    `struct Pic end
Base.show(io::IO, ::MIME"image/svg+xml", ::Pic) = print(io, "<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'/>")
Pic()`,
  );
  await run(b);
  await b.getByText(/v7 · done/).waitFor();
  await drop(b, row(b, "y"));
  await workspace(b)
    .getByRole("tab", { name: /Figures/ })
    .click();
  await drop(b, figureCard(b, 1), 2);
  await chooseFile(b, board);
  await b.waitForFunction(() => document.querySelector<HTMLImageElement>(".board-figure img")?.naturalWidth === 40);
  await b.locator(".board-scalar output").filter({ hasText: /^7$/ }).first().waitFor();
});

test("peer anchors follow both views across wrapping, scroll, expiry, switches and sign-out", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const line = `# ${"abcd ".repeat(45)}`;
  const script = `${Array.from({ length: 90 }, (_, i) => (i === 10 ? line : `# line ${i}`)).join("\n")}\n`;
  w.folder.write(file, script);
  let quiet = false;
  let disconnect: () => Promise<void> = async () => {
    throw new Error("Missing socket");
  };
  let sockets = 0;
  const a = await w.open("Rae", 1, async (p) => {
    await p.routeWebSocket("**/socket?*", (ws) => {
      const server = ws.connectToServer();
      sockets++;
      disconnect = async () => {
        await Promise.all([ws.close(), server.close()]);
      };
      ws.onMessage((m) => {
        if (!quiet || typeof m !== "string" || JSON.parse(m).type !== "presence") server.send(m);
      });
    });
  });
  const b = await w.open("Sam", 2);
  await a.setViewportSize({ width: 950, height: 850 });
  await b.setViewportSize({ width: 1710, height: 840 });
  await a.keyboard.press("ControlOrMeta+,");
  await a.getByText("Editor", { exact: true }).last().click();
  await a.getByRole("switch", { name: "Wrap lines" }).click();
  await a.keyboard.press("Escape");
  for (const p of [a, b]) {
    await p.locator(".cm-content").waitFor();
    await p.evaluate(() => document.fonts.ready.then(() => {}));
    await p.locator(".cm-scroller").evaluate(
      (el, n) => {
        el.scrollTop = n;
      },
      p === a ? 100 : 35,
    );
  }
  const coord = async (p: typeof a, index: number) =>
    p
      .locator(".cm-line")
      .filter({ hasText: "abcd" })
      .evaluate((el, offset) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node && offset > (node.textContent?.length ?? 0)) {
          offset -= node.textContent?.length ?? 0;
          node = walker.nextNode();
        }
        if (!node) throw new Error("Missing code");
        const r = document.createRange();
        r.setStart(node, offset);
        r.collapse(true);
        const box = r.getBoundingClientRect();
        return { x: box.x, y: box.y + box.height / 2, bottom: box.bottom };
      }, index);
  async function point(from: typeof a, to: typeof a, name: string) {
    const start = await coord(from, 115);
    await from.mouse.move(start.x + 1, start.y);
    await from.mouse.click(start.x + 1, start.y);
    await from.keyboard.press("Shift+ArrowLeft");
    await from.keyboard.press("Shift+ArrowLeft");
    const pos = await coord(to, 115);
    const caret = await coord(to, 113);
    for (const [mark, expected] of [
      ["pointer", pos],
      ["caret", caret],
    ] as const) {
      const target = to.locator(`.peer-${mark}`);
      await target.waitFor();
      await to.waitForFunction(
        ({ mark, x, y, bottom }) => {
          const r = document.querySelector(`.peer-${mark}`)?.getBoundingClientRect();
          if (mark === "pointer") return !!r && Math.abs(r.left + r.width / 2 - x) < 3 && Math.abs(r.top - bottom) < 2;
          return !!r && Math.abs(r.left - x) < 3 && Math.abs(r.top + r.height / 2 - y) < 4;
        },
        { mark, ...expected },
      );
      assert.equal(await target.getAttribute("data-name"), name);
    }
    await to.locator(".peer-selection").first().waitFor();
    return to.locator(".peer-caret").evaluate((el) => getComputedStyle(el).color);
  }
  const color = await point(a, b, "Rae");
  assert.notEqual(await point(b, a, "Sam"), color);
  assert.equal(w.folder.read(file), script);
  const before = sockets;
  await disconnect();
  await b.locator(".peer-caret").waitFor({ state: "detached" });
  await b.locator(".peer-caret").waitFor();
  assert.ok(sockets > before);
  quiet = true;
  await b.locator(".peer-caret").waitFor({ state: "detached", timeout: 10000 });
  quiet = false;
  await a.keyboard.press("ArrowRight");
  await b.locator(".peer-caret").waitFor();
  await chooseFile(a, "other.jl");
  await a.locator(".cm-line").filter({ hasText: "a = 3" }).waitFor();
  await b.locator(".peer-caret").waitFor({ state: "detached" });
  await a.locator(".cm-content").focus();
  assert.equal(await a.locator(".peer-pointer").count(), 0);
  await chooseFile(a, file);
  await a.locator(".cm-line").filter({ hasText: "abcd" }).waitFor();
  await a.locator(".cm-content").focus();
  await b.locator(".peer-caret").waitFor();
  await a.reload();
  await a.locator(".cm-content").focus();
  await b.locator(".peer-caret").waitFor();
  for (const [k, s] of w.sessions) if (s.name === "Rae") w.sessions.delete(k);
  await a.getByText(/Access ended/).waitFor();
  await b.locator(".peer-caret").waitFor({ state: "detached" });
  assert.equal(w.folder.read(file), script);
});

for (const confirmFirst of [false, true])
  test(`queued Board recoveries survive revocation, first confirmed ${confirmFirst}`, {
    skip,
    timeout: 30000,
  }, async (t) => {
    const w = await windows();
    t.after(() => w.close());
    w.folder.write(
      board,
      writeBoard({
        name: "Plots",
        columns: 6,
        cards: ["X", "Y"].map((name) => ({ kind: "variable", name, id: name, size: "M" })),
      }),
    );
    const [a, b] = await Promise.all([w.open("Rae", 1), w.open("Sam", 2)]);
    await a.getByText("saved", { exact: true }).waitFor();
    await b.getByText("saved", { exact: true }).waitFor();
    // Deliver both peer removes before this window's layout edits can reach the host.
    await a.routeWebSocket("**/socket?*", (ws) => {
      const host = ws.connectToServer();

      ws.onMessage((m) => {
        if (typeof m !== "string" || !m.includes("steps")) host.send(m);
      });
    });
    const held: import("playwright-core").Route[] = [];
    await a.route("**/keep", (route) => {
      held.push(route);
    });
    for (const p of [a, b]) await chooseFile(p, board);
    await a.getByRole("button", { name: "Arrange" }).click();
    for (const name of ["X", "Y"]) {
      await a
        .getByRole("radiogroup", { name: `Size of ${name}` })
        .getByRole("radio", { name: "L", exact: true })
        .click();
      await b.locator(".board-cell").first().focus();
      await b.keyboard.press("Delete");
      await a.getByRole("radiogroup", { name: `Size of ${name}` }).waitFor({ state: "detached" });
    }

    await a.getByText("Download recovery 2").waitFor();
    assert.equal(held.length, 1);
    const check = async (label: string, expected: string[]) => {
      const snapshot = await download(a, label);
      const { boardAdapter, toBoard } = await import("../shared/live.ts");
      assert.deepEqual(
        toBoard(boardAdapter.read(snapshot.toString())).cards.map((c) => `${c.name}:${c.size}`),
        expected,
      );
    };
    await check("Download recovery 1", ["X:L", "Y:M"]);
    await check("Download recovery 2", ["Y:L"]);
    await check("Download copy", []);
    if (confirmFirst) {
      const queued = a.waitForRequest("**/keep");
      await held[0].fulfill({ response: await held[0].fetch() });
      await queued;
      await a.getByText("Download recovery 2").waitFor({ state: "detached" });
      await check("Download recovery 1", ["Y:L"]);
      assert.equal(held.length, 2);
    }
    await held.at(-1)!.fulfill({ status: 403, json: {} });
    await a.getByText(/Access ended/).waitFor();
    if (!confirmFirst) await check("Download recovery 1", ["X:L", "Y:M"]);
    await check(`Download recovery ${confirmFirst ? 1 : 2}`, ["Y:L"]);
    await check("Download copy", []);
    assert.equal(readBoard(parseToml(w.folder.read(board))).cards.length, 0);
  });

test("shared Edit keys stay local and use the same editor and save command", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  const a = await w.open("Rae", 2);
  const b = await w.open("Sam", 1);
  const editor = a.locator(".ed .cm-content");
  await editor.waitFor();
  await b.locator(".ed .cm-content").waitFor();
  const menu = (p: typeof a) => p.getByRole("menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
  const key = (p: typeof a, mode: string) => p.getByRole("menuitemcheckbox", { name: `Editor keys: ${mode}` });
  const choose = async (mode: string) => {
    await menu(a);
    await key(a, mode).click();
    await editor.focus();
  };
  for (const [mode, marker] of [
    ["Vim", "vim"],
    ["Helix", "helix"],
  ]) {
    await choose(mode);
    await a.keyboard.press("i");
    await a.keyboard.type(marker);
    await a.keyboard.press("Escape");
    // The first Escape may close the completion list.
    if (mode === "Helix") await a.keyboard.press("Escape");
    const saved = a.waitForResponse("**/save");
    await a.keyboard.type(":w");
    await a.keyboard.press("Enter");
    assert.ok((await saved).ok());
    await b.locator(".cm-line").filter({ hasText: marker }).waitFor();
    const text = w.folder.read(file);
    assert.ok(text.includes(marker));
    assert.ok(!text.includes(`i${marker}`) && !text.includes(":w"));
  }
  await menu(b);
  assert.equal(await key(b, "Standard").getAttribute("aria-checked"), "true");
  await choose("Standard");
  await a.keyboard.type("i");
  await a.getByText("saved", { exact: true }).waitFor();
  assert.equal(w.folder.read(file).length, start.length + "vimhelixi".length);
});

test("Files, tabs and Board keys use only granted paths and checked saves", { skip }, async (t) => {
  const w = await windows();
  t.after(() => w.close());
  w.folder.create("src/hidden.jl", "secret");
  const a = await w.open("Rae", 1, async (page) => {
    await page.addInitScript(() => {
      localStorage.setItem("julix.tabs", JSON.stringify(["src/hidden.jl"]));
      localStorage.setItem("julix.current", JSON.stringify("src/hidden.jl"));
    });
  });
  const tree = a.locator(".filesp");
  await a.locator(".ed .cm-content").waitFor();
  await tree.getByRole("treeitem", { name: /src/ }).first().click();
  await tree.getByText("third.jl", { exact: true }).click();
  await a.locator(".cm-line").filter({ hasText: "z = 4" }).waitFor();
  assert.equal(await a.getByText(/hidden.jl|toml/).count(), 0);
  const tabs = a.getByRole("tablist", { name: "Open scripts" });
  await tabs.getByText(file, { exact: true }).click();
  await a.locator(".cm-line").filter({ hasText: "x = 1" }).waitFor();
  await a.locator(".cm-content").focus();
  await a.keyboard.insertText("#");
  await a.keyboard.press("ControlOrMeta+s");
  await a.getByText("saved", { exact: true }).waitFor();
  assert.equal(w.folder.read(file), start.replace("x", "#x"));
  await a.keyboard.press("Alt+b");
  await a.getByLabel("Variable name").waitFor();
  await a.keyboard.press("Alt+b");
  await a.locator(".cm-line").filter({ hasText: "#x = 1" }).waitFor();
  assert.equal(await a.evaluate(() => localStorage.getItem("julix.tabs")), JSON.stringify(["src/hidden.jl"]));
});
