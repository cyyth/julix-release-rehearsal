// End to end in a browser: pins and splitting on a Board (julix#224, the Figure board plan's stage 7). A card follows
// each run until its pin is pressed: then it keeps the run it shows (a copy beside the Board's file, which outlives the
// run's figures), its caption saying so, until it is unpinned. A figure's card with several plots splits from its ⋯
// into one card per plot, in its place, the pin carried; the note's Undo puts the figure's card back. A card whose
// variable or figure is gone stays, greyed, saying why, and fills again when it comes back. No Julia: the variables
// and runs are the news and files a session leaves (test/figurePage.ts, test/boardPage.ts). Needs the built page (npm
// run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it. Skipped without either.
// PB_SHOTS=<dir> saves screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, cardOn, figure, onDisk, seedBoard, variable, variablesSay } from "./boardPage.ts";
import { hearServer, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const GLIDE = 450; // the switch's --glide (300 ms), and a little more
const FIGURE = "application/vnd.paperboat.figure+json";
const THETA = { name: "θ", type: "Vector{Float64}", summary: "6-element Vector{Float64}" };
const shot = async (page: Page, name: string) => {
  if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-pins-${name}.png`) });
};

/** A run of a.jl that left one JulixPlot figure, `scene` (test/fixtures/scenes/): fields has two plots, lines one. */
function seedScene(ws: string, run: string, scene: "fields" | "lines", started: string) {
  const dir = path.join(ws, ".julix", "figures", run);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "fixtures/scenes", `${scene}.json`), path.join(dir, "1.json"));
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify({ id: run, kind: "file", source: "a.jl", started }));
}
/** The news of that run ending, as the server sends it. */
const ran = (page: Page, run: string, started: string) =>
  serverSays(page, {
    type: "run",
    run: {
      id: run,
      kind: "file",
      source: "a.jl",
      line: 1,
      code: "plot()",
      state: "done",
      started,
      outputs: [{ type: "figure", n: 1, mime: FIGURE }],
    },
  });

const R1 = "2026-12-14T09:02:00.000Z",
  R2 = "2026-12-14T10:17:00.000Z";
/** A folder with a script, a run whose figure has two plots, and a Board of `cards`. */
function folder(tmp: string, cards = [figure("f1", "a.jl", 1), variable("v1", "θ")]) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedScene(ws, "r1", "fields", R1);
  seedBoard(ws, "compare", { name: "Compare", columns: 6, cards });
  return ws;
}
const pinData = (ws: string, id: string) => path.join(ws, ".julix", "boards", "compare", `${id}.json`);
/** The plots drawn in a card. */
const plotsIn = (page: Page, name: string) => cardOn(page, name).locator(".pb-plot2d").count();
async function plotsAre(page: Page, name: string, n: number, why: string) {
  for (let i = 0; i < 100 && (await plotsIn(page, name)) !== n; i++) await page.waitForTimeout(50);
  assert.equal(await plotsIn(page, name), n, why);
}
/** A card's own key (its pin, its ⋯), shown on hover. */
async function key(page: Page, card: string, name: RegExp) {
  await cardOn(page, card).hover();
  return cardOn(page, card).getByRole("button", { name });
}

async function withApp(
  name: string,
  run: (page: Page, ws: string, call: (m: string, p: string, b?: unknown) => Promise<unknown>) => Promise<void>,
  cards?: Parameters<typeof folder>[1],
) {
  const tmp = tempDir(`julix-pins-${name}-`);
  const ws = folder(tmp, cards);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  let values: unknown = { kind: "vector", values: [1, 0.8, 0.3, -0.2, -0.6, -0.7] };
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) => r.fulfill({ json: values }));
    (page as Page & { setValues: (v: unknown) => void }).setValues = (v) => {
      values = v;
    };
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, [THETA]);
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    await run(page, ws, (m, p, b) => app.call(m, p, b));
  } finally {
    await app.close();
  }
}
const setValues = (page: Page, v: unknown) => (page as Page & { setValues: (v: unknown) => void }).setValues(v);

test(
  "pin, then run again: a pinned card keeps its run, its copy kept beside the Board; unpinned, it follows again",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("pin", async (page, ws, call) => {
      await plotsAre(page, "Figure 1", 2, "the run's figure: two plots");
      await cardOn(page, "θ").locator("table.values-table").waitFor();

      // the figure's pin: the card keeps run r1, its copy beside the Board's file
      await (await key(page, "Figure 1", /^Pin Figure 1/)).click();
      const pinned = await onDisk(ws, "compare", (b) => !!b.cards[0].pinned, "the figure's card pinned");
      assert.equal(pinned.cards[0].pinned, R1, "pinned to the run it shows (when it started)");
      const copy = JSON.parse(fs.readFileSync(pinData(ws, "f1"), "utf8"));
      assert.deepEqual([copy.kind, copy.run, copy.n, copy.mime, copy.time], ["figure", "r1", 1, FIGURE, R1]);
      assert.ok(copy.scene?.scene, "the figure's scene is kept");
      const pin = await key(page, "Figure 1", /unpin Figure 1/);
      assert.equal(await pin.getAttribute("aria-pressed"), "true", "the pin is held down");
      await cardOn(page, "Figure 1").locator("figcaption .board-pinned").waitFor();

      // the variable's pin: its values as they are now
      await (await key(page, "θ", /^Pin θ/)).click();
      await onDisk(ws, "compare", (b) => !!b.cards[1].pinned, "θ's card pinned");
      const theta = JSON.parse(fs.readFileSync(pinData(ws, "v1"), "utf8"));
      assert.deepEqual(theta.values, { kind: "vector", values: [1, 0.8, 0.3, -0.2, -0.6, -0.7] });
      assert.equal(theta.name, "θ");
      await shot(page, "pinned");

      // run again: a figure of one plot, θ now a number; the run's own figures cleared
      seedScene(ws, "r2", "lines", R2);
      await call("POST", "/api/figures/remove", { run: "r1" });
      setValues(page, { kind: "scalar", value: 42, text: "42.0" }); // as Julia shows it
      await ran(page, "r2", R2);
      await variablesSay(page, [{ ...THETA, type: "Float64", summary: "42.0" }]);
      await page.waitForTimeout(600);
      await plotsAre(page, "Figure 1", 2, "pinned: still the run it keeps, after r1's figures were cleared");
      assert.match(await cardOn(page, "θ").locator("figcaption").innerText(), /Vector\{Float64\} · pinned/);
      assert.deepEqual(
        await cardOn(page, "θ").locator("table.values-table tbody td").allInnerTexts(),
        ["1.0", "0.8", "0.3", "-0.2", "-0.6", "-0.7"],
        "θ as its pinned run left it, its values",
      );
      await shot(page, "run-again");

      // unpinned: the figure follows the script again (the new run's one plot), its copy gone
      await (await key(page, "Figure 1", /unpin Figure 1/)).click();
      await onDisk(ws, "compare", (b) => !b.cards[0].pinned, "the figure's card live again");
      await plotsAre(page, "Figure 1", 1, "live: the latest run's figure");
      assert.equal(fs.existsSync(pinData(ws, "f1")), false, "its copy is forgotten");
      await (await key(page, "θ", /unpin θ/)).click();
      await onDisk(ws, "compare", (b) => !b.cards[1].pinned, "θ's card live again");
      await cardOn(page, "θ").getByText("42.0", { exact: true }).waitFor();
    }),
);

test(
  "split, then Undo: one card per plot in the figure's place, the pin carried; Undo puts the figure back",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp(
      "split",
      async (page, ws) => {
        await plotsAre(page, "Figure 1", 2, "the figure: two plots");
        // a variable has no Split; a figure's ⋯ offers it, with how many cards it makes
        await (await key(page, "θ", /More on θ/)).click();
        assert.equal(await page.getByRole("menuitem", { name: /Split into separate plots/ }).count(), 0);
        await page.keyboard.press("Escape");
        await (await key(page, "Figure 1", /^Pin Figure 1/)).click();
        await onDisk(ws, "compare", (b) => b.cards[0].pinned === R1, "pinned first");
        await (await key(page, "Figure 1", /More on Figure 1/)).click();
        const split = page.getByRole("menuitem", { name: /Split into separate plots/ });
        assert.match(await split.innerText(), /2 cards/);
        await split.click();

        // two plot cards where the figure was, first in the file; each pinned to the same run, its copy beside it
        const after = await onDisk(ws, "compare", (b) => b.cards[0].kind === "plot", "split in the file");
        assert.deepEqual(
          after.cards.map((c) => [c.kind, c.plot, c.pinned, c.at]),
          [
            ["plot", 1, R1, [0, 0]],
            ["plot", 2, R1, [2, 0]],
            ["variable", undefined, undefined, [0, 2]],
          ],
        );
        const [p1, p2] = after.cards;
        for (const p of [p1, p2]) assert.equal(JSON.parse(fs.readFileSync(pinData(ws, p.id), "utf8")).run, "r1");
        assert.equal(fs.existsSync(pinData(ws, "f1")), false, "the figure's copy went with its card");
        await cardOn(page, "fields").waitFor(); // named after its plot
        assert.match(await cardOn(page, "fields").locator("figcaption").innerText(), /Figure 1 · 1 of 2/);
        await cardOn(page, "Figure 1 · plot 2").waitFor(); // a plot with no title
        assert.match(await cardOn(page, "Figure 1 · plot 2").locator("figcaption").innerText(), /Figure 1 · 2 of 2/);
        await plotsAre(page, "fields", 1, "one plot each");
        await plotsAre(page, "Figure 1 · plot 2", 1, "one plot each");
        assert.equal(
          (await cardOn(page, "fields").locator(".pb-colorbar, .fig-colorbar-cell").count()) > 0,
          true,
          "its colour bar with it",
        );
        await shot(page, "split");

        // Undo: the figure's card back where it was, pinned as it was, its copy back
        await page
          .locator(".toast", { hasText: "Figure 1 split into 2 plots" })
          .getByRole("button", { name: "Undo" })
          .click();
        const back = await onDisk(ws, "compare", (b) => b.cards[0]?.kind === "figure", "the figure back in the file");
        assert.deepEqual(
          back.cards.map((c) => [c.id, c.kind, c.pinned]),
          [
            ["f1", "figure", R1],
            ["v1", "variable", undefined],
          ],
        );
        for (let i = 0; i < 100 && !fs.existsSync(pinData(ws, "f1")); i++) await page.waitForTimeout(50);
        assert.equal(JSON.parse(fs.readFileSync(pinData(ws, "f1"), "utf8")).run, "r1", "its copy is back");
        for (let i = 0; i < 100 && fs.existsSync(pinData(ws, p1.id)); i++) await page.waitForTimeout(50);
        assert.equal(fs.existsSync(pinData(ws, p1.id)), false, "the plots' copies are gone");
        await plotsAre(page, "Figure 1", 2, "the whole figure again");
        assert.equal(await cardOn(page, "fields").count(), 0);
      },
      [figure("f1", "a.jl", 1, { at: [0, 0] }), variable("v1", "θ", { at: [0, 2] })],
    ),
);

test(
  "a variable cleared and made again, a figure cleared and plotted again: greyed saying why, then filled",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("gone", async (page, ws, call) => {
      await cardOn(page, "θ").locator("table.values-table").waitFor();
      // cleared: the card stays, greyed, saying why; nothing to pin
      await variablesSay(page, []);
      const gone = cardOn(page, "θ").locator(".instrument.pb-board-gone");
      await gone.waitFor();
      assert.match(await gone.innerText(), /θ is gone: cleared, or not made by the last run/);
      assert.equal(await gone.evaluate((e) => getComputedStyle(e).filter), "grayscale(1)", "greyed");
      assert.equal(await (await key(page, "θ", /Nothing to pin/)).isDisabled(), true);
      // made again: filled
      await variablesSay(page, [THETA]);
      await cardOn(page, "θ").locator("table.values-table").waitFor();
      assert.equal(await cardOn(page, "θ").locator(".pb-board-gone").count(), 0, "no longer greyed");

      // the run's figures cleared: the figure's card greyed, saying why; plotted again, filled
      await plotsAre(page, "Figure 1", 2, "drawn");
      await call("POST", "/api/figures/remove", { run: "r1" });
      await serverSays(page, { type: "figures" });
      const fig = cardOn(page, "Figure 1").locator(".instrument.pb-board-gone");
      await fig.waitFor();
      assert.match(await fig.innerText(), /No figures from a\.jl/);
      await shot(page, "gone");
      seedScene(ws, "r2", "fields", R2);
      await ran(page, "r2", R2);
      await plotsAre(page, "Figure 1", 2, "filled again by the new run");
      assert.equal(await cardOn(page, "Figure 1").locator(".pb-board-gone").count(), 0);
    }),
);
