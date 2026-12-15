// End to end in a browser: the run dock (the run notch, in the bay's bottom edge) stays on the screen in Board view
// (julix#273). The Board's key (Alt B) shows the Board in place of the script, and the dock was in the script's view
// only: gone while the Board showed, so a run couldn't be started, stopped or restarted from it. The dock is there in
// both views, and works on the Board: Run starts the open script, Interrupt stops it, Restart restarts the session, and
// a run's figures show on the Board's figure cards as it ends. It holds in a narrow window too. No Julia: the run
// routes are answered here and the runs are the news the server sends. Needs the built page (npm run build) and a
// Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, figure, onBoard, seedBoard } from "./boardPage.ts";
import { hearServer, plotted, seedFigures, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const GLIDE = 450;
const shot = async (page: Page, name: string) => {
  if (process.env.PB_SHOTS)
    await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-rundock-${name}.png`) });
};

/** Whether the dock's key at rest is on the screen and is what a click there reaches (not hidden behind the other view). */
const reachable = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".notch-peek")];
    return all.some((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom > innerHeight || r.right > innerWidth || r.left < 0 || r.top < 0)
        return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit) && !hit.closest("[inert]");
    });
  });

test("julix#273: the run dock stays on the screen in Board view and runs, stops and restarts from it", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-rundock-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  seedFigures(ws, "r1", 1, "a.jl");
  seedBoard(ws, "compare-damping", {
    name: "Compare damping",
    columns: 6,
    cards: [figure("f1", "a.jl", 1, { size: "L" })],
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    const sent: string[] = [];
    const run = (state: string) => ({
      id: "r9",
      kind: "file",
      source: "a.jl",
      line: 1,
      code: "x = 1",
      state,
      started: new Date().toISOString(),
      outputs: [],
    });
    await page.route("**/api/run", (r) => {
      sent.push(`run ${JSON.parse(r.request().postData() ?? "{}").path}`);
      return r.fulfill({ json: run("running") });
    });
    await page.route("**/api/interrupt", (r) => {
      sent.push("interrupt");
      return r.fulfill({ json: {} });
    });
    await page.route("**/api/restart", (r) => {
      sent.push("restart");
      return r.fulfill({ json: {} });
    });
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await page.locator(".notch-peek").first().waitFor();
    assert.equal(await reachable(page), true, "the dock is there with the script");

    // the Board: the dock is still there, on the Board
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    assert.equal(await onBoard(page), true);
    assert.equal(await reachable(page), true, "the dock is on the screen in Board view");
    const dock = page.locator(".board-layer-board .notch");
    await dock.waitFor();
    await shot(page, "board");

    // Run, from the Board
    await dock.locator(".notch-peek").hover();
    await dock.getByRole("button", { name: /^Run a\.jl/ }).click();
    await page.waitForTimeout(200);
    assert.deepEqual(sent, ["run a.jl"], "Run started the open script");
    await serverSays(page, { type: "run", run: run("running") });
    // Interrupt, then Restart, from the Board (a script's run opens the dock by itself)
    await dock.getByRole("button", { name: /^Interrupt/ }).click();
    await dock.getByRole("button", { name: /Restart the Julia session/ }).click();
    await page.waitForTimeout(200);
    assert.deepEqual(sent, ["run a.jl", "interrupt", "restart"]);
    // the run ends having plotted: the Board's figure card follows it
    await plotted(page, ws, "r9", 1, "a.jl");
    await page.locator('.board-layer-board .board-cell img[src*="r9"]').waitFor();
    assert.equal(await onBoard(page), true, "still on the Board");

    // Ctrl . (Kernel › Run controls) opens the dock on the Board
    // (a press that meets it open from the run, or just closing, closes it: so it goes again)
    const open = dock.and(page.locator("[data-open]"));
    for (let i = 0; i < 3 && !(await open.isVisible()); i++) {
      await page.keyboard.press("Control+.");
      await open.waitFor({ timeout: 2000 }).catch(() => {});
    }
    await open.waitFor();
    await shot(page, "open");

    await page.keyboard.press("Control+.");
    await dock.and(page.locator(":not([data-open])")).waitFor();
    await shot(page, "closed");

    // a narrow window keeps it, on the Board and back on the script
    await page.setViewportSize({ width: 480, height: 800 });
    await page.waitForTimeout(GLIDE);
    assert.equal(await reachable(page), true, "the dock is on the screen on the Board at 480 px");
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    assert.equal(await onBoard(page), false);
    assert.equal(await reachable(page), true, "and with the script at 480 px");
  } finally {
    await app.close();
  }
});
