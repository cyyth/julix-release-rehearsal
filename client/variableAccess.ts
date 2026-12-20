import { api, guestMode, type Values } from "./api.ts";
import type { SeriesEdit } from "../shared/types.ts";
import type { Num } from "../shared/numbers.ts";

type Numbers = Num | Num[] | Num[][];
export type VariableAccess = {
  value: Values | null;
  set: (value: Numbers) => Promise<unknown>;
  series: (patch: SeriesEdit) => Promise<unknown>;
};

// The editor owns the revision it actually opened, even as the inspector
// refreshes. Chain rapid commits on the preceding receipt, never on a peer's.
export async function readVariable(name: string, window?: string): Promise<VariableAccess> {
  if (!guestMode)
    return {
      value: await api.values(name),
      set: (value) => api.setValues(name, value),
      series: (patch) => api.editSeries(name, patch),
    };
  if (!window) throw new Error("Reconnect to inspect variables.");
  async function send(route: string, fields: object) {
    const body = JSON.stringify({ window, name, ...fields });
    for (let attempt = 0; ; attempt++) {
      const reply = await fetch(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(60000),
      }).catch(() => null);
      const receipt = reply?.ok ? await reply.json().catch(() => null) : null;
      if (!reply || reply.status >= 500 || (reply.ok && typeof receipt?.stamp !== "string")) {
        if (!attempt) continue;
        throw new Error("No reply from Julia. Reconnect and check the value before editing again.");
      }
      if (!reply.ok)
        throw new Error(
          reply.status === 409
            ? "The workspace changed. Reopen the variable to edit its latest value."
            : reply.status === 403 || reply.status === 401
              ? "Julia access ended."
              : "Julia could not apply this request. Check the value and reopen the variable.",
        );
      return receipt as { stamp: string; value: Values | null };
    }
  }
  const first = await send("values", {});
  let turn = Promise.resolve(first.stamp);
  function write(change: object) {
    const previous = turn;
    const result = previous.then(
      async (stamp) => (await send("edit", { ...change, stamp, request: crypto.randomUUID() })).stamp,
    );
    turn = result.catch(() => previous);
    return result;
  }
  return { value: first.value, set: (value) => write({ value }), series: (patch) => write({ patch }) };
}
