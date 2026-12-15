// Manage runtimes… (paperboat#69): the server runs `paperboat launcher --page runtimes --runtime julia`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

test("POST /api/launcher opens the Launcher on Runtimes › julia", { skip: process.platform === "win32" }, async () => {
  const tmp = tempDir("julix-launcher-");
  const cli = path.join(tmp, "paperboat"),
    seen = path.join(tmp, "args");
  // every call on a line of its own: the server lists the examples as it starts (Examples), and that call, made late
  // here on purpose, once wrote over the launcher's (a race on a Mac)
  fakeCli(cli, `#!/bin/sh\n[ "$1" = example ] && sleep 0.3\necho "$*" >> ${seen}\necho '{}'\n`);
  const calls = () => (fs.existsSync(seen) ? fs.readFileSync(seen, "utf8").trim().split("\n") : []);
  const { call, close } = await startServer(null, { tmp, bin: cli, daemon: "real" });
  try {
    assert.equal((await call("POST", "/api/launcher", {})).status, 200);
    for (const end = Date.now() + 5000; !calls().some((c) => c.startsWith("example ")) && Date.now() < end; )
      await new Promise((r) => setTimeout(r, 50));
    assert.ok(
      calls().some((c) => c.startsWith("example ")),
      "the startup's example list came after",
    );
    assert.deepEqual(
      calls().filter((c) => c.startsWith("launcher ")),
      ["launcher --page runtimes --runtime julia --json"],
    );
  } finally {
    await close();
  }
});
