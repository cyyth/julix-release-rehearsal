import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ChangeSet } from "@codemirror/state";
import { DocumentSession, type Answer } from "@paperboatlab/collab/session";
import { script } from "../shared/live.ts";

type Fields = Record<string, unknown>;

// Register real streams but drop their notices. The rejoin is the only evidence
// this client gets of the peer's write while its first Save reply is in transit.
export async function heldReply(url: string, cookies: string[], root: string, file: string, oldSuccess: boolean) {
  const streams = new AbortController();
  const target = path.join(root, file);
  async function open(cookie: string) {
    const headers = { cookie, origin: new URL(url).origin };
    const window = crypto.randomUUID();
    const { actor } = (await (await fetch(`${url}access`, { headers })).json()) as { actor?: string };
    const register = async () => {
      const query = new URLSearchParams({ window, ...(actor && { actor }) });
      const response = await fetch(`${url}events?${query}`, { headers, signal: streams.signal });
      assert.equal(response.status, 200);
      // Drain the stream like EventSource but intentionally ignore notices.
      // An unread response may be collected and unregister this window.
      const reader = response.body!.getReader();
      void (async () => {
        while (!(await reader.read()).done) {
          /* notices intentionally lost */
        }
      })().catch(() => {});
      return reader;
    };
    let stream = await register();
    return {
      window,
      async reconnect() {
        await stream.cancel();
        stream = await register();
      },
      async request(route: string, body: Fields = {}): Promise<Answer> {
        const response = await fetch(url + route, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...body, path: file, window }),
        });
        return { status: response.status, body: (await response.json()) as Fields };
      },
    };
  }
  async function until(done: () => boolean) {
    for (let i = 0; !done(); i++) {
      assert.ok(i < 500, "Timed out waiting for shared write status");
      await delay(10);
    }
  }
  try {
    const [first, peer] = await Promise.all(cookies.map(open));
    const disk = () => fs.readFileSync(target, "utf8");
    const start = disk(),
      draft = start.replace("=", "==");
    const base = await peer.request("join");
    assert.equal(base.status, 200);
    const original = script.read(start).editor.doc;
    if (!oldSuccess) fs.chmodSync(target, 0o444);
    const accepted = await peer.request("steps", {
      ...base.body,
      steps: [ChangeSet.of({ from: original.toString().indexOf("="), insert: "=" }, original.length).toJSON()],
    });
    assert.equal(accepted.status, 200);
    const position = accepted.body!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let delayed: Answer | undefined;
    const leaves: Fields[] = [];
    const client = new DocumentSession(
      {
        window: first.window,
        path: file,
        text: "",
        connected: () => true,
        async ask(route, body) {
          const result = await first.request(route, body);
          if (route === "save" && !delayed) {
            delayed = result;
            await gate;
          }
          if (route === "leave") leaves.push(body);
          return result;
        },
      },
      script,
    );
    client.start();
    await until(() => client.status().joined && client.status().head === (oldSuccess ? "saved" : "not saved"));
    const pending = client.save();
    await until(() => !!delayed);
    assert.equal(delayed?.status, 200, delayed?.body?.missingWindow ? "Window registration lost" : "Stale position");
    assert.equal(delayed?.body?.saved, oldSuccess);
    for (const key of ["session", "epoch", "version"]) assert.equal(delayed?.body?.[key], position[key]);
    client.away();
    fs.chmodSync(target, oldSuccess ? 0o444 : 0o644);
    const current = oldSuccess
      ? await peer.request("steps", {
          ...position,
          steps: [ChangeSet.of({ from: 0, insert: "next" }, original.length + 1).toJSON()],
        })
      : await peer.request("save", position);
    assert.equal(current.status, 200);
    assert.equal(current.body?.session, position.session);
    assert.equal(current.body?.epoch, position.epoch);
    assert.equal(current.body?.version, Number(position.version) + Number(oldSuccess));
    await first.reconnect();
    client.again();
    const expected = oldSuccess ? "not saved" : "saved";
    await until(() => client.version === current.body?.version && client.status().head === expected);
    release();
    assert.equal((await pending).saved, !oldSuccess);
    assert.equal(client.status().head, expected);
    assert.equal(disk(), draft);
    const text = oldSuccess ? draft.replace(/^(\uFEFF?)/, "$1next") : draft;
    assert.equal(client.text, text);
    const recovery = path.join(root, ".paperboat", "julix", "recovery");
    assert.ok(
      fs
        .readdirSync(recovery, { recursive: true, encoding: "utf8" })
        .some((n) => n.endsWith(".jl") && fs.readFileSync(path.join(recovery, n), "utf8") === text),
    );
    await client.part();
    if (oldSuccess) {
      assert.equal(leaves.length, 0);
      assert.equal(client.status().head, "not saved");
      fs.chmodSync(target, 0o644);
      assert.equal((await client.save()).saved, true);
      await client.part();
    }
    assert.equal(leaves.length, 1);
    assert.equal(leaves[0].flush, false);
    assert.equal(client.status().head, "saved");
    assert.equal(disk(), text);
    const fresh = await open(cookies[0]);
    const reopened = await fresh.request("join");
    assert.equal(reopened.body?.saved, true);
    assert.equal(reopened.body?.text, text);
    assert.equal(disk(), text);
  } finally {
    streams.abort();
    fs.chmodSync(target, 0o644);
  }
}
