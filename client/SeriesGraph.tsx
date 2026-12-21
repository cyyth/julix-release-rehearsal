import { padded } from "@paperboatlab/ui/results";
import { Plot2D, layersBounds } from "@paperboatlab/ui/plot";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SeriesValues } from "../shared/types.ts";
import { seriesLayerColor } from "./seriesColor.ts";
import { seriesLayers } from "./seriesPlot.ts";

export function SeriesGraph({ s, compact = false }: { s: SeriesValues; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pixels, setPixels] = useState(500);
  const [themeVersion, setThemeVersion] = useState(0);
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setThemeVersion((version) => version + 1));
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || s.t.length <= 100_000) return;
    const observer = new ResizeObserver(([entry]) => setPixels(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [s.t.length]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the theme observer invalidates these CSS-resolved colors
  const layers = useMemo(() => {
    const element = ref.current ?? document.documentElement;
    return seriesLayers(s, pixels, (i) => seriesLayerColor(i, element));
  }, [s, pixels, themeVersion]);
  const bounds = useMemo(() => layersBounds(layers, false), [layers]);
  const unit = s.meta?.unit || s.channels[0]?.unit;
  const events = s.meta?.events ?? [];
  return (
    <div ref={ref} className="series-graph">
      <div className="iplot">
        <Plot2D
          interactive={!compact}
          series={[]}
          layers={layers}
          axes={{
            grid: true,
            xlim: padded(bounds.x),
            ylim: padded(bounds.y),
            xlabel: compact ? undefined : { text: "t (s)" },
            ylabel: unit ? { text: unit } : undefined,
            legend: { show: s.channels.length > 1 },
          }}
        />
      </div>
      {events.length > 0 && <small>{events.map((e) => `${e.name} · ${Number(e.t)} s`).join("   ·   ")}</small>}
    </div>
  );
}
