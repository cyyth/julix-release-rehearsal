// The workspace: the folder Julix opens. The files are the record; `.julix/` (a hub's `.paperboat/julix/`) holds what
// Julix keeps (Boards, figures, the trash of a plain folder) and can be deleted. Every path from the page goes through `resolve`, which keeps
// it inside the folder. The examples are not here: they open from Ctrl K (server/hubs.ts, `paperboat example`).
// An example opened in place is read-only (server/examples.ts): `locked` says which paths are an example's, and
// every write there is refused; what Julix keeps for it (figures) goes to `data`, a scratch folder outside it.
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FolderTrash, TrashError, stampOf, type Stamp, type TrashEntry } from "@paperboatlab/ui/trash-server";
import { checkWithin, writeNew, writeWhole } from "@paperboatlab/ui/write-server";
import { say, type MessageId, type Said } from "../shared/messages.ts";
import type { Entry } from "../shared/types.ts";

/** A refusal the page shows: a catalogue message (shared/messages.ts), sent as `{error, id}` with its HTTP status. */
export class FolderError extends Error {
  readonly status: number;
  readonly id: MessageId;
  constructor(said: Said, status = 400) {
    super(said.title);
    this.status = status;
    this.id = said.id;
  }
}
/** The kit's trash refusals by their reason: the words are the kit's, the message the catalogue's. */
const TRASH_IDS: Record<string, MessageId> = {
  refused: "julix.msg.file-refused",
  missing: "julix.msg.file-gone",
  taken: "julix.msg.file-in-the-way",
  "trash-gone": "julix.msg.not-in-trash",
};

/** Where Julix keeps what it makes, below the folder: `.julix` in a plain folder, `.paperboat/julix` in a hub. */
export const dataFolder = (hub: boolean): string[] => (hub ? [".paperboat", "julix"] : [".julix"]);

const HIDDEN = new Set([".julix", ".paperboat", ".git", "node_modules", ".DS_Store"]);
/** How long the trash keeps things: 30 days in a plain folder; in a hub, the hub's `keep` (null: until emptied). */
const PLAIN_KEEP = 30 * 86400_000;
const HUB_KEEP: Record<string, number | null> = { "90d": 90 * 86400_000, "1y": 365 * 86400_000, always: null };
/** The kit's trash refusals as the folder's, with their HTTP status (404 gone, 409 in the way, 410 not in the trash). */
const asFolder = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof TrashError)
      throw new FolderError(say(TRASH_IDS[e.reason] ?? "julix.msg.file-refused", { error: e.message }), e.status);
    throw e;
  }
};

/** An absolute path for `rel` inside `root`, or an error if it (or a symlink in it) leaves the root. */
export function inside(root: string, rel: string): string {
  if (typeof rel !== "string" || rel.includes("\0")) throw new FolderError(say("julix.msg.bad-path"));
  const abs = path.resolve(root, rel.replace(/^\/+/, ""));
  const ok = (p: string) => p === root || p.startsWith(root + path.sep);
  if (!ok(abs)) throw new FolderError(say("julix.msg.outside-folder"));
  let real = abs; // a symlink may point out: check where it really lands (the last part may not exist yet)
  try {
    real = fs.realpathSync(abs);
  } catch {
    try {
      real = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
    } catch {
      /* a new folder chain */
    }
  }
  if (!ok(real)) throw new FolderError(say("julix.msg.outside-folder"));
  return abs;
}

function walk(root: string, dir: string): Entry[] {
  const out: Entry[] = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (HIDDEN.has(d.name) || d.name.startsWith(".")) continue;
    const abs = path.join(dir, d.name),
      rel = path.relative(root, abs).split(path.sep).join("/");
    if (d.isDirectory()) out.push({ path: rel, name: d.name, kind: "dir", children: walk(root, abs) });
    else if (d.isFile()) {
      const st = fs.statSync(abs);
      out.push({ path: rel, name: d.name, kind: "file", size: st.size, mtime: st.mtimeMs });
    }
  }
  return out.sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === "dir" ? -1 : 1,
  );
}

