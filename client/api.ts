// The app server's API (server/main.ts), typed for the page.
import type { MakeDry } from "@paperboatlab/ui/packages";
import type { Example, RuntimeSession } from "@paperboatlab/ui";
import { editorFromToml, type Session } from "@paperboatlab/ui/editor";
import type { FileOpReason, FileOps, Stamp, TrashItem } from "@paperboatlab/ui/files";
import { docsUrl } from "./help.ts";
import type { Board, BoardFile, BoardList, Pinned, PinnedFigure } from "../shared/boards.ts";
import type { Num } from "../shared/numbers.ts";
import type {
  Breakpoint,
  Entry,
  Figure,
  HubInfo,
  Kind,
  Made,
  MakeFile,
  Paused,
  Run,
  SeriesEdit,
  ServerEvent,
  SessionState,
  Values,
  Variable,
  Workspace,
} from "../shared/types.ts";
import {
  eventStream,
  httpSettingsIO,
  type SettingsIO,
  type AppEntry,
  type RecentStore,
  type AppSession,
} from "@paperboatlab/ui/workspace";
export type {
  Breakpoint,
  Entry,
  Figure,
  HubInfo,
  Kind,
  Made,
  MakeFile,
  Output,
  Paused,
  Run,
  Values,
  Variable,
  Workspace,
} from "../shared/types.ts";
export type DebugCommand = "continue" | "over" | "into" | "out" | "pause" | "stop";
export type Peek = {
  sessions: (RuntimeSession & { running: { source: string; kind: Kind; line: number; since?: string } | null })[];
  julia: { name: string; version: string } | null;
  /** Why Julia can't run now (paperboatd's words: Podman's machine isn't running or isn't made yet), when it can't. */
  why?: string;
};

export const guestMode = typeof document !== "undefined" && document.documentElement.hasAttribute("data-shared");
async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (guestMode) throw new Error("This operation needs desktop Julix.");
  const r = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({ error: r.statusText }));
  // a refusal names its catalogue message (shared/messages.ts): its toast offers Learn more on the docs' page
  if (!r.ok)
    throw Object.assign(new Error(j.error ?? r.statusText), {
      status: r.status,
      reason: REASONS[r.status],
      ...(j.id ? { id: j.id, help: docsUrl(j.id) } : {}),
      ...(j.install ? { install: j.install } : {}),
      ...(j.conflict ? { conflict: { board: j.board ?? null, rev: j.rev ?? null } } : {}),
    });
  return j as T;
}
const q = encodeURIComponent;
/** A refusal's status as undo in Files reads it (paperboat-ui#205): in the way, gone, not in the trash, not allowed. */
const REASONS: Record<number, FileOpReason> = { 409: "taken", 404: "missing", 410: "trash-gone", 403: "refused" };

