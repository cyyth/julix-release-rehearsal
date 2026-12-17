// Julix's command registry: the menu bar, Ctrl K, the shortcuts and Settings › Shortcuts read it (REBRAND "Menu bar"),
// and `npm run docs:export` writes it to docs/export/ (keys.json, commands.json) from the same list. Pure: the page
// gives what is open and what each command does (`CommandsOf`); the export gives a window with nothing open.
import {
  DEBUG_KEYS,
  describe,
  exampleCommands,
  focusCommand,
  searchCommand,
  type Command,
  type Example,
  type Theme,
} from "@paperboatlab/ui";
import { editorKeyCommands, keepCommand, type EditorSettings } from "@paperboatlab/ui/editor";
import { MAKE_LABEL } from "@paperboatlab/ui/packages";
import { fileMenu, hubCommands, type Workspace } from "@paperboatlab/ui/workspace";
import type { MenuEntry } from "@paperboatlab/ui";
import { MAKE_WHY } from "./makeWords.ts";

/** The panels that show and hide, by the ids the page stores them under (localStorage `julix.panels` and Focus
 *  mode's `julix.focus`; `e` is the editor, in App.tsx's LAYOUT): `l` Files, `f` Figure, `b` Console, `r` Workspace. */
export type PanelId = "l" | "f" | "b" | "r";
export const PANELS: { id: PanelId; name: string; keys: string }[] = [
  { id: "l", name: "Files", keys: "Ctrl B" },
  { id: "f", name: "Figure", keys: "Ctrl Alt F" },
  { id: "b", name: "Console", keys: "Ctrl J" },
  { id: "r", name: "Workspace", keys: "Ctrl Alt B" },
];
const CHORDS: Record<PanelId, Command["chord"]> = {
  l: { key: "b", ctrl: true },
  f: { key: "f", ctrl: true, alt: true },
  b: { key: "j", ctrl: true },
  r: { key: "b", ctrl: true, alt: true },
};
/** The Board key's shortcut (shortcuts.toml): the Board used last, and pressed again, back. */
export const BOARD_KEYS = "Alt B";
/** Clear figure's shortcut (shortcuts.toml): the Figure pane's figure goes, and no Board's card. */
export const CLEAR_FIGURE = "Alt Delete";
/** The menu bar (REBRAND "Menu bar"): File, Edit, View, Julix's own Kernel, Help. */
export const MENUS = [
  { id: "file", label: "File" },
  { id: "edit", label: "Edit" },
  { id: "view", label: "View" },
  { id: "kernel", label: "Kernel" },
  { id: "help", label: "Help" },
];
/** A heading over a group of a menu's items (the bar's groupTitles): View › Theme › Light, Dark, System. The docs
 *  export puts it in the commands' menu path too (scripts/docs-export.ts). */
export const GROUP_TITLES: Record<string, string> = { theme: "Theme" };
/** Why a command that changes an example is off. */
export const LOCKED = "an example: copy it to change it";
/** Where the folder's Julia packages are managed: one package manager for Julia, the platform's (paperboat#50). */
export const PACKAGES = "Packages are managed in Paperboat Launcher › Runtimes › julia";
/** What a .jl script's commands need, in the docs' words. */
const SCRIPT = "a .jl script is open";

/** What the page has open, and what each command does. */
export type CommandsOf = {
  ws: Workspace | null;
  readOnly: boolean;
  current: string | null;
  preview: string | null;
  doc: boolean;
  /** The shown file isn't UTF-8 text: no editor, nothing to save or run. */
  notText: boolean;
  hubs: boolean;
  recent: MenuEntry[];
  /** Files' undo while the tree had the focus last ("Undo rename of fit.jl"), else the script's. */
  undo: { files: boolean; undo: string; redo: string; canUndo: boolean; canRedo: boolean };
  editor: EditorSettings;
  setEditor: (e: EditorSettings) => void;
  shown: (s: PanelId) => boolean;
  focus: { on: boolean; onToggle: () => void };
  /** The Board shows in place of the script, the Figure pane and the Console (the Board key, Alt B). */
  board: { on: boolean; onToggle: () => void };
  /** Clear figure: on while the Figure pane shows a figure. */
  figure: { shown: boolean; onClear: () => void };
  theme: Theme;
  running: boolean;
  debugging: boolean;
  chosen: number;
  examples: Example[];
  on: {
    newScript: () => void;
    openFile: () => void;
    openFolder: () => void;
    connect: () => void;
    save: () => void;
    saveAs: () => void;
    closeFile: () => void;
    closeWorkspace: () => void;
    settings: (page?: string) => void;
    undoFiles: () => void;
    redoFiles: () => void;
    undoScript: () => void;
    redoScript: () => void;
    find: () => void;
    files: () => void;
    switchApp: () => void;
    search: () => void;
    toggle: (s: PanelId) => void;
    setTheme: (t: Theme) => void;
    run: () => void;
    cell: () => void;
    debug: () => void;
    controls: () => void;
    interrupt: () => void;
    restart: () => void;
    runtimes: () => void;
    make: () => void;
    help: () => void;
    shortcuts: () => void;
    manual: () => void;
    about: () => void;
    keep: (p: string) => void;
    openExample: (id: string) => void;
    offerExample: (e: Example) => void;
  };
};

