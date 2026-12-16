// Files and Workspace are sized by dragging their inner edge (the kit's Panel `onWidth`, paperboat-ui#413): the width
// follows the drag between the limits, is kept for the next time, and a width kept from a wide window is held to a narrow
// one. Needs the built page (npm run build) and a Chrome, as filesSpace.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";

test("Files and Workspace: the inner edge is dragged to size them, the width is kept, and held to a narrow window", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-width-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, "a-long-script-name-that-needs-the-room.jl"), "x = 1\n");
  quietCli(cli);
  const a = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await a.page({ viewport: { width: 1600, height: 800 } });
    const files = page.getByRole("region", { name: "Files" }).first();
    const work = page.getByRole("region", { name: "Workspace" }).first();
    await files.waitFor();
    const widthOf = async (p: typeof files) => Math.round((await p.boundingBox())!.width);
    assert.equal(await widthOf(files), 250);
    assert.equal(await widthOf(work), 300);

    const drag = async (panel: typeof files, side: "left" | "right", by: number) => {
      const handle = panel.locator(".panel-handle");
      const h = (await handle.boundingBox())!;
      const x = h.x + h.width / 2,
        y = h.y + h.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (side === "left" ? by : -by), y, { steps: 6 });
      await page.mouse.up();
    };
    await drag(files, "left", 150);
    assert.equal(await widthOf(files), 400, "Files grows as its right edge goes right");
    await drag(work, "right", 100);
    assert.equal(await widthOf(work), 400, "Workspace grows as its left edge goes left");
    await drag(files, "left", 2000);
    assert.equal(await widthOf(files), 640, "no wider than the kit's maximum");

    // kept: a new page of the same browser profile finds them (localStorage)
    await page.reload();
    await files.waitFor();
    assert.equal(await widthOf(files), 640, "Files keeps its width");
    assert.equal(await widthOf(work), 400, "and Workspace its");

    // a narrower window holds them to what it has room for, without forgetting them
    await page.setViewportSize({ width: 800, height: 800 });
    await page.waitForTimeout(600);
    const narrow = await widthOf(files);
    assert.ok(narrow <= 480, `held to what the window has room for (or folded): ${narrow}`);
    await page.setViewportSize({ width: 1600, height: 800 });
    await page.waitForTimeout(600);
    assert.equal(await widthOf(files), 640, "back in a wide window it is the kept width");
  } finally {
    await a.close();
  }
});
