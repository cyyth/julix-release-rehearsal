// The Board as Julix keeps it and as the kit's Board takes it (client/board/model.ts): the layout made from the cards,
// an arrangement written back into them with no two cards on one cell, Reset layout, a removal and its Undo, new names
// and files, the figure a card shows and how a variable shows; a card dropped on a Board (stage 6); a figure's card
// split into its plots and the Undo, and a pin's data (stage 7).
import assert from "node:assert/strict";
import { test } from "node:test";
import type * as Kit from "@paperboatlab/ui/board";
import type * as Model from "../client/board/model.ts";
import type { Board, BoardCard } from "../shared/boards.ts";
import type { Figure } from "../shared/types.ts";
import { bundled } from "./bundle.ts";

const {
  cardFor,
  cardOf,
  draggedName,
  dropSize,
  figureOf,
  freshFile,
  freshId,
  freshName,
  kitCards,
  lastUsed,
  layoutChange,
  layoutOf,
  pinFits,
  pinGone,
  plotOf,
  runTime,
  showOf,
  variablePin,
  withCard,
  withDropped,
  withLayout,
  withoutCard,
  withPin,
  withSplit,
  withUnsplit,
} = await bundled<typeof Model>("client/board/model.ts");
const {
  arrange,
  moveInstrument,
  resizeInstrument,
  spanInstrument,
  withoutCard: layoutWithout,
} = await bundled<typeof Kit>("node_modules/@paperboatlab/ui/src/board/layout.ts");

const v = (id: string, more: Partial<BoardCard> = {}): BoardCard => ({
  id,
  kind: "variable",
  name: id,
  size: "M",
  ...more,
});
const BOARD: Board = {
  name: "B",
  columns: 6,
  cards: [{ id: "f", kind: "figure", script: "a.jl", figure: 1, size: "L" }, v("a"), v("b"), v("c", { size: "S" })],
};
const CELLS = { S: [1, 1], M: [2, 1], L: [2, 2], XL: [3, 3] } as const;
/** No two cards on one cell, and every card inside the columns. */
function fits(b: Board) {
  const taken = new Set<string>();
  for (const c of b.cards) {
    assert.ok(c.at, `${c.id} has a place`);
    const [w, h] = c.span ?? CELLS[c.size];
    assert.ok(c.at[0] + w <= b.columns, `${c.id} inside the columns`);
    for (let i = 0; i < w; i++)
      for (let j = 0; j < h; j++) {
        const k = `${c.at[0] + i},${c.at[1] + j}`;
        assert.ok(!taken.has(k), `${c.id}: ${k} is taken`);
        taken.add(k);
      }
  }
}
const arranged = (b: Board) => arrange(kitCards(b), layoutOf(b), b.columns);

test("the kit's cards and layout: named, each resizable, in the file's order; no layout until a card has a place", () => {
  const cards = kitCards(BOARD);
  assert.deepEqual(Object.keys(cards), ["f", "a", "b", "c"]);
  assert.deepEqual(
    { name: cards.f.name, size: cards.f.size, order: cards.f.order, resizable: cards.f.resizable },
    { name: "Figure 1", size: "large", order: 0, resizable: true },
  );
  assert.equal(cards.c.size, "compact");
  assert.equal(layoutOf(BOARD), undefined, "the automatic order: Reset layout is off");
  const placed: Board = {
    ...BOARD,
    cards: BOARD.cards.map((c, i) => (i === 1 ? { ...c, at: [4, 0], span: [2, 3] } : c)),
  };
  assert.deepEqual(layoutOf(placed)?.instruments?.[1], { block: "a", size: "normal", at: [4, 0], span: [2, 3] });
  assert.deepEqual(layoutOf(placed)?.instruments?.[0], { block: "f", size: "large" });
});

