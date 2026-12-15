// End to end in a browser: figures taken away (julix#266) and the Figure pane's Clear figure (julix#277), on the real
// routes (no Julia: the figures are on disk as a session leaves them).
//
// A figure's card in the Workspace panel's Figures tab is deleted by its × and by Delete on it, and by its run's ×.
// On no Board it goes at once, with a note to Undo. On a Board (live or pinned) a question names the Board and offers
// Delete and Cancel, Cancel the default (Enter and Esc keep it); Delete takes it from the panel and from every Board,
// Undo brings both back, and a pinned card's data with it. Clear figure (the pane's key, Alt Delete, View ›) empties the
// pane and the tab and leaves every Board's cards. Needs the built page (npm run build) and a Chrome or Chromium: set
// CHROME, or have one where Linux or macOS keeps it. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { boardKey, figure, note, onBoard, onDisk, seedBoard, tab } from "./boardPage.ts";
import { card, figuresTab, seedFigures } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const onDiskFigures = (ws: string) =>
  fs
    .readdirSync(path.join(ws, ".julix", "figures"))
    .flatMap((run) =>
      fs
        .readdirSync(path.join(ws, ".julix", "figures", run))
        .filter((f) => /^\d+\.svg$/.test(f))
        .map((f) => `${run}/${f.replace(".svg", "")}`),
    )
    .sort();
const cardsOf = (page: Page) => page.locator(".workspace-figs .frow, .frow");
const xOf = (page: Page, n: number) => page.getByRole("button", { name: `Delete Figure ${n} of a.jl` });
const asked = (page: Page, title: string | RegExp) => page.getByRole("dialog", { name: title });

async function setup(name: string, boards: "none" | "live" | "pinned") {
  const tmp = tempDir(`julix-${name}-`);
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 3, "a.jl");
  const started = JSON.parse(fs.readFileSync(path.join(ws, ".julix", "figures", "r1", "run.json"), "utf8")).started;
  if (boards !== "none") {
    const pinned = boards === "pinned" ? { pinned: started } : {};
    seedBoard(ws, "compare-damping", {
      name: "Compare damping",
      columns: 6,
      cards: [figure("c1", "a.jl", 1, { size: "L", ...pinned }), figure("c2", "a.jl", 2, { size: "M" })],
    });
    seedBoard(ws, "phase", { name: "Phase", columns: 6, cards: [figure("c1", "a.jl", 1, { size: "L" })] });
    if (boards === "pinned") {
      const dir = path.join(ws, ".julix", "boards", "compare-damping");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, "c1.json"),
        JSON.stringify({
          kind: "figure",
          run: "r1",
          n: 1,
          source: "a.jl",
          time: started,
          mime: "image/svg+xml",
          picture: "",
        }),
      );
    }
  }
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  const page = await app.page({ viewport: { width: 1400, height: 860 } });
  await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
  await page.locator(".cm-content").waitFor();
  await figuresTab(page).click();
  await card(page, 1).waitFor();
  return { ws, app, page, started };
}

test("julix#266: × and Delete delete a figure on no Board at once, with a note to Undo", {
  skip,
  timeout: 120_000,
}, async () => {
  const { ws, app, page } = await setup("figdel", "none");
  try {
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
    // the ×, shown over the card (the pointer is over it)
    await card(page, 2).hover();
    await xOf(page, 2).click();
    await card(page, 2).waitFor({ state: "detached" });
    assert.equal(await asked(page, /Delete/).count(), 0, "no question: it is on no Board");
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/3"]);
    assert.equal(await cardsOf(page).count(), 2);
    // Undo: the card and its file are back
    await note(page, "Figure 2 of a.jl deleted").getByRole("button", { name: "Undo" }).click();
    await card(page, 2).waitFor();
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);

    // the Delete key on a card (it has the focus once clicked)
    await card(page, 3).click();
    await page.locator(".panel.figp:not(.away)").waitFor();
    await card(page, 3).focus();
    await page.keyboard.press("Delete");
    await card(page, 3).waitFor({ state: "detached" });
    assert.equal(await asked(page, /Delete/).count(), 0);
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2"]);
    // the figure it showed is gone from the pane, which goes away
    await page.locator(".panel.figp.away").waitFor();
    await note(page, "Figure 3 of a.jl deleted").getByRole("button", { name: "Undo" }).click();
    await card(page, 3).waitFor();
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);

    // Backspace is not Delete; a Delete with a modifier is not either
    await card(page, 1).focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Shift+Delete");
    await page.waitForTimeout(300);
    assert.equal(await cardsOf(page).count(), 3);

    // the run's ×: all its figures, one note, one Undo
    await page.getByRole("button", { name: "Delete the figures of this run" }).click();
    await cardsOf(page).first().waitFor({ state: "detached" });
    assert.deepEqual(onDiskFigures(ws), []);
    await note(page, "3 figures of a.jl deleted").getByRole("button", { name: "Undo" }).click();
    await cardsOf(page).nth(2).waitFor();
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
  } finally {
    await app.close();
  }
});

