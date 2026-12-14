// Where a figure's blocks go in its grid: one cell per slot of the figure's layout, a twin y axis (yaxisposition right)
// laid over the axis it shares a slot with, and a vertical colour bar beside the axis it belongs to. Pure: FigureView
// draws the cells, test/figureLayout.test.ts checks them on real figures.
import type { CSSProperties } from "react";
import type {
  FigureScene,
  SceneAxis2D,
  SceneAxis3D,
  SceneBlock,
  SceneColorbar,
  SceneGridBlock,
  SceneLayoutItem,
  SceneTrack,
} from "./scene.ts";

/** A vertical colour bar's axis: the side of it the bar is on, how far the bar reaches into the gap, the axis. */
export type ColorbarPair = { side: "left" | "right"; pull: number; axis?: SceneAxis2D };

/** The rows and columns a cell spans (CSS grid lines). */
type Area = Pick<SceneLayoutItem, "row" | "rowEnd" | "col" | "colEnd">;

export type GridCell =
  /** An axis and its twin y axis on the right, drawn as one plot. */
  | { key: string; area: Area; kind: "twin"; axis: SceneAxis2D; twin: SceneAxis2D }
  /** One block; a vertical colour bar with the axis it belongs to. */
  | { key: string; area: Area; kind: "one"; block: SceneBlock; colorbar?: ColorbarPair }
  /** Blocks laid over each other in one slot. */
  | { key: string; area: Area; kind: "stacked"; blocks: SceneBlock[] };

/** A grid's tracks as CSS `grid-template-*`. */
export const cssTracks = (tracks: readonly SceneTrack[]) =>
  tracks
    .map((t) => {
      if (t.kind === "fixed") return `${t.value}px`;
      if (t.kind === "relative") return `${(t.value * 100).toFixed(2)}%`;
      if (t.kind === "auto") return "auto";
      return `minmax(0, ${Math.max(0.05, t.value)}fr)`;
    })
    .join(" ");

/** The gaps between the grid's columns and rows, in px: the figure's, narrower on the page. */
export const gapsOf = (grid: SceneGridBlock) => ({
  colGap: Math.max(4, Math.round(grid.colgap * 0.5)),
  rowGap: Math.max(4, Math.round(grid.rowgap * 0.55)),
});

/** The grid's cells, in the layout's order of slots. */
export function gridCells(grid: SceneGridBlock): GridCell[] {
  const slotKey = (it: SceneLayoutItem) => `${it.row}:${it.rowEnd}:${it.col}:${it.colEnd}`;
  const bySlot = new Map<string, SceneLayoutItem[]>();
  for (const it of grid.items) {
    const k = slotKey(it);
    const list = bySlot.get(k);
    if (list) list.push(it);
    else bySlot.set(k, [it]);
  }
  const { colGap } = gapsOf(grid);
  const slots = Array.from(bySlot.entries());
  const cells: GridCell[] = [];
  for (const [key, items] of slots) {
    const first = items[0],
      area = { row: first.row, rowEnd: first.rowEnd, col: first.col, colEnd: first.colEnd };
    // an axis and a twin on the right in the same slot: one interactive plot
    if (items.length === 2 && items[0].block.kind === "axis" && items[1].block.kind === "axis") {
      const a = items[0].block,
        b = items[1].block;
      if (b.yaxisposition === "right" && a.yaxisposition !== "right") {
        cells.push({ key, area, kind: "twin", axis: a, twin: b });
        continue;
      }
      if (a.yaxisposition === "right" && b.yaxisposition !== "right") {
        cells.push({ key, area, kind: "twin", axis: b, twin: a });
        continue;
      }
    }
    if (items.length === 1) {
      const colorbar =
        first.block.kind === "colorbar" && first.block.vertical ? pairOf(first, first.block, slots, colGap) : undefined;
      cells.push({ key, area, kind: "one", block: first.block, ...(colorbar ? { colorbar } : {}) });
    } else cells.push({ key, area, kind: "stacked", blocks: items.map((it) => it.block) });
  }
  return cells;
}

