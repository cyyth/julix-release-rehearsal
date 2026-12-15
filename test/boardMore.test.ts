// End to end in a browser, on Julix's own server: the Board's smaller fixes from its QA before 0.5.0 (F6, F9 to F13,
// F15). Ctrl Z takes back a card's removal; a card's ⋯ has Export… and Remove; Save board as… asks before it replaces
// a file; a results .pbr never opens as text, and one saved from a Board opens as a Board again; a read-only example's
// Board says where it is kept; a greyed card's words are as readable as any muted text and never cut off, even small
// at 420 px; and every key of the Board is at least 32 px across. No Julia: the variables are the news the server would
// send. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { Examples, scratchFor } from "../server/examples.ts";
import { type App, skip, startApp } from "./browser.ts";
import {
  boardKey,
  boardOnDisk,
  cardOn,
  GLIDE,
  onBoard,
  onDisk,
  seedBoard,
  variable,
  variablesSay,
} from "./boardPage.ts";
import { bundled } from "./bundle.ts";
import { hearServer } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";
import type * as Kit from "./pbrKit.ts";

const VARS = [
  { name: "c", type: "Float64", summary: "0.1" },
  { name: "energy", type: "Float64", summary: "0.6937" },
  { name: "θ", type: "Vector{Float64}", summary: "6-element Vector{Float64}" },
];
const VALUES: Record<string, unknown> = {
  c: { kind: "scalar", value: 0.1 },
  energy: { kind: "scalar", value: 0.6937 },
  θ: { kind: "vector", values: [1, 0.8, 0.3, -0.2, -0.6, -0.7] },
};
const BOARD = {
  name: "Compare damping",
  columns: 6,
  cards: [variable("v1", "c", { size: "S" }), variable("v2", "energy", { size: "S" }), variable("v3", "θ")],
};
const ids = (ws: string) => boardOnDisk(ws, "compare-damping").cards.map((c) => c.id);

async function pageOn(app: App, width = 1400, height = 860) {
  const page = await app.page({ viewport: { width, height }, go: false });
  await hearServer(page);
  await page.route("**/api/values?*", (r) =>
    r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
  );
  await page.goto(app.url);
  return page;
}
async function withApp(name: string, run: (app: App, ws: string, tmp: string) => Promise<void>, board = BOARD) {
  const tmp = tempDir(`julix-more-${name}-`);
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedBoard(ws, "compare-damping", board);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    await run(app, ws, tmp);
  } finally {
    await app.close();
  }
}
/** The session's variables told, then the Board. */
async function onTheBoard(page: Page) {
  await boardKey(page).waitFor();
  await page.waitForFunction(() => (window as unknown as { __streams: unknown[] }).__streams.length > 0);
  await variablesSay(page, VARS);
  await boardKey(page).click();
  await page.waitForTimeout(GLIDE);
  await page.locator(".board-layer-board .board-cell").first().waitFor();
}
/** A card's ⋯ menu, open. */
async function cardMenu(page: Page, name: string) {
  await cardOn(page, name).hover();
  await page.getByRole("button", { name: `More on ${name}` }).click();
}
/** The typed path of a save (no Paperboat window): `to` typed, Enter. */
async function saveTo(page: Page, title: string, to: string) {
  const where = page.getByRole("dialog", { name: title }).getByRole("textbox", { name: "Where to save, a whole path" });
  await where.fill(to);
  await where.press("Enter");
}

test(
  "F12, F13: Ctrl Z takes back a card's removal; a card's ⋯ has Export… and Remove",
  { skip, timeout: 180_000 },
  () =>
    withApp("undo", async (app, ws, tmp) => {
      const page = await pageOn(app);
      await onTheBoard(page);
      // Delete, then Ctrl Z: back where it was
      await cardOn(page, "energy").focus();
      await page.keyboard.press("Delete");
      await onDisk(ws, "compare-damping", (b) => b.cards.length === 2, "removed");
      await page.keyboard.press("Control+KeyZ");
      await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "Ctrl Z: back");
      assert.deepEqual(ids(ws), ["v1", "v2", "v3"], "in its place");
      await page.keyboard.press("Control+KeyZ");
      await page.waitForTimeout(400);
      assert.deepEqual(ids(ws), ["v1", "v2", "v3"], "once: nothing more to take back");

      // the card's ⋯: Pin this run, Export…, Remove
      await cardMenu(page, "c");
      const items = await page.getByRole("menuitem").allInnerTexts();
      assert.ok(
        ["Pin this run", "Export…", "Remove"].every((w) => items.some((i) => i.includes(w))),
        `the card's ⋯: ${items.join(" | ")}`,
      );
      await page.getByRole("menuitem", { name: /Remove/ }).click();
      await onDisk(ws, "compare-damping", (b) => !b.cards.some((c) => c.id === "v1"), "⋯ › Remove");
      await page.getByText("c removed from Compare damping").waitFor();
      await page.locator(".board-layer-board .board-view").focus();
      await page.keyboard.press("Control+KeyZ");
      await onDisk(ws, "compare-damping", (b) => b.cards[0]?.id === "v1", "Ctrl Z after ⋯ › Remove");

      // Export…: the card alone as a results file
      await cardMenu(page, "θ");
      await page.getByRole("menuitem", { name: /Export…/ }).click();
      const ask = page.getByRole("dialog", { name: "Save the Board as results" });
      assert.match(
        await ask.getByRole("textbox", { name: "Where to save, a whole path" }).inputValue(),
        /\/compare-damping-θ\.pbr$/,
        "named after the Board and the card",
      );
      const to = path.join(tmp, "out", "theta.pbr");
      await saveTo(page, "Save the Board as results", to);
      await page.getByText(/saved as theta\.pbr/).waitFor();
      const kit = await bundled<typeof Kit>("test/pbrKit.ts");
      const r = await kit.readResults(new Uint8Array(fs.readFileSync(to)));
      assert.deepEqual(
        r.signals.map((s) => s.id),
        ["v3.θ"],
        "only the card: its values, a plain table with no view (a vector holds no times)",
      );
      assert.deepEqual(r.views, []);
    }),
);

