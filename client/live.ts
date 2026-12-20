import { DocumentSession, SessionSocket, type Ask, type LiveOptions } from "@paperboatlab/collab/session";
import { script, boardAdapter, boardText, isBoard } from "../shared/live.ts";
import { ScriptSession } from "./peers.ts";

import type { Variable } from "../shared/types.ts";
export type RuntimeView = {
  runs?: {
    id: string;
    state: string;
    mine: boolean;
    output: string;
    figures: { n: number; mime: string }[];
    version: number;
    path: string;
    request?: string;
    variable?: string;
  }[];
  variables?: Variable[];
};
export function connect(path: string, revoked: () => void, runtime: (view: RuntimeView) => void, actor?: string) {
  let closed = false;
  const id = crypto.randomUUID();
  const query = new URLSearchParams({ window: id });
  if (actor) query.set("actor", actor);
  const stream = new EventSource(`events?${query}`);
  const online = () => stream.readyState === EventSource.OPEN;
  const fallback: Ask = async (route, body, keepalive) => {
    const response = await fetch(route, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
      keepalive,
    });
    if (!closed && (response.status === 401 || response.status === 403)) revoked();
    return { status: response.status, body: await response.json() };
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
  if (isBoard(path)) options.refusal = (r) => (r.status === 422 ? "off" : undefined);
  const session = isBoard(path)
    ? new DocumentSession({ ...options, text: boardText({ name: "Board", columns: 6, cards: [] }) }, boardAdapter)
    : new ScriptSession(options, script);
  stream.onmessage = (e) => {
    const event = JSON.parse(e.data);
    if (event.type === "revoked") return revoked();
    if (event.type === "runtime") return runtime(event);
    session.event(event);
  };
  stream.onerror = () => {
    session.away();
    socket.close();
    if (stream.readyState === EventSource.CLOSED) revoked();
  };
  stream.onopen = () => session.again();
  const retry = setInterval(() => {
    if (online() && session.status().away) session.again();
  }, 1500);
  return {
    session,
    socket,
    id,
    close() {
      closed = true;
      clearInterval(retry);
      stream.close();
      socket.close();
      void session.close(true);
    },
  };
}
export type Connection = ReturnType<typeof connect>;
