// End to end in a browser: focus mode (paperboat-ui#67). Ctrl Shift F in the script collapses Files, Figure, Console
// and Workspace (the rail and the bar stay), View › Focus mode is checked, and the key never reaches the script (no
// newline, no run: Julix's own Ctrl Enter and Shift Enter run code); the same key opens the panels again exactly as
// they were, every one at the same place and size. Needs the built page (npm run build) and a Chrome or Chromium: set
// CHROME, or have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, skip, startApp } from "./browser.ts";
import { boardKey, onBoard, seedBoard, variable } from "./boardPage.ts";
import { openFigurePane, seedFigures } from "./figurePage.ts";
import { tempDir, settingsCli } from "./helpers.ts";

type Box = { name: string; cls: string; x: number; y: number; w: number; h: number };
const boxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".panel, .split-pane, .bay")].map((e) => {
      const r = e.getBoundingClientRect();
      return {
        name: e.getAttribute("aria-label") ?? e.className,
        cls: e.className,
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
      };
    }),
  ) as Promise<Box[]>;

test("Ctrl Shift F: Files, Figure, Console and Workspace collapse, and come back as they were", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-focus-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  seedFigures(ws); // the Figure pane is there once a figure is looked at
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    const runs: string[] = [];
    await page.route("**/api/run", (r) => {
      runs.push(r.request().postData() ?? "");
      return r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"not in this test"}' });
    });
    // every request that does something (any but a read), whatever command sent it
    const sent: string[] = [];
    page.on("request", (q) => {
      if (q.method() !== "GET") sent.push(`${q.method()} ${new URL(q.url()).pathname}`);
    });
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await openFigurePane(page);
    // a layout of the user's own: the Workspace hidden (Ctrl Alt B), the Figure narrower than its default (its gutter's keys)
    await page.keyboard.press("ControlOrMeta+Alt+KeyB");
    await page.getByRole("separator", { name: "Figure width" }).focus();
    await page.keyboard.press("Shift+ArrowRight");
    await page.locator(".cm-line").last().click();
    await page.waitForTimeout(900); // the panels' slide
    const before = await boxes(page);
    const at = (bs: Box[], n: string) => bs.find((b) => b.name === n || b.name.startsWith(`${n} `))!;
    assert.ok(/\bhidden\b/.test(at(before, "Workspace").cls), "the Workspace hidden by hand");
    const text = await page.locator(".cm-content").innerText();
    sent.length = 0;

    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900);
    const on = await boxes(page);
    for (const n of ["Files", "Figure", "Workspace"])
      assert.ok(/\bhidden\b/.test(at(on, n).cls) && at(on, n).w <= 40, `${n} collapsed to its slim bar`);
    assert.ok(/\bhidden\b/.test(at(on, "Console").cls), "the Console collapsed to its head");
    assert.ok(at(on, "Script").w > at(before, "Script").w + 300, "the script takes the room");
    assert.equal(await page.locator(".cm-content").innerText(), text, "no newline in the script");
    assert.deepEqual(runs, [], "nothing ran");
    assert.deepEqual(sent, [], "no command sent anything (no run, no save)");
    assert.equal(
      await page.locator('[role="dialog"], [role="menu"], .cm-search').count(),
      0,
      "no dialog, menu or search panel",
    );
    assert.ok(
      await page
        .locator(".cm-content")
        .evaluate((e) => e === document.activeElement || e.contains(document.activeElement)),
      "the focus stays in the script",
    );
    if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, "julix-focus.png") });

    await page.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
    assert.equal(
      await page.getByRole("menuitemcheckbox", { name: /^Focus mode/ }).getAttribute("aria-checked"),
      "true",
    );
    await page.keyboard.press("Escape");
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("Escape");
    assert.ok(/\bhidden\b/.test(at(await boxes(page), "Files").cls), "Esc doesn't leave");

    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900);
    const after = await boxes(page);
    assert.deepEqual(
      after.map((b) => [b.name, b.cls]),
      before.map((b) => [b.name, b.cls]),
      "the same panels open, the Workspace still hidden",
    );
    for (const [i, b] of before.entries())
      for (const k of ["x", "y", "w", "h"] as const)
        assert.ok(Math.abs(after[i][k] - b[k]) < 0.5, `${b.name} ${k}: ${b[k]} → ${after[i][k]}`);
    await page.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
    assert.equal(
      await page.getByRole("menuitemcheckbox", { name: /^Focus mode/ }).getAttribute("aria-checked"),
      "false",
    );
    await page.keyboard.press("Escape");

    // Ctrl Shift Enter is Run the script (every cell, as Malachite's Run all cells), not focus mode
    await page.locator(".cm-line").last().click();
    runs.length = 0;
    await page.keyboard.press("ControlOrMeta+Shift+Enter");
    await waitFor(() => runs.length === 1);
    assert.equal(JSON.parse(runs[0]).kind, "file");
    assert.equal(await page.locator(".cm-content").innerText(), text, "no newline in the script");
    await page.waitForTimeout(900);
    assert.deepEqual(
      (await boxes(page)).map((b) => [b.name, b.cls]),
      before.map((b) => [b.name, b.cls]),
      "the panels as they were",
    );

    // Settings › Shortcuts lists both
    await page.keyboard.press("ControlOrMeta+Comma");
    await page.getByRole("dialog").getByText("Shortcuts", { exact: true }).click();
    const keys = await page.getByRole("dialog").innerText();
    assert.match(keys, new RegExp(`Focus mode\\s*${CTRL} Shift F\\b`));
    assert.match(keys, new RegExp(`Run a\\.jl\\s*F5, ${CTRL} Shift Enter\\b`));
  } finally {
    await app.close();
  }
});

