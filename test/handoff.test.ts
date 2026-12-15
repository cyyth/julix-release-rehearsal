// Julix's shared variables reach Simplicial (julix#44), end to end: a real Julia session (paperboatd), a real Simplicial
// station (its scratchpad, from the installed app or SIMPLICIAL_STATION=<paperboat-scratchpad>), Julix's own server
// (serve, sharing as the julix command does). `k = 2.5` defined in Julix shows in the station's live variables, a flow
// whose Number block reads `k` runs with it, and a second Julix with nothing to share (a Start page) doesn't clear it.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { serve } from "../server/main.ts";
import { Share } from "../server/share.ts";
import { paperboatHome } from "../server/store.ts";
import { builtElsewhere } from "./helpers.ts";

const onPath = (b: string) =>
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .map((d) => path.join(d, b))
    .find((p) => fs.existsSync(p));
const daemon = process.env.PAPERBOATD ?? onPath("paperboatd");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (`npm test` runs in one: scripts/sandbox.sh)
if (daemon) execFileSync(new URL("../scripts/sandbox.sh", import.meta.url).pathname, ["--check"], { stdio: "inherit" });
// the installed app, run as it is (nothing written there): the sandbox's, else the one in your own home (os.userInfo:
// HOME is the sandbox's); CI fetches one (scripts/fetch-handoff.sh)
const station =
  process.env.SIMPLICIAL_STATION ??
  [paperboatHome(), path.join(os.userInfo().homedir, ".local", "share", "paperboat")]
    .map((h) => path.join(h, "apps", "simplicial", "bin", "paperboat-scratchpad"))
    .find((p) => fs.existsSync(p));
// a build for another system (a Linux release's on a Mac) can't start here: none for this one yet (paperboat#415)
const elsewhere = (what: string, file: string) => {
  const os = builtElsewhere(file);
  return os && `${what} (${file}) is a ${os} build: none for this machine yet (paperboat#415)`;
};
const skip = !daemon
  ? "no paperboatd"
  : !station
    ? "no Simplicial station (install simplicial, or SIMPLICIAL_STATION)"
    : !fs.existsSync(station)
      ? `no Simplicial station at ${station} (SIMPLICIAL_STATION)`
      : elsewhere("paperboatd", daemon) || elsewhere("the Simplicial station", station);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Msg = { type: string; [k: string]: unknown };
/** A socket to the station, as Simplicial's page holds one: every message it heard. */
async function page(url: string) {
  const heard: Msg[] = [];
  for (let i = 0; ; i++) {
    const ws = new WebSocket(url);
    const open = await new Promise<boolean>((r) => {
      ws.onopen = () => r(true);
      ws.onerror = () => r(false);
    });
    if (open) {
      ws.onmessage = async (e) => {
        heard.push(JSON.parse(typeof e.data === "string" ? e.data : await (e.data as Blob).text()));
      };
      return { ws, heard };
    }
    if (i > 100) throw new Error(`no station at ${url}`);
    await sleep(100);
  }
}
const until = async <T>(what: string, f: () => T | undefined, ms = 60_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = f();
    if (v !== undefined) return v;
  }
  throw new Error(`waited for ${what}`);
};
const remote = (heard: Msg[]) =>
  heard.findLast((m) => m.type === "variables.remote")?.variables as { name: string; value?: unknown }[] | undefined;
// biome-ignore lint/suspicious/noShadowRestrictedNames: a module-level helper, never an object's valueOf
const valueOf = (heard: Msg[], name: string) => remote(heard)?.find((v) => v.name === name)?.value;

