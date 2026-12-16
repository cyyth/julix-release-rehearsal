// Taking figures away (julix#266, #277): a figure's card in the Figures tab deleted (its ×, Delete on it, the × of its
// run), and the Figure pane's Clear figure.
//
// Delete asks first when the figure is on a Board (which one it names; Cancel is the default); a figure on no Board goes
// at once. Either way a note offers Undo: the figure's files come back, and the cards it was taken off are put back
// where they stood. Clear figure never asks and never touches a Board: the figure is gone from the pane and the tab, and
// its cards stay (a live one says its figure is cleared, until the script runs again).
import type { Ask, ToastNews } from "@paperboatlab/ui";
import { useRef, useState } from "react";
import { api } from "../api.ts";
import { HELP, toast } from "../help.ts";
import type { BoardCard } from "../../shared/boards.ts";
import type { Figure } from "../../shared/types.ts";
import type { Boards } from "../board/useBoards.ts";
import { figuresName, holders, listOf, question, withCardsBack, withoutCards } from "./removal.ts";

type Taken = {
  tokens: string[];
  boards: { file: string; was: { card: BoardCard; index: number }[]; pins: Map<string, unknown> }[];
};

export function useFigureRemoval({
  figures,
  boards,
  show,
  fail,
  reload,
  gone,
}: {
  figures: readonly Figure[];
  boards: Boards;
  show: (t: ToastNews & { id?: number }) => void;
  fail: (e: unknown) => void;
  /** The figures read again. */
  reload: () => void;
  /** Figures taken away: the Figure pane closes when it showed one of them. */
  gone: (taken: readonly Figure[]) => void;
}) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const live = useRef({ figures, boards });
  live.current = { figures, boards };

  /** The figures' files taken away, and (`withCards`) their cards off the Boards; the note that offers Undo. */
  const take = async (
    taken: readonly Figure[],
    withCards: boolean,
    note: (taken: Taken, names: string[]) => ToastNews,
  ) => {
    const { figures: all, boards: b } = live.current;
    const on = withCards ? holders(b.list, taken, all) : [];
    const done: Taken = { tokens: [], boards: [] };
    try {
      // a pinned card keeps its data beside the Board: held here for an Undo
      const pins = new Map<string, Map<string, unknown>>();
      for (const h of on) {
        const mine = new Map<string, unknown>();
        for (const c of h.cards) if (c.pinned) mine.set(c.id, await api.pin(h.file, c.id).catch(() => null));
        pins.set(h.file, mine);
      }
      for (const f of taken) {
        const r = await api.removeFigures(f.run, f.n);
        if (r.token) done.tokens.push(r.token);
      }
      for (const h of on) {
        const ids = h.cards.map((c) => c.id);
        let was: { card: BoardCard; index: number }[] = [];
        b.change(h.file, (x) => {
          const r = withoutCards(x, ids);
          was = r.was;
          return r.board;
        });
        const pinned = pins.get(h.file) ?? new Map();
        for (const id of pinned.keys()) api.forgetPin(h.file, id).catch(() => {});
        done.boards.push({ file: h.file, was, pins: pinned });
      }
    } catch (e) {
      fail(e);
    }
    reload();
    gone(taken);
    if (!done.tokens.length && !done.boards.length) return;
    let undone = false;
    const undo = async () => {
      if (undone) return;
      undone = true;
      try {
        for (const t of done.tokens) await api.restoreFigures(t);
      } catch (e) {
        fail(e);
      }
      for (const h of done.boards) {
        live.current.boards.change(h.file, (x) => withCardsBack(x, h.was));
        for (const [id, pin] of h.pins) if (pin) api.keepPin(h.file, id, pin as never).catch(() => {});
      }
      reload();
    };
    show({
      ...note(
        done,
        on.map((h) => h.board.name),
      ),
      actions: [{ label: "Undo", primary: true, run: undo }],
    });
  };

  /** Figures deleted: asked first when they are on a Board. */
  const remove = (taken: readonly Figure[]) => {
    if (!taken.length) return;
    const name = figuresName(taken);
    const on = holders(live.current.boards.list, taken, live.current.figures);
    const go = () =>
      take(taken, true, (_t, boardNames) =>
        boardNames.length
          ? toast("julix.msg.figure-deleted-board", { figure: name, boards: listOf(boardNames.map((n) => `“${n}”`)) })
          : toast("julix.msg.figure-deleted", { figure: name }),
      );
    if (!on.length) return void go();
    // the kit's confirm: a danger key, and the focus starts on Cancel, so Enter and Space keep the figure
    setAsking({
      help: HELP.figure,
      title: `Delete ${name}?`,
      note: question(taken, on),
      ok: "Delete",
      danger: true,
      run: () => void go(),
    });
  };

  /** The Figure pane's figure cleared: no question, no Board touched. */
  const clear = (f: Figure) => take([f], false, () => toast("julix.msg.figure-cleared", { figure: figuresName([f]) }));

  return { remove, clear, asking, closeAsk: () => setAsking(null) };
}
