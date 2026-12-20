// The run notch (#95): Julix's runner in the middle bay's bottom edge, on the kit's Notch and NotchKey as Simplicial's
// run player is. At rest the session as its key visual (notchState.ts `peekOf`). Open (hover, focus or its key, Kernel ›
// Run controls or Ctrl ., a script's run starting, a debug run pausing): Run the script, Run cell, Interrupt, Restart,
// the runtime and the last run; a debug run's keys while one goes (Continue, Step over, in, out, Stop and the line it
// waits at; Pause while it runs on). Nothing sits on that edge to avoid.
import {
  DEBUG_KEYS,
  describe,
  Key,
  Notch,
  NotchChip,
  NotchError,
  NotchSep,
  NotchTime,
  useTicker,
  type NotchHandle,
} from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import type { ReactNode, Ref } from "react";
import type { DebugCommand, Paused, Run } from "./api.ts";
import { HELP } from "./help.ts";
import { errorLine, errorText, lastRun, peekOf, seconds, stopped, type Session } from "./notchState.ts";

export type RunNotchProps = {
  guest?: import("./guest.tsx").Guest;
  session: Session;
  /** What a starting session is doing ("Precompiling JulixPlot", Pkg's latest line). */
  detail?: string;
  runs: Run[];
  paused: Paused | null;
  debugging: boolean;
  /** The open script, when it is one that runs. */
  script: string | null;
  /** The runtime the session runs ("julia 1.11.9"). */
  runtime?: string;
  onRun: () => void;
  onCell: () => void;
  onInterrupt: () => void;
  onRestart: () => void;
  onRuntimes: () => void;
  onDebug: (c: DebugCommand) => void;
  /** Shows a line of a script (where an error came from). */
  onLine: (path: string, line: number) => void;
  /** For Kernel › Run controls (Ctrl ., the page's registry): opens it with focus in, or closes it. */
  handle?: Ref<NotchHandle>;
  /** Held by the page, so one dock keeps its state across the views it is drawn in (julix#277). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

/** What a narrow room drops, in turn (the kit's Notch `drops`): the runtime and the last run, then the keys' words, then
 *  the line and its time, with the keys the kit's small ones, close together, so every key stays in view. */
const DROPS = ["wide", "words", "tight"];

const Time = ({ ms }: { ms: number }) => {
  const [t, u] = seconds(ms);
  return (
    <>
      {t}
      <i> {u}</i>
    </>
  );
};

export function RunNotch(p: RunNotchProps) {
  const going = p.runs.find((r) => r.state === "running");
  const now = useTicker(!!going && !p.paused);
  const peek = peekOf({ session: p.session, detail: p.detail, runs: p.runs, paused: p.paused, now });
  const last = lastRun(p.runs);
  // it opens as a script's run starts and as a debug run stops at a line; a console line leaves it closed (it would
  // cover the line being typed)
  const lead = p.runs.findLast((r) => r.kind !== "console" && r.state !== "queued")?.id;
  const openOn = p.paused ? `${p.paused.run}:${p.paused.line}:${p.paused.frames.length}` : lead;
  const sep = <NotchSep />,
    wideSep = <NotchSep className="rn-wide" />; // rn-wide: gone with what follows it in a narrow room
  const runtime = p.guest ? (
    <span className="rn-wide">{p.guest.runtime.runs ? "Shared Julia" : "Edit only"}</span>
  ) : (
    <NotchChip className="rn-rt rn-wide" title="The Julia session's runtime: Manage runtimes…" onClick={p.onRuntimes}>
      <span className={`rn-dot${p.session === "starting" ? " busy" : p.session === "stopped" ? " off" : ""}`} />
      {p.runtime ?? "julia"}
      {p.session === "starting" && <i> · {p.detail ?? "starting"}</i>}
    </NotchChip>
  );
  let keys: ReactNode;
  if (p.guest) {
    const guest = p.guest,
      own = guest.runtime.runs?.find((t) => t.mine && t.cancellable);
    keys = (
      <>
        <Key kind="primary" icon="play" disabled={!guest.ready} title={guest.reason} onClick={p.onRun}>
          Run
        </Key>
        {sep}
        <Key
          kind="quiet"
          round
          icon="debug-stop"
          disabled={!own}
          label="Cancel my run"
          onClick={() => own && guest.cancel(own.id)}
        />
        {wideSep}
        {runtime}
      </>
    );
  } else if (p.debugging) {
    const step = (
      label: string,
      icon: "debug-step-over" | "debug-step-into" | "debug-step-out",
      c: DebugCommand,
      k: string,
    ) => (
      <Key kind="quiet" round icon={icon} label={`${label} (${k})`} disabled={!p.paused} onClick={() => p.onDebug(c)} />
    );
    keys = (
      <>
        {p.paused ? (
          <Key
            kind="primary"
            icon="debug-continue"
            title={`Continue (${DEBUG_KEYS.continue})`}
            onClick={() => p.onDebug("continue")}
          >
            <span className="rn-word">Continue</span>
          </Key>
        ) : (
          <Key
            kind="primary"
            icon="debug-pause"
            title={`Pause (${DEBUG_KEYS.pause})`}
            onClick={() => p.onDebug("pause")}
          >
            <span className="rn-word">Pause</span>
          </Key>
        )}
        {step("Step over", "debug-step-over", "over", DEBUG_KEYS.over)}
        {step("Step in", "debug-step-into", "into", DEBUG_KEYS.into)}
        {step("Step out", "debug-step-out", "out", DEBUG_KEYS.out)}
        <Key
          kind="quiet"
          round
          icon="debug-stop"
          label={`Stop debugging (${DEBUG_KEYS.stop})`}
          onClick={() => p.onDebug("stop")}
        />
        <NotchSep className="rn-line" />
        {p.paused ? (
          <NotchTime className="rn-at rn-line">
            {baseName(p.paused.source)}:{p.paused.line}
            {p.paused.frames[0] && <i> · in {p.paused.frames[0].name}</i>}
          </NotchTime>
        ) : (
          <NotchTime className="rn-time rn-line">
            {going?.started ? <Time ms={now - Date.parse(going.started)} /> : "starting"}
          </NotchTime>
        )}
      </>
    );
  } else if (going) {
    keys = (
      <>
        <Key kind="primary" icon="debug-stop" title="Interrupt (Ctrl C in the console)" onClick={p.onInterrupt}>
          <span className="rn-word">Interrupt</span>
        </Key>
        <NotchTime className="rn-time">
          <Time ms={now - Date.parse(going.started ?? "")} />
          <i className="rn-wide"> · {going.kind === "console" ? "console" : baseName(going.source)}</i>
        </NotchTime>
        {sep}
        <Key kind="quiet" round icon="debug-restart" label="Restart the Julia session" onClick={p.onRestart} />
        {wideSep}
        {runtime}
      </>
    );
  } else {
    const failed = last?.state === "failed" && !stopped(last),
      line = failed ? errorLine(last) : undefined;
    keys = (
      <>
        <Key
          kind="primary"
          icon="play"
          disabled={!p.script}
          title={
            p.script
              ? `Run ${baseName(p.script)} (F5)${p.session === "starting" ? ": it waits for Julia" : ""}`
              : "Open a .jl script to run it"
          }
          onClick={p.onRun}
        >
          <span className="rn-word">Run</span>
          {p.script && <span className="runwhat rn-word">{baseName(p.script)}</span>}
        </Key>
        <Key
          kind="quiet"
          icon="play"
          disabled={!p.script}
          title={`Run the selection, or the cell at the cursor (${describe("Ctrl Enter")})`}
          onClick={p.onCell}
        >
          <span className="rn-word">Run cell</span>
        </Key>
        {sep}
        <Key kind="quiet" round icon="debug-pause" label="Interrupt (nothing is running)" disabled />
        <Key kind="quiet" round icon="debug-restart" label="Restart the Julia session" onClick={p.onRestart} />
        {failed ? sep : wideSep}
        {runtime}
        {failed ? (
          <NotchError
            className="rn-err"
            title={errorText(last)}
            disabled={!line}
            onClick={() => line && p.onLine(last.source, line)}
          >
            {line ? `line ${line}: ` : ""}
            {errorText(last)}
          </NotchError>
        ) : (
          last && (
            <NotchTime className="rn-time rn-wide">
              {stopped(last) ? "stopped at " : "last run "}
              <Time ms={last.ms ?? 0} />
            </NotchTime>
          )
        )}
      </>
    );
  }
  return (
    <Notch
      help={HELP["run-notch"]}
      label="Run controls"
      shortcut={null}
      keys="Ctrl ."
      handle={p.handle}
      open={p.open}
      onOpenChange={p.onOpenChange}
      openOn={openOn}
      peek={p.guest && !p.guest.runtime.runs ? { text: "Edit only" } : peek}
      drops={DROPS}
    >
      <span className="run-notch">{keys}</span>
    </Notch>
  );
}
