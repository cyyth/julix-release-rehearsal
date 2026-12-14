// A folder's Boards on disk (server/boards.ts, server/boardToml.ts, shared/boards.ts) without a server: the TOML the
// files are in, a Board written and read back, a file that isn't a Board reported and left as it is, a rename, and
// names with spaces and accents; a pinned card's data (a figure's copied from its run, a variable's as it is sent).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { type Board, BoardInvalid, boardFile, isBoardFile, readBoard, readPinned } from "../shared/boards.ts";
import { BoardChanged, Boards, revOf } from "../server/boards.ts";
import { Figures } from "../server/figures.ts";
import { parseToml, TomlError, writeBoard } from "../server/boardToml.ts";
import { FolderError } from "../server/folder.ts";
import { tempDir } from "./helpers.ts";

/** The Board the design shows (Figure board, "A Board's file"). */
const DESIGN = `name = "Compare damping"
columns = 6

[[card]]
id = "c1"
kind = "figure"          # figure, plot (one plot of a figure, after a split) or variable
script = "pendulum.jl"   # a figure or plot follows figure n of this script's latest run
figure = 1
plot = 2                 # plot cards only: which plot of the figure
size = "L"
at = [0, 0]              # absent: the automatic order

[[card]]
id = "c2"
kind = "variable"
name = "θ"
show = "plot"            # number, table or plot
pinned = "2026-12-14T14:02:11Z"   # the run it keeps; absent: live
`;

const FULL: Board = {
  name: 'Compare "damping" — été\ttab\n\\ end 𝛉 \u0001',
  columns: 4,
  cards: [
    { id: "c1", kind: "figure", script: "sub dir/pendulum 1.jl", figure: 2, size: "XL", at: [0, 3] },
    { id: "c2", kind: "plot", script: "pendulum.jl", figure: 1, plot: 2, size: "S" },
    { id: "c3", kind: "variable", name: "θ", show: "table", size: "M", pinned: "2026-12-14T14:02:11Z" },
    { id: "ça va", kind: "variable", name: "ω'", size: "L", at: [2, 0] },
    { id: "c5", kind: "figure", script: "a.jl", figure: 1, size: "L", at: [0, 6], span: [3, 2] },
  ],
};

