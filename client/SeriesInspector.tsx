import { Key, Segmented, Tabs, VariableEditor, type ValueGridValue } from "@paperboatlab/ui";
import { useRef, useState } from "react";
import { readNum, toNumber, type Num } from "../shared/numbers.ts";
import { SERIES_CHANNELS, seriesWidth } from "../shared/series.ts";
import type { SeriesValues, SeriesEdit, SeriesMeta } from "../shared/types.ts";
import { SeriesGraph } from "./SeriesGraph.tsx";

function Field({ label, value, save }: { label: string; value: string; save: (next: string) => void }) {
  const commit = useRef(save);
  return (
    <label>
      {label}
      <input
        className="well"
        aria-label={label}
        defaultValue={value}
        onFocus={() => {
          commit.current = save;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.value = value;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.currentTarget.value !== value) commit.current(e.currentTarget.value);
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
  edit,
  name,
  s,
  meta,
  initialSamples,
  onError,
}: {
  edit: (patch: SeriesEdit) => Promise<unknown>;
  name: string;
  s: SeriesValues;
  meta: SeriesMeta;
  initialSamples: boolean;
  onError: (e: unknown) => void;
}) {
  const [view, setView] = useState<"Graph" | "Samples" | "Time">(initialSamples ? "Samples" : "Graph");
  const [offset, setOffset] = useState(0);
  const [reset, setReset] = useState(0);
  const start = offset < s.t.length ? offset : 0;
  const columns = ["t (s)", ...s.channels.map((c) => c.label)];
  const rows = s.t.slice(start, start + PAGE).map((t, i) => [t, ...s.channels.map((c) => c.values[start + i])]);
  // The modal keeps the revision it opened, even when a peer changes another cell.
  const snapshot = () => ({ grid: rows.map((r) => r.map(toNumber)), edit });
  const [editing, setEditing] = useState(() => (initialSamples ? snapshot() : null));
  const save = (patch: SeriesEdit) =>
    (editing?.edit ?? edit)(patch).catch((e) => {
      setEditing(null);
      setReset((n) => n + 1);
      onError(e);
    });
  const change = (value: ValueGridValue) => {
    if (!editing) return;
    const { grid } = editing;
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
    if (cells.length) {
      setEditing({ ...editing, grid: next });
      save({ cells });
    }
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
            <Key size="sm" disabled={!rows.length} onClick={() => setEditing(snapshot())}>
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
          value={editing.grid}
          tags={columns}
          onChange={change}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