/** The axis a vertical colour bar belongs to: in a slot beside it that shares a row, on the side it asks for
 *  (`flipaxis`: the left) if there is one there, else the other. */
function pairOf(
  at: SceneLayoutItem,
  cb: SceneColorbar,
  slots: [string, SceneLayoutItem[]][],
  colGap: number,
): ColorbarPair | undefined {
  const beside = (side: "left" | "right") =>
    slots.find(([, items]) => {
      const sf = items[0];
      if (Math.max(sf.row, at.row) >= Math.min(sf.rowEnd, at.rowEnd)) return false;
      const adjacentCol = side === "left" ? sf.colEnd === at.col : sf.col === at.colEnd;
      return adjacentCol && items.some((it) => it.block.kind === "axis" || it.block.kind === "axis3");
    });
  const left = beside("left"),
    right = beside("right");
  const chosen = cb.flipaxis
    ? left
      ? { side: "left" as const, slot: left }
      : right
        ? { side: "right" as const, slot: right }
        : null
    : right
      ? { side: "right" as const, slot: right }
      : left
        ? { side: "left" as const, slot: left }
        : null;
  if (!chosen) return undefined;
  const axItem =
    chosen.slot[1].find((it) => it.block.kind === "axis" && it.block.yaxisposition !== "right") ??
    chosen.slot[1].find((it) => it.block.kind === "axis");
  return {
    side: chosen.side,
    pull: Math.max(0, colGap - 2),
    axis: axItem?.block.kind === "axis" ? axItem.block : undefined,
  };
}

/** A colour bar's cell: a vertical one padded to its axis's plot area (clear of its title and tick labels) and
 *  pulled into the gap toward it. */
export function colorbarCellStyle(cb: SceneColorbar, pair?: ColorbarPair): CSSProperties | undefined {
  if (!cb.vertical) return undefined;
  const ax = pair?.axis;
  const top = ax ? Math.max(cb.label ? 22 : 8, 8 + (ax.title ? 20 : 0) + (ax.subtitle ? 16 : 0)) : cb.label ? 24 : 20;
  const bottom = ax ? 24 + (ax.xticklabelsvisible ? 24 : 10) + (ax.xlabel ? 18 : 0) : 28;
  return {
    justifyContent: pair?.side === "right" ? "flex-end" : "flex-start",
    paddingTop: `${top}px`,
    paddingBottom: `${bottom}px`,
    ...(pair?.side === "left" && pair.pull > 0 ? { marginLeft: `-${pair.pull}px` } : {}),
    ...(pair?.side === "right" && pair.pull > 0 ? { marginRight: `-${pair.pull}px` } : {}),
  };
}

// ---- One plot of a figure (a Board's plot card, julix#224 stage 7) ----

/** A plot of a figure: an axis (2D, with its twin y axis, or 3D) in its slot, with the colour bar that belongs to it.
 *  `items` are the slot's blocks as `grid` (the figure's, or a grid in it) lays them out; `bar` the colour bar's. */
export type FigurePlot = { title: string; grid: SceneGridBlock; items: SceneLayoutItem[]; bar?: SceneLayoutItem };

const isAxis = (b: SceneBlock): b is SceneAxis2D | SceneAxis3D => b.kind === "axis" || b.kind === "axis3";
const overlaps = (a0: number, a1: number, b0: number, b1: number) => Math.max(a0, b0) < Math.min(a1, b1);

/** A colour bar's side of the plot in `at` when it is right beside it (a vertical bar left or right of it on a row
 *  they share, a horizontal one above or below it in a column they share), else null. */
function besideOf(bar: SceneLayoutItem, at: Area): "left" | "right" | "top" | "bottom" | null {
  const cb = bar.block as SceneColorbar;
  if (cb.vertical) {
    if (!overlaps(bar.row, bar.rowEnd, at.row, at.rowEnd)) return null;
    return bar.colEnd === at.col ? "left" : bar.col === at.colEnd ? "right" : null;
  }
  if (!overlaps(bar.col, bar.colEnd, at.col, at.colEnd)) return null;
  return bar.rowEnd === at.row ? "top" : bar.row === at.rowEnd ? "bottom" : null;
}

