// Save board as… (julix#224 stage 8, client/board/boardResults.ts): a Board written as a results .pbr on the kit's
// results writer, read back with the kit's readResults as every app reads one (views, signals, parameters, the
// extension's parts and layout); held to the checks the pbr conformance fixtures are (paperboat docs/pbr/conformance:
// the folder byte for byte against test/fixtures/board-pbr/, the zip's layout, unzip -t, every part's hash and size,
// the canonical manifest, the folder and zip forms the same); and its first view drawn by the kit's resultsSvg, the
// static form Malachite's .pbr embed draws (hub "Results format", stage 14).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import type * as Results from "../client/board/boardResults.ts";
import type { Board } from "../shared/boards.ts";
import { bundled } from "./bundle.ts";
import { tempDir } from "./helpers.ts";
import type * as Kit from "./pbrKit.ts";

const { boardResults, boardPbr, boardOfPbr, shownOrder } =
  await bundled<typeof Results>("client/board/boardResults.ts");
const kit = await bundled<typeof Kit>("test/pbrKit.ts");

const FIGURE = "application/vnd.paperboat.figure+json";
const SCENES = path.join(import.meta.dirname, "fixtures/scenes");
const EXPECTED = path.join(import.meta.dirname, "fixtures/board-pbr");
const R1 = "2026-12-14T14:02:11Z";
const scene = (name: string) => JSON.parse(fs.readFileSync(path.join(SCENES, `${name}.json`), "utf8"));

/** lines.json with its first line made a phase portrait (x goes back), and x at tenths (kept in 32 bits). */
function phase() {
  const s = scene("lines");
  const ax = s.scene.layout.items[0].block;
  ax.title = "phase θ, ω";
  ax.plots = [{ ...ax.plots[0], label: "θ, ω", x: [0, 0.1, 0, -0.1, 0], y: [0.2, 0, -0.2, 0, 0.2] }];
  return s;
}
const fig = (n: number, json: Record<string, unknown> | undefined, more = {}) => ({
  kind: "figure" as const,
  run: "r1",
  n,
  source: "pendulum.jl",
  time: R1,
  mime: FIGURE,
  scene: json,
  ...more,
});
const variable = (name: string, type: string, summary: string, values: unknown) => ({
  kind: "variable" as const,
  name,
  type,
  summary,
  values: values as never,
  time: R1,
});
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>';

const BOARD: Board = {
  name: "Compare damping",
  columns: 6,
  cards: [
    { id: "c1", kind: "figure", script: "pendulum.jl", figure: 1, size: "L", at: [0, 0] },
    { id: "c2", kind: "variable", name: "θ", size: "M", at: [2, 0], show: "plot" },
    { id: "c3", kind: "variable", name: "c", size: "S", at: [4, 0] },
    { id: "c4", kind: "variable", name: "A", size: "M", at: [4, 1], pinned: R1 },
    { id: "c5", kind: "plot", script: "pendulum.jl", figure: 2, plot: 2, size: "L", at: [0, 2], span: [3, 2] },
    { id: "c6", kind: "figure", script: "pendulum.jl", figure: 3, size: "L", at: [3, 2] },
    { id: "c7", kind: "figure", script: "pendulum.jl", figure: 4, size: "M", at: [0, 4] },
    { id: "c8", kind: "figure", script: "pendulum.jl", figure: 5, size: "M", at: [2, 4] },
    { id: "c9", kind: "variable", name: "label", size: "S", at: [4, 4] },
    { id: "c10", kind: "variable", name: "gone", size: "S", at: [5, 4] },
  ],
};
const INPUT: Parameters<typeof boardResults>[0] = {
  board: BOARD,
  created: new Date("2026-12-14T15:00:00Z"),
  version: "0.4.2",
  paperboat: "0.8.1",
  sources: [{ path: "pendulum.jl", text: "θ = sim()\nlines(t, θ)\n" }],
  shown: {
    c1: fig(1, scene("lines")),
    c2: variable("θ", "Vector{Float64}", "4-element Vector{Float64}", { kind: "vector", values: [1, 0.5, "NaN", -0] }),
    c3: variable("c", "Float64", "0.25", { kind: "scalar", value: 0.25 }),
    c4: variable("A", "Matrix{Float64}", "2×3 Matrix{Float64}", {
      kind: "matrix",
      rows: [
        [1, 2, 3],
        [4, 5, 6],
      ],
    }),
    c5: fig(2, scene("fields")),
    c6: fig(3, phase()),
    c7: fig(4, scene("surface")),
    c8: fig(5, undefined, { mime: "image/svg+xml", scene: undefined, picture: Buffer.from(SVG).toString("base64") }),
    c9: variable("label", "String", '"damped"', null),
    c10: { why: "gone is gone: cleared, or not made by the last run" },
  },
};

