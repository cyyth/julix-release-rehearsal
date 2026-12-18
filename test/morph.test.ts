// Morph mode (paperboat-ui#116) end to end in a browser: a .md clicked in Julix's tree (Malachite opens it, by
// apps.toml `opens`) turns the page into Malachite's at that file, once what is typed is saved. A save that fails
// keeps the page here, the typing in the editor, and says why. A stand-in CLI and a stand-in Malachite page.
// Needs the built page (npm run build) and a Chrome or Chromium: set CHROME. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { Examples } from "../server/examples.ts";
import { skip, startApp } from "./browser.ts";
import { tempDir } from "./helpers.ts";

test("a .md clicked in Julix morphs the page into Malachite at it, after a save; a failed save stays", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-morph-");
  const ws = path.join(tmp, "ws"),
    a = path.join(ws, "a.jl"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(a, "x = 1\n");
  fs.writeFileSync(path.join(ws, "note.md"), "# Note\n");
  const malachite = http
    .createServer((_q, r) => r.end("<!doctype html><title>lab · Malachite</title><p>Malachite</p>"))
    .listen(0, "127.0.0.1");
  await new Promise((r) => malachite.once("listening", r));
  const there = `http://127.0.0.1:${(malachite.address() as { port: number }).port}`;
  fs.writeFileSync(
    cli,
    `#!/bin/sh
case "$1 $2" in
  settings*) echo '{"version":1,"rev":1,"otherFiles":"app"}' ;;
  "app list") echo '[{"name":"malachite","label":"Malachite","installed":{},"opens":["md"]},{"name":"julix","label":"Julix","installed":{},"opens":["jl"]}]' ;;
  "app open") echo '{"url":"${there}"}' ;;
  *) echo '{}' ;;
esac
`,
    { mode: 0o755 },
  );
  const app = await startApp(ws, { tmp, bin: cli, daemon: "real" });
  try {
    const page = await app.page();
    const here = app.url;
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();

    // typed, and the save fails: the click on note.md stays here, the typing kept, the failure said
    let asked = 0;
    page.on("request", (q) => {
      if (q.url().endsWith("/api/apps/open")) asked++;
    });
    await page.route("**/api/file?path=a.jl", (r) =>
      r.request().method() === "PUT"
        ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"disk full"}' })
        : r.continue(),
    );
    page.on("dialog", (d) => void d.accept()); // the unsaved page's leave prompt, were it asked
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" + 1");
    await page
      .getByRole("treeitem", { name: /note\.md/ })
      .first()
      .click();
    await page.getByText("Couldn't save a.jl").first().waitFor();
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(page.url(), here);
    assert.equal(asked, 0, "no other app asked for");
    assert.match(await page.locator(".cm-content").innerText(), /x = 1 \+ 1/);

    // the save goes through: the page is Malachite's, at the file, by a morph
    await page.unroute("**/api/file?path=a.jl");
    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("combobox");
    await search.fill("note.md", { timeout: 5000 });
    await search.press("Enter");
    await page.waitForURL((u) => u.href.startsWith(`${there}/?open=note.md&morph=`), { timeout: 15_000 });
    assert.equal(fs.readFileSync(a, "utf8"), "x = 1 + 1\n");
  } finally {
    malachite.close();
    await app.close();
  }
});

/** A stand-in CLI that notes what it was asked, and a stand-in Malachite page. */
async function standIns(tmp: string, hub?: string) {
  const cli = path.join(tmp, "paperboat"),
    said = path.join(tmp, "said");
  const malachite = http
    .createServer((_q, r) => r.end("<!doctype html><title>Malachite</title><p>Malachite</p>"))
    .listen(0, "127.0.0.1");
  await new Promise((r) => malachite.once("listening", r));
  const there = `http://127.0.0.1:${(malachite.address() as { port: number }).port}`;
  fs.writeFileSync(
    cli,
    `#!/bin/sh
echo "$@" >> ${said}
case "$1 $2" in
  "app list") echo '[{"name":"malachite","label":"Malachite","installed":{},"opens":["md"]},{"name":"julix","label":"Julix","installed":{},"opens":["jl"]}]' ;;
  "hub list") echo '${hub ? JSON.stringify([{ id: "h_lab", name: "Lab", path: hub }]) : "[]"}' ;;
  "app open") echo '{"url":"${there}"}' ;;
  *) echo '{}' ;;
esac
`,
    { mode: 0o755 },
  );
  return { cli, said: () => fs.readFileSync(said, "utf8"), there, malachite };
}

