// Julix's page (agent-docs/rebrand/apps/julix, and apps/files for the one file workflow): one window, no rail.
// The bar (mark, the menu bar, the workspace well, the runtimes key, the Panels key, the window keys); the run
// notch (Run, Interrupt, a debug run's keys) in the middle bay's bottom edge; Settings (File › Settings…, Ctrl ,) is the kit's window: General, Julix, Editor, Hub, Shortcuts; Files at the left; the script and its figure; the Workspace card at the right; the Console below.
// No workspace: the Start page in the bay. Everything shown comes from the app server; the files are the record.
import {
  useBarFit,
  DocsScope,
  AskDialog,
  HelpScope,
  Panel,
  SLIM_WIDTH,
  Split,
  Toasts,
  usePanelWidth,
  ExampleBanner,
  examplePackage,
  type OfferedAddon,
  readStored,
  useFocusMode,
  usePanelFit,
  useScale,
  useShortcuts,
  useTheme,
  useEngineNotices,
  useToasts,
  writeStored,
  type Ask,
  type Command,
  type Example,
  type Theme,
} from "@paperboatlab/ui";
import { editorOf, editorPatch, type EditorSettings } from "@paperboatlab/ui/editor";
import { extOf, fileStepMenu, trashMenuItem } from "@paperboatlab/ui/files";
import { type ShotFile, useScreenshot } from "@paperboatlab/ui/annotate";
import {
  Morph,
  ServerGone,
  useSettings,
  Start,
  baseName,
  openInApp,
  shell,
  tilde,
  useOpening,
  usePickSave,
  type AppEntry,
  type LoadedSettings,
} from "@paperboatlab/ui/workspace";
import { BoardSwitch } from "@paperboatlab/ui/board";
import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Access, guestCommand, useGuest } from "./guest.tsx";
import { api, guestMode, listenEngine, settingsIO, type Breakpoint, type Entry, type Workspace } from "./api.ts";
import { cells } from "../shared/cells.ts";
import { DocumentDialogs } from "./DocumentDialogs.tsx";
import { WindowDialogs } from "./WindowDialogs.tsx";
import { FilesPanel } from "./FilesPanel.tsx";
import { TopBar } from "./TopBar.tsx";
import { useFiles } from "./useFiles.ts";
import { useOpen, useStopped } from "./useOpen.ts";
import { searchItems as searchItemsOf } from "./state/search.ts";
import { useDeepLink, useFirstLoad, useNotStarted } from "./useStartup.ts";
import { useRunKeys, useRuns } from "./useRuns.ts";
import { inside, leaveExample, opened, useHubsAndRecent, useWorkspace } from "./useWorkspace.ts";
import { type Closing, editorView, useDocument } from "./useDocument.ts";
import { OpenDialogs, TYPES } from "./OpenDialogs.tsx";
import { files } from "./entries.ts";
import { FILES_W, ROW_FIXED, SCRIPT_MIN, WORKSPACE_W, isHidden } from "./panelLayout.ts";
import { FigurePanel } from "./FigurePanel.tsx";
import { useFigureRemoval } from "./figure/useFigureRemoval.ts";
import type { FigureRef } from "./state/figures.ts";
import { HELP, docsAt, toast } from "./help.ts";
import { saveFigure } from "./figure/saveFigure.ts";
import { ScriptPanel } from "./ScriptPanel.tsx";
import { store } from "./store.ts";
import { Console } from "./Console.tsx";
import { RunNotch } from "./RunNotch.tsx";
import { WorkspacePanel, type WorkspaceTab } from "./WorkspacePanel.tsx";
import { useServerEvents } from "./useServerEvents.ts";
import { Debug } from "./Debug.tsx";
import { useDraft, useTheirs } from "./useDraft.ts";
import { usePage } from "./state/page.tsx";
import { running as isRunning } from "./state/session.ts";
import { julixCommands, type PanelId } from "./commands.ts";
import { BoardView } from "./board/BoardView.tsx";
import { saveBoard } from "./board/saveBoard.ts";
import { boardOfPbr } from "./board/boardResults.ts";
import { useBoards } from "./board/useBoards.ts";
import { cardFor, cardOf, draggedName, lastUsed, withDropped, withoutCard } from "./board/model.ts";
import { say } from "../shared/messages.ts";
import { useBoardDrag } from "./board/useBoardDrag.ts";

/** The id of the toast a drop on a Board leaves: shown again with the next drop's news, it is that one toast, replaced. */
const DROP_NOTE = 372_000_001;

