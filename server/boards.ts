// A folder's Boards on disk: each Board in `boards/<file>.toml` of Julix's folder (`.julix/`; a hub's is
// `.paperboat/julix/`; an example's is a scratch folder, like its figures), and a pinned card's data beside it in
// `boards/<file>/<card id>.json`. The files are the record and can be edited by hand: a file that isn't a Board is
// reported and left exactly as it is, never written over. Nothing here is touched by clearing figures or the trash
// (they work in `figures/` and `trash/` of that folder, or the hub's trash).
// A write is gathered: the Board changes often while it is arranged (a card dragged, resized), so `put` keeps the
// newest and writes it once, a short time after the first of a burst; every other call writes what is waiting first.
// A write that fails (the folder can't be written) is kept and tried again, sooner and then less often, and `onWrite`
// says so (and says when it is written after all): the Board the server holds is the one the page sees.
// Two pages on one folder: each Board has a revision (`revOf`, a hash of its content), and a change names the one it
// was made on; a change made on an older one is refused (`BoardChanged`, a 409 with the Board as it is now), and the
// page makes it again on that, so neither page writes over the other's change. A Board removed (or renamed away) here
// stays gone: a change made on it is refused, and so is one sent as made on no Board, unless the page says it makes a
// new Board there (`fresh`: New board, a drop on it, Open in Board, Undo of a removal).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  type Board,
  BoardInvalid,
  type BoardFile,
  type BoardList,
  type BoardProblem,
  boardFile,
  isBoardFile,
  type Pinned,
  type PinnedFigure,
  readBoard,
  readPinned,
} from "../shared/boards.ts";
import { checkWithin, checkWritable, removeWithin, writeWhole } from "@paperboatlab/ui/write-server";
import { say } from "../shared/messages.ts";
import { parseToml, TomlError, writeBoard } from "./boardToml.ts";
import type { Figures } from "./figures.ts";
import { type Folder, FolderError } from "./folder.ts";
import { within } from "./paths.ts";

/** How long a write waits for the rest of a burst of changes. */
export const GATHER_MS = 150;
/** A failed write is tried again after this, then twice as long each time, up to `RETRY_MAX_MS`. */
export const RETRY_MS = 1000;
const RETRY_MAX_MS = 10_000;
const EXT = ".toml";

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** A file's text as a Board, or why it is none. */
function parse(text: string): Board {
  return readBoard(parseToml(text));
}
const why = (e: unknown) =>
  e instanceof TomlError || e instanceof BoardInvalid ? e.message : `can't be read: ${(e as Error).message}`;

/** A Board's revision: a hash of the file Julix writes for it; "" for no Board. */
export const revOf = (b: Board | null | undefined): string =>
  b ? createHash("sha256").update(writeBoard(b)).digest("hex").slice(0, 16) : "";

/** A change made on a revision of the Board that isn't the one now (another page's, or the file edited): a 409 that
 *  carries the Board as it is now (null: there is none). */
export class BoardChanged extends FolderError {
  readonly board: Board | null;
  constructor(file: string, board: Board | null) {
    super(say("julix.msg.board-changed", { file }), 409);
    this.board = board;
  }
}

export class Boards {
  readonly dir: string;
  private readonly gather: number;
  /** What `put` has taken and not yet written, by file. */
  private pending = new Map<string, Board>();
  private timer: NodeJS.Timeout | undefined;
  /** The Boards whose last write failed, and why. */
  private failing = new Map<string, string>();
  /** The Boards removed or renamed away while the server runs: a change on no Board there is a new one only when said. */
  private removed = new Set<string>();
  private tries = 0;
  private readonly retry: number;
  private readonly scratch: boolean;
  private readonly within: string | undefined;
  /** Told when a Board's write fails (`error`: why; it is kept and tried again) and when it is written after that
   *  (`error` null). */
  onWrite: ((file: string, name: string, error: string | null) => void) | undefined;

  /** `dir`: the folder's `boards` (`.julix/boards`, in a hub `.paperboat/julix/boards`). `gather`: how long a write waits; `retry`: how long a failed one waits first
   *  (a test shortens them). `scratch`: the Boards are kept in a scratch folder (a read-only example's). `within`: the
   *  folder every change stays in (the server always gives it). */
  constructor(dir: string, gather = GATHER_MS, o: { retry?: number; scratch?: boolean; within?: string } = {}) {
    this.dir = dir;
    this.gather = gather;
    this.retry = o.retry ?? RETRY_MS;
    this.scratch = !!o.scratch;
    this.within = o.within;
  }

