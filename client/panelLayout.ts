// The window's layout: the Panels key's sketch, the side cards' widths and the script's minimum, and the panels'
// shown or hidden state as the page keeps it.
import type { PaneRect } from "@paperboatlab/ui";
import { PANELS, type PanelId } from "./commands.ts";

/** The window as the Panels key sketches it, by panel id (commands.ts PanelId; `e` the editor). */
export const LAYOUT: Record<string, PaneRect> = {
  l: [4, 4, 10, 36],
  e: [16, 4, 16, 26],
  f: [34, 4, 12, 26],
  b: [16, 32, 30, 8],
  r: [48, 4, 12, 36],
};
export const isHidden = (v: unknown): v is Record<PanelId, boolean> =>
  !!v && typeof v === "object" && PANELS.every((p) => typeof (v as Record<string, unknown>)[p.id] === "boolean");
export const FILES_W = 250,
  WORKSPACE_W = 300; // the side cards' widths (hidden, the kit's slim bar, SLIM_WIDTH)
// The script's minimum width: in a narrower window the side panels fold to their slim bars (the kit's usePanelFit),
// the Figure kept longest, then Files; what the row takes besides: the bay's edges and padding, the Split's gutter
export const SCRIPT_MIN = 320,
  ROW_FIXED = 2 + 3 * 14;
