// The runtimes key (REBRAND "Runtimes key": one key, never a row of pills): the kit's RuntimesKey with the
// folder's Julia session as its row (the kit's sessionRuntime). Julix asks paperboatd while the peek is open, on
// opening and on every change (the kit's useRuntimesPeek).
// (The Panels key beside it is @paperboatlab/ui's PanelsKey.)
import { RuntimesKey, sessionRuntime, useRuntimesPeek, type Runtime } from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import { api } from "./api.ts";
import { say } from "../shared/messages.ts";

import { PACKAGES } from "./commands.ts";
export { PACKAGES };

export function JuliaRuntimes({
  guest,
  running,
  starting,
  version,
}: {
  guest?: import("./guest.tsx").Guest;
  running: boolean;
  starting: boolean;
  version: number;
}) {
  const { peek, error, act, onOpenChange } = useRuntimesPeek(api.runtimes, version);
  if (guest) {
    // Shared sessions receive scoped updates over the existing runtime stream.
    // The desktop daemon and its session-wide controls stay on the host.
    const { session, runs } = guest.runtime;
    const active = runs?.find((r) => r.state === "running" || r.state === "cancelling");
    const state = session?.failed
      ? "failed"
      : starting || session?.state === "starting"
        ? "starting"
        : active
          ? "busy"
          : session?.state === "running"
            ? "idle"
            : "off";
    const row: Runtime = {
      id: "jl",
      name: session?.version ? `Julia ${session.version}` : "Julia",
      lang: "julia",
      state,
      via: session?.backend,
      now: active ? baseName(active.path) : session?.detail,
      note: session?.failed ? "Julia could not start. Start Julia again to retry." : undefined,
      onInterrupt: active?.mine && active.cancellable ? () => guest.cancel(active.id) : undefined,
      onStart: state === "off" || state === "failed" ? guest.start : undefined,
    };
    return (
      <RuntimesKey
        scope="this folder"
        runtimes={runs ? [row] : []}
        footer={() => <span>{runs ? "Shared Julia session" : "Edit only. Running Julia needs host permission."}</span>}
      />
    );
  }
  const s = peek?.sessions[0],
    name = `Julia ${peek?.julia?.version ?? ""}`.trim();
  const rows: Runtime[] | undefined = !peek
    ? undefined
    : !peek.julia && !s
      ? []
      : [
          s
            ? sessionRuntime(s, {
                id: "jl",
                name,
                lang: "julia",
                busy: !!s.running,
                now: s.running
                  ? `${baseName(s.running.source)}${s.running.kind === "console" ? "" : `, line ${s.running.line}`}`
                  : undefined,
                onInterrupt: () => act(api.interrupt),
                onRestart: () => act(api.restart),
              })
            : { id: "jl", name, lang: "julia", state: "off" },
        ];
  return (
    <RuntimesKey
      scope="this folder"
      runtimes={rows}
      count={peek?.sessions.length}
      live={running || starting}
      error={
        error ||
        (peek && !peek.julia && !s
          ? say("julix.msg.no-julia-runtime").title
          : peek?.why && !s
            ? say("julix.msg.julia-cant-run", { why: peek.why }).title
            : undefined)
      }
      onOpenChange={onOpenChange}
      footer={() => <span>This folder is the Julia project. {PACKAGES}.</span>}
    />
  );
}
