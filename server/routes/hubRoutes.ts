// Malachite's hubs (Connect to a hub, New hub…, Open in Malachite) and the Paperboat Launcher's pages.
import { say } from "../../shared/messages.ts";
import { FolderError } from "../folder.ts";
import { cliFailed, holds, hubs, paperboat } from "../hubs.ts";
import type { Ctx, Routes } from "./context.ts";

export const hubRoutes: Routes<Ctx> = {
  // with what each holds, for Connect to a hub
  "GET /api/hubs": async ({ userHubs }) =>
    (await userHubs()).map((h) => (h.missing ? h : { ...h, holds: holds(h.path) })),
  // New hub…: Malachite makes it (paperboat hub new), Julix works in it
  "POST /api/hubs/new": async ({ str, workIn, known }) => {
    const name = str("name").trim();
    if (!name || /[\\/"]/.test(name)) throw new FolderError(say("julix.msg.hub-name"));
    const made = (await paperboat(["hub", "new", name]).catch((e) => {
      throw cliFailed(e);
    })) as { id: string; path: string };
    await known.ready;
    return workIn(made.path, { id: made.id, name }); // a hub when Malachite made it one: its own .paperboat/hub.toml
  },
  // Open in Malachite: its page on the hub; the page morphs or opens a window as the setting says (the kit's
  // openInApp), never a window the CLI opens (QA of Morph mode, B3; articula#175)
  "POST /api/hubs/malachite": async ({ str }) => {
    const h = (await hubs()).find((x) => x.id === str("id") && !x.missing);
    if (!h) throw new FolderError(say("julix.msg.hub-unknown"), 404);
    const s = (await paperboat(["app", "open", "malachite", h.path, "--no-open"], 60_000).catch((e) => {
      throw cliFailed(e);
    })) as { url: string };
    return { url: s.url };
  },
  // Manage runtimes…: the Launcher on Runtimes › julia (paperboat#69); Show in Packages (julix#114)
  "POST /api/launcher": async ({ body }) => {
    const page = body.page === "packages" ? ["--page", "packages"] : ["--page", "runtimes", "--runtime", "julia"];
    await paperboat(["launcher", ...page]).catch((e) => {
      throw cliFailed(e);
    });
    return {};
  },
};