export const api = {
  paperboat: () => call<{ version: string | null }>("GET", "/api/paperboat"),
  /** `error`: why the folder's session didn't start (Retry is `startSession`). */
  workspace: () =>
    call<{
      workspace: Workspace | null;
      home: string;
      documents?: string;
      version: string;
      docs?: string;
      session: SessionState;
      /** The step the start is on, while the session is starting. */
      detail?: string;
      /** That step is JulixPlot's install, done once. */
      once?: true;
      error?: string;
      /** What Julia's package manager printed, when it stopped the last start. */
      log?: string;
      /** A folder that could not be opened where no request could refuse it (the one Julix started on): the message,
       *  with its catalogue id. Said once. */
      refused?: { error: string; id: string };
    }>("GET", "/api/workspace"),
  /** Work in a folder (a whole path) or a hub (its id); null: Close, back to Start. */
  workIn: (to: { kind: "folder"; path: string } | { kind: "hub"; id: string } | { kind: null }) =>
    call<Workspace | null>("POST", "/api/workspace", to),
  /** A file by its whole path: from outside the workspace, the workspace switches to its folder or hub. */
  openPath: (path: string) => call<{ workspace: Workspace; path: string }>("POST", "/api/open", { path }),
  /** Writes a file by its whole path, then opens it as openPath does; `fresh`: never over a file that is there. */
  saveAs: (path: string, text: string, fresh = false) =>
    call<{ workspace: Workspace; path: string }>("POST", "/api/saveas", { path, text, new: fresh }),
  recent: () => call<RecentStore>("GET", "/api/recent"),
  /** A file of the workspace opened: first in recent.json. */
  opened: (path: string) => call("POST", "/api/recent", { path }),
  clearRecent: () => call("POST", "/api/recent/clear", {}),
  /** The apps, their installation status and the file types each opens (apps.toml `opens`). */
  apps: () => call<AppEntry[]>("GET", "/api/apps"),
  /** Another app's page on this workspace, at this file (`paperboat app open <app> <root> --no-open`). */
  openIn: (app: string, path: string) => call<{ url: string }>("POST", "/api/apps/open", { app, path }),
  /** What runs now (`paperboat session list`): Switch app… keeps this workspace's. */
  sessions: () => call<AppSession[]>("GET", "/api/sessions"),
  /** julix.toml, the editor settings file: its path as shown and its text (null while there is none). */
  /** julix.toml, where the editor settings were kept before settings.json: read once, to move them. */
  config: () => call<{ path: string; text: string | null }>("GET", "/api/config"),
  hubs: () => call<HubInfo[]>("GET", "/api/hubs"),
  hubNew: (name: string) => call<Workspace>("POST", "/api/hubs/new", { name }),
  hubInMalachite: (id: string) => call<{ url: string }>("POST", "/api/hubs/malachite", { id }),
  /** Manage runtimes…: the Paperboat Launcher on Runtimes › julia. */
  manageRuntimes: () => call("POST", "/api/launcher", {}),
  /** Make a package from these… (julix#114, server/make.ts): `paths` as chosen (taken or not), else the folder's files
   *  something takes (Add files…). */
  makeFiles: (paths?: string[]) => call<MakeFile[]>("POST", "/api/make/files", paths ? { paths } : {}),
  /** The dry run (`package make --dry-run`) as the kit's MakePackage takes it, with `installed`: the package of that
   *  name you have already, else null. */
  makeDry: (name: string, files: string[]) => call<MakeDry>("POST", "/api/make/dry", { name, files }),
  makePackage: (o: { name: string; files: string[]; licence: string; where: "hub" | "folder"; folder?: string }) =>
    call<Made>("POST", "/api/make", o),
  /** Install it for me now: how many add-ons it installed. */
  installMade: (folder: string) => call<{ installed: number }>("POST", "/api/make/install", { folder }),
  /** Save as .pbpkg… (`package pack`): into that folder. */
  packPackage: (folder: string, to: string) => call<{ file?: string }>("POST", "/api/make/pack", { folder, to }),
  /** Show in Packages: the Launcher on its Packages page. */
  showPackages: () => call("POST", "/api/launcher", { page: "packages" }),
  /** The examples for Ctrl K (`paperboat example list`); [] without Paperboat. */
  examples: () => call<Example[]>("GET", "/api/examples"),
  /** Open example: the CLI opens it where it is, in a new window with the example banner; its Copy goes to `to`, else this folder. */
  openExample: (id: string, to?: string | null) =>
    call("POST", "/api/examples/open", to === undefined ? { id } : { id, to }),
  /** What installing an example's package would add (`package install --dry-run`), for the kit's ExampleOffer (paperboat#296). */
  examplePlan: (pkg: string) => call<unknown>("POST", "/api/examples/plan", { package: pkg }),
  /** Installs an example's package; the examples as they are then. */
  installExamplePackage: (pkg: string) => call<Example[]>("POST", "/api/examples/install", { package: pkg }),
  /** The example banner's Copy: into `to`, the copy opened in a new window. */
  copyExample: (id: string, to: string) => call<{ path: string }>("POST", "/api/examples/copy", { id, to }),
  tree: () => call<{ files: Entry[] }>("GET", "/api/tree"),
  /** `hash`: what a save names as its base. */
  file: (p: string) => call<{ path: string; text: string; hash: string }>("GET", `/api/file?path=${q(p)}`),
  /** `base`: the hash of the text it was typed over; refused (409) when the file holds something else now. None: written whatever is there. */
  save: (p: string, text: string, base?: string) =>
    call<{ hash: string }>("PUT", `/api/file?path=${q(p)}`, { text, ...(base ? { base } : {}) }),
  // `expect`: the stamp a step left, so undoing it later is checked against the disk (paperboat-ui#205)
  create: (p: string, text = "") => call<{ path: string; expect: Stamp }>("POST", "/api/new", { path: p, text }),
  mkdir: (p: string) => call<{ path: string; expect: Stamp }>("POST", "/api/mkdir", { path: p }),
  move: (from: string, to: string, expect?: Stamp) =>
    call<{ expect: Stamp; changed: boolean }>("POST", "/api/move", { from, to, expect }),
  copy: (from: string, to: string) => call<{ path: string; expect: Stamp }>("POST", "/api/copy", { from, to }),
  trash: (p: string, expect?: Stamp) =>
    call<{ id: string; path: string; changed: boolean }>("POST", "/api/trash", { path: p, expect }),
  /** The trash, newest first; `keep`: how long it keeps things in ms (null: until emptied). */
  trashed: () => call<{ list: TrashItem[]; keep: number | null }>("GET", "/api/trash"),
  /** Back where it was, or to `to`; beside a newcomer as "name (restored)". */
  restore: (id: string, to?: string) => call<{ path: string; expect: Stamp }>("POST", "/api/trash/restore", { id, to }),
  purge: (id: string) => call("POST", "/api/trash/delete", { id }),
  emptyTrash: () => call("POST", "/api/trash/empty", {}),
  reveal: (p: string) => call("POST", "/api/reveal", { path: p }),
  run: (
    kind: Kind,
    args: { path?: string; code?: string; line?: number; debug?: boolean; breakpoints?: Breakpoint[] },
  ) => call<Run>("POST", "/api/run", { kind, ...args }),
  paused: () => call<{ paused: Paused | null }>("GET", "/api/debug"),
  debug: (command: DebugCommand) => call<{ running: boolean }>("POST", "/api/debug", { command }),
  setBreakpoints: (file: string, breakpoints: Breakpoint[]) =>
    call("POST", "/api/debug", { command: "breakpoints", file, breakpoints }),
  frameLocals: (frame: number) => call<{ locals: Variable[] }>("POST", "/api/debug", { command: "locals", frame }),
  evalIn: (frame: number, code: string) =>
    call<{ type: string; summary: string }>("POST", "/api/debug", { command: "eval", frame, code }),
  interrupt: () => call("POST", "/api/interrupt", {}),
  restart: () => call("POST", "/api/restart", {}),
  /** Starts the folder's session (Retry, after one that didn't start); the server starts it as the folder opens. */
  startSession: () => call("POST", "/api/session/start", {}),
  variables: () => call<Variable[]>("GET", "/api/variables"),
  runs: () => call<Run[]>("GET", "/api/runs"),
  values: (name: string, full = false) =>
    call<Values | null>("GET", `/api/values?name=${q(name)}${full ? "&full" : ""}`),
  editSeries: (name: string, patch: SeriesEdit) => call("PUT", "/api/series", { name, patch }),
  setValues: (name: string, value: Num | Num[] | Num[][]) => call("PUT", "/api/values", { name, value }),
  helpItems: (query: string) =>
    call<{ id: string; title: string; kind: string; summary: string }[]>("GET", `/api/help?q=${q(query)}`),
  helpPage: (id: string) => call<{ html: string }>("GET", `/api/help/page?id=${q(id)}`),
  /** Screenshot and annotate's Save: base64 files into the folder's screenshots/. */
  saveShots: (files: { path: string; data: string }[]) =>
    call<{ paths: string[] }>("POST", "/api/screenshots", { files }),
  figures: () => call<Figure[]>("GET", "/api/figures"),
  saveThumb: (run: string, n: number, png: string) => call("POST", "/api/figure/thumb", { run, n, png }),
  /** What a figure saves as (SVG, PNG), and why not SVG when it can't. */
  figureFormats: (run: string, n: number) =>
    call<{ formats: ("svg" | "png")[]; why?: string }>("GET", `/api/figure/formats?run=${q(run)}&n=${n}`),
  /** Writes a figure to a whole path (`png`: the page's drawing, for a JulixPlot figure the session no longer keeps). */
  saveFigure: (run: string, n: number, path: string, png?: string) =>
    call<{ path: string }>("POST", "/api/figure/save", { run, n, path, ...(png ? { png } : {}) }),
  /** Figure `n` of a run, or all of the run's (no `n`), taken away: the token that brings them back (none: there were none). */
  removeFigures: (run: string, n?: number) =>
    call<{ token?: string }>("POST", "/api/figures/remove", { run, ...(n === undefined ? {} : { n }) }),
  /** What `removeFigures` took, back where it was. */
  restoreFigures: (token: string) => call<{ restored: boolean }>("POST", "/api/figures/restore", { token }),
  /** The folder's Boards (`.julix/boards/`, in a hub `.paperboat/julix/boards/`), and the files there that aren't Boards. */
  boards: () => call<BoardList>("GET", "/api/boards"),
  /** A Board kept in its file (a new file when there is none); the server writes a burst of these once. `rev`: the
   *  revision the change was made on (null: a new Board); refused with `conflict` (the Board now) when it moved on, or
   *  was removed. `fresh`: a Board made here as a new one, kept even where one was removed. */
  putBoard: (file: string, board: Board, rev?: string | null, fresh = false) =>
    call<BoardFile>("PUT", `/api/boards/${q(file)}`, {
      board,
      ...(rev !== undefined ? { rev } : {}),
      ...(fresh ? { fresh } : {}),
    }),
  /** A Board renamed, its file with it: the file it is in now. */
  renameBoard: (file: string, name: string) => call<BoardFile>("POST", `/api/boards/${q(file)}/rename`, { name }),
  removeBoard: (file: string) => call("DELETE", `/api/boards/${q(file)}`),
  /** A pinned card's data, kept beside its Board's file (404 when it has none). */
  pin: (file: string, id: string) => call<Pinned>("GET", `/api/boards/${q(file)}/pins/${q(id)}`),
  /** A card's pinned data kept as it is given. */
  keepPin: (file: string, id: string, pin: Pinned) =>
    call<Pinned>("PUT", `/api/boards/${q(file)}/pins/${q(id)}`, { pin }),
  /** A figure or plot card pinned: figure n of that run copied beside the Board. */
  pinFigure: (file: string, id: string, run: string, n: number) =>
    call<PinnedFigure>("POST", `/api/boards/${q(file)}/pins/${q(id)}/figure`, { run, n }),
  forgetPin: (file: string, id: string) => call("DELETE", `/api/boards/${q(file)}/pins/${q(id)}`),
  /** Save board as…: the Board's results file (a .pbr's zip, base64) written to a whole path. */
  /** A results file of the folder's, its bytes (base64): whether it holds a Board. */
  results: (path: string) => call<{ pbr: string }>("GET", `/api/boards/results?path=${q(path)}`),
  saveBoard: (path: string, pbr: string, replace = false) =>
    call<{ path: string }>("POST", "/api/boards/save", { path, pbr, replace }),
  runtimes: () => call<Peek>("GET", "/api/runtimes"),
  /** Makes Podman's virtual machine (a Mac's; paperboatd's machine.init), on the user's key in the engine's toast. */
  makeMachine: () => call("POST", "/api/machine"),
  figure: (f: { run: string; n: number }) => `${guestMode ? "" : "/api/"}figure?run=${q(f.run)}&n=${f.n}`,
  thumb: (f: { run: string; n: number }) => `${guestMode ? "" : "/api/"}figure?run=${q(f.run)}&n=${f.n}&thumb`,
};

