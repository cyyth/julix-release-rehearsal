// A binary built for another system is told apart before it is started (test/helpers.ts builtElsewhere): the handoff
// e2e skips and says why on a Mac given Linux's release, rather than failing with ENOEXEC (julix#143).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { builtElsewhere, tempDir } from "./helpers.ts";

test("an ELF binary is Linux's, a Mach-O one macOS's; a script or a missing file runs anywhere", () => {
  const tmp = tempDir("julix-built-");
  try {
    const file = (name: string, head: number[]) => {
      const f = path.join(tmp, name);
      fs.writeFileSync(f, Buffer.from([...head, 0, 0, 0, 0]));
      return f;
    };
    const elf = file("elf", [0x7f, 0x45, 0x4c, 0x46]),
      macho = file("macho", [0xcf, 0xfa, 0xed, 0xfe]),
      fat = file("fat", [0xca, 0xfe, 0xba, 0xbe]);
    assert.equal(builtElsewhere(elf, "darwin"), "Linux");
    assert.equal(builtElsewhere(elf, "linux"), undefined);
    assert.equal(builtElsewhere(macho, "linux"), "macOS");
    assert.equal(builtElsewhere(fat, "linux"), "macOS");
    assert.equal(builtElsewhere(macho, "darwin"), undefined);
    fs.writeFileSync(path.join(tmp, "sh"), "#!/bin/sh\n");
    assert.equal(builtElsewhere(path.join(tmp, "sh"), "darwin"), undefined);
    assert.equal(builtElsewhere(path.join(tmp, "gone"), "darwin"), undefined);
    assert.equal(builtElsewhere(process.execPath), undefined); // this node
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
