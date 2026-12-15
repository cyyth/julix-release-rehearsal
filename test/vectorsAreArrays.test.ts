// A vector is an array, not a graph: the Workspace panel's open variable and a Board's card show a Vector (or a range, or
// a matrix) as a table of its values by index with its size and element type; only a time series (JulixBase's Series,
// ResultSeries, SystemRun) is drawn, over its times. Needs the built page (npm run build) and a Chrome or Chromium: set
// CHROME, or have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseValues } from "../server/session.ts";
import { readPinned } from "../shared/boards.ts";
import type { Values } from "../shared/types.ts";
import type { Locator } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, cardOn, row, seedBoard, variable, variablesSay, workspace } from "./boardPage.ts";
import { hearServer, serverSays } from "./figurePage.ts";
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
  assert.deepEqual(parseValues("v1,2,NaN"), { kind: "vector", values: [1, 2, "NaN"] }, "NaN is text: JSON has none");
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
    assert.deepEqual(await theta.locator("tbody td").allInnerTexts(), ["1.0", "0.8", "0.3", "-0.2"]);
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

// the values the session would send, by variable (JSON as /api/values sends it: NaN, Inf and -Inf as text)
const ODD: Record<string, Values> = {
  vnan: { kind: "vector", values: [1, "NaN", "Inf", "-Inf", 0.1234567891] },
  vi: { kind: "vector", values: [1, 2, 1234567, -42, "9007199254740993"] },
  vbig: { kind: "vector", values: [1e20, 123456.789, 1e-7, 1234567] },
  bv: { kind: "vector", values: [1, 0, 1] },
  adj: { kind: "matrix", rows: [[1, 2, 3]] },
  tr: { kind: "matrix", rows: [[1], [2]] },
  sub: { kind: "vector", values: [1.5, 2.5] },
  one: { kind: "vector", values: [1, 2, 3] },
  mnan: {
    kind: "matrix",
    rows: [
      [1, "NaN"],
      ["Inf", "-Inf"],
    ],
  },
  sn: { kind: "series", t: [0, 1, 2], channels: [{ label: "y", values: [1, "NaN", 3] }] },
};
const ODD_VARS = [
  { name: "vnan", type: "Vector{Float64}", summary: "5-element Vector{Float64}" },
  { name: "vi", type: "Vector{Int64}", summary: "5-element Vector{Int64}" },
  { name: "vbig", type: "Vector{Float64}", summary: "4-element Vector{Float64}" },
  { name: "bv", type: "BitVector", summary: "3-element BitVector" },
  { name: "adj", type: "LinearAlgebra.Adjoint{Int64, UnitRange{Int64}}", summary: "1×3 adjoint(::UnitRange{Int64})" },
  {
    name: "tr",
    type: "LinearAlgebra.Transpose{Float64, Matrix{Float64}}",
    summary: "2×1 transpose(::Matrix{Float64})",
  },
  {
    name: "sub",
    type: "SubArray{Float64, 1, Vector{Float64}, Tuple{UnitRange{Int64}}, true}",
    summary: "2-element view",
  },
  { name: "one", type: "Base.OneTo{Int64}", summary: "Base.OneTo(3)" },
  { name: "mnan", type: "Matrix{Float64}", summary: "2×2 Matrix{Float64}" },
  { name: "sn", type: "JulixBase.Series", summary: "Series(y: 3 samples)" },
];

/** What a table shows, once it shows `n` values. */
async function cellsOf(l: Locator, n: number) {
  const td = l.locator("table.values-table tbody td");
  for (let i = 0; i < 100 && (await td.count()) !== n; i++) await new Promise((r) => setTimeout(r, 50));
  return td.allInnerTexts();
}

