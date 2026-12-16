// End to end in a browser: the Board view and the Board key (julix#224, the Figure board plan's stage 5). The key (and
// Alt B) shows the Board used last in place of the script, the Figure pane and the Console, Files and the Workspace
// slim bars at its sides; pressed again it goes back with every panel as it was. A folder's Boards are read from
// .julix/boards/ (two are tabs); Arrange, a size, a corner dragged, a card removed (its × or Delete) and its Undo, New
// board, Rename… and Remove board are each written to the Boards' files. The switch is a cross-fade with a slight scale
// on the kit's --glide (300 ms on its ease, opacity and transform only), 0 ms with reduced motion asked for, and a
// 30-card Board switches both ways with no long task (a frame over 50 ms). No Julia: the variables and figures are the
// news and files a session leaves (test/figurePage.ts, test/boardPage.ts). Needs the built page (npm run build) and a
// Chrome or Chromium: set CHROME, or have one where Linux or macOS keeps it. Skipped without either. PB_SHOTS=<dir> saves
// screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { ALT, skip, startApp } from "./browser.ts";
import {
  boardKey,
  boardLayer,
  boardOnDisk,
  cardOn,
  figure,
  onBoard,
  onDisk,
  seedBoard,
  variable,
  variablesSay,
  workLayer,
} from "./boardPage.ts";
import { hearServer, openFigurePane, seedFigures } from "./figurePage.ts";
import { calmRound, tempDir } from "./helpers.ts";