/** What a save names as the file it changes (GET /api/file gives it, PUT /api/file checks it). */
export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** `bytes` as the UTF-8 text they are; refused (415) when they are none, a NUL (a binary file, UTF-16) or no UTF-8
 *  (Latin-1), as the kit's preview reads them: written back, such a text loses bytes (julix#335). */
function utf8(bytes: Buffer, rel: string): string {
  if (bytes.includes(0) || !isUtf8(bytes)) throw new FolderError(say("julix.msg.not-text", { path: rel }), 415);
  return bytes.toString("utf8");
}

/** The text a save of `abs` would write over (undefined: no file there); a file that isn't text is never written over. */
export const textAt = (abs: string, rel: string) =>
  fs.existsSync(abs) && fs.statSync(abs).isFile() ? utf8(fs.readFileSync(abs), rel) : undefined;

/** A write refused: the path is an example's (copy it to change it). */
/** An example's refusal of a write to `path`. */
export const exampleLocked = (path: string) => new FolderError(say("julix.msg.example-locked", { path }), 403);

export class Folder {
  readonly root: string;
  readonly name: string;
  /** The whole folder is an example's: nothing in it is written. */
  readonly readOnly: boolean;
  /** Where Julix keeps what it makes (figures, the trash): `.julix/` in a plain folder, `.paperboat/julix/` in a hub,
   *  or a scratch folder for an example. */
  readonly data: string;
  /** What `data` must really lie in: the opened folder; an example's scratch folder itself. */
  readonly dataRoot: string;
  /** A hub: its trash is the hub's, shared by every app. */
  readonly hub: boolean;
  private locked: (abs: string) => boolean;
  /** The trash, in the format every app writes (the kit's trash-server): the hub's `.paperboat/trash/` in a hub,
   *  else `.julix/trash/` (or an example's scratch folder). */
  private bin: FolderTrash;

  /** `locked`: whether an absolute path is an example's (none: nothing is); `scratch`: an example's data folder;
   *  `hub`: the folder is a hub's. */
  constructor(
    root: string,
    opts: { locked?: (abs: string) => boolean; scratch?: (root: string) => string; hub?: boolean } = {},
  ) {
    this.root = fs.realpathSync(root);
    this.name = path.basename(this.root);
    this.locked = opts.locked ?? (() => false);
    this.readOnly = this.locked(this.root);
    this.hub = !!opts.hub && !this.readOnly;
    this.data = this.readOnly && opts.scratch ? opts.scratch(this.root) : path.join(this.root, ...dataFolder(this.hub));
    this.dataRoot = this.readOnly ? this.data : this.root;
    this.bin = new FolderTrash({
      root: this.root,
      dir: this.hub ? path.join(this.root, ".paperboat", "trash") : path.join(this.data, "trash"),
      actor: "Julix",
    });
  }

  /** What a step left at `rel` (size and time, or a folder's entries), for undo in Files. */
  stamp(rel: string): Stamp | undefined {
    return stampOf(this.resolve(rel)) ?? undefined;
  }

  /** The absolute path of a workspace path. */
  resolve(rel: string): string {
    return inside(this.root, rel);
  }

  /** The absolute path of a workspace path to write: refused (403) when it is an example's. */
  writable(rel: string): string {
    const abs = this.resolve(rel);
    if (this.readOnly || this.locked(abs)) throw exampleLocked(rel || this.name);
    return abs;
  }

  tree(): Entry[] {
    return walk(this.root, this.root);
  }

  /** A file's text; refused when it isn't UTF-8 text. */
  read(rel: string): string {
    return utf8(this.bytes(rel), rel);
  }

  private bytes(rel: string): Buffer {
    const abs = this.resolve(rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile())
      throw new FolderError(say("julix.msg.file-not-found", { path: rel }), 404);
    return fs.readFileSync(abs);
  }

