// What a Board's card shows, in the kit's Instrument frame (@paperboatlab/ui/plot): a figure as the Figure pane draws
// it, on its own paper, or one plot of it (a plot card, after a split); a variable by what it holds: a number as a
// number, a vector or a matrix as a table of its values with its size and element type, a time series (JulixBase's)
// as a small graph over its times. A live card follows each run; a pinned one shows the copy of its
// run kept beside the Board, its caption saying which run (the pin and its time). A card with nothing to show keeps
// its frame, greyed and dashed, saying why (its variable or figure gone, its copy missing), and fills again when it
// comes back.
import { Icon, Spinner } from "@paperboatlab/ui";
import type { Placed } from "@paperboatlab/ui/board";
import { BoardGone } from "@paperboatlab/ui/board";
import { GraphInstrument, Instrument, TexText } from "@paperboatlab/ui/plot";
import { baseName } from "@paperboatlab/ui/workspace";
import { type CSSProperties, Suspense, lazy, memo, useCallback, useEffect, useState } from "react";
import { readVariable } from "../variableAccess.ts";
import { guestMode, type Figure, type Values, type Variable } from "../api.ts";
import { finiteSamples } from "../../shared/numbers.ts";
import { SeriesGraph } from "../SeriesGraph.tsx";
import { arraySize, ValuesTable } from "../ValuesTable.tsx";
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

/** What a figure or plot card draws now, and the key its figure's plots are known by: figure n of its script's latest
 *  run (live), or the copy it keeps (pinned); or why there is nothing (undefined while a pinned copy is read). */
