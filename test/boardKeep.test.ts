// End to end in a browser, on Julix's own server (its Board routes, files and events, nothing stood in for): every
// change to a Board is kept (QA of julix#224 before 0.5.0, F1 to F5). Undo of the drop that made a Board takes only
// that card off once more is on it; a file in .julix/boards/ that isn't a Board is said on the Board and a new Board
// never takes its name; a Board that can't be written is said in a note, kept, written once it can be and said again;
// two pages on one folder never undo each other's changes; and a drop leaves one compact note, never stacked, never
// over the Workspace panel a drag starts from. No Julia: the variables are the news the server would send. Needs the
// built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux keeps it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { type App, skip, startApp } from "./browser.ts";
import {
  boardOnDisk,
  cardOn,
  cell,
  centre,
  GLIDE,
  letGoAt,
  moveTo,
  note,
  onDisk,
  out,
  row,
  seedBoard,
  tab,
  variable,
  variablesSay,
  workspace,
} from "./boardPage.ts";
import { hearServer, seedFigures } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const VARS = [
  { name: "c", type: "Float64", summary: "0.1" },
  { name: "energy", type: "Float64", summary: "0.6937" },
  { name: "θ", type: "Vector{Float64}", summary: "2000-element Vector{Float64}" },
  { name: "ω", type: "Vector{Float64}", summary: "2000-element Vector{Float64}" },
];
const VALUES: Record<string, unknown> = {
  c: { kind: "scalar", value: 0.1 },
  energy: { kind: "scalar", value: 0.6937 },
  θ: { kind: "vector", values: [1, 0.8, 0.3, -0.2, -0.6, -0.7] },
  ω: { kind: "vector", values: [0, -0.5, -0.9, -0.7, -0.2, 0.3] },
};
const boards = (ws: string) => path.join(ws, ".julix", "boards");
const tomls = (ws: string) =>
  fs.existsSync(boards(ws))
    ? fs
        .readdirSync(boards(ws))
        .filter((f) => f.endsWith(".toml"))
        .sort()
    : [];
const names = (ws: string, file: string) => boardOnDisk(ws, file).cards.map((c) => c.name);

/** A folder with a script, a run's figures, and the Boards `seed` makes. */
function folder(tmp: string, seed: (ws: string) => void) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 1, "a.jl");
  seed(ws);
  return ws;
}
const damping = (ws: string) =>
  seedBoard(ws, "compare-damping", {
    name: "Compare damping",
    columns: 6,
    cards: [variable("v1", "ω"), variable("v2", "θ"), variable("v3", "energy", { size: "S" })],
  });

/** A page on the app: the script open, the session's variables told. */
async function pageOn(app: App, width = 1400) {
  const page = await app.page({ viewport: { width, height: 860 }, go: false });
  await hearServer(page);
  await page.route("**/api/values?*", (r) =>
    r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
  );
  await page.goto(app.url);
  await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
  await page.locator(".cm-content").waitFor();
  await variablesSay(page, VARS);
  return page;
}
async function withApp(name: string, seed: (ws: string) => void, run: (app: App, ws: string) => Promise<void>) {
  const tmp = tempDir(`julix-keep-${name}-`);
  const ws = folder(tmp, seed);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    await run(app, ws);
  } finally {
    await app.close();
  }
}
/** The Board key (Alt B): the Board shows. */
async function toBoard(page: Page) {
  await page.keyboard.press("Alt+KeyB");
  await page.waitForTimeout(GLIDE);
}
/** Waits for `ok`, up to `ms`. */
async function until(ok: () => boolean, why: string, ms = 15_000) {
  for (let t = 0; t < ms && !ok(); t += 50) await new Promise((r) => setTimeout(r, 50));
  assert.ok(ok(), why);
}

