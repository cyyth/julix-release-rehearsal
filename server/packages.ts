// Before a folder's first session its packages are made ready, the platform's way (the CLI's `package add`
// recipe): a short exec lease with the network for that step only; they land in the folder's deps volume
// (paperboatd keeps one per runtime and project path), which the session loads from. JulixPlot comes with
// Julix: added when Project.toml doesn't list it (a writable project). A Manifest whose packages neither the deps
// volume nor the shared depot holds (an example, a copied or moved folder, a fresh install) is instantiated, with
// the project left read-only: the Manifest stays as it is. Every other package is managed in Paperboat Launcher ›
// Runtimes › julia › Packages (`paperboat package add julia …`).
import fs from "node:fs";
import path from "node:path";
import { checkWithin, removeWithin } from "@paperboatlab/ui/write-server";
import type { Control, Lease } from "./control.ts";
import type { Folder } from "./folder.ts";
import { paperboat } from "./hubs.ts";
import { say, type MessageId, type Said } from "../shared/messages.ts";

export type Package = { name: string; version: string };
/** The folder's packages couldn't be made ready, as a catalogue message (shared/messages.ts). */
export class PackageError extends Error {
  readonly id: MessageId;
  /** Everything the package manager printed, for the console; the message has its reason only. */
  readonly log?: string;
  constructor(said: Said, log?: string) {
    super(said.title);
    this.id = said.id;
    this.log = log;
  }
}

// The release the julixplot package pins (JulixPlot.jl v0.2.2, paperboat#260); a project gets it from here only on a
// paperboat or indexes without that package
const JULIXPLOT = {
  url: "https://github.com/paperboatlab/JulixPlot.jl",
  rev: "a22fcae8e7b80c55b43f6ed95dc492278ac3243a",
};

/** Whether the user has JulixPlot from the julixplot package: its julia-package add-on is recorded, owned by the
 *  package (then it is in every folder's sessions, paperboat's user scope, and no project needs to list it). A
 *  julixplot whose add-on was skipped (a paperboat before #260) brought nothing: the name alone isn't JulixPlot. */
export async function userHasJulixPlot(): Promise<boolean> {
  try {
    const list = await paperboat(["addon", "list", "julia-package"], 30_000);
    return (
      Array.isArray(list) &&
      list.some((a) => a?.name === "JulixPlot" && a?.owner === "julixplot" && (a?.state ?? "installed") === "installed")
    );
  } catch {
    return false;
  }
}

/** Installs the julixplot package for the user (`paperboat package install julixplot`), only when it brings JulixPlot;
 *  false when this paperboat can't, and the folder's project gets JulixPlot as before. Nothing is attempted that is
 *  expected to fail: a failed install is an error in the Launcher (julix#151's QA), and indexes without julixplot are
 *  a miss Julix expects. So the indexes are searched first (read-only, quiet on a miss), and the dry run must say
 *  JulixPlot's add-on installs (an older paperboat skips a git julia-package). */
export async function installJulixPlotPackage(): Promise<boolean> {
  try {
    const found = await paperboat(["package", "search", "julixplot"], 60_000);
    const listed =
      Array.isArray(found) &&
      found.some(
        (p) =>
          p?.name === "julixplot" &&
          !p?.shadowed &&
          Array.isArray(p?.addons) &&
          p.addons.some(
            (a: { kind?: unknown; name?: unknown }) => a?.kind === "julia-package" && a?.name === "JulixPlot",
          ),
      );
    if (!listed) return false;
    const plan = (await paperboat(["package", "install", "julixplot", "--dry-run"], 5 * 60_000)) as {
      addons?: { name?: unknown; state?: unknown }[];
    };
    if (!plan?.addons?.some((a) => a?.name === "JulixPlot" && a?.state === "install")) return false;
    await paperboat(["package", "install", "julixplot"], 30 * 60_000);
  } catch {
    return false;
  }
  return userHasJulixPlot();
}

