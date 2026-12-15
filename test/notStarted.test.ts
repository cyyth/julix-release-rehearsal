// A session that didn't start as the folder opened (the Mac QA, 2026-12-15: no podman, no docker daemon, no julia):
// its toast says why and offers Retry, and the console and Help › About Julix say Julia didn't start, never that it
// starts with the first run; a page opened after the failure says the same. Needs the built page (npm run build) and a Chrome, as
// previewTabs.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("a session that didn't start as the folder opened: the console and About say so, live and after a reload", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-notstarted-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  quietCli(cli);
  // eager, and no paperboatd answers at the test's control socket: the start fails
  const a = await startApp(ws, { tmp, bin: cli, eager: true });
  try {
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    const line = page.locator(".cons .clines .d");
    for (const when of ["live", "after a reload"]) {
      if (when !== "live") await page.reload();
      await page.getByRole("button", { name: "Retry" }).waitFor({ timeout: 30_000 });
      await page.locator(".cons .clines .d", { hasText: "Julia didn't start" }).waitFor({ timeout: 5000 });
      const said = await line.innerText();
      assert.match(said, /Retry or F5 tries again/, `${when}: what tries again`);
      assert.doesNotMatch(said, /starts with the first run/, `${when}: not "starts with the first run"`);
      // Help › About Julix says the same
      await page.getByRole("menubar").getByRole("menuitem", { name: "Help", exact: true }).click();
      await page.getByRole("menuitem", { name: /About Julix/ }).click();
      const about = page.getByRole("dialog", { name: "About" });
      await about.waitFor({ timeout: 5000 });
      const info = await about.innerText();
      assert.match(info, /Julia \(didn't start\)/, `${when}: About says Julia didn't start`);
      assert.doesNotMatch(info, /starts with the first run/, `${when}: About not "starts with the first run"`);
      await page.keyboard.press("Escape");
      await about.waitFor({ state: "detached", timeout: 5000 });
    }
  } finally {
    await a.close();
  }
});
