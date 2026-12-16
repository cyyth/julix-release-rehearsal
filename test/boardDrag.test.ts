// End to end in a browser: dragging to a Board (julix#224, the Figure board plan's stage 6), as the round 5 mockup
// shows it. A variable's row (Variables tab) or a figure's card (Figures tab) dragged out of the Workspace panel: nothing
// happens while the pointer is in the panel; once it leaves, the Board shows on the kit's --glide cross-fade, the cells
// the card will take lit under the pointer. Passing over a Board's tab shows that Board; "New board" an empty one, kept
// only on a drop. Letting go adds the card to the Board's file and goes back to the script, with a note to Show it (it
// lands in its place, its outline fading) or Undo. Esc, or letting go over the strip, adds nothing and goes back. A
// drag over a 30-card Board keeps every frame under 50 ms. No Julia: the variables and figures are the news and files a
// session leaves. Needs the built page (npm run build) and a Chrome or Chromium: set CHROME, or have one where Linux or macOS
// keeps it. Skipped without either. PB_SHOTS=<dir> saves screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import {
  boardOnDisk,
  cell,
  GLIDE,
  centre,
  figure,
  figureCard,
  files,
  letGoAt,
  moveTo,
  note,
  onBoard,
  onDisk,
  onFile,
  out,
  pastTheEdge,
  row,
  drag,
  seedBoard,
  selectedTab,
  tab,
  tabs,
  variable,
  variablesSay,
  workspace,
} from "./boardPage.ts";
import { figuresTab, hearServer, seedFigures } from "./figurePage.ts";
import { calmRound, tempDir } from "./helpers.ts";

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
const shot = async (page: Page, name: string) => {
  if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-drag-${name}.png`) });
};

/** A folder with a script, a run's two figures and two Boards. */
function folder(tmp: string) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  seedFigures(ws, "r1", 2, "a.jl");
  seedBoard(ws, "compare-damping", {
    name: "Compare damping",
    columns: 6,
    cards: [variable("v1", "c", { size: "S" }), variable("v2", "energy", { size: "S" })],
  });
  seedBoard(ws, "energy-check", { name: "Energy check", columns: 6, cards: [variable("e1", "energy")] });
  return ws;
}
/** A folder with a 30-card Board: 10 SVG figures, 10 JulixPlot figures and 10 variables. */
function thirty(tmp: string) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 10, "a.jl");
  fs.mkdirSync(path.join(ws, ".julix/figures/r2"), { recursive: true });
  fs.copyFileSync(new URL("./fixtures/scenes/lines.json", import.meta.url), path.join(ws, ".julix/figures/r2/1.json"));
  fs.writeFileSync(
    path.join(ws, ".julix/figures/r2/run.json"),
    JSON.stringify({ id: "r2", kind: "file", source: "b.jl", started: new Date().toISOString() }),
  );
  seedBoard(ws, "thirty", {
    name: "Thirty",
    columns: 6,
    cards: [
      ...Array.from({ length: 10 }, (_, i) => figure(`a${i}`, "a.jl", i + 1, { size: "M" })),
      ...Array.from({ length: 10 }, (_, i) => figure(`b${i}`, "b.jl", 1, { size: "M" })),
      ...Array.from({ length: 10 }, (_, i) => variable(`v${i}`, ["c", "energy", "θ"][i % 3])),
    ],
  });
  return ws;
}
async function withApp(name: string, run: (page: Page, ws: string) => Promise<void>, make = folder) {
  const tmp = tempDir(`julix-drag-${name}-`);
  const ws = make(tmp);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, VARS);
    await run(page, ws);
  } finally {
    await app.close();
  }
}

type Landing = { name: string; duration: string; ring: string };
/** Records the landing card's animation as it starts (its class comes and goes within --glide). */
const hearLanding = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __landing: Landing[] };
    w.__landing = [];
    new MutationObserver(() => {
      const c = document.querySelector<HTMLElement>(".board-layer-board .board-cell.landing");
      if (!c || w.__landing.length) return;
      const s = getComputedStyle(c);
      w.__landing.push({
        name: s.animationName,
        duration: s.animationDuration,
        ring: getComputedStyle(c, "::after").animationName,
      });
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
const landing = (page: Page) => page.evaluate(() => (window as unknown as { __landing: Landing[] }).__landing);

test(
  "a variable dragged out of the Workspace panel: never inside it; past its edge the Board, the cells lit; let go, back with the note; Show lands it, Undo takes it off",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("var", async (page, ws) => {
      const before = onFile(ws, "compare-damping");
      // a drag inside the panel never switches, and its drop there adds nothing
      const p = await workspace(page).boundingBox();
      assert.ok(p);
      await drag(page, row(page, "θ"), { x: p.x + p.width / 2, y: p.y + p.height - 60 }, { x: p.x + 20, y: p.y + 300 });
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false, "inside the panel, nothing changes");
      await page.mouse.up();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false);
      assert.equal(onFile(ws, "compare-damping"), before, "nothing added");

      // out of the panel: the Board used last (the first here), on the switch's --glide
      await drag(page, row(page, "θ"), await pastTheEdge(page));
      const [property, duration] = await page
        .locator(".board-layer-board")
        .evaluate((e) => [getComputedStyle(e).transitionProperty, getComputedStyle(e).transitionDuration]);
      assert.match(property, /opacity/, "a cross-fade");
      assert.match(duration, /0\.3s/, "on --glide");
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), true, "past its edge, the Board shows");
      assert.equal(await selectedTab(page), "Compare damping", "the Board used last shows first");
      assert.deepEqual(
        (await tabs(page).getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
        ["Compare damping 2", "Energy check 1", "New board"],
        "every Board a tab while dragging, New board last",
      );
      await page.locator(".board-layer-board .board-cancel").waitFor();
      await moveTo(page, await cell(page, 3, 1), 6);
      const lit = page.locator(".board-layer-board .board-drop.lit");
      await lit.waitFor();
      const litBox = await lit.boundingBox();
      const one = await page.locator(".board-layer-board .board-cell").first().boundingBox();
      assert.ok(litBox && one && litBox.width > one.width * 1.5, "a vector takes two cells (M)");
      await shot(page, "lit");
      await page.mouse.up();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false, "back to the script");
      assert.equal(await page.locator(".board-layer-board .board-cancel").count(), 0, "the strip gone with the drag");
      const b = await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "θ added");
      const card = b.cards.find((c) => c.name === "θ");
      assert.ok(card, "θ's card in the file");
      assert.equal(card.kind, "variable");
      assert.equal(card.size, "M", "a vector: M");
      assert.deepEqual(card.at, [3, 1], "where it was let go");
      assert.equal(card.pinned, undefined, "live");
      const cells = b.cards.map((c) => c.at?.join(","));
      assert.equal(new Set(cells).size, cells.length, "no two cards on one cell");
      await note(page, "θ added to Compare damping").waitFor();
      await shot(page, "note");

      // Show: the Board, the card landing (settling on --glide, its outline fading)
      await hearLanding(page);
      await note(page, "θ added to Compare damping").getByRole("button", { name: "Show" }).click();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), true, "Show goes to the Board");
      assert.deepEqual(await landing(page), [{ name: "board-land", duration: "0.3s", ring: "board-land-ring" }]);
      await page.keyboard.press("Alt+KeyB");
      await page.waitForTimeout(GLIDE);

      // Undo: off the Board again, nothing else changed
      await out(page, row(page, "ω"));
      await letGoAt(page, await cell(page, 0, 2));
      await onDisk(ws, "compare-damping", (b) => b.cards.length === 4, "ω added");
      await note(page, "ω added to Compare damping").getByRole("button", { name: "Undo" }).click();
      const undone = await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "Undo");
      assert.deepEqual(
        undone.cards.map((c) => c.name),
        ["θ", "c", "energy"],
        "the card dropped last taken off, the rest kept",
      );
    }),
);

test(
  "a whole figure dragged by its card in the Figures tab: an L card following figure n of its script",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("figure", async (page, ws) => {
      await figuresTab(page).click();
      await figureCard(page, 2).waitFor();
      await out(page, figureCard(page, 2));
      await letGoAt(page, await cell(page, 2, 0));
      assert.equal(await onBoard(page), false, "back to the script");
      const b = await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "the figure added");
      const card = b.cards.find((c) => c.kind === "figure");
      assert.ok(card);
      assert.deepEqual(
        { script: card.script, figure: card.figure, size: card.size, at: card.at },
        { script: "a.jl", figure: 2, size: "L", at: [2, 0] },
      );
      await note(page, "Figure 2 added to Compare damping").waitFor();
    }),
);

/** A folder whose Figures tab has six cards, newest run first: b.jl's Figure 1, two Console runs' Figure 1, a.jl's
 *  latest Figure 1, then a.jl's older run's Figure 1 and Figure 2; and a Board with a.jl's Figure 1 on it already. */
function same(tmp: string) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  fs.writeFileSync(path.join(ws, "b.jl"), "x = 1\n");
  seedFigures(ws, "r1", 2, "a.jl");
  seedFigures(ws, "r2", 1, "a.jl");
  seedFigures(ws, "r3", 1, "console");
  seedFigures(ws, "r4", 1, "console");
  seedFigures(ws, "r5", 1, "b.jl");
  seedBoard(ws, "compare-damping", {
    name: "Compare damping",
    columns: 6,
    cards: [figure("f1", "a.jl", 1, { size: "M" })],
  });
  return ws;
}

test(
  "julix#271: a figure dropped always lands, whatever the Board holds: the same name, the same figure again, another script, another run; each told apart, each undone alone",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp(
      "same",
      async (page, ws) => {
        await figuresTab(page).click();
        const cards = workspace(page).locator(".frow");
        await cards.nth(5).waitFor();
        const dropped = async (i: number, count: number) => {
          await out(page, cards.nth(i));
          await letGoAt(page, await cell(page, 0, 0));
          assert.equal(await onBoard(page), false, "back to the script");
          return onDisk(ws, "compare-damping", (b) => b.cards.length === count, `${count} cards`);
        };
        // the same name as the card there: a.jl's Figure 1 of its latest run, again
        let b = await dropped(3, 2);
        await note(page, "Figure 1 added to Compare damping").waitFor();
        // the same figure once more, and an older run's Figure 1 of the script
        b = await dropped(3, 3);
        b = await dropped(4, 4);
        // another script's Figure 1, and two Console runs' Figure 1, one after another
        b = await dropped(0, 5);
        b = await dropped(1, 6);
        b = await dropped(2, 7);
        assert.equal(new Set(b.cards.map((c) => c.id)).size, 7, "every card has an id of its own");
        const consoles = b.cards.filter((c) => c.script === "console");
        assert.deepEqual(consoles.map((c) => c.run).sort(), ["r3", "r4"], "a Console figure keeps its run");
        // the cards show apart on the Board
        await page.keyboard.press("Alt+KeyB");
        await page.waitForTimeout(GLIDE);
        const names = await page.locator(".board-layer-board .board-cell figcaption b").allInnerTexts();
        assert.equal(names.length, 7);
        assert.equal(new Set(names).size, 7, `seven names, told apart: ${names.join(" | ")}`);
        await page.keyboard.press("Alt+KeyB");
        await page.waitForTimeout(GLIDE);
        // Undo takes off the card just dropped, nothing else
        await note(page, "Figure 1 added to Compare damping").getByRole("button", { name: "Undo" }).click();
        const undone = await onDisk(ws, "compare-damping", (x) => x.cards.length === 6, "Undo");
        assert.deepEqual(
          undone.cards.map((c) => c.id).sort(),
          b.cards
            .map((c) => c.id)
            .filter((id) => id !== b.cards.find((c) => c.run === "r3")?.id)
            .sort(),
          "only the last card came off",
        );
      },
      same,
    ),
);

test(
  "Boards by their tabs: passing over one shows it, a drop on it or its tab adds there; New board kept only on a drop",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("tabs", async (page, ws) => {
      // over another Board's tab: it shows at once; let go on its grid
      await out(page, row(page, "θ"));
      await moveTo(page, await centre(tab(page, "Energy check")));
      await page.waitForTimeout(100);
      assert.equal(await selectedTab(page), "Energy check", "passing over its tab shows that Board");
      await shot(page, "tab");
      await letGoAt(page, await cell(page, 0, 1));
      const e = await onDisk(ws, "energy-check", (b) => b.cards.length === 2, "θ on Energy check");
      assert.deepEqual(e.cards.find((c) => c.name === "θ")?.at, [0, 1]);
      assert.equal(boardOnDisk(ws, "compare-damping").cards.length, 2, "Compare damping as it was");
      await note(page, "θ added to Energy check").waitFor();

      // let go on a tab: that Board, in the automatic order
      await out(page, row(page, "c"));
      assert.equal(await selectedTab(page), "Energy check", "the Board used last shows first");
      await letGoAt(page, await centre(tab(page, "Energy check")));
      const e2 = await onDisk(ws, "energy-check", (b) => b.cards.length === 3, "c on Energy check, by its tab");
      assert.equal(e2.cards.find((c) => c.name === "c")?.at, undefined, "no cell: the automatic order");

      // New board, not kept: an empty Board shows, gone when the drag is cancelled
      await out(page, row(page, "θ"));
      await moveTo(page, await centre(tab(page, "New board")));
      await page.waitForTimeout(100);
      await page.locator(".board-layer-board").getByText("Nothing on this Board yet.").waitFor();
      assert.equal(await selectedTab(page), "Board 3", "an empty Board 3");
      await shot(page, "new-board");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false);
      assert.deepEqual(files(ws), ["compare-damping.toml", "energy-check.toml"], "not kept");

      // New board, kept: dropped on
      await out(page, row(page, "θ"));
      assert.equal(await tab(page, "Board 3").count(), 0, "the one not kept is gone");
      await moveTo(page, await centre(tab(page, "New board")));
      await page.waitForTimeout(100);
      // over the empty Board: its grid shows, the cells lit
      await moveTo(page, await centre(page.locator(".board-layer-board .board-empty")));
      await page.locator(".board-layer-board .board-drop.lit").waitFor();
      await letGoAt(page, await cell(page, 1, 1));
      const made = await onDisk(ws, "board-3", (b) => b.cards.length === 1, "Board 3 kept with θ");
      assert.equal(made.name, "Board 3");
      assert.equal(made.cards[0].name, "θ");
      // Undo of the drop that made it takes the Board away again
      await note(page, "θ added to Board 3").getByRole("button", { name: "Undo" }).click();
      for (let i = 0; i < 100 && files(ws).includes("board-3.toml"); i++) await page.waitForTimeout(50);
      assert.deepEqual(files(ws), ["compare-damping.toml", "energy-check.toml"], "Undo: Board 3 gone");
    }),
);

test(
  "cancelling: Esc during the drag, or letting go over the strip, adds nothing and goes back",
  {
    skip,
    timeout: 180_000,
  },
  () =>
    withApp("cancel", async (page, ws) => {
      const before = onFile(ws, "compare-damping");
      await out(page, row(page, "θ"));
      await moveTo(page, await cell(page, 2, 1), 6);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false, "Esc: back at once");
      await page.mouse.up();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false);

      await out(page, row(page, "θ"));
      const strip = page.locator(".board-layer-board .board-cancel");
      assert.match(await strip.innerText(), /Release here, or press Esc, to cancel and go back to a\.jl/);
      await moveTo(page, await centre(strip), 6);
      await page.waitForTimeout(80);
      assert.match((await strip.getAttribute("class")) ?? "", /\bover\b/, "the strip lit under the pointer");
      await shot(page, "strip");
      await page.mouse.up();
      await page.waitForTimeout(GLIDE);
      assert.equal(await onBoard(page), false, "the strip: back");
      await page.waitForTimeout(400); // the server's gathered write, had there been one
      assert.equal(onFile(ws, "compare-damping"), before, "nothing added");
      assert.equal(await page.locator(".drop-note, .toast", { hasText: "added to" }).count(), 0, "no note");
    }),
);

test("with reduced motion: the switch during a drag and the landing at once (0 ms)", { skip, timeout: 180_000 }, () =>
  withApp("reduced", async (page, ws) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await out(page, row(page, "θ"));
    assert.match(
      await page.locator(".board-layer-board").evaluate((e) => getComputedStyle(e).transitionDuration),
      /^0s/,
      "the switch at once",
    );
    await letGoAt(page, await cell(page, 3, 0));
    await onDisk(ws, "compare-damping", (b) => b.cards.length === 3, "θ added");
    await hearLanding(page);
    await note(page, "θ added to Compare damping").getByRole("button", { name: "Show" }).click();
    await page.waitForTimeout(GLIDE);
    assert.deepEqual(await landing(page), [{ name: "board-land", duration: "0s", ring: "board-land-ring" }]);
  }),
);

test("a drag over a 30-card Board: no frame over 50 ms", { skip, timeout: 180_000 }, () =>
  withApp(
    "30",
    async (page) => {
      await page.locator(".board-layer-board .board-cell").nth(29).waitFor({ state: "attached" });
      await page.waitForFunction(
        () => document.querySelectorAll(".board-layer-board .figure-interactive-stage").length === 10,
      );
      await page.waitForTimeout(1500);
      // the browser's long tasks (a frame held over 50 ms), and the gaps between frames, from here on
      await page.evaluate(() => {
        const w = window as unknown as { __long: number[]; __gaps: number[] };
        w.__long = [];
        w.__gaps = [];
        new PerformanceObserver((l) => {
          for (const e of l.getEntries()) w.__long.push(Math.round(e.duration));
        }).observe({ type: "longtask" });
        let last = performance.now();
        const frame = (t: number) => {
          w.__gaps.push(t - last);
          last = t;
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      const measured = () =>
        page.evaluate(() => {
          const w = window as unknown as { __long: number[]; __gaps: number[] };
          const out = { long: [...w.__long], gap: Math.round(Math.max(0, ...w.__gaps)) };
          w.__long = [];
          w.__gaps = [];
          return out;
        });
      // the observer hears a task that holds the page 80 ms: an empty list below means none happened
      await page.evaluate(() =>
        setTimeout(() => {
          const t = performance.now();
          while (performance.now() - t < 80);
        }, 0),
      );
      await page.waitForTimeout(300);
      assert.ok((await measured()).long.length > 0, "a long task is heard");
      const rounds = await calmRound(3, async () => {
        for (let i = 0; i < 2; i++) {
          await out(page, row(page, "θ"));
          // across the Board, cell by cell, and back
          for (const [c, r] of [
            [0, 0],
            [4, 0],
            [4, 3],
            [0, 3],
            [2, 1],
            [5, 5],
          ] as const)
            await moveTo(page, await cell(page, c, r), 12);
          await page.keyboard.press("Escape");
          await page.mouse.up();
          await page.waitForTimeout(GLIDE);
        }
        const { long, gap } = await measured();
        // the plan's measure is the browser's long tasks; the frames' gaps are said for the record
        console.log(`30 cards, dragged over twice: long tasks ${JSON.stringify(long)}, longest frame ${gap} ms`);
        return long;
      });
      // a busy runner holds one round; a slowdown in the code holds every round
      assert.ok(
        rounds.at(-1)?.length === 0,
        `no long task (no frame over 50 ms) while dragging: ${JSON.stringify(rounds)}`,
      );
    },
    thirty,
  ),
);
