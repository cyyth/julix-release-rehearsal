// End to end in a browser against the real paperboatd and Julia (#95): the run notch runs a script, interrupts a run
// and steers a debug run (pause at a breakpoint, step, continue), and its key at rest says each. The bar has no Run
// key and the editor no debug dock. Needs paperboatd (in a sandbox: scripts/sandbox.sh), the built page (npm run
// build) and a Chrome or Chromium (set CHROME, or have one where Linux or macOS keeps it); skipped without them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip as browserSkip, startApp } from "./browser.ts";
import { layoutStill, openFigurePane, seedFigures } from "./figurePage.ts";
import { fakeCli, tempDir } from "./helpers.ts";

const daemon =
  process.env.PAPERBOATD ??
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((d) => path.join(d, "paperboatd"))
    .find((p) => fs.existsSync(p));
if (daemon) execFileSync(new URL("../scripts/sandbox.sh", import.meta.url).pathname, ["--check"], { stdio: "inherit" });
const skip = browserSkip || (!daemon && "no paperboatd");

const SCRIPT = "x = 0\nfor i in 1:3\n    global x += i\nend\ny = 10x\n";
// a loop that allocates, so Julia usually takes the interrupt in it (a sleep's interrupt is paperboat's item 71)
const SLOW = "n = 0.0\nt = time()\nwhile time() - t < 120\n    global n = rand()\nend\n";

