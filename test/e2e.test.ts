// End to end against the real paperboatd and a real Julia runtime (podman, or native). Skipped where
// there is no daemon to start: set PAPERBOATD, or have paperboatd on PATH. The first run pulls and
// compiles, so it is slow once.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Control, type Lease } from "../server/control.ts";
import { Examples, scratchFor } from "../server/examples.ts";
import { Folder } from "../server/folder.ts";
import { depsVolumes } from "../server/packages.ts";
import { JuliaSession } from "../server/session.ts";
import type { Run } from "../shared/types.ts";

const daemon =
  process.env.PAPERBOATD ??
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((d) => path.join(d, "paperboatd"))
    .find((p) => fs.existsSync(p));
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (`npm test` runs in one: scripts/sandbox.sh)
if (daemon) execFileSync(new URL("../scripts/sandbox.sh", import.meta.url).pathname, ["--check"], { stdio: "inherit" });
const done = async (r: Run) => {
  while (r.state !== "done" && r.state !== "failed") await new Promise((z) => setTimeout(z, 50));
  return r;
};

test("a script runs in a Julia session lease: output, figures, variables, errors at their line", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-")));
  fs.mkdirSync(path.join(folder.root, "sub"));
  fs.writeFileSync(path.join(folder.root, "sub", "data.txt"), "42\n");
  const events: Record<string, unknown>[] = [];
  const s = new JuliaSession(folder, new Control(), (e) => events.push(e));
  try {
    // a file runs in its folder; println streams; the last value is the result
    const a = await done(
      s.run("file", "sub/a.jl", 'println(read("data.txt", String) |> strip, " ", basename(pwd()))\nx = 6 * 7'),
    );
    assert.equal(a.state, "done", JSON.stringify(a.outputs));
    assert.deepEqual(a.outputs, [
      { type: "stream", name: "stdout", text: "42 sub\n" },
      { type: "result", data: { "text/plain": "42" } },
    ]);
    assert.equal(a.runtime?.name, "julia");

    // @__DIR__, @__FILE__ and a relative include are the file's own, in a subfolder, even after its code cd's (#46):
    // run whole, a selection and a line of it; the console is a REPL in the folder's root
    fs.writeFileSync(path.join(folder.root, "sub", "helper.jl"), "helped = basename(@__DIR__)\n");
    const here =
      'println(realpath(@__DIR__) == realpath(joinpath(ENV["PAPERBOAT_PROJECT"], "sub")), " ", basename(@__FILE__), " ", include("helper.jl"))';
    for (const [kind, line] of [
      ["file", 1],
      ["cell", 3],
      ["line", 7],
    ] as const) {
      const r = await done(s.run(kind, "sub/b.jl", `cd(ENV["PAPERBOAT_PROJECT"]); ${here}`, line));
      assert.deepEqual(
        r.outputs,
        [{ type: "stream", name: "stdout", text: "true b.jl sub\n" }],
        `${kind}: ${JSON.stringify(r.outputs)}`,
      );
    }
    const k = await done(
      s.run(
        "console",
        "console",
        'println(@__DIR__() == pwd() == realpath(ENV["PAPERBOAT_PROJECT"]), " ", include("sub/helper.jl"))',
      ),
    );
    assert.deepEqual(k.outputs, [{ type: "stream", name: "stdout", text: "true sub\n" }], JSON.stringify(k.outputs));

    // what Simplicial takes (Julix's shared variables): numbers, booleans, text, matrices by rows (a vector a
    // column), a big array with a note; names a station variable can't have and other values left out
    const sv = await done(
      s.run(
        "console",
        "console",
        'k = 2.5; flag = true; label = "cart"; A = [1 2; 3 4]; v = [1.5, 2.5]; big = zeros(70, 70); θ = 1; f(x) = x',
      ),
    );
    assert.equal(sv.state, "done", JSON.stringify(sv.outputs));
    const shared = Object.fromEntries((await s.shared()).map((x) => [x.name, x]));
    assert.deepEqual(shared.k, { name: "k", type: "number", value: 2.5 });
    assert.deepEqual(shared.flag, { name: "flag", type: "boolean", value: true });
    assert.deepEqual(shared.label, { name: "label", type: "text", value: "cart" });
    assert.deepEqual(shared.A, { name: "A", type: "matrix", value: "1.0 2.0; 3.0 4.0" });
    assert.deepEqual(shared.v, { name: "v", type: "matrix", value: "1.5; 2.5" });
    assert.match(shared.big.note ?? "", /too large to share live \(4900 values/);
    assert.equal(shared.θ, undefined);
    assert.equal(shared.f, undefined);

    // a figure script run whole (test/figures.jl): its two display() calls are figures (its last value, a loop, is nothing)
    const b = await done(s.run("file", "figures.jl", fs.readFileSync(new URL("figures.jl", import.meta.url), "utf8")));
    assert.equal(b.state, "done", JSON.stringify(b.outputs));
    assert.deepEqual(
      b.outputs.filter((o) => o.type === "figure").map((o) => (o as { n: number }).n),
      [1, 2],
    );
    assert.match(fs.readFileSync(s.figures.file(b.id, 1), "utf8"), /^<svg/);
    assert.deepEqual(
      s.figures
        .list()
        .filter((f) => f.run === b.id)
        .map((f) => f.mime),
      ["image/svg+xml", "image/svg+xml"],
    );

    // a value that shows itself as the Paperboat figure MIME (as JulixPlot's Figure does) is kept as its JSON,
    // with no image rendered beside it (needs the runtime that passes the MIME: paperboat 3d6ed80)
    const fig = await done(
      s.run(
        "console",
        "console",
        `struct PBFig end
Base.show(io::IO, ::MIME"application/vnd.paperboat.figure+json", ::PBFig) = print(io, "{\\"scene\\":{\\"id\\":\\"f\\"},\\"buffers\\":\\"\\"}")
Base.show(io::IO, ::MIME"image/svg+xml", ::PBFig) = error("rendered")
PBFig()`,
      ),
    );
    assert.equal(fig.state, "done", JSON.stringify(fig.outputs));
    assert.deepEqual(fig.outputs, [{ type: "figure", n: 1, mime: "application/vnd.paperboat.figure+json" }]);
    assert.deepEqual(JSON.parse(fs.readFileSync(s.figures.file(fig.id, 1), "utf8")), {
      scene: { id: "f" },
      buffers: "",
    });

    // variables arrive after each run
    assert.ok(
      s.variables.some((v) => v.name === "x" && v.summary === "42"),
      JSON.stringify(s.variables),
    );
    assert.ok(
      s.variables.some((v) => v.name === "K" && v.type === "Float64"),
      JSON.stringify(s.variables),
    );
    assert.ok(events.some((e) => e.type === "variables"));

    // a cell from line 5 fails at line 6 of its file, as the traceback says
    const c = await done(s.run("cell", "sub/a.jl", '## broken\nerror("boom")', 5));
    assert.equal(c.state, "failed");
    const err = c.outputs.at(-1) as { type: "error"; error: { message: string; traceback?: string } };
    assert.match(err.error.message, /boom/);
    assert.match(err.error.traceback ?? "", /sub\/a\.jl:6/);

    // the editor's questions pass through as the runtime answers them: completion (\pi Tab is π), lint
    assert.ok(((await s.ask("complete", { code: "\\pi", pos: 3 })) as { matches: string[] }).matches.includes("π"));
    const lint = (await s.ask("lint", { code: "x = (1, 2" })) as { problems: { severity: string }[] };
    assert.ok(
      lint.problems.some((p) => p.severity === "error"),
      JSON.stringify(lint),
    );

    // a variable's numbers for the Workspace plot, without touching `ans`
    await done(s.run("console", "console", "M = [1.0 2; 3 4]; ans_before = 7"));
    assert.deepEqual(await s.values("M"), {
      kind: "matrix",
      rows: [
        [1, 2],
        [3, 4],
      ],
    });
    assert.deepEqual(await s.values("h").then((v) => v && v.kind === "vector" && v.values.length), 200);
    assert.deepEqual(await s.values("K"), { kind: "scalar", value: 4.97, text: "4.97" });
    assert.equal(await s.values("nope"), null); // only a name the session listed

    // a scalar comes with Julia's own `show` of it, besides its number (V2s): what a double cannot say, it says
    await done(
      s.run(
        "console",
        "console",
        "s_big = 2^53 + 1; s_third = 1/3; s_e20 = 1e20; s_negzero = -0.0; s_u8 = UInt8(7); s_rat = 1//3; s_true = true; s_f32 = 0.1f0",
      ),
    );
    const texts = async (names: string[]) =>
      Promise.all(names.map(async (n) => (await s.values(n)) as { value: unknown; text: string }));
    assert.deepEqual(await texts(["s_big", "s_third", "s_e20", "s_negzero", "s_u8", "s_rat", "s_true", "s_f32"]), [
      { kind: "scalar", value: "9007199254740993", text: "9007199254740993" },
      { kind: "scalar", value: 1 / 3, text: "0.3333333333333333" },
      { kind: "scalar", value: 1e20, text: "1.0e20" },
      { kind: "scalar", value: -0, text: "-0.0" },
      { kind: "scalar", value: 7, text: "0x07" },
      { kind: "scalar", value: 1 / 3, text: "1//3" },
      { kind: "scalar", value: 1, text: "true" },
      { kind: "scalar", value: Math.fround(0.1), text: "0.1f0" },
    ]);

    // the variable editor sets the same name, keeping its element type
    await s.setValues("M", [
      [1, 2],
      [3, 40],
    ]);
    assert.deepEqual(await s.values("M"), {
      kind: "matrix",
      rows: [
        [1, 2],
        [3, 40],
      ],
    });
    await done(s.run("console", "console", "Mi = [1 2; 3 4];"));
    await s.setValues("Mi", [
      [5, 6],
      [7, 8],
    ]);
    assert.equal(s.variables.find((v) => v.name === "Mi")?.type, "Matrix{Int64}");
    await assert.rejects(s.setValues("nope", 1));
    // what it did not change stays: NaN, Inf, -Inf, Int64's typemax and typemin, an Int8 stays an Int8 (E1)
    await done(
      s.run(
        "console",
        "console",
        "vn = [1.0, NaN, Inf, -Inf, 0.5]; vx = [typemax(Int64), typemin(Int64), 5]; v8 = Int8[1, 2]",
      ),
    );
    await s.setValues("vn", [1, "NaN", "Inf", "-Inf", 0.25]);
    assert.deepEqual(await s.values("vn"), { kind: "vector", values: [1, "NaN", "Inf", "-Inf", 0.25] });
    await s.setValues("vx", ["9223372036854775807", "-9223372036854775808", 7]);
    assert.deepEqual(await s.values("vx"), {
      kind: "vector",
      values: ["9223372036854775807", "-9223372036854775808", 7],
    });
    await s.setValues("v8", [1, 3]);
    assert.equal(s.variables.find((v) => v.name === "v8")?.type, "Vector{Int8}");

    // Help: names the session reaches, and a docstring as HTML
    assert.ok((await s.helpItems("argmin")).some((i) => i.id === "Base.argmin" && i.kind === "function"));
    assert.match(await s.helpPage("Base.argmin"), /<pre><code>argmin/);
  } finally {
    s.close();
  }
});

