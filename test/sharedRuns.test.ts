import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Folder } from "../server/folder.ts";
import { Control } from "../server/control.ts";
import { JuliaSession } from "../server/session.ts";
import { RuntimeError } from "../server/runtime.ts";
import { sharedOutputs, sharedRuns } from "../server/sharedRuns.ts";
import { liveDocument } from "../server/liveDocument.ts";

test("shared Console preserves long text, plot order and errors without host details", () => {
  const text = "a".repeat(3000);
  assert.deepEqual(
    sharedOutputs([
      { type: "stream", name: "stdout", text },
      { type: "figure", n: 1, mime: "image/png" },
      { type: "result", data: { "text/plain": "42", "text/html": "private" } },
      { type: "error", error: { type: "ArgumentError", message: "bad", traceback: "private" } },
    ]),
    [
      { type: "stream", name: "stdout", text },
      { type: "figure", n: 1, mime: "image/png" },
      { type: "result", data: { "text/plain": "42" } },
      { type: "error", error: { type: "ArgumentError", message: "bad" } },
    ],
  );
  assert.deepEqual(sharedOutputs([{ type: "stream", name: "stdout", text: "x".repeat(70000) }]).at(0), {
    type: "stream",
    name: "stderr",
    text: "Shared output truncated.",
  });
});

function fixture(t: TestContext) {
  const folder = new Folder(fs.mkdtempSync(path.join(os.tmpdir(), "tickets-")), { hub: true });
  t.after(() => fs.rmSync(folder.root, { recursive: true, force: true }));
  folder.create("a.jl", "a = 1");
  return folder;
}

function queue(t: TestContext) {
  const folder = fixture(t);
  const control = new Control();
  const interrupts = t.mock.method(control, "call", async () => ({}));
  const user = { session: crypto.randomUUID(), execute: true, name: "Sam", color: 1, files: ["a.jl"] };
  const doc = liveDocument(
    folder,
    "a.jl",
    () => true,
    () => {},
  );
  const q = sharedRuns(folder, control, () => {});
  const submit = () =>
    assert.equal(
      q.submit(() => user, doc, { ...doc.head(), request: crypto.randomUUID() }),
      200,
    );
  const list = () => q.list(user).runs;
  return { submit, list, user, q, cancel: (id: string) => q.cancel(user, id), interrupts };
}
function latch() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}
async function until(done: () => boolean) {
  for (let i = 0; !done(); i++) {
    assert.ok(i < 500);
    await delay(5);
  }
}

test("shared startup exposes safe progress and can retry after a failed start", async (t) => {
  const folder = fixture(t);
  const control = new Control();
  const user = { session: crypto.randomUUID(), execute: true, name: "Sam", color: 1, files: ["a.jl"] };
  let q!: ReturnType<typeof sharedRuns>;
  let attempts = 0;
  const notices: Array<ReturnType<ReturnType<typeof sharedRuns>["list"]>> = [];
  t.mock.method(
    JuliaSession.prototype as unknown as { open: () => unknown },
    "open",
    async function (this: JuliaSession) {
      attempts++;
      this.state = "starting";
      this.step = "Precompiling";
      q && notices.push(q.list(user));
      await Promise.resolve();
      if (attempts === 1) {
        this.error = "sensitive startup details";
        this.state = "stopped";
        this.step = undefined;
        q && notices.push(q.list(user));
        throw new Error("sensitive startup details");
      }
      this.error = undefined;
      this.runtimeInfo = { version: "1.11.9", backend: "podman" };
      this.state = "running";
      this.step = undefined;
      q && notices.push(q.list(user));
      return { source: "a.jl", lease: { id: "test-lease" }, rt: { request: async () => ({}) } };
    },
  );
  q = sharedRuns(folder, control, () => {});

  q.start();
  await until(() => q.list(user).session.failed);
  assert.deepEqual(q.list(user).session, { state: "stopped", failed: true });
  assert.deepEqual(notices[0].session, { state: "starting", failed: false, detail: "Precompiling" });

  q.start();
  await until(() => q.list(user).session.state === "running");
  assert.equal(attempts, 2);
  assert.deepEqual(q.list(user).session, {
    state: "running",
    failed: false,
    version: "1.11.9",
    backend: "podman",
  });
  q.close();
});

