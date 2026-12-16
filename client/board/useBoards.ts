// The folder's Boards as the page holds them: read from the server (GET /api/boards) and again when a Board's file
// changes on disk (the `boards` event), each change shown at once and sent to be kept (the server gathers a burst into
// one write). The Board used last is kept per folder in the browser: a convenience, not part of the folder.
//
// A change is a function of the Board (`change(file, next)`), kept until the server has taken it. Each is sent with the
// revision of the Board it was made on: when another page (or an editor) changed the Board meanwhile, the server
// refuses it with the Board as it is now, and the changes waiting are made again on that one and sent again. A list
// read while none waits takes the server's Boards; one read while changes wait makes them again on its Boards. So two
// pages on one folder never undo each other's changes. A Board another page removed (the server has none, and says so)
// is taken off this page too, with a note, and nothing of it is written again. A change the server can't take now (it is unreachable) is kept
// and sent again; one it refuses is said in a note and taken back. A Board the server can't write is said in a note
// (`board-write`), which says again when it is saved; until then the Board shows it isn't saved (`unsaved`).
import { readStored, writeStored } from "@paperboatlab/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, listen } from "../api.ts";
import { toast } from "../help.ts";
import type { ToastNews } from "@paperboatlab/ui";
import { type Board, type BoardFile, type BoardProblem, DEFAULT_COLUMNS } from "../../shared/boards.ts";
import { freshFile, freshName, lastKey, lastUsed } from "./model.ts";

export type Boards = ReturnType<typeof useBoards>;

/** A change to a Board, made again on a newer one when the server has moved on. */
type Change = (b: Board) => Board;
/** A Board as this page and the server hold it. */
type Entry = {
  /** As the server has it (null: not there yet), and its revision. */
  base: Board | null;
  rev: string | null;
  /** What the changes apply to while the server has none (a Board new here). */
  start: Board;
  /** The changes the server hasn't taken yet, oldest first. */
  queue: Change[];
  /** Something to send (a change, or a new Board). */
  dirty: boolean;
  /** A put on its way. */
  flying: boolean;
  /** Refused in a row because the Board moved on. */
  conflicts: number;
  /** Failed in a row (the server unreachable): sent again after a while. */
  tries: number;
  wait?: ReturnType<typeof setTimeout>;
  /** Removed here: nothing more is sent. */
  gone?: boolean;
};
/** The entry for `file`'s Board, made from what shows when the server hasn't told of it (a new Board). */
function entryOf(entries: Map<string, Entry>, file: string, now: Board): Entry {
  let e = entries.get(file);
  if (!e || e.gone) {
    e = { base: null, rev: null, start: now, queue: [], dirty: false, flying: false, conflicts: 0, tries: 0 };
    entries.set(file, e);
  }
  return e;
}
const shownOf = (e: Entry): Board => e.queue.reduce((b, f) => f(b), e.base ?? e.start);
const same = (a: Board, b: Board) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A note's id for a Board's file: its write's notes replace one another. */
export const writeNoteId = (file: string) => {
  let h = 7;
  for (const ch of file) h = (h * 31 + (ch.codePointAt(0) ?? 0)) | 0;
  return -1 - Math.abs(h);
};