test(
  "F1: Undo of the drop that made a Board takes only that card off once another is on it; the Board stays",
  { skip, timeout: 180_000 },
  () =>
    withApp("undo", damping, async (app, ws) => {
      const page = await pageOn(app);
      await out(page, row(page, "c"));
      await moveTo(page, await centre(tab(page, "New board")));
      await page.waitForTimeout(100);
      await moveTo(page, await centre(page.locator(".board-layer-board .board-empty")));
      await letGoAt(page, await cell(page, 1, 1));
      await onDisk(ws, "board-2", (b) => b.cards.length === 1, "Board 2 made with c");
      const added = note(page, "c added to Board 2");
      await added.waitFor();
      await added.hover(); // its time stops while the pointer is on it
      // another card goes on Board 2 meanwhile (an editor, here; another page would do the same)
      const made = boardOnDisk(ws, "board-2");
      seedBoard(ws, "board-2", { ...made, cards: [variable("x1", "energy", { size: "S" }), ...made.cards] });
      await page.waitForTimeout(800); // the page hears the file change and reads the Board again
      await added.getByRole("button", { name: "Undo" }).click();
      await onDisk(ws, "board-2", (b) => b.cards.length === 1, "Undo: c taken off");
      assert.deepEqual(names(ws, "board-2"), ["energy"], "only c came off; the card put on since stays");
      assert.ok(tomls(ws).includes("board-2.toml"), "the Board's file stays");

      // with nothing else on it, Undo of the drop that made it takes the Board away again
      await out(page, row(page, "θ"));
      await moveTo(page, await centre(tab(page, "New board")));
      await page.waitForTimeout(100);
      await moveTo(page, await centre(page.locator(".board-layer-board .board-empty")));
      await letGoAt(page, await cell(page, 0, 0));
      await onDisk(ws, "board-3", (b) => b.cards.length === 1, "Board 3 made with θ");
      await note(page, "θ added to Board 3").getByRole("button", { name: "Undo" }).click();
      await until(() => !tomls(ws).includes("board-3.toml"), "Board 3 gone with its only card");
      assert.deepEqual(tomls(ws), ["board-2.toml", "compare-damping.toml"]);
    }),
);

test("F2: a file in .julix/boards/ that isn't a Board is said on the Board, left as it is, and a new Board skips its name", {
  skip,
  timeout: 180_000,
}, () => {
  const BAD = 'name = "Board 1"\ncolumns = [6\n';
  return withApp(
    "bad",
    (ws) => {
      fs.mkdirSync(boards(ws), { recursive: true });
      fs.writeFileSync(path.join(boards(ws), "board-1.toml"), BAD);
    },
    async (app, ws) => {
      const page = await pageOn(app);
      await toBoard(page);
      const bad = page.locator(".board-layer-board .board-bad li");
      await bad.first().waitFor();
      assert.match(
        await bad.first().innerText(),
        /board-1\.toml isn't a Board file \(line \d+: .*\); Julix leaves it as it is/,
      );
      assert.equal(
        await page.locator(".board-layer-board .board-title b").innerText(),
        "Board 2",
        "the new Board takes the next name, not the bad file's",
      );
      assert.match(
        await page.locator(".board-layer-board .board-empty").innerText(),
        /\.julix\/boards\/board-2\.toml/,
        "it says the file it will be kept in",
      );
      await toBoard(page); // back

      // a drop on it is kept in its own file; the bad one is left exactly as it was
      await out(page, row(page, "θ"));
      await letGoAt(page, await cell(page, 0, 0));
      await onDisk(ws, "board-2", (b) => b.cards.length === 1 && b.name === "Board 2", "θ kept on Board 2");
      await note(page, "θ added to Board 2").waitFor();
      assert.equal(await page.locator(".toast.failed").count(), 0, "no error: the drop was kept");
      assert.equal(fs.readFileSync(path.join(boards(ws), "board-1.toml"), "utf8"), BAD);

      // with a good Board beside it, the bad one is still said (it isn't a tab)
      await toBoard(page);
      await bad.first().waitFor();
      assert.equal(await bad.count(), 1);
      // a new Board from the ⋯ skips it too
      await page.getByRole("button", { name: "More on this Board" }).click();
      await page.getByRole("menuitem", { name: "New board" }).click();
      await onDisk(ws, "board-3", (b) => b.name === "Board 3", "New board: Board 3");
      assert.equal(fs.readFileSync(path.join(boards(ws), "board-1.toml"), "utf8"), BAD);
    },
  );
});