test(
  "F15, F6: Save board as… asks before it replaces a file; a .pbr never opens as text, one of a Board opens as one",
  { skip, timeout: 180_000 },
  () =>
    withApp("pbr", async (app, ws) => {
      const page = await pageOn(app);
      await onTheBoard(page);
      const to = path.join(ws, "saved.pbr");
      fs.writeFileSync(to, "mine");
      await page.getByRole("button", { name: "More on this Board" }).click();
      await page.getByRole("menuitem", { name: /Save board as…/ }).click();
      await saveTo(page, "Save the Board as results", to);
      const replace = page.getByRole("dialog", { name: "Replace saved.pbr?" });
      await replace.waitFor();
      await replace.getByRole("button", { name: "Cancel" }).click();
      await page.waitForTimeout(300);
      assert.equal(fs.readFileSync(to, "utf8"), "mine", "kept: not replaced without asking");
      await page.getByRole("button", { name: "More on this Board" }).click();
      await page.getByRole("menuitem", { name: /Save board as…/ }).click();
      await saveTo(page, "Save the Board as results", to);
      await replace.getByRole("button", { name: "Replace" }).click();
      await page.getByText("Compare damping saved as saved.pbr").waitFor();
      assert.equal(fs.readFileSync(to).subarray(0, 2).toString(), "PK", "replaced when asked");

      // back to the work: the .pbr in Files says what it is, never opens as text, and opens in the Board
      await boardKey(page).click();
      await page.waitForTimeout(GLIDE);
      fs.writeFileSync(path.join(ws, "plain.pbr"), "not a Board's");
      const tabs = () => page.locator(".board-layer-work .tabs [role='tab']").allInnerTexts();
      const before = await tabs();
      await page.getByRole("treeitem", { name: /plain\.pbr/ }).click();
      const plain = page.locator(".toast", { hasText: "plain.pbr is a results file" });
      await plain.waitFor();
      assert.equal(await plain.getByRole("button", { name: "Open in Board" }).count(), 0, "a plain notice");
      await page.getByRole("treeitem", { name: /saved\.pbr/ }).click();
      const saved = page.locator(".toast", { hasText: "saved.pbr is a results file" });
      await saved.waitFor();
      assert.deepEqual(await tabs(), before, "no tab: a results file isn't text");
      assert.equal(await page.locator(".cm-content", { hasText: "PK" }).count(), 0);
      await saved.getByRole("button", { name: "Open in Board" }).click();
      await page.waitForTimeout(GLIDE);
      await page.getByText("saved.pbr opened as Compare damping (2)").waitFor();
      const made = await onDisk(ws, "compare-damping-2", (b) => b.cards.length === 3, "a Board of its own");
      // opened in the Board again: the Board it made shows, no second copy
      await boardKey(page).click();
      await page.waitForTimeout(GLIDE);
      await page.getByRole("treeitem", { name: /saved\.pbr/ }).click();
      await saved.last().getByRole("button", { name: "Open in Board" }).click();
      await page.waitForTimeout(GLIDE);
      await page.getByText("saved.pbr opened as Compare damping (2)").last().waitFor();
      await page.waitForTimeout(500);
      assert.equal(fs.existsSync(path.join(ws, ".julix/boards/compare-damping-3.toml")), false, "no second copy");
      assert.equal(await onBoard(page), true);
      assert.deepEqual(
        made.cards.map((c) => [c.id, c.name, c.size]),
        BOARD.cards.map((c) => [c.id, c.name, c.size]),
        "its cards as they were saved",
      );
      await cardOn(page, "θ").waitFor();
    }),
);

