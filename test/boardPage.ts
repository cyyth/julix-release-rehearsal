// What the Board's browser tests share: Boards in a folder as Julix keeps them (.julix/boards/<file>.toml, in a hub
// .paperboat/julix/boards/<file>.toml), the
// variables the session would send, the page's own ways to the Board (its key) and back, and the Board's file read
// again once the server has written it. No Julia: the variables and runs are the news the server sends.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import { readBoard } from "../shared/boards.ts";
import type { Board, BoardCard } from "../shared/boards.ts";
import { parseToml, writeBoard } from "../server/boardToml.ts";
import { serverSays } from "./figurePage.ts";

/** Where a folder's Boards are: `.paperboat/julix/boards` in a hub (it has `.paperboat/hub.toml`), else `.julix/boards`. */
export const boardsIn = (ws: string) =>
  fs.existsSync(path.join(ws, ".paperboat", "hub.toml"))
    ? path.join(ws, ".paperboat", "julix", "boards")
    : path.join(ws, ".julix", "boards");

/** A Board kept in the folder, as Julix writes it. */
export function seedBoard(ws: string, file: string, board: Board) {
  const dir = boardsIn(ws);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${file}.toml`), writeBoard(board));
}

/** A Board's file as it is on disk now, read as a Board. */
export const boardOnDisk = (ws: string, file: string): Board =>
  readBoard(parseToml(fs.readFileSync(path.join(boardsIn(ws), `${file}.toml`), "utf8")));

/** Waits until the Board's file holds what `ok` looks for (the server gathers a burst of changes into one write). */
export async function onDisk(ws: string, file: string, ok: (b: Board) => boolean, why: string): Promise<Board> {
  let last: Board | undefined;
  for (let i = 0; i < 100; i++) {
    try {
      last = boardOnDisk(ws, file);
      if (ok(last)) return last;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${why}: the file never held it; last ${JSON.stringify(last)}`);
}

/** A variable card and a figure card, by their names. */
export const variable = (id: string, name: string, more: Partial<BoardCard> = {}): BoardCard => ({
  id,
  kind: "variable",
  name,
  size: "M",
  ...more,
});
export const figure = (id: string, script: string, n: number, more: Partial<BoardCard> = {}): BoardCard => ({
  id,
  kind: "figure",
  script,
  figure: n,
  size: "L",
  ...more,
});

/** The session's variables, as the server sends them after a run. */
export const variablesSay = (page: Page, vars: { name: string; type: string; summary: string; size?: number }[]) =>
  serverSays(page, { type: "variables", variables: vars });

/** The Board key in the bar, and the layers of the switch. */
export const boardKey = (page: Page) => page.locator(".bar .board-key");
export const boardLayer = (page: Page) => page.locator(".board-layer-board");
export const workLayer = (page: Page) => page.locator(".board-layer-work");
export const onBoard = (page: Page) =>
  page.locator(".board-switch").evaluate((e) => (e as HTMLElement).dataset.board === "true");
/** A card on the Board shown, by its name. */
export const cardOn = (page: Page, name: string) =>
  page.locator(".board-layer-board .board-cell", { has: page.locator("figcaption b", { hasText: name }) });

// ---- dragging out of the Workspace panel to a Board (as a person does, with the mouse) ----

/** The switch's --glide (300 ms), and a little more. */
export const GLIDE = 450;
export const workspace = (page: Page) => page.locator('.board-layer-work .panel[aria-label="Workspace"]');
export const row = (page: Page, name: string) =>
  workspace(page).locator(".var-row-head", { has: page.locator(".var-row-name b", { hasText: name }) });
export const figureCard = (page: Page, n: number) =>
  workspace(page)
    .locator(".frow", { hasText: `Figure ${n}` })
    .first();
export const tabs = (page: Page) => page.locator(".board-layer-board").getByRole("tablist", { name: "Boards" });
export const tab = (page: Page, name: string) => tabs(page).getByRole("tab", { name: new RegExp(name) });
export const selectedTab = (page: Page) =>
  tabs(page)
    .getByRole("tab", { selected: true })
    .innerText()
    .then((t) => t.split("\n")[0].trim());
/** The note a drop leaves: the kit's toast, one at a time (shown by a fixed id). */
export const note = (page: Page, text: string) => page.locator(".toast", { hasText: text });
export const files = (ws: string) =>
  fs
    .readdirSync(boardsIn(ws))
    .filter((f) => f.endsWith(".toml"))
    .sort();
export const onFile = (ws: string, file: string) => fs.readFileSync(path.join(boardsIn(ws), `${file}.toml`), "utf8");

export type Point = { x: number; y: number };
export const centre = async (l: Locator): Promise<Point> => {
  const b = await l.boundingBox();
  assert.ok(b, "on the page");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
export const moveTo = (page: Page, p: Point, steps = 8) => page.mouse.move(p.x, p.y, { steps });
/** Picks `from` up and moves the pointer, in small steps, to each point in turn. */
export async function drag(page: Page, from: Locator, ...to: Point[]) {
  const a = await centre(from);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x - 8, a.y, { steps: 4 });
  for (const p of to) await moveTo(page, p);
}
/** A point past the Workspace panel's left edge, over the work. */
export async function pastTheEdge(page: Page): Promise<Point> {
  const p = await workspace(page).boundingBox();
  assert.ok(p);
  return { x: p.x - 200, y: p.y + 200 };
}
/** Picks `from` up and carries it out of the Workspace panel: the Board shows. */
export async function out(page: Page, from: Locator) {
  await drag(page, from, await pastTheEdge(page));
  await page.waitForTimeout(GLIDE);
  assert.equal(await onBoard(page), true, "past the panel's edge, the Board shows");
}
/** The middle of cell (col, row) of the Board shown. */
export const cell = (page: Page, col: number, r: number): Promise<Point> =>
  page.locator(".board-layer-board .board-grid").evaluate(
    (e, [c, r]) => {
      const s = getComputedStyle(e);
      const b = e.getBoundingClientRect();
      const cols = s.gridTemplateColumns.split(" ").map(parseFloat);
      const gap = parseFloat(s.columnGap) || 0;
      const rowH = parseFloat(s.gridAutoRows) || cols[0];
      return {
        x: b.x + parseFloat(s.paddingLeft) + c * (cols[0] + gap) + cols[0] / 2,
        y: b.y + parseFloat(s.paddingTop) + r * (rowH + gap) + rowH / 2,
      };
    },
    [col, r],
  );
export async function letGoAt(page: Page, p: Point) {
  await moveTo(page, p, 6);
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(GLIDE);
}

export async function drop(p: Page, from: Locator, col = 0, r = 0) {
  await from.waitFor();
  await out(p, from);
  const empty = p.locator(".board-layer-board .board-empty");
  if (await empty.isVisible()) await moveTo(p, await centre(empty));
  await letGoAt(p, await cell(p, col, r));
  await p.locator(".ed .cm-content").waitFor();
}
