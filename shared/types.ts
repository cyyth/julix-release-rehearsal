// What the server sends the page: the types of its answers, declared once. The server's modules build these values
// and client/api.ts types its calls with them.
import type { HubPlace } from "@paperboatlab/ui/hub";
import type { MessageId } from "./messages.ts";
import type { Num } from "./numbers.ts";

/** A file or folder in the workspace's tree. */
export type Entry = {
  path: string;
  name: string;
  kind: "dir" | "file";
  size?: number;
  mtime?: number;
  children?: Entry[];
};

/** An example as a workspace says it: its id and name, and `cache` when it is GitHub's copy in the cache. */
export type ExampleInfo = { id: string; name: string };

/** What Julix works in: a folder, a hub (`hub`: its id), or nothing (null: the page shows Start). An example opened in
 *  place (server/examples.ts) is `readOnly`, with `example` when it is known which. */
export type Workspace = {
  kind: "folder" | "hub";
  root: string;
  name: string;
  hub?: string;
  readOnly?: true;
  example?: ExampleInfo;
};

/** A hub Malachite knows, as `paperboat hub list` gives it: `path` absolute, `shown` with ~, `missing` when it can't be
 *  used: alone, its folder is gone; with `notHub` the folder is there with no `.paperboat/hub.toml`; with `problem` its
 *  `hub.toml` can't be read, and why. */
export type HubInfo = {
  id: string;
  name: string;
  path: string;
  shown: string;
  place: HubPlace;
  missing?: boolean;
  notHub?: boolean;
  problem?: string;
  conflicts?: number;
  holds?: string;
};

/** What a run is: a whole file, a cell, a line, or an expression typed in the console. */
export type Kind = "file" | "cell" | "line" | "console";

/** What a run displayed, in order. */
export type Output =
  | { type: "stream"; name: string; text: string }
  | { type: "result"; data: Record<string, string> }
  | { type: "figure"; n: number; mime: string }
  | { type: "error"; error: { type?: string; message: string; traceback?: string } };

/** One run: what ran (`source` a file's path or "console", from `line`), its state and what it displayed. */
export type Run = {
  id: string;
  kind: Kind;
  source: string;
  line: number;
  code: string;
  state: "queued" | "running" | "done" | "failed";
  started?: string;
  ms?: number;
  outputs: Output[];
  runtime?: { name: string; version: string; backend: string };
  debug?: boolean;
};

/** A variable of the session, as the Workspace panel lists it. */
export type Variable = {
  name: string;
  type: string;
  summary: string;
  size?: number;
  series?: { size: number[]; unit: string | null; span: string };
};

/** A numeric variable's values, for the Workspace panel and a Board's card: a number (`value`; `text`: as Julia's `show`
 *  prints it, the form to show: 2^53 + 1, 1/3 as 1//3 for a Rational, 0x07, -0.0), a vector or a matrix (shown as
 *  their values, never as a graph), or a time series (JulixBase's `Series`, `ResultSeries` or `SystemRun`: times and
 *  one or more channels of values at those times, shown as a graph). */
export type Values =
  | { kind: "scalar"; value: Num; text?: string }
  | { kind: "vector"; values: Num[] }
  | { kind: "matrix"; rows: Num[][] }
  | SeriesValues;
export type SeriesValues = { kind: "series"; t: Num[]; channels: SeriesChannel[]; meta?: SeriesMeta };
export type SeriesEvent = { t: string; name: string; kind: string | null; value: string | null; note: string | null };
export type SeriesMeta = {
  name: string;
  unit: string | null;
  interpolation: "linear" | "hold" | "none";
  events: SeriesEvent[];
  shape: number[];
  labels: string[] | null;
  start: string | null;
  dt: number | null;
  description: string | null;
  dtype: "bool" | "i64" | "f64";
};
export type SeriesEdit =
  | { name: string }
  | { unit: string }
  | { interpolation: SeriesMeta["interpolation"] }
  | { cells: [number, number, Num][] };
/** One channel of a time series: its name, its unit (when it has one), a value at each time. */
export type SeriesChannel = { label: string; unit?: string; values: Num[] };