/** Whether the folder's project lists JulixPlot (whether it is installed is `missing`'s question). */
export function hasJulixPlot(root: string): boolean {
  try {
    return /^\s*JulixPlot\s*=/m.test(fs.readFileSync(path.join(root, "Project.toml"), "utf8"));
  } catch {
    return false;
  }
}

const LIST =
  'for p in values(Pkg.dependencies()); p.is_direct_dep && println("PKG ", p.name, " ", something(p.version, "")); end; println("JULIX-DONE")';

/** The Julia code that adds JulixPlot (not registered yet: from its repository, or a local checkout copied into
 * the folder), then lists the direct dependencies and says it finished. */
export function recipe(local = false, hub = false): string {
  return (
    'import Pkg; Pkg.activate(ENV["PAPERBOAT_PROJECT"]; io=devnull); ' +
    (local
      ? hub
        ? 'Pkg.develop(path=joinpath(ENV["PAPERBOAT_PROJECT"], ".paperboat", "julix", "JulixPlot.jl")); '
        : 'Pkg.develop(path=joinpath(ENV["PAPERBOAT_PROJECT"], ".julix", "JulixPlot.jl")); '
      : `Pkg.add(Pkg.PackageSpec(url="${JULIXPLOT.url}", rev="${JULIXPLOT.rev}")); `) +
    LIST
  );
}

/** The Julia code that installs what the folder's Manifest records, then lists and says it finished. */
export const INSTANTIATE = `import Pkg; Pkg.activate(ENV["PAPERBOAT_PROJECT"]; io=devnull); Pkg.instantiate(); ${LIST}`;

export function parse(log: string): { packages: Package[]; done: boolean } {
  const packages: Package[] = [];
  for (const line of log.split("\n")) {
    const m = /^PKG (\S+) ?(\S*)$/.exec(line.trim());
    if (m) packages.push({ name: m[1], version: m[2] });
  }
  return { packages: packages.sort((a, b) => a.name.localeCompare(b.name)), done: /^JULIX-DONE$/m.test(log) };
}

/** The packages a Manifest.toml records from a registry or a repository (not the standard library's, nor a
 * developed path's): their name, uuid and tree hash. */
export function recorded(manifest: string): { name: string; uuid: string; tree: string }[] {
  const out: { name: string; uuid: string; tree: string }[] = [];
  for (const block of manifest.split(/^(?=\[\[)/m)) {
    const name = /^\[\[(?:deps\.)?("?)([^"\]]+)\1\]\]/.exec(block)?.[2];
    const uuid = /^\s*uuid\s*=\s*"([0-9a-f-]{36})"/m.exec(block)?.[1];
    const tree = /^\s*git-tree-sha1\s*=\s*"([0-9a-f]{40})"/m.exec(block)?.[1];
    if (name && uuid && tree && !/^\s*path\s*=/m.test(block)) out.push({ name, uuid, tree });
  }
  return out;
}

// Pkg's folder for a version, `packages/<name>/<slug>`: Base.version_slug, five base-62 digits of the crc32c of
// the uuid (a UInt128's bytes, little-endian) and then the tree hash
const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0x82f63b78 : n >>> 1;
  return n >>> 0;
});
const crc32c = (bytes: Buffer, crc = 0) => {
  crc = ~crc >>> 0;
  for (const b of bytes) crc = CRC[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
};
export function slug(uuid: string, tree: string): string {
  let y = crc32c(Buffer.from(tree, "hex"), crc32c(Buffer.from(uuid.replace(/-/g, ""), "hex").reverse()));
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 5; i++) {
    s += chars[y % 62];
    y = Math.floor(y / 62);
  }
  return s;
}

