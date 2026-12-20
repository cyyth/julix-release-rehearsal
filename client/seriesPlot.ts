import type { Plot2DLayer } from "@paperboatlab/ui/plot";
import { toNumbers, toNumber } from "../shared/numbers.ts";
import { SERIES_CHANNELS } from "../shared/series.ts";
import type { SeriesValues } from "../shared/types.ts";

/** Thin long traces in time buckets, retaining the two extrema in sample order, gaps and both endpoints.
 * Only drawing uses this copy. The Samples editor and Board writer use the originals. */
export function screenSamples(t: number[], v: number[], pixels: number) {
  if (t.length <= 100_000) return { x: t, y: v };
  const x: number[] = [],
    y: number[] = [];
  const keep = (i: number) => {
    x.push(t[i]);
    y.push(v[i]);
  };
  const span = t[t.length - 1] - t[0];
  const count = Math.max(1, Math.min(20000, Math.floor(pixels)));
  const bucket = (i: number) => Math.floor(count * (span > 0 ? (t[i] - t[0]) / span : i / t.length));
  keep(0);
  for (let i = 1; i < t.length - 1; ) {
    const b = bucket(i);
    let min = -1,
      max = -1,
      gap = -1;
    do {
      if (!Number.isFinite(v[i])) gap = i;
      else {
        if (min < 0 || v[i] < v[min]) min = i;
        if (max < 0 || v[i] > v[max]) max = i;
      }
      i++;
    } while (i < t.length - 1 && bucket(i) === b);
    for (const j of new Set([min, max, gap].sort((a, b) => a - b))) if (j >= 0) keep(j);
  }
  keep(t.length - 1);
  return { x, y };
}

/** Plot2D draws a stairs layer through its supplied vertices, including both ends of each riser. */
export function seriesLayers(s: SeriesValues, pixels: number, ink: (i: number) => string): Plot2DLayer[] {
  const t = toNumbers(s.t);
  const layers: Plot2DLayer[] = s.channels.slice(0, SERIES_CHANNELS).map((ch, i) => {
    const points = screenSamples(t, toNumbers(ch.values), pixels);
    const base = { label: ch.label, color: ink(i), linestyle: i < 6 ? "solid" : i < 12 ? "dashed" : "dotted" } as const;
    if (s.meta?.interpolation === "hold") {
      const x: number[] = [],
        y: number[] = [];
      points.x.forEach((time, k) => {
        if (k) {
          x.push(time);
          y.push(points.y[k - 1]);
        }
        x.push(time);
        y.push(points.y[k]);
      });
      return { ...base, kind: "stairs", x, y };
    }
    return { ...base, ...points, kind: s.meta?.interpolation === "none" ? "scatter" : "lines", markersize: 4 };
  });
  const events = s.meta?.events ?? [];
  if (events.length)
    layers.push({
      kind: "vlines",
      values: events.map((e) => toNumber(e.t)),
      min: [],
      max: [],
      linestyle: "dashed",
      color: ink(-1),
    });
  return layers;
}
