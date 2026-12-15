// client/state/figures.ts and the page's reducer without a browser: which figure the figure pane shows as runs end,
// the list comes and one is chosen; and the starting toast's steps (client/state/starting.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Figure, Run } from "../shared/types.ts";
import { FIGURES, figuresReducer, lastFigure, type FiguresAction } from "../client/state/figures.ts";
import { startingStep } from "../client/state/starting.ts";
import { bundled } from "./bundle.ts";

type PageModule = typeof import("../client/state/page.tsx");
const { firstPage, pageReducer } = await bundled<PageModule>("client/state/page.tsx");

const run = (state: Run["state"], outputs: Run["outputs"] = []): Run => ({
  id: "r1",
  kind: "file",
  source: "a.jl",
  line: 1,
  code: "plot(x)",
  state,
  outputs,
});
const fig = (r: string, n: number): Figure => ({
  run: r,
  n,
  mime: "image/png",
  source: "a.jl",
  kind: "file",
  time: "",
});
const apply = (...actions: FiguresAction[]) => actions.reduce(figuresReducer, FIGURES);
const figures2 = [
  { type: "figure", n: 1, mime: "image/png" },
  { type: "stream", name: "stdout", text: "ok" },
  { type: "figure", n: 2, mime: "image/png" },
] as const;

test("a run that ended with figures: its last one; running, or none made: nothing", () => {
  assert.deepEqual(lastFigure(run("done", [...figures2])), { run: "r1", n: 2 });
  assert.deepEqual(lastFigure(run("failed", [figures2[0]])), { run: "r1", n: 1 });
  assert.equal(lastFigure(run("running", [...figures2])), null);
  assert.equal(lastFigure(run("done", [figures2[1]])), null);
});

test("the list read: the first figure shows when none did, the one shown stays while the list has it", () => {
  const s = apply({ type: "figures/list", list: [fig("r0", 1), fig("r0", 2)] });
  assert.deepEqual(s.shown, { run: "r0", n: 1 });
  assert.equal(apply({ type: "figures/list", list: [] }).shown, null);
  const t = figuresReducer(s, { type: "figures/list", list: [fig("r0", 1), fig("r9", 1)] });
  assert.deepEqual(t.shown, { run: "r0", n: 1 });
  assert.deepEqual(t.list, [fig("r0", 1), fig("r9", 1)]);
});

test("one chosen shows; a run's last figure shows over it; a run without one leaves it", () => {
  const s = apply({ type: "figures/show", shown: { run: "r0", n: 3 } });
  assert.deepEqual(s.shown, { run: "r0", n: 3 });
  assert.equal(figuresReducer(s, { type: "run", run: run("done") }), s);
  assert.deepEqual(figuresReducer(s, { type: "run", run: run("done", [...figures2]) }).shown, { run: "r1", n: 2 });
});

test("the page: a run goes to the session and the figures; the parts left alone stay the same objects", () => {
  const p = firstPage();
  const q = pageReducer(p, { type: "run", run: run("done", [...figures2]) });
  assert.equal(q.session.runs.length, 1);
  assert.deepEqual(q.figures.shown, { run: "r1", n: 2 });
  assert.equal(q.tabs, p.tabs);
  const r = pageReducer(q, { type: "figures/show", shown: { run: "r1", n: 1 } });
  assert.equal(r.session, q.session);
  assert.deepEqual(r.figures.shown, { run: "r1", n: 1 });
  const v = pageReducer(r, { type: "variables", variables: [] });
  assert.equal(v.figures, r.figures);
});

test("the starting toast: opens, says Pkg's step, ends ready or stopped; a failure offers Retry", () => {
  assert.deepEqual(startingStep({ type: "session", state: "starting" }, false), {
    step: "open",
    said: { id: "julix.msg.julia-starting" },
  });
  assert.deepEqual(startingStep({ type: "session", state: "starting", detail: "Precompiling" }, false), {
    step: "open",
    said: { id: "julix.msg.julia-preparing", vars: { step: "Precompiling" } },
  });
  assert.deepEqual(startingStep({ type: "session", state: "starting", detail: "Precompiling" }, true), {
    step: "update",
    said: { id: "julix.msg.julia-preparing", vars: { step: "Precompiling" } },
  });
  assert.equal(startingStep({ type: "session", state: "starting" }, true), null, "up already: no new word");
  assert.deepEqual(startingStep({ type: "session", state: "running" }, true), {
    step: "close",
    said: { id: "julix.msg.julia-ready" },
  });
  assert.equal(startingStep({ type: "session", state: "running" }, false), null);
  assert.deepEqual(startingStep({ type: "session", state: "stopped", error: "no julia" }, false), {
    step: "failed",
    error: "no julia",
  });
  assert.deepEqual(startingStep({ type: "session", state: "stopped" }, true), {
    step: "close",
    said: { id: "julix.msg.julia-stopped" },
  });
  assert.equal(startingStep({ type: "session", state: "stopped" }, false), null);
});

test("julix#266: a figure shown that is no longer in the list (deleted, cleared) shows no more; one the list hasn't reached yet stays", () => {
  const listed = apply(
    { type: "figures/list", list: [fig("r1", 1), fig("r1", 2)] },
    { type: "figures/show", shown: { run: "r1", n: 2 } },
  );
  assert.deepEqual(listed.shown, { run: "r1", n: 2 });
  // taken away: nothing shows, and the first isn't chosen in its place
  const gone = figuresReducer(listed, { type: "figures/list", list: [fig("r1", 1)] });
  assert.equal(gone.shown, null);
  // the next list with a figure in it picks the first, as it does for a page that has shown none
  assert.deepEqual(figuresReducer(gone, { type: "figures/list", list: [fig("r1", 1)] }).shown, { run: "r1", n: 1 });
  // a run's news names its figure before the list has it: it stays shown while the list catches up
  const news = apply(
    { type: "figures/list", list: [fig("r1", 1)] },
    { type: "figures/show", shown: { run: "r2", n: 1 } },
  );
  assert.deepEqual(figuresReducer(news, { type: "figures/list", list: [fig("r1", 1)] }).shown, { run: "r2", n: 1 });
  assert.deepEqual(figuresReducer(news, { type: "figures/list", list: [fig("r2", 1), fig("r1", 1)] }).shown, {
    run: "r2",
    n: 1,
  });
});
