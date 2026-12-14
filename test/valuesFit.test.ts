// What the values look like where they are shown (julix QA recheck round 2): a number as Julia's `show` prints it, on a
// Board's card and in the editor's chip (V2s); a chip that never covers the line's code (C1) and says a size as a size; a
// small card's vector whose values are never cut by its edge (W1). No Julia: the variables, the run and the numbers are
// the news the server sends. Needs the built page (npm run build) and a Chrome or Chromium (CHROME); skipped without
// either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import type { Values } from "../shared/types.ts";
import { skip, startApp } from "./browser.ts";
import { boardKey, cardOn, seedBoard, variable, variablesSay } from "./boardPage.ts";
import { hearServer, serverSays } from "./figurePage.ts";
import { tempDir } from "./helpers.ts";

type Var = { name: string; type: string; summary: string; size?: number };

async function withPage(
  o: { code: string; width: number; height?: number; cards?: string[]; size?: "S" | "M" },
  vars: Var[],
  values: Record<string, Values | null>,
  run: (page: Page) => Promise<void>,
) {
  const tmp = tempDir("julix-fit-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), o.code);
  if (o.cards)
    seedBoard(ws, "b", {
      name: "B",
      columns: 6,
      cards: o.cards.map((n, i) => variable(`c${i}`, n, { size: o.size ?? "S" })),
    });
  const app = await startApp(ws, { tmp, bin: path.join(tmp, "no-paperboat") });
  try {
    const page = await app.page({ viewport: { width: o.width, height: o.height ?? 800 }, go: false });
    await hearServer(page);
    await page.route("**/api/values?*", (r) =>
      r.fulfill({ json: values[new URL(r.request().url()).searchParams.get("name") ?? ""] ?? null }),
    );
    await page.goto(app.url);
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").waitFor();
    await variablesSay(page, vars);
    await serverSays(page, {
      type: "run",
      run: { id: "r1", kind: "file", source: "a.jl", line: 1, code: o.code.trimEnd(), state: "done", outputs: [] },
    });
    await run(page);
    await page.context().close();
  } finally {
    await app.close();
  }
}

// each as values.jl sends it: the number, and Julia's `show` of it (a text a double cannot say)
const SCALARS: [name: string, type: string, line: string, value: Values, shown: string][] = [
  [
    "s_big",
    "Int64",
    "s_big = 2^53 + 1",
    { kind: "scalar", value: "9007199254740993", text: "9007199254740993" },
    "9007199254740993",
  ],
  [
    "s_third",
    "Float64",
    "s_third = 1/3",
    { kind: "scalar", value: 1 / 3, text: "0.3333333333333333" },
    "0.3333333333333333",
  ],
  ["s_e20", "Float64", "s_e20 = 1e20", { kind: "scalar", value: 1e20, text: "1.0e20" }, "1.0e20"],
  ["s_negzero", "Float64", "s_negzero = -0.0", { kind: "scalar", value: 0, text: "-0.0" }, "-0.0"],
  ["s_u8", "UInt8", "s_u8 = UInt8(7)", { kind: "scalar", value: 7, text: "0x07" }, "0x07"],
  ["s_int", "Int64", "s_int = 1234567", { kind: "scalar", value: 1234567, text: "1234567" }, "1234567"],
];

test("a number's card and chip read as Julia's show prints it: 2^53 + 1, 1/3, 1e20, -0.0, UInt8(7), 1234567 (V2s)", {
  skip,
  timeout: 120_000,
}, async () => {
  const vars = SCALARS.map(([name, type, , , shown]) => ({ name, type, summary: shown, size: 1 }));
  const values = Object.fromEntries(SCALARS.map(([name, , , value]) => [name, value]));
  await withPage(
    {
      code: `${SCALARS.map((s) => s[2]).join("\n")}\n`,
      width: 1400,
      cards: SCALARS.map((s) => s[0]),
    },
    // the summaries say what the session lists: not trusted here, the card reads the numbers' own text
    vars.map((v) => ({ ...v, summary: "?" })),
    values,
    async (page) => {
      // the chips, in the editor
      const chips = page.locator(".cm-content .res");
      await chips.nth(SCALARS.length - 1).waitFor();
      await page.waitForFunction(
        (n) => [...document.querySelectorAll(".cm-content .res")].filter((c) => c.textContent !== "?").length === n,
        SCALARS.length,
      );
      assert.deepEqual(
        await chips.allInnerTexts(),
        SCALARS.map((s) => s[4]),
        "the chips",
      );
      // the cards, small (S): what the card says is whole, never cut
      await boardKey(page).click();
      await page.waitForTimeout(600);
      await shot(page, "scalars");
      for (const [name, , , , shown] of SCALARS) {
        const out = cardOn(page, name).locator(".board-scalar .rd output");
        await out.waitFor();
        assert.equal(await out.innerText(), shown, `${name}: its card`);
        const cut = await out.evaluate((o) => o.scrollWidth - o.clientWidth);
        assert.ok(cut <= 1, `${name}: not cut by its card (${cut} px over)`);
      }
    },
  );
});

test("a vector's or a matrix's chip is a size when it holds no values, clearly a size; the card's array type is not exported (nits)", {
  skip,
  timeout: 120_000,
}, async () => {
  const model = fs.readFileSync(new URL("../client/board/model.ts", import.meta.url), "utf8");
  assert.doesNotMatch(model, /export const ARRAY_TYPE/, "only dropSize reads it: no export");
  await withPage(
    { code: "vmillion = rand(1_000_000)\nMbig = rand(1000, 1000)\n", width: 1400 },
    [
      { name: "vmillion", type: "Vector{Float64}", summary: "1000000-element Vector{Float64}", size: 1_000_000 },
      { name: "Mbig", type: "Matrix{Float64}", summary: "1000×1000 Matrix{Float64}", size: 1_000_000 },
    ],
    {}, // past what the session sends: no values
    async (page) => {
      const chips = page.locator(".cm-content .res");
      await chips.nth(1).waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(await chips.allInnerTexts(), ["1000000-element Float64", "1000 × 1000 Float64"]);
    },
  );
});

/** For each chip of the editor: whether it shows, and the room between its line's code and it (px). The code's end is
 *  where its last text ends; the chip's own text is not the code. */
const gaps = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".cm-content .res")].map((chip) => {
      const line = chip.closest(".cm-line") as HTMLElement;
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (chip.contains(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      let end = line.getBoundingClientRect().left;
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(n);
        end = Math.max(end, r.getBoundingClientRect().right);
      }
      const c = chip.getBoundingClientRect();
      return {
        code: (line.textContent ?? "").replace(chip.textContent ?? "", "").trim(),
        chip: chip.textContent ?? "",
        shown: getComputedStyle(chip).visibility !== "hidden",
        gap: Math.round(c.left - end),
        cut: chip.firstElementChild ? chip.firstElementChild.scrollWidth > chip.firstElementChild.clientWidth : false,
      };
    }),
  );