/** The packages the folder's Manifest records that none of the depots (deps volumes' host folders; null: none yet)
 *  holds whole: the package's folder, and each artifact its Artifacts.toml needs. An example's read-only lease reads
 *  the shared depot too (at /work/shared-deps), so a package there needs no install: Pkg would find it there and only
 *  take the time to say so (2.7 to 3.6 s every time the example opened). An artifact gone from the depot (an
 *  interrupted install, a `Pkg.gc()`) makes its package missing, so instantiate puts it back, as before #236. */
export function missing(root: string, ...deps: (string | null)[]): string[] {
  let manifest: string;
  try {
    manifest = fs.readFileSync(path.join(root, "Manifest.toml"), "utf8");
  } catch {
    return [];
  }
  const depots = deps.filter((d): d is string => !!d);
  const has = (tree: string) => depots.some((d) => fs.existsSync(path.join(d, "artifacts", tree)));
  return recorded(manifest)
    .filter((p) => {
      const at = depots
        .map((d) => path.join(d, "packages", p.name, slug(p.uuid, p.tree)))
        .find((dir) => fs.existsSync(dir));
      return !at || needed(at).some((trees) => !trees.some(has));
    })
    .map((p) => p.name);
}

/** The artifacts a package's Artifacts.toml needs, each as the trees of its entries (one per platform): one of them
 *  in the depot is this platform's, as only this platform's is ever installed. A lazy artifact is left out: Julia
 *  fetches it when it is used. ponytail: lines, not a TOML parse, as Pkg writes the file. */
export function needed(pkg: string): string[][] {
  let toml: string;
  try {
    toml = fs.readFileSync(path.join(pkg, "Artifacts.toml"), "utf8");
  } catch {
    try {
      toml = fs.readFileSync(path.join(pkg, "JuliaArtifacts.toml"), "utf8");
    } catch {
      return [];
    }
  }
  const trees = new Map<string, string[]>();
  const lazy = new Set<string>();
  let name: string | undefined;
  for (const line of toml.split("\n")) {
    const head = /^\s*\[{1,2}\s*"?([^\]".]+)"?\s*(\.[^\]]*)?\]{1,2}\s*$/.exec(line);
    if (head) {
      name = head[2] ? undefined : head[1]; // [[Name.download]] is a part of the entry above
      continue;
    }
    if (!name) continue;
    const tree = /^\s*git-tree-sha1\s*=\s*"([0-9a-f]{40})"/.exec(line)?.[1];
    if (tree) trees.set(name, [...(trees.get(name) ?? []), tree]);
    if (/^\s*lazy\s*=\s*true\b/.test(line)) lazy.add(name);
  }
  return [...trees].filter(([n]) => !lazy.has(n)).map(([, t]) => t);
}

/** The folder's julia deps volume on the host (`own`, null while it doesn't exist: paperboatd makes it on a first
 *  lease), and the one every project shares (`shared`, when the runtime has one: a folder's own is that one, an
 *  example's is its own, with the shared one read-only behind it). */
export async function depsVolumes(
  control: Control,
  root: string,
): Promise<{ own: string | null; shared: string | null }> {
  const [list, volumes] = await Promise.all([
    control.call<{ runtimes: { name: string; version: string; modes: string[] }[] }>("runtimes.list"),
    control.call<{ runtime: string; project: string; path: string; exists: boolean; shared?: boolean }[]>("volumes"),
  ]);
  const julia = list.runtimes.find((r) => r.name === "julia" && r.modes.includes("session"));
  const name = julia && `julia-${julia.version.split(".").slice(0, 2).join("-")}`;
  const ours = volumes.filter((v) => v.runtime === name && v.exists);
  return {
    own: ours.find((v) => v.project === root)?.path ?? null,
    shared: ours.find((v) => v.shared)?.path ?? null,
  };
}

/** Instantiates the folder's Manifest into its deps volume; `progress` gets Pkg's latest line. */
export function instantiate(control: Control, folder: Folder, progress?: (line: string) => void): Promise<Package[]> {
  return exec(control, folder, INSTANTIATE, { network: true }, progress);
}

