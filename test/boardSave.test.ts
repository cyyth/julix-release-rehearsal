// End to end in a browser: Save board as… (julix#224, the Figure board plan's stage 8). The Board's ⋯ › Save board
// as… asks where (the kit's usePickSave: here the typed path, with no Paperboat window), and writes every card as it
// shows now, a live figure, a pinned variable and a live one, as a results .pbr; the file is read back with the kit's
// readResults. No Julia: the variables and runs are the news and files a session leaves (test/figurePage.ts,
// test/boardPage.ts). Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where
// Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { boardKey, figure, seedBoard, variable, variablesSay } from "./boardPage.ts";
import { bundled } from "./bundle.ts";
import { hearServer } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";
import type * as Kit from "./pbrKit.ts";

const R1 = "2026-12-14T09:02:00.000Z";

test("Save board as…: every card as it shows, written as a results file the kit reads back", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-boardsave-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "θ = sim()\n");
  // a run of a.jl that left one JulixPlot figure
  const run = path.join(ws, ".julix", "figures", "r1");
  fs.mkdirSync(run, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "fixtures/scenes/lines.json"), path.join(run, "1.json"));
  fs.writeFileSync(path.join(run, "run.json"), JSON.stringify({ id: "r1", kind: "file", source: "a.jl", started: R1 }));
  // c is pinned: its copy beside the Board, not what the session holds now
  seedBoard(ws, "compare", {
    name: "Compare",
    columns: 6,
    cards: [
      figure("f1", "a.jl", 1, { at: [0, 0] }),
      variable("v1", "θ", { at: [2, 0] }),
      variable("v2", "c", { size: "S", at: [4, 0], pinned: R1 }),
    ],
  });
  const pins = path.join(ws, ".julix", "boards", "compare");
  fs.mkdirSync(pins, { recursive: true });
  fs.writeFileSync(
    path.join(pins, "v2.json"),
    JSON.stringify({
      kind: "variable",
      name: "c",
      type: "Float64",
      summary: "0.25",
      values: { kind: "scalar", value: 0.25 },
      time: R1,
    }),
  );
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) => r.fulfill({ json: { kind: "vector", values: [1, 0.8, 0.3, -0.2] } }));
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, [
      { name: "θ", type: "Vector{Float64}", summary: "4-element Vector{Float64}" },
      { name: "c", type: "Float64", summary: "0.1" },
    ]);
    await boardKey(page).click();
    await page.locator(".board-layer-board .board-cell").first().waitFor();

    await page.getByRole("button", { name: "More on this Board" }).click();
    await page.getByRole("menuitem", { name: /Save board as…/ }).click();
    const ask = page.getByRole("dialog", { name: "Save the Board as results" });
    const where = ask.getByRole("textbox", { name: "Where to save, a whole path" });
    assert.match(await where.inputValue(), /\/compare\.pbr$/, "offered under the Board's file's name, in the folder");
    const to = path.join(tmp, "saved", "Compare damping"); // no ending: .pbr added
    await where.fill(to);
    await where.press("Enter");
    await page.getByText("Compare saved as Compare damping.pbr").waitFor();

    const kit = await bundled<typeof Kit>("test/pbrKit.ts");
    const r = await kit.readResults(new Uint8Array(fs.readFileSync(`${to}.pbr`)));
    assert.deepEqual([r.opens, r.unknown], ["kind", []]);
    for (const p of r.pbr.parts) assert.equal(await r.pbr.check(p.path), "ok", p.path);
    const m = r.manifest as Record<string, any>;
    assert.deepEqual(
      [m.title, m.origin.app, m.source[0].path, m.source[0].copied],
      ["Compare", "julix", "a.jl", "sources/a.jl"],
    );
    // θ, a vector, is a plain table of its values (v1.θ), with no view: a viewer would graph it over its index
    assert.deepEqual(r.signal("v1.θ")?.table, "v1");
    assert.deepEqual(
      r.views.map((v) => [v.name, v.signals]),
      [["Figure 1", ["f1.lines", "f1.scatter", "f1.stairs", "f1.scatterlines", "f1.stem", "f1.segments"]]],
    );
    const lines = await r.readTable("f1");
    assert.deepEqual(Array.from(lines["f1.lines"].values as Float64Array), [0, 1, 4, 9, 16, 25]);
    assert.deepEqual(
      Array.from((await r.readTable("v1"))["v1.θ"].values as Float64Array),
      [1, 0.8, 0.3, -0.2],
      "θ as it shows",
    );
    assert.deepEqual(
      (await r.parameters()).map((p) => [p.name, p.value]),
      [["c", "0.25"]],
      "c as its pin keeps it, not the session's 0.1",
    );
    assert.deepEqual(
      m.extensions.julix.board.card.map((c: Record<string, unknown>) => [c.id, c.kind, c.pinned]),
      [
        ["f1", "figure", undefined],
        ["v1", "variable", undefined],
        ["v2", "variable", R1],
      ],
    );
  } finally {
    await app.close();
  }
});
