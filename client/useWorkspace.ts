// The one file workflow: the server switches the workspace (a folder, a hub, none) and the page reloads in it.
// Open folder…, Open file…, a whole path, the examples (open, offer, install, copy), the hubs, the recent list.
import {
  type Ask,
  type Example,
  type ExampleOfferAdapter,
  installOffer,
  offeredAddons,
  type OfferedAddon,
  exampleFromUrl,
  type useToasts,
  writeStored,
} from "@paperboatlab/ui";
import type { Hub } from "@paperboatlab/ui/hub";
import {
  baseName,
  recentFor,
  recentMenu,
  tilde,
  type Opening,
  type RecentEntry,
  type shell,
  type useOpening,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useMemo, useRef, useState } from "react";
import { api, type HubInfo, type Workspace } from "./api.ts";
import { kitHub } from "./entries.ts";
import { HELP, toast } from "./help.ts";
import { TYPES } from "./OpenDialogs.tsx";
import type { How } from "./state/tabs.ts";

type Toasts = ReturnType<typeof useToasts>;

// an example's window (paperboat#75): read before anything rewrites the URL
export const opened = exampleFromUrl(location.search);
/** Before the page reloads in another workspace: it is no longer the example's window. */
export const leaveExample = () => history.replaceState(history.state, "", location.pathname); // history.state: the kit's Back
/** The script's path in the workspace, when a whole path lies inside it. */
export const inside = (root: string, abs: string) => (abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : null);

/** The offer to install the package of an example you don't have (paperboat#296). */
export type OfferState = {
  id: string;
  name: string;
  pkg: string;
  version?: string;
  index?: string;
  adds?: OfferedAddon[];
};

/** What switching needs of the window. */
export type WorkspaceOf = {
  ws: Workspace | null;
  home: string | undefined;
  /** The example this window shows, if it is one. */
  example: { id: string; name: string; to?: string } | null;
  examples: Example[];
  setExamples: (e: Example[]) => void;
  hubs: HubInfo[];
  readHubs: () => unknown;
  recent: RecentEntry[];
  setRecent: (r: RecentEntry[]) => void;
  offer: OfferState | null;
  setOffer: Dispatch<SetStateAction<OfferState | null>>;
  setAsk: (a: Ask | null) => void;
  setDialog: (d: "open" | "save" | "ask" | "hub" | "folder" | "file" | "copy" | null) => void;
  show: Toasts["show"];
  fail: Toasts["fail"];
  /** Unsaved asks first, when the script shown has typing not saved yet. */
  guard: (what: string | undefined, then: () => void) => void;
  /** This page moves the server to another folder: it reloads itself, not on the server's event. */
  switching: RefObject<boolean>;
  systemDialogs: ReturnType<typeof shell>;
  open: (path: string, how?: How) => void;
  /** A folder or hub on its way: Start, the well and Connect to a hub say so. */
  opener: ReturnType<typeof useOpening>;
};

