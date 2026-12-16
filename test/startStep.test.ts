// The very first start on a new computer takes minutes (JulixPlot is installed first): every page says the step it is
// on, also one that opens in the middle, and Julix has subscribed to paperboatd before any `paperboat` command that can
// start a Mac's Podman machine, so it hears engine.starting. Stand-ins for paperboatd, the Julia runtime and the
// `paperboat` CLI; no Podman, no Julia. The browser test needs the built page (npm run build) and a Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { fakeCli, tempDir } from "./helpers.ts";
import { type ServerOptions, startServer } from "./server.ts";

const until = async (what: string, ok: () => unknown, ms = 10_000) => {
  for (const end = Date.now() + ms; !(await ok()); await new Promise((r) => setTimeout(r, 20)))
    assert.ok(Date.now() < end, `waited for ${what}`);
};

/** A paperboatd and its Julia: a session lease is a socket that says hello and answers the warm-up only when `warmed`
 *  is called; an exec lease (the packages) runs until `added`. */
async function daemon(tmp: string) {
  const sock = path.join(tmp, "d.sock"),
    ipc = path.join(tmp, "ipc"),
    subscribed = path.join(tmp, "subscribed");
  fs.mkdirSync(ipc);
  let conn: net.Socket | undefined;
  let exec: "running" | "exited" | "failed" = "running";
  let log = "";
  let warm: () => void = () => {};
  const frame = (c: net.Socket, m: object) => {
    const body = Buffer.from(JSON.stringify(m));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    c.write(Buffer.concat([head, body]));
  };
  const open = new Set<net.Socket>();
  const runtime = net.createServer((c) => {
    open.add(c);
    c.on("error", () => {});
    frame(c, { type: "hello", protocol: "paperboat-runtime/0", runtime: { name: "julia", version: "1.11.9" } });
    let buf = Buffer.alloc(0);
    c.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
        const m = JSON.parse(buf.subarray(4, 4 + buf.readUInt32LE(0)).toString());
        buf = buf.subarray(4 + buf.readUInt32LE(0));
        const done = () => frame(c, { id: m.id, ok: true, result: {} });
        if (m.args?.cell === "julix: warm-up") warm = done;
        else done();
      }
    });
  });
  await new Promise<void>((r) => runtime.listen(path.join(ipc, "runtime.sock"), r));
  const server = net.createServer((c) => {
    conn = c;
    open.add(c);
    c.setEncoding("utf8");
    c.on("error", () => {});
    c.on("data", (d: string) => {
      for (const line of d.split("\n").filter(Boolean)) {
        const m = JSON.parse(line);
        if (m.op === "subscribe") fs.writeFileSync(subscribed, "");
        const lease =
          m.args?.mode === "exec" ? { id: "packages", state: "running" } : { id: "s", state: "running", ipc };
        const result =
          {
            acquire: lease,
            "runtimes.list": { runtimes: [{ name: "julia", version: "1.11.9", modes: ["session", "exec"] }] },
            volumes: [],
            ps: [{ id: "packages", state: exec === "failed" ? "exited" : exec }],
            logs: { text: exec === "exited" ? `${log}\nJULIX-DONE\n` : log },
          }[m.op as string] ?? {};
        c.write(`${JSON.stringify({ id: m.id, ok: true, result })}\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  return {
    sock,
    subscribed,
    say: (event: string) => conn?.write(`${JSON.stringify({ event, engine: "podman" })}\n`),
    /** The line Pkg prints as it adds the packages. */
    prints: (line: string) => {
      log = line;
    },
    added: () => {
      exec = "exited";
    },
    /** The exec lease ends without having added the packages, having printed `text`. */
    stopped: (text: string) => {
      log = text;
      exec = "failed";
    },
    warmed: () => warm(),
    close: () => {
      for (const c of open) c.destroy();
      server.close();
      runtime.close();
    },
  };
}

/** A `paperboat` with julixplot in its indexes (unless `indexed` is false): its install waits for the file `installed`
 *  to be made. Each call is logged with whether Julix had subscribed to paperboatd by then. */
function paperboat(tmp: string, subscribed: string, indexed = true) {
  const log = path.join(tmp, "calls"),
    go = path.join(tmp, "install-now"),
    have = path.join(tmp, "have");
  const bin = fakeCli(
    path.join(tmp, "paperboat"),
    `#!/bin/sh
[ "$1" = settings ] && { echo '{}'; exit 0; }
[ -e '${subscribed}' ] && s=subscribed || s=not-subscribed
echo "$s $*" >> '${log}'
case "$*" in
  "package search julixplot --json") ${indexed ? `echo '[{"name":"julixplot","addons":[{"kind":"julia-package","name":"JulixPlot"}]}]'` : "echo '[]'"} ;;
  "package install julixplot --dry-run --json") echo '{"addons":[{"name":"JulixPlot","state":"install"}]}' ;;
  "package install julixplot --json") while [ ! -e '${go}' ]; do sleep 0.05; done; : > '${have}'; echo '{}' ;;
  "addon list julia-package --json") [ -e '${have}' ] && echo '[{"name":"JulixPlot","owner":"julixplot","state":"installed"}]' || echo '[]' ;;
  *) echo '[]' ;;
esac
`,
  );
  return {
    bin,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []),
    install: () => fs.writeFileSync(go, ""),
  };
}

/** A page on /events: the steps of the start it heard. */
async function steps(url: string) {
  const stop = new AbortController();
  const res = await fetch(`${url}events`, { signal: stop.signal });
  const heard: string[] = [];
  (async () => {
    let buf = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += Buffer.from(chunk).toString();
      for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
        const data = /^data: (.*)$/m.exec(buf.slice(0, i))?.[1];
        buf = buf.slice(i + 2);
        const m = data && JSON.parse(data);
        if (m?.type === "session") heard.push(m.detail ?? m.state);
      }
    }
  })().catch(() => {});
  return { heard, close: () => stop.abort() };
}

/** What a page that connects now hears of the start. */
async function late(url: string) {
  const p = await steps(url);
  await new Promise((r) => setTimeout(r, 300));
  p.close();
  return p.heard;
}

function setup(o: { indexed?: boolean } = {}) {
  const tmp = tempDir("julix-step-"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  return async (more: Partial<ServerOptions> = {}) => {
    const d = await daemon(tmp);
    const cli = paperboat(tmp, d.subscribed, o.indexed);
    const options: ServerOptions = { tmp, bin: cli.bin, daemon: d.sock, eager: true, ...more };
    return { d, cli, ws, options };
  };
}

test("subscribed before any paperboat command that can start the machine; a late page hears each step, none after", async () => {
  const { d, cli, ws, options } = await setup()();
  const app = await startServer(ws, options);
  try {
    const there = await steps(app.url);
    await until("the install", () => cli.calls().some((c) => c.endsWith("package install julixplot --json")));
    const ours = cli.calls().filter((c) => / (addon|package) /.test(c));
    assert.ok(ours.length >= 4, ours.join());
    for (const call of ours) assert.match(call, /^subscribed /, call);
    assert.deepEqual(await late(app.url), ["Installing JulixPlot"]);
    assert.equal((await app.call("GET", "/api/workspace")).json.once, true);
    assert.equal((await app.call("GET", "/api/workspace")).json.detail, "Installing JulixPlot");
    cli.install();
    await until("Precompiling", () => there.heard.includes("Precompiling"));
    assert.deepEqual(await late(app.url), ["Precompiling"]);
    d.warmed();
    await until("running", () => there.heard.includes("running"));
    assert.deepEqual(await late(app.url), [], "the start is over: nothing to tell");
    assert.equal((await app.call("GET", "/api/workspace")).json.detail, undefined);
    there.close();
  } finally {
    await app.close();
    d.close();
  }
});

test("Adding JulixPlot, and Pkg's lines, are told to a page that connects then", async () => {
  const { d, ws, options } = await setup({ indexed: false })();
  const app = await startServer(ws, options);
  try {
    await until("Adding JulixPlot", async () => (await late(app.url))[0] === "Adding JulixPlot");
    assert.equal((await app.call("GET", "/api/workspace")).json.once, undefined, "a folder's own: not once");
    d.prints("Installed Cairo ─ v1.1.1");
    await until("Pkg's line", async () => (await late(app.url))[0] === "Installed Cairo ─ v1.1.1");
    assert.equal((await app.call("GET", "/api/workspace")).json.once, undefined, "Pkg's lines neither");
    d.added();
    await until("Precompiling", async () => (await late(app.url))[0] === "Precompiling");
    d.warmed();
    await until("over", async () => (await late(app.url)).length === 0);
  } finally {
    await app.close();
    d.close();
  }
});

test("a start that fails leaves no step; with no paperboatd to reach it fails as it did, the packages first", async () => {
  const { d, cli, ws, options } = await setup()();
  d.close(); // nothing answers at the socket
  cli.install();
  const app = await startServer(ws, { ...options, daemon: path.join(options.tmp, "no.sock") });
  try {
    await until("the failure", async () => (await app.call("GET", "/api/workspace")).json.error);
    assert.match((await app.call("GET", "/api/workspace")).json.error, /paperboatd/);
    assert.ok(
      cli.calls().some((c) => c.endsWith("package install julixplot --json")),
      "the packages as before",
    );
    assert.deepEqual(await late(app.url), []);
  } finally {
    await app.close();
  }
});

test("a page that opens in the middle of the first start says the step it is on", {
  skip,
  timeout: 90_000,
}, async () => {
  const { d, cli, ws, options } = await setup()();
  const app = await startApp(ws, options);
  try {
    await until("the install", () => cli.calls().some((c) => c.endsWith("package install julixplot --json")));
    d.say("engine.starting");
    const page = await app.page({ viewport: { width: 1400, height: 860 } });
    const toast = (text: string) => page.locator(".toast", { hasText: text });
    await toast("Installing JulixPlot").waitFor();
    const once = "Once on this computer. It can take a couple of minutes.";
    await toast(once).waitFor();
    // its own line, under the step, inside the toast
    const lines = await toast(once).locator("small").innerText();
    assert.equal(lines, `Installing JulixPlot\n${once}`);
    // the pictures (PB_SHOTS=<folder>), each step in both themes, the toasts and the theme done moving
    const shot = async (name: string) => {
      if (!process.env.PB_SHOTS) return;
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `${name}-${scheme}.png`) });
      }
    };
    await toast("Starting Podman").waitFor();
    await shot("start-1-podman");
    d.say("engine.started");
    await toast("Starting Podman").waitFor({ state: "hidden" });
    await shot("start-2-installing");
    cli.install();
    await toast("Precompiling").waitFor();
    assert.equal(await toast(once).count(), 0, "only while JulixPlot is installed");
    await shot("start-3-precompiling");
    d.warmed();
    await toast("Julia is ready").waitFor();
  } finally {
    await app.close();
    d.close();
  }
});

test("a package install that fails: the toast has the reason, the console all of Pkg's output, also after a reload", {
  skip,
  timeout: 90_000,
}, async () => {
  const { d, ws, options } = await setup({ indexed: false })();
  d.stopped("ERROR: could not download the package\nStacktrace:\n [1] pkgerror(msg::String)\n   @ Pkg.Types");
  const a = await startApp(ws, options);
  try {
    const page = await a.page({ viewport: { width: 1400, height: 860 } });
    for (const when of ["live", "after a reload"]) {
      if (when !== "live") await page.reload();
      await page.getByRole("button", { name: "Retry" }).waitFor({ timeout: 30_000 });
      await page.locator(".cons pre.er", { hasText: "Stacktrace:" }).waitFor({ timeout: 5000 });
      assert.match(await page.locator(".cons pre.er").innerText(), /\[1\] pkgerror/, when);
      const toast = await page.locator(".toast", { hasText: "could not download the package" }).innerText();
      assert.doesNotMatch(toast, /Stacktrace|pkgerror/, when);
    }
  } finally {
    await a.close();
    d.close();
  }
});

test("a /api/workspace answer that comes after the start has failed doesn't take the failure back", {
  skip,
  timeout: 90_000,
}, async () => {
  const { d, ws, options } = await setup({ indexed: false })();
  const a = await startApp(ws, options);
  try {
    const page = await a.page({ go: false, viewport: { width: 1400, height: 860 } });
    // answered while Julia is starting, and held until the page has heard that the start failed
    await page.route("**/api/workspace", async (route) => {
      const response = await route.fetch();
      assert.equal((await response.json()).session, "starting");
      d.stopped("ERROR: could not download the package");
      await page.getByRole("button", { name: "Retry" }).waitFor({ timeout: 30_000 });
      await route.fulfill({ response });
    });
    const answered = page.waitForResponse("**/api/workspace", { timeout: 60_000 });
    await page.goto(a.url);
    await answered;
    await page.waitForTimeout(500);
    assert.match(await page.locator(".cons .clines").innerText(), /Julia didn't start/);
    assert.match(await page.locator(".cons pre.er").innerText(), /could not download the package/);
    assert.equal(await page.locator(".toast", { hasText: "Starting Julia" }).count(), 0);
  } finally {
    await a.close();
    d.close();
  }
});
