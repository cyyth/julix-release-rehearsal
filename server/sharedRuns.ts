import { createHash } from "node:crypto";
import { isNum, type Num } from "../shared/numbers.ts";
import { isSeriesEdit } from "../shared/series.ts";
import fs from "node:fs";
import type { Control } from "./control.ts";
import type { Folder } from "./folder.ts";
import { JuliaSession } from "./session.ts";
import { cellAt } from "../shared/cells.ts";
import { isBoard } from "../shared/live.ts";
import type { liveDocument } from "./liveDocument.ts";
import type { Access } from "./shared.ts";
import type { Run, Values, Output } from "../shared/types.ts";

type Ticket = { variable?: string; actor: string; request: string; version: number; run: Run; cancelled: boolean };

// Create a scalar only if the binding is still absent when this ticket reaches Julia.
// Keep the name as data, and never interpolate a client expression.
function creation(name: unknown, value: unknown) {
  if (
    typeof name !== "string" ||
    name === "ans" ||
    !/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name) ||
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    (Number.isInteger(value) && !Number.isSafeInteger(value))
  )
    return;
  return {
    name,
    code: `let key = Symbol("${name}")
    Meta.parse("${name}") === key || error("Invalid variable name")
    isdefined(@__MODULE__, key) && error("Variable already defined")
    Core.eval(@__MODULE__, Expr(:(=), key, ${value}))
  end;`,
  };
}

// Keep Console ordering and types. The queue is resent on every update, so
// bound each transcript and omit traceback paths and non-text result payloads.
export function sharedOutputs(outputs: Output[]): Output[] {
  const view: Output[] = [];
  let remaining = 64000;
  // Work backwards so a long printout cannot hide the final result or error.
  for (let i = outputs.length - 1; i >= 0; i--) {
    const o = outputs[i];
    if (o.type === "figure") {
      view.push({ type: "figure", n: o.n, mime: o.mime });
      continue;
    }
    const text = o.type === "stream" ? o.text : o.type === "result" ? (o.data["text/plain"] ?? "") : o.error.message;
    const clipped = text.slice(Math.max(0, text.length - Math.max(remaining, 0)));
    if (clipped || o.type === "error") {
      if (o.type === "stream") view.push({ type: "stream", name: o.name, text: clipped });
      else if (o.type === "result") view.push({ type: "result", data: { "text/plain": clipped } });
      else view.push({ type: "error", error: { type: o.error.type, message: clipped } });
    }
    if (remaining >= 0 && text.length > remaining)
      view.push({ type: "stream", name: "stderr", text: "Shared output truncated." });
    remaining -= text.length;
  }
  return view.reverse();
}

