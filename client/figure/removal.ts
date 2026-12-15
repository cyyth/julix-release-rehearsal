// Taking figures away (julix#266, #277), pure: which Boards a figure is on, and the words the question and the notes
// use. No React and no page, so test/figureRemoval.test.ts runs it without a browser.
import type { Board, BoardCard, BoardFile } from "../../shared/boards.ts";
import type { Figure } from "../../shared/types.ts";
import { figureOf, withCard, withoutCard } from "../board/model.ts";

/** Whether `card` shows `f`: a live card follows figure `n` of its script's latest run (as the Board draws it); a card
 *  pinned keeps the run of its time; a card that keeps a Console run follows that run. */
export function showsFigure(card: BoardCard, f: Figure, figures: readonly Figure[]): boolean {
  if (card.kind === "variable" || card.figure !== f.n) return false;
  if (card.run) return card.run === f.run;
  if (card.script !== f.source) return false;
  if (card.pinned) return card.pinned === f.time;
  const now = figureOf(card, figures);
  return "figure" in now && now.figure.run === f.run && now.figure.n === f.n;
}

/** The Boards the figures `gone` are on, each with the cards that show them (a Board that has none is left out). */
export function holders(
  boards: readonly BoardFile[],
  gone: readonly Figure[],
  figures: readonly Figure[],
): { file: string; board: Board; cards: BoardCard[] }[] {
  const out: { file: string; board: Board; cards: BoardCard[] }[] = [];
  for (const { file, board } of boards) {
    const cards = board.cards.filter((c) => gone.some((f) => showsFigure(c, f, figures)));
    if (cards.length) out.push({ file, board, cards });
  }
  return out;
}

/** A figure as the page calls it: "Figure 1", with its script when it isn't plain ("Figure 1 of a.jl"). */
export const figureName = (f: Pick<Figure, "n" | "source">) =>
  `Figure ${f.n}${f.source ? ` of ${f.source.slice(f.source.lastIndexOf("/") + 1)}` : ""}`;

/** What the figures are called together: one by its name, several as "3 figures of a.jl". */
export function figuresName(gone: readonly Pick<Figure, "n" | "source">[]): string {
  if (gone.length === 1) return figureName(gone[0]);
  const scripts = new Set(gone.map((f) => f.source.slice(f.source.lastIndexOf("/") + 1)));
  return `${gone.length} figures${scripts.size === 1 ? ` of ${[...scripts][0]}` : ""}`;
}

/** Names in a sentence: "A", "A and B", "A, B and C". */
export const listOf = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The question when the figures are on a Board: which, and what Delete does. */
export function question(gone: readonly Pick<Figure, "n" | "source">[], on: readonly { board: Board }[]): string {
  const names = on.map((h) => `“${h.board.name}”`);
  const what = gone.length === 1 ? "It is" : "They are";
  return `${what} on the Board${names.length > 1 ? "s" : ""} ${listOf(names)}. Deleting ${gone.length === 1 ? "it takes it" : "them takes them"} off ${names.length > 1 ? "them" : "it"} too.`;
}

/** The Board without these cards, and what Undo needs to put each back: the card, and where it stood. */
export function withoutCards(
  b: Board,
  ids: readonly string[],
): { board: Board; was: { card: BoardCard; index: number }[] } {
  const was = b.cards.flatMap((card, index) => (ids.includes(card.id) ? [{ card, index }] : []));
  return { board: ids.reduce(withoutCard, b), was };
}

/** The Board with those cards back where they stood (oldest place first, so each index holds). */
export const withCardsBack = (b: Board, was: readonly { card: BoardCard; index: number }[]): Board =>
  was.reduce((x, w) => withCard(x, w.card, w.index), b);
