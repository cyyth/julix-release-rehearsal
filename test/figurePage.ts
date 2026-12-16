// What the browser tests that look at the Figure pane share: figures on disk as a session leaves them, the server's
// news (a run that plotted) sent to the page as the session would, and the page's own way to open the pane (a figure's
// card). No Julia: the run is the event the server sends when one ends.
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright-core";

const SVG = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ccc"/><text x="2" y="7">${n}</text></svg>`;

/** A run's figures in the folder, as the session writes them (`.julix/figures/<run>/`): `count` SVGs from `source`. */
export function seedFigures(ws: string, run = "r1", count = 2, source = "a.jl") {
  const dir = path.join(ws, ".julix", "figures", run);
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; n <= count; n++) fs.writeFileSync(path.join(dir, `${n}.svg`), SVG(n));
  fs.writeFileSync(
    path.join(dir, "run.json"),
    JSON.stringify({ id: run, kind: "file", source, started: new Date().toISOString() }),
  );
}

/** Before the page loads: keeps the server's event streams, so `serverSays` can send what the server would. */
export const hearServer = (page: Page) =>
  page.addInitScript(() => {
    const W = window as unknown as { __streams: EventSource[]; EventSource: typeof EventSource };
    W.__streams = [];
    const Real = W.EventSource;
    W.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        W.__streams.push(this);
      }
    };
  });

/** An event the server sends, delivered to the page's stream as it would be. */
export const serverSays = (page: Page, event: unknown) =>
  page.evaluate((e) => {
    for (const s of (window as unknown as { __streams: EventSource[] }).__streams)
      s.onmessage?.(new MessageEvent("message", { data: JSON.stringify(e) }));
  }, event);

/** A run that ends having plotted `count` figures (seeded on disk first): the news the server sends. */
export async function plotted(page: Page, ws: string, run: string, count = 1, source = "a.jl") {
  seedFigures(ws, run, count, source);
  const outputs = Array.from({ length: count }, (_, i) => ({ type: "figure", n: i + 1, mime: "image/svg+xml" }));
  await serverSays(page, {
    type: "run",
    run: { id: run, kind: "file", source, line: 1, code: "plot()", state: "done", outputs },
  });
}

/** The Workspace panel's Figures tab, and the card of figure `n` in it (the nth, newest run first). */
export const figuresTab = (page: Page) => page.getByRole("tab", { name: /Figures/ });
export const card = (page: Page, n: number) => page.locator(".frow", { hasText: `Figure ${n}` }).first();

/** Opens the Figure pane as a person does: the Figures tab, a figure's card. */
export async function openFigurePane(page: Page, n = 1) {
  await figuresTab(page).click();
  await card(page, n).click();
  await page.locator(".panel.figp:not(.away)").waitFor();
}

/** Waits until `selector`'s box has stopped moving (a panel's slide, a layout settling): the same for 6 frames in a row. A
 *  test that moves focus or presses Tab while a panel still slides fails at random on a busy runner (julix#113). */
export const layoutStill = (page: Page, selector: string) =>
  page.waitForFunction(
    (sel) => {
      const w = window as unknown as { __still?: { box: string; n: number } };
      const r = document.querySelector(sel)?.getBoundingClientRect();
      const box = r ? [r.x, r.y, r.width, r.height].map(Math.round).join() : "none";
      w.__still = w.__still?.box === box ? { box, n: w.__still.n + 1 } : { box, n: 0 };
      return box !== "none" && w.__still.n >= 6;
    },
    selector,
    { polling: "raf", timeout: 10_000 },
  );