const zipOf = async (w: Awaited<ReturnType<typeof boardResults>>) =>
  new Uint8Array(await new Response(w.zip()).arrayBuffer());
/** A column of doubles, as numbers. */
const column = (c: { values: unknown }) => Array.from(c.values as Float64Array);

test("the order a Board shows its cards in: by row, then column", () => {
  assert.deepEqual(
    shownOrder(BOARD).map((c) => c.id),
    ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"],
  );
  const auto = { ...BOARD, cards: BOARD.cards.map(({ at: _at, span: _span, ...c }) => c) };
  assert.deepEqual(
    shownOrder(auto).map((c) => c.id),
    ["c1", "c2", "c3", "c9", "c4", "c5", "c6", "c7", "c8", "c10"],
    "the automatic order: a small card beside the large ones while one fits",
  );
});

test("a saved Board read back with the kit's readResults: views, signals, parameters, the extension", async () => {
  const r = await kit.readResults(await boardPbr(INPUT));
  assert.equal(r.opens, "kind");
  assert.deepEqual(r.unknown, [], "nothing a results 1.0 reader doesn't know");
  for (const p of r.pbr.parts) assert.equal(await r.pbr.check(p.path), "ok", p.path);
  const m = r.manifest as Record<string, any>;
  assert.equal(m.title, "Compare damping");
  assert.deepEqual({ ...m.origin }, { app: "julix", app_version: "0.4.2", paperboat_version: "0.8.1" });
  assert.deepEqual(
    m.source.map((s: Record<string, unknown>) => [s.path, s.role, s.copied]),
    [["pendulum.jl", "script", "sources/pendulum.jl"]],
  );
  assert.equal(new TextDecoder().decode(await r.pbr.bytes("sources/pendulum.jl")), "θ = sim()\nlines(t, θ)\n");

  // one view per card with signals over time, in the Board's order: the figure's lines, the phase portrait (x–y);
  // a vector's θ and a matrix's A are plain tables, with no view (a results viewer would graph one over its index)
  assert.deepEqual(
    r.views.map((v) => [v.name, v.mode, v.signals]),
    [
      ["Figure 1", "time", ["c1.lines", "c1.scatter", "c1.stairs", "c1.scatterlines", "c1.stem", "c1.segments"]],
      ["Figure 3", "xy", ["c6.θ_ω.x", "c6.θ_ω.y"]],
    ],
  );
  assert.deepEqual(
    r.views.filter((v) => (v.signals as string[]).some((id) => /^c[24]\./.test(id))),
    [],
    "a vector and a matrix have no view, in time or any mode",
  );
  assert.deepEqual(r.views[0].x, [-0.25, 5.25], "the figure's view at its axis's x limits");
  for (const v of r.views) for (const id of v.signals as string[]) assert.ok(r.signal(id), `${id} is a signal`);

  // a figure's lines: its x as the time base, lines over the same x in one table, each line's own kind
  const lines = r.signal("c1.lines");
  assert.deepEqual([lines?.name, lines?.interpolation, lines?.table], ["lines", "linear", "c1"]);
  assert.equal(lines?.description, "Figure 1 of pendulum.jl (y)");
  assert.equal(r.signal("c1.stairs")?.interpolation, "hold");
  assert.equal(r.signal("c1.scatter")?.interpolation, "none");
  const c1 = await r.readTable("c1");
  assert.deepEqual(column(c1.t), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(column(c1["c1.lines"]), [0, 1, 4, 9, 16, 25]);
  assert.deepEqual(column(c1["c1.scatter"]), [1, 2, 5, 10, 17, 26]);
  assert.deepEqual(
    r.signals.filter((s) => s.table === "c1").map((s) => s.id),
    ["c1.lines", "c1.scatter", "c1.scatterlines", "c1.stem"],
  );

  // a curve that goes back: x and y against the point's index, at the numbers before 32 bits (0.1, not 0.100000001…)
  const ph = await r.readTable(r.signal("c6.θ_ω.x")?.table as string);
  assert.deepEqual(column(ph.t), [1, 2, 3, 4, 5]);
  assert.deepEqual(column(ph["c6.θ_ω.x"]), [0, 0.1, 0, -0.1, 0]);
  assert.deepEqual(column(ph["c6.θ_ω.y"]), [0.2, 0, -0.2, 0, 0.2]);

  // a vector and a matrix as tables against their index; a NaN kept (JSON's null), -0 kept
  const th = await r.readTable("c2");
  assert.deepEqual(column(th.t), [1, 2, 3, 4]);
  const v = column(th["c2.θ"]);
  assert.deepEqual([v[0], v[1], Number.isNaN(v[2]), Object.is(v[3], -0)], [1, 0.5, true, true]);
  const a = r.signal("c4.A");
  assert.deepEqual(a?.shape, [3]);
  assert.match(a?.description ?? "", /^Matrix\{Float64\}, pinned to the run of 2026-12-14T14:02:11Z$/);
  const at = await r.readTable("c4");
  assert.deepEqual(
    [column(at["c4.A[1]"]), column(at["c4.A[3]"])],
    [
      [1, 4],
      [3, 6],
    ],
  );

  // a number and a value with no numbers as parameters
  assert.deepEqual(
    (await r.parameters()).map((p) => [p.kind, p.name, p.value, p.type, p.path, p.description]),
    [
      ["variable", "c", "0.25", "f64", "c3.c", "Float64"],
      ["variable", "label", '"damped"', "text", "c9.label", "String"],
    ],
  );
  // a card with nothing to show: said in the log
  assert.deepEqual(
    (await r.log()).map((l) => [l.level, l.source, l.text]),
    [["warning", "c10", "gone showed nothing: gone is gone: cleared, or not made by the last run"]],
  );

  // what signals can't hold kept as the scene, in the extension's parts: a heatmap's plot, 3D, a picture
  const parts = r.pbr.parts.filter((p) => p.role === "extension").map((p) => p.path);
  assert.deepEqual(parts, ["extensions/julix/c5.json", "extensions/julix/c7.json", "extensions/julix/c8.json"]);
  const c5 = JSON.parse(new TextDecoder().decode(await r.pbr.bytes("extensions/julix/c5.json")));
  assert.deepEqual([c5.kind, c5.run, c5.n, c5.mime, c5.plot], ["figure", "r1", 2, FIGURE, 2]);
  assert.deepEqual(c5.scene, scene("fields"), "the figure's file, as the run wrote it");
  const c8 = JSON.parse(new TextDecoder().decode(await r.pbr.bytes("extensions/julix/c8.json")));
  assert.equal(Buffer.from(c8.picture, "base64").toString(), SVG);

  // the Board's layout in [extensions.julix] board: each card as its file has it, and what it showed
  const board = m.extensions.julix.board;
  assert.deepEqual([board.name, board.columns], ["Compare damping", 6n]);
  assert.deepEqual(
    board.card.map((c: Record<string, unknown>) => [c.id, c.kind, c.size, c.at, c.span, c.signals, c.scene, c.gone]),
    [
      ["c1", "figure", "L", [0n, 0n], undefined, r.views[0].signals, undefined, undefined],
      ["c2", "variable", "M", [2n, 0n], undefined, ["c2.θ"], undefined, undefined],
      ["c3", "variable", "S", [4n, 0n], undefined, undefined, undefined, undefined],
      ["c4", "variable", "M", [4n, 1n], undefined, ["c4.A"], undefined, undefined],
      ["c5", "plot", "L", [0n, 2n], [3n, 2n], undefined, "extensions/julix/c5.json", undefined],
      ["c6", "figure", "L", [3n, 2n], undefined, ["c6.θ_ω.x", "c6.θ_ω.y"], undefined, undefined],
      ["c7", "figure", "M", [0n, 4n], undefined, undefined, "extensions/julix/c7.json", undefined],
      ["c8", "figure", "M", [2n, 4n], undefined, undefined, "extensions/julix/c8.json", undefined],
      ["c9", "variable", "S", [4n, 4n], undefined, undefined, undefined, undefined],
      ["c10", "variable", "S", [5n, 4n], undefined, undefined, undefined, (INPUT.shown.c10 as { why: string }).why],
    ],
  );
  const c2 = board.card[1];
  assert.deepEqual([c2.name, c2.show, c2.shown], ["θ", "plot", R1]);
  assert.deepEqual([board.card[3].pinned, board.card[2].parameter], [R1, "c"]);
  assert.deepEqual([board.card[4].script, board.card[4].figure, board.card[4].plot], ["pendulum.jl", 2n, 2n]);
});

/** Every file of a folder, by its path in it. */
function filesOf(root: string, dir = ""): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const d of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = dir ? `${dir}/${d.name}` : d.name;
    if (d.isDirectory()) for (const [k, v] of filesOf(root, p)) out.set(k, v);
    else out.set(p, fs.readFileSync(path.join(root, p)));
  }
  return out;
}
const HAS_UNZIP = spawnSync("unzip", ["-v"]).status === 0;

