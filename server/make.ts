// Make a package from these… (julix#114, paperboat#259 P7; make-package-p7-3a9f.html), as Malachite's server/make.ts:
// Julix gathers, the CLI does the work. Which files something takes comes from each kind's `make` endings (`paperboat
// addon kinds`: paperboat knows no file types, each app and runtime declares its own); what the chosen ones become from
// `package make --dry-run`; the make from `package make` (in a hub: `--hub`, which also adds the hub.toml entry; else
// `--to` a folder), and `package install --from` it as a step of its own, so the page can say it is installing.
// Nothing here writes a package itself. What they become is worded by the kit's MakePackage, from the dry run (julix#126).
import fs from "node:fs";
import path from "node:path";
import type { Made, MakeFile } from "../shared/types.ts";

/** The CLI, `--json` added (hubs.ts `paperboat`): its answer, or a throw in its words. */
// biome-ignore lint/suspicious/noExplicitAny: the CLI's JSON, which each caller reads as its own type
export type Run = (args: string[]) => Promise<any>;
export type Kind = { kind: string; by: string; label: string; make?: string[] };

/** The kind a file goes to: the longest ending some kind's `make` has (`x.runtime.toml` is a runtime's even when an
 *  app takes every `.toml`), as the CLI chooses. */
export function kindOf(file: string, kinds: Kind[]): Kind | null {
  let best: Kind | null = null,
    len = 0;
  for (const k of kinds)
    for (const e of k.make ?? [])
      if (file.endsWith(e) && e.length > len) {
        best = k;
        len = e.length;
      }
  return best;
}

/** The files to list, each with what takes it: of `list`, the ones something takes, and the ones in `asked` (chosen in
 *  Files) even when nothing does, greyed. Never a package already made (`packages/`). */
export async function makeFiles(run: Run, list: string[], asked: Set<string> = new Set()): Promise<MakeFile[]> {
  const kinds: Kind[] = await run(["addon", "kinds"]);
  return [...new Set(list)]
    .filter((p) => asked.has(p) || !p.startsWith("packages/"))
    .map((p) => {
      const k = kindOf(p, Array.isArray(kinds) ? kinds : []);
      return { path: p, takes: k?.label ?? null, kind: k?.kind ?? null };
    })
    .filter((f) => asked.has(f.path) || f.kind)
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** `package make --dry-run`, as the kit's MakePackage takes it (MakeDry): each file and what takes it, the add-ons, and
 *  `installed`, the package of that name you have already (`package list`'s row; warned, never refused), else null:
 *  the CLI's own since paperboat#375, asked of `package list` here for an older CLI. */
export type Dry = {
  name: string;
  folder: string;
  files: { file: string; kind: string | null; label: string | null; by: string | null }[];
  addons: { kind: string; name: string; files: string[] }[];
  installed: { name: string; source?: string; hub?: string | null } | null;
};

/** What the chosen files become (`package make --dry-run`, in the hub when there is one); the kit words it. */
export async function makeDry(run: Run, hub: string | null, name: string, abs: string[]): Promise<Dry> {
  const dry: Omit<Dry, "installed"> & { installed?: Dry["installed"] } = await run([
    "package",
    "make",
    name,
    ...abs,
    ...(hub ? ["--hub", hub] : []),
    "--dry-run",
  ]);
  if (dry.installed !== undefined) return { ...dry, installed: dry.installed }; // the CLI says it (paperboat#375); `package list` only for one older than that
  const have: { name: string }[] = await run(["package", "list"]).catch(() => []);
  return { ...dry, installed: (Array.isArray(have) ? have : []).find((p) => p.name === name) ?? null };
}

/** The make: in the hub (`hub`: its root and name) or a folder. A make refused throws the CLI's words (nothing was
 *  written). */
export async function make(
  run: Run,
  o: { name: string; files: string[]; licence: string; hub?: { root: string; name: string }; folder?: string },
): Promise<Made> {
  const where = o.hub ? ["--hub", o.hub.root] : o.folder ? ["--to", o.folder] : null;
  if (!where) throw new Error("a package goes into a hub or a folder");
  const done: { folder: string; version?: string } = await run([
    "package",
    "make",
    o.name,
    ...o.files,
    ...where,
    "--license",
    o.licence,
  ]);
  return {
    name: o.name,
    version: done.version ?? madeVersion(done.folder),
    folder: done.folder,
    shown: o.hub ? `${o.hub.name}/packages/${o.name}` : done.folder,
    installed: null,
    why: null,
  };
}

/** The version make wrote, from the made folder's manifest (a CLI whose answer doesn't say it; julix#127): `[package]
 *  version`, or "" when it can't be read. */
export function madeVersion(folder: string): string {
  try {
    const toml = fs.readFileSync(path.join(folder, "paperboat-package.toml"), "utf8");
    return /^\[package\][^[]*?^\s*version\s*=\s*"([^"]*)"/m.exec(toml)?.[1] ?? "";
  } catch {
    return "";
  }
}

/** Install it for me now: `package install --from` the made folder, recorded from the hub when it is in one. How many
 *  add-ons it installed; a refusal throws the CLI's words. */
export async function installMade(run: Run, folder: string, hub: string | null): Promise<number> {
  const r = await run(["package", "install", "--from", folder, ...(hub ? ["--hub", hub] : [])]);
  return Array.isArray(r?.installed) ? r.installed.length : 0;
}

/** A licence `package make` takes: an SPDX identifier or expression, checked before it reaches the CLI. */
export const LICENCE = /^[A-Za-z0-9.+-]{1,64}( (AND|OR|WITH) [A-Za-z0-9.+-]{1,64}){0,7}$/;
/** A package name, as paperboat/lib's kPackageName (the kit's packageNameWhy). */
export const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
