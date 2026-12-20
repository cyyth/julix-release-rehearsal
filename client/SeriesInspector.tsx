import { Key, Segmented, Tabs, VariableEditor, type ValueGridValue } from "@paperboatlab/ui";
import { useState } from "react";
import { readNum, toNumber, type Num } from "../shared/numbers.ts";
import { SERIES_CHANNELS, seriesWidth } from "../shared/series.ts";
import type { SeriesValues, SeriesEdit, SeriesMeta } from "../shared/types.ts";
import { api } from "./api.ts";
import { SeriesGraph } from "./SeriesGraph.tsx";

function Field({ label, value, save }: { label: string; value: string; save: (next: string) => void }) {
  return (
    <label>
      {label}
      <input
        className="well"
        aria-label={label}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = value;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.value !== value) save(e.currentTarget.value);
        }}
      />
    </label>
  );
}
const PAGE = 100;

function cellValue(x: number): Num {
  if (Object.is(x, -0)) return "-0.0";
  if (Number.isFinite(x)) return x;
  return Number.isNaN(x) ? "NaN" : x < 0 ? "-Inf" : "Inf";
}

export function SeriesInspector({
  name,
  s,
  meta,
  initialSamples,
  onError,
}: {
  name: string;
  s: SeriesValues;
  meta: SeriesMeta;
  initialSamples: boolean;
  onError: (e: unknown) => void;
}) {
  const [view, setView] = useState<"Graph" | "Samples" | "Time">(initialSamples ? "Samples" : "Graph");
  const [editing, setEditing] = useState(initialSamples);
  const [offset, setOffset] = useState(0);
  const [reset, setReset] = useState(0);
  const save = (patch: SeriesEdit) =>
    api.editSeries(name, patch).catch((e) => {
      setReset((n) => n + 1);
      onError(e);
    });
  const start = offset < s.t.length ? offset : 0;
  const columns = ["t (s)", ...s.channels.map((c) => c.label)];
  const rows = s.t.slice(start, start + PAGE).map((t, i) => [t, ...s.channels.map((c) => c.values[start + i])]);
  const grid = rows.map((r) => r.map(toNumber));
  const change = (value: ValueGridValue) => {
    const next = value as number[][];
    if (next.length !== grid.length || next.some((r) => r.length !== columns.length)) {
      setReset((n) => n + 1);
      onError(new Error("Edit existing samples without adding or removing rows or columns."));
      return;
    }
    const cells: [number, number, Num][] = [];
    next.forEach((row, i) => {
      row.forEach((x, j) => {
        if (!Object.is(x, grid[i][j])) cells.push([start + i + 1, j, cellValue(x)]);
      });
    });
    if (cells.length) save({ cells });
  };
  return (
    <div className="insp">
      <div className="series-fields">
        <Field key={`name-${meta.name}-${reset}`} label="Name" value={meta.name} save={(name) => save({ name })} />
        <Field
          key={`unit-${meta.unit}-${reset}`}
          label="Unit"
          value={meta.unit ?? ""}
          save={(unit) => save({ unit })}
        />
      </div>
      <Segmented
        label="Between samples"
        value={meta.interpolation}
        onChange={(interpolation) => save({ interpolation })}
        size="sm"
        options={[
          { value: "linear", label: "Linear" },
          { value: "hold", label: "Hold" },
          { value: "none", label: "Samples only" },
        ]}
      />
      <Tabs
        label="Series"
        value={view}
        onChange={setView}
        tabs={[
          { value: "Graph", label: "Graph" },
          { value: "Samples", label: "Samples" },
          { value: "Time", label: "Time" },
        ]}
      />
      {seriesWidth(meta.shape) > SERIES_CHANNELS && (
        <small>
          Showing {SERIES_CHANNELS} of {seriesWidth(meta.shape)} channels
        </small>
      )}
      {view === "Graph" && <SeriesGraph s={s} />}
      {view === "Time" && (
        <pre>
          {[
            meta.start,
            s.t.length ? `${s.t[0]}–${s.t.at(-1)} s` : "",
            `${s.t.length} samples`,
            meta.dt ? `Step ${meta.dt} s` : "",
            ...meta.events.map((e) => `${Number(e.t)} s · ${e.name} ${e.note ?? ""}`),
          ]
            .filter(Boolean)
            .join("\n")}
        </pre>
      )}
      {view === "Samples" && (
        <>
          <div className="ih">
            {s.t.length > PAGE && (
              <>
                <Key size="sm" disabled={!start} onClick={() => setOffset(start - PAGE)}>
                  Previous
                </Key>
                <Key size="sm" disabled={start + PAGE >= s.t.length} onClick={() => setOffset(start + PAGE)}>
                  Next
                </Key>
              </>
            )}
            <Key size="sm" disabled={!rows.length} onClick={() => setEditing(true)}>
              Open…
            </Key>
          </div>
          <div className="ivalues">
            <table className="values-table" aria-label="Samples">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  {columns.map((label, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed sample positions
                    <th key={`${j}-${label}`} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a sample is edited by index
                  <tr key={start + i}>
                    <th scope="row">{start + i + 1}</th>
                    {row.map((x, j) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: columns are fixed sample positions
                      <td key={`${columns[j]}-${j}`}>
                        <Field
                          key={`${x}-${reset}`}
                          label={`${columns[j]} row ${start + i + 1}`}
                          value={String(x)}
                          save={(text) => {
                            const token = text.trim();
                            const n = token === "missing" ? token : readNum(token);
                            if (!token || (typeof n === "number" && Number.isNaN(n))) {
                              setReset((r) => r + 1);
                              onError(new Error("Enter a number or missing."));
                              return;
                            }
                            save({ cells: [[start + i + 1, j, typeof n === "number" ? cellValue(n) : n]] });
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {editing && rows.length > 0 && (
        <VariableEditor
          key={reset}
          name={`${name} · Samples`}
          type="Series"
          value={grid}
          tags={columns}
          onChange={change}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
