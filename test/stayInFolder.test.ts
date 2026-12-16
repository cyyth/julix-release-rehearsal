// Boards, figures and saves stay in the opened folder: the server's routes on folders arranged each way, at the open and
// changed while Julix runs, with a second folder beside it that must stay as it was. Stand-ins for the `paperboat` CLI,
// paperboatd and the Julia runtime. The browser test needs the built page (npm run build) and a Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { addJulixPlot } from "../server/packages.ts";
import { seedBoard, variable } from "./boardPage.ts";
import { skip as noBrowser, startApp } from "./browser.ts";
import { fakeCli, quietCli, setEnv, tempDir } from "./helpers.ts";
import { type Started, startServer } from "./server.ts";

const skip =
  (process.platform === "win32" && "a link takes a right Windows doesn't give") ||
  (process.getuid?.() === 0 && "root writes anywhere");
const SAID = /is outside the folder$/;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const PIN = { kind: "variable", name: "θ", time: "2026-01-02T03:04:05Z", type: "Float64", summary: "1.0" };
/** The start of a results file: a zip whose first entry, stored, is manifest.toml. */
const PBR = (() => {
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE("manifest.toml".length, 26);
  return Buffer.concat([head, Buffer.from("manifest.toml")]).toString("base64");
})();
const url = (file: string, tail = "") => `/api/boards/${file}${tail}`;
const board = (name: string, columns = 4) => ({ name, columns, cards: [] });

/** Every entry under `dir` with what it holds. */
function tree(dir: string, under = ""): string[] {
  return fs
    .readdirSync(path.join(dir, under), { withFileTypes: true })
    .flatMap((d) => {
      const rel = under ? `${under}/${d.name}` : d.name,
        abs = path.join(dir, rel);
      if (d.isDirectory()) return [`${rel}/`, ...tree(dir, rel)];
      return [`${rel}: ${d.isSymbolicLink() ? `-> ${fs.readlinkSync(abs)}` : fs.readFileSync(abs, "utf8")}`];
    })
    .sort();
}
const write = (file: string, data: string | Uint8Array) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};

/** A folder `ws` to open, a place `tmp` beside it and a quiet CLI. */
function places(prefix: string) {
  const tmp = tempDir(prefix),
    ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  quietCli(cli);
  return { tmp, ws, cli, out: path.join(tmp, "elsewhere"), at: (rel: string) => path.join(ws, rel) };
}
/** `ws/rel` moved to `to`, with a way to it left in its place; `back` undoes that. */
const away = (at: string, to: string) => {
  fs.renameSync(at, to);
  fs.symlinkSync(to, at);
};
const back = (at: string, from: string) => {
  fs.unlinkSync(at);
  fs.renameSync(from, at);
};

const refused = async (s: Started, method: string, route: string, body?: unknown) => {
  const r = await s.call(method, route, body);
  assert.equal(r.status, 403, `${method} ${route}: ${r.status} ${JSON.stringify(r.json)}`);
  assert.match(r.json.error, SAID, `${method} ${route}`);
};

const WHEN = ["at the open", "changed while Julix runs"] as const;
/** A case's number in its test's name: a name says no more than that. */
let cases = 0;

for (const rel of [".julix", ".julix/boards"])
  for (const when of WHEN)
    test(`Boards stay in the folder, case ${++cases}`, { skip }, async () => {
      const { tmp, ws, cli, out, at } = places("julix-stay-boards-");
      seedBoard(ws, "kept", board("Kept", 6));
      write(at(".julix/boards/kept/c1.json"), JSON.stringify(PIN));
      if (when === "at the open") away(at(rel), out);
      const s = await startServer(ws, { tmp, bin: cli });
      try {
        if (when !== "at the open") {
          await s.call("GET", "/api/boards");
          away(at(rel), out);
        }
        const was = tree(out);
        // a change and a new Board are taken, kept by the server and said; nothing is written
        for (const file of ["kept", "new", "gone"])
          assert.equal((await s.call("PUT", url(file), { board: board(file) })).status, 200);
        const list = await s.call("GET", "/api/boards");
        assert.deepEqual(
          list.json.failing.map((f: { file: string; error: string }) => f.error),
          ["kept", "new", "gone"].map((f) => `.julix/boards/${f}.toml is outside the folder`),
        );
        await refused(s, "POST", url("kept", "/rename"), { name: "Other" });
        await refused(s, "DELETE", url("kept"));
        await refused(s, "PUT", url("kept", "/pins/c2"), { pin: PIN });
        await refused(s, "DELETE", url("kept", "/pins/c1"));
        // one that was never written is only forgotten
        assert.equal((await s.call("DELETE", url("gone"))).status, 200);
        assert.deepEqual(tree(out), was);

        // the folder back in its place: what waited is written, nothing of it lost
        back(at(rel), out);
        const after = await s.call("GET", "/api/boards");
        assert.equal(after.json.failing, undefined);
        assert.match(fs.readFileSync(at(".julix/boards/kept.toml"), "utf8"), /columns = 4/);
        assert.match(fs.readFileSync(at(".julix/boards/new.toml"), "utf8"), /name = "new"/);
        assert.equal(fs.existsSync(at(".julix/boards/gone.toml")), false);
        assert.ok(fs.existsSync(at(".julix/boards/kept/c1.json")));
      } finally {
        await s.close();
      }
    });