test("clear() starts the session afresh mid-run, clc() clears the console, as the old Julix's did", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-")));
  // a project that lists JulixPlot: nothing to add or instantiate, so the session starts without the network (what
  // this checks is the session's, not the packages')
  fs.writeFileSync(
    path.join(folder.root, "Project.toml"),
    '[deps]\nJulixPlot = "00000000-0000-0000-0000-000000000000"\n',
  );
  const events: Record<string, unknown>[] = [];
  const s = new JuliaSession(folder, new Control(), (e) => events.push(e));
  try {
    const before = await done(s.run("file", "a.jl", 'x = 1\nprintln("before")'));
    assert.equal(before.state, "done", JSON.stringify(before.outputs));
    // clear() between statements: x is gone, what the run defines after it stays; clc(): what it printed before goes
    const r = await done(
      s.run(
        "file",
        "a.jl",
        'clc()\nold = 3\nclear()\ny = 2\nprintln(isdefined(@__MODULE__, :x), " ", isdefined(@__MODULE__, :old))\nclc()\nprintln("after")',
      ),
    );
    assert.equal(r.state, "done", JSON.stringify(r.outputs));
    assert.deepEqual(r.outputs, [{ type: "stream", name: "stdout", text: "after\n" }]);
    assert.deepEqual(
      s.runs.map((x) => x.id),
      [r.id],
      "the console holds only this run",
    );
    assert.equal(events.filter((e) => e.type === "clc").length, 2);
    assert.deepEqual(
      s.variables.map((v) => v.name),
      ["y"],
    );
    // an error after clear() is at its own line in the file
    const bad = await done(s.run("file", "a.jl", 'clear()\nz = 1\nerror("boom")'));
    assert.equal(bad.state, "failed");
    const err = bad.outputs.at(-1) as { type: "error"; error: { traceback?: string } };
    assert.match(err.error.traceback ?? "", /a\.jl:3/);
  } finally {
    s.close();
  }
});

