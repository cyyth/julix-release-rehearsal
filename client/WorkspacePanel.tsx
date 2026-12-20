// The Workspace card: the session's variables (filtered by name), the debugger (Debug.tsx), and every
// figure kept, by run. A variable's row and a figure's card are dragged out of it to a Board (board/useBoardDrag.ts).
import {
  clockTime,
  Key,
  RemoveKey,
  Tabs,
  VariableEditor,
  VariableList,
  VariableRow,
  type ValueGridValue,
} from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import { Plot2D } from "@paperboatlab/ui/plot";
import { type DragEvent, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Figure, type Variable } from "./api.ts";
import { readVariable, type VariableAccess } from "./variableAccess.ts";
import { SeriesInspector } from "./SeriesInspector.tsx";
import { FIGURE } from "../shared/types.ts";

import type { FigureRef } from "./state/figures.ts";
import type { Dragged } from "./board/model.ts";
import { exactCells, finiteSamples, type Num, toNumber, toNumbers } from "../shared/numbers.ts";
import { arraySize, ValuesTable } from "./ValuesTable.tsx";

/** What a type is, briefly: `Matrix{Float64}` stays, a long parametric type keeps its head. */
const short = (t: string) => (t.length > 28 ? `${t.slice(0, t.indexOf("{") > 0 ? t.indexOf("{") : 26)}{…}` : t);