test("k = 2.5 in Julix shows in Simplicial's live variables, a flow using k runs with it", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "julix-handoff-"));
  const port = 52000 + Math.floor(Math.random() * 900),
    url = `ws://127.0.0.1:${port}`;
  const st = spawn(station!, ["--port", String(port)], { cwd: tmp, stdio: "ignore" });
  const listen = (s: ReturnType<typeof serve>["server"]) =>
    new Promise<number>((r) => s.on("listening", () => r((s.address() as AddressInfo).port)));
  let julix: ReturnType<typeof serve> | undefined;
  let start: ReturnType<typeof serve> | undefined;
  try {
    // The station first: Julix looks for it as it starts and again every 5 s (share.ts SCAN_MS), and a Julix that
    // starts before the station listens has to wait for that second look, which a loaded machine (the whole suite at
    // once) made longer than the test waited (QA julix 0.4.2, F5). Started after it, Julix finds it at once.
    const { ws, heard } = await page(url);
    const sharing = new Share(() => [url]);
    julix = serve(tmp, { port: 0, share: sharing });
    const jport = await listen(julix.server);
    await until("Julix to reach the station", () => sharing.count || undefined, 60_000);

    const api = `http://127.0.0.1:${jport}/api`;
    await fetch(`${api}/workspace`); // answers once the folder is open
    const run = (await (
      await fetch(`${api}/run`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "console", code: "k = 2.5; A = [1 2; 3 4]" }),
      })
    ).json()) as { id?: string; error?: string };
    assert.ok(run.id, JSON.stringify(run));
    // the first run starts Julia (pulls and compiles once): wait for it, saying why if it fails
    for (let state = ""; state !== "done"; await sleep(500)) {
      const r = (
        (await (await fetch(`${api}/runs`)).json()) as { id: string; state: string; outputs: unknown[] }[]
      ).find((x) => x.id === run.id);
      assert.ok(r, "the run is gone");
      assert.notEqual(r.state, "failed", JSON.stringify(r.outputs));
      state = r.state;
    }
    assert.equal(await until("k from Julix", () => valueOf(heard, "k"), 60_000), 2.5);
    assert.equal(valueOf(heard, "A"), "1.0 2.0; 3.0 4.0");

    // another Julix window opens now (a Start page: nothing to share) and finds the station: k stays
    const share = new Share(() => [url]);
    start = serve(null, { port: 0, share });
    await until("the other window to connect", () => share.count || undefined, 60_000);
    await sleep(5000); // the station answers a new socket's messages after its handshake (a second or two)
    assert.equal(valueOf(heard, "k"), 2.5);
    assert.equal(
      (
        (await (await fetch(`http://127.0.0.1:${port}/variables.remote`)).json()) as {
          variables: { name: string; value: unknown }[];
        }
      ).variables.find((v) => v.name === "k")?.value,
      2.5,
    );

    // a flow whose Number block reads k: what it gives is Julix's 2.5
    const graph = {
      nodes: [
        { id: "c", type: "constant", params: { value: { var: "k" } }, pos: [0, 0] },
        { id: "graph", type: "graph", params: {}, pos: [200, 0] },
      ],
      edges: [{ from: ["c", "y"], to: ["graph", "in"] }],
    };
    const from = heard.length;
    ws.send(JSON.stringify({ type: "graph.run", graph, settings: { duration: 0.1, speed: 0 } }));
    const end = await until(
      "the run to finish",
      () => heard.slice(from).find((m) => m.type === "run.finished"),
      30_000,
    );
    assert.equal(end.status, "done", JSON.stringify(heard.slice(from).filter((m) => m.type === "log")));
    const values = heard
      .slice(from)
      .flatMap((m) => (m.type === "signals" ? (m.list as Msg[]) : m.type === "signal" ? [m] : []))
      .filter((s) => s.node === "graph")
      .map((s) => s.v);
    assert.ok(values.length > 0, "the Graph got no samples");
    assert.ok(
      values.every((v) => v === 2.5),
      JSON.stringify(values),
    );

    // Julix quits: the station drops what it sent
    julix.server.close();
    await until("k to go", () => (remote(heard) && valueOf(heard, "k") === undefined ? true : undefined), 30_000);
    ws.close();
  } finally {
    julix?.server.close();
    start?.server.close();
    st.kill();
  }
});