test("an idle shared run skips a false queue notification", async (t) => {
  const folder = fixture(t);
  const control = new Control();
  const user = { session: crypto.randomUUID(), execute: true, name: "Sam", color: 1, files: ["a.jl"] };
  const doc = liveDocument(
    folder,
    "a.jl",
    () => true,
    () => {},
  );
  let q: ReturnType<typeof sharedRuns>;
  const snapshots: string[][] = [];
  q = sharedRuns(folder, control, () => snapshots.push(q.list(user).runs.map((run) => run.state)));
  t.mock.method(JuliaSession.prototype as unknown as { open: () => unknown }, "open", async () => ({
    source: "a.jl",
    lease: { id: "lease" },
    rt: { request: async () => ({}) },
  }));
  assert.equal(
    q.submit(() => user, doc, { ...doc.head(), request: crypto.randomUUID() }),
    200,
  );
  await until(() => q.list(user).runs[0]?.state === "done");
  await delay(5);
  assert.ok(
    snapshots.every((states) => !states.includes("queued")),
    JSON.stringify(snapshots),
  );
  q.close();
});

test("shared runs keep FIFO order and only their owner can cancel queued work", async (t) => {
  const folder = fixture(t);
  const control = new Control();
  const firstUser = { session: crypto.randomUUID(), execute: true, name: "Sam", color: 1, files: ["a.jl"] };
  const secondUser = { session: crypto.randomUUID(), execute: true, name: "Rae", color: 2, files: ["a.jl"] };
  const doc = liveDocument(
    folder,
    "a.jl",
    () => true,
    () => {},
  );
  const firstStarted = latch();
  const releaseFirst = latch();
  let evaluated = 0;
  const q = sharedRuns(folder, control, () => {});
  t.mock.method(JuliaSession.prototype as unknown as { open: () => unknown }, "open", async () => ({
    source: "a.jl",
    lease: { id: "lease" },
    rt: {
      request: async () => {
        evaluated++;
        if (evaluated === 1) {
          firstStarted.release();
          await releaseFirst.wait;
        }
        return {};
      },
    },
  }));
  assert.equal(
    q.submit(() => firstUser, doc, { ...doc.head(), request: crypto.randomUUID() }),
    200,
  );
  await firstStarted.wait;
  assert.equal(
    q.submit(() => secondUser, doc, { ...doc.head(), request: crypto.randomUUID() }),
    200,
  );
  const pending = q.list(firstUser).runs;
  assert.deepEqual(
    pending.map((run) => run.state),
    ["running", "queued"],
  );
  assert.equal(q.cancel(firstUser, pending[1].id), 403);
  assert.equal(q.cancel(secondUser, pending[1].id), 200);
  assert.equal(q.list(firstUser).runs[1].state, "cancelled");
  releaseFirst.release();
  await until(() => q.list(firstUser).runs.every((run) => run.state === "done" || run.state === "cancelled"));
  assert.deepEqual(
    q.list(firstUser).runs.map((run) => run.state),
    ["done", "cancelled"],
  );
  assert.equal(evaluated, 1);
  q.close();
});

for (const result of ["done", "cancelled", "failed"])
  test(`an interrupt request preserves the evaluation result: ${result}`, async (t) => {
    const gate = latch(),
      started = latch();
    const { submit, list, cancel, interrupts } = queue(t);
    const request = async () => {
      started.release();
      await gate.wait;
      if (result === "cancelled") throw new RuntimeError({ type: "InterruptException", message: "interrupted" });
      if (result === "failed") throw new RuntimeError({ type: "ErrorException", message: "failed" });
      return {};
    };
    t.mock.method(JuliaSession.prototype as unknown as { open: () => unknown }, "open", async () => ({
      source: "a.jl",
      lease: { id: "lease" },
      rt: { request },
    }));
    submit();
    await started.wait;
    const id = list()[0].id;
    assert.equal(cancel(id), 200);
    assert.equal(cancel(id), 200);
    assert.equal(list()[0].state, "cancelling");
    assert.equal(interrupts.mock.callCount(), 1);
    gate.release();
    await until(() => list()[0].state === result);
    assert.equal(cancel(id), 409);
  });

test("slow variable refresh cannot interrupt completed code or lose the following run", async (t) => {
  const { submit, list, cancel, interrupts } = queue(t);
  const gate = latch(),
    refreshing = latch();
  let count = 0;
  t.mock.method(JuliaSession.prototype as unknown as { open: () => unknown }, "open", async () => ({
    source: "a.jl",
    lease: { id: "lease" },
    rt: {
      request: async () => {
        count++;
        return {};
      },
    },
  }));
  t.mock.method(JuliaSession.prototype, "refreshVariables", async () => {
    refreshing.release();
    await gate.wait;
  });
  const restart = t.mock.method(JuliaSession.prototype, "restart");
  submit();
  await refreshing.wait;
  submit();
  const id = list()[0].id;
  assert.equal(cancel(id), 409);
  assert.equal(interrupts.mock.callCount(), 0);
  await delay(3100);
  assert.equal(restart.mock.callCount(), 0);
  gate.release();
  await until(() => list().every((r) => r.state === "done"));
  assert.equal(count, 2);
});

