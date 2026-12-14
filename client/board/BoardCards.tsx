// What a Board's card shows, in the kit's Instrument frame (@paperboatlab/ui/plot): a figure as the Figure pane draws
// it, on its own paper, or one plot of it (a plot card, after a split); a variable as a number, a small table or a
// small plot, by what it holds (or as its file says). A live card follows each run; a pinned one shows the copy of its
// run kept beside the Board, its caption saying which run (the pin and its time). A card with nothing to show keeps
// its frame, greyed and dashed, saying why (its variable or figure gone, its copy missing), and fills again when it
// comes back.
import { Icon, Spinner } from "@paperboatlab/ui";
import type { Placed } from "@paperboatlab/ui/board";
import { DisplayInstrument, GraphInstrument, Instrument, TexText } from "@paperboatlab/ui/plot";
import { baseName } from "@paperboatlab/ui/workspace";
import { type ReactNode, Suspense, lazy, memo, useCallback, useEffect, useState } from "react";
import { api, type Figure, type Values, type Variable } from "../api.ts";
import type { BoardCard, Pinned, PinnedFigure } from "../../shared/boards.ts";
import type { FigureSource } from "./BoardFigure.tsx";
import { cardName, figureOf, pinFits, pinGone, plotOf, runTime, showOf } from "./model.ts";

const BoardFigure = lazy(() => import("./BoardFigure.tsx").then((m) => ({ default: m.BoardFigure })));

/** The run a card shows, for its caption: a pinned card's with the pin. */
function RunTime({ time, pinned }: { time: string; pinned?: boolean }) {
  const t = runTime(time);
  if (!pinned) return t || null;
  return (
    <span className="board-pinned" title={`Pinned to the run of ${new Date(time).toLocaleString()}`}>
      <Icon name="pin" size={11} />
      {t}
    </span>
  );
}

/** A card with nothing to show: its frame, greyed, saying why. */
const Gone = ({ name, detail, why }: { name: ReactNode; detail?: ReactNode; why: string }) => (
  <Instrument name={name} detail={detail} idle hint={why} className="board-gone" />
);

/** What a figure or plot card draws now, and the key its figure's plots are known by: figure n of its script's latest
 *  run (live), or the copy it keeps (pinned); or why there is nothing (undefined while a pinned copy is read). */
export function figureSource(
  card: BoardCard,
  figures: readonly Figure[],
  pin: Pinned | null | undefined,
  file: string,
): { source: FigureSource; key: string; time: string } | { why: string } | undefined {
  if (card.pinned) {
    if (pin === undefined) return undefined;
    if (!pinFits(card, pin)) return { why: pinGone(card, file) };
    const p = pin as PinnedFigure;
    return { source: { pin: p }, key: `pin:${file}/${card.id}/${card.pinned}`, time: p.time };
  }
  const of = figureOf(card, figures);
  if ("why" in of) return of;
  const f = of.figure;
  return { source: { run: f.run, n: f.n, mime: f.mime }, key: `${f.run}/${f.n}`, time: f.time };
}

/** A figure or plot card. `plots`: the plots' titles of each figure read so far, by its key (`figureSource`). */
export const FigureFace = memo(function FigureFace({
  card,
  figures,
  pin,
  file,
  plots,
  onPlots,
}: {
  card: BoardCard;
  figures: Figure[];
  pin: Pinned | null | undefined;
  file: string;
  plots: Record<string, string[]>;
  onPlots: (key: string, titles: string[]) => void;
}) {
  const at = figureSource(card, figures, pin, file);
  const key = at && "key" in at ? at.key : "";
  const titles = key ? plots[key] : undefined;
  const reported = useCallback((t: string[]) => onPlots(key, t), [onPlots, key]);
  const script = baseName(card.script ?? "");
  const isPlot = card.kind === "plot";
  const title = isPlot && titles?.[(card.plot ?? 1) - 1];
  const name = title ? <TexText text={title} /> : cardName(card);
  const detail = isPlot ? plotOf(card, titles?.length) : script;
  const pinned = !!card.pinned;
  if (!at) return <Instrument name={name} detail={detail} value={<RunTime time={card.pinned ?? ""} pinned />} />;
  if ("why" in at) return <Gone name={name} detail={detail} why={at.why} />;
  if (isPlot && titles && (card.plot ?? 1) > titles.length)
    return (
      <Gone
        name={name}
        detail={detail}
        why={
          titles.length
            ? `Figure ${card.figure} of ${script} has ${titles.length === 1 ? "one plot" : `${titles.length} plots`} now, no plot ${card.plot}`
            : `Figure ${card.figure} of ${script} is a picture now, with no plots to show one of`
        }
      />
    );
  const label = `${title || cardName(card)} of ${script}`;
  return (
    <Instrument
      name={name}
      detail={detail}
      value={<RunTime time={at.time} pinned={pinned} />}
      className="board-figure"
      label={label}
    >
      <Suspense fallback={<Spinner size={12} />}>
        <BoardFigure source={at.source} plot={isPlot ? card.plot : undefined} label={label} onPlots={reported} />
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

/** A variable card: its latest value (live) or the one its run left (pinned), as a number, a small table or a small
 *  plot. */
export const VariableFace = memo(function VariableFace({
  card,
  variable: now,
  pin,
  file,
  place,
}: {
  card: BoardCard;
  variable: Variable | undefined;
  pin: Pinned | null | undefined;
  file: string;
  place: Placed;
}) {
  const read = useValues(card.pinned ? undefined : now);
  const name = cardName(card);
  if (card.pinned && pin === undefined) return <Instrument name={name} value={<RunTime time={card.pinned} pinned />} />;
  if (card.pinned && !pinFits(card, pin)) return <Gone name={name} why={pinGone(card, file)} />;
  const kept = card.pinned && pin?.kind === "variable" ? pin : null;
  const variable = kept ?? now;
  const vals = kept ? kept.values : read;
  if (!variable)
    return (
      <Gone
        name={name}
        why={`${name} is gone: cleared, or not made by the last run. Run the script that makes it (F5); the card fills again`}
      />
    );
  // the kit's variable faces take words only: the pin is said in them
  const detail = kept ? `${variable.type} · pinned ${runTime(kept.time)}` : variable.type;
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
