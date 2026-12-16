// Duplicate copies a file's bytes, whatever they are: never over a file that is there, and a copy of a read-only file
// can be written (julix#330). The server's route; a full disk is in test/readOnlyFile.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

// a PNG's first bytes: not UTF-8
const PNG = Buffer.from("89504e470d0a1a0a00ff80c0", "hex");

test("Duplicate keeps a file's bytes, takes a free name, and a read-only file's copy can be written (#330)", async () => {
  const tmp = tempDir("julix-duplicate-"),
    ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  quietCli(cli);
  const at = (p: string) => path.join(ws, p);
  fs.writeFileSync(at("plot.png"), PNG);
  fs.writeFileSync(at("plot-2.png"), "there before");
  fs.chmodSync(at("plot.png"), 0o444);
  const app = await startServer(ws, { tmp, bin: cli });
  try {
    const r = await app.call("POST", "/api/copy", { from: "plot.png", to: "plot.png" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.path, "plot-3.png");
    assert.deepEqual(fs.readFileSync(at("plot-3.png")), PNG);
    assert.equal(fs.readFileSync(at("plot-2.png"), "utf8"), "there before");
    assert.deepEqual(fs.readFileSync(at("plot.png")), PNG);
    assert.ok(fs.statSync(at("plot-3.png")).mode & 0o200, "the copy can be written");
    const missing = await app.call("POST", "/api/copy", { from: "none.png", to: "none.png" });
    assert.equal(missing.status, 404);
    assert.equal(fs.existsSync(at("none.png")), false);
  } finally {
    await app.close();
  }
});
