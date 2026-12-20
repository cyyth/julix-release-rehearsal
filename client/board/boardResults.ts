// A Board as a results file (julix#224 stage 8; hub "Platform and packages/Results format", paperboat
// docs/pbr/results.md): every card fixed as it shows when saved. A figure's or plot's lines are signals, each card's
// one `[[results.view]]` (in the order the Board shows them); a variable's number goes to parameters.csv, a vector or
// a matrix to a table; what signals can't hold (3D, a heatmap, bars, a picture) is the figure's scene in an
// `extensions/julix/<card>.json` part, which other apps keep and skip. The Board's own layout is
// `[extensions.julix] board`. Written by the kit's results writer; pure, so test/boardResults.test.ts runs it in Node.
import { arrange } from "@paperboatlab/ui/board";
import type { Plot2DLayer } from "@paperboatlab/ui/plot";
import {
  csvLine,
  formatDouble,
  type PbrWritten,
  pathProblem,
  readPbr,
  rewritePbr,
  type TomlTable,
} from "@paperboatlab/ui/pbr";
import {
  EVENTS_COLUMNS,
  signalColumns,
  RESULTS_LAYOUT,
  ResultsWriter,
  type ResultsValue,
} from "@paperboatlab/ui/results";
import {
  type Board,
  type BoardCard,
  type Pinned,
  type PinnedFigure,
  type PinnedVariable,
  readBoard,
} from "../../shared/boards.ts";
import { seriesWidth } from "../../shared/series.ts";
import { FIGURE, type SeriesEvent } from "../../shared/types.ts";
import { plotsOf } from "../figure/layout.ts";
import { type SceneAxis2D, unpackScene } from "../figure/scene.ts";
import { toNumber, toNumbers } from "../../shared/numbers.ts";
import { CONSOLE, cardName, kitCards, layoutOf } from "./model.ts";

/** What a card shows when the Board is saved: its run's figure or variable (live, or the copy a pinned card keeps, in
 *  the shape a pin keeps it), or why it shows nothing. */
export type Shown = Pinned | { why: string };

export type BoardResultsInput = {
  board: Board;
  /** Each card's id to what it shows. */
  shown: Record<string, Shown>;
  /** The scripts the figure cards came from, copied in as the file's sources (the first decides stale). */
  sources?: { path: string; text: string }[];
  created: Date;
  version?: string;
  paperboat?: string | null;
};

/** The order the Board shows its cards in: by row, then column, as the kit lays them out. */
export function shownOrder(b: Board): BoardCard[] {
  const placed = arrange(kitCards(b), layoutOf(b), b.columns).instruments;
  const at = new Map(placed.map((p) => [p.block, p]));
  const key = (c: BoardCard) => at.get(c.id) ?? { row: Number.MAX_SAFE_INTEGER, col: 0 };
  return [...b.cards].sort((x, y) => key(x).row - key(y).row || key(x).col - key(y).col);
}

/** A signal's id: the card's id and the line's name, with only letters, digits, `_`, `-` and `.` (so it reads as a
 *  CSV header and never as a vector's element). */
const slug = (s: string) =>
  s
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}\p{M}_.-]+/gu, "_")
    .replace(/^_+|_+$/g, "");

/** A figure's number as it was before the figure kept it in 32 bits: the shortest decimal that is the same float32
 *  (θ = 0.1 is kept as 0.1, not 0.10000000149011612). */
function f32(x: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  for (let p = 1; p < 10; p++) {
    const y = Number(x.toPrecision(p));
    if (Math.fround(y) === x) return y;
  }
  return x;
}
const numbers = (a: ArrayLike<number>): number[] =>
  a instanceof Float32Array ? Array.from(a, f32) : Array.from(a, (x) => Number(x));
/** A card's number as a float for the file: NaN and ±Inf came as text (as null, from a pin before they did: NaN). */
const num = toNumber;

const sameNumbers = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
/** x is a time base when it never goes back (and holds no NaN). */
const forward = (x: readonly number[]) => x.every((v, i) => !Number.isNaN(v) && (i === 0 || x[i - 1] <= v));

type Signal = TomlTable & { id: string; table: string };
type Table = { id: string; entry: TomlTable; columns: string[]; rows: ResultsValue[][] };
type View = TomlTable;