const VEC_LINES = [
  "v = [1.0, 2.0, 3.0]",
  "vr = rand(1000)",
  "vi = [1, 2, 1234567, -42]",
  "v100k = rand(100_000)",
  "vtiny = [1e-12, 123456.789, 1e20, -0.000123456789]",
  "vnan = [1.0, NaN, Inf, -Inf, 0.1234567891]",
  "s_long_name_for_a_line = some_function_name(argument_one, argument_two, argument_three, argument_four)",
];
const shot = async (page: Page, name: string) => {
  if (process.env.PB_SHOTS) await page.screenshot({ path: path.join(process.env.PB_SHOTS, `julix-fit-${name}.png`) });
};
const R = (n: number) =>
  Array.from({ length: n }, (_, i) => Math.round(((i * 0.6180339887498949 + 0.1) % 1) * 1e16) / 1e16);
const VEC_VALUES: Record<string, Values> = {
  v: { kind: "vector", values: [1, 2, 3] },
  vr: { kind: "vector", values: R(8) },
  vi: { kind: "vector", values: [1, 2, 1234567, -42] },
  v100k: { kind: "vector", values: R(8) },
  vtiny: { kind: "vector", values: [1e-12, 123456.789, 1e20, -0.000123456789] },
  vnan: { kind: "vector", values: [1, "NaN", "Inf", "-Inf", 0.1234567891] },
  s_long_name_for_a_line: { kind: "vector", values: R(8) },
};
const VEC_VARS: Var[] = VEC_LINES.map((l) => ({
  name: l.split(" ")[0],
  type: l.startsWith("vi ") ? "Vector{Int64}" : "Vector{Float64}",
  summary: "8-element Vector{Float64}",
  size: 8,
}));