test("all active tickets remain reachable beyond twenty, with a separate history cap", async (t) => {
  const { submit, list, cancel } = queue(t);
  const gate = latch(),
    started = latch();
  t.mock.method(JuliaSession.prototype as unknown as { open: () => unknown }, "open", async () => ({
    source: "a.jl",
    lease: { id: "lease" },
    rt: {
      request: async () => {
        started.release();
        await gate.wait;
        return {};
      },
    },
  }));
  submit();
  await started.wait;
  const id = list()[0].id;
  for (let i = 0; i < 21; i++) submit();
  assert.equal(list().length, 22);
  assert.equal(list()[0].id, id);
  assert.equal(cancel(list()[1].id), 200);
  assert.equal(list()[1].state, "cancelled");
  gate.release();
  await until(() => list().every((r) => r.state === "done"));
  assert.equal(list().length, 20);
});

test("same-second desktop and shared figures and records survive reopening", async (t) => {
  const folder = fixture(t);
  const child = `
 import {mock} from "node:test";
 import {Folder} from "./server/folder.ts";
 import {Control} from "./server/control.ts";
 import {JuliaSession} from "./server/session.ts";
 mock.timers.enable({apis:["Date"],now:1700000000000});
 const [root,kind,mime]=process.argv.slice(1);
 const s=new JuliaSession(new Folder(root,{hub:true}),new Control(),()=>{});
 s.open=async()=>({source:"a.jl",lease:{},rt:{request:async()=>({data:{[mime]:kind}})}});
 const run=s.run("file","a.jl",kind,1,undefined,kind==="desktop"?undefined:()=>true);
 await s.queue;
 console.log(run.id);
 `;
  const reopened = new JuliaSession(folder, new Control(), () => {}).figures;
  for (const mime of ["image/svg+xml", "image/png"]) {
    const ids = await Promise.all(
      ["desktop", "shared"].map(async (kind) =>
        (
          await promisify(execFile)(process.execPath, [
            "--input-type=module",
            "-e",
            child,
            folder.root,
            kind,
            kind === "desktop" ? "image/svg+xml" : mime,
          ])
        ).stdout.trim(),
      ),
    );
    assert.notEqual(ids[0], ids[1]);
    for (const [index, kind] of ["desktop", "shared"].entries()) {
      const id = ids[index];
      const file = reopened.file(id, 1);
      assert.equal(
        fs.readFileSync(file, "utf8"),
        kind === "shared" && mime === "image/png" ? Buffer.from(kind, "base64").toString() : kind,
      );
      assert.equal(JSON.parse(fs.readFileSync(path.join(reopened.dir(id), "run.json"), "utf8")).code, kind);
    }
  }
});

test("variable writes recheck the grant and snapshot inside the run queue, including concurrent retries", async (t) => {
  const { user, q, submit, list } = queue(t);
  const gate = latch(),
    started = latch();
  let hold = false,
    writes = 0;
  const session = {
    source: "a.jl",
    lease: { id: "lease" },
    rt: {
      async request(op: string, args: { cell: string }, note: (e: object) => void) {
        if (op === "variables") return [{ name: "a", type: "Int64", summary: "1" }];
        if (args.cell === "julix: workspace") {
          if (hold) {
            started.release();
            await gate.wait;
          }
          note({ type: "stream", text: "s1" });
        }
        if (args.cell === "julix: variable editor") writes++;
        return {};
      },
    },
  };
  t.mock.method(
    JuliaSession.prototype as unknown as { open: () => unknown },
    "open",
    async function (this: JuliaSession) {
      Object.assign(this, { session: Promise.resolve(session) });
      return session;
    },
  );
  submit();
  await until(() => list()[0]?.state === "done");
  const read = () => q.values(() => user, "a.jl", { name: "a" }, false);
  const write = (body: object) => q.values(() => user, "a.jl", { name: "a", ...body }, true);
  const { stamp } = await read();
  const first = { request: crypto.randomUUID(), value: 1, stamp };
  const [one, two] = await Promise.all([write(first), write(first)]);
  assert.deepEqual(one, two);
  assert.equal(one.status, 200);
  assert.equal(writes, 1);
  assert.equal((await write({ ...first, value: 4 })).status, 409);
  assert.equal((await write({ ...first, request: crypto.randomUUID() })).status, 409);
  for (const value of ["0;error()", [[1], [1, 2]], ["text"], [1, [1]], null]) {
    assert.equal((await write({ value, stamp: one.stamp, request: crypto.randomUUID() })).status, 400);
  }
  hold = true;
  const revoked = write({ value: 2, stamp: one.stamp, request: crypto.randomUUID() });
  await started.wait;
  user.execute = false;
  gate.release();
  assert.equal((await revoked).status, 403);
  assert.equal((await read()).status, 403);
  assert.equal(writes, 1);
  user.execute = true;
  assert.equal((await read()).status, 200);
});
