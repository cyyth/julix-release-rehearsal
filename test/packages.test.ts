import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  hasJulixPlot,
  installJulixPlotPackage,
  INSTANTIATE,
  latest,
  missing,
  needed,
  parse,
  recipe,
  recorded,
  slug,
  tail,
  userHasJulixPlot,
} from "../server/packages.ts";

test("JulixPlot is added when the folder's project doesn't list it", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "julix-"));
  assert.equal(hasJulixPlot(d), false); // no Project.toml
  fs.writeFileSync(path.join(d, "Project.toml"), '[deps]\nOptim = "429524aa-4258-5aef-a3af-852621145aeb"\n');
  assert.equal(hasJulixPlot(d), false);
  fs.appendFileSync(path.join(d, "Project.toml"), 'JulixPlot = "06b7c1eb-d5d3-492b-8c0f-45d07f92670e"\n');
  assert.equal(hasJulixPlot(d), true);
  fs.rmSync(d, { recursive: true });
});

test("JulixPlot comes from its repository, or a local checkout; the log says what's there", () => {
  assert.match(
    recipe(),
    /PackageSpec\(url="https:\/\/github.com\/paperboatlab\/JulixPlot.jl", rev="a22fcae8e7b80c55b43f6ed95dc492278ac3243a"\)/,
  ); // v0.2.2, as the julixplot package pins
  assert.match(recipe(true), /Pkg.develop\(path=joinpath\(ENV\["PAPERBOAT_PROJECT"\], ".julix", "JulixPlot.jl"\)\)/);
  assert.match(
    recipe(true, true),
    /Pkg.develop\(path=joinpath\(ENV\["PAPERBOAT_PROJECT"\], ".paperboat", "julix", "JulixPlot.jl"\)\)/,
  );
  assert.deepEqual(parse("noise\nPKG Plots 1.40.0\nPKG JulixPlot 0.2.0\nJULIX-DONE\n"), {
    packages: [
      { name: "JulixPlot", version: "0.2.0" },
      { name: "Plots", version: "1.40.0" },
    ],
    done: true,
  });
  assert.equal(parse("ERROR: …").done, false);
});

// paperboat-examples julix/03-julixplot's Manifest, cut down: JulixPlot from its repository, a registry package,
// a standard library and a developed path
const MANIFEST = `julia_version = "1.11.6"
manifest_format = "2.0"

[[deps.Base64]]
uuid = "2a0f44e3-6c83-55bd-87e4-b1978d98bd5f"
version = "1.11.0"

[[deps.JulixPlot]]
deps = ["Base64", "Cairo"]
git-tree-sha1 = "2a978f8e284bb5c24b0e86df522386d3d84087be"
repo-rev = "e7742c4952ac59a2e1ad4bb31c8eac224a05caa5"
repo-url = "https://github.com/paperboatlab/JulixPlot.jl"
uuid = "a0581f93-fa5f-40d4-84b8-c56ea884187e"
version = "0.2.0"

[[deps.Cairo]]
git-tree-sha1 = "71aa551c5c33f1a4415867fe06b7844faadb0ae9"
uuid = "159f3aea-2a34-519c-b102-8c37f9878175"
version = "1.1.1"

[[deps.Mine]]
path = "dev/Mine"
uuid = "5a0581f9-fa5f-40d4-84b8-c56ea8841870"
version = "0.1.0"
`;