// The host explicitly grants access to the whole Julia workspace separately from editing.
// One runtime and replay ledger per mounted folder. Never evict a nonce and then run it again.
export function sharedRuns(folder: Folder, control: Control, notify: () => void) {
  let generation = crypto.randomUUID();
  const runtime = new JuliaSession(
    folder,
    control,
    (event) => {
      if (event.type === "variables") generation = crypto.randomUUID();
      // An idle run enters execute on the next microtask. Publish its actual
      // state at the end of the turn so it never flashes a false queue entry.
      if (event.type === "run" && event.run.state === "queued") setImmediate(notify);
      else if (event.type === "run" || event.type === "variables" || event.type === "session") queueMicrotask(notify);
    },
    { installedOnly: true },
  );
  const orders = new Map<string, Ticket>();
  const receipts = new Map<string, string>();
  const requested = new WeakSet<Run>();
  function state(ticket: Ticket) {
    const { run } = ticket;
    if (ticket.cancelled) return "cancelled";
    if (requested.has(run)) {
      if (run.state === "running") return "cancelling";
      if (
        run.state === "failed" &&
        run.outputs.some((o) => o.type === "error" && o.error.type === "InterruptException")
      )
        return "cancelled";
    }
    return run.state;
  }
  let stopped = false;
  function list(user: Access) {
    let completed = 0;
    const runs = [...orders.values()]
      .reverse()
      .filter((t) => user.files.includes(t.run.source))
      .filter((t) => t.run.state === "queued" || t.run.state === "running" || ++completed <= 20)
      .reverse()
      .map((t) => ({
        id: t.run.id,
        started: t.run.started,
        ms: t.run.ms,
        variable: t.variable,
        path: t.run.source,
        kind: t.run.kind,
        line: t.run.line,
        version: t.version,
        mine: user.session === t.actor,
        request: user.session === t.actor ? t.request : undefined,
        state: state(t),
        cancellable: !t.cancelled && !requested.has(t.run) && (t.run.state === "queued" || runtime.evaluating(t.run)),
        outputs: sharedOutputs(t.run.outputs),
      }));
    const session = {
      state: runtime.state,
      failed: runtime.state === "stopped" && !!runtime.error,
      ...(runtime.state === "starting" && runtime.step ? { detail: runtime.step } : {}),
      ...runtime.runtimeInfo,
    };
    return { runs, variables: runtime.variables, session };
  }
  function submit(
    who: () => Access | undefined,
    doc: ReturnType<typeof liveDocument>,
    b: Record<string, unknown>,
    variable = false,
    segment = false,
  ) {
    const user = who(),
      path = doc.head().path,
      request = b.request;
    if (!user?.execute || !user.files.includes(path) || isBoard(path)) return 403;
    if (typeof request !== "string" || !/^[a-f0-9-]{36}$/.test(request)) return 400;
    const actor = user.session,
      key = JSON.stringify([actor, request]),
      prior = receipts.get(key);
    const add = variable ? creation(b.name, b.value) : undefined;
    if (variable && !add) return 400;
    const kind = segment ? b.kind : add ? "console" : "file";
    const line = segment ? b.line : 1;
    if (segment && kind !== "cell" && kind !== "line") return 400;
    if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) return 400;
    const revision = JSON.stringify([path, b.session, b.epoch, b.version, add?.code, kind, line, b.offset, b.length]);
    if (prior) return prior === revision ? 200 : 409;
    if (receipts.size >= 10000) return 429;
    if (orders.size >= 100) {
      const ended = [...orders].find(([, t]) => t.run.state === "done" || t.run.state === "failed");
      if (!ended) return 429;
      orders.delete(ended[0]);
    }
    doc.refresh();
    const head = doc.head();
    if (!head.saved || head.session !== b.session || head.epoch !== b.epoch || head.version !== b.version) return 409;
    // Resolve ranges against the acknowledged script. No client-supplied
    // Julia source is accepted by the execution endpoint.
    let code = add?.code ?? doc.content();
    if (segment) {
      const text = code.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
      if (kind === "cell") {
        const cell = cellAt(text, line);
        if (!cell || cell.cell.from !== line || cell.code.length !== b.length) return 409;
        code = cell.code;
      } else {
        const { offset, length } = b;
        if (
          typeof offset !== "number" ||
          typeof length !== "number" ||
          !Number.isSafeInteger(offset) ||
          !Number.isSafeInteger(length) ||
          offset < 0 ||
          length < 0 ||
          offset + length > text.length ||
          text.slice(0, offset).split("\n").length !== line
        )
          return 400;
        code = text.slice(offset, offset + length);
      }
    }
    const permit = () => {
      const current = who();
      return (
        !stopped &&
        !orders.get(key)?.cancelled &&
        current?.session === actor &&
        !!current.execute &&
        current.files.includes(path)
      );
    };
    const run = runtime.run(
      segment ? (kind === "cell" ? "cell" : "line") : add ? "console" : "file",
      path,
      code.replace(/^\ufeff/, ""),
      line,
      undefined,
      permit,
    );
    receipts.set(key, revision);
    orders.set(key, { variable: add?.name, run, actor, request, version: head.version, cancelled: false });
    return 200;
  }
  type Reply = { status: number; stamp?: string; value?: Values | null };
  const edits = new Map<string, { signature: string; reply: Promise<Reply> }>();
  async function values(
    who: () => Access | undefined,
    path: string,
    b: Record<string, unknown>,
    write: boolean,
  ): Promise<Reply> {
    const actor = who()?.session;
    const permit = () => {
      const u = who();
      return !stopped && !!u?.execute && u.session === actor && u.files.includes(path);
    };
    if (!permit()) return { status: 403 };
    const { name, request, stamp, patch, value } = b;
    if (typeof name !== "string" || name === "ans" || !/^[\p{L}_][\p{L}\p{M}\p{N}_!]*$/u.test(name))
      return { status: 400 };
    const apply = () =>
      runtime
        .withVariable<Reply>(name, permit, async (editor) => {
          const snapshot = async () => {
            const value = await editor.read();
            return { value, stamp: hash([generation, name, value]) };
          };
          const current = await snapshot();
          if (!write) return { status: 200, ...current };
          if (!permit()) return { status: 403 };
          if (!current.value || stamp !== current.stamp) return { status: 409 };
          if (current.value.kind === "series") {
            const s = current.value;
            if (
              !s.meta ||
              !isSeriesEdit(patch) ||
              value !== undefined ||
              ("cells" in patch && patch.cells.some(([row, col]) => row > s.t.length || col > s.channels.length))
            )
              return { status: 400 };
            await editor.series(patch);
          } else {
            if (patch !== undefined || !numeric(value)) return { status: 400 };
            await editor.set(value);
          }
          return { status: 200, stamp: (await snapshot()).stamp };
        })
        .catch(() => ({ status: permit() ? 422 : 403 }));
    if (!write) return apply();
    if (typeof request !== "string" || !/^[a-f0-9-]{36}$/.test(request) || typeof stamp !== "string")
      return { status: 400 };
    const key = JSON.stringify([actor, request]);
    const signature = hash({ path, name, stamp, patch, value });
    const previous = edits.get(key);
    if (previous) return previous.signature === signature ? previous.reply : { status: 409 };
    if (receipts.has(key)) return { status: 409 };
    if (receipts.size >= 10000) return { status: 429 };
    receipts.set(key, signature);
    const reply = apply();
    edits.set(key, { signature, reply });
    return reply;
  }
  function cancel(user: Access, id: unknown) {
    const ticket = [...orders.values()].find((t) => t.run.id === id && t.actor === user.session);
    if (!user.execute || !ticket || !user.files.includes(ticket.run.source)) return 403;
    if (ticket.run.state === "done" || ticket.run.state === "failed") return 409;
    if (ticket.cancelled || requested.has(ticket.run)) return 200;
    if (ticket.run.state === "queued") ticket.cancelled = true;
    else if (runtime.interruptEvaluation(ticket.run)) requested.add(ticket.run);
    else return 409;
    notify();
    return 200;
  }
  function figure(user: Access, run: string, n: number) {
    const t = [...orders.values()].find((t) => t.run.id === run);
    if (!user.execute || !t || !user.files.includes(t.run.source)) return;
    if (!t.run.outputs.some((o) => o.type === "figure" && o.n === n)) return;
    const file = runtime.figures.file(run, n);
    if (fs.realpathSync(file) !== file) return;
    return file;
  }
  return {
    start: () => runtime.start(),
    figure,
    values,
    list,
    submit,
    cancel,
    close: () => {
      stopped = true;
      runtime.close();
    },
  };
}

function hash(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}
function numeric(value: unknown): value is Num | Num[] | Num[][] {
  const cell = (x: unknown) => x !== null && isNum(x);
  if (!Array.isArray(value)) return cell(value);
  if (!value.length) return false;
  const first = value[0];
  return Array.isArray(first)
    ? value.length <= 400 &&
        first.length > 0 &&
        first.length <= 400 &&
        value.every((row) => Array.isArray(row) && row.length === first.length && row.every(cell))
    : value.length <= 100000 && value.every(cell);
}
