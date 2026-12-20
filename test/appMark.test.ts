// The app mark (QA of the top bar, J1): the kit's AppMark finds its frames beside the page (`marks/<app>/…` from the
// document's base URL, paperboat-ui#271), not beside the chunk its code landed in, and the build copies them to
// dist/marks/julix, next to index.html. Needs the built page (npm run build); skipped without it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const dist = path.join(process.cwd(), "dist");
const built = fs.existsSync(path.join(dist, "index.html"));

test("the mark's frames are beside the page, where AppMark looks for them", {
  skip: !built && "no dist/ (npm run build)",
}, () => {
  const js = (fs.readdirSync(dist, { recursive: true }) as string[]).filter((f) => f.endsWith(".js"));
  // Match the relative frame loader. A separate kit helper builds absolute /marks/ links for other apps.
  const loaders = js.filter((f) => /`marks\/\$\{/.test(fs.readFileSync(path.join(dist, f), "utf8")));
  assert.ok(loaders.length > 0, "AppMark is in the bundle");
  for (const f of loaders)
    assert.ok(fs.readFileSync(path.join(dist, f), "utf8").includes("baseURI"), `${f} finds the marks beside the page`);
  for (const frame of ["rest.webp", "01.webp"])
    assert.ok(fs.existsSync(path.join(dist, "marks/julix", frame)), `marks/julix/${frame} isn't beside index.html`);
});