for (const kind of ["live", "pinned"] as const)
  test(`julix#266: a figure on a Board asks first (${kind} card): Cancel keeps it, Delete takes it from the panel and every Board, Undo brings both back`, {
    skip,
    timeout: 180_000,
  }, async () => {
    const { ws, app, page } = await setup(`figask-${kind}`, kind);
    try {
      const board = (file: string) => onDisk(ws, file, () => true, "read");
      const holds = async (file: string, id: string, want: boolean) =>
        onDisk(ws, file, (b) => b.cards.some((c) => c.id === id) === want, `${file} ${id} ${want ? "kept" : "gone"}`);
      const pin = path.join(ws, ".julix", "boards", "compare-damping", "c1.json");
      assert.equal(fs.existsSync(pin), kind === "pinned");

      // the ×: the question names both Boards, Cancel is where the focus is
      await card(page, 1).hover();
      await xOf(page, 1).click();
      const ask = asked(page, "Delete Figure 1 of a.jl?");
      await ask.waitFor();
      assert.match(await ask.innerText(), /“Compare damping” and “Phase”/);
      assert.equal(
        await ask.getByRole("button", { name: /^Cancel/ }).evaluate((e) => e === document.activeElement),
        true,
        "Cancel has the focus",
      );
      // Enter is Cancel
      await page.keyboard.press("Enter");
      await ask.waitFor({ state: "detached" });
      assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
      assert.equal(await cardsOf(page).count(), 3);
      // Esc is Cancel
      await xOf(page, 1).click();
      await ask.waitFor();
      await page.keyboard.press("Escape");
      await ask.waitFor({ state: "detached" });
      // the Cancel key itself
      await xOf(page, 1).click();
      await ask.getByRole("button", { name: /^Cancel/ }).click();
      await ask.waitFor({ state: "detached" });
      assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
      await holds("compare-damping", "c1", true);
      await holds("phase", "c1", true);

      // Delete, by the key on the card: the figure, and its card on every Board
      await card(page, 1).focus();
      await page.keyboard.press("Delete");
      await ask.waitFor();
      await ask.getByRole("button", { name: "Delete" }).click();
      await card(page, 1).waitFor({ state: "detached" });
      assert.deepEqual(onDiskFigures(ws), ["r1/2", "r1/3"]);
      const a = await holds("compare-damping", "c1", false);
      await holds("phase", "c1", false);
      assert.deepEqual(
        a.cards.map((c) => c.id),
        ["c2"],
        "the Board's other card is not touched",
      );
      assert.equal(fs.existsSync(pin), false, "a pinned card's data goes with its card");
      await note(page, "Figure 1 of a.jl deleted")
        .getByText(/“Compare damping” and “Phase”/)
        .waitFor();

      // Undo: the figure and the cards, where they were, the pin's data too
      await note(page, "Figure 1 of a.jl deleted").getByRole("button", { name: "Undo" }).click();
      await card(page, 1).waitFor();
      assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
      const back = await holds("compare-damping", "c1", true);
      assert.deepEqual(
        back.cards.map((c) => c.id),
        ["c1", "c2"],
        "back at its place",
      );
      assert.equal(back.cards[0].pinned !== undefined, kind === "pinned");
      await holds("phase", "c1", true);
      if (kind === "pinned") {
        await page.waitForTimeout(300);
        assert.equal(fs.existsSync(pin), true, "the pin's data is back");
      }
      assert.deepEqual((await board("compare-damping")).cards.length, 2);

      // a figure on one Board only names that one; the run's × asks once for the figures on a Board
      await page.getByRole("button", { name: "Delete the figures of this run" }).click();
      const run = asked(page, "Delete 3 figures of a.jl?");
      await run.waitFor();
      assert.match(await run.innerText(), /“Compare damping” and “Phase”/);
      await page.keyboard.press("Enter");
      await run.waitFor({ state: "detached" });
      assert.equal(await cardsOf(page).count(), 3, "Enter is Cancel");
      // a Board's own view shows what is left after a Delete
      await page.getByRole("button", { name: "Delete the figures of this run" }).click();
      await run.getByRole("button", { name: "Delete" }).click();
      await cardsOf(page).first().waitFor({ state: "detached" });
      assert.deepEqual(onDiskFigures(ws), []);
      await onDisk(ws, "compare-damping", (b) => b.cards.length === 0, "all its cards off");
      await boardKey(page).click();
      await page.waitForTimeout(450);
      assert.equal(await onBoard(page), true);
      await tab(page, "Compare damping").waitFor();
    } finally {
      await app.close();
    }
  });

