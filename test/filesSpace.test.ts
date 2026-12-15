// Space in the Files panel (julix#142; the kit's FileTree, paperboat-ui#403): plain Space chooses the row with the focus
// and lets it go again, Enter opens it, and Space in the editor or in a text field is still a space. Needs the built page
// (npm run build) and a Chrome, as revealInFiles.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("Files: Space chooses the focused row, Enter opens it; Space in the editor and in a field types a space", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-space-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, "alpha.jl"), "alpha_value = 1  # the script alpha\n");
  fs.writeFileSync(path.join(ws, "beta.jl"), "beta_value = 2  # the script beta\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ viewport: { width: 1400, height: 800 } });
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`^${n}\\b`) });
    const selected = (n: string) => row(n).getAttribute("aria-selected");
    await row("beta.jl").waitFor();
    assert.equal(await selected("beta.jl"), "false");

    await row("beta.jl").focus();
    await page.keyboard.press("Space");
    assert.equal(await selected("beta.jl"), "true", "Space chooses the row with the focus");
    assert.equal(await selected("alpha.jl"), "false", "and only that one");
    assert.equal(await page.locator(".cm-content", { hasText: "the script beta" }).count(), 0, "it opens nothing");
    await page.keyboard.press("Space");
    assert.equal(await selected("beta.jl"), "false", "Space again lets it go");

    await page.keyboard.press("Enter");
    await page.locator(".cm-content", { hasText: "the script beta" }).first().waitFor({ timeout: 5000 });

    // in the editor, Space is a space
    const editor = page.locator(".cm-content", { hasText: "the script beta" }).first();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("Space");
    await page.keyboard.type("x");
    assert.match((await editor.textContent()) ?? "", /^ xbeta_value/);

    // in a text field, too: the Ctrl K search
    await page.keyboard.press("ControlOrMeta+K");
    const field = page.getByPlaceholder(/^Search /);
    await field.waitFor({ timeout: 5000 });
    await page.keyboard.type("pl ot");
    assert.equal(await field.inputValue(), "pl ot");
    assert.equal(
      await selected("beta.jl"),
      "true",
      "the open file's row is the active one, and nothing else was chosen",
    );
    assert.equal(await selected("alpha.jl"), "false");
  } finally {
    await a.close();
  }
});
