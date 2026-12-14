// One 3D axis of a figure, on the stage (the kit's SceneView): orbit, zoom, pan, the view cube, Persp or Iso, the grid,
// a picked point's coordinates, and the reset; each change of view goes out as the axis's ViewAxisState.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatCoord, paperClass, TexText } from "@paperboatlab/ui/plot";
import { SceneView, type SceneCameraState, type ScenePlotPick } from "@paperboatlab/ui/stage";
import type { ViewAxisState } from "./FigureView.tsx";
import { angleText, axis3HomeView, axis3View, type Projection } from "./axis3.ts";
import { axis3CameraFor, axis3ToSceneData, cameraToAzEl, sceneYUpToXYZ, type SceneAxis3D } from "./scene.ts";

/** A CSS colour laid over `under`, as the one opaque hex three.js reads (the dark paper's grid has alpha). */
function opaque(color: string, under: string): string {
  const g = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", {
    willReadFrequently: true,
  });
  if (!g) return color;
  g.fillStyle = under;
  g.fillRect(0, 0, 1, 1);
  g.fillStyle = color;
  g.fillRect(0, 0, 1, 1);
  const [r, gr, b] = g.getImageData(0, 0, 1, 1).data;
  return `#${((1 << 24) | (r << 16) | (gr << 8) | b).toString(16).slice(1)}`;
}

/** The axis's view as the user moves it: the camera (its angles written straight into the foot, not redrawn),
 *  Persp or Iso, the grid, a picked point, the reset; each change goes out through `onAxisViewChange`. */
function useAxis3View(
  ax: SceneAxis3D,
  globalResetKey: number,
  onAxisViewChange: (patches: ViewAxisState[], modified: boolean) => void,
) {
  const homeCam = useMemo(() => axis3CameraFor(ax), [ax]);
  const initialGrid = ax.xgridvisible || ax.ygridvisible || ax.zgridvisible;
  const [projection, setProjection] = useState<Projection>(homeCam.projection);
  const [grid, setGrid] = useState(initialGrid);
  const [localReset, setLocalReset] = useState(0);
  const [picked3d, setPicked3d] = useState<{ scene: [number, number, number]; data: [number, number, number] } | null>(
    null,
  );
  const angleTextRef = useRef<HTMLSpanElement>(null);
  const lastCamRef = useRef<SceneCameraState>({ eye: homeCam.eye, target: homeCam.target });

  // biome-ignore lint/correctness/useExhaustiveDependencies: the home camera is set again when a reset is asked (the reset keys are the triggers)
  useEffect(() => {
    setProjection(homeCam.projection);
    setGrid(initialGrid);
    setPicked3d(null);
    lastCamRef.current = { eye: homeCam.eye, target: homeCam.target };
    if (angleTextRef.current) angleTextRef.current.textContent = angleText(ax.azimuth, ax.elevation);
  }, [ax.azimuth, ax.elevation, globalResetKey, homeCam, initialGrid, localReset]);

  const emitState = useCallback(
    (cam: SceneCameraState, proj: Projection, grd: boolean) => {
      const { patch, modified } = axis3View(ax, homeCam, initialGrid, cam, proj, grd);
      onAxisViewChange([patch], modified);
    },
    [ax, homeCam, initialGrid, onAxisViewChange],
  );

  const handleCameraChange = useCallback(
    (cam: SceneCameraState) => {
      lastCamRef.current = cam;
      if (angleTextRef.current) {
        const { azimuth, elevation } = cameraToAzEl(cam.eye, cam.target);
        angleTextRef.current.textContent = angleText(azimuth, elevation);
      }
      emitState(cam, projection, grid);
    },
    [emitState, grid, projection],
  );

  const toggleProj = () => {
    const next = projection === "persp" ? "iso" : "persp";
    setProjection(next);
    emitState(lastCamRef.current, next, grid);
  };
  const toggleGrid = () => {
    const next = !grid;
    setGrid(next);
    emitState(lastCamRef.current, projection, next);
  };
  const reset3d = () => {
    setPicked3d(null);
    setLocalReset((n) => n + 1);
    onAxisViewChange([axis3HomeView(ax, initialGrid)], false);
  };
  const handlePlotPick = useCallback(
    (pick: ScenePlotPick | null) => {
      if (!pick) {
        setPicked3d(null);
        return;
      }
      setPicked3d({
        scene: pick.point,
        data: sceneYUpToXYZ(pick.point, ax.limits, ax.half),
      });
    },
    [ax.limits, ax.half],
  );
  return {
    homeCam,
    projection,
    grid,
    localReset,
    picked3d,
    clearPick: () => setPicked3d(null),
    angleTextRef,
    handleCameraChange,
    handlePlotPick,
    toggleProj,
    toggleGrid,
    reset3d,
  };
}

/** The axis's foot: Persp or Iso, Grid and the reset; a picked point's coordinates, else the camera's angles; the keys'
 *  help on hover. */
