// Interactive multi-panel 2D/3D figure renderer on the stage.
// Drives @paperboatlab/ui/plot Plot2D (pan, box-zoom, wheel-zoom, hover readout, dual cursors A/B,
// linked axes, twinx) and @paperboatlab/ui/stage SceneView (OrbitControls, CAD viewCube,
// home reset, Persp/Iso, 3D grids & surface wireframes) while emitting ViewState for export.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Colorbar, paperClass, Plot2D, TexText, type PlotViewLimits, type PlotViewState } from "@paperboatlab/ui/plot";

/** One axis's view as the user left it (legacy kernel protocol `ViewAxisState`): 2D limits, or a 3D camera. */
export type ViewAxisState =
  | { index: number; limits: [number, number, number, number]; xgridvisible?: boolean; ygridvisible?: boolean }
  | {
      index: number;
      limits?: [number, number, number, number, number, number];
      azimuth: number;
      elevation: number;
      perspectiveness?: number;
      xgridvisible?: boolean;
      ygridvisible?: boolean;
      zgridvisible?: boolean;
    };
export type ViewState = { axes: ViewAxisState[] };
import {
  axis2dToPlotProps,
  type SceneAxis2D,
  type SceneBlock,
  type SceneGridBlock,
  type SceneLegend,
  type FigureScene,
} from "./scene.ts";
import { colorbarCellStyle, cssTracks, gapsOf, gridCells, type ColorbarPair } from "./layout.ts";
import { Axis3Cell } from "./Axis3Cell.tsx";

