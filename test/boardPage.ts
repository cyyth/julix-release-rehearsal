// What the Board's browser tests share: Boards in a folder as Julix keeps them (.julix/boards/<file>.toml), the
// variables the session would send, the page's own ways to the Board (its key) and back, and the Board's file read
// again once the server has written it. No Julia: the variables and runs are the news the server sends.
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";
import { readBoard } from "../shared/boards.ts";
import type { Board, BoardCard } from "../shared/boards.ts";
import { parseToml, writeBoard } from "../server/boardToml.ts";
import { serverSays } from "./figurePage.ts";

/** A Board kept in the folder, as Julix writes it. */
export function seedBoard(ws: string, file: string, board: Board) {
  const dir = path.join(ws, ".julix", "boards");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${file}.toml`), writeBoard(board));
}

/** A Board's file as it is on disk now, read as a Board. */
export const boardOnDisk = (ws: string, file: string): Board =>
  readBoard(parseToml(fs.readFileSync(path.join(ws, ".julix", "boards", `${file}.toml`), "utf8")));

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
export const variablesSay = (page: Page, vars: { name: string; type: string; summary: string }[]) =>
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
