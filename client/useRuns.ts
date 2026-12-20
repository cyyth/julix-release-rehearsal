// Runs and the debugger: a file, a cell or a line run (saved first), the console's line, breakpoints and their gutter
// menu, and the run and debug keys (F5, Ctrl F5, Shift F5, F6, F10, F11; F1 for help).
import { dialogOpen, commandKey } from "@paperboatlab/ui";
import type { Ask, MenuEntry, NotchHandle, useToasts } from "@paperboatlab/ui";
import { extOf } from "@paperboatlab/ui/files";
import { baseName } from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef } from "react";
import { api, type Breakpoint, type DebugCommand } from "./api.ts";
import { cellAt } from "../shared/cells.ts";
import type { PanelId } from "./commands.ts";
import { HELP, f1 } from "./help.ts";
import { usePage } from "./state/page.tsx";
import type { Cursor } from "./store.ts";
import type { Doc } from "./useDraft.ts";

type Toasts = ReturnType<typeof useToasts>;

/** What runs need of the window. */
export type RunsOf = {
  submit?: (kind: "file" | "cell" | "line", code?: string, line?: number, offset?: number) => void;
  /** A change on disk waits for an answer: nothing runs till then. */
  asking: () => boolean;
  draftRef: RefObject<string | null>;
  doc: Doc | null;
  save: (path: string, text: string) => Promise<boolean>;
  keep: (path: string | null) => void;
  /** The script's text now: what is typed, else what is on disk. */
  textNow: () => string;
  cursor: Cursor;
  /** Breakpoints per file (kept in the browser). */
  breakpointsByFile: Record<string, Breakpoint[]>;
  setBreakpointsByFile: Dispatch<SetStateAction<Record<string, Breakpoint[]>>>;
  setHidden: Dispatch<SetStateAction<Record<PanelId, boolean>>>;
  setAsk: (a: Ask | null) => void;
  show: Toasts["show"];
  fail: Toasts["fail"];
};

