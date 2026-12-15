// Taking figures away without a browser (client/figure/removal.ts, julix#266): which cards of which Boards show a
// figure, the question that names the Boards, and a removal's Undo putting each card back where it stood.
import assert from "node:assert/strict";
import { test } from "node:test";
import type * as Removal from "../client/figure/removal.ts";
import type { Board, BoardCard, BoardFile } from "../shared/boards.ts";
import type { Figure } from "../shared/types.ts";
import { bundled } from "./bundle.ts";

const { figureName, figuresName, holders, listOf, question, showsFigure, withCardsBack, withoutCards } =
  await bundled<typeof Removal>("client/figure/removal.ts");

const fig = (run: string, n: number, source = "a.jl", time = `t-${run}`): Figure => ({
  run,
  n,
  mime: "image/svg+xml",
  source,
  kind: "file",
  time,
});
const card = (id: string, more: Partial<BoardCard> = {}): BoardCard => ({
  id,
  kind: "figure",
  script: "a.jl",
  figure: 1,
  size: "L",
  ...more,
});
const file = (name: string, cards: BoardCard[]): BoardFile => ({
  file: name.toLowerCase(),
  board: { name, columns: 6, cards },
});

// the newest run first, as the server lists them
const list = [fig("r2", 1), fig("r2", 2), fig("r1", 1), fig("r1", 2), fig("o1", 1, "b.jl")];

test("a live card shows figure n of its script's latest run, and no other", () => {
  assert.equal(showsFigure(card("c1"), list[0], list), true, "r2/1 is the latest run's figure 1");
  assert.equal(showsFigure(card("c1"), list[2], list), false, "r1/1 is an older run's: the card follows r2");
  assert.equal(showsFigure(card("c2", { figure: 2 }), list[1], list), true);
  assert.equal(showsFigure(card("c1"), list[4], list), false, "another script's figure 1");
  assert.equal(showsFigure({ id: "v", kind: "variable", name: "θ", size: "S" }, list[0], list), false);
  // a plot card after a split follows its figure too
  assert.equal(showsFigure(card("p1", { kind: "plot", plot: 2 }), list[0], list), true);
});

test("a pinned card keeps the run of its time: only that run's figure is on the Board", () => {
  const pinned = card("c1", { pinned: "t-r1" });
  assert.equal(showsFigure(pinned, list[2], list), true);
  assert.equal(showsFigure(pinned, list[0], list), false, "the latest run's figure 1 is not the one it keeps");
});

test("a card that keeps a Console run shows that run's figure", () => {
  const c = card("c1", { script: "console", run: "k1" });
  assert.equal(showsFigure(c, fig("k1", 1, "console"), list), true);
  assert.equal(showsFigure(c, fig("k2", 1, "console"), list), false);
});

test("the Boards a figure is on, each with its cards; a Board without it is left out", () => {
  const on = file("Compare damping", [card("c1"), card("c2", { figure: 2 })]);
  const other = file("Phase", [card("c1", { script: "b.jl" })]);
  const pinnedOld = file("Old", [card("c1", { pinned: "t-r1" })]);
  const none = file("Vars", [{ id: "v", kind: "variable", name: "θ", size: "S" }]);
  const boards = [on, other, pinnedOld, none];
  const r2 = holders(boards, [list[0]], list);
  assert.deepEqual(
    r2.map((h) => [h.board.name, h.cards.map((c) => c.id)]),
    [["Compare damping", ["c1"]]],
  );
  const both = holders(boards, [list[0], list[1], list[2]], list);
  assert.deepEqual(
    both.map((h) => [h.board.name, h.cards.map((c) => c.id)]),
    [
      ["Compare damping", ["c1", "c2"]],
      ["Old", ["c1"]],
    ],
  );
  assert.deepEqual(holders(boards, [list[3]], list), [], "an old run's figure 2 is on no Board");
  assert.deepEqual(holders([], list, list), []);
});

test("the words: a figure, several, the Boards in a sentence, the question", () => {
  assert.equal(figureName(list[0]), "Figure 1 of a.jl");
  assert.equal(figureName({ n: 3, source: "src/deep/b.jl" }), "Figure 3 of b.jl");
  assert.equal(figuresName([list[0]]), "Figure 1 of a.jl");
  assert.equal(figuresName([list[0], list[1]]), "2 figures of a.jl");
  assert.equal(figuresName([list[0], list[4]]), "2 figures");
  assert.equal(listOf([]), "");
  assert.equal(listOf(["A"]), "A");
  assert.equal(listOf(["A", "B"]), "A and B");
  assert.equal(listOf(["A", "B", "C"]), "A, B and C");
  const q1 = question([list[0]], [file("Compare damping", [])]);
  assert.match(q1, /Board “Compare damping”/);
  assert.match(q1, /Deleting it takes it off it too/);
  const q2 = question([list[0], list[1]], [file("A", []), file("B", [])]);
  assert.match(q2, /Boards “A” and “B”/);
  assert.match(q2, /They are/);
});

test("Undo puts each card back where it stood, a Board that changed meanwhile keeping its other changes", () => {
  const c = [card("c1"), card("c2", { size: "S" }), card("c3"), card("c4", { size: "M" })];
  const b: Board = { name: "B", columns: 6, cards: c };
  const { board, was } = withoutCards(b, ["c1", "c3"]);
  assert.deepEqual(
    board.cards.map((x) => x.id),
    ["c2", "c4"],
  );
  assert.deepEqual(
    was.map((w) => [w.card.id, w.index]),
    [
      ["c1", 0],
      ["c3", 2],
    ],
  );
  assert.deepEqual(withCardsBack(board, was).cards, c);
  // a card added meanwhile stays, the two back at their places
  const meanwhile = { ...board, cards: [card("c9"), ...board.cards] };
  assert.deepEqual(
    withCardsBack(meanwhile, was).cards.map((x) => x.id),
    ["c1", "c9", "c3", "c2", "c4"],
  );
  // twice is once; a card that is back already is left
  assert.deepEqual(withCardsBack(withCardsBack(board, was), was).cards, c);
  assert.equal(withoutCards(b, ["nope"]).board.cards.length, 4);
});
