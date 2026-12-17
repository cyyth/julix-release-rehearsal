// A file that isn't UTF-8 text (binary, Latin-1, UTF-16) never opens in the editor and nothing saves over it, so its
// bytes stay (julix#335). UTF-8 text opens as before and comes back byte for byte. The server's routes, then the page.
// The page's test needs the built page (npm run build) and a Chrome or Chromium: set CHROME. Skipped without either.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

const NOT_TEXT: Record<string, Buffer> = {
  "data.bin": Buffer.from([0x00, 0xff, 0xfe, 0x41, 0x80, 0x0a]),
  "latin1.jl": Buffer.from("# caf\xe9\nx = 1\n", "latin1"),
  "utf16.txt": Buffer.from("\ufeffh\u00e9llo\n", "utf16le"),
  "utf16-ascii.txt": Buffer.from("hello\n", "utf16le"), // no mark: valid UTF-8 but for its NULs
};

/** A character of two, three or four bytes across each of the sizes a sniff of the start might stop at. */
const straddling = () => {
  const b = Buffer.alloc(70_000, "a");
  for (const [at, c] of [
    [512, "é"],
    [4096, "€"],
    [8192, "😀"],
    [65_536, "é"],
  ] as const)
    b.write(c, at - 1);
  return b;
};
const TEXT: Record<string, Buffer> = {
  "bom.jl": Buffer.from("\ufeffx = 1\n"),
  "crlf.jl": Buffer.from("x = 1\r\ny = 2\r\n"),
  "cr.txt": Buffer.from("a\rb\r"),
  "mixed.txt": Buffer.from("a\r\nb\nc"),
  "empty.jl": Buffer.alloc(0),
  "long.txt": straddling(),
};

const folder = () => {
  const tmp = tempDir("julix-nottext-"),
    ws = path.join(tmp, "ws"),
    cli = path.join(tmp, "paperboat");
  fs.mkdirSync(ws);
  quietCli(cli);
  return { tmp, ws, cli };
};

test("a file that isn't UTF-8 text is neither read as text nor saved over (#335)", async () => {
  const { tmp, ws, cli } = folder();
  for (const [name, bytes] of Object.entries(NOT_TEXT)) fs.writeFileSync(path.join(ws, name), bytes);
  const app = await startServer(ws, { tmp, bin: cli });
  try {
    for (const [name, bytes] of Object.entries(NOT_TEXT)) {
      const at = path.join(ws, name);
      const calls: [string, string, unknown?][] = [
        ["GET", `/api/file?path=${name}`],
        ["PUT", `/api/file?path=${name}`, { text: "x\n" }], // Save as onto it
        ["PUT", `/api/file?path=${name}`, { text: "x\n", base: "0" }],
        ["POST", "/api/saveas", { path: at, text: "x\n" }],
        ["POST", "/api/run", { kind: "file", path: name }],
      ];
      for (const [method, route, body] of calls) {
        const r = await app.call(method, route, body);
        assert.equal(r.status, 415, `${name}: ${method} ${route} ${JSON.stringify(r.json)}`);
        assert.equal(r.json.id, "julix.msg.not-text", `${name}: ${method} ${route}`);
      }
      assert.deepEqual(fs.readFileSync(at), bytes, name);
    }
    assert.deepEqual(
      fs
        .readdirSync(ws)
        .filter((p) => p !== ".julix")
        .sort(),
      Object.keys(NOT_TEXT).sort(),
      "nothing is left beside them",
    );
  } finally {
    await app.close();
  }
});

test("UTF-8 text is read and saved byte for byte: a mark, any line endings, empty, long (#335)", async () => {
  const { tmp, ws, cli } = folder();
  for (const [name, bytes] of Object.entries(TEXT)) fs.writeFileSync(path.join(ws, name), bytes);
  const app = await startServer(ws, { tmp, bin: cli });
  try {
    for (const [name, bytes] of Object.entries(TEXT)) {
      const read = await app.call("GET", `/api/file?path=${name}`);
      assert.equal(read.status, 200, name);
      const save = await app.call("PUT", `/api/file?path=${name}`, { text: read.json.text, base: read.json.hash });
      assert.equal(save.status, 200, `${name} ${JSON.stringify(save.json)}`);
      assert.deepEqual(fs.readFileSync(path.join(ws, name)), bytes, name);
    }
  } finally {
    await app.close();
  }
});

test("its tab says the file isn't text: opened, kept from last time, and turned binary while open (#335)", {
  skip,
  timeout: 120_000,
}, async () => {
  const { tmp, ws, cli } = folder();
  const at = (p: string) => path.join(ws, p);
  fs.writeFileSync(at("a.jl"), "x = 1\n");
  fs.writeFileSync(at("data.bin"), NOT_TEXT["data.bin"]);
  fs.writeFileSync(at("pic.png"), NOT_TEXT["data.bin"]);
  const app = await startApp(ws, { tmp, bin: cli });
  try {
    const page = await app.page();
    const line = page.getByText("Not a text file: Julix opens only UTF-8 text.");
    const editor = page.locator(".cm-content");
    const open = (name: string) => page.getByRole("treeitem", { name }).dblclick();
    const shows = async (text: string) => {
      await editor.filter({ hasText: text }).waitFor();
    };
    const run = page.locator(".ed").getByRole("button", { name: "Run cell" });

    await open("data.bin");
    await line.waitFor();
    assert.equal(await editor.count(), 0, "no editor");
    await page.keyboard.press("ControlOrMeta+s");
    await open("pic.png");
    await page.getByText("An image: Julix edits scripts and text.").waitFor();

    // a link from another app
    await page.goto(`${app.url}?open=data.bin`);
    await line.waitFor();

    // the tab kept from the last time
    await page.reload();
    await line.waitFor();
    assert.equal(await editor.count(), 0);

    // a script that turns into another encoding under its open tab, and back
    await open("a.jl");
    await shows("x = 1");
    await run.waitFor();
    fs.writeFileSync(at("a.jl"), NOT_TEXT["latin1.jl"]);
    await line.waitFor();
    assert.equal(await editor.count(), 0);
    assert.equal(await run.count(), 0, "nothing to run");
    await page.keyboard.press("ControlOrMeta+s");
    await page.keyboard.press("F5");
    assert.deepEqual(fs.readFileSync(at("a.jl")), NOT_TEXT["latin1.jl"]);
    fs.writeFileSync(at("a.jl"), ""); // empty is text
    await run.waitFor();
    assert.equal(await line.count(), 0);
    await editor.waitFor();
    assert.equal((await editor.innerText()).trim(), "");

    // turned binary with typing not saved yet: the typing stays, the save is refused and says why
    fs.writeFileSync(at("a.jl"), "y = 2\n");
    await shows("y = 2");
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("End");
    fs.writeFileSync(at("a.jl"), NOT_TEXT["data.bin"]);
    await page.keyboard.type(" # typed");
    await page.locator(".toast", { hasText: "a.jl isn't UTF-8 text" }).waitFor();
    await shows("y = 2 # typed");
    assert.deepEqual(fs.readFileSync(at("a.jl")), NOT_TEXT["data.bin"]);
    assert.deepEqual(fs.readFileSync(at("data.bin")), NOT_TEXT["data.bin"]);
  } finally {
    await app.close();
  }
});