function LegendCell({ legend }: { legend: SceneLegend }) {
  const horiz = legend.orientation === "horizontal";
  const showBg = legend.backgroundcolor && legend.backgroundcolor !== "transparent";
  return (
    <div
      className={`fig-legend-cell${horiz ? " horiz" : ""}${legend.framevisible ? " framed" : ""}`}
      style={{
        background: showBg ? legend.backgroundcolor : undefined,
        borderColor: legend.framevisible && legend.framecolor !== "transparent" ? legend.framecolor : undefined,
      }}
    >
      {legend.title ? (
        <div className="fig-legend-title">
          <TexText text={legend.title} />
        </div>
      ) : null}
      <div className="fig-legend-items">
        {legend.entries.map((entry, idx) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: entries are the figure's, fixed in order; two may share a label
          <div className="fig-legend-entry" key={idx}>
            <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden>
              {entry.patch && (
                <rect
                  x="2"
                  y="2"
                  width="18"
                  height="8"
                  rx="1"
                  fill={entry.patch.color}
                  stroke={
                    entry.patch.strokecolor && entry.patch.strokecolor !== "transparent"
                      ? entry.patch.strokecolor
                      : undefined
                  }
                  strokeWidth={entry.patch.strokewidth ?? 1}
                />
              )}
              {entry.line && (
                <line
                  x1="1"
                  y1="6"
                  x2="21"
                  y2="6"
                  stroke={entry.line.color}
                  strokeWidth={Math.max(1, entry.line.linewidth ?? 1.5)}
                  strokeDasharray={
                    entry.line.linestyle === "dashed"
                      ? "5 3"
                      : entry.line.linestyle === "dotted"
                        ? "2 3"
                        : entry.line.linestyle === "dashdot"
                          ? "6 2 2 2"
                          : undefined
                  }
                />
              )}
              {entry.marker && (
                <circle
                  cx="11"
                  cy="6"
                  r="3"
                  fill={entry.marker.color}
                  stroke={
                    entry.marker.strokecolor && entry.marker.strokecolor !== "transparent"
                      ? entry.marker.strokecolor
                      : entry.marker.color
                  }
                  strokeWidth={entry.marker.strokewidth ?? 1}
                />
              )}
            </svg>
            <TexText text={entry.label} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Axis2DCell({
  ax,
  twinx,
  resetKey,
  linkedX,
  linkedY,
  onLinkX,
  onLinkY,
  onAxisViewChange,
}: {
  ax: SceneAxis2D;
  twinx?: SceneAxis2D;
  resetKey: number;
  linkedX?: [number, number];
  linkedY?: [number, number];
  onLinkX: (groupId: number, lim: [number, number] | null) => void;
  onLinkY: (groupId: number, lim: [number, number] | null) => void;
  onAxisViewChange: (patches: ViewAxisState[], modified: boolean) => void;
}) {
  const { layers, axes } = useMemo(() => axis2dToPlotProps(ax, twinx), [ax, twinx]);
  const lastViewKey = useRef("");
  const viewLimits = useMemo<PlotViewLimits | undefined>(() => {
    if (ax.linkX == null && ax.linkY == null) return undefined;
    const out: PlotViewLimits = {};
    if (ax.linkX != null) out.x = linkedX ?? null;
    if (ax.linkY != null) out.y = linkedY ?? null;
    return out;
  }, [ax.linkX, ax.linkY, linkedX, linkedY]);

  const handleViewChange = useCallback(
    (st: PlotViewState) => {
      const key = `${st.limits.join(",")}|${st.y2lim?.join(",") ?? ""}|${st.gridVisible}|${st.atHome}`;
      if (key === lastViewKey.current) return;
      lastViewKey.current = key;

      if (ax.linkX != null) onLinkX(ax.linkX, st.atHome ? null : [st.limits[0], st.limits[1]]);
      if (ax.linkY != null) onLinkY(ax.linkY, st.atHome ? null : [st.limits[2], st.limits[3]]);

      const patches: ViewAxisState[] = [
        {
          index: ax.index,
          limits: st.limits,
          xgridvisible: st.gridVisible,
          ygridvisible: st.gridVisible,
        },
      ];
      if (twinx) {
        patches.push({
          index: twinx.index,
          limits: [
            st.limits[0],
            st.limits[1],
            st.y2lim ? st.y2lim[0] : twinx.limits[2],
            st.y2lim ? st.y2lim[1] : twinx.limits[3],
          ],
        });
      }
      onAxisViewChange(patches, !st.atHome);
    },
    [ax.index, ax.linkX, ax.linkY, onAxisViewChange, onLinkX, onLinkY, twinx],
  );

  return (
    <div className="fig-axis-cell">
      <Plot2D
        key={`${ax.index}:${resetKey}`}
        series={[]}
        layers={layers}
        axes={axes}
        interactive
        viewLimits={viewLimits}
        onViewChange={handleViewChange}
      />
    </div>
  );
}

/** The default for a figure no one follows: one function, so the effect that resets the views runs once a figure,
 *  not after every draw (a new `() => {}` each render reset the state each time: a figure redrew all the time). */
const IGNORE_VIEW = () => {};

/** A JulixPlot figure, drawn: 2D axes on the kit's Plot2D, 3D axes on the stage, with its colour bars,
 *  legends and labels in the figure's own grid. `figureKey` names it; a new key starts from its scripted view. */
export function FigureView({
  figureKey,
  scene,
  label,
  resetSeq = 0,
  onViewStateChange = IGNORE_VIEW,
}: {
  figureKey: string;
  scene: FigureScene | null;
  label: string;
  resetSeq?: number;
  onViewStateChange?: (figureKey: string, state: ViewState | null, modified: boolean) => void;
}) {
  const [linkedX, setLinkedX] = useState<Record<number, [number, number]>>({});
  const [linkedY, setLinkedY] = useState<Record<number, [number, number]>>({});
  const axisStatesRef = useRef<Map<number, { patch: ViewAxisState; modified: boolean }>>(new Map());

  // biome-ignore lint/correctness/useExhaustiveDependencies: the linked axes are cleared when a reset is asked: resetSeq is the trigger
  useEffect(() => {
    setLinkedX({});
    setLinkedY({});
    axisStatesRef.current.clear();
    onViewStateChange(figureKey, null, false);
  }, [figureKey, resetSeq, onViewStateChange]);

  const handleLinkX = useCallback((groupId: number, lim: [number, number] | null) => {
    setLinkedX((prev) => {
      if (lim === null) {
        if (!(groupId in prev)) return prev;
        const next = { ...prev };
        delete next[groupId];
        return next;
      }
      const cur = prev[groupId];
      if (cur && cur[0] === lim[0] && cur[1] === lim[1]) return prev;
      return { ...prev, [groupId]: lim };
    });
  }, []);

  const handleLinkY = useCallback((groupId: number, lim: [number, number] | null) => {
    setLinkedY((prev) => {
      if (lim === null) {
        if (!(groupId in prev)) return prev;
        const next = { ...prev };
        delete next[groupId];
        return next;
      }
      const cur = prev[groupId];
      if (cur && cur[0] === lim[0] && cur[1] === lim[1]) return prev;
      return { ...prev, [groupId]: lim };
    });
  }, []);

  const handleAxisViewChange = useCallback(
    (patches: ViewAxisState[], modified: boolean) => {
      for (const patch of patches) {
        axisStatesRef.current.set(patch.index, { patch, modified });
      }
      const all = Array.from(axisStatesRef.current.values());
      const anyModified = all.some((x) => x.modified);
      onViewStateChange(figureKey, anyModified ? { axes: all.map((x) => x.patch) } : null, anyModified);
    },
    [figureKey, onViewStateChange],
  );

  if (!scene) {
    return (
      <div className="figure-stage">
        <span className="figure-wait">loading {label}…</span>
      </div>
    );
  }

  const paperBg = scene.background !== "transparent" ? scene.background : "#ffffff";
  const links: FigureLinks = {
    paperBg,
    resetSeq,
    linkedX,
    linkedY,
    onLinkX: handleLinkX,
    onLinkY: handleLinkY,
    onAxisViewChange: handleAxisViewChange,
  };
  return (
    <div className={`figure-interactive-stage ${paperClass(paperBg)}`} style={{ background: paperBg }}>
      <FigureGrid grid={scene.layout} id={figureKey} links={links} />
    </div>
  );
}

/** What every axis of a figure shares: the paper, the reset, the limits of linked axes, and where a view's change goes. */
type FigureLinks = {
  paperBg: string;
  resetSeq: number;
  linkedX: Record<number, [number, number]>;
  linkedY: Record<number, [number, number]>;
  onLinkX: (groupId: number, lim: [number, number] | null) => void;
  onLinkY: (groupId: number, lim: [number, number] | null) => void;
  onAxisViewChange: (patches: ViewAxisState[], modified: boolean) => void;
};

/** A grid of the figure's layout: each cell (layout.ts gridCells) in its rows and columns. `id` names it in the figure. */
function FigureGrid({ grid, id, links }: { grid: SceneGridBlock; id: string; links: FigureLinks }) {
  const { colGap, rowGap } = gapsOf(grid);
  return (
    <div
      className="fig-grid"
      style={{
        gridTemplateColumns: cssTracks(grid.cols),
        gridTemplateRows: cssTracks(grid.rows),
        columnGap: `${colGap}px`,
        rowGap: `${rowGap}px`,
      }}
    >
      {gridCells(grid).map((c) => {
        const key = `${id}:${c.key}`;
        const style: CSSProperties = {
          gridRow: `${c.area.row} / ${c.area.rowEnd}`,
          gridColumn: `${c.area.col} / ${c.area.colEnd}`,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        };
        if (c.kind === "stacked")
          return (
            <div key={key} className="fig-grid-cell stacked" style={{ ...style, position: "relative" }}>
              {c.blocks.map((b, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a cell's blocks are the figure's, fixed in order (the id is the same)
                <FigureBlock key={`${key}:${i}`} block={b} id={`${key}:${i}`} links={links} />
              ))}
            </div>
          );
        return (
          <div key={key} className="fig-grid-cell" style={style}>
            {c.kind === "twin" ? (
              <FigureBlock block={c.axis} id={`${key}:ax`} links={links} twin={c.twin} />
            ) : (
              <FigureBlock block={c.block} id={`${key}:0`} links={links} colorbar={c.colorbar} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** One block of the layout: an axis (with its twin), a 3D axis, a colour bar, a label, a legend, or a grid in it. */
function FigureBlock({
  block,
  id,
  links,
  twin,
  colorbar,
}: {
  block: SceneBlock;
  id: string;
  links: FigureLinks;
  twin?: SceneAxis2D;
  colorbar?: ColorbarPair;
}) {
  if (block.kind === "grid") return <FigureGrid grid={block} id={id} links={links} />;
  if (block.kind === "axis")
    return (
      <Axis2DCell
        ax={block}
        twinx={twin}
        resetKey={links.resetSeq}
        linkedX={block.linkX != null ? links.linkedX[block.linkX] : undefined}
        linkedY={block.linkY != null ? links.linkedY[block.linkY] : undefined}
        onLinkX={links.onLinkX}
        onLinkY={links.onLinkY}
        onAxisViewChange={links.onAxisViewChange}
      />
    );
  if (block.kind === "axis3")
    return (
      <Axis3Cell
        ax={block}
        background={links.paperBg}
        globalResetKey={links.resetSeq}
        onAxisViewChange={links.onAxisViewChange}
      />
    );
  if (block.kind === "colorbar")
    return (
      <div
        className={`fig-colorbar-cell${block.vertical ? " vert" : " horiz"}`}
        style={colorbarCellStyle(block, colorbar)}
      >
        <Colorbar
          range={block.limits}
          colormap={block.colormap}
          ticks={block.ticks}
          ticklabels={block.ticklabels}
          label={block.label || undefined}
          vertical={block.vertical}
          interpreter="tex"
        />
      </div>
    );
  if (block.kind === "label") {
    const rotated = Math.abs(Math.abs(block.rotation) - Math.PI / 2) < 0.25;
    return (
      <div
        className={`fig-label-cell${rotated ? " rotated" : ""}`}
        style={{
          fontSize: `${Math.max(11, Math.min(18, block.fontsize))}px`,
          fontWeight: block.bold ? 600 : 400,
          color: block.color && block.color !== "transparent" ? block.color : undefined,
        }}
      >
        <TexText text={block.text} />
      </div>
    );
  }
  if (block.kind === "legend") return <LegendCell legend={block} />;
  return null;
}