test("an arrangement written into the cards: what the kit shows, every card placed, none on another's cell", () => {
  // a card moved onto another: the kit lists it first so the other makes room; the file keeps the places it shows
  let b = withLayout(BOARD, moveInstrument(arranged(BOARD), "c", 0, 0));
  fits(b);
  assert.deepEqual(b.cards.find((c) => c.id === "c")?.at, [0, 0], "the moved card where it was put");
  assert.deepEqual(
    b.cards.map((c) => c.id),
    ["f", "a", "b", "c"],
    "the file's order kept",
  );
  const shown = arranged(b).instruments.map((p) => [p.block, p.col, p.row]);
  assert.deepEqual(
    shown,
    b.cards.map((c) => [c.id, c.at?.[0], c.at?.[1]]),
    "read again, the Board shows the same places",
  );
  // a size: the cards after it make room
  b = withLayout(b, resizeInstrument(arranged(b), "a", "xlarge"));
  fits(b);
  assert.equal(b.cards.find((c) => c.id === "a")?.size, "XL");
  // a corner: its own span, read as the preset it fits
  b = withLayout(b, spanInstrument(arranged(b), "b", 4, 2));
  fits(b);
  const span = b.cards.find((c) => c.id === "b");
  assert.deepEqual([span?.span, span?.size], [[4, 2], "L"]);
  // a size again drops the span
  b = withLayout(b, resizeInstrument(arranged(b), "b", "compact"));
  assert.deepEqual(
    [b.cards.find((c) => c.id === "b")?.span, b.cards.find((c) => c.id === "b")?.size],
    [undefined, "S"],
  );
  // Reset layout: the automatic order, each card at its size
  const reset = withLayout(b, undefined);
  assert.ok(reset.cards.every((c) => !c.at && !c.span));
  assert.deepEqual(
    reset.cards.map((c) => c.size),
    b.cards.map((c) => c.size),
  );
  // a layout's own tabs and decorations are not a Board's
  const tabbed = withLayout(BOARD, {
    columns: 6,
    tabs: ["x", "y"],
    instruments: [{ block: "a", at: [0, 0], tab: "y" }],
    decorations: [{ kind: "label", at: [0, 0] }],
  });
  fits(tabbed);
  assert.deepEqual(tabbed.cards.find((c) => c.id === "a")?.at, [0, 0]);
});

test("a size or a move is that card's change alone: two pages arranging different cards both hold", () => {
  const base = withLayout(BOARD, moveInstrument(arranged(BOARD), "c", 5, 0));
  const sizes = (b: Board) => Object.fromEntries(b.cards.map((c) => [c.id, c.size]));
  // on the Board it was made on, the change is what the kit showed
  const toXL = layoutChange(base, resizeInstrument(arranged(base), "a", "xlarge"));
  assert.deepEqual(toXL(base), withLayout(base, resizeInstrument(arranged(base), "a", "xlarge")));
  const fromAuto = moveInstrument(arranged(BOARD), "c", 5, 0);
  assert.deepEqual(layoutChange(BOARD, fromAuto)(BOARD), withLayout(BOARD, fromAuto), "from the automatic order too");
  // page A sizes a, page B sizes b, each on the same Board: made again on the other's, both sizes are kept
  const toS = layoutChange(base, resizeInstrument(arranged(base), "b", "compact"));
  for (const both of [toS(toXL(base)), toXL(toS(base))]) {
    assert.deepEqual(sizes(both), { ...sizes(base), a: "XL", b: "S" });
    fits(both);
  }
  // a move on one page and a size on the other: both kept
  const moved = layoutChange(base, moveInstrument(arranged(base), "c", 0, 5));
  const after = moved(toXL(base));
  assert.equal(after.cards.find((c) => c.id === "a")?.size, "XL");
  assert.deepEqual(after.cards.find((c) => c.id === "c")?.at, [0, 5]);
  fits(after);
  // a card another page removed meanwhile isn't brought back; a layout that only lost a removed card changes nothing
  const gone = withoutCard(base, "c");
  assert.equal(moved(gone), gone);
  assert.equal(layoutChange(base, layoutWithout(layoutOf(base), "c"))(gone), gone);
  // Reset layout: every card in the automatic order, whatever the Board is now
  assert.ok(layoutChange(base, undefined)(toXL(base)).cards.every((c) => !c.at));
});

