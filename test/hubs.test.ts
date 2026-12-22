import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { hubs } from "../server/hubs.ts";
import { fakeCli, setEnv, tempDir } from "./helpers.ts";

/** A fake `paperboat` that prints `out` (and exits with `code`). */
function fake(out: string, code = 0) {
  return fakeCli(path.join(tempDir("julix-pb-"), "paperboat"), `#!/bin/sh\ncat <<'EOF'\n${out}\nEOF\nexit ${code}\n`);
}

test("no Malachite, no hub: a missing or failing CLI means no hubs", {
  skip: process.platform === "win32",
}, async () => {
  const restore = setEnv({ PAPERBOAT_BIN: undefined });
  try {
    process.env.PAPERBOAT_BIN = path.join(os.tmpdir(), "no-such-paperboat");
    assert.deepEqual(await hubs(), []);
    process.env.PAPERBOAT_BIN = fake("paperboat: hub: not a command", 2);
    assert.deepEqual(await hubs(), []);
    process.env.PAPERBOAT_BIN = fake("not json");
    assert.deepEqual(await hubs(), []);
  } finally {
    restore();
  }
});

test("hub list --json is read as the kit's hubs", { skip: process.platform === "win32" }, async () => {
  const restore = setEnv({ PAPERBOAT_BIN: undefined });
  try {
    process.env.PAPERBOAT_BIN = fake(
      JSON.stringify([
        { id: "6f1c", path: "/home/u/hubs/tank-lab", place: "local", name: "tank-lab", shown: "~/hubs/tank-lab" },
        {
          id: "a93e",
          path: "/home/u/Dropbox/pump-rig",
          place: "dropbox",
          name: "pump-rig",
          shown: "~/Dropbox/pump-rig",
          conflicts: ["a (conflicted copy).jl"],
        },
        { id: "c001", path: "/gone/old", place: "elsewhere", name: "old", shown: "/gone/old", missing: true },
        // a hub that can't be used: its folder has no hub.toml, or its hub.toml can't be read (and why)
        {
          id: "d002",
          path: "/home/u/notes",
          place: "local",
          name: "notes",
          shown: "~/notes",
          missing: true,
          notHub: true,
        },
        {
          id: "e003",
          path: "/home/u/rig",
          place: "local",
          name: "rig",
          shown: "~/rig",
          missing: true,
          problem: "permission denied",
        },
        { name: "no id" },
      ]),
    );
    assert.deepEqual(await hubs(), [
      { id: "6f1c", path: "/home/u/hubs/tank-lab", name: "tank-lab", shown: "~/hubs/tank-lab", place: "local" },
      {
        id: "a93e",
        path: "/home/u/Dropbox/pump-rig",
        name: "pump-rig",
        shown: "~/Dropbox/pump-rig",
        place: "dropbox",
        conflicts: 1,
      },
      { id: "c001", path: "/gone/old", name: "old", shown: "/gone/old", place: "local", missing: true },
      {
        id: "d002",
        path: "/home/u/notes",
        name: "notes",
        shown: "~/notes",
        place: "local",
        missing: true,
        notHub: true,
      },
      {
        id: "e003",
        path: "/home/u/rig",
        name: "rig",
        shown: "~/rig",
        place: "local",
        missing: true,
        problem: "permission denied",
      },
    ]);
  } finally {
    restore();
  }
});
