// End to end in a browser: the editor's keys (Standard, Vim, Helix) chosen in Settings › Editor reach every
// window through settings.json (paperboat-ui#124: an open one at once, through the server's push), a julix.toml of
// before moves into it once, and in Vim the mode shows, `i` inserts, `:w` saves through Julix's Save and
// Julix's own keys still go first. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or
// have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { tempDir, settingsCli } from "./helpers.ts";

test("Vim chosen in Settings: every window has it, i inserts, :w saves, Julix's keys go first", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-keys-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const url = app.url;
    const open = async (): Promise<Page> => {
      // a window of its own (no storage shared with the others)
      const page = await app.page({ go: false });
      let streams = 0;
      page.on("request", (q) => {
        if (new URL(q.url()).pathname === "/events") streams++;
      });
      await page.goto(url);
      await page
        .getByRole("treeitem", { name: /a\.jl/ })
        .or(page.getByText("a.jl", { exact: true }))
        .first()
        .click();
      await page.locator(".cm-content").waitFor();
      assert.equal(streams, 1, "one /events stream per page, however many listen");
      return page;
    };
    const status = (page: Page) =>
      page
        .locator(".cm-vim-panel")
        .innerText()
        .catch(() => "");

    // Standard to start: no mode; Settings › Editor › Keys: Vim, kept in settings.json; a window already open takes it
    const one = await open(),
      other = await open();
    assert.equal(await one.locator(".cm-vim-panel").count(), 0);
    await one.keyboard.press("ControlOrMeta+Comma");
    await one.getByRole("radio", { name: /Straight to the app/ }).click();
    await one.getByRole("dialog").getByText("Editor", { exact: true }).click();
    // the kit's dropdown: a well with the choice and a chevron, opening a menu (a bare <select> read as a text field)
    const keys = one.getByRole("dialog").getByRole("button", { name: "Keys", exact: true });
    assert.equal(await keys.innerText(), "Standard");
    await keys.click();
    await one.getByRole("menuitemcheckbox", { name: /^Vim/ }).click();
    assert.equal(await keys.innerText(), "Vim");
    await one.keyboard.press("Escape");
    await one.getByRole("dialog").waitFor({ state: "detached" });
    assert.match(await status(one), /NORMAL/);
    if (process.env.PB_SHOTS) await one.screenshot({ path: path.join(process.env.PB_SHOTS, "julix-vim.png") });
    // the Edit menu has it too (and so Ctrl K): Editor keys, Vim checked
    await one.getByRole("menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
    assert.equal(
      await one.getByRole("menuitemcheckbox", { name: "Editor keys: Vim" }).getAttribute("aria-checked"),
      "true",
    );
    await one.keyboard.press("Escape");
    const file = path.join(tmp, "home", "settings.json");
    await waitFor(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"))["editor.keymap"] === "vim");
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).otherFiles, "app");
    await waitFor(async () => /NORMAL/.test(await status(other))); // no reload

    // another window (another port's page has none of this one's storage) reads it from the file
    const two = await open();
    assert.match(await status(two), /NORMAL/);
    await two.locator(".cm-line").first().click();
    await two.keyboard.press("0");
    await two.keyboard.type("iy");
    assert.match(await status(two), /INSERT/);
    await two.keyboard.press("Escape");
    assert.match(await status(two), /NORMAL/);
    await two.keyboard.type(":w");
    await two.keyboard.press("Enter");
    await waitFor(() => fs.readFileSync(path.join(ws, "a.jl"), "utf8") === "yx = 1\n");

    // Julix's keys go ahead of the mode: Ctrl Enter runs the cell, Ctrl Shift Enter the script, F1 opens the help, Escape closes it
    // (caught here: the run would start Julia, which this test doesn't need)
    await two.route("**/api/run", (r) =>
      r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"not in this test"}' }),
    );
    const run = two.waitForRequest((r) => r.url().endsWith("/api/run") && r.method() === "POST");
    await two.keyboard.press("ControlOrMeta+Enter");
    assert.equal(JSON.parse((await run).postData() ?? "{}").kind, "cell");
    const all = two.waitForRequest((r) => r.url().endsWith("/api/run") && r.method() === "POST");
    await two.keyboard.press("ControlOrMeta+Shift+Enter"); // the whole script, every cell
    assert.equal(JSON.parse((await all).postData() ?? "{}").kind, "file");
    await two.keyboard.press("F1");
    await two.getByRole("dialog").waitFor();
    await two.keyboard.press("Escape");
    await two.getByRole("dialog").waitFor({ state: "detached" });
  } finally {
    await app.close();
  }
});

test("julix.toml's editor settings of before move into settings.json once, the user's own theme too", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-keys-");
  const ws = path.join(tmp, "ws"),
    conf = path.join(tmp, "config"),
    file = path.join(tmp, "home", "settings.json");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  fs.mkdirSync(path.join(conf, "paperboat"), { recursive: true });
  fs.writeFileSync(
    path.join(conf, "paperboat", "julix.toml"),
    '[editor]\nkeymap = "vim"\ntheme = "mine"\n\n[themes.mine]\nbase = "fleet"\nkeyword = "#ff9e64"\n',
  );
  const app = await startApp(ws, { tmp, bin: settingsCli(tmp) });
  try {
    const page = await app.page();
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-vim-panel").waitFor();
    await waitFor(() => fs.existsSync(file));
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(s["editor.keymap"], "vim");
    assert.equal(s["editor.theme"], "mine");
    assert.deepEqual(s["editor.themes"], { mine: { base: "fleet", keyword: "#ff9e64" } });
    assert.equal(s["moved.julix.toml"], true); // moved once: never read again
  } finally {
    await app.close();
  }
});

async function waitFor(ok: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}
