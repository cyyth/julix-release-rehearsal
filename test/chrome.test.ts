// The Chrome a browser test drives (test/browser.ts): CHROME, else where Linux or macOS keeps one (julix#141). A Mac
// with Chrome runs the browser tests, as Linux does; only a machine with no Chrome skips them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findChrome } from "./browser.ts";

const MAC = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const only =
  (...there: string[]) =>
  (p: string) =>
    there.includes(p);

test("macOS's Google Chrome and Chromium are found where the apps keep them", () => {
  assert.equal(findChrome({}, only(MAC)), MAC);
  const chromium = "/Applications/Chromium.app/Contents/MacOS/Chromium";
  assert.equal(findChrome({}, only(chromium)), chromium);
});

test("CHROME goes first; then Linux's places; with none of them there is no Chrome", () => {
  assert.equal(findChrome({ CHROME: "/opt/c/chrome" }, only("/opt/c/chrome", MAC)), "/opt/c/chrome");
  assert.equal(findChrome({ CHROME: "/gone" }, only(MAC)), MAC);
  assert.equal(findChrome({}, only("/usr/bin/google-chrome", MAC)), "/usr/bin/google-chrome");
  assert.equal(findChrome({}, only()), undefined);
});