test("the fixtures' checks: the folder byte for byte, the zip's layout, unzip -t, hashes, both forms the same", async () => {
  const w = await boardResults(INPUT);
  const store = w.store as unknown as { files: Map<string, Uint8Array[]>; bytes(p: string): Uint8Array };
  // the folder form, byte for byte as kept (PB_BOARD_PBR=1 writes it again, after a change meant to change it)
  const folder = path.join(EXPECTED, "folder");
  if (process.env.PB_BOARD_PBR) {
    fs.rmSync(folder, { recursive: true, force: true });
    for (const p of store.files.keys()) {
      fs.mkdirSync(path.dirname(path.join(folder, p)), { recursive: true });
      fs.writeFileSync(path.join(folder, p), store.bytes(p));
    }
  }
  const want = filesOf(folder);
  assert.deepEqual([...store.files.keys()].sort(), [...want.keys()].sort());
  for (const [p, bytes] of want)
    assert.equal(Buffer.from(store.bytes(p)).toString("latin1"), bytes.toString("latin1"), p);
  assert.equal(w.manifest, want.get("manifest.toml")?.toString("utf8"));

  // the zip: the manifest first and stored, the parts in path order, text deflated, every entry dated 1980-01-01
  const zip = await zipOf(w);
  const entries = await kit.readZipDirectory(kit.memoryBytes(zip));
  assert.deepEqual(
    entries.map((e) => e.name),
    ["manifest.toml", ...w.parts.map((p) => p.path)],
  );
  const dv = new DataView(zip.buffer, zip.byteOffset);
  for (const e of entries) {
    const at = e.offset;
    assert.equal(dv.getUint32(at, true), 0x04034b50, `${e.name}: a local header`);
    assert.equal(dv.getUint16(at + 8, true), e.name === "manifest.toml" ? 0 : 8, `${e.name}: stored or deflated`);
    assert.equal(dv.getUint16(at + 10, true), 0, `${e.name}: 00:00`);
    assert.equal(dv.getUint16(at + 12, true), (1980 - 1980) * 512 + 1 * 32 + 1, `${e.name}: 1980-01-01`);
  }
  if (HAS_UNZIP) {
    const tmp = tempDir("julix-board-pbr-");
    fs.writeFileSync(path.join(tmp, "board.pbr"), zip);
    const t = spawnSync("unzip", ["-t", path.join(tmp, "board.pbr")], { encoding: "utf8" });
    assert.equal(t.status, 0, t.stdout + t.stderr);
  }

  // every part's size and hash as its [[part]] says, in either form; the manifest as the canonical writer writes it
  const pbr = await kit.readPbr(zip);
  assert.equal(pbr.manifestText, w.manifest);
  for (const p of w.parts) {
    assert.equal(await pbr.check(p.path), "ok", p.path);
    assert.equal(p.bytes, want.get(p.path)?.length, p.path);
  }

  // the folder form reads as the zip does
  const disk = {
    list: async () => [...want.keys()].map((p) => ({ path: p, size: want.get(p)?.length ?? 0, link: false })),
    open: async (p: string) =>
      Readable.toWeb(fs.createReadStream(path.join(folder, p))) as unknown as ReadableStream<Uint8Array>,
  };
  const [a, b] = [await kit.readResults(zip), await kit.readResults(disk)];
  assert.deepEqual(b.unknown, []);
  assert.deepEqual(
    b.signals.map((s) => s.id),
    a.signals.map((s) => s.id),
  );
  for (const t of a.tables) assert.deepEqual(await b.readTable(t.id), await a.readTable(t.id), t.id);
});

