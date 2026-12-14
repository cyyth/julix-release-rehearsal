// Malachite's Open in Julix asks `paperboat app open julix <hub>` for its page, then opens `?open=<the file's path in
// the hub>`. paperboat gives the Julix it started on that hub, even after that Julix moved to another folder: the
// page then opened the file in that folder, outside the hub ("script.jl not found", or another file of the same
// name). The server goes back to the folder it was started on first.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

test("?open= with a path in the folder Julix started on: back to that folder (its hub) first, no file made", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-handoff-");
  const hub = path.join(tmp, "morph_test"),
    other = path.join(tmp, "other");
  fs.mkdirSync(path.join(hub, ".malachite"), { recursive: true });
  fs.writeFileSync(path.join(hub, ".malachite", "hub.toml"), 'id = "h_back"\nname = "morph_test"\nschema = 3\n');
  fs.writeFileSync(path.join(hub, "script.jl"), "# script.jl\n");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "a.jl"), "x = 1\n");
  const listed = [{ id: "h_back", name: "morph_test", path: hub, shown: hub, place: "local" }];
  const cli = fakeCli(
    path.join(tmp, "paperboat"),
    `#!/bin/sh\ncase "$1 $2" in\n  "hub list") echo '${JSON.stringify(listed)}' ;;\n  *) echo '[]' ;;\nesac\n`,
  );
  // `paperboat app open julix <hub>`: the server started on the hub
  const { url, call, close } = await startServer(hub, { tmp, home: path.join(tmp, "pbhome"), bin: cli });
  const root = async () => (await call("GET", "/api/workspace")).json.workspace;
  const hubWs = { kind: "hub", root: hub, name: "morph_test", hub: "h_back" };
  try {
    assert.deepEqual(await root(), hubWs);
    // the user moves it to another folder
    await call("POST", "/api/workspace", { kind: "folder", path: other });
    assert.equal((await root()).root, other);
    // the page loaded again, or opened on a whole path: it stays where it is
    await fetch(url);
    await fetch(`${url}?open=${encodeURIComponent(path.join(other, "a.jl"))}`);
    assert.equal((await root()).root, other);
    // Malachite's Open in Julix on the hub's script.jl: the page's ?open= is a path in the hub
    await fetch(`${url}?open=script.jl&morph=julix`);
    assert.deepEqual(await root(), hubWs);
    assert.equal((await call("GET", "/api/file?path=script.jl")).json.text, "# script.jl\n");
    assert.deepEqual(fs.readdirSync(other), ["a.jl"], "nothing made in the other folder");
  } finally {
    await close();
  }
});
