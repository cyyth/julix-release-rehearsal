// The hub's files and its other apps (paperboat-ui#129, julix#91) end to end in a browser: the well's Files key shows
// and focuses a hidden Files panel; Switch app… (Alt A) lists the app running on this workspace and morphs there; a
// page a morph brought here goes back through it on Alt Left. A stand-in CLI and a stand-in Simplicial page.
// Needs the built page (npm run build) and a Chrome or Chromium: set CHROME. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { layoutStill } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

test("the Files key shows and focuses the tree; Alt A switches to the running app; Alt Left goes back through a morph", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-hubfiles-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  fs.writeFileSync(path.join(ws, "cart.psf"), "{}\n");
  const simplicial = http
    .createServer((_q, r) => r.end("<!doctype html><title>Simplicial</title><p>Simplicial</p>"))
    .listen(0, "127.0.0.1");
  await new Promise((r) => simplicial.once("listening", r));
  const there = `http://127.0.0.1:${(simplicial.address() as { port: number }).port}`;
  fs.writeFileSync(
    cli,
    `#!/bin/sh
case "$1 $2" in
  "app list") echo '[{"name":"simplicial","label":"Simplicial","installed":{},"opens":["psf","pst"]},{"name":"julix","label":"Julix","installed":{},"opens":["jl"]}]' ;;
  "session list") echo '[{"id":"simplicial-1","app":"simplicial","url":"${there}/","project":"${ws}","started":1},{"id":"julix-2","app":"julix","url":"http://127.0.0.1:1/","project":"${ws}","started":2}]' ;;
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
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().waitFor();

    // Files hidden (Ctrl B), then the well's Files key: shown, and the focus on a row of it
    await page.keyboard.press("Control+b");
    await page.getByRole("tree", { name: "Files" }).waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("tree", { name: "Files" }).waitFor();
    await layoutStill(page, '[role="tree"][aria-label="Files"]'); // the slide done, then the focus is looked for
    await page.waitForFunction(() => document.activeElement?.classList.contains("file-row"));

    // Alt A: the app running on this workspace (Julix itself left out), and choosing it morphs there
    await page.keyboard.press("Alt+a");
    const row = page.locator(".search-row", { hasText: "Simplicial" });
    await row.first().waitFor();
    assert.equal(await page.locator(".search-row", { hasText: /^Julix/ }).count(), 0);
    await row.first().click();
    await page.waitForURL((u) => u.href.startsWith(`${there}/?morph=simplicial&back=`), { timeout: 15_000 });
    const back = JSON.parse(new URL(page.url()).searchParams.get("back")!);
    assert.deepEqual(back, { app: "julix", label: "Julix", url: here });

    // a page a morph brought here (its query says where from): Alt Left goes back there, through the morph
    await page.goto(`${there}/`);
    await page.goto(
      `${here}?morph=julix&back=${encodeURIComponent(JSON.stringify({ app: "simplicial", label: "Simplicial", url: `${there}/` }))}`,
    );
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().waitFor();
    assert.equal(page.url(), here, "the morph's words leave the address");
    // typed and unsaved: Back saves it first, as a morph does (no page's "leave?" on the way out)
    let asked = 0;
    page.on("dialog", (d) => {
      asked++;
      void d.accept();
    });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" + 1");
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.waitForURL(`${there}/`, { timeout: 15_000 });
    assert.equal(fs.readFileSync(path.join(ws, "a.jl"), "utf8"), "x = 1 + 1\n");
    assert.equal(asked, 0, "no leave prompt");
  } finally {
    simplicial.close();
    await app.close();
  }
});
