// Keys as a Mac shows them (paperboat-ui#241, julix#142): the kit's describe() writes Ctrl as ⌘ there, so a key label
// Julix writes itself goes through it. What may still spell "Ctrl …" is the registry's form the kit shows through
// describe (a command's `shortcut`, a panel's `keys`), and the keys that stay Ctrl on a Mac.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.join(import.meta.dirname, "..");
const DIRS = ["client", "server", "shared"];

const ALLOWED: [file: RegExp, line: RegExp, why: string][] = [
  [
    /./,
    /\bshortcut[:=]\s*"/,
    "a command's or a Key's shortcut: the kit's menus, search and Settings › Shortcuts describe it",
  ],
  [/./, /\bkeys[:=]\s*"/, "a panel's or the notch's keys: the kit describes them"],
  [
    /^client\/(Console|RunNotch)\.tsx$/,
    /Ctrl C\b/,
    "the console's interrupt is Ctrl C on a Mac too (ctrlKey only, as a terminal)",
  ],
  [
    /^client\/makeWords\.ts$/,
    /MAKE_WHY = "/,
    "the registry's form: commands.ts and useFiles.ts show it through describe",
  ],
  [/^client\/commands\.ts$/, /^\s*\["[\w.]+", "[^"]+", "\w+", "Ctrl /, "EDITOR_KEYS: each row is a command's shortcut"],
  [/^client\/help\.ts$/, /\btitle: "/, "a help id's title: read by the docs export and its test as written"],
  [/^shared\/messages\.ts$/, /\bfix: "/, "a server message's fix, for the docs' Messages page"],
];

test("no key label Julix writes spells Ctrl itself: each goes through the kit's describe (⌘ on a Mac)", () => {
  const found: string[] = [];
  for (const dir of DIRS) {
    const files = fs
      .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(ts|tsx|js|jsx)$/.test(f) && !f.endsWith(".d.ts"));
    for (const f of files) {
      const file = `${dir}/${f}`;
      fs.readFileSync(path.join(root, file), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)) return; // a comment
          const code = line.replace(/\s\/\/\s.*$/, "");
          if (!/\bCtrl[ +`]/.test(code) || /\bdescribe\(/.test(code)) return;
          if (ALLOWED.some(([f, l]) => f.test(file) && l.test(code))) return;
          found.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
  }
  assert.deepEqual(found, []);
});
