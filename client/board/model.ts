// A Board as Julix keeps it (shared/boards.ts, `.julix/boards/<file>.toml`, in a hub `.paperboat/julix/boards/`) and as the kit's Board takes it
// (@paperboatlab/ui/board: the cards by id and a layout). Pure: test/boardModel.test.ts runs it without a browser.
//
// Where a card sits is kept in its own [[card]] table (`size`, `at`, `span`), so the kit's layout is made from the
// cards (`layoutOf`) and an arrangement it hands back is written into them again (`withLayout`), resolved to the
// places the Board shows: a file never holds two cards on one cell.
import { shortWhen } from "@paperboatlab/ui";
import {
  arrange,
  CELLS,
  layoutOf as recorded,
  placeCard,
  type BoardCard as KitCard,
  type BoardLayout,
  type Size as KitSize,
} from "@paperboatlab/ui/board";
import {
  type Board,
  type BoardCard,
  type BoardFile,
  type BoardSize,
  boardFile,
  type Pinned,
  type PinnedVariable,
} from "../../shared/boards.ts";
import type { Figure, Values, Variable } from "../../shared/types.ts";

/** A Board's S, M, L and XL as the kit names them. */
export const KIT_SIZE: Record<BoardSize, KitSize> = { S: "compact", M: "normal", L: "large", XL: "xlarge" };
export const SIZE_OF: Record<KitSize, BoardSize> = { compact: "S", normal: "M", large: "L", xlarge: "XL" };

/** What a card is called: a variable by its name, a figure as "Figure n", a plot as "Figure n · plot p". */
export function cardName(c: BoardCard): string {
  if (c.kind === "variable") return c.name ?? c.id;
  return c.kind === "plot" ? `Figure ${c.figure} · plot ${c.plot}` : `Figure ${c.figure}`;
}

const fileName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** Each card's name as the Board shows it. Cards are told by their id and, for a figure, by its run, never by their
 *  name, so several can share one ("Figure 1"): those that come from different scripts say which ("Figure 1 · a.jl"),
 *  and what is still the same is numbered, counting from the end of the file, so the card first dropped keeps the
 *  plain name and the next ones (a drop goes first in the file) never rename the cards there. */
export function shownNames(b: Board): Map<string, string> {
  const group = (names: Map<string, string>) => {
    const by = new Map<string, BoardCard[]>();
    for (const c of b.cards) by.set(names.get(c.id) as string, [...(by.get(names.get(c.id) as string) ?? []), c]);
    return [...by.values()].filter((g) => g.length > 1);
  };
  const names = new Map(b.cards.map((c) => [c.id, cardName(c)]));
  for (const g of group(names)) {
    const scripts = new Set(g.map((c) => c.script));
    if (scripts.size > 1) for (const c of g) names.set(c.id, `${names.get(c.id)} · ${fileName(c.script ?? "")}`);
  }
  for (const g of group(names)) {
    const base = names.get(g[0].id) as string;
    g.reverse().forEach((c, i) => {
      if (i) names.set(c.id, `${base} (${i + 1})`);
    });
  }
  return names;
}

/** The kit's cards: each in the order the file lists it, named (`shownNames`), every one resizable (its corner, in
 *  Arrange). */