test("focus mode and the Board: the Board over the collapsed work and back, focus mode as it was; its key leaves the Board", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-focus-board-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws);
  seedBoard(ws, "b", { name: "B", columns: 6, cards: [variable("v", "x")] });
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await openFigurePane(page);
    await page.locator(".cm-line").last().click();
    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900);
    const focused = await boxes(page);
    await page.keyboard.press("Alt+KeyB");
    await page.waitForTimeout(450);
    assert.equal(await onBoard(page), true, "the Board shows over the work in focus mode");
    await page.keyboard.press("Alt+KeyB");
    await page.waitForTimeout(450);
    const back = await boxes(page);
    assert.deepEqual(
      back.map((b) => [b.name, b.cls]),
      focused.map((b) => [b.name, b.cls]),
      "back: still in focus mode, every panel as it was",
    );
    for (const [i, b] of focused.entries())
      for (const k of ["x", "y", "w", "h"] as const)
        assert.ok(Math.abs(back[i][k] - b[k]) < 0.5, `${b.name} ${k}: ${b[k]} → ${back[i][k]}`);
    // focus mode's key on the Board: back to the work, whose panels open again
    await boardKey(page).click();
    await page.waitForTimeout(450);
    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900);
    assert.equal(await onBoard(page), false, "focus mode's key leaves the Board");
    assert.ok(!/\bhidden\b/.test((await boxes(page)).find((b) => b.name === "Files")?.cls ?? ""), "the panels open");
  } finally {
    await app.close();
  }
});

async function waitFor(ok: () => boolean, ms = 5000) {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 50)))
    if (Date.now() > end) throw new Error("timed out");
}

test("Ctrl Shift F with the focus on the Console's Hide key: it goes to the script, and comes back (#323)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-focuskey-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).dblclick();
    await page.locator(".cm-content").waitFor();
    await page.getByRole("button", { name: "Hide Console" }).focus();
    const focused = () =>
      page.evaluate(() => {
        const e = document.activeElement;
        return e?.closest(".cm-content") ? "the script" : (e?.getAttribute("aria-label") ?? e?.tagName);
      });
    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900); // the panels' slide
    assert.equal(await focused(), "the script");
    await page.keyboard.press("ControlOrMeta+Shift+KeyF");
    await page.waitForTimeout(900);
    assert.equal(await focused(), "Hide Console");
  } finally {
    await app.close();
  }
});

test("Ctrl Shift F on the Board leaves it for the script, which takes the focus, wherever it was before", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-focus-leave-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "b", { name: "B", columns: 6, cards: [variable("v", "x")] });
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    const focusIn = (css: string) => page.evaluate((c) => !!document.activeElement?.closest(c), css);
    const key = async (name: string) => {
      await page.keyboard.press(name);
      await page.waitForTimeout(900); // the switch's glide and the panels' slide
    };
    // no script open: the Script panel takes it
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().focus();
    await key("Alt+KeyB");
    await key("ControlOrMeta+Shift+KeyF");
    assert.equal(await onBoard(page), false);
    assert.ok(await focusIn(".panel.ed"), "on the Script panel");
    await key("ControlOrMeta+Shift+KeyF");

    // opened from the Files tree, whose row keeps the focus and collapses with its panel
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().dblclick();
    await page.locator(".cm-content").waitFor();
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().focus();
    const before = await boxes(page);
    await key("Alt+KeyB");
    await key("ControlOrMeta+Shift+KeyF");
    assert.equal(await onBoard(page), false, "focus mode's key leaves the Board");
    assert.ok(await focusIn(".cm-content"), "the script has the focus");
    await page.keyboard.type("y");
    assert.match(await page.locator(".cm-content").innerText(), /y/, "and takes the keys");

    // again from the Board: the panels as they were, the focus still the script's
    await key("Alt+KeyB");
    await key("ControlOrMeta+Shift+KeyF");
    assert.equal(await onBoard(page), false);
    assert.ok(await focusIn(".cm-content"), "the script has the focus");
    assert.deepEqual(
      (await boxes(page)).map((b) => [b.name, b.cls]),
      before.map((b) => [b.name, b.cls]),
    );
  } finally {
    await app.close();
  }
});
