// The server's records as the kit's pieces take them: the tree's rows, a hub.
import type { FileEntry } from "@paperboatlab/ui/files";
import type { Hub } from "@paperboatlab/ui/hub";
import type { Entry, HubInfo } from "./api.ts";

/** The server's tree as the kit's FileTree takes it: one row per entry, its depth beside it. */
export const rows = (es: Entry[], depth = 0): FileEntry[] =>
  es.flatMap((e) => [
    { path: e.path, name: e.name, depth, kind: e.kind === "dir" ? "folder" : "file" } as FileEntry,
    ...(e.kind === "dir" ? rows(e.children ?? [], depth + 1) : []),
  ]);
export const kitHub = (h: HubInfo): Hub => ({
  id: h.id,
  name: h.name,
  place: h.place,
  path: h.shown,
  missing: h.missing,
  notHub: h.notHub,
  problem: h.problem,
  conflicts: h.conflicts,
  holds: h.holds,
});
/** The entry at a path in the server's tree. */
export const entryAt = (es: Entry[], p: string): Entry | undefined => {
  for (const e of es) {
    if (e.path === p) return e;
    const c = e.children && entryAt(e.children, p);
    if (c) return c;
  }
};
export const files = (es: Entry[]): string[] =>
  es.flatMap((e) => (e.kind === "dir" ? files(e.children ?? []) : [e.path]));