test("a fresh deps volume lacks what the Manifest records, JulixPlot included: it is instantiated before the first session", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "julix-"));
  fs.writeFileSync(path.join(d, "Project.toml"), '[deps]\nJulixPlot = "a0581f93-fa5f-40d4-84b8-c56ea884187e"\n');
  assert.deepEqual(missing(d, null), []); // no Manifest: nothing recorded
  fs.writeFileSync(path.join(d, "Manifest.toml"), MANIFEST);
  assert.deepEqual(
    recorded(MANIFEST).map((p) => p.name),
    ["JulixPlot", "Cairo"],
  );
  // Pkg's own folder names (Base.version_slug): JulixPlot at that tree is packages/JulixPlot/TXU8j
  assert.equal(slug("a0581f93-fa5f-40d4-84b8-c56ea884187e", "2a978f8e284bb5c24b0e86df522386d3d84087be"), "TXU8j");
  assert.deepEqual(missing(d, null), ["JulixPlot", "Cairo"]); // no deps volume yet (a fresh install)
  const deps = fs.mkdtempSync(path.join(os.tmpdir(), "julix-deps-"));
  assert.deepEqual(missing(d, deps), ["JulixPlot", "Cairo"]); // an empty one
  fs.mkdirSync(path.join(deps, "packages", "JulixPlot", "OTHER"), { recursive: true });
  assert.deepEqual(missing(d, deps), ["JulixPlot", "Cairo"]); // another version isn't this one
  fs.mkdirSync(path.join(deps, "packages", "JulixPlot", "TXU8j"));
  fs.mkdirSync(
    path.join(
      deps,
      "packages",
      "Cairo",
      slug("159f3aea-2a34-519c-b102-8c37f9878175", "71aa551c5c33f1a4415867fe06b7844faadb0ae9"),
    ),
    { recursive: true },
  );
  assert.deepEqual(missing(d, deps), []);
  // an example's own volume lacks them, the shared depot behind it holds them: nothing to install
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "julix-deps-own-"));
  assert.deepEqual(missing(d, own), ["JulixPlot", "Cairo"]);
  assert.deepEqual(missing(d, own, deps), []);
  assert.deepEqual(missing(d, null, deps), []); // no own volume yet
  fs.rmSync(path.join(deps, "packages", "Cairo"), { recursive: true });
  assert.deepEqual(missing(d, own, deps), ["Cairo"]); // one of them in neither
  assert.match(INSTANTIATE, /Pkg\.instantiate\(\)/);
  assert.equal(
    latest("  Installing known registries\n\x1b[32m   Installed\x1b[39m Cairo ─ v1.1.1\nPKG Cairo 1.1.1\nJULIX-DONE\n"),
    "Installed Cairo ─ v1.1.1",
  );
  fs.rmSync(d, { recursive: true });
  fs.rmSync(deps, { recursive: true });
});

// A stand-in paperboat (PAPERBOAT_BIN): `index` has julixplot in its indexes, `addon` makes its install bring the
// JulixPlot add-on (a paperboat with pb#260), `planned` makes only its dry run say so, `have`/`brought` are what an
// install left. It logs what it was asked.
async function withPaperboat(states: string[], run: (said: () => string[], dir: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "julix-pb-")),
    bin = path.join(dir, "paperboat"),
    log = path.join(dir, "args");
  for (const s of states) fs.writeFileSync(path.join(dir, s), "");
  fs.writeFileSync(
    bin,
    `#!/bin/sh
echo "$*" >> "${log}"
on() { [ -e "${dir}/$1" ]; }
case "$*" in
  "package search julixplot --json") on index && echo '[{"name":"julixplot","version":"0.2.0","shadowed":false,"addons":[{"kind":"julia-package","name":"JulixPlot"}]}]' || echo '[]' ;;
  "package install julixplot --dry-run --json") on index || { echo '{"error":"no package julixplot in the indexes"}'; exit 2; }
    { on addon || on planned; } && st=install || st=skipped; echo '{"name":"julixplot","addons":[{"kind":"julia-package","name":"JulixPlot","state":"'$st'"}]}' ;;
  "package install julixplot --json") on index || { echo '{"error":"no package julixplot in the indexes"}'; exit 2; }
    : > "${dir}/have"; on addon && : > "${dir}/brought"; echo '{"name":"julixplot","installed":[]}' ;;
  "addon list julia-package --json") on brought && echo '[{"kind":"julia-package","name":"JulixPlot","owner":"julixplot","state":"installed"}]' || echo '[]' ;;
  "package list --json") on have && echo '[{"name":"julixplot","version":"0.2.0"}]' || echo '[]' ;;
  *) echo '{"error":"no"}'; exit 2 ;;
esac
`,
    { mode: 0o755 },
  );
  const was = process.env.PAPERBOAT_BIN;
  process.env.PAPERBOAT_BIN = bin;
  try {
    await run(() => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []), dir);
  } finally {
    if (was === undefined) delete process.env.PAPERBOAT_BIN;
    else process.env.PAPERBOAT_BIN = was;
    fs.rmSync(dir, { recursive: true });
  }
}

test("JulixPlot from the julixplot package: installed through paperboat when the indexes have it (paperboat#260)", async () => {
  await withPaperboat(["index", "addon"], async (said) => {
    assert.equal(await userHasJulixPlot(), false);
    assert.equal(await installJulixPlotPackage(), true);
    assert.equal(await userHasJulixPlot(), true);
    assert.deepEqual(said(), [
      "addon list julia-package --json",
      "package search julixplot --json",
      "package install julixplot --dry-run --json",
      "package install julixplot --json",
      "addon list julia-package --json",
      "addon list julia-package --json",
    ]);
  });
  await withPaperboat([], async () => {
    process.env.PAPERBOAT_BIN += "-none";
    assert.equal(await userHasJulixPlot(), false, "no paperboat: none");
    assert.equal(await installJulixPlotPackage(), false);
  });
});