export function useBoards(
  root: string | null,
  fail: (e: unknown) => void,
  show?: (t: ToastNews & { id?: number }) => void,
) {
  const [list, setList] = useState<BoardFile[]>([]);
  const [bad, setBad] = useState<BoardProblem[]>([]);
  const [where, setWhere] = useState<{ dir?: string; scratch?: boolean }>({});
  const [loaded, setLoaded] = useState(false);
  // a Board not yet in a file: the one the key shows in a folder with none, until something is done with it
  const [draft, setDraft] = useState<BoardFile | null>(null);
  // the empty Board a drag shows over "New board": kept only if something is dropped on it
  const [spare, setSpare] = useState<BoardFile | null>(null);
  const [last, setLastFile] = useState<string | null>(null);
  useEffect(() => {
    setLastFile((root && readStored(lastKey(root), (v): v is string => typeof v === "string")) || null);
  }, [root]);
  const listRef = useRef(list);
  listRef.current = list;
  const badRef = useRef<string[]>([]);
  badRef.current = bad.map((b) => b.file);
  const entries = useRef(new Map<string, Entry>());
  // each file's requests, one after the other (a removal never overtakes a put, nor a put a removal)
  const chains = useRef(new Map<string, Promise<unknown>>());
  const chain = useCallback(<T>(file: string, run: () => Promise<T>): Promise<T> => {
    const p = (chains.current.get(file) ?? Promise.resolve()).then(run, run);
    chains.current.set(
      file,
      p.catch(() => {}),
    );
    return p;
  }, []);
  // requests on their way: the list read meanwhile may be older than what shows, so it waits for them
  const sending = useRef(0);
  const stale = useRef(false);
  const failing = useRef(new Set<string>());
  // the Boards the server can't write now, and why: shown on the Board until it is written
  const [unsaved, setUnsaved] = useState<ReadonlyMap<string, string>>(new Map());
  // the files Boards renamed here went to, by the file they were in: a note's Show or Undo follows its Board
  const moved = useRef(new Map<string, string>());
  const showRef = useRef(show);
  showRef.current = show;
  const failRef = useRef(fail);
  failRef.current = fail;

  /** The list shown with `file`'s Board as `board` (added when it isn't there; `null`: taken out). */
  const display = useCallback((file: string, board: Board | null) => {
    const at = listRef.current.findIndex((b) => b.file === file);
    let next: BoardFile[];
    if (board === null) {
      if (at < 0) return;
      next = listRef.current.filter((b) => b.file !== file);
    } else if (at < 0) next = [...listRef.current, { file, board }];
    else {
      if (same(listRef.current[at].board, board)) return;
      next = listRef.current.map((b) => (b.file === file ? { file, board } : b));
    }
    listRef.current = next;
    setList(next);
  }, []);

  /** A Board's write failed (`error`), or it is written after that (null): said in a note of its own. */
  const writeNews = useCallback((file: string, name: string, error: string | null) => {
    if (error) {
      failing.current.add(file);
      setUnsaved((u) => (u.get(file) === error ? u : new Map(u).set(file, error)));
      showRef.current?.({
        ...toast("julix.msg.board-write-failed", { board: name, why: error }),
        id: writeNoteId(file),
      });
    } else if (failing.current.delete(file)) {
      setUnsaved((u) => {
        const n = new Map(u);
        n.delete(file);
        return n;
      });
      showRef.current?.({ ...toast("julix.msg.board-write-saved", { board: name }), id: writeNoteId(file) });
    }
  }, []);

  const reload = useCallback(() => {
    if (!root) return;
    if (sending.current > 0) {
      stale.current = true;
      return;
    }
    api.boards().then(
      (r) => {
        if (sending.current > 0) {
          stale.current = true;
          return;
        }
        const seen = new Set<string>();
        const next: BoardFile[] = [];
        for (const b of r.boards) {
          seen.add(b.file);
          const e = entries.current.get(b.file);
          if (e && !e.gone && (e.queue.length || e.dirty)) {
            // changes not yet sent: made again on the Board as it is now
            e.base = b.board;
            e.rev = b.rev ?? null;
            next.push({ file: b.file, board: shownOf(e) });
          } else {
            entries.current.set(b.file, {
              base: b.board,
              rev: b.rev ?? null,
              start: b.board,
              queue: [],
              dirty: false,
              flying: false,
              conflicts: 0,
              tries: 0,
            });
            next.push({ file: b.file, board: b.board });
          }
        }
        // a Board new here and not yet taken stays; any other the server no longer has is gone
        for (const [file, e] of entries.current) {
          if (seen.has(file)) continue;
          if (!e.gone && e.base === null && e.dirty) {
            const was = listRef.current.find((b) => b.file === file);
            if (was) next.push({ file, board: shownOf(e) });
          } else entries.current.delete(file);
        }
        const kept = next.map((b) => {
          const was = listRef.current.find((x) => x.file === b.file);
          return was && same(was.board, b.board) ? was : b;
        });
        listRef.current = kept;
        setList(kept);
        setBad(r.bad);
        setWhere({ dir: r.dir, scratch: r.scratch });
        const now = new Set((r.failing ?? []).map((f) => f.file));
        for (const f of r.failing ?? [])
          if (!failing.current.has(f.file))
            writeNews(f.file, r.boards.find((b) => b.file === f.file)?.board.name ?? f.file, f.error);
        for (const file of [...failing.current])
          if (!now.has(file)) writeNews(file, r.boards.find((b) => b.file === file)?.board.name ?? file, null);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [root, writeNews]);
  useEffect(() => {
    entries.current = new Map();
    failing.current = new Set();
    setUnsaved(new Map());
    reload();
    return listen((e) => {
      if (e.type === "boards") reload();
      if (e.type === "board-write") writeNews(e.file, e.name, e.error);
    });
  }, [reload, writeNews]);

  const setLast = useCallback(
    (file: string) => {
      setLastFile(file);
      if (root) writeStored(lastKey(root), file);
    },
    [root],
  );

  /** A request on its way: a list read meanwhile waits for it. */
  const sent = useCallback(
    <T>(p: Promise<T>): Promise<T> => {
      sending.current++;
      return p.finally(() => {
        sending.current--;
        if (sending.current === 0 && stale.current) {
          stale.current = false;
          reload();
        }
      });
    },
    [reload],
  );

  /** Sends what `file`'s Board has waiting, when nothing of it is on its way. */
  const pump = useCallback(
    (file: string) => {
      const e = entries.current.get(file);
      if (!e || e.gone || e.flying || !e.dirty || e.wait) return;
      const n = e.queue.length;
      const board = shownOf(e);
      e.flying = true;
      e.dirty = false;
      // a Board the server hasn't got yet is one made here (New board, a drop on it, Open in Board, an Undo)
      const fresh = e.base === null;
      sent(chain(file, () => api.putBoard(file, board, e.rev, fresh)))
        .then(
          (r) => {
            e.base = r.board;
            e.rev = r.rev ?? null;
            e.queue.splice(0, n);
            e.conflicts = 0;
            e.tries = 0;
          },
          (err: Error & { status?: number; conflict?: { board: Board | null; rev: string | null } }) => {
            if (err.conflict && !err.conflict.board) {
              // the Board is gone (another page removed it): taken off here too, said, and nothing written
              e.gone = true;
              clearTimeout(e.wait);
              if (entries.current.get(file) === e) entries.current.delete(file);
              display(file, null);
              showRef.current?.(toast("julix.msg.board-gone", { board: board.name }));
            } else if (err.conflict && e.conflicts < 8) {
              // the Board moved on: every change waiting made again on it
              e.conflicts++;
              e.base = err.conflict.board;
              e.rev = err.conflict.rev;
              e.dirty = true;
            } else if (err.status && err.status < 500) {
              // refused: said, and taken back
              e.queue.splice(0, n);
              e.conflicts = 0;
              failRef.current(err);
            } else {
              // the server out of reach: kept, and sent again in a while
              if (!e.tries) failRef.current(err);
              e.dirty = true;
              e.wait = setTimeout(
                () => {
                  e.wait = undefined;
                  pump(file);
                },
                Math.min(10_000, 1000 * 2 ** e.tries++),
              );
            }
          },
        )
        .finally(() => {
          e.flying = false;
          if (e.gone) return;
          if (e.base === null && !e.dirty && !e.queue.length) {
            // a new Board the server refused: not there
            entries.current.delete(file);
            display(file, null);
            return;
          }
          display(file, shownOf(e));
          pump(file);
        });
    },
    [chain, display, sent],
  );

  /** A Board changed: shown at once, kept in its file. */
  const change = useCallback(
    (file: string, next: Change) => {
      const now =
        listRef.current.find((b) => b.file === file)?.board ??
        (draft?.file === file ? draft.board : spare?.file === file ? spare.board : null);
      if (!now) return;
      const board = next(now);
      if (board === now) return;
      const there = listRef.current.some((b) => b.file === file);
      const e = entryOf(entries.current, file, now);
      e.queue.push(next);
      e.dirty = true;
      display(file, board);
      if (!there && draft?.file === file) setDraft(null);
      if (!there && spare?.file === file) setSpare(null);
      pump(file);
    },
    [draft, spare, display, pump],
  );

  /** A new Board kept in a file of its own at once (`board`; else an empty one). */
  const make = useCallback(
    (file: string, board: Board) => {
      const e: Entry = {
        base: null,
        rev: null,
        start: board,
        queue: [],
        dirty: true,
        flying: false,
        conflicts: 0,
        tries: 0,
      };
      entries.current.set(file, e);
      display(file, board);
      pump(file);
    },
    [display, pump],
  );

  /** A new, empty Board, kept in a file of its own at once; it becomes the one used last. */
  const create = useCallback(() => {
    const all = draft ? [...listRef.current, draft] : listRef.current;
    const name = freshName(all, badRef.current);
    const file = freshFile(name, all, badRef.current);
    make(file, { name, columns: DEFAULT_COLUMNS, cards: [] });
    setDraft(null);
    setLast(file);
    return file;
  }, [draft, make, setLast]);

  /** A Board made from one saved (a results file's): kept in a file of its own, its name made free when taken. */
  const adopt = useCallback(
    (board: Board): { file: string; name: string } => {
      const all = draft ? [...listRef.current, draft] : listRef.current;
      let name = board.name.trim() || freshName(all, badRef.current);
      const names = new Set(all.map((b) => b.board.name));
      for (let n = 2; names.has(name); n++) name = `${board.name} (${n})`;
      const file = freshFile(name, all, badRef.current);
      make(file, { ...board, name });
      setLast(file);
      return { file, name };
    },
    [draft, make, setLast],
  );

  /** The Board renamed, and its file with it (the server says which file it is in now). */
  const rename = useCallback(
    (file: string, name: string) => {
      const was = listRef.current.find((b) => b.file === file);
      const v = name.trim();
      if (!was && draft?.file === file && v) {
        // the Board not yet in a file: named, it is kept in the file its name makes
        const made = freshFile(v, listRef.current, badRef.current);
        if (made !== file) moved.current.set(file, made);
        make(made, { ...draft.board, name: v });
        setDraft(null);
        setLast(made);
        return;
      }
      if (!v || !was || v === was.board.name) return;
      display(file, { ...was.board, name: v });
      sent(chain(file, () => api.renameBoard(file, v)))
        .then((r) => {
          entries.current.delete(file);
          if (r.file !== file) moved.current.set(file, r.file);
          entries.current.set(r.file, {
            base: r.board,
            rev: r.rev ?? null,
            start: r.board,
            queue: [],
            dirty: false,
            flying: false,
            conflicts: 0,
            tries: 0,
          });
          const list = listRef.current.map((b) => (b.file === file ? { file: r.file, board: r.board } : b));
          listRef.current = list;
          setList(list);
          if (last === file) setLast(r.file);
        }, fail)
        .finally(() => {
          stale.current = false;
          reload();
        });
    },
    [chain, display, draft, fail, last, make, reload, sent, setLast],
  );

  /** The Board and its file gone; `done` is told once they are, with what Undo needs to bring it back. */
  const remove = useCallback(
    (file: string, done?: (was: BoardFile) => void) => {
      const was = listRef.current.find((b) => b.file === file);
      if (!was) return;
      const e = entries.current.get(file);
      if (e) {
        e.gone = true;
        clearTimeout(e.wait);
      }
      entries.current.delete(file);
      display(file, null);
      // a Board the server never had is only taken off the page
      if (!e || e.base !== null || e.flying)
        sent(chain(file, () => api.removeBoard(file))).then(
          () => done?.(was),
          (err) => {
            fail(err);
            reload(); // refused: the Board is still there
          },
        );
      else done?.(was);
    },
    [chain, display, fail, reload, sent],
  );

  /** A Board brought back (Undo of its removal), in its own file again. */
  const restore = useCallback(
    (b: BoardFile) => {
      if (listRef.current.some((x) => x.file === b.file)) return;
      make(b.file, b.board);
      const list = [...listRef.current].sort((x, y) => x.file.localeCompare(y.file, undefined, { numeric: true }));
      listRef.current = list;
      setList(list);
    },
    [make],
  );

  /** The file a Board is in now: `file`, or where renaming it here took it. */
  const fileOf = useCallback((file: string): string => {
    const seen = new Set<string>();
    let at = file;
    while (moved.current.has(at) && !seen.has(at)) {
      seen.add(at);
      at = moved.current.get(at) as string;
    }
    return at;
  }, []);

  /** The Board the key shows: the one used last; in a folder with none, a new one not yet in a file. */
  const open = useCallback((): BoardFile => {
    const b = lastUsed(listRef.current, last);
    if (b) return b;
    if (draft) return draft;
    const name = freshName([], badRef.current);
    const made = { file: freshFile(name, [], badRef.current), board: { name, columns: DEFAULT_COLUMNS, cards: [] } };
    setDraft(made);
    return made;
  }, [draft, last]);

  /** The empty Board "New board" shows during a drag (the same one until the drag ends): not in a file until a drop. */
  const makeSpare = useCallback((): BoardFile => {
    if (spare) return spare;
    const all = draft ? [...listRef.current, draft] : listRef.current;
    const name = freshName(all, badRef.current);
    const made = { file: freshFile(name, all, badRef.current), board: { name, columns: DEFAULT_COLUMNS, cards: [] } };
    setSpare(made);
    return made;
  }, [draft, spare]);
  /** The drag ended: its spare Board, if nothing was dropped on it, goes. */
  const dropSpare = useCallback(() => setSpare(null), []);

  return useMemo(
    () => ({
      list,
      bad,
      unsaved,
      where,
      loaded,
      draft,
      spare,
      last,
      setLast,
      change,
      create,
      adopt,
      rename,
      remove,
      restore,
      fileOf,
      open,
      makeSpare,
      dropSpare,
    }),
    [
      list,
      bad,
      unsaved,
      where,
      loaded,
      draft,
      spare,
      last,
      setLast,
      change,
      create,
      adopt,
      rename,
      remove,
      restore,
      fileOf,
      open,
      makeSpare,
      dropSpare,
    ],
  );
}