function setup(t: TestContext, gather = 20) {
  const tmp = tempDir("julix-boards-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, ".julix", "boards");
  const boards = new Boards(dir, gather);
  t.after(() => boards.close());
  return { tmp, dir, boards };
}
const file = (dir: string, name: string) => path.join(dir, `${name}.toml`);
const refuses = (fn: () => unknown, status: number, text?: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof FolderError && e.status === status && (!text || text.test(e.message)));

test("the design's file reads as the Board it shows", () => {
  const b = readBoard(parseToml(DESIGN));
  assert.deepEqual(b, {
    name: "Compare damping",
    columns: 6,
    cards: [
      { id: "c1", kind: "figure", script: "pendulum.jl", figure: 1, size: "L", at: [0, 0] }, // `plot` is a plot card's
      { id: "c2", kind: "variable", name: "θ", show: "plot", size: "M", pinned: "2026-12-14T14:02:11Z" },
    ],
  });
});

test("a Board written and read back is the Board: every field, quotes, accents, control characters, no Board's cards", () => {
  const text = writeBoard(FULL);
  assert.match(
    text,
    /^name = "Compare \\"damping\\" — été\\ttab\\n\\\\ end 𝛉 \\u0001"\ncolumns = 4\n\n\[\[card\]\]\nid = "c1"/,
  );
  assert.deepEqual(readBoard(parseToml(text)), { ...FULL, name: FULL.name.trim() });
  const empty: Board = { name: "Empty", columns: 6, cards: [] };
  assert.equal(writeBoard(empty), 'name = "Empty"\ncolumns = 6\n');
  assert.deepEqual(readBoard(parseToml(writeBoard(empty))), empty);
  // written twice, the same: a file in git doesn't change for nothing
  assert.equal(writeBoard(readBoard(parseToml(text))), writeBoard(readBoard(parseToml(writeBoard(FULL)))));
});

test("a Console figure's card keeps its run in the file; a run that isn't an id is refused (julix#271)", () => {
  const b: Board = {
    name: "B",
    columns: 6,
    cards: [{ id: "c1", kind: "figure", script: "console", figure: 1, run: "r-3_a", size: "L" }],
  };
  const text = writeBoard(b);
  assert.match(text, /script = "console"\nfigure = 1\nrun = "r-3_a"\n/);
  assert.deepEqual(readBoard(parseToml(text)), b);
  assert.throws(() => readBoard(parseToml(text.replace("r-3_a", "../x"))), /run must be a run's id/);
});

test("a lone surrogate (which TOML can't hold) is written as the replacement character", () => {
  const b: Board = { name: "a\ud800b", columns: 6, cards: [] };
  assert.equal(readBoard(parseToml(writeBoard(b))).name, "a\ufffdb");
});

test("the TOML a hand-edited file may have: comments, other strings, lists, inline and dotted tables, dates, numbers", () => {
  const t = parseToml(`# a Board
title = 'lit\\eral'   # no escapes in this one
long = """
first line \\
   joined
second"""
raw = '''
a 'quote'
b'''
n = 1_000
neg = -5
hex = 0xFF
pi = 3.14e0
yes = true
when = 2026-12-14 14:02:11
day = 2026-12-14
list = [ 1, [2, 3], "x",   # inside
  { a = 1, b.c = "d" },
]
a.b.c = 1
"quoted key" = "ü"
[t]
x = 1
[[t2]]
k = 1
[[t2]]
k = 2
[t2.sub]
z = 1
`);
  assert.equal(t.title, "lit\\eral");
  assert.equal(t.long, "first line joined\nsecond");
  assert.equal(t.raw, "a 'quote'\nb");
  assert.deepEqual([t.n, t.neg, t.hex, t.pi, t.yes], [1000, -5, 255, 3.14, true]);
  assert.equal(t.when, "2026-12-14 14:02:11");
  assert.equal(t.day, "2026-12-14");
  assert.equal(JSON.stringify(t.list), JSON.stringify([1, [2, 3], "x", { a: 1, b: { c: "d" } }]));
  assert.equal(JSON.stringify(t.a), '{"b":{"c":1}}');
  assert.equal(t["quoted key"], "ü");
  assert.equal(JSON.stringify(t.t), '{"x":1}');
  assert.equal(JSON.stringify(t.t2), '[{"k":1},{"k":2,"sub":{"z":1}}]');
  assert.equal(parseToml("\ufeffa = 1\r\nb = 2\r\n").b, 2); // a byte order mark, Windows line ends
});

test("a file that isn't TOML says where it stopped", () => {
  const bad = (text: string, line: number, why: RegExp) =>
    assert.throws(
      () => parseToml(text),
      (e: unknown) => e instanceof TomlError && e.message.startsWith(`line ${line}: `) && why.test(e.message),
      text,
    );
  bad("a = 1\nb = \n", 2, /value is expected/);
  bad("a = 1\na = 2\n", 2, /set twice/);
  bad('a = "x\nb = 1', 1, /isn't closed/);
  bad("a = 1 b = 2", 1, /follows the value/);
  bad("a = nope", 1, /isn't a value/);
  bad("[a\nb = 1", 1, /\] is expected/);
  bad("[a]\n[a]\n", 2, /twice/);
  bad('a = "\\q"', 1, /isn't an escape/);
  bad('a = "\\ud800"', 1, /isn't a character/);
  bad("a = [1, 2", 1, /comma or \]/);
  bad("= 1", 1, /key is expected/);
  bad("a = 1\nb.c = 2\nb = 3\n", 3, /set twice/);
  bad("a = 1\n[a]\n", 2, /not a table/);
  bad('a = "x\u0001"', 1, /control character/);
});

test("what is not a Board is said as such, with the card and the field", () => {
  const bad = (text: string, why: RegExp) =>
    assert.throws(
      () => readBoard(parseToml(text)),
      (e: unknown) => e instanceof BoardInvalid && why.test(e.message),
      text,
    );
  bad("columns = 6\n", /name is missing/);
  bad('name = "  "\n', /name must be text/);
  bad("name = 5\n", /name must be text/);
  bad('name = "x"\ncolumns = 0\n', /columns must be a whole number from 1 to 24/);
  bad('name = "x"\ncolumns = 2.5\n', /columns must be a whole number/);
  bad('name = "x"\ncard = 3\n', /cards must be a list/);
  bad('name = "x"\n[[card]]\nkind = "variable"\nname = "a"\n', /card 1: id is missing/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "chart"\n', /card 1: kind must be figure, plot, variable/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "variable"\n', /card 1: name is missing/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "figure"\nscript = "a.jl"\n', /card 1: figure is missing/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "plot"\nscript = "a.jl"\nfigure = 1\n', /card 1: plot is missing/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nsize = "XXL"\n', /size must be S, M, L, XL/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nat = [1]\n', /at must be \[column, row\]/);
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nat = [0, -1]\n', /at must be/);
  bad(
    'name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nspan = [0, 2]\n',
    /span must be \[columns, rows\]/,
  );
  bad('name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nspan = [2, 25]\n', /span must be/);
  bad(
    'name = "x"\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\n[[card]]\nid = "a"\nkind = "variable"\nname = "b"\n',
    /two cards are called a/,
  );
  // a field it doesn't know is left out, and a Board without columns or size gets the usual
  assert.deepEqual(
    readBoard(parseToml('name = "x"\nfuture = 1\n[[card]]\nid = "a"\nkind = "variable"\nname = "a"\nglow = true\n')),
    { name: "x", columns: 6, cards: [{ id: "a", kind: "variable", name: "a", size: "M" }] },
  );
});

test("a Board's file: made from its name, accents kept; what can be a file's name", () => {
  assert.equal(boardFile("Compare damping"), "compare-damping");
  assert.equal(boardFile("  Été à la plage!  "), "été-à-la-plage");
  assert.equal(boardFile("Ñandú · 2"), "ñandú-2");
  assert.equal(boardFile("Café".normalize("NFD")), "café".normalize("NFC")); // composed, whatever the keyboard sent
  assert.equal(boardFile("日本語 ボード"), "日本語-ボード");
  assert.equal(boardFile("???"), "board");
  assert.equal(boardFile("../etc/passwd"), "etc-passwd");
  assert.ok(boardFile("x".repeat(500)).length <= 80);
  for (const ok of ["compare-damping", "été", "My board", "Mon Café 2", "a.b"]) assert.equal(isBoardFile(ok), true, ok);
  for (const no of [
    "",
    ".hidden",
    "a/b",
    "a\\b",
    "..",
    "a\0b",
    "a:b",
    "x ",
    "x.",
    "é".normalize("NFD"),
    "x".repeat(121),
  ])
    assert.equal(isBoardFile(no), false, JSON.stringify(no));
});

test("kept, listed, read: a Board put is written once, a moment later, and listed with its file", async (t) => {
  const { dir, boards } = setup(t, 40);
  assert.deepEqual(boards.list(), { boards: [], bad: [], dir, scratch: false }); // no folder yet
  const put = boards.put("compare-damping", { name: "Compare damping", cards: [] });
  assert.deepEqual(put, {
    file: "compare-damping",
    board: { name: "Compare damping", columns: 6, cards: [] },
    rev: revOf(put.board),
  });
  // a burst: the newest is the one written, and only when the wait is over
  boards.put("compare-damping", { name: "Compare damping", columns: 4, cards: [] });
  boards.put("compare-damping", { name: "Compare damping", columns: 3, cards: [] });
  assert.equal(fs.existsSync(dir), false);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(fs.readFileSync(file(dir, "compare-damping"), "utf8"), 'name = "Compare damping"\ncolumns = 3\n');
  assert.deepEqual(fs.readdirSync(dir), ["compare-damping.toml"]); // no temp file left
  // listing and reading write what is waiting first
  boards.put("b", FULL);
  boards.put("a", { name: "A", cards: [] });
  assert.deepEqual(
    boards.list().boards.map((b) => [b.file, b.board.name]),
    [
      ["a", "A"],
      ["b", FULL.name.trim()],
      ["compare-damping", "Compare damping"],
    ],
  );
  boards.put("a", { name: "A", columns: 2, cards: [] });
  assert.equal(boards.read("a").board.columns, 2);
  refuses(() => boards.read("nope"), 404, /No Board called nope/);
});

test("a Board that isn't one is refused (400), and a file that isn't a Board is reported and left exactly as it is", async (t) => {
  const { dir, boards } = setup(t);
  refuses(() => boards.put("x", { name: "" }), 400, /That isn't a Board: the Board: name must be text/);
  refuses(() => boards.put("x", null), 400, /isn't a Board/);
  refuses(() => boards.put("../x", { name: "X" }), 400, /can't be the name of a Board's file/);
  refuses(() => boards.put("a/b", { name: "X" }), 400, /can't be the name/);
  boards.put("good", { name: "Good", cards: [] });
  boards.flush();
  const broken = 'name = "Broken"\n[[card]]\nid = "a"\nkind = "chart"\n';
  const syntax = "name = \n";
  fs.writeFileSync(file(dir, "broken"), broken);
  fs.writeFileSync(file(dir, "syntax"), syntax);
  fs.writeFileSync(file(dir, ".hidden"), "name = 'x'\n");
  fs.writeFileSync(path.join(dir, "notes.txt"), "not a board");
  const listed = boards.list();
  assert.deepEqual(
    listed.boards.map((b) => b.file),
    ["good"],
  );
  assert.deepEqual(listed.bad, [
    { file: ".hidden", error: "the file's name can't be a Board's" },
    { file: "broken", error: "card 1: kind must be figure, plot, variable" },
    { file: "syntax", error: "line 1: a value is expected" },
  ]);
  // Julix never writes over it: not a put, not a rename; the file is still what it was
  refuses(
    () => boards.put("broken", { name: "Mine", cards: [] }),
    409,
    /broken\.toml isn't a Board file \(card 1: kind/,
  );
  refuses(() => boards.rename("broken", "New name"), 409, /isn't a Board file/);
  boards.flush();
  assert.equal(fs.readFileSync(file(dir, "broken"), "utf8"), broken);
  assert.equal(fs.readFileSync(file(dir, "syntax"), "utf8"), syntax);
  // fixed by hand, it is a Board again, and a put replaces it
  fs.writeFileSync(file(dir, "broken"), 'name = "Fixed"\n');
  assert.equal(boards.read("broken").board.name, "Fixed");
  boards.put("broken", { name: "Fixed", columns: 2, cards: [] });
  boards.flush();
  assert.equal(fs.readFileSync(file(dir, "broken"), "utf8"), 'name = "Fixed"\ncolumns = 2\n');
});

test("a rename: the file is renamed, the name changed in it, the pinned data goes along; a taken name gets -2", (t) => {
  const { dir, boards } = setup(t);
  boards.put("compare-damping", FULL);
  boards.keepPinned("compare-damping", "c3", { values: [1, 2, 3] });
  boards.keepPinned("compare-damping", "ça va", { values: "ü" });
  // while it still waits to be written: the rename writes it first
  const r = boards.rename("compare-damping", "Compare the damping");
  assert.deepEqual(r.file, "compare-the-damping");
  assert.equal(r.board.name, "Compare the damping");
  assert.deepEqual(r.board.cards, readBoard(FULL).cards);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["compare-the-damping", "compare-the-damping.toml"]);
  assert.match(fs.readFileSync(file(dir, "compare-the-damping"), "utf8"), /^name = "Compare the damping"\n/);
  assert.deepEqual(boards.pinned("compare-the-damping", "c3"), { values: [1, 2, 3] });
  assert.deepEqual(boards.pinned("compare-the-damping", "ça va"), { values: "ü" });
  assert.equal(boards.pinned("compare-damping", "c3"), undefined);
  // a name another Board's file has: the next free one
  boards.put("other", { name: "Other", cards: [] });
  assert.equal(boards.rename("other", "Compare the damping").file, "compare-the-damping-2");
  assert.equal(boards.rename("compare-the-damping-2", "Compare the damping").file, "compare-the-damping-2"); // itself
  // a name that only changes in capitals, or in what makes no difference to the file, stays in its file
  const same = boards.rename("compare-the-damping", "COMPARE THE DAMPING!");
  assert.deepEqual([same.file, same.board.name], ["compare-the-damping", "COMPARE THE DAMPING!"]);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    "compare-the-damping",
    "compare-the-damping-2.toml",
    "compare-the-damping.toml",
  ]);
  refuses(() => boards.rename("gone", "x"), 404);
  refuses(() => boards.rename("compare-the-damping", "   "), 400, /name must be text/);
  assert.equal(boards.read("compare-the-damping").board.name, "COMPARE THE DAMPING!"); // refused: unchanged
});

test("names with spaces and accents: a Board made by Julix, a file made by hand, each renamed and removed", (t) => {
  const { dir, boards } = setup(t);
  const made = boards.put(boardFile("Été à Zürich — 日本"), { name: "Été à Zürich — 日本", cards: [] });
  assert.equal(made.file, "été-à-zürich-日本");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(dir, "My board é"), writeBoard({ name: "Mon tableau", columns: 6, cards: [] }));
  assert.deepEqual(
    boards.list().boards.map((b) => [b.file, b.board.name]),
    [
      ["été-à-zürich-日本", "Été à Zürich — 日本"],
      ["My board é", "Mon tableau"],
    ],
  );
  boards.put("My board é", { name: "Mon tableau", columns: 2, cards: [] });
  assert.equal(boards.read("My board é").board.columns, 2);
  assert.equal(boards.rename("My board é", "Café crème").file, "café-crème");
  boards.keepPinned("café-crème", "c1", [1]);
  assert.equal(boards.rename("café-crème", "Thé").file, "thé");
  assert.deepEqual(boards.pinned("thé", "c1"), [1]);
  boards.remove("thé");
  boards.remove("été-à-zürich-日本");
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("removed: the file and its pinned data go, and what waited is not written after it", async (t) => {
  const { dir, boards } = setup(t, 30);
  boards.put("x", { name: "X", cards: [] });
  boards.flush();
  boards.keepPinned("x", "c1", { a: 1 });
  boards.put("x", { name: "X", columns: 2, cards: [] }); // waiting
  boards.remove("x");
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(fs.readdirSync(dir), []);
  refuses(() => boards.remove("x"), 404, /No Board called x/);
  assert.equal(boards.pinned("x", "c1"), undefined);
  boards.keepPinned("y", "c1", 1);
  boards.keepPinned("y", "c1", undefined);
  assert.equal(boards.pinned("y", "c1"), undefined);
});

test("a pinned card's data is its own file, whatever the card's id holds", (t) => {
  const { dir, boards } = setup(t);
  boards.put("p", { name: "P", cards: [] });
  boards.flush();
  boards.keepPinned("p", "../../escape", { x: 1 });
  boards.keepPinned("p", "a b/ç", { x: 2 });
  assert.deepEqual(fs.readdirSync(path.join(dir, "p")).sort(), ["..%2F..%2Fescape.json", "a%20b%2F%C3%A7.json"]);
  assert.deepEqual(boards.pinned("p", "../../escape"), { x: 1 });
  assert.deepEqual(boards.pinned("p", "a b/ç"), { x: 2 });
  assert.equal(fs.existsSync(path.join(dir, "..", "..", "escape.json")), false);
  assert.deepEqual(boards.list().bad, []); // the folder beside the file isn't a Board
});

/** The names `watch` reports, until `want` of them have come (or a second has passed). */
function heard(boards: Boards, floor: string) {
  const got: string[] = [];
  const w = boards.watch(floor, (files) => got.push(...files));
  const until = async (want: (got: string[]) => boolean) => {
    for (let i = 0; i < 100 && !want(got); i++) await new Promise((r) => setTimeout(r, 20));
    return got;
  };
  return { got, until, close: () => w.close() };
}

test("a Board's file changing on disk is heard: a write, a hand edit, a removal, a file made while no folder is", async (t) => {
  const { tmp, dir, boards } = setup(t);
  const floor = tmp; // `.julix/boards` isn't there yet
  const h = heard(boards, floor);
  t.after(() => h.close());
  boards.put("first", { name: "First", cards: [] }); // makes the folder
  boards.flush();
  assert.deepEqual(await h.until((g) => g.includes("first")), ["first"]);
  h.got.length = 0;
  fs.writeFileSync(file(dir, "hand"), 'name = "By hand"\n');
  await h.until((g) => g.includes("hand"));
  assert.deepEqual([...new Set(h.got)], ["hand"]);
  h.got.length = 0;
  fs.rmSync(file(dir, "first"));
  assert.deepEqual([...new Set(await h.until((g) => g.includes("first")))], ["first"]);
  h.got.length = 0;
  // not a Board's file: a pinned datum, a temp file, another kind of file
  boards.keepPinned("hand", "c1", 1);
  fs.writeFileSync(path.join(dir, "notes.txt"), "x");
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(h.got, []);
  // the whole folder removed and made again, by someone else: still heard
  fs.rmSync(path.join(tmp, ".julix"), { recursive: true });
  await new Promise((r) => setTimeout(r, 200));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file(dir, "again"), 'name = "Again"\n');
  assert.ok((await h.until((g) => g.includes("again"))).includes("again"));
});

test("a folder that has Boards already: the watch starts on it", async (t) => {
  const { tmp, dir, boards } = setup(t);
  fs.mkdirSync(dir, { recursive: true });
  const h = heard(boards, tmp);
  t.after(() => h.close());
  fs.writeFileSync(file(dir, "x"), 'name = "X"\n');
  assert.ok((await h.until((g) => g.includes("x"))).includes("x"));
});

// ---- a pin's data (stage 7) ----

const NO_SESSION = { up: () => false, draw: async () => "" };
/** A run's figures as a session leaves them: figure 1 a JulixPlot scene, figure 2 an SVG. */
function aRun(tmp: string) {
  const figures = new Figures(path.join(tmp, ".julix", "figures"), NO_SESSION);
  const run = path.join(tmp, ".julix", "figures", "r1");
  fs.mkdirSync(run, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "fixtures/scenes/fields.json"), path.join(run, "1.json"));
  fs.writeFileSync(path.join(run, "2.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(
    path.join(run, "run.json"),
    JSON.stringify({ id: "r1", kind: "file", source: "a.jl", started: "2026-12-14T14:02:11Z" }),
  );
  return figures;
}

test("a pinned figure: its run's figure copied beside the Board, kept when the run's figures are cleared", (t) => {
  const { tmp, dir, boards } = setup(t);
  const figures = aRun(tmp);
  boards.put("b", { name: "B", cards: [] });
  const scene = boards.pinFigure("b", "c1", figures, "r1", 1);
  const fields = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/scenes/fields.json"), "utf8"));
  assert.deepEqual(scene, {
    kind: "figure",
    run: "r1",
    n: 1,
    source: "a.jl",
    time: "2026-12-14T14:02:11Z",
    mime: "application/vnd.paperboat.figure+json",
    scene: fields,
  });
  const picture = boards.pinFigure("b", "c 2", figures, "r1", 2);
  assert.equal(picture.mime, "image/svg+xml");
  assert.equal(Buffer.from(picture.picture ?? "", "base64").toString(), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(picture.scene, undefined);
  assert.deepEqual(fs.readdirSync(path.join(dir, "b")).sort(), ["c%202.json", "c1.json"]);
  // the run's figures cleared: the copies stay, and read as they were kept
  figures.remove("r1");
  assert.deepEqual(boards.pinOf("b", "c1"), scene);
  assert.deepEqual(boards.pinOf("b", "c 2"), picture);
  refuses(() => boards.pinFigure("b", "c3", figures, "r1", 1), 404);
});

test("a pin's data as the page sends it: a variable's kept, read back, forgotten; what isn't one refused", (t) => {
  const { dir, boards } = setup(t);
  const theta = {
    kind: "variable",
    name: "θ",
    type: "Vector{Float64}",
    summary: "3-element Vector{Float64}",
    values: { kind: "vector", values: [1, "NaN", 3] },
    time: "2026-12-14T14:02:11Z",
  };
  assert.deepEqual(boards.putPin("b", "c1", theta), theta);
  assert.deepEqual(boards.pinOf("b", "c1"), theta);
  // a matrix, a number, none
  for (const values of [
    {
      kind: "matrix",
      rows: [
        [1, 2],
        [3, 4],
      ],
    },
    { kind: "scalar", value: 0.25 },
    // a number with Julia's own text (V2s): 2^53 + 1, 1//3, 0x07 are what that says, not what the double does
    { kind: "scalar", value: "9007199254740993", text: "9007199254740993" },
    { kind: "scalar", value: 0.3333333333333333, text: "1//3" },
    null,
  ])
    assert.deepEqual((boards.putPin("b", "c2", { ...theta, values }) as { values: unknown }).values, values);
  // NaN, Inf and -Inf are kept as text, an integer past 2^53 as its digits; a pin from 0.5.0 kept NaN and ±Inf as null: NaN
  const odd = { kind: "vector", values: ["NaN", "Inf", "-Inf", "123456789012345678901", 2] };
  assert.deepEqual((boards.putPin("b", "c3", { ...theta, values: odd }) as { values: unknown }).values, odd);
  const old = { kind: "series", t: [0, null], channels: [{ label: "y", values: [null, 1] }] };
  assert.deepEqual((boards.putPin("b", "c3", { ...theta, values: old }) as { values: unknown }).values, {
    kind: "series",
    t: [0, "NaN"],
    channels: [{ label: "y", values: ["NaN", 1] }],
  });
  refuses(() => boards.putPin("b", "c1", { ...theta, values: { kind: "vector", values: ["x"] } }), 400, /values/);
  refuses(() => boards.putPin("b", "c1", { ...theta, time: undefined }), 400, /time is missing/);
  refuses(() => boards.putPin("b", "c1", { ...theta, kind: "plot" }), 400, /kind must be/);
  refuses(
    () => boards.putPin("b", "c1", { kind: "figure", run: "r1", n: 1, mime: "x", time: "t" }),
    400,
    /scene or its picture/,
  );
  refuses(() => boards.putPin("../b", "c1", theta), 400);
  assert.deepEqual(boards.pinOf("b", "c1"), theta, "a refused copy leaves the kept one");
  // forgotten: none
  boards.keepPinned("b", "c1", undefined);
  refuses(() => boards.pinOf("b", "c1"), 404);
  // a file that isn't a copy: reported, left as it is
  fs.writeFileSync(path.join(dir, "b", "c9.json"), "{ not json");
  refuses(() => boards.pinOf("b", "c9"), 409);
  assert.equal(fs.readFileSync(path.join(dir, "b", "c9.json"), "utf8"), "{ not json");
  assert.throws(() => readPinned([]), BoardInvalid);
});

test("two pages: a change names the revision it was made on; one made on an older one is refused with the Board now", (t) => {
  const { boards } = setup(t);
  const made = boards.put("b", { name: "B", cards: [{ id: "w", kind: "variable", name: "ω" }] }, null);
  assert.equal(made.rev, revOf(made.board));
  // a new Board named again as new: it is there now
  assert.throws(
    () => boards.put("b", { name: "B", cards: [] }, null),
    (e: unknown) => e instanceof BoardChanged && e.status === 409 && e.board?.cards[0]?.id === "w",
  );
  // page A's change on the revision it read is taken; page B's, on the same one, is refused with A's Board
  const a = boards.put("b", { name: "B", cards: [] }, made.rev);
  assert.throws(
    () => boards.put("b", { name: "B renamed", cards: [{ id: "w", kind: "variable", name: "ω" }] }, made.rev),
    (e: unknown) => e instanceof BoardChanged && e.id === "julix.msg.board-changed" && e.board?.cards.length === 0,
  );
  // made again on A's, it is taken
  assert.equal(boards.put("b", { name: "B renamed", cards: [] }, a.rev).board.name, "B renamed");
  // without a revision a Board is taken whatever it is now (as before)
  assert.equal(boards.put("b", { name: "C", cards: [] }).board.name, "C");
  // a Board gone meanwhile: a change on a revision of it is refused, with none
  boards.flush();
  const rev = boards.read("b").rev;
  boards.remove("b");
  assert.throws(
    () => boards.put("b", { name: "C", cards: [] }, rev),
    (e: unknown) => e instanceof BoardChanged && e.board === null,
  );
  // a hand edit changes the revision
  boards.put("h", { name: "H", cards: [] });
  boards.flush();
  const before = boards.read("h").rev;
  fs.writeFileSync(path.join(boards.dir, "h.toml"), 'name = "H"\ncolumns = 3\n');
  assert.notEqual(boards.read("h").rev, before);
  assert.throws(() => boards.put("h", { name: "H", cards: [] }, before), BoardChanged);
});

test("a Board removed stays removed: a change made on it, or as made on no Board, is refused unless the page makes a new one", (t) => {
  const { boards } = setup(t);
  const made = boards.put("b", { name: "B", cards: [{ id: "w", kind: "variable", name: "ω" }] }, null);
  boards.flush();
  boards.remove("b");
  const gone = (e: unknown) => e instanceof BoardChanged && e.status === 409 && e.board === null;
  // a page that missed the removal: its change on the Board it read, and that change sent again as a new Board
  assert.throws(() => boards.put("b", { name: "B", cards: [] }, made.rev), gone);
  assert.throws(() => boards.put("b", { name: "B", cards: [] }, null), gone);
  boards.flush();
  assert.equal(fs.existsSync(path.join(boards.dir, "b.toml")), false, "nothing written: the removal holds");
  // a Board made here as a new one (New board, Open in Board, Undo of the removal) is kept, and a change on it after
  const back = boards.put("b", { name: "B", cards: [] }, null, true);
  assert.equal(boards.put("b", { name: "B2", cards: [] }, back.rev).board.name, "B2");
  // a Board never there: made on no Board, it is new
  assert.equal(boards.put("n", { name: "N", cards: [] }, null).board.name, "N");
  // renamed away: the old file is gone as a removed one is, the new one takes changes
  boards.flush();
  const r = boards.rename("n", "Other");
  assert.equal(r.file, "other");
  assert.throws(() => boards.put("n", { name: "N", cards: [] }, null), gone);
  assert.equal(boards.put("other", { name: "Other", cards: [] }, r.rev).board.name, "Other");
});

test("a write that fails is said, kept as the Board the server holds, tried again, and said again once written", async (t) => {
  const tmp = tempDir("julix-boards-");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, ".julix", "boards");
  const boards = new Boards(dir, 10, { retry: 40 });
  t.after(() => boards.close());
  const told: [string, string, string | null][] = [];
  boards.onWrite = (file, name, error) => told.push([file, name, error]);
  // the file can't be written: where its temporary file goes is a folder
  const blocker = path.join(dir, `b.toml.${process.pid}.tmp`);
  fs.mkdirSync(blocker, { recursive: true });
  boards.put("b", { name: "B", columns: 2, cards: [] });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(fs.existsSync(path.join(dir, "b.toml")), false);
  assert.equal(told.length, 1, "said once");
  assert.deepEqual(told[0].slice(0, 2), ["b", "B"]);
  assert.match(told[0][2] ?? "", /EISDIR|directory/i);
  const listed = boards.list();
  assert.deepEqual(
    listed.boards.map((b) => [b.file, b.board.columns]),
    [["b", 2]],
    "listed as the server holds it",
  );
  assert.equal(listed.failing?.[0]?.file, "b");
  // a change meanwhile is kept too, and the one written
  boards.put("b", { name: "B", columns: 3, cards: [] }, revOf(listed.boards[0].board));
  assert.equal(told.length, 1, "the same failure isn't said again");
  fs.rmSync(blocker, { recursive: true });
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, "b.toml")); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(fs.readFileSync(path.join(dir, "b.toml"), "utf8"), 'name = "B"\ncolumns = 3\n', "tried again: written");
  assert.deepEqual(told.at(-1), ["b", "B", null], "said once written");
  assert.equal(boards.list().failing, undefined);
});