test("the run notch runs, interrupts and steers a debug run (#95)", { skip, timeout: 900_000 }, async () => {
  const ws = tempDir("julix-notch-");
  fs.writeFileSync(path.join(ws, "a.jl"), SCRIPT);
  fs.writeFileSync(path.join(ws, "slow.jl"), SLOW);
  // the sandbox's own home and paperboatd, where Julia is
  const app = await startApp(ws, { tmp: ws, home: false, config: false, daemon: "real" });
  try {
    const page = await app.page({ viewport: { width: 1440, height: 900 } });
    const peek = page.locator(".notch-peek");
    const notch = page.locator(".notch");
    // every word the key at rest says, however briefly (precompiling lasts as long as the session's warm-up)
    await peek.waitFor();
    await page.evaluate(() => {
      const seen: string[] = [],
        el = document.querySelector(".notch")!;
      (window as { seen?: string[] }).seen = seen;
      new MutationObserver(() => seen.push(el.querySelector(".notch-peek")?.textContent?.trim() ?? "")).observe(el, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    const key = (name: RegExp) => notch.getByRole("button", { name });
    const titled = (t: string) => notch.locator(`button[title^="${t}"]`);
    const openScript = async (name: string) => {
      await page
        .getByRole("treeitem", { name: new RegExp(name.replace(".", "\\.")) })
        .first()
        .click();
      await page
        .locator(".cm-content")
        .filter({ hasText: name === "a.jl" ? "global x" : "rand()" })
        .waitFor();
    };
    // Ctrl . (Kernel › Run controls) opens it with focus in, and again closes it: a press that met it just opening by
    // itself (a pause opens it) closed it, so it goes again
    const open = async () => {
      for (let i = 0; i < 3; i++) {
        if ((await notch.getAttribute("data-open")) === null) await page.keyboard.press("Control+.");
        if (
          await notch
            .and(page.locator("[data-open]"))
            .waitFor({ timeout: 3000 })
            .then(
              () => true,
              () => false,
            )
        )
          return;
      }
      throw new Error("the run notch didn't open");
    };

    // the runner is the notch now: no Run key in the bar, no dock over the editor
    assert.equal(await page.locator("header.bar .key.primary").count(), 0);
    await openScript("a.jl");
    await page.waitForFunction(
      () => !/starting|precompiling/.test(document.querySelector(".notch-peek")?.textContent ?? ""),
      null,
      { timeout: 600_000 },
    );

    // Run: the script's result in the console; at rest, ✓ and the run's time
    await open();
    await titled("Run a.jl").click();
    await page.locator(".cbody pre", { hasText: /^60$/ }).waitFor({ timeout: 300_000 });
    await page.waitForFunction(() =>
      /^\d+\.\d s$/.test(document.querySelector(".notch-peek")?.textContent?.trim() ?? ""),
    );
    assert.equal(await peek.locator(".pb-icon").count(), 1);
    // the first run waited for Julia: the key said so, and that it was precompiling (the session's warm-up)
    assert.ok(
      (await page.evaluate(() => (window as { seen?: string[] }).seen!)).includes("precompiling"),
      "precompiling at rest",
    );

    // Interrupt: a run going shows the ring and its time; Interrupt stops it, ■ where it stopped, and Julia goes on
    await openScript("slow.jl");
    await open();
    await titled("Run slow.jl").click();
    await peek.locator(".notch-ring").waitFor({ timeout: 120_000 });
    await open();
    await titled("Interrupt").click();
    // the run ends: on the interrupt (■ and its time), or, when Julia doesn't take it within the grace, on the session's
    // restart (⚠, the runtime ended): which is the runtime's (paperboat), the notch says either
    await peek.locator(".notch-ring").waitFor({ state: "detached", timeout: 60_000 });
    const after = (await peek.innerText()).trim();
    const tookIt = await page.locator(".cbody pre.er", { hasText: "InterruptException" }).count();
    if (tookIt) assert.match(after, /^\d+\.\d s$/);
    else assert.equal(await peek.locator(".notch-key.danger").count(), 1, `interrupted: ${after}`);
    await page.locator(".cin input").fill("1 + 1");
    await page.locator(".cin input").press("Enter");
    await page.locator(".cbody pre", { hasText: /^2$/ }).waitFor({ timeout: 60_000 });

    // Debug: a breakpoint at line 3 (F9), Ctrl F5; the run pauses there, the notch opens on it with the debugger's
    // keys and the line; Step over moves the line; F9 takes the breakpoint off and Continue runs it to its end
    await openScript("a.jl");
    await page.locator(".cm-line").nth(2).click();
    await page.keyboard.press("F9");
    await page.keyboard.press("Control+F5");
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent?.trim() === "line 3", null, {
      timeout: 120_000,
    });
    await notch.and(page.locator("[data-open]")).waitFor(); // it opened on the pause
    assert.match(await notch.locator(".rn-at").innerText(), /^a\.jl:3/);
    assert.equal(await page.locator(".debug-dock").count(), 0);
    // at 960×600 and 125 % (the bay's narrowest: a room of about 136 px) every debugger key shows: nothing scrolled away
    const scale = (z: number) =>
      page.evaluate((z) => {
        // as the kit's applyScale does in a browser tab
        document.documentElement.style.zoom = z === 1 ? "" : String(z);
        document.documentElement.style.setProperty("--page-zoom", String(z));
        dispatchEvent(new Event("resize"));
      }, z);
    await page.setViewportSize({ width: 960, height: 600 });
    await scale(1.25);
    await open();
    await page.waitForTimeout(600); // it widens after it rises
    const fits = await notch.locator(".notch-content").evaluate((c) => {
      const box = c.getBoundingClientRect();
      return {
        scroll: c.scrollWidth - c.clientWidth,
        out: [...c.querySelectorAll<HTMLElement>(".key")]
          .filter((k) => {
            const r = k.getBoundingClientRect();
            return r.left < box.left - 0.5 || r.right > box.right + 0.5;
          })
          .map((k) => k.title || k.getAttribute("aria-label")),
      };
    });
    assert.deepEqual(fits, { scroll: 0, out: [] });
    assert.equal(await notch.locator(".key").count(), 5); // Continue, Step over, in, out, Stop
    await scale(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    // back to 1440: closed (Esc) and opened again (Ctrl .), so it is measured afresh with focus in
    await page.keyboard.press("Escape");
    await page.locator(".notch:not([data-open])").waitFor();
    await open();
    await page.waitForTimeout(600);
    // the Debug tab's locals: x is 0 at the first stop; Step over runs `global x += i` (the loop may stop at 3 again)
    const x = page
      .locator(".dbg .drow")
      .filter({ has: page.locator("b", { hasText: /^x$/ }) })
      .locator("span");
    await x.filter({ hasText: /^0$/ }).waitFor();
    await key(/^Step over/).click();
    await x.filter({ hasText: /^1$/ }).waitFor({ timeout: 60_000 });
    assert.match(await peek.innerText(), /^line \d+$/);
    await page.locator(".cm-line").nth(2).click();
    await page.keyboard.press("F9");
    await open();
    await titled("Continue").click();
    await page.waitForFunction(
      () => /^\d+\.\d s$/.test(document.querySelector(".notch-peek")?.textContent?.trim() ?? ""),
      null,
      { timeout: 60_000 },
    );
    await page.locator(".cin input").fill("y");
    await page.locator(".cin input").press("Enter");
    await page.locator(".cbody pre", { hasText: /^60$/ }).nth(1).waitFor({ timeout: 60_000 });

    // a debug run stopped from the notch says stopped, not done
    await page.locator(".cm-line").nth(2).click();
    await page.keyboard.press("F9");
    await page.keyboard.press("Control+F5");
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent?.trim() === "line 3", null, {
      timeout: 120_000,
    });
    await open();
    await key(/^Stop debugging/).click();
    await page.waitForFunction(
      () => /^\d+\.\d s$/.test(document.querySelector(".notch-peek")?.textContent?.trim() ?? ""),
      null,
      { timeout: 60_000 },
    );
    await open();
    assert.match(await notch.locator(".rn-time").innerText(), /^stopped at /);
  } finally {
    await app.close();
  }
});

// No Julia here: startApp's paperboatd that never answers, and a stand-in `paperboat settings`
test("Tab reaches the run notch before the console's line, which keeps Tab for completion (#95)", {
  skip: browserSkip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-notch-tab-");
  const ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), SCRIPT);
  seedFigures(ws);
  fakeCli(cli, `#!/bin/sh\n[ "$1" = settings ] && echo '{"rev":1}' || echo '[]'\n`);
  const app = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await app.page({ viewport: { width: 1440, height: 900 } });
    await page.getByRole("treeitem", { name: /a\.jl/ }).first().click();
    await page.locator(".cm-content").filter({ hasText: "global x" }).waitFor();
    await openFigurePane(page); // the pane is there once a figure is looked at
    await layoutStill(page, ".figp"); // its slide done: Tab walks a page that is not moving
    // forward from the Figure panel's key (the script's editor keeps Tab to indent): the notch's key comes before the
    // console's line, and focus coming in by Tab opens it and moves into it
    await page.locator(".figp .hide-key").focus();
    let at = "";
    for (let i = 0; i < 40 && !/notch|cin/.test(at); i++) {
      await page.keyboard.press("Tab");
      at = await page.evaluate(() =>
        document.activeElement?.closest(".notch") ? "notch" : document.activeElement?.closest(".cin") ? "cin" : "",
      );
    }
    assert.equal(at, "notch");
    await page.locator(".notch[data-open]").waitFor();
    // it opens first and moves focus in on the next frame (the kit's focus.toContent): wait for focus to leave the key
    // at rest, then say where it went (still on the key after 5 s is a failure, with the key's title as the reason)
    await page
      .waitForFunction(() => !document.activeElement?.classList.contains("notch-peek"), null, { timeout: 5000 })
      .catch(() => {});
    assert.match(await page.evaluate(() => document.activeElement?.getAttribute("title") ?? ""), /^Run a\.jl/);
    // and on, out of it, to the console's line
    for (let i = 0; i < 10 && at !== "cin"; i++) {
      await page.keyboard.press("Tab");
      at = await page.evaluate(() => (document.activeElement?.closest(".cin") ? "cin" : ""));
    }
    assert.equal(at, "cin");
  } finally {
    await app.close();
  }
});
