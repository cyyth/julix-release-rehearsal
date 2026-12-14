// The Board as Julix keeps it and as the kit's Board takes it (client/board/model.ts): the layout made from the cards,
// an arrangement written back into them with no two cards on one cell, Reset layout, a removal and its Undo, new names
// and files, the figure a card shows and how a variable shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import type * as Kit from "@paperboatlab/ui/board";
import type * as Model from "../client/board/model.ts";
import type { Board, BoardCard } from "../shared/boards.ts";
import type { Figure } from "../shared/types.ts";
import { bundled } from "./bundle.ts";

const { figureOf, freshFile, freshName, kitCards, lastUsed, layoutOf, showOf, withCard, withLayout, withoutCard } =
  await bundled<typeof Model>("client/board/model.ts");
const { arrange, moveInstrument, resizeInstrument, spanInstrument } = await bundled<typeof Kit>(
  "node_modules/@paperboatlab/ui/src/board/layout.ts",
);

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
  assert.match((figureOf({ ...card, script: "c.jl" }, figures) as { why: string }).why, /No figures from c\.jl yet/);
  assert.equal(showOf(v("x"), "scalar"), "number");
  assert.equal(showOf(v("x"), "vector"), "plot");
  assert.equal(showOf(v("x"), "matrix"), "table");
  assert.equal(showOf(v("x"), undefined), "number");
  assert.equal(showOf(v("x", { show: "table" }), "vector"), "table");
});
