// What the pinned cards keep beside a Board (`boards/<file>/<card id>.json` of Julix's folder), as the page holds it: read once
// per card and pin (a card pinned again is read again), kept when a card is pinned, carried by a split, put back by an
// Undo. The page keeps what it has read, so an Undo can give a copy back after the card (and its file) went.
import { useCallback, useEffect, useMemo, useReducer } from "react";
import { api } from "../api.ts";
import type { BoardCard, Pinned } from "../../shared/boards.ts";

/** What was read or kept, by Board file, card and pin; null: there is none on disk. */
const held = new Map<string, Pinned | null>();
const reading = new Map<string, Promise<Pinned | null>>();
const key = (file: string, id: string, time: string) => `${file}\n${id}\n${time}`;

function read(file: string, id: string, time: string): Promise<Pinned | null> {
  const k = key(file, id, time);
  if (held.has(k)) return Promise.resolve(held.get(k) ?? null);
  let r = reading.get(k);
  if (!r) {
    r = api.pin(file, id).then(
      (p) => p,
      () => null,
    );
    r.then((p) => {
      held.set(k, p);
      reading.delete(k);
    });
    reading.set(k, r);
  }
  return r;
}

export type Pins = ReturnType<typeof usePins>;

export function usePins(file: string, cards: readonly BoardCard[], fail: (e: unknown) => void) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  // every pinned card's copy read, once
  useEffect(() => {
    let live = true;
    for (const c of cards)
      if (c.pinned && !held.has(key(file, c.id, c.pinned))) read(file, c.id, c.pinned).then(() => live && changed());
    return () => {
      live = false;
    };
  }, [file, cards]);

  /** A pinned card's copy: undefined while it is read, null when there is none. */
  const of = useCallback(
    (c: BoardCard): Pinned | null | undefined => (c.pinned ? held.get(key(file, c.id, c.pinned)) : undefined),
    [file],
  );
  /** A pinned card's copy, read if it isn't yet. */
  const load = useCallback((c: BoardCard) => (c.pinned ? read(file, c.id, c.pinned) : Promise.resolve(null)), [file]);
  /** Keeps `pin` as card `id`'s copy, pinned to `time`, on the page at once and beside the Board's file. */
  const keep = useCallback(
    (id: string, time: string, pin: Pinned, on = file) => {
      held.set(key(on, id, time), pin);
      changed();
      api.keepPin(on, id, pin).catch(fail);
    },
    [file, fail],
  );
  /** Takes it as kept, without sending it (the server made it: a figure's copy). */
  const took = useCallback(
    (id: string, time: string, pin: Pinned) => {
      held.set(key(file, id, time), pin);
      changed();
    },
    [file],
  );
  /** Card `id`'s copy taken away beside the Board's file (the page still has it, for an Undo). */
  const forget = useCallback((id: string, on = file) => api.forgetPin(on, id).catch(fail), [file, fail]);
  return useMemo(() => ({ of, load, keep, took, forget }), [of, load, keep, took, forget]);
}
