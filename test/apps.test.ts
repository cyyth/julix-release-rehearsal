// Morph mode (paperboat-ui#116): a file another app opens. GET /api/apps lists all apps with the types
// each opens (apps.toml `opens`); POST /api/apps/open runs `paperboat app open <app> <folder> --no-open` and answers
// that app's page at the file.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

test("another app's file: the apps and their types, that app's page at the file", {
  skip: process.platform === "win32",
}, async () => {
  const tmp = tempDir("julix-apps-");
  const cli = path.join(tmp, "paperboat"),
    seen = path.join(tmp, "args"),
    dir = path.join(tmp, "work");
  fs.mkdirSync(path.join(dir, "notes"), { recursive: true });
  fs.writeFileSync(path.join(dir, "notes/step response.md"), "# Step\n");
  fakeCli(
    cli,
    `#!/bin/sh
echo "$*" >> ${seen}
case "$1 $2" in
  "app list") echo '[{"name":"malachite","label":"Malachite","installed":{"version":"0.1.0"},"opens":["md"]},{"name":"articula","label":"Articula","installed":null,"opens":["mo"]}]' ;;
  "app open") echo '{"url":"http://127.0.0.1:30474"}' ;;
  *) echo '{}' ;;
esac
`,
  );
  const { call, close } = await startServer(dir, { tmp, bin: cli, daemon: "real" });
  try {
    await call("GET", "/api/workspace");

    assert.deepEqual((await call("GET", "/api/apps")).json, [
      { name: "malachite", label: "Malachite", opens: ["md"], installed: true },
      { name: "articula", label: "Articula", opens: ["mo"], installed: false },
    ]);

    const r = await call("POST", "/api/apps/open", { app: "malachite", path: "notes/step response.md" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { url: "http://127.0.0.1:30474/?open=notes%2Fstep%20response.md" });
    assert.match(fs.readFileSync(seen, "utf8"), new RegExp(`^app open malachite ${dir} --no-open --json$`, "m"));
    assert.equal(
      (await call("POST", "/api/apps/open", { app: "articula", path: "notes/step response.md" })).status,
      409,
    ); // not installed
    assert.equal((await call("POST", "/api/apps/open", { app: "malachite", path: "notes/gone.md" })).status, 404);
  } finally {
    await close();
  }
});
