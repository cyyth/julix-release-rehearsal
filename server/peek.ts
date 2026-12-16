// Whether Julia can run now, for the runtimes key and Settings: the Julia runtime paperboatd lists with a session mode, and,
// when no backend that runs its sessions is usable, why, in paperboatd's own words (a Mac's Podman machine not made yet or
// that didn't start, Docker not running): Julix names what is missing instead of "no Julia runtime".
//
// paperboatd's `runtimes.list` gives each backend `usable`: it can run now, or its stopped machine would be started by a
// lease (`starts_machine`: a Mac's normal state after the idle stop). Julia can run then, so there is no reason to give.
// With no machine made yet, or one that failed to start, `usable` is false and the reasons are `backends`' rows.
import type { Control } from "./control.ts";

type Listed = {
  name: string;
  version: string;
  modes: string[];
  backends?: Record<string, { usable?: boolean; sessions?: boolean; starts_machine?: boolean }>;
};
type Backend = { name: string; available: boolean; installed?: boolean; reason?: string };

/** The Julia runtime with a session mode (or null), and `why` Julia can't run now when no backend that runs its sessions
 *  is usable: the reasons of the installed engines that aren't, or that nothing here runs it. */
export async function juliaState(control: Control): Promise<{
  julia: { name: string; version: string; modes: string[] } | null;
  why?: string;
}> {
  const list = await control.call<{ runtimes: Listed[] }>("runtimes.list");
  const julia = list.runtimes.find((r) => r.name === "julia" && r.modes.includes("session")) ?? null;
  if (!julia) return { julia: null };
  const runs = Object.entries(julia.backends ?? {}).filter(([, b]) => b.sessions !== false);
  if (!runs.length || runs.some(([, b]) => b.usable)) return { julia };
  const backends = await control.call<Backend[]>("backends").catch(() => [] as Backend[]);
  const names = runs.map(([name]) => name);
  const rows = backends.filter((b) => names.includes(b.name) && b.installed !== false && !b.available);
  const why = [...new Set(rows.map((b) => b.reason).filter((r): r is string => !!r))].join("; ");
  return { julia, why: why || nothingRuns(names) };
}

/** With no engine installed and no Julia, no row has a reason: natively `backends` only says that processes can run here.
 *  The sentence is paperboatd's own way of saying it, with what would run Julia: an engine, or `julia` itself. */
function nothingRuns(names: string[]): string {
  const what = names.map((n) => (n === "native" ? "julia" : n));
  const last = what.pop();
  return `there is no ${what.length ? `${what.join(", ")} or ` : ""}${last} here that runs it`;
}