for (const when of WHEN)
  test(`a Board's card data stays in the folder, case ${++cases}`, { skip }, async () => {
    const { tmp, ws, cli, out, at } = places("julix-stay-pins-");
    seedBoard(ws, "kept", board("Kept", 6));
    write(at(".julix/boards/kept/c1.json"), JSON.stringify(PIN));
    if (when === "at the open") away(at(".julix/boards/kept"), out);
    const s = await startServer(ws, { tmp, bin: cli });
    try {
      if (when !== "at the open") {
        await s.call("GET", "/api/boards");
        away(at(".julix/boards/kept"), out);
      }
      const was = tree(out);
      await refused(s, "PUT", url("kept", "/pins/c2"), { pin: PIN });
      await refused(s, "PUT", url("kept", "/pins/c1"), { pin: { ...PIN, summary: "2.0" } });
      await refused(s, "DELETE", url("kept", "/pins/c1"));
      // the Board renamed and removed takes what stands in its folder along, never what is beyond it
      assert.equal((await s.call("POST", url("kept", "/rename"), { name: "Other" })).status, 200);
      assert.deepEqual(tree(out), was);
      assert.equal((await s.call("DELETE", url("other"))).status, 200);
      assert.deepEqual(fs.readdirSync(at(".julix/boards")), []);
      assert.deepEqual(tree(out), was);
    } finally {
      await s.close();
    }
  });

test("a folder arranged within itself goes on working: Boards, card data and figures", { skip }, async () => {
  const { tmp, ws, cli, at } = places("julix-stay-within-");
  fs.mkdirSync(at("kept/julix"), { recursive: true });
  fs.symlinkSync("kept/julix", at(".julix"));
  seedFigures(at("kept/julix"));
  const s = await startServer(ws, { tmp, bin: cli });
  try {
    assert.equal((await s.call("PUT", url("a"), { board: board("a") })).status, 200);
    assert.equal((await s.call("PUT", url("a", "/pins/c1"), { pin: PIN })).status, 200);
    assert.equal((await s.call("POST", url("a", "/rename"), { name: "b" })).status, 200);
    assert.ok(fs.existsSync(at("kept/julix/boards/b.toml")));
    assert.ok(fs.existsSync(at("kept/julix/boards/b/c1.json")));
    assert.equal((await s.call("DELETE", url("b"))).status, 200);
    assert.deepEqual(fs.readdirSync(at("kept/julix/boards")), []);
    const taken = await s.call("POST", "/api/figures/remove", { run: "r1" });
    assert.equal(taken.status, 200, JSON.stringify(taken.json));
    assert.equal((await s.call("POST", "/api/figures/restore", { token: taken.json.token })).json.restored, true);
    assert.ok(fs.existsSync(at("kept/julix/figures/r1/1.svg")));
  } finally {
    await s.close();
  }
});

/** A run's figures as a session leaves them, in `data`. */
function seedFigures(data: string) {
  const dir = path.join(data, "figures", "r1");
  write(path.join(dir, "1.svg"), "<svg/>");
  write(path.join(dir, "3.json"), JSON.stringify({ scene: { id: "figure-1" }, buffers: "" }));
  write(path.join(dir, "run.json"), JSON.stringify({ id: "r1", kind: "file", source: "a.jl" }));
}
const thumb = { run: "r1", n: 3, png: PNG.toString("base64") };

