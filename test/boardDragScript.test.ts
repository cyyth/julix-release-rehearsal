// Dragging out of the Workspace panel at 1280 × 800 with the script's editor focused and its run's chips at the lines'
// ends (julix#224 QA recheck D1): the Board shows once the pointer leaves the panel, as it does at any size, and a drop
// of the drag anywhere but on the Board never types its name into the script (which Julix saves as it is typed).
// Chrome sends no dragover while the pointer moves over the editor's text, only dragenter. No Julia: the variables
// and the run are the news the server sends. Needs the built page and a Chrome (CHROME); skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { cell, GLIDE, onBoard, out, row, seedBoard, variable, variablesSay } from "./boardPage.ts";
import { hearServer, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const NAMES = [
  "v",
  "vr",
  "r10",
  "srl",
  "lr",
  "vi",
  "vb",
  "vs",
  "vc",
  "vm",
  "vv",
  "M34",
  "Mbig",
  "M400",
  "row1",
  "col1",
  "v0",
  "Ms",
  "adj",
  "tr",
  "sub",
  "tup",
  "ntup",
  "vnan",
  "A3",
  "vd",
  "bv",
  "one_to",
  "vtiny",
  "vmillion",
  "v100k",
];
// QA's vec.jl: the pointer, carried out of the panel, passes over the chips of its lines
const CODE = `# QA: arrays are tables, time series are graphs
using Dates
v = [1.0, 2.0, 3.0]
vr = rand(1000)
r10 = 1:10
srl = 0:0.1:1
lr = LinRange(0, 1, 5)
vi = [1, 2, 1234567, -42]
vb = [true, false, true]
vs = ["alpha", "a much longer string value that goes on and on", "c"]
vc = [1 + 2im, 3 - 1im]
vm = Union{Missing, Int}[1, missing, 3]
vv = [[1.0, 2.0], [3.0]]
M34 = reshape(collect(1.0:12.0), 3, 4)
Mbig = rand(1000, 1000)
M400 = rand(400, 13)
row1 = [1.0 2.0 3.0 4.0 5.0]
col1 = reshape([1.0, 2.0, 3.0], 3, 1)
v0 = Float64[]
Ms = ["a" "b"; "c" "d"]
adj = [1.0, 2.0, 3.0]'
tr = transpose([1 2; 3 4])
sub = view(collect(1.0:10.0), 2:5)
tup = (1, 2.5, "x")
ntup = (a = 1, b = 2.0)
vnan = [1.0, NaN, Inf, -Inf, 0.1234567891]
A3 = rand(2, 3, 4)
vd = [Date(2026, 1, 1), Date(2026, 6, 1)]
bv = BitVector([1, 0, 1])
one_to = Base.OneTo(4)
vtiny = [1e-12, 123456.789, 1e20, -0.000123456789]
vmillion = rand(1_000_000)
v100k = rand(100_000)
`;

async function withScript(run: (page: Page, ws: string) => Promise<void>) {
  const tmp = tempDir("julix-drag-script-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "vec.jl"), CODE);
  seedBoard(ws, "tall", { name: "Tall", columns: 6, cards: [variable("t1", "v", { size: "M" })] });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1280, height: 800 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) => r.fulfill({ json: { kind: "vector", values: [1, 2, 3] } }));
    await page.goto(app.url);
    await page
      .getByRole("treeitem", { name: /vec\.jl/ })
      .first()
      .click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(
      page,
      NAMES.map((name) => ({ name, type: "Vector{Float64}", summary: "3-element Vector{Float64}", size: 3 })),
    );
    await serverSays(page, {
      type: "run",
      run: { id: "r1", kind: "file", source: "vec.jl", line: 1, code: CODE.trimEnd(), state: "done", outputs: [] },
    });
    await page.locator(".cm-content .res").first().waitFor();
    // the editor holds the focus, as after a run
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await run(page, ws);
  } finally {
    await app.close();
  }
}
const script = (page: Page) => page.locator(".cm-content").innerText();

test("1280 × 800, the script focused, chips at its lines: a row carried out of the panel shows the Board; a drop on a cell types nothing", {
  skip,
  timeout: 120_000,
}, async () => {
  await withScript(async (page, ws) => {
    const before = await script(page);
    await row(page, "srl").scrollIntoViewIfNeeded();
    await out(page, row(page, "srl")); // asserts the Board shows
    const at = await cell(page, 2, 1);
    await page.mouse.move(at.x, at.y, { steps: 6 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(GLIDE);
    assert.equal(await script(page), before, "the name is not typed into the script");
    await page.waitForTimeout(1200); // a save, were there one
    assert.equal(fs.readFileSync(path.join(ws, "vec.jl"), "utf8"), CODE, "the script on disk is as it was");
    assert.match(
      fs.readFileSync(path.join(ws, ".julix/boards/tall.toml"), "utf8"),
      /name = "srl"/,
      "the card is on the Board",
    );
  });
});

test("a drop of the drag on the script (the work layer, not the Board) types nothing and ends the drag", {
  skip,
  timeout: 120_000,
}, async () => {
  await withScript(async (page, ws) => {
    const before = await script(page);
    await out(page, row(page, "srl"));
    // the editor's text under a drop (the Board covers it: the drop is sent to it as the page's own would be)
    await page
      .locator(".cm-line")
      .nth(2)
      .evaluate((line) => {
        const data = new DataTransfer();
        data.setData(
          "application/x-julix-card",
          JSON.stringify({ kind: "variable", name: "srl", type: "Vector{Float64}" }),
        );
        data.setData("text/plain", "srl");
        const r = line.getBoundingClientRect();
        line.dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            dataTransfer: data,
            clientX: r.left + 10,
            clientY: r.top + 4,
          }),
        );
      });
    await page.waitForTimeout(GLIDE);
    assert.equal(await script(page), before, "the name is not typed into the script");
    assert.equal(await onBoard(page), false, "the drag is over: back at the script");
    await page.mouse.up();
    await page.waitForTimeout(1200);
    assert.equal(fs.readFileSync(path.join(ws, "vec.jl"), "utf8"), CODE);
  });
});
