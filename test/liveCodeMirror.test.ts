import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EditorState } from "@codemirror/state";
import { initialScript, replacements, savedBytes } from "./scriptSaveFixture.ts";

const checkout = fileURLToPath(new URL("..", import.meta.url));
const check = (root: string) =>
  spawnSync("bash", [path.join(checkout, "scripts/check-codemirror.sh"), root], { encoding: "utf8" });

test("the installed app and connector load the same CodeMirror ChangeSet class", () => {
  const result = check(checkout);
  assert.equal(result.status, 0, result.stderr);
});

test("script steps use the connector's decoder even with an identical second state module installed", async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "duplicate-state-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ["server", "shared", "node_modules/@paperboatlab/collab", "node_modules/@codemirror/state"])
    fs.cpSync(path.join(checkout, dir), path.join(root, dir), { recursive: true });
  fs.copyFileSync(path.join(checkout, "package.json"), path.join(root, "package.json"));
  for (const name of ["@marijn", "@paperboatlab/ui"])
    fs.symlinkSync(path.join(checkout, "node_modules", name), path.join(root, "node_modules", name), "dir");
  fs.cpSync(
    path.join(root, "node_modules/@codemirror/state"),
    path.join(root, "node_modules/node_modules/@codemirror/state"),
    { recursive: true },
  );
  const resolution = check(root);
  assert.equal(resolution.status, 1, resolution.stderr);
  assert.match(resolution.stderr, /loaded distinct CodeMirror ChangeSet classes/);

  const { Folder } = (await import(
    pathToFileURL(path.join(root, "server/folder.ts")).href
  )) as typeof import("../server/folder.ts");
  const { liveDocument } = (await import(
    pathToFileURL(path.join(root, "server/liveDocument.ts")).href
  )) as typeof import("../server/liveDocument.ts");

  for (const { kind, text, eol } of replacements)
    await t.test(kind, () => {
      const workspace = fs.mkdtempSync(path.join(root, "work-"));
      const document = "sample.jl";
      const file = path.join(workspace, document);
      fs.writeFileSync(file, initialScript);
      const open = () =>
        liveDocument(
          new Folder(workspace, { hub: true }),
          document,
          () => true,
          () => {},
        );
      const scope = { workspace, document, window: "first", actor: "editor" };
      const peer = { ...scope, window: "second", actor: "peer" };
      const fresh = { ...scope, window: "third", actor: "reader" };
      const live = open();
      const joined = live.handle(scope, "join", {});
      assert.equal(joined.status, 200);
      assert.equal(live.handle(peer, "join", {}).body?.text, initialScript);

      let editor = EditorState.create({ doc: initialScript.slice(1) });
      const inputs = kind === "131-step typing" ? [...text] : [text];
      if (kind === "131-step typing") assert.equal(inputs.length, 131);
      const steps = inputs.map((insert, index) => {
        const from = index === 0 ? 0 : editor.doc.length;
        const edit = editor.update({ changes: { from, to: editor.doc.length, insert } });
        editor = edit.state;
        const breaks: [number, string][] = [];
        for (let pos = insert.indexOf("\n"); pos !== -1; pos = insert.indexOf("\n", pos + 1))
          breaks.push([from + pos, eol]);
        const delta = edit.changes.toJSON();
        return breaks.length ? { delta, breaks } : delta;
      });
      const submit = (values: unknown[]) =>
        live.handle(scope, "steps", { ...joined.body, batch: "edit", steps: values });
      assert.equal(submit([steps[0], { delta: [[0, "x"]], breaks: [[1, "\r\n"]] }]).status, 422);
      assert.equal(live.head().version, 0);
      assert.equal(fs.readFileSync(file, "utf8"), initialScript);

      assert.equal(submit(steps).status, 200);
      assert.equal(live.head().saved, true);
      assert.equal(fs.readFileSync(file, "utf8"), savedBytes(text, eol));
      assert.equal(live.handle(peer, "join", {}).body?.text, savedBytes(text, eol));
      assert.equal(open().handle(fresh, "join", {}).body?.text, savedBytes(text, eol));
    });
});
