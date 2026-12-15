// End to end in a browser: the script keeps its width in a narrow window (the kit's usePanelFit). With Files, the
// Figure and the Workspace open, at 1280 px everything is docked as before; at 879, 720 and 480 px the side panels
// fold to their slim bars so the script keeps 320 px (or all the room left once every one is a slim bar), and no
// panel covers another. A folded panel opened again (its slim bar, Ctrl Alt B) docks if it fits and otherwise lies
// over the script without squeezing it; a click in the script folds it again. Wide again, the layout is the one the
// user had. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps
// it. Skipped without either. PB_SHOTS=<dir> saves the screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, figure, onBoard, seedBoard, variable } from "./boardPage.ts";
import { openFigurePane, seedFigures } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const MAIN = 320; // the script's minimum (App.tsx SCRIPT_MIN)
type Box = { name: string; x: number; y: number; w: number; h: number };
const box = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { name: e.getAttribute("aria-label") ?? e.className, x: r.x, y: r.y, w: r.width, h: r.height };
    }) as Promise<Box>;
const cards = async (page: Page) => ({
  files: await box(page, '.panel[aria-label="Files"]'),
  bay: await box(page, ".mid.bay"),
  workspace: await box(page, '.panel[aria-label="Workspace"]'),
  script: await box(page, '.panel[aria-label="Script"]'),
  figure: await box(page, ".panel.figp"),
});
/** Cards side by side that overlap: one starts before the one to its right ends. */
const overlaps = (row: Box[]) =>
  row.flatMap((a) =>
    row.filter((b) => a !== b && a.x < b.x && a.x + a.w > b.x + 0.5).map((b) => `${a.name} over ${b.name}`),
  );

test("a narrow window: the side panels fold so the script keeps its width, and nothing changes at 1280 px", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-narrow-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  seedFigures(ws); // the Figure pane is there once a figure is looked at
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1280, height: 800 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await openFigurePane(page);
    const settle = () => page.waitForTimeout(900); // the panels' slide
    const shot = async (name: string) => {
      if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-${name}.png`) });
    };
    const size = async (width: number) => {
      await page.setViewportSize({ width, height: 800 });
      await settle();
    };
    const slim = (b: Box) => b.w <= 40;

    for (const width of [1280, 879, 720, 480]) {
      await size(width);
      await shot(`open-${width}`);
      const c = await cards(page);
      if (width === 1280)
        assert.ok(
          !slim(c.files) && !slim(c.figure) && !slim(c.workspace),
          `at 1280 every panel docked as before (${JSON.stringify(c)})`,
        );
      assert.ok(
        c.script.w >= MAIN - 0.5 || (slim(c.files) && slim(c.figure) && slim(c.workspace)),
        `at ${width} the script keeps ${MAIN} px, or every side panel is a slim bar (${JSON.stringify(c)})`,
      );
      assert.deepEqual(overlaps([c.files, c.bay, c.workspace]), [], `at ${width} no panel covers another in the row`);
      assert.deepEqual(overlaps([c.script, c.figure]), [], `at ${width} the Figure doesn't cover the script`);
      assert.ok(c.workspace.x + c.workspace.w <= width + 0.5, `at ${width} the Workspace ends inside the window`);
    }

    // 720: a folded panel opened again lies over the script, which keeps its width; a click in the script folds it
    await size(720);
    let c = await cards(page);
    assert.ok(slim(c.workspace), "at 720 the Workspace is folded");
    await page.getByRole("button", { name: "Show Workspace" }).click();
    await settle();
    const over = await box(page, '.panel[aria-label="Workspace"] > .panel-inner');
    const now = await cards(page);
    assert.ok(
      over.w >= 290 && over.x < now.script.x + now.script.w,
      `the Workspace card lies over the script (${JSON.stringify(over)})`,
    );
    assert.equal(now.script.w, c.script.w, "the script isn't squeezed");
    await shot("overlay-720");
    await page
      .locator(".cm-line")
      .last()
      .click({ position: { x: 8, y: 4 } }); // in the script, beside the card
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "a click in the script folds it again");
    // its key (Ctrl Alt B) opens it the same way, and again folds it
    await page.keyboard.press("Control+Alt+KeyB");
    await settle();
    assert.equal(
      await page.locator('.panel.overlay[aria-label="Workspace"]').count(),
      1,
      "Ctrl Alt B: over the script",
    );
    await page.keyboard.press("Control+Alt+KeyB");
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "Ctrl Alt B again: folded");

    // focus mode at 480: every panel a slim bar, the script takes the rest
    await size(480);
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("Control+Shift+KeyF");
    await settle();
    await shot("focus-480");
    c = await cards(page);
    assert.ok(slim(c.files) && slim(c.figure) && slim(c.workspace), "focus mode at 480: every side panel folded");
    await page.keyboard.press("Control+Shift+KeyF");
    await settle();

    // wide again: the layout the user had, every panel docked
    await size(1280);
    c = await cards(page);
    assert.ok(!slim(c.files) && !slim(c.figure) && !slim(c.workspace), "wide again, every panel docked");

    // the Figure widened to 440 px: at 1280 one side card folds. A look at it at 480 put away with Esc
    // leaves that layout as it was when the window widens (QA K3); the Figure opened over the script at 480 stays
    // inside the window and leaves some of the script showing (QA K1: it started 13 px left of the window)
    await page.evaluate(() => localStorage.setItem("julix.figure", "440"));
    await page.reload();
    await page.locator(".cm-content").waitFor();
    await openFigurePane(page);
    await settle();
    c = await cards(page);
    const at1280 = { files: slim(c.files), figure: slim(c.figure), workspace: slim(c.workspace) };
    assert.ok(
      !at1280.figure && at1280.files !== at1280.workspace,
      `a 440 px Figure at 1280: Files or the Workspace folds (${JSON.stringify(at1280)})`,
    );
    const folded = at1280.files ? "Files" : "Workspace";
    await size(480);
    await page.getByRole("button", { name: `Show ${folded}` }).click();
    await settle();
    assert.equal(
      await page.locator(`.panel.overlay[aria-label="${folded}"]`).count(),
      1,
      `${folded} lies over the script`,
    );
    await page.keyboard.press("Escape");
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "Esc folds it");
    await page.locator(".panel.figp .panel-slim").click();
    await settle();
    assert.equal(await page.locator(".panel.figp.overlay").count(), 1, "the Figure lies over the script");
    const fig = await box(page, ".panel.figp > .panel-inner");
    c = await cards(page);
    await shot("figure-480");
    assert.ok(fig.x >= 0, `the Figure's card inside the window (${JSON.stringify(fig)})`);
    assert.ok(
      fig.x >= c.script.x + 40,
      `some of the script still shows (card ${JSON.stringify(fig)}, script ${JSON.stringify(c.script)})`,
    );
    await page.keyboard.press("Escape");
    await settle();
    assert.equal(await page.locator(".panel.overlay").count(), 0, "Esc folds the Figure");
    await size(1280);
    c = await cards(page);
    assert.deepEqual(
      { files: slim(c.files), figure: slim(c.figure), workspace: slim(c.workspace) },
      at1280,
      "wide again after the looks: the same layout",
    );
  } finally {
    await app.close();
  }
});

