// The session's values and notifications at the HTTP boundary. The Julia side of the same edits runs in series.test.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { SeriesValues, SeriesEdit, Variable } from "../shared/types.ts";
import { skip, startApp } from "./browser.ts";
import {
  boardKey,
  onBoard,
  cardOn,
  cell,
  letGoAt,
  onDisk,
  out,
  row,
  seedBoard,
  variablesSay,
  workspace,
} from "./boardPage.ts";
import { bundled } from "./bundle.ts";
import { hearServer } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";
import type * as Kit from "./pbrKit.ts";

async function theme(page: Page, name: "Light" | "Dark") {
  const value = name.toLowerCase();
  await page.evaluate((next) => {
    document.documentElement.dataset.theme = next;
  }, value);
  await page.waitForFunction((next) => document.documentElement.dataset.theme === next, value);
}

async function seriesInk(page: Page) {
  const color = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--series-1").trim(),
  );
  await page.waitForFunction((target) => {
    function hasTarget(canvas: HTMLCanvasElement) {
      const context = canvas.getContext("2d");
      if (!context || !canvas.width || !canvas.height) return false;
      const sample = document.createElement("canvas");
      sample.width = sample.height = 1;
      const pixel = sample.getContext("2d");
      if (!pixel) return false;
      pixel.fillStyle = target;
      pixel.fillRect(0, 0, 1, 1);
      const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4)
        if (
          data[i + 3] > 220 &&
          Math.abs(data[i] - r) < 3 &&
          Math.abs(data[i + 1] - g) < 3 &&
          Math.abs(data[i + 2] - b) < 3
        )
          return true;
      return false;
    }
    return [...document.querySelectorAll<HTMLCanvasElement>(".series-graph canvas")].some(hasTarget);
  }, color);
  const hits = await page.locator(".series-graph canvas").evaluateAll((canvases, target) => {
    const sample = document.createElement("canvas");
    sample.width = sample.height = 1;
    const pixel = sample.getContext("2d")!;
    pixel.fillStyle = target;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    return canvases.reduce((count, element) => {
      const canvas = element as HTMLCanvasElement;
      const context = canvas.getContext("2d");
      if (!context) return count;
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 0; i < data.length; i += 4)
        if (
          data[i + 3] > 220 &&
          Math.abs(data[i] - r) < 3 &&
          Math.abs(data[i + 1] - g) < 3 &&
          Math.abs(data[i + 2] - b) < 3
        )
          count++;
      return count;
    }, 0);
  }, color);
  return { color, hits };
}

