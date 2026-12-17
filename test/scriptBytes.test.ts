import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

const save = (page: Page) =>
  page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes("/api/file?"));

test("typing at the end of a BOM and CRLF script autosaves only the appended byte", { skip }, async () => {
  const tmp = tempDir("julix-script-bytes-");
  const ws = path.join(tmp, "ws");
  const bin = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  quietCli(bin);
  const file = path.join(ws, "a.jl");
  const text = "\ufeff# 😀\r\nx = 1\r\ny = 2";
  fs.writeFileSync(file, text);
  const app = await startApp(ws, { tmp, bin });
  try {
    const page = await app.page();
    await page.getByRole("treeitem", { name: "a.jl" }).dblclick();
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("ControlOrMeta+s");
    assert.deepEqual(fs.readFileSync(file), Buffer.from(text));

    await page.keyboard.press("ControlOrMeta+End");
    let saved = save(page);
    await page.keyboard.type("3");
    assert.equal((await saved).status(), 200);
    assert.deepEqual(fs.readFileSync(file), Buffer.from(`${text}3`));

    saved = save(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("4");
    assert.equal((await saved).status(), 200);
    assert.deepEqual(fs.readFileSync(file), Buffer.from(`${text}3\r\n4`));

    // An external reload keeps its mixed breaks, and new lines take the first style.
    const mixed = "\ufeffchanged\r\nsecond\nthird\rfourth";
    fs.writeFileSync(file, mixed);
    await page.locator(".cm-line").filter({ hasText: "fourth" }).click();
    await page.keyboard.press("ControlOrMeta+End");
    saved = save(page);
    await page.keyboard.press("Enter");
    await page.keyboard.type("5");
    assert.equal((await saved).status(), 200);
    assert.deepEqual(fs.readFileSync(file), Buffer.from(`${mixed}\r\n5`));
  } finally {
    await app.close();
  }
});
