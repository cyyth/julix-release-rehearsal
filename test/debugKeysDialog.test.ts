// While a debug run waits, its keys wait behind a dialog as every shortcut does: Shift F5, F6, F10 and F11 behind
// Settings send nothing to Julia, F5 doesn't run or reload, and F1 still works. The debug run is told to the page in
// place of the server's answers: no Julia. Needs the built page (npm run build) and a Chrome, as previewTabs.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("the debug keys wait behind a dialog", { skip, timeout: 90_000 }, async () => {
  const tmp = tempDir("julix-debugkeys-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ go: false, viewport: { width: 1400, height: 860 } });
    const run = { id: "r1", kind: "file", source: "a.jl", line: 1, code: "x = 1", state: "running", outputs: [] };
    const paused = { run: "r1", source: "a.jl", reason: "breakpoint", line: 1, frames: [], locals: [] };
    const sent: string[] = [];
    await page.route("**/api/runs", (r) =>
      r.request().method() === "GET" ? r.fulfill({ json: [{ ...run, debug: true }] }) : r.continue(),
    );
    await page.route("**/api/run", (r) => {
      sent.push("run");
      return r.fulfill({ json: run });
    });
    await page.route("**/api/debug", (r) => {
      if (r.request().method() === "GET") return r.fulfill({ json: { paused } });
      sent.push(r.request().postDataJSON().command);
      return r.fulfill({ json: { running: true } });
    });
    await page.goto(a.url);
    const keys = ["Shift+F5", "F10", "F11", "Shift+F11", "F5"];
    const press = async () => {
      for (const k of keys) await page.keyboard.press(k);
      await page.waitForTimeout(500);
    };
    // with no dialog they reach Julia (F5 starts a run), so the test would see them behind one
    await page.locator(".cons .crun").first().waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    await page.keyboard.press("F10");
    await page.waitForTimeout(500);
    assert.deepEqual(sent, ["over"]);
    sent.length = 0;
    await page.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: /Settings/ }).click();
    await page.getByRole("dialog").waitFor();
    await press();
    assert.deepEqual(sent, [], "behind Settings");
    await page.evaluate(() => {
      (window as unknown as { kept: boolean }).kept = true;
    });
    await page.keyboard.press("F1");
    await page.waitForTimeout(500);
    assert.ok((await page.getByRole("dialog").count()) >= 1, "F1 still answers");
    assert.ok(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept), "no reload");
  } finally {
    await a.close();
  }
});
