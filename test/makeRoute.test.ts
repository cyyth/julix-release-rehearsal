// Make a package from these… (julix#114, paperboat#259 P7; make-package-p7-3a9f.html): the server's half. Which files
// something takes comes from each kind's `make` endings (`paperboat addon kinds`), what the chosen ones become from
// `package make --dry-run`, and the make itself from `package make` (in a hub: `--hub`, which adds the hub.toml entry;
// in a folder: `--to` a folder you pick), then `package install --from` it as its own call. A refusal is the CLI's
// words. Save as .pbpkg… is `package pack`; Show in Packages opens the Launcher on Packages.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

/** A stand-in paperboat that says what it was asked in `said`; `hubDir` is the one hub it lists. */
function standIn(hubDir: string): { bin: string; said: string } {
  const dir = tempDir("julix-make-bin-"),
    bin = path.join(dir, "paperboat"),
    said = path.join(dir, "said");
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2).filter((x) => x !== "--json");
fs.appendFileSync(${JSON.stringify(said)}, args.join(" ") + "\\n");
const [a, b] = args, opt = (k) => (args.indexOf(k) >= 0 ? args[args.indexOf(k) + 1] : undefined);
const KINDS = [{ kind: "julia-package", by: "runtime julia", label: "Julia package", make: [".jl"] },
  { kind: "subsystem-library", by: "app simplicial", label: "Subsystems", make: [".pss"] },
  { kind: "runtime", by: "paperboat", label: "Runtimes", make: [".runtime.toml"] }];
if (a === "hub" && b === "list") console.log(JSON.stringify([{ id: "h_pump", name: "Pump study", path: ${JSON.stringify(hubDir)} }]));
else if (a === "addon" && b === "kinds") console.log(JSON.stringify(KINDS));
else if (a === "settings") console.log("{}");
else if (a === "package" && b === "make") {
  const name = args[2], files = args.slice(3).filter((x, i, all) => !x.startsWith("--") && !(all[i - 1] ?? "").startsWith("--"));
  if (name === "taken-folder") { console.log(JSON.stringify({ error: "a package folder taken-folder is already there" })); process.exit(2); }
  const folder = path.join(opt("--hub") ? path.join(opt("--hub"), "packages") : opt("--to") ?? process.cwd(), name);
  const of = (f) => KINDS.find((k) => k.make.some((e) => f.endsWith(e)));
  const rows = files.map((f) => ({ file: f, kind: of(f)?.kind ?? null, label: of(f)?.label ?? null, by: of(f)?.by ?? null }));
  if (args.includes("--dry-run")) {
    const kinds = [...new Set(rows.filter((r) => r.kind).map((r) => r.kind))];
    console.log(JSON.stringify({ name, folder, files: rows, there: false,
      installed: name.startsWith("given-") ? { name, version: "2.0.0", source: "index:paperboat-index", hub: null } : null,
      addons: kinds.map((k) => ({ kind: k, name: k === "julia-package" ? "Mytools" : name, files: rows.filter((r) => r.kind === k).map((r) => r.file) })) }));
  } else {   // 0.2.0, not the 0.1.0 make starts at today: the version is make's, never a literal (julix#127)
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "paperboat-package.toml"), "paperboat-package = 1\\n\\n[package]\\nname        = \\"" + name + "\\"\\nversion     = \\"0.2.0\\"\\n");
    console.log(JSON.stringify({ name, folder, files: files.length, hub: opt("--hub") ? "Pump study" : null, version: opt("--hub") ? "0.2.1" : "0.2.0" }));
  }
} else if (a === "package" && b === "install") {
  if (opt("--from").includes("refused")) { console.log(JSON.stringify({ error: "Mytools uses Plots, which isn't installed" })); process.exit(2); }
  console.log(JSON.stringify({ name: path.basename(opt("--from")), version: "0.1.0", installed: [{ kind: "julia-package", name: "Mytools" }], pending: [], skipped: [] }));
} else if (a === "package" && b === "pack") console.log(JSON.stringify({ file: path.join(opt("--to"), path.basename(args[2]) + "-0.1.0.pbpkg") }));
else if (a === "launcher") console.log("{}");
else console.log("[]");
`,
    { mode: 0o755 },
  );
  return { bin, said };
}

const write = (root: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
};

async function withServer(
  dir: string,
  bin: string,
  body: (post: (url: string, b: object) => Promise<{ status: number; json: any }>) => Promise<void>,
) {
  const { url: base, close } = await startServer(dir, { tmp: tempDir("julix-make-srv-"), bin });
  const origin = base.replace(/\/$/, "");
  const post = (url: string, b: object) =>
    fetch(`${origin}${url}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(b),
    }).then(async (r) => ({ status: r.status, json: await r.json() }));
  try {
    await body(post);
  } finally {
    await close();
  }
}