test("a card removed and put back by Undo, where it was", () => {
  const without = withoutCard(BOARD, "a");
  assert.deepEqual(
    without.cards.map((c) => c.id),
    ["f", "b", "c"],
  );
  const back = withCard(without, BOARD.cards[1], 1);
  assert.deepEqual(back, BOARD);
  assert.equal(withCard(BOARD, BOARD.cards[1], 3), BOARD, "a card that is there already is not added twice");
});

test("a new Board's name and file, and the Board the key opens", () => {
  const b = (file: string, name: string) => ({ file, board: { name, columns: 6, cards: [] } });
  assert.equal(freshName([]), "Board 1");
  assert.equal(freshName([b("board-2", "Board 2"), b("x", "X")]), "Board 3");
  assert.equal(freshName([b("board-2", "Other")]), "Board 3", "a file taken by another Board's name is skipped");
  assert.equal(freshFile("Compare damping", [b("compare-damping", "x")]), "compare-damping-2");
  assert.equal(freshFile("Été", []), "été");
  // a file in the folder's boards that isn't a Board (F2): its name is never a new Board's
  assert.equal(freshName([], ["board-1"]), "Board 2");
  assert.equal(freshFile("Board 1", [], ["board-1"]), "board-1-2");
  assert.equal(freshName([b("x", "X")], ["board-2", "board-3"]), "Board 4");
  const list = [b("a", "A"), b("b", "B")];
  assert.equal(lastUsed(list, "b")?.file, "b");
  assert.equal(lastUsed(list, "gone")?.file, "a", "the one used last gone: the first");
  assert.equal(lastUsed([], "a"), undefined);
});

test("a figure card follows its script's latest run; a variable shows by what it holds unless its file says", () => {
  const f = (run: string, n: number, source = "a.jl"): Figure => ({
    run,
    n,
    source,
    mime: "image/svg+xml",
    kind: "file",
    time: "",
  });
  const figures = [f("r3", 1, "b.jl"), f("r2", 1), f("r2", 2), f("r1", 1), f("r1", 2), f("r1", 3)]; // newest run first
  const card: BoardCard = { id: "c", kind: "figure", script: "a.jl", figure: 2, size: "M" };
  assert.deepEqual(figureOf(card, figures), { figure: f("r2", 2) });
  assert.match(
    (figureOf({ ...card, figure: 3 }, figures) as { why: string }).why,
    /latest run of a\.jl made no figure 3/,
  );
  assert.match((figureOf({ ...card, script: "c.jl" }, figures) as { why: string }).why, /No figures from c\.jl now/);
  assert.equal(showOf(v("x"), "scalar"), "number");
  // a vector or a matrix is its values, never a graph, even when its file says plot (a vector holds no times); only a
  // time series is a graph
  assert.equal(showOf(v("x"), "vector"), "table");
  assert.equal(showOf(v("x"), "matrix"), "table");
  assert.equal(showOf(v("x", { show: "plot" }), "vector"), "table");
  assert.equal(showOf(v("x", { show: "plot" }), "matrix"), "table");
  assert.equal(showOf(v("x"), "series"), "plot");
  assert.equal(showOf(v("x", { show: "table" }), "series"), "plot");
  assert.equal(showOf(v("x", { show: "number" }), "vector"), "number");
  assert.equal(showOf(v("x", { show: "number" }), "series"), "number");
  assert.equal(showOf(v("x"), undefined), "number");
  assert.equal(showOf(v("x", { show: "table" }), "vector"), "table");
});

