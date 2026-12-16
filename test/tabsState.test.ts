// client/state/tabs.ts without a browser: what the page's steps do to the tab strip (bundled with the kit, whose
// openTab, keepTab and afterClose it uses).
import assert from "node:assert/strict";
import { test } from "node:test";
import { bundled } from "./bundle.ts";

type TabsModule = typeof import("../client/state/tabs.ts");
const { NO_TABS, TAB_LIMIT, tabsReducer } = await bundled<TabsModule>("client/state/tabs.ts");
type Action = Parameters<typeof tabsReducer>[1];
const apply = (...actions: Action[]) => actions.reduce(tabsReducer, NO_TABS);
const strip = (s: ReturnType<typeof apply>) => ({
  tabs: [...s.tabs],
  current: s.current,
  preview: s.preview,
  pinned: [...s.pinned],
});

test("a look opens the preview, which the next look replaces; a kept open stays", () => {
  const s = apply(
    { type: "tabs/open", path: "a.jl", keep: true },
    { type: "tabs/open", path: "b.jl", keep: false },
    { type: "tabs/open", path: "c.jl", keep: false },
  );
  assert.deepEqual(strip(s), { tabs: ["a.jl", "c.jl"], current: "c.jl", preview: "c.jl", pinned: [] });
});

test("an edit or Keep open keeps the preview where it is", () => {
  const s = apply({ type: "tabs/open", path: "a.jl", keep: true }, { type: "tabs/open", path: "b.jl", keep: false });
  assert.equal(tabsReducer(s, { type: "tabs/edited" }).preview, null);
  assert.equal(tabsReducer(s, { type: "tabs/keep", path: "b.jl" }).preview, null);
  assert.equal(tabsReducer(s, { type: "tabs/keep", path: "a.jl" }), s, "a kept tab: nothing changes");
  const other = tabsReducer(s, { type: "tabs/open", path: "a.jl", keep: true });
  assert.equal(tabsReducer(other, { type: "tabs/edited" }), other, "an edit while a kept tab shows: nothing changes");
});

test("Open to the side adds the tab and leaves the shown one", () => {
  const s = apply(
    { type: "tabs/open", path: "a.jl", keep: true },
    { type: "tabs/open", path: "b.jl", keep: true, side: true },
  );
  assert.deepEqual([[...s.tabs], s.current], [["a.jl", "b.jl"], "a.jl"]);
});

test(`at most ${TAB_LIMIT} kept tabs: the oldest goes, never a pinned or the shown one`, () => {
  let s = apply({ type: "tabs/open", path: "0.jl", keep: true }, { type: "tabs/pin", path: "0.jl", on: true });
  for (let i = 1; i <= TAB_LIMIT; i++) s = tabsReducer(s, { type: "tabs/open", path: `${i}.jl`, keep: true });
  assert.equal(s.tabs.length, TAB_LIMIT);
  assert.ok(s.tabs.includes("0.jl"), "the pinned tab stays");
  assert.ok(!s.tabs.includes("1.jl"), "the oldest unpinned one went");
});

test("closing tabs, or their files going to the trash: the shown one moves on, the preview and pins go with them", () => {
  const s = apply(
    { type: "tabs/open", path: "a.jl", keep: true },
    { type: "tabs/open", path: "b.jl", keep: true },
    { type: "tabs/pin", path: "b.jl", on: true },
    { type: "tabs/open", path: "c.jl", keep: false },
  );
  const after = tabsReducer(s, { type: "tabs/close", paths: ["b.jl", "c.jl"] });
  assert.deepEqual(strip(after), { tabs: ["a.jl"], current: "a.jl", preview: null, pinned: [] });
  const one = tabsReducer(s, { type: "tabs/close", paths: ["a.jl"] });
  assert.equal(one.pinned, s.pinned, "no pinned tab closed: the same pins");
});

test("a folder moved: its tabs, the shown one, the preview and the pins follow", () => {
  const s = apply(
    { type: "tabs/open", path: "src/a.jl", keep: true },
    { type: "tabs/pin", path: "src/a.jl", on: true },
    { type: "tabs/open", path: "src2/x.jl", keep: true },
    { type: "tabs/open", path: "src/b.jl", keep: false },
  );
  assert.deepEqual(strip(tabsReducer(s, { type: "tabs/moved", from: "src", to: "lib" })), {
    tabs: ["lib/a.jl", "src2/x.jl", "lib/b.jl"],
    current: "lib/b.jl",
    preview: "lib/b.jl",
    pinned: ["lib/a.jl"],
  });
});

test("pin and unpin; another workspace starts with none open", () => {
  const s = apply({ type: "tabs/open", path: "a.jl", keep: true }, { type: "tabs/pin", path: "a.jl", on: true });
  assert.deepEqual([...s.pinned], ["a.jl"]);
  assert.deepEqual([...tabsReducer(s, { type: "tabs/pin", path: "a.jl", on: false }).pinned], []);
  assert.equal(tabsReducer(s, { type: "tabs/reset" }), NO_TABS);
});

test("a tab with unsaved typing doesn't go to make room for another (#320)", () => {
  const opens = Array.from(
    { length: TAB_LIMIT + 2 },
    (_, i): Action => ({ type: "tabs/open", path: `${i}.jl`, keep: true }),
  );
  const s = apply(opens[0], { type: "tabs/held", paths: ["0.jl"] }, ...opens.slice(1));
  assert.ok(s.tabs.includes("0.jl"));
  assert.equal(s.tabs.length, TAB_LIMIT);
  assert.deepEqual([...s.pinned], []);
});
