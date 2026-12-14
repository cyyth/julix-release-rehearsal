// A Board as Julix keeps it (shared/boards.ts, `.julix/boards/<file>.toml`) and as the kit's Board takes it
// (@paperboatlab/ui/board: the cards by id and a layout). Pure: test/boardModel.test.ts runs it without a browser.
//
// Where a card sits is kept in its own [[card]] table (`size`, `at`, `span`), so the kit's layout is made from the
// cards (`layoutOf`) and an arrangement it hands back is written into them again (`withLayout`), resolved to the
// places the Board shows: a file never holds two cards on one cell.
import {
  arrange,
  layoutOf as recorded,
  placeCard,
  type BoardCard as KitCard,
  type BoardLayout,
  type Size as KitSize,
} from "@paperboatlab/ui/board";
import { type Board, type BoardCard, type BoardFile, type BoardSize, boardFile } from "../../shared/boards.ts";
import type { Figure } from "../../shared/types.ts";

/** A Board's S, M, L and XL as the kit names them. */
export const KIT_SIZE: Record<BoardSize, KitSize> = { S: "compact", M: "normal", L: "large", XL: "xlarge" };
export const SIZE_OF: Record<KitSize, BoardSize> = { compact: "S", normal: "M", large: "L", xlarge: "XL" };

/** What a card is called: a variable by its name, a figure as "Figure n", a plot as "Figure n · plot p". */
export function cardName(c: BoardCard): string {
  if (c.kind === "variable") return c.name ?? c.id;
  return c.kind === "plot" ? `Figure ${c.figure} · plot ${c.plot}` : `Figure ${c.figure}`;
}

/** The kit's cards: each in the order the file lists it, named, every one resizable (its corner, in Arrange). */
export function kitCards(b: Board): Record<string, KitCard & { card: BoardCard }> {
  const out: Record<string, KitCard & { card: BoardCard }> = {};
  b.cards.forEach((c, order) => {
    out[c.id] = { card: c, name: cardName(c), size: KIT_SIZE[c.size], order, resizable: true };
  });
  return out;
}

/** The layout the kit's Board takes: each card's size, kept place and own span; undefined when no card has a place or
 *  a span of its own (the automatic order), so Reset layout is off. */
export function layoutOf(b: Board): BoardLayout | undefined {
  if (!b.cards.some((c) => c.at || c.span)) return undefined;
  return {
    columns: b.columns,
    instruments: b.cards.map((c) => ({
      block: c.id,
      size: KIT_SIZE[c.size],
      ...(c.at ? { at: c.at } : {}),
      ...(c.span ? { span: c.span } : {}),
    })),
  };
}

/** The Board with the kit's arrangement written into its cards. The kit hands back a layout whose card listed first
 *  takes its cell and the others make room, so it is laid out here first, on the Board's own columns, and each card
 *  keeps the place it has there. `undefined` (Reset layout): every card back in the automatic order at its size. A
 *  layout's tabs and decorations are not Julix's (a Board is one page; its tabs are the folder's Boards). */
export function withLayout(b: Board, next: BoardLayout | undefined): Board {
  if (!next) return { ...b, cards: b.cards.map(({ at: _at, span: _span, ...c }) => c) };
  const cards = kitCards(b);
  const flat: BoardLayout = { ...next, tabs: undefined, decorations: undefined, columns: b.columns };
  const placed = recorded(arrange(cards, flat, b.columns));
  const by = new Map((placed.instruments ?? []).map((i) => [i.block, i]));
  return {
    ...b,
    cards: b.cards.map((c) => {
      const i = by.get(c.id);
      if (!i) return c;
      const { at: _at, span: _span, ...rest } = c;
      return {
        ...rest,
        size: i.size ? SIZE_OF[i.size] : c.size,
        ...(i.at ? { at: i.at } : {}),
        ...(i.span ? { span: i.span } : {}),
      };
    }),
  };
}

/** The Board without a card. */
export const withoutCard = (b: Board, id: string): Board => ({ ...b, cards: b.cards.filter((c) => c.id !== id) });

/** The Board with `card` back at `index` (Undo of a removal), unless it is there already. */
export function withCard(b: Board, card: BoardCard, index: number): Board {
  if (b.cards.some((c) => c.id === card.id)) return b;
  const cards = [...b.cards];
  cards.splice(Math.min(Math.max(0, index), cards.length), 0, card);
  return { ...b, cards };
}