for (const rel of [".julix", ".julix/figures", ".julix/figures/r1"])
  for (const when of WHEN)
    test(`figures stay in the folder, case ${++cases}`, { skip }, async () => {
      const { tmp, ws, cli, out, at } = places("julix-stay-figures-");
      seedFigures(at(".julix"));
      if (when === "at the open") away(at(rel), out);
      const s = await startServer(ws, { tmp, bin: cli });
      try {
        if (when !== "at the open") {
          await s.call("GET", "/api/figures");
          away(at(rel), out);
        }
        const was = tree(out);
        await refused(s, "POST", "/api/figure/thumb", thumb);
        await refused(s, "POST", "/api/figures/remove", { run: "r1", n: 1 });
        await refused(s, "POST", "/api/figures/remove", { run: "r1" });
        assert.deepEqual(tree(out), was);
      } finally {
        await s.close();
      }
    });

test("figures taken away stay in the folder, and so do they on the way back", { skip }, async () => {
  const { tmp, ws, cli, out, at } = places("julix-stay-undo-");
  seedFigures(at(".julix"));
  fs.mkdirSync(out);
  fs.symlinkSync(out, at(".julix/figures-undo"));
  const s = await startServer(ws, { tmp, bin: cli });
  try {
    const figures = tree(at(".julix/figures"));
    await refused(s, "POST", "/api/figures/remove", { run: "r1" });
    assert.deepEqual([tree(out), tree(at(".julix/figures"))], [[], figures]);

    // taken as usual; then either side of the way back is elsewhere
    fs.unlinkSync(at(".julix/figures-undo"));
    const { token } = (await s.call("POST", "/api/figures/remove", { run: "r1" })).json;
    const taken = tree(at(".julix/figures-undo"));
    for (const rel of [".julix/figures", ".julix/figures-undo"]) {
      const there = path.join(tmp, "moved");
      away(at(rel), there);
      const was = tree(there);
      await refused(s, "POST", "/api/figures/restore", { token });
      assert.deepEqual(tree(there), was, rel);
      back(at(rel), there);
    }
    assert.deepEqual(tree(at(".julix/figures-undo")), taken);
    assert.equal((await s.call("POST", "/api/figures/restore", { token })).json.restored, true);
    assert.deepEqual(tree(at(".julix/figures")), figures);
  } finally {
    await s.close();
  }
});

/** A paperboatd and its Julia, enough for a run: code with `show` displays an SVG figure, and `then` runs after it,
 *  before the run ends. */
async function julia(tmp: string, then: () => void) {
  const sock = path.join(tmp, "d.sock"),
    ipc = path.join(tmp, "ipc");
  fs.mkdirSync(ipc);
  const open = new Set<net.Socket>();
  const frame = (c: net.Socket, m: object) => {
    const body = Buffer.from(JSON.stringify(m));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    c.write(Buffer.concat([head, body]));
  };
  const runtime = net.createServer((c) => {
    open.add(c);
    c.on("error", () => {});
    frame(c, { type: "hello", protocol: "paperboat-runtime/0", runtime: { name: "julia", version: "1.11.9" } });
    let buf = Buffer.alloc(0);
    c.on("data", async (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
        const m = JSON.parse(buf.subarray(4, 4 + buf.readUInt32LE(0)).toString());
        buf = buf.subarray(4 + buf.readUInt32LE(0));
        const code = m.op === "eval" && !String(m.args.cell).startsWith("julix:") ? String(m.args.code) : "";
        if (code.includes("show")) {
          frame(c, { id: m.id, type: "display", data: { "image/svg+xml": "<svg/>" } });
          await new Promise((r) => setTimeout(r, 50));
          if (code.includes("then")) then();
        }
        frame(c, { id: m.id, ok: true, result: m.op === "variables" ? [] : {} });
      }
    });
  });
  await new Promise<void>((r) => runtime.listen(path.join(ipc, "runtime.sock"), r));
  const daemon = net.createServer((c) => {
    open.add(c);
    c.setEncoding("utf8");
    c.on("error", () => {});
    c.on("data", (d: string) => {
      for (const line of d.split("\n").filter(Boolean)) {
        const m = JSON.parse(line);
        const result =
          {
            acquire: { id: "s", state: "running", ipc, backend: "test" },
            "runtimes.list": { runtimes: [{ name: "julia", version: "1.11.9", modes: ["session", "exec"] }] },
            volumes: [],
            ps: [],
          }[m.op as string] ?? {};
        c.write(`${JSON.stringify({ id: m.id, ok: true, result })}\n`);
      }
    });
  });
  await new Promise<void>((r) => daemon.listen(sock, r));
  return {
    sock,
    close: () => {
      for (const c of open) c.destroy();
      daemon.close();
      runtime.close();
    },
  };
}

