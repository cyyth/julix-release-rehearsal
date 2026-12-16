// What is true of the container engine now, for a page that connects after paperboatd said it: Julix starts Julia before
// any page is there, so a Mac's "Starting Podman" was said to nobody. Each of the engine's events goes out with an id
// (Server-Sent Events' `id:`, which a reconnecting EventSource sends back as Last-Event-ID), so a page is told only
// what it has not heard.
export type EngineEvent = Record<string, unknown>;

type Said = { id: number; event: EngineEvent };
/** The states that hold until another event ends them, and the events that do. */
const HOLDS = new Set(["engine.starting", "engine.start_failed", "engine.machine_missing"]);
const ENDS = new Set(["engine.started", "engine.machine_made"]);

export class EngineState {
  private next = 1;
  private now?: Said & { from: number; told: boolean };
  private ended?: Said & { from: number };

  /** An event of paperboatd's, as it is sent on: its id, when it is one of the engine's states. */
  note(event: EngineEvent): number | undefined {
    const name = String(event.event);
    // the machine is being made: a page that connects now is not offered the key again (the end is still remembered)
    if (name === "machine.progress" && this.now?.event.event === "engine.machine_missing") this.now.told = false;
    if (!HOLDS.has(name) && !ENDS.has(name)) return;
    const id = this.next++;
    const from = this.now?.from ?? id;
    this.ended = ENDS.has(name) && this.now ? { id, event, from } : undefined;
    this.now = HOLDS.has(name) ? { id, event, from, told: true } : undefined;
    return id;
  }

  /** What a page that connects is told: `last` is the last id it heard, undefined for a new page. A new page hears what
   *  holds now; one that reconnects hears it unless it has, or the end of a state it heard the beginning of. */
  missed(last: number | undefined): Said | undefined {
    if (this.now) return this.now.told && (last === undefined || last < this.now.id) ? this.now : undefined;
    const e = this.ended;
    return e && last !== undefined && last >= e.from && last < e.id ? e : undefined;
  }

  /** paperboatd went: what it said is no longer known. The ids go on. */
  clear() {
    this.now = this.ended = undefined;
  }
}
