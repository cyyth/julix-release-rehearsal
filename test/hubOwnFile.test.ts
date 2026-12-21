// A hub on a synced drive (Google Drive, Dropbox): `paperboat hub list` may be slow, fail, or call the hub missing for
// a moment while its files are busy. Julix knows a hub by its own `.paperboat/hub.toml`, so Malachite's Open in Julix
// always opens the hub, never its folder as a plain one, and a file inside it always opens with the hub as the folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hubAbove, hubAt } from "../server/hubs.ts";
import { fakeCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

/** A hub at `dir`: its `.paperboat/hub.toml`, a script in a folder of it. */
function makeHub(dir: string) {
  fs.mkdirSync(path.join(dir, ".paperboat"), { recursive: true });
  fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, ".paperboat", "hub.toml"),
    '# A Paperboat hub\nid = "h_drive"\nname = "morph \\"test\\"" # its name\nschema = 3\n',
  );
  fs.writeFileSync(path.join(dir, "script.jl"), "# script.jl\n");
  fs.writeFileSync(path.join(dir, "sub", "fit.jl"), "2\n");
}

/** The names in a folder and its folders, dot folders left out: what a test checks nothing was added to. */
const files = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => !f.split(path.sep).some((x) => x.startsWith(".")))
    .sort();

test("hubAt and hubAbove read the hub from its own hub.toml", () => {
  const tmp = tempDir("julix-hubat-");
  try {
    const hub = path.join(tmp, "hub");
    makeHub(hub);
    assert.deepEqual(hubAt(hub), { id: "h_drive", name: 'morph "test"', path: hub });
    assert.equal(hubAt(tmp), undefined, "no hub.toml");
    assert.deepEqual(hubAbove(path.join(hub, "sub", "fit.jl")), hubAt(hub), "a file in a folder of the hub");
    assert.equal(
      hubAbove(path.join(hub, "sub", "fit.jl"), (d) => d === hub),
      undefined,
      "an example's is passed by",
    );
    fs.writeFileSync(path.join(hub, ".paperboat", "hub.toml"), 'name = "no id"\n');
    assert.equal(hubAt(hub), undefined, "a hub.toml with no id names no hub");
    // legacy .malachite/hub.toml is not recognized
    const legacy = path.join(tmp, "legacy");
    fs.mkdirSync(path.join(legacy, ".malachite"), { recursive: true });
    fs.writeFileSync(path.join(legacy, ".malachite", "hub.toml"), 'id = "h_old"\nname = "Old"\n');
    assert.equal(hubAt(legacy), undefined, "legacy .malachite/hub.toml is ignored");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

for (const [why, list] of [
  ["fails", "exit 1"],
  ["calls the hub missing", "missing"],
  ["doesn't know the hub", "empty"],
] as const)
  test(`Open in Julix on a hub whose hub list ${why}: the hub, and no file made`, {
    skip: process.platform === "win32",
  }, async () => {
    const tmp = tempDir("julix-hubown-");
    const hub = path.join(tmp, "drive", "morph_test"),
      other = path.join(tmp, "other");
    makeHub(hub);
    fs.mkdirSync(other);
    const said =
      list === "exit 1"
        ? "echo 'paperboat: hub list: timed out' >&2; exit 1"
        : list === "missing"
          ? `echo '${JSON.stringify([{ id: "h_drive", name: "morph_test", path: hub, shown: hub, place: "local", missing: true }])}'`
          : "echo '[]'";
    const cli = fakeCli(
      path.join(tmp, "paperboat"),
      `#!/bin/sh\ncase "$1 $2" in\n  "hub list") ${said} ;;\n  *) echo '[]' ;;\nesac\n`,
    );
    const before = files(hub);
    // `paperboat app open julix <hub>`: the server started on the hub's folder
    const { call, close } = await startServer(hub, { tmp, home: path.join(tmp, "pbhome"), bin: cli });
    try {
      assert.deepEqual((await call("GET", "/api/workspace")).json.workspace, {
        kind: "hub",
        root: hub,
        name: 'morph "test"',
        hub: "h_drive",
      });
      // Malachite's ?open=script.jl: the hub's own file, as it is
      assert.equal((await call("GET", "/api/file?path=script.jl")).json.text, "# script.jl\n");
      // a file inside the hub, opened from another folder: the hub is the folder, not the file's own
      await call("POST", "/api/workspace", { kind: "folder", path: other });
      assert.deepEqual((await call("POST", "/api/open", { path: path.join(hub, "sub", "fit.jl") })).json, {
        workspace: { kind: "hub", root: hub, name: 'morph "test"', hub: "h_drive" },
        path: "sub/fit.jl",
      });
      assert.deepEqual(files(hub), before, "opening made no file");
    } finally {
      await close();
    }
  });