// QA of julix#151, B2: an install that fails raises an error in the Launcher, once per folder, for a miss Julix expects
test("indexes without julixplot: no install is attempted, so the Launcher shows no error (julix#151 B2)", async () => {
  await withPaperboat([], async (said) => {
    assert.equal(await installJulixPlotPackage(), false, "the project gets JulixPlot as before");
    assert.deepEqual(said(), ["package search julixplot --json"]);
  });
});

// QA of julix#151, B1: a julixplot package whose JulixPlot add-on was skipped (a paperboat before pb#260) brought nothing
test("a julixplot package without its JulixPlot add-on isn't JulixPlot: the project gets it (julix#151 B1)", async () => {
  await withPaperboat(["index", "have"], async (said) => {
    assert.equal(await userHasJulixPlot(), false, "the package by name, its add-on skipped");
    assert.equal(await installJulixPlotPackage(), false, "a paperboat that would skip the add-on: not installed");
    assert.ok(!said().includes("package install julixplot --json"));
  });
  await withPaperboat(["index", "planned"], async () => {
    assert.equal(
      await installJulixPlotPackage(),
      false,
      "an install that exits 0 without the add-on: the result is checked, not the exit",
    );
  });
});

const CAIRO_ARTIFACTS = `[[Cairo]]
arch = "x86_64"
git-tree-sha1 = "c08d85b3764a6cd02c911573806cf4450484a3b0"
libc = "glibc"
os = "linux"

    [[Cairo.download]]
    sha256 = "00"
    url = "https://example.org/Cairo.x86_64-linux-gnu.tar.gz"

[[Cairo]]
arch = "aarch64"
git-tree-sha1 = "1111111111111111111111111111111111111111"
libc = "glibc"
os = "linux"

[fonts]
git-tree-sha1 = "2222222222222222222222222222222222222222"
lazy = true
`;

test("a package in the depot without an artifact it needs is missing: a partial depot is repaired (#236's QA, F3)", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "julix-"));
  fs.writeFileSync(path.join(d, "Manifest.toml"), MANIFEST);
  const deps = fs.mkdtempSync(path.join(os.tmpdir(), "julix-deps-"));
  fs.mkdirSync(path.join(deps, "packages", "JulixPlot", "TXU8j"), { recursive: true });
  const cairo = path.join(
    deps,
    "packages",
    "Cairo",
    slug("159f3aea-2a34-519c-b102-8c37f9878175", "71aa551c5c33f1a4415867fe06b7844faadb0ae9"),
  );
  fs.mkdirSync(cairo, { recursive: true });
  assert.deepEqual(needed(cairo), []); // no Artifacts.toml: none needed
  fs.writeFileSync(path.join(cairo, "Artifacts.toml"), CAIRO_ARTIFACTS);
  // one artifact, its trees one per platform; the lazy one is fetched when used, so not needed
  assert.deepEqual(needed(cairo), [
    ["c08d85b3764a6cd02c911573806cf4450484a3b0", "1111111111111111111111111111111111111111"],
  ]);
  assert.deepEqual(missing(d, deps), ["Cairo"]); // the package is there, its artifact isn't (moved away, a Pkg.gc())
  fs.mkdirSync(path.join(deps, "artifacts", "c08d85b3764a6cd02c911573806cf4450484a3b0"), { recursive: true });
  assert.deepEqual(missing(d, deps), []); // this platform's tree: the depot is whole, nothing is installed
  // an example: the package and its artifact in the shared depot, its own volume empty
  const own = fs.mkdtempSync(path.join(os.tmpdir(), "julix-deps-own-"));
  assert.deepEqual(missing(d, own, deps), []);
  fs.rmSync(path.join(deps, "artifacts"), { recursive: true });
  assert.deepEqual(missing(d, own, deps), ["Cairo"]);
});

test("a Pkg failure in a message: from its last ERROR line, whole lines, its stack left out (QA 0.4.2, F9)", () => {
  const stack = Array.from({ length: 60 }, (_, i) => `   [${i}] f${i}(x::Int) @ Pkg.API ~/pkg/src/API.jl:${i}`).join(
    "\n",
  );
  const log = `\x1b[32m  Activating\x1b[39m project\nERROR: LoadError: TOML Parser error:\n/work/project/Manifest.toml:96:1 invalid key\n<<<<<<< HEAD\nStacktrace:\n${stack}\n`;
  const t = tail(log);
  assert.match(t, /^ERROR: LoadError: TOML Parser error:\n\/work\/project\/Manifest.toml:96:1 invalid key/);
  assert.equal(t.split("\n").length, 3, "the reason, not the stack (#312)");
  assert.ok(!t.includes("\x1b"));
  assert.equal(tail("a\nb\nc"), "a\nb\nc"); // no ERROR: its last lines
  const long = tail(`ERROR: ${"x".repeat(3000)}`);
  assert.equal(long.length, 1500);
  assert.ok(long.endsWith("…"));
});
