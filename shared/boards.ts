// A Board's data, shared by the server (which keeps it in `.julix/boards/<file>.toml`, in a hub `.paperboat/julix/boards/`) and the page: the types, what a
// Board must hold to be one (`readBoard`, which both the file's reader and the PUT route check with), and the name of
// the file a Board's name makes (`boardFile`).

import { validMeta, seriesWidth } from "./series.ts";
import { isNum } from "./numbers.ts";
import type { Values } from "./types.ts";

export const SIZES = ["S", "M", "L", "XL"] as const;
export type BoardSize = (typeof SIZES)[number];
export const KINDS = ["figure", "plot", "variable"] as const;
export type BoardKind = (typeof KINDS)[number];
export const SHOWS = ["number", "table", "plot"] as const;
export type BoardShow = (typeof SHOWS)[number];

/** One card of a Board. A figure or plot card follows figure `figure` of `script`'s latest run (a plot card: its plot
 *  `plot`, after a split); a variable card follows the variable `name`. `pinned`: the run it keeps (absent: live).
 *  `run`: a figure of the Console, which no script runs again, keeps the run it was dropped from (its id: a run's
 *  figures are told by it, never by their name, which every run's first figure shares). */
export type BoardCard = {
  id: string;
  kind: BoardKind;
  script?: string;
  figure?: number;
  plot?: number;
  run?: string;
  name?: string;
  show?: BoardShow;
  size: BoardSize;
  /** [column, row] of a kept place; absent: the automatic order. */
  at?: [number, number];
  /** Its own size in cells, [columns, rows], from its corner dragged (each at most the Board's columns); it overrides
   *  `size`, which says the preset it reads as. Absent: `size`'s cells. */
  span?: [number, number];
  pinned?: string;
};

export type Board = {
  name: string;
  columns: number;
  cards: BoardCard[];
};

/** A Board and the file it is kept in (the file's name, without `.toml`). `rev`: the server's revision of it (a hash
 *  of its content), which a change sent back names so two pages never write over each other's changes. */
export type BoardFile = { file: string; board: Board; rev?: string };
/** A file in the Boards' folder (`.julix/boards/`, in a hub `.paperboat/julix/boards/`) that isn't a Board: left as it is, and said why. Also a Board that can't be written now
 *  (`GET /api/boards` `failing`): the server keeps it and tries again. */
export type BoardProblem = { file: string; error: string };
/** `GET /api/boards`. `dir`: where the Boards are kept; `scratch`: in a scratch folder of their own (a read-only
 *  example's), not in the folder opened. */
export type BoardList = {
  boards: BoardFile[];
  bad: BoardProblem[];
  failing?: BoardProblem[];
  dir?: string;
  scratch?: boolean;
};
/** `PUT /api/boards/:file` answered 409 because the Board changed since the revision the page named: the Board as it
 *  is now (null: there is none now). */
export type BoardConflict = { conflict: true; board: Board | null; rev: string | null };

export const DEFAULT_COLUMNS = 6;
export const MAX_COLUMNS = 24;
const MAX_NAME = 200;

/** A thrown reason a value is not a Board; the words say where. */
export class BoardInvalid extends Error {}

const fail = (why: string): never => {
  throw new BoardInvalid(why);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (o: Record<string, unknown>, key: string, where: string, required = false): string | undefined => {
  const v = o[key];
  if (v === undefined) return required ? fail(`${where}: ${key} is missing`) : undefined;
  if (typeof v !== "string" || (required && !v.trim())) return fail(`${where}: ${key} must be text`);
  return v;
};
const whole = (o: Record<string, unknown>, key: string, where: string, min: number, max = 1e9): number | undefined => {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max)
    return fail(`${where}: ${key} must be a whole number from ${min}${max < 1e9 ? ` to ${max}` : ""}`);
  return v;
};
const oneOf = <T extends string>(
  o: Record<string, unknown>,
  key: string,
  where: string,
  of: readonly T[],
): T | undefined => {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !of.includes(v as T)) return fail(`${where}: ${key} must be ${of.join(", ")}`);
  return v as T;
};