const GLIDE = 450; // the switch's --glide (300 ms), and a little more
const VARS = [
  { name: "c", type: "Float64", summary: "0.1" },
  { name: "energy", type: "Float64", summary: "0.6937" },
  { name: "θ", type: "Vector{Float64}", summary: "2000-element Vector{Float64}" },
];
const VALUES: Record<string, unknown> = {
  c: { kind: "scalar", value: 0.1 },
  energy: { kind: "scalar", value: 0.6937 },
  θ: { kind: "vector", values: [1, 0.8, 0.3, -0.2, -0.6, -0.7] },
};
const shot = async (page: Page, name: string) => {
  if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-board-${name}.png`) });
};
type Box = { name: string; cls: string; x: number; y: number; w: number; h: number };
/** Every panel of the work (script, Figure, Console, Files, Workspace) where it is. */
const work = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".board-layer-work .panel, .board-layer-work .bay")].map((e) => {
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
/** A folder with a script, two runs' figures (an SVG and a JulixPlot figure) and two Boards. */
function folder(tmp: string) {
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\ny = 2\n");
  seedFigures(ws, "r1", 2, "a.jl");
  seedBoard(ws, "compare-damping", {
    name: "Compare damping",
    columns: 6,
    cards: [figure("f1", "a.jl", 1), variable("v1", "c"), variable("v2", "energy"), variable("v3", "θ")],
  });
  seedBoard(ws, "energy-check", { name: "Energy check", columns: 6, cards: [variable("e1", "energy")] });
  return ws;
}
async function open(page: Page, url: string) {
  await hearServer(page);
  await page.route("**/api/values?*", (r) =>
    r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
  );
  await page.goto(url);
  await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
  await page.locator(".cm-content").waitFor();
  await variablesSay(page, VARS);
}

test("the Board key: the Board used last in place of the script, the Figure pane and the Console; again, back as it was", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-board-");
  const ws = folder(tmp);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await open(page, app.url);
    await openFigurePane(page);
    await page.locator(".cm-line").last().click();
    await page.waitForTimeout(900); // the pane's slide
    const before = await work(page);
    assert.equal(await onBoard(page), false, "the work shows first");
    assert.equal(await boardKey(page).getAttribute("aria-pressed"), "false");

    // the key: the Board, Files and the Workspace slim bars beside it; the work under it, inert
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    assert.equal(await onBoard(page), true, "the Board shows");
    assert.equal(await boardKey(page).getAttribute("aria-pressed"), "true", "the key is pressed");
    assert.equal(await workLayer(page).getAttribute("inert"), "", "the work under it takes no pointer or focus");
    const board = page.getByRole("region", { name: "Board" });
    await board.waitFor();
    assert.equal(await board.getAttribute("data-help"), "julix.panel.board", "its help id");
    const tabs = page.getByRole("tablist", { name: "Boards" });
    assert.deepEqual(
      (await tabs.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
      ["Compare damping 4", "Energy check 1"],
      "two Boards: two tabs, each with its count",
    );
    assert.equal(
      await tabs
        .getByRole("tab", { selected: true })
        .innerText()
        .then((t) => t.split("\n")[0].trim()),
      "Compare damping",
    );
    for (const name of ["Figure 1", "c", "energy", "θ"]) await cardOn(page, name).waitFor();
    await cardOn(page, "c").getByText("0.1", { exact: true }).waitFor();
    // a vector is a vector, not a graph: a table of its values by index, with its size and element type
    const theta = cardOn(page, "θ");
    await theta.locator("table.values-table").waitFor();
    assert.deepEqual(await theta.locator("table.values-table thead th").allInnerTexts(), ["index", "value"]);
    await theta
      .getByText(/^\d+-element Float64$/)
      .first()
      .waitFor();
    assert.equal(await theta.locator("svg polyline").count(), 0, "θ is no line plot");
    await cardOn(page, "Figure 1").locator("img").waitFor();
    for (const side of ["Files", "Workspace"]) {
      const slim = boardLayer(page).locator(`.panel[aria-label="${side}"]`);
      assert.ok((await slim.evaluate((e) => e.getBoundingClientRect().width)) <= 40, `${side} is a slim bar`);
    }
    assert.ok(
      await boardLayer(page)
        .locator(".board-view")
        .evaluate((e) => e.contains(document.activeElement)),
      "the focus moves to the Board",
    );
    await shot(page, "1400");

    // back with Alt B: the work as it was, every panel at its place and size, the focus in the script again
    await page.keyboard.press("Alt+KeyB");
    await page.waitForTimeout(GLIDE);
    assert.equal(await onBoard(page), false, "back to the work");
    assert.equal(await boardLayer(page).getAttribute("inert"), "", "the Board, under it, is inert");
    const after = await work(page);
    assert.deepEqual(
      after.map((b) => [b.name, b.cls]),
      before.map((b) => [b.name, b.cls]),
      "the same panels",
    );
    for (const [i, b] of before.entries())
      for (const k of ["x", "y", "w", "h"] as const)
        assert.ok(Math.abs(after[i][k] - b[k]) < 0.5, `${b.name} ${k}: ${b[k]} → ${after[i][k]}`);
    assert.ok(
      await page.locator(".cm-content").evaluate((e) => e.contains(document.activeElement)),
      "the focus is back in the script",
    );

    // another Board by its tab: the key shows it next time, and after a reload (kept per folder in the browser)
    await boardKey(page).click();
    await page.getByRole("tab", { name: /Energy check/ }).click();
    await cardOn(page, "energy").waitFor();
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    await page.keyboard.press("Alt+KeyB");
    await page.getByRole("tab", { name: /Energy check/, selected: true }).waitFor();
    await page.reload();
    await page.locator(".cm-content").waitFor();
    await boardKey(page).click();
    await page.getByRole("tab", { name: /Energy check/, selected: true }).waitFor();
    // a panel's key goes back to the work: the Board makes way for it
    await page.keyboard.press("Control+Alt+KeyB");
    await page.waitForTimeout(GLIDE);
    assert.equal(await onBoard(page), false, "a panel's key leaves the Board");

    // View › Board is checked while it shows, with its key
    await boardKey(page).click();
    await page.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: /^Board/ });
    assert.equal(await item.getAttribute("aria-checked"), "true");
    assert.match(await item.innerText(), new RegExp(`${ALT} B`));
    await page.keyboard.press("Escape");
  } finally {
    await app.close();
  }
});

test("Arrange, a size, a corner, a card removed and its Undo, New board, Rename… and Remove board: all in the files", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("julix-board-edit-");
  const ws = folder(tmp);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await open(page, app.url);
    await boardKey(page).click();
    await cardOn(page, "c").waitFor();
    const file = "compare-damping";

    // a card's ×, shown on hover: gone from the Board and its file; Undo puts it back as it was
    await cardOn(page, "c").hover();
    await page.getByRole("button", { name: "Remove c (Delete)" }).click();
    await onDisk(ws, file, (b) => !b.cards.some((c) => c.id === "v1"), "removed");
    assert.equal(await cardOn(page, "c").count(), 0, "the card is gone");
    await page.getByText("c removed from Compare damping").waitFor();
    await page.getByRole("button", { name: "Undo" }).click();
    const back = await onDisk(ws, file, (b) => b.cards.some((c) => c.id === "v1"), "Undo");
    assert.deepEqual(back.cards[1], variable("v1", "c"), "back in its place in the file, as it was");
    await cardOn(page, "c").waitFor();
    // Delete on a card does the same
    await cardOn(page, "energy").focus();
    await page.keyboard.press("Delete");
    await onDisk(ws, file, (b) => !b.cards.some((c) => c.id === "v2"), "Delete");
    await page.getByText("energy removed from Compare damping").waitFor();
    await page.getByRole("button", { name: "Undo" }).last().click();
    await onDisk(ws, file, (b) => b.cards.some((c) => c.id === "v2"), "Undo of Delete");

    // Arrange: a size, the arrow keys, the corner; each written to the file
    await page.getByRole("button", { name: "Arrange" }).click();
    await page.getByRole("radiogroup", { name: "Size of c" }).getByRole("radio", { name: "L", exact: true }).click();
    let b = await onDisk(ws, file, (x) => x.cards.find((c) => c.id === "v1")?.size === "L", "a size");
    assert.ok(
      b.cards.every((c) => c.at),
      "every card keeps its place once arranged",
    );
    const at = b.cards.find((c) => c.id === "v3")?.at;
    await cardOn(page, "θ").focus();
    await page.keyboard.press("ArrowDown");
    b = await onDisk(ws, file, (x) => x.cards.find((c) => c.id === "v3")?.at?.[1] === (at?.[1] ?? 0) + 1, "moved down");
    const others = b.cards.filter((c) => c.at);
    const cells = new Set<string>();
    for (const c of others) {
      const [w, h] = c.span ?? { S: [1, 1], M: [2, 1], L: [2, 2], XL: [3, 3] }[c.size];
      for (let i = 0; i < w; i++)
        for (let j = 0; j < h; j++) {
          const k = `${(c.at?.[0] ?? 0) + i},${(c.at?.[1] ?? 0) + j}`;
          assert.ok(!cells.has(k), `no two cards on one cell (${k})`);
          cells.add(k);
        }
    }
    // the corner of Figure 1 (L, 2 × 2) dragged one cell right and one down: 3 × 3 cells
    const grip = cardOn(page, "Figure 1").locator(".board-cell-grip");
    const g = await grip.boundingBox();
    assert.ok(g, "a corner to drag in Arrange");
    const cell = await page.locator(".board-layer-board .board-slot").first().boundingBox();
    assert.ok(cell);
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + cell.width + 12, g.y + cell.height + 12, { steps: 6 });
    await page.mouse.up();
    b = await onDisk(ws, file, (x) => !!x.cards.find((c) => c.id === "f1")?.span, "a span");
    assert.deepEqual(b.cards.find((c) => c.id === "f1")?.span, [3, 3], "the span the corner gave");
    assert.equal(b.cards.find((c) => c.id === "f1")?.size, "XL", "read as XL");
    await shot(page, "arrange");
    // Reset layout: the automatic order, the sizes kept
    await page.getByRole("button", { name: "Reset layout" }).click();
    b = await onDisk(ws, file, (x) => x.cards.every((c) => !c.at && !c.span), "reset");
    await page.getByRole("button", { name: "Done" }).click();

    // ⋯ › New board: a Board of its own file, shown, a third tab
    const more = () => page.getByRole("button", { name: "More on this Board" }).click();
    await more();
    await page.getByRole("menuitem", { name: "New board" }).click();
    await page.getByRole("tab", { name: /Board 3/, selected: true }).waitFor();
    await onDisk(ws, "board-3", (x) => x.name === "Board 3" && x.cards.length === 0, "a new Board");
    await page.getByText("Nothing on this Board yet.").waitFor();
    // ⋯ › Rename…: the name, and the file it is in
    await more();
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    await page.getByRole("textbox", { name: "The Board's name" }).fill("Pendulum runs");
    await page.keyboard.press("Enter");
    await page.getByRole("tab", { name: /Pendulum runs/, selected: true }).waitFor();
    await onDisk(ws, "pendulum-runs", (x) => x.name === "Pendulum runs", "renamed");
    await waitGone(path.join(ws, ".julix/boards/board-3.toml"));
    // ⋯ › Remove board: its file gone, another Board shows; Undo brings it back
    await more();
    await page.getByRole("menuitem", { name: "Remove board" }).click();
    await waitGone(path.join(ws, ".julix/boards/pendulum-runs.toml"));
    assert.equal(await page.getByRole("tab", { name: /Pendulum runs/ }).count(), 0, "its tab gone");
    await page.getByRole("button", { name: "Undo" }).last().click();
    await page.getByRole("tab", { name: /Pendulum runs/, selected: true }).waitFor();
    await onDisk(ws, "pendulum-runs", (x) => x.name === "Pendulum runs", "back");
    assert.equal(boardOnDisk(ws, "energy-check").cards.length, 1, "the other Board untouched");
  } finally {
    await app.close();
  }
});

test("the switch: a cross-fade with a slight scale on --glide, 300 ms on the kit's ease, 0 ms with reduced motion", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-board-motion-");
  const ws = folder(tmp);
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const motion = (page: Page) =>
      page.locator(".board-layer").evaluateAll((els) =>
        els.map((e) => {
          const s = getComputedStyle(e);
          return {
            property: s.transitionProperty,
            duration: s.transitionDuration,
            ease: s.transitionTimingFunction,
            opacity: s.opacity,
            transform: s.transform,
          };
        }),
      );
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await open(page, app.url);
    for (const m of await motion(page)) {
      assert.equal(m.property, "opacity, transform", "only opacity and transform move: nothing is laid out");
      assert.equal(m.duration, "0.3s, 0.3s", "300 ms (--glide)");
      assert.equal(m.ease, "cubic-bezier(0.65, 0, 0.25, 1), cubic-bezier(0.65, 0, 0.25, 1)", "the kit's --ease");
    }
    const [w0, b0] = await motion(page);
    assert.equal(w0.opacity, "1");
    assert.equal(b0.opacity, "0");
    assert.equal(b0.transform, "matrix(0.985, 0, 0, 0.985, 0, 0)", "the Board waits at 98.5%");
    await boardKey(page).click();
    await page.waitForTimeout(GLIDE);
    const [w1, b1] = await motion(page);
    assert.equal(w1.opacity, "0");
    assert.equal(w1.transform, "matrix(0.985, 0, 0, 0.985, 0, 0)", "the leaving view to 98.5%");
    assert.equal(b1.opacity, "1");
    assert.equal(b1.transform, "none");

    const still = await app.page({ viewport: { width: 1400, height: 860 }, go: false, reducedMotion: "reduce" });
    await open(still, app.url);
    for (const m of await motion(still)) assert.equal(m.duration, "0s, 0s", "no motion asked for: 0 ms");
    await boardKey(still).click();
    // at once: the very next frame has the Board
    const now = await still
      .locator(".board-layer-board")
      .evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => r(getComputedStyle(document.querySelector(".board-layer-board")!).opacity)),
          ),
      );
    assert.equal(now, "1", "the Board at once");
  } finally {
    await app.close();
  }
});

test("a 30-card Board switches both ways with no frame over 50 ms", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("julix-board-30-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  seedFigures(ws, "r1", 10, "a.jl");
  // a JulixPlot figure, drawn as the Figure pane draws it, on ten cards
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
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, go: false });
    await open(page, app.url);
    // the Board is laid out under the work as soon as the folder's Boards are read: its cards drawn before the key
    await boardLayer(page).locator(".board-cell").nth(29).waitFor({ state: "attached" });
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
      for (let i = 0; i < 3; i++) {
        await boardKey(page).click();
        await page.waitForTimeout(GLIDE);
        assert.equal(await onBoard(page), true);
        await page.keyboard.press("Alt+KeyB");
        await page.waitForTimeout(GLIDE);
        assert.equal(await onBoard(page), false);
      }
      const { long, gap } = await measured();
      // the plan's measure is the browser's long tasks; the frames' gaps are said for the record (a busy machine's
      // compositor may skip a frame with nothing on the page holding it)
      console.log(`30 cards, switched both ways 3 times: long tasks ${JSON.stringify(long)}, longest frame ${gap} ms`);
      return long;
    });
    // a busy runner holds one round; a slowdown in the code holds every round
    assert.ok(
      rounds.at(-1)?.length === 0,
      `no long task (no frame over 50 ms) while switching: ${JSON.stringify(rounds)}`,
    );
    assert.equal(await boardLayer(page).locator(".board-cell").count(), 30, "30 cards");
  } finally {
    await app.close();
  }
});

async function waitGone(file: string) {
  for (let i = 0; i < 100 && fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(file), false, `${file} is gone`);
}