test("a dropped card: its size by what it is, a fresh id, live", () => {
  assert.equal(dropSize({ kind: "figure", script: "a.jl", figure: 1 }), "L");
  assert.equal(dropSize({ kind: "variable", name: "θ", type: "Vector{Float64}" }), "M");
  assert.equal(dropSize({ kind: "variable", name: "r", type: "UnitRange{Int64}" }), "M");
  assert.equal(dropSize({ kind: "variable", name: "A", type: "Matrix{Float64}" }), "M");
  assert.equal(dropSize({ kind: "variable", name: "c", type: "Float64" }), "S");
  assert.equal(dropSize({ kind: "variable", name: "s", type: "String" }), "S");
  assert.equal(draggedName({ kind: "figure", script: "a.jl", figure: 2 }), "Figure 2");
  assert.equal(draggedName({ kind: "variable", name: "θ", type: "Float64" }), "θ");
  assert.equal(freshId({ ...BOARD, cards: [v("c1"), v("c3")] }), "c4", "past the ids taken");
  assert.equal(freshId({ ...BOARD, cards: [] }), "c1");
  assert.equal(freshId(BOARD), "c5");
  assert.deepEqual(cardOf({ kind: "variable", name: "θ", type: "Vector{Float64}" }, BOARD), {
    id: "c5",
    kind: "variable",
    name: "θ",
    size: "M",
  });
  assert.deepEqual(cardOf({ kind: "figure", script: "a.jl", figure: 2 }, BOARD), {
    id: "c5",
    kind: "figure",
    script: "a.jl",
    figure: 2,
    size: "L",
  });
});

test("a card dropped on a cell takes it, the others make room; on a tab or an empty Board, the automatic order", () => {
  const card = v("n");
  const on = withDropped(BOARD, card, { col: 4, row: 0 });
  assert.equal(on.cards[0].id, "n", "first in the file");
  assert.deepEqual(on.cards[0].at, [4, 0], "where it was let go");
  fits(on);
  const shown = arrange(kitCards(on), layoutOf(on), on.columns);
  const n = shown.instruments.find((i) => i.block === "n");
  assert.deepEqual([n?.col, n?.row], [4, 0], "the kit shows it there");
  // on a Board with kept places, too
  const kept = withLayout(BOARD, moveInstrument(arranged(BOARD), "c", 5, 0));
  const again = withDropped(kept, v("m"), { col: 0, row: 0 });
  assert.deepEqual(again.cards[0].at, [0, 0]);
  fits(again);
  // its tab: no cell, the automatic order, nothing else moved
  const tabbed = withDropped(BOARD, card);
  assert.deepEqual(
    tabbed.cards.map((c) => [c.id, c.at]),
    [["n", undefined], ...BOARD.cards.map((c) => [c.id, undefined])],
  );
  // an empty Board: the card, in the automatic order
  assert.deepEqual(withDropped({ ...BOARD, cards: [] }, card, { col: 3, row: 2 }).cards, [card]);
});

// ---- stage 7: splitting a figure's card, pins ----

test("a split: one plot card per plot where the figure was in the file, each the figure's size, following it", () => {
  const { board, plots } = withSplit(BOARD, "f", 3);
  assert.deepEqual(
    board.cards.map((c) => c.id),
    [plots[0].id, plots[1].id, plots[2].id, "a", "b", "c"],
    "in the figure's place, in the order of its plots",
  );
  assert.deepEqual(plots, [
    { id: "c5", kind: "plot", script: "a.jl", figure: 1, plot: 1, size: "L" },
    { id: "c6", kind: "plot", script: "a.jl", figure: 1, plot: 2, size: "L" },
    { id: "c7", kind: "plot", script: "a.jl", figure: 1, plot: 3, size: "L" },
  ]);
  assert.equal(new Set(board.cards.map((c) => c.id)).size, board.cards.length, "every id its own");
  // in the automatic order: they show first, where the figure was
  const shown = arranged(board).instruments;
  assert.deepEqual(
    plots.map((p) => shown.find((i) => i.block === p.id)).map((i) => [i?.col, i?.row]),
    [
      [0, 0],
      [2, 0],
      [4, 0],
    ],
  );
  assert.equal(plotOf(plots[1], 3), "Figure 1 · 2 of 3");
  assert.equal(plotOf(plots[1]), "Figure 1 · 2");
  // a figure's own span: each plot takes it too
  const spanned = withSplit({ ...BOARD, cards: [{ ...BOARD.cards[0], span: [3, 2] }] }, "f", 2).plots;
  assert.deepEqual(
    spanned.map((p) => [p.size, p.span]),
    [
      ["L", [3, 2]],
      ["L", [3, 2]],
    ],
  );
});

