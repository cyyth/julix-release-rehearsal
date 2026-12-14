// Why a session didn't start, in its toast: short enough that the toast stays inside the window (QA 0.4.2, F9).
import assert from "node:assert/strict";
import { test } from "node:test";
import { brief } from "../shared/messages.ts";

test("a long reason is cut to a few lines, at a word, with …; a short one is left as it is", () => {
  assert.equal(brief("paperboatd isn't running"), "paperboatd isn't running");
  const pkg = `Julia's package manager stopped:\nERROR: TOML Parser error\n${Array.from({ length: 60 }, (_, i) => `  [${i}] frame`).join("\n")}`;
  const b = brief(pkg);
  assert.equal(b.split("\n").length, 6);
  assert.ok(b.startsWith("Julia's package manager stopped:\nERROR: TOML Parser error"));
  assert.ok(b.endsWith("…"));
  const one = brief(`ERROR: ${"word ".repeat(200)}`);
  assert.ok(one.length <= 481, String(one.length));
  assert.match(one, /word…$/);
  assert.equal(brief("two\nlines\n"), "two\nlines\n");
});
