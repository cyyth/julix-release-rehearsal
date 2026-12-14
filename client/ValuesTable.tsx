// A vector or a matrix as what it is, an array of numbers: a table of its values by index, with its size and element
// type. The Workspace panel's open variable and a Board's variable card both show one; neither draws a vector as a
// graph (only a time series is one: JulixBase's Series, ResultSeries or SystemRun, Values' "series").
import { formatNumber } from "@paperboatlab/ui";
import type { Values } from "../shared/types.ts";

export type ArrayValues = Extract<Values, { kind: "vector" | "matrix" }>;

/** The element type a variable's type names: Float64 of Vector{Float64}, Int64 of UnitRange{Int64}; else the type. */
export const elementType = (type: string) => /\{([^,{}]+)/.exec(type)?.[1].trim() ?? type;

/** An array's size and element type: "2000-element Float64", "3 × 4 Float64". */
export function arraySize(vals: ArrayValues, type: string): string {
  const of = elementType(type);
  if (vals.kind === "vector") return `${vals.values.length}-element ${of}`;
  return `${vals.rows.length} × ${vals.rows[0]?.length ?? 0} ${of}`;
}

/** At most `rows` rows and `cols` columns of the values, each with its index (1-based, as Julia counts); a last row
 *  says how many more there are. */
export function ValuesTable({
  vals,
  label,
  rows = 200,
  cols = 12,
}: {
  vals: ArrayValues;
  label: string;
  rows?: number;
  cols?: number;
}) {
  const n = vals.kind === "vector" ? vals.values.length : vals.rows.length;
  const width = vals.kind === "vector" ? 1 : (vals.rows[0]?.length ?? 0);
  const shownCols = Math.min(width, cols);
  const more = n - Math.min(n, rows);
  return (
    <table className="values-table" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{vals.kind === "vector" ? "index" : ""}</th>
          {vals.kind === "vector" ? (
            <th scope="col">value</th>
          ) : (
            Array.from({ length: shownCols }, (_, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a column is its index, which never reorders
              <th key={j} scope="col">
                {j + 1}
              </th>
            ))
          )}
          {width > shownCols && <th className="more">⋯</th>}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: n - more }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a row is its index, which never reorders
          <tr key={i}>
            <th scope="row">{i + 1}</th>
            {vals.kind === "vector" ? (
              <td>{formatNumber(vals.values[i], 6)}</td>
            ) : (
              vals.rows[i].slice(0, shownCols).map((x, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its column, which never reorders
                <td key={j}>{formatNumber(x, 6)}</td>
              ))
            )}
            {width > shownCols && <td className="more">⋯</td>}
          </tr>
        ))}
        {more > 0 && (
          <tr className="more">
            <td colSpan={shownCols + 1 + (width > shownCols ? 1 : 0)}>{more} more</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