test("a split of a figure in a kept place: the first plot takes it, the next beside it while they fit, then below", () => {
  const kept = withLayout(BOARD, moveInstrument(arranged(BOARD), "f", 2, 1));
  const f = kept.cards.find((c) => c.id === "f");
  assert.deepEqual(f?.at, [2, 1]);
  const at = (r: ReturnType<typeof withSplit>) => r.plots.map((p) => r.board.cards.find((c) => c.id === p.id)?.at);
  const two = withSplit(kept, "f", 2);
  assert.deepEqual(at(two), [
    [2, 1],
    [4, 1],
  ]);
  fits(two.board);
  // three: two fit beside each other from column 2 of 6, the third goes on the rows below
  const three = withSplit(kept, "f", 3);
  assert.deepEqual(at(three), [
    [2, 1],
    [4, 1],
    [2, 3],
  ]);
  fits(three.board);
  // the cards that were on the plots' cells made room; the others stayed
  const before = new Map(kept.cards.map((c) => [c.id, c.at]));
  const cells = (x: [number, number] | undefined, size: BoardCard["size"]) => {
    const [w, h] = CELLS[size];
    return Array.from({ length: w * h }, (_, i) => `${(x?.[0] ?? 0) + (i % w)},${(x?.[1] ?? 0) + Math.floor(i / w)}`);
  };
  const plotCells = new Set(at(three).flatMap((x) => cells(x as [number, number], "L")));
  for (const c of three.board.cards)
    if (before.has(c.id) && !cells(before.get(c.id), c.size).some((k) => plotCells.has(k)))
      assert.deepEqual(c.at, before.get(c.id), `${c.id} stays where it was`);
});

test("a split carries the pin; a figure of one plot, a plot card or a variable doesn't split", () => {
  const pinned = withPin(BOARD, "f", "2026-12-14T14:02:11Z");
  assert.equal(pinned.cards[0].pinned, "2026-12-14T14:02:11Z");
  const { plots } = withSplit(pinned, "f", 2);
  assert.deepEqual(
    plots.map((p) => p.pinned),
    ["2026-12-14T14:02:11Z", "2026-12-14T14:02:11Z"],
    "each plot keeps the same run",
  );
  assert.equal(withSplit(BOARD, "f", 1).board, BOARD);
  assert.equal(withSplit(BOARD, "a", 2).board, BOARD);
  assert.equal(withSplit(BOARD, "nope", 2).board, BOARD);
  const once = withSplit(BOARD, "f", 2);
  assert.equal(withSplit(once.board, once.plots[0].id, 2).board, once.board, "a plot card doesn't split again");
});

test("a split's Undo: the Board as it was; after other changes, the plots go and the figure is back in its place", () => {
  const kept = withLayout(BOARD, moveInstrument(arranged(BOARD), "f", 2, 1));
  const fig = kept.cards[0];
  const { board: after, plots } = withSplit(kept, "f", 3);
  assert.equal(withUnsplit(after, kept, after, fig, plots), kept, "nothing else changed: exactly as it was");
  // a card removed meanwhile: the plots go, the figure is back first in the file at its place, the removal kept
  const changed = withoutCard(after, "b");
  const back = withUnsplit(changed, kept, after, fig, plots);
  assert.deepEqual(
    back.cards.map((c) => c.id),
    ["f", "a", "c"],
  );
  assert.deepEqual(back.cards[0].at, [2, 1]);
  fits(back);
  // in the automatic order, too
  const auto = withSplit(BOARD, "f", 2);
  const backAuto = withUnsplit(withoutCard(auto.board, "a"), BOARD, auto.board, BOARD.cards[0], auto.plots);
  assert.deepEqual(backAuto.cards, [BOARD.cards[0], BOARD.cards[2], BOARD.cards[3]]);
});

