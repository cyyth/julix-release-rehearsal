// The "Starting Julia" toast: the session starts in the background as the folder opens (#43), one toast working to its
// end, its packages first when the folder's deps volume lacks them (the detail follows Pkg's latest line). Pure: what
// each session event does to that toast; client/useServerEvents.ts shows it, test/startingToast.test.ts runs it.
import type { MessageId } from "../../shared/messages.ts";
import type { ServerEvent } from "../../shared/types.ts";

/** A catalogue message and its values, for the toast. */
export type StartingSaid = { id: MessageId; vars?: Record<string, string> };

export type StartingStep =
  /** No toast yet: one opens, working. */
  | { step: "open"; said: StartingSaid }
  /** The open toast says what it does now, still working. */
  | { step: "update"; said: StartingSaid }
  /** The open toast ends with this. */
  | { step: "close"; said: StartingSaid }
  /** The session didn't start: why (the toast offers Retry, in place of the open one if any). */
  | { step: "failed"; error: string };

/** What a session event does to the toast, `open` while one is up; null: nothing. */
export function startingStep(e: Extract<ServerEvent, { type: "session" }>, open: boolean): StartingStep | null {
  if (e.state === "starting") {
    const said: StartingSaid = e.detail
      ? { id: e.once ? "julix.msg.julia-installing" : "julix.msg.julia-preparing", vars: { step: e.detail } }
      : { id: "julix.msg.julia-starting" };
    if (!open) return { step: "open", said };
    return e.detail ? { step: "update", said } : null;
  }
  if (e.state === "running") return open ? { step: "close", said: { id: "julix.msg.julia-ready" } } : null;
  if (e.error) return { step: "failed", error: e.error };
  return open ? { step: "close", said: { id: "julix.msg.julia-stopped" } } : null;
}
