// client/state/session.ts without a browser: what the server's events do to the page's view of the session.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Run } from "../shared/types.ts";
import { appended, busyLines, running, SESSION, sessionReducer, type SessionAction } from "../client/state/session.ts";

const run = (id: string, more: Partial<Run> = {}): Run => ({
  id,
  kind: "file",
  source: "a.jl",
  line: 1,
  code: "x = 1\ny = 2",
  state: "queued",
  outputs: [],
  ...more,
});
const apply = (...actions: SessionAction[]) => actions.reduce(sessionReducer, SESSION);

test("a run comes queued, then runs, then is done: in its place, and its file's results with it", () => {
  const s1 = apply({ type: "run", run: run("r1") });
  assert.deepEqual(
    s1.runs.map((r) => r.state),
    ["queued"],
  );
  assert.ok(running(s1));
  assert.equal(busyLines(s1), undefined, "queued: no lines are busy yet");
  const s2 = sessionReducer(s1, { type: "run", run: run("r1", { state: "running", line: 3 }) });
  assert.deepEqual(busyLines(s2), { path: "a.jl", from: 3, to: 4 });
  assert.equal(s2.peekVersion, 0);
  const s3 = sessionReducer(s2, { type: "run", run: run("r1", { state: "done" }) });
  assert.equal(s3.runs.length, 1);
  assert.ok(!running(s3));
  assert.equal(s3.peekVersion, 1, "a finished run: the runtimes key asks again");
  assert.deepEqual(
    s3.results["a.jl"].map((r) => r.r.names),
    [["x"], ["y"]],
  );
});

test("the console run is never busy lines, and has no results", () => {
  const s = apply({ type: "run", run: run("c", { kind: "console", source: "console", state: "running" }) });
  assert.equal(busyLines(s), undefined);
  assert.deepEqual(sessionReducer(s, { type: "run", run: { ...s.runs[0], state: "done" } }).results, {});
});

test("output goes on in the run's last stream of its name; clc() clears the console and the run so far", () => {
  let s = apply(
    { type: "run", run: run("r0", { state: "done" }) },
    { type: "run", run: run("r1", { state: "running" }) },
  );
  s = sessionReducer(s, { type: "output", run: "r1", outputs: [{ type: "stream", name: "stdout", text: "a" }] });
  s = sessionReducer(s, {
    type: "output",
    run: "r1",
    outputs: [
      { type: "stream", name: "stdout", text: "b" },
      { type: "stream", name: "stderr", text: "c" },
    ],
  });
  assert.deepEqual(s.runs[1].outputs, [
    { type: "stream", name: "stdout", text: "ab" },
    { type: "stream", name: "stderr", text: "c" },
  ]);
  s = sessionReducer(s, { type: "clc", run: "r1" });
  assert.deepEqual(
    s.runs.map((r) => [r.id, r.outputs.length]),
    [["r1", 0]],
  );
});

test("the console keeps the newest 300 runs", () => {
  let s = SESSION;
  for (let i = 0; i < 302; i++) s = sessionReducer(s, { type: "run", run: run(`r${i}`) });
  assert.equal(s.runs.length, 300);
  assert.equal(s.runs[0].id, "r2");
});

test("the session's state: a step while it starts keeps the runtimes key as it is; settled, it asks again", () => {
  let s = apply({ type: "opened", state: "starting" });
  assert.equal(s.state, "starting");
  assert.equal(s.peekVersion, 0, "the page opening says nothing to the key");
  s = sessionReducer(s, { type: "session", state: "starting", detail: "Precompiling" });
  assert.deepEqual([s.state, s.detail, s.peekVersion], ["starting", "Precompiling", 0]);
  s = sessionReducer(s, { type: "session", state: "running" });
  assert.deepEqual([s.state, s.detail, s.peekVersion], ["running", undefined, 1]);
});

test("a start that failed is kept while the session stays stopped, from an event or as the page opens", () => {
  const failed = apply(
    { type: "session", state: "starting" },
    { type: "session", state: "stopped", error: "no backend" },
  );
  assert.equal(failed.error, "no backend");
  assert.equal(
    sessionReducer(failed, { type: "session", state: "starting" }).error,
    undefined,
    "Retry: starting again",
  );
  assert.equal(
    sessionReducer(failed, { type: "session", state: "stopped" }).error,
    undefined,
    "stopped for another reason",
  );
  assert.equal(apply({ type: "opened", state: "stopped", error: "no backend" }).error, "no backend");
  assert.equal(apply({ type: "opened", state: "running", error: "old" }).error, undefined);
});

test("the runs as the page opens, the variables, and a debug run's stop", () => {
  const s = apply(
    { type: "runs", runs: [run("r1", { state: "done" }), run("r2", { state: "failed", line: 2 })] },
    { type: "variables", variables: [{ name: "x", type: "Int64", summary: "1" }] },
    { type: "paused", paused: { run: "r3", source: "a.jl", reason: "breakpoint", line: 2, frames: [], locals: [] } },
  );
  assert.deepEqual(
    s.results["a.jl"].map((r) => r.r.line),
    [1],
    "a failed run clears its lines' results",
  );
  assert.equal(s.variables.length, 1);
  assert.equal(s.paused?.line, 2);
  assert.equal(sessionReducer(s, { type: "paused", paused: null }).paused, null);
});

test("appended leaves the outputs it was given as they were", () => {
  const was = [{ type: "stream" as const, name: "stdout", text: "a" }];
  assert.deepEqual(appended(was, [{ type: "stream", name: "stdout", text: "b" }]), [
    { type: "stream", name: "stdout", text: "ab" },
  ]);
  assert.deepEqual(was, [{ type: "stream", name: "stdout", text: "a" }]);
});