test("Malachite's .pbr embed draws the saved Board's first view: the figure's lines, under the Board's name", async () => {
  const r = await kit.readResults(await boardPbr(INPUT));
  const svg = await kit.resultsSvg(r, { width: 640, height: 360 });
  assert.equal(svg, await kit.resultsSvg(r, { width: 640, height: 360, view: r.views[0] }), "its first view");
  assert.notEqual(svg, await kit.resultsSvg(r, { width: 640, height: 360, view: r.views[1] }));
  assert.match(svg, /Compare damping/);
  for (const name of ["lines", "scatter", "stairs", "scatterlines", "stem", "segments"])
    assert.match(svg, new RegExp(`>${name}<`), `${name} in its legend`);
  assert.doesNotMatch(svg, />θ</, "θ is the second view's");
});

test("an empty Board, and a Board whose cards show nothing, are still results files every app opens", async () => {
  for (const board of [
    { name: "Empty", columns: 6, cards: [] },
    { name: "Gone", columns: 4, cards: [{ id: "c1", kind: "variable" as const, name: "x", size: "S" as const }] },
  ]) {
    const r = await kit.readResults(await boardPbr({ board, shown: {}, created: new Date(0) }));
    assert.equal(r.opens, "kind", board.name);
    assert.deepEqual([r.unknown, r.views, r.signals], [[], [], []], board.name);
    assert.equal((r.manifest as Record<string, any>).extensions.julix.board.name, board.name);
  }
});

