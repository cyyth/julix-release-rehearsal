// End to end in a browser: the bar in a narrow window (the owner's choice 2026-12-08, option B, icons only; the kit's
// useBarFit). At 720, 560 and 480 px, in a Paperboat window (its window keys), every key of the bar is inside it and the
// bar never takes the page past the window; the menus are one Menu key that Alt opens, and an icon-only key names
// itself in the kit's tooltip. At 1280 px the full bar. Needs the built page (npm run build) and a Chrome or Chromium:
// set CHROME, or have one where Linux or macOS keeps it. Skipped without either. PB_SHOTS=<dir> saves the screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { PAPERBOAT_WINDOW, skip, startApp } from "./browser.ts";
import { tempDir } from "./helpers.ts";

/** The bar's keys in view past its inner edge or the window's (the window keys over their room); how far the bar takes the page past the window. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".win > .bar")!,
      r = bar.getBoundingClientRect(),
      s = getComputedStyle(bar);
    const edge = Math.min(r.right - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight), innerWidth) + 0.5;
    const keys = [
      ...bar.querySelectorAll<HTMLElement>("button, .window-keys-room"),
      ...document.querySelectorAll<HTMLElement>(".window-keys button"),
    ].filter((k) => k.checkVisibility());
    const past = keys
      .filter((k) => k.getBoundingClientRect().right > edge)
      .map((k) => k.getAttribute("aria-label") || k.className);
    const parts = [...bar.querySelectorAll<HTMLElement>(":scope > *, :scope > .bend > *")].map(
      (e) => e.getBoundingClientRect().right,
    );
    return {
      past,
      over: Math.max(
        0,
        bar.scrollWidth - bar.clientWidth,
        Math.ceil(Math.max(r.right, ...parts) - document.documentElement.clientWidth),
      ),
      fit: bar.dataset.fit ?? "",
    };
  });

test("narrow windows: the bar's keys show their icons only and every one is in the bar, at 720, 560 and 480 px", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-topbar-");
  const ws = path.join(tmp, "pendulum");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "fit.jl"), "x = 1\ny = 2\n");
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const ctx = await app.browser.newContext({ viewport: { width: 1280, height: 640 }, colorScheme: "light" });
    await ctx.addInitScript(PAPERBOAT_WINDOW);
    const page = await ctx.newPage();
    await page.goto(app.url);
    await page
      .getByRole("treeitem", { name: /fit\.jl/ })
      .first()
      .click();
    await page.locator(".cm-content").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const shot = async (name: string, height = 64) => {
      if (process.env.PB_SHOTS)
        await page.screenshot({
          path: path.join(process.env.PB_SHOTS, `julix-topbar-${name}.png`),
          clip: { x: 0, y: 0, width: page.viewportSize()!.width, height },
        });
    };
    await page.waitForTimeout(4000); // every transition done: the PR's wide screenshots compare pixel for pixel
    await shot("1280");
    assert.deepEqual(await measure(page), { past: [], over: 0, fit: "" }, "at 1280 the full bar");

    for (const width of [720, 560, 480]) {
      await page.setViewportSize({ width, height: 640 });
      await page.waitForTimeout(900);
      await shot(`${width}`);
      const m = await measure(page);
      assert.deepEqual(m.past, [], `at ${width} every key is inside the bar (${m.fit})`);
      assert.equal(m.over, 0, `at ${width} the bar takes the page no wider than the window`);
    }

    // the tooltips: the Panels key's name in the kit's tooltip, no native title; the well names its folder
    await page.setViewportSize({ width: 720, height: 640 });
    await page.waitForTimeout(600);
    const panels = page.getByRole("button", { name: "Panels: show or hide" });
    assert.equal(await panels.getAttribute("title"), null, "no native title");
    await panels.hover();
    await page.waitForFunction(() => document.querySelector(".bar-tip")?.textContent === "Panels: show or hide", null, {
      timeout: 3000,
    });
    await page.waitForTimeout(400); // its fade in
    await shot("720-tip", 110);
    await page.locator(".win > .bar .ws-well").hover();
    await page.waitForFunction(
      () => document.querySelector(".bar-tip")?.textContent?.startsWith("Folder: pendulum"),
      null,
      { timeout: 3000 },
    );

    // the menus are one Menu key; Alt opens it, and so does F10 while no run is paused (its Step over then)
    await page.mouse.move(300, 400);
    await page.keyboard.press("Alt");
    await page.locator('.pop-float .menu[aria-label="Menu"]').waitFor({ timeout: 3000 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("F10");
    await page.locator('.pop-float .menu[aria-label="Menu"]').waitFor({ timeout: 3000 });
    await page.keyboard.press("Escape");

    // wide again: the full bar
    await page.setViewportSize({ width: 1280, height: 640 });
    await page.waitForTimeout(600);
    assert.deepEqual(await measure(page), { past: [], over: 0, fit: "" });
    assert.ok(await page.getByRole("menuitem", { name: "File" }).isVisible());
  } finally {
    await app.close();
  }
});
