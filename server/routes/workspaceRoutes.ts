// What works with no workspace too (the Start page): the workspace itself, opening a folder or a file, Save as,
// recent, settings, the other apps and what runs now, the runtimes key and paperboat's version.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeWhole } from "@paperboatlab/ui/write-server";
import { say } from "../../shared/messages.ts";
import { paperboatVersion } from "../control.ts";
import { exampleLocked, FolderError, textAt } from "../folder.ts";
import { cliFailed, workspaceApps, paperboat } from "../hubs.ts";
import { juliaState } from "../peek.ts";
import { absolute, documents, throughLink } from "../paths.ts";
import { forget, readConfigFile, recent, remember, settings } from "../store.ts";
import { DOCS_VERSION, VERSION } from "../version.ts";
import type { Ctx, Routes } from "./context.ts";

export const workspaceRoutes: Routes<Ctx> = {
  "GET /api/workspace": async ({ ready, workspace, session, takeNotice }) => {
    await ready;
    const s = session();
    const refused = takeNotice();
    return {
      workspace: workspace(),
      ...(refused ? { refused } : {}),
      home: os.homedir(),
      documents: documents(),
      version: VERSION,
      docs: DOCS_VERSION,
      session: s?.state ?? "stopped",
      ...(s?.step ? { detail: s.step, once: s.once } : {}),
      ...(s?.error ? { error: s.error } : {}),
      ...(s?.log ? { log: s.log } : {}),
    };
  },
  // { kind: "folder", path } | { kind: "hub", id } | { kind: null }: Close
  "POST /api/workspace": async ({ body, str, openFolder, workIn, userHubs }) => {
    if (body.kind === "folder") return await openFolder(str("path"));
    if (body.kind !== "hub") return workIn(null);
    const h = (await userHubs()).find((x) => x.id === str("id"));
    if (!h) throw new FolderError(say("julix.msg.hub-unknown"), 404);
    if (h.missing) throw new FolderError(say("julix.msg.hub-missing", { name: h.name, path: h.shown }), 410);
    return workIn(h.path, h);
  },
  // a file by its whole path (the shell's, or typed)
  "POST /api/open": async ({ str, openFile }) => await openFile(str("path")),
  // { path, text, new? }: a file written by its whole path, then opened (new: never over one)
  "POST /api/saveas": async ({ body, str, known, folder, openFile }) => {
    const abs = absolute(str("path"));
    await known.ready;
    if (known.locked(abs)) throw exampleLocked(str("path"));
    if (body.new === true && fs.existsSync(abs))
      throw new FolderError(say("julix.msg.exists", { path: str("path") }), 409);
    const check = () => void textAt(abs, str("path")); // never over a file that isn't text
    writeWhole(abs, str("text"), { ...throughLink(folder()?.root, abs), check });
    return await openFile(abs);
  },
  "GET /api/recent": async ({ known }) => {
    await known.ready;
    return { version: 1, recent: recent().filter((e) => !known.locked(e.path)) };
  },
  // a file of the workspace opened in the editor
  "POST /api/recent": async ({ str, known, folder, workspace }) => {
    const f = folder();
    if (!f) throw new FolderError(say("julix.msg.no-folder-open"), 409);
    const abs = f.resolve(str("path"));
    if (!f.readOnly && !known.locked(abs)) remember({ kind: "file", path: abs, hub: workspace()?.hub });
    return {};
  },
  "POST /api/recent/clear": async () => {
    forget();
    return {};
  },
  "GET /api/settings": async () => settings(),
  // a patch, the keys that changed: `paperboat settings set` merges it under the lock every app's writes share
  // (another app's keys stay; last writer wins per key); the kit's schema checks the values as the page reads them
  "PUT /api/settings": async ({ body }) =>
    await paperboat(["settings", "set"], 10_000, JSON.stringify(body)).catch((e) => {
      throw cliFailed(e);
    }),
  // julix.toml: the editor settings as kept before settings.json, read once to move them
  "GET /api/config": async () => readConfigFile(),
  // the apps, their installation status and the file types each opens (apps.toml opens)
  "GET /api/apps": async () => await workspaceApps(),
  // what runs now: Switch app… (paperboat-ui#129)
  "GET /api/sessions": async () => await paperboat(["session", "list"]).catch(() => []),
  // a file another app opens: its page on this workspace, at that file (morph mode)
  "POST /api/apps/open": async ({ str, folder, workspace }) => {
    const f = folder();
    if (!f || !workspace()) throw new FolderError(say("julix.msg.no-folder-open"), 409);
    const app = str("app"),
      abs = f.resolve(str("path"));
    if (!(await workspaceApps()).some((a) => a.name === app && a.installed))
      throw new FolderError(say("julix.msg.app-not-installed", { app }), 409);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile())
      throw new FolderError(say("julix.msg.no-file", { path: str("path") }), 404);
    const s = (await paperboat(["app", "open", app, f.root, "--no-open"], 60_000).catch((e) => {
      throw cliFailed(e);
    })) as { url: string };
    return {
      url: `${s.url.replace(/\/?$/, "/")}?open=${encodeURIComponent(path.relative(f.root, abs).split(path.sep).join("/"))}`,
    };
  },
  // Podman's virtual machine, made on the user's key: paperboatd's machine.init (its progress comes as runtime events)
  "POST /api/machine": async ({ control }) => await control.call("machine.init"),
  "GET /api/paperboat": async () => ({ version: await paperboatVersion() }),
  // the runtimes key: this workspace's session, or only whether Julia is there
  "GET /api/runtimes": async ({ session, control }) => {
    const s = session();
    if (s) return await s.peek();
    return { sessions: [], ...(await juliaState(control)) };
  },
};
