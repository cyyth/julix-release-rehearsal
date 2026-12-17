// Undo history (julix#118, paperboat-ui#205), in a browser: a script keeps its undo while another shows, a change on
// disk comes in as one step Ctrl Z takes back; in Files a rename, a move, a new script and Move to trash (no question
// now) are steps that Ctrl Z and Ctrl Shift Z in the tree take back and do again, as does the toast's key; a step the
// disk no longer allows says why and changes nothing; Files › ⋯ › Trash (n)… is the kit's list; a drag of a big folder asks first, once for all the rows dragged. Needs the built page
// and a Chrome, as keys.test.ts. PB_SHOTS=<dir> keeps screenshots.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skip, startApp } from "./browser.ts";
import { tempDir } from "./helpers.ts";

async function waitFor(f: () => boolean | Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await f())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("undo history: a script keeps its steps across files and renames; Files' steps undo and redo, a refusal says why", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-undo-"),
    ws = path.join(tmp, "ws"),
    shots = process.env.PB_SHOTS;
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "a.jl"), "x = 1\n");
  fs.writeFileSync(path.join(ws, "b.jl"), "y = 2\n");
  fs.writeFileSync(path.join(ws, "c.jl"), "z = 3\n");
  const app = await startApp(ws, { tmp });
  const there = (p: string) => fs.existsSync(path.join(ws, p));
  const read = (p: string) => fs.readFileSync(path.join(ws, p), "utf8");
  try {
    const page: Page = await app.page({ viewport: { width: 1400, height: 900 }, go: false });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(app.url);
    const row = (name: string) => page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) });
    const toast = (text: string | RegExp) =>
      page.locator(".toast", { hasText: text }).first().waitFor({ timeout: 6000 });
    const inTree = async (name: string) => {
      await row(name).click();
      await row(name).focus();
    };
    const code = page.locator(".ed .cm-content");
    const text = () => code.innerText().then((t) => t.replace(/​/g, "").trim());

    // a script keeps its undo while another shows
    await row("a.jl").click();
    await waitFor(async () => (await text()) === "x = 1");
    await code.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("# one");
    await waitFor(() => read("a.jl").includes("# one")); // autosave
    await row("b.jl").click();
    await waitFor(async () => (await text()) === "y = 2");
    await row("a.jl").click();
    await waitFor(async () => (await text()).includes("# one"));
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await waitFor(async () => (await text()) === "x = 1");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await waitFor(async () => (await text()).includes("# one"));

    // a change on disk while it shows: drawn, and one Ctrl Z takes it back
    await page.locator(".editor-tab-dirty").waitFor({ state: "detached", timeout: 6000 }); // the redo saved
    fs.writeFileSync(path.join(ws, "a.jl"), "x = 10\n# one\n");
    await waitFor(async () => (await text()).startsWith("x = 10"));
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await waitFor(async () => {
      const t = await text();
      return t.startsWith("x = 1") && !t.startsWith("x = 10");
    });

    // a rename into a folder is a move: its toast; the tab follows, its undo too; Undo on the toast puts it back
    await inTree("c.jl");
    await page.keyboard.press("F2");
    await page.getByLabel("Path in the folder").fill("src/c.jl");
    await page.keyboard.press("Enter");
    await waitFor(() => there("src/c.jl") && !there("c.jl"));
    await toast("Moved c.jl to src/");
    // the shown script renamed keeps its steps
    await row("a.jl").click();
    await code.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" #two");
    await inTree("a.jl");
    await page.keyboard.press("F2");
    await page.getByLabel("Path in the folder").fill("d.jl");
    await page.keyboard.press("Enter");
    await waitFor(() => there("d.jl") && !there("a.jl"));
    await waitFor(async () => (await page.locator(".editor-tab.on").innerText()).includes("d.jl"));
    await code.click();
    await page.keyboard.press("ControlOrMeta+z");
    await waitFor(async () => !(await text()).includes("#two"));
    // Edit › Undo says what it would undo, following the focus: Files' step, else the editor's
    await row("b.jl").focus();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await page.getByRole("menuitem", { name: /Undo rename of a\.jl/ }).waitFor({ timeout: 4000 });
    await page.keyboard.press("Escape");
    await code.click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await page.getByRole("menuitem", { name: /Undo typing/ }).waitFor({ timeout: 4000 });
    await page.keyboard.press("Escape");
    await page
      .locator(".toast", { hasText: "Moved c.jl to src/" })
      .getByRole("button", { name: "Undo", exact: true })
      .click();
    await waitFor(() => there("c.jl") && !there("src/c.jl"));

    // Move to trash: no question; Ctrl Z restores it, Ctrl Shift Z sends it again
    await inTree("b.jl");
    await page.keyboard.press("Delete");
    await waitFor(() => !there("b.jl"));
    assert.equal(await page.getByRole("dialog").count(), 0, "no question before the trash");
    await toast("Moved b.jl to the trash");
    await row("c.jl").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await waitFor(() => there("b.jl"));
    await toast("Restored b.jl");
    await row("c.jl").focus();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await waitFor(() => !there("b.jl"));

    // a rename the disk no longer allows to undo: something else took the old name; it says why, nothing changes
    await inTree("d.jl");
    await page.keyboard.press("F2");
    await page.getByLabel("Path in the folder").fill("e.jl");
    await page.keyboard.press("Enter");
    await waitFor(() => there("e.jl") && !there("d.jl"));
    fs.writeFileSync(path.join(ws, "d.jl"), "other\n");
    await row("e.jl").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await toast("Couldn't undo the rename");
    await toast("d.jl is there now · nothing changed");
    assert.ok(there("e.jl") && read("d.jl") === "other\n", "nothing changed");

    // Files › ⋯ › Trash (1)…: the kit's list, b.jl in it; Restore brings it back
    await page.getByRole("button", { name: "More in Files" }).click();
    await page.getByRole("menuitem", { name: /Trash \(1\)/ }).waitFor();
    if (shots) {
      await page.screenshot({ path: path.join(shots, "julix-files-more.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForTimeout(800); // the theme's cross-fade
      await page.screenshot({ path: path.join(shots, "julix-files-more-dark.png") });
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForTimeout(800);
    }
    await page.getByRole("menuitem", { name: /Trash \(1\)/ }).click();
    await page.locator(".trash-row", { hasText: "b.jl" }).waitFor({ timeout: 4000 });
    await page.getByRole("dialog").getByText("kept 30 days").waitFor({ timeout: 4000 });
    if (shots) {
      await page.screenshot({ path: path.join(shots, "julix-trash.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForTimeout(800); // the theme's cross-fade
      await page.screenshot({ path: path.join(shots, "julix-trash-dark.png") });
      await page.emulateMedia({ colorScheme: "light" });
    }
    await page.locator(".trash-row", { hasText: "b.jl" }).hover();
    await page.locator(".trash-row", { hasText: "b.jl" }).getByRole("button", { name: "Restore" }).click();
    await waitFor(() => there("b.jl"));
    assert.deepEqual(errors, [], "no error in the page");
  } catch (e) {
    if (shots)
      for (const c of app.browser.contexts())
        for (const p of c.pages())
          await p.screenshot({ path: path.join(shots, "julix-undo-failed.png") }).catch(() => {});
    throw e;
  } finally {
    await app.close();
  }
});

test("a drag of a folder holding over 100 files asks first: Cancel moves nothing, Move moves it", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-big-"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(path.join(ws, "big"), { recursive: true });
  fs.mkdirSync(path.join(ws, "dest"), { recursive: true });
  for (let i = 0; i <= 100; i++)
    fs.writeFileSync(path.join(ws, "big", `f${String(i).padStart(3, "0")}.jl`), `x = ${i}\n`);
  fs.writeFileSync(path.join(ws, "dest", "keep.jl"), "k = 1\n");
  const app = await startApp(ws, { tmp });
  const there = (p: string) => fs.existsSync(path.join(ws, p));
  try {
    const page: Page = await app.page({ viewport: { width: 1400, height: 900 } });
    const folder = (name: string) => page.locator(`.file-row[data-path="${name}"]`);
    await folder("big").waitFor();
    if ((await folder("big").getAttribute("aria-expanded")) === "true") await folder("big").click(); // folded: the tree doesn't scroll under the drag
    await folder("big").dragTo(folder("dest"));
    await page
      .getByRole("dialog")
      .getByText(/101 files/)
      .waitFor({ timeout: 4000 });
    await page.keyboard.press("Escape");
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(there("big/f000.jl") && !there("dest/big"), "nothing moved");
    await folder("big").dragTo(folder("dest"));
    await page.getByRole("dialog").getByRole("button", { name: "Move", exact: true }).click();
    await waitFor(() => there("dest/big/f100.jl") && !there("big"));
  } finally {
    await app.close();
  }
});

test("rows dragged together: one question for all, all move or none, and one Undo brings them back", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("julix-many-"),
    ws = path.join(tmp, "ws");
  for (const d of ["big", "more", "dest"]) fs.mkdirSync(path.join(ws, d), { recursive: true });
  for (let i = 0; i <= 100; i++) {
    const n = `f${String(i).padStart(3, "0")}.jl`;
    fs.writeFileSync(path.join(ws, "big", n), `x = ${i}\n`);
    fs.writeFileSync(path.join(ws, "more", n), `y = ${i}\n`);
  }
  fs.mkdirSync(path.join(ws, "src"));
  fs.writeFileSync(path.join(ws, "src", "c.jl"), "c = 3\n");
  fs.writeFileSync(path.join(ws, "a.jl"), "a = 1\n");
  fs.writeFileSync(path.join(ws, "b.jl"), "b = 2\n");
  fs.writeFileSync(path.join(ws, "dest", "keep.jl"), "k = 1\n");
  fs.writeFileSync(path.join(ws, "dest", "b.jl"), "taken\n"); // there from the start: the tree doesn't redraw mid-drag
  const app = await startApp(ws, { tmp });
  const there = (p: string) => fs.existsSync(path.join(ws, p));
  const home = () => ["a.jl", "big/f100.jl", "more/f100.jl"].every(there);
  const away = () => ["dest/a.jl", "dest/big/f100.jl", "dest/more/f100.jl"].every(there);
  try {
    const page: Page = await app.page({ viewport: { width: 1400, height: 900 } });
    const row = (name: string) => page.locator(`.file-row[data-path="${name}"]`);
    await row("big").waitFor();
    // folded: the tree doesn't scroll under the drag
    for (const d of ["big", "more", "dest"])
      if ((await row(d).getAttribute("aria-expanded")) === "true") await row(d).click();
    const choose = async (first: string, ...rest: string[]) => {
      await row(first).click();
      for (const name of rest) await row(name).click({ modifiers: ["ControlOrMeta"] });
    };
    const question = page.getByRole("dialog", { name: "Move 3 items to dest/?" });

    await choose("a.jl", "big", "more");
    await row("a.jl").dragTo(row("dest"));
    await question.getByText(/They hold 203 files/).waitFor({ timeout: 4000 });
    await page.keyboard.press("Escape");
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(home() && !there("dest/a.jl") && !there("dest/big") && !there("dest/more"), "nothing moved");

    await choose("a.jl", "big", "more");
    await row("a.jl").dragTo(row("dest"));
    await question.getByRole("button", { name: "Move", exact: true }).click();
    await waitFor(() => away() && !there("big") && !there("more") && !there("a.jl"));

    // one step: the toast's one Undo brings all three back. Folders are among them, so the words count items
    await page.locator(".toast", { hasText: "Moved 3 items" }).getByRole("button", { name: "Undo" }).click();
    await waitFor(() => home() && !there("dest/big") && !there("dest/more") && !there("dest/a.jl"));
    await page.locator(".toast", { hasText: "Moved 3 items back to" }).waitFor();

    // rows from two folders: Undo takes each back to its own, and its words name neither
    await row("src").waitFor();
    if ((await row("src").getAttribute("aria-expanded")) !== "true") await row("src").click();
    await choose("a.jl", "src/c.jl");
    await row("a.jl").dragTo(row("dest"));
    await waitFor(() => there("dest/a.jl") && there("dest/c.jl"));
    await page.locator(".toast", { hasText: "Moved 2 items" }).getByRole("button", { name: "Undo" }).click();
    await waitFor(() => there("a.jl") && there("src/c.jl") && !there("dest/a.jl") && !there("dest/c.jl"));
    await page.locator(".toast", { hasText: "Moved 2 items back to their folders" }).waitFor();

    // a name taken for the second: the first goes back, nothing moved
    for (const name of ["big", "more", "a.jl"]) await row(name).waitFor(); // the tree drawn with them back
    await choose("a.jl", "b.jl");
    await row("a.jl").dragTo(row("dest"));
    await page
      .locator(".toast", { hasText: "Couldn't move 2 items" })
      .filter({ hasText: "nothing was moved" })
      .waitFor();
    await waitFor(() => there("a.jl") && !there("dest/a.jl"));
    assert.equal(fs.readFileSync(path.join(ws, "dest", "b.jl"), "utf8"), "taken\n");
    assert.equal(fs.readFileSync(path.join(ws, "b.jl"), "utf8"), "b = 2\n");
  } finally {
    await app.close();
  }
});