for (const width of [860, 1280]) {
  test(`${width} wide, Files and Workspace open: a chip never covers its line's code; a long one ends in an ellipsis (C1)`, {
    skip,
    timeout: 120_000,
  }, async () => {
    await withPage({ code: `${VEC_LINES.join("\n")}\n`, width }, VEC_VARS, VEC_VALUES, async (page) => {
      const chips = page.locator(".cm-content .res");
      await chips.nth(VEC_LINES.length - 1).waitFor({ state: "attached" });
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".cm-content .res")].some((c) => /^\[.*\.\.\.|…/.test(c.textContent ?? "")),
      );
      await page.waitForTimeout(400);
      await shot(page, `chips-${width}`);
      const all = await gaps(page);
      for (const g of all.filter((g) => g.shown))
        assert.ok(g.gap >= 0, `${g.code}: its chip (${g.chip}) starts ${-g.gap} px inside the code`);
      // a chip that has room says it, up to its edge: the short ones whole, a long one ends in an ellipsis
      const byCode = (c: string) => all.find((g) => g.code.startsWith(c));
      assert.equal(byCode("v = [1.0")?.chip, "[1.0, 2.0, 3.0]");
      assert.equal(byCode("vi = ")?.chip, "[1, 2, 1234567, -42]");
      assert.equal(byCode("v = [1.0")?.shown, true);
      const room = all.filter((g) => g.shown);
      assert.ok(
        room.some((g) => g.cut),
        `a chip too long for its line is cut by an ellipsis: ${JSON.stringify(all.map((g) => [g.code.slice(0, 12), g.shown, g.gap, g.cut]))}`,
      );
      // digits: six at most in a vector's chip (0.9386562311243736 is 0.938656)
      for (const g of all.filter((g) => /^\[0\./.test(g.chip))) assert.doesNotMatch(g.chip, /\d{9,}/, g.code);
      // the longest line has no room at all: no chip, no cover
      assert.equal(byCode("s_long_name")?.shown ?? false, false, "no room: no chip over the code");
    });
  });
}

test("a vector on a small card (S) shows its values whole or ends them in an ellipsis: 0.1 is never '0' (W1)", {
  skip,
  timeout: 120_000,
}, async () => {
  const vf: Values = {
    kind: "vector",
    values: [1e20, 0.1, 1e-10, 1 / 3, -1.2345678901234568e-300, 123456.789, 0.30000000000000004],
  };
  await withPage(
    { code: "vf = 1\n", width: 1400, cards: ["vf"], size: "S" },
    [{ name: "vf", type: "Vector{Float64}", summary: "7-element Vector{Float64}", size: 7 }],
    { vf },
    async (page) => {
      await boardKey(page).click();
      const card = cardOn(page, "vf");
      await card.locator("table.values-table tbody td").first().waitFor();
      const m = await card.evaluate((c) => {
        const screen = c.querySelector<HTMLElement>(".screen") as HTMLElement;
        const s = screen.getBoundingClientRect();
        return {
          // the card scrolls sideways when the table is wider than it: it must not be
          over: screen.scrollWidth - screen.clientWidth,
          cells: [...c.querySelectorAll<HTMLElement>("table.values-table tbody td")].map((td) => {
            const r = td.getBoundingClientRect();
            return {
              text: td.textContent ?? "",
              inside: r.left >= s.left - 1 && r.right <= s.right + 1,
              ellipsis: getComputedStyle(td).textOverflow === "ellipsis" && td.scrollWidth > td.clientWidth,
              whole: td.scrollWidth <= td.clientWidth,
              title: td.title,
            };
          }),
        };
      });
      await page.waitForTimeout(500);
      await shot(page, "card-s");
      assert.ok(m.over <= 1, `the card does not scroll sideways (${m.over} px)`);
      for (const c of m.cells) {
        assert.ok(c.inside, `${c.text}: inside the card`);
        // whole, or cut by an ellipsis that says so, with all of it in its title
        assert.ok(c.whole || c.ellipsis, `${c.text}: cut with no ellipsis`);
      }
      assert.deepEqual(
        m.cells.slice(0, 4).map((c) => c.text),
        ["1.0e20", "0.1", "1.0e-10", "0.3333333333333333"],
      );
      assert.equal(m.cells[4].title, "-1.2345678901234568e-300", "a cut one has all of it in its title");
    },
  );
});
