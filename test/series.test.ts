import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type * as Results from "../client/board/boardResults.ts";
import { screenSamples, seriesLayers } from "../client/seriesPlot.ts";
import { julia } from "../server/julia.ts";
import { parseValues, seriesCode } from "../server/session.ts";
import { isSeriesEdit } from "../shared/series.ts";
import { readPinned } from "../shared/boards.ts";
import type { SeriesMeta, SeriesValues } from "../shared/types.ts";
import { variable } from "./boardPage.ts";
import { bundled } from "./bundle.ts";
import { tempDir } from "./helpers.ts";
import type * as Kit from "./pbrKit.ts";

const { seriesLayerColor } = await bundled<typeof import("../client/seriesColor.ts")>("client/seriesColor.ts");

const meta: SeriesMeta = {
  name: "u",
  unit: "V",
  interpolation: "hold",
  shape: [1, 1],
  labels: ["command"],
  start: "2026-01-01T00:00:00Z",
  dt: null,
  description: null,
  dtype: "f64",
  events: [{ t: "1.0", name: "on", kind: "step", value: "1", note: "first,\nsecond" }],
};
function decoded(text: string) {
  const v = parseValues(text);
  assert.ok(v?.kind === "series" && v.meta);
  return v;
}
const sample = decoded(`S${JSON.stringify(meta)}\n0,1,1,2\n0,0,1,missing`);
test("series channels are row-major, including singleton dimensions, without flattening ordinary arrays", () => {
  for (const [shape, labels] of [
    [[], ["u"]],
    [[1], ["u[1]"]],
    [[1, 1], ["u[1,1]"]],
    [
      [2, 2],
      ["u[1,1]", "u[1,2]", "u[2,1]", "u[2,2]"],
    ],
  ] as const) {
    const header = JSON.stringify({ ...meta, shape, labels: null });
    const s = decoded(`S${header}\n0${"\n5".repeat(labels.length)}`);
    assert.deepEqual(
      s.channels.map((c) => c.label),
      labels,
    );
    assert.equal(parseValues(`S${header}\n0,1\n5`), null);
  }
  assert.deepEqual(parseValues("m1;1,2"), { kind: "matrix", rows: [[1], [2]] });
  assert.equal(sample.channels[0].unit, "V");
  assert.equal(sample.channels[0].label, "command");
  assert.deepEqual(sample.meta?.events, meta.events);
  const requested: number[] = [];
  const layers = seriesLayers(sample, 200, (i) => {
    requested.push(i);
    return i < 0 ? "muted" : `channel-${i}`;
  });
  assert.deepEqual(
    layers.map((l) => l.kind),
    ["stairs", "vlines"],
  );
  assert.deepEqual(requested, [0, -1]);
  const [trace, event] = layers;
  assert.ok(trace.kind === "stairs");
  if (trace.kind === "stairs") {
    assert.equal(trace.color, "channel-0");
    assert.deepEqual(trace.x, [0, 1, 1, 1, 1, 2, 2]);
    assert.deepEqual(trace.y, [0, 0, 0, 0, 1, 1, NaN]);
  }
  if (event.kind === "vlines") assert.equal(event.color, "muted");
  assert.equal(
    seriesLayers({ ...sample, meta: { ...meta, interpolation: "none" } }, 100, () => "ink")[0].kind,
    "scatter",
  );
});

