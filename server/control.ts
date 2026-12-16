// Copied from Malachite (server/control.ts); moves to a shared package when a third app needs it.
// paperboat-control/0 (paperboat/docs/control.md): one JSON object per line to paperboatd over its Unix
// socket. Started on demand, as the CLI does: paperboatd beside `paperboat` on PATH, or $PAPERBOATD.
// A lease belongs to the connection that acquired it, so Julix keeps one connection for its life.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { paperboatHome } from "./store.ts";
import { say, type MessageId, type Said } from "../shared/messages.ts";

export type Lease = {
  id: string;
  runtime: string;
  mode: string;
  owner: string;
  backend: string;
  state: "starting" | "running" | "idle" | "exited" | "failed";
  error?: string;
  ipc: string;
  digest?: string;
  verified?: string;
  uptime_s?: number;
  idle_s?: number;
  project?: string;
  /** The project can be read but not written (paperboat#85, v0.2.0-beta.9): asked for an example's. */
  readonly?: boolean;
  work?: string;
};
/** paperboatd's absence or failure, as a catalogue message (shared/messages.ts). */
export class ControlError extends Error {
  readonly id: MessageId;
  constructor(said: Said) {
    super(said.title);
    this.id = said.id;
  }
}

export function socketPath(env = process.env): string {
  return path.join(runtimeDir(env), "control.sock");
}

/** paperboat's runtime dir, as paperboat/src/lib/paths.cpp resolves it (an empty variable counts as unset). */
export function runtimeDir(env = process.env): string {
  if (env.PAPERBOAT_RUNTIME_DIR) return env.PAPERBOAT_RUNTIME_DIR;
  if (process.platform === "win32") return path.join(paperboatHome(env), "run");
  return env.XDG_RUNTIME_DIR
    ? path.join(env.XDG_RUNTIME_DIR, "paperboat")
    : path.join(os.tmpdir(), `paperboat-${process.getuid?.() ?? 0}`);
}

function daemonPath(env = process.env): string | null {
  if (env.PAPERBOATD) return env.PAPERBOATD;
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    const p = path.join(dir, "paperboatd");
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Paperboat's version for About (`paperboatd --version`, without starting it); null when it isn't installed. */
export function paperboatVersion(): Promise<string | null> {
  const d = daemonPath();
  return new Promise((resolve) => {
    if (!d) return resolve(null);
    execFile(d, ["--version"], { timeout: 5000 }, (err, out) =>
      resolve(err ? null : out.trim().split(/\s+/).pop() || null),
    );
  });
}

const connect = (sock: string) =>
  new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect(sock);
    s.once("connect", () => {
      s.off("error", reject);
      resolve(s);
    });
    s.once("error", reject);
  });

export class Control {
  private sock?: net.Socket;
  private buf = "";
  private next = 1;
  // biome-ignore lint/suspicious/noExplicitAny: a reply is whatever the op answers; `call<T>` names it for the caller
  private wait = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();
  private opening?: Promise<void>;
  onEvent: (e: Record<string, unknown>) => void = () => {};
  onClose: () => void = () => {};
  /** How many times the connection to paperboatd has closed: what it said before the last close may no longer hold. */
  closes = 0;

  private path: string;
  private autostart: boolean;
  constructor(sock = socketPath(), autostart = true) {
    this.path = sock;
    this.autostart = autostart;
  }

  get connected() {
    return !!this.sock;
  }

  private async open() {
    let s: net.Socket | undefined;
    try {
      s = await connect(this.path);
    } catch (e) {
      if (!this.autostart) throw new ControlError(say("julix.msg.paperboatd-not-running", { socket: this.path }));
      const d = daemonPath();
      if (!d) throw new ControlError(say("julix.msg.paperboatd-not-found"));
      fs.mkdirSync(path.dirname(this.path), { recursive: true });
      const log = fs.openSync(path.join(path.dirname(this.path), "paperboatd.log"), "a");
      // a $PAPERBOATD that isn't there (or can't run) fails the spawn: say so at once (unhandled, it ended the server)
      let failed: Error | undefined;
      spawn(d, ["--socket", this.path], { detached: true, stdio: ["ignore", log, log] })
        .on("error", (err) => {
          failed = err;
        })
        .unref();
      let last = e;
      for (let i = 0; i < 200; i++) {
        // up to 20 s: a first start probes podman and docker
        await new Promise((r) => setTimeout(r, 100));
        if (failed)
          throw new ControlError(say("julix.msg.paperboatd-start-failed", { path: d, error: failed.message }));
        try {
          s = await connect(this.path);
          break;
        } catch (err) {
          last = err;
        }
      }
      if (!s)
        throw new ControlError(
          say("julix.msg.paperboatd-no-answer", {
            error: String(last),
            log: path.join(path.dirname(this.path), "paperboatd.log"),
          }),
        );
    }
    s.setEncoding("utf8");
    s.on("data", (d: string) => this.data(d));
    s.on("close", () => {
      this.closes++;
      this.sock = undefined;
      for (const w of this.wait.values()) w.reject(new ControlError(say("julix.msg.paperboatd-went-away")));
      this.wait.clear();
      this.onClose();
    });
    s.on("error", () => {});
    this.sock = s;
    await this.call("subscribe");
  }

  private data(d: string) {
    this.buf += d;
    for (let i = this.buf.indexOf("\n"); i >= 0; i = this.buf.indexOf("\n")) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      // biome-ignore lint/suspicious/noExplicitAny: parsed JSON of paperboat-control/0, read field by field below
      let m: any;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m.event) {
        this.onEvent(m);
        continue;
      }
      const w = this.wait.get(m.id);
      if (!w) continue;
      this.wait.delete(m.id);
      m.ok
        ? w.resolve(m.result)
        : w.reject(new ControlError(say("julix.msg.paperboatd-refused", { error: m.error ?? "request failed" })));
    }
  }

  /** Connects and subscribes now, so paperboatd's events are heard from here on; starts it as a call would. */
  async connect(): Promise<void> {
    if (this.sock && !this.opening) return;
    this.opening ??= this.open().finally(() => {
      this.opening = undefined;
    });
    await this.opening;
  }

  // biome-ignore lint/suspicious/noExplicitAny: the default for a caller that reads a reply it doesn't name
  async call<T = any>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.sock && op !== "subscribe") await this.connect();
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const sock = this.sock;
      if (!sock) return reject(new ControlError(say("julix.msg.paperboatd-went-away")));
      this.wait.set(id, { resolve, reject });
      sock.write(`${JSON.stringify({ id, op, args })}\n`);
    });
  }

  close() {
    this.sock?.end();
  }
}
