// End to end in a browser: one run dock, whichever view shows (julix#277, after julix#273). The Board's key (Alt B) swaps
// the script's view for the Board's, and each view drew a run dock with a state of its own, the Board's measured while
// its view was still scaled in the cross-fade and left off the bay's edge: after a switch the dock on show was a
// finished run's notch (a check mark and "0.1 s") that would not open, with no Run, Interrupt or Restart. Switching
// Board and editor several times, during a run and after one, leaves the full dock each time: it opens on hover, on
// Ctrl . and on a click of its key, with the keys the state has (Interrupt while a run goes, Run when it is over), and the
// run's time goes on counting in it. No Julia: the run routes are answered here and the runs are the news the server
// sends. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, figure, GLIDE, onBoard, seedBoard } from "./boardPage.ts";
import { hearServer, seedFigures, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const run = (state: string, ms?: number) => ({
  id: "r9",
  kind: "file",
  source: "a.jl",
  line: 1,
  code: "x = 1",
  state,
  started: new Date(Date.now() - (ms ?? 0)).toISOString(),
  ms,
  outputs: [],
});

/** The dock on show (the other, under the inert view, is not what a person can reach), with its key at the bay's bottom
 *  edge: not left where the cross-fade found the bay. */
async function theDock(page: Page): Promise<Locator> {
  const docks = page.locator(".board-layer:not([inert]) .notch");
  assert.equal(await docks.count(), 1, "one dock on show");
  const dock = docks.first();
  const where = await dock.evaluate((el) => {
    const bay = el.closest(".bay"),
      peek = el.querySelector(".notch-peek")!.getBoundingClientRect(),
      b = bay!.getBoundingClientRect();
    return { board: !!el.closest(".board-layer-board"), off: Math.abs(peek.bottom - b.bottom) };
  });
  assert.equal(where.board, await onBoard(page), "the dock is in the view on show");
  assert.ok(where.off <= 2, `the dock sits on its bay's edge (${where.off} px off)`);
  return dock;
}

/** Every dock drawn is one state: all open or all closed. */
const agree = async (page: Page, why: string) => {
  const open = await page.locator(".notch").evaluateAll((all) => all.map((n) => n.hasAttribute("data-open")));
  assert.ok(
    open.every((o) => o === open[0]),
    `${why}: the docks agree on open (${JSON.stringify(open)})`,
  );
};

/** The dock on show closed and left alone: the pointer off it, and the idle timer (and a run's opening) out. */
async function closed(page: Page, dock: Locator) {
  await page.mouse.move(5, 5);
  for (let i = 0; i < 12; i++) {
    await dock
      .and(page.locator(":not([data-open])"))
      .waitFor({ timeout: 6000 })
      .catch(async (e) => {
        const now = await page.evaluate(
          () =>
            `${[...document.querySelectorAll(".notch")].map((n) => `${n.closest("[inert]") ? "inert" : "shown"}:${n.hasAttribute("data-open") ? "open" : "closed"}`)} focus=${(document.activeElement as HTMLElement)?.className}`,
        );
        throw new Error(`${e.message} (${now})`);
      });
    await page.waitForTimeout(500);
    if (await dock.evaluate((el) => !el.hasAttribute("data-open"))) return;
  }
  throw new Error("the dock never rested closed");
}

/** The dock on show, opened as a person would (the pointer over its key, a click on it, Ctrl .). Its keys' names. */
async function keysOf(page: Page, how: "hover" | "key" | "ctrl"): Promise<string[]> {
  const dock = await theDock(page);
  const peek = dock.locator(".notch-peek");
  await closed(page, dock);
  if (how === "hover") await peek.hover();
  // its key clicked without the pointer: a click moves it over the key, which opens it under the click on a slow machine
  else if (how === "key") await peek.dispatchEvent("click");
  else await page.keyboard.press("Control+.");
  await dock.and(page.locator("[data-open]")).waitFor({ timeout: 3000 });
  await page.waitForTimeout(400); // the rise, then the widening
  await agree(page, how);
  return dock
    .locator(".notch-content button:not(.notch-chip)")
    .evaluateAll((bs) =>
      bs.map((b) => (b.getAttribute("aria-label") ?? b.getAttribute("title") ?? b.textContent ?? "").trim()),
    );
}

const has = (names: string[], re: RegExp, why: string) =>
  assert.ok(
    names.some((n) => re.test(n)),
    `${why}: ${JSON.stringify(names)}`,
  );

// with no Board kept (the Board's view is drawn only while it shows) and with one (both views stay drawn)
for (const kept of [false, true])
  test(`julix#277: the run dock has its keys and one state, however often the Board and the editor are switched (${kept ? "a Board kept" : "no Board kept"})`, {
    skip,
    timeout: 240_000,
  }, async () => {
    const tmp = tempDir("julix-dockswitch-");
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(ws);
    fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
    seedFigures(ws, "r1", 1, "a.jl");
    if (kept) seedBoard(ws, "b", { name: "B", columns: 6, cards: [figure("f1", "a.jl", 1, { size: "L" })] });
    const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
    try {
      const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
      await hearServer(page);
      const sent: string[] = [];
      await page.route("**/api/run", (r) => {
        sent.push("run");
        return r.fulfill({ json: run("running") });
      });
      await page.route("**/api/interrupt", (r) => {
        sent.push("interrupt");
        return r.fulfill({ json: {} });
      });
      await page.goto(app.url);
      await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
      await page.locator(".cm-content").waitFor();
      await page.locator(".notch-peek").first().waitFor();

      const toBoard = async (on: boolean) => {
        await boardKey(page).click();
        await page.waitForTimeout(GLIDE);
        assert.equal(await onBoard(page), on);
      };

      // a run that finished: the full dock in both views, however often it is switched
      await serverSays(page, { type: "run", run: run("done", 100) });
      await page.waitForTimeout(100);
      for (let i = 0; i < 4; i++) {
        const how = (["hover", "key", "ctrl"] as const)[i % 3];
        const names = await keysOf(page, how);
        has(names, /^Run a\.jl/, `after a run, ${how}, view ${i}`);
        has(names, /Restart/, `after a run, ${how}, view ${i}`);
        assert.match(await (await theDock(page)).locator(".notch-peek").innerText(), /0\.1/);
        await toBoard(i % 2 === 0);
      }

      // opened in one view, a switch by the key: it is open in the other (one state), and Esc closes it for both
      const here = await theDock(page);
      await closed(page, here);
      await page.keyboard.press("Control+.");
      await here.and(page.locator("[data-open]")).waitFor({ timeout: 3000 });
      await page.keyboard.press("Alt+KeyB");
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), true);
      const there = await theDock(page);
      await there.and(page.locator("[data-open]")).waitFor({ timeout: 3000 });
      await agree(page, "after a switch");
      await page.keyboard.press("Escape");
      await there.and(page.locator(":not([data-open])")).waitFor({ timeout: 3000 });
      await agree(page, "after Esc");
      await page.keyboard.press("Alt+KeyB");
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false);

      // a run that goes: the dock holds Interrupt in both views, and its clock goes on
      await serverSays(page, { type: "run", run: run("running", 2000) });
      for (let i = 0; i < 4; i++) {
        const names = await keysOf(page, (["ctrl", "hover", "key"] as const)[i % 3]);
        has(names, /^Interrupt/, `during a run, view ${i}`);
        has(names, /Restart/, `during a run, view ${i}`);
        assert.equal((await onBoard(page)) ? "board" : "work", i % 2 === 0 ? "work" : "board");
        await toBoard(i % 2 === 0);
      }
      // Interrupt works from the view on show
      await (await theDock(page)).locator(".notch-peek").hover();
      await (await theDock(page)).getByRole("button", { name: /^Interrupt/ }).click();
      assert.deepEqual(sent, ["interrupt"]);

      // and the run ends while the other view shows: the dock on show has the run's end, with Run again
      await serverSays(page, { type: "run", run: run("done", 3000) });
      await toBoard(!(await onBoard(page)));
      has(await keysOf(page, "hover"), /^Run a\.jl/, "the run ended in the other view");
      assert.match(await (await theDock(page)).locator(".notch-peek").innerText(), /3\.0/);
    } finally {
      await app.close();
    }
  });
