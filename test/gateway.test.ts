// Opt in with JULIX_SHARE_GATEWAY pointing to the built gateway in a sandbox with the three packed apps.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { SocketMessage } from "@paperboatlab/collab/websocket";
import type { Page, WebSocket } from "playwright-core";
import { writeBoard, parseToml } from "../server/boardToml.ts";
import { readBoard } from "../shared/boards.ts";
import { mountShared } from "../server/gateway.ts";
import { launch, skip } from "./browser.ts";
import { cardOn, onDisk, drop, row, figureCard, workspace } from "./boardPage.ts";
import { twoEdits } from "./draftCopy.ts";
import { heldReply } from "./heldReply.ts";
import { replacements, savedBytes } from "./scriptSaveFixture.ts";

const gateway = process.env.JULIX_SHARE_GATEWAY;
const board = ".paperboat/julix/boards/plots.toml";
const script = "first.jl";
const start = "\ufeffkeep = 7\r\nspeed = 4";
const options = { skip: skip || !gateway, timeout: 240000 };

test("the private mount checks file boundaries and never exposes a desktop route", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "private-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, script), start);
  fs.mkdirSync(path.join(root, "nested", ".paperboat"), { recursive: true });
  fs.writeFileSync(path.join(root, "nested", ".paperboat", "hub.toml"), "schema = 3");
  fs.writeFileSync(path.join(root, "nested", script), start);
  const grant = { files: [script], execute: false };
  const person = { actor: "current", name: "Rae", color: 1, session: crypto.randomUUID() };
  await assert.rejects(
    mountShared(root, { ...grant, files: [`nested/${script}`] }, () => person),
    /Nested hub/,
  );
  // a Board granted by its old place: the share names it and where a Board is granted now, and does not start
  await assert.rejects(
    mountShared(root, { ...grant, files: [script, ".julix/boards/plots.toml"] }, () => person),
    /\.julix\/boards\/plots\.toml .*\.paperboat\/julix\/boards\/<name>\.toml/,
  );
  const mount = await mountShared(root, grant, (req) => (req.headers["x-test"] === "ok" ? person : undefined));
  t.after(() => mount.close());
  const base = `http://127.0.0.1:${mount.port}`;
  const headers = { "x-test": "ok" };
  assert.equal((await fetch(`${base}/access`)).status, 401);
  assert.deepEqual(await (await fetch(`${base}/access`, { headers })).json(), {
    files: grant.files,
    name: person.name,
    actor: person.actor,
  });
  assert.equal((await fetch(`${base}/api/file`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/index.html`, { headers })).status, 404);
  assert.equal((await fetch(`${base}/events?window=${crypto.randomUUID()}&actor=old`, { headers })).status, 403);
  assert.equal((await fetch(`${base}/run`, { method: "POST", headers })).status, 403);
});

async function fixture(t: TestContext, execute: boolean) {
  execFileSync("scripts/sandbox.sh", ["--check"]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-"));
  const hub = crypto.randomUUID();
  const here = (file: string) => path.join(root, file);
  const codes = await import(
    pathToFileURL(path.join(process.env.PAPERBOAT_HOME!, "apps/malachite/server/shareCode.ts")).href
  );
  fs.mkdirSync(here(".paperboat"));
  fs.writeFileSync(here(".paperboat/hub.toml"), `schema = 3\nname = "Test"\nid = "${hub}"\n`);
  fs.appendFileSync(
    path.join(process.env.PAPERBOAT_HOME!, "hubs.toml"),
    `\n[[hub]]\nid = "${hub}"\npath = ${JSON.stringify(root)}\nplace = "local"\n`,
  );
  fs.mkdirSync(path.dirname(here(board)), { recursive: true });
  fs.writeFileSync(here(script), start);
  fs.writeFileSync(here("second.jl"), "# second granted script");
  fs.writeFileSync(here("other.jl"), "hidden = 1");
  fs.writeFileSync(here(board), writeBoard({ name: "Plots", columns: 6, cards: [] }));
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as net.AddressInfo).port;
  probe.close();
  await once(probe, "close");
  const origin = `http://127.0.0.1:${port}`;
  const base = `${origin}/h/${hub}`;
  const url = `${base}/julix/`;
  const grant = { root, hub, files: [script, "second.jl", board], execute: execute ? "full-workspace" : undefined };
  const browser = await launch();
  const child = spawn(process.execPath, [gateway!, root], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, PAPERBOAT_SHARE_PORT: String(port), PAPERBOAT_SHARE_JULIX: JSON.stringify(grant) },
  });
  const exited = once(child, "exit");
  t.after(async () => {
    await browser.close();
    if (child.exitCode === null) child.kill();
    await exited;
    fs.rmSync(codes.codeFile(root), { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 180) throw Error("Gateway failed to start");
    if ((await fetch(`${url}access`).catch(() => null))?.status === 401) break;
    await delay(100);
  }
  async function signIn(name: string, open: string | null = script) {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(12000);
    const sockets: WebSocket[] = [];
    const desktop: string[] = [];
    const well = `${base}/malachite/api/tree`;
    const requests: string[] = [];
    page.on("request", (r) => {
      const path = new URL(r.url()).pathname;
      if (!page.url().startsWith(url) && !r.url().startsWith(url)) return;
      if (path.includes("/api/") || path === "/events") {
        if (path !== new URL(well).pathname || r.method() !== "GET") desktop.push(path);
      }
      if (r.method() === "POST") requests.push(path);
    });
    t.after(() => assert.deepEqual(desktop, []));
    page.on("websocket", (s) => sockets.push(s));
    const target = open === null ? url : `${url}?open=${encodeURIComponent(open)}`;
    await page.goto(target);
    await page.locator("input[name=name]").fill(name);
    await page.locator("input[name=code]").fill(codes.readCode(root));
    await page.locator("input[name=code]").press("Enter");
    if (open !== null && open !== script)
      await page
        .getByText("The requested file is unavailable or not shared. Choose an available file from Files.")
        .waitFor();
    else await page.locator(".cm-content").waitFor();
    assert.equal(page.url(), target);
    return { page, sockets, requests };
  }
  return { here, base, url, origin, signIn, rotate: () => codes.newCode(root) };
}
const saved = (p: Page) =>
  p
    .locator("header [role=status]")
    .filter({ hasText: /^saved$/ })
    .waitFor();
async function choose(p: Page, name: string) {
  const key = p.locator("header .board-key");
  const on = (await key.getAttribute("aria-pressed")) === "true";
  if (name === board) {
    if (!on) {
      await key.click();
      await p.locator(".board-layer-board").waitFor();
    }
    return;
  }
  if (on) {
    await key.click();
    await p.locator(".ed .cm-content").waitFor();
  }
  await p.locator(".filesp").getByText(name, { exact: true }).first().click();
}
const post = (page: Page, route: string, body: object) =>
  page.evaluate(
    async ({ route, body }) => (await fetch(route, { method: "POST", body: JSON.stringify(body) })).status,
    { route, body },
  );
const windowOf = (sockets: WebSocket[]) => new URL(sockets.at(-1)!.url()).searchParams.get("window");
test("an unavailable explicit open stays empty until a granted file is deliberately selected", options, async (t) => {
  const w = await fixture(t, false);
  const { page, requests } = await w.signIn("Rae", "other.jl");
  const unavailable = "The requested file is unavailable or not shared. Choose an available file from Files.";
  await page.getByText(unavailable).waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  assert.equal(await page.getByText("hidden = 1", { exact: true }).count(), 0);
  assert.ok(await page.locator(".filesp").getByText(script, { exact: true }).count());
  for (const key of ["F5", "ControlOrMeta+Enter", "ControlOrMeta+Shift+Enter"]) await page.keyboard.press(key);
  await page.keyboard.press("Control+.");
  const run = page.locator(".notch[data-open] .run-notch").getByRole("button", { name: /^Run\b(?! cell)/ });
  await run.waitFor();
  assert.ok(await run.isDisabled());
  await page.keyboard.press("Escape");
  assert.ok(!requests.some((r) => /\/(run|segment|variable|cancel)$/.test(r)));

  await page.goto(`${w.url}?open=missing.jl`);
  await page.getByText(unavailable).waitFor();
  assert.equal(await page.locator(".cm-content").count(), 0);
  await page.locator(".filesp").getByText(script, { exact: true }).first().click();
  await page.locator(".cm-content").waitFor();
  assert.equal(page.url(), `${w.url}?open=${script}`);
  assert.deepEqual(await page.locator(".cm-line").allTextContents(), start.replace(/^\uFEFF/, "").split("\r\n"));
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start);

  await page.reload();
  await page.locator(".cm-content").waitFor();
  assert.equal(page.url(), `${w.url}?open=${script}`);
  const returned = await page.context().newPage();
  await returned.goto(w.url);
  await returned.locator(".cm-content").waitFor();
  assert.deepEqual(await returned.locator(".cm-line").allTextContents(), start.replace(/^\uFEFF/, "").split("\r\n"));
  assert.equal(returned.url(), w.url);
  assert.ok(!requests.some((r) => /\/(run|segment|variable|cancel)$/.test(r)));
  await returned.close();
});

test("the gateway grants editing separately, with one sign-in for all three apps", options, async (t) => {
  const w = await fixture(t, false);
  const { page, sockets, requests } = await w.signIn("Rae");
  const runtimes = page.locator("header.bar .runtimes-key");
  assert.equal(await runtimes.count(), 1);
  await runtimes.getByRole("button", { name: "Runtimes" }).click();
  await page
    .getByRole("dialog", { name: "Runtimes" })
    .getByText("Edit only. Running Julia needs host permission.")
    .waitFor();
  await page.keyboard.press("Escape");
  for (const mount of ["malachite", "simplicial"])
    assert.equal((await page.request.get(`${w.base}/${mount}/`)).status(), 200);
  assert.equal((await page.request.get(`${w.url}api/file?path=other.jl`)).status(), 404);
  assert.equal((await page.request.get(`${w.url}index.html`)).status(), 404);
  assert.equal(
    (await page.request.post(`${w.url}run`, { headers: { origin: "https://other.invalid" } })).status(),
    403,
  );
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("#");
  await saved(page);
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start.replace("keep", "#keep"));
  assert.ok(await page.locator(".ed").getByText("Run cell", { exact: true }).isDisabled());
  assert.ok(await page.getByLabel("Julia expression").isDisabled());
  assert.equal(
    await page
      .locator(".filesp")
      .getByText(/toml|other.jl/)
      .count(),
    0,
  );
  for (const key of ["F5", "ControlOrMeta+Shift+Enter", "ControlOrMeta+Enter", "ControlOrMeta+F5"])
    await page.keyboard.press(key);
  assert.equal(await page.locator(".crun").count(), 0);
  await page.keyboard.press("Control+.");
  const controls = page.locator(".notch[data-open] .run-notch");
  const run = controls.getByRole("button", { name: /^Run\b(?! cell)/ });
  await run.waitFor();
  assert.ok(await run.isDisabled());
  assert.ok(await controls.getByRole("button", { name: "Cancel my run" }).isDisabled());
  await page.keyboard.press("Escape");
  for (const theme of ["Dark", "Light"]) {
    await page.getByRole("menubar").getByText("View", { exact: true }).click();
    await page.locator(".menu-item").getByText(theme, { exact: true }).click();
    await page.waitForFunction((t) => document.documentElement.dataset.theme === t, theme.toLowerCase());
  }
  await page.getByRole("menubar").getByText("Kernel", { exact: true }).click();
  assert.ok(await page.getByRole("menuitem", { name: /^Run first.jl/ }).isDisabled());
  await page.keyboard.press("Escape");
  const window = windowOf(sockets);
  assert.ok(!requests.some((r) => /\/(run|segment|variable|cancel|start)$/.test(r)));
  assert.equal(await post(page, "start", { window }), 403);
  assert.equal(await post(page, "join", { window, path: "other.jl" }), 403);
  assert.equal(await post(page, "run", { window, path: script, execute: true }), 403);
  assert.equal(await post(page, "segment", { window, path: script, kind: "cell", line: 1 }), 403);
  assert.equal(await post(page, "variable", { window, path: script, name: "x", value: 7 }), 403);
  for (const route of ["values", "edit"]) assert.equal(await post(page, route, { window, name: "keep" }), 403);
  assert.equal((await page.request.get(`${w.url}events?window=${window}&actor=wrong`)).status(), 403);
});

test("a full grant creates only safe numeric scalars in the shared Console", options, async (t) => {
  const w = await fixture(t, true);
  const { page, requests } = await w.signIn("Rae");
  await saved(page);
  const line = page.getByLabel("Julia expression");
  await line.fill("qaScalar = 17");
  await line.press("Enter");
  await row(page, "qaScalar").waitFor({ timeout: 60000 });
  assert.equal(await page.getByLabel("New variable name").count(), 0);

  for (const input of ["ans = 42", 'include("wrong.jl")']) {
    await line.fill(input);
    await line.press("Enter");
    await page
      .getByRole("alert")
      .getByText(/name = number/)
      .waitFor();
  }
  assert.equal(requests.filter((r) => /\/variable$/.test(r)).length, 1);
  assert.ok(!requests.some((r) => /\/(run|segment)$/.test(r)));
});

for (const success of [false, true])
  test(`gateway rejoin with delayed Save ${success ? "success" : "failure"}`, options, async (t) => {
    const w = await fixture(t, false);
    const profiles = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
    const cookies = await Promise.all(
      profiles.map(async ({ page }) => {
        const auth = await page.context().cookies(w.url);
        await page.close();
        return auth.map((c) => `${c.name}=${c.value}`).join("; ");
      }),
    );
    await heldReply(w.url, cookies, w.here("."), script, success);
    const reopened = await profiles[0].page.context().newPage();
    await reopened.goto(w.url);
    await reopened
      .locator(".cm-line")
      .filter({ hasText: success ? "nextkeep == 7" : "keep == 7" })
      .waitFor();
    await saved(reopened);
  });

function editScript(file: string) {
  const edit = async (p: Page, code: string) => {
    await p.locator(".cm-content").focus();
    await p.keyboard.press("ControlOrMeta+a");
    await p.keyboard.insertText(code);
    await p.waitForFunction(
      (text) => Array.from(document.querySelectorAll(".cm-line"), (el) => el.textContent).join("\n") === text,
      code,
    );
    await saved(p);
    assert.equal(
      fs
        .readFileSync(file, "utf8")
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n"),
      code,
    );
  };

  return edit;
}

test("two people queue different saved revisions and see the same outputs after rejoining", options, async (t) => {
  const w = await fixture(t, true);
  const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  const edit = editScript(w.here(script));
  const order = w.here("order.txt");
  await edit(
    a,
    `open("order.txt","a") do io
 print(io,"A")
end
for i in 1:600
 isfile("release") && break
 sleep(0.1)
end
println("first complete")`,
  );
  await a.keyboard.press("F5");
  for (let i = 0; !fs.existsSync(order); i++) {
    assert.ok(i < 1200, await a.locator(".clines").innerText());
    await delay(100);
  }
  await b.locator(".cm-line").filter({ hasText: "first complete" }).waitFor();
  await edit(
    b,
    `@assert read("order.txt",String) == "A"
open("order.txt","a") do io
 print(io,"B")
end
println("second complete")`,
  );
  await b.route(
    "**/run",
    async (r) => {
      assert.equal((await r.fetch()).status(), 200);
      await r.abort();
    },
    { times: 1 },
  );
  await b.keyboard.press("F5");
  await b.getByText("Retry request", { exact: true }).click();
  await a.reload();
  await a.locator(".cm-content").waitFor();
  for (const p of [a, b]) {
    await p
      .locator(".crun")
      .nth(1)
      .getByText(/v2 · queued/)
      .waitFor();
    assert.deepEqual(await p.locator(".crun > .d:first-child > span:first-child").allTextContents(), [
      "first.jl · v1 · running",
      "first.jl · v2 · queued",
    ]);
  }
  await edit(a, 'error("must never run")');
  fs.writeFileSync(w.here("release"), "");
  for (const p of [a, b]) {
    await p
      .locator(".crun")
      .nth(1)
      .getByText(/v2 · done/)
      .waitFor();
    assert.deepEqual(
      (await p.locator(".crun pre").allTextContents()).map((x) => x.trim()),
      ["first complete", "second complete"],
    );
    assert.equal(await p.locator(".crun").count(), 2);
  }
  assert.equal(fs.readFileSync(order, "utf8"), "AB");
});

test("two gateway profiles edit, run once, cancel and lose access on sign-out and rotation", options, async (t) => {
  const w = await fixture(t, true);
  const [{ page: a, sockets: sa }, { page: b, sockets: sb, requests: bRequests }] = await Promise.all([
    w.signIn("Rae"),
    w.signIn("Sam"),
  ]);
  await Promise.all([saved(a), saved(b)]);
  assert.equal(await a.getByLabel("Julia expression").count(), 1);
  assert.equal(await a.getByLabel("New variable name").count(), 0);
  await a.getByLabel("Julia expression").fill("ans = 42");
  await a.getByLabel("Julia expression").press("Enter");
  await a
    .getByRole("alert")
    .getByText(/numeric scalar/)
    .waitFor();
  assert.equal(await a.locator(".crun").count(), 0);
  let aborted = 0;
  await b.route(
    "**/run",
    async (route) => {
      aborted++;
      await route.abort();
    },
    { times: 1 },
  );
  await b.keyboard.press("F5");
  await b.getByText(/Reply unavailable/).waitFor();
  await choose(b, "second.jl");
  await b.locator(".cm-line").filter({ hasText: "second granted script" }).waitFor();
  assert.equal(await b.getByText("Retry request", { exact: true }).count(), 0);
  assert.equal(aborted, 1);
  assert.equal(bRequests.filter((r) => /\/run$/.test(r)).length, 1);
  await choose(b, script);
  await saved(b);
  const localWindow = windowOf(sa);
  const position = await a.evaluate(
    async (body) => (await fetch("join", { method: "POST", body: JSON.stringify(body) })).json(),
    { window: localWindow, path: script },
  );
  assert.equal(
    await post(a, "variable", {
      ...position,
      window: localWindow,
      path: script,
      request: crypto.randomUUID(),
      name: "ans",
      value: 42,
    }),
    400,
  );
  assert.equal(await a.locator(".crun pre").count(), 0);
  const edit = editScript(w.here(script));
  const run = (p: Page) => p.keyboard.press("F5");
  for (const [from, to, name] of [
    [a, b, "Rae"],
    [b, a, "Sam"],
  ] as const) {
    await from.locator(".cm-line").first().click();
    await from.keyboard.press("Shift+ArrowLeft");
    await to.locator(".peer-selection").first().waitFor();
    assert.equal(await to.locator(".peer-caret").getAttribute("data-name"), name);
    assert.equal(await to.locator(".peer-pointer").getAttribute("data-name"), name);
  }
  assert.equal(await post(a, "join", { window: windowOf(sb), path: script }), 403);
  await a.keyboard.press("ControlOrMeta+End");
  await a.keyboard.insertText("2");
  await b.locator(".cm-line").filter({ hasText: "speed = 42" }).waitFor();
  await saved(a);
  await b.reload();
  await b.locator(".cm-line").filter({ hasText: "speed = 42" }).waitFor();
  assert.equal(fs.readFileSync(w.here(script), "utf8"), `${start}2`);
  assert.equal(await b.locator(".var-row-head").count(), 0);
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
  await edit(
    a,
    `keep = 7
@assert !isdefined(@__MODULE__, :speed)
counter = [7]
alias = counter
plus(n) = counter[1] + n
open("once.txt","a") do io
 print(io, "1")
end
struct Pic end
Base.show(io::IO, ::MIME"image/svg+xml", ::Pic) = print(io, "<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'/>")
Pic()`,
  );
  await a.keyboard.press("F5");
  await a.getByText(/Reply unavailable/).waitFor();
  const retry = a.waitForResponse("**/run");
  await a.getByText("Retry request", { exact: true }).click();
  assert.equal((await retry).status(), 200);
  assert.equal(await post(a, "variable", { ...original, name: "x", value: 1 }), 409);
  assert.equal(await post(a, "variable", { ...original, request: crypto.randomUUID(), name: "a+b", value: 1 }), 400);
  await a.reload();
  await a.getByText("keep = 7", { exact: true }).filter({ visible: true }).first().waitFor();
  await b.getByTitle("keep = 7").waitFor({ timeout: 180000 });
  assert.equal(fs.readFileSync(w.here("once.txt"), "utf8"), "1");
  await b.getByLabel("Julia expression").fill("speed = 42");
  await b.route(
    "**/variable",
    async (route) => {
      await route.fetch();
      await route.fulfill({ status: 502 });
    },
    { times: 1 },
  );
  await b.getByLabel("Julia expression").press("Enter");
  await b.getByText("Retry request", { exact: true }).click();
  await a.getByTitle("speed = 42").waitFor();
  assert.equal(await a.getByText(/Create speed · v/).count(), 1);
  await b.getByLabel("Julia expression").fill("speed = 99");
  await b.getByLabel("Julia expression").press("Enter");
  await a.getByText(/Create speed · v\d+ · failed/).waitFor();
  await a
    .locator(".crun .er")
    .filter({ hasText: /Variable already defined/ })
    .first()
    .waitFor();
  assert.equal(fs.readFileSync(w.here("once.txt"), "utf8"), "1");
  await choose(b, board);
  await drop(a, row(a, "speed"));
  await b.locator(".board-scalar output").filter({ hasText: /^42$/ }).first().waitFor();
  await b.locator(".board-cell").hover();
  await b.getByRole("button", { name: /^Remove .*Delete/ }).click();
  await b.getByText("Nothing on this Board yet.").waitFor();
  await workspace(a)
    .getByRole("tab", { name: /Figures/ })
    .click();
  await drop(a, figureCard(a, 1));
  await choose(a, board);
  for (const p of [a, b])
    await p.waitForFunction(() => document.querySelector<HTMLImageElement>(".board-figure img")?.naturalWidth === 40);
  await saved(a);
  assert.deepEqual(
    readBoard(parseToml(fs.readFileSync(w.here(board), "utf8"))).cards.map((c) => c.kind),
    ["figure"],
  );
  assert.equal(await post(a, "delete-variable", { window: windowOf(sa), name: "speed" }), 404);
  for (const p of [a, b]) await choose(p, script);
  await workspace(a)
    .getByRole("tab", { name: /Variables/ })
    .click();
  await a.getByTitle("speed = 42", { exact: true }).waitFor();
  await b.getByTitle("keep = 7", { exact: true }).waitFor();
  await edit(
    b,
    `@assert isdefined(@__MODULE__, :speed) && speed == 42
@assert alias === counter && plus(8) == 15
push!(counter, 9)
@assert alias == [7, 9]
println("bindings intact")`,
  );
  await run(b);
  await a.locator(".crun pre").getByText("bindings intact").first().waitFor();
  await edit(
    a,
    `t = time()
write("interrupting.txt","started")
while time() - t < 45
  global sample = rand()
end
write("unexpected.txt","ran")`,
  );
  await run(a);
  for (let i = 0; !fs.existsSync(w.here("interrupting.txt")); i++) {
    assert.ok(i < 200);
    await delay(50);
  }
  for (const p of [b, a]) {
    await p.getByRole("menubar").getByRole("menuitem", { name: "Kernel", exact: true }).click();
    const stop = p.getByRole("menuitem", { name: "Cancel my run" });
    if (p === b) {
      assert.ok(await stop.isDisabled());
      await p.keyboard.press("Escape");
    } else await stop.click();
  }
  await b.getByText(/· cancelled/).waitFor();
  await edit(b, '@assert alias === counter && speed == 42 && plus(8) == 15\nprintln("state retained")');
  await run(b);
  await a.locator(".crun pre").getByText("state retained").first().waitFor();
  assert.ok(!fs.existsSync(w.here("unexpected.txt")));
  const value = await b.evaluate(
    async (window) =>
      (await fetch("values", { method: "POST", body: JSON.stringify({ window, name: "speed" }) })).json(),
    windowOf(sb),
  );
  assert.equal(value.value.value, 42);
  await edit(a, 'write("running.txt","1")\nsleep(6)\nwrite("finished.txt","1")');
  await run(a);
  for (let i = 0; !fs.existsSync(w.here("running.txt")); i++) {
    assert.ok(i < 200);
    await delay(50);
  }
  await edit(b, 'write("cancelled.txt","1")');
  await run(b);
  await b.getByText("Cancel", { exact: true }).click();
  await a
    .getByText(/· cancelled/)
    .nth(1)
    .waitFor();
  await edit(b, 'write("revoked.txt","1")');
  await run(b);
  await a.getByText(/· queued/).waitFor();
  const queued = b.waitForRequest("**/edit");
  const pendingEdit = post(b, "edit", {
    window: windowOf(sb),
    name: "speed",
    value: 91,
    stamp: value.stamp,
    request: crypto.randomUUID(),
  });
  await queued;
  const otherTab = await b.context().newPage();
  await otherTab.goto(w.url);
  const closed = sb.at(-1)!.waitForEvent("close", { timeout: 12000 });
  await otherTab.getByText("Sign out", { exact: true }).click();
  await otherTab.locator("input[name=name]").waitFor();
  await closed;
  await b.getByText(/Access ended/).waitFor();
  assert.equal((await b.request.get(`${w.url}access`)).status(), 401);
  assert.ok(sb.at(-1)?.isClosed());
  await a.getByText(/first.jl · v\d+ · failed/).waitFor();
  assert.ok(fs.existsSync(w.here("finished.txt")));
  assert.ok([401, 403].includes(await pendingEdit));
  await a.getByTitle("speed = 42", { exact: true }).waitFor();
  assert.ok(!fs.existsSync(w.here("revoked.txt")));
  assert.ok(!fs.existsSync(w.here("cancelled.txt")));
  assert.equal(fs.readFileSync(w.here("once.txt"), "utf8"), "1");
  await edit(a, 'write("rotating.txt","1")\nsleep(4)\nwrite("completed.txt","1")');
  await run(a);
  for (let i = 0; !fs.existsSync(w.here("rotating.txt")); i++) {
    assert.ok(i < 200);
    await delay(50);
  }
  await edit(a, 'write("after-rotation.txt","1")');
  await run(a);
  await a.getByText(/· queued/).waitFor();
  w.rotate();
  await a.getByText(/Access ended/).waitFor();
  assert.ok(sa.at(-1)?.isClosed());
  assert.equal((await a.request.get(`${w.url}access`)).status(), 401);
  assert.equal(await post(a, "run", original), 401);
  assert.ok(!fs.existsSync(w.here("Project.toml")));
  assert.ok(!fs.existsSync(w.here("Manifest.toml")));
  const { page } = await w.signIn("Pat");
  await page.locator(".cm-line").filter({ hasText: "after-rotation.txt" }).waitFor();
  await page
    .getByText(/first.jl · v\d+ · failed/)
    .nth(1)
    .waitFor();
  assert.ok(fs.existsSync(w.here("completed.txt")));
  assert.ok(!fs.existsSync(w.here("after-rotation.txt")));
  assert.ok(!fs.existsSync(w.here("revoked.txt")));
});

for (const held of [false, true])
  test(
    `two ${held ? "held" : "offline"} edits in a script and Board stay downloadable through code rotation`,
    options,
    async (t) => {
      const w = await fixture(t, false);
      const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
      await a.locator(".cm-content").focus();
      await choose(b, board);
      await b.getByLabel("Variable name").waitFor();
      const boardDisk = fs.readFileSync(w.here(board), "utf8");
      if (held) {
        for (const name of [script, board]) fs.chmodSync(w.here(name), 0o444);
      } else {
        for (const p of [a, b]) {
          await p.context().setOffline(true);
          await p.getByText("Disconnected").waitFor();
        }
      }
      const scriptCopy = await twoEdits(a, start, held);
      const boardCopy = await twoEdits(b, undefined, held);
      w.rotate();
      for (const p of [a, b]) {
        if (!held) await p.context().setOffline(false);
        await p.getByText(/Access ended/).waitFor();
        assert.equal(await p.locator(".cm-content,.board-cell").count(), 0);
      }
      await scriptCopy();
      await boardCopy();
      const fresh = await w.signIn("Pat");
      if (held) await fresh.page.getByText(/Write failed/).waitFor();
      else await saved(fresh.page);
      assert.equal(fs.readFileSync(w.here(script), "utf8"), start);
      assert.equal(fs.readFileSync(w.here(board), "utf8"), boardDisk);
    },
  );

test("signing out with an unwritten revision keeps a local download", options, async (t) => {
  const w = await fixture(t, false);
  const { page } = await w.signIn("Rae");
  fs.chmodSync(w.here(script), 0o444);
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("unwritten");
  await page.getByText(/Write failed/).waitFor();
  await page.getByText("Sign out", { exact: true }).click();
  await page.getByText(/Access ended/).waitFor();
  assert.equal((await page.request.get(`${w.url}access`)).status(), 401);
  const getting = page.waitForEvent("download");
  await page.getByText("Download copy").click();
  const copy = await getting;
  assert.equal(fs.readFileSync(await copy.path(), "utf8"), start.replace("keep", "unwrittenkeep"));
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start);
  await copy.delete();
});

