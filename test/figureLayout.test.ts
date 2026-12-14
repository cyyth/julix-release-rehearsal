// client/figure/layout.ts without a browser: where a figure's blocks go, on a real figure (test/fixtures/scenes/) and on
// grids made for the cases it has none of (a twin y axis, a colour bar asked for on the left, blocks laid over each other).
// And one plot of a figure drawn alone (a Board's plot card): the figure's plots in order, each with its colour bar.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { colorbarCellStyle, cssTracks, gridCells, onePlot, onePlotGrid, plotsOf } from "../client/figure/layout.ts";
import { type SceneGridBlock, unpackScene } from "../client/figure/scene.ts";

const fields = () => {
  const json = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/scenes/fields.json"), "utf8"));
  return unpackScene(json.scene).layout;
};

/** A grid of `items`, each `[row, col, block]` in one cell; one fr row and column per cell. */
function grid(items: [number, number, Record<string, unknown>][]): SceneGridBlock {
  const rows = Math.max(...items.map((i) => i[0])),
    cols = Math.max(...items.map((i) => i[1]));
  return unpackScene({
    width: 400,
    height: 300,
    layout: {
      kind: "grid",
      nrows: rows,
      ncols: cols,
      rows: Array.from({ length: rows }, () => ({ kind: "fr", value: 1 })),
      cols: Array.from({ length: cols }, () => ({ kind: "fr", value: 1 })),
      rowgap: 18,
      colgap: 18,
      items: items.map(([row, col, block]) => ({ row, rowEnd: row + 1, col, colEnd: col + 1, block })),
    },
  }).layout;
}
const axis = (more: Record<string, unknown> = {}) => ({ kind: "axis", plots: [], ...more });
const colorbar = (more: Record<string, unknown> = {}) => ({
  kind: "colorbar",
  vertical: true,
  limits: [0, 1],
  colormap: "viridis",
  ...more,
});

test("a heatmap's colour bar sits beside its axis, pulled into the gap toward it", () => {
  const cells = gridCells(fields());
  assert.deepEqual(
    cells.map((c) => [c.key, c.kind === "one" ? c.block.kind : c.kind]),
    [
      ["1:2:1:2", "axis"],
      ["1:2:2:3", "colorbar"],
      ["2:3:1:2", "axis"],
    ],
  );
  const cb = cells[1];
  assert.ok(cb.kind === "one" && cb.block.kind === "colorbar");
  assert.equal(cb.colorbar?.side, "left", "its axis is to its left");
  assert.equal(cb.colorbar?.axis?.title, "fields");
  assert.deepEqual(colorbarCellStyle(cb.block, cb.colorbar), {
    justifyContent: "flex-start",
    paddingTop: "28px",
    paddingBottom: "48px",
    marginLeft: "-7px",
  });
});

test("a colour bar prefers its axis on the right, unless flipaxis asks for the left", () => {
  const between = (cb: Record<string, unknown>) =>
    gridCells(
      grid([
        [1, 1, axis({ title: "L" })],
        [1, 2, colorbar(cb)],
        [1, 3, axis({ title: "R" })],
      ]),
    )[1];
  const right = between({}),
    left = between({ flipaxis: true });
  assert.ok(right.kind === "one" && left.kind === "one");
  assert.deepEqual([right.colorbar?.side, right.colorbar?.axis?.title], ["right", "R"]);
  assert.deepEqual([left.colorbar?.side, left.colorbar?.axis?.title], ["left", "L"]);
});

test("a colour bar with no axis beside it, or a horizontal one, is laid out on its own", () => {
  const alone = gridCells(grid([[1, 1, colorbar()]]))[0];
  assert.ok(alone.kind === "one" && alone.block.kind === "colorbar");
  assert.equal(alone.colorbar, undefined);
  assert.equal(colorbarCellStyle(alone.block, alone.colorbar)?.paddingTop, "20px");
  const flat = gridCells(
    grid([
      [1, 1, axis()],
      [2, 1, colorbar({ vertical: false })],
    ]),
  )[1];
  assert.ok(flat.kind === "one" && flat.block.kind === "colorbar");
  assert.equal(colorbarCellStyle(flat.block, flat.colorbar), undefined);
});

test("two axes in one slot: a twin y axis on the right is drawn with the other, either way round", () => {
  for (const order of [
    [axis({ title: "a" }), axis({ title: "b", yaxisposition: "right" })],
    [axis({ title: "b", yaxisposition: "right" }), axis({ title: "a" })],
  ]) {
    const [cell] = gridCells(
      grid([
        [1, 1, order[0]],
        [1, 1, order[1]],
      ]),
    );
    assert.ok(cell.kind === "twin");
    assert.deepEqual([cell.axis.title, cell.twin.title], ["a", "b"]);
  }
});

test("other blocks that share a slot are laid over each other", () => {
  const [cell] = gridCells(
    grid([
      [1, 1, axis()],
      [1, 1, { kind: "label", text: "x", fontsize: 12, rotation: 0 }],
    ]),
  );
  assert.ok(cell.kind === "stacked");
  assert.deepEqual(
    cell.blocks.map((b) => b.kind),
    ["axis", "label"],
  );
});

test("the grid's tracks as CSS", () => {
  assert.equal(
    cssTracks([
      { kind: "fixed", value: 40 },
      { kind: "relative", value: 0.25 },
      { kind: "auto", value: 0 },
      { kind: "fr", value: 2 },
      { kind: "fr", value: 0 },
    ]),
    "40px 25.00% auto minmax(0, 2fr) minmax(0, 0.05fr)",
  );
});

// ---- one plot of a figure (a Board's plot card) ----

