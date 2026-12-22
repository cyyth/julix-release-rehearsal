// The repository's own ignore rules: what Julix keeps in a folder is ignored at any depth (docs/ is a hub of this
// repository), and the hub's own files are not.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const ignored = (file: string) => {
  try {
    execFileSync("git", ["check-ignore", "--no-index", "-q", file], { cwd: repo, stdio: "ignore" });
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
};

test("Julix's folders are ignored at any depth, a hub's own files are not", {
  skip: !fs.existsSync(`${repo}.git`),
}, () => {
  for (const file of [
    ".julix/boards/a.toml",
    "docs/.julix/figures/r1/1.svg",
    ".paperboat/julix/boards/a.toml",
    "docs/.paperboat/julix/boards/a.toml",
    "docs/.paperboat/julix/figures/r1/1.svg",
  ])
    assert.equal(ignored(file), true, file);
  for (const file of [
    "docs/.paperboat/hub.toml",
    "docs/.paperboat/reader.toml",
    "docs/.paperboat/icons.toml",
    "docs/.paperboat/views/all.toml",
  ])
    assert.equal(ignored(file), false, file);
});
