// The Julix app server: `julix [<folder>] [--port N]`. Serves the page (dist/), a JSON API over the
// workspace and its Julia session, and Server-Sent Events for what changes (files, runs, variables, the
// session). It listens on 127.0.0.1 only and answers only requests addressed to it (Host) from its own
// page (Origin), so a web page elsewhere can't drive it.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Boards, boardsOf } from "./boards.ts";
import { Control, ControlError } from "./control.ts";
import { EngineState } from "./engineState.ts";
import { Examples, scratchFor } from "./examples.ts";
import { Folder, FolderError, watchTree } from "./folder.ts";
import { say } from "../shared/messages.ts";
import { PAGE_ROUTE, serverHello, servePage } from "@paperboatlab/ui/app-server";
import { WriteError } from "@paperboatlab/ui/write-server";
import { examples, hubAbove, hubAt, HubUnreadable, hubs } from "./hubs.ts";
import { remember, settings, watchSettings } from "./store.ts";
import { PackageError } from "./packages.ts";
import { JuliaSession } from "./session.ts";
import type { ServerEvent, Workspace } from "../shared/types.ts";
import { Share } from "./share.ts";
import { file, json, refusal, send } from "./responses.ts";
import { absolute, real, within } from "./paths.ts";
import { ANSWERED, type Ctx, type FolderCtx, type Handler, Reply, Router } from "./routes/context.ts";
import { boardRoutes } from "./routes/boardRoutes.ts";
import { figureRoutes } from "./routes/figureRoutes.ts";
import { fileRoutes } from "./routes/fileRoutes.ts";
import { exampleRoutes } from "./routes/exampleRoutes.ts";
import { hubRoutes } from "./routes/hubRoutes.ts";
import { makeRoutes, packRoutes } from "./routes/makeRoutes.ts";
import { runRoutes } from "./routes/runRoutes.ts";
import { workspaceRoutes } from "./routes/workspaceRoutes.ts";

export const DEFAULT_PORT = 30473; // Julix's home port (paperboat/apps.toml); other folders get --port from the CLI (30500–30599)
export { DOCS_VERSION, VERSION } from "./version.ts";
const WITHOUT_FOLDER = new Map(
  Object.entries<Handler<Ctx>>({ ...workspaceRoutes, ...hubRoutes, ...exampleRoutes, ...packRoutes }),
);
const IN_FOLDER = new Router<FolderCtx>({
  ...fileRoutes,
  ...runRoutes,
  ...figureRoutes,
  ...boardRoutes,
  ...makeRoutes,
});

/** How a server runs. Each option left out takes its default: Julix's home port, paperboatd's own control socket, no
 *  share, the examples the CLI knows, not eager. */
export type ServeOptions = {
  /** The port it listens on (0: any free one); DEFAULT_PORT unless given. */
  port?: number;
  /** paperboatd's control socket, where the Julia sessions run. */
  control?: Control;
  /** The session's variables go live to every running Simplicial station (the julix command shares; a test doesn't,
   *  so it never reaches a station the machine is running). */
  share?: Share | null;
  /** Where the examples are; the folder is one when $PAPERBOAT_EXAMPLE says so (`paperboat example open` started
   *  this server on it, paperboat#85). */
  known?: Examples;
  /** The folder's Julia session starts, warmed up, as soon as the folder opens (#43; the julix command's; a test's
   *  starts with its first run). An example's starts as a run would (server/session.ts: nothing is written into it). */
  eager?: boolean;
};