/** Undo in Files' three operations, each checked on disk by the server. */
export const fileOps: FileOps = { move: api.move, trash: api.trash, restore: api.restore };

/** Server-Sent Events: files, runs, variables, the session; one stream for the page (the kit's eventStream). */
/** The server's events (shared/types.ts `ServerEvent`), as they come: what it returns stops listening. */
export const events: ReturnType<typeof eventStream> = guestMode ? () => () => {} : eventStream("/events");
export const listen: (on: (e: ServerEvent) => void) => () => void = events;

// The engine's events heard before the engine's toasts listen. The settings open the stream before the app draws
// (main.tsx), and a page that connects while Podman's machine starts is told so at once (julix#308): without this,
// "Starting Podman" came before useEngineNotices was there, and that page never said it.
let early: ServerEvent[] | undefined = [];
const stopEarly = events((e) => {
  if (e.type === "runtime") early?.push(e);
});
/** The server's events for the engine's toasts (useEngineNotices): what the page heard before, then each as it comes. */
export const listenEngine: typeof listen = (on) => {
  const stop = events(on); // first: the stream stays open as the early listener goes
  if (early) {
    const heard = early;
    early = undefined;
    stopEarly();
    for (const e of heard) on(e);
  }
  return stop;
};

/** settings.json (every app's settings, the kit's schema), live: the server pushes it as it changes anywhere. */
const preferences: Record<string, unknown> = {};
export const settingsIO: SettingsIO = guestMode
  ? {
      get: async () => undefined,
      put: async (patch) => ({ ...Object.assign(preferences, patch) }),
    }
  : httpSettingsIO({
      listen: events,
      // julix.toml's [editor] and [themes.*], what the user set there: moved into settings.json once
      legacy: () => api.config().then((c) => editorFromToml(c.text)),
      legacyName: "julix.toml", // moved once, then never read again
    });

/** The Julia session as the kit's editor and languages speak to it (paperboat-runtime/0 `lint`, `complete`),
 *  through the server. Pass it only while a session runs: without one the server has no answer. A completion
 *  comes with the statement at the cursor, not the whole script: the kit's editor cuts it (completionText). */

export const session: Session = {
  request: async (op, args) => {
    const r = await call<{ result: unknown }>("POST", "/api/session", { op, args });
    if (r.result === null) throw new Error("no Julia session yet");
    return r.result;
  },
};
