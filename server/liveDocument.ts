import fs from "node:fs";
import path from "node:path";
import { matchesPosition, OrderedSession, type Scope, type Batch } from "@paperboatlab/collab/core";
import { type LiveRoute, type Answer, type Adapter, STEPS } from "@paperboatlab/collab/session";
import { writeNew, writeWhole } from "@paperboatlab/ui/write-server";
import { type Folder, hashOf } from "./folder.ts";
import { readBoard, isBoardFile } from "../shared/boards.ts";
import { BOARDS, boardAdapter, boardText, isBoard, script, toBoard } from "../shared/live.ts";
import { parseToml, writeBoard } from "./boardToml.ts";

type Fields = Record<string, unknown>;
export type Broadcast = (event: Fields, except?: string) => void;
const reply = (status: number, body: Fields = {}): Answer => ({ status, body });

/** The file a grant names, where it is on disk; an Error that names the file when it can't be shared: a script outside
 *  the dot folders, or a Board in the hub's `.paperboat/julix/boards/`, and nothing else of the hub's. */
export function destination(folder: Folder, file: string) {
  const parts = file.split("/");
  // a share is always a hub's: a Board named by the place a plain folder keeps it is told where it is now
  if (file.startsWith(".julix/boards/"))
    throw new Error(
      `Invalid destination: ${file} is the old place of a Board; a Board is granted as ${BOARDS}<name>.toml`,
    );
  const board = file.startsWith(BOARDS) && parts.length === 4 && isBoardFile(parts[3].slice(0, -5));
  if (
    parts.some((p) => !p || p === ".." || p === "." || p.includes("\\")) ||
    (isBoard(file) ? !board || !file.endsWith(".toml") : !file.endsWith(".jl") || parts.some((p) => p.startsWith(".")))
  )
    throw new Error(`Invalid destination: ${file}`);
  if (!board) {
    for (let i = 1; i < parts.length; i++) {
      const dir = path.join(folder.root, ...parts.slice(0, i));
      if (fs.existsSync(path.join(dir, ".paperboat", "hub.toml"))) throw new Error(`Nested hub: ${file}`);
    }
  }
  const abs = folder.writable(file);
  if (fs.realpathSync(abs) !== abs || !fs.statSync(abs).isFile()) throw new Error(`Invalid file: ${file}`);
  return abs;
}

export function liveDocument(folder: Folder, file: string, allowed: (s: Scope) => boolean, emit: Broadcast) {
  const order = new OrderedSession<unknown>({
    workspace: folder.root,
    document: file,
    session: crypto.randomUUID(),
    allowed,
  });
  function open<S, O>(
    adapter: Adapter<S, O>,
    read: (disk: string) => S,
    serialize: (state: S) => string,
    size: (state: S) => number,
    verify?: (state: S, disk: S) => boolean,
  ) {
    const disk = () => {
      destination(folder, file);
      return folder.read(file);
    };
    let raw = disk(),
      state = read(raw),
      written = 0,
      sequence = 0;
    const head = () => ({
      path: file,
      session: order.id,
      epoch: order.epoch,
      version: order.version,
      sequence,
      saved: written === order.version,
      ...(written !== order.version && { why: "Write failed. Retry Save or download a copy." }),
    });
    const snapshot = () => ({ ...head(), text: adapter.write(state) });
    // A recovery is a separate, content-addressed copy, never a successful save.
    function keep(text: string) {
      const copy = path.join(folder.data, "recovery", hashOf(file), hashOf(text) + (isBoard(file) ? ".toml" : ".jl"));
      const content = serialize(adapter.read(text));
      try {
        writeNew(copy, content, { within: folder.root });
      } catch {
        if (fs.realpathSync(copy) !== copy) throw new Error("Recovery unavailable");
      }
      return fs.readFileSync(copy, "utf8") === content;
    }
    function refresh() {
      const next = disk();
      if (next === raw) return;
      if (written !== order.version && !keep(adapter.write(state))) throw new Error("Recovery unavailable");
      state = read(next);
      raw = next;
      order.reset();
      written = 0;
      emit({ type: "live-resync", ...snapshot() });
    }
    function persist() {
      if (written === order.version) return;
      try {
        const text = serialize(state),
          abs = destination(folder, file);
        writeWhole(abs, text, {
          within: folder.root,
          check: () => {
            if (disk() !== raw) throw new Error("Replaced");
          },
        });
        raw = text;
        const stored = disk();
        if (stored !== text || (verify && !verify(state, read(stored)))) throw new Error("Replaced during write");
        written = order.version;
      } catch {
        try {
          keep(adapter.write(state));
        } catch {
          /* Keep the draft in memory and leave Save available. */
        }
      }
      sequence++;
      emit({ type: written === order.version ? "live-saved" : "live-held", ...head() });
    }
    function handle(scope: Scope, route: LiveRoute, b: Fields): Answer {
      if (!order.permits(scope)) return reply(403);
      if (route === "leave" && !b.flush) return reply(200);
      try {
        if (route === "keep" && typeof b.text === "string") return reply(200, { kept: keep(b.text) });
        refresh();
      } catch {
        return reply(409, { busy: true });
      }
      if (route === "join") return reply(200, { ...snapshot(), receipt: order.receipt(scope) });
      if (b.session !== order.id) return reply(409);
      if (route === "save" || route === "leave") {
        if (!matchesPosition(order.position, b)) return reply(409);
        persist();
        return reply(200, head());
      }
      if (route !== "steps" || !Array.isArray(b.steps) || b.steps.length > STEPS) return reply(400);
      let result: ReturnType<typeof order.submit>;
      try {
        result = order.submit(scope, b as Batch<unknown>, (steps) => {
          const ops = steps.map((v) => adapter.decode(v));
          const next = adapter.applyBatch
            ? adapter.applyBatch(state, ops, "peer")
            : ops.reduce((s, o) => adapter.apply(s, o, "peer"), state);
          const text = serialize(next);
          if (text.includes("\0") || Buffer.byteLength(text) > 8 << 20 || Buffer.from(text).toString() !== text)
            throw new RangeError();
          state = next;
          return true;
        });
      } catch {
        return reply(422);
      }
      switch (result.kind) {
        case "accepted":
          emit({ type: "live-steps", ...head(), from: result.from, steps: b.steps }, scope.window);
          persist();
          return reply(200, { ...order.position, version: result.version });
        case "duplicate":
        case "current":
          return reply(200, { ...order.position, version: result.version });
        case "behind":
          return reply(409, result);
        case "resync":
          return reply(409, { resync: true, ...snapshot() });
        default:
          return reply(409);
      }
    }
    return { order, handle, refresh, head, size: () => size(state), content: () => serialize(state) };
  }
  return isBoard(file)
    ? open(
        boardAdapter,
        (raw) => boardAdapter.read(boardText(readBoard(parseToml(raw)))),
        (s) => writeBoard(toBoard(s)),
        () => 0,
      )
    : open(
        script,
        script.read,
        script.write,
        (s) => s.editor.doc.length,
        (state, stored) =>
          state.bom === stored.bom &&
          state.editor.doc.eq(stored.editor.doc) &&
          script.write(stored) === script.write(state),
      );
}
