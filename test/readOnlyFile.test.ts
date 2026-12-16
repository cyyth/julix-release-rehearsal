// A save never replaces a read-only file, keeps the mode of the file it replaces, and a save the disk can't take leaves
// the old file whole and nothing beside it (julix#322). The server's routes; a full disk is stood in for.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

const PNG = Buffer.from("89504e470d0a1a0a0102", "hex").toString("base64");
/** The start of a results file: a zip whose first entry, stored, is manifest.toml. */
const PBR = () => {
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE("manifest.toml".length, 26);
  return Buffer.concat([head, Buffer.from("manifest.toml")]).toString("base64");
};
const skip = (process.platform === "win32" && "no modes") || (process.getuid?.() === 0 && "root writes anywhere");

async function open() {
  const tmp = tempDir("julix-readonly-"),
    ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  quietCli(cli);
  fs.writeFileSync(path.join(ws, "a.jl"), "a = 1\n");
  const app = await startServer(ws, { tmp, bin: cli });
  const at = (p: string) => path.join(ws, p);
  return {
    ...app,
    tmp,
    at,
    text: (p: string) => fs.readFileSync(at(p), "utf8"),
    mode: (p: string) => fs.statSync(at(p)).mode & 0o7777,
    /** Every file in the folder, but `.julix/`. */
    files: () =>
      fs
        .readdirSync(ws, { recursive: true, encoding: "utf8" })
        .filter((p) => !p.startsWith(".julix"))
        .sort(),
  };
}

test("a read-only file is refused and stays, with its mode: a script, Save as, a results file, a screenshot (#322)", {
  skip,
}, async () => {
  const app = await open();
  try {
    fs.mkdirSync(app.at("screenshots"));
    const kept = ["a.jl", "r.pbr", "screenshots/s.png"];
    for (const p of kept.slice(1)) fs.writeFileSync(app.at(p), "a = 1\n");
    for (const p of kept) fs.chmodSync(app.at(p), 0o444);
    const saves: [string, string, unknown][] = [
      ["PUT", "/api/file?path=a.jl", { text: "a = 2\n" }],
      ["POST", "/api/saveas", { path: app.at("a.jl"), text: "a = 2\n" }],
      ["POST", "/api/boards/save", { path: app.at("r.pbr"), pbr: PBR(), replace: true }],
      ["POST", "/api/screenshots", { files: [{ path: "screenshots/s.png", data: PNG }] }],
    ];
    for (const [method, route, body] of saves) {
      const r = await app.call(method, route, body);
      assert.equal(r.status, 403, `${route} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.id, "julix.msg.file-not-written", route);
      assert.match(r.json.error, /^(a\.jl|r\.pbr|s\.png) is read-only$/, route);
    }
    for (const p of kept) {
      assert.equal(app.text(p), "a = 1\n", p);
      assert.equal(app.mode(p), 0o444, p);
    }
    assert.deepEqual(app.files(), ["a.jl", "r.pbr", "screenshots", "screenshots/s.png"]);
  } finally {
    await app.close();
  }
});

test("a read-only Board file is neither written nor renamed (#322)", { skip }, async () => {
  const app = await open();
  try {
    const board = { name: "Compare", columns: 6, cards: [] };
    assert.equal((await app.call("PUT", "/api/boards/compare", { board })).status, 200);
    assert.equal((await app.call("GET", "/api/boards")).status, 200); // writes what was waiting
    const file = ".julix/boards/compare.toml",
      before = app.text(file);
    fs.chmodSync(app.at(file), 0o444);
    assert.equal((await app.call("PUT", "/api/boards/compare", { board: { ...board, columns: 8 } })).status, 200);
    const listed = (await app.call("GET", "/api/boards")).json;
    assert.deepEqual(listed.failing, [{ file: "compare", error: "compare.toml is read-only" }]);
    const renamed = await app.call("POST", "/api/boards/compare/rename", { name: "Other" });
    assert.equal(renamed.status, 403, JSON.stringify(renamed.json));
    assert.equal(app.text(file), before);
    assert.deepEqual(fs.readdirSync(app.at(".julix/boards")), ["compare.toml"]);
    fs.chmodSync(app.at(file), 0o644); // what was kept is written now
    await app.call("GET", "/api/boards");
    assert.notEqual(app.text(file), before);
  } finally {
    await app.close();
  }
});

test("a file saved over keeps its mode (#322)", { skip }, async () => {
  const app = await open();
  try {
    fs.chmodSync(app.at("a.jl"), 0o755);
    assert.equal((await app.call("PUT", "/api/file?path=a.jl", { text: "a = 2\n" })).status, 200);
    assert.equal(app.mode("a.jl"), 0o755);
  } finally {
    await app.close();
  }
});

test("on a full disk a save, New script and Duplicate leave no file behind, and say why (#322)", async () => {
  const app = await open();
  const write = fs.writeFileSync;
  const full = mock.method(fs, "writeFileSync", (to: fs.PathOrFileDescriptor, _data: unknown, o?: object) => {
    write(to, "", o as fs.WriteFileOptions); // the file is made, and no room for what goes in it
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" });
  });
  try {
    for (const [method, route, body, name] of [
      ["PUT", "/api/file?path=a.jl", { text: "a = 2\n" }, "a.jl"],
      ["POST", "/api/new", { path: "new.jl", text: "n" }, "new.jl"],
      ["POST", "/api/copy", { from: "a.jl", to: "a.jl" }, "a-2.jl"],
    ] as const) {
      const r = await app.call(method, route, body);
      assert.equal(r.status, 507, `${route} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.error, `${name} couldn't be saved: the disk is full`);
      assert.deepEqual(app.files(), ["a.jl"], route);
    }
  } finally {
    full.mock.restore();
    assert.equal(app.text("a.jl"), "a = 1\n");
    await app.close();
  }
});
