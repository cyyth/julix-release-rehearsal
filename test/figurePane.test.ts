// End to end in a browser: the Figure pane is there only when there is a figure to look at (julix#224, the Figure
// board plan's stage 3). A fresh folder has none (no pane, no slim bar, the script has the room); a run that plots opens
// it; a figure's card, or a "→ figure n" link in the Console, opens it on that figure; the selected card clicked again
// is deselected and closes it; its Hide key takes it away until the next run that plots. It slides on the kit's own
// panel slide, and with reduced motion asked for there is none. The run is the news the server sends when one ends
// (test/figurePage.ts): no Julia. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one
// where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { card, figuresTab, hearServer, plotted, seedFigures, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const SLIDE = 700; // the pane's slide (the kit's --slide, 560 ms), and a little more
const width = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((e) => e.getBoundingClientRect().width);
const figureWidth = (page: Page) => width(page, ".panel.figp");
const scriptWidth = (page: Page) => width(page, '.panel[aria-label="Script"]');
const named = (page: Page, name: RegExp) => page.locator(".panel.figp").getByText(name, { exact: false });
/** Waits out the slide, then says how wide the pane and the script are. */
const settled = async (page: Page) => {
  await page.waitForTimeout(SLIDE);
  return { figure: await figureWidth(page), script: await scriptWidth(page) };
};
const away = async (page: Page, why: string) => {
  const w = await settled(page);
  assert.equal(w.figure, 0, `${why}: the pane takes no room (no slim bar)`);
  assert.equal(await page.locator(".panel.figp.away").count(), 1, `${why}: the pane is away`);
  assert.equal(await page.getByRole("separator", { name: "Figure width" }).count(), 0, `${why}: no gutter`);
  assert.equal(await page.getByRole("button", { name: /Show Figure/ }).count(), 0, `${why}: no slim bar to show it`);
  assert.equal(await page.getByRole("button", { name: /Hide Figure/ }).count(), 0, `${why}: nothing to hide`);
  return w;
};
const shows = async (page: Page, figure: number, why: string) => {
  await page.locator(".panel.figp:not(.away)").waitFor();
  const w = await settled(page);
  assert.ok(w.figure > 300, `${why}: the pane is there (${w.figure} px)`);
  assert.equal(await page.getByRole("button", { name: /^Hide Figure/ }).count(), 1, `${why}: its Hide key`);
  await named(page, new RegExp(`^Figure ${figure}$`))
    .first()
    .waitFor();
  return w;
};

