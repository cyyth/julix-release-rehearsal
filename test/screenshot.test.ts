// Screenshot and annotate (the kit's useScreenshot) in Julix: the server writes only screenshots into the
// folder's screenshots/ (never into an example, never anything else), then in a browser (needs the built page and a
// Chrome, as figureSave.test.ts): View > Screenshot and annotate…, Light and dark, a box on the Script panel, Ctrl S, and the folder has the
// two images and the scene Shots reads.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Control } from "../server/control.ts";
import { serve } from "../server/main.ts";
import { launch, skip } from "./browser.ts";
import { setEnv, tempDir } from "./helpers.ts";
import { caller, listening, portOf } from "./server.ts";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

/** A folder with a script, no Paperboat CLI (nothing knows an example), and the env a server reads. */
function places() {
  const tmp = tempDir("julix-shot-");
  const ws = path.join(tmp, "work");
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, "main.jl"), "x = 1\n");
  const restoreEnv = setEnv({ PAPERBOAT_HOME: path.join(tmp, "home"), XDG_CONFIG_HOME: path.join(tmp, "config") });
  const restore = () => {
    restoreEnv();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { tmp, ws, restore };
}

async function started(dir: string, tmp: string) {
  // no Julia: a Control on a socket nothing listens on, never started
  const { server, ready } = serve(dir, { port: 0, control: new Control(path.join(tmp, "control.sock"), false) });
  await listening(server);
  await ready;
  const port = portOf(server);
  const post = caller(`http://127.0.0.1:${port}`);
  return { server, port, call: (body: unknown) => post("POST", "/api/screenshots", body) };
}

test("the server writes screenshots and their scene into screenshots/, and nothing else", {
  skip: process.platform === "win32",
}, async () => {
  const { tmp, ws, restore } = places();
  const { server, call } = await started(ws, tmp);
  try {
    const webp = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), Buffer.alloc(8)]);
    const ok = await call({
      files: [
        { path: "screenshots/a-light.webp", data: webp.toString("base64") },
        { path: "screenshots/a-dark.png", data: PNG.toString("base64") },
        { path: "screenshots/a.scene.toml", data: Buffer.from("version = 1\n").toString("base64") },
      ],
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(fs.readdirSync(path.join(ws, "screenshots")).sort(), [
      "a-dark.png",
      "a-light.webp",
      "a.scene.toml",
    ]);
    assert.deepEqual(fs.readFileSync(path.join(ws, "screenshots", "a-dark.png")), PNG);
    // refused, and nothing of the request written: outside screenshots/, another kind, bytes that aren't the kind
    for (const files of [
      [{ path: "main.jl", data: "eA==" }],
      [{ path: "screenshots/../main.jl", data: "eA==" }],
      [{ path: "screenshots/sub/b.png", data: PNG.toString("base64") }],
      [{ path: "screenshots/b.svg", data: "eA==" }],
      [
        { path: "screenshots/b-light.png", data: PNG.toString("base64") },
        { path: "screenshots/b-dark.png", data: Buffer.from("<svg/>").toString("base64") },
      ],
      [],
    ]) {
      const r = await call({ files });
      assert.equal(r.status, 400, JSON.stringify(files));
    }
    assert.equal(fs.readFileSync(path.join(ws, "main.jl"), "utf8"), "x = 1\n");
    assert.equal(fs.existsSync(path.join(ws, "screenshots", "b-light.png")), false);
    // the kit's rule (writeShots): a name from a dot, and never through a link, out of the folder or in a file's place
    assert.equal((await call({ files: [{ path: "screenshots/.c.png", data: PNG.toString("base64") }] })).status, 400);
    const out = path.join(tmp, "out");
    fs.mkdirSync(out);
    fs.symlinkSync(path.join(out, "d.png"), path.join(ws, "screenshots", "d.png"));
    assert.equal((await call({ files: [{ path: "screenshots/d.png", data: PNG.toString("base64") }] })).status, 400);
    fs.rmSync(path.join(ws, "screenshots"), { recursive: true });
    fs.symlinkSync(out, path.join(ws, "screenshots"));
    assert.equal((await call({ files: [{ path: "screenshots/e.png", data: PNG.toString("base64") }] })).status, 400);
    assert.deepEqual(fs.readdirSync(out), []);
  } finally {
    server.close();
    restore();
  }
});