export function figureSource(
  card: BoardCard,
  figures: readonly Figure[],
  pin: Pinned | null | undefined,
  file: string,
  hub = false,
): { source: FigureSource; key: string; time: string } | { why: string } | undefined {
  if (card.pinned) {
    if (pin === undefined) return undefined;
    if (!pinFits(card, pin)) return { why: pinGone(card, file, hub) };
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
  shownName,
  figures,
  pin,
  file,
  hub,
  plots,
  onPlots,
}: {
  card: BoardCard;
  /** The card's name as the Board shows it (told apart from a card of the same name). */
  shownName: string;
  figures: Figure[];
  pin: Pinned | null | undefined;
  file: string;
  hub?: boolean;
  plots: Record<string, string[]>;
  onPlots: (key: string, titles: string[]) => void;
}) {
  const at = figureSource(card, figures, pin, file, hub);
  const key = at && "key" in at ? at.key : "";
  const titles = key ? plots[key] : undefined;
  const reported = useCallback((t: string[]) => onPlots(key, t), [onPlots, key]);
  const script = baseName(card.script ?? "");
  const isPlot = card.kind === "plot";
  const title = isPlot && titles?.[(card.plot ?? 1) - 1];
  const name = title ? <TexText text={title} /> : shownName;
  const detail = isPlot ? plotOf(card, titles?.length) : script;
  const pinned = !!card.pinned;
  if (guestMode && pinned)
    return <BoardGone name={name} detail={detail} why="Pinned copies are available in desktop Julix." />;
  if (!at) return <Instrument name={name} detail={detail} value={<RunTime time={card.pinned ?? ""} pinned />} />;
  if ("why" in at) return <BoardGone name={name} detail={detail} why={at.why} />;
  if (isPlot && titles && (card.plot ?? 1) > titles.length)
    return (
      <BoardGone
        name={name}
        detail={detail}
        why={
          titles.length
            ? `Figure ${card.figure} of ${script} has ${titles.length === 1 ? "one plot" : `${titles.length} plots`} now, no plot ${card.plot}`
            : `Figure ${card.figure} of ${script} is a picture now, with no plots to show one of`
        }
      />
    );
  const label = `${title || shownName} of ${script}`;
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

/** Read on each fresh variable list. Editing samples can leave both the type and summary unchanged. */
function useValues(v: Variable | undefined, windowId?: string): Values | null | undefined {
  const [vals, setVals] = useState<Values | null | undefined>(undefined);
  useEffect(() => {
    if (!v) return setVals(undefined);
    let live = true;
    readVariable(v.name, windowId).then(
      (r) => live && setVals(r.value),
      () => live && setVals(null),
    );
    return () => {
      live = false;
    };
  }, [v, windowId]);
  return vals;
}

/** A variable card: its latest value (live) or the one its run left (pinned): a number, a vector's or a matrix's
 *  values (never a graph: a vector holds no times), or a time series as a small graph. */
export const VariableFace = memo(function VariableFace({
  card,
  variable: now,
  windowId,
  pin,
  file,
  hub,
  place,
}: {
  card: BoardCard;
  variable: Variable | undefined;
  windowId?: string;
  pin: Pinned | null | undefined;
  file: string;
  hub?: boolean;
  place: Placed;
}) {
  const read = useValues(card.pinned ? undefined : now, windowId);
  const name = cardName(card);
  if (guestMode && card.pinned) return <BoardGone name={name} why="Pinned copies are available in desktop Julix." />;
  if (card.pinned && pin === undefined) return <Instrument name={name} value={<RunTime time={card.pinned} pinned />} />;
  if (card.pinned && !pinFits(card, pin)) return <BoardGone name={name} why={pinGone(card, file, hub)} />;
  const kept = card.pinned && pin?.kind === "variable" ? pin : null;
  const variable = kept ?? now;
  const vals = kept ? kept.values : read;
  if (!variable)
    return (
      <BoardGone
        name={name}
        why={
          guestMode
            ? `No shared value for ${name}. The host must allow Julia and the script must define it.`
            : `${name} is gone: cleared, or not made by the last run. Run the script that makes it (F5); the card fills again`
        }
      />
    );
  // the kit's variable faces take words only: the pin is said in them
  const detail = kept ? `${variable.type} · pinned ${runTime(kept.time)}` : variable.type;
  const show = showOf(card, vals?.kind);
  if (show === "plot" && vals?.kind === "series") {
    if (vals.meta)
      return (
        <Instrument
          name={name}
          detail={`Series · ${vals.meta.interpolation}${kept ? ` · pinned ${runTime(kept.time)}` : ""}`}
          className="board-series"
          value={vals.meta.name}
        >
          <SeriesGraph s={vals} compact />
        </Instrument>
      );
    const units = new Set(vals.channels.map((c) => c.unit));
    return (
      <GraphInstrument
        name={name}
        detail={detail}
        unit={units.size === 1 ? vals.channels[0].unit : undefined}
        channels={vals.channels.map((c, i) => ({
          id: `${name}${i}`,
          label: c.label,
          unit: c.unit,
          buf: finiteSamples(vals.t, c.values),
        }))}
      />
    );
  }
  if (show === "table" && (vals?.kind === "vector" || vals?.kind === "matrix"))
    return (
      <Instrument
        name={name}
        detail={detail}
        value={arraySize(vals, variable.type)}
        className="display board-array"
        label={`${name}: ${arraySize(vals, variable.type)}`}
      >
        <ValuesTable
          vals={vals}
          type={variable.type}
          label={`${name}: its values by index`}
          rows={ROWS_BY_SIZE[place.size] ?? 50}
        />
      </Instrument>
    );
  // a number as Julia's `show` says it (the session's own text, or what the variable's summary says: a pin from before
  // that was kept has none): never the kit's four digits, nor a double that is not the value (2^53 + 1)
  const text = vals?.kind === "scalar" && vals.text !== undefined ? vals.text : variable.summary;
  return <ScalarFace name={name} detail={detail} text={text} />;
});

/** A number or any one value, large on its card as Julia prints it. The text is fitted to the card: its size shrinks
 *  with its length, and what still doesn't fit ends in an ellipsis (its title says all of it). */
function ScalarFace({ name, detail, text }: { name: string; detail: string; text: string }) {
  return (
    <Instrument name={name} detail={detail} className="display board-scalar">
      <span className="rd" style={{ "--chars": Math.max(4, text.length) * 0.62 } as CSSProperties}>
        <output title={text}>{text}</output>
      </span>
    </Instrument>
  );
}

/** The most rows a card's table shows, by its size: it scrolls inside the card to them, then says how many more. */
const ROWS_BY_SIZE: Record<string, number> = { compact: 50, normal: 100, large: 200, xlarge: 500 };
