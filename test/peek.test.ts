// What the runtimes key says when Julia can't run now: paperboatd's own reason for the engines that would run its sessions
// and aren't usable, a Mac's Podman machine not made or not started most of all (paperboat#1). Fixtures are what paperboatd
// sends (Manager::runtimes and Manager::backends).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Control } from "../server/control.ts";
import { juliaState } from "../server/peek.ts";

type On = { usable: boolean; ready?: boolean; sessions: boolean; starts_machine?: boolean };
const julia = (backends: Record<string, On>) => ({
  runtimes: [{ name: "julia", version: "1.11.9", modes: ["session", "station"], backends }],
});
const control = (list: unknown, backends: unknown): Control =>
  ({ call: async (op: string) => (op === "backends" ? backends : list) }) as unknown as Control;
const row = (name: string, available: boolean, installed: boolean, reason: string) => ({
  name,
  available,
  installed,
  reason,
  detail: reason,
  rootless: false,
  selinux: false,
  listed: true,
});
const NO_MACHINE =
  "podman has no machine yet: run `paperboat runtime machine init` (it downloads 936 MB and takes 11 GB of disk)";

test("a Mac whose Podman machine is stopped: nothing to say, the next cell starts it", async () => {
  // paperboatd: podman `usable` and `starts_machine`, while `backends` has it unavailable with a reason
  const s = await juliaState(
    control(
      julia({
        podman: { usable: true, ready: true, sessions: true, starts_machine: true },
        docker: { usable: false, sessions: true },
        native: { usable: false, sessions: false },
      }),
      [row("podman", false, true, "the machine podman-machine-default is stopped"), row("docker", false, false, "")],
    ),
  );
  assert.equal(s.julia?.version, "1.11.9");
  assert.equal(s.why, undefined);
});

test("a Mac with no Podman machine yet: Julia is there, and why it can't run is paperboatd's words", async () => {
  const s = await juliaState(
    control(
      julia({
        podman: { usable: false, sessions: true },
        docker: { usable: false, sessions: true },
        native: { usable: false, sessions: false },
      }),
      [row("podman", false, true, NO_MACHINE), row("docker", false, false, "docker isn't installed")],
    ),
  );
  assert.equal(s.julia?.name, "julia");
  assert.equal(s.why, NO_MACHINE); // docker isn't installed: no reason of its own
});

test("a machine that failed to start: paperboatd's note says why", async () => {
  const note = "podman's machine podman-machine-default didn't start: VM did not boot";
  const s = await juliaState(
    control(julia({ podman: { usable: false, sessions: true }, native: { usable: false, sessions: false } }), [
      row("podman", false, true, note),
    ]),
  );
  assert.equal(s.why, note);
});

test("Linux with podman up, or a native Julia usable: nothing to say", async () => {
  const up = await juliaState(
    control(
      julia({ podman: { usable: true, ready: true, sessions: true }, native: { usable: false, sessions: true } }),
      [row("podman", true, true, "")],
    ),
  );
  assert.equal(up.why, undefined);
  const native = await juliaState(
    control(julia({ podman: { usable: false, sessions: true }, native: { usable: true, sessions: true } }), [
      row("podman", false, true, NO_MACHINE),
      row("native", true, true, ""),
    ]),
  );
  assert.equal(native.why, undefined);
});

test("only the backends that run its sessions count: a container that doesn't run them is no reason", async () => {
  const s = await juliaState(
    control(julia({ podman: { usable: false, sessions: false } }), [row("podman", false, true, "not here")]),
  );
  assert.equal(s.why, undefined);
  assert.equal((await juliaState(control({ runtimes: [] }, []))).julia, null);
});

test("no engine and no Julia on the computer: paperboatd gives no reason, and the page still says it can't run", async () => {
  // native is `available` (processes can run on this host) and yet not usable for Julia: there is no julia to run
  const s = await juliaState(
    control(julia({ podman: { usable: false, sessions: true }, native: { usable: false, sessions: true } }), [
      row("podman", false, false, ""),
      row("native", true, true, ""),
    ]),
  );
  assert.equal(s.why, "there is no podman or julia here that runs it");
});