/** A card as a Board holds it, or a `BoardInvalid` saying what is wrong; `n` is its place in the Board (from 1). */
function readCard(v: unknown, n: number): BoardCard {
  const where = `card ${n}`;
  if (!isObject(v)) return fail(`${where} must be a table`);
  const id = text(v, "id", where, true) as string;
  const kind = oneOf(v, "kind", where, KINDS);
  if (!kind) return fail(`${where}: kind is missing`);
  const card: BoardCard = { id, kind, size: oneOf(v, "size", where, SIZES) ?? "M" };
  if (kind === "variable") card.name = text(v, "name", where, true);
  else {
    card.script = text(v, "script", where, true);
    card.figure = whole(v, "figure", where, 1);
    if (card.figure === undefined) return fail(`${where}: figure is missing`);
    const run = text(v, "run", where);
    if (run !== undefined) {
      if (!/^[\w-]+$/.test(run)) return fail(`${where}: run must be a run's id`);
      card.run = run;
    }
    if (kind === "plot") {
      card.plot = whole(v, "plot", where, 1);
      if (card.plot === undefined) return fail(`${where}: plot is missing`);
    }
  }
  const show = oneOf(v, "show", where, SHOWS);
  if (show) card.show = show;
  if (v.at !== undefined) {
    const at = v.at;
    if (
      !Array.isArray(at) ||
      at.length !== 2 ||
      !at.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 1e6)
    )
      return fail(`${where}: at must be [column, row], two whole numbers`);
    card.at = [at[0], at[1]];
  }
  if (v.span !== undefined) {
    const span = v.span;
    if (
      !Array.isArray(span) ||
      span.length !== 2 ||
      !span.every((x) => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= MAX_COLUMNS)
    )
      return fail(`${where}: span must be [columns, rows], two whole numbers from 1 to ${MAX_COLUMNS}`);
    card.span = [span[0], span[1]];
  }
  const pinned = text(v, "pinned", where);
  if (pinned !== undefined) card.pinned = pinned;
  return card;
}

/** `v` as a Board (what is not a Board's is left out), or a `BoardInvalid` saying why it is none. */
export function readBoard(v: unknown): Board {
  if (!isObject(v)) return fail("a Board is a table with a name and cards");
  const name = (text(v, "name", "the Board", true) as string).trim();
  if (name.length > MAX_NAME) return fail(`the Board: name is longer than ${MAX_NAME} letters`);
  const columns = whole(v, "columns", "the Board", 1, MAX_COLUMNS) ?? DEFAULT_COLUMNS;
  const raw = v.card ?? v.cards ?? [];
  if (!Array.isArray(raw)) return fail("the Board: cards must be a list");
  const cards = raw.map((c, i) => readCard(c, i + 1));
  const seen = new Set<string>();
  for (const c of cards) {
    if (seen.has(c.id)) return fail(`two cards are called ${c.id}`);
    seen.add(c.id);
  }
  return { name, columns, cards };
}

/** The file's name (without `.toml`) a Board's name makes: lower case, each run of anything but letters and digits one
 *  dash, accents kept ("Compare damping" is `compare-damping`, "Été" is `été`). A name with no letter or digit is
 *  `board`. */
