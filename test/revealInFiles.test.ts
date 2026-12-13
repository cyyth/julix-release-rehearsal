// Reveal in Files from a tab's menu (the owner's report of 2026-12-09): in a narrow window, with the Files panel folded
// and the file's folder shut, the panel opens, the folders open down to the file, its row is chosen and in view. And an
// .html file: the bar above its source and Open in browser in its menu, the page served at /page/ with the files
// beside it. Needs the built page (npm run build) and a Chrome, as previewTabs.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

async function app(prefix: string) {
  const tmp = tempDir(prefix);
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  const w = (p: string, t: string) => {
    fs.mkdirSync(path.dirname(path.join(ws, p)), { recursive: true });
    fs.writeFileSync(path.join(ws, p), t);
  };
  w("src/deep/inner.jl", "inner_value = 1  # the script inner\n");
  w("top.jl", "top_value = 1  # the script top\n");
  w("site/index.html", '<link rel="stylesheet" href="style.css"><h1>Hi</h1>\n');
  w("site/style.css", "h1 { color: red }\n");
  w(".hidden/secret.txt", "no\n");
  quietCli(cli);
  return startApp(ws, { tmp, bin: cli });
}

test("Reveal in Files from a tab opens the folded panel and the shut folders, and goes to the file", {
  skip,
  timeout: 90_000,
}, async () => {
  const a = await app("julix-reveal-");
  try {
    const page = await a.page({ viewport: { width: 1400, height: 800 } });
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`^${n}\\b`) });
    await row("src").click(); // folders start closed: open the one holding inner.jl
    await row("inner.jl").dblclick();
    await page.locator(".cm-content", { hasText: "the script inner" }).first().waitFor({ timeout: 5000 });
    await row("top.jl").dblclick();
    await page.locator(".cm-content", { hasText: "the script top" }).first().waitFor({ timeout: 5000 });
    await row("src").click(); // shut the folder holding inner.jl
    assert.equal(await row("inner.jl").count(), 0);
    await page.setViewportSize({ width: 640, height: 800 }); // Files folds to its slim bar
    await page.waitForTimeout(300);
    assert.ok(!(await row("src").isVisible()), "the Files panel is folded");

    await page.getByRole("tab", { name: /^inner\.jl/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reveal in Files" }).click();
    const inner = row("inner.jl");
    await inner.waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await inner.getAttribute("aria-selected"), "true");
    const box = (await inner.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= 800 && box.x >= 0 && box.x + box.width <= 640, "in view");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-path")), "src/deep/inner.jl");
  } finally {
    await a.close();
  }
});

test("an .html file offers the browser: the bar above its source, the menu, and the page at /page/", {
  skip,
  timeout: 90_000,
}, async () => {
  const a = await app("julix-page-");
  try {
    const page = await a.page({ viewport: { width: 1400, height: 800 } });
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`^${n}\\b`) });
    await row("site").click(); // folders start closed
    await row("index.html").click();
    const bar = page.getByRole("note", { name: "A web page" });
    await bar.waitFor({ timeout: 5000 });
    assert.match((await bar.textContent()) ?? "", /This is a web page\.\s*Open in browser/);
    await page.locator(".cm-content", { hasText: "<h1>Hi</h1>" }).waitFor({ timeout: 5000 }); // the source stays
    const popup = page.waitForEvent("popup");
    await bar.getByRole("button", { name: "Open in browser" }).click();
    const opened = await popup;
    await opened.waitForLoadState();
    assert.equal(opened.url(), `${a.url}page/site/index.html`);
    assert.equal(await opened.locator("h1").evaluate((h) => getComputedStyle(h).color), "rgb(255, 0, 0)");
    await opened.close();
    await row("index.html").click({ button: "right" });
    assert.ok(await page.getByRole("menuitem", { name: "Open in browser" }).isVisible());
    await page.keyboard.press("Escape");
    await row("top.jl").click({ button: "right" });
    assert.equal(await page.getByRole("menuitem", { name: "Open in browser" }).count(), 0);
    await page.keyboard.press("Escape");
    assert.equal((await fetch(`${a.url}page/.hidden/secret.txt`)).status, 404, "never a hidden file");
  } finally {
    await a.close();
  }
});
