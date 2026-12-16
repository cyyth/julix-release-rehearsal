// End to end in a browser: what a save didn't write (a read-only folder, a full disk) stays with its script, dot and
// all, whatever shows meanwhile, till a save does (julix#320); closing, moving and leaving it ask or wait. Saves of
// one file go one after the other (julix#324), and one on its way when Julix asks about its file neither asks again
// nor answers (julix#339); Save as onto a file with unsaved typing asks, and that typing goes with it (julix#340).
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

/** Holds the page's first save back till `release`: its request (the server hasn't had it), or its answer (the file is
 *  written, the page not told). `sent`, the texts of the saves that left the page. */
const holdFirstSave = async (page: Page, what: "request" | "answer" = "request") => {
  const sent: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/file?*", async (r) => {
    if (r.request().method() !== "PUT") return r.continue();
    if (sent.push((r.request().postDataJSON() as { text: string }).text) === 1) {
      if (what === "answer") {
        const response = await r.fetch();
        await held;
        return r.fulfill({ response });
      }
      await held;
    }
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

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Counts the times a dialog comes up from now on, however briefly. */
const countDialogs = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { dialogs: number; watching?: MutationObserver };
    const open = () => !!document.querySelector("[role=dialog]");
    let was = open();
    w.dialogs = 0;
    w.watching?.disconnect();
    w.watching = new MutationObserver(() => {
      const is = open();
      if (is && !was) w.dialogs++;
      was = is;
    });
    w.watching.observe(document.body, { childList: true, subtree: true });
  });
const counted = (page: Page) => page.evaluate(() => (window as unknown as { dialogs: number }).dialogs);

// A save on its way, a change on disk, and each answer: asked once, and the newest text of the side chosen wins.
for (const held of ["request", "answer"] as const)
  for (const answer of ["Keep mine", "Load from disk", "Not now"] as const)
    test(`a save whose ${held} is held back, then ${answer}: asked once, and the newest text wins (#339)`, {
      skip,
      timeout: 180_000,
    }, async () => {
      const { tmp, ws } = folder();
      const names = ["k0.jl", "k1.jl", "k2.jl", "k3.jl"];
      for (const n of names) fs.writeFileSync(path.join(ws, n), "x = 1\n");
      const app = await startApp(ws, { tmp });
      try {
        const page = await app.page();
        const { shows, dot, type, open } = pageOf(page);
        let i = 0;
        for (const back of ["before the answer", "after the answer"])
          for (const more of [false, true]) {
            const name = names[i++] as string,
              file = path.join(ws, name),
              on = () => fs.readFileSync(file, "utf8"),
              which = `${name}: back ${back}, ${more ? "typed on" : "no more typing"}`;
            await open(name);
            await shows("x = 1");
            const { sent, release } = await holdFirstSave(page, held);
            await type(" # one");
            await waitFor(() => sent.length === 1, `${which}: the save leaves`);
            if (held === "answer") await waitFor(() => on() === "x = 1 # one\n", `${which}: written`);
            fs.writeFileSync(file, "theirs = 1\n");
            const changed = page.getByRole("dialog", { name: `${name} changed on disk` });
            await changed.waitFor();
            if (back === "before the answer") {
              release();
              await pause(800);
            }
            await changed.getByRole("button", { name: answer }).click();
            await changed.waitFor({ state: "detached" });
            await countDialogs(page);
            if (answer === "Load from disk") await shows("theirs = 1");
            if (more) await type(" two");
            await pause(1200); // past autosave's pause
            release();
            await pause(1500);

            const mine = `x = 1 # one${more ? " two" : ""}`,
              theirs = `theirs = 1${more && answer === "Load from disk" ? " two" : ""}`;
            const [disk, editor, unsaved] = {
              "Keep mine": [mine, mine, 0],
              "Load from disk": [theirs, theirs, 0],
              "Not now": [theirs, mine, 1],
            }[answer] as [string, string, number];
            await waitFor(() => on() === `${disk}\n`, `${which}: on disk ${disk}, not ${on()}`);
            await shows(editor);
            assert.equal(await dot(name).count(), unsaved, `${which}: the tab's dot`);
            // Not now: what is typed afterwards saves, and a save asks again, as the question said
            const again = answer === "Not now" && more ? 1 : 0;
            assert.equal(await counted(page), again, `${which}: asked again`);
            if (again) await changed.getByRole("button", { name: "Keep mine" }).click();
            if (again) await waitFor(() => on() === `${mine}\n`, `${which}: then mine`);
            await page.unroute("**/api/file?*");
          }
      } finally {
        await app.close();
      }
    });

test("Save as onto an open file with unsaved text asks, and that text goes with it; no file's save is another's (#340)", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws } = folder();
  const a = path.join(ws, "a.jl"),
    b = path.join(ws, "b.jl"),
    onB = () => fs.readFileSync(b, "utf8");
  const app = await startApp(ws, { tmp });
  try {
    const page = await app.page({ go: false });
    // the system's Save dialog of a Paperboat window, answering b.jl
    await page.addInitScript((to) => {
      (window as unknown as { paperboatShell: object }).paperboatShell = { pickSave: async () => to };
    }, b);
    await page.goto(app.url);
    const { tab, shows, dot, type, open } = pageOf(page);
    let full = false;
    await page.route("**/api/file?path=b.jl*", (r) =>
      full && r.request().method() === "PUT"
        ? r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"no space left on device"}' })
        : r.fallback(),
    );
    const saveAsB = async () => {
      await page.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
      await page.getByRole("menuitem", { name: /Save as/ }).click();
    };
    const asked = page.getByRole("dialog", { name: "Replace b.jl?" });
    const couldNot = page.locator(".toast", { hasText: "Couldn't save b.jl" });
    await open("a.jl");
    await open("b.jl");
    await shows("y = 2");
    full = true;
    await type(" # mine");
    await couldNot.waitFor();
    await tab("a.jl").click();
    await shows("x = 1");

    await saveAsB();
    await asked.getByRole("button", { name: "Cancel" }).click();
    await dot("b.jl").waitFor();
    assert.equal(onB(), "y = 2\n");

    full = false;
    await saveAsB();
    await asked.getByRole("button", { name: "Replace" }).click();
    await shows("x = 1");
    await dot("b.jl").waitFor({ state: "detached" });
    await couldNot.waitFor({ state: "detached" });
    await pause(1500);
    assert.equal(onB(), "x = 1\n");
    assert.equal(await page.getByRole("dialog").count(), 0);

    // a save of it still on its way: what is saved as comes after it
    const { sent, release } = await holdFirstSave(page);
    await type(" # late");
    await waitFor(() => sent.length === 1, "b.jl's save leaves");
    await tab("a.jl").click();
    await shows("x = 1");
    await saveAsB();
    await asked.getByRole("button", { name: "Replace" }).click();
    release();
    await shows("x = 1");
    await pause(1500);
    assert.equal(onB(), "x = 1\n");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.unroute("**/api/file?*");

    // what was saved into a.jl says nothing about b.jl: that text written over b.jl by someone else is asked about
    await tab("a.jl").click();
    await shows("x = 1");
    await type(" # two");
    await waitFor(() => fs.readFileSync(a, "utf8") === "x = 1 # two\n", "a.jl saved");
    await tab("b.jl").click();
    await shows("x = 1");
    full = true;
    await type(" # mine");
    await couldNot.waitFor();
    fs.writeFileSync(b, "x = 1 # two\n");
    await page.getByRole("dialog", { name: "b.jl changed on disk" }).waitFor();
    assert.equal(onB(), "x = 1 # two\n");
  } finally {
    await app.close();
  }
});
