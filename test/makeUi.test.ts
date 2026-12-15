// Make a package from these… in the page (julix#114; make-package-p7-3a9f.html, sections 2 and 3): two scripts chosen
// in Files (a click, then Ctrl click), the command search's item and the menu's ("2 files") open the kit's Make dialog
// with them; it says what they become (a Julia package), Where is the hub; Make package makes it there, installs it for
// you, and the toast says so with Show in Packages. The dialog is the kit's MakePackage (julix#126): a name you have a
// package of already is warned of, and Add files… offers the folder's other files something takes, unticked. Needs the
// built page (npm run build) and a Chrome, as fileMenu.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CTRL, skip, startApp } from "./browser.ts";
import { tempDir } from "./helpers.ts";

test("Make a package from these…: two scripts chosen in Files, made in the hub and installed for you", {
  skip,
  timeout: 90_000,
}, async () => {
  const tmp = tempDir("julix-makeui-");
  const hub = path.join(tmp, "hub"),
    cli = path.join(tmp, "paperboat"),
    said = path.join(tmp, "said");
  fs.mkdirSync(path.join(hub, ".malachite"), { recursive: true });
  fs.writeFileSync(path.join(hub, ".malachite", "hub.toml"), 'id = "h_pump"\nname = "Pump study"\nschema = 3\n');
  fs.writeFileSync(path.join(hub, "fit.jl"), "fit(x) = 2x\n");
  fs.writeFileSync(path.join(hub, "plot.jl"), "show_fit() = 1\n");
  fs.writeFileSync(path.join(hub, "notes.txt"), "a note\n");
  fs.writeFileSync(path.join(hub, "util.jl"), "helper() = 3\n");
  fs.writeFileSync(
    cli,
    `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2).filter((x) => x !== "--json");
fs.appendFileSync(${JSON.stringify(said)}, args.join(" ") + "\\n");
const [a, b] = args, opt = (k) => args[args.indexOf(k) + 1];
const files = args.slice(3).filter((x, i, all) => !x.startsWith("--") && !(all[i - 1] ?? "").startsWith("--"));
if (a === "hub" && b === "list") console.log(JSON.stringify([{ id: "h_pump", name: "Pump study", path: ${JSON.stringify(hub)} }]));
else if (a === "settings") console.log("{}");
else if (a === "package" && b === "list") console.log(JSON.stringify([{ name: "control", version: "0.3.1", source: "index:paperboat-index" }]));
else if (a === "addon" && b === "kinds") console.log(JSON.stringify([{ kind: "julia-package", by: "runtime julia", label: "Julia package", make: [".jl"] }]));
else if (a === "package" && b === "make" && args.includes("--dry-run"))
  console.log(JSON.stringify({ name: args[2], folder: "x", there: false, files: files.map((f) => ({ file: f, kind: "julia-package", label: "Julia package", by: "runtime julia" })),
    addons: [{ kind: "julia-package", name: "Mytools", files }] }));
else if (a === "package" && b === "make") console.log(JSON.stringify({ name: args[2], version: "0.2.0", folder: path.join(opt("--hub"), "packages", args[2]), files: files.length, hub: "Pump study" }));
// the install skips its app package, as paperboat 0.3.1 did (QA's B2): the toast says so, never the dry run's 1 app package
else if (a === "package" && b === "install") console.log(JSON.stringify({ name: "mytools", version: "0.2.0", installed: [], pending: [], skipped: [{ kind: "julia-package", name: "Mytools" }] }));
else console.log("[]");
`,
    { mode: 0o755 },
  );
  const app = await startApp(hub, { tmp, bin: cli });
  try {
    const page = await app.page();
    const row = (n: string) => page.getByRole("treeitem", { name: new RegExp(`^${n.replace(".", "\\.")}`) });
    await row("fit.jl").waitFor();

    // nothing chosen: the command search's item says how to choose
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Make a package from these");
    await page
      .locator(`.search-row[aria-disabled="true"][title="choose files in Files first: Shift or ${CTRL} click"]`, {
        hasText: "Make a package from these…",
      })
      .first()
      .waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");

    // a click, then Ctrl click: both chosen; the command search makes from them
    await row("fit.jl").click();
    await row("plot.jl").click({ modifiers: ["ControlOrMeta"] });
    await page.waitForFunction(
      () => document.querySelectorAll('.files-tree [role="treeitem"][aria-selected="true"]').length === 2,
    );
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Make a package from these");
    await page.locator(".search-row", { hasText: "2 files" }).first().click();
    await page.getByRole("dialog", { name: "Make a package from 2 files" }).waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Make a package from 2 files" }).waitFor({ state: "hidden" });

    // the menu on one of them: Make a package from these…, 2 files
    await row("plot.jl").click({ button: "right" });
    const item = page.locator(".file-menu").getByRole("menuitem", { name: /Make a package from these/ });
    assert.match((await item.textContent()) ?? "", /2 files/);
    await item.click();
    const dlg = page.getByRole("dialog", { name: "Make a package from 2 files" });
    await dlg.waitFor({ timeout: 5000 });
    await dlg.getByText("From Julix: the scripts you selected.", { exact: false }).waitFor();
    await dlg.getByText("fit.jl").first().waitFor();
    await dlg.getByText("plot.jl").first().waitFor();
    // a name you have a package of already: warned, from where it came; another name, no warning
    await dlg.getByRole("textbox", { name: "Name" }).fill("control");
    await dlg.getByText("A package named control is installed").waitFor({ timeout: 5000 });
    assert.match((await dlg.locator(".make-taken").textContent()) ?? "", /from paperboat-index/);
    await dlg.getByRole("textbox", { name: "Name" }).fill("mytools");
    await dlg.locator(".make-taken").waitFor({ state: "detached" });
    // Add files…: the folder's other files something takes (util.jl), unticked; notes.txt nothing takes, not offered
    await dlg.getByRole("button", { name: "Add files…" }).click();
    const util = dlg.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "util.jl" });
    await util.waitFor({ timeout: 5000 });
    assert.equal(await util.locator("input").isChecked(), false, "added unticked");
    assert.equal(
      await dlg.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "notes.txt" }).count(),
      0,
    );
    await dlg.getByText("Julia package · julia").waitFor({ timeout: 5000 }); // what it becomes
    await dlg.getByText("Mytools").first().waitFor();
    await dlg.getByText("In this hub: Pump study/packages/mytools").waitFor();
    assert.equal(await dlg.getByText("code: MIT; free, always").count(), 1);
    await dlg.getByRole("button", { name: "Make package" }).click();

    await page.getByText("mytools 0.2.0 made").first().waitFor({ timeout: 10_000 }); // the version make's answer says
    await page
      .getByText(
        "in Pump study/packages/mytools · installed, but no app package went in · paperboat package status mytools",
      )
      .waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: "Show in Packages" }).first().waitFor();
    const lines = fs.readFileSync(said, "utf8");
    assert.ok(
      lines.includes(
        `package make mytools ${path.join(hub, "fit.jl")} ${path.join(hub, "plot.jl")} --hub ${hub} --license MIT`,
      ),
      lines,
    );
    assert.ok(lines.includes(`package install --from ${path.join(hub, "packages", "mytools")} --hub ${hub}`), lines);
  } finally {
    await app.close();
  }
});