test("installed text pointers follow the local line and keep their names in both directions", options, async (t) => {
  const w = await fixture(t, false);
  const long = `# ${"abcd ".repeat(42)}`;
  const text = Array.from({ length: 80 }, (_, n) => (n === 12 ? long : `# row ${n}`)).join("\n");
  fs.writeFileSync(w.here(script), text);
  const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  await a.setViewportSize({ width: 920, height: 810 });
  await b.setViewportSize({ width: 1690, height: 840 });
  await a.keyboard.press("ControlOrMeta+,");
  await a.getByText("Editor", { exact: true }).last().click();
  await a.getByRole("switch", { name: "Wrap lines" }).click();
  await a.keyboard.press("Escape");
  await b.emulateMedia({ reducedMotion: "reduce" });
  for (const p of [a, b]) {
    await p.evaluate(() => document.fonts.ready.then(() => {}));
    await p.locator(".cm-scroller").evaluate(
      (el, n) => {
        el.scrollTop = n;
      },
      p === a ? 130 : 60,
    );
  }
  async function point(from: Page, to: Page, name: string, offset: number) {
    const edge = (p: Page) =>
      p
        .locator(".cm-line")
        .filter({ hasText: "abcd" })
        .evaluate((el, n) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let node = walker.nextNode();
          while (node && n > (node.textContent?.length ?? 0)) {
            n -= node.textContent?.length ?? 0;
            node = walker.nextNode();
          }
          if (!node) throw new Error("Missing code");
          const r = document.createRange();
          r.setStart(node, n);
          r.collapse(true);
          const box = r.getBoundingClientRect();
          return { x: box.x, y: box.y + box.height / 2, bottom: box.bottom };
        }, offset);
    const start = await edge(from);
    await from.mouse.move(start.x + 1, start.y);
    const expected = await edge(to);
    await to.waitForFunction(
      ({ name, x, bottom }) => {
        const dot = document.querySelector<HTMLElement>(".pb-text-pointer");
        const label = document.querySelector<HTMLElement>(".pb-pointer-name");
        const box = dot?.getBoundingClientRect();
        return (
          !!box &&
          Math.abs(box.x + box.width / 2 - x) < 3 &&
          Math.abs(box.top - bottom) < 2 &&
          dot?.dataset.name === name &&
          label?.textContent === name &&
          label.offsetWidth > 0 &&
          getComputedStyle(label).opacity !== "0"
        );
      },
      { ...expected, name },
    );
    const label = to.locator(".pb-pointer-name");
    assert.equal(await label.evaluate((el) => getComputedStyle(el).pointerEvents), "none");
    const box = await label.boundingBox();
    assert.ok(box);
    if (to === b)
      assert.equal(await to.locator(".pb-pointer-trail").evaluate((el) => el.getBoundingClientRect().width), 0);
    return box;
  }
  for (const [from, to, name] of [
    [a, b, "Rae"],
    [b, a, "Sam"],
  ] as const) {
    const first = await point(from, to, name, 12);
    const next = await point(from, to, name, 108);
    assert.ok(first.x !== next.x || first.y !== next.y);
    await from.mouse.down();
    await from.mouse.up();
    await from.keyboard.press("Shift+ArrowLeft");
    await to.locator(".peer-selection").first().waitFor();
    assert.equal(await to.locator(".peer-caret").getAttribute("data-name"), name);
  }
  await b.keyboard.press("ArrowRight");
  await b.keyboard.insertText("local");
  await saved(b);
  await a.locator(".cm-line").filter({ hasText: "local" }).waitFor();
  await b.keyboard.press("ControlOrMeta+z");
  await saved(b);
  await a.locator(".cm-line").filter({ hasText: "local" }).waitFor({ state: "detached" });
  assert.equal(fs.readFileSync(w.here(script), "utf8"), text);
  await choose(b, board);
  await b.getByText("Add figure").waitFor();
  await a.locator(".pb-pointer-name,.pb-text-pointer,.peer-caret").first().waitFor({ state: "detached" });
  await choose(b, script);
  await b.locator(".cm-content").focus();
  await point(b, a, "Sam", 15);
  await b.context().setOffline(true);
  await a.locator(".pb-pointer-name").waitFor({ state: "detached" });
  await b.context().setOffline(false);
  await saved(b);
  await point(b, a, "Sam", 25);
  await b.getByText("Sign out", { exact: true }).click();
  await a.locator(".pb-pointer-name,.pb-text-pointer,.peer-caret").first().waitFor({ state: "detached" });
});

