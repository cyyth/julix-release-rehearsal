// Isolated entry point for a host with authenticated, revocable hub sessions.
// Never mount the local workspace API, arbitrary file picker or console here.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { socketChannel, WebSocketEndpoint, type LiveRoute } from "@paperboatlab/collab/session";
import { TextPresenceRelay } from "@paperboatlab/collab/presence";
import { isBoard } from "../shared/live.ts";
import type { Scope } from "@paperboatlab/collab/core";
import { file, json, send, TYPES } from "./responses.ts";
import { liveDocument } from "./liveDocument.ts";
import { sharedRuns } from "./sharedRuns.ts";
import type { Control } from "./control.ts";
import type { Folder } from "./folder.ts";

export type Access = {
  actor?: string;
  session: string;
  name: string;
  color: number;
  files: readonly string[];
  execute?: boolean;
};
type Client = {
  id: string;
  who: () => Access | undefined;
  stream: http.ServerResponse;
  path?: string;
  socket?: WebSocket;
  endpoint?: WebSocketEndpoint;
};
type Fields = Record<string, unknown>;

export function serveShared(
  folder: Folder,
  authorize: (req: http.IncomingMessage) => Access | undefined,
  control?: Control,
) {
  if (folder.readOnly) throw new Error("Read-only workspace");
  const clients = new Map<string, Client>();
  function report(c: Client) {
    const user = c.who();
    c.stream.write(`data: ${JSON.stringify({ type: "runtime", ...(runs && user?.execute && runs.list(user)) })}\n\n`);
  }
  const runs = control
    ? sharedRuns(folder, control, () => {
        for (const c of clients.values()) report(c);
      })
    : undefined;
  const documents = new Map<string, ReturnType<typeof liveDocument>>();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  const allowed = (scope: Scope) => {
    const user = clients.get(scope.window)?.who();
    return user?.session === scope.actor && user.files.includes(scope.document);
  };
  function broadcast(event: Fields, except?: string) {
    for (const c of clients.values()) {
      if (c.id === except || c.path !== event.path || !c.path || !c.who()?.files.includes(c.path)) continue;
      if (!c.endpoint?.event(event)) c.stream.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  }
  // Lossy socket frames never enter the reliable edit stream.
  const relay = new TextPresenceRelay((scope, event) => {
    for (const c of clients.values()) {
      if (c.id !== scope.window && c.path === scope.document && c.who()?.files.includes(c.path))
        c.endpoint?.event(event);
    }
  });
  function close(c: Client) {
    if (clients.get(c.id) !== c) return;
    clients.delete(c.id);
    relay.clear(c.id);
    c.socket?.terminate();
    c.stream.end();
  }
  function handle(c: Client, route: LiveRoute, b: Fields) {
    const user = c.who(),
      path = b.path;
    if (!user || typeof path !== "string" || !user.files.includes(path) || b.window !== c.id)
      return { status: 403, body: null };
    let doc = documents.get(path);
    if (route === "join") {
      if (!doc) {
        try {
          doc = liveDocument(folder, path, allowed, broadcast);
        } catch {
          return { status: 404, body: null };
        }
        documents.set(path, doc);
      }
      if (c.path !== path) relay.clear(c.id);
      c.path = path;
    }
    if (!doc || c.path !== path) return { status: 409, body: null };
    const scope = { workspace: folder.root, window: c.id, actor: user.session, document: path };
    const answer = doc.handle(scope, route, b);
    if (route === "leave" && answer.status === 200 && answer.body?.saved !== false) {
      relay.clear(c.id);
      c.path = undefined;
    }
    return answer;
  }
  const local = (req: http.IncomingMessage) => {
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    return req.headers.host === host && req.headers.origin === `http://${host}`;
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
      if (req.headers.host !== host || (req.method !== "GET" && !local(req))) return send(res, 403, {});
      const access = authorize(req);
      if (!access) return send(res, 401, {});
      if (req.method === "GET" && url.pathname === "/access")
        return send(res, 200, { files: access.files, name: access.name, actor: access.actor });
      if (req.method === "GET" && url.pathname === "/events") {
        if (access.actor && url.searchParams.get("actor") !== access.actor) return send(res, 403, {});
        const id = url.searchParams.get("window") ?? "";
        if (!/^[a-f0-9-]{36}$/.test(id)) return send(res, 400, {});
        const old = clients.get(id);
        if (old) {
          if (old.who()?.session !== access.session) return send(res, 403, {});
          close(old);
        }
        const who = () => {
          const user = authorize(req);
          return user?.session === access.session ? user : undefined;
        };
        const c: Client = { id, who, stream: res };
        clients.set(id, c);
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        res.write(": connected\n\n");
        res.on("close", () => close(c));
        // Warm the same folder session that handles Run. An edit-only
        // connection must never acquire a runtime.
        if (access.execute) runs?.start();
        report(c);
        return;
      }
      if (req.method === "GET" && url.pathname === "/figure") {
        const source = runs?.figure(access, url.searchParams.get("run") ?? "", Number(url.searchParams.get("n")));
        if (!source) return send(res, 403, {});
        res.writeHead(200, {
          "content-type": TYPES[path.extname(source)],
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
        fs.createReadStream(source)
          .on("error", () => res.destroy())
          .pipe(res);
        return;
      }
      if (req.method === "GET") {
        if (url.pathname === "/") return file(req, res, "/", "shared");
        if (
          !/^\/(?:(?:main|chunk|BoardFigure|Figure|katexHtml)-[\w-]+\.(?:js|css)|fonts\/[\w.-]+\.(?:woff2?|ttf)|marks\/julix\/(?:rest|[0-9]{2})\.webp)$/.test(
            url.pathname,
          )
        )
          return send(res, 404, {});
        return file(req, res, url.pathname);
      }
      if (
        req.method !== "POST" ||
        !/^\/(join|steps|save|keep|leave|here|run|segment|variable|cancel|start|values|edit)$/.test(url.pathname)
      )
        return send(res, 404, {});
      const b = await json(req);
      const c = clients.get(b.window);
      if (!c && authorize(req)?.session === access.session) return send(res, 409, { missingWindow: true });
      if (!c || c.who()?.session !== access.session || authorize(req)?.session !== access.session)
        return send(res, 403, {});
      if (url.pathname === "/values" || url.pathname === "/edit") {
        if (!runs || !c.path || !access.execute) return send(res, 403, {});
        const path = c.path;
        const who = () => (authorize(req)?.session === access.session ? c.who() : undefined);
        const result = await runs.values(who, path, b, url.pathname === "/edit");
        if (!who()?.execute || !who()?.files.includes(path)) return send(res, 403, {});
        return send(res, result.status, result);
      }
      if (
        url.pathname === "/segment" ||
        url.pathname === "/run" ||
        url.pathname === "/variable" ||
        url.pathname === "/cancel"
      ) {
        const user = c.who();
        if (!runs || !user?.execute || !c.path) return send(res, 403, {});
        if (url.pathname === "/cancel") return send(res, runs.cancel(user, b.id), {});
        const doc = documents.get(c.path);
        if (!doc || b.path !== c.path) return send(res, 409, {});
        return send(res, runs.submit(c.who, doc, b, url.pathname === "/variable", url.pathname === "/segment"), {});
      }
      if (url.pathname === "/start") {
        const user = c.who();
        if (!runs || !user?.execute || !c.path || !user.files.includes(c.path)) return send(res, 403, {});
        runs.start();
        return send(res, 202, {});
      }
      const result = handle(c, url.pathname.slice(1) as LiveRoute, b);
      return send(res, result.status, result.body);
    } catch {
      return send(res, 400, {});
    }
  });
  server.on("upgrade", (req, socket, head) => {
    if (!req.url?.startsWith("/socket?")) return socket.destroy();
    const url = new URL(req.url, "http://localhost");
    const c = clients.get(url.searchParams.get("window") ?? "");
    const user = authorize(req);
    if (
      !local(req) ||
      url.pathname !== "/socket" ||
      !user ||
      !c?.path ||
      !user.files.includes(c.path) ||
      user.session !== c.who()?.session
    )
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      c.socket?.terminate();
      c.socket = ws;
      const endpoint = new WebSocketEndpoint(socketChannel(ws as unknown as globalThis.WebSocket), (route, b) =>
        c.socket === ws && route === "steps" ? handle(c, route, b) : { status: 403, body: null },
      );
      c.endpoint = endpoint;
      endpoint.onPresence((body) => {
        const who = c.who(),
          path = c.path;
        if (c.socket !== ws || !path || isBoard(path) || !who || !who.files.includes(path)) return;
        const doc = documents.get(path);
        if (doc)
          relay.receive(
            doc.order,
            { actor: who.session, document: path, window: c.id, workspace: folder.root },
            who,
            doc.size(),
            body,
          );
      });
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        endpoint.dispose();
        if (c.socket === ws) {
          relay.clear(c.id);
          c.socket = undefined;
          c.endpoint = undefined;
        }
      });
    });
  });
  const timer = setInterval(() => {
    const active = new Set<string>();
    for (const c of clients.values()) {
      const user = c.who();
      if (!user || (c.path && !user.files.includes(c.path))) {
        c.stream.write('data: {"type":"revoked"}\n\n');
        close(c);
      } else if (c.path) active.add(c.path);
    }
    for (const [path, doc] of documents) {
      if (!active.has(path)) {
        if (doc.head().saved) documents.delete(path);
        continue;
      }
      try {
        doc.refresh();
      } catch {
        broadcast({ type: "live-held", path, why: "File unavailable. Download your draft." });
      }
    }
  }, 1000);
  server.on("close", () => {
    clearInterval(timer);
    sockets.close();
  });
  server.listen(0, "127.0.0.1");
  return {
    server,
    close: () => {
      for (const c of clients.values()) close(c);
      runs?.close();
      server.close();
    },
  };
}
