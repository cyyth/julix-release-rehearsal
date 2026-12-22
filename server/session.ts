// Code runs in one Julia session lease for the workspace (paperboat-runtime/0 session mode: a live
// namespace, as a REPL is). Julix runs no code itself: it asks paperboatd for the lease and speaks the
// protocol. A run is a file, a cell, a line or an expression; what it displays as an image becomes a
// figure, kept in `figures/<run>/` of Julix's folder (`.julix/`; a hub's `.paperboat/julix/`) with the run's record beside it. An example (read-only, server/examples.ts)
// runs in a read-only lease (a write into it fails, paperboat#85) and in a scratch copy, so what its code writes
// beside itself (`out/`) works and never lands in it; its figures go to scratch too.
import fs from "node:fs";
import path from "node:path";
import type { Control, Lease } from "./control.ts";
import { Figures, KEEP } from "./figures.ts";
import type { Folder } from "./folder.ts";
import { SERIES_CHANNELS, channelLabel, validMeta, seriesWidth } from "../shared/series.ts";
import { julia } from "./julia.ts";
import { juliaState } from "./peek.ts";
import { Runtime, RuntimeError } from "./runtime.ts";
import {
  addJulixPlot,
  depsVolumes,
  hasJulixPlot,
  installJulixPlotPackage,
  instantiate,
  missing,
  userHasJulixPlot,
  PackageError,
} from "./packages.ts";
import { newsNote, packageNews, usedKinds } from "./changes.ts";
import { say } from "../shared/messages.ts";
import { elementType, type Num, readNum } from "../shared/numbers.ts";
import {
  type Breakpoint,
  FIGURE,
  type Kind,
  type Output,
  type Paused,
  type Run,
  type SeriesChannel,
  type SeriesEdit,
  type SeriesMeta,
  type ServerEvent,
  type SessionState,
  type Values,
  type Variable,
} from "../shared/types.ts";

const PACKAGE_KINDS = usedKinds();

/** The element type the variable editor keeps: an integer type or Float16, Float32, Float64 as the variable's own type
 *  says it (Vector{Int8}, Matrix{Float32}, UInt64); anything else (a Bool, a range of Float64) is written as Float64. */
export function editedType(type: string): string {
  const of = elementType(type);
  return /^(U?Int(8|16|32|64|128)?|BigInt|Float(16|32|64))$/.test(of) ? of : "Float64";
}

/** The Julia code that sets variable `name` (of `type`) to what the variable editor sends: a number, a vector or a matrix
 *  of `Num`s. Each is written as the literal it is: an integer's digits exactly (Int64's typemax, a BigInt), NaN, Inf and
 *  -Inf as Julia's own, a float as JS says it (an integer type takes it rounded). */
export function valueCode(name: string, type: string, value: Num | null | (Num | null)[] | (Num | null)[][]): string {
  const T = editedType(type);
  const integer = /^(U?Int|BigInt)/.test(T);
  const lit = (x: Num | null): string => {
    if (x === null || x === "NaN") return "NaN";
    if (x === "Inf" || x === "-Inf") return x;
    if (typeof x === "string") return x; // an integer's digits
    if (!Number.isFinite(x)) return x > 0 ? "Inf" : x < 0 ? "-Inf" : "NaN";
    if (integer) return BigInt(Math.round(x)).toString();
    const t = String(x);
    return t.includes(".") || /e/i.test(t) ? t : `${t}.0`;
  };
  const code = !Array.isArray(value)
    ? `${T}(${lit(value)})`
    : Array.isArray(value[0])
      ? `${T}[${(value as (Num | null)[][]).map((r) => r.map(lit).join(" ")).join("; ")}]`
      : `${T}[${(value as (Num | null)[]).map(lit).join(", ")}]`;
  return `Core.eval(@__MODULE__, :(${name} = ${code}));`;
}

/** What values.jl printed, read: s<scalar>[<tab><its text in Julia>], v<vector>, m<columns>;<rows>, or a time series as t<times> and, for each
 *  channel, a line "<label>\t<unit>" and a line of its values. The S form carries JSON metadata before the time and channel lines. */
export function parseValues(text: string): Values | null {
  const list = (s: string | undefined) => (s ? s.split(",").map(readNum) : []);
  if (text.startsWith("S")) {
    const [json, times, ...cols] = text.slice(1).split("\n");
    try {
      const meta: SeriesMeta = JSON.parse(json);
      if (
        !validMeta(meta) ||
        ![seriesWidth(meta.shape), Math.min(SERIES_CHANNELS, seriesWidth(meta.shape))].includes(cols.length)
      )
        return null;
      const t = list(times);
      const channels = cols.map((col, i) => ({
        label: channelLabel(meta, i),
        unit: meta.unit ?? undefined,
        values: col ? col.split(",").map((x) => (x === "missing" || x === "-0.0" ? x : readNum(x))) : [],
      }));
      return channels.every((c) => c.values.length === t.length) ? { kind: "series", meta, t, channels } : null;
    } catch {
      return null;
    }
  }
  if (text.startsWith("s")) {
    const [value, shown] = text.slice(1).split("\t"); // the number, then Julia's own text for it
    return { kind: "scalar", value: readNum(value), ...(shown ? { text: shown } : {}) };
  }
  if (text.startsWith("v")) return { kind: "vector", values: list(text.slice(1)) };
  if (text.startsWith("t")) {
    const [times, ...rest] = text.slice(1).split("\n");
    const channels: SeriesChannel[] = [];
    for (let i = 0; i + 1 < rest.length; i += 2) {
      const [label, unit] = rest[i].split("\t");
      channels.push({ label, ...(unit ? { unit } : {}), values: list(rest[i + 1]) });
    }
    return channels.length ? { kind: "series", t: list(times), channels } : null;
  }
  const m = /^m(\d+);(.*)$/s.exec(text);
  if (!m) return null;
  const cols = Number(m[1]),
    all = list(m[2]),
    rows: Num[][] = [];
  for (let i = 0; i < all.length; i += cols) rows.push(all.slice(i, i + cols));
  return { kind: "matrix", rows };
}