test("in an example, a .md previews by default and Open in Malachite morphs into Malachite on the example (QA of Morph mode, X1)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-morph-ex-");
  const ex = path.join(tmp, "examples", "julix", "01-numerics");
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, "example.toml"), 'kind = "julix"\napp = "julix"\nname = "01 Numerics"\n');
  fs.writeFileSync(path.join(ex, "fit.jl"), "x = 1\n");
  fs.writeFileSync(path.join(ex, "README.md"), "# Numerics\n");
  const s = await standIns(tmp);
  // as `paperboat example open julix/01-numerics` starts it: read-only, on the example's own folder
  const app = await startApp(ex, {
    tmp,
    bin: s.cli,
    daemon: "real",
    known: new Examples(async () => [], { id: "julix/01-numerics", folder: ex }),
  });
  try {
    const page = await app.page();
    await page
      .getByRole("treeitem", { name: /README\.md/ })
      .first()
      .click();
    const action = page.getByRole("button", { name: "Open in Malachite", exact: true });
    await action.waitFor({ timeout: 5000 });
    assert.equal(page.url(), app.url);
    await action.click();
    await page.waitForURL((u) => u.href.startsWith(`${s.there}/?open=README.md&morph=`), { timeout: 15_000 });
    assert.match(s.said(), new RegExp(`app open malachite ${ex} --no-open`), "Malachite on the example's own folder");
  } finally {
    s.malachite.close();
    await app.close();
  }
});

test("the hub well's Open in Malachite morphs this window; the CLI opens no window of its own (QA of Morph mode, B3)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-morph-hub-");
  const hub = path.join(tmp, "lab");
  fs.mkdirSync(path.join(hub, ".malachite"), { recursive: true });
  fs.writeFileSync(path.join(hub, ".malachite", "hub.toml"), 'id = "h_lab"\nname = "Lab"\nschema = 3\n');
  fs.writeFileSync(path.join(hub, "fit.jl"), "x = 1\n");
  const s = await standIns(tmp, hub);
  const app = await startApp(hub, { tmp, bin: s.cli, daemon: "real" });
  try {
    const page = await app.page();
    await page.locator(".ws-well").click();
    await page.getByRole("menuitem", { name: /Open in Malachite/ }).click();
    await page.waitForURL((u) => u.href.startsWith(`${s.there}/?morph=malachite`), { timeout: 15_000 });
    assert.match(s.said(), new RegExp(`app open malachite ${hub} --no-open`));
    assert.doesNotMatch(s.said(), new RegExp(`app open malachite ${hub}\\n`), "never a window the CLI opens");
  } finally {
    s.malachite.close();
    await app.close();
  }
});

test("Files' menu: Open in Malachite on a .md opens it there, even with Preview first (the Doc bot, julix#175)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-morph-menu-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "fit.jl"), "x = 1\n");
  fs.writeFileSync(path.join(ws, "note.md"), "# Note\n");
  const s = await standIns(tmp);
  const app = await startApp(ws, { tmp, bin: s.cli, daemon: "real" });
  try {
    const page = await app.page();
    // a script's menu has no Open in: Julix opens it
    await page
      .getByRole("treeitem", { name: /fit\.jl/ })
      .first()
      .click({ button: "right" });
    const menu = page.locator(".file-menu");
    await menu
      .getByRole("menuitem", { name: /^Open\b/ })
      .first()
      .waitFor();
    assert.equal(await menu.getByRole("menuitem", { name: /Open in/ }).count(), 0);
    await page.keyboard.press("Escape");
    // a .md's names the app the manifests say owns it, and isn't greyed
    await page
      .getByRole("treeitem", { name: /note\.md/ })
      .first()
      .click({ button: "right" });
    const item = page.locator(".file-menu").getByRole("menuitem", { name: /Open in Malachite/ });
    await item.waitFor();
    assert.equal(await item.isEnabled(), true);
    await item.click();
    await page.waitForURL((u) => u.href.startsWith(`${s.there}/?open=note.md&morph=`), { timeout: 15_000 });
    assert.match(s.said(), new RegExp(`app open malachite ${ws} --no-open`));
  } finally {
    s.malachite.close();
    await app.close();
  }
});