test("Make a package in a folder: the files something takes, what they become, made in a folder you pick, installed as its own step", {
  skip: process.platform === "win32",
}, async () => {
  const dir = tempDir("julix-make-ws-");
  write(dir, {
    "src/fit.jl": "fit(x) = 2x\n",
    "src/plot.jl": "show_fit() = 1\n",
    "data/flow.csv": "a,b\n",
    "lib/tank.pss": "{}\n",
    "packages/old/x.jl": "x = 1\n",
  });
  const { bin, said } = standIn(tempDir("julix-make-nohub-"));
  await withServer(dir, bin, async (post) => {
    // the chosen ones, taken or not (greyed: nothing takes .csv); a folder chosen stands for its files something takes
    const some = await post("/api/make/files", { paths: ["src/fit.jl", "data/flow.csv"] });
    assert.equal(some.status, 200, JSON.stringify(some.json));
    assert.deepEqual(some.json, [
      { path: "data/flow.csv", takes: null, kind: null },
      { path: "src/fit.jl", takes: "Julia package", kind: "julia-package" },
    ]);
    assert.deepEqual((await post("/api/make/files", { paths: ["src"] })).json, [
      { path: "src/fit.jl", takes: "Julia package", kind: "julia-package" },
      { path: "src/plot.jl", takes: "Julia package", kind: "julia-package" },
    ]);
    // Add files…: the folder's files something takes, never a package already made (packages/)
    assert.deepEqual((await post("/api/make/files", {})).json, [
      { path: "lib/tank.pss", takes: "Subsystems", kind: "subsystem-library" },
      { path: "src/fit.jl", takes: "Julia package", kind: "julia-package" },
      { path: "src/plot.jl", takes: "Julia package", kind: "julia-package" },
    ]);
    assert.equal(
      (await post("/api/make/files", { paths: ["../outside.jl"] })).status,
      400,
      "never a file outside the folder",
    );

    // the dry run, as the kit's MakePackage takes it (julix#126): the CLI's answer as it is
    const dry = await post("/api/make/dry", { name: "mytools", files: ["src/fit.jl", "src/plot.jl"] });
    assert.equal(dry.status, 200, JSON.stringify(dry.json));
    const [fit, plot] = [path.join(dir, "src/fit.jl"), path.join(dir, "src/plot.jl")];
    assert.deepEqual(dry.json.files, [
      { file: fit, kind: "julia-package", label: "Julia package", by: "runtime julia" },
      { file: plot, kind: "julia-package", label: "Julia package", by: "runtime julia" },
    ]);
    assert.deepEqual(dry.json.addons, [{ kind: "julia-package", name: "Mytools", files: [fit, plot] }]);
    assert.equal(dry.json.installed, null);
    // a package of that name you have (paperboat#375): the CLI's to say, passed through
    assert.deepEqual((await post("/api/make/dry", { name: "given-one", files: ["src/fit.jl"] })).json.installed, {
      name: "given-one",
      version: "2.0.0",
      source: "index:paperboat-index",
      hub: null,
    });
    assert.equal(
      (await post("/api/make/dry", { name: "x", files: ["../outside.jl"] })).status,
      400,
      "never a file outside the folder",
    );
    assert.equal(
      (await post("/api/make/plan", { name: "mytools", files: ["src/fit.jl"] })).status,
      404,
      "the words are the kit's now",
    );

    // made in a folder you pick: no install in the same call
    const out = tempDir("julix-make-out-");
    const made = await post("/api/make", {
      name: "mytools",
      files: ["src/fit.jl", "src/plot.jl"],
      licence: "MIT",
      where: "folder",
      folder: out,
    });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(made.json, {
      name: "mytools",
      version: "0.2.0",
      folder: path.join(out, "mytools"),
      shown: path.join(out, "mytools"),
      installed: null,
      why: null,
    });
    let lines = fs.readFileSync(said, "utf8");
    assert.ok(
      lines.includes(
        `package make mytools ${path.join(dir, "src/fit.jl")} ${path.join(dir, "src/plot.jl")} --to ${out} --license MIT`,
      ),
      lines,
    );
    assert.ok(!lines.includes("package install"), "installing is its own step");

    // Install it for me now: from the made folder; refused, it says why in the CLI's words
    const inst = await post("/api/make/install", { folder: path.join(out, "mytools") });
    assert.equal(inst.status, 200, JSON.stringify(inst.json));
    assert.deepEqual(inst.json, { installed: 1 });
    assert.ok(fs.readFileSync(said, "utf8").includes(`package install --from ${path.join(out, "mytools")}\n`));
    const half = await post("/api/make", {
      name: "refused-one",
      files: ["src/fit.jl"],
      licence: "MIT",
      where: "folder",
      folder: out,
    });
    assert.equal(half.status, 200, JSON.stringify(half.json));
    const no = await post("/api/make/install", { folder: half.json.folder });
    assert.equal(no.status, 502);
    assert.match(no.json.error, /uses Plots, which isn't installed/);

    // refusals: the CLI's words (nothing was written); here, before the CLI is asked
    const refused = await post("/api/make", {
      name: "taken-folder",
      files: ["src/fit.jl"],
      licence: "MIT",
      where: "folder",
      folder: out,
    });
    assert.equal(refused.status, 502);
    assert.match(refused.json.error, /a package folder taken-folder is already there/);
    assert.equal(
      (await post("/api/make", { name: "x", files: ["src/fit.jl"], licence: "MIT", where: "folder" })).status,
      400,
      "a folder to put it in",
    );
    assert.equal(
      (await post("/api/make", { name: "x", files: ["src/fit.jl"], licence: "MIT", where: "hub" })).status,
      400,
      "no hub here",
    );
    assert.equal(
      (
        await post("/api/make", {
          name: "x",
          files: ["src/fit.jl"],
          licence: "MIT; rm -rf",
          where: "folder",
          folder: out,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post("/api/make", {
          name: "My Tools",
          files: ["src/fit.jl"],
          licence: "MIT",
          where: "folder",
          folder: out,
        })
      ).status,
      400,
    );
    assert.equal(
      (await post("/api/make", { name: "x", files: [], licence: "MIT", where: "folder", folder: out })).status,
      400,
    );
    assert.equal((await post("/api/make/install", { folder: "relative/x" })).status, 400);
    // only a folder this server's make wrote is installed or packed from here (as Simplicial's, Articula's and
    // Malachite's servers): another package's folder is refused, the CLI never asked
    const other = tempDir("julix-make-other-");
    fs.writeFileSync(path.join(other, "paperboat-package.toml"), "paperboat-package = 1\n");
    assert.equal((await post("/api/make/install", { folder: other })).status, 400);
    assert.equal((await post("/api/make/pack", { folder: other, to: out })).status, 400);
    assert.ok(!fs.readFileSync(said, "utf8").includes(other), "the CLI never asked");

    // Save as .pbpkg… and Show in Packages
    const packed = await post("/api/make/pack", { folder: path.join(out, "mytools"), to: out });
    assert.equal(packed.status, 200, JSON.stringify(packed.json));
    assert.equal((await post("/api/launcher", { page: "packages" })).status, 200);
    lines = fs.readFileSync(said, "utf8");
    assert.ok(lines.includes(`package pack ${path.join(out, "mytools")} --to ${out}`), lines);
    assert.ok(lines.includes("launcher --page packages\n"), lines);
    assert.equal((await post("/api/launcher", {})).status, 200);
    assert.ok(
      fs.readFileSync(said, "utf8").includes("launcher --page runtimes --runtime julia"),
      "Manage runtimes… as before",
    );
  });
});

test("Make a package in a hub: packages/<name> there through --hub, installed from the hub", {
  skip: process.platform === "win32",
}, async () => {
  const dir = tempDir("julix-make-hub-");
  write(dir, {
    ".malachite/hub.toml": 'id = "h_pump"\nname = "Pump study"\nschema = 3\n',
    "src/fit.jl": "fit(x) = 2x\n",
  });
  const { bin, said } = standIn(dir);
  await withServer(dir, bin, async (post) => {
    const dry = await post("/api/make/dry", { name: "mytools", files: ["src/fit.jl"] });
    assert.equal(dry.status, 200, JSON.stringify(dry.json));
    assert.ok(
      fs
        .readFileSync(said, "utf8")
        .includes(`package make mytools ${path.join(dir, "src/fit.jl")} --hub ${dir} --dry-run`),
    );
    const made = await post("/api/make", { name: "mytools", files: ["src/fit.jl"], licence: "MIT", where: "hub" });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(made.json, {
      name: "mytools",
      version: "0.2.1",
      folder: path.join(dir, "packages", "mytools"),
      shown: "Pump study/packages/mytools",
      installed: null,
      why: null,
    });
    assert.equal((await post("/api/make/install", { folder: made.json.folder })).status, 200);
    const lines = fs.readFileSync(said, "utf8");
    assert.ok(lines.includes(`package make mytools ${path.join(dir, "src/fit.jl")} --hub ${dir} --license MIT`), lines);
    assert.ok(lines.includes(`package install --from ${path.join(dir, "packages", "mytools")} --hub ${dir}`), lines);
    // a folder picked inside the hub but not its packages/: installed without --hub, which takes only <hub>/packages/
    fs.mkdirSync(path.join(dir, "out"));
    const inside = await post("/api/make", {
      name: "inside",
      files: ["src/fit.jl"],
      licence: "MIT",
      where: "folder",
      folder: path.join(dir, "out"),
    });
    assert.equal(inside.status, 200, JSON.stringify(inside.json));
    assert.equal((await post("/api/make/install", { folder: inside.json.folder })).status, 200);
    assert.ok(
      fs
        .readFileSync(said, "utf8")
        .split("\n")
        .includes(`package install --from ${path.join(dir, "out", "inside")}`),
      fs.readFileSync(said, "utf8"),
    );
  });
});
