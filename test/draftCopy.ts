import assert from "node:assert/strict";
import fs from "node:fs";
import type { Page } from "playwright-core";
import { boardAdapter, toBoard } from "../shared/live.ts";

export async function download(page: Page, label = "Download copy") {
  const [copy] = await Promise.all([page.waitForEvent("download"), page.getByText(label, { exact: true }).click()]);
  try {
    return fs.readFileSync(await copy.path());
  } finally {
    await copy.delete();
  }
}

// A second local edit with the same status does not notify the toolbar.
export async function twoEdits(page: Page, original: string | undefined, held: boolean) {
  async function insert(value: string) {
    if (original !== undefined) await page.keyboard.insertText(value);
    else {
      await page.getByLabel("Variable name").fill(value);
      await page.getByText("Add variable").click();
    }
  }
  await insert("first");
  await page.getByText("Download copy", { exact: true }).waitFor();
  const status = page.locator("header [role=status]");
  if (held) await status.filter({ hasText: /Write failed/ }).waitFor();
  const before = await status.innerText();
  await insert("second");
  assert.equal(await status.innerText(), before);
  async function verify() {
    const bytes = await download(page);
    if (original !== undefined) assert.deepEqual(bytes, Buffer.from(original.replace("\ufeff", "\ufefffirstsecond")));
    else {
      const board = toBoard(boardAdapter.read(bytes.toString()));
      assert.deepEqual(
        board.cards.map((card) => card.name),
        ["first", "second"],
      );
    }
  }
  await verify();
  return verify;
}
