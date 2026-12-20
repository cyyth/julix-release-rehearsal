// A figure or plot card's drawing (loaded with the figure code, when a Board first shows one): the figure as the Figure
// pane draws it, on its own paper, or only one of its plots (layout.ts onePlot). From the run's figure file (live), or
// from what the card keeps beside the Board (pinned). A figure's scene is read once and shared by the cards that show
// it; its plots' titles are handed back (`onPlots`) for the card's name and its ⋯ (Split into separate plots).
import { Spinner } from "@paperboatlab/ui";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api.ts";
import { FIGURE, FigureBoundary, readFigure } from "../figure/Figure.tsx";
import { FigureView } from "../figure/FigureView.tsx";
import { onePlot, plotsOf } from "../figure/layout.ts";
import type { FigureScene } from "../figure/scene.ts";
import type { PinnedFigure } from "../../shared/boards.ts";

/** Scenes read, by the figure file's address: a run's figure never changes once written. The newest few are kept. */
const scenes = new Map<string, Promise<FigureScene>>();
const KEEP = 48;
function sceneAt(url: string): Promise<FigureScene> {
  let s = scenes.get(url);
  if (!s) {
    s = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`the figure's file can't be read (${r.status})`);
        return r.json();
      })
      .then(readFigure);
    s.catch(() => scenes.delete(url));
    scenes.set(url, s);
    if (scenes.size > KEEP) scenes.delete(scenes.keys().next().value as string);
  }
  return s;
}

/** What a card draws: figure n of a run (live), or the copy a pinned card keeps. */
export type FigureSource = { run: string; n: number; mime: string } | { pin: PinnedFigure };

export function BoardFigure({
  source,
  plot,
  label,
  onPlots,
  liveUrl,
}: {
  liveUrl?: string;
  source: FigureSource;
  /** Only this plot of the figure (from 1); absent: the whole figure. */
  plot?: number;
  label: string;
  /** The figure's plots, by title, once its scene is read ([] for a picture: it has none to split). */
  onPlots?: (titles: string[]) => void;
}) {
  const pin = "pin" in source ? source.pin : null;
  const mime = pin ? pin.mime : (source as { mime: string }).mime;
  const url = pin ? null : (liveUrl ?? api.figure(source as { run: string; n: number }));
  const [scene, setScene] = useState<FigureScene | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    if (mime !== FIGURE) {
      setScene(null);
      onPlots?.([]);
      return;
    }
    if (pin) {
      try {
        setScene(readFigure(pin.scene ?? {}));
      } catch (e) {
        setError(String((e as Error).message ?? e));
      }
      return;
    }
    let live = true;
    setScene(null);
    sceneAt(url as string).then(
      (s) => live && setScene(s),
      (e) => live && setError(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [url, pin, mime, onPlots]);
  const titles = useMemo(() => (scene ? plotsOf(scene.layout).map((p) => p.title) : null), [scene]);
  useEffect(() => {
    if (titles) onPlots?.(titles);
  }, [titles, onPlots]);
  const drawn = useMemo(() => (scene && plot ? onePlot(scene, plot) : scene), [scene, plot]);

  if (mime !== FIGURE)
    return (
      <div className="screen">
        <img src={pin ? `data:${pin.mime};base64,${pin.picture ?? ""}` : (url as string)} alt={label} />
      </div>
    );
  if (error) return <p className="instrument-hint">This figure couldn't be read: {error}</p>;
  if (!scene) return <Spinner size={12} />;
  if (!drawn) return null; // no such plot now: the card says why
  const key = `${pin ? `pin:${pin.run}` : url}#${plot ?? 0}`;
  return (
    <div className="figstage">
      <FigureBoundary key={key}>
        <FigureView figureKey={key} scene={drawn} label={label} resetSeq={0} />
      </FigureBoundary>
    </div>
  );
}
