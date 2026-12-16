// The Figure keeps no more than the script leaves it (julix#148): dragged wide in a wide window, then the window
// narrows, the script keeps its 320 px minimum and the Figure gives way (the width kept comes back when the window
// widens). Needs the built page (npm run build) and a Chrome, as figurePane.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { hearServer, plotted } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const wide = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((e) => Math.round(e.getBoundingClientRect().width));

test("the window narrows: the script keeps 320 px and the Figure gives way", { skip, timeout: 120_000 }, async () => {
  const tmp = tempDir("julix-fignarrow-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1440, height: 860 }, go: false });
    await page.addInitScript(() => {
      if (!localStorage.getItem("julix.figure")) localStorage.setItem("julix.figure", "526");
    });
    await hearServer(page);
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await plotted(page, ws, "r1", 1);
    await page.locator(".panel.figp:not(.away)").waitFor();
    await page.waitForTimeout(700);
    assert.equal(await wide(page, ".panel.figp"), 526, "the Figure as dragged");
    await page.setViewportSize({ width: 1200, height: 780 });
    await page.waitForTimeout(900);
    const script = await wide(page, '.panel[aria-label="Script"]');
    assert.ok(
      script >= 320,
      `the script keeps its minimum (${script} px; the Figure ${await wide(page, ".panel.figp")} px)`,
    );
    for (const w of [1000, 800]) {
      await page.setViewportSize({ width: w, height: 780 });
      await page.waitForTimeout(900);
      const s = await wide(page, '.panel[aria-label="Script"]');
      assert.ok(
        s >= 320,
        `${w} px wide: the script keeps its minimum (${s} px; the Figure ${await wide(page, ".panel.figp")} px)`,
      );
    }
    await page.setViewportSize({ width: 1440, height: 860 });
    await page.waitForTimeout(900);
    assert.equal(await wide(page, ".panel.figp"), 526, "the window wide again: the Figure's width is back");
  } finally {
    await app.close();
  }
});