test("two moving names stay attached through crossing, clipping and zoom reset", options, async (t) => {
  const w = await fixture(t, false);
  const text = Array.from({ length: 100 }, (_, i) =>
    i === 32
      ? "energy = sum(abs2, velocity) / 2  # kinetic energy per unit mass"
      : `velocity[${i + 1}] = initial_speed * cos(frequency * times[${i + 1}]) * exp(-damping * times[${i + 1}])`,
  ).join("\n");
  fs.writeFileSync(w.here(script), text);
  const [{ page: a }, { page: b }, { page: reader }] = await Promise.all(
    ["Rae", "Sam", "Pat"].map((name) => w.signIn(name)),
  );
  const line = (p: Page) => p.locator(".cm-line").filter({ hasText: "energy =" });
  for (const p of [a, b, reader]) {
    await p.evaluate(() => document.fonts.ready.then(() => {}));
    await p.locator(".cm-scroller").evaluate((el) => {
      el.scrollTop = 470;
    });
    await line(p).waitFor();
  }
  async function move(page: Page, fraction: number) {
    const point = await line(page).evaluate((el, f) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const box = r.getBoundingClientRect();
      return { x: box.left + f * box.width, y: box.top + box.height / 2 };
    }, fraction);
    await page.mouse.move(point.x, point.y);
  }
  const scroller = reader.locator(".cm-scroller");
  for (const zoom of [1, 1.15, 1]) {
    await reader.evaluate((factor) => {
      document.documentElement.style.zoom = String(factor);
    }, zoom);
    const right = await line(reader).evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect().right;
    });
    await reader.setViewportSize({ width: Math.ceil(right + 42 * zoom), height: 625 });
    await line(reader).evaluate((el) => el.scrollIntoView({ block: "center", inline: "start" }));
    await scroller.evaluate((el) => {
      el.scrollLeft = 0;
    });
    for (const fraction of [0.41, 0.5, 0.59]) {
      await Promise.all([move(a, fraction), move(b, 1 - fraction)]);
      await reader.waitForFunction((target) => {
        const x = (name: string) =>
          document.querySelector(`.pb-text-pointer[data-name="${name}"]`)?.getBoundingClientRect().x;
        const rae = x("Rae"),
          sam = x("Sam");
        if (rae === undefined || sam === undefined) return false;
        return target === 0.5 ? Math.abs(rae - sam) < 1 : (target < 0.5 ? sam - rae : rae - sam) > 70;
      }, fraction);
      await checkNames();
    }
    const position = await scroller.evaluate((el) => el.scrollTop);
    // Keep the text midpoint visible but clip the whole dot below the viewport.
    await line(reader).evaluate((el, factor) => {
      const view = el.closest(".cm-scroller")!;
      const range = document.createRange();
      range.selectNodeContents(el);
      view.scrollTop += (range.getBoundingClientRect().bottom - view.getBoundingClientRect().bottom - 3) / factor;
    }, zoom);
    await reader.locator(".pb-text-pointer,.pb-pointer-name").first().waitFor({ state: "detached" });
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await reader.waitForFunction(() => {
      const line = [...document.querySelectorAll(".cm-line")].find((el) => el.textContent?.startsWith("energy ="));
      return !line || line.getBoundingClientRect().top > innerHeight;
    });
    assert.equal(await reader.locator(".pb-text-pointer,.pb-pointer-name").count(), 0);
    await scroller.evaluate((el, y) => {
      el.scrollTop = y;
    }, position);
    await checkNames();
  }

  // Drag across a badge and repeat with the peers out of the editor.
  const badge = reader.locator('.pb-text-pointer[data-name="Rae"] .pb-pointer-name');
  await reader.waitForFunction(() =>
    [...document.querySelectorAll(".pb-pointer-trail")].every((el) => el.getBoundingClientRect().width === 0),
  );
  const rect = await badge.boundingBox();
  assert.ok(rect);
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  async function select() {
    await reader.mouse.click(x, y);
    await reader.locator(".cm-content:focus").waitFor();
    await reader.mouse.move(x - 15, y);
    await reader.mouse.down();
    await reader.mouse.move(x + 25, y, { steps: 6 });
    await reader.mouse.up();
    return reader.evaluate(() => {
      const selection = document.getSelection()!;
      return [selection.anchorOffset, selection.focusOffset, selection.toString()];
    });
  }
  const through = await select();
  assert.ok(through[2]);
  await Promise.all([a.mouse.move(2, 2), b.mouse.move(2, 2)]);
  await badge.waitFor({ state: "detached" });
  assert.deepEqual(await select(), through);
  assert.equal(fs.readFileSync(w.here(script), "utf8"), text);

  async function checkNames() {
    await reader.waitForFunction(() => {
      const badges = [...document.querySelectorAll<HTMLElement>(".pb-pointer-name")];
      return badges.length === 2 && badges.every((el) => !el.hidden && Number(getComputedStyle(el).opacity) > 0.95);
    });
    const placements = await reader.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(
        [...document.querySelectorAll(".cm-line")].find((el) => el.textContent?.startsWith("energy ="))!,
      );
      const bottom = range.getBoundingClientRect().bottom;
      return [...document.querySelectorAll<HTMLElement>(".pb-pointer-name")].map((badge) => {
        const name = badge.textContent;
        const dot = badge.closest<HTMLElement>(".pb-text-pointer")!;
        const trail = dot.querySelector(".pb-pointer-trail")!.getBoundingClientRect();
        const box = badge.getBoundingClientRect(),
          point = dot.getBoundingClientRect();
        const distance = Math.hypot(
          Math.max(0, box.left - point.right, point.left - box.right),
          Math.max(0, box.top - point.bottom, point.top - box.bottom),
        );
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return {
          name,
          owner: dot.dataset.name,
          distance,
          editable: !!target?.closest(".cm-content"),
          below: Math.min(point.top, trail.top) >= bottom - 1,
        };
      });
    });
    assert.deepEqual(placements.map((p) => p.name).sort(), ["Rae", "Sam"]);
    for (const p of placements) {
      assert.equal(p.owner, p.name);
      assert.ok(p.distance < 4, JSON.stringify(p));
      assert.ok(p.below, JSON.stringify(p));
      assert.ok(p.editable);
    }
  }
});