test("the Board at 480 px: between Files' and the Workspace's slim bars, fewer columns, nothing past the window", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-narrow-board-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 1, "a.jl");
  seedBoard(ws, "b", {
    name: "Compare damping",
    columns: 6,
    cards: [figure("f", "a.jl", 1), variable("v", "x", { size: "XL" }), variable("w", "y")],
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 480, height: 800 } });
    await boardKey(page).click();
    await page.waitForTimeout(900);
    assert.equal(await onBoard(page), true);
    const layer = ".board-layer-board";
    const files = await box(page, `${layer} .panel[aria-label="Files"]`);
    const bay = await box(page, `${layer} .mid.bay`);
    const workspace = await box(page, `${layer} .panel[aria-label="Workspace"]`);
    assert.ok(files.w <= 40 && workspace.w <= 40, "Files and the Workspace are slim bars");
    assert.ok(bay.x >= files.x + files.w - 0.5 && bay.x + bay.w <= workspace.x + 0.5, "the Board between them");
    assert.ok(workspace.x + workspace.w <= 480 + 0.5, "nothing past the window");
    const cols = await page
      .locator(`${layer} .board-grid`)
      .evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
    assert.ok(cols < 6 && cols >= 2, `fewer columns than the Board's 6 (${cols})`);
    const cells = await page
      .locator(`${layer} .board-cell`)
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
    const grid = await box(page, `${layer} .board-grid`);
    for (const r of cells) assert.ok(r <= grid.x + grid.w + 0.5, "every card inside the Board");
    const head = await box(page, `${layer} .board-head`);
    const more = await box(page, `${layer} .board-head .tools`);
    assert.ok(more.x + more.w <= head.x + head.w + 0.5, "the head's keys in view");
    if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, "julix-board-480.png") });
    await page.keyboard.press("Alt+KeyB");
    await page.waitForTimeout(900);
    assert.equal(await onBoard(page), false);
  } finally {
    await app.close();
  }
});
