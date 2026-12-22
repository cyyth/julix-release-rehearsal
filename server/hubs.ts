// The hubs (paperboat#16, plans/2026-11-25_14-55_hub_standard.md §3): Malachite's, learned from
// `paperboat hub list --json` when the page asks (the well, Connect to a hub, a file opened from outside).
// No Malachite, no hub: a CLI that is missing, fails or has no `hub` command means no hubs, and the page says nothing.
// The examples (paperboat#72, #75) come from the same CLI: `paperboat example list --app julix`, `example open <id>`
// (in place, in a new window whose banner offers a copy) and `example copy <id> --to <folder> --open`.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { say } from "../shared/messages.ts";
import type { HubInfo } from "../shared/types.ts";
import { FolderError } from "./folder.ts";

const PLACES = new Set<string>(["local", "google-drive", "onedrive", "dropbox", "icloud"]);

/** `paperboat <args> --json` ($PAPERBOAT_BIN, else on PATH; no shell), its output parsed; rejects on any failure, the
 *  error's `extra` what the CLI said with it (an example's `install`, paperboat#296). */
export function paperboat(args: string[], timeout = 10_000, input?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const p = execFile(
      process.env.PAPERBOAT_BIN || "paperboat",
      [...args, "--json"],
      { timeout, maxBuffer: 4 << 20 },
      (err, out, errOut) => {
        if (err) {
          // with --json the CLI says why as {error} on stdout
          let said: Record<string, unknown> = {};
          try {
            said = JSON.parse(out) ?? {};
          } catch {
            /* not JSON */
          }
          const why = said.error;
          return reject(
            Object.assign(
              new Error(typeof why === "string" ? why : String(errOut).trim().split("\n").pop() || err.message),
              { extra: said },
            ),
          );
        }
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(new Error(`paperboat ${args.join(" ")}: not JSON`));
        }
      },
    );
    // a patch of any size on stdin (no argv limit); else nothing to read
    if (input !== undefined) {
      p.stdin?.on("error", () => {});
      p.stdin?.end(input);
    } else p.stdin?.end();
  });
}

/** A paperboat command's refusal, in its own words (hubs, examples, packages, settings, the Launcher), as a 502. */
export const cliFailed = (e: unknown) =>
  new FolderError(say("julix.msg.paperboat-failed", { error: String((e as Error)?.message ?? e) }), 502);

/** The CLI for Make a package (server/make.ts): its refusal in its own words, as a 502. */
export const cli = (timeout: number) => (args: string[]) =>
  paperboat(args, timeout).catch((e) => {
    throw cliFailed(e);
  });

/** The hub a folder is by its own `.paperboat/hub.toml`: its id and name (the folder's name when it has none), or
 *  undefined when it has no such file or the file names no id. Read from the folder, never from `hub list`: a list
 *  that is slow, fails or calls the hub missing (a hub on a synced drive, its files busy) must not turn the hub into
 *  a plain folder, and a list never makes a hub of a folder without the file (a folder with only `.malachite/` is
 *  a plain folder). */
export function hubAt(dir: string): { id: string; name: string; path: string } | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, ".paperboat", "hub.toml"), "utf8");
  } catch {
    return undefined;
  }
  const value = (key: string) => {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*(?:#.*)?$`, "m").exec(text);
    if (!m) return undefined;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  };
  const id = value("id");
  return id ? { id, name: value("name") || path.basename(dir), path: dir } : undefined;
}

/** The nearest folder holding `p` (a file's whole path) that is a hub by its own hub.toml (hubAt), unless `skip` says
 *  to pass it by (an example's). */
