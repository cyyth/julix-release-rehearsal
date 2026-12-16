// The tab strip: the scripts open in tabs, in order, the shown one, the preview a look opened (the hub's Preview tabs
// note) and the pinned ones. The kit's openTab, keepTab and afterClose do the strip's own rules; this says what each of
// the page's steps does to it. Pure but for `storedTabs` (what this browser kept); test/tabsState.test.ts runs it.
import { readStored } from "@paperboatlab/ui";
import { afterClose, keepTab, openTab, type TabStrip } from "@paperboatlab/ui/editor";

/** `held`: tabs with unsaved typing that aren't shown (useDocument.ts). */
export type TabsView = TabStrip & { pinned: ReadonlySet<string>; held?: readonly string[] };

/** At most this many kept tabs, the preview not counted. */
export const TAB_LIMIT = 12;

export type TabsAction =
  /** A file opened: kept (a double click, New, previews off) or as the preview (a look); `side`: beside the shown
   *  one, without showing it (Open to the side). */
  | { type: "tabs/open"; path: string; keep: boolean; side?: boolean }
  /** The preview becomes a normal tab, where it is: an edit, a double click, Pin, a run, Keep open. */
  | { type: "tabs/keep"; path: string }
  /** The shown script was edited: a preview shown is kept. */
  | { type: "tabs/edited" }
  /** Tabs closed, or their files gone to the trash. */
  | { type: "tabs/close"; paths: readonly string[] }
  /** A file or folder moved: its tabs follow. */
  | { type: "tabs/moved"; from: string; to: string }
  | { type: "tabs/pin"; path: string; on: boolean }
  /** The tabs that stay as pinned ones do, while their typing isn't saved. */
  | { type: "tabs/held"; paths: readonly string[] }
  /** Another workspace: none open. */
  | { type: "tabs/reset" };

export const NO_TABS: TabsView = { tabs: [], current: null, preview: null, pinned: new Set() };

const under = (x: string, from: string) => x === from || x.startsWith(`${from}/`);
/** A path after `from` moved to `to`. */
export const moveIn = (x: string, from: string, to: string) => (under(x, from) ? to + x.slice(from.length) : x);

export function tabsReducer(s: TabsView, a: TabsAction): TabsView {
  switch (a.type) {
    case "tabs/open": {
      // a pinned or the shown tab never goes to make room (only the shown one is unsaved)
      const stay = s.held?.length ? new Set([...s.pinned, ...s.held]) : s.pinned;
      const next = openTab(s, a.path, { keep: a.keep, pinned: stay, limit: TAB_LIMIT });
      return { ...s, ...next, current: a.side ? s.current : next.current, pinned: s.pinned };
    }
    case "tabs/keep":
      return keepTab(s, a.path);
    case "tabs/edited":
      return s.current !== null && s.preview === s.current ? { ...s, preview: null } : s;
    case "tabs/close": {
      const gone = a.paths;
      return {
        held: s.held,
        ...afterClose(s.tabs, s.current, gone),
        preview: s.preview && gone.includes(s.preview) ? null : s.preview,
        pinned: gone.some((p) => s.pinned.has(p)) ? new Set([...s.pinned].filter((p) => !gone.includes(p))) : s.pinned,
      };
    }
    case "tabs/moved": {
      const by = (x: string | null) => (x === null ? null : moveIn(x, a.from, a.to));
      return {
        held: s.held,
        tabs: s.tabs.map((x) => moveIn(x, a.from, a.to)),
        current: by(s.current),
        preview: by(s.preview),
        pinned: new Set([...s.pinned].map((x) => moveIn(x, a.from, a.to))),
      };
    }
    case "tabs/pin": {
      const pinned = new Set(s.pinned);
      if (a.on) pinned.add(a.path);
      else pinned.delete(a.path);
      return { ...s, pinned };
    }
    case "tabs/held":
      return { ...s, held: a.paths };
    case "tabs/reset":
      return NO_TABS;
  }
}

/** A results file: never opened as text (it opens as a Board, or says what it is). */
export const isResults = (p: string) => /\.pbr$/i.test(p);

const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isPath = (v: unknown): v is string | null => v === null || typeof v === "string";

/** The strip this browser kept (julix.tabs, .current, .preview, .pinned). An older page kept the shown tab first in
 *  julix.tabs and no julix.current, and a results file's tab (0.4: a click on a .pbr opened it as text): it isn't
 *  brought back. */
export function storedTabs(): TabsView {
  const tabs = (readStored("julix.tabs", isList) ?? []).filter((p) => !isResults(p)),
    at = readStored("julix.current", isPath),
    pv = readStored("julix.preview", isPath);
  return {
    tabs,
    current: at !== undefined ? (at && tabs.includes(at) ? at : (tabs[0] ?? null)) : (tabs[0] ?? null),
    preview: pv && tabs.includes(pv) ? pv : null,
    pinned: new Set((readStored("julix.pinned", isList) ?? []).filter((p) => !isResults(p))),
  };
}

/** How a file opens: a look (a click in Files, search, a run's error, a debug stop) in the preview tab, a kept tab,
 *  or kept beside the shown one without showing it (Open to the side). */
export type How = "look" | "keep" | "side";