/** Adds JulixPlot to the folder's project (which installs the rest of its Manifest too). */
export async function addJulixPlot(
  control: Control,
  folder: Folder,
  progress?: (line: string) => void,
): Promise<Package[]> {
  // a JulixPlot checkout to develop (JULIXPLOT=<path>): the container sees only the folder, so it is copied in
  const checkout = process.env.JULIXPLOT;
  if (checkout) {
    const dest = folder.hub
      ? path.join(folder.root, ".paperboat", "julix", "JulixPlot.jl")
      : path.join(folder.root, ".julix", "JulixPlot.jl");
    removeWithin(folder.root, dest);
    checkWithin(folder.root, dest);
    fs.cpSync(checkout, dest, { recursive: true, filter: (src) => !src.split(path.sep).includes(".git") });
  }
  return exec(control, folder, recipe(!!checkout, folder.hub), { network: true, writable_project: true }, progress);
}

// biome-ignore-start lint/suspicious/noControlCharactersInRegex: ESC starts the ANSI colour codes it strips
/** The last line of Pkg's log worth showing ("Installed Cairo ─ v1.1.1", "Precompiling project…"). */
export function latest(log: string): string | undefined {
  return log
    .split(/[\r\n]/)
    .map((l) => l.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim())
    .filter((l) => l && !/^(PKG |JULIX-DONE$)/.test(l))
    .at(-1);
}
// biome-ignore-end lint/suspicious/noControlCharactersInRegex: end of latest()

async function exec(
  control: Control,
  folder: Folder,
  code: string,
  policy: Record<string, boolean>,
  progress?: (line: string) => void,
): Promise<Package[]> {
  const lease = await control.call<Lease>("acquire", {
    runtime: "julia",
    mode: "exec",
    project: folder.root,
    owner: `julix:${folder.root}:packages`,
    command: ["julia", "--startup-file=no", "-e", code],
    policy,
    ...(folder.readOnly && !policy.writable_project ? { readonly: true } : {}), // an example's Manifest installs into the deps volume only
  });
  try {
    for (let state = lease.state, shown = ""; state !== "exited" && state !== "failed"; ) {
      // ponytail: polls; the lease events when Control fans them out
      await new Promise((z) => setTimeout(z, 400));
      state = (await control.call<Lease[]>("ps")).find((l) => l.id === lease.id)?.state ?? "exited";
      if (progress) {
        const line = latest(
          (await control.call<{ text: string }>("logs", { lease: lease.id, tail: 20 }).catch(() => ({ text: "" })))
            .text,
        );
        if (line && line !== shown) {
          shown = line;
          progress(line);
        }
      }
    }
    const { text } = await control.call<{ text: string }>("logs", { lease: lease.id, tail: 4000 });
    const out = parse(text);
    if (!out.done)
      throw new PackageError(say("julix.msg.package-manager-stopped", { output: tail(text) }), plain(text).join("\n"));
    return out.packages;
  } finally {
    control.call("release", { lease: lease.id }).catch(() => {});
  }
}

/** The log's lines as text: no colour codes, no empty lines. */
function plain(log: string): string[] {
  return log
    .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g"), "")
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => l.trim());
}

/** Why Pkg stopped, for a message: from its last `ERROR:` line on, without Julia's stack trace after it, else its last
 *  lines; whole lines, at most `lines` and `chars`. */
export function tail(log: string, lines = 8, chars = 1500): string {
  const all = plain(log);
  const at = all.findLastIndex((l) => /^\s*ERROR:/.test(l));
  let out = at >= 0 ? all.slice(at, at + lines) : all.slice(-lines);
  const stack = out.findIndex((l) => /^\s*Stacktrace:/.test(l));
  if (stack > 0) out = out.slice(0, stack);
  while (out.length > 1 && out.join("\n").length > chars) out = at >= 0 ? out.slice(0, -1) : out.slice(1);
  const text = out.join("\n");
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text;
}