  /** The Board the server holds for `file` now: what waits to be written, else its file's (null: none). A 409 when the
   *  file isn't a Board. */
  private current(file: string): Board | null {
    const waiting = this.pending.get(file);
    if (waiting) return waiting;
    if (!fs.existsSync(this.path(file))) return null;
    return this.load(file);
  }

  /** The path of a Board's file; a 400 when `file` can't be a file's name here. */
  private path(file: string, ext = EXT): string {
    if (!isBoardFile(file)) throw new FolderError(say("julix.msg.board-file", { file }));
    return path.join(this.dir, file + ext);
  }

  /** The Board in a file: 404 when there is none, 409 when the file isn't a Board (it is left as it is). */
  private load(file: string): Board {
    let text: string;
    try {
      text = fs.readFileSync(this.path(file), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT")
        throw new FolderError(say("julix.msg.board-unknown", { file }), 404);
      throw e;
    }
    try {
      return parse(text);
    } catch (e) {
      throw new FolderError(say("julix.msg.board-file-bad", { file, why: why(e) }), 409);
    }
  }

  /** Every Board, by file name, with its revision, and every file that is none (and why). What is waiting to be
   *  written goes first; a Board that can't be written now is listed as the server holds it, and in `failing`. */
  list(): BoardList {
    this.flush();
    const out: BoardList = { boards: [], bad: [], dir: this.dir, scratch: this.scratch };
    let names: string[] = [];
    try {
      names = fs
        .readdirSync(this.dir, { withFileTypes: true })
        .flatMap((d) =>
          (d.isFile() || (d.isSymbolicLink() && this.linksToFile(d.name))) && d.name.endsWith(EXT)
            ? [d.name.slice(0, -EXT.length)]
            : [],
        );
    } catch {
      // no boards folder yet
    }
    for (const file of this.pending.keys()) if (!names.includes(file)) names.push(file);
    for (const file of names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      try {
        if (!isBoardFile(file)) throw new BoardInvalid("the file's name can't be a Board's");
        const board = this.pending.get(file) ?? parse(fs.readFileSync(path.join(this.dir, file + EXT), "utf8"));
        out.boards.push({ file, board, rev: revOf(board) });
      } catch (e) {
        out.bad.push({ file, error: why(e) } satisfies BoardProblem);
      }
    }
    if (this.failing.size) out.failing = [...this.failing].map(([file, error]) => ({ file, error }));
    return out;
  }

  /** Whether the link `name` in the Boards folder points to a file where it may be saved. */
  private linksToFile(name: string): boolean {
    try {
      const to = fs.realpathSync(path.join(this.dir, name));
      return (!this.within || within(fs.realpathSync(this.within), to)) && fs.statSync(to).isFile();
    } catch {
      return false; // to nothing
    }
  }

  /** One Board, as the server holds it (what is waiting to be written goes first). */
  read(file: string): BoardFile {
    this.flush();
    const board = this.pending.get(file) ?? this.load(file);
    return { file, board, rev: revOf(board) };
  }

  /** Takes the Board `value` as the content of `file` (a new file when there is none), and writes it in a moment. A 400
   *  when `value` isn't a Board, a 409 when the file is there and isn't one: it is left as it is. `base`: the revision
   *  the change was made on (null: made on no Board, a new one); a 409 `BoardChanged` when the Board is at another one
   *  now, or when it was removed and the change isn't `fresh` (a page that missed the removal). Left out, the Board is
   *  taken whatever it is now. Returns the Board as it will be kept, and its revision. */
  put(file: string, value: unknown, base?: string | null, fresh = false): BoardFile {
    this.path(file);
    let board: Board;
    try {
      board = readBoard(value);
    } catch (e) {
      throw new FolderError(say("julix.msg.board-invalid", { why: why(e) }));
    }
    const now = this.current(file); // a file that isn't a Board isn't written over
    if (base !== undefined && ((base ?? "") !== revOf(now) || (!now && !fresh && this.removed.has(file))))
      throw new BoardChanged(file, now);
    this.removed.delete(file);
    this.pending.set(file, board);
    this.timer ??= setTimeout(() => this.flush(), this.gather).unref();
    return { file, board, rev: revOf(board) };
  }

  /** Writes what `put` is holding, now. One that fails is kept, and tried again in a while. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const waiting = this.pending;
    this.pending = new Map();
    for (const [file, board] of waiting) {
      try {
        this.write(file, board);
        if (this.failing.delete(file)) this.onWrite?.(file, board.name, null);
      } catch (e) {
        const error = (e as Error).message;
        this.pending.set(file, board);
        if (this.failing.get(file) !== error) {
          console.error(`julix: Board ${file}: ${error}`);
          this.onWrite?.(file, board.name, error);
        }
        this.failing.set(file, error);
      }
    }
    if (!this.failing.size) this.tries = 0;
    else if (this.pending.size) {
      const wait = Math.min(RETRY_MAX_MS, this.retry * 2 ** this.tries++);
      this.timer = setTimeout(() => this.flush(), wait).unref();
    }
  }

  /** A file written whole: a reader never sees half of it, and a read-only one is refused. */
  private write(file: string, board: Board) {
    this.save(this.path(file), writeBoard(board));
  }

  /** A link stays a link: its file is saved. */
  private save(p: string, text: string) {
    writeWhole(p, text, { followLink: true, within: this.within });
  }

  /** Refuses a rename or a removal of `p` that would not stay in the folder. */
  private stays(p: string) {
    if (this.within) checkWithin(this.within, p);
  }

  private move(from: string, to: string) {
    this.stays(from);
    this.stays(to);
    fs.renameSync(from, to);
  }

  /** A file, or a card data folder with all in it, gone. */
  private unlink(p: string) {
    if (this.within) removeWithin(this.within, p);
    else fs.rmSync(p, { recursive: true, force: true });
  }

  /** The Board renamed: its file takes the name the new one makes (`-2`, `-3`… when that is taken), its pinned data
   *  goes with it. The file stays when the name makes the same one. Returns the file and Board as they are now. */
  rename(file: string, name: string): BoardFile {
    this.flush();
    const board = this.pending.get(file) ?? this.load(file);
    let renamed: Board;
    try {
      renamed = readBoard({ ...board, name });
    } catch (e) {
      throw new FolderError(say("julix.msg.board-invalid", { why: why(e) }));
    }
    checkWritable(this.path(file)); // a read-only Board isn't written under another name, its file removed
    const base = boardFile(renamed.name);
    let next = base;
    for (let n = 2; next !== file && fs.existsSync(this.path(next)); n++) next = `${base}-${n}`;
    // a linked Board is written through its link, which then takes the new name
    const link = next !== file && fs.lstatSync(this.path(file), { throwIfNoEntry: false })?.isSymbolicLink();
    this.write(link ? file : next, renamed);
    if (link) this.move(this.path(file), this.path(next));
    this.pending.delete(file);
    if (this.failing.delete(file)) this.onWrite?.(file, renamed.name, null);
    if (next !== file) {
      this.removed.add(file);
      this.removed.delete(next);
      const pinned = this.path(file, ""),
        there = this.path(next, "");
      if (isDir(pinned) && !fs.existsSync(there)) this.move(pinned, there);
      if (!link) this.unlink(this.path(file));
    }
    return { file: next, board: renamed, rev: revOf(renamed) };
  }

  /** The Board and its pinned data gone (404 when there is none). */
  remove(file: string) {
    const p = this.path(file);
    const there = !!fs.lstatSync(p, { throwIfNoEntry: false });
    // the file first: a removal refused keeps what waits to be written
    if (there) {
      this.stays(p);
      fs.unlinkSync(p);
    }
    const waiting = this.pending.delete(file);
    this.failing.delete(file);
    this.removed.add(file);
    if (there) this.unlink(this.path(file, ""));
    else if (!waiting) throw new FolderError(say("julix.msg.board-unknown", { file }), 404); // else never written
  }

  /** Where a pinned card's data is: its own file, whatever the card's id holds. */
  private pin(file: string, id: string) {
    return path.join(this.path(file, ""), `${encodeURIComponent(id)}.json`);
  }

  /** A pinned card's data (what it keeps of its run), or undefined when there is none. */
  pinned(file: string, id: string): unknown {
    try {
      return JSON.parse(fs.readFileSync(this.pin(file, id), "utf8"));
    } catch {
      return undefined;
    }
  }

  /** A pinned card's data, as the page shows it: a 404 when there is none (never pinned, or its file is gone), a 409
   *  when its file isn't a card's data (it is left as it is). */
  pinOf(file: string, id: string): Pinned {
    const p = this.pin(file, id);
    let text: string;
    try {
      text = fs.readFileSync(p, "utf8");
    } catch {
      throw new FolderError(say("julix.msg.board-pin-unknown", { card: id }), 404);
    }
    try {
      return readPinned(JSON.parse(text));
    } catch (e) {
      throw new FolderError(say("julix.msg.board-pin-invalid", { why: why(e) }), 409);
    }
  }

  /** Keeps what the page sends as a card's pinned data (Undo, a split carrying a pin, a variable pinned); a 400 when
   *  it isn't a card's. */
  putPin(file: string, id: string, value: unknown): Pinned {
    let pin: Pinned;
    try {
      pin = readPinned(value);
    } catch (e) {
      throw new FolderError(say("julix.msg.board-pin-invalid", { why: why(e) }));
    }
    this.keepPinned(file, id, pin);
    return pin;
  }

  /** Pins a figure or plot card: figure `n` of run `run` copied beside the Board (its scene, or its picture), so the
   *  card keeps it when the run's figures are cleared. */
  pinFigure(file: string, id: string, figures: Figures, run: string, n: number): PinnedFigure {
    const f = figures.list().find((x) => x.run === run && x.n === n);
    if (!f) throw new FolderError(say("julix.msg.figure-unknown"), 404);
    const at = figures.file(run, n);
    const time = f.time || new Date().toISOString();
    const pin: PinnedFigure = { kind: "figure", run, n, source: f.source, time, mime: f.mime };
    if (at.endsWith(".json")) pin.scene = JSON.parse(fs.readFileSync(at, "utf8"));
    else pin.picture = fs.readFileSync(at).toString("base64");
    this.keepPinned(file, id, pin);
    return pin;
  }

  /** Keeps `data` as a card's pinned data (`undefined`: forgets it). */
  keepPinned(file: string, id: string, data: unknown) {
    const p = this.pin(file, id);
    if (data === undefined) return this.unlink(p);
    this.save(p, JSON.stringify(data));
  }

  /** Calls `changed` with the file names of the Boards whose file changed on disk (written, edited, removed, by anyone,
   *  Julix's own writes too), a moment after a burst. `floor`: the folder that is always there, which the watch falls back
   *  to while the Boards' folder isn't (and finds it when it comes). */
  watch(floor: string, changed: (files: string[]) => void): { close(): void } {
    let w: fs.FSWatcher | undefined;
    let at = "";
    let queue = new Set<string>();
    let timer: NodeJS.Timeout | undefined;
    const note = (file: string) => {
      queue.add(file);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const files = [...queue].sort();
        queue = new Set();
        changed(files);
      }, 120);
    };
    const arm = () => {
      w?.close();
      w = undefined;
      let d = this.dir;
      while (!isDir(d) && d !== floor && path.dirname(d) !== d) d = path.dirname(d);
      at = d;
      try {
        w = fs.watch(d, (_ev, f) => {
          if (!f) return;
          const name = f.toString();
          if (at === this.dir) {
            if (name.endsWith(EXT)) note(name.slice(0, -EXT.length));
            if (!isDir(this.dir)) arm(); // the folder itself went
          } else if (name === path.relative(at, this.dir).split(path.sep)[0]) {
            arm(); // a folder on the way came or went
            if (at === this.dir)
              for (const f of fs.readdirSync(this.dir)) if (f.endsWith(EXT)) note(f.slice(0, -EXT.length));
          }
        });
        w.on("error", () => {});
      } catch {
        /* out of watches, or gone already: no events, the page still reads on demand */
      }
    };
    arm();
    return {
      close: () => {
        clearTimeout(timer);
        w?.close();
      },
    };
  }

  /** Writes what is waiting, for good (the folder closes). */
  close() {
    this.flush();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.onWrite = undefined;
  }
}

/** A folder's Boards: in `boards` of its Julix folder (`Folder.data`), which is a scratch folder when it is an example's. */
export const boardsOf = (folder: Folder, gather?: number) =>
  new Boards(path.join(folder.data, "boards"), gather, {
    scratch: path.relative(folder.root, folder.data).startsWith(".."),
    within: folder.dataRoot,
  });