export function kitCards(b: Board): Record<string, KitCard & { card: BoardCard }> {
  const out: Record<string, KitCard & { card: BoardCard }> = {};
  const names = shownNames(b);
  b.cards.forEach((c, order) => {
    out[c.id] = { card: c, name: names.get(c.id), size: KIT_SIZE[c.size], order, resizable: true };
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

/** One card's place as the kit names it: its size, its cell and its own span. */
type Place = { block: string; size?: KitSize; at?: [number, number]; span?: [number, number] };
const placeKey = (p: Place | undefined) => JSON.stringify([p?.size, p?.at, p?.span]);

/** Every card of the Board where it shows (each with its cell, the automatic order's too). */
const placesOf = (b: Board): Place[] => recorded(arrange(kitCards(b), layoutOf(b), b.columns)).instruments ?? [];

/** The Board with one card at `place` (its size, cell, span), the others where they show, making room for it as the
 *  kit's own move does. A Board without that card is left as it is. */
export function withPlace(b: Board, place: Place): Board {
  if (!b.cards.some((c) => c.id === place.block)) return b;
  const rest = placesOf(b).filter((i) => i.block !== place.block);
  return withLayout(b, { columns: b.columns, instruments: [place, ...rest] });
}

/** What an arrangement the kit hands back changes, as a change of a Board: only the card it moved or resized (the
 *  kit lists it first), made on whatever the Board is when it is kept, so a change another page made to another card
 *  meanwhile stays. Nothing when that card is where it was (the layout only lost a card that was removed); every card
 *  back in the automatic order on Reset layout (`undefined`). `b`: the Board the arrangement was made on. */
export function layoutChange(b: Board, next: BoardLayout | undefined): (b: Board) => Board {
  if (!next) return (x) => withLayout(x, undefined);
  const lead = next.instruments?.[0];
  if (!lead) return (x) => x;
  const was = placesOf(b).find((i) => i.block === lead.block);
  const place: Place = {
    block: lead.block,
    ...(lead.size ? { size: lead.size } : {}),
    ...(lead.at ? { at: lead.at } : {}),
    ...(lead.span ? { span: lead.span } : {}),
  };
  if (!was || placeKey(was) === placeKey(place)) return (x) => x;
  return (x) => withPlace(x, place);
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

/** A new Board's name: "Board 1", or the first number no Board has and whose file no Board and no other file in the
 *  folder's boards (`taken`: one that isn't a Board, left as it is) has. */
export function freshName(boards: readonly BoardFile[], taken: readonly string[] = []): string {
  const names = new Set(boards.map((b) => b.board.name));
  const files = new Set([...boards.map((b) => b.file), ...taken]);
  let n = boards.length + 1;
  while (names.has(`Board ${n}`) || files.has(boardFile(`Board ${n}`))) n++;
  return `Board ${n}`;
}

/** The file a new Board's name makes, `-2`, `-3`… when another Board or a file that isn't one (`taken`) has it (as the
 *  server's rename does). */
export function freshFile(name: string, boards: readonly BoardFile[], taken: readonly string[] = []): string {
  const files = new Set([...boards.map((b) => b.file), ...taken]);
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

/** What a figure or plot card shows: figure `figure` of its script's latest run that made figures (of its own run,
 *  for a card that keeps one: a Console figure), or why there is none. `figures` is the server's list, the newest run
 *  first. */
export function figureOf(c: BoardCard, figures: readonly Figure[]): { figure: Figure } | { why: string } {
  if (c.run) {
    const figure = figures.find((f) => f.run === c.run && f.n === c.figure);
    return figure ? { figure } : { why: `Figure ${c.figure} of that run of ${c.script} is cleared` };
  }
  const mine = figures.filter((f) => f.source === c.script);
  if (!mine.length) return { why: `No figures from ${c.script} now: run it (F5), and the card fills again` };
  const run = mine[0].run;
  const figure = mine.find((f) => f.run === run && f.n === c.figure);
  return figure ? { figure } : { why: `The latest run of ${c.script} made no figure ${c.figure}` };
}

/** How a variable card shows its value: a number as a number, a vector or a matrix as a table of its values (never as
 *  a graph, whatever its file says: a vector holds no times), a time series as a graph. `show` in the file picks
 *  between those a value can take: a number or a table for a vector or a matrix, a number or a graph for a series. */
export function showOf(c: BoardCard, kind: Values["kind"] | undefined): "number" | "table" | "plot" {
  const fit = kind === "series" ? "plot" : kind === "vector" || kind === "matrix" ? "table" : "number";
  return c.show === "number" || c.show === fit ? c.show : fit;
}

/** A variable's type that holds an array of numbers (a vector, a range, a matrix), shown as its values. */
const ARRAY_TYPE =
  /^((Base|LinearAlgebra)\.)?(Vector|Matrix|Array|BitVector|BitMatrix|BitArray|Adjoint|Transpose|SubArray|OneTo|StepRange|UnitRange|LinRange|StepRangeLen|AbstractRange)\b/;
/** A variable's type that may be one of JulixBase's time series (the session says, by its module), shown as a graph. */
export const SERIES_TYPE = /^(JulixBase\.)?(Series|ResultSeries|SystemRun)\b/;

/** What is dragged out of the Workspace panel to a Board: a variable by its row, a whole figure by its card. */
export type Dragged =
  | { kind: "variable"; name: string; type: string }
  | { kind: "figure"; script: string; figure: number; run?: string };
/** The drag's own type in its `dataTransfer`: the Board takes a drag that has it (its data stays in the page). */
export const DRAG_TYPE = "application/x-julix-card";

/** A dragged thing's name, as its card will be called. */
export const draggedName = (d: Dragged) => (d.kind === "variable" ? d.name : `Figure ${d.figure}`);

/** The size a dropped card takes: a figure L; a vector, range, matrix or array M (a small table), a time series M (a
 *  small graph); else S. */
export function dropSize(d: Dragged): BoardSize {
  if (d.kind === "figure") return "L";
  return ARRAY_TYPE.test(d.type) || SERIES_TYPE.test(d.type) ? "M" : "S";
}

/** The card of Board `b` that shows what is dragged already, if any: a live variable card of that name (a drop doesn't
 *  add it again). A figure never has one: it is told by its run, not by its name, so two with the name "Figure 1"
 *  (another script's, another run's, the same one dropped again) each make a card (julix#271). */
export function cardFor(b: Board, d: Dragged): BoardCard | undefined {
  if (d.kind !== "variable") return undefined;
  return b.cards.find((c) => c.kind === "variable" && c.name === d.name && !c.pinned);
}

/** The source of a run made in the Console (server/runRoutes.ts). */
export const CONSOLE = "console";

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
    : {
        id,
        kind: "figure",
        script: d.script,
        figure: d.figure,
        // the Console's figures aren't a script's runs again: each keeps the run it was dropped from
        ...(d.script === CONSOLE && d.run ? { run: d.run } : {}),
        size,
      };
}

/** The Board with a dropped card: first in its file; at the cell it was let go on (the others making room, every
 *  place resolved as `withLayout` does), or in the automatic order when no cell is given (a drop on the Board's tab)
 *  or the Board was empty. */
export function withDropped(b: Board, card: BoardCard, at?: { col: number; row: number }): Board {
  const next = { ...b, cards: [card, ...b.cards] };
  if (!at || !b.cards.length) return next;
  return withLayout(next, placeCard(layoutOf(next), card.id, at, "", KIT_SIZE[card.size]));
}

// ---- Splitting a figure's card into its plots (stage 7) ----

/** A plot card's place in its figure: "Figure 1 · 2 of 3". */
export const plotOf = (c: BoardCard, count?: number) => `Figure ${c.figure} · ${c.plot}${count ? ` of ${count}` : ""}`;

/** Figure card `id` split into `count` plot cards, in its place: where it was in the file, one after the other, each
 *  the figure's size (a plot needs the room its figure had to be read). When the figure had a kept place, the first
 *  plot takes it and the next ones go beside it while they fit in the columns, then on the rows below (they take their
 *  cells first, the other cards make room). Each follows the same script and figure, and keeps the figure's pin.
 *  `plots` are the new cards, in order. Unchanged when `id` is no figure's card or the figure has fewer than two
 *  plots. */
export function withSplit(b: Board, id: string, count: number): { board: Board; plots: BoardCard[] } {
  const index = b.cards.findIndex((c) => c.id === id);
  const fig = b.cards[index];
  if (fig?.kind !== "figure" || count < 2) return { board: b, plots: [] };
  const [w, h] = fig.span ?? CELLS[KIT_SIZE[fig.size]];
  const across = fig.at ? Math.max(1, Math.floor((b.columns - fig.at[0]) / w)) : 1;
  const plots: BoardCard[] = [];
  let taken: Board = b;
  for (let p = 1; p <= count; p++) {
    const k = p - 1;
    const card: BoardCard = {
      id: freshId(taken),
      kind: "plot",
      script: fig.script,
      figure: fig.figure,
      ...(fig.run ? { run: fig.run } : {}),
      plot: p,
      size: fig.size,
      ...(fig.span ? { span: fig.span } : {}),
      ...(fig.at
        ? { at: [fig.at[0] + (k % across) * w, fig.at[1] + Math.floor(k / across) * h] as [number, number] }
        : {}),
      ...(fig.pinned ? { pinned: fig.pinned } : {}),
    };
    plots.push(card);
    taken = { ...taken, cards: [...taken.cards, card] };
  }
  const cards = [...b.cards];
  cards.splice(index, 1, ...plots);
  const next = { ...b, cards };
  if (!fig.at) return { board: next, plots };
  // laid out with the plots first, so they take the figure's cells and the others make room
  const ids = new Set(plots.map((c) => c.id));
  const all = layoutOf(next)?.instruments ?? [];
  const first = {
    columns: b.columns,
    instruments: [...all.filter((i) => ids.has(i.block)), ...all.filter((i) => !ids.has(i.block))],
  };
  return { board: withLayout(next, first), plots };
}

/** Undo of a split: the Board as it was before (`before`) when nothing else changed since (`after`); else the plot
 *  cards taken away and the figure's card put back where it was in the file (in its kept place, the others making
 *  room). */
export function withUnsplit(b: Board, before: Board, after: Board, fig: BoardCard, plots: readonly BoardCard[]): Board {
  if (JSON.stringify(b) === JSON.stringify(after)) return before;
  const ids = new Set(plots.map((c) => c.id));
  const index = before.cards.findIndex((c) => c.id === fig.id);
  const back = withCard({ ...b, cards: b.cards.filter((c) => !ids.has(c.id)) }, fig, index);
  if (!fig.at || back === b) return back;
  const all = layoutOf(back)?.instruments ?? [];
  return withLayout(back, {
    columns: b.columns,
    instruments: [...all.filter((i) => i.block === fig.id), ...all.filter((i) => i.block !== fig.id)],
  });
}

// ---- Pins (stage 7): a pinned card keeps its run ----

/** The card pinned to the run of `time` (its data kept beside the Board), or live again (`time` undefined). */
export function withPin(b: Board, id: string, time: string | undefined): Board {
  return {
    ...b,
    cards: b.cards.map((c) => {
      if (c.id !== id) return c;
      const { pinned: _was, ...rest } = c;
      return time ? { ...rest, pinned: time } : rest;
    }),
  };
}

/** What a pinned variable card keeps: the variable as it is now and its numbers, from the run of `time`. */
export const variablePin = (v: Variable, values: Values | null, time: string): PinnedVariable => ({
  kind: "variable",
  name: v.name,
  type: v.type,
  summary: v.summary,
  values,
  time,
});

/** Whether pinned data is a copy this card can show: a variable's for a variable card, a figure's for the others. */
export const pinFits = (c: BoardCard, pin: Pinned | null | undefined): pin is Pinned =>
  !!pin && !!c.pinned && (pin.kind === "variable") === (c.kind === "variable");

/** A run's time as a card's caption shows it: "14:02" (today), else "12 Dec 14:02". */
export const runTime = (iso: string, now = new Date()): string => shortWhen(iso, { now, time: true });

/** What a pinned card says when its copy beside the Board is missing. */
export const pinGone = (c: BoardCard, file: string, hub = false) =>
  `Its pinned copy is gone (${hub ? ".paperboat/julix" : ".julix"}/boards/${file}/${c.id}.json): unpin it to follow the script again`;