test("a pin's data: a variable's kept as it is now, with its run; a copy fits the card it is for", () => {
  const theta = { name: "θ", type: "Vector{Float64}", summary: "3-element Vector{Float64}" };
  const pin = variablePin(theta, { kind: "vector", values: [1, 2, 3] }, "2026-12-14T14:02:11Z");
  assert.deepEqual(pin, {
    kind: "variable",
    name: "θ",
    type: "Vector{Float64}",
    summary: "3-element Vector{Float64}",
    values: { kind: "vector", values: [1, 2, 3] },
    time: "2026-12-14T14:02:11Z",
  });
  const card = v("θ", { pinned: pin.time });
  assert.equal(pinFits(card, pin), true);
  assert.equal(pinFits(v("θ"), pin), false, "a live card shows no copy");
  assert.equal(pinFits(card, null), false, "no copy on disk");
  const figPin = {
    kind: "figure" as const,
    run: "r1",
    n: 1,
    source: "a.jl",
    time: pin.time,
    mime: "image/svg+xml",
    picture: "",
  };
  assert.equal(pinFits(card, figPin), false, "a figure's copy isn't a variable's");
  assert.equal(pinFits({ ...BOARD.cards[0], pinned: pin.time }, figPin), true);
  // unpinned: live again, the rest of the card as it was
  assert.deepEqual(withPin(withPin(BOARD, "a", pin.time), "a", undefined), BOARD);
});

test("a pin that is gone says where the copy was kept: .julix in a folder, .paperboat/julix in a hub", () => {
  const card = v("θ", { pinned: "2026-12-14T14:02:11Z" });
  assert.match(pinGone(card, "compare"), /\(\.julix\/boards\/compare\/θ\.json\)/);
  assert.match(pinGone(card, "compare", false), /\(\.julix\/boards\/compare\/θ\.json\)/);
  assert.match(pinGone(card, "compare", true), /\(\.paperboat\/julix\/boards\/compare\/θ\.json\)/);
});

test("a run's time in a card's caption: the time today, the day before it otherwise", () => {
  const now = new Date(2026, 11, 14, 18, 0);
  assert.equal(runTime(new Date(2026, 11, 14, 14, 2).toISOString(), now), "14:02");
  assert.equal(runTime(new Date(2026, 11, 12, 9, 5).toISOString(), now), "12 Dec 09:05");
  assert.equal(runTime("", now), "");
});

test("what a drop would add again: the live card of that variable (a figure always makes a card of its own)", () => {
  const b: Board = {
    name: "B",
    columns: 6,
    cards: [
      { id: "a", kind: "variable", name: "θ", size: "M" },
      { id: "b", kind: "variable", name: "c", size: "S", pinned: "2026-12-14T09:00:00Z" },
      { id: "f", kind: "figure", script: "a.jl", figure: 1, size: "L" },
      { id: "p", kind: "plot", script: "a.jl", figure: 2, plot: 1, size: "L" },
    ],
  };
  assert.equal(cardFor(b, { kind: "variable", name: "θ", type: "Vector{Float64}" })?.id, "a");
  assert.equal(cardFor(b, { kind: "variable", name: "c", type: "Float64" }), undefined, "a pinned card keeps a run");
  // a figure is told by its run, not by its name: a drop is never refused for a card with the same name (julix#271)
  assert.equal(cardFor(b, { kind: "figure", script: "a.jl", figure: 1, run: "r1" }), undefined);
  assert.equal(cardFor(b, { kind: "figure", script: "a.jl", figure: 2, run: "r1" }), undefined);
  assert.equal(cardFor(b, { kind: "figure", script: "b.jl", figure: 1, run: "r1" }), undefined);
});

// ---- julix#271: a figure dropped always lands; figures are told apart by their run, never by their name ----

const fig = (run: string, n: number, source: string, time = ""): Figure => ({
  run,
  n,
  source,
  mime: "image/svg+xml",
  kind: "file",
  time,
});
const drop = (b: Board, d: Parameters<typeof cardOf>[0]) => {
  const card = cardOf(d, b);
  return { board: withDropped(b, card), card };
};