test("NaN, Inf and -Inf, integers and floats are shown as Julia shows them, in the panel and on a card (V1, V2)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-odd-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "b", {
    name: "B",
    columns: 6,
    cards: ["vnan", "vi", "vbig", "mnan", "sn"].map((n, i) => variable(`v${i}`, n)),
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 1100 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: ODD[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, ODD_VARS);

    // the panel
    await row(page, "vnan").click();
    assert.deepEqual(await cellsOf(workspace(page), 5), ["1.0", "NaN", "Inf", "-Inf", "0.1234567891"]);
    await row(page, "vi").click();
    assert.deepEqual(
      await cellsOf(workspace(page), 5),
      ["1", "2", "1234567", "-42", "9007199254740993"],
      "an Int, exactly",
    );
    await row(page, "vbig").click();
    assert.deepEqual(await cellsOf(workspace(page), 4), ["1.0e20", "123456.789", "1.0e-7", "1.234567e6"]);
    // a selection copies what is shown: the whole value
    await workspace(page).locator("table.values-table tbody td").first().selectText();
    assert.equal(await page.evaluate(() => String(window.getSelection())), "1.0e20");
    await row(page, "mnan").click();
    assert.deepEqual(await cellsOf(workspace(page), 4), ["1.0", "NaN", "Inf", "-Inf"]);
    // a series: NaN is a gap in the graph, still drawn
    await row(page, "sn").click();
    await workspace(page).locator(".iplot svg").first().waitFor();

    // the same on a card
    await boardKey(page).click();
    assert.deepEqual(await cellsOf(cardOn(page, "vnan"), 5), ["1.0", "NaN", "Inf", "-Inf", "0.1234567891"]);
    assert.deepEqual(await cellsOf(cardOn(page, "vi"), 5), ["1", "2", "1234567", "-42", "9007199254740993"]);
    assert.deepEqual(await cellsOf(cardOn(page, "vbig"), 4), ["1.0e20", "123456.789", "1.0e-7", "1.234567e6"]);
    assert.deepEqual(await cellsOf(cardOn(page, "mnan"), 4), ["1.0", "NaN", "Inf", "-Inf"]);
    await cardOn(page, "sn").locator("svg polyline").first().waitFor();
    await page.context().close();
  } finally {
    await app.close();
  }
});

test("the panel opens an Adjoint, a Transpose, a view, a BitVector and a OneTo as a table, as a card does (V4)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-views-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "b", {
    name: "B",
    columns: 6,
    cards: ["adj", "bv", "one"].map((n, i) => variable(`v${i}`, n)),
  });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 900 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: ODD[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, ODD_VARS);
    const sizes: [string, RegExp, string[]][] = [
      ["adj", /^1 × 3 Int64$/, ["1", "2", "3"]],
      ["tr", /^2 × 1 Float64$/, ["1.0", "2.0"]],
      ["sub", /^2-element Float64$/, ["1.5", "2.5"]],
      ["bv", /^3-element Bool$/, ["true", "false", "true"]],
      ["one", /^3-element Int64$/, ["1", "2", "3"]],
    ];
    for (const [name, size, values] of sizes) {
      await row(page, name).click();
      const open = workspace(page).locator(".ivalues");
      await open.locator("table.values-table").waitFor();
      assert.match(await open.locator("small").innerText(), size, `${name}: its size`);
      assert.deepEqual(await open.locator("tbody td").allInnerTexts(), values, `${name}: its values`);
      assert.equal(await workspace(page).locator(".iplot").count(), 0, `${name}: no plot`);
    }
    // a card of a BitVector reads like the others
    await boardKey(page).click();
    await cardOn(page, "bv").getByText("3-element Bool").first().waitFor();
    await page.context().close();
  } finally {
    await app.close();
  }
});

test("the editor's result chips show a vector's or a matrix's values in words, never a sparkline or a heatmap (V3)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-chips-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const code = "v = [1.0, 2.0, 3.0]\nw = collect(1:10)\nM = [1 2; 3 4]\n";
  fs.writeFileSync(path.join(ws, "a.jl"), code);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 900 }, go: false });
    await hearServer(page);
    const VALS: Record<string, Values> = {
      v: { kind: "vector", values: [1, 2, 3] },
      w: { kind: "vector", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
      M: {
        kind: "matrix",
        rows: [
          [1, 2],
          [3, 4],
        ],
      },
    };
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: VALS[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, [
      { name: "v", type: "Vector{Float64}", summary: "3-element Vector{Float64}", size: 3 },
      { name: "w", type: "Vector{Int64}", summary: "10-element Vector{Int64}", size: 10 },
      { name: "M", type: "Matrix{Int64}", summary: "2×2 Matrix{Int64}", size: 4 },
    ]);
    await serverSays(page, {
      type: "run",
      run: { id: "r1", kind: "file", source: "a.jl", line: 1, code: code.trimEnd(), state: "done", outputs: [] },
    });
    const chips = page.locator(".cm-content .res");
    await chips.nth(2).waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".cm-content .res")].some((c) => /×/.test(c.textContent ?? "")),
    );
    assert.deepEqual(await chips.allInnerTexts(), ["[1.0, 2.0, 3.0]", "[1, 2, 3, 4, …]", "2 × 2 Int64"]);
    assert.equal(
      await page.locator(".cm-content .res svg, .cm-content .res canvas").count(),
      0,
      "no sparkline, no heatmap",
    );
    await page.context().close();
  } finally {
    await app.close();
  }
});
