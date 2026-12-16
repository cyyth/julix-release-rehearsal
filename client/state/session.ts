// What the page knows of the Julia session, as the server's events change it: the runs and what they printed, whether
// Julia is up, the variables, a debug run's stop and each file's inline results. Pure: the page's reducer
// (client/state/page.tsx) applies it, and test/sessionState.test.ts runs it without a browser.
import type { Output, Paused, Run, ServerEvent, SessionState, Variable } from "../../shared/types.ts";
import { applyRun, type Result } from "../results.ts";

export type SessionView = {
  /** This session's runs, newest last (the console). */
  runs: Run[];
  /** Whether Julia is up. */
  state: SessionState;
  /** What a starting session is doing (the run notch says precompiling). */
  detail?: string;
  /** Why the last start failed, while the session stays stopped: the console says Julia didn't start, not that it
   *  starts with the first run (the Mac QA, 2026-12-15). */
  error?: string;
  /** What Julia's package manager printed, when it is why: the console shows all of it. */
  log?: string;
  variables: Variable[];
  /** Where a debug run waits, while it does. */
  paused: Paused | null;
  /** Per file: what its lines made when they last ran. */
  results: Record<string, Result[]>;
  /** Goes up when the runtimes key should ask again (a run ended, the session settled). */
  peekVersion: number;
};

export const SESSION: SessionView = {
  runs: [],
  state: "stopped",
  variables: [],
  paused: null,
  results: {},
  peekVersion: 0,
};

export type SessionAction =
  | Extract<ServerEvent, { type: "run" | "clc" | "output" | "variables" | "session" }>
  /** The page opened: the session's state as the server says it (no event came yet). */
  | { type: "opened"; state: SessionState; detail?: string; error?: string; log?: string }
  /** The session's runs as the page opened (the console after a reload). */
  | { type: "runs"; runs: Run[] }
  /** A debug run stopped (or went on: null). */
  | { type: "paused"; paused: Paused | null };

/** The runs the console keeps. */
const KEEP = 300;

/** A run's outputs with the new ones after them: a stream goes on in the last one of its name, as the server keeps them. */
export function appended(outputs: Output[], more: Output[]): Output[] {
  const out = [...outputs];
  for (const o of more) {
    const last = out.at(-1);
    if (o.type === "stream" && last?.type === "stream" && last.name === o.name)
      out[out.length - 1] = { ...last, text: last.text + o.text };
    else out.push(o);
  }
  return out;
}

export function sessionReducer(s: SessionView, a: SessionAction): SessionView {
  switch (a.type) {
    case "run": {
      // a run new, or changed (queued, running, done): in its place; a finished one updates its file's results
      const r = a.run,
        i = s.runs.findIndex((x) => x.id === r.id);
      const runs = i < 0 ? [...s.runs, r].slice(-KEEP) : s.runs.map((x, j) => (j === i ? r : x));
      if (r.state !== "done" && r.state !== "failed") return { ...s, runs };
      return { ...s, runs, results: applyRun(s.results, r), peekVersion: s.peekVersion + 1 };
    }
    case "clc":
      // clc(): the console cleared, this run's output so far too
      return { ...s, runs: s.runs.filter((x) => x.id === a.run).map((x) => ({ ...x, outputs: [] })) };
    case "output":
      // what a run printed or showed since the last: added to the run's outputs
      return {
        ...s,
        runs: s.runs.map((x) => (x.id === a.run ? { ...x, outputs: appended(x.outputs, a.outputs) } : x)),
      };
    case "variables":
      return { ...s, variables: a.variables };
    case "session":
      return {
        ...s,
        state: a.state,
        detail: a.detail,
        error: a.state === "stopped" ? a.error : undefined,
        log: a.state === "stopped" ? a.log : undefined,
        peekVersion: a.detail ? s.peekVersion : s.peekVersion + 1,
      };
    case "opened":
      return {
        ...s,
        state: a.state,
        detail: a.detail ?? s.detail,
        error: a.state === "stopped" ? a.error : undefined,
        log: a.state === "stopped" ? a.log : undefined,
      };
    case "runs":
      return { ...s, runs: a.runs, results: a.runs.reduce(applyRun, {}) };
    case "paused":
      return { ...s, paused: a.paused };
  }
}

/** Whether a run is going or waiting. */
export const running = (s: SessionView) => s.runs.some((r) => r.state === "running" || r.state === "queued");

/** The run the session is on; queued ones wait behind it. */
export const runningNow = (s: SessionView) => s.runs.find((r) => r.state === "running");

/** The lines of a file the session is running (the editor marks them); none for the console. */
export function busyLines(s: SessionView) {
  const now = runningNow(s);
  return now && now.kind !== "console"
    ? { path: now.source, from: now.line, to: now.line + now.code.split("\n").length - 1 }
    : undefined;
}
