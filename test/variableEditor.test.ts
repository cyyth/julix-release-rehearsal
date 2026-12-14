// The variable editor (Workspace › Open…) in a page (julix QA E1): editing one cell of a vector with NaN, Inf and -Inf, or
// of integers past 2^53, sends the others as they were (NaN, Inf, -Inf as text; the integers' digits), where the page sent
// null (which became NaN) and rounded integers (which Julia refused: HTTP 500). The server accepts them, and refuses what
// is no number. Needs the built page (npm run build) and a Chrome or Chromium (CHROME); skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { startServer } from "./server.ts";
import { row, variablesSay, workspace } from "./boardPage.ts";
import { hearServer } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

const VALUES: Record<string, unknown> = {
  vnan2: { kind: "vector", values: [1, "NaN", "Inf", "-Inf", 0.1234567891] },
  vext: {
    kind: "vector",
    values: ["9223372036854775807", "-9223372036854775808", "9007199254740993", 5],
  },
  mnan: {
    kind: "matrix",
    rows: [
      [1, "NaN"],
      ["Inf", 2],
    ],
  },
};
const VARS = [
  { name: "vnan2", type: "Vector{Float64}", summary: "5-element Vector{Float64}", size: 5 },
  { name: "vext", type: "Vector{Int64}", summary: "4-element Vector{Int64}", size: 4 },
  { name: "mnan", type: "Matrix{Float64}", summary: "2×2 Matrix{Float64}", size: 4 },
];

/** Opens `name` in the editor and sets the cell (r, c) to `text`; the body the page sent to the server. */
async function edit(page: Page, name: string, cell: [number, number], text: string): Promise<unknown> {
  await row(page, name).click();
  await workspace(page).getByRole("button", { name: "Open…" }).click();
  const grid = page.locator(".ve-grid");
  await grid.waitFor();
  const sent = page.waitForRequest((r) => r.method() === "PUT" && r.url().includes("/api/values"));
  await grid.locator("tbody tr").nth(cell[0]).locator("td").nth(cell[1]).dblclick();
  await page.locator(".ve-grid td input").fill(text);
  await page.keyboard.press("Enter");
  const body = (await sent).postDataJSON();
  await page.keyboard.press("Escape");
  await page.locator(".ve-grid").waitFor({ state: "detached" });
  return body;
}

test("editing one cell leaves the others as they were: Inf and -Inf are not NaN, a big integer is its digits (E1)", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-editor-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 900 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: VALUES[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.route("**/api/values", (r) => (r.request().method() === "PUT" ? r.fulfill({ json: {} }) : r.fallback()));
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, VARS);

    // only the last cell of vnan2 is set (0.1234567891 to 0.5)
    assert.deepEqual(await edit(page, "vnan2", [4, 0], "0.5"), {
      name: "vnan2",
      value: [1, "NaN", "Inf", "-Inf", 0.5],
    });
    // only the last cell of vext: the big integers are their digits, not the doubles the grid holds
    assert.deepEqual(await edit(page, "vext", [3, 0], "7"), {
      name: "vext",
      value: ["9223372036854775807", "-9223372036854775808", "9007199254740993", 7],
    });
    // a matrix, by its rows
    assert.deepEqual(await edit(page, "mnan", [1, 1], "5"), {
      name: "mnan",
      value: [
        [1, "NaN"],
        ["Inf", 5],
      ],
    });
    await page.context().close();
  } finally {
    await app.close();
  }
});

test("PUT /api/values takes NaN, Inf, -Inf and an integer's digits as text, a number, null as NaN; nothing else", async () => {
  const tmp = tempDir("julix-editor-put-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  const app = await startServer(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    // the session has no such variable, so a body that is read gets as far as saying so (500), where one that is not
    // a value is refused first (400)
    const put = (value: unknown) => app.call("PUT", "/api/values", { name: "v", value }).then((a) => a.status);
    for (const value of [
      ["NaN", "Inf", "-Inf", 1.5, "9223372036854775807"],
      "NaN",
      [
        [1, "Inf"],
        ["-Inf", null],
      ],
    ])
      assert.notEqual(await put(value), 400, JSON.stringify(value));
    for (const value of [["x"], "1e5", "Infinity", [["1.5"]], { a: 1 }, true])
      assert.equal(await put(value), 400, JSON.stringify(value));
  } finally {
    await app.close();
  }
});