/** A variable as another app takes it (Simplicial's live variables, paperboat/0 `Variable`): a matrix by its rows. */
export type SharedVariable = {
  name: string;
  type: "number" | "boolean" | "text" | "matrix";
  value?: number | boolean | string;
  note?: string;
};
/** Arrays up to this many values are shared whole; a larger one goes with a note instead (as Squero MX did). */
export const LIVE_LIMIT = 4096;
/** A name a station variable can have (Simplicial's `valid_variable_name`; the engine checks the rest). */
const STATION_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** `source`: the file the session last entered (enter), `cell` its absolute path there. */
type Session = { lease: Lease; rt: Runtime; source?: string; cell?: string };
/** A Julia string literal: JSON's escapes, and `$` taken literally. */
const jl = (s: string) => JSON.stringify(s).replaceAll("$", "\\$");
/** A variable of the session's namespace, by name. */
const ref = (name: string) => `getfield(@__MODULE__, Symbol(${jl(name)}))`;

export function seriesCode(name: string, patch: SeriesEdit) {
  return julia("series-edit", { NAME: jl(name), PATCH: jl(JSON.stringify(patch)) });
}

const INTERRUPT_GRACE_MS = 3000;
/** How often a run's new output goes to the page (heavy printing: a few events a second, not one per chunk). */
const OUTPUT_MS = 50; // after an interrupt with no reply, the session restarts (paperboat docs/runtime.md)
const OWNER = (f: Pick<Folder, "root">) => `julix:${f.root}`;

/** The session's lease. The folder the user opened is theirs: its scripts write into it (`save("figure.svg", fig)`, a
 *  CSV), as the user, beside the script (`policy.writable_project`, as Articula's omc asks; the owner, 2026-12-08).
 *  An example opened in place is read-only instead (`readonly`, paperboat#85). */
export const sessionLease = (f: Pick<Folder, "root" | "readOnly">) => ({
  runtime: "julia",
  mode: "session",
  project: f.root,
  owner: OWNER(f),
  ...(f.readOnly ? { readonly: true } : { policy: { writable_project: true } }),
});

/** What a new session runs before it says it is ready (#43), so the first run doesn't pay Julia's compile time:
 *  JulixPlot loaded (not bound: the script's own `using` stays the one that brings its names) and a figure drawn
 *  and shown as a run's would be (2D and 3D, the figure MIME the page draws), a few values shown as a run and
 *  the variables list show them, and the folder's `cd` every run starts with; then the variables are listed.
 *  Quiet: what it prints and shows goes nowhere. A folder without JulixPlot warms the rest. */
export const WARMUP = julia("warmup");

/** Code from line `line` (1-based) keeps its line numbers in tracebacks: the lines above become blank. */
export const atLine = (code: string, line: number) => "\n".repeat(Math.max(0, line - 1)) + code;

/** `clear()` and `clc()` (MATLAB's, and the old Julix's JulixBase): a statement of its own at the top level (at the
 *  start of its line) ends a part of the run. After it, `clear` starts the session afresh (no variables; the rest of
 *  the run defines its own), `clc` clears the console. The parts keep their lines, `line` 1-based in `code`.
 *  ponytail: a line, not Julia's parse: one inside a function or a string at the start of a line counts too. */
