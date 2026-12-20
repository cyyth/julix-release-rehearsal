// The figure panel: the figure shown (the page's state: client/state/figures.ts), drawn by the figure code, which loads
// with the first figure shown (most of the bundle, none of the start); Reset view, Save and Clear figure in its head.
import { Key, Panel, Spinner, type usePanelFit } from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import { Suspense, lazy, useState } from "react";
import type { Figure } from "./api.ts";
import { HELP } from "./help.ts";
import { usePage } from "./state/page.tsx";
import { CLEAR_FIGURE } from "./commands.ts";
import { FIGURE } from "../shared/types.ts";

const FigurePane = lazy(() => import("./figure/Figure.tsx").then((m) => ({ default: m.Figure })));

/** What the window's panel fit gives the panel (the kit's usePanelFit: `fit.panel("f")`). */
type Fitted = ReturnType<ReturnType<typeof usePanelFit>["panel"]>;

export function FigurePanel({
  restricted,
  width,
  away,
  onSave,
  onClear,
  ...panel
}: Fitted & {
  restricted?: boolean;
  width: number;
  /** There is no figure to look at yet, or it was hidden: the pane is not there (no slim bar, no room). */
  away: boolean;
  /** Save the figure… (SVG or PNG). */
  onSave: (f: Figure) => void;
  /** Clear figure: the figure goes from the pane (and the Figures tab); the Boards' cards stay. */
  onClear: (f: Figure) => void;
}) {
  const { shown, list: figures } = usePage().state.figures;
  const shownFig = shown && figures.find((f) => f.run === shown.run && f.n === shown.n);
  const [resetSeq, setResetSeq] = useState(0);
  return (
    <Panel
      help={HELP.figure}
      name={shownFig ? `Figure ${shownFig.n}` : "Figure"}
      count={shownFig ? baseName(shownFig.source) : undefined}
      side="right"
      {...panel}
      icon="file-media"
      width={width}
      className={`figp${away ? " away" : ""}`}
      tools={
        shownFig && (
          <>
            {shownFig.mime === FIGURE && (
              <Key size="sm" kind="quiet" onClick={() => setResetSeq((n) => n + 1)} title="Back to the scripted view">
                Reset view
              </Key>
            )}
            <Key
              disabled={restricted}
              round
              size="sm"
              kind="quiet"
              icon="desktop-download"
              label="Save the figure… (SVG or PNG)"
              onClick={() => onSave(shownFig)}
            />
            <Key
              disabled={restricted}
              round
              size="sm"
              kind="quiet"
              icon="trash"
              label={`Clear figure (${CLEAR_FIGURE})`}
              onClick={() => onClear(shownFig)}
            />
          </>
        )
      }
    >
      <div className="fbody">
        {shownFig ? (
          <Suspense
            fallback={
              <p className="empty-state">
                <Spinner size={12} /> Drawing the figure…
              </p>
            }
          >
            <FigurePane
              f={shownFig}
              label={`Figure ${shownFig.n} of ${baseName(shownFig.source)}`}
              resetSeq={resetSeq}
            />
          </Suspense>
        ) : (
          <p className="empty-state">
            No figure yet. A JulixPlot figure appears here to pan, zoom and orbit; anything else your code shows as SVG
            or PNG appears as an image.
          </p>
        )}
      </div>
    </Panel>
  );
}