test(
  "F3: a Board that can't be written is said in a note, kept on the page, written once it can be, and said again",
  { skip, timeout: 180_000 },
  () =>
    withApp("write", damping, async (app, ws) => {
      const page = await pageOn(app);
      await toBoard(page);
      await cardOn(page, "energy").waitFor();
      // the Board's file can't be written: where the server's temporary file goes is a folder
      const blocker = path.join(boards(ws), `compare-damping.toml.${process.pid}.tmp`);
      fs.mkdirSync(blocker);
      await cardOn(page, "energy").focus();
      await page.keyboard.press("Delete");
      const failed = page.locator(".toast", { hasText: "Compare damping isn't saved" });
      await failed.waitFor();
      assert.match(await failed.innerText(), /tries again/);
      // the note leaves after a while; the Board says it isn't saved for as long as that lasts
      const unsaved = page.locator(".board-layer-board .board-unsaved");
      assert.match(await unsaved.innerText(), /Compare damping isn't saved: .* tries again until it is written/);
      assert.equal(await cardOn(page, "energy").count(), 0, "the page keeps the change");
      assert.deepEqual(names(ws, "compare-damping"), ["ω", "θ", "energy"], "not written yet");
      // a change meanwhile is kept too
      await cardOn(page, "ω").focus();
      await page.keyboard.press("Delete");
      fs.rmSync(blocker, { recursive: true });
      await until(() => names(ws, "compare-damping").join() === "θ", "written once it can be, with every change");
      await page.locator(".toast", { hasText: "Compare damping is saved" }).waitFor();
      await unsaved.waitFor({ state: "detached" });
      assert.deepEqual(await page.locator(".board-layer-board .board-cell figcaption b").allInnerTexts(), ["θ"]);
    }),
);

test(
  "F4: two pages on one folder: a card removed on each, at the same moment, both stay removed",
  { skip, timeout: 180_000 },
  () =>
    withApp("two", damping, async (app, ws) => {
      const a = await pageOn(app);
      const b = await pageOn(app);
      for (const p of [a, b]) {
        await toBoard(p);
        await cardOn(p, "θ").waitFor();
      }
      await cardOn(a, "ω").focus();
      await cardOn(b, "θ").focus();
      await Promise.all([a.keyboard.press("Delete"), b.keyboard.press("Delete")]);
      await until(() => names(ws, "compare-damping").join() === "energy", "both removals kept in the file");
      // each page reads the other's change: both show the Board as the file has it
      for (const p of [a, b])
        await p.waitForFunction(
          () =>
            [...document.querySelectorAll(".board-layer-board .board-cell figcaption b")]
              .map((e) => e.textContent)
              .join() === "energy",
        );
      await new Promise((r) => setTimeout(r, 600));
      assert.deepEqual(names(ws, "compare-damping"), ["energy"], "and they stay removed");

      // a change each, one after the other, on Boards a page read before the other's change: both kept
      await toBoard(a);
      await toBoard(b);
      await out(a, row(a, "θ"));
      await letGoAt(a, await cell(a, 0, 2));
      await out(b, row(b, "c"));
      await letGoAt(b, await cell(b, 3, 2));
      await until(() => (names(ws, "compare-damping") as string[]).sort().join() === "c,energy,θ", "both drops kept");
    }),
);

test(
  "F5: a drop leaves one compact note, the next drop's replaces it, and it is never over the Workspace panel",
  { skip, timeout: 180_000 },
  () =>
    withApp(
      "note",
      (ws) =>
        seedBoard(ws, "compare-damping", {
          name: "Compare damping",
          columns: 6,
          cards: [variable("v3", "energy", { size: "S" })],
        }),
      async (app, ws) => {
        const page = await pageOn(app);
        await out(page, row(page, "c"));
        await letGoAt(page, await cell(page, 0, 3));
        const first = note(page, "c added to Compare damping");
        await first.waitFor();
        const box = await first.boundingBox();
        const panel = await workspace(page).boundingBox();
        assert.ok(box && panel);
        assert.ok(box.height <= 48, `one line (${box.height} px high)`);
        assert.ok(box.x + box.width <= panel.x, "beside the Workspace panel, never over it");
        assert.equal(await first.getByText("Learn more").count(), 0, "no Learn more in a drop's note");
        assert.deepEqual(await first.getByRole("button").allInnerTexts(), ["Show", "Undo", ""], "Show, Undo and its ×");
        assert.equal(await page.locator(".toast", { hasText: "added to" }).count(), 0, "not a stacked toast");

        // dragged at once from the panel's last row (ω): the note is never in the way
        await out(page, row(page, "ω"));
        await letGoAt(page, await cell(page, 3, 3));
        await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "the second drop kept");
        await note(page, "ω added to Compare damping").waitFor();
        assert.equal(await page.locator(".drop-note").count(), 1, "one note: the newest replaces the one before");
        // what is on the Board already isn't added again: the note says where it is
        await out(page, row(page, "energy"));
        await letGoAt(page, await cell(page, 4, 4));
        await note(page, "energy is on Compare damping already").waitFor();
        assert.equal(boardOnDisk(ws, "compare-damping").cards.length, 3, "no second energy card");
        assert.equal(await page.locator(".drop-note").count(), 1, "one note: the newest replaces the one before");
      },
    ),
);