export type WorkspaceTab = "vars" | "debug" | "figs";
export function WorkspacePanel({
  guest,
  tab,
  onTab,
  variables,
  figures,
  shown,
  onShow,
  onRemove,
  onCopy,
  onError,
  debug,
  paused,
  onDragOut,
}: {
  guest?: import("./guest.tsx").Guest;
  tab: WorkspaceTab;
  onTab: (t: WorkspaceTab) => void;
  variables: Variable[];
  figures: Figure[];
  debug: ReactNode;
  paused: boolean;
  shown: FigureRef | null;
  onShow: (f: FigureRef) => void;
  /** Figures deleted (a card's ×, Delete on it, its run's ×): the page asks first when they are on a Board. */
  onRemove: (figures: Figure[]) => void;
  onCopy: (text: string, what: string) => void;
  onError: (e: unknown) => void;
  /** A variable's row or a figure's card dragged (to a Board, once it leaves the panel); absent: neither drags. */
  onDragOut?: (d: Dragged, e: DragEvent) => void;
}) {
  const [filter, setFilter] = useState("");
  const vars = useMemo(
    () => variables.filter((v) => v.name.toLowerCase().includes(filter.toLowerCase())),
    [variables, filter],
  );
  const runs = useMemo(() => {
    const m = new Map<string, Figure[]>();
    for (const f of figures) m.set(f.run, [...(m.get(f.run) ?? []), f]);
    return [...m.entries()];
  }, [figures]);
  const [sel, setSel] = useState<string | null>(null);
  // the variable editor (the kit's): numbers as a table that edits the session's variable; anything else as text
  // `was`: what it opened on, exactly (the grid holds doubles: NaN, Inf and a big integer need it to go back unchanged)
  const [editing, setEditing] = useState<{
    v: Variable;
    value: ValueGridValue | string;
    set?: VariableAccess["set"];
    was?: Num | Num[] | Num[][];
  } | null>(null);
  const [openSeries, setOpenSeries] = useState<string | null>(null);
  const edit = (v: Variable) =>
    readVariable(v.name, guest?.connection?.id).then(
      ({ value: r, set }) => {
        if (r?.kind === "series" && r.meta) {
          setSel(v.name);
          setOpenSeries(v.name);
          return;
        }
        setEditing({
          v,
          set,
          value: !r
            ? v.summary
            : r.kind === "scalar"
              ? toNumber(r.value)
              : r.kind === "vector"
                ? toNumbers(r.values)
                : r.kind === "matrix"
                  ? r.rows.map(toNumbers)
                  : v.summary,
          was:
            r?.kind === "scalar"
              ? r.value
              : r?.kind === "vector"
                ? r.values
                : r?.kind === "matrix"
                  ? r.rows
                  : undefined,
        });
      },
      (e) => (guest ? onError(e) : setEditing({ v, value: v.summary })),
    );

  return (
    <>
      <Tabs
        label="Workspace"
        value={tab}
        onChange={onTab}
        tabs={[
          { value: "vars", label: "Variables", count: variables.length },
          { value: "debug", label: "Debug", count: paused ? "paused" : undefined },
          { value: "figs", label: "Figures", count: figures.length },
        ]}
      />
      {tab === "debug" && (guest ? <p className="empty-note">Debugging is available in desktop Julix.</p> : debug)}
      {tab === "vars" && (
        <>
          <label className="well vfilt">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter variables"
              aria-label="Filter variables"
            />
            <em>{vars.length}</em>
          </label>
          {guest?.create}
          <VariableList>
            {variables.length === 0 && (
              <p className="empty-note">
                {guest
                  ? guest.runtime.runs
                    ? "No variables yet. Run a saved script to see its variables."
                    : "Variables require host permission to run Julia."
                  : "No variables yet. Run a script (F5) or type in the console; what you define shows here."}
              </p>
            )}
            {/* a row opens in place to its inspector; a double-click (or the inspector's Open key) opens the editor */}
            {vars.map((v) => (
              // biome-ignore lint/a11y/noStaticElementInteractions: a double-click on a row's head is the mouse's shortcut; the keyboard has the inspector's Open key
              <div
                key={v.name}
                title={
                  guest
                    ? `${v.name} = ${v.summary}`
                    : `${v.name}::${v.type}\n${v.summary}\n\nDouble-click opens it${onDragOut ? "; drag it to a Board" : ""}`
                }
                onDoubleClick={(e) => (e.target as Element).closest(".var-row-head") && edit(v)}
              >
                <VariableRow
                  name={v.name}
                  type={
                    v.series
                      ? ["Series", v.series.size.join(" × "), v.series.unit].filter(Boolean).join(" · ")
                      : `${short(v.type)}${v.size !== undefined && !/^\d/.test(v.summary) ? ` · ${v.size}` : ""}`
                  }
                  value={v.series?.span ?? v.summary}
                  open={sel === v.name}
                  onOpen={() => {
                    setSel(v.name);
                    setOpenSeries(null);
                  }}
                  onDragStart={onDragOut && ((e) => onDragOut({ kind: "variable", name: v.name, type: v.type }, e))}
                >
                  <Inspect
                    windowId={guest?.connection?.id}
                    key={openSeries === v.name ? "samples" : "inspect"}
                    initialSamples={openSeries === v.name}
                    onError={onError}
                    v={v}
                    onCopy={onCopy}
                    onEdit={() => edit(v)}
                  />
                </VariableRow>
              </div>
            ))}
          </VariableList>
        </>
      )}
      {tab === "figs" && (
        <div className="scroll">
          {figures.length === 0 && (
            <p className="empty-note">
              {guest
                ? "No shared figures yet."
                : "No figures yet. Anything your code shows as SVG or PNG appears here, by run; try the example 03-julixplot."}
            </p>
          )}
          {runs.map(([run, fs]) => (
            <div key={run}>
              <div className="frun">
                <b>{baseName(fs[0].source)}</b>
                {clockTime(fs[0].time)}
                <span>
                  {fs.length} {fs.length === 1 ? "figure" : "figures"}
                </span>
                {!guest && <RemoveKey label="Delete the figures of this run" onClick={() => onRemove(fs)} />}
              </div>
              {fs.map((f) => (
                <div key={f.n} className="fcard">
                  <button
                    type="button"
                    className={`frow${shown?.run === run && shown.n === f.n ? " on" : ""}`}
                    onClick={() => onShow({ run, n: f.n })}
                    onKeyDown={(e) => {
                      // Delete on a card deletes its figure (the kit's tree: Delete, never Backspace)
                      if (guest || e.key !== "Delete" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
                      e.preventDefault();
                      onRemove([f]);
                    }}
                    title={onDragOut ? "Show it; drag it to a Board" : undefined}
                    draggable={!!onDragOut}
                    onDragStart={
                      onDragOut && ((e) => onDragOut({ kind: "figure", script: f.source, figure: f.n, run }, e))
                    }
                  >
                    {f.mime !== FIGURE ? (
                      <span className="fth">
                        <img src={api.figure(f)} alt="" loading="lazy" draggable={false} />
                      </span>
                    ) : f.thumb ? (
                      <span className="fth paper">
                        <img src={api.thumb(f)} alt="" loading="lazy" draggable={false} />
                      </span>
                    ) : (
                      <span className="fth scene">plot</span>
                    )}
                    <span>
                      <b>Figure {f.n}</b>
                      <small>
                        {baseName(f.source)} ·{" "}
                        {f.mime === FIGURE ? "JulixPlot" : f.mime === "image/png" ? "PNG" : "SVG"}
                      </small>
                    </span>
                  </button>
                  {!guest && (
                    <RemoveKey label={`Delete Figure ${f.n} of ${baseName(f.source)}`} onClick={() => onRemove([f])} />
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {editing && (!guest || guest.runtime.runs) && (
        <VariableEditor
          name={editing.v.name}
          type={editing.v.type}
          value={editing.value}
          tags={[editing.v.type, typeof editing.value === "string" ? "read-only" : "edits the session"]}
          onChange={(value) => {
            setEditing({ ...editing, value });
            const grid = value as number | number[] | number[][];
            editing.set?.(editing.was === undefined ? grid : exactCells(grid, editing.was)).catch((e) => {
              if (guest) setEditing(null);
              onError(e);
            });
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** The open variable (inside its kit VariableRow): its value; a real vector or matrix as a table of its values by
 *  index, with its size and element type (never a graph: a vector holds no times); a time series (JulixBase's Series,
 *  ResultSeries or SystemRun) drawn over its times (Plot2D). The numbers come from the session when the variable
 *  changes; a scalar or anything else shows its value only. */
function Inspect({
  v,
  windowId,
  onCopy,
  onEdit,
  initialSamples,
  onError,
}: {
  windowId?: string;
  initialSamples: boolean;
  onError: (e: unknown) => void;
  v: Variable;
  onCopy: (text: string, what: string) => void;
  onEdit: () => void;
}) {
  const [access, setVals] = useState<VariableAccess | null>(null);
  const vals = access?.value;
  useEffect(() => {
    let live = true;
    // any type: the session says whether it holds numbers (an Adjoint, a view, a BitVector do), as for a Board's card
    readVariable(v.name, windowId).then(
      (r) => live && setVals(r),
      () => live && setVals(null),
    );
    return () => {
      live = false;
    };
  }, [v, windowId]);
  if (access && vals?.kind === "series" && vals.meta)
    return (
      <SeriesInspector
        edit={access.series}
        name={v.name}
        s={vals}
        meta={vals.meta}
        initialSamples={initialSamples}
        onError={onError}
      />
    );
  return (
    <div className="insp">
      <div className="ih">
        <Key size="sm" kind="quiet" onClick={onEdit}>
          Open…
        </Key>
        <Key size="sm" kind="quiet" onClick={() => onCopy(v.summary, "Value")}>
          Copy value
        </Key>
      </div>
      {(vals?.kind === "vector" || vals?.kind === "matrix") && (
        <div className="ivalues">
          <small>{arraySize(vals, v.type)}</small>
          <ValuesTable vals={vals} type={v.type} label={`${v.name}: its values by index`} />
        </div>
      )}
      {vals?.kind === "series" && (
        <div className="iplot">
          <Plot2D
            series={vals.channels.map((c) => {
              const s = finiteSamples(vals.t, c.values);
              return { x: s.times, y: s.values, label: c.label };
            })}
            axes={{
              grid: true,
              xlabel: { text: "t" },
              ...(new Set(vals.channels.map((c) => c.unit)).size === 1 && vals.channels[0].unit
                ? { ylabel: { text: vals.channels[0].unit } }
                : {}),
            }}
          />
        </div>
      )}
      <pre>{v.summary}</pre>
    </div>
  );
}