export function boardFile(name: string): string {
  const s = name
    .normalize("NFC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return s || "board";
}

/** Whether `file` can be the name of a Board's file: one name, not a path or a hidden file, nothing a file system
 *  mangles. (Hand-made files may have spaces and capitals: those are fine.) */
export function isBoardFile(file: string): boolean {
  return (
    file.length > 0 &&
    file.length <= 120 &&
    file === file.normalize("NFC") &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses
    !/[/\\\0-\x1f\x7f:*?"<>|]/.test(file) &&
    !file.startsWith(".") &&
    !/[. ]$/.test(file)
  );
}

/** What a pinned figure or plot card keeps of its run, beside the Board (`boards/<file>/<card id>.json` of Julix's folder): the
 *  figure as the run left it, since the run's own figures may be cleared. A JulixPlot figure is its file's JSON
 *  (`scene`: `{scene, buffers}`); any other its picture (`picture`: the SVG's or PNG's bytes, base64). */
export type PinnedFigure = {
  kind: "figure";
  run: string;
  n: number;
  source: string;
  /** When the run started (ISO): the card's `pinned`. */
  time: string;
  mime: string;
  scene?: Record<string, unknown>;
  picture?: string;
};
/** What a pinned variable card keeps: the variable as it was, and its numbers (null: it held none). */
export type PinnedVariable = {
  kind: "variable";
  name: string;
  type: string;
  summary: string;
  values: Values | null;
  time: string;
};
export type Pinned = PinnedFigure | PinnedVariable;

const isNumber = isNum; // a number, or its text (NaN, Inf, -Inf, a big integer); null in a pin from 0.5.0, NaN or ±Inf
/** `values` with the nulls a pin from before NaN and ±Inf were text kept as NaN (all the file kept of them). */
function nullsAsNaN(values: Values): Values {
  const fix = (xs: unknown[]) => xs.map((x) => x ?? "NaN") as never;
  switch (values.kind) {
    case "scalar":
      return {
        kind: "scalar",
        value: values.value ?? "NaN",
        ...(values.text !== undefined ? { text: values.text } : {}),
      };
    case "vector":
      return { kind: "vector", values: fix(values.values) };
    case "matrix":
      return { kind: "matrix", rows: values.rows.map(fix) };
    case "series":
      return {
        ...values,
        t: fix(values.t),
        channels: values.channels.map((c) => ({ ...c, values: fix(c.values) })),
      };
  }
}
/** `v` as a pinned card's data, or a `BoardInvalid` saying why it is none. */
export function readPinned(v: unknown): Pinned {
  const where = "the pinned data";
  if (!isObject(v)) return fail(`${where} must be a table`);
  const time = text(v, "time", where, true) as string;
  if (v.kind === "figure") {
    const p: PinnedFigure = {
      kind: "figure",
      run: text(v, "run", where, true) as string,
      n: whole(v, "n", where, 1) ?? fail(`${where}: n is missing`),
      source: text(v, "source", where) ?? "",
      time,
      mime: text(v, "mime", where, true) as string,
    };
    if (isObject(v.scene)) p.scene = v.scene;
    else if (typeof v.picture === "string") p.picture = v.picture;
    else return fail(`${where}: a figure keeps its scene or its picture`);
    return p;
  }
  if (v.kind === "variable") {
    const values = v.values ?? null;
    if (values !== null) {
      const ok =
        isObject(values) &&
        ((values.kind === "scalar" &&
          isNumber(values.value) &&
          (values.text === undefined || typeof values.text === "string")) ||
          (values.kind === "vector" && Array.isArray(values.values) && values.values.every(isNumber)) ||
          (values.kind === "matrix" &&
            Array.isArray(values.rows) &&
            values.rows.every((r) => Array.isArray(r) && r.every(isNumber))) ||
          (values.kind === "series" &&
            Array.isArray(values.t) &&
            values.t.every(isNumber) &&
            Array.isArray(values.channels) &&
            (values.meta === undefined ||
              (validMeta(values.meta) && values.channels.length === seriesWidth(values.meta.shape))) &&
            values.channels.every(
              (ch) =>
                isObject(ch) &&
                typeof ch.label === "string" &&
                (ch.unit === undefined || typeof ch.unit === "string") &&
                Array.isArray(ch.values) &&
                ch.values.length === (values.t as unknown[]).length &&
                ch.values.every((x: unknown) => isNumber(x) || x === "missing" || x === "-0.0"),
            )));
      if (!ok) return fail(`${where}: values must be a number, a vector, a matrix or a time series`);
    }
    return {
      kind: "variable",
      name: text(v, "name", where, true) as string,
      type: text(v, "type", where) ?? "",
      summary: text(v, "summary", where) ?? "",
      values: values === null ? null : nullsAsNaN(values as Values),
      time,
    };
  }
  return fail(`${where}: kind must be figure or variable`);
}
