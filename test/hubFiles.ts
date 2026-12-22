// What the tests of the folders Julix opens (a plain folder, a hub, one that only has `.malachite/`, a hub whose
// `hub.toml` can't be read) share: a synthetic hub (Furuta Lab), what is on disk under a folder, and Julix on a folder.
import fs from "node:fs";
import path from "node:path";
import { quietCli, tempDir } from "./helpers.ts";
import { startServer, type Started } from "./server.ts";

export const HUB = 'id = "h_furuta"\nname = "Furuta Lab"\nschema = 3\n';
export const BOARD = 'name = "Damping"\ncolumns = 6\n';

/** Every file under `dir` with its text, by its path (a file that can't be read, "?"): what a test checks was or wasn't
 *  changed. */
export const files = (dir: string): Record<string, string> =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => fs.statSync(path.join(dir, f)).isFile())
      .sort()
      .map((f) => {
        try {
          return [f, fs.readFileSync(path.join(dir, f), "utf8")];
        } catch {
          return [f, "?"];
        }
      }),
  );
/** The files under `dir/<top>`. */
export const under = (dir: string, top: string) =>
  Object.fromEntries(Object.entries(files(dir)).filter(([f]) => f.startsWith(`${top}/`)));
export const put = (dir: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

export const list = (call: Started["call"]) => call("GET", "/api/boards").then((r) => r.json);
export const names = (l: { boards: { file: string }[] }) => l.boards.map((b) => b.file);

/** Julix on `lab`, then closed (its own temporary folder goes; the folder it works in stays). */
export async function julixOn(lab: string, then: (s: Started) => Promise<void>) {
  const tmp = tempDir("julix-run-");
  const s = await startServer(lab, { tmp, home: path.join(tmp, "pbhome"), bin: quietCli(path.join(tmp, "paperboat")) });
  try {
    await then(s);
  } finally {
    await s.close();
  }
}

/** The server's events, as they come on /events: what a page that is open hears. */
export async function events(s: Started) {
  const res = await fetch(`${s.url}events`);
  const reader = res.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const heard: { type: string }[] = [];
  let buf = "";
  const pump = (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) return;
      buf += new TextDecoder().decode(value);
      for (let n = buf.indexOf("\n\n"); n >= 0; n = buf.indexOf("\n\n")) {
        const m = /^data: (.*)$/m.exec(buf.slice(0, n));
        buf = buf.slice(n + 2);
        if (m) heard.push(JSON.parse(m[1]));
      }
    }
  })();
  const count = (type: string) => heard.filter((e) => e.type === type).length;
  const settle = () => new Promise((r) => setTimeout(r, 250));
  return { count, settle, stop: () => reader.cancel().then(() => pump) };
}
