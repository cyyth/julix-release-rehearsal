// A test's server leaves nothing open when it closes (julix#64): its connection to paperboatd goes with it, so a test
// file that reached a daemon exits when its tests are done instead of hanging on the socket.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer } from "./server.ts";

test("closing a test's server closes its connection to paperboatd", async () => {
  const tmp = tempDir("julix-serverclose-");
  const sock = path.join(tmp, "d.sock"),
    cli = path.join(tmp, "paperboat"),
    ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  quietCli(cli);
  let ended!: () => void;
  const gone = new Promise<void>((r) => (ended = r));
  let seen = 0;
  const daemon = net.createServer((c) => {
    seen++;
    c.setEncoding("utf8");
    c.on("data", (d: string) => {
      for (const line of d.split("\n").filter(Boolean))
        c.write(`${JSON.stringify({ id: JSON.parse(line).id, ok: true, result: {} })}\n`);
    });
    c.on("end", () => {
      c.end();
      ended();
    });
    c.on("error", () => {});
  });
  await new Promise<void>((r) => daemon.listen(sock, r));
  const app = await startServer(ws, { tmp, bin: cli, daemon: sock, eager: true });
  try {
    for (let i = 0; i < 100 && !seen; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(seen, "the server reached the daemon");
  } finally {
    await app.close();
  }
  const timeout = new Promise((_, no) =>
    setTimeout(() => no(new Error("the connection to paperboatd is still open")), 3000),
  );
  try {
    await Promise.race([gone, timeout]);
  } finally {
    daemon.close();
  }
});