  /** Writes a file whole (the kit's `writeWhole`: a reader never sees half of it, a read-only file is refused). A link
   *  stays a link and its file is saved, as long as that file is in the folder.
   *  `base`: the hash of the text the change was made to; refused (409) when the file now holds something else (changed
   *  elsewhere since it was read), and (415) when it holds something that isn't text. */
  write(rel: string, text: string, base?: string) {
    const abs = this.writable(rel);
    // checked last, right before the new text takes the file's place: a write from elsewhere can still land between
    // the two (no lock across editors), but only in that instant, not while the text was being written
    const check = () => {
      const now = textAt(abs, rel);
      if (base !== undefined && now !== undefined && hashOf(now) !== base)
        throw new FolderError(say("julix.msg.changed-on-disk", { path: rel }), 409);
    };
    writeWhole(abs, text, { check, followLink: true, within: this.root });
  }

  /** A new file; a free name (`-2`, `-3`…) if this one is taken. Returns its path. */
  create(rel: string, data: string | Uint8Array = ""): string {
    const ext = path.posix.extname(rel),
      base = rel.slice(0, rel.length - ext.length);
    let p = rel;
    for (let n = 2; fs.existsSync(this.writable(p)); n++) p = `${base}-${n}${ext}`;
    writeNew(this.writable(p), data, { within: this.root });
    return p;
  }

  mkdir(rel: string) {
    const abs = this.writable(rel);
    checkWithin(this.root, abs);
    fs.mkdirSync(abs, { recursive: true });
  }

  /** Moves a file or folder, checked on disk first (the kit's `FolderTrash.move`: never into the trash): a file in the
   *  way is 409, a file gone 404, and nothing changes. `expect`: the stamp an undo step left; `changed` says what moves
   *  differs from it (it still moves: nothing is lost). Returns the stamp it leaves. */
  rename(from: string, to: string, expect?: Stamp): { expect: Stamp; changed: boolean } {
    const a = this.writable(from);
    this.writable(to);
    if (a === this.root) throw new FolderError(say("julix.msg.folder-cant-move"));
    return asFolder(() => this.bin.move(from, to, expect));
  }

  /** Copies a file's bytes to a new one in the folder (Duplicate); returns the new path. */
  copyIn(from: string, to: string): string {
    this.writable(to);
    return this.create(to, this.bytes(from));
  }

  /** Move to trash, so it can come back (`trashed()`, `restore`). `expect`: the stamp an undo step left (what
   *  changed since still goes, and `changed` says so). */
  trash(rel: string, expect?: Stamp, now?: Date): { id: string; path: string; changed: boolean } {
    const abs = this.writable(rel);
    if (abs === this.root) throw new FolderError(say("julix.msg.folder-cant-trash"));
    return asFolder(() => this.bin.put(rel, { expect, now }));
  }

  /** What is in the trash, newest first (older `<time>/` entries of the trash folder too). */
  trashed(): TrashEntry[] {
    return this.bin.list();
  }

  /** Back where it was (or `to`); beside a newcomer as "name (restored)". An entry gone is 410. */
  restore(id: string, to?: string): { path: string; expect: Stamp } {
    if (to !== undefined) this.writable(to);
    else this.writable("");
    return asFolder(() => this.bin.restore(id, to));
  }

  /** Gone for good: one entry, or (no id) the whole trash. */
  purge(id?: string) {
    this.writable("");
    return asFolder(() => this.bin.purge(id));
  }

  /** How long the trash keeps things, in ms (null: until emptied): 30 days in a folder, the hub's `keep` in a hub. */
  keep(): number | null {
    if (!this.hub) return PLAIN_KEEP;
    try {
      return (
        HUB_KEEP[
          /^\s*keep\s*=\s*"([^"]*)"/m.exec(
            fs.readFileSync(path.join(this.root, ".paperboat", "hub.toml"), "utf8"),
          )?.[1] ?? "always"
        ] ?? null
      );
    } catch {
      return null;
    }
  }

  /** What went to the trash longer ago than it keeps things leaves (when the folder opens). Returns how many. */
  clearTrash(now = new Date()): number {
    if (this.readOnly) return 0;
    const keep = this.keep();
    return keep === null ? 0 : this.bin.clear(keep, now);
  }
}