test("the Board switch recovers from an unreadable Board without writing to it", options, async (t) => {
  const w = await fixture(t, true);
  const invalid = 'title = "Overview"\n';
  fs.writeFileSync(w.here(board), invalid);
  const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  await a.keyboard.press("F5");
  for (const p of [a, b]) {
    await p.getByTitle("keep = 7").waitFor({ timeout: 120000 });
    const failed = p.waitForResponse((r) => r.url().endsWith("/join") && r.status() === 404);
    await choose(p, board);
    await failed;
    await p.getByRole("alert").filter({ hasText: "Cannot open" }).waitFor();
  }
  await a.getByText("Back to script").click();
  await a.locator(".cm-content").waitFor();
  assert.equal(fs.readFileSync(w.here(board), "utf8"), invalid);
  const empty = writeBoard({ name: "Overview", columns: 6, cards: [] });
  fs.writeFileSync(w.here(board), empty);
  await b.getByText("Retry Board").click();
  await choose(a, board);
  for (const p of [a, b]) {
    await p.getByText("Nothing on this Board yet.").waitFor();
    await p.context().setOffline(true);
    await p.getByText("Disconnected").waitFor();
    await p.context().setOffline(false);
    await saved(p);
    await p.getByText("Nothing on this Board yet.").waitFor();
    await choose(p, script);
  }
  assert.equal(fs.readFileSync(w.here(board), "utf8"), empty);
});