test("julix#277: Clear figure empties the pane and the Figures tab, and leaves every Board's cards; Undo brings the figure back", {
  skip,
  timeout: 120_000,
}, async () => {
  const { ws, app, page } = await setup("figclear", "live");
  try {
    const before = await onDisk(ws, "compare-damping", () => true, "read");
    await card(page, 1).click();
    const pane = page.locator(".panel.figp:not(.away)");
    await pane.waitFor();
    // the pane's key: no question, though the figure is on two Boards
    await pane.getByRole("button", { name: /^Clear figure/ }).click();
    await page.locator(".panel.figp.away").waitFor();
    assert.equal(await asked(page, /Delete|Clear/).count(), 0, "no question");
    await card(page, 1).waitFor({ state: "detached" });
    assert.deepEqual(onDiskFigures(ws), ["r1/2", "r1/3"]);
    await page.waitForTimeout(500);
    assert.deepEqual(
      (await onDisk(ws, "compare-damping", () => true, "read")).cards,
      before.cards,
      "the Board's cards stay",
    );
    assert.equal((await onDisk(ws, "phase", () => true, "read")).cards.length, 1);
    // Undo
    await note(page, "Figure 1 of a.jl cleared").getByRole("button", { name: "Undo" }).click();
    await card(page, 1).waitFor();
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);

    // its key (Alt Delete) clears the figure the pane shows; with no figure shown it does nothing
    await page.keyboard.press("Alt+Delete");
    await page.waitForTimeout(300);
    assert.equal(await cardsOf(page).count(), 3, "no figure shows: nothing to clear");
    await card(page, 2).click();
    await pane.waitFor();
    await page.keyboard.press("Alt+Delete");
    await page.locator(".panel.figp.away").waitFor();
    await card(page, 2).waitFor({ state: "detached" });
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/3"]);
    assert.equal((await onDisk(ws, "compare-damping", () => true, "read")).cards.length, 2, "the Board's cards stay");

    // the Board's card says its figure is cleared, and fills again when it comes back
    await boardKey(page).click();
    await page.waitForTimeout(450);
    await page.locator(".board-layer-board .pb-board-gone").first().waitFor();
    await boardKey(page).click();
    await page.waitForTimeout(450);
    await note(page, "Figure 2 of a.jl cleared").getByRole("button", { name: "Undo" }).click();
    await card(page, 2).waitFor();
    assert.deepEqual(onDiskFigures(ws), ["r1/1", "r1/2", "r1/3"]);
  } finally {
    await app.close();
  }
});