test("the Figure pane is there only when there is a figure: a run that plots, a card, a link; away with Hide or the card again", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-figpane-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();

    // a fresh folder: no pane, and the script has the room
    const fresh = await away(page, "a fresh folder");
    const view = await page.locator(".mid.bay").evaluate((e) => e.getBoundingClientRect().width);
    assert.ok(fresh.script > view - 40, `the script has the room (${fresh.script} of ${view} px)`);
    assert.equal(await page.getByText("No figure yet").isVisible(), false, "no empty pane saying so");

    // a run that plots two figures: the pane appears, on the run's last
    await plotted(page, ws, "r1", 2);
    const first = await shows(page, 2, "after a run that plots");
    assert.ok(first.script < fresh.script - 300, `the pane takes its room from the script (${first.script})`);
    await figuresTab(page).click();
    assert.match((await card(page, 2).getAttribute("class")) ?? "", /\bon\b/, "its card is the highlighted one");
    assert.doesNotMatch((await card(page, 1).getAttribute("class")) ?? "", /\bon\b/, "the other is not");

    // Hide takes it away, and the card is no longer highlighted
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    const hidden = await away(page, "Hide");
    assert.ok(Math.abs(hidden.script - fresh.script) < 1, "the script has the room again");
    assert.equal(await page.locator(".frow.on").count(), 0, "no card is highlighted");

    // a card opens it, on that figure; the same card again deselects it and closes the pane
    await card(page, 1).click();
    await shows(page, 1, "a card clicked");
    assert.match((await card(page, 1).getAttribute("class")) ?? "", /\bon\b/);
    await card(page, 1).click();
    const closed = await away(page, "the selected card clicked again");
    assert.ok(Math.abs(closed.script - fresh.script) < 1, "the script takes the room");
    assert.equal(await page.locator(".frow.on").count(), 0, "the card is deselected");

    // another card opens it again; a card while it shows changes the figure and keeps it
    await card(page, 2).click();
    await shows(page, 2, "another card");
    await card(page, 1).click();
    await shows(page, 1, "a card while the pane shows");
    assert.equal(await page.locator(".frow.on").count(), 1, "one card is highlighted");

    // the Console's "→ figure n" link opens it
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    await away(page, "Hide again");
    await page.getByRole("button", { name: "→ figure 2" }).click();
    await shows(page, 2, "a Console link");

    // its key (Ctrl Alt F) takes it away and brings it back, on the figure last shown
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("Control+Alt+KeyF");
    await away(page, "Ctrl Alt F");
    await page.keyboard.press("Control+Alt+KeyF");
    await shows(page, 2, "Ctrl Alt F again");

    // Hide keeps it away until the next run that plots: news of the same run again doesn't bring it back
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    await away(page, "Hide before a run");
    await serverSays(page, {
      type: "run",
      run: {
        id: "r1",
        kind: "file",
        source: "a.jl",
        line: 1,
        code: "plot()",
        state: "done",
        outputs: [{ type: "figure", n: 1, mime: "image/svg+xml" }],
      },
    });
    await away(page, "news of a run that plotted before");
    await plotted(page, ws, "r2", 1);
    await shows(page, 1, "the next run that plots");
    assert.match(await named(page, /a\.jl/).first().innerText(), /a\.jl/, "the script it came from");

    // a page loaded with figures on disk has none shown until one is looked at
    await page.reload();
    await page.locator(".cm-content").waitFor();
    await away(page, "a page that loads with figures kept");
    await figuresTab(page).click();
    assert.equal(await page.locator(".frow").count(), 3, "the three figures are cards");
    await card(page, 1).click();
    await shows(page, 1, "a card after a reload");

    // a window too narrow for it: away it leaves no slim bar; a card opens it over the script (the kit's panel fit)
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    await page.setViewportSize({ width: 480, height: 860 });
    await away(page, "a narrow window");
    await page.getByRole("button", { name: "Show Workspace" }).click(); // its card lies over the script
    await card(page, 1).click();
    await page.locator(".panel.figp.overlay").waitFor();
    assert.ok((await settled(page)).figure > 0, "a narrow window: the card opens it over the script");
    await page.locator(".panel.figp > .panel-inner").focus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(SLIDE);
    assert.equal(await page.locator(".panel.figp.overlay").count(), 0, "Esc folds it to its slim bar");
    assert.equal(await page.getByRole("button", { name: /Show Figure/ }).count(), 1, "which is there while it is open");
  } finally {
    await app.close();
  }
});

test("the Figure pane appears and goes away on the kit's panel slide, and at once with reduced motion", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-figmotion-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    const slide = () =>
      page.evaluate(() => {
        const t = (s: string) => getComputedStyle(document.querySelector(s) as Element).transitionDuration;
        return { pane: t(".panel.figp"), split: t(".split.top > .split-pane:last-child"), gutter: t(".split-handle") };
      });
    // the kit's --slide: 560 ms on the pane, its wrapper and the gutter; the delayed visibility closes after it
    const on = await slide();
    assert.match(on.pane, /^0\.56s/, `away: the pane's width slides on --slide (${on.pane})`);
    assert.match(on.split, /^0\.56s/, `the wrapper slides with it (${on.split})`);
    assert.match(on.gutter, /^0\.56s/, `the gutter too (${on.gutter})`);
    await figuresTab(page).click();
    await card(page, 1).click();
    await page.locator(".panel.figp:not(.away)").waitFor();
    assert.equal((await slide()).pane, "0.56s", "shown: the pane slides on --slide");
    // mid-slide the pane is part way: it moves, it doesn't jump
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    await page.waitForTimeout(250);
    const mid = await figureWidth(page);
    assert.ok(mid > 0 && mid < 500, `going away it is part way after 250 ms (${mid} px)`);
    await page.waitForTimeout(SLIDE);

    // reduced motion: every duration 0, and the pane is there as soon as it is asked for
    await page.emulateMedia({ reducedMotion: "reduce" });
    const still = await slide();
    for (const [part, d] of Object.entries(still))
      assert.ok(
        d.split(", ").every((x) => x === "0s"),
        `reduced motion: the ${part} is at once (${d})`,
      );
    await card(page, 1).click();
    await page.locator(".panel.figp:not(.away)").waitFor();
    assert.ok((await figureWidth(page)) > 300, "reduced motion: the pane is there at once");
    await page.getByRole("button", { name: /^Hide Figure/ }).click();
    await page.waitForTimeout(50);
    assert.equal(await figureWidth(page), 0, "reduced motion: and gone at once");
  } finally {
    await app.close();
  }
});