test("installed Julia plots and series reach both Boards", {
  ...options,
  skip: options.skip || !process.env.JULIX_SHARE_PACKAGES,
}, async (t) => {
  const w = await fixture(t, true);
  fs.cpSync(process.env.JULIX_SHARE_PACKAGES!, w.here("deps"), { recursive: true, verbatimSymlinks: true });
  fs.writeFileSync(
    w.here(script),
    `pushfirst!(DEPOT_PATH,joinpath(pwd(),"deps"))
pushfirst!(LOAD_PATH,joinpath(pwd(),"deps","env"))
using JulixPlot, JulixBase
speed = 4
signal = Series([0.,1.,2.],[2.,4.,8.]; name="position",unit="m")
fig = Figure()
ax = Axis(fig[1,1];title="Motion")
lines!(ax,signal.t,signal.value)
display(fig)
println("plot ready")`,
  );
  const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  await a.keyboard.press("F5");
  await a
    .getByText(/· (done|failed)/)
    .first()
    .waitFor({ timeout: 180000 });
  assert.match(await a.locator(".clines").innerText(), /plot ready/);
  for (const p of [a, b]) await p.locator(".figp:not(.away) .fig-axis-cell canvas").first().waitFor();
  await b.getByRole("button", { name: /^Hide Figure/ }).click();
  await b.locator(".figp.away").waitFor();
  await choose(b, board);
  await drop(a, row(a, "speed"));
  await drop(a, row(a, "signal"), 2);
  await workspace(a)
    .getByRole("tab", { name: /Figures/ })
    .click();
  await drop(a, figureCard(a, 1), 0, 2);
  await choose(a, board);
  for (const p of [a, b]) {
    await p.locator(".board-figure .fig-axis-cell canvas").first().waitFor();
    await p.getByText("Motion", { exact: true }).filter({ visible: true }).first().waitFor();
    await p.locator(".board-scalar output").filter({ hasText: /^4$/ }).waitFor();
    await p.locator(".board-series canvas").first().waitFor();
    assert.equal(await p.getByLabel("Variable name", { exact: true }).count(), 0);
    assert.equal(await p.getByLabel("Figure number").count(), 0);
    assert.equal(await p.locator(".board-view .live-tools").count(), 0);
  }
  await choose(b, script);
  await row(b, "signal").click();
  await workspace(b).getByRole("tab", { name: "Samples" }).click();
  const field = async (p: Page, label: string, value: string, status = 200) => {
    const input = workspace(p).getByLabel(label, { exact: true });
    const result = p.waitForResponse("**/edit");
    await input.fill(value);
    await input.press("Enter");
    assert.equal((await result).status(), status);
    if (status === 200) await workspace(p).locator(`input[aria-label="${label}"][value="${value}"]`).waitFor();
  };
  await field(b, "t (s) row 2", "1.5");
  await field(b, "position row 2", "5.5");
  assert.equal(await b.locator(".figp.away").count(), 1);
  await field(b, "t (s) row 2", "3", 422);
  await b.getByText(/Julia could not apply/).waitFor();
  await choose(a, script);
  await workspace(a)
    .getByRole("tab", { name: /Variables/ })
    .click();
  await row(a, "signal").click();
  await workspace(a).getByRole("tab", { name: "Samples" }).click();
  assert.equal(await workspace(a).getByLabel("t (s) row 2").inputValue(), "1.5");
  assert.equal(await workspace(a).getByLabel("position row 2").inputValue(), "5.5");
  await field(a, "position row 3", "12");
  await workspace(b).locator('input[aria-label="position row 3"][value="12"]').waitFor();
  await choose(a, board);
  await choose(b, board);
  const root = path.dirname(w.here(script));
  const speed = (x: ReturnType<typeof readBoard>) => x.cards.find((c) => c.name === "speed");
  await a.getByRole("button", { name: "Arrange" }).click();
  await a.getByRole("radiogroup", { name: "Size of speed" }).getByRole("radio", { name: "L", exact: true }).click();
  const resized = await onDisk(root, "plots", (x) => speed(x)?.size === "L", "resize");
  await cardOn(a, "speed").focus();
  await a.keyboard.press("ArrowDown");
  await onDisk(root, "plots", (x) => speed(x)?.at?.[1] === (speed(resized)?.at?.[1] ?? 0) + 1, "move");
  await a.getByRole("button", { name: "Done" }).click();
  await cardOn(b, "speed").focus();
  await b.keyboard.press("Delete");
  await cardOn(a, "speed").waitFor({ state: "detached" });
  await b.locator(".board-view").focus();
  await b.keyboard.press("ControlOrMeta+z");
  await cardOn(a, "speed").waitFor();
  await saved(b);
  await b.reload();
  await b.locator(".board-layer-board").waitFor();
  await choose(b, board);
  await b.locator(".board-figure .fig-axis-cell canvas").first().waitFor();
  await b.locator(".board-series canvas").first().waitFor();
  assert.equal(await b.locator(".figp.away").count(), 1);
  await cardOn(b, "speed").waitFor();
  await choose(b, script);
  await editScript(w.here(script))(
    b,
    '@assert signal.t == [0,1.5,2] && signal.value == [2,5.5,12] && speed == 4\nprintln("samples confirmed")',
  );
  await b.keyboard.press("F5");
  await b.locator(".crun pre").getByText("samples confirmed").first().waitFor();
});

