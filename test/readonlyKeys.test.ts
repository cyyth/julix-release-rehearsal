// An example opened in place is read-only, and Vim's and Helix's keys still work in it (julix#234): motions, visual
// mode and selections move about it, the keys that edit change nothing and say why not (the kit's hint). End to end
// in a browser, through the page's own editor. Needs the built page (npm run build) and a Chrome or Chromium: set
// CHROME, or have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { Examples } from "../server/examples.ts";
import { skip, startApp } from "./browser.ts";
import { settingsCli, tempDir } from "./helpers.ts";

const TEXT = "alpha beta gamma\nsecond line here\nthird line\n";

for (const keys of ["vim", "helix"] as const) {
  test(`${keys} in a read-only example: the keys that move and select work, the ones that edit change nothing`, {
    skip,
    timeout: 120_000,
  }, async () => {
    const tmp = tempDir("julix-rokeys-");
    const root = path.join(tmp, "paperboat-examples"),
      ex = path.join(root, "julix", "01-numerics"),
      file = path.join(ex, "main.jl");
    fs.mkdirSync(ex, { recursive: true });
    fs.mkdirSync(path.join(tmp, "home"), { recursive: true });
    fs.writeFileSync(path.join(ex, "example.toml"), 'kind = "julix"\napp = "julix"\nname = "01 Numerics"\n');
    fs.writeFileSync(file, TEXT);
    fs.writeFileSync(path.join(tmp, "home", "settings.json"), JSON.stringify({ "editor.keymap": keys }));
    const known = new Examples(async () => [
      { id: "julix/01-numerics", app: "julix", kind: "julix", name: "01 Numerics", description: "", path: ex, root },
    ]);
    await known.ready;
    const app = await startApp(ex, { tmp, bin: settingsCli(tmp), known });
    try {
      const page = await app.page();
      await page
        .getByRole("treeitem", { name: /main\.jl/ })
        .first()
        .click();
      await page.locator(".cm-content").waitFor();
      await page.locator(keys === "vim" ? ".cm-vim-panel" : ".cm-hx-status-panel").waitFor();
      // the footer's "Ln 2, Col 7": where the caret is
      const where = async (p: Page) => {
        const m = /Ln (\d+), Col (\d+)/.exec(
          (await p
            .getByText(/^Ln \d+, Col \d+/)
            .first()
            .textContent()) ?? "",
        );
        return { line: Number(m?.[1]), col: Number(m?.[2]) };
      };
      const hint = (p: Page) => p.locator(".pb-readonly-hint.on").count();
      const text = (p: Page) => p.locator(".cm-content").evaluate((e) => e.textContent);

      await page.locator(".cm-line").first().click(); // focus, with the caret in the first line
      await page.keyboard.press("g"); // gg: the first line
      await page.keyboard.press("g");
      assert.equal((await where(page)).line, 1);

      // motions: the caret moves
      await page.keyboard.press("w"); // Vim: the next word; Helix: selects it
      assert.ok((await where(page)).col > 1, "w moves along the line");
      await page.keyboard.press("j");
      assert.equal((await where(page)).line, 2, "j goes down a line");
      await page.keyboard.press("Escape");
      await page.keyboard.press("k");
      assert.equal((await where(page)).line, 1, "k goes up");
      assert.equal(await hint(page), 0, "moving never says read-only");

      // a selection: visual mode, grown by a motion, then yanked
      await page.keyboard.press("v");
      await page.keyboard.press("e");
      await page.locator(".cm-selectionBackground").first().waitFor({ timeout: 3000 }); // v then e selects
      await page.keyboard.press("y"); // yank: copies, changes nothing
      assert.equal(await hint(page), 0, "selecting and yanking are not edits");
      await page.keyboard.press("Escape");

      // the keys that edit: nothing changes, the hint says why
      for (const edit of keys === "vim" ? ["x", "i", "p", "u"] : ["d", "i", "p", "u"]) {
        await page.keyboard.press(edit);
        await page.locator(".pb-readonly-hint.on").waitFor();
        assert.equal(await text(page), TEXT.replaceAll("\n", ""), `${edit} changed nothing`);
        assert.equal(await page.locator(".pb-readonly-hint.on").textContent(), "Read-only: save a copy to edit");
        await page.waitForFunction(() => !document.querySelector(".pb-readonly-hint.on"), undefined, { timeout: 5000 });
        await page.keyboard.press("Escape");
      }
      assert.equal(fs.readFileSync(file, "utf8"), TEXT, "the example is never written");
    } finally {
      await app.close();
    }
  });
}
