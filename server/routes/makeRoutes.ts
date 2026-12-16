// Make a package from these… (julix#114; server/make.ts): the files something takes, the dry run (the kit's
// MakePackage words it), the make, its install, and Save as .pbpkg….
import fs from "node:fs";
import path from "node:path";
import { checkWithin } from "@paperboatlab/ui/write-server";
import { say } from "../../shared/messages.ts";
import type { Entry } from "../../shared/types.ts";
import { FolderError } from "../folder.ts";
import { cli, cliFailed, paperboat } from "../hubs.ts";
import { installMade, LICENCE, make, makeDry, makeFiles, NAME } from "../make.ts";
import { real, staysIn, within } from "../paths.ts";
import type { Ctx, FolderCtx, Routes } from "./context.ts";

export const makeRoutes: Routes<FolderCtx> = {
  // the chosen ones (a folder: its files), each inside the folder, else refused; none: the folder's (Add files…)
  "POST /api/make/files": async ({ body, folder }) => {
    const asked: string[] | undefined = Array.isArray(body.paths) ? body.paths.map(String) : undefined;
    const flat = (es: Entry[]): string[] => es.flatMap((e) => (e.kind === "dir" ? flat(e.children ?? []) : [e.path]));
    const chosen = new Set<string>(),
      list: string[] = [];
    for (const p of asked ?? [""]) {
      const abs = folder.resolve(p);
      if (p && !fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory()) {
        chosen.add(p);
        list.push(p);
      } else {
        const all = flat(folder.tree());
        list.push(...(p ? all.filter((f) => f.startsWith(`${p}/`)) : all));
      }
    }
    return await makeFiles(cli(60_000), list, chosen);
  },
  "POST /api/make/dry": async (c) => await makeOrDry(c),
  "POST /api/make": async (c) => await makeOrDry(c),
  // Install it for me now: from the hub when it was made in this one
  "POST /api/make/install": async ({ str, folder, madeFolder }) => {
    const from = madeFolder(str("folder"));
    const hub = folder.hub && within(path.join(real(folder.root), "packages"), from) ? folder.root : null; // --hub takes only the hub's packages/
    return { installed: await installMade(cli(30 * 60_000), from, hub) };
  },
};

/** The make, or (`/api/make/dry`) what it would make: in the hub's packages/ when the folder is a hub's and the page
 *  says so, else into a folder the page names. */
async function makeOrDry({ body, url, folder, ws, madeHere }: FolderCtx) {
  const name = String(body.name ?? ""),
    files: string[] = Array.isArray(body.files) ? body.files.map(String) : [];
  if (!NAME.test(name)) throw new FolderError(say("julix.msg.package-name", { name }));
  if (!files.length) throw new FolderError(say("julix.msg.no-files-to-make"));
  const abs = files.map((f) => folder.resolve(f));
  const hub = folder.hub ? folder.root : null;
  if (url.pathname === "/api/make/dry") return await makeDry(cli(60_000), hub, name, abs);
  const licence = String(body.licence ?? "");
  if (!LICENCE.test(licence)) throw new FolderError(say("julix.msg.not-a-licence", { licence }));
  const inHub = body.where === "hub",
    to = typeof body.folder === "string" ? body.folder : "";
  if (inHub && !hub) throw new FolderError(say("julix.msg.not-in-hub"));
  if (!inHub && (!path.isAbsolute(to) || !fs.statSync(to, { throwIfNoEntry: false })?.isDirectory()))
    throw new FolderError(say("julix.msg.which-folder"));
  // what the CLI writes in the opened folder stays in it
  const manifest = path.join(inHub ? path.join(folder.root, "packages") : to, name, "paperboat-package.toml");
  if (inHub) {
    checkWithin(folder.root, manifest);
    checkWithin(folder.root, path.join(folder.root, ".malachite", "hub.toml"));
  } else staysIn(folder.root, manifest);
  const made = await make(cli(5 * 60_000), {
    name,
    files: abs,
    licence,
    ...(inHub ? { hub: { root: folder.root, name: ws.name } } : { folder: to }),
  });
  madeHere.add(real(made.folder));
  return made;
}

/** What needs no folder open: the made package names its own. */
export const packRoutes: Routes<Ctx> = {
  // Save as .pbpkg… (`package pack`): a made package's folder, into a folder
  "POST /api/make/pack": async ({ str, madeFolder, folder }) => {
    const from = madeFolder(str("folder")),
      to = str("to");
    for (const f of [from, to])
      if (!path.isAbsolute(f) || !fs.statSync(f, { throwIfNoEntry: false })?.isDirectory())
        throw new FolderError(say("julix.msg.not-a-folder", { path: f }));
    staysIn(folder()?.root, path.join(to, `${path.basename(from)}.pbpkg`));
    return await paperboat(["package", "pack", from, "--to", to], 5 * 60_000).catch((e) => {
      throw cliFailed(e);
    });
  },
};