const scene = (name: string) =>
  unpackScene(
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `fixtures/scenes/${name}.json`), "utf8")).scene,
  );
/** A grid's cells as [slot, what is in it]. */
const shape = (g: SceneGridBlock) =>
  gridCells(g).map((c) => [
    c.key,
    c.kind === "one" ? c.block.kind : c.kind,
    c.kind === "one" ? c.colorbar?.side : undefined,
  ]);

test("a figure's plots: its axes in the layout's order, each with the colour bar that belongs to it", () => {
  const plots = plotsOf(fields());
  assert.deepEqual(
    plots.map((p) => [p.title, p.items.map((it) => it.block.kind), p.bar?.block.kind]),
    [
      ["fields", ["axis"], "colorbar"],
      ["", ["axis"], undefined],
    ],
  );
  assert.equal(plotsOf(scene("lines").layout).length, 1, "one axis, one plot");
  assert.deepEqual(
    plotsOf(scene("surface").layout).map((p) => [p.title, p.items[0].block.kind]),
    [["3d", "axis3"]],
    "a 3D axis is a plot",
  );
});

test("one plot drawn alone: its slot fills the figure, its colour bar beside it in the track it had", () => {
  const [first, second] = plotsOf(fields());
  const one = onePlotGrid(first);
  assert.deepEqual([one.nrows, one.ncols], [1, 2]);
  assert.deepEqual(one.cols, [
    { kind: "fr", value: 1 },
    { kind: "auto", value: 1 },
  ]);
  assert.deepEqual(one.rows, [{ kind: "fr", value: 1 }]);
  assert.deepEqual(shape(one), [
    ["1:2:1:2", "axis", undefined],
    ["1:2:2:3", "colorbar", "left"],
  ]);
  const cb = gridCells(one)[1];
  assert.ok(cb.kind === "one");
  assert.equal(cb.colorbar?.axis?.title, "fields", "the bar is still drawn beside its axis");

  const two = onePlotGrid(second);
  assert.deepEqual(
    [two.nrows, two.ncols, two.cols, two.rows],
    [1, 1, [{ kind: "fr", value: 1 }], [{ kind: "fr", value: 1 }]],
  );
  assert.deepEqual(shape(two), [["1:2:1:2", "axis", undefined]]);
  assert.equal(two.colgap, fields().colgap, "the figure's gaps are kept");

  const s = scene("fields");
  assert.deepEqual(onePlot(s, 2)?.layout, two);
  assert.equal(onePlot(s, 2)?.title, s.title, "the rest of the figure (its paper, its size) is the figure's");
  assert.equal(onePlot(s, 3), null, "no plot 3");
  assert.equal(onePlot(s, 0), null);
});

test("one plot: a twin y axis goes with its axis, blocks laid over each other stay together, a grid's own plots count", () => {
  const twin = grid([
    [1, 1, axis({ title: "T", yaxisposition: "left" })],
    [2, 1, axis({ title: "B" })],
  ]);
  twin.items.push({
    ...twin.items[0],
    block: unpackScene({
      layout: {
        kind: "grid",
        items: [{ row: 1, rowEnd: 2, col: 1, colEnd: 2, block: axis({ yaxisposition: "right", title: "R" }) }],
      },
    }).layout.items[0].block,
  });
  const plots = plotsOf(twin);
  assert.deepEqual(
    plots.map((p) => [p.title, p.items.length]),
    [
      ["T", 2],
      ["B", 1],
    ],
    "the twin is part of T, not a plot",
  );
  assert.deepEqual(shape(onePlotGrid(plots[0])), [["1:2:1:2", "twin", undefined]]);

  const nested = grid([
    [1, 1, axis({ title: "A" })],
    [
      1,
      2,
      {
        kind: "grid",
        nrows: 2,
        ncols: 1,
        items: [
          { row: 1, rowEnd: 2, col: 1, colEnd: 2, block: axis({ title: "B1" }) },
          { row: 2, rowEnd: 3, col: 1, colEnd: 2, block: axis({ title: "B2" }) },
        ],
      },
    ],
    [2, 1, axis({ title: "C" })],
  ]);
  assert.deepEqual(
    plotsOf(nested).map((p) => p.title),
    ["A", "B1", "B2", "C"],
    "in the layout's order, a grid's in its place",
  );
  assert.deepEqual(shape(onePlotGrid(plotsOf(nested)[2])), [["1:2:1:2", "axis", undefined]]);
});

test("one plot: a horizontal colour bar above or below its axis goes with it, on its side", () => {
  const below = grid([
    [1, 1, axis({ title: "A" })],
    [2, 1, colorbar({ vertical: false })],
    [1, 2, axis({ title: "B" })],
  ]);
  const plots = plotsOf(below);
  assert.deepEqual(
    plots.map((p) => [p.title, p.bar?.block.kind]),
    [
      ["A", "colorbar"],
      ["B", undefined],
    ],
  );
  const a = onePlotGrid(plots[0]);
  assert.deepEqual([a.nrows, a.ncols], [2, 1]);
  assert.deepEqual(
    a.rows,
    [
      { kind: "fr", value: 1 },
      { kind: "auto", value: 1 },
    ],
    "a share of the height becomes what it needs",
  );
  assert.deepEqual(shape(a), [
    ["1:2:1:2", "axis", undefined],
    ["2:3:1:2", "colorbar", undefined],
  ]);

  const above = grid([
    [1, 1, colorbar({ vertical: false })],
    [2, 1, axis({ title: "A" })],
  ]);
  assert.deepEqual(shape(onePlotGrid(plotsOf(above)[0])), [
    ["1:2:1:2", "colorbar", undefined],
    ["2:3:1:2", "axis", undefined],
  ]);
});