test("a figure dropped twice, or one with the name of a card there, makes a card each time, each with its own id", () => {
  let b: Board = { name: "B", columns: 6, cards: [] };
  const ids: string[] = [];
  for (const d of [
    { kind: "figure", script: "a.jl", figure: 1, run: "r2" },
    { kind: "figure", script: "a.jl", figure: 1, run: "r2" }, // the same figure again
    { kind: "figure", script: "a.jl", figure: 1, run: "r1" }, // the same name from an older run
    { kind: "figure", script: "b.jl", figure: 1, run: "r3" }, // the same name from another script
    { kind: "figure", script: "sub/a.jl", figure: 1, run: "r4" }, // the same file name in another folder
  ] as const) {
    const r = drop(b, d);
    assert.equal(r.board.cards.length, b.cards.length + 1, `${JSON.stringify(d)} lands`);
    ids.push(r.card.id);
    b = r.board;
  }
  assert.equal(new Set(ids).size, 5, "no two cards share an id");
  assert.equal(new Set(b.cards.map((c) => c.id)).size, 5);
});

test("a figure of the Console is told by its run: each run's Figure 1 keeps its own figure", () => {
  const figures = [fig("r4", 1, "console"), fig("r3", 1, "console"), fig("r2", 1, "a.jl")];
  const one = cardOf({ kind: "figure", script: "console", figure: 1, run: "r3" }, { name: "B", columns: 6, cards: [] });
  assert.equal(one.run, "r3");
  assert.deepEqual(figureOf(one, figures), { figure: figures[1] }, "not the newest Console run's Figure 1");
  const gone = figureOf({ ...one, run: "r0" }, figures) as { why: string };
  assert.match(gone.why, /Figure 1 of that run of console is cleared/);
  // a script's figure follows its latest run, and holds no run
  const live = cardOf({ kind: "figure", script: "a.jl", figure: 1, run: "r2" }, { name: "B", columns: 6, cards: [] });
  assert.equal(live.run, undefined);
  assert.deepEqual(figureOf(live, figures), { figure: figures[2] });
  // a split keeps it
  const board: Board = { name: "B", columns: 6, cards: [{ ...one, id: "c1" }] };
  assert.equal(withSplit(board, "c1", 2).plots[1].run, "r3");
});

test("cards that share a name show apart: the script, else the run's order, the oldest card keeping the plain name", () => {
  const f = (id: string, script: string, n = 1, more: Partial<BoardCard> = {}): BoardCard => ({
    id,
    kind: "figure",
    script,
    figure: n,
    size: "L",
    ...more,
  });
  const names = (cards: BoardCard[]) => Object.values(kitCards({ name: "B", columns: 6, cards })).map((c) => c.name);
  assert.deepEqual(names([f("a", "a.jl", 1), f("b", "b.jl", 1)]), ["Figure 1 · a.jl", "Figure 1 · b.jl"]);
  assert.deepEqual(names([f("a", "a.jl", 1), f("b", "a.jl", 2)]), ["Figure 1", "Figure 2"], "no clash, no suffix");
  // the same script twice: a number, counted from the end of the file (a drop goes first), so a drop renames no other
  assert.deepEqual(names([f("c", "a.jl"), f("b", "a.jl"), f("a", "a.jl")]), [
    "Figure 1 (3)",
    "Figure 1 (2)",
    "Figure 1",
  ]);
  assert.deepEqual(names([f("c", "a.jl"), f("b", "a.jl"), f("x", "b.jl")]), [
    "Figure 1 · a.jl (2)",
    "Figure 1 · a.jl",
    "Figure 1 · b.jl",
  ]);
  const two = kitCards({
    name: "B",
    columns: 6,
    cards: [f("a", "console", 1, { run: "r1" }), f("b", "console", 1, { run: "r2" })],
  });
  assert.notEqual(two.a.name, two.b.name);
  // a variable and a figure never clash
  assert.deepEqual(names([v("θ"), v("c")]), ["θ", "c"]);
});