/** The page stops hearing that Boards' files changed (as one whose event stream missed it): it shows the Boards as it
 *  read them last. */
const deafToBoards = (page: Page) =>
  page.evaluate(() => {
    for (const s of (window as unknown as { __streams: EventSource[] }).__streams) {
      const heard = s.onmessage;
      s.onmessage = function (this: EventSource, m: MessageEvent) {
        if (JSON.parse(m.data)?.type === "boards") return;
        heard?.call(this, m);
      };
    }
  });
/** A card's size key in Arrange: S, M, L or XL. */
const sizeKey = (page: Page, card: string, size: string) =>
  page
    .locator(".board-layer-board")
    .getByRole("radiogroup", { name: `Size of ${card}` })
    .getByRole("radio", { name: size, exact: true });
const sizes = (ws: string) => {
  try {
    return Object.fromEntries(boardOnDisk(ws, "compare-damping").cards.map((c) => [c.name, c.size]));
  } catch {
    return {}; // being written
  }
};

test(
  "F4 (QA N3): two pages sizing different cards keep both sizes, also when one hasn't heard of the other's",
  { skip, timeout: 180_000 },
  () =>
    withApp("sizes", damping, async (app, ws) => {
      const a = await pageOn(app);
      const b = await pageOn(app);
      for (const p of [a, b]) {
        await toBoard(p);
        await cardOn(p, "θ").waitFor();
        await p.locator(".board-layer-board .board-head").getByRole("button", { name: "Arrange" }).click();
      }
      await Promise.all([sizeKey(a, "ω", "L").click(), sizeKey(b, "θ", "XL").click()]);
      await until(() => sizes(ws).ω === "L" && sizes(ws).θ === "XL", "both sizes kept");
      // B misses A's next change, then sizes another card on the Board as it read it: A's change stays
      await deafToBoards(b);
      await sizeKey(a, "energy", "M").click();
      await until(() => sizes(ws).energy === "M", "A's size written");
      await sizeKey(b, "ω", "XL").click();
      await until(() => sizes(ws).ω === "XL", "B's size written");
      await new Promise((r) => setTimeout(r, 600));
      assert.deepEqual(sizes(ws), { ω: "XL", θ: "XL", energy: "M" }, "every size kept");
    }),
);

test(
  "F4 (QA N4): a page that missed a Board's removal says so and writes nothing; the removal's Undo brings it back",
  { skip, timeout: 180_000 },
  () =>
    withApp("stale", damping, async (app, ws) => {
      const a = await pageOn(app);
      const b = await pageOn(app);
      for (const p of [a, b]) {
        await toBoard(p);
        await cardOn(p, "θ").waitFor();
      }
      await deafToBoards(b);
      await a.getByRole("button", { name: "More on this Board" }).click();
      await a.getByRole("menuitem", { name: "Remove board" }).click();
      await until(() => !tomls(ws).includes("compare-damping.toml"), "the Board removed");
      // B still shows it, and removes a card from it
      await cardOn(b, "energy").focus();
      await b.keyboard.press("Delete");
      await b.locator(".toast", { hasText: "Compare damping was removed, so this change isn't kept" }).waitFor();
      await new Promise((r) => setTimeout(r, 800));
      assert.deepEqual(tomls(ws), [], "nothing written: the removal holds");
      assert.equal(await cardOn(b, "θ").count(), 0, "B takes the Board off too");
      // the removal's Undo, where it was made, brings the Board back whole
      await a.locator(".toast", { hasText: "Compare damping removed" }).getByRole("button", { name: "Undo" }).click();
      await onDisk(ws, "compare-damping", (x) => x.cards.length === 3, "brought back by Undo");
    }),
);

