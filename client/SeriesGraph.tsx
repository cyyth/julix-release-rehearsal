import { padded } from "@paperboatlab/ui/results";
import { Plot2D, layersBounds } from "@paperboatlab/ui/plot";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SeriesValues } from "../shared/types.ts";
import { seriesLayers } from "./seriesPlot.ts";

export function SeriesGraph({ s, compact = false }: { s: SeriesValues; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pixels, setPixels] = useState(500);
  useEffect(() => {
    const el = ref.current;
    if (!el || s.t.length <= 100_000) return;
    const observer = new ResizeObserver(([entry]) => setPixels(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [s.t.length]);
  const layers = useMemo(() => {
    const style = getComputedStyle(document.documentElement);
    return seriesLayers(s, pixels, (i) =>
      style.getPropertyValue(i < 0 ? "--text-muted" : `--series-${(i % 6) + 1}`).trim(),
    );
  }, [s, pixels]);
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
