// New script › Create puts the focus in the editor (the Mac QA, 2026-12-15): what is typed next goes into the new
// script, not nowhere. Needs the built page (npm run build) and a Chrome, as previewTabs.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("New script › Create: the new script shows with the focus in its editor, and typing goes into it", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-newfocus-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "notes.md"), "# notes\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    await page.getByRole("button", { name: "New script" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New script" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("fresh");
    await dialog.getByRole("button", { name: "Create" }).click();
    await page.locator(".ed .cm-content", { hasText: "First cell" }).waitFor({ timeout: 10_000 });
    await page.waitForFunction(() => document.activeElement?.closest(".ed .cm-editor"), null, { timeout: 5000 });
    await page.keyboard.type("typed_here = 1");
    await page.locator(".ed .cm-content", { hasText: "typed_here = 1" }).waitFor({ timeout: 5000 });
    assert.ok(fs.existsSync(path.join(ws, "fresh.jl")), "the script is made in the folder");
  } finally {
    await a.close();
  }
});
