// Files in a deep folder (QA of paperboat-ui#360, J-H1): the tree is bound to the Files panel and scrolls itself, and
// once a deep folder's row has scrolled away the band over it names the folders above. Needs the built page and a
// Chrome, as revealInFiles.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

const DEEP = "Research/Projects/2026/calibration-north/data/raw/sensors/batch-07";

test("a deep folder's Files: the tree scrolls itself and the band shows", { skip, timeout: 90_000 }, async () => {
  const tmp = tempDir("julix-band-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  const w = (p: string, t: string) => {
    fs.mkdirSync(path.dirname(path.join(ws, p)), { recursive: true });
    fs.writeFileSync(path.join(ws, p), t);
  };
  // siblings at every level: no folder is joined with the next, and the tree is longer than the panel
  const parts = DEEP.split("/");
  for (let i = 1; i <= parts.length; i++)
    for (let n = 0; n < 6; n++) w(`${parts.slice(0, i).join("/")}/s-${i}-${n}.jl`, `x = ${n}\n`);
  w(`${DEEP}/south.jl`, "south = 1  # the south wing\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ viewport: { width: 1280, height: 600 }, go: false });
    await page.goto(`${a.url}?open=${encodeURIComponent(`${DEEP}/south.jl`)}`);
    await page.locator(`.file-row[data-path="${DEEP}/south.jl"]`).waitFor();
    const sizes = await page.evaluate(() => {
      const t = document.querySelector<HTMLElement>(".files-tree")!;
      return { h: t.clientHeight, all: t.scrollHeight };
    });
    assert.ok(sizes.all > sizes.h, `the tree scrolls itself: ${JSON.stringify(sizes)}`);
    await page.evaluate((p) => {
      const t = document.querySelector<HTMLElement>(".files-tree")!;
      t.scrollTop = document.querySelector<HTMLElement>(`.file-row[data-path="${p}"]`)!.offsetTop + 30;
    }, parts.slice(0, -1).join("/"));
    const band = page.getByRole("navigation", { name: "Where you are" });
    await band.waitFor({ timeout: 5000 });
    // the foot stays under the tree, in the panel
    const foot = await page.evaluate(() => {
      const f = document.querySelector<HTMLElement>(".filesp .sfoot")!.getBoundingClientRect();
      const p = document.querySelector<HTMLElement>(".filesp .panel-body")!.getBoundingClientRect();
      return { f: f.bottom, p: p.bottom };
    });
    assert.ok(foot.f <= foot.p + 1, `the foot in view: ${JSON.stringify(foot)}`);
  } finally {
    await a.close();
  }
});
