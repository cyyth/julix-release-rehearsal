// Package changes (paperboat#258): paperboatd passes on `packages.changed` after every install, update or remove,
// wherever it was made (the Launcher, a terminal, another app). Julix acts on those that touch a kind it uses: no
// restart for a new package, since the julia runtime's load path has the user's environment (`@paperboat`), so it works
// with `using` in the running session, and completions are asked of the session each time. An update is different:
// Julia keeps a module it loaded, so the new version takes effect after a session restart, which the page offers.
import { say, type MessageId, type Said } from "../shared/messages.ts";
import type { PackageNews } from "../shared/types.ts";

/** The kinds Julix uses: PAPERBOAT_USES, which `paperboat app open` sets from apps.toml; julia packages otherwise. */
export function usedKinds(env = process.env): string[] {
  const k = (env.PAPERBOAT_USES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return k.length ? k : ["julia-package"];
}

type Addon = { kind: string; name: string; version: string };

/** A `packages.changed` that touches a kind Julix uses (paperboat's eventForApp), as the page's news; null otherwise. */
// biome-ignore lint/suspicious/noExplicitAny: paperboat's event, JSON the function checks field by field
export function packageNews(e: Record<string, any>, kinds: string[]): PackageNews | null {
  if (e.event !== "packages.changed" || !Array.isArray(e.kinds) || !e.kinds.some((k: string) => kinds.includes(k)))
    return null;
  const mine = (l: unknown) =>
    (Array.isArray(l) ? (l as Addon[]) : [])
      .filter((a) => kinds.includes(a.kind))
      .map((a) => ({ name: a.name, version: a.version ?? "" }));
  const added = mine(e.added),
    gone = mine(e.removed);
  if (!added.length && !gone.length) return null; // its kinds meet ours, but none of our add-ons came or went
  const updated = added.flatMap((a) =>
    gone.filter((g) => g.name === a.name && g.version !== a.version).map((g) => ({ ...a, was: g.version })),
  );
  const moved = new Set(updated.map((u) => u.name));
  const p = Array.isArray(e.packages) ? e.packages[0] : null;
  return {
    type: "packages",
    ready: added.filter((a) => !moved.has(a.name)),
    removed: gone.filter((g) => !moved.has(g.name)),
    updated,
    package: p ? { name: p.name, version: p.version ?? "" } : null,
    from: String(e.from ?? ""),
  };
}

/** The page's toast for it: a new package "ControlSystems 1.10.2 is ready" · "from control 0.3.1 · completions
 *  refreshed"; an update takes effect after a session restart, which the page offers (`restart`). */
export function newsNote(n: PackageNews): { id: MessageId; title: string; detail: string; restart: boolean } {
  const by = n.package ? `from ${n.package.name}${n.package.version ? ` ${n.package.version}` : ""} · ` : "";
  const note = (s: Said, restart: boolean) => ({ id: s.id, title: s.title, detail: s.detail ?? "", restart });
  if (n.updated.length) {
    const one = n.updated[0],
      kept = n.updated.map((u) => `${u.name} ${u.was}`).join(", ");
    return note(
      n.updated.length === 1
        ? say("julix.msg.package-updated", { name: one.name, version: one.version, by, kept })
        : say("julix.msg.packages-updated", { count: n.updated.length, by, kept }),
      true,
    );
  }
  if (n.ready.length) {
    const one = n.ready[0];
    return note(
      n.ready.length === 1
        ? say("julix.msg.package-ready", { name: `${one.name}${one.version ? ` ${one.version}` : ""}`, by })
        : say("julix.msg.packages-ready", { count: n.ready.length, by, names: n.ready.map((r) => r.name).join(", ") }),
      false,
    );
  }
  return note(
    say("julix.msg.packages-removed", { names: n.removed.map((r) => r.name).join(", ") || "Julia packages", by }),
    false,
  );
}