test("a plot the figure no longer has, or a figure that can't be read, is said in the log and written as nothing", async () => {
  const board: Board = {
    name: "Gone",
    columns: 6,
    cards: [
      { id: "c1", kind: "plot", script: "pendulum.jl", figure: 2, plot: 3, size: "L" },
      { id: "c2", kind: "figure", script: "pendulum.jl", figure: 1, size: "L" },
    ],
  };
  const r = await kit.readResults(
    await boardPbr({
      board,
      shown: { c1: fig(2, scene("fields")), c2: fig(1, { scene: { layout: 7 } }) },
      created: new Date(0),
    }),
  );
  assert.deepEqual([r.unknown, r.views, r.signals, r.pbr.parts.map((p) => p.role)], [[], [], [], ["log"]]);
  const log = await r.log();
  assert.equal(log[0].text, "Figure 2 · plot 3 showed nothing: figure 2 of pendulum.jl has no plot 3 now");
  assert.match(String(log[1].text), /^Figure 1 showed nothing: its figure can't be read: /);
  const cards = (r.manifest as Record<string, any>).extensions.julix.board.card;
  assert.deepEqual(
    cards.map((c: Record<string, unknown>) => [c.id, c.gone === undefined, c.scene]),
    [
      ["c1", false, undefined],
      ["c2", false, undefined],
    ],
  );
});

/** A figure of two plots: θ(t) over time, and the phase portrait (x goes back), their lines with no label. */
function twoPlots() {
  const s = scene("lines");
  const layout = s.scene.layout;
  const first = layout.items[0];
  const line = { ...first.block.plots[0], label: "" };
  layout.nrows = 2;
  layout.rows = [layout.rows[0], layout.rows[0]];
  layout.items = [
    { ...first, block: { ...first.block, title: "θ(t)", plots: [line] } },
    {
      ...first,
      row: 2,
      rowEnd: 3,
      block: {
        ...first.block,
        title: "phase θ, ω",
        plots: [{ ...line, x: [0, 0.1, 0, -0.1, 0], y: [0.2, 0, -0.2, 0, 0.2] }],
      },
    },
  ];
  return s;
}

test("a figure card of several plots: every plot in a view of its own, its signals named after the plot (F7)", async () => {
  const card = { id: "c4", kind: "figure" as const, script: "pendulum.jl", figure: 1, size: "L" as const };
  const r = await kit.readResults(
    await boardPbr({
      board: { name: "Two", columns: 6, cards: [card] },
      shown: { c4: fig(1, twoPlots()) },
      created: new Date("2026-12-14T15:00:00Z"),
    }),
  );
  assert.deepEqual(
    r.views.map((v) => [v.name, v.mode, v.signals]),
    [
      ["Figure 1 · θ(t)", "time", ["c4.θ_t"]],
      ["Figure 1 · phase θ, ω", "xy", ["c4.phase_θ_ω.x", "c4.phase_θ_ω.y"]],
    ],
  );
  const m = r.manifest as Record<string, any>;
  const signals: [string, string][] = m.results.signal.map((x: Record<string, string>) => [x.id, x.name]);
  assert.deepEqual(signals, [
    ["c4.θ_t", "θ(t)"],
    ["c4.phase_θ_ω.x", "phase θ, ω: x"],
    ["c4.phase_θ_ω.y", "phase θ, ω"],
  ]);
  const inViews = new Set(r.views.flatMap((v) => v.signals));
  assert.ok(
    signals.every(([id]) => inViews.has(id)),
    "every signal is in a view",
  );
  assert.deepEqual(m.extensions.julix.board.card[0].signals, ["c4.θ_t", "c4.phase_θ_ω.x", "c4.phase_θ_ω.y"]);
});

test("a results file saved from a Board reads as that Board again (Open in Board); one of no Board reads as none", async () => {
  const back = await boardOfPbr(await boardPbr(INPUT));
  assert.ok(back);
  assert.equal(back.name, "Compare damping");
  assert.equal(back.columns, 6);
  assert.deepEqual(
    back.cards.map((c) => [c.id, c.kind, c.name ?? c.figure, c.size, c.at, c.pinned]),
    BOARD.cards.map((c) => [c.id, c.kind, c.name ?? c.figure, c.size, c.at, undefined]),
    "each card as it was, following its script again (the pin's run isn't in the file)",
  );
  assert.ok(
    back.cards.every((c) => c.run === undefined),
    "a script's figure follows the script, whatever run it was saved from",
  );
  assert.equal(await boardOfPbr(new TextEncoder().encode("not a zip")), null);
});

test("a Console figure's card keeps its run in the results file, and reads back with it (julix#271)", async () => {
  const board: Board = {
    name: "Console",
    columns: 6,
    cards: [{ id: "c1", kind: "figure", script: "console", figure: 1, run: "r1", size: "L" }],
  };
  const back = await boardOfPbr(
    await boardPbr({
      ...INPUT,
      board,
      sources: undefined,
      shown: { c1: fig(1, scene("lines"), { source: "console" }) },
    }),
  );
  assert.deepEqual(back?.cards, board.cards);
});