/** A line a figure draws through points; any other plot kind is kept as the figure's scene. */
const LINE_KINDS = new Set(["lines", "stairs", "scatter", "scatterlines", "stem", "linesegments", "area"]);
const interpolationOf = (k: string) => (k === "stairs" ? "hold" : k === "lines" || k === "area" ? "linear" : "none");

/** Builds the results' tables, signals, views and parameters card by card. */
class Made {
  readonly tables: Table[] = [];
  readonly signals: Signal[] = [];
  readonly views: View[] = [];
  readonly parameters: {
    kind: string;
    name: string;
    value: ResultsValue;
    type: "f64" | "text";
    path: string;
    description: string;
  }[] = [];
  readonly events: (SeriesEvent & { signal: string })[] = [];
  readonly scenes = new Map<string, string>();
  readonly log: { text: string; source: string }[] = [];
  readonly #ids = new Set<string>();

  id(want: string): string {
    let id = want || "s";
    for (let n = 2; this.#ids.has(id); n++) id = `${want}-${n}`;
    this.#ids.add(id);
    return id;
  }

  /** A table over `t`, its kind `variable` (a figure's x) or `fixed` (an index, step 1). */
  table(card: string, t: readonly number[], fixed: boolean, unit?: string): Table {
    const id = this.id(card);
    const entry: TomlTable = { id, kind: fixed ? "fixed" : "variable" };
    if (unit) entry.unit = unit;
    if (fixed) entry.dt = 1;
    const table: Table = { id, entry, columns: ["t"], rows: t.map((v) => [v]) };
    this.tables.push(table);
    return table;
  }

  /** A signal of `table`: its column `values`, or a row of `shape[0]` columns per row for a matrix. */
  signal(table: Table, card: string, entry: TomlTable, values: readonly ResultsValue[][], name: string): Signal {
    const id = this.id(`${card}.${slug(name) || "value"}`);
    const s: Signal = { id, table: table.id, ...entry };
    this.signals.push(s);
    const width = values[0]?.length ?? 1;
    if (width > 1 || (entry.shape as unknown[] | undefined)?.length)
      for (let i = 1; i <= width; i++) table.columns.push(`${id}[${i}]`);
    else table.columns.push(id);
    table.rows.forEach((r, i) => {
      r.push(...(values[i] ?? Array(width).fill(null)));
    });
    return s;
  }
}

/** The lines of a JulixPlot figure's plots (all of them, or plot `plot`), and whether it draws anything else. */
function figureLines(pin: PinnedFigure, plot: number | undefined) {
  const raw = (pin.scene ?? {}) as { scene?: Record<string, unknown>; buffers?: string };
  const bin = raw.buffers ? atob(raw.buffers) : "";
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const scene = unpackScene(raw.scene ?? {}, bytes);
  const all = plotsOf(scene.layout);
  const plots = plot ? all.slice(plot - 1, plot) : all;
  let other = false;
  const out: {
    axis: SceneAxis2D;
    layer: Plot2DLayer & { x: ArrayLike<number>; y: ArrayLike<number> };
    /** Its plot, from 0 (of `plots`). */
    plot: number;
  }[] = [];
  plots.forEach((p, k) => {
    for (const it of [...p.items, ...(p.bar ? [p.bar] : [])]) {
      const b = it.block;
      if (b.kind === "axis")
        for (const layer of b.plots) {
          if (LINE_KINDS.has(layer.kind) && "x" in layer && "y" in layer)
            out.push({ axis: b, layer: layer as (typeof out)[number]["layer"], plot: k });
          else other = true;
        }
      else if (b.kind === "axis3" || b.kind === "colorbar") other = true;
    }
  });
  return { lines: out, other, plots: plots.length, titles: plots.map((p) => p.title) };
}

/** Why a card shows nothing, found while it is written. */
class Gone extends Error {}

/** A figure or plot card's lines as signals, one view per plot (named after it, as its signals are when their lines
 *  have no label of their own); its scene kept when they don't hold all it draws. */
function figureCard(m: Made, c: BoardCard, pin: PinnedFigure): TomlTable {
  const name = cardName(c);
  const out: TomlTable = { run: pin.run, figure_n: BigInt(pin.n), shown: pin.time };
  if (pin.mime !== FIGURE) {
    m.scenes.set(c.id, JSON.stringify({ ...pin, ...(c.plot ? { plot: c.plot } : {}) }));
    return out;
  }
  const f = figureLines(pin, c.kind === "plot" ? c.plot : undefined);
  if (c.kind === "plot" && !f.plots) throw new Gone(`figure ${pin.n} of ${pin.source} has no plot ${c.plot} now`);
  const many = f.plots > 1;
  const signals: string[] = [];
  // lines over the same x share a table
  const bases: { x: number[]; table: ReturnType<Made["table"]> }[] = [];
  for (let k = 0; k < f.plots; k++) {
    const plotTitle = f.titles[k] ?? "";
    // the view: a plot card's its plot's; a figure's its own, or each of its plots' after its name
    const title = c.kind === "plot" ? plotTitle || name : many ? `${name} · ${plotTitle || `plot ${k + 1}`}` : name;
    // a line with no label of its own is called after its plot ("θ(t)"; "θ(t) 2" when the plot has several)
    const called = plotTitle || (many ? `plot ${k + 1}` : "");
    const lines = f.lines.filter((l) => l.plot === k);
    const time: string[] = [];
    const xy: string[] = [];
    let range: [number, number] | undefined;
    lines.forEach(({ axis, layer }, i) => {
      const x = numbers(layer.x);
      const y = numbers(layer.y);
      const label =
        layer.label || (called ? (lines.length > 1 ? `${called} ${i + 1}` : called) : `line ${signals.length + 1}`);
      const entry: TomlTable = {
        name: label,
        description: `${title} of ${pin.source}${axis.ylabel ? ` (${axis.ylabel})` : ""}`,
        interpolation: interpolationOf(layer.kind),
      };
      if (forward(x) && x.length === y.length) {
        let base = bases.find((b) => sameNumbers(b.x, x));
        if (!base) {
          base = { x, table: m.table(c.id, x, false, "1") };
          bases.push(base);
        }
        const id = m.signal(
          base.table,
          c.id,
          entry,
          y.map((v) => [v]),
          label,
        ).id;
        time.push(id);
        signals.push(id);
        const [x0, x1] = axis.limits;
        if (!range && Number.isFinite(x0) && Number.isFinite(x1) && x0 < x1) range = [x0, x1];
        return;
      }
      // a curve that goes back (a phase portrait): x and y against the point's index, drawn x–y
      const n = Math.min(x.length, y.length);
      const t = m.table(
        c.id,
        Array.from({ length: n }, (_, k) => k + 1),
        true,
        "1",
      );
      const sx = m.signal(
        t,
        c.id,
        {
          ...entry,
          name: `${label}: x`,
          description: `${title} of ${pin.source}${axis.xlabel ? ` (${axis.xlabel})` : ""}`,
        },
        x.slice(0, n).map((v) => [v]),
        `${label}.x`,
      );
      const sy = m.signal(
        t,
        c.id,
        entry,
        y.slice(0, n).map((v) => [v]),
        `${label}.y`,
      );
      signals.push(sx.id, sy.id);
      if (!xy.length) xy.push(sx.id, sy.id);
      else xy.push(sy.id);
    });
    if (time.length) m.views.push({ name: title, mode: "time", signals: time, ...(range ? { x: range } : {}) });
    else if (xy.length) m.views.push({ name: title, mode: "xy", signals: xy.slice(0, 2) });
  }
  if (signals.length) out.signals = signals;
  if (f.other || !f.lines.length) m.scenes.set(c.id, JSON.stringify({ ...pin, ...(c.plot ? { plot: c.plot } : {}) }));
  return out;
}

/** A variable card: its number as a parameter, its vector or matrix as a plain table (by index, with no view: a
 *  vector holds no times, and a results viewer would graph a time view of it over the index), a time series as its
 *  signals over its own times and a time view, else its words. */
function variableCard(m: Made, c: BoardCard, v: PinnedVariable): TomlTable {
  const out: TomlTable = { shown: v.time };
  const description = `${v.type}${c.pinned ? `, pinned to the run of ${v.time}` : ""}`;
  const vals = v.values;
  if (!vals || vals.kind === "scalar") {
    const p = vals ? { value: num(vals.value), type: "f64" as const } : { value: v.summary, type: "text" as const };
    m.parameters.push({ kind: "variable", name: v.name, ...p, path: `${c.id}.${slug(v.name)}`, description });
    out.parameter = v.name;
    return out;
  }
  if (vals.kind === "series" && vals.meta) {
    const a = vals.meta;
    if (vals.channels.length !== seriesWidth(a.shape)) throw new Error("Missing series channels");
    const table = m.table(c.id, toNumbers(vals.t), false);
    if (a.dt !== null) {
      table.entry.kind = "fixed";
      table.entry.dt = a.dt;
    }
    // load_results uses the id as the Series name. Disambiguate repeated cards and reserved names.
    const wanted = a.name && !a.name.includes("[") && !a.name.includes("]") ? a.name : slug(a.name) || slug(v.name);
    const id = m.id(wanted === "t" ? "t_value" : wanted);
    const signal: Signal = {
      id,
      table: table.id,
      name: a.name,
      interpolation: a.interpolation,
      type: a.dtype,
      path: v.name,
    };
    if (a.shape.length) signal.shape = a.shape.map(BigInt);
    if (a.unit !== null) signal.unit = a.unit;
    if (a.description !== null) signal.description = a.description;
    if (a.labels && a.shape.length) signal.labels = a.labels;
    if (a.start) signal.start_date = new Date(a.start);
    m.signals.push(signal);
    table.columns.push(...signalColumns(id, a.shape));
    for (const ch of vals.channels)
      table.rows.forEach((row, i) => {
        const x = ch.values[i];
        row.push(x === "missing" ? null : a.dtype === "bool" ? !!num(x) : a.dtype === "i64" ? BigInt(x) : num(x));
      });
    for (const e of a.events) m.events.push({ ...e, signal: id });
    m.views.push({ name: v.name, mode: "time", signals: [id] });
    return { ...out, signals: [id] };
  }
  if (vals.kind === "series" && vals.t.length && forward(toNumbers(vals.t))) {
    const t = m.table(c.id, toNumbers(vals.t), false);
    const ids = vals.channels.map(
      (ch) =>
        m.signal(
          t,
          c.id,
          { name: ch.label, path: `${v.name}.${ch.label}`, description, ...(ch.unit ? { unit: ch.unit } : {}) },
          ch.values.map((x) => [num(x)]),
          ch.label,
        ).id,
    );
    m.views.push({ name: v.name, mode: "time", signals: ids });
    out.signals = ids;
    return out;
  }
  if (vals.kind === "series") {
    m.parameters.push({
      kind: "variable",
      name: v.name,
      value: v.summary,
      type: "text",
      path: `${c.id}.${slug(v.name)}`,
      description,
    });
    out.parameter = v.name;
    return out;
  }
  const rows = vals.kind === "vector" ? vals.values.map((x) => [num(x)]) : vals.rows.map((r) => r.map(num));
  const width = vals.kind === "matrix" ? (vals.rows[0]?.length ?? 0) : 1;
  if (!rows.length || !width) {
    m.parameters.push({
      kind: "variable",
      name: v.name,
      value: v.summary,
      type: "text",
      path: `${c.id}.${slug(v.name)}`,
      description,
    });
    out.parameter = v.name;
    return out;
  }
  const t = m.table(
    c.id,
    rows.map((_, i) => i + 1),
    true,
    "1",
  );
  const s = m.signal(
    t,
    c.id,
    { name: v.name, path: v.name, description, ...(vals.kind === "matrix" ? { shape: [BigInt(width)] } : {}) },
    rows,
    v.name,
  );
  out.signals = [s.id];
  return out;
}

/** The Board's card as its file has it, with what it showed: its signals, its parameter, its scene's part. */
function cardTable(c: BoardCard, made: TomlTable): TomlTable {
  const t: TomlTable = { id: c.id, kind: c.kind };
  if (c.script !== undefined) t.script = c.script;
  if (c.figure !== undefined) t.figure = BigInt(c.figure);
  if (c.plot !== undefined) t.plot = BigInt(c.plot);
  if (c.name !== undefined) t.name = c.name;
  if (c.show) t.show = c.show;
  t.size = c.size;
  if (c.at) t.at = c.at.map(BigInt);
  if (c.span) t.span = c.span.map(BigInt);
  if (c.pinned) t.pinned = c.pinned;
  return { ...t, ...made };
}

/** The Board written as a results file: its folder form in memory, and its zip. */
export async function boardResults(input: BoardResultsInput): Promise<PbrWritten> {
  const { board } = input;
  const m = new Made();
  const cards: TomlTable[] = [];
  for (const c of shownOrder(board)) {
    const s = input.shown[c.id];
    let made: TomlTable = {};
    let why: string | undefined;
    if (!s || "why" in s) why = s?.why ?? "nothing to show";
    else if (s.kind === "variable" && c.kind === "variable") made = variableCard(m, c, s);
    else if (s.kind === "figure" && c.kind !== "variable")
      try {
        made = figureCard(m, c, s);
      } catch (e) {
        why = e instanceof Gone ? e.message : `its figure can't be read: ${(e as Error).message ?? e}`;
      }
    else why = "its copy isn't one it can show";
    if (why) {
      m.log.push({ text: `${cardName(c)} showed nothing: ${why}`, source: c.id });
      made = { gone: why };
    }
    if (m.scenes.has(c.id)) made.scene = `extensions/julix/${c.id}.json`;
    cards.push(cardTable(c, made));
  }

  const sources = (input.sources ?? []).filter((s) => !pathProblem(`sources/${s.path}`));
  const manifest: TomlTable = {
    ...(m.events.length || m.signals.some((s) => s.labels || s.start_date) ? { kind_version: "1.1" } : {}),
    created: input.created,
    title: board.name,
    origin: {
      app: "julix",
      ...(input.version ? { app_version: input.version } : {}),
      ...(input.paperboat ? { paperboat_version: input.paperboat } : {}),
    },
    ...(sources.length ? { source: sources.map((s) => ({ path: s.path, role: "script" })) } : {}),
    results: {
      ...(m.tables.length ? { table: m.tables.map((t) => t.entry) } : {}),
      ...(m.signals.length ? { signal: m.signals } : {}),
      ...(m.views.length ? { view: m.views } : {}),
    },
    extensions: { julix: { board: { name: board.name, columns: BigInt(board.columns), card: cards } } },
  };
  const w = new ResultsWriter({ manifest });
  for (const s of sources) await w.source(s.path, s.text);
  for (const t of m.tables) {
    const tw = await w.table(t.id, t.columns);
    for (const r of t.rows) await tw.row(r);
  }
  for (const p of m.parameters) await w.parameter(p);
  for (const l of m.log) await w.log({ wall: input.created, level: "warning", source: l.source, text: l.text });
  const done = await w.finish();
  if (!m.scenes.size && !m.events.length) return done;
  // the scenes are the extension's own parts: the container's writer adds them to the file as written
  const zip = new Uint8Array(await new Response(done.zip()).arrayBuffer());
  const parts = Object.fromEntries(
    [...m.scenes].map(([id, text]) => [
      `extensions/julix/${id}.json`,
      { data: text, info: { type: "application/json", role: "extension" } },
    ]),
  );
  // The kit writes run-wide events. Use its CSV and part writers for the 1.1 signal column.
  if (m.events.length) {
    const header = csvLine([...EVENTS_COLUMNS, "signal"]);
    const rows = m.events
      .sort((a, b) => num(a.t) - num(b.t))
      .map((e) => csvLine([formatDouble(num(e.t)), e.kind, e.name, e.value, e.note, e.signal]));
    parts["events.csv"] = { data: header + rows.join(""), info: { type: "text/csv", role: "events" } };
  }
  return rewritePbr(await readPbr(zip), { parts, layout: RESULTS_LAYOUT });
}

/** The Board a results file saved from one holds (its `[extensions.julix] board`), or null when it holds none. Each
 *  card follows its script again: what a pin kept isn't in the file. */
export async function boardOfPbr(bytes: Uint8Array): Promise<Board | null> {
  let manifest: TomlTable;
  try {
    manifest = (await readPbr(bytes)).manifest;
  } catch {
    return null;
  }
  const table = (v: unknown): v is TomlTable => typeof v === "object" && v !== null && !Array.isArray(v);
  const ext = manifest.extensions;
  const julix = table(ext) ? ext.julix : undefined;
  const b = table(julix) ? julix.board : undefined;
  if (!table(b)) return null;
  const plain = JSON.parse(JSON.stringify(b, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));
  const cards = Array.isArray(plain.card) ? plain.card : [];
  try {
    return readBoard({
      name: plain.name,
      columns: plain.columns,
      // a Console figure keeps its run (`run` in the file is each card's, a script's card follows its script)
      card: cards.map(({ pinned: _pinned, run, ...c }: Record<string, unknown>) =>
        c.script === CONSOLE && run ? { ...c, run } : c,
      ),
    });
  } catch {
    return null;
  }
}

/** The Board's results file as one zip. */
export async function boardPbr(input: BoardResultsInput): Promise<Uint8Array> {
  const w = await boardResults(input);
  return new Uint8Array(await new Response(w.zip()).arrayBuffer());
}
