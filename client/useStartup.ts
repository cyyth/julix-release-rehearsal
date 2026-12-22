// The page as it opens: what the server says of the workspace and its session, the tabs this browser kept (when they
// belong to it), the tree, the figures, the runs so far; and a deep link (?open=) that opens a file.
import { type Example, readStored, type useToasts, writeStored } from "@paperboatlab/ui";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { api, guestMode, listen, type Paused } from "./api.ts";
import { brief } from "../shared/messages.ts";
import { docsUrl, setDocsVersion, toast } from "./help.ts";
import { usePage } from "./state/page.tsx";
import type { How } from "./state/tabs.ts";
import { leaveExample } from "./useWorkspace.ts";

type Toasts = ReturnType<typeof useToasts>;

/** What the server says as the page opens (GET /api/workspace). */
type Opened = Awaited<ReturnType<typeof api.workspace>>;

export function useFirstLoad(o: {
  readHubs: () => unknown;
  readRecent: () => unknown;
  setExamples: (e: Example[]) => void;
  setInfo: (v: Opened) => void;
  /** The "Starting Julia" toast, while it is up. */
  starting: RefObject<number | null>;
  show: Toasts["show"];
  notStarted: (error: string, id: number | null) => void;
  open: (path: string, how?: How) => void;
  reload: () => unknown;
  reloadFigures: () => unknown;
  stopped: (p: Paused | null) => void;
  fail: Toasts["fail"];
}) {
  const {
    readHubs,
    readRecent,
    setExamples,
    setInfo,
    starting,
    show,
    notStarted,
    open,
    reload,
    reloadFigures,
    stopped,
    fail,
  } = o;
  const { dispatch } = usePage();
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  useEffect(() => {
    if (guestMode) return;
    readHubs();
    readRecent();
    api.examples().then(setExamples, () => {});
    // the answer and the events come on two connections: a session event heard while it was on its way is the newer,
    // and useServerEvents has shown it, so what the answer says of the session is left out
    let heard = false;
    const stopHearing = listen((e) => {
      if (e.type === "session") heard = true;
    });
    api.workspace().then((v) => {
      stopHearing();
      setDocsVersion(v.docs);
      setInfo(v);
      // the folder Julix was started on could not be opened (a hub whose settings can't be read now): the Start page says why
      if (v.refused) fail(Object.assign(new Error(v.refused.error), { id: v.refused.id, help: docsUrl(v.refused.id) }));
      if (!heard) dispatch({ type: "opened", state: v.session, detail: v.detail, error: v.error, log: v.log });
      // the server starts the folder's session as it opens (#43): this page may come while it starts, or after it failed
      // (a page that comes in the middle says the step it is on)
      if (!heard && v.session === "starting") {
        const said = v.detail
          ? toast(v.once ? "julix.msg.julia-installing" : "julix.msg.julia-preparing", { step: v.detail })
          : toast("julix.msg.julia-starting");
        starting.current ??= show({ ...said, state: "working" });
      } else if (!heard && v.error) notStarted(v.error, null);
      document.title = v.workspace ? `${v.workspace.name} · Julix` : "Julix";
      if (!v.workspace) return;
      // the tabs this browser kept belong to the workspace they were opened in
      if (readStored("julix.root", (x): x is string => typeof x === "string") !== v.workspace.root) {
        dispatch({ type: "tabs/reset" });
        // the file this page was opened on (?open=, a morph's) was asked for in this workspace: it stays (Morph QA N1)
        const asked = new URLSearchParams(location.search).get("open");
        if (asked && !/^(\/|~)/.test(asked)) open(asked);
      }
      writeStored("julix.root", v.workspace.root);
      reload();
      reloadFigures();
      api.variables().then(
        (variables) => dispatch({ type: "variables", variables }),
        () => {},
      );
      api.runs().then(
        (runs) => dispatch({ type: "runs", runs }),
        () => {},
      );
      api.paused().then(
        (r) => stopped(r.paused),
        () => {},
      );
    }, fail);
  }, [reload, reloadFigures, readHubs, readRecent, fail, stopped, notStarted, show, open]);
}

/** A deep link opens a file (the Launcher and other apps use it). */
export function useDeepLink(o: {
  open: (path: string, how?: How) => void;
  /** This page moves the server to another folder: it reloads itself, not on the server's event. */
  switching: RefObject<boolean>;
  fail: Toasts["fail"];
}) {
  const { open, switching, fail } = o;
  // a deep link opens a file (the Launcher and other apps use it): /?open=<path in the workspace>, or a whole
  // path, which brings its folder or hub as File › Open file… does
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  useEffect(() => {
    if (guestMode) return;
    const p = new URLSearchParams(location.search).get("open");
    if (!p) return;
    if (!/^(\/|~)/.test(p)) {
      open(p);
      return;
    }
    const rest = new URLSearchParams(location.search);
    rest.delete("open"); // the example's params stay
    history.replaceState(history.state, "", `${location.pathname}${rest.size ? `?${rest}` : ""}`);
    switching.current = true; // the server may move: this page reloads itself, not on the event
    api
      .workspace()
      .then((was) =>
        api.openPath(p).then((r) => {
          if (was.workspace?.root === r.workspace.root) {
            switching.current = false;
            open(r.path);
            return;
          }
          writeStored("julix.root", r.workspace.root);
          writeStored("julix.tabs", [r.path]);
          writeStored("julix.current", null);
          writeStored("julix.preview", null);
          writeStored("julix.pinned", []);
          leaveExample();
          location.reload();
        }),
      )
      .catch((e) => {
        switching.current = false;
        fail(e);
      });
  }, [open, fail]);
}

/** A session that didn't start: its toast, why, and Retry. `cleared` takes it away as the next start begins (Retry, F5,
 *  a run): there is one such toast, never one for each try. None when the kit's engine notices have `said` the failure
 *  already (a download that failed): theirs goes once Julia runs. */
export function useNotStarted(
  show: Toasts["show"],
  fail: Toasts["fail"],
  dismiss: Toasts["dismiss"],
  said: (error: string) => boolean,
) {
  const up = useRef<number | null>(null);
  const cleared = useCallback(() => {
    if (up.current !== null) dismiss(up.current);
    up.current = null;
  }, [dismiss]);
  // a session that didn't start: why, and Retry (one try each time it is pressed, never on a loop)
  const notStarted = useCallback(
    (error: string, id: number | null) => {
      if (said(error)) {
        if (id !== null) dismiss(id);
        return;
      }
      if (up.current !== null && up.current !== id) dismiss(up.current);
      up.current = show({
        ...(id !== null ? { id } : {}),
        ...toast("julix.msg.julia-not-started", { error: brief(error) }),
        actions: [
          {
            label: "Retry",
            primary: true,
            run: () => {
              api.startSession().catch(fail);
            },
          },
        ],
      });
    },
    [show, fail, dismiss, said],
  );
  return { notStarted, cleared };
}