test("in a browser: View > Screenshot and annotate, Light and dark, a box on the Script panel, Ctrl S: the images and the scene in screenshots/", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws, restore } = places();
  const one = await started(ws, tmp);
  // the browser shares this tab without asking: the one whose title has "Julix" (Chrome matches part of it, in ASCII)
  const browser = await launch({
    args: ["--headless=new", "--auto-select-tab-capture-source-by-title=Julix"],
    // Chrome's tab capture is a component extension: Playwright's defaults turn those off
    ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"],
  });
  try {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await p.goto(`http://127.0.0.1:${one.port}/`);
    await p.waitForFunction(() => document.title === "work · Julix");
    const script = p.locator('[data-help="julix.panel.script"]');
    await script.waitFor();

    await p.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
    await p.getByRole("menuitem", { name: /^Screenshot and annotate/ }).click();
    const ask = p.getByRole("dialog", { name: "Screenshot" });
    await ask.getByText("Light and dark").click();
    await ask.getByRole("button", { name: /^Capture/ }).click();
    const win = p.getByRole("dialog", { name: "Screenshot and annotate" });
    await win.waitFor();

    // B, then Ctrl and a click in the middle of the Script panel as the capture shows it: the box takes the panel
    await p.keyboard.press("b");
    await p.mouse.move(1, 1);
    await p.waitForTimeout(300); // the browser's "sharing this tab" bar: the page settles first
    const box = await script.boundingBox();
    const size = ((await win.locator(".dialog-head .tag").first().textContent()) ?? "").split(" × ").map(Number);
    const img = await win.locator(".shot-image").boundingBox();
    assert.ok(box && img && size[0] > 0, "the panel and the capture");
    const s = img.width / size[0];
    await p.keyboard.down("ControlOrMeta");
    await p.mouse.click(img.x + (box.x + box.width / 2) * s, img.y + (box.y + box.height / 2) * s);
    await p.keyboard.up("ControlOrMeta");
    await win.locator(".shot-mark").first().waitFor();
    assert.equal(await win.locator(".shot-mark code").first().textContent(), 'help "julix.panel.script"');

    // Ctrl S: the name, Enter; the folder has the files
    await p.keyboard.press("Control+s");
    await p.getByRole("dialog", { name: "Save into the open folder" }).waitFor();
    await p.keyboard.insertText("run-a-cell");
    await p.keyboard.press("Enter");
    await p.getByText("Saved 3 files in screenshots/").waitFor();
    const dir = path.join(ws, "screenshots");
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      "run-a-cell-dark.webp",
      "run-a-cell-light.webp",
      "run-a-cell.scene.toml",
    ]);
    for (const t of ["light", "dark"]) {
      const b = fs.readFileSync(path.join(dir, `run-a-cell-${t}.webp`));
      assert.equal(b.subarray(8, 12).toString(), "WEBP", t);
    }
    // the scene as Shots reads it: Julix on the folder, both themes (the default: no line), the box on the Script
    // panel (the kit's tests check the format whole)
    const text = fs.readFileSync(path.join(dir, "run-a-cell.scene.toml"), "utf8");
    assert.match(text, /^app = "julix"$/m);
    assert.match(text, /^\[open\]\nlaunch = "julix"\nfolder = "\.\."$/m);
    assert.match(text, /^\[\[mark\]\]\nkind = "box"\non = \{ help = "julix\.panel\.script" \}$/m);
    assert.doesNotMatch(text, /^themes/m);
    assert.ok(!fs.existsSync(path.join(ws, "screenshots", "main.jl")));
  } finally {
    await browser.close();
    one.server.close();
    restore();
  }
});