test("edit a series, drop it, pin, reload and save the pinned signal", { skip, timeout: 90000 }, async () => {
  const tmp = tempDir("series-board-"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "test", { name: "Test", columns: 6, cards: [] });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });

    await hearServer(page);
    const series: SeriesValues = {
      kind: "series",
      t: [0, 1, 2],
      channels: [{ label: "position", unit: "m", values: [0, 1, 2] }],
      meta: {
        name: "x",
        unit: "m",
        labels: ["position"],
        shape: [1],
        description: null,
        start: null,
        dt: 1,
        dtype: "f64",
        interpolation: "linear",
        events: [{ t: "1", name: "release", kind: null, value: null, note: null }],
      },
    };
    const meta = series.meta!;
    const announce = () =>
      variablesSay(page, [
        {
          name: "s",
          type: "Series{Matrix{Float64}}",
          summary: "Series",
          series: { size: [3, 1], unit: meta.unit, span: "0–2 s" },
        } as Variable,
      ]);
    const edits: SeriesEdit[] = [];
    await page.route("**/api/values?*", (r) => r.fulfill({ json: series }));
    await page.route("**/api/series", async (r) => {
      const { name, patch } = r.request().postDataJSON();
      assert.equal(name, "s");
      edits.push(patch);
      if (patch.cells) for (const [row, col, value] of patch.cells) series.channels[col - 1].values[row - 1] = value;
      else Object.assign(meta, patch);
      await announce();
      await r.fulfill({ json: {} });
    });
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await announce();
    const head = row(page, "s");
    await head.click();
    assert.match(await head.innerText(), /Series · 3 × 1 · m\s+0–2 s/);
    const panel = workspace(page);
    await panel.locator(".series-graph canvas").first().waitFor();
    await panel.getByText("release · 1 s").waitFor();
    await theme(page, "Light");
    const lightInk = await seriesInk(page);
    assert.ok(lightInk.hits > 0, `series trace uses ${lightInk.color} in light theme`);
    await theme(page, "Dark");
    const darkInk = await seriesInk(page);
    assert.notEqual(darkInk.color, lightInk.color);
    assert.ok(darkInk.hits > 0, `series trace uses ${darkInk.color} in dark theme`);
    await theme(page, "Light");
    for (const [label, value] of [
      ["Name", "distance"],
      ["Unit", "cm"],
    ]) {
      const field = panel.getByLabel(label, { exact: true });
      await field.fill(value);
      await field.press("Enter");
      await panel.locator(`input[aria-label="${label}"][value="${value}"]`).waitFor();
    }
    await panel.getByRole("radio", { name: "Hold" }).click();
    await panel.getByRole("radio", { name: "Hold", checked: true }).waitFor();
    await panel.getByRole("tab", { name: "Samples" }).click();
    const sample = panel.getByLabel("position row 2");
    await sample.fill("9.5");
    await sample.press("Enter");
    await panel.locator('input[aria-label="position row 2"][value="9.5"]').waitFor();
    assert.deepEqual(edits, [
      { name: "distance" },
      { unit: "cm" },
      { interpolation: "hold" },
      { cells: [[2, 1, 9.5]] },
    ]);
    await panel.getByRole("button", { name: "Open…" }).click();
    const grid = page.locator(".ve-grid");
    await grid.locator("tbody tr").nth(2).locator("td").nth(1).dblclick();
    await grid.locator("td input").fill("3");
    await page.keyboard.press("Enter");
    await panel.locator('input[aria-label="position row 3"][value="3"]').waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    await panel.getByRole("tab", { name: "Graph" }).click();
    await out(page, head);
    await letGoAt(page, await cell(page, 0, 0));
    await onDisk(ws, "test", (b) => b.cards[0]?.size === "M", "dropped");
    await boardKey(page).click();
    const card = cardOn(page, "s");
    await card.locator(".series-graph canvas").first().waitFor();
    await card.hover();
    await card.getByRole("button", { name: /^Pin s/ }).click();
    await onDisk(ws, "test", (b) => !!b.cards[0]?.pinned, "pinned");
    series.channels[0].values[1] = 0;
    await page.reload();
    await page.locator(".cm-content").waitFor();
    if (!(await onBoard(page))) await boardKey(page).click();
    await card.getByText("release · 1 s").waitFor();
    await page.getByRole("button", { name: "More on this Board" }).click();
    await page.getByRole("menuitem", { name: /Save board as…/ }).click();
    const where = page.getByRole("textbox", { name: "Where to save, a whole path" });
    const file = path.join(tmp, "series.pbr");
    await where.fill(file);
    await where.press("Enter");
    await page.getByText("Test saved as series.pbr").waitFor();
    const kit = await bundled<typeof Kit>("test/pbrKit.ts");
    const r = await kit.readResults(new Uint8Array(fs.readFileSync(file)));
    const signal = r.signal("distance")!;
    assert.equal(signal.interpolation, "hold");
    assert.equal(signal.unit, "cm");
    assert.deepEqual(Array.from((await r.readTable(signal.table))["distance[1]"].values as Float64Array), [0, 9.5, 3]);
    assert.equal((await r.events())[0].signal, "distance");
  } finally {
    await app.close();
  }
});