test(
  "F5 (QA N5): a drop's note leaves on its own after one before it was closed with the focus in it; Esc closes one",
  { skip, timeout: 180_000 },
  () =>
    withApp(
      "hold",
      (ws) =>
        seedBoard(ws, "compare-damping", {
          name: "Compare damping",
          columns: 6,
          cards: [variable("v3", "energy", { size: "S" })],
        }),
      async (app) => {
        const page = await pageOn(app);
        await out(page, row(page, "c"));
        await letGoAt(page, await cell(page, 0, 3));
        await note(page, "c added to Compare damping").getByRole("button", { name: "Close the note" }).click();
        await out(page, row(page, "ω"));
        await letGoAt(page, await cell(page, 3, 3));
        const next = note(page, "ω added to Compare damping");
        await next.waitFor();
        const from = Date.now();
        await next.waitFor({ state: "detached", timeout: 15_000 });
        assert.ok(Date.now() - from > 5000, "it stayed its while first");
        // Esc with the focus in a note closes it
        await out(page, row(page, "energy"));
        await letGoAt(page, await cell(page, 4, 4));
        const there = note(page, "energy is on Compare damping already");
        await there.getByRole("button", { name: "Show" }).focus();
        await page.keyboard.press("Escape");
        await there.waitFor({ state: "detached", timeout: 2000 });
      },
    ),
);

test("F1 (QA N1): Undo of a drop takes its card off after the Board was renamed", { skip, timeout: 180_000 }, () =>
  withApp("rename", damping, async (app, ws) => {
    const page = await pageOn(app);
    await out(page, row(page, "c"));
    await moveTo(page, await centre(tab(page, "New board")));
    await page.waitForTimeout(100);
    await moveTo(page, await centre(page.locator(".board-layer-board .board-empty")));
    await letGoAt(page, await cell(page, 1, 1));
    await onDisk(ws, "board-2", (b) => b.cards.length === 1, "Board 2 made with c");
    await out(page, row(page, "θ")); // the Board used last shows
    await letGoAt(page, await cell(page, 0, 2));
    await onDisk(ws, "board-2", (b) => b.cards.length === 2, "θ on Board 2 too");
    const added = note(page, "θ added to Board 2");
    await added.waitFor();
    await toBoard(page);
    await page.getByRole("button", { name: "More on this Board" }).click();
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    await page.getByRole("textbox", { name: "The Board's name" }).fill("Renamed one");
    await page.keyboard.press("Enter");
    await onDisk(ws, "renamed-one", (b) => b.name === "Renamed one", "renamed, in its new file");
    await toBoard(page);
    await added.getByRole("button", { name: "Undo" }).click();
    await onDisk(ws, "renamed-one", (b) => b.cards.length === 1, "Undo: θ taken off the renamed Board");
    assert.deepEqual(names(ws, "renamed-one"), ["c"]);
    assert.ok(!tomls(ws).includes("board-2.toml"), "nothing written under the old name");
  }),
);

test(
  "F6 (QA N6): a results file's tab this browser kept from before isn't brought back as text",
  { skip, timeout: 180_000 },
  () =>
    withApp("tabs", damping, async (app, ws) => {
      fs.writeFileSync(path.join(ws, "saved.pbr"), "PK\x03\x04 a zip, not text");
      const page = await pageOn(app);
      // as Julix 0.4 kept it, when a click on a .pbr opened it in a tab
      await page.evaluate(() => {
        localStorage.setItem("julix.tabs", JSON.stringify(["a.jl", "saved.pbr"]));
        localStorage.setItem("julix.current", JSON.stringify("saved.pbr"));
        localStorage.setItem("julix.pinned", JSON.stringify(["saved.pbr"]));
      });
      await page.reload();
      await page.locator(".cm-content").waitFor();
      const tabs = await page.locator('[role="tablist"][aria-label="Open scripts"] [role="tab"]').allInnerTexts();
      assert.ok(
        tabs.some((t) => t.includes("a.jl")),
        `a.jl kept: ${tabs}`,
      );
      assert.ok(!tabs.some((t) => t.includes("saved.pbr")), `no saved.pbr tab: ${tabs}`);
      assert.equal(await page.locator(".cm-content", { hasText: "PK" }).count(), 0, "never shown as text");
    }),
);
