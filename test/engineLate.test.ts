// Julix starts Julia before any page is there, so what paperboatd says of the engine (a Mac's Podman machine starting)
// is over before a page could hear it. The server keeps what is true now and tells each page as it connects, once: not a
// page that connects after the machine has started, and nothing twice to a page that was there. A stand-in for
// paperboatd's events; no Podman, no Julia.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

/** A paperboatd that answers `subscribe`, leaves `acquire` waiting (a start in progress) and says what `say` is given. */
async function daemon(sock: string) {
  let conn: net.Socket | undefined;
  let asked!: () => void;
  const acquiring = new Promise<void>((r) => (asked = r));
  const server = net.createServer((c) => {
    conn = c;
    c.setEncoding("utf8");
    c.on("error", () => {});
    c.on("data", (d: string) => {
      for (const line of d.split("\n").filter(Boolean)) {
        const m = JSON.parse(line);
        if (m.op === "acquire") asked();
        else c.write(`${JSON.stringify({ id: m.id, ok: true, result: {} })}\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  return {
    acquiring,
    say: (event: string, more: object = {}) => conn?.write(`${JSON.stringify({ event, engine: "podman", ...more })}\n`),
    drop: () => conn?.destroy(),
    close: () => {
      conn?.destroy();
      server.close();
    },
  };
}

/** A page on /events, as an EventSource reads it: the engine's events it heard and the last id, which it sends back
 *  when it reconnects. */
async function page(url: string, lastId?: string) {
  const stop = new AbortController();
  const res = await fetch(`${url}events`, {
    signal: stop.signal,
    headers: lastId ? { "last-event-id": lastId } : {},
  });
  const heard: string[] = [];
  const me = {
    heard,
    lastId,
    close: () => stop.abort(),
    /** Waits until `n` events are heard, then a moment more for one too many. */
    async hears(...want: string[]) {
      for (let i = 0; i < 100 && heard.length < want.length; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 150));
      assert.deepEqual(heard, want);
    },
  };
  (async () => {
    let buf = "";
    const text = new TextDecoder();
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += text.decode(chunk, { stream: true });
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
        for (const line of buf.slice(0, i).split("\n")) {
          if (line.startsWith("id: ")) me.lastId = line.slice(4);
          if (!line.startsWith("data: ")) continue;
          const m = JSON.parse(line.slice(6));
          if (m.type === "runtime") heard.push(m.event.event);
        }
        buf = buf.slice(i + 2);
      }
    }
  })().catch(() => {});
  return me;
}

async function julix(run: (url: string, d: Awaited<ReturnType<typeof daemon>>) => Promise<void>) {
  const tmp = tempDir("julix-engine-");
  const sock = path.join(tmp, "d.sock"),
    cli = path.join(tmp, "paperboat"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  quietCli(cli);
  const d = await daemon(sock);
  // eager: Julia starts as the folder opens, as the julix command's
  const app = await startServer(ws, { tmp, bin: cli, daemon: sock, eager: true });
  try {
    await d.acquiring;
    await run(app.url, d);
  } finally {
    await app.close(); // the server first: a daemon that goes writes its news to the pages still there
    d.close();
  }
}
/** Said, and read by the server. */
const settle = () => new Promise((r) => setTimeout(r, 150));

test("a page that connects while the machine starts hears it is starting, then that it started", () =>
  julix(async (url, d) => {
    d.say("engine.starting");
    await settle();
    const late = await page(url);
    await late.hears("engine.starting");
    d.say("engine.started");
    await late.hears("engine.starting", "engine.started");
    late.close();
  }));

test("a page that connects after the machine has started hears nothing", () =>
  julix(async (url, d) => {
    d.say("engine.starting");
    d.say("engine.started");
    await settle();
    const after = await page(url);
    await after.hears();
    after.close();
  }));

test("a page that was there hears nothing twice when it reconnects, and what it missed once", () =>
  julix(async (url, d) => {
    const first = await page(url);
    d.say("engine.starting");
    await first.hears("engine.starting");
    first.close();
    const back = await page(url, first.lastId);
    await back.hears(); // still starting, and it has heard so
    back.close();
    d.say("engine.started");
    await settle();
    const again = await page(url, first.lastId);
    await again.hears("engine.started"); // missed: once, so its "Starting Podman" goes
    again.close();
    const once = await page(url, again.lastId);
    await once.hears();
    once.close();
  }));

test("two pages at different times each hear the start once", () =>
  julix(async (url, d) => {
    const one = await page(url);
    d.say("engine.starting");
    await one.hears("engine.starting");
    const two = await page(url);
    await two.hears("engine.starting");
    d.say("engine.started");
    await one.hears("engine.starting", "engine.started");
    await two.hears("engine.starting", "engine.started");
    one.close();
    two.close();
  }));

test("a start that failed, and a missing machine until it is being made, are told to a page that connects later", () =>
  julix(async (url, d) => {
    d.say("engine.starting");
    d.say("engine.start_failed", { error: "no" });
    await settle();
    const failed = await page(url);
    await failed.hears("engine.start_failed");
    failed.close();
    d.say("engine.machine_missing");
    await settle();
    const missing = await page(url);
    await missing.hears("engine.machine_missing");
    d.say("machine.progress", { line: "Downloading" });
    await missing.hears("engine.machine_missing", "machine.progress");
    const during = await page(url);
    await during.hears(); // being made: no key to make it a second time
    d.say("engine.machine_made");
    await during.hears("engine.machine_made");
    during.close();
    const made = await page(url);
    await made.hears();
    made.close();
    missing.close();
  }));

test("paperboatd gone: what it said of the engine is no longer told", () =>
  julix(async (url, d) => {
    d.say("engine.starting");
    await settle();
    d.drop();
    await settle();
    const after = await page(url);
    await after.hears();
    after.close();
  }));

// The page itself, not only its stream: the settings open the stream before the app draws, so what the server tells a page
// as it connects came before the engine's toasts listened (the Mac QA of julix#308: a second page during the start said
// nothing). Needs the built page (npm run build) and a Chrome.
test("a page that opens while the machine starts says Starting Podman until it started", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-engine-page-");
  const sock = path.join(tmp, "d.sock"),
    cli = path.join(tmp, "paperboat"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  quietCli(cli);
  const d = await daemon(sock);
  const a = await startApp(ws, { tmp, bin: cli, daemon: sock, eager: true });
  try {
    await d.acquiring;
    d.say("engine.starting");
    await settle();
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    const starting = page.locator(".toast", { hasText: "Starting Podman" });
    await starting.waitFor({ timeout: 30_000 });
    d.say("engine.started");
    await starting.waitFor({ state: "hidden", timeout: 10_000 });
  } finally {
    await a.close();
    d.close();
  }
});
