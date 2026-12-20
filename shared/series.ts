import { isNum } from "./numbers.ts";
import type { SeriesMeta, SeriesEdit } from "./types.ts";

export const SERIES_CHANNELS = 16;
const interpolations = ["linear", "hold", "none"];
const optional = (v: unknown) => v === null || typeof v === "string";
export const seriesWidth = (shape: number[]) => shape.reduce((a, b) => a * b, 1);

/** Also checked on disk, where a pin must have all the elements, including those past the plot limit. */
export function validMeta(value: unknown): value is SeriesMeta {
  const m = value as SeriesMeta;
  return (
    !!m &&
    typeof m.name === "string" &&
    optional(m.unit) &&
    optional(m.description) &&
    interpolations.includes(m.interpolation) &&
    ["bool", "i64", "f64"].includes(m.dtype) &&
    Array.isArray(m.shape) &&
    m.shape.length <= 2 &&
    m.shape.every((n) => Number.isSafeInteger(n) && n > 0) &&
    (m.labels === null ||
      (Array.isArray(m.labels) &&
        m.labels.length === seriesWidth(m.shape) &&
        m.labels.every((s) => typeof s === "string"))) &&
    (m.start === null || (typeof m.start === "string" && Number.isFinite(Date.parse(m.start)))) &&
    (m.dt === null || (Number.isFinite(m.dt) && m.dt > 0)) &&
    Array.isArray(m.events) &&
    m.events.every(
      (e) =>
        e &&
        typeof e.name === "string" &&
        typeof e.t === "string" &&
        !Number.isNaN(Number(e.t)) &&
        optional(e.kind) &&
        optional(e.note) &&
        optional(e.value),
    )
  );
}
export function channelLabel(m: SeriesMeta, k: number) {
  if (m.labels) return m.labels[k];
  const name = m.name || "value";
  const cols = m.shape[1];
  return cols ? `${name}[${Math.floor(k / cols) + 1},${(k % cols) + 1}]` : m.shape.length ? `${name}[${k + 1}]` : name;
}

/** A single metadata field or a paste of cells. Row indices are one-based, column zero is time. */
export function isSeriesEdit(value: unknown): value is SeriesEdit {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1) return false;
  if ("name" in value) return typeof value.name === "string";
  if ("unit" in value) return typeof value.unit === "string";
  if ("interpolation" in value)
    return typeof value.interpolation === "string" && interpolations.includes(value.interpolation);
  if (!("cells" in value) || !Array.isArray(value.cells) || !value.cells.length) return false;
  return value.cells.every((cell) => {
    if (!Array.isArray(cell) || cell.length !== 3) return false;
    const [row, col, x] = cell;
    return (
      Number.isSafeInteger(row) &&
      row > 0 &&
      Number.isInteger(col) &&
      col >= 0 &&
      col <= SERIES_CHANNELS &&
      (x === "missing" || x === "-0.0" || (x !== null && isNum(x)))
    );
  });
}