export function hubAbove(p: string, skip: (dir: string) => boolean = () => false) {
  for (let dir = path.dirname(p); ; dir = path.dirname(dir)) {
    const h = skip(dir) ? undefined : hubAt(dir);
    if (h) return h;
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** The hubs this machine knows, or [] without Malachite. */
export async function hubs(): Promise<HubInfo[]> {
  const list = await paperboat(["hub", "list"]).catch(() => null);
  if (!Array.isArray(list)) return [];
  return list
    .filter((h) => h && typeof h.id === "string" && typeof h.path === "string")
    .map((h) => ({
      id: h.id,
      path: h.path,
      name: typeof h.name === "string" && h.name ? h.name : h.path.split(/[\\/]/).pop(),
      shown: typeof h.shown === "string" ? h.shown : h.path,
      place: PLACES.has(h.place) ? h.place : "local",
      ...(h.missing ? { missing: true } : {}),
      ...(Array.isArray(h.conflicts) && h.conflicts.length ? { conflicts: h.conflicts.length } : {}),
    }));
}

/** An example as `example list` gives it (paperboat#72); `root`: the folder the examples are in (paperboat#85, v0.2.0-beta.9).
 *  A package's (paperboat#296) has its `package` and `version`; one of a package you don't have, `source` "index", has
 *  no path. */
export type Example = {
  id: string;
  app: string;
  kind: string;
  name: string;
  description: string;
  path: string;
  root?: string;
  source?: string;
  package?: string;
  version?: string;
  index?: string;
};

const word = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Julix's examples, or [] without the CLI (or with one that fails): Julix works without Paperboat. With `--index`
 *  (paperboat#296) the examples of packages you don't have come too; a CLI before it lists only what is installed. */
export async function examples(): Promise<Example[]> {
  const list = await paperboat(["example", "list", "--app", "julix", "--index"], 60_000) // the first list may fetch the examples
    .catch(() => paperboat(["example", "list", "--app", "julix"], 60_000))
    .catch(() => null);
  if (!Array.isArray(list)) return [];
  return list
    .filter((e) => e && typeof e.id === "string" && typeof e.name === "string")
    .map((e) => {
      const x: Example = {
        id: e.id,
        name: e.name,
        app: String(e.app ?? "julix"),
        kind: String(e.kind ?? "julix"),
        description: String(e.description ?? ""),
        path: String(e.path ?? ""),
      };
      for (const k of ["root", "source", "package", "version", "index"] as const) if (word(e[k])) x[k] = e[k];
      return x;
    });
}

const packageName = (name: string) => {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error(`no package ${JSON.stringify(name)}`);
  return name;
}; // a name, never an option

/** What installing `name` would do (`package install <name> --dry-run`): the kit's ExampleOffer lists what it adds. */
export const packagePlan = (name: string) => paperboat(["package", "install", packageName(name), "--dry-run"], 60_000);

/** Installs the package `name` from the indexes, as every install (paperboat#296: an example's offer). Rejects with the CLI's error. */
export const installPackage = (name: string) => paperboat(["package", "install", packageName(name)], 30 * 60_000);

const exampleId = (id: string) => {
  if (!/^[\w.]+(\/[\w.-]+)*$/.test(id)) throw new Error(`no example ${JSON.stringify(id)}`);
  return id;
}; // an id, never an option

/** Opens an example where it is (its checkout or GitHub's cache), in a new window; `to`: the folder it was opened
 *  from, where its banner's Copy goes. Rejects with the CLI's error. */
export async function openExample(id: string, to?: string): Promise<unknown> {
  return paperboat(["example", "open", exampleId(id), ...(to ? ["--to", to] : [])], 60_000);
}

/** Copies an example into `to` (an absolute folder) and opens the copy in a new window. Rejects with the CLI's error. */
export async function copyExample(id: string, to: string): Promise<unknown> {
  return paperboat(["example", "copy", exampleId(id), "--to", to, "--open"], 60_000);
}

/** What Julix opens (the pickers' types). */
export const TYPES = ["jl", "mx"];

/** How many scripts a hub holds, in words ("4 scripts"), for Connect to a hub. Dot folders are skipped. */
export function holds(root: string): string {
  let n = 0,
    seen = 0;
  const walk = (dir: string) => {
    let list: fs.Dirent[] = [];
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of list) {
      if (d.name.startsWith(".") || d.name === "node_modules" || ++seen > 20_000) continue; // ponytail: a 20 000 entry cap, not a background count
      if (d.isDirectory()) walk(path.join(dir, d.name));
      else if (TYPES.includes(path.extname(d.name).slice(1).toLowerCase())) n++;
    }
  };
  walk(root);
  return n === 1 ? "1 script" : `${n} scripts`;
}

/** The apps and their installation status beside Julix (paperboat app list) with the file types each opens, asked at most every 10 s. */
let appsSeen: { at: number; list: { name: string; label: string; opens: string[]; installed: boolean }[] } | undefined;
export async function workspaceApps() {
  if (!appsSeen || Date.now() - appsSeen.at > 10_000) {
    const all = (await paperboat(["app", "list"]).catch(() => [])) as {
      name: string;
      label: string;
      installed: unknown;
      opens?: string[];
    }[];
    appsSeen = {
      at: Date.now(),
      list: all.map((a) => ({ name: a.name, label: a.label, opens: a.opens ?? [], installed: Boolean(a.installed) })),
    };
  }
  return appsSeen.list;
}