/** A new Board's name: "Board 1", or the first number no Board has. */
export function freshName(boards: readonly BoardFile[]): string {
  const taken = new Set(boards.map((b) => b.board.name));
  const files = new Set(boards.map((b) => b.file));
  let n = boards.length + 1;
  while (taken.has(`Board ${n}`) || files.has(boardFile(`Board ${n}`))) n++;
  return `Board ${n}`;
}

/** The file a new Board's name makes, `-2`, `-3`… when another Board has it (as the server's rename does). */
export function freshFile(name: string, boards: readonly BoardFile[]): string {
  const files = new Set(boards.map((b) => b.file));
  const base = boardFile(name);
  let file = base;
  for (let n = 2; files.has(file); n++) file = `${base}-${n}`;
  return file;
}

/** The Board the key opens: the one used last (kept per folder in the browser), else the first. */
export function lastUsed(boards: readonly BoardFile[], last: string | null | undefined): BoardFile | undefined {
  return boards.find((b) => b.file === last) ?? boards[0];
}

/** Where the browser keeps the Board used last in a folder. */
export const lastKey = (root: string) => `julix.board:${root}`;

/** What a figure or plot card shows: figure `figure` of its script's latest run that made figures, or why there is
 *  none. `figures` is the server's list, the newest run first. */
export function figureOf(c: BoardCard, figures: readonly Figure[]): { figure: Figure } | { why: string } {
  const mine = figures.filter((f) => f.source === c.script);
  if (!mine.length) return { why: `No figures from ${c.script} yet: run it (F5)` };
  const run = mine[0].run;
  const figure = mine.find((f) => f.run === run && f.n === c.figure);
  return figure ? { figure } : { why: `The latest run of ${c.script} made no figure ${c.figure}` };
}

/** How a variable card shows its value when its file doesn't say: a number as a number, a vector as a small plot, a
 *  matrix as a small table. */
export function showOf(c: BoardCard, kind: "scalar" | "vector" | "matrix" | undefined): "number" | "table" | "plot" {
  if (c.show) return c.show;
  return kind === "vector" ? "plot" : kind === "matrix" ? "table" : "number";
}

/** What is dragged out of the Workspace panel to a Board: a variable by its row, a whole figure by its card. */
export type Dragged =
  | { kind: "variable"; name: string; type: string }
  | { kind: "figure"; script: string; figure: number };
/** The drag's own type in its `dataTransfer`: the Board takes a drag that has it (its data stays in the page). */
export const DRAG_TYPE = "application/x-julix-card";

/** A dragged thing's name, as its card will be called. */
export const draggedName = (d: Dragged) => (d.kind === "variable" ? d.name : `Figure ${d.figure}`);

/** The size a dropped card takes: a figure L; a vector, range, matrix or array M (a small plot or table); else S. */
export function dropSize(d: Dragged): BoardSize {
  if (d.kind === "figure") return "L";
  return /^(Vector|Matrix|Array|StepRange|UnitRange|LinRange|StepRangeLen|AbstractRange)\b/.test(d.type) ? "M" : "S";
}

/** A card id no card of the Board has: c1, c2, … */
export function freshId(b: Board): string {
  const taken = new Set(b.cards.map((c) => c.id));
  let n = b.cards.length + 1;
  while (taken.has(`c${n}`)) n++;
  return `c${n}`;
}

/** The card a drop makes on Board `b`: live (it follows each run), at its drop size. */
export function cardOf(d: Dragged, b: Board): BoardCard {
  const id = freshId(b);
  const size = dropSize(d);
  return d.kind === "variable"
    ? { id, kind: "variable", name: d.name, size }
    : { id, kind: "figure", script: d.script, figure: d.figure, size };
}

/** The Board with a dropped card: first in its file; at the cell it was let go on (the others making room, every
 *  place resolved as `withLayout` does), or in the automatic order when no cell is given (a drop on the Board's tab)
 *  or the Board was empty. */
export function withDropped(b: Board, card: BoardCard, at?: { col: number; row: number }): Board {
  const next = { ...b, cards: [card, ...b.cards] };
  if (!at || !b.cards.length) return next;
  return withLayout(next, placeCard(layoutOf(next), card.id, at, "", KIT_SIZE[card.size]));
}
