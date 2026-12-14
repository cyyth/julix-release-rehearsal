// Opening a file in the tab strip: a look (the preview tab), a kept tab, or beside the shown one; the preview kept;
// and a debug run's stop, which shows the Debug tab and the file it waits in.
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import type { Paused } from "./api.ts";
import type { PanelId } from "./commands.ts";
import { usePage } from "./state/page.tsx";
import type { How } from "./state/tabs.ts";
import type { WorkspaceTab } from "./WorkspacePanel.tsx";

/** `previewTabs`: Settings › Editor › Preview tabs (off: every open is kept). */
export function useOpen(previewTabs: boolean) {
  const { dispatch } = usePage();
  // Settings › Editor › Preview tabs: off, every open is kept
  const looks = useRef(true);
  looks.current = previewTabs;
  const open = useCallback(
    (p: string, how: How = "keep") => {
      dispatch({ type: "tabs/open", path: p, keep: how !== "look" || !looks.current, side: how === "side" });
    },
    [dispatch],
  );
  /** The preview becomes a normal tab, where it is: an edit, a double click, Pin, a run, Keep open. */
  const keep = useCallback(
    (p: string | null) => {
      if (p) dispatch({ type: "tabs/keep", path: p });
    },
    [dispatch],
  );
  return { open, keep };
}

/** A debug run waits (or goes on). */
export function useStopped(o: {
  open: (path: string, how?: How) => void;
  currentRef: RefObject<string | null>;
  setWorkspaceTab: (t: WorkspaceTab) => void;
  setHidden: Dispatch<SetStateAction<Record<PanelId, boolean>>>;
}) {
  const { open, currentRef, setWorkspaceTab, setHidden } = o;
  const { dispatch } = usePage();
  // the Debug tab shows, and the file it waits in
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  return useCallback(
    (p: Paused | null) => {
      dispatch({ type: "paused", paused: p });
      if (p) {
        setWorkspaceTab("debug");
        setHidden((h) => (h.r ? { ...h, r: false } : h));
        if (p.source !== currentRef.current) open(p.source, "look");
      }
    },
    [open],
  );
}