test("series channels use the public kit colors and event markers keep muted theme ink", () => {
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const oldComputedStyle = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  const root = { dataset: { theme: "light" } } as unknown as HTMLElement;
  const tokens = new Map([
    ["--series-1", "#123456"],
    ["--series-2", "#abcdef"],
    ["--text-muted", "#445566"],
    ["--grey-650", "#55554f"],
    ["--night-650", "#bdbdb8"],
  ]);
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: root } });
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: () => ({ getPropertyValue: (name: string) => tokens.get(name) ?? "" }),
  });
  try {
    assert.equal(seriesLayerColor(0, root), "#123456");
    assert.equal(seriesLayerColor(7, root), "#abcdef");
    assert.equal(seriesLayerColor(-1, root), "#445566");
    tokens.delete("--text-muted");
    assert.equal(seriesLayerColor(-1, root), "#55554f");
    root.dataset.theme = "dark";
    assert.equal(seriesLayerColor(-1, root), "#bdbdb8");
    tokens.set("--series-1", "#654321");
    assert.equal(seriesLayerColor(6, root), "#654321");
    assert.equal(seriesLayerColor(2, root), "#1baf7a");
  } finally {
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
    else Reflect.deleteProperty(globalThis, "document");
    if (oldComputedStyle) Object.defineProperty(globalThis, "getComputedStyle", oldComputedStyle);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  }
});
test("edits address one field or cells, with time in column zero", () => {
  assert.ok(
    isSeriesEdit({
      cells: [
        [1, 0, 0],
        [2, 16, "missing"],
      ],
    }),
  );
  for (const patch of [
    { cells: [[0, 1, 1]] },
    { cells: [[2, 17, 1]] },
    { cells: [[2, 1, "text"]] },
    { name: "x", unit: "m" },
    { interpolation: "spline" },
  ])
    assert.equal(isSeriesEdit(patch), false);
});
async function save(values: SeriesValues[]) {
  const { boardPbr, boardOfPbr } = await bundled<typeof Results>("client/board/boardResults.ts");
  const cards = values.map((_, i) => variable(`v${i}`, `s${i}`));
  const shown = Object.fromEntries(
    cards.map((c, i) => [
      c.id,
      readPinned({
        kind: "variable",
        name: c.name,
        type: "Series",
        summary: "",
        time: "2026-01-01T00:00:00Z",
        values: values[i],
      }),
    ]),
  );
  const bytes = await boardPbr({ board: { name: "Signals", columns: 6, cards }, created: new Date(), shown });
  assert.equal((await boardOfPbr(bytes))?.cards.length, cards.length);
  return bytes;
}
test("a thinned plot keeps extrema, the file keeps every row and per-signal events", async () => {
  const t = Array.from({ length: 100003 }, (_, i) => i);
  const v = t.map(() => 0 as number);
  v[37] = 6;
  v[38] = -2;
  const points = screenSamples(t, v, 300);
  assert.ok(points.x.length < 1000 && points.y.includes(6) && points.y.includes(-2));
  assert.equal(points.x.at(-1), 100002);
  const s = { ...sample, t, channels: [{ label: "command", values: v }] };
  const kit = await bundled<typeof Kit>("test/pbrKit.ts");
  const result = await kit.readResults(await save([s, sample]));
  assert.equal(result.manifest.kind_version, "1.1");
  for (const part of result.pbr.parts) assert.equal(await result.pbr.check(part.path), "ok");
  const data = await result.readTable("v0");
  assert.deepEqual(Array.from(data["u[1,1]"].values as Float64Array), v);
  assert.deepEqual(
    (await result.events()).map((e) => [e.signal, e.note]),
    [
      ["u", meta.events[0].note],
      ["u-2", meta.events[0].note],
    ],
  );
});
const project = process.env.JULIX_SERIES_PROJECT;
test("Julia session edits and standalone Board signals round trip through JulixBase", {
  skip: !project && "set JULIX_SERIES_PROJECT to the instantiated test/series project",
  timeout: 120_000,
}, async () => {
  const run = (input: string) =>
    execFileSync("julia", ["--startup-file=no", `--project=${project}`, "-"], {
      input: `using JulixBase, Dates\n${input}`,
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PAPERBOAT_PBR: "" },
    });
  const values = (name: string, limit = 16) => julia("values", { VARIABLE: name, LIMIT: limit });
  const source = `
 s=Series(reshape([1.,2.,3.],3,1,1);dt=0.5,name="a",labels=["x"],start=DateTime(2026),events=[Event(0.5,"change";kind="start",value="on",note="a,b")],description="note")
 b=Series(reshape([true,false],2,1);dt=1,name="flag")
 w=Series(reshape(collect(1:36),2,3,6);dt=1,name="wide")
 z=Series([missing,typemax(Int64)];dt=1,name="z")
 large=Series(collect(1:100003);dt=0.25,name="full trace")
 `;
  const edits = [
    { name: "speed" },
    { unit: "m/s" },
    { interpolation: "hold" as const },
    { cells: [[2, 1, 12.25]] as [number, number, number][] },
  ]
    .map((p) => seriesCode("s", p))
    .join("\n");
  const printed = run(`${source}\n${edits}
 ${julia("series-info", { VARIABLES: "s, b, z, w" })}
 @assert only(s(0.75))==12.25 && s.name=="speed" && s.unit=="m/s"
 try
 ${seriesCode("s", { cells: [[1, 0, 4]] })}
 catch err
 @assert err isa ArgumentError
 end
 @assert first(s.t)==0
 ${seriesCode("z", { cells: [[1, 1, "9007199254740993"]] })}
 @assert z.value[1]==9007199254740993
 ${seriesCode("z", { cells: [[1, 1, "missing"]] })}
 ${seriesCode("b", { cells: [[2, 0, 2]] })}
 @assert b.dt===nothing && b.t[2]==2
 b=Series(reshape([true,false],2,1);dt=1,name="flag")
 ${seriesCode("w", { cells: [[2, 7, 456]] })}
 @assert w.value[2,2,1]==456
 ${["s", "b", "z", "w", "w", "large"].map((n, i) => `print("|||")\n${values(n, i === 4 ? 100 : 16)}`).join("\n")}`);
  assert.match(printed, /"size":\[3,1,1\]/);
  const [s, b, z, preview, w, large] = printed.split("|||").slice(1).map(decoded);
  assert.deepEqual(s.meta?.shape, [1, 1]);
  assert.equal(preview.channels.length, 16);
  assert.equal(w.channels.length, 18);
  assert.equal(seriesLayers(w, 300, () => "ink").length, 16);
  assert.deepEqual(z.channels[0].values, ["missing", "9223372036854775807"]);
  const layer = seriesLayers(large, 340, () => "ink")[0];
  assert.ok(layer.kind === "lines" && layer.x.length < 1000);
  assert.equal(large.t.length, 100003);
  const tmp = tempDir("series-");
  try {
    const file = path.join(tmp, "series.pbr");
    fs.writeFileSync(file, await save([s, b, z, w, large]));
    run(`${source}\n${edits}
 ${seriesCode("w", { cells: [[2, 7, 456]] })}
 r=load_results(${JSON.stringify(file)})
 for before in (s,b,z,w,large)
 after=r[before.name]
 for field in fieldnames(typeof(before))
 @assert isequal(getfield(before,field),getfield(after,field)) (before.name,field,getfield(after,field))
 end
 end`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
