// server/figures.ts without Julia: a run's figures written, listed and found, and what each saves as, with a
// stand-in for the session that keeps JulixPlot figures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { type TestContext, test } from "node:test";
import { FIGURE, type Run } from "../shared/types.ts";
import { Figures, KEPT } from "../server/figures.ts";

const PNG = Buffer.from("89504e470d0a1a0a00", "hex");
const run = (id: string): Run => ({
  id,
  kind: "file",
  source: "a.jl",
  line: 1,
  code: "",
  state: "done",
  outputs: [],
  started: "2026-12-09T10:00:00Z",
});
const scene = (id: string) => JSON.stringify({ scene: { id }, buffers: "" });

function setup(t: TestContext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "julix-figures-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const drawn: [number, string, string][] = [];
  const session = { up: true, draws: new Map<string, string>() };
  const figures = new Figures(path.join(tmp, "figures"), {
    up: () => session.up,
    draw: async (seq, id, format) => {
      drawn.push([seq, id, format]);
      return session.draws.get(`${seq}/${id}`) ?? "";
    },
  });
  return { figures, drawn, session };
}

test("a run's figures: each image its file, a JulixPlot figure first, none for what isn't an image", (t) => {
  const { figures } = setup(t);
  assert.equal(figures.save("r1", 1, { "text/plain": "1" }), undefined);
  assert.equal(figures.save("r1", 1, { "image/svg+xml": "<svg/>", "image/png": "x" }), "image/svg+xml");
  assert.equal(figures.save("r1", 2, { "image/png": PNG.toString("base64") }), "image/png");
  assert.equal(figures.save("r1", 3, { [FIGURE]: scene("f"), "image/png": "x" }), FIGURE);
  assert.deepEqual(fs.readFileSync(figures.file("r1", 2)), PNG);
  assert.equal(fs.readFileSync(figures.file("r1", 3), "utf8"), scene("f"));
  // listed only once the run's record is beside them (a run still writing isn't)
  assert.deepEqual(figures.list(), []);
  figures.record(run("r1"));
  assert.deepEqual(
    figures.list().map((f) => [f.run, f.n, f.mime, f.source, f.time, f.thumb]),
    [
      ["r1", 1, "image/svg+xml", "a.jl", "2026-12-09T10:00:00Z", false],
      ["r1", 2, "image/png", "a.jl", "2026-12-09T10:00:00Z", false],
      ["r1", 3, FIGURE, "a.jl", "2026-12-09T10:00:00Z", false],
    ],
  );
  assert.throws(() => figures.file("r1", 9), /figure/i);
  assert.throws(() => figures.file("../x", 1), /bad run/);
  figures.remove("r1");
  assert.deepEqual(figures.list(), []);
});

test("a JulixPlot figure's preview: a small PNG, for a figure that is one", (t) => {
  const { figures } = setup(t);
  figures.save("r1", 1, { [FIGURE]: scene("f") });
  figures.save("r1", 2, { "image/svg+xml": "<svg/>" });
  figures.record(run("r1"));
  assert.throws(() => figures.saveThumb("r1", 1, "not a png"), /small PNG/);
  assert.throws(() => figures.saveThumb("r1", 2, PNG.toString("base64")), /figure/i);
  figures.saveThumb("r1", 1, PNG.toString("base64"));
  assert.equal(figures.list()[0].thumb, true);
  assert.deepEqual(fs.readFileSync(figures.file("r1", 1, true)), PNG);
});

test("what a figure saves as: an image as it came; a JulixPlot figure as SVG from the session while it keeps it", async (t) => {
  const { figures, drawn, session } = setup(t);
  figures.save("r1", 1, { "image/svg+xml": "<svg/>" });
  figures.save("r1", 2, { [FIGURE]: scene("a") }); // shown: the session's count goes on, 1
  figures.save("r1", 3, { [FIGURE]: scene("b") }, 7); // a run's last value: the count the session gave
  assert.deepEqual(figures.formats("r1", 1), { formats: ["svg"] });
  assert.equal((await figures.bytes("r1", 1, "svg"))?.toString(), "<svg/>");
  assert.equal(await figures.bytes("r1", 1, "png"), null);
  assert.deepEqual(figures.formats("r1", 2), { formats: ["svg", "png"] });
  session.draws.set("1/a", Buffer.from("<svg a/>").toString("base64"));
  assert.equal((await figures.bytes("r1", 2, "svg"))?.toString(), "<svg a/>");
  // one the session no longer keeps: PNG only from now on, and why
  assert.equal(await figures.bytes("r1", 3, "svg"), null);
  assert.deepEqual(drawn, [
    [1, "a", "svg"],
    [7, "b", "svg"],
  ]);
  assert.deepEqual(figures.formats("r1", 3).formats, ["png"]);
  assert.match(figures.formats("r1", 3).why ?? "", new RegExp(`${KEPT} newest`));
  // a new session keeps none, and with none up the page's PNG is all there is
  figures.forget();
  session.up = false;
  assert.deepEqual(figures.formats("r1", 2).formats, ["png"]);
  assert.equal(await figures.bytes("r1", 2, "svg"), null);
  assert.equal(drawn.length, 2);
});