/** A breakpoint in a file (paperboat docs/runtime.md "Debugging"): a line, and Julia code that must be true. */
export type Breakpoint = { line: number; condition?: string; enabled?: boolean };

/** Where a debug run waits: what the runtime said when it stopped (frames innermost first, the top one's locals). */
export type Paused = {
  run: string;
  source: string;
  reason: string;
  line: number;
  frames: { id: number; name: string; line: number }[];
  locals: Variable[];
};

/** A figure a run made: the `n`th of run `run`, kept on disk as `mime`; `thumb`: a small PNG of it is kept too. */
export type Figure = {
  run: string;
  n: number;
  mime: string;
  source: string;
  kind: Kind;
  time: string;
  thumb?: boolean;
};

/** A JulixPlot figure's MIME (paperboat docs/runtime.md "Figures"): JSON the page draws, interactive. */
export const FIGURE = "application/vnd.paperboat.figure+json";

/** A file as Make a package lists it: what takes it (its kind's label), or null (greyed: nothing takes it). */
export type MakeFile = { path: string; takes: string | null; kind: string | null };

/** A make: where it went (`shown`: "Pump study/packages/mytools" in a hub, else the folder). `installed` and `why`
 *  are the page's to fill after the install (null here: Malachite's shape, so the words are the same). */
export type Made = {
  name: string;
  version: string;
  folder: string;
  shown: string;
  installed: number | null;
  why: string | null;
};

/** Whether the workspace's Julia session is up. */
export type SessionState = "stopped" | "starting" | "running";

/** Julia packages that came or went, of the kinds Julix uses (server/changes.ts, from paperboat's `packages.changed`). */
export type PackageNews = {
  type: "packages";
  /** What became ready, and what went, of the kinds Julix uses. */
  ready: { name: string; version: string }[];
  removed: { name: string; version: string }[];
  /** Of those, the ones that moved to another version: a session that loaded the old one keeps it until it restarts
   *  (Julia doesn't load a loaded module again). */
  updated: { name: string; version: string; was: string }[];
  /** The package that brought them, and where the change was made (paperboat's `from`). */
  package: { name: string; version: string } | null;
  from: string;
};

/** Every event the server sends on `/events` (server/main.ts `emit`; the page's `listen` in client/api.ts). The kit's
 *  own first event, who the server is (`{ type: "server", id }`), never reaches `listen`. */
export type ServerEvent =
  /** Files changed on disk, by anyone: their paths in the workspace. */
  | { type: "files"; changed: string[] }
  /** Another page moved the server to another workspace. */
  | { type: "folder" }
  /** settings.json as it is now, after a change made anywhere. */
  | { type: "settings"; settings: Record<string, unknown> }
  /** A run started, or ended: the whole run. */
  | { type: "run"; run: Run }
  /** What a run printed or showed since the last of these. */
  | { type: "output"; run: string; outputs: Output[] }
  /** clc() in a run: the console cleared, that run's output so far too. */
  | { type: "clc"; run: string }
  | { type: "variables"; variables: Variable[] }
  /** The figures changed: the page asks for the list again. */
  | { type: "figures" }
  /** The files of these Boards (their names, without `.toml`) changed on disk, by anyone, Julix's own writes too, or
   *  went: the page asks for the list again. */
  | { type: "boards"; changed: string[] }
  /** A Board's file couldn't be written (`error`: why; the server keeps the Board and tries again), or was written
   *  after that (`error` null). */
  | { type: "board-write"; file: string; name: string; error: string | null }
  /** A debug run stopped (`paused`), went on (null), or `ended`. */
  | { type: "debug"; run: string; paused: Paused | null; ended?: true }
  /** The session's state; `detail`: the step it is on while starting (`once`: the step is JulixPlot's install, done
   *  once); `error`: why it didn't start. */
  | { type: "session"; state: SessionState; detail?: string; once?: true; error?: string; log?: string }
  /** paperboatd's own event, as it came (the page doesn't use it). */
  | { type: "runtime"; event: Record<string, unknown> }
  /** Packages came or went: the toast that says so, and whether a restart is needed to use them. */
  | (PackageNews & { id: MessageId; title: string; detail: string; restart: boolean });
