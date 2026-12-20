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
import type { Page, WebSocket } from "playwright-core";
import { writeBoard, parseToml } from "../server/boardToml.ts";
import { readBoard } from "../shared/boards.ts";
import { mountShared } from "../server/gateway.ts";
import { launch, skip } from "./browser.ts";
import { twoEdits } from "./draftCopy.ts";
import { heldReply } from "./heldReply.ts";

const gateway = process.env.JULIX_SHARE_GATEWAY;
const board = ".julix/boards/plots.toml";
const script = "first.jl";
const start = "\ufeffkeep = 7\r\nspeed = 4";
const options = { skip: skip || !gateway, timeout: 240000 };

test("the private mount checks file boundaries and never exposes a desktop route", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "private-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, script), start);
  fs.mkdirSync(path.join(root, "nested", ".malachite"), { recursive: true });
  fs.writeFileSync(path.join(root, "nested", ".malachite", "hub.toml"), "schema = 3");
  fs.writeFileSync(path.join(root, "nested", script), start);
  const grant = { files: [script], execute: false };
  const person = { actor: "current", name: "Rae", color: 1, session: crypto.randomUUID() };
  await assert.rejects(
    mountShared(root, { ...grant, files: ["nested/" + script] }, () => person),
    /Nested hub/,
  );
  const mount = await mountShared(root, grant, (req) => (req.headers["x-test"] === "ok" ? person : undefined));
  t.after(() => mount.close());
  const base = "http://127.0.0.1:" + mount.port;
  const headers = { "x-test": "ok" };
  assert.equal((await fetch(base + "/access")).status, 401);
  assert.deepEqual(await (await fetch(base + "/access", { headers })).json(), {
    files: grant.files,
    name: person.name,
    actor: person.actor,
  });
  assert.equal((await fetch(base + "/api/file", { headers })).status, 404);
  assert.equal((await fetch(base + "/index.html", { headers })).status, 404);
  assert.equal((await fetch(base + "/events?window=" + crypto.randomUUID() + "&actor=old", { headers })).status, 403);
  assert.equal((await fetch(base + "/run", { method: "POST", headers })).status, 403);
});

async function fixture(t: TestContext, execute: boolean) {
  execFileSync("scripts/sandbox.sh", ["--check"]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-"));
  const hub = crypto.randomUUID();
  const here = (file: string) => path.join(root, file);
  const codes = await import(
    pathToFileURL(path.join(process.env.PAPERBOAT_HOME!, "apps/malachite/server/shareCode.ts")).href
  );
  fs.mkdirSync(here(".malachite"));
  fs.writeFileSync(here(".malachite/hub.toml"), 'schema = 3\nname = "Test"\nid = "' + hub + '"\n');
  fs.mkdirSync(path.dirname(here(board)), { recursive: true });
  fs.writeFileSync(here(script), start);
  fs.writeFileSync(here("other.jl"), "hidden = 1");
  fs.writeFileSync(here(board), writeBoard({ name: "Plots", columns: 6, cards: [] }));
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = (probe.address() as net.AddressInfo).port;
  probe.close();
  await once(probe, "close");
  const origin = "http://127.0.0.1:" + port;
  const base = origin + "/h/" + hub;
  const url = base + "/julix/";
  const grant = { root, hub, files: [script, board], execute: execute ? "full-workspace" : undefined };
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
    if ((await fetch(url + "access").catch(() => null))?.status === 401) break;
    await delay(100);
  }
  async function signIn(name: string) {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(12000);
    const sockets: WebSocket[] = [];
    page.on("websocket", (s) => sockets.push(s));
    await page.goto(url + "?open=" + script);
    await page.locator("input[name=name]").fill(name);
    await page.locator("input[name=code]").fill(codes.readCode(root));
    await page.locator("input[name=code]").press("Enter");
    await page.locator(".cm-content").waitFor();
    assert.equal(page.url(), url + "?open=" + script);
    return { page, sockets };
  }
  return { here, base, url, origin, signIn, rotate: () => codes.newCode(root) };
}
const saved = (p: Page) =>
  p
    .locator("header [role=status]")
    .filter({ hasText: /^saved$/ })
    .waitFor();
async function choose(p: Page, name: string) {
  await p.getByLabel("Shared file", { exact: true }).click();
  await p.locator(".menu-item").getByText(name, { exact: true }).first().click();
}
const post = (page: Page, route: string, body: object) =>
  page.evaluate(
    async ({ route, body }) => (await fetch(route, { method: "POST", body: JSON.stringify(body) })).status,
    { route, body },
  );