test("a fresh deps volume gets JulixPlot before the first session: added to a new folder, a Manifest that pins it instantiated", {
  skip: !daemon && "no paperboatd",
  timeout: 1_200_000,
}, async () => {
  const using = "using JulixPlot; print(pathof(JulixPlot))";
  // a new folder: JulixPlot is there, from the julixplot package (in @paperboat, for every folder: paperboat#260), else
  // added to the folder (its Project.toml and Manifest.toml written; a paperboat without that package)
  const a = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-new-")));
  const control = new Control();
  const sa = new JuliaSession(a, control, () => {});
  const ra = await done(sa.run("console", "console", using));
  sa.close();
  assert.equal(ra.state, "done", JSON.stringify(ra.outputs));
  // the same Project and Manifest as an example opened in place (read-only, in a paperboat-examples checkout): its
  // deps volume is a fresh one, but the shared depot behind it already holds the Manifest's packages (a's): nothing is
  // installed, the session reads them there, and the example isn't written
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-example-")));
  const root = path.join(tmp, "paperboat-examples"),
    ex = path.join(root, "julix", "03-plot");
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, "example.toml"), 'kind = "julix"\napp = "julix"\nname = "03 Plot"\n');
  const env = fs.existsSync(path.join(a.root, "Manifest.toml"))
    ? a.root
    : await (async (c) => {
        try {
          return path.join((await depsVolumes(c, a.root)).shared ?? "", "environments", "paperboat");
        } finally {
          c.close();
        }
      })(new Control());
  for (const f of ["Project.toml", "Manifest.toml"]) fs.copyFileSync(path.join(env, f), path.join(ex, f));
  const g = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" });
  g("init", "-q");
  g("add", ".");
  g("commit", "-qm", "examples");
  const b = new Folder(ex, { locked: (p) => p === root || p.startsWith(root + path.sep), scratch: scratchFor });
  assert.equal(b.readOnly, true);
  const manifest = fs.readFileSync(path.join(b.root, "Manifest.toml"), "utf8");
  fs.chmodSync(b.root, 0o555);
  const events: Record<string, unknown>[] = [];
  const control2 = new Control();
  assert.equal((await depsVolumes(control2, b.root)).own, null);
  const sb = new JuliaSession(b, control2, (e) => events.push(e));
  try {
    const rb = await done(sb.run("console", "console", using));
    assert.equal(rb.state, "done", JSON.stringify(rb.outputs));
    // the shared deps volume's (paperboat#167: a read-only lease reads it at /work/shared-deps in a container), the state folder's natively
    assert.match(JSON.stringify(rb.outputs), /\/(?:shared-)?deps\/(?:[^"]*\/)?packages\/JulixPlot\//);
    assert.ok(
      !events.some((e) => e.type === "session" && /from the Manifest/.test(String(e.detail))),
      "the start installs nothing the shared depot holds",
    );
    assert.equal(fs.readFileSync(path.join(b.root, "Manifest.toml"), "utf8"), manifest);
    assert.deepEqual(fs.readdirSync(b.root).sort(), ["Manifest.toml", "Project.toml", "example.toml"]);
    assert.equal(g("status", "--porcelain", "--ignored"), "");
  } finally {
    sb.close();
    fs.chmodSync(b.root, 0o755);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("an example run in place leaves its checkout byte for byte as git has it (paperboat#75)", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-ex-")));
  const root = path.join(tmp, "paperboat-examples"),
    ex = path.join(root, "julix", "01-out");
  fs.mkdirSync(path.join(ex, "sub"), { recursive: true });
  fs.writeFileSync(path.join(ex, "example.toml"), 'kind = "julix"\napp = "julix"\nname = "01 Out"\n');
  fs.writeFileSync(path.join(ex, "Project.toml"), "[deps]\n");
  fs.writeFileSync(path.join(ex, "sub", "data.txt"), "42\n");
  // what the examples do: read beside themselves, write out/, show a figure
  fs.writeFileSync(
    path.join(ex, "sub", "main.jl"),
    `n = parse(Int, strip(read("data.txt", String)))
mkpath("out"); write("out/results.toml", "n = $n\\n"); write("beside.txt", "x")
struct Pic end
Base.show(io::IO, ::MIME"image/svg+xml", ::Pic) = print(io, "<svg xmlns='http://www.w3.org/2000/svg'/>")
display(Pic())
println(n, " ", read("out/results.toml", String) |> strip, " ", startswith(pwd(), ENV["PAPERBOAT_PROJECT"]))
`,
  );
  const g = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, encoding: "utf8" });
  g("init", "-q");
  g("add", ".");
  g("commit", "-qm", "examples");
  const folder = new Folder(ex, { locked: (p) => p === root || p.startsWith(root + path.sep), scratch: scratchFor });
  const events: Record<string, unknown>[] = [];
  const s = new JuliaSession(folder, new Control(), (e) => events.push(e));
  try {
    assert.equal(folder.readOnly, true);
    const a = await done(s.run("file", "sub/main.jl", fs.readFileSync(path.join(ex, "sub", "main.jl"), "utf8")));
    assert.equal(a.state, "done", JSON.stringify(a.outputs));
    assert.deepEqual(
      a.outputs.filter((o) => o.type === "stream"),
      [{ type: "stream", name: "stdout", text: "42 n = 42 false\n" }],
    );
    assert.deepEqual(
      a.outputs.filter((o) => o.type === "figure"),
      [{ type: "figure", n: 1, mime: "image/svg+xml" }],
    );
    assert.ok(s.figures.file(a.id, 1).startsWith(folder.data) && !folder.data.startsWith(root), folder.data);
    // a cell and the console, in the same scratch copy: what the run wrote is there
    const c = await done(s.run("cell", "sub/main.jl", 'println(read("out/results.toml", String))', 1));
    assert.equal(c.state, "done", JSON.stringify(c.outputs));
    const k = await done(s.run("console", "console", 'isfile("sub/out/results.toml")'));
    assert.deepEqual(k.outputs, [{ type: "result", data: { "text/plain": "true" } }]);
    // @__DIR__ is the file's folder in the scratch copy, where the run wrote out/ (#46)
    const d = await done(
      s.run(
        "line",
        "sub/main.jl",
        '(@__DIR__() == pwd(), isfile(joinpath(@__DIR__, "out", "results.toml")), startswith(@__FILE__, ENV["PAPERBOAT_PROJECT"]))',
        2,
      ),
    );
    assert.deepEqual(
      d.outputs,
      [{ type: "result", data: { "text/plain": "(true, true, false)" } }],
      JSON.stringify(d.outputs),
    );
    assert.equal(g("status", "--porcelain", "--ignored"), ""); // nothing new, nothing changed, not even an ignored file
    // its Project.toml lists no JulixPlot, and none was added: an example runs with the packages it lists
    assert.ok(
      !events.some((e) => e.type === "session" && /JulixPlot/.test(String(e.detail))),
      JSON.stringify(events.filter((e) => e.type === "session")),
    );
  } finally {
    s.close();
    fs.rmSync(folder.data, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("an example's lease is read-only: a write into it by absolute path is refused, its scratch takes writes (paperboat#85)", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async (t) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-ro-")));
  const root = path.join(tmp, "paperboat-examples"),
    ex = path.join(root, "julix", "05-ro");
  fs.mkdirSync(path.join(ex, "sub"), { recursive: true });
  fs.writeFileSync(path.join(ex, "example.toml"), 'kind = "julix"\napp = "julix"\nname = "05 Read-only"\n');
  fs.writeFileSync(path.join(ex, "Project.toml"), "[deps]\n");
  fs.writeFileSync(path.join(ex, "sub", "data.txt"), "42\n");
  fs.writeFileSync(
    path.join(ex, "sub", "main.jl"),
    'mkpath("out"); write("out/r.txt", "1"); write(joinpath(tempdir(), "julix-ro.txt"), "1"); println(read("data.txt", String) |> strip)\n',
  );
  const g = (...a: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root, encoding: "utf8" });
  g("init", "-q");
  g("add", ".");
  g("commit", "-qm", "examples");
  // as `paperboat example open julix/05-ro` starts the server: $PAPERBOAT_EXAMPLE, on the example's folder
  const known = new Examples(async () => [], { id: "julix/05-ro", folder: ex });
  await known.ready;
  const folder = new Folder(ex, { locked: (p) => known.locked(p), scratch: scratchFor });
  assert.equal(folder.readOnly, true);
  const control = new Control();
  const s = new JuliaSession(folder, control, () => {});
  try {
    // the script runs, writing beside itself (its scratch copy) and to the temp folder
    const a = await done(s.run("file", "sub/main.jl", fs.readFileSync(path.join(ex, "sub", "main.jl"), "utf8")));
    assert.equal(a.state, "done", JSON.stringify(a.outputs));
    assert.deepEqual(a.outputs, [{ type: "stream", name: "stdout", text: "42\n" }]);
    const lease = (await control.call<Lease[]>("ps")).find((l) => l.owner === `julix:${ex}`);
    assert.ok(lease, "the session's lease");
    if (lease.readonly !== true) {
      t.skip(`paperboatd ${lease.id}: no read-only projects (v0.2.0-beta.9 or later has them)`);
      return;
    }
    t.diagnostic(`backend ${lease.backend}`);
    // the example itself, by its absolute path: the runtime's own path to it, and natively the host's too
    const P = 'ENV["PAPERBOAT_PROJECT"]';
    const writes = [
      `write(joinpath(${P}, "sub", "new.txt"), "x")`,
      `open(io -> print(io, "x"), joinpath(${P}, "sub", "data.txt"), "w")`, // truncates an existing file
      `open(io -> print(io, "x"), joinpath(${P}, "sub", "data.txt"), "a")`,
      `mkdir(joinpath(${P}, "made"))`,
      `rm(joinpath(${P}, "sub", "data.txt"))`,
      ...(lease.backend === "native" ? [`write(${JSON.stringify(path.join(ex, "host.txt"))}, "x")`] : []),
    ];
    for (const [i, code] of writes.entries()) {
      const kind = (["cell", "file", "console"] as const)[i % 3];
      const r = await done(s.run(kind, kind === "console" ? "console" : "sub/main.jl", code));
      assert.equal(r.state, "failed", `${kind} ${code}: ${JSON.stringify(r.outputs)}`);
      assert.match(JSON.stringify(r.outputs), /is read-only: it is an example; copy it/, `${kind} ${code}`);
    }
    // the scratch copy still takes writes, and what the script wrote is there
    const k = await done(
      s.run(
        "console",
        "console",
        'write("sub/after.txt", "y"); (read("sub/out/r.txt", String), isfile(joinpath(tempdir(), "julix-ro.txt")))',
      ),
    );
    assert.deepEqual(k.outputs, [{ type: "result", data: { "text/plain": '("1", true)' } }], JSON.stringify(k.outputs));
    assert.equal(fs.readFileSync(path.join(ex, "sub", "data.txt"), "utf8"), "42\n");
    assert.equal(g("status", "--porcelain", "--ignored"), ""); // byte for byte as git has it
  } finally {
    s.close();
    fs.rmSync(folder.data, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a script writes into the folder the user opened: beside itself, as the user (the owner, 2026-12-08)", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-")));
  fs.writeFileSync(
    path.join(folder.root, "Project.toml"),
    '[deps]\nJulixPlot = "00000000-0000-0000-0000-000000000000"\n',
  ); // no JulixPlot to add
  fs.mkdirSync(path.join(folder.root, "sub"));
  const control = new Control();
  const s = new JuliaSession(folder, control, () => {});
  try {
    // what `save("figure.svg", fig)` and a CSV do: a relative name, in the script's folder
    const r = await done(
      s.run(
        "file",
        "sub/plot.jl",
        'write("figure.svg", "<svg/>"); mkpath("out"); write(joinpath("out", "data.csv"), "a,b\\n1,2\\n")',
      ),
    );
    assert.equal(r.state, "done", JSON.stringify(r.outputs));
    const lease = (await control.call<Lease[]>("ps")).find((l) => l.owner === `julix:${folder.root}`);
    assert.ok(lease, "the session's lease");
    assert.notEqual(lease.readonly, true);
    for (const f of ["sub/figure.svg", "sub/out", "sub/out/data.csv"]) {
      const st = fs.statSync(path.join(folder.root, f));
      assert.equal(st.uid, process.getuid?.(), `${f} is the user's (${lease.backend})`);
      assert.equal(st.gid, process.getgid?.(), `${f}'s group is the user's (${lease.backend})`);
    }
    assert.equal(fs.readFileSync(path.join(folder.root, "sub", "out", "data.csv"), "utf8"), "a,b\n1,2\n");
  } finally {
    s.close();
    fs.rmSync(folder.root, { recursive: true, force: true });
  }
});

test("a JulixPlot figure saves as SVG and PNG from the session, as it was shown; the newest kept, none after a restart", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-")));
  fs.writeFileSync(
    path.join(folder.root, "Project.toml"),
    '[deps]\nJulixPlot = "00000000-0000-0000-0000-000000000000"\n',
  ); // no JulixPlot to add
  const s = new JuliaSession(folder, new Control(), () => {});
  // JulixPlot's part of it: a figure that shows as the figure MIME with its id, and draws itself as SVG or PNG
  const JP = `module JulixPlot
mutable struct Figure; serial::Int; label::String; data::Vector{Float64}; end
Figure(serial, label) = Figure(serial, label, Float64[])
struct FigureAxisPlot; figure::Figure; end
figure_id(f::Figure) = "figure-$(f.serial)"
render(f::Figure; format = :png) = format === :svg ? Vector{UInt8}("<svg><title>$(f.label)</title></svg>") : UInt8[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, length(f.label)]
Base.show(io::IO, ::MIME"application/vnd.paperboat.figure+json", f::Union{Figure, FigureAxisPlot}) =
    print(io, "{\\"scene\\":{\\"id\\":\\"figure-$((f isa Figure ? f : f.figure).serial)\\"},\\"buffers\\":\\"\\"}")
end`;
  const svg = async (run: string, n: number) => (await s.figures.bytes(run, n, "svg"))?.toString("utf8");
  try {
    assert.equal((await done(s.run("console", "console", JP))).state, "done");
    // shown with display(), then changed: what saves is what was shown; a FigureAxisPlot too; the last value too
    const r = await done(
      s.run(
        "file",
        "plot.jl",
        `f = JulixPlot.Figure(1, "one"); display(f); f.label = "changed"
display(JulixPlot.FigureAxisPlot(JulixPlot.Figure(2, "two")))
JulixPlot.Figure(3, "last")`,
      ),
    );
    assert.equal(r.state, "done", JSON.stringify(r.outputs));
    assert.deepEqual(
      r.outputs.filter((o) => o.type === "figure").map((o) => (o as { n: number }).n),
      [1, 2, 3],
    );
    for (const n of [1, 2, 3]) assert.deepEqual(s.figures.formats(r.id, n), { formats: ["svg", "png"] });
    assert.equal(await svg(r.id, 1), "<svg><title>one</title></svg>");
    assert.equal(await svg(r.id, 2), "<svg><title>two</title></svg>");
    assert.equal(await svg(r.id, 3), "<svg><title>last</title></svg>");
    assert.deepEqual(
      [...(await s.figures.bytes(r.id, 3, "png"))!],
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4],
    );
    // `ans` is still the script's
    const a = await done(s.run("console", "console", "ans.label"));
    assert.deepEqual(a.outputs, [{ type: "result", data: { "text/plain": '"last"' } }]);
    // clear() keeps them (they are in Main); more than KEPT later, the oldest go: PNG only, and why
    await done(s.run("console", "console", "clear()\nx = 1"));
    assert.equal(await svg(r.id, 1), "<svg><title>one</title></svg>");
    assert.equal((await done(s.run("console", "console", JP))).state, "done"); // the fresh namespace's own
    const many = await done(
      s.run("file", "many.jl", "for i in 1:20; display(JulixPlot.Figure(100 + i, string(i))); end"),
    );
    assert.equal(many.state, "done", JSON.stringify(many.outputs));
    assert.deepEqual(s.figures.formats(r.id, 3).formats, ["png"]);
    assert.match(s.figures.formats(r.id, 3).why ?? "", /Only the 20 newest figures, 512 MB together, save as SVG/);
    assert.equal(await s.figures.bytes(r.id, 3, "svg"), null);
    assert.equal(await svg(many.id, 1), "<svg><title>1</title></svg>");
    assert.equal(await svg(many.id, 20), "<svg><title>20</title></svg>");
    // the bytes they take, together, are limited too (KEPT_BYTES): one larger isn't kept, and the oldest go first
    const big = await done(s.run("file", "big.jl", 'display(JulixPlot.Figure(200, "big", zeros(80 * 2^20))); GC.gc()'));
    assert.equal(big.state, "done", JSON.stringify(big.outputs));
    assert.equal(await s.figures.bytes(big.id, 1, "svg"), null); // 640 MB: not kept
    assert.deepEqual(s.figures.formats(big.id, 1).formats, ["png"]); // and now the server knows: PNG, and why
    assert.match(s.figures.formats(big.id, 1).why ?? "", /512 MB together/);
    assert.equal(await svg(many.id, 20), "<svg><title>20</title></svg>"); // nothing else went for it
    const two = await done(
      s.run(
        "file",
        "two.jl",
        'for i in 1:2; display(JulixPlot.Figure(300 + i, "mid$i", zeros(36 * 2^20))); end; GC.gc()',
      ),
    );
    assert.equal(two.state, "done", JSON.stringify(two.outputs));
    assert.equal(await svg(two.id, 2), "<svg><title>mid2</title></svg>");
    assert.equal(await s.figures.bytes(two.id, 1, "svg"), null); // 288 MB each: the first went for the second
    assert.equal(await s.figures.bytes(many.id, 20, "svg"), null); // and every older one before it
    // a restart: none kept, PNG only (the page's drawing)
    s.restart();
    assert.deepEqual(s.figures.formats(many.id, 20).formats, ["png"]);
    assert.match(s.figures.formats(many.id, 20).why ?? "", /run the script again to save it as SVG/);
  } finally {
    s.close();
    fs.rmSync(folder.root, { recursive: true, force: true });
  }
});

