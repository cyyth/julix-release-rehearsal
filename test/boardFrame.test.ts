// End to end in a browser: the app's frame around the Board. The bar's keys (the Board key with its label, and the round
// icon keys beside it) are one height on one middle line, and in Board view the page never scrolls: when the Board is
// taller than the window only the Board's own pane scrolls, the bar and the Workspace rail stay where they are. Needs
// the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it. Skipped
// without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { type App, skip, startApp } from "./browser.ts";
import { boardKey, figure, onBoard, seedBoard, variable, variablesSay } from "./boardPage.ts";
import { hearServer, seedFigures } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

async function withApp(run: (app: App, ws: string) => Promise<void>) {
  const tmp = tempDir("julix-board-frame-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 3, "a.jl");
  seedBoard(ws, "b", {
    name: "B",
    columns: 6,
    cards: [
      figure("f1", "a.jl", 1, { size: "XL" }),
      figure("f2", "a.jl", 2, { size: "XL" }),
      figure("f3", "a.jl", 3, { size: "XL" }),
      variable("v1", "c"),
    ],
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    await run(app, ws);
  } finally {
    await app.close();
  }
}

async function open(app: App, width: number, height = 800): Promise<Page> {
  const page = await app.page({ viewport: { width, height }, go: false });
  await hearServer(page);
  await page.goto(app.url);
  await boardKey(page).waitFor();
  await variablesSay(page, [{ name: "c", type: "Float64", summary: "0.1" }]);
  return page;
}

/** The keys at the bar's right end that are visible: each one's height and middle line. */
const barKeys = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".bar .board-key, .bar .key.round")]
      .filter((k) => k.checkVisibility())
      .map((k) => {
        const r = k.getBoundingClientRect();
        return { name: k.getAttribute("aria-label") || k.textContent || "", h: r.height, mid: r.top + r.height / 2 };
      }),
  );

async function keysAreOneHeight(page: Page, where: string) {
  const keys = await barKeys(page);
  assert.ok(
    keys.some((k) => /Board/.test(k.name)),
    `${where}: the Board key is in the bar`,
  );
  assert.ok(keys.length >= 4, `${where}: the Board key and the icon keys beside it: ${JSON.stringify(keys)}`);
  for (const k of keys) {
    assert.equal(k.h, keys[0].h, `${where}: ${k.name} is ${k.h} px tall, ${keys[0].name} is ${keys[0].h}`);
    assert.ok(Math.abs(k.mid - keys[0].mid) < 0.5, `${where}: ${k.name} is on the middle line of ${keys[0].name}`);
  }
}

test(
  "the bar's keys are one height, the Board key (icon and label, or icon alone) with the round keys",
  {
    skip,
    timeout: 120_000,
  },
  () =>
    withApp(async (app) => {
      for (const width of [1440, 1280, 560]) {
        const page = await open(app, width);
        await keysAreOneHeight(page, `${width} px`);
        await boardKey(page).click();
        await page.waitForFunction(
          () => document.querySelector<HTMLElement>(".board-switch")?.dataset.board === "true",
        );
        await page.waitForTimeout(450);
        await keysAreOneHeight(page, `${width} px, in Board view`);
        await page.context().close();
      }
    }),
);

test(
  "in Board view the page never scrolls; a tall Board scrolls inside its own pane",
  {
    skip,
    timeout: 120_000,
  },
  () =>
    withApp(async (app) => {
      for (const width of [1280, 860, 480]) {
        const page = await open(app, width);
        await boardKey(page).click();
        await page.waitForFunction(
          () => document.querySelector<HTMLElement>(".board-switch")?.dataset.board === "true",
        );
        await page.waitForTimeout(450);
        assert.equal(await onBoard(page), true);
        const frame = () =>
          page.evaluate(() => {
            const d = document.documentElement;
            const rect = (s: string) => {
              const r = document.querySelector(s)?.getBoundingClientRect();
              return r && [r.top, r.left, r.width, r.height].map(Math.round).join(",");
            };
            return {
              over: [
                d.scrollHeight - d.clientHeight,
                d.scrollWidth - d.clientWidth,
                document.body.scrollHeight - innerHeight,
              ],
              y: scrollY,
              bar: rect(".win > .bar"),
              rail: rect(".board-layer-board .rail-item"),
              grid: (() => {
                const g = document.querySelector<HTMLElement>(".board-grid")!;
                return { scrolls: g.scrollHeight > g.clientHeight, top: g.scrollTop };
              })(),
            };
          });
        const before = await frame();
        assert.deepEqual(
          before.over.map((n) => Math.max(0, n)),
          [0, 0, 0],
          `${width} px: the page is as tall and wide as the window`,
        );
        assert.equal(before.grid.scrolls, true, `${width} px: three tall figures are more than the Board's pane shows`);

        // the page itself, asked to scroll, stays; the Board's pane, wheeled, scrolls inside
        await page.evaluate(() => scrollTo(0, 5000));
        assert.equal((await frame()).y, 0, `${width} px: the page does not scroll`);
        const g = page.locator(".board-grid");
        const box = (await g.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, 400);
        await page.waitForTimeout(250);
        const after = await frame();
        assert.ok(after.grid.top > 0, `${width} px: the Board's pane scrolled`);
        assert.equal(after.y, 0, `${width} px: and the page did not`);
        assert.deepEqual(
          after.over.map((n) => Math.max(0, n)),
          [0, 0, 0],
          `${width} px: still no scroll of the page`,
        );
        assert.equal(after.bar, before.bar, `${width} px: the bar stays`);
        assert.equal(after.rail, before.rail, `${width} px: the Workspace rail stays`);
        await page.context().close();
      }
    }),
);
