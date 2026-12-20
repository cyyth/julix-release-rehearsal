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
import { launch, skip } from "./browser.ts";
import { listening, portOf } from "./server.ts";

const file = "script.jl",
  board = ".julix/boards/plots.toml";
const start = "\ufeffx = 1\r\ny = 2\nz = 3";
function fixture() {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "live-")));
  folder.create(file, start);
  folder.create("other.jl", "a = 3\n");
  folder.create(board, writeBoard({ name: "Plots", columns: 6, cards: [] }));
  return folder;
}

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
      files: [file, "other.jl", board],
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
  await page.getByLabel("Shared file", { exact: true }).click();
  await page.locator(".menu-item").getByText(name, { exact: true }).first().click();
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
  await a.getByText("Undo", { exact: true }).click();
  await wait();
  assert.deepEqual(
    cards().map((c) => c.kind),
    ["figure"],
  );
  await a.reload();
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
  await a.getByText("Save", { exact: true }).click();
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
    await b.getByText("Save", { exact: true }).click();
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
  assert.equal(w.folder.read(file), "next" + replacement);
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
  await a.getByText("Save", { exact: true }).click();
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
  const run = async (p: typeof a) => p.getByText("Run file", { exact: true }).click();
  await edit(a, 'write("started.txt","start")\nsleep(4)\nx = 40\nopen("once.txt","a") do io\n print(io, "1")\nend');
  assert.equal(await b.locator("aside pre").count(), 0);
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
  await a.getByText("Cancel").first().click();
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
  await b.getByText("x = 42", { exact: true }).waitFor();
  assert.equal(w.folder.read("once.txt"), "1");
  assert.equal(await b.locator("aside code").count(), 1);
  await edit(b, 'error("expected failure")');
  await run(b);
  await b.getByText(/v5 · failed/).waitFor();
  await edit(b, "clear()\ny = 7");
  await run(b);
  await b.getByText(/v6 · done/).waitFor();
  assert.deepEqual(await b.locator("aside code").allTextContents(), ["y = 7"]);
  await edit(
    b,
    `struct Pic end
Base.show(io::IO, ::MIME"image/svg+xml", ::Pic) = print(io, "<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'/>")
Pic()`,
  );
  await run(b);
  await b.getByText(/v7 · done/).waitFor();
  await chooseFile(b, board);
  await b.getByText("Add figure").click();
  await b.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="script.jl"]')?.naturalWidth === 40);
  await b.getByLabel("Variable name").fill("y");
  await b.getByText("Add variable").click();
  await b
    .locator("span")
    .filter({ hasText: /^y = 7$/ })
    .first()
    .waitFor();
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
  await a.getByText("Wrap lines").click();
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
        return { x: box.x, y: box.y + box.height / 2 };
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
        ({ mark, x, y }) => {
          const r = document.querySelector(`.peer-${mark}`)?.getBoundingClientRect();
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
  await b.locator(".peer-caret").waitFor({ state: "detached" });
  await a.locator(".cm-content").focus();
  assert.equal(await a.locator(".peer-pointer").count(), 0);
  await chooseFile(a, file);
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
