import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skip, startApp } from "./browser.ts";
import { fakeCli, tempDir } from "./helpers.ts";

test("an example package offer cancels, retries install, then retries only open", {
  skip,
  timeout: 90000,
}, async () => {
  const tmp = tempDir("julix-example-offer-");
  const log = path.join(tmp, "commands.log");
  const installs = path.join(tmp, "install-count");
  const installed = path.join(tmp, "installed");
  const openFailed = path.join(tmp, "open-failed");
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(ws);
  fs.writeFileSync(path.join(ws, "a.jl"), "# offer test\n");
  const example = {
    id: "julixplot/03-plots",
    app: "julix",
    kind: "",
    name: "03-plots",
    description: "Plots",
    path: null,
    root: null,
    source: "index",
    package: "julixplot",
    version: "0.2.0",
    index: "paperboatlab",
  };
  const readyExample = {
    ...example,
    kind: "julix",
    name: "03 Plots",
    path: path.join(tmp, "home", "examples", "julixplot", "03-plots"),
    root: path.join(tmp, "home", "examples"),
    source: "package",
  };
  const cli = fakeCli(
    path.join(tmp, "paperboat"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2).join(" ");
const log = ${JSON.stringify(log)};
const installed = ${JSON.stringify(installed)};
const openFailed = ${JSON.stringify(openFailed)};
fs.appendFileSync(log, args + "\\n");
const base = ${JSON.stringify({
      id: "julix/01-matrices",
      app: "julix",
      kind: "julix",
      name: "01 Matrices",
      description: "Arrays and linear algebra",
      path: "/x/julix/01-matrices",
    })};
const offered = ${JSON.stringify(example)};
const ready = ${JSON.stringify(readyExample)};
if (args === "settings" || args.startsWith("settings ")) {
  console.log("{}");
} else if (args === "example list --app julix --index --json") {
  console.log(JSON.stringify(fs.existsSync(installed) ? [base, ready] : [base, offered]));
} else if (args === "example list --app julix --json") {
  console.log(JSON.stringify([base]));
} else if (args === "hub list --json") {
  console.log("[]");
} else if (args === "package install julixplot --dry-run --json") {
  console.log(JSON.stringify({ dry_run: true, ok: true, addons: [{ kind: "julia-package", name: "JulixPlot", state: "install" }] }));
} else if (args === "package install julixplot --json") {
  let count = 0;
  try { count = Number(fs.readFileSync(${JSON.stringify(installs)}, "utf8")); } catch {}
  fs.writeFileSync(${JSON.stringify(installs)}, String(count + 1));
  if (count === 0) {
    console.log(JSON.stringify({ error: "temporary install failure" }));
    process.exitCode = 2;
  } else {
    fs.writeFileSync(installed, "yes");
    console.log(JSON.stringify({ ok: true }));
  }
} else if (args.startsWith("example open julixplot/03-plots ")) {
  if (!fs.existsSync(installed)) {
    console.log(JSON.stringify({ error: "package julixplot is not installed", install: { package: "julixplot", version: "0.2.0", command: "paperboat package install julixplot" } }));
    process.exitCode = 2;
  } else if (!fs.existsSync(openFailed)) {
    fs.writeFileSync(openFailed, "failed once");
    console.log(JSON.stringify({ error: "temporary open failure" }));
    process.exitCode = 2;
  } else {
    console.log(JSON.stringify({ ...ready, session: "opened" }));
  }
} else {
  console.log("[]");
}
`,
  );
  const app = await startApp(ws, { tmp, bin: cli, daemon: "real" });
  try {
    const page = await app.page({ viewport: { width: 1400, height: 860 }, reducedMotion: "reduce" });
    await page.locator(".filesp").getByText("a.jl", { exact: true }).click();
    await page.locator(".cm-content").waitFor();
    const commands = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
    const installCount = () => commands().filter((command) => command === "package install julixplot --json").length;
    const opens = () => commands().filter((command) => command.startsWith("example open julixplot/03-plots "));
    const openCount = () => opens().length;
    const offer = async () => {
      await page.locator(".cm-content").focus();
      await page.keyboard.press("Control+k");
      const search = page.locator(".search-box");
      await search.getByRole("combobox").fill("03-plots");
      await search.getByText(/Open example: 03-plots/).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Install and open", exact: true }).waitFor();
      return dialog;
    };

    let dialog = await offer();
    await dialog.getByRole("button", { name: /Cancel/ }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(installCount(), 0);
    assert.equal(openCount(), 0);

    dialog = await offer();
    await dialog.getByRole("button", { name: "Install and open", exact: true }).click();
    await dialog
      .getByRole("alert")
      .getByText(/Install failed:/)
      .waitFor();
    assert.equal(installCount(), 1);
    assert.equal(openCount(), 0);

    await dialog.getByRole("button", { name: "Install and open", exact: true }).click();
    await dialog
      .getByRole("alert")
      .getByText(/Installed, but the example could not open/)
      .waitFor();
    assert.equal(installCount(), 2);
    assert.equal(openCount(), 1);

    await dialog.getByRole("button", { name: "Open example", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(installCount(), 2);
    assert.equal(openCount(), 2);
    assert.ok(opens().every((command) => command.includes(`--to ${ws} --json`)));
  } finally {
    await app.close();
  }
});