test("F9: a read-only example's Board says where it is kept", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("julix-more-example-");
  const ex = path.join(tmp, "examples", "julix", "01-numerics");
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, "a.jl"), "x = 1\n");
  const scratch = scratchFor(fs.realpathSync(ex));
  fs.rmSync(scratch, { recursive: true, force: true });
  const known = new Examples(async () => [], { id: "julix/01-numerics", folder: ex });
  const app = await startApp(ex, { tmp, known, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await pageOn(app);
    await boardKey(page).waitFor();
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    const where = page.locator(".board-layer-board .board-where");
    await where.waitFor();
    const said = await where.innerText();
    assert.match(said, /read-only/);
    assert.ok(said.includes(path.join(scratch, "boards", "board-1.toml")), `where: ${said}`);
    assert.match(await page.locator(".board-layer-board .board-empty").innerText(), /in a scratch folder/);
    assert.doesNotMatch(await page.locator(".board-layer-board .board-empty").innerText(), /\.julix\/boards/);
  } finally {
    await app.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

/** WCAG's contrast of two `rgb()` colours. */
function contrast(a: string, b: string) {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

for (const scheme of ["light", "dark"] as const)
  test(
    `F10, F11 (${scheme}): a greyed card's words read at 4.5:1 and whole at 420 px; every key at least 32 px`,
    {
      skip,
      timeout: 180_000,
    },
    () =>
      withApp(
        `gone-${scheme}`,
        async (app) => {
          for (const width of [1400, 420]) {
            const page = await pageOn(app, width);
            await page.emulateMedia({ colorScheme: scheme });
            await onTheBoard(page);
            const gone = page.locator(".board-layer-board .instrument.pb-board-gone").first();
            await gone.waitFor();
            const seen = await gone.evaluate((card) => {
              const hint = card.querySelector<HTMLElement>(".instrument-hint");
              if (!hint) return null;
              let faded = false;
              let bg = "";
              for (let e: HTMLElement | null = hint; e; e = e.parentElement) {
                const s = getComputedStyle(e);
                if (Number(s.opacity) < 1) faded = true;
                if (!bg && s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent")
                  bg = s.backgroundColor;
              }
              const screen = hint.parentElement as HTMLElement;
              const sb = screen.getBoundingClientRect();
              const hb = hint.getBoundingClientRect();
              return {
                color: getComputedStyle(hint).color,
                bg,
                faded,
                // whole: none of it past the card's sides, and what is below its foot scrolls into view
                across: hint.scrollWidth <= hint.clientWidth + 1 && hb.left >= sb.left - 1 && hb.right <= sb.right + 1,
                reachable:
                  screen.scrollHeight <= screen.clientHeight + 1 || getComputedStyle(screen).overflowY === "auto",
                text: hint.textContent,
              };
            });
            assert.ok(seen, "the card says why it is empty");
            assert.equal(seen.faded, false, "its words aren't faded");
            const ratio = contrast(seen.color, seen.bg);
            assert.ok(ratio >= 4.5, `${width} px: ${seen.color} on ${seen.bg} is ${ratio.toFixed(2)}:1`);
            assert.ok(seen.across && seen.reachable, `${width} px: "${seen.text}" whole`);

            // every key of the Board (its tabs, Arrange, its ⋯, the cards' keys shown on hover or focus, the slim bars)
            await cardOn(page, "c").hover();
            const small = () =>
              page.evaluate(() =>
                [
                  ...document.querySelectorAll<HTMLElement>(
                    ".board-layer-board button, .board-layer-board [role='tab'], .board-layer-board [role='button'], .board-layer-board [role='radio']",
                  ),
                ]
                  // (the run dock is the kit's notch, its key the size it is in the script's view: not the Board's)
                  .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")
                  .filter((e) => !e.closest(".notch"))
                  .map((e) => {
                    const r = e.getBoundingClientRect();
                    return {
                      label: e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "",
                      w: r.width,
                      h: r.height,
                    };
                  })
                  .filter((k) => k.w < 31.5 || k.h < 31.5),
              );
            assert.deepEqual(await small(), [], `${width} px: keys under 32 px`);
            // in Arrange too: each card's size (S, M, L, XL) and its ×
            await page.locator(".board-layer-board .board-head").getByRole("button", { name: "Arrange" }).click();
            await cardOn(page, "c").hover();
            assert.deepEqual(await small(), [], `${width} px, Arrange: keys under 32 px`);
            await page.context().close();
          }
        },
        {
          ...BOARD,
          cards: [...BOARD.cards, variable("v4", "gone", { size: "S" })],
        },
      ),
  );