const windowOf = (sockets: WebSocket[]) => new URL(sockets.at(-1)!.url()).searchParams.get("window");
test("the gateway grants editing separately, with one sign-in for all three apps", options, async (t) => {
  const w = await fixture(t, false);
  const { page, sockets } = await w.signIn("Rae");
  for (const mount of ["malachite", "simplicial"])
    assert.equal((await page.request.get(w.base + "/" + mount + "/")).status(), 200);
  assert.equal((await page.request.get(w.url + "api/file?path=other.jl")).status(), 404);
  assert.equal((await page.request.get(w.url + "index.html")).status(), 404);
  assert.equal(
    (await page.request.post(w.url + "run", { headers: { origin: "https://other.invalid" } })).status(),
    403,
  );
  await page.locator(".cm-content").focus();
  await page.keyboard.insertText("#");
  await saved(page);
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start.replace("keep", "#keep"));
  assert.equal(await page.getByText("Run file").count(), 0);
  const window = windowOf(sockets);
  assert.equal(await post(page, "join", { window, path: "other.jl" }), 403);
  assert.equal(await post(page, "run", { window, path: script, execute: true }), 403);
  assert.equal(await post(page, "variable", { window, path: script, name: "x", value: 7 }), 403);
  assert.equal((await page.request.get(w.url + "events?window=" + window + "&actor=wrong")).status(), 403);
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

test("two gateway profiles edit, run once, cancel and lose access on sign-out and rotation", options, async (t) => {
  const w = await fixture(t, true);
  const [{ page: a, sockets: sa }, { page: b, sockets: sb }] = await Promise.all([w.signIn("Rae"), w.signIn("Sam")]);
  await a.getByLabel("New variable name").fill("ans");
  await a.getByLabel("Initial number").fill("42");
  assert.ok(await a.getByText("Create variable", { exact: true }).isDisabled());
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
  assert.equal(await a.locator("aside pre").count(), 0);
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
        .readFileSync(w.here(script), "utf8")
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n"),
      code,
    );
  };
  const run = (p: Page) => p.getByText("Run file", { exact: true }).click();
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
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start + "2");
  assert.equal(await b.locator("aside code").count(), 0);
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
  await run(a);
  await a.getByText(/Reply unavailable/).waitFor();
  const retry = a.waitForResponse("**/run");
  await a.getByText("Retry request", { exact: true }).click();
  assert.equal((await retry).status(), 200);
  assert.equal(await post(a, "variable", { ...original, name: "x", value: 1 }), 409);
  assert.equal(await post(a, "variable", { ...original, request: crypto.randomUUID(), name: "a+b", value: 1 }), 400);
  await a.reload();
  await a.getByText("keep = 7", { exact: true }).filter({ visible: true }).first().waitFor();
  await b.locator("aside code").getByText("keep = 7").waitFor({ timeout: 180000 });
  assert.equal(fs.readFileSync(w.here("once.txt"), "utf8"), "1");
  await b.getByLabel("New variable name").fill("speed");
  await b.getByLabel("Initial number").fill("42");
  await b.route(
    "**/variable",
    async (route) => {
      await route.fetch();
      await route.fulfill({ status: 502 });
    },
    { times: 1 },
  );
  await b.getByText("Create variable", { exact: true }).click();
  await b.getByText("Retry request", { exact: true }).click();
  await a.locator("aside code").getByText("speed = 42").waitFor();
  assert.equal(await a.getByText(/Create speed · v/).count(), 1);
  await b.getByLabel("Initial number").fill("99");
  await b.getByText("Create variable", { exact: true }).click();
  await a.getByText(/Create speed · v\d+ · failed/).waitFor();
  await a.getByText(/Variable already defined/).waitFor();
  assert.equal(fs.readFileSync(w.here("once.txt"), "utf8"), "1");
  for (const p of [a, b]) await choose(p, board);
  await a.getByLabel("Variable name").fill("speed");
  await a.getByText("Add variable").click();
  await b
    .locator("span")
    .filter({ hasText: /^speed = 42$/ })
    .first()
    .waitFor();
  await b.locator(".board-cell").hover();
  await b.getByRole("button", { name: /^Remove .*Delete/ }).click();
  await a
    .locator("span")
    .filter({ hasText: /^speed = 42$/ })
    .first()
    .waitFor({ state: "detached" });
  await a.getByText("Add figure").click();
  for (const p of [a, b])
    await p.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="first.jl"]')?.naturalWidth === 40);
  await saved(a);
  assert.deepEqual(
    readBoard(parseToml(fs.readFileSync(w.here(board), "utf8"))).cards.map((c) => c.kind),
    ["figure"],
  );
  assert.equal(await post(a, "delete-variable", { window: windowOf(sa), name: "speed" }), 404);
  await a.locator("aside code").getByText("speed = 42").waitFor();
  await b.locator("aside code").getByText("keep = 7").waitFor();
  for (const p of [a, b]) await choose(p, script);
  await edit(
    b,
    `@assert isdefined(@__MODULE__, :speed) && speed == 42
@assert alias === counter && plus(8) == 15
push!(counter, 9)
@assert alias == [7, 9]
println("bindings intact")`,
  );
  await run(b);
  await a.locator("aside pre").getByText("bindings intact").first().waitFor();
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
  await a.getByText("Cancel", { exact: true }).click();
  await b.getByText(/· cancelled/).waitFor();
  await edit(b, '@assert alias === counter && speed == 42 && plus(8) == 15\nprintln("state retained")');
  await run(b);
  await a.locator("aside pre").getByText("state retained").first().waitFor();
  assert.ok(!fs.existsSync(w.here("unexpected.txt")));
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
  const otherTab = await b.context().newPage();
  await otherTab.goto(w.url);
  const closed = sb.at(-1)!.waitForEvent("close", { timeout: 12000 });
  await otherTab.getByText("Sign out", { exact: true }).click();
  await otherTab.locator("input[name=name]").waitFor();
  await closed;
  await b.getByText(/Access ended/).waitFor();
  assert.equal((await b.request.get(w.url + "access")).status(), 401);
  assert.ok(sb.at(-1)?.isClosed());
  await a.getByText(/first.jl · v\d+ · failed/).waitFor();
  assert.ok(fs.existsSync(w.here("finished.txt")));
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
  assert.equal((await a.request.get(w.url + "access")).status(), 401);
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
  assert.equal((await page.request.get(w.url + "access")).status(), 401);
  const getting = page.waitForEvent("download");
  await page.getByText("Download copy").click();
  const copy = await getting;
  assert.equal(fs.readFileSync(await copy.path(), "utf8"), start.replace("keep", "unwrittenkeep"));
  assert.equal(fs.readFileSync(w.here(script), "utf8"), start);
  await copy.delete();
});