/** Julix's server on `dir` (null: the Start page, no folder). */
export function serve(
  dir: string | null,
  {
    port = DEFAULT_PORT,
    control = new Control(),
    share = null,
    known = new Examples(examples, { id: process.env.PAPERBOAT_EXAMPLE, folder: dir }),
    eager = false,
  }: ServeOptions = {},
) {
  let ws: Workspace | null = null;
  let folder: Folder | null = null;
  // the folders this server's make wrote, by their real path: Install it for me now and Save as .pbpkg… take only these,
  // so the page installs or packs nothing but what it just made (as Simplicial's, Articula's and Malachite's servers)
  const madeHere = new Set<string>();
  const madeFolder = (p: string) => {
    if (!path.isAbsolute(p) || !madeHere.has(real(p)))
      throw new FolderError(say("julix.msg.not-made-here", { path: p }));
    return real(p);
  };
  let session: JuliaSession | null = null;
  const clients = new Set<http.ServerResponse>();
  // who this server is, first on each /events connection (the kit's ServerHello; ServerGone in the page, QA N1)
  const hello = serverHello();
  // what paperboatd said of the engine that still holds, for a page that connects later (engineState.ts)
  const engine = new EngineState();
  let closes = control.closes;
  const engineNow = () => {
    if (closes !== control.closes) {
      closes = control.closes;
      engine.clear();
    }
    return engine;
  };
  const sse = (e: ServerEvent, id?: number) => `${id ? `id: ${id}\n` : ""}data: ${JSON.stringify(e)}\n\n`;
  const emit = (e: ServerEvent) => {
    const s = sse(e, e.type === "runtime" ? engineNow().note(e.event) : undefined);
    for (const c of clients) c.write(s);
    // the variables changed (a run ended, a session started or ended): the stations take them as they are now
    if (e.type === "variables") share?.changed(() => (session ? session.shared() : Promise.resolve([])));
  };

  // the tree follows the files: whoever changed them (this server, another editor, git)
  let pending = new Set<string>(),
    timer: NodeJS.Timeout | undefined;
  const watch = (root: string) =>
    watchTree(root, (rel) => {
      pending.add(rel);
      clearTimeout(timer);
      timer = setTimeout(() => {
        emit({ type: "files", changed: [...pending] });
        pending = new Set();
      }, 120);
    });
  let watcher: { close(): void } | null = null;
  // the folder's Boards (`.julix/boards`, a hub's `.paperboat/julix/boards`, an example's in its scratch folder), and their files' changes
  let boards: Boards | null = null;
  let boardsWatcher: { close(): void } | null = null;

  /** The hub a folder is: by its own `.paperboat/hub.toml` (hubAt) and by nothing else, so that a folder that only has
   *  `.malachite/` is a plain folder. An example's is no hub of the user's. A hub whose file can't be read now is
   *  thrown (HubUnreadable), never taken for a plain folder. `name`: what the person calls the hub, when a list says. */
  const hubIn = (r: string, name?: string) => (known.locked(r) ? undefined : hubAt(r, name));
  // the workspace, switched at runtime: a new folder is a new Folder, a new Julia session (the old one is
  // released) and a new watcher; null is no workspace (Start). What opens goes first in recent.json.
  // A hub is a folder that has its own `.paperboat/hub.toml`, whatever a hub list says: `listed` (what the list or
  // `hub new` gave) only names it, and a folder without that file is opened as a plain folder, with nothing made in
  // it beyond what a plain folder gets. The same folder made a hub, or no hub any more, since it was opened is a new
  // Folder too: Julix keeps its files somewhere else.
  // A hub whose file can't be read now is never a plain folder: another folder is not opened (the person is told which
  // hub and why), and the folder that is open stays as it is.
  const workIn = (root: string | null, listed?: { id: string; name: string }): Workspace | null => {
    const r = root && fs.realpathSync(root);
    let own: ReturnType<typeof hubIn>;
    try {
      own = r ? hubIn(r, listed?.name) : undefined;
    } catch (e) {
      if (e instanceof HubUnreadable && r && r === folder?.root) return ws;
      throw e;
    }
    const hub = own && (listed ?? own);
    if (r !== (folder?.root ?? null) || !!hub !== !!folder?.hub) {
      session?.restart(false);
      watcher?.close();
      boardsWatcher?.close();
      boards?.close(); // what it was gathering is written
      clearTimeout(timer);
      pending = new Set();
      folder = r ? new Folder(r, { locked: (p) => known.locked(p), scratch: scratchFor, hub: !!hub }) : null;
      try {
        folder?.clearTrash();
      } catch (e) {
        console.error(`julix: trash: ${(e as Error).message}`);
      } // what it no longer keeps
      session = folder && new JuliaSession(folder, control, emit, { eager });
      watcher = folder && watch(folder.root);
      boards = folder && boardsOf(folder);
      boardsWatcher = boards && folder ? watchBoards(boards, folder) : null;
      if (eager) session?.start(); // Julia starts now, in the background (#43)
    }
    const example = folder?.readOnly ? known.at(folder.root) : undefined;
    ws = folder && {
      kind: hub ? "hub" : "folder",
      root: folder.root,
      name: example?.name ?? hub?.name ?? folder.name,
      ...(hub ? { hub: hub.id } : {}),
      ...(folder.readOnly ? { readOnly: true as const } : {}),
      ...(example ? { example } : {}),
    };
    if (ws && !ws.readOnly) remember({ kind: ws.kind, path: ws.root, hub: ws.hub }); // an example in place is in no recent list
    emit({ type: "folder" });
    return ws;
  };
  /** A Board's file changed on disk: every page reads the list again. */
  const watchBoards = (b: Boards, f: Folder) => {
    // the folder always there: the folder itself, or an example's scratch folder (made, so it can be watched)
    const mine = within(f.root, f.data);
    if (!mine) fs.mkdirSync(f.data, { recursive: true });
    const floor = mine ? f.root : f.data;
    b.onWrite = (file, name, error) => emit({ type: "board-write", file, name, error });
    return b.watch(floor, (changed) => emit({ type: "boards", changed }));
  };
  /** The hubs Malachite knows, less the examples' (an example hub opened in place is no hub of the user's). */
  const userHubs = async () => {
    await known.ready;
    return (await hubs()).filter((h) => !known.locked(h.path));
  };
  /** A folder: a hub when it has its own `.paperboat/hub.toml` (hubAt), else a plain folder. The hub list is not asked,
   *  so one that is slow or fails never opens a hub as a plain folder. */
  const openFolder = async (p: string) => {
    const abs = real(absolute(p));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory())
      throw new FolderError(say("julix.msg.no-folder", { path: p }), 404);
    await known.ready; // whether it is an example's (read-only) is known before it opens
    return workIn(abs);
  };
  /** A file from anywhere: inside the workspace it just opens; from outside, the workspace switches to its
   *  hub (the nearest folder holding it that is a hub by its own hub.toml) or its folder. Returns its path in the
   *  workspace. */
  const openFile = async (p: string) => {
    const abs = real(absolute(p));
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile())
      throw new FolderError(say("julix.msg.no-file", { path: p }), 404);
    if (!folder || !within(folder.root, abs)) {
      await known.ready;
      const h = hubAbove(abs, (d) => known.locked(d));
      workIn(h ? h.path : path.dirname(abs), h);
    }
    if (!known.locked(abs)) remember({ kind: "file", path: abs, hub: ws?.hub });
    return {
      workspace: ws,
      path: path
        .relative(folder?.root ?? path.dirname(abs), abs)
        .split(path.sep)
        .join("/"),
    };
  };
  /** What the person is told the next time a page asks the workspace: a folder that could not be opened where no
   *  request was there to refuse it (the one Julix started on, the one a hand-over goes back to). Once. */
  let notice: { error: string; id: string } | null = null;
  const tell = (e: unknown) => {
    console.error(`julix: ${(e as Error).message}`);
    if (e instanceof FolderError) notice = { error: e.message, id: e.id };
  };
  const takeNotice = () => {
    const said = notice;
    notice = null;
    return said;
  };
  // a folder given at the start (paperboat app open julix <folder>): a hub when it is one
  const ready = dir
    ? openFolder(dir).catch((e) => {
        tell(e);
        return null;
      })
    : Promise.resolve(null);

  /** Back to the folder this server was started on when the workspace has moved and `open` is a path in it (not a
   *  whole path: the page opens that one where it is), or when it has become a hub (or stopped being one) since it
   *  was opened. A folder that is gone leaves the workspace as it is. */
  const backToStart = async (open: string | null) => {
    await ready;
    if (!dir || !open || /^(\/|~)/.test(open) || path.isAbsolute(open)) return;
    const start = absolute(dir);
    if (!fs.existsSync(start)) return;
    if (folder && real(start) === folder.root) {
      try {
        if (!!hubIn(folder.root) === folder.hub) return;
      } catch (e) {
        if (e instanceof HubUnreadable) return; // its hub.toml can't be read for now: the window stays as it is
        throw e;
      }
    }
    await openFolder(start).catch(tell);
  };

  const hosts = () => {
    const p = (server.address() as AddressInfo | null)?.port;
    return [`127.0.0.1:${p}`, `localhost:${p}`];
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      if (!hosts().includes(req.headers.host ?? ""))
        return send(res, 421, refusal(say("julix.msg.bad-request", { why: "wrong host" })));
      if (req.method !== "GET" && req.headers.origin && !hosts().some((h) => req.headers.origin === `http://${h}`))
        return send(res, 403, refusal(say("julix.msg.bad-request", { why: "wrong origin" })));
      // a web page in the folder, for the user's browser (the kit's Open in browser): sandboxed, its files beside it
      if (url.pathname.startsWith(PAGE_ROUTE)) return servePage(req, res, folder?.root, url.pathname);
      // the page opened on a file of the folder this server was started on: `paperboat app open julix <folder>`'s url
      // with ?open=<a path in it> (Malachite's Open in Julix). paperboat gives this server for that folder however
      // long ago it moved elsewhere, so it goes back there first; else the file would open in another folder, outside
      // its hub. The page drops ?open= from its address when it moves, so only another app's hand-off brings it.
      if (url.pathname === "/" && dir) await backToStart(url.searchParams.get("open"));
      if (!url.pathname.startsWith("/api/") && url.pathname !== "/events") return file(req, res, url.pathname);
      if (url.pathname === "/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(": julix\n\n");
        res.write(hello);
        const missed = engineNow().missed(Number(req.headers["last-event-id"]) || undefined);
        if (missed) res.write(sse({ type: "runtime", event: missed.event }, missed.id));
        // and the step a start is on (the first start on a computer takes minutes)
        if (session?.step)
          res.write(sse({ type: "session", state: "starting", detail: session.step, once: session.once }));
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return;
      }
      const q = (k: string) => {
        const v = url.searchParams.get(k);
        if (v === null) throw new FolderError(say("julix.msg.bad-request", { why: `missing ${k}` }));
        return v;
      };
      const body = req.method === "GET" ? {} : await json(req);
      const str = (k: string) => {
        const v = body[k];
        if (typeof v !== "string") throw new FolderError(say("julix.msg.bad-request", { why: `missing ${k}` }));
        return v;
      };
      const route = `${req.method} ${url.pathname}`;
      const c: Ctx = {
        body,
        url,
        q,
        str,
        req,
        res,
        route,
        emit,
        control,
        known,
        ready,
        takeNotice,
        workspace: () => ws,
        folder: () => folder,
        session: () => session,
        boards: () => boards,
        params: {},
        workIn,
        openFolder,
        openFile,
        userHubs,
        madeHere,
        madeFolder,
      };
      // what works with no workspace (the Start page); the rest needs a folder open
      const free = WITHOUT_FOLDER.get(route);
      if (free) return respond(res, await free(c));
      if (!folder || !session || !ws) throw new FolderError(say("julix.msg.no-folder-open"), 409);
      const inFolder = IN_FOLDER.find(req.method ?? "GET", url.pathname);
      if (inFolder && boards)
        return respond(res, await inFolder.handler({ ...c, params: inFolder.params, folder, session, boards, ws }));
      return send(res, 404, refusal(say("julix.msg.bad-request", { why: `no ${route}` })));
    } catch (e) {
      if (e instanceof FolderError) return send(res, e.status, { error: e.message, id: e.id });
      // a save the kit refused or the disk didn't take, in the kit's words: a read-only file, a full disk
      if (e instanceof WriteError)
        return send(res, e.status, {
          error: e.message,
          id: say("julix.msg.file-not-written", { error: e.message }).id,
        });
      if (e instanceof ControlError) return send(res, 503, { error: e.message, id: e.id });
      if (e instanceof PackageError) return send(res, 422, { error: e.message, id: e.id });
      console.error(e);
      return send(res, 500, { error: String((e as Error).message ?? e) });
    }
  });

  // settings.json changed (another app, the Launcher, another window): every page takes it at once
  const unwatch = watchSettings(() => emit({ type: "settings", settings: settings() }));
  server.listen(port, "127.0.0.1");
  server.on("close", () => {
    clients.clear(); // their connections are gone: the news of the session closing goes to nobody
    unwatch();
    share?.close();
    watcher?.close();
    boardsWatcher?.close();
    boards?.close();
    session ? session.close() : control.close();
    for (const c of clients) c.end();
  });
  return {
    server,
    ready,
    /** Writes what the Boards are gathering, now (the server's process ends). */
    flush: () => boards?.flush(),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const args = process.argv.slice(2);
  const pi = args.indexOf("--port");
  const port = pi >= 0 ? Number(args.splice(pi, 2)[1]) : Number(process.env.JULIX_PORT ?? DEFAULT_PORT);
  const dir = args[0] ?? null;
  if (args.includes("--help") || args.includes("-h")) {
    console.log(
      "usage: julix [<folder>] [--port N]\n  Serves Julix on 127.0.0.1, working in the folder (none: the Start page).",
    );
    process.exit(0);
  }
  if (dir) fs.mkdirSync(dir, { recursive: true });
  // the example this server was started for (paperboat docs/apps.md): this server's alone, not passed on to what it starts
  const example = process.env.PAPERBOAT_EXAMPLE;
  delete process.env.PAPERBOAT_EXAMPLE;
  // the package changes Julix makes through paperboat say so in the Launcher's bell (paperboat#258); `app open` sets it
  process.env.PAPERBOAT_FROM ||= "julix";
  const { server, flush } = serve(dir, {
    port,
    share: new Share(),
    known: new Examples(examples, { id: example, folder: dir }),
    eager: true,
  });
  server.on("listening", () => console.log(`Julix${dir ? `: ${path.resolve(dir)}` : ""} on http://127.0.0.1:${port}/`));
  server.on("error", (e) => {
    console.error(`julix: ${e.message}`);
    process.exit(1);
  });
  for (const s of ["SIGINT", "SIGTERM"])
    process.on(s, () => {
      server.close();
      flush();
      process.exit(0);
    });
}

/** A route's result as the response: its JSON (200 unless a `Reply` says otherwise), or nothing when the route has
 *  answered itself. */
function respond(res: http.ServerResponse, out: unknown) {
  if (out === ANSWERED) return;
  return out instanceof Reply ? send(res, out.status, out.body) : send(res, 200, out);
}