test(`the newest ${KEPT} JulixPlot figures are kept to save as SVG, the oldest go first`, (t) => {
  const { figures } = setup(t);
  for (let n = 1; n <= KEPT + 2; n++) figures.save("r1", n, { [FIGURE]: scene(`f${n}`) });
  assert.equal(figures.shown, KEPT + 2);
  assert.deepEqual(figures.formats("r1", 2).formats, ["png"]);
  assert.deepEqual(figures.formats("r1", 3).formats, ["svg", "png"]);
  // a scene without an id isn't kept
  figures.save("r2", 1, { [FIGURE]: JSON.stringify({ scene: {} }) });
  assert.deepEqual(figures.formats("r2", 1).formats, ["png"]);
});

test("julix#266: a figure taken away comes back with its token; the run's record goes with the last of its figures", (t) => {
  const { figures } = setup(t);
  for (const n of [1, 2, 3]) figures.save("r1", n, { "image/png": PNG.toString("base64") });
  figures.save("r2", 1, { "image/svg+xml": "<svg/>" });
  figures.record(run("r1"));
  figures.record(run("r2"));
  const keys = () => figures.list().map((f) => `${f.run}/${f.n}`);
  assert.deepEqual(keys(), ["r2/1", "r1/1", "r1/2", "r1/3"]);
  // one figure of a run: the others, and the run, stay
  const one = figures.remove("r1", [2]);
  assert.ok(one);
  assert.deepEqual(keys(), ["r2/1", "r1/1", "r1/3"]);
  // the rest of the run: its record goes too, and the folder
  const rest = figures.remove("r1");
  assert.ok(rest);
  assert.deepEqual(keys(), ["r2/1"]);
  assert.equal(fs.existsSync(figures.dir("r1")), false);
  // nothing to take: no token
  assert.equal(figures.remove("r1"), undefined);
  assert.equal(figures.remove("r9"), undefined);
  assert.equal(figures.remove("../x"), undefined);
  // back, each by its token, in any order; the run is listed again with its record
  assert.equal(figures.restore(rest as string), true);
  assert.deepEqual(keys(), ["r2/1", "r1/1", "r1/3"]);
  assert.equal(figures.restore(one as string), true);
  assert.deepEqual(keys(), ["r2/1", "r1/1", "r1/2", "r1/3"]);
  assert.equal(figures.list().find((f) => f.run === "r1")?.source, "a.jl");
  // a token is used once, and only a token
  assert.equal(figures.restore(one as string), false);
  assert.equal(figures.restore("../figures"), false);
  assert.equal(figures.restore("nope"), false);
});

test("julix#266: what was taken away never lists among the figures, and only the newest takings wait for an Undo", (t) => {
  const { figures } = setup(t);
  const tokens: string[] = [];
  for (let i = 1; i <= 24; i++) {
    figures.save(`r${i}`, 1, { "image/png": PNG.toString("base64") });
    figures.record(run(`r${i}`));
    tokens.push(figures.remove(`r${i}`) as string);
  }
  assert.deepEqual(figures.list(), []);
  assert.equal(figures.restore(tokens[0]), false, "the oldest taking went for good");
  assert.equal(figures.restore(tokens[23]), true);
  assert.deepEqual(
    figures.list().map((f) => f.run),
    ["r24"],
  );
});

test("julix#266: a JulixPlot figure that comes back can still be saved as SVG", async (t) => {
  const { figures, session } = setup(t);
  figures.save("r1", 1, { [FIGURE]: scene("f1") }, 1);
  figures.record(run("r1"));
  assert.deepEqual(figures.formats("r1", 1).formats, ["svg", "png"]);
  session.draws.set("1/f1", Buffer.from("<svg/>").toString("base64"));
  const token = figures.remove("r1", [1]) as string;
  assert.throws(() => figures.formats("r1", 1), /figure/i);
  figures.restore(token);
  assert.deepEqual(figures.formats("r1", 1).formats, ["svg", "png"]);
});
