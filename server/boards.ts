// A folder's Boards on disk: each Board in `.julix/boards/<file>.toml` (an example's, in its scratch folder, like its
// figures), and a pinned card's data beside it in `.julix/boards/<file>/<card id>.json`. The files are the record and
// can be edited by hand: a file that isn't a Board is reported and left exactly as it is, never written over.
// Nothing here is touched by clearing figures or the trash (they work in `.julix/figures/` and `.julix/trash/`).
// A write is gathered: the Board changes often while it is arranged (a card dragged, resized), so `put` keeps the
// newest and writes it once, a short time after the first of a burst; every other call writes what is waiting first.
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
import { say } from "../shared/messages.ts";
import { parseToml, TomlError, writeBoard } from "./boardToml.ts";
import type { Figures } from "./figures.ts";
import { type Folder, FolderError } from "./folder.ts";

/** How long a write waits for the rest of a burst of changes. */
export const GATHER_MS = 150;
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

export class Boards {
  readonly dir: string;
  private readonly gather: number;
  /** What `put` has taken and not yet written, by file. */
  private pending = new Map<string, Board>();
  private timer: NodeJS.Timeout | undefined;

  /** `dir`: the folder's `.julix/boards`. `gather`: how long a write waits (a test shortens it). */
  constructor(dir: string, gather = GATHER_MS) {
    this.dir = dir;
    this.gather = gather;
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

  /** Every Board, by file name, and every file that is none (and why). What is waiting to be written goes first. */
  list(): BoardList {
    this.flush();
    const out: BoardList = { boards: [], bad: [] };
    let names: string[];
    try {
      names = fs
        .readdirSync(this.dir, { withFileTypes: true })
        .flatMap((d) => (d.isFile() && d.name.endsWith(EXT) ? [d.name.slice(0, -EXT.length)] : []));
    } catch {
      return out; // no boards folder yet
    }
    for (const file of names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      try {
        if (!isBoardFile(file)) throw new BoardInvalid("the file's name can't be a Board's");
        out.boards.push({ file, board: parse(fs.readFileSync(path.join(this.dir, file + EXT), "utf8")) });
      } catch (e) {
        out.bad.push({ file, error: why(e) } satisfies BoardProblem);
      }
    }
    return out;
  }

  /** One Board, as it is on disk (what is waiting to be written goes first). */
  read(file: string): BoardFile {
    this.flush();
    return { file, board: this.load(file) };
  }

  /** Takes the Board `value` as the content of `file` (a new file when there is none), and writes it in a moment. A 400
   *  when `value` isn't a Board, a 409 when the file is there and isn't one: it is left as it is. Returns the Board as
   *  it will be kept. */
  put(file: string, value: unknown): BoardFile {
    const target = this.path(file);
    let board: Board;
    try {
      board = readBoard(value);
    } catch (e) {
      throw new FolderError(say("julix.msg.board-invalid", { why: why(e) }));
    }
    if (!this.pending.has(file) && fs.existsSync(target)) this.load(file); // a file that isn't a Board isn't written over
    this.pending.set(file, board);
    this.timer ??= setTimeout(() => this.flush(), this.gather).unref();
    return { file, board };
  }

  /** Writes what `put` is holding, now. */
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const waiting = this.pending;
    this.pending = new Map();
    for (const [file, board] of waiting) {
      try {
        this.write(file, board);
      } catch (e) {
        console.error(`julix: Board ${file}: ${(e as Error).message}`);
      }
    }
  }

  /** A file written whole: a reader never sees half of it. */
  private write(file: string, board: Board) {
    const target = this.path(file);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, writeBoard(board));
    fs.renameSync(tmp, target);
  }

  /** The Board renamed: its file takes the name the new one makes (`-2`, `-3`… when that is taken), its pinned data
   *  goes with it. The file stays when the name makes the same one. Returns the file and Board as they are now. */
  rename(file: string, name: string): BoardFile {
    this.flush();
    const board = this.load(file);
    let renamed: Board;
    try {
      renamed = readBoard({ ...board, name });
    } catch (e) {
      throw new FolderError(say("julix.msg.board-invalid", { why: why(e) }));
    }
    const base = boardFile(renamed.name);
    let next = base;
    for (let n = 2; next !== file && fs.existsSync(this.path(next)); n++) next = `${base}-${n}`;
    this.write(next, renamed);
    if (next !== file) {
      const pinned = this.path(file, ""),
        there = this.path(next, "");
      if (isDir(pinned) && !fs.existsSync(there)) fs.renameSync(pinned, there);
      fs.rmSync(this.path(file), { force: true });
    }
    return { file: next, board: renamed };
  }

  /** The Board and its pinned data gone (404 when there is none). */
  remove(file: string) {
    this.pending.delete(file);
    try {
      fs.unlinkSync(this.path(file));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT")
        throw new FolderError(say("julix.msg.board-unknown", { file }), 404);
      throw e;
    }
    fs.rmSync(this.path(file, ""), { recursive: true, force: true });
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
    if (data === undefined) return fs.rmSync(p, { force: true });
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, p);
  }

  /** Calls `changed` with the file names of the Boards whose file changed on disk (written, edited, removed, by anyone,
   *  Julix's own writes too), a moment after a burst. `floor`: the folder that is always there, which the watch falls back
   *  to while `.julix/boards` isn't (and finds it when it comes). */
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
  }
}

/** A folder's Boards: in its `.julix/boards`, or in its scratch folder when it is an example's. */
export const boardsOf = (folder: Folder, gather?: number) => new Boards(path.join(folder.data, "boards"), gather);