export function useWorkspace(o: WorkspaceOf) {
  const {
    ws,
    home,
    example,
    examples,
    setExamples,
    hubs,
    readHubs,
    recent,
    setRecent,
    offer,
    setOffer,
    setAsk,
    setDialog,
    show,
    fail,
    guard,
    switching,
    systemDialogs,
    open,
    opener,
  } = o;
  // `what`: the folder, file or hub on its way: Start, the well and Connect to a hub say so until the page reloads in it
  const switchTo = (
    what: Omit<Opening, "error" | "detail"> | null,
    go: () => Promise<Workspace | null | { workspace: Workspace; path: string }>,
    ask = true,
  ) => {
    const work = async () => {
      switching.current = true;
      const r = await go();
      const w = r && "path" in r ? r.workspace : (r as Workspace | null);
      writeStored("julix.root", w?.root ?? null);
      writeStored("julix.tabs", r && "path" in r ? [r.path] : []);
      writeStored("julix.current", null);
      writeStored("julix.preview", null);
      writeStored("julix.pinned", []);
      leaveExample();
      location.reload();
    };
    const run = () =>
      (what ? opener.open(what, work) : work()).catch((e) => {
        switching.current = false;
        fail(e);
      });
    if (ask) guard(ws?.kind === "hub" ? "the hub" : "the folder", run);
    else run();
  };
  /** A file by its whole path (`~` the home folder): in the workspace it opens; from outside, the workspace follows it. */
  const openAbs = (p: string) => {
    const abs = home && /^~(\/|$)/.test(p.trim()) ? home + p.trim().slice(1) : p.trim();
    const rel = ws && inside(ws.root, abs);
    if (rel) open(rel);
    else switchTo({ name: baseName(abs), path: p }, () => api.openPath(abs));
  };
  const pickLocal = () => {
    setDialog(null);
    if (systemDialogs) systemDialogs.pickFile(TYPES, "Open a script").then((p) => p && openAbs(p), fail);
    else setDialog("file");
  };
  // Open file…: in a hub, our picker over it; outside, with Malachite, ask (a local file, or a hub); else the local file
  const openFile = () => {
    if (ws?.kind === "hub") setDialog("open");
    else if (hubs.length) {
      readHubs();
      setDialog("ask");
    } else pickLocal();
  };
  const openFolder = () => {
    if (systemDialogs)
      systemDialogs
        .pickFolder("Open folder")
        .then(
          (p) => p && switchTo({ name: baseName(p), path: p }, () => api.workIn({ kind: "folder", path: p })),
          fail,
        );
    else setDialog("folder");
  };
  // Open example: where it is, in a new window (paperboat example open). One of a package you don't have, from the
  // indexes or a link, is offered first (paperboat#296, the kit's ExampleOffer: what the package adds, from its
  // install's dry run); Install and open installs it as every install does, then opens it.
  type Offer = NonNullable<typeof offer>;
  const offerExample = (o: Offer) => {
    setOffer(o);
    const said = (adds: OfferedAddon[]) => setOffer((x) => (x && x.id === o.id ? { ...x, adds } : x));
    api.examplePlan(o.pkg).then(
      (plan) => said(offeredAddons(plan)),
      () => said([]),
    );
  };
  const openOfferedExample = (id: string) => api.openExample(id, opened ? (opened.to ?? null) : undefined);
  const openExample = (id: string) =>
    openOfferedExample(id).then(
      () => {},
      (e) => {
        const i = installOffer(e);
        if (!i) return fail(e);
        offerExample({
          id,
          name: examples.find((x) => x.id === id)?.name ?? id.split("/").pop() ?? id,
          pkg: i.package,
          version: i.version || undefined,
        });
      },
    );
  const exampleAdapter = (o: Offer): ExampleOfferAdapter => ({
    install: async () => {
      const t = show({
        ...toast("julix.msg.example-package-installing", { package: o.pkg, example: o.name }),
        state: "working",
      });
      try {
        const list = await api.installExamplePackage(o.pkg);
        setExamples(list);
        show({
          id: t,
          ...toast("julix.msg.example-package-installed", {
            package: `${o.pkg}${o.version ? ` ${o.version}` : ""}`,
            example: o.name,
          }),
        });
      } catch (e) {
        show({
          id: t,
          ...toast("julix.msg.example-package-failed", {
            package: o.pkg,
            error: e instanceof Error ? e.message : String(e),
          }),
        });
        throw e;
      }
    },
    open: async () => {
      try {
        await openOfferedExample(o.id);
      } catch (e) {
        fail(e);
        throw e;
      }
    },
  });
  // the example banner's Copy: into the folder it was opened from, else one picked as Open folder… picks;
  // the CLI opens the copy in a new window
  const copyTo = (to: string) =>
    example &&
    api
      .copyExample(example.id, to)
      .then((r) => show(toast("julix.msg.example-copied", { path: tilde(r.path, home) })), fail);
  const copyExample = () => {
    if (example?.to) copyTo(example.to);
    else if (systemDialogs)
      systemDialogs.pickFolder("Copy the example to").then((p) => {
        if (p) copyTo(p);
      }, fail);
    else setDialog("copy");
  };
  const connect = () => {
    readHubs();
    setDialog("hub");
  };
  const toHub = (id: string) =>
    switchTo({ name: hubs.find((h) => h.id === id)?.name ?? "the hub", hub: id }, () =>
      api.workIn({ kind: "hub", id }),
    );
  const closeWorkspace = () => switchTo(null, () => api.workIn({ kind: null }));
  const newHub = () =>
    setAsk({
      help: HELP["new-hub"],
      title: "New hub",
      label: "Name",
      ok: "Create",
      run: (n) => switchTo({ name: n }, () => api.hubNew(n)),
    });
  const openRecent = (e: RecentEntry) => {
    if (e.kind === "file") openAbs(e.path);
    else if (e.kind === "hub" && e.hub && hubs.some((h) => h.id === e.hub))
      toHub(e.hub); // by its id: a moved hub is found
    else switchTo({ name: baseName(e.path), path: e.path }, () => api.workIn({ kind: "folder", path: e.path })); // the server knows a hub's folder
  };
  const openRecentRef = useRef(openRecent);
  openRecentRef.current = openRecent;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const recentItems = useMemo(
    () =>
      recentMenu(
        recentFor({ version: 1, recent }, "julix", { hubs: hubs.length > 0 }),
        (e) => openRecentRef.current(e),
        () => {
          api.clearRecent().then(() => setRecent([]), fail);
        },
      ),
    [recent, hubs.length, fail],
  );
  const hub = ws?.kind === "hub" ? hubs.find((h) => h.id === ws.hub) : undefined;
  // the hub's picker needs the hub: before the list is read, what the workspace says of it
  const pickHub: Hub = hub
    ? kitHub(hub)
    : { id: ws?.hub ?? "", name: ws?.name ?? "", place: "local", path: ws ? tilde(ws.root, home) : "" };
  return {
    switchTo,
    openAbs,
    pickLocal,
    openFile,
    openFolder,
    offerExample,
    openExample,
    exampleAdapter,
    copyTo,
    copyExample,
    connect,
    toHub,
    closeWorkspace,
    newHub,
    openRecent,
    recentItems,
    hub,
    pickHub,
  };
}

/** The hubs Malachite knows and the recent list, each with its reader. */
export function useHubsAndRecent() {
  // the hubs Malachite knows: read when the page opens, and again as anything that shows them opens.
  // No Malachite, no hub: with none, nothing on the page mentions hubs.
  const [hubs, setHubs] = useState<HubInfo[]>([]);
  const readHubs = useCallback(
    () =>
      api.hubs().then(
        (l) => {
          setHubs(l);
          return l;
        },
        () => [] as HubInfo[],
      ),
    [],
  );
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  const readRecent = useCallback(
    () =>
      api.recent().then(
        (r) => setRecent(r.recent),
        () => {},
      ),
    [],
  );
  return { hubs, readHubs, recent, setRecent, readRecent };
}