export function splitAt(code: string): { code: string; line: number; then?: "clear" | "clc" }[] {
  const parts: { code: string; line: number; then?: "clear" | "clc" }[] = [];
  let start = 0;
  const lines = code.split("\n");
  lines.forEach((text, i) => {
    const m = /^(clear|clc)\(\s*\)\s*;?\s*(#.*)?$/.exec(text.replace(/\r$/, ""));
    if (!m) return;
    // biome-ignore lint/suspicious/noThenProperty: `then` is the verb after the part (clear or clc); a part is never awaited
    parts.push({ code: lines.slice(start, i).join("\n"), line: start + 1, then: m[1] as "clear" | "clc" });
    start = i + 1;
  });
  parts.push({ code: lines.slice(start).join("\n"), line: start + 1 });
  return parts;
}

/** `include` in the session's namespace, as a module's own: the runtime's (a bare `Module(:Session)`) has none. */
const INCLUDE =
  "isdefined(@__MODULE__, :include) || Core.eval(@__MODULE__, :(include(p::AbstractString) = Base.include(@__MODULE__, p); include(f::Function, p::AbstractString) = Base.include(f, @__MODULE__, p)))";

/** A run's setup: its code starts in its file's folder in the workspace (the lease mounts the workspace); an
 *  example's (`scratch`) in the same folder in a copy of it the session makes once, in its own temp folder (a tmpfs
 *  in a container), so what the code writes beside itself stays out of the example and goes with the session.
 *  It prints the file's absolute path there, which the run then gives as its cell, so `@__DIR__` and `@__FILE__`
 *  are the file's own, and sets it as the path a relative `include` resolves against, as `julia file.jl` does
 *  (even after the code `cd`s). The console (`file` null) is a REPL: it includes from the folder it is in. */
export function enter(source: string, scratch = false): string {
  const base = scratch
    ? 'get!(ENV, "JULIX_SCRATCH") do; d = joinpath(mktempdir(), basename(ENV["PAPERBOAT_PROJECT"])); cp(ENV["PAPERBOAT_PROJECT"], d); d; end'
    : 'ENV["PAPERBOAT_PROJECT"]';
  const dir = source === "console" ? "" : path.posix.dirname(source) === "." ? "" : path.posix.dirname(source);
  const cd = `${INCLUDE}; cd(joinpath(${base}, ${jl(dir)}))`;
  return source === "console"
    ? `${cd}; delete!(task_local_storage(), :SOURCE_PATH); nothing`
    : `${cd}; let p = joinpath(pwd(), ${jl(path.posix.basename(source))}); task_local_storage(:SOURCE_PATH, p); print(p); end`;
}

/** What an `eval` answers: its value's displays, and whether a debug run was stopped. */
type EvalResult = { data: Record<string, string> | null; stopped?: boolean };

/** What a run prints and shows, on its way to the page: `output` events with only what is new (stream text run
 *  together), at most every OUTPUT_MS; the whole run goes with each change of its state (queued, running, done). */
class RunOutput {
  private run: Run;
  private emit: (e: ServerEvent) => void;
  private store: Figures;
  private fresh: Output[] = [];
  private later?: NodeJS.Timeout;
  /** How many figures the run has shown. */
  figures = 0;

  constructor(run: Run, emit: (e: ServerEvent) => void, store: Figures) {
    this.run = run;
    this.emit = emit;
    this.store = store;
  }

  put(o: Output) {
    for (const list of [this.run.outputs, this.fresh]) {
      const last = list.at(-1);
      if (o.type === "stream" && last?.type === "stream" && last.name === o.name) last.text += o.text;
      else list.push({ ...o });
    }
    this.later ??= setTimeout(() => this.flush(), OUTPUT_MS);
  }

  flush() {
    clearTimeout(this.later);
    this.later = undefined;
    if (this.fresh.length) this.emit({ type: "output", run: this.run.id, outputs: this.fresh });
    this.fresh = [];
  }

  /** The run as it is now (after what is new). */
  send() {
    this.flush();
    this.emit({ type: "run", run: this.run });
  }

  /** What Julix couldn't keep of the run, said in its output. */
  notKept(what: string, e: unknown) {
    this.put({ type: "stream", name: "stderr", text: `${what} isn't saved: ${(e as Error).message}\n` });
  }

  /** An image or JulixPlot figure the run showed, as its next figure; false when `data` holds none. */
  figure(data: Record<string, string>, seq?: number) {
    let mime: string | undefined;
    try {
      mime = this.store.save(this.run.id, this.figures + 1, data, seq);
    } catch (e) {
      this.notKept("the figure", e);
      return true;
    }
    if (!mime) return false;
    this.put({ type: "figure", n: ++this.figures, mime });
    return true;
  }

  /** `clc()`: the console starts empty from here. */
  clc() {
    this.run.outputs = [];
    this.fresh = [];
  }
}

let seq = 0;
const runId = () =>
  `${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-")}-${(++seq).toString().padStart(3, "0")}`;

export class JuliaSession {
  private session?: Promise<Session>;
  private queue: Promise<unknown> = Promise.resolve();
  running?: Run;
  /** The debug run's stop, while it waits (for a page that opens later than the event). */
  paused?: Paused;
  /** This session's runs, newest last (the console after a page reload); a new session starts empty. */
  runs: Run[] = [];
  variables: Variable[] = [];
  /** Whether Julia is up, for a page that opens later than the event that said so. */
  state: SessionState = "stopped";
  /** Public runtime identity only. Lease IDs, process details and startup logs stay on the host. */
  runtimeInfo?: { version?: string; backend: string };
  /** Why the last session didn't start (the page offers Retry); cleared when one starts. */
  error?: string;
  /** Everything Julia's package manager printed, when it is what stopped the last start: the console shows it. */
  log?: string;

  private folder: Folder;
  private control: Control;
  /** A lease still starting: its runtime ending rejects the wait for its socket (no two-minute freeze). */
  private starting = new Map<string, (e: Error) => void>();
  private emit: (e: ServerEvent) => void;
  /** The figures the runs showed, and what each saves as (server/figures.ts). */
  readonly figures: Figures;

  /** Whether the session starts as soon as the workspace opens, and again after Restart (#43): the julix command's;
   *  a test's starts with its first run. */
  private eager: boolean;
  private readonly installedOnly: boolean;

  constructor(
    folder: Folder,
    control: Control,
    emit: (e: ServerEvent) => void,
    opts: { eager?: boolean; installedOnly?: boolean } = {},
  ) {
    this.eager = opts.eager ?? false;
    this.installedOnly = opts.installedOnly ?? false;
    this.folder = folder;
    this.control = control;
    this.emit = emit;
    const drawer = {
      up: () => !!this.session,
      draw: (seq: number, id: string, format: "svg" | "png") => this.drawKept(seq, id, format),
    };
    this.figures = new Figures(path.join(folder.data, "figures"), drawer, folder.dataRoot);
    control.onEvent = (e) => {
      this.emit({ type: "runtime", event: e });
      const news = packageNews(e, PACKAGE_KINDS); // a package of a kind Julix uses, installed or removed anywhere
      if (news) this.emit({ ...news, ...newsNote(news) });
      if (e.event === "runtime.exited" || e.event === "runtime.failed")
        this.starting.get(String(e.lease))?.(
          new Error(say("julix.msg.julia-stopped-starting", { why: e.error ? `: ${e.error}` : "" }).title),
        );
      if ((e.event === "runtime.exited" || e.event === "runtime.failed") && this.session)
        this.session.then(
          (s) => {
            if (s.lease.id === e.lease || s.lease.id === e.id) this.drop();
          },
          () => {},
        );
    };
    control.onClose = () => this.drop();
  }

  /** The step the start is on, while it is starting: a page that connects now is told it. */
  step?: string;
  /** Whether that step is JulixPlot's install, done once: the toast says so. */
  once?: true;
  /** Counts the starts and drops: a start that was dropped says no more steps. */
  private starts = 0;

  private set(state: JuliaSession["state"]) {
    this.state = state;
    if (state !== "running") this.runtimeInfo = undefined;
    this.step = this.once = undefined;
    this.emit({
      type: "session",
      state,
      ...(this.error ? { error: this.error } : {}),
      ...(this.log ? { log: this.log } : {}),
    });
  }

  private open(): Promise<Session> {
    this.session ??= (async () => {
      this.error = this.log = undefined;
      const mine = ++this.starts;
      this.set("starting");
      // subscribed before anything that can start a Mac's Podman machine (`paperboat package install`): paperboatd says
      // engine.starting once, to who listens. If it can't be reached, the start goes on, and fails where it did
      await this.control.connect().catch(() => {});
      // the folder's packages before the first session (server/packages.ts): JulixPlot added when the project
      // doesn't list it (never to an example's: it runs as it is, with the packages it lists), else what the
      // Manifest records and the deps volume lacks instantiated (an example's too: into the deps volume, the
      // project read-only)
      // JulixPlot comes from the julixplot package, for the user and every folder (paperboat#260); a project gets it
      // itself only on a paperboat or indexes without that package (or one that wouldn't bring JulixPlot: nothing is
      // attempted then, julix#151's QA), or with a JulixPlot checkout to develop (JULIXPLOT=<path>)
      const root = this.folder.root,
        step = (detail: string, once?: true) => {
          if (mine === this.starts) {
            this.step = detail;
            this.once = once;
          }
          this.emit({ type: "session", state: "starting", detail, ...(once ? { once } : {}) });
        };
      const needs = !this.installedOnly && !this.folder.readOnly && !hasJulixPlot(root);
      let packaged = needs && !process.env.JULIXPLOT && (await userHasJulixPlot());
      if (needs && !process.env.JULIXPLOT && !packaged) {
        step("Installing JulixPlot", true);
        packaged = await installJulixPlotPackage();
      }
      // whether the depots were taken as holding the Manifest's packages (nothing installed): a warm-up whose
      // JulixPlot doesn't load then instantiates and starts again, once
      let trusted = false;
      if (needs && !packaged) {
        step("Adding JulixPlot");
        await addJulixPlot(this.control, this.folder, step);
      } else if (!this.installedOnly) {
        const { own, shared } = await depsVolumes(this.control, root);
        const lacking = missing(root, own, shared);
        if (lacking.length) {
          step(`Installing ${lacking.length === 1 ? lacking[0] : `${lacking.length} packages`} from the Manifest`);
          // a Manifest that doesn't parse (a merge's conflict markers) can't be installed from: Julia starts anyway, and
          // the run's `include` says where the file is wrong, in one line, as before 0.4.2 (QA 0.4.2, F9)
          await instantiate(this.control, this.folder, step).catch((e) => {
            if (!/Could not parse manifest/.test(String((e as Error)?.message))) throw e;
          });
        } else trusted = fs.existsSync(path.join(root, "Manifest.toml"));
      }
      // ponytail: one retry; a Julia that ends while starting (seen once, exit 0, no output) usually starts the second time
      const start = async (): Promise<{ lease: Lease; rt: Runtime }> => {
        // an example's project is read-only (paperboat#85): paperboatd keeps the runtime from writing into it on every
        // backend (:ro in a container, Landlock natively), so a write by absolute path fails too; an older paperboatd
        // ignores it, and the scratch copy (enter) still keeps relative writes out of the example
        const lease = await this.control.call<Lease>("acquire", sessionLease(this.folder));
        if (lease.state === "failed")
          throw new Error(say("julix.msg.julia-failed", { error: lease.error ?? "Julia failed to start" }).title);
        const ended = new Promise<never>((_, reject) => this.starting.set(lease.id, reject));
        try {
          return {
            lease,
            rt: await Promise.race([Runtime.connect(path.join(lease.ipc, "runtime.sock"), 120_000), ended]),
          };
        } catch (e) {
          this.control.call("release", { lease: lease.id }).catch(() => {});
          throw e;
        } finally {
          this.starting.delete(lease.id);
        }
      };
      let { lease, rt } = await start().catch(() => start());
      rt.onClose = () => this.drop();
      // warmed before it is ready: runs sent meanwhile wait for it (a warm-up that fails is only slower); loading
      // JulixPlot (when the project has it) is what precompiles, the first time: the run notch says so
      step("Precompiling");
      const warm = () =>
        rt.request("eval", { code: WARMUP, cell: "julix: warm-up" }).then(
          () => true,
          (e) => !String((e as Error)?.message).includes("JULIX-LOAD-FAILED"), // only a load that failed counts
        );
      if (!(await warm()) && trusted) {
        rt.onClose = () => {};
        rt.close();
        await this.control.call("release", { lease: lease.id }).catch(() => {});
        step("Reinstalling the Manifest's packages");
        // a reinstall that fails starts Julia anyway, as one never tried would: the run then says what doesn't load
        await instantiate(this.control, this.folder, step).catch(() => {});
        ({ lease, rt } = await start().catch(() => start()));
        rt.onClose = () => this.drop();
        step("Precompiling");
        await warm();
      }
      this.figures.forget();
      await rt.request("eval", { code: KEEP, cell: "julix: figures kept" }).catch(() => {}); // after the warm-up's figures
      await rt.request("variables").catch(() => {});
      this.error = undefined;
      this.runtimeInfo = { version: rt.hello?.runtime.version, backend: lease.backend };
      this.set("running");
      return { lease, rt };
    })();
    // a session that didn't start says why, once: Retry (POST /api/session/start) or the next run tries again
    this.session.catch((e) => {
      this.session = undefined;
      this.error = String((e as Error)?.message ?? e);
      this.log = e instanceof PackageError ? e.log : undefined;
      this.set("stopped");
    });
    return this.session;
  }

  /** Starts the session in the background, warmed up, so it is ready by the time the user runs something
   *  (#43): when the workspace opens, on Retry, and after Restart. Nothing when one runs or is starting. */
  start() {
    this.open().catch(() => {});
    return {};
  }

  private generation = 0;
  private drop() {
    this.generation++;
    const p = this.session;
    this.session = undefined;
    this.starts++;
    this.figures.forget();
    this.variables = [];
    this.runs = [];
    this.paused = undefined;
    this.error = this.log = undefined;
    p?.then(
      (s) => {
        s.rt.close();
        this.control.call("release", { lease: s.lease.id }).catch(() => {});
      },
      () => {},
    );
    this.set("stopped");
    this.emit({ type: "variables", variables: [] });
  }

  /** Runs `code` from `source` (a workspace path, or "console") at `line`; runs go one after another. */
  run(
    kind: Kind,
    source: string,
    code: string,
    line = 1,
    debug?: { breakpoints: Breakpoint[] },
    permit?: () => boolean,
  ): Run {
    const run: Run = {
      // Shared mounts and the desktop can plot in the same folder and second.
      id: permit ? `${runId()}-${crypto.randomUUID()}` : runId(),
      kind,
      source,
      line,
      code,
      state: "queued",
      outputs: [],
      ...(debug ? { debug: true } : {}),
    };
    if (permit) this.sharedRuns.add(run);
    this.runs = [...this.runs.slice(-299), run];
    const out = new RunOutput(run, this.emit, this.figures);
    out.send();
    const generation = this.generation;
    const guard = () => {
      if (permit && (generation !== this.generation || !permit()))
        throw new Error("Run cancelled or permission withdrawn");
    };
    this.queue = this.queue.then(() => this.execute(run, out, guard, debug));
    return run;
  }

  /** A run, its turn come: in the session (started first if need be), in its file's folder, its parts one after
   *  another; then its variables, and the run as it ended. */
  private async execute(run: Run, out: RunOutput, guard: () => void, debug?: { breakpoints: Breakpoint[] }) {
    let state: "done" | "failed";
    let t0 = Date.now();
    try {
      guard();
      const s = await this.open(); // while Julia starts the run stays queued: the page says it waits for Julia
      guard();
      run.state = "running";
      run.started = new Date().toISOString();
      this.running = run;
      out.send();
      t0 = Date.now();
      await this.enterFolder(s, run.source);
      run.runtime = {
        name: s.rt.hello?.runtime.name ?? "",
        version: s.rt.hello?.runtime.version ?? "",
        backend: s.lease.backend,
      };
      const result = await this.evalParts(s, run, out, guard, debug);
      if (result?.data?.[FIGURE]) {
        // a run's last value: kept from `ans` (the keep prints its count, `ans` stays)
        let seq = "";
        await s.rt
          .request("eval", { code: "print(Main.JulixKeep.keep(ans)); nothing", cell: "julix: figure kept" }, (n) => {
            if (n.type === "stream") seq += n.text;
          })
          .catch(() => {});
        if (Number(seq) > 0) this.figures.shown = Number(seq);
        out.figure(result.data, Number(seq) > 0 ? Number(seq) : -1);
      } else if (result?.data && !out.figure(result.data)) run.outputs.push({ type: "result", data: result.data });
      if (result?.stopped) run.outputs.push({ type: "stream", name: "stdout", text: "debugging stopped\n" });
      state = "done";
    } catch (e) {
      run.outputs.push({
        type: "error",
        error: e instanceof RuntimeError ? e.error : { type: "julix", message: String((e as Error).message ?? e) },
      });
      state = "failed";
    }
    run.ms = Date.now() - t0;
    if (debug) {
      this.paused = undefined;
      this.emit({ type: "debug", paused: null, run: run.id, ended: true });
    }
    await this.refreshVariables(); // before "done", so a finished run never shows the variables before it
    run.state = state;
    try {
      if (out.figures) this.figures.record(run);
    } catch (e) {
      out.notKept("the run's figures' record", e); // never a rejection: the runs after this one wait on it
    }
    if (this.running === run) this.running = undefined;
    out.send();
  }

  /** The session in `source`'s folder (`enter`), unless it is there already; its cell is the file's path there. */
  private async enterFolder(s: Session, source: string) {
    if (s.source === source) return;
    let cell = "";
    await s.rt.request(
      "eval",
      { code: enter(source, this.folder.readOnly), cell: "julix: the script's folder" },
      (n) => {
        if (n.type === "stream") cell += n.text;
      },
    );
    s.source = source;
    s.cell = cell || source;
  }

  // This token exists only while Julia evaluates one user part. Refreshing
  // variables, storing a figure and starting the next part are separate work.
  private evaluation?: { run: Run; session: Session; signal?: Promise<unknown> };
  private readonly sharedRuns = new WeakSet<Run>();
  evaluating(run: Run) {
    return this.evaluation?.run === run;
  }
  interruptEvaluation(run: Run) {
    const active = this.evaluation;
    if (!active || active.run !== run) return false;
    const { lease, rt } = active.session;
    active.signal ??= this.control.call("interrupt", { lease: lease.id }).catch(() => {
      if (this.evaluation === active) return rt.request("interrupt").catch(() => {});
    });
    return true;
  }

  /** A run's code: a debug run as one, any other in parts at its clear() and clc() (splitAt), each at its own lines.
   *  After `clear()` the session starts afresh; after `clc()` the console is cleared. The last part's value. */
  private async evalParts(
    s: Session,
    run: Run,
    out: RunOutput,
    guard: () => void,
    debug?: { breakpoints: Breakpoint[] },
  ) {
    const parts = debug ? [{ code: run.code, line: 1 } as ReturnType<typeof splitAt>[number]] : splitAt(run.code);
    let result: EvalResult | undefined;
    for (const part of parts) {
      guard();
      if (part.code.trim()) {
        this.evaluation = { run, session: s };
        if (this.sharedRuns.has(run)) out.send();
        try {
          result = await this.evalPart(s, run, out, atLine(part.code, run.line + part.line - 1), debug);
        } finally {
          const active = this.evaluation;
          this.evaluation = undefined;
          // Never send a late fallback interrupt into the next evaluation.
          if (active.signal) await active.signal;
          if (this.sharedRuns.has(run)) out.send();
        }
      }
      if (part.then) result = undefined; // its value is the last statement's: clear() and clc() have none
      if (part.then === "clear") {
        guard();
        await s.rt.request("reset"); // a fresh namespace: no variables
        s.source = undefined;
        await this.enterFolder(s, run.source);
        await this.refreshVariables();
      } else if (part.then === "clc") {
        out.clc();
        this.runs = [run];
        this.emit({ type: "clc", run: run.id });
      }
    }
    return result;
  }

  /** One part of a run: what it prints and shows goes to `out`; a debug run's stops go to the page as `debug`. */
  private evalPart(s: Session, run: Run, out: RunOutput, code: string, debug?: { breakpoints: Breakpoint[] }) {
    return s.rt.request<EvalResult>(
      "eval",
      { code, cell: s.cell, ...(debug ? { debug: true, breakpoints: debug.breakpoints } : {}) },
      (note) => {
        if (note.type === "debug") {
          this.paused =
            note.event === "stopped"
              ? {
                  run: run.id,
                  source: run.source,
                  reason: String(note.reason),
                  line: Number(note.line),
                  frames: note.frames as Paused["frames"],
                  locals: note.locals as Variable[],
                }
              : undefined;
          this.emit({ type: "debug", paused: this.paused ?? null, run: run.id });
          return;
        }
        if (note.type === "stream") out.put({ type: "stream", name: note.name, text: note.text });
        else if (note.type === "display" && !out.figure(note.data)) out.put({ type: "result", data: note.data });
      },
    );
  }

  /** Steers the debug run at once (never queued behind it): continue, over, into, out, pause, stop,
   *  breakpoints (a file's, while it runs), locals (of a frame), eval (in a frame). */
  async debug(command: string, args: Record<string, unknown> = {}) {
    if (!this.session) return { running: false };
    const s = await this.session;
    // a file's breakpoints go by its cell (its absolute path), as the debug run set them
    if (command === "breakpoints" && args.file === s.source) args = { ...args, file: s.cell };
    return s.rt.request("debug", { command, ...args });
  }

  /** The session's variables, asked after every run (and sent to the page). */
  async refreshVariables() {
    const s = await this.session?.catch(() => undefined);
    if (!s) return;
    try {
      this.variables = await s.rt.request<Variable[]>("variables");
    } catch {
      return;
    }
    const series = this.variables.filter((v) => /^(JulixBase\.)?Series\b/.test(v.type));
    if (series.length) {
      const code = julia("series-info", { VARIABLES: series.map((v) => ref(v.name)).join(",") });
      let text = "";
      try {
        await s.rt.request("eval", { code, cell: "julix: series" }, (n) => {
          if (n.type === "stream" && n.name === "stdout") text += n.text;
        });
        for (const line of text.trim().split("\n")) {
          const [i, json] = line.split("\t");
          if (series[Number(i) - 1]) series[Number(i) - 1].series = JSON.parse(json);
        }
      } catch {
        /* Older packages still have their summary. */
      }
    }
    this.variables.sort((a, b) => a.name.localeCompare(b.name));
    this.emit({ type: "variables", variables: this.variables });
  }

  /** The editor's and the console's questions to the session (`lint`, `complete`), passed as they are: the
   *  kit's languages speak paperboat-runtime/0 themselves. Null while no session runs: Julia is not started
   *  just to lint, so the editor colours the code and waits for the first run. */
  async ask(op: "lint" | "complete", args: Record<string, unknown>): Promise<unknown> {
    const s = await this.session?.catch(() => undefined);
    return s ? s.rt.request(op, args) : null;
  }

  /** Julix's own question to the session: what `code` prints. Queued with runs; the code ends with `;` and
   *  prints rather than returns, so the user's `ans` stays theirs, and nothing reaches the console.
   *  `start`: start Julia for it (Help does; the Workspace plot only reads a session that is up). */
  private quiet(code: string, label: string, start = false): Promise<string> {
    return this.queued(() => this.quietNow(code, label, start));
  }

  private queued<T>(job: () => Promise<T>) {
    const out = this.queue.then(job);
    this.queue = out.catch(() => {});
    return out;
  }

  private async quietNow(code: string, label: string, start = false, guard?: () => void) {
    const s = start ? await this.open() : await this.session?.catch(() => undefined);
    if (!s) return "";
    guard?.();
    let text = "";
    await s.rt.request("eval", { code, cell: `julix: ${label}` }, (n) => {
      if (n.type === "stream") text += n.text;
    });
    return text;
  }

  // Read, check, edit and refresh in one turn of the same queue as Run.
  // Never start Julia to inspect a cell or carry a pending edit across a restart.
  withVariable<T>(
    name: string,
    permit: () => boolean,
    job: (editor: {
      read: () => Promise<Values | null>;
      set: (value: Num | Num[] | Num[][]) => Promise<void>;
      series: (patch: SeriesEdit) => Promise<void>;
    }) => Promise<T>,
  ) {
    const generation = this.generation;
    const guard = () => {
      if (!permit() || generation !== this.generation || !this.known(name)) throw new Error("Variable unavailable");
    };
    const now = (code: string, label: string) => this.quietNow(code, label, false, guard);
    return this.queued(async () => {
      guard();
      return job({
        read: () => this.values(name, false, now),
        set: (value) => this.setValues(name, value, now),
        series: (patch) => this.editSeries(name, patch, now),
      });
    });
  }

  private known(name: string) {
    return this.variables.some((v) => v.name === name);
  } // only a name the session listed

  /** A variable's numbers (the Workspace panel, a Board's card, the variable editor): a real scalar, vector (up to
   *  100 000) or matrix (up to 400 × 400), or one of JulixBase's time series (16 channels, all for pin and export); null
   *  for anything else. */
  async values(name: string, full = false, evaluate = this.quiet.bind(this)): Promise<Values | null> {
    if (!this.known(name)) return null;
    const text = await evaluate(
      julia("values", { VARIABLE: ref(name), LIMIT: full ? "typemax(Int)" : SERIES_CHANNELS }),
      "workspace",
      false,
    ).catch(() => "");
    return parseValues(text);
  }

  async editSeries(name: string, patch: SeriesEdit, evaluate = this.quiet.bind(this)) {
    if (!this.known(name)) throw new Error(`${name} isn't a variable of the session`);
    const result = await evaluate(seriesCode(name, patch), "edit series");
    if (result !== "ok") throw new Error("The series couldn't be updated");
    await this.refreshVariables();
  }

  /** The session's variables another app can take (Julix's shared variables, read by Simplicial): a real number, a
   *  Bool, a line of text, a real vector or matrix as its rows ("1 2; 3 4", a vector a column) up to LIVE_LIMIT
   *  values, a larger one with no value and a note. One quiet eval; nothing while no session runs. */
  async shared(): Promise<SharedVariable[]> {
    const names = this.variables
      .map((v) => v.name)
      .filter((n) => STATION_NAME.test(n) && !["t", "pi", "e"].includes(n));
    if (!names.length) return [];
    const text = await this.quiet(
      julia("shared", { NAMES: names.map((n) => `:${n}`).join(", "), LIVE_LIMIT }),
      "shared variables",
      false,
    ).catch(() => "");
    return parseShared(text);
  }

  /** The variable editor's change: the same name, the new numbers, its element type kept (Int8 stays Int8, Float32
   *  Float32; anything else Float64). */
  async setValues(name: string, value: Num | Num[] | Num[][], evaluate = this.quiet.bind(this)): Promise<void> {
    if (!this.known(name)) throw new Error(`${name} isn't a variable of the session`);
    const code = valueCode(name, this.variables.find((v) => v.name === name)?.type ?? "", value);
    await evaluate(code, "variable editor", false);
    await this.refreshVariables();
  }

  /** Help (F1): names that match in the session and the modules it loaded, and a name's docstring as HTML. */
  async helpItems(query: string): Promise<{ id: string; title: string; kind: string; summary: string }[]> {
    const text = await this.quiet(julia("help-items", { QUERY: jl(query) }), "help", true);
    return text
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [m, t, kind] = l.split("\t");
        return { id: `${m}.${t}`, title: t, kind, summary: m };
      });
  }

  async helpPage(id: string): Promise<string> {
    const dot = id.lastIndexOf("."),
      mod = id.slice(0, dot),
      name = id.slice(dot + 1);
    return this.quiet(julia("help-page", { MODULE: jl(mod), NAME: jl(name) }), "help", true);
  }

  /** A figure the session keeps, drawn by JulixPlot as `format` (base64 on stdout), queued after what runs. */
  private drawKept(seq: number, id: string, format: "svg" | "png"): Promise<string> {
    const draw = this.queue.then(async () => {
      const s = await this.session;
      if (!s) throw new Error("the session is gone");
      let out = "";
      await s.rt.request(
        "eval",
        { code: `Main.JulixKeep.render(${seq}, ${jl(id)}, :${format})`, cell: "julix: save a figure" },
        (note) => {
          if (note.type === "stream" && note.name === "stdout") out += note.text;
        },
      );
      return out;
    });
    this.queue = draw.catch(() => {});
    return draw;
  }

  /** Stops the running code: SIGINT through the daemon; a runtime that doesn't answer soon restarts. */
  async interrupt() {
    const run = this.running;
    if (!this.session || !run) return { interrupted: false };
    const s = await this.session;
    await this.control.call("interrupt", { lease: s.lease.id }).catch(() => s.rt.request("interrupt").catch(() => {}));
    setTimeout(() => {
      if (this.running === run) this.restart();
    }, INTERRUPT_GRACE_MS);
    return { interrupted: true };
  }

  /** A fresh session: the variables are lost; an eager one starts again at once, else the next run starts it.
   *  `again: false` only ends this one (the workspace moved on). */
  restart(again = true) {
    this.drop();
    if (again && this.eager) this.start();
    return {};
  }

  close() {
    this.drop();
    this.control.close();
  }

  /** The runtimes key's peek: this workspace's session with its stats. */
  async peek() {
    const leases = await this.control.call<Lease[]>("ps");
    const mine = leases.filter((l) => l.owner === OWNER(this.folder));
    const sessions = await Promise.all(
      mine.map(async (l) => ({
        ...l,
        stats: await this.control.call("stats", { lease: l.id }).then(
          (r: { stats: unknown }) => r.stats,
          () => null,
        ),
        running: this.running
          ? {
              source: this.running.source,
              kind: this.running.kind,
              line: this.running.line,
              since: this.running.started,
            }
          : null,
      })),
    );
    return { sessions, ...(await juliaState(this.control)) };
  }
}

/** What `shared`'s eval printed: a line per variable, `name<TAB>kind<TAB>value`. */
export function parseShared(text: string): SharedVariable[] {
  const out: SharedVariable[] = [];
  for (const line of text.split("\n")) {
    const [name, kind, value = "", count] = line.split("\t");
    if (!name || !kind) continue;
    if (kind === "b") out.push({ name, type: "boolean", value: value === "true" });
    else if (kind === "n") out.push({ name, type: "number", value: Number(value) });
    else if (kind === "t") out.push({ name, type: "text", value });
    else if (kind === "m") out.push({ name, type: "matrix", value });
    else if (kind === "big")
      out.push({
        name,
        type: "matrix",
        note: `${value}: too large to share live (${count} values, limit ${LIVE_LIMIT}); share a slice such as ${name}[1:10, 1:10]`,
      });
  }
  return out;
}
