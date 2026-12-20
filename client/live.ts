import type { Canvas, CanvasEdit } from "@paperboatlab/collab/canvas";
import { type Theirs, DocumentSession, SessionSocket, type Ask, type LiveOptions } from "@paperboatlab/collab/session";
import { FormattedSession as ScriptSession } from "./scriptHistory.ts";
import { script, boardAdapter, boardText, isBoard } from "../shared/live.ts";

export function connect<T>(path: string, revoked: () => void, runtime?: (event: T) => void, actor?: string) {
  let closed = false;
  const query = new URLSearchParams();
  if (actor) query.set("actor", actor);
  const id = crypto.randomUUID();
  query.set("window", id);
  const events = `events?${query}`;
  let stream = new EventSource(events);
  const online = () => stream.readyState === EventSource.OPEN;
  let detached = false;
  const recovery = new Set<string>();
  const listeners = new Set<() => void>();
  function refresh() {
    for (const listener of listeners) listener();
  }
  // Recovery writes are serial. Capture a displaced Board before the connector
  // queues it, including a second loss while the first write is still in flight.
  function remember(text: string | null | undefined) {
    if (text != null && !recovery.has(text)) {
      recovery.add(text);
      refresh();
    }
  }
  class BoardSession extends DocumentSession<Canvas, CanvasEdit> {
    protected receive(steps: unknown[]) {
      const change = super.receive(steps);
      remember(change?.lost);
      return change;
    }
    protected resync(snapshot: Theirs, kept?: number, reopened?: boolean) {
      const change = super.resync(snapshot, kept, reopened);
      remember(change.lost);
      return change;
    }
  }
  const fallback: Ask = async (route, body, keepalive) => {
    if (closed) throw new Error("Session closed");
    if (route === "keep" && typeof body.text === "string") remember(body.text);
    const response = await fetch(route, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      keepalive,
      signal: AbortSignal.timeout(15000),
    });
    if (!closed && (response.status === 401 || response.status === 403)) revoked();
    const answer = await response.json();
    if (!closed && response.status === 409 && answer?.missingWindow) {
      disconnect();
      reconnect();
      throw new Error("Rejoining window");
    }
    if (response.ok) {
      if (route === "join") detached = false;
      if (route === "leave") detached = answer?.saved !== false;
      if (
        !closed &&
        route === "keep" &&
        response.status === 200 &&
        answer?.kept === true &&
        typeof body.text === "string" &&
        recovery.delete(body.text)
      )
        refresh();
    }
    return { status: response.status, body: answer };
  };
  const socket = new SessionSocket({
    online,
    fallback,
    connect: () => {
      const url = new URL(`socket?window=${id}`, location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(url);
    },
    onEvent: (e) => session.event(e),
    recover: () => session.again(),
  });
  const options: LiveOptions = { path, window: id, ask: socket.ask, connected: online, text: "" };
  // A refused Board gesture cannot be fixed by retrying the same payload.
  if (isBoard(path)) options.refusal = (r) => (r.status === 404 || r.status === 422 ? "off" : undefined);
  const session = isBoard(path)
    ? new BoardSession({ ...options, text: boardText({ name: "Board", columns: 6, cards: [] }) }, boardAdapter)
    : new ScriptSession(options, script);
  const message = (e: MessageEvent) => {
    const event = JSON.parse(e.data);
    if (event.type === "revoked") return revoked();
    if (event.type === "runtime") return runtime?.(event);
    session.event(event);
  };
  function listen() {
    stream.onmessage = message;
    stream.onerror = () => {
      session.away();
      socket.close();
      if (stream.readyState === EventSource.CLOSED) revoked();
    };
    stream.onopen = () => session.again();
  }
  listen();
  function disconnect() {
    session.away();
    stream.close();
    socket.close();
  }
  function reconnect() {
    if (!closed && stream.readyState === EventSource.CLOSED && navigator.onLine) {
      stream = new EventSource(events);
      listen();
    }
  }
  window.addEventListener("offline", disconnect);
  window.addEventListener("online", reconnect);
  const retry = setInterval(() => {
    if (online() && session.status().away) session.again();
  }, 1500);
  return {
    session,
    socket,
    id,
    recovery,
    // A snapshot can appear or be confirmed without changing the live status.
    subscribe(listener: () => void) {
      listeners.add(listener);
      const off = session.subscribe(listener);
      return () => {
        listeners.delete(listener);
        off();
      };
    },
    async depart() {
      await session.part();
      const status = session.status();
      if (
        detached &&
        !closed &&
        !status.away &&
        !status.off &&
        !status.gone &&
        !session.pending &&
        status.head === "saved"
      ) {
        await session.close();
        return !closed;
      }
      if (!closed) session.show();
      return false;
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(retry);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
      stream.close();
      socket.close();
      void session.close(true);
    },
  };
}
export type Connection = ReturnType<typeof connect>;
