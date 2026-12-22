// Loaded by the hub gateway only. Never start the desktop API for a shared hub.
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Control } from "./control.ts";
import { Examples } from "./examples.ts";
import { Folder } from "./folder.ts";
import { hubAt } from "./hubs.ts";
import { destination } from "./liveDocument.ts";
import { type Access, serveShared } from "./shared.ts";

export async function mountShared(
  root: string,
  grant: { files: readonly string[]; execute: boolean },
  authenticate: (request: IncomingMessage) => (Omit<Access, "files" | "execute"> & { actor: string }) | undefined,
) {
  hubAt(root); // a hub whose own file can't be read now is not mounted: HubUnreadable names it and why
  const examples = new Examples(undefined, { folder: root, id: process.env.PAPERBOAT_EXAMPLE });
  await examples.ready;
  const folder = new Folder(root, { hub: true, locked: (p) => examples.locked(p) });
  const files = [...new Set(grant.files)];
  if (folder.root !== root || !files.length) throw new Error("Invalid Julix workspace");
  for (const file of files) destination(folder, file);
  const control = grant.execute === true ? new Control() : undefined;
  const backend = serveShared(
    folder,
    (req) => {
      const person = authenticate(req);
      return person && { ...person, files, execute: !!control };
    },
    control,
  );
  await once(backend.server, "listening");
  return {
    port: (backend.server.address() as AddressInfo).port,
    close() {
      backend.close();
      control?.close();
    },
  };
}