/** A figure's plots, in the order of its layout's slots (a grid in a slot: its own plots there, in order). Each is
 *  named by its axis's title. A vertical colour bar goes with the axis it is drawn beside in the figure (`gridCells`);
 *  any other colour bar with a plot right beside it. */
export function plotsOf(grid: SceneGridBlock): FigurePlot[] {
  const cells = gridCells(grid);
  const slot = (c: GridCell) =>
    grid.items.filter(
      (it) =>
        it.row === c.area.row && it.rowEnd === c.area.rowEnd && it.col === c.area.col && it.colEnd === c.area.colEnd,
    );
  const bars = cells.flatMap((c) => (c.kind === "one" && c.block.kind === "colorbar" ? [c] : []));
  const used = new Set<GridCell>();
  const out: FigurePlot[] = [];
  for (const c of cells) {
    if (c.kind === "one" && c.block.kind === "grid") {
      out.push(...plotsOf(c.block));
      continue;
    }
    const axis = c.kind === "twin" ? c.axis : c.kind === "one" ? c.block : c.blocks.find(isAxis);
    if (!axis || !isAxis(axis)) continue;
    const bar = bars.find((b) => {
      if (used.has(b) || b.kind !== "one") return false;
      const paired = b.colorbar?.axis;
      if (paired) return paired === axis || (c.kind === "twin" && paired === c.twin);
      return besideOf(slot(b)[0], c.area) !== null;
    });
    if (bar) used.add(bar);
    out.push({ title: axis.title, grid, items: slot(c), ...(bar ? { bar: slot(bar)[0] } : {}) });
  }
  return out;
}

/** The grid that draws only `plot`: its slot filling the figure, its colour bar (if any) on the side it was on, in the
 *  track it had (a share of the figure's width or height becomes as wide as it needs). */
export function onePlotGrid(plot: FigurePlot): SceneGridBlock {
  const { grid } = plot;
  const at = plot.items[0];
  const fill: SceneTrack = { kind: "fr", value: 1 };
  const one = (it: SceneLayoutItem, row: number, col: number): SceneLayoutItem => ({
    ...it,
    row,
    rowEnd: row + 1,
    col,
    colEnd: col + 1,
  });
  const side = plot.bar && besideOf(plot.bar, at);
  if (!plot.bar || !side)
    return { ...grid, nrows: 1, ncols: 1, cols: [fill], rows: [fill], items: plot.items.map((it) => one(it, 1, 1)) };
  const bar = plot.bar;
  const across = side === "left" || side === "right";
  const own = across ? grid.cols : grid.rows;
  const start = across ? bar.col : bar.row,
    end = across ? bar.colEnd : bar.rowEnd;
  const kept = end - start === 1 ? own[start - 1] : undefined;
  const track: SceneTrack = kept && kept.kind !== "fr" ? kept : { kind: "auto", value: 1 };
  const first = side === "left" || side === "top";
  const tracks = first ? [track, fill] : [fill, track];
  const p = first ? 2 : 1,
    b = first ? 1 : 2;
  const placedPlot = plot.items.map((it) => (across ? one(it, 1, p) : one(it, p, 1)));
  const placedBar = across ? one(bar, 1, b) : one(bar, b, 1);
  return {
    ...grid,
    nrows: across ? 1 : 2,
    ncols: across ? 2 : 1,
    cols: across ? tracks : [fill],
    rows: across ? [fill] : tracks,
    // in reading order: the bar first when it is above or to the left
    items: first ? [placedBar, ...placedPlot] : [...placedPlot, placedBar],
  };
}

/** The figure with only its plot `n` (from 1) in it, or null when it has no such plot. */
export function onePlot(scene: FigureScene, n: number): FigureScene | null {
  const plot = plotsOf(scene.layout)[n - 1];
  return plot ? { ...scene, layout: onePlotGrid(plot) } : null;
}