export function useRuns(o: RunsOf) {
  const {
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
  } = o;
  const { tabs, session } = usePage().state;
  const { current } = tabs;
  const { runs, paused } = session;
  const debugging = runs.some((r) => r.debug && (r.state === "running" || r.state === "queued"));
  const command = useCallback(
    (c: DebugCommand) => {
      api.debug(c).catch(fail);
    },
    [fail],
  );
  // the run notch: Kernel › Run controls opens or closes it, as Ctrl . does (hover, focus and its key open it too)
  const notch = useRef<NotchHandle>(null);
  const { submit } = o;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it, and the listed value is a trigger
  const run = useCallback(
    (kind: "file" | "cell" | "line", code?: string, line = 1, debug = false, offset?: number) => {
      if (submit) {
        if (!debug) submit(kind, code, line, offset);
        return;
      }
      if (kind === "file" && paused && !debug) return command("continue"); // F5 while a debug run waits goes on
      if (!current || extOf(current) !== "jl") return; // as the Run key: off, and its hover says why
      if (doc?.notText && doc.path === current) return; // no text to run: its tab says so
      if (asking()) return; // the script changed on disk: which text runs waits for the answer
      const now = draftRef.current ?? doc?.text ?? "";
      if (draftRef.current !== null) save(current, draftRef.current);
      keep(current); // a running file's tab (its spinner) stays
      const dbg = debug ? { debug: true, breakpoints: breakpointsByFile[current] ?? [] } : {};
      api
        .run(kind, kind === "file" ? { path: current, code: now, ...dbg } : { path: current, code, line, ...dbg })
        .catch(fail);
      setHidden((h) => (h.b ? { ...h, b: false } : h));
    },
    [current, doc, save, show, fail, paused, command, breakpointsByFile, asking, keep, submit],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const setBreakpoints = useCallback(
    (path: string, list: Breakpoint[]) => {
      setBreakpointsByFile((m) => {
        const n = { ...m, [path]: list };
        if (!list.length) delete n[path];
        return n;
      });
      if (debugging) api.setBreakpoints(path, list).catch(() => {}); // the run that's going takes them at once
    },
    [debugging],
  );
  const toggleBreakpoint = useCallback(
    (path: string, line: number) => {
      const list = breakpointsByFile[path] ?? [];
      setBreakpoints(
        path,
        list.some((b) => b.line === line)
          ? list.filter((b) => b.line !== line)
          : [...list, { line, enabled: true }].sort((a, b) => a.line - b.line),
      );
    },
    [breakpointsByFile, setBreakpoints],
  );
  // the gutter's right click: add, remove, turn off, or give a breakpoint a condition (Julia code read where it stops)
  const bpItems = ({ path, line }: { path: string; line: number }): MenuEntry[] => {
    const list = breakpointsByFile[path] ?? [],
      b = list.find((x) => x.line === line);
    const put = (n: Breakpoint) =>
      setBreakpoints(
        path,
        [...list.filter((x) => x.line !== line), n].sort((p, q) => p.line - q.line),
      );
    const condition = () =>
      setAsk({
        help: HELP["breakpoint-condition"],
        title: `Condition for ${baseName(path)}:${line}`,
        label: "Stop when (Julia)",
        value: b?.condition ?? "",
        ok: b?.condition ? "Change" : "Add",
        note: "Julia code, read in the frame each time the line comes: it stops when this is true.",
        run: (c) => put({ ...(b ?? { line, enabled: true }), condition: c }),
      });
    return b
      ? [
          { id: "bp-cond", label: b.condition ? "Edit condition…" : "Add condition…", run: condition },
          ...(b.condition
            ? [{ id: "bp-nocond", label: "Remove condition", run: () => put({ ...b, condition: undefined }) }]
            : []),
          {
            id: "bp-on",
            label: b.enabled === false ? "Enable breakpoint" : "Disable breakpoint",
            run: () => put({ ...b, enabled: b.enabled === false }),
          },
          "-",
          { id: "bp-rm", label: "Remove breakpoint", shortcut: "F9", run: () => toggleBreakpoint(path, line) },
        ]
      : [
          { id: "bp-add", label: "Add breakpoint", shortcut: "F9", run: () => toggleBreakpoint(path, line) },
          { id: "bp-addc", label: "Add conditional breakpoint…", run: condition },
        ];
  };
  const runConsole = useCallback(
    (code: string) => {
      api.run("console", { code }).catch(fail);
    },
    [fail],
  );
  const runCellAtCursor = () => {
    const c = cellAt(textNow(), cursor.get().line);
    if (c) run("cell", c.code, c.cell.from);
  };
  return {
    debugging,
    command,
    notch,
    run,
    setBreakpoints,
    toggleBreakpoint,
    bpItems,
    runConsole,
    runCellAtCursor,
  };
}

/** The run and debug keys, on the window. */
export function useRunKeys(o: {
  run: (kind: "file" | "cell" | "line", code?: string, line?: number, debug?: boolean) => void;
  paused: unknown;
  debugging: boolean;
  command: (c: DebugCommand) => void;
  /** Help opens (F1 with nothing focused, or in the script's text). */
  setDialog: (d: "help") => void;
}) {
  const { run, paused, debugging, command, setDialog } = o;
  // the run and debug keys (the editor has its own: Ctrl Enter, Shift Enter); every chord with Ctrl is the registry's
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      // a dialog is modal: these keys wait behind it as the app's shortcuts do, F1 aside. Still not the browser's:
      // F5 would reload the page
      if (dialogOpen() && e.key !== "F1") {
        if (e.key === "F5" || (paused && (e.key === "F10" || e.key === "F11"))) e.preventDefault();
        return;
      }
      const mod = commandKey(e);
      if (e.key === "F5" && mod && !e.defaultPrevented) {
        e.preventDefault();
        run("file", undefined, 1, true);
        return;
      }
      if (e.key === "F5" && e.shiftKey && debugging) {
        e.preventDefault();
        command("stop");
        return;
      }
      if (e.key === "F6" && debugging && !paused) {
        e.preventDefault();
        command("pause");
        return;
      }
      if (paused && (e.key === "F10" || e.key === "F11")) {
        e.preventDefault();
        command(e.key === "F10" ? "over" : e.shiftKey ? "out" : "into");
        return;
      }
      if (e.key === "F5" && !e.defaultPrevented) {
        e.preventDefault();
        run("file");
        return;
      }
      // F1: the docs' page of the panel or dialog with the focus (its help id); in the script's text, or with nothing
      // focused, Help with Julia's docs
      if (e.key === "F1") {
        e.preventDefault();
        f1(() => setDialog("help"));
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [run, paused, debugging, command]);
}