test("a run's figures stay in the folder, the console says one isn't saved, and the next run runs", {
  skip,
}, async () => {
  const { tmp, ws, cli, out, at } = places("julix-stay-run-");
  write(at("Project.toml"), '[deps]\nJulixPlot = "00000000-0000-0000-0000-000000000000"\n');
  const figures = at(".julix/figures");
  const d = await julia(tmp, () => away(figures, out));
  const s = await startServer(ws, { tmp, bin: cli, daemon: d.sock });
  const run = async (code: string) => {
    const { id } = (await s.call("POST", "/api/run", { kind: "console", code })).json;
    for (let i = 0; i < 250; i++) {
      const r = (await s.call("GET", "/api/runs")).json.find((x: { id: string }) => x.id === id);
      if (r.state === "done" || r.state === "failed") return r;
      await new Promise((z) => setTimeout(z, 20));
    }
    throw new Error(`the run of ${code} never ended`);
  };
  const said = (r: { outputs: { type: string; name?: string; text?: string }[] }) =>
    r.outputs.map((o) => (o.name === "stderr" ? o.text : "")).join("");
  try {
    assert.equal(said(await run("show")), "");
    assert.equal(fs.readdirSync(figures).length, 1);
    // moved while this run goes: after its figure, before the run's record
    const second = await run("show then");
    assert.match(said(second), /^the run's figures' record isn't saved: .*run\.json is outside the folder\n$/);
    const was = tree(out);
    const third = await run("show");
    assert.equal(third.state, "done");
    assert.match(said(third), /^the figure isn't saved: \.julix\/figures\/[\w-]+\/1\.svg is outside the folder\n$/);
    assert.deepEqual(tree(out), was);
  } finally {
    await s.close();
    d.close();
  }
});

for (const when of WHEN)
  test(`saves to a typed path stay in the folder, case ${++cases}`, { skip }, async () => {
    const { tmp, ws, cli, out, at } = places("julix-stay-typed-");
    write(path.join(out, "b.jl"), "b\n");
    seedFigures(at(".julix"));
    const lin = () => fs.symlinkSync(out, at("lin"));
    if (when === "at the open") lin();
    const s = await startServer(ws, { tmp, bin: cli });
    try {
      if (when !== "at the open") lin();
      const was = tree(out);
      for (const rel of ["lin/b.jl", "lin/new.jl", "lin/deep/er.jl"])
        await refused(s, "POST", "/api/saveas", { path: at(rel), text: "new\n" });
      await refused(s, "POST", "/api/boards/save", { path: at("lin/a.pbr"), pbr: PBR });
      await refused(s, "POST", "/api/boards/save", { path: at("lin/deep/a.pbr"), pbr: PBR, replace: true });
      await refused(s, "POST", "/api/figure/save", { run: "r1", n: 1, path: at("lin/a.svg") });
      // the folder reached by another name
      fs.symlinkSync(ws, path.join(tmp, "alias"));
      await refused(s, "POST", "/api/saveas", { path: path.join(tmp, "alias/lin/new.jl"), text: "new\n" });
      assert.deepEqual(tree(out), was);
      // a path typed elsewhere is the user's own choice, as before
      const r = await s.call("POST", "/api/saveas", { path: path.join(tmp, "other/x.jl"), text: "x\n" });
      assert.equal(r.status, 200, JSON.stringify(r.json));
    } finally {
      await s.close();
    }
  });

test("new files, folders and copies stay in the folder", { skip }, async () => {
  const { tmp, ws, cli, out, at } = places("julix-stay-new-");
  write(at("a.jl"), "a\n");
  fs.mkdirSync(out);
  const s = await startServer(ws, { tmp, bin: cli });
  try {
    fs.symlinkSync(out, at("lin"));
    // two folders down, neither there yet
    await refused(s, "POST", "/api/new", { path: "lin/deep/er/a.jl", text: "new\n" });
    await refused(s, "POST", "/api/mkdir", { path: "lin/deep/er" });
    await refused(s, "POST", "/api/copy", { from: "a.jl", to: "lin/deep/er/c.jl" });
    assert.deepEqual(tree(out), []);
  } finally {
    await s.close();
  }
});

test("a package made, packed or an example copied stays in the folder", { skip }, async () => {
  const { tmp, ws, out, at } = places("julix-stay-make-");
  const said = path.join(tmp, "said");
  const bin = fakeCli(
    path.join(tmp, "cli"),
    `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2).filter((x) => x !== "--json");
fs.appendFileSync(${JSON.stringify(said)}, args.join(" ") + "\\n");
const to = args[args.indexOf("--to") + 1];
if (args[0] === "package" && args[1] === "make") {
  const folder = path.join(to, args[2]);
  fs.mkdirSync(folder, { recursive: true });
  console.log(JSON.stringify({ name: args[2], folder, version: "0.1.0" }));
} else console.log(args[0] === "settings" ? "{}" : "[]");
`,
  );
  write(at(".malachite/hub.toml"), 'id = "h_pump"\nname = "Pump study"\nschema = 3\n');
  write(at("a.jl"), "a\n");
  fs.mkdirSync(out);
  fs.mkdirSync(at("made"));
  const s = await startServer(ws, { tmp, bin });
  try {
    fs.symlinkSync(out, at("packages"));
    const made = { name: "tools", files: ["a.jl"], licence: "MIT" };
    await refused(s, "POST", "/api/make", { ...made, where: "hub" });
    await refused(s, "POST", "/api/make", { ...made, where: "folder", folder: at("packages") });
    // one made where it may be, then packed to where it may not
    const ok = await s.call("POST", "/api/make", { ...made, where: "folder", folder: at("made") });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    await refused(s, "POST", "/api/make/pack", { folder: ok.json.folder, to: at("packages") });
    await refused(s, "POST", "/api/examples/copy", { id: "julix/01", to: at("packages/copy") });
    const calls = fs.readFileSync(said, "utf8");
    assert.equal(calls.split("\n").filter((l) => l.startsWith("package make ")).length, 1, calls);
    assert.doesNotMatch(calls, /^(package pack|example copy)/m);
    assert.deepEqual(tree(out), []);
  } finally {
    await s.close();
  }
});

test("JulixPlot from a checkout is copied only into the folder", { skip }, async () => {
  const { tmp, ws, out, at } = places("julix-stay-plot-");
  write(path.join(tmp, "checkout", "Project.toml"), 'name = "JulixPlot"\n');
  write(path.join(out, "JulixPlot.jl", "kept"), "kept\n");
  fs.symlinkSync(out, at(".julix"));
  const restore = setEnv({ JULIXPLOT: path.join(tmp, "checkout") });
  try {
    const control = { call: () => Promise.reject(new Error("no lease in this test")) };
    const was = tree(out);
    await assert.rejects(addJulixPlot(control as never, { root: ws } as never), SAID);
    assert.deepEqual(tree(out), was);
  } finally {
    restore();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("in the page: a change not written and a removal refused are said, and the Board stays", {
  skip: skip || noBrowser,
  timeout: 180_000,
}, async () => {
  const { tmp, ws, cli, out, at } = places("julix-stay-page-");
  write(at("a.jl"), "a = 1\n");
  seedBoard(ws, "kept", { name: "Kept", columns: 6, cards: [variable("c1", "a")] });
  const app = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await page.keyboard.press("Alt+KeyB");
    const card = page.locator(".board-layer-board").getByText("a", { exact: true }).first();
    await card.waitFor();
    away(at(".julix/boards"), out);
    const was = tree(out);
    await page.getByRole("button", { name: "More on this Board" }).click();
    await page.getByRole("menuitem", { name: "Remove board" }).click();
    await page.locator(".toast", { hasText: "kept.toml is outside the folder" }).waitFor();
    // the Board is still the Board: it comes back, and nothing says it was removed
    await card.waitFor();
    assert.equal(await page.locator(".toast", { hasText: "Kept removed" }).count(), 0);
    // and a change to it is said not to be saved, on the Board too
    await page.locator(".board-layer-board .board-head").getByRole("button", { name: "Arrange" }).click();
    const sizes = page.locator(".board-layer-board").getByRole("radiogroup", { name: "Size of a" });
    await sizes.getByRole("radio", { name: "L", exact: true }).click();
    await page
      .locator(".toast", { hasText: "Kept isn't saved: .julix/boards/kept.toml is outside the folder" })
      .waitFor();
    assert.deepEqual(tree(out), was);
  } finally {
    await app.close();
  }
});