/** Calls `changed` with the workspace path of every file or folder changed under `root`, whoever changed it (Julix,
 *  another editor, git), hidden ones and our temp files left out. On Linux, one watch per folder, not fs.watch's
 *  recursive: that one watches each file by inode, so a save that renames a new file over the old (Julix's own, most
 *  editors', git's) leaves the file unwatched from then on (#53); a folder's watch sees its entries replaced. A
 *  symlinked folder is not followed (it may lead out of the workspace). Elsewhere fs.watch's recursive is native and
 *  sees those saves, and holds no handle per folder (on Windows one would block moving its parents). Out of watches
 *  or file handles (EMFILE, ENOSPC): said in the log, and the folder is scanned every 2 s instead.
 *  `watch`: fs.watch (a test's stands in). */
export function watchTree(
  root: string,
  changed: (rel: string) => void,
  watch: typeof fs.watch = fs.watch,
  platform = process.platform,
): { close(): void } {
  const skip = (name: string) => HIDDEN.has(name) || name.startsWith(".") || name.endsWith(".tmp");
  const relOf = (abs: string) => path.relative(root, abs).split(path.sep).join("/");
  if (platform !== "linux") {
    const w = watch(root, { recursive: true }, (_ev, f) => {
      if (!f) return;
      const rel = f.toString().split(path.sep).join("/");
      if (!rel.split("/").some(skip)) changed(rel);
    });
    w.on("error", (e) => console.error(`julix: watching ${root}: ${e.message}`));
    return w;
  }
  const dirs = new Map<string, fs.FSWatcher>();
  let poll: NodeJS.Timeout | undefined;
  const drop = (abs: string) => {
    for (const [d, w] of dirs)
      if (d === abs || d.startsWith(abs + path.sep)) {
        w.close();
        dirs.delete(d);
      }
  };
  const fallBack = (e: NodeJS.ErrnoException) => {
    if (poll) return;
    console.error(
      `julix: can't watch ${root} (${e.code}: too many folders for the system's watch limit); scanning it every 2 s instead`,
    );
    drop(root);
    let seen = scan(root, skip);
    poll = setInterval(() => {
      const now = scan(root, skip);
      for (const [p, m] of now) if (seen.get(p) !== m) changed(relOf(p));
      for (const p of seen.keys()) if (!now.has(p)) changed(relOf(p));
      seen = now;
    }, 2000);
  };
  const add = (dir: string) => {
    if (poll || dirs.has(dir)) return;
    let w: fs.FSWatcher;
    try {
      w = watch(dir, (ev, f) => {
        if (!f || skip(f.toString())) return;
        const abs = path.join(dir, f.toString());
        changed(relOf(abs));
        // a folder made, moved in or out, or gone: watched from now on, or no longer (a link to one is not followed)
        if (ev === "rename") {
          drop(abs);
          try {
            if (fs.lstatSync(abs).isDirectory()) add(abs);
          } catch {
            /* gone */
          }
        }
      });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EMFILE" || code === "ENFILE" || code === "ENOSPC") fallBack(e as NodeJS.ErrnoException);
      return; // else gone already, or not readable
    }
    w.on("error", () => drop(dir));
    dirs.set(dir, w);
    try {
      for (const d of fs.readdirSync(dir, { withFileTypes: true }))
        if (d.isDirectory() && !skip(d.name)) add(path.join(dir, d.name));
    } catch {
      /* gone */
    }
  };
  add(root);
  return {
    close: () => {
      clearInterval(poll);
      drop(root);
    },
  };
}

/** Every file and folder under `dir` (links not followed) and its mtime and size: what the fallback compares. */
function scan(dir: string, skip: (name: string) => boolean, out = new Map<string, string>()): Map<string, string> {
  let ents: fs.Dirent[];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of ents) {
    if (skip(d.name)) continue;
    const abs = path.join(dir, d.name);
    try {
      const st = fs.lstatSync(abs);
      out.set(abs, `${st.mtimeMs}:${st.size}`);
    } catch {
      continue;
    }
    if (d.isDirectory()) scan(abs, skip, out);
  }
  return out;
}
