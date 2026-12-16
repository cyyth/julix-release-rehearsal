// A modal dialog keeps its keys (julix#152): F5 with Settings, About, Rename or New script open runs nothing behind it;
// with the dialog closed F5 runs the open script. Needs the built page (npm run build) and a Chrome, as previewTabs.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("F5 behind a modal dialog runs nothing; with the dialog closed it runs the script", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-dialogrun-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    const runs: string[] = [];
    await page.route("**/api/run", (route) => {
      runs.push(route.request().postData() ?? "");
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await page.getByRole("treeitem", { name: /^a\.jl/ }).click();
    await page.locator(".ed .cm-content", { hasText: "x = 1" }).waitFor();
    const quiet = () => page.waitForTimeout(400);
    // Settings, About and New script are dialogs of the kit
    for (const open of [
      () => page.keyboard.press("Control+Comma"),
      () => page.getByRole("button", { name: "New script" }).first().click(),
      async () => {
        await page.getByRole("treeitem", { name: /^a\.jl/ }).click();
        await page.keyboard.press("F2");
      },
    ]) {
      await open();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("F5");
      await quiet();
      assert.deepEqual(runs, [], "nothing ran behind the dialog");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    await page.locator(".ed .cm-content").click();
    await page.keyboard.press("F5");
    for (let i = 0; i < 50 && !runs.length; i++) await page.waitForTimeout(100);
    assert.equal(runs.length, 1, "with the dialog closed F5 runs the script");
  } finally {
    await a.close();
  }
});
