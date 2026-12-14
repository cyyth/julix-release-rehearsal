// Dragging to a Board (julix#224 stage 6): a variable's row or a figure's card dragged out of the Workspace panel.
// Nothing happens while the pointer is still in the panel; once it leaves, the Board shows with the drag still in hand.
// Passing over a Board's tab shows that Board ("New board" an empty one, kept only on a drop). A drop on the Board
// (on its lit cells, or on a tab) adds the card, and Julix goes back to the script; Esc, or letting go over the strip
// at the top of the Board or anywhere else, adds nothing and goes back too.
//
// The page's own handlers do the work (the App's): this keeps the drag's state and its listeners, and hands back
// stable functions, so the Board view (memo) isn't drawn again for them.
import { type DragEvent as ReactDragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoardSize } from "../../shared/boards.ts";
import { DRAG_TYPE, type Dragged, draggedName, dropSize } from "./model.ts";

export type BoardDragging = { item: Dragged; size: BoardSize };

export type BoardDragHandlers = {
  /** The drag has begun (the Board it will show made ready, still hidden). */
  onStart: () => void;
  /** The pointer has left the Workspace panel: the Board shows. */
  onSwitch: () => void;
  /** A Board shown by its tab while dragging; null: "New board". */
  onPeek: (file: string | null) => void;
  /** Let go on Board `file`: at a cell, or (on its tab) in the automatic order. */
  onDrop: (item: Dragged, file: string, at?: { col: number; row: number }) => void;
  /** The drag is over: `dropped`, or cancelled (Esc, the strip, let go elsewhere). */
  onEnd: (dropped: boolean) => void;
};

export function useBoardDrag(handlers: BoardDragHandlers) {
  const [drag, setDrag] = useState<BoardDragging | null>(null);
  const on = useRef(handlers);
  on.current = handlers;
  const now = useRef<{ item: Dragged; panel: DOMRect | null; switched: boolean; dropped: boolean; over: boolean }>(
    null,
  );

  /** The drag is over: once, whichever of its ends comes first. */
  const end = useCallback(() => {
    const d = now.current;
    if (!d || d.over) return;
    d.over = true;
    now.current = null;
    setDrag(null);
    on.current.onEnd(d.dropped);
  }, []);

  // a drop of ours anywhere but on the Board's own layer (the script's text, a panel) is no drop there, however the drag
  // got there (also after Esc or the strip, as the pointer is still down): the editor would type the name into the
  // script, which is saved as it is typed. It holds until the drag itself ends.
  const guard = useRef<(() => void) | null>(null);
  const guarded = useCallback(() => {
    guard.current?.();
    const stray = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
      if ((e.target as Element | null)?.closest?.(".board-layer-board") && now.current) return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    const release = () => {
      document.removeEventListener("drop", stray, true);
      document.removeEventListener("dragend", release, true);
      document.removeEventListener("mousedown", release, true);
      guard.current = null;
    };
    document.addEventListener("drop", stray, true);
    document.addEventListener("dragend", release, true);
    document.addEventListener("mousedown", release, true);
    guard.current = release;
  }, [end]);
  useEffect(() => () => guard.current?.(), []);

  const start = useCallback(
    (item: Dragged, e: ReactDragEvent) => {
      guarded();
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
      e.dataTransfer.setData("text/plain", draggedName(item));
      e.dataTransfer.effectAllowed = "copy";
      const panel = (e.currentTarget as Element).closest(".panel")?.getBoundingClientRect() ?? null;
      now.current = { item, panel, switched: false, dropped: false, over: false };
      // after the drag has begun: changing the page during dragstart can stop it
      setTimeout(() => {
        if (now.current?.item !== item) return;
        setDrag({ item, size: dropSize(item) });
        on.current.onStart();
      }, 0);
    },
    [guarded],
  );

  useEffect(() => {
    if (!drag) return;
    // where the pointer is: dragenter and drag as well as dragover, as a target that takes a drop itself (the editor's
    // text) can leave dragover unsent while the pointer moves, and then the Board would never show
    const over = (e: DragEvent) => {
      const d = now.current;
      if (!d || d.switched || !d.panel) return;
      if (e.type === "drag" && !e.clientX && !e.clientY) return; // a drag's last event says 0, 0
      const p = d.panel;
      if (e.clientX >= p.left && e.clientX <= p.right && e.clientY >= p.top && e.clientY <= p.bottom) return;
      d.switched = true;
      on.current.onSwitch();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      end();
    };
    // the drag's end: dragend at its row (or card); a drop (after the page's own drop, which bubbles first); the next
    // press, should the row have gone from the page during the drag (a run's new variables) and its dragend with it
    document.addEventListener("dragenter", over, true);
    document.addEventListener("dragover", over, true);
    document.addEventListener("drag", over, true);
    window.addEventListener("keydown", key, true);
    document.addEventListener("dragend", end, true);
    document.addEventListener("drop", end);
    document.addEventListener("mousedown", end, true);
    return () => {
      document.removeEventListener("dragenter", over, true);
      document.removeEventListener("dragover", over, true);
      document.removeEventListener("drag", over, true);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("dragend", end, true);
      document.removeEventListener("drop", end);
      document.removeEventListener("mousedown", end, true);
    };
  }, [drag, end]);

  /** Let go on Board `file` (its cells give `at`; its tab doesn't). */
  const drop = useCallback(
    (file: string, at?: { col: number; row: number }) => {
      const d = now.current;
      if (!d || d.over) return;
      d.dropped = true;
      on.current.onDrop(d.item, file, at);
      end();
    },
    [end],
  );
  const peek = useCallback((file: string | null) => {
    if (now.current?.switched) on.current.onPeek(file);
  }, []);

  return useMemo(() => ({ drag, start, drop, peek, cancel: end }), [drag, start, drop, peek, end]);
}
