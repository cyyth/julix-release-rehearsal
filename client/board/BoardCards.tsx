// What a Board's card shows, in the kit's Instrument frame (@paperboatlab/ui/plot): a figure as the Figure pane draws
// it, on its own paper, from its script's latest run; a variable as a number, a small table or a small plot, by what it
// holds (or as its file says). Both follow each run. A card with nothing to show keeps its frame, dashed, saying why.
import { Spinner } from "@paperboatlab/ui";
import type { Placed } from "@paperboatlab/ui/board";
import { DisplayInstrument, GraphInstrument, Instrument } from "@paperboatlab/ui/plot";
import { baseName } from "@paperboatlab/ui/workspace";
import { Suspense, lazy, memo, useEffect, useState } from "react";
import { api, type Figure, type Values, type Variable } from "../api.ts";
import type { BoardCard } from "../../shared/boards.ts";
import { cardName, figureOf, showOf } from "./model.ts";

const FigureDrawing = lazy(() => import("../figure/Figure.tsx").then((m) => ({ default: m.Figure })));
const time = (iso: string) => (iso ? new Date(iso).toTimeString().slice(0, 5) : undefined);

/** A figure or plot card: figure n of its script's latest run, drawn as in the Figure pane. */
export const FigureFace = memo(function FigureFace({ card, figures }: { card: BoardCard; figures: Figure[] }) {
  const of = figureOf(card, figures);
  const name = cardName(card);
  const script = baseName(card.script ?? "");
  if ("why" in of) return <Instrument name={name} detail={script} idle hint={of.why} />;
  const f = of.figure;
  return (
    <Instrument
      name={name}
      detail={script}
      value={time(f.time)}
      className="board-figure"
      label={`${name} of ${script}`}
    >
      <Suspense fallback={<Spinner size={12} />}>
        <FigureDrawing f={f} label={`${name} of ${script}`} resetSeq={0} />
      </Suspense>
    </Instrument>
  );
});

/** A variable's numbers, read again whenever the variable changes (its type or summary): null when it holds none. */
function useValues(v: Variable | undefined): Values | null | undefined {
  const [vals, setVals] = useState<Values | null | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the variable changes (its type and summary are the triggers)
  useEffect(() => {
    if (!v) return setVals(undefined);
    let live = true;
    api.values(v.name).then(
      (r) => live && setVals(r),
      () => live && setVals(null),
    );
    return () => {
      live = false;
    };
  }, [v?.name, v?.type, v?.summary]);
  return vals;
}

/** A matrix as the kit's Display reads one: "R × C matrix: a, b, …; c, d, …; …" (its top-left corner). */
function matrixText(rows: number[][], n = 8): string {
  const num = (x: number) => String(+x.toFixed(4));
  const cols = rows[0]?.length ?? 0;
  const lines = rows.slice(0, n).map((r) => [...r.slice(0, n).map(num), ...(cols > n ? ["…"] : [])].join(", "));
  return `${rows.length} × ${cols} matrix: ${[...lines, ...(rows.length > n ? ["…"] : [])].join("; ")}`;
}

/** A variable card: its latest value as a number, a small table or a small plot. */
export const VariableFace = memo(function VariableFace({
  card,
  variable,
  place,
}: {
  card: BoardCard;
  variable: Variable | undefined;
  place: Placed;
}) {
  const vals = useValues(variable);
  const name = cardName(card);
  if (!variable)
    return <Instrument name={name} idle hint={`No variable ${name} now: run the script that makes it (F5)`} />;
  const detail = variable.type;
  const show = showOf(card, vals?.kind);
  if (show === "plot" && vals && vals.kind !== "scalar") {
    const rows = vals.kind === "vector" ? [vals.values] : columns(vals.rows);
    return (
      <GraphInstrument
        name={name}
        detail={detail}
        channels={rows.slice(0, 8).map((values, i) => ({
          id: `${name}${i}`,
          label: rows.length > 1 ? `${name}[:, ${i + 1}]` : name,
          buf: { times: values.map((_, j) => j + 1), values },
        }))}
      />
    );
  }
  const latest =
    !vals || show === "number"
      ? vals?.kind === "scalar"
        ? vals.value
        : variable.summary
      : vals.kind === "scalar"
        ? vals.value
        : vals.kind === "vector"
          ? vals.values
          : matrixText(vals.rows);
  return <DisplayInstrument name={name} detail={detail} latest={latest} size={place.size} />;
});

/** A matrix's columns, each one line of a plot. */
const columns = (rows: number[][]): number[][] => (rows[0] ?? []).map((_, j) => rows.map((r) => r[j]));