const base = (p: string) => p.split("/").pop() ?? p;
const NOT_TEXT = "not a UTF-8 text file";
const isJl = (p: string | null) => !!p && /\.jl$/i.test(p);

export function julixCommands(c: CommandsOf): Command[] {
  const noScript = {
    enabled: isJl(c.current) && !c.notText,
    why: c.notText ? NOT_TEXT : "open a .jl script first",
    when: SCRIPT,
  };
  const folder = { enabled: !!c.ws, why: "no folder open", when: "a folder or hub is open" };
  const u = c.undo;
  return [
    ...fileMenu({
      noun: "script",
      workspace: c.ws,
      file: !!c.current,
      hubs: c.hubs,
      recent: c.recent,
      onNew: c.on.newScript,
      onOpenFile: c.on.openFile,
      onOpenFolder: c.on.openFolder,
      onConnect: c.on.connect,
      onSave: c.on.save,
      onSaveAs: c.on.saveAs,
      onCloseFile: c.on.closeFile,
      onCloseWorkspace: c.on.closeWorkspace,
      onSettings: () => c.on.settings(),
    }).map((x) => {
      if (c.readOnly && (x.id === "file.new" || x.id === "file.save")) return { ...x, enabled: false, why: LOCKED };
      return c.notText && (x.id === "file.save" || x.id === "file.saveAs")
        ? { ...x, enabled: false, why: NOT_TEXT }
        : x;
    }),
    // Files' step while the tree had the focus last ("Undo rename of fit.jl"), else the script's ("Undo typing")
    u.files
      ? {
          id: "edit.undo",
          label: u.undo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Z",
          enabled: u.canUndo,
          why: "nothing to undo in Files",
          when: "there is something to undo",
          run: c.on.undoFiles,
        }
      : {
          id: "edit.undo",
          label: u.undo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Z",
          enabled: c.doc && !c.readOnly,
          why: c.readOnly ? LOCKED : "no script open",
          when: "there is something to undo",
          run: c.on.undoScript,
        },
    u.files
      ? {
          id: "edit.redo",
          label: u.redo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Shift Z",
          enabled: u.canRedo,
          why: "nothing to redo in Files",
          when: "there is something to redo",
          run: c.on.redoFiles,
        }
      : {
          id: "edit.redo",
          label: u.redo,
          menu: "edit",
          group: "history",
          shortcut: "Ctrl Shift Z",
          enabled: c.doc && !c.readOnly,
          why: c.readOnly ? LOCKED : "no script open",
          when: "there is something to redo",
          run: c.on.redoScript,
        },
    {
      id: "edit.find",
      label: "Find and replace…",
      menu: "edit",
      group: "find",
      shortcut: "Ctrl F",
      where: "editor",
      enabled: c.doc,
      why: "no script open",
      when: "a script is open",
      run: c.on.find,
    },
    ...editorKeyCommands(c.editor, c.setEditor), // Editor keys: Standard, Vim, Helix (Settings › Editor › Keys)
    ...hubCommands({ onFiles: c.on.files, onSwitch: c.on.switchApp }).map((x) => ({ ...x, ...folder })),
    searchCommand(c.on.search),
    ...PANELS.map(
      (p): Command => ({
        id: `view.${p.name.toLowerCase()}`,
        label: p.name,
        menu: "view",
        group: "panels",
        shortcut: p.keys,
        chord: CHORDS[p.id],
        checked: c.shown(p.id),
        run: () => c.on.toggle(p.id),
      }),
    ),
    focusCommand(c.focus),
    {
      id: "view.board",
      label: "Board",
      menu: "view",
      group: "board",
      shortcut: BOARD_KEYS,
      chord: { key: "b", alt: true },
      icon: "a-board",
      checked: c.board.on,
      ...folder,
      when: "a folder or hub is open; again, back to the script and panels as they were",
      run: c.board.onToggle,
    },
    {
      id: "view.clear-figure",
      label: "Clear figure",
      menu: "view",
      group: "figure",
      shortcut: CLEAR_FIGURE,
      chord: { key: "delete", alt: true },
      icon: "trash",
      enabled: c.figure.shown,
      why: "no figure shows in the Figure pane",
      when: "the Figure pane shows a figure; the figure goes from the pane and the Figures tab, its cards on the Boards stay",
      run: c.figure.onClear,
    },
    ...(["light", "dark", "system"] as Theme[]).map(
      (t): Command => ({
        id: `view.theme.${t}`,
        label: t[0].toUpperCase() + t.slice(1),
        menu: "view",
        group: "theme",
        checked: c.theme === t,
        run: () => c.on.setTheme(t),
      }),
    ),
    {
      id: "kernel.run",
      label: c.current ? `Run ${base(c.current)}` : "Run the script",
      menu: "kernel",
      group: "run",
      shortcut: "F5, Ctrl Shift Enter",
      icon: "play",
      ...noScript,
      run: c.on.run,
    },
    {
      id: "kernel.cell",
      label: "Run cell",
      menu: "kernel",
      group: "run",
      shortcut: "Ctrl Enter",
      where: "editor",
      ...noScript,
      run: c.on.cell,
    },
    {
      id: "kernel.debug",
      label: c.current ? `Debug ${base(c.current)}` : "Start debugging",
      menu: "kernel",
      group: "run",
      shortcut: "Ctrl F5",
      ...noScript,
      ...(c.debugging ? { enabled: false, why: "a debug run is going" } : {}),
      when: `${SCRIPT}, and no debug run is going`,
      run: c.on.debug,
    },
    {
      id: "kernel.controls",
      label: "Run controls",
      menu: "kernel",
      group: "run",
      shortcut: "Ctrl .",
      chord: { key: ".", ctrl: true },
      ...folder,
      run: c.on.controls,
    },
    {
      id: "kernel.interrupt",
      label: "Interrupt",
      menu: "kernel",
      group: "session",
      icon: "debug-pause",
      enabled: c.running,
      why: "nothing is running",
      when: "something runs",
      run: c.on.interrupt,
    },
    {
      id: "kernel.restart",
      label: "Restart the Julia session",
      menu: "kernel",
      group: "session",
      icon: "debug-restart",
      ...folder,
      run: c.on.restart,
    },
    {
      id: "kernel.runtimes",
      label: "Manage runtimes…",
      menu: "kernel",
      group: "packages",
      icon: "a-runtimes",
      run: c.on.runtimes,
    },
    // the command search's, not a menu's: the files are chosen in Files
    {
      id: "files.makePackage",
      label: MAKE_LABEL,
      menu: "files",
      group: "files",
      icon: "package",
      enabled: !!c.ws && c.chosen > 0,
      why: c.ws ? describe(MAKE_WHY) : "no folder open",
      when: "files are chosen in Files",
      meta: c.chosen ? `${c.chosen} file${c.chosen === 1 ? "" : "s"}` : undefined,
      run: c.on.make,
    },
    {
      id: "kernel.packages",
      label: "Julia packages…",
      menu: "kernel",
      group: "packages",
      icon: "package",
      enabled: false,
      why: PACKAGES,
      when: "never: packages are the Launcher's",
      run: () => {},
    },
    // F1 is the kit's helpAtFocus with Julia's docs kept for the script and the console line (help.ts keepsF1): its
    // entry says both
    {
      id: "help.docs",
      label: "Julia's docs",
      menu: "help",
      group: "docs",
      shortcut: "F1",
      icon: "question",
      run: c.on.help,
      keyDoes:
        "In the script or the console line: Julia's docs. On a panel or dialog: its page in the Interface reference. With nothing focused: Julia's docs",
    },
    // Ctrl / in the script is the editor's (comment the lines); everywhere else it opens Settings › Shortcuts
    {
      id: "help.shortcuts",
      label: "Keyboard shortcuts",
      menu: "help",
      group: "docs",
      shortcut: "Ctrl /",
      chord: { key: "/", ctrl: true },
      icon: "keys",
      run: c.on.shortcuts,
    },
    {
      id: "help.manual",
      label: "Julix on GitHub",
      menu: "help",
      group: "docs",
      icon: "link-external",
      run: c.on.manual,
    },
    { id: "help.about", label: "About Julix", menu: "help", group: "about", icon: "info", run: c.on.about },
    keepCommand({ current: c.current, preview: c.preview }, c.on.keep), // Keep open, in Ctrl K only
    // Open example: <name>, only in Ctrl K: the CLI opens it where it is, in a new window with the example banner
    ...exampleCommands(c.examples, c.on.openExample, c.on.offerExample),
  ];
}

/** The keys the script and a debug run answer that no menu holds: the Shortcuts page lists them with the menus'. */
export const EDITOR_KEYS: Command[] = (
  [
    ["edit.comment", "Comment or uncomment lines", "edit", "Ctrl /", "editor"],
    ["kernel.line", "Run line or selection", "kernel", "Shift Enter", "editor"],
    ["kernel.bp", "Toggle breakpoint", "kernel", "F9", "editor"],
    ["kernel.continue", "Continue (a debug run waits)", "kernel", DEBUG_KEYS.continue, "debug"],
    ["kernel.pause", "Pause debugging", "kernel", DEBUG_KEYS.pause, "debug"],
    ["kernel.over", "Step over", "kernel", DEBUG_KEYS.over, "debug"],
    ["kernel.into", "Step into", "kernel", DEBUG_KEYS.into, "debug"],
    ["kernel.out", "Step out", "kernel", DEBUG_KEYS.out, "debug"],
    ["kernel.stop", "Stop debugging", "kernel", DEBUG_KEYS.stop, "debug"],
  ] as const
).map(([id, label, menu, shortcut, where]) => ({
  id,
  label,
  menu,
  group: "keys",
  shortcut,
  where,
  quiet: true,
  run: () => {},
}));
