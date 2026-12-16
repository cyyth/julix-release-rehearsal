// End to end in a browser: what a save didn't write (a read-only folder, a full disk) stays with its script, dot and
// all, whatever shows meanwhile, till a save does (julix#320); closing, moving and leaving it ask or wait. Saves of
// one file go one after the other (julix#324).
// Needs the built page (npm run build) and a Chrome or Chromium: set CHROME. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { tempDir } from "./helpers.ts";

const folder = () => {
  const tmp = tempDir("julix-savefail-");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  fs.writeFileSync(path.join(ws, "b.jl"), "y = 2\n");
  return { tmp, ws };
};

const waitFor = async (ok: () => boolean | Promise<boolean>, what: string) => {
  for (let i = 0; !(await ok()); i++) {
    assert.ok(i < 200, `not in time: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

const pageOf = (page: Page) => {
  const editor = page.locator(".cm-content");
  const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
  return {
    editor,
    tab,
    shows: (text: string) =>
      waitFor(async () => (await editor.innerText()).trim() === text, `the editor shows ${text}`),
    dot: (name: string) => tab(name).locator(".editor-tab-dirty"),
    type: async (t: string) => {
      await page.locator(".cm-line").first().click();
      await page.keyboard.press("End");
      await page.keyboard.type(t);
    },
    // a file in Files, kept (a double click)
    open: (name: string) => page.getByRole("treeitem", { name }).dblclick(),
    /** Whether a reload or closing the window would ask. */
    asksToLeave: () => page.evaluate(() => !dispatchEvent(new Event("beforeunload", { cancelable: true }))),
  };
};

test("in a read-only folder the typing stays through other tabs and the Board, and is saved once it can be (#320)", {
  skip: skip || (process.getuid?.() === 0 && "root writes anywhere"),
  timeout: 120_000,
}, async () => {
  const { tmp, ws } = folder();
  const b = path.join(ws, "b.jl");
  const app = await startApp(ws, { tmp });
  try {
    const page = await app.page();
    const { tab, shows, dot, type, open, asksToLeave } = pageOf(page);
    await open("a.jl");
    await open("b.jl");
    await shows("y = 2");
    fs.chmodSync(ws, 0o555);
    await type(" # kept");
    await page.locator(".toast", { hasText: "Couldn't save b.jl" }).waitFor();

    await tab("a.jl").click();
    await shows("x = 1");
    await dot("b.jl").waitFor();
    assert.equal(await dot("a.jl").count(), 0);
    assert.ok(await asksToLeave(), "a reload asks, b.jl not being shown");
    await page.keyboard.press("Alt+b"); // the Board, and back
    await page.keyboard.press("Alt+b");
    await tab("b.jl").click();
    await shows("y = 2 # kept");
    await dot("b.jl").waitFor();
    assert.equal(fs.readFileSync(b, "utf8"), "y = 2\n");

    fs.chmodSync(ws, 0o755);
    await tab("a.jl").click();
    await shows("x = 1");
    await tab("b.jl").click(); // shown again, it saves
    await waitFor(() => fs.readFileSync(b, "utf8") === "y = 2 # kept\n", "b.jl saved");
    await dot("b.jl").waitFor({ state: "detached" });
    assert.ok(!(await asksToLeave()));
  } finally {
    fs.chmodSync(ws, 0o755);
    await app.close();
  }
});

test("after a failing write, closing, renaming and leaving the unshown script ask or wait; disk changes ask (#320)", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws } = folder();
  const a = path.join(ws, "a.jl");
  const app = await startApp(ws, { tmp });
  try {
    const page = await app.page();
    const { tab, shows, dot, type, open, asksToLeave } = pageOf(page);
    let full = true;
    await page.route("**/api/file?*", (r) =>
      full && r.request().method() === "PUT"
        ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no space left on device"}' })
        : r.continue(),
    );
    await open("a.jl");
    await open("b.jl");
    await tab("a.jl").click();
    await shows("x = 1");
    // the tab changes before autosave's pause runs out: the save left behind fails
    await type(" # mine");
    await tab("b.jl").click();
    await page.locator(".toast", { hasText: "Couldn't save a.jl" }).waitFor();
    await dot("a.jl").waitFor();
    assert.ok(await asksToLeave());

    // closing the unshown tab asks; Cancel keeps it
    const unsaved = page.getByRole("dialog", { name: /a\.jl/ });
    await tab("a.jl").click({ button: "middle" });
    await unsaved.waitFor();
    await unsaved.getByRole("button", { name: "Cancel" }).click();
    await dot("a.jl").waitFor();

    // a rename needs it saved first: it stays under its name, and shows
    await page.getByRole("treeitem", { name: "a.jl" }).focus();
    await page.keyboard.press("F2");
    const rename = page.getByRole("dialog", { name: "Rename" });
    await rename.getByRole("textbox").fill("c.jl");
    await page.keyboard.press("Enter");
    await shows("x = 1 # mine");
    assert.ok(fs.existsSync(a));
    assert.ok(!fs.existsSync(path.join(ws, "c.jl")));

    // changed on disk while another tab shows: coming back asks which stays, and neither is written over
    await tab("b.jl").click();
    await shows("y = 2");
    full = false;
    fs.writeFileSync(a, "theirs = 1\n");
    await tab("a.jl").click();
    const changed = page.getByRole("dialog", { name: /a\.jl changed on disk/ });
    await changed.waitFor();
    await new Promise((r) => setTimeout(r, 1200)); // past autosave's pause
    assert.equal(fs.readFileSync(a, "utf8"), "theirs = 1\n");
    await changed.getByRole("button", { name: "Keep mine" }).click();
    await waitFor(() => fs.readFileSync(a, "utf8") === "x = 1 # mine\n", "mine saved");
    await dot("a.jl").waitFor({ state: "detached" });

    // Don't save lets it go
    full = true;
    await type("!");
    await tab("b.jl").click();
    await dot("a.jl").waitFor();
    await tab("a.jl").click({ button: "middle" });
    await unsaved.getByRole("button", { name: "Don't save" }).click();
    await tab("a.jl").waitFor({ state: "detached" });
    assert.ok(!(await asksToLeave()));
    assert.equal(fs.readFileSync(a, "utf8"), "x = 1 # mine\n");
  } finally {
    await app.close();
  }
});

/** Holds the page's first save back till `release`; `sent`, the texts of the saves that left the page. */
const holdFirstSave = async (page: Page) => {
  const sent: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/file?*", async (r) => {
    if (r.request().method() !== "PUT") return r.continue();
    if (sent.push((r.request().postDataJSON() as { text: string }).text) === 1) await held;
    await r.continue();
  });
  return { sent, release };
};

test("a save held back doesn't land over a newer one: they go one after the other (#324)", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws } = folder();
  const a = path.join(ws, "a.jl");
  const app = await startApp(ws, { tmp });
  try {
    const page = await app.page();
    const { shows, dot, type, open, asksToLeave } = pageOf(page);
    await open("a.jl");
    await shows("x = 1");
    const { sent, release } = await holdFirstSave(page);
    await type(" # one");
    await waitFor(() => sent.length === 1, "the first save leaves");
    await type(" two");
    await new Promise((r) => setTimeout(r, 1500)); // past autosave's pause: the second save is due
    assert.equal(sent.length, 1, "it waits for the first");
    release();
    await waitFor(() => fs.readFileSync(a, "utf8") === "x = 1 # one two\n", "the newest text is on disk");
    await dot("a.jl").waitFor({ state: "detached" });
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(fs.readFileSync(a, "utf8"), "x = 1 # one two\n");
    assert.deepEqual(sent, ["x = 1 # one\n", "x = 1 # one two\n"]);
    assert.equal(await page.getByRole("dialog").count(), 0, "our own save is no change from elsewhere");
    assert.ok(!(await asksToLeave()));
  } finally {
    await app.close();
  }
});

test("a save still waiting writes nothing once the disk's text is taken (#324)", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws } = folder();
  const a = path.join(ws, "a.jl");
  const app = await startApp(ws, { tmp });
  try {
    const page = await app.page();
    const { shows, dot, type, open } = pageOf(page);
    await open("a.jl");
    await shows("x = 1");
    const { sent, release } = await holdFirstSave(page);
    await type(" # one");
    await waitFor(() => sent.length === 1, "the first save leaves");
    await type(" two");
    await new Promise((r) => setTimeout(r, 1500));
    fs.writeFileSync(a, "theirs = 1\n");
    const changed = page.getByRole("dialog", { name: /a\.jl changed on disk/ });
    await changed.getByRole("button", { name: "Load from disk" }).click();
    await shows("theirs = 1");
    release();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(fs.readFileSync(a, "utf8"), "theirs = 1\n");
    await shows("theirs = 1");
    assert.equal(await dot("a.jl").count(), 0);
    assert.equal(await page.getByRole("dialog").count(), 0);
  } finally {
    await app.close();
  }
});