function Axis3Foot({
  projection,
  grid,
  picked,
  angleRef,
  onProjection,
  onGrid,
  onReset,
  onClearPick,
}: {
  projection: Projection;
  grid: boolean;
  /** A picked point, in the data's x, y and z. */
  picked: [number, number, number] | null;
  /** The angles' place, which the camera writes into as it moves. */
  angleRef: RefObject<HTMLSpanElement | null>;
  onProjection: () => void;
  onGrid: () => void;
  onReset: () => void;
  onClearPick: () => void;
}) {
  return (
    <div className="pb-plot2d-foot fig-ax3-foot">
      <div className="fig-ax3-tools">
        <button
          type="button"
          className={`pb-plot2d-btn${projection === "iso" ? " on" : ""}`}
          onClick={onProjection}
          title="Toggle perspective / orthographic projection"
        >
          {projection === "iso" ? "Iso" : "Persp"}
        </button>
        <button
          type="button"
          className={`pb-plot2d-btn${grid ? " on" : ""}`}
          onClick={onGrid}
          title="Toggle 3D grid lines"
        >
          Grid
        </button>
        <button type="button" className="pb-plot2d-btn" onClick={onReset} title="Reset 3D camera">
          ⌂
        </button>
      </div>
      <div className={`pb-plot2d-readout${picked ? " pinned" : ""}`}>
        {picked ? (
          <span className="fig-ax3-pick">
            <i className="pb-plot2d-pin-dot" aria-hidden />
            <span>x={formatCoord(picked[0])}</span>
            <span>y={formatCoord(picked[1])}</span>
            <span>z={formatCoord(picked[2])}</span>
            <button
              type="button"
              className="pb-plot2d-pin-clear"
              title="Clear picked 3D point"
              aria-label="Clear picked 3D point"
              onClick={onClearPick}
            >
              ×
            </button>
          </span>
        ) : null}
        <span className="fig-ax3-angles" ref={angleRef} hidden={Boolean(picked)} />
        <span className="pb-plot2d-help-tag" role="img" aria-label="3D controls help">
          ?
        </span>
      </div>
      <div className="pb-plot2d-help" role="note">
        drag orbit · wheel zoom · right-drag pan · click pick · cube snap
      </div>
    </div>
  );
}

export function Axis3Cell({
  ax,
  background,
  globalResetKey,
  onAxisViewChange,
}: {
  ax: SceneAxis3D;
  background: string;
  globalResetKey: number;
  onAxisViewChange: (patches: ViewAxisState[], modified: boolean) => void;
}) {
  const {
    homeCam,
    projection,
    grid,
    localReset,
    picked3d,
    clearPick,
    angleTextRef,
    handleCameraChange,
    handlePlotPick,
    toggleProj,
    toggleGrid,
    reset3d,
  } = useAxis3View(ax, globalResetKey, onAxisViewChange);

  const bgColor = ax.backgroundcolor !== "transparent" ? ax.backgroundcolor : background;
  const stageBg = bgColor !== "transparent" ? bgColor : "#ffffff";
  // the axis's ink and grid are its paper's (--paper-ink, --paper-grid under .pb-paper-*), as Plot2D's
  const stageRef = useRef<HTMLDivElement>(null);
  const [paper, setPaper] = useState<{ ink: string; grid: string } | null>(null);
  useLayoutEffect(() => {
    if (!stageRef.current) return;
    const css = getComputedStyle(stageRef.current);
    setPaper({
      ink: css.getPropertyValue("--paper-ink").trim(),
      grid: opaque(css.getPropertyValue("--paper-grid").trim(), stageBg),
    });
  }, [stageBg]);
  const sceneData = useMemo(() => paper && axis3ToSceneData(ax, grid, paper), [ax, grid, paper]);
  const viewSpec = useMemo(
    () => ({
      mode: "3d" as const,
      camera: { fov: homeCam.fov, eye: homeCam.eye, target: homeCam.target },
    }),
    [homeCam],
  );

  return (
    <div className="fig-ax3-cell">
      {ax.title ? (
        <div className="fig-ax3-title">
          <TexText text={ax.title} />
        </div>
      ) : null}
      <div ref={stageRef} className={`fig-ax3-stage ${paperClass(stageBg)}`}>
        {sceneData && (
          <div className="scene-wrap">
            <SceneView
              key={`${ax.index}:${globalResetKey}:${localReset}`}
              entities={{}}
              view={viewSpec}
              grid={grid}
              projection={projection}
              cube="compact"
              floorGrid={false}
              axes={false}
              background={stageBg}
              labels={sceneData.labels}
              plots={sceneData.layers}
              pickedPoint={picked3d?.scene ?? null}
              onCameraChange={handleCameraChange}
              onPlotPick={handlePlotPick}
            />
          </div>
        )}
      </div>
      <Axis3Foot
        projection={projection}
        grid={grid}
        picked={picked3d?.data ?? null}
        angleRef={angleTextRef}
        onProjection={toggleProj}
        onGrid={toggleGrid}
        onReset={reset3d}
        onClearPick={clearPick}
      />
    </div>
  );
}
