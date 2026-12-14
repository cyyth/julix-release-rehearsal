// A vector is an array, not a graph: the Workspace panel's open variable and a Board's card show a Vector (or a range, or
// a matrix) as a table of its values by index with its size and element type; only a time series (JulixBase's Series,
// ResultSeries, SystemRun) is drawn, over its times. Needs the built page (npm run build) and a Chrome or Chromium: set
// CHROME, or have one where Linux keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseValues } from "../server/session.ts";
import { readPinned } from "../shared/boards.ts";
import type { Values } from "../shared/types.ts";
import { skip, startApp } from "./browser.ts";
import { boardKey, cardOn, row, seedBoard, variable, variablesSay, workspace } from "./boardPage.ts";
import { hearServer } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const VALUES: Record<string, Values> = {
  θ: { kind: "vector", values: [1, 0.8, 0.3, -0.2] },
  R: {
    kind: "matrix",
    rows: [
      [1, 2],
      [3, 4],
      [5, 6],
    ],
  },
  s: { kind: "series", t: [0, 1, 2, 3], channels: [{ label: "motor.w", unit: "rad/s", values: [0, 1, 4, 9] }] },
};
const VARS = [
  { name: "θ", type: "Vector{Float64}", summary: "4-element Vector{Float64}" },
  { name: "R", type: "Matrix{Int64}", summary: "3×2 Matrix{Int64}" },
  { name: "s", type: "JulixBase.ResultSeries", summary: "Series(motor.w: 4 samples, rad/s)" },
];

test("the values.jl output is read: a vector, a matrix, a time series; the rest is nothing", () => {
  assert.deepEqual(parseValues("s2.5"), { kind: "scalar", value: 2.5 });
  assert.deepEqual(parseValues("v1,2,NaN"), { kind: "vector", values: [1, 2, Number.NaN] });
  assert.deepEqual(parseValues("m2;1,2,3,4"), {
    kind: "matrix",
    rows: [
      [1, 2],
      [3, 4],
    ],
  });
  assert.deepEqual(parseValues("t0,1,2\nmotor.w\trad/s\n0,1,4\nflag\t\n1,0,1"), {
    kind: "series",
    t: [0, 1, 2],
    channels: [
      { label: "motor.w", unit: "rad/s", values: [0, 1, 4] },
      { label: "flag", values: [1, 0, 1] },
    ],
  });
  assert.equal(parseValues(""), null);
});

test("a pinned time series is read back from a Board's file, a malformed one is not", () => {
  const pin = (values: unknown) => ({
    kind: "variable",
    name: "s",
    type: "JulixBase.Series",
    summary: "",
    time: "2026-12-14T10:00:00Z",
    values,
  });
  assert.deepEqual((readPinned(pin(VALUES.s)) as { values: Values }).values, VALUES.s);
  assert.throws(() => readPinned(pin({ kind: "series", t: [0], channels: [{ label: 1, values: [] }] })), /time series/);
});

test("a Vector or a matrix is a table with its size and element type, a time series is a graph", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-arrays-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "b", {
    name: "B",
    columns: 6,
    cards: [variable("v1", "θ"), variable("v2", "R"), variable("v3", "s")],
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, VARS);

    // the Workspace panel: a row opened shows the values, never a plot
    await row(page, "θ").click();
    const open = workspace(page).locator(".ivalues");
    await open.locator("table.values-table").waitFor();
    assert.deepEqual(await open.locator("thead th").allInnerTexts(), ["index", "value"]);
    assert.deepEqual(await open.locator("tbody th").allInnerTexts(), ["1", "2", "3", "4"]);
    assert.match(await open.locator("small").innerText(), /^4-element Float64$/);
    assert.equal(await workspace(page).locator(".iplot").count(), 0, "no plot of a vector");
    await row(page, "R").click();
    assert.match(await workspace(page).locator(".ivalues small").innerText(), /^3 × 2 Int64$/);
    assert.equal(await workspace(page).locator(".iplot").count(), 0, "no plot of a matrix");
    await row(page, "s").click();
    await workspace(page).locator(".iplot svg").first().waitFor();
    assert.equal(await workspace(page).locator(".ivalues").count(), 0, "a time series is drawn, not tabled");

    // the Board's cards
    await boardKey(page).click();
    const theta = cardOn(page, "θ");
    await theta.locator("table.values-table").waitFor();
    assert.deepEqual(await theta.locator("thead th").allInnerTexts(), ["index", "value"]);
    assert.deepEqual(await theta.locator("tbody td").allInnerTexts(), ["1", "0.8", "0.3", "−0.2"]);
    await theta.getByText("4-element Float64").first().waitFor();
    assert.equal(await theta.locator("svg polyline").count(), 0, "θ is no line plot");
    await cardOn(page, "R").getByText("3 × 2 Int64").first().waitFor();
    assert.equal(await cardOn(page, "R").locator("svg polyline").count(), 0);
    await cardOn(page, "s").locator("svg polyline").first().waitFor();
    assert.equal(await cardOn(page, "s").locator("table.values-table").count(), 0, "a series is a graph");
    await page.context().close();
  } finally {
    await app.close();
  }
});
