// A start that failed and is tried again with F5 (#312): the failure's toast goes as the next start begins, so there is
// one "Julia didn't start" however many times it is tried. Needs the built page (npm run build) and a Chrome, as
// notStarted.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("F5 after a start that failed leaves one 'Julia didn't start' toast", { skip, timeout: 90_000 }, async () => {
  const tmp = tempDir("julix-again-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  quietCli(cli);
  // eager, and no paperboatd answers at the test's control socket: every start fails
  const a = await startApp(ws, { tmp, bin: cli, eager: true });
  try {
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    const toasts = page.getByText("Julia didn't start", { exact: true });
    await page.getByRole("button", { name: "Retry" }).waitFor({ timeout: 30_000 });
    await page.goto(`${a.url}?open=a.jl`);
    await page.locator(".cm-content").waitFor();
    await page.getByRole("button", { name: "Retry" }).waitFor({ timeout: 30_000 });
    for (const run of [1, 2]) {
      await page.keyboard.press("F5");
      // the run's own start has failed once the console says so under the run
      await page
        .locator(".cons .crun pre.er")
        .nth(run - 1)
        .waitFor({ timeout: 30_000 });
      await page.waitForTimeout(1000);
      assert.equal(await toasts.count(), 1, `after F5 number ${run}`);
    }
  } finally {
    await a.close();
  }
});