async function openCell(p: Page, name: string, index = 0) {
  await row(p, name).dblclick();
  await p.locator(".ve-grid td").nth(index).dblclick();
  return p.locator(".ve-grid input");
}
async function commitCell(p: Page, value: string, status = 200) {
  const input = p.locator(".ve-grid input");
  const reply = p.waitForResponse((r) => r.url().endsWith("/edit") && r.status() === status);
  await input.fill(value);
  await input.press("Enter");
  const result = await reply;
  if (status === 200) await p.keyboard.press("Escape");
  await p.locator(".ve-window").waitFor({ state: "detached" });
  return result.request().postDataJSON();
}
test(
  "shared Workspace edits use the same Julia queue and preserve another editor's newer value",
  options,
  async (t) => {
    const w = await fixture(t, true);
    fs.writeFileSync(w.here(script), "speed = 4\nsamples = [1,2,3]\ngrid = [1.0 2.0; 3.0 4.0]");
    const [{ page: a, sockets }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
    await a.keyboard.press("F5");
    await a.getByTitle("speed = 4").waitFor({ timeout: 120000 });
    const window = windowOf(sockets);
    assert.equal(await post(a, "values", { window, name: "ans" }), 400);
    assert.equal(await post(a, "edit", { window, name: "x;y", request: crypto.randomUUID() }), 400);
    await openCell(a, "speed");
    await openCell(b, "speed");
    let lost: Record<string, unknown> = {};
    await a.route(
      "**/edit",
      async (route) => {
        const result = await route.fetch();
        assert.equal(result.status(), 200);
        lost = route.request().postDataJSON();
        await route.fulfill({ status: 502 });
      },
      { times: 1 },
    );
    const retried = await commitCell(a, "17");
    assert.deepEqual(retried, lost);
    assert.equal(await post(a, "edit", { ...retried, value: 99 }), 409);
    await commitCell(b, "22", 409);
    await b.getByText(/workspace changed/).waitFor();
    for (const p of [a, b]) await p.getByTitle("speed = 17").waitFor();
    await drop(a, row(a, "samples"));
    await drop(a, row(a, "grid"), 2);
    await choose(a, board);
    await a.locator(".board-array").nth(1).waitFor();
    await row(b, "samples").click();
    await workspace(b).getByRole("button", { name: "Open…" }).click();
    await b.locator(".ve-grid td").nth(1).dblclick();
    await commitCell(b, "81");
    await a.locator(".board-array td").filter({ hasText: /^81$/ }).first().waitFor();
    await openCell(b, "grid", 2);
    await commitCell(b, "93.5");
    await a.locator(".board-array td").filter({ hasText: /93\.5/ }).first().waitFor();
    await choose(a, script);
    await editScript(w.here(script))(
      a,
      '@assert speed == 17 && samples == [1,81,3] && grid == [1. 2.;93.5 4.]\nprintln("edits confirmed")',
    );
    await a.keyboard.press("F5");
    await b.locator(".crun pre").getByText("edits confirmed").first().waitFor();
  },
);

test("hub command search, people and file locations follow one sign-in", options, async (t) => {
  const w = await fixture(t, false);
  fs.writeFileSync(w.here("Guide.md"), "# Guide\n");
  const [{ page: a }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  for (const p of [a, b]) {
    await p.locator("header .pb-person").first().waitFor();
    await p.locator(".filesp .file-row .pb-person").first().waitFor();
    await p.locator(".ed .cm-content").focus();
    await p.keyboard.press("ControlOrMeta+k");
    const box = p.getByRole("combobox");
    await box.fill("Switch app");
    await p.locator(".search-box").getByText("Switch app…", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
    await p.keyboard.press("Alt+a");
    await p.locator(".search-box").getByText("Malachite", { exact: true }).waitFor();
    await p.locator(".search-box").getByText("Simplicial", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
    await p.keyboard.press("ControlOrMeta+k");
    await box.fill("other.jl");
    assert.equal(await p.locator(".search-box").getByText("other.jl", { exact: true }).count(), 0);
    await box.fill("Guide.md");
    await p.locator(".search-box").getByText("Guide.md", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
  }
});

test("one hub opens notes, flows and scripts with the ordinary switcher", options, async (t) => {
  const w = await fixture(t, false);
  fs.writeFileSync(w.here("Guide.md"), "# Guide\n");
  const { page: a } = await w.signIn("Rae");
  const box = a.locator(".search-box");
  await a.locator(".ed .cm-content").focus();
  await a.keyboard.press("ControlOrMeta+k");
  await box.getByRole("combobox").fill("Guide.md");
  await box.getByText("Guide.md", { exact: true }).click();
  await a.waitForURL(`${w.base}/malachite/?open=Guide.md`);
  for (const [label, app] of [
    ["Simplicial", "simplicial"],
    ["Julix", "julix"],
  ]) {
    await a.locator(".ws-well").first().waitFor();
    await a.keyboard.press("Alt+a");
    await box.getByText(label, { exact: true }).click();
    await a.waitForURL(`${w.base}/${app}/`);
  }
  await a.locator(".ed .cm-content").waitFor();
});

test("shared Run cell executes just its saved cell and keeps the ordinary editor toolbar", options, async (t) => {
  const w = await fixture(t, true);
  fs.writeFileSync(w.here(script), '## One\r\nwrite("one.txt","1")\r\n## Two\r\nwrite("two.txt","2")');
  const { page: a } = await w.signIn("Rae");
  const cell = a.locator(".ed").getByRole("button", { name: "Run cell", exact: true });
  await saved(a);
  const runtimes = a.locator("header.bar .runtimes-key");
  assert.equal(await runtimes.count(), 1);
  await runtimes.locator("button").click();
  const peek = a.getByRole("dialog", { name: "Runtimes" });
  await peek.getByText("Shared Julia session", { exact: true }).waitFor();
  await peek.locator(".runtime").waitFor();
  assert.match(await peek.locator(".runtime").first().innerText(), /Julia|starting|Precompiling/);
  assert.doesNotMatch(
    await peek.locator(".runtime").first().innerText(),
    /lease|runtime\.sock|\/(home|Users|tmp|var|private|run)\//i,
  );
  await a.keyboard.press("Escape");
  await a.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { runtimeProgress: string[] }).runtimeProgress = seen;
    new MutationObserver(() => {
      const runs = document.querySelectorAll(".crun");
      const text = runs.item(runs.length - 1)?.textContent;
      if (text) seen.push(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  assert.equal(
    await a
      .locator(".ed")
      .getByText(/^(Wrap lines|Run file)$/)
      .count(),
    0,
  );
  await a.locator(".cm-line").filter({ hasText: "one.txt" }).click();
  await cell.click();
  async function result(file: string) {
    for (let i = 0; !fs.existsSync(w.here(file)); i++) {
      assert.ok(i < 1200, await a.locator(".clines").innerText());
      await delay(100);
    }
  }
  await result("one.txt");
  const progress = await a.evaluate(() => (window as unknown as { runtimeProgress: string[] }).runtimeProgress);
  assert.ok(progress.length > 0, "the first run reports progress");
  assert.ok(
    !progress.some((text) => /· running\b[\s\S]*waiting for Julia to start/.test(text)),
    "a run that started no longer reports queued startup",
  );
  assert.equal(fs.existsSync(w.here("two.txt")), false);
  fs.unlinkSync(w.here("one.txt"));
  await a.locator(".cm-line").filter({ hasText: "two.txt" }).click();
  await a.keyboard.press("ControlOrMeta+Enter");
  await result("two.txt");
  assert.equal(fs.existsSync(w.here("one.txt")), false);
  fs.unlinkSync(w.here("two.txt"));

  // The collapsed Run key opens the ordinary notch; its play key runs the whole file, matching F5.
  const notch = a.locator(".notch");
  if ((await notch.getAttribute("data-open")) !== null) await a.keyboard.press("Escape");
  await a.locator(".notch:not([data-open]) .notch-peek").click();
  const controls = notch.locator(".notch-full");
  await controls.getByRole("button", { name: /^Run\b(?! cell)/ }).click();
  await result("one.txt");
  await result("two.txt");
  await a
    .locator(".crun")
    .last()
    .getByText(/· done\b/)
    .waitFor();

  fs.unlinkSync(w.here("one.txt"));
  fs.unlinkSync(w.here("two.txt"));
  await a.keyboard.press("F5");
  await result("one.txt");
  await result("two.txt");
  await a
    .locator(".crun")
    .last()
    .getByText(/· done\b/)
    .waitFor();
});

for (const { kind, text, eol } of replacements)
  test(`shared script saves on disk and after reopening: ${kind}`, options, async (t) => {
    const w = await fixture(t, false);
    const [{ page: a, sockets }, { page: b }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
    const selected = async (page: Page) => {
      await page.locator(`.filesp [role=treeitem][aria-selected=true][data-path="${script}"]`).waitFor();
      await page.getByRole("tab", { selected: true }).getByText(script, { exact: true }).waitFor();
    };
    const shows = (page: Page, expected: string) =>
      page.waitForFunction(
        (text) => Array.from(document.querySelectorAll(".ed .cm-line"), (el) => el.textContent).join("\n") === text,
        expected,
      );
    const replies: { status: number; steps: number }[] = [];
    a.on("response", (response) => {
      const request = response.request();
      if (request.method() === "POST" && new URL(response.url()).pathname.endsWith("/steps"))
        replies.push({ status: response.status(), steps: request.postDataJSON().steps.length });
    });
    const observe = (socket: WebSocket) => {
      const sent = new Map<string, number>();
      socket.on("framesent", ({ payload }) => {
        const frame = JSON.parse(payload.toString()) as SocketMessage;
        if (frame.type === "request" && frame.route === "steps" && Array.isArray(frame.body.steps))
          sent.set(frame.id, frame.body.steps.length);
      });
      socket.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(payload.toString()) as SocketMessage;
        if (frame.type !== "response") return;
        const steps = sent.get(frame.id);
        if (steps === undefined) return;
        sent.delete(frame.id);
        replies.push({ status: frame.status, steps });
      });
    };
    sockets.forEach(observe);
    a.on("websocket", observe);
    t.after(() => {
      const rejected = [...new Set(replies.map(({ status }) => status))].filter((status) => status !== 200);
      if (rejected.length) t.diagnostic(`Rejected script steps returned ${rejected.join(", ")}`);
    });
    await Promise.all([selected(a), selected(b), saved(a), saved(b)]);
    await shows(a, start.slice(1).replaceAll("\r\n", "\n"));
    await a.locator(".ed .cm-content").focus();
    await a.keyboard.press("ControlOrMeta+a");
    if (kind === "131-step typing") {
      assert.equal(text.length, 131);
      for (const key of text) {
        if (key === "\n") await a.keyboard.press("Enter");
        else await a.keyboard.insertText(key);
      }
    } else {
      await a.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: w.origin });
      await a.evaluate((value) => navigator.clipboard.writeText(value), text);
      await a.keyboard.press("ControlOrMeta+v");
    }

    await shows(a, text);
    await saved(a);
    assert.equal(fs.readFileSync(w.here(script), "utf8"), savedBytes(text, eol));
    await shows(b, text);
    await saved(b);
    await Promise.all([selected(a), selected(b)]);
    assert.ok(replies.length > 0);
    assert.ok(
      replies.every(({ status }) => status === 200),
      JSON.stringify(replies),
    );
    assert.equal(
      replies.reduce((sum, reply) => sum + reply.steps, 0),
      kind === "131-step typing" ? 131 : 1,
    );
    for (const page of [a, b]) assert.equal(await page.getByText("Disconnected", { exact: true }).count(), 0);
    await Promise.all([a.context().close(), b.context().close()]);
    const { page: reopened } = await w.signIn("Lee");
    await selected(reopened);
    await shows(reopened, text);
    await saved(reopened);
    assert.equal(fs.readFileSync(w.here(script), "utf8"), savedBytes(text, eol));
    assert.equal(fs.readFileSync(w.here("other.jl"), "utf8"), "hidden = 1");
  });
