// The folder's Boards as the page holds them: read from the server (GET /api/boards) and again when a Board's file
// changes on disk (the `boards` event), each change shown at once and sent to be kept (the server gathers a burst into
// one write). The Board used last is kept per folder in the browser: a convenience, not part of the folder.
import { readStored, writeStored } from "@paperboatlab/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, listen } from "../api.ts";
import { type Board, type BoardFile, type BoardProblem, DEFAULT_COLUMNS } from "../../shared/boards.ts";
import { freshFile, freshName, lastKey, lastUsed } from "./model.ts";

export type Boards = ReturnType<typeof useBoards>;

export function useBoards(root: string | null, fail: (e: unknown) => void) {
  const [list, setList] = useState<BoardFile[]>([]);
  const [bad, setBad] = useState<BoardProblem[]>([]);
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
  // puts on their way: the list read meanwhile may be older than what shows, so it waits for them
  const sending = useRef(0);
  const stale = useRef(false);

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
        setList(r.boards);
        setBad(r.bad);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [root]);
  useEffect(() => {
    reload();
    return listen((e) => {
      if (e.type === "boards") reload();
    });
  }, [reload]);

  const setLast = useCallback(
    (file: string) => {
      setLastFile(file);
      if (root) writeStored(lastKey(root), file);
    },
    [root],
  );

  const send = useCallback(
    (p: Promise<unknown>) => {
      sending.current++;
      p.catch(fail).finally(() => {
        sending.current--;
        if (sending.current === 0 && stale.current) {
          stale.current = false;
          reload();
        }
      });
    },
    [fail, reload],
  );

  /** A Board changed: shown at once, kept in its file. */
  const change = useCallback(
    (file: string, next: (b: Board) => Board) => {
      const now =
        listRef.current.find((b) => b.file === file)?.board ??
        (draft?.file === file ? draft.board : spare?.file === file ? spare.board : null);
      if (!now) return;
      const board = next(now);
      if (board === now) return;
      const there = listRef.current.some((b) => b.file === file);
      const list = there
        ? listRef.current.map((b) => (b.file === file ? { file, board } : b))
        : [...listRef.current, { file, board }];
      listRef.current = list;
      setList(list);
      if (!there && draft?.file === file) setDraft(null);
      if (!there && spare?.file === file) setSpare(null);
      send(api.putBoard(file, board));
    },
    [draft, spare, send],
  );

  /** A new, empty Board, kept in a file of its own at once; it becomes the one used last. */
  const create = useCallback(() => {
    const all = draft ? [...listRef.current, draft] : listRef.current;
    const name = freshName(all);
    const file = freshFile(name, all);
    const board: Board = { name, columns: DEFAULT_COLUMNS, cards: [] };
    const list = [...listRef.current, { file, board }];
    listRef.current = list;
    setList(list);
    setDraft(null);
    setLast(file);
    send(api.putBoard(file, board));
    return file;
  }, [draft, send, setLast]);

  /** The Board renamed, and its file with it (the server says which file it is in now). */
  const rename = useCallback(
    (file: string, name: string) => {
      const was = listRef.current.find((b) => b.file === file);
      const v = name.trim();
      if (!was && draft?.file === file && v) {
        // the Board not yet in a file: named, it is kept in the file its name makes
        const made = { file: freshFile(v, listRef.current), board: { ...draft.board, name: v } };
        const list = [...listRef.current, made];
        listRef.current = list;
        setList(list);
        setDraft(null);
        setLast(made.file);
        send(api.putBoard(made.file, made.board));
        return;
      }
      if (!v || !was || v === was.board.name) return;
      const list = listRef.current.map((b) => (b.file === file ? { file, board: { ...b.board, name: v } } : b));
      listRef.current = list;
      setList(list);
      sending.current++;
      api
        .renameBoard(file, v)
        .then((r) => {
          setList((l) => l.map((b) => (b.file === file ? r : b)));
          if (last === file) setLast(r.file);
        }, fail)
        .finally(() => {
          sending.current--;
          stale.current = false;
          reload();
        });
    },
    [draft, fail, last, reload, send, setLast],
  );

  /** The Board and its file gone; what Undo needs to bring it back. */
  const remove = useCallback(
    (file: string): BoardFile | undefined => {
      const was = listRef.current.find((b) => b.file === file);
      if (!was) return;
      const list = listRef.current.filter((b) => b.file !== file);
      listRef.current = list;
      setList(list);
      send(api.removeBoard(file));
      return was;
    },
    [send],
  );

  /** A Board brought back (Undo of its removal), in its own file again. */
  const restore = useCallback(
    (b: BoardFile) => {
      if (listRef.current.some((x) => x.file === b.file)) return;
      const list = [...listRef.current, b].sort((x, y) => x.file.localeCompare(y.file, undefined, { numeric: true }));
      listRef.current = list;
      setList(list);
      send(api.putBoard(b.file, b.board));
    },
    [send],
  );

  /** The Board the key shows: the one used last; in a folder with none, a new one not yet in a file. */
  const open = useCallback((): BoardFile => {
    const b = lastUsed(listRef.current, last);
    if (b) return b;
    if (draft) return draft;
    const name = freshName([]);
    const made = { file: freshFile(name, []), board: { name, columns: DEFAULT_COLUMNS, cards: [] } };
    setDraft(made);
    return made;
  }, [draft, last]);

  /** The empty Board "New board" shows during a drag (the same one until the drag ends): not in a file until a drop. */
  const makeSpare = useCallback((): BoardFile => {
    if (spare) return spare;
    const all = draft ? [...listRef.current, draft] : listRef.current;
    const name = freshName(all);
    const made = { file: freshFile(name, all), board: { name, columns: DEFAULT_COLUMNS, cards: [] } };
    setSpare(made);
    return made;
  }, [draft, spare]);
  /** The drag ended: its spare Board, if nothing was dropped on it, goes. */
  const dropSpare = useCallback(() => setSpare(null), []);

  return useMemo(
    () => ({
      list,
      bad,
      loaded,
      draft,
      spare,
      last,
      setLast,
      change,
      create,
      rename,
      remove,
      restore,
      open,
      makeSpare,
      dropSpare,
    }),
    [
      list,
      bad,
      loaded,
      draft,
      spare,
      last,
      setLast,
      change,
      create,
      rename,
      remove,
      restore,
      open,
      makeSpare,
      dropSpare,
    ],
  );
}
