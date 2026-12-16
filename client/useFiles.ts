// Files' steps: new, rename, move, duplicate and the trash, each one the window's step to undo (julix#118,
// paperboat-ui#205); the tree's actions and menus, a tab's menu, Make a package, and a file another app opens.
import { type Ask, describe, type MenuEntry, type useToasts, webPageItem } from "@paperboatlab/ui";
import { type DocStates, orderTabs, tabMenu } from "@paperboatlab/ui/editor";
import {
  editUndoLabels,
  extOf,
  undoFocus,
  useFileHistory,
  type FileActions,
  type FileEntry,
  type FileStep,
  type FileTreeHandle,
  type Moved,
  type TrashItem,
} from "@paperboatlab/ui/files";
import { folderOf } from "@paperboatlab/ui/hub";
import { makeItem } from "@paperboatlab/ui/packages";
import {
  baseName,
  focusFiles,
  openAnywhere,
  openInItem,
  switchItems,
  type AppEntry,
  type Opening,
  type PickSave,
  type RecentEntry,
  type shell,
  type SwitchItem,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { api, fileOps, type Entry, type Workspace } from "./api.ts";
import type { PanelId } from "./commands.ts";
import { HELP, toast } from "./help.ts";
import { MAKE_WHY } from "./makeWords.ts";
import { usePage } from "./state/page.tsx";
import type { How } from "./state/tabs.ts";

type Toasts = ReturnType<typeof useToasts>;

/** What Files' steps need of the window. */
export type FilesOf = {
  ws: Workspace | null;
  readOnly: boolean;
  home: string | undefined;
  tree: { files: Entry[] };
  recent: RecentEntry[];
  apps: AppEntry[];
  /** Settings › General › Open: where another app's file opens. */
  shared: { open: Parameters<typeof openAnywhere>[1]["mode"] };
  docStates: DocStates;
  /** Unsaved typing in `path` or under it (all of it, without) saved; false if some couldn't be. */
  settle: (path?: string) => Promise<boolean>;
  /** A move takes unsaved typing with it. */
  moved: (from: string, to: string) => void;
  unsavedAt: (path: string) => boolean;
  open: (path: string, how?: How) => void;
  /** The editor takes the focus once it shows `path` (a script just made). */
  focusWhenShown: (path: string) => void;
  keep: (path: string | null) => void;
  closeTabs: (paths: string[]) => void;
  reload: () => unknown;
  switchTo: (
    what: Omit<Opening, "error" | "detail"> | null,
    go: () => Promise<Workspace | null | { workspace: Workspace; path: string }>,
    ask?: boolean,
  ) => unknown;
  systemDialogs: ReturnType<typeof shell>;
  /** Where to save a file: the system's dialog, or a typed path (the kit's `usePickSave`). */
  pickSave: (o: PickSave) => Promise<string | null>;
  setAsk: (a: Ask | null) => void;
  setHidden: Dispatch<SetStateAction<Record<PanelId, boolean>>>;
  toggle: (id: string, hide?: boolean) => void;
  show: Toasts["show"];
  fail: Toasts["fail"];
  copy: Toasts["copy"];
};

/** The file menu's entries that change the folder: off in an example. */
const WRITES = new Set(["new", "folder", "rename", "dup", "trash"]);
const LOCKED = "an example: copy it to change it";
const NEW_SCRIPT = `# A Julia script. F5 runs it; ${describe("Ctrl Enter")} runs the cell at the cursor (a cell starts at ##).\n\n## First cell\n`;

export function useFiles(o: FilesOf) {
  const {
    ws,
    readOnly,
    home,
    tree,
    recent,
    apps,
    shared,
    docStates,
    settle,
    moved,
    unsavedAt,
    open,
    focusWhenShown,
    keep,
    closeTabs,
    reload,
    switchTo,
    systemDialogs,
    pickSave,
    setAsk,
    setHidden,
    toggle,
    show,
    fail,
    copy,
  } = o;
  const { state: page, dispatch } = usePage();
  const { tabs, current, preview, pinned } = page.tabs;
  // undo in Files (julix#118, paperboat-ui#205): a rename or move, a new script, folder or copy, and Move to trash are
  // the window's steps; Ctrl Z in the tree, the toast's Undo and Edit › Undo (while Files has the focus) take them back,
  // each checked on disk by the server (a refusal says why and changes nothing)
  const under = (x: string, from: string) => x === from || x.startsWith(`${from}/`);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  /** What follows a move: tabs, pinned tabs, the shown file, the kept editor states. */
  // the kit's tree (FilesPanel's): a rename or move, and their undo, keep its open folders open where they went
  const treeView = useRef<FileTreeHandle>(null);
  const movedTo = (from: string, to: string) => {
    treeView.current?.moved(from, to);
    docStates.rename(from, to);
    moved(from, to);
    dispatch({ type: "tabs/moved", from, to });
  };
  /** What follows the trash: its tabs close (remembered, to open again if it comes back) and its kept states go. */
  const wasOpen = useRef(new Set<string>());
  const [trashVersion, setTrashVersion] = useState(0);
  const trashedHere = (p: string) => {
    // typing that couldn't be saved first keeps its tab (julix#320)
    const gone = tabsRef.current.filter((x) => under(x, p) && !unsavedAt(x));
    for (const x of gone) wasOpen.current.add(x);
    docStates.drop(p);
    if (gone.length) dispatch({ type: "tabs/close", paths: gone });
    setTrashVersion((n) => n + 1);
  };
  const restoredHere = (p: string) => {
    setTrashVersion((n) => n + 1);
    for (const x of [...wasOpen.current])
      if (under(x, p)) {
        wasOpen.current.delete(x);
        open(x, x !== p ? "side" : "keep");
      }
  };
  const fileSteps = useFileHistory(fileOps, {
    show,
    // what is typed is saved before a step moves or trashes it
    before: async () => {
      await settle();
    },
    follow: { moved: movedTo, trashed: trashedHere, restored: restoredHere, done: reload },
  });
  const step = (s: FileStep) => {
    fileSteps.record(s);
    show(fileSteps.toast(s));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it, and the listed value is a trigger
  useEffect(() => {
    fileSteps.clear();
    wasOpen.current.clear();
  }, [ws?.root]);
  // Edit › Undo follows the focus: Files' step while the tree had it last, else the script's
  const [, setFocusIn] = useState(undoFocus());
  useEffect(() => {
    const f = () => queueMicrotask(() => setFocusIn(undoFocus()));
    addEventListener("focusin", f);
    return () => removeEventListener("focusin", f);
  }, []);
  const undoWords = editUndoLabels(fileSteps);
  // the trash (Files › ⋯ › Trash (n)…): read as the folder opens and after every step
  const [trashList, setTrashList] = useState<{ list: TrashItem[]; keep: number | null } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the trash is read again when it changes (trashVersion is the trigger)
  useEffect(() => {
    if (ws && !readOnly) api.trashed().then(setTrashList, () => setTrashList(null));
  }, [ws, readOnly, trashVersion]);
  // Make a package from these… (julix#114): the files chosen in Files (Shift or Ctrl click), and the dialog's files
  const [chosenFiles, setChosenFiles] = useState<string[]>([]);
  const [making, setMaking] = useState<string[] | null>(null);
  // a folder asked for by typing it (a browser has no folder dialog), and what waits on it
  const [askFolder, setAskFolder] = useState<{ title: string; done: (p: string | null) => void } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the chosen files are cleared when the folder changes (its root is the trigger)
  useEffect(() => setChosenFiles([]), [ws?.root]);
  const pickFolder = (title: string): Promise<string | null> =>
    systemDialogs ? systemDialogs.pickFolder(title) : new Promise((done) => setAskFolder({ title, done }));

  // New script: in the workspace, a name; with none, where it goes (the system's dialog, or a typed path)
  const newScript = (dir = current && !current.startsWith("@") ? folderOf(current) : "") => {
    if (readOnly) {
      show(toast("julix.msg.new-script-in-example", { folder: ws?.name ?? "" }));
      return;
    }
    if (!ws) {
      // a typed path is new (refused over a file there); the system's dialog asks before replacing one itself
      pickSave({
        name: "untitled.jl",
        types: ["jl"],
        title: "New script",
        home,
        typed: `${home ? "~" : ""}/untitled.jl`,
        ok: "Create",
        help: HELP["new-script"],
      }).then((p) => p && switchTo(null, () => api.saveAs(p, NEW_SCRIPT, !systemDialogs)), fail);
      return;
    }
    setAsk({
      help: HELP["new-script"],
      title: "New script",
      label: "Name",
      value: "untitled.jl",
      ok: "Create",
      run: (name) =>
        api
          .create(
            dir ? `${dir}/${name.endsWith(".jl") ? name : `${name}.jl`}` : name.endsWith(".jl") ? name : `${name}.jl`,
            NEW_SCRIPT,
          )
          .then((r) => {
            reload();
            focusWhenShown(r.path);
            open(r.path);
            step({ kind: "create", items: [{ path: r.path, expect: r.expect }] });
          }, fail),
    });
  };

  const newFolder = (dir: string) =>
    setAsk({
      help: HELP["new-folder"],
      title: "New folder",
      label: "Name",
      ok: "Create",
      run: (n) =>
        api.mkdir(dir ? `${dir}/${n}` : n).then((r) => {
          reload();
          step({ kind: "create", items: [{ path: r.path, expect: r.expect }] });
        }, fail),
    });
  /** A move of one entry or several, as one step: the tabs follow (the kept editor states too: `fileSteps`' `moved`).
   *  All of them move, or none: what had moved before a refusal goes back. */
  const moveAll = async (moves: { from: string; to: string }[]) => {
    for (const m of moves) if (!(await settle(m.from))) return;
    const done: Moved[] = [];
    try {
      for (const { from, to } of moves) {
        const r = await api.move(from, to);
        done.push({ from, to, expect: r.expect });
        movedTo(from, to);
      }
    } catch (e) {
      // back the last first; what won't go back stays moved, a step for Undo
      for (const m of [...done].reverse())
        try {
          await api.move(m.to, m.from, m.expect);
          movedTo(m.to, m.from);
          done.splice(done.indexOf(m), 1);
        } catch {
          /* said below */
        }
      if (moves.length === 1) fail(e);
      else {
        const after = done.length ? "some stay moved" : "nothing was moved";
        show(toast("julix.msg.move-failed", { count: moves.length, error: (e as Error).message, after }));
      }
    }
    reload();
    if (done.length) step({ kind: "move", items: done });
  };
  const moveFile = (from: string, to: string) => {
    if (to !== from) void moveAll([{ from, to }]);
  };
  /** How many files a folder holds, by the tree the server sent. */
  const filesIn = (p: string): number => {
    const count = (e: Entry): number => (e.kind === "file" ? 1 : (e.children ?? []).reduce((n, c) => n + count(c), 0));
    const find = (es: Entry[]): Entry | undefined => {
      for (const e of es) {
        if (e.path === p) return e;
        if (e.children && p.startsWith(`${e.path}/`)) return find(e.children);
      }
      return undefined;
    };
    const e = find(tree.files);
    return e ? count(e) : 0;
  };
  const rename = (p: string) =>
    setAsk({
      help: HELP.rename,
      title: "Rename",
      label: "Path in the folder",
      value: p,
      ok: "Rename",
      run: (to) => moveFile(p, to),
    });
  // Move to trash: no question now, it comes back (Ctrl Z, the toast's Undo, Files › ⋯ › Trash)
  const trash = (p: string) => {
    const go = () =>
      api.trash(p).then((r) => {
        trashedHere(p);
        reload();
        step({ kind: "trash", items: [{ path: p, id: r.id }] });
      }, fail);
    void settle(p).then((ok) => {
      if (ok) void go();
    });
  };
  const into = (e?: FileEntry) => (!e ? "" : e.kind === "folder" ? e.path : folderOf(e.path));
  // the tree calls onMove once for each row dragged, all in one go: gathered, then moved together
  const dropped = useRef<FileEntry[]>([]);
  /** What a drag dropped on `dst` (none: the top of the folder). A folder of over 100 files asks first (the owner,
   *  2026-12-06: a drag is easy to make by mistake), once for all the rows. */
  const moveDropped = (dst?: FileEntry) => {
    const rows = dropped.current.splice(0);
    const dir = dst ? `${into(dst)}/` : "";
    const moves = rows.map((e) => ({ from: e.path, to: `${dir}${e.name}` }));
    const held = rows.map((e) => (e.kind === "folder" ? filesIn(e.path) : 0));
    if (held.every((n) => n <= 100)) return void moveAll(moves);
    const files = rows.reduce((n, e, i) => n + (e.kind === "folder" ? held[i] : 1), 0);
    const what = rows.length === 1 ? rows[0].name : `${rows.length} items`;
    const [they, them] = rows.length === 1 ? ["It holds", "it"] : ["They hold", "them"];
    setAsk({
      help: HELP["move-folder"],
      title: `Move ${what} to ${dir || "the top of the folder"}?`,
      note: `${they} ${files} files. Undo or ${describe("Ctrl Z")} in Files brings ${them} back.`,
      ok: "Move",
      run: () => void moveAll(moves),
    });
  };
  // a file another app opens (apps.toml opens, paperboat-ui#116): in that app, by a morph of this window or in a new
  // one (Settings › General), once what is typed here is saved; a save that fails keeps the window here (its toast
  // says why). Julix's own and unclaimed types open here
  const openAny = (p: string, how: How = "keep") =>
    openAnywhere(p, {
      apps,
      self: "julix",
      here: (q) => open(q, how),
      openIn: api.openIn,
      mode: shared.open,
      before: () => settle(),
    }).catch(fail);
  // the well's Files key (Show files): the panel shown, the tree focused; Switch app…: this workspace's running apps
  // and recent files (paperboat-ui#129)
  const [revealed, setRevealed] = useState<{ path: string }>(); // Reveal in Files: a new request each time
  const showFiles = () => {
    toggle("l", false);
    focusFiles();
  };
  const [switcher, setSwitcher] = useState<SwitchItem[] | null>(null);
  const openSwitcher = () => {
    if (ws)
      void api
        .sessions()
        .catch(() => [])
        .then((s) => setSwitcher(switchItems(s, recent, ws.root, "julix")));
  };
  const appLabels = Object.fromEntries(apps.map((a) => [a.name, a.label]));
  const treeActions: FileActions = readOnly
    ? {
        // an example: open and copy a path; no new, rename, duplicate, delete or move (drag)
        // another app's file opens there, on the example as the example (QA of Morph mode, X1: it opened here as text)
        onOpen: (e, by) => {
          if (e.kind === "file") void openAny(e.path, by?.keep ? "keep" : "look");
        },
        onCopyPath: (e) => {
          copy(e.path, "Path");
        },
      }
    : {
        onOpen: (e, by) => {
          if (e.kind === "file") void openAny(e.path, by?.keep ? "keep" : "look");
        },
        onNewFile: (e) => newScript(into(e)),
        onNewFolder: (e) => newFolder(into(e)),
        onRename: (e) => rename(e.path),
        onDuplicate: (e) => {
          api.copy(e.path, e.path).then((r) => {
            reload();
            open(r.path);
            step({ kind: "copy", items: [{ path: r.path, expect: r.expect }], of: e.path });
          }, fail);
        },
        onDelete: (e) => trash(e.path),
        onCopyPath: (e) => {
          copy(e.path, "Path");
        },
        onMove: (src, dst) => {
          if (dropped.current.push(src) === 1) queueMicrotask(() => moveDropped(dst));
        },
        onUndo: () => {
          void fileSteps.undo();
        },
        onRedo: () => {
          void fileSteps.redo();
        },
      };
  // an example's: what would change it stays in the menu, off, saying why
  const menuFor = (e?: FileEntry, chosen?: FileEntry[]): MenuEntry[] => {
    const items = menuItems(e, chosen);
    return readOnly
      ? items.map((m) =>
          typeof m === "object" && "id" in m && WRITES.has(m.id) ? { ...m, disabled: true, why: LOCKED } : m,
        )
      : items;
  };
  const menuItems = (e?: FileEntry, chosen?: FileEntry[]): MenuEntry[] => {
    if (!e || e.kind === "folder") {
      const dir = into(e);
      return [
        { id: "new", label: "New script here", shortcut: "Ctrl N", run: () => newScript(dir) },
        { id: "folder", label: "New folder here", run: () => newFolder(dir) },
        ...(e
          ? [
              "-" as const,
              { id: "rename", label: "Rename…", shortcut: "F2", run: () => rename(e.path) },
              {
                id: "path",
                label: "Copy path",
                icon: "copy" as const,
                run: () => {
                  copy(e.path, "Path");
                },
              },
              {
                id: "reveal",
                label: "Reveal in file manager",
                run: () => {
                  api.reveal(e.path).catch(fail);
                },
              },
              "-" as const,
              {
                id: "trash",
                label: "Move to trash",
                icon: "trash" as const,
                shortcut: "Del",
                run: () => trash(e.path),
              },
            ]
          : []),
      ];
    }
    const t = extOf(e.path);
    // Open in <app>: the app the manifests say owns the file (apps.toml `opens`), opened there as a click on it does
    const openIn = openInItem(e.path, apps, "julix", () => {
      void openAny(e.path);
    });
    return [
      { id: "open", label: "Open", shortcut: "Enter", run: () => open(e.path, "look") },
      { id: "side", label: "Open to the side", run: () => open(e.path, "side") },
      ...(openIn ? [openIn] : []),
      ...[webPageItem(e.path)].filter((i) => i !== null), // a web page: Julix shows its source, the browser the page
      ...(t === "jl"
        ? [
            "-" as const,
            { note: "Julix" },
            { id: "run", label: "Run", icon: "play" as const, shortcut: "F5", run: () => runPath(e.path) },
          ]
        : []),
      "-",
      { id: "rename", label: "Rename…", shortcut: "F2", run: () => rename(e.path) },
      { id: "dup", label: "Duplicate", run: () => treeActions.onDuplicate?.(e) },
      "-",
      {
        id: "path",
        label: "Copy path",
        icon: "copy",
        run: () => {
          copy(e.path, "Path");
        },
      },
      {
        id: "reveal",
        label: "Reveal in file manager",
        run: () => {
          api.reveal(e.path).catch(fail);
        },
      },
      // a package of the chosen files, else of this one (make-package-p7-3a9f.html, section 2); the dialog greys what nothing takes
      "-",
      makePackageItem((chosen ?? [e]).filter((c) => c.kind === "file").map((c) => c.path)),
      "-",
      { id: "trash", label: "Move to trash", icon: "trash", shortcut: "Del", run: () => trash(e.path) },
    ];
  };
  // a tab's menu: its own group (the closes, Pin), then the file's menu as the tree shows it, without Open
  const strip = orderTabs(tabs, pinned);
  const tabItems = (p: string): MenuEntry[] => {
    const e: FileEntry = { path: p, name: baseName(p), kind: "file", depth: 0 };
    const file = menuFor(e).filter(
      (m) => typeof m === "string" || !("id" in m) || !["open", "side", "in", "browser"].includes(m.id),
    );
    while (file[0] === "-") file.shift();
    return tabMenu(
      p,
      { tabs: strip, pinned, preview, dirty: unsavedAt },
      {
        close: closeTabs,
        file,
        keep,
        pin: (t, on) => dispatch({ type: "tabs/pin", path: t, on }),
        // Files shown through the panel fit (a folded panel opens too), and the kit's tree goes to the file
        reveal: (t) => {
          toggle("l", false);
          setRevealed({ path: t });
        },
      },
    );
  };
  const makePackageItem = (paths: string[]) => makeItem(paths, () => setMaking(paths), describe(MAKE_WHY));
  const runPath = (p: string) => {
    open(p);
    keep(p);
    api.run("file", { path: p }).catch(fail);
    setHidden((h) => ({ ...h, b: false }));
  };
  return {
    treeView,
    revealed,
    appLabels,
    askFolder,
    chosenFiles,
    fileSteps,
    making,
    menuFor,
    newFolder,
    newScript,
    openAny,
    openSwitcher,
    pickFolder,
    restoredHere,
    setAskFolder,
    setChosenFiles,
    setMaking,
    setSwitcher,
    setTrashVersion,
    showFiles,
    strip,
    switcher,
    tabItems,
    trashList,
    treeActions,
    undoWords,
  };
}
