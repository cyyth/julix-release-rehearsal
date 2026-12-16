// What any test may share: a temporary folder, the environment set for a test and put back after it, and a stand-in
// for the paperboat CLI (PAPERBOAT_BIN) that answers what a test needs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A new empty folder under the system's temporary folder, by its real path (the server compares real paths). */
export const tempDir = (prefix: string) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

/** Sets the variables in `set` (undefined: unset) and returns what puts each back as it was. */
export function setEnv(set: Record<string, string | undefined>): () => void {
  const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  const apply = (values: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(values))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  };
  apply(set);
  return () => apply(before);
}

/** Writes an executable script at `file` (with its own `#!` line) and returns its path. */
export function fakeCli(file: string, script: string) {
  fs.writeFileSync(file, script, { mode: 0o755 });
  return file;
}

/** A paperboat CLI at `file` that knows nothing: `{}` for `settings`, `[]` for anything else. */
export const quietCli = (file: string) =>
  fakeCli(file, `#!/usr/bin/env node\nconsole.log(process.argv[2] === "settings" ? "{}" : "[]");\n`);

/** A paperboat CLI at `tmp/paperboat` whose `settings` reads and `settings set` merges into `tmp/home/settings.json`,
 *  as the real one does (`$fill`: only what is missing); `[]` for anything else. */
export function settingsCli(tmp: string) {
  const file = path.join(tmp, "home", "settings.json");
  return fakeCli(
    path.join(tmp, "paperboat"),
    `#!/usr/bin/env node
const fs = require("node:fs"), f = ${JSON.stringify(file)};
if (process.argv[2] !== "settings") { console.log("[]"); process.exit(0); }
let s = {}; try { s = JSON.parse(fs.readFileSync(f, "utf8")); } catch {}
const p = JSON.parse(fs.readFileSync(0, "utf8") || "{}"), fill = p.$fill; delete p.$fill;
for (const [k, v] of Object.entries(p)) if (!fill || !(k in s)) s[k] = v;
s.rev = (s.rev || 0) + 1;
fs.mkdirSync(require("node:path").dirname(f), { recursive: true });
fs.writeFileSync(f + ".tmp", JSON.stringify(s)); fs.renameSync(f + ".tmp", f);
console.log(JSON.stringify(s));
`,
  );
}

/** The system a binary at `file` is built for, when it isn't `platform`: "Linux" (ELF) or "macOS" (Mach-O). Undefined
 *  when it runs here, or is a script or not there. A Linux build fails on a Mac with ENOEXEC (julix#143). */
export function builtElsewhere(file: string, platform: string = process.platform): string | undefined {
  const head = Buffer.alloc(4);
  try {
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, head, 0, 4, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
  const magic = head.readUInt32BE(0);
  const os =
    magic === 0x7f454c46 ? "linux" : [0xcffaedfe, 0xcefaedfe, 0xcafebabe].includes(magic) ? "darwin" : undefined;
  return os && os !== platform ? { linux: "Linux", darwin: "macOS" }[os] : undefined;
}

/** Frame tests on a shared runner: a task over 50 ms that the runner's own load causes shows in one round and not the next,
 *  a real slowdown shows in every round. So the round runs up to `rounds` times and the test passes at the first one with
 *  no long task; it fails with every round's tasks when none was clean (julix#286). */
export async function calmRound(rounds: number, round: () => Promise<number[]>): Promise<number[][]> {
  const seen: number[][] = [];
  for (let i = 0; i < rounds; i++) {
    const long = await round();
    seen.push(long);
    if (long.length === 0) break;
  }
  return seen;
}