/** Screenshot and annotate's files, as base64 for the server (POST /api/screenshots). */
async function saveShots(files: ShotFile[]) {
  const base64 = async (b: Blob) => {
    const bytes = new Uint8Array(await b.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  await api.saveShots(await Promise.all(files.map(async (f) => ({ path: f.path, data: await base64(f.data) }))));
}

export function App({ settings: loaded, access }: { settings: LoadedSettings; access?: Access }) {
  // every app's settings ($PAPERBOAT_HOME/settings.json through the kit's schema), live: a change anywhere shows here
  const [shared, set] = useSettings(settingsIO, loaded);
  const theme = shared.theme;
  const setTheme = useCallback((t: Theme) => set("theme", t), [set]);
  const appTheme = useTheme(theme);
  useScale(shared.scale);
  // the editor settings (theme, font, keys: Standard, Vim or Helix): settings.json's, every app's and window's
  const editor = useMemo(() => editorOf(shared), [shared]);
  const setEditor = useCallback(
    (next: EditorSettings) => {
      for (const [k, v] of Object.entries(editorPatch(next, editor))) set(k, v);
    },
    [editor, set],
  );
  const guest = useGuest(access, figureMade);
  // what Julix works in: a folder, a hub, or nothing (the Start page); undefined till the server says
  const [info, setInfo] = useState<{
    workspace: Workspace | null;
    home: string;
    documents?: string;
    version: string;
  }>();
  const ws = guest?.workspace ?? info?.workspace ?? null;
  // an example opened in place is read-only (the server refuses every write in it too): it runs as it is, and
  // the banner's Copy makes one to change. The example: as its URL says (paperboat example open), else as the server
  // knows it ($PAPERBOAT_EXAMPLE, paperboat#85), so a window opened without ?example= has the banner and Copy too.
  const readOnly = !!ws?.readOnly;
  const example = guest ? null : (opened ?? (ws?.example ? { ...ws.example, to: undefined } : null));
  const { hubs, readHubs, recent, setRecent, readRecent } = useHubsAndRecent();
  const [localTree, setTree] = useState<{ files: Entry[] }>({ files: [] });
  const tree = guest?.tree ?? localTree;
  const [examples, setExamples] = useState<Example[]>([]); // Open example: in Ctrl K, read once (paperboat#72)
  // the offer to install the package of an example you don't have (paperboat#296): which, and what the package adds
  const [offer, setOffer] = useState<{
    id: string;
    name: string;
    pkg: string;
    version?: string;
    index?: string;
    adds?: OfferedAddon[];
  } | null>(null);
  const { state: page, dispatch } = usePage();
  const { tabs, current, preview, pinned } = page.tabs;
  const currentRef = useRef(current);
  currentRef.current = current;
  const { theirs, setTheirs, asking, held, askedAt, asked } = useTheirs();
  const { draft, draftRef, putDraft, edited, typedAt, draftOf } = useDraft(
    currentRef,
    () => dispatch({ type: "tabs/edited" }), // the first edit keeps a preview
  );
  // the cursor, for the editor's footer only (its own store: a cursor move redraws the footer)
  const cursor = useMemo(() => store({ line: 1, col: 1 }), []);
  const [hidden, setHidden] = useState<Record<PanelId, boolean>>(
    () => readStored("julix.panels", isHidden) ?? { l: false, f: false, b: false, r: false },
  );
  const { runs, state: session, detail, error: notStartedWhy, log: startLog, variables, paused } = page.session;
  const { list: figures, shown } = page.figures;
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("vars");
  // the debugger: breakpoints per file (kept in the browser), and where a debug run waits
  const [breakpointsByFile, setBreakpointsByFile] = useState<Record<string, Breakpoint[]>>(() =>
    guestMode
      ? {}
      : (readStored("julix.breakpoints", (v): v is Record<string, Breakpoint[]> => !!v && typeof v === "object") ?? {}),
  );
  useEffect(() => {
    if (!guestMode) writeStored("julix.breakpoints", breakpointsByFile);
  }, [breakpointsByFile]);
  // Files and Workspace are sized by dragging their inner edge (the kit's Panel `onWidth`): the widths are kept in the
  // browser, held to the window, and the panel fit counts them
  const [filesW, setFilesW] = usePanelWidth("julix.files", FILES_W, { mainMin: SCRIPT_MIN });
  const [workspaceW, setWorkspaceW] = usePanelWidth("julix.workspace", WORKSPACE_W, { mainMin: SCRIPT_MIN });
  // the figure pane's default: 45% of what Files and Workspace leave the editor and it (less the four 14 px
  // --gutter around and between), never so much the editor drops under its 320; the gutter to the editor sizes it
  const figWidth = () => {
    const both = innerWidth - 4 * 14 - (hidden.l ? SLIM_WIDTH : filesW) - (hidden.r ? SLIM_WIDTH : workspaceW) - 14;
    return Math.round(Math.max(320, Math.min(900, both * 0.45, both - 320)));
  };
  const [figW, setFigW] = useState(
    () => readStored("julix.figure", (v): v is number => typeof v === "number") ?? figWidth(),
  );
  useEffect(() => writeStored("julix.figure", figW), [figW]);
  // the Figure pane is there only once there is a figure to look at: a run that plotted, or a figure's card (or a
  // "→ figure n" link) clicked. Its Hide key, or its card clicked again, takes it away until then; not kept (a new
  // page, a new folder: none). While away it takes no room in the panel fit, and no slim bar is left.
  const [figureOpen, setFigureOpen] = useState(false);
  const opening = useRef(false); // the pane opened just now: its panel fit, as a panel shown, once it is in the fit
  // the panels as laid out: those the window has no room for folded, one opened again lying over the script
  const fit = usePanelFit({
    hidden,
    onHidden: (h) => setHidden(h as Record<PanelId, boolean>),
    panels: figureOpen ? { r: workspaceW, l: filesW, f: figW } : { r: workspaceW, l: filesW },
    main: SCRIPT_MIN,
    fixed: ROW_FIXED,
  });
  const laid = fit.hidden as Record<PanelId, boolean>;
  const [search, setSearch] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [dialog, setDialog] = useState<
    "settings" | "about" | "help" | "hub" | "ask" | "open" | "save" | "folder" | "file" | "copy" | "trash" | null
  >(null);
  const [settingsPage, setSettingsPage] = useState<string>(); // the page Settings opens on (Help › Keyboard shortcuts: "shortcuts")
  const settings = (page?: string) => {
    setSettingsPage(page);
    setDialog("settings");
  };
  // unsaved changes before a file (or the folder or hub holding it) closes: what closes, and what then
  const [closing, setClosing] = useState<Closing | null>(null);
  const notes = useToasts();
  const { toasts, show, dismiss, fail, copy } = notes;
  // Podman starting, failing or lacking its machine, a lease that runs natively on a Mac, a failed download: the kit says them
  const engine = useEngineNotices(listenEngine, {
    show,
    dismiss,
    app: "julix",
    makeMachine: api.makeMachine,
    retry: (r) => (r.startsWith("julia@") ? () => api.startSession().catch(fail) : undefined),
  });
  const starting = useRef<number | null>(null); // the "Starting Julia" toast, till the session is up or gave up
  const { notStarted, cleared } = useNotStarted(show, fail, dismiss, engine.said);
  const switching = useRef(false); // this page moves the server to another folder: it reloads itself
  const opener = useOpening(); // a folder or hub on its way: Start, the well and Connect to a hub say so

  const [apps, setApps] = useState<AppEntry[]>([]);
  useEffect(() => {
    if (!guestMode) api.apps().then(setApps, () => {});
  }, []);
  useEffect(() => writeStored("julix.panels", hidden), [hidden]);
  useEffect(() => {
    if (!guestMode) writeStored("julix.pinned", [...pinned]);
  }, [pinned]);
  useEffect(() => {
    if (guestMode) return;
    writeStored("julix.tabs", tabs);
    writeStored("julix.current", current);
    writeStored("julix.preview", preview);
  }, [tabs, current, preview]);
  const toggle = fit.toggle; // a side panel shown or hidden (`hide`), or the other way round
  // the Figure pane's own: shown (when it was away, a figure's card clicked) or taken away, never a slim bar
  const openFigure = () => {
    if (figureOpen) toggle("f", false);
    else {
      opening.current = true;
      setFigureOpen(true);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the pane is in the fit; `toggle` is stable
  useLayoutEffect(() => {
    if (figureOpen && opening.current) {
      opening.current = false;
      toggle("f", false);
    }
  }, [figureOpen]);
  const closeFigure = () => {
    opening.current = false;
    setFigureOpen(false);
  };
  const showFigure = (f: FigureRef) => {
    setOnBoard(false);
    dispatch({ type: "figures/show", shown: f });
    openFigure();
  };
  // the Figure's key (Ctrl Alt F, View, the Panels key): away it shows the figure last shown, if any; shown it hides;
  // folded for want of room it opens as any panel does
  const lastMade = useRef<string | null>(null); // the run whose plot opened the pane: its later news doesn't open it again
  function figureMade(run: string) {
    if (lastMade.current === run) return;
    lastMade.current = run;
    openFigure();
  }
  const shownFigure = shown && figures.find((f) => f.run === shown.run && f.n === shown.n);
  const panelToggle = (id: string, hide?: boolean) => {
    setOnBoard(false); // a panel is the work's: the Board makes way for it
    if (id !== "f") return toggle(id, hide);
    if (!figureOpen) {
      if (hide === true) return;
      if (shownFigure) openFigure();
      else show(toast("julix.msg.no-figure-yet"));
    } else if (hide === true || (hide === undefined && fit.shown("f") && fit.overlay !== "f")) closeFigure();
    else toggle("f", hide);
  };
  const panelShown = (id: string) => (id === "f" ? figureOpen && fit.shown("f") : fit.shown(id));
  // Focus mode (Ctrl Shift F, View › Focus mode; paperboat-ui#67): Files, Figure, Console and Workspace collapse, the
  // script stays; the same key opens them again as they were (their sizes are kept while collapsed)
  const [localBoard, setLocalBoard] = useState(false);
  const onBoard = guest?.onBoard ?? localBoard;
  const setOnBoard = guest?.toggle ?? setLocalBoard;
  const [boardUndo, setBoardUndo] = useState<{ file: string; run: () => void }>();
  const boardUndoChanged = useCallback((file: string, enabled: boolean, undo: () => void) => {
    setBoardUndo((current) => (enabled ? { file, run: undo } : current?.file === file ? undefined : current));
  }, []);
  // focus mode's key left the Board: the focus goes to the script, the main view it shows (below)
  const leftByFocus = useRef(false);
  const focusMode = useFocusMode({
    hidden,
    // focus mode hears its key itself (ahead of the registry): either way it shows the work, so it leaves the Board
    onHidden: (h) => {
      leftByFocus.current = onBoard;
      setOnBoard(false);
      setHidden(h as Record<PanelId, boolean>);
    },
    remember: "julix.focus",
  });
  // The Board (julix#224 stage 5): in place of the script, the Figure pane and the Console, with Files and the
  // Workspace panel slim bars at its sides. Both views stay laid out, one over the other (the kit's BoardSwitch): the
  // switch is a cross-fade on --glide and lays nothing out, and going back finds every panel as it was. The Board
  // shown is the one used last (kept per folder in the browser); the Board key (Alt B) shows it and goes back.
  const boards = useBoards(guest ? null : (ws?.root ?? null), fail, show);
  const boardsNow = useRef(boards);
  boardsNow.current = boards;
  // the one note a drop leaves is the kit's toast, shown by a fixed id: the next drop's replaces it, never stacks
  const dropNote = (news: {
    title: string;
    detail?: string;
    actions: { label: string; run: () => void; primary?: boolean }[];
  }) => show({ ...news, id: DROP_NOTE, state: "done" });
  const [viewing, setViewing] = useState<string | null>(null);
  const shownBoard = guest
    ? guest.canvas?.shown
    : (boards.list.find((b) => b.file === viewing) ??
      (boards.draft?.file === viewing ? boards.draft : undefined) ??
      (boards.spare?.file === viewing ? boards.spare : undefined) ??
      lastUsed(boards.list, boards.last) ??
      boards.draft);
  const toBoard = (on: boolean) => {
    if (guest) return guest.toggle(on);
    if (on === onBoard || (on && !ws)) return;
    if (on) {
      const b = shownBoard ?? boards.open();
      setViewing(b.file);
      if (boards.list.some((x) => x.file === b.file)) boards.setLast(b.file);
    }
    setOnBoard(on);
  };
  const showBoard = useCallback(
    (file: string) => {
      setViewing(file);
      boards.setLast(file);
    },
    [boards.setLast],
  );
  // Dragging to a Board (stage 6): a variable's row or a figure's card dragged out of the Workspace panel shows the
  // Board the moment the pointer leaves the panel; passing over a tab shows that Board. A drop adds the card and goes
  // back to the script, with a note to Show it (it settles in its place) or Undo; Esc or the strip just goes back.
  const [landed, setLanded] = useState<string | null>(null);
  const land = (id: string) => {
    setLanded(null);
    requestAnimationFrame(() => setLanded(id));
  };
  const viewingBefore = useRef<string | null>(null);
  const guestNow = useRef(guest);
  guestNow.current = guest;
  // A shared drop leaves its Board only after the connector confirms the write.
  // If it fails, keep the Board in view with Save and Download copy.
  const [returnAfterDrop, back] = useState<string>();
  const [takeBack, removeDrop] = useState<{ file: string; id: string }>();
  useEffect(() => {
    if (!guest) return;
    if (returnAfterDrop) {
      const status = guest.connection?.session.status();
      if (guest.canvas?.shown.file !== returnAfterDrop || status?.away || status?.off || status?.head === "not saved")
        back(undefined);
      else if (status?.head === "saved") {
        back(undefined);
        guest.toggle(false);
      }
    }
    if (takeBack && guest.canvas?.shown.file === takeBack.file) {
      removeDrop(undefined);
      guest.canvas.change(takeBack.file, (b) => withoutCard(b, takeBack.id));
    }
  }, [guest, returnAfterDrop, takeBack]);
  const boardDrag = useBoardDrag({
    onStart: () => {
      if (guest) return;
      viewingBefore.current = viewing;
      setViewing((shownBoard ?? boards.open()).file);
    },
    onSwitch: () => setOnBoard(true),
    onPeek: (file) => {
      if (guest) {
        if (file) void guest.open(file);
        return;
      }
      setViewing(file ?? boards.makeSpare().file);
    },
    onDrop: (item, file, at) => {
      const to = guest
        ? guest.canvas?.shown
        : (boards.list.find((b) => b.file === file) ?? [boards.draft, boards.spare].find((b) => b?.file === file));
      if (!to || to.file !== file) return;
      // the Board's file now: renamed since the drop, it is in another
      const goShow = (id: string) => () => {
        if (guestNow.current) {
          void guestNow.current.open(file);
          land(id);
          return;
        }
        const at = boardsNow.current.fileOf(file);
        setViewing(at);
        boardsNow.current.setLast(at);
        setOnBoard(true);
        land(id);
      };
      if (!guest) {
        boards.setLast(file);
        setViewing(file);
        setOnBoard(false);
      }
      // what is on the Board already isn't added again: the note shows where it is
      const there = cardFor(to.board, item);
      if (there) {
        if (guest) guest.toggle(false);
        dropNote({
          title: say("julix.msg.board-card-there", { card: draggedName(item), board: to.board.name }).title,
          actions: [{ label: "Show", run: goShow(there.id) }],
        });
        return;
      }
      const fresh = !boards.list.some((b) => b.file === file);
      // the card is made on the Board as it is when the change is made (again, when another page changed it meanwhile)
      let id = cardOf(item, to.board).id;
      (guest?.canvas ?? boards).change(file, (b) => {
        const card = cardOf(item, b);
        if (guest) card.id = crypto.randomUUID();
        id = card.id;
        return withDropped(b, card, at);
      });
      if (guest) back(file);
      setLanded(id);
      dropNote({
        title: say("julix.msg.board-card-added", { card: draggedName(item), board: to.board.name }).title,
        detail: "live",
        actions: [
          { label: "Show", run: () => goShow(id)() },
          {
            label: "Undo",
            primary: true,
            // only this card comes off; the Board this drop made goes too while nothing else is on it
            run: () => {
              if (guestNow.current) {
                void guestNow.current.open(file).then((ok) => {
                  if (ok) removeDrop({ file, id });
                });
                return;
              }
              const b = boardsNow.current;
              const at = b.fileOf(file);
              const now = b.list.find((x) => x.file === at)?.board;
              if (fresh && now?.cards.every((c) => c.id === id)) b.remove(at);
              else b.change(at, (x) => withoutCard(x, id));
            },
          },
        ],
      });
    },
    onEnd: (dropped) => {
      if (!dropped) {
        setOnBoard(false);
        setViewing(viewingBefore.current);
      }
      if (!guest) boards.dropSpare();
    },
  });
  const backTo = current ? baseName(current) : "the script";
  const boardDragging = useMemo(
    () =>
      boardDrag.drag && {
        ...boardDrag.drag,
        peek: boardDrag.peek,
        drop: boardDrag.drop,
        cancel: boardDrag.cancel,
        backTo,
      },
    [boardDrag, backTo],
  );
  // the run dock (julix#273, julix#277): in the bay's bottom edge, in the script's view and in the Board's, so a run is
  // started, stopped and restarted from either. Both are drawn (the view not shown is inert, as its panels are) and
  // they are one dock: its open state is held here, and only the one on show may change it (a dock under the inert
  // view must not close what the other is being used in) and has the page's Run controls (Ctrl .). Their places are
  // measured again when a view's cross-fade ends: a view lands scaled to 98.5%, so a dock measured then sat off its
  // bay's edge for good.
  const [dockOpen, setDockOpen] = useState(false);
  useEffect(() => {
    const again = (e: Event) => {
      const layer = e.target as HTMLElement;
      if (layer.classList?.contains("board-layer")) layer.querySelector(".bay")?.dispatchEvent(new Event("pb:avoid"));
    };
    document.addEventListener("transitionend", again);
    return () => document.removeEventListener("transitionend", again);
  }, []);
  const runDock = (on: boolean) => (
    <RunNotch
      guest={guest}
      session={session}
      detail={detail}
      runs={runs}
      paused={paused}
      debugging={debugging}
      script={isJl ? current : null}
      runtime={julia && `julia ${julia.version}`}
      onRun={() => run("file")}
      onCell={runCellAtCursor}
      onInterrupt={() => {
        api.interrupt().catch(fail);
      }}
      onRestart={() => {
        api.restart().catch(fail);
      }}
      onRuntimes={() => {
        api.manageRuntimes().catch(fail);
      }}
      onDebug={command}
      onLine={showLine}
      handle={on ? notch : undefined}
      open={dockOpen}
      onOpenChange={on ? setDockOpen : undefined}
    />
  );
  // the focus moves to the Board, and back to where it was in the work (the script, a panel) when the work shows again;
  // focus mode's key takes it to the script, as what had it may be in a panel that key collapses
  const focusWas = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const seen = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      // not the run dock's keys: it is in both views, and focus put back in it would hold it open
      if (t?.closest?.(".board-layer-work") && !t.closest(".notch")) focusWas.current = t;
    };
    document.addEventListener("focusin", seen);
    return () => document.removeEventListener("focusin", seen);
  }, []);
  useEffect(() => {
    if (onBoard) document.querySelector<HTMLElement>(".board-layer-board .board-view")?.focus({ preventScroll: true });
    else if (leftByFocus.current) {
      leftByFocus.current = false;
      const v = editorView();
      if (v?.dom.isConnected) v.focus();
      else document.querySelector<HTMLElement>(".panel.ed")?.focus({ preventScroll: true });
    } else {
      const now = document.activeElement;
      const lost = !now || now === document.body || !!now.closest(".board-layer-board, .win > .bar");
      if (lost && focusWas.current?.isConnected) focusWas.current.focus({ preventScroll: true });
    }
  }, [onBoard]);

  // a results file (.pbr) isn't text: it says so, and one saved from a Board opens as a Board again (once: opened
  // again, the Board it made is shown while it is there)
  const adopted = useRef(new Map<string, string>());
  const openResults = (p: string) => {
    const name = baseName(p);
    api
      .results(p)
      .then((r) => boardOfPbr(Uint8Array.from(atob(r.pbr), (ch) => ch.charCodeAt(0))))
      .catch(() => null)
      .then((board) =>
        show({
          ...toast("julix.msg.results-file", { name }),
          actions: board
            ? [
                {
                  label: "Open in Board",
                  primary: true,
                  run: () => {
                    const b = boardsNow.current;
                    const had = adopted.current.get(p);
                    const there = had !== undefined ? b.list.find((x) => x.file === b.fileOf(had)) : undefined;
                    const made = there ? { file: there.file, name: there.board.name } : b.adopt(board);
                    adopted.current.set(p, made.file);
                    b.setLast(made.file);
                    setViewing(made.file);
                    setOnBoard(true);
                    show(toast("julix.msg.board-opened", { name, board: made.name }));
                  },
                },
              ]
            : [],
        }),
      );
  };
  const { open, keep } = useOpen(editor.previewTabs, openResults);
  // a script's line (the run notch's error): its file shown, the cursor on the line
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const showLine = useCallback(
    (p: string, line: number) => {
      open(p, "look");
      // shortcut: a file opened just now gets the cursor if it has loaded within 300 ms; else it shows from its start
      setTimeout(() => {
        const v = editorView();
        if (!v || docRef.current?.path !== p || line > v.state.doc.lines) return;
        const at = v.state.doc.line(line).from;
        v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
        v.focus();
      }, 300);
    },
    [open],
  );
  const stopped = useStopped({ open, currentRef, setWorkspaceTab, setHidden });
  const reload = useCallback(() => api.tree().then(setTree, fail), [fail]);
  const reloadFigures = useCallback(
    () =>
      api.figures().then(
        (list) => dispatch({ type: "figures/list", list }),
        () => {},
      ),
    [dispatch],
  );
  // figures deleted (a card's ×, Delete on it) and cleared (the Figure pane's key): client/figure/useFigureRemoval.ts
  const removal = useFigureRemoval({
    figures,
    boards,
    show,
    fail,
    reload: reloadFigures,
    gone: (taken) => {
      if (shown && taken.some((f) => f.run === shown.run && f.n === shown.n)) closeFigure();
    },
  });
  useFirstLoad({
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
  });

  const {
    doc: localDoc,
    docRef,
    docStates,
    fromDisk,
    reread,
    save,
    keepMine,
    saveOnto,
    guard,
    closeTabs,
    close: localClose,
    discard,
    saveOf,
    settle,
    moved,
    unsavedAt: localUnsaved,
    textNow: localTextNow,
    text: localText,
    focusWhenShown,
  } = useDocument({
    ws: guest ? null : ws,
    readOnly,
    currentRef,
    draft,
    draftRef,
    putDraft,
    typedAt,
    draftOf,
    theirs,
    setTheirs,
    asking,
    askedAt,
    asked,
    closing,
    setClosing,
    show,
    fail,
  });

  const doc = guest ? guest.doc : localDoc;
  const text = guest ? (guest.doc?.text ?? "") : localText;
  const textNow = guest ? () => text : localTextNow;
  const close = guest?.close ?? localClose;
  const unsavedAt = guest
    ? (p: string) => guest.doc?.path === p && guest.connection?.session.status().head !== "saved"
    : localUnsaved;
  // live: files (anyone's changes), runs, the variables, the session
  useServerEvents({
    dispatch,
    current: currentRef,
    starting,
    switching,
    reload,
    reread,
    reloadFigures,
    figureMade,
    stopped,
    notStarted,
    cleared,
    moved: () => {
      leaveExample();
      location.reload();
    },
    show,
    fail,
  });

  const running = isRunning(page.session);

  useDeepLink({ open, switching, fail });

  // the one file workflow: the server switches the workspace (a folder, a hub, none), the page reloads on it
  const home = info?.home;
  const systemDialogs = guest ? undefined : shell();
  // where to save a file: the system's dialog, or the path typed in a browser (New script, Save the figure)
  const pickSave = usePickSave();
  const {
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
  } = useWorkspace({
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
  });
  const saveNow = () => {
    if (guest) return guest.save();
    if (current && draftRef.current !== null) save(current, draftRef.current);
  };
  // Save as onto another file of the folder. What is unsaved there goes with it, which no picker's own Replace knows:
  // asked here, first (julix#340)
  const saveOver = (p: string, body: string) => {
    const go = () =>
      saveOnto(p, body).then(() => {
        reload();
        open(p);
      }, fail);
    if (!unsavedAt(p)) go();
    else
      setAsk({
        help: HELP.unsaved,
        title: `Replace ${baseName(p)}?`,
        note: `${baseName(p)} has unsaved text here. Replacing the file drops that text too.`,
        ok: "Replace",
        danger: true,
        wait: true,
        run: go,
      });
  };
  // Save as…: in a hub, our picker over it; in a Paperboat window, the system's dialog; in a browser, a download
  const saveAs = () => {
    if (!current) return;
    const body = draftRef.current ?? doc?.text ?? "";
    if (ws?.kind === "hub") return setDialog("save");
    if (systemDialogs) {
      systemDialogs.pickSave(baseName(current), TYPES, "Save as").then((p) => {
        const rel = p && ws && inside(ws.root, p);
        if (rel && ws && readOnly) show(toast("julix.msg.save-as-into-example", { folder: ws.name }));
        else if (rel === current)
          save(current, body); // onto itself: a save, which asks over a change on disk
        else if (rel) saveOver(rel, body);
        else if (p) switchTo(null, () => api.saveAs(p, body), false); // the old file keeps what it had on disk
      }, fail);
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: "text/plain" }));
    a.download = baseName(current);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const { debugging, command, notch, run, setBreakpoints, toggleBreakpoint, bpItems, runConsole, runCellAtCursor } =
    useRuns({
      submit: guest?.run,
      asking,
      draftRef,
      doc,
      save,
      keep,
      textNow,
      cursor,
      breakpointsByFile,
      setBreakpointsByFile,
      setHidden,
      setAsk,
      show,
      fail,
    });

  const {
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
    treeView,
    undoWords,
  } = useFiles({
    ws: guest ? null : ws,
    readOnly: !!guest || readOnly,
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
    pickSave: pickSave.pick,
    setAsk,
    setHidden,
    toggle,
    show,
    fail,
    copy,
  });

  useRunKeys({ run, paused, debugging, command, setDialog });

  // Screenshot and annotate (the kit's): Save writes into the folder's screenshots/; none in an example
  const shot = useScreenshot({
    app: "julix",
    folder: ws?.name,
    save: ws && !guest && !readOnly ? saveShots : null,
    // the folder's files, so a name that is taken is asked about before it is replaced
    existing: () => files(tree.files),
    notify: show,
  });

  // the command registry: the menu bar, the command search and the shortcuts read it (REBRAND "Menu bar")
  const view = editorView;
  const registry: Command[] = julixCommands({
    ws,
    readOnly,
    current,
    preview,
    doc: !!doc && !doc.notText,
    notText: !!doc?.notText && doc.path === current,
    hubs: hubs.length > 0,
    recent: recentItems,
    undo: {
      files: !!undoWords.files,
      undo: undoWords.undo,
      redo: undoWords.redo,
      canUndo: fileSteps.canUndo,
      canRedo: fileSteps.canRedo,
    },
    editor,
    setEditor,
    shown: panelShown,
    focus: {
      on: focusMode.on,
      onToggle: focusMode.toggle,
    },
    board: { on: onBoard, onToggle: () => toBoard(!onBoard) },
    figure: { shown: !!shownFigure && figureOpen, onClear: () => shownFigure && removal.clear(shownFigure) },
    theme,
    running,
    debugging,
    chosen: chosenFiles.length,
    examples,
    on: {
      newScript: () => newScript(),
      openFile,
      openFolder,
      connect,
      save: saveNow,
      saveAs,
      closeFile: () => {
        if (current) close(current);
      },
      closeWorkspace,
      settings,
      undoFiles: () => {
        void fileSteps.undo();
      },
      redoFiles: () => {
        void fileSteps.redo();
      },
      undoScript: () => {
        const v = view();
        if (v) undo(v);
      },
      redoScript: () => {
        const v = view();
        if (v) redo(v);
      },
      find: () => {
        const v = view();
        if (v) openSearchPanel(v);
      },
      files: () => {
        setOnBoard(false);
        showFiles();
      },
      switchApp: guest ? () => setSwitcher(guest.hub?.targets ?? []) : openSwitcher,
      search: () => setSearch((x) => !x),
      toggle: (s) => panelToggle(s),
      setTheme,
      run: () => run("file"),
      cell: () => runCellAtCursor(),
      debug: () => run("file", undefined, 1, true),
      controls: () => notch.current?.toggle(),
      interrupt: () => {
        api.interrupt().catch(fail);
      },
      restart: () => {
        api.restart().catch(fail);
      },
      runtimes: () => {
        api.manageRuntimes().catch(fail);
      },
      make: () => setMaking(chosenFiles),
      help: () => setDialog("help"),
      // Ctrl / in the script is the editor's (comment the lines); everywhere else it opens Settings › Shortcuts
      shortcuts: () => {
        if (!document.activeElement?.closest('.cm-content[contenteditable="true"]')) settings("shortcuts");
      },
      manual: () => {
        window.open("https://github.com/paperboatlab/julix#readme", "_blank", "noopener");
      },
      about: () => setDialog("about"),
      keep: (p) => keep(p),
      openExample: (id) => {
        void openExample(id);
      }, // an example's window: its own folder
      offerExample: (e) =>
        e.package &&
        offerExample({ id: e.id, name: e.name, pkg: e.package, version: e.version ?? undefined, index: e.index }),
    },
  });
  const commands = guest
    ? registry.map((c) => guestCommand(c, guest))
    : registry
        .map((c) => {
          if (!onBoard || c.id !== "edit.undo") return c;
          const enabled = !!boardUndo && boardUndo.file === shownBoard?.file;
          return {
            ...c,
            label: "Undo Board change",
            enabled,
            why: "No Board removal of yours to undo.",
            run: () => boardUndo?.run(),
          };
        })
        .concat(shot.commands);
  useShortcuts(commands);
  const searchItems = searchItemsOf({
    files: files(tree.files),
    variables,
    figures,
    commands,
    open: (p) => (guest ? void guest.open(p) : void openAny(p, "look")),
    showVariables: () => {
      setWorkspaceTab("vars");
      toggle("r", false);
    },
    showFigure,
  });
  // the hubs are read again as anything that shows them opens
  useEffect(() => {
    if (!guestMode && (search || dialog === "settings")) readHubs();
  }, [search, dialog, readHubs]);

  // the shown file isn't text (its tab says so): nothing of it is edited, saved or run
  const notText = !!doc?.notText && doc.path === current;
  const isJl = !!current && extOf(current) === "jl" && !notText;
  const scriptCells = useMemo(() => (isJl ? cells(text) : []), [isJl, text]);
  const julia = runs.findLast((r) => r.runtime)?.runtime;
  // the well's Open in Malachite: the hub this window works in, in Malachite (a morph of this window, or a new one)
  const openInMalachite =
    hub && !hub.missing
      ? () => {
          void openInApp(
            { app: "malachite", label: appLabels.malachite ?? "Malachite" },
            () => api.hubInMalachite(hub.id),
            { mode: shared.open, before: settle, path: "" },
          ).then(() => {
            if (shared.open === "window") show(toast("julix.msg.hub-opens-in-malachite", { hub: hub.name }));
          }, fail);
        }
      : undefined;
  // in a window too narrow for the bar's keys: icons only (the kit's useBarFit; the menus one Menu key)
  const bar = useBarFit();

  if (guest?.ended) return guest.ended;
  return (
    <DocsScope docs={docsAt()}>
      {/* the kit's own toasts link Learn more to Julix's docs */}
      <div className="win frame">
        {!guest && <Morph app="julix" label="Julix" before={settle} />}
        <TopBar
          guest={guest}
          barRef={bar}
          running={running}
          commands={commands}
          ws={ws}
          home={home}
          recent={recentItems}
          hubs={hubs}
          opening={opener.opening}
          onOpenFolder={openFolder}
          onConnect={connect}
          onCloseWorkspace={closeWorkspace}
          onSwitchHub={toHub}
          onNewHub={newHub}
          onFiles={showFiles}
          onOpenInMalachite={openInMalachite}
          notes={notes}
          shown={panelShown}
          onToggle={panelToggle}
          board={ws && (!guest || guest.board) ? { on: onBoard, onToggle: () => toBoard(!onBoard) } : undefined}
        />

        {info && !ws && (
          <main className="ws start">
            <div className="mid bay">
              <section className="panel start-card" data-help={HELP.start}>
                <Start
                  app="Julix"
                  noun="script"
                  nouns="scripts"
                  hubs={hubs.length > 0}
                  recent={recent}
                  home={home}
                  opening={opener.opening}
                  onOpenFolder={openFolder}
                  onOpenFile={openFile}
                  onNew={() => newScript()}
                  onConnect={connect}
                  onRecent={openRecent}
                  onDrop={(e) => {
                    // a Paperboat window gives a dropped file's path; a browser can't say where it lives: type it
                    const f = e.dataTransfer.files[0] as (File & { path?: string }) | undefined;
                    const dropped = f?.path;
                    if (f && dropped) {
                      if (f.type || /\.\w+$/.test(f.name)) openAbs(dropped);
                      else
                        switchTo({ name: baseName(dropped), path: dropped }, () =>
                          api.workIn({ kind: "folder", path: dropped }),
                        );
                    } else setDialog(f && /\.\w+$/.test(f.name) ? "file" : "folder");
                  }}
                />
              </section>
            </div>
          </main>
        )}
        {ws && (
          <BoardSwitch
            className="ws-switch"
            showBoard={onBoard}
            board={
              guest?.missingBoard ||
              ((onBoard || boards.list.length > 0 || boardDragging) && shownBoard && (
                <div className="ws board-ws">
                  <Panel
                    name="Files"
                    side="left"
                    hidden
                    icon="folder"
                    width={FILES_W}
                    onHidden={() => {
                      setOnBoard(false);
                      toggle("l", false);
                    }}
                  />
                  <div className="mid bay">
                    <BoardView
                      shared={guest?.canvas}
                      onUndoChange={guest ? undefined : boardUndoChanged}
                      boards={boards}
                      shown={shownBoard}
                      onShow={guest?.open ?? showBoard}
                      figures={figures}
                      variables={variables}
                      show={show}
                      fail={fail}
                      drag={boardDragging}
                      landed={landed}
                      home={home}
                      onSave={(b, cards) =>
                        saveBoard(b, {
                          ...cards,
                          ws,
                          documents: info?.documents,
                          home,
                          version: info?.version,
                          pickSave: pickSave.pick,
                          ask: setAsk,
                          show,
                          fail,
                        })
                      }
                    />
                    {runDock(onBoard)}
                  </div>
                  <Panel
                    name="Workspace"
                    side="right"
                    hidden
                    icon="a-variables"
                    width={WORKSPACE_W}
                    onHidden={() => {
                      setOnBoard(false);
                      toggle("r", false);
                    }}
                  />
                </div>
              ))
            }
          >
            <main className="ws">
              <FilesPanel
                {...fit.panel("l")}
                width={filesW}
                onWidth={setFilesW}
                files={tree.files}
                people={guest?.hub?.files}
                readOnly={!!guest || readOnly}
                onNewScript={() => newScript("")}
                onNewFolder={() => newFolder("")}
                more={[
                  ...fileStepMenu(fileSteps),
                  "-",
                  trashMenuItem(trashList?.list.length ?? 0, () => setDialog("trash")),
                ]}
                actions={guest ? { onOpen: (e) => guest.open(e.path) } : treeActions}
                menu={guest ? () => [] : menuFor}
                reveal={revealed}
                treeView={treeView}
                onChosen={setChosenFiles}
                ws={ws}
                home={home}
              />

              <div className="mid bay">
                {example && (
                  <ExampleBanner
                    name={example.name}
                    pkg={examplePackage(
                      examples.find((x) => x.id === example.id && x.source !== "index") ?? {
                        package: null,
                        version: null,
                      },
                    )}
                    folder={example.to && tilde(example.to, home)}
                    onCopy={copyExample}
                  />
                )}
                <Split
                  className={`top${laid.f || !figureOpen ? " fig-hidden" : ""}${figureOpen ? "" : " fig-away"}`}
                  sized="end"
                  size={!figureOpen ? 0 : laid.f ? SLIM_WIDTH : figW}
                  defaultSize={figWidth()}
                  min={320}
                  otherMin={SCRIPT_MIN}
                  onSize={setFigW}
                  onHidden={closeFigure}
                  label="Figure width"
                >
                  <ScriptPanel
                    guest={guest}
                    unavailable={guest?.unavailable ?? false}
                    apps={apps}
                    openOther={(p) => void openAny(p, "keep", true)}
                    strip={guest ? [...tabs] : strip}
                    onShow={guest?.open ?? ((p) => open(p, "look"))}
                    onClose={close}
                    tabMenu={guest ? () => [] : tabItems}
                    onKeep={keep}
                    unsavedAt={unsavedAt}
                    isJl={isJl}
                    onRunCell={runCellAtCursor}
                    bpItems={bpItems}
                    readOnly={readOnly}
                    onNewScript={() => newScript("")}
                    doc={doc}
                    docStates={docStates}
                    text={textNow()}
                    onEdit={edited}
                    cursor={cursor}
                    cells={scriptCells}
                    editor={editor}
                    breakpoints={breakpointsByFile}
                    onBreakpoint={toggleBreakpoint}
                    onFigure={(run, n) => showFigure({ run, n })}
                    appTheme={appTheme}
                    run={{
                      cell: (c, l) => run("cell", c, l),
                      line: (c, l, offset) => run("line", c, l, false, offset),
                      file: () => run("file"),
                      save:
                        guest?.save ?? (() => draftRef.current !== null && current && save(current, draftRef.current)),
                    }}
                  />

                  <FigurePanel
                    restricted={!!guest}
                    {...fit.panel("f")}
                    hidden={figureOpen && laid.f}
                    away={!figureOpen}
                    onHidden={(h) => (h ? closeFigure() : toggle("f", false))}
                    width={figureOpen ? figW : 0}
                    onSave={(f) =>
                      saveFigure(f, { ws, documents: info?.documents, home, pickSave: pickSave.pick, show, fail })
                    }
                    onClear={removal.clear}
                  />
                </Split>

                {/* the notch before the console in the tab order (its layer is fixed: where it sits is the bay's edge): the
              console's line keeps Tab for completion */}
                {runDock(!onBoard)}
                <Console
                  guest={guest}
                  runs={runs}
                  running={running}
                  state={session}
                  failed={!!notStartedWhy}
                  log={startLog}
                  hidden={hidden.b}
                  onHidden={(h) => toggle("b", h)}
                  onRun={guest ? guest.console : runConsole}
                  onFigure={(run, n) => showFigure({ run, n })}
                />
              </div>

              <Panel
                help={HELP.workspace}
                name="Workspace"
                count={julia ? `julia ${julia.version}` : session === "starting" ? "starting…" : ""}
                side="right"
                {...fit.panel("r")}
                icon="a-variables"
                width={workspaceW}
                onWidth={setWorkspaceW}
                mainMin={SCRIPT_MIN}
                defaultWidth={WORKSPACE_W}
              >
                <WorkspacePanel
                  guest={guest}
                  tab={workspaceTab}
                  onTab={setWorkspaceTab}
                  variables={variables}
                  figures={figures}
                  shown={figureOpen ? shown : null}
                  onCopy={copy}
                  onError={fail}
                  onDragOut={(!guest || guest.drag) && ws ? boardDrag.start : undefined}
                  onShow={(f) => {
                    // the card that is selected, clicked again: deselected, and the pane next to the script closes
                    if (figureOpen && fit.shown("f") && shown?.run === f.run && shown.n === f.n) closeFigure();
                    else showFigure(f);
                  }}
                  onRemove={removal.remove}
                  paused={!!paused}
                  debug={
                    <Debug
                      paused={paused}
                      debugging={debugging}
                      current={isJl ? current : null}
                      breakpoints={breakpointsByFile}
                      onStart={() => run("file", undefined, 1, true)}
                      onCommand={command}
                      onBreakpoints={setBreakpoints}
                      onOpen={(p) => open(p, "look")}
                      onError={fail}
                    />
                  }
                />
              </Panel>
            </main>
          </BoardSwitch>
        )}
        {removal.asking && <AskDialog ask={removal.asking} onClose={removal.closeAsk} />}

        <WindowDialogs
          guest={guest}
          dialog={dialog}
          setDialog={setDialog}
          ws={ws}
          home={home}
          readOnly={readOnly}
          show={show}
          fail={fail}
          switcher={switcher}
          setSwitcher={setSwitcher}
          appLabels={guest?.hub?.labels ?? appLabels}
          openAny={(p) => openAny(p, "keep", true)}
          shared={shared}
          set={set}
          settle={settle}
          search={search}
          setSearch={setSearch}
          searchItems={searchItems}
          examples={examples}
          ask={ask}
          setAsk={setAsk}
          offer={offer}
          setOffer={setOffer}
          exampleAdapter={exampleAdapter}
          making={making}
          setMaking={setMaking}
          pickFolder={pickFolder}
          reload={reload}
          askFolder={askFolder}
          setAskFolder={setAskFolder}
          settingsPage={settingsPage}
          editor={editor}
          setEditor={setEditor}
          hub={hub}
          julia={julia}
          failed={!!notStartedWhy}
          commands={commands}
          connect={connect}
          closeWorkspace={closeWorkspace}
          trashList={trashList}
          restoredHere={restoredHere}
          setTrashVersion={setTrashVersion}
          version={info?.version ?? ""}
        />
        {!guest && (
          <>
            {pickSave.element}
            <OpenDialogs
              dialog={dialog}
              onClose={() => setDialog(null)}
              hubs={hubs}
              opening={opener.opening}
              wsHub={ws?.hub}
              onHub={toHub}
              onNewHub={newHub}
              onLocal={pickLocal}
              onConnect={connect}
              pickHub={pickHub}
              files={tree.files}
              current={current}
              onOpen={(p) => open(p)}
              onSave={(p) => {
                if (p === current) save(current, textNow());
                else saveOver(p, textNow());
              }}
              onFolder={(p) => switchTo({ name: baseName(p), path: p }, () => api.workIn({ kind: "folder", path: p }))}
              onCopy={copyTo}
              onFile={openAbs}
            />
            <DocumentDialogs
              closing={closing}
              onClosing={() => setClosing(null)}
              theirs={theirs}
              setTheirs={setTheirs}
              held={held}
              keepMine={keepMine}
              saveOf={saveOf}
              discard={discard}
              putDraft={putDraft}
              fromDisk={fromDisk}
            />
            {shot.element}
          </>
        )}
        <Toasts toasts={toasts} onDismiss={dismiss} />
        {!guest && (
          <HelpScope id={HELP["server-gone"]}>
            <ServerGone app="Julix" />
          </HelpScope>
        )}
      </div>
    </DocsScope>
  );
}
