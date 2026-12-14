// The Figure panel's Save (its header's key): where a figure goes by default, what the dialog's answer means, and a
// JulixPlot figure as the page drew it (PNG, its canvases). The file is written by Julix's server (POST
// /api/figure/save), never by Julia, so an example's figure saves too.

export type FigureFormat = "svg" | "png";

/** The file name a figure is offered under: its script's name and its number, e.g. `plot-figure-2`. */
export const figureStem = (source: string, n: number) =>
  `${(source.split(/[\\/]/).pop() || "console").replace(/\.jl$/i, "")}-figure-${n}`;

/** Where the dialog opens: the folder the user opened, or their documents folder for an example (read-only). */
export const saveFolder = (ws: { root: string; readOnly?: boolean } | null, documents: string) =>
  ws && !ws.readOnly ? ws.root : documents;

/** The dialog's answer as a path and format: its extension when the figure saves as that, the first format's added
 *  when it has none (or another), and a refusal when it names one the figure doesn't save as. */
export function saveTarget(
  chosen: string,
  formats: readonly FigureFormat[],
): { path: string; format: FigureFormat } | { refused: FigureFormat } {
  const ext = /\.([^./\\]+)$/.exec(chosen)?.[1].toLowerCase();
  if (ext === "svg" || ext === "png") return formats.includes(ext) ? { path: chosen, format: ext } : { refused: ext };
  return { path: `${chosen}.${formats[0]}`, format: formats[0] };
}

/** A JulixPlot figure as drawn on `stage`: its canvases composed where they sit, at their own resolution, on the
 *  figure's paper; `scale` < 1 for a preview. PNG as base64, or null before it is drawn. */
export function stagePng(stage: HTMLElement, scale?: number): string | null {
  const box = stage.getBoundingClientRect(),
    canvases = [...stage.querySelectorAll("canvas")];
  if (!box.width || !canvases.length) return null;
  // full size: as many pixels as the densest canvas has (a high-DPI screen's)
  const k =
    scale ??
    Math.max(
      1,
      ...canvases.map((c) => {
        const r = c.getBoundingClientRect();
        return r.width ? c.width / r.width : 1;
      }),
    );
  const out = document.createElement("canvas");
  out.width = Math.round(box.width * k);
  out.height = Math.round(box.height * k);
  const g = out.getContext("2d");
  if (!g) return null;
  g.fillStyle =
    getComputedStyle(stage.querySelector(".pb-paper-light, .pb-paper-dark, [style*=background]") ?? stage)
      .backgroundColor || "#fff";
  g.fillRect(0, 0, out.width, out.height);
  for (const c of canvases) {
    const r = c.getBoundingClientRect();
    if (r.width && r.height) g.drawImage(c, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
  }
  return out.toDataURL("image/png").slice("data:image/png;base64,".length);
}
