// The examples (paperboat#72, #75, #296): the list for Ctrl K, opening one in place, its Copy, and the offer to install
// the package an example comes with.
import path from "node:path";
import { cliFailed, copyExample, installPackage, openExample, packagePlan } from "../hubs.ts";
import { exampleLocked } from "../folder.ts";
import { absolute, staysIn } from "../paths.ts";
import { type Ctx, Reply, type Routes } from "./context.ts";

export const exampleRoutes: Routes<Ctx> = {
  // Open example: in Ctrl K (paperboat#72)
  "GET /api/examples": async ({ known }) => await known.all(),
  // the offer to install an example's package (paperboat#296): what it adds
  "POST /api/examples/plan": async ({ str }) =>
    await packagePlan(str("package")).catch((e) => {
      throw cliFailed(e);
    }),
  // Install and open: the package, then the list again (its examples, their root)
  "POST /api/examples/install": async ({ str, known }) => {
    await installPackage(str("package")).catch((e) => {
      throw cliFailed(e);
    });
    await known.refresh();
    return await known.all();
  },
  // in place; its Copy goes to `to` (an example's window passes its own on, null: none), else this workspace's
  // folder, if one is open (paperboat#75) (an example open here is no place for one: its Copy then asks where)
  "POST /api/examples/open": async ({ body, str, known, workspace }) => {
    await known.ready;
    const ws = workspace();
    const to = !("to" in body)
      ? ws?.readOnly
        ? undefined
        : ws?.root
      : body.to == null
        ? undefined
        : absolute(str("to"));
    if (to && known.locked(to)) throw exampleLocked(to);
    const r = await openExample(str("id"), to).catch((e: Error & { extra?: { install?: unknown } }) => {
      if (e.extra?.install) return { error: e.message, install: e.extra.install }; // a package's you don't have: the page offers it
      throw cliFailed(e);
    });
    return new Reply(r && typeof r === "object" && "install" in r ? 409 : 200, r);
  },
  // the banner's Copy: into `to`, the copy opened in a new window
  "POST /api/examples/copy": async ({ str, known, folder }) => {
    const to = absolute(str("to")); // a whole path, so never an option
    await known.ready;
    if (known.locked(to)) throw exampleLocked(str("to")); // a copy goes outside the examples
    staysIn(folder()?.root, path.join(to, "example.toml"));
    return await copyExample(str("id"), to).catch((e) => {
      throw cliFailed(e);
    });
  },
};
