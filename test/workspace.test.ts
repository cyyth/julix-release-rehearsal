// The one file workflow's server side: the workspace switched at runtime, a file from outside switching to its
// folder or hub, and the shared recent.json under $PAPERBOAT_HOME (settings.json: settings.test.ts).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

test("open a folder, a hub, a file from outside, close; recent shared", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-ws-");
  const home = path.join(tmp, "pbhome"),
    a = path.join(tmp, "a"),
    b = path.join(tmp, "b"),
    hub = path.join(tmp, "hubs", "tank-lab");
  for (const d of [a, b, path.join(hub, "sub")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(b, "x.jl"), "1\n");
  fs.writeFileSync(path.join(hub, "sub", "fit.jl"), "2\n");
  fs.writeFileSync(path.join(hub, "one.jl"), "3\n");
  fs.mkdirSync(path.join(hub, ".paperboat"));
  fs.writeFileSync(path.join(hub, ".paperboat", "hub.toml"), 'id = "h1"\nname = "tank-lab"\nschema = 3\n'); // what makes it a hub
  const cli = path.join(tmp, "paperboat");
  fs.writeFileSync(
    cli,
    `#!/bin/sh\necho '${JSON.stringify([{ id: "h1", name: "tank-lab", path: hub, shown: hub, place: "local" }])}'\n`,
    { mode: 0o755 },
  );
  const { call, close } = await startServer(null, { tmp, home, bin: cli, daemon: "real" });
  try {
    assert.equal((await call("GET", "/api/workspace")).json.workspace, null);
    assert.equal((await call("GET", "/api/tree")).status, 409); // nothing to show before a folder opens

    assert.deepEqual((await call("POST", "/api/workspace", { kind: "folder", path: a })).json, {
      kind: "folder",
      root: a,
      name: "a",
    });
    // a file from outside switches to its folder
    assert.deepEqual((await call("POST", "/api/open", { path: path.join(b, "x.jl") })).json, {
      workspace: { kind: "folder", root: b, name: "b" },
      path: "x.jl",
    });
    // a file inside a hub (its own .paperboat/hub.toml) switches to the hub
    assert.deepEqual((await call("POST", "/api/open", { path: path.join(hub, "sub", "fit.jl") })).json, {
      workspace: { kind: "hub", root: hub, name: "tank-lab", hub: "h1" },
      path: "sub/fit.jl",
    });
    // the hubs say what they hold
    assert.equal((await call("GET", "/api/hubs")).json[0].holds, "2 scripts");
    // a new file never goes over one; saving as writes it and opens it
    assert.equal((await call("POST", "/api/saveas", { path: path.join(b, "x.jl"), text: "", new: true })).status, 409);
    assert.equal((await call("POST", "/api/saveas", { path: path.join(b, "y.jl"), text: "4\n" })).json.path, "y.jl");
    assert.equal(fs.readFileSync(path.join(b, "y.jl"), "utf8"), "4\n");
    // Close: no workspace
    assert.equal((await call("POST", "/api/workspace", { kind: null })).json, null);

    // recent.json: newest first, one per (kind, path), the contract's shape
    const store = JSON.parse(fs.readFileSync(path.join(home, "recent.json"), "utf8"));
    assert.equal(store.version, 1);
    assert.deepEqual(
      store.recent.map((e: { kind: string; path: string; hub?: string }) => [e.kind, e.path, e.hub]),
      [
        ["file", path.join(b, "y.jl"), undefined],
        ["folder", b, undefined],
        ["file", path.join(hub, "sub", "fit.jl"), "h1"],
        ["hub", hub, "h1"],
        ["file", path.join(b, "x.jl"), undefined],
        ["folder", a, undefined],
      ],
    );
    assert.ok(store.recent.every((e: { app: string; at: number }) => e.app === "julix" && Number.isInteger(e.at)));
    await call("POST", "/api/recent/clear", {});
    assert.deepEqual((await call("GET", "/api/recent")).json, { version: 1, recent: [] });

    // settings.json: test/settings.test.ts
  } finally {
    await close();
  }
});

// About › Version is the app's own (QA 0.4.0 N1: it said 0.1.0 for Julix 0.1.7): the server's version is package.json's
test("the workspace's version is package.json's", { skip: process.platform === "win32" }, async () => {
  const tmp = tempDir("julix-ver-");
  const { call, close } = await startServer(null, {
    tmp,
    home: path.join(tmp, "pbhome"),
    bin: path.join(tmp, "none"),
    daemon: "real",
  });
  try {
    const want = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
    assert.equal((await call("GET", "/api/workspace")).json.version, want);
  } finally {
    await close();
  }
});