test("an eager session starts as the folder opens, warmed; a run sent meanwhile waits queued (#43)", {
  skip: !daemon && "no paperboatd",
  timeout: 600_000,
}, async () => {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "julix-e2e-warm-")));
  fs.writeFileSync(
    path.join(folder.root, "Project.toml"),
    '[deps]\nJulixPlot = "a0581f93-fa5f-40d4-84b8-c56ea884187e"\n',
  ); // listed: no install for this test
  const states: string[] = [];
  const s = new JuliaSession(
    folder,
    new Control(),
    (e) => {
      if (e.type === "session") states.push(String(e.state));
    },
    { eager: true },
  );
  try {
    s.start();
    assert.equal(s.state, "starting");
    const r = s.run("line", "a.jl", "x = 1");
    await new Promise((z) => setTimeout(z, 200));
    assert.equal(r.state, "queued"); // the page says it waits for Julia
    await done(r);
    assert.equal(r.state, "done", JSON.stringify(r.outputs));
    assert.deepEqual(states.filter((x, i) => x !== states[i - 1]).slice(0, 2), ["starting", "running"]);
    assert.deepEqual(
      s.variables.map((v) => v.name),
      ["x"],
    ); // the warm-up leaves nothing in the session
    s.restart(); // Restart starts the next one at once
    assert.equal(s.state, "starting");
  } finally {
    s.close();
  }
});
