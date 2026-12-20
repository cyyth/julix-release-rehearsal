import fs from "node:fs";
import type { Control } from "./control.ts";
import type { Folder } from "./folder.ts";
import { JuliaSession } from "./session.ts";
import { isBoard } from "../shared/live.ts";
import type { liveDocument } from "./liveDocument.ts";
import type { Access } from "./shared.ts";
import type { Run } from "../shared/types.ts";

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

// The host explicitly grants access to the whole Julia workspace separately from editing.
// One runtime and replay ledger per mounted folder. Never evict a nonce and then run it again.
export function sharedRuns(folder: Folder, control: Control, notify: () => void) {
  const runtime = new JuliaSession(
    folder,
    control,
    (event) => {
      if (event.type === "run" || event.type === "variables") queueMicrotask(notify);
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
        version: t.version,
        mine: user.session === t.actor,
        request: user.session === t.actor ? t.request : undefined,
        state: state(t),
        cancellable: !t.cancelled && !requested.has(t.run) && (t.run.state === "queued" || runtime.evaluating(t.run)),
        figures: t.run.outputs.flatMap((o) => (o.type === "figure" ? [{ n: o.n, mime: o.mime }] : [])),
        output: t.run.outputs
          .map((o) =>
            o.type === "stream"
              ? o.text
              : o.type === "result"
                ? o.data["text/plain"]
                : o.type === "error"
                  ? o.error.message
                  : "",
          )
          .join("")
          .slice(-2000),
      }));
    return { runs, variables: runtime.variables };
  }
  function submit(
    who: () => Access | undefined,
    doc: ReturnType<typeof liveDocument>,
    b: Record<string, unknown>,
    variable = false,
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
    const revision = JSON.stringify([path, b.session, b.epoch, b.version, add?.code]);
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
    const code = add?.code ?? doc.content();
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
    const run = runtime.run(add ? "console" : "file", path, code.replace(/^\ufeff/, ""), 1, undefined, permit);
    receipts.set(key, revision);
    orders.set(key, { variable: add?.name, run, actor, request, version: head.version, cancelled: false });
    return 200;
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
    figure,
    list,
    submit,
    cancel,
    close: () => {
      stopped = true;
      runtime.close();
    },
  };
}
