// The script editor: @paperboatlab/ui's Editor (grammar, lint and completion through the Julia session,
// find, themes, settings) with what is Julix's own: cells drawn (a rule above each `##` line, the cell at
// the cursor tinted, never a bar beside it) and the run keys: Ctrl Enter the cell, Shift Enter the line or
// selection, F5 or Ctrl Shift Enter the file (every cell), Ctrl S save.
import {
  Editor,
  languageFor,
  type DocStates,
  type EditorPos,
  type EditorSettings,
  type Session,
} from "@paperboatlab/ui/editor";
import { Prec, RangeSet, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  gutter,
  type DecorationSet,
  type KeyBinding,
  type ViewUpdate,
} from "@codemirror/view";
import { useScriptLink } from "./scriptLink.ts";
import type { Connection } from "./live.ts";
import type { Person } from "./peers.ts";
import { useMemo, useRef } from "react";
import { cellAround, cellAt, isHead } from "./cells.ts";
import { elementType, showNum } from "../shared/numbers.ts";
import { api, type Breakpoint, type Variable } from "./api.ts";
import type { Result } from "./results.ts";
import { editorText, scriptText } from "./scriptText.ts";

function cellLines(view: EditorView): DecorationSet {
  const doc = view.state.doc,
    b = new RangeSetBuilder<Decoration>();
  const at = cellAround((n) => doc.line(n).text, doc.lines, doc.lineAt(view.state.selection.main.head).number);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      const cls = [isHead(line.text) && "cell-head", at && line.number >= at.from && line.number <= at.to && "cell-cur"]
        .filter(Boolean)
        .join(" ");
      if (cls) b.add(line.from, line.from, Decoration.line({ class: cls }));
      pos = line.to + 1;
    }
  }
  return b.finish();
}
const cells = [
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = cellLines(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = cellLines(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  ),
  EditorView.theme({
    ".cm-line.cell-head": { borderTop: "1px solid var(--line)", fontWeight: "500" },
    ".cm-line.cell-cur": { background: "color-mix(in srgb, var(--accent) 7%, transparent)" },
  }),
];

// The running block (REBRAND: its outline and the spinner, no progress bar): the lines a run took.
class SpinnerWidget extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "spinner run-spin";
    s.style.setProperty("--s", "12px");
    s.setAttribute("role", "status");
    s.setAttribute("aria-label", "Running");
    s.innerHTML = "<i><b></b><em></em><em></em><em></em><em></em></i>";
    return s;
  }
}
function running(busy: { from: number; to: number }) {
  return [
    EditorView.decorations.of((view) => {
      const doc = view.state.doc,
        b = new RangeSetBuilder<Decoration>();
      const from = Math.min(busy.from, doc.lines),
        to = Math.min(busy.to, doc.lines);
      for (let n = from; n <= to; n++) {
        const line = doc.line(n);
        b.add(
          line.from,
          line.from,
          Decoration.line({
            class: ["run-on", n === from && "run-first", n === to && "run-last"].filter(Boolean).join(" "),
          }),
        );
        if (n === from) b.add(line.to, line.to, Decoration.widget({ widget: new SpinnerWidget(), side: 1 }));
      }
      return b.finish();
    }),
    EditorView.theme({
      ".cm-line.run-on": { boxShadow: "inset 1px 0 var(--accent), inset -1px 0 var(--accent)" },
      ".cm-line.run-on.run-first": {
        boxShadow: "inset 1px 0 var(--accent), inset -1px 0 var(--accent), inset 0 1px var(--accent)",
        borderTopLeftRadius: "4px",
        borderTopRightRadius: "4px",
      },
      ".cm-line.run-on.run-last": {
        boxShadow: "inset 1px 0 var(--accent), inset -1px 0 var(--accent), inset 0 -1px var(--accent)",
        borderBottomLeftRadius: "4px",
        borderBottomRightRadius: "4px",
      },
      ".cm-line.run-on.run-first.run-last": { boxShadow: "inset 0 0 0 1px var(--accent)" },
      ".run-spin": { marginLeft: "10px", verticalAlign: "-2px" },
    }),
  ];
}

// Inline results: a chip at a line's right end, as long as the line reads as it did when it ran.
type Chip = {
  kind: "text" | "scalar" | "vector" | "matrix" | "figure";
  label: string;
  key: string;
  name?: string;
  /** The variable's type (a vector or matrix chip). */
  type?: string;
  open?: () => void;
};
const shortType = (t: string) => t.replace(/\{.*$/, "").replace(/^.*\./, "");
/** How many of a vector's first values its chip shows. */
const PREVIEW = 4;
/** What a vector's or a matrix's chip says before its values are read, and when there are none to read (past 100 000
 *  values, 400 × 400): its size and element type, clearly a size ("1000000-element Float64", "1000 × 1000 Float64"). */
function sizeOf(v: Variable, matrix: boolean): string {
  const of = elementType(v.type);
  const dims = matrix ? /^(\d+)\s*[×x]\s*(\d+)/.exec(v.summary) : null;
  if (dims) return `${dims[1]} × ${dims[2]} ${of}`;
  return matrix ? `${v.size ?? "?"} elements ${of}` : `${v.size}-element ${of}`;
}

function chipOf(e: Result, vars: Map<string, Variable>, onFigure: (run: string, n: number) => void): Chip | null {
  const key = `${e.run}:${e.r.line}`,
    fig = e.fig,
    figure = fig ? { kind: "figure" as const, label: "→ figure", key, open: () => onFigure(e.run, fig) } : null;
  if (e.r.fn) return { kind: "text", label: "function", key };
  const vs = e.r.names.flatMap((n) => vars.get(n) ?? []);
  if (vs.length && vs.length === e.r.names.length) {
    if (vs.length > 1)
      return {
        kind: "text",
        label: vs.map((v) => (v.size === 1 ? v.summary : shortType(v.type))).join(", "),
        key,
      };
    const v = vs[0];
    if (/^JulixPlot\./.test(v.type)) return figure ?? { kind: "text", label: shortType(v.type), key };
    if (/^(Vector|Array\{[^,]+, ?1\}|.*Range|LinRange)/.test(v.type) && (v.size ?? 0) > 1)
      return { kind: "vector", label: sizeOf(v, false), key, name: v.name, type: v.type };
    if (/^(Matrix|Array\{[^,]+, ?2\})/.test(v.type))
      return { kind: "matrix", label: sizeOf(v, true), key, name: v.name, type: v.type };
    // a number as Julia shows it (its own text, read below; the summary until then), never rounded
    if (v.size === 1 && /^(Float|Int|UInt|Bool|Rational|Irrational|BigFloat|BigInt)/.test(v.type))
      return { kind: "scalar", label: v.summary, key, name: v.name };
    if (v.type === "String")
      return { kind: "text", label: v.summary.length > 24 ? `${v.summary.slice(0, 23)}…` : v.summary, key };
    return { kind: "text", label: shortType(v.type), key };
  }
  return e.r.plot ? figure : null;
}

/** A chip sits at its editor's right edge, so a line that runs under it is covered. The chip takes what its line leaves:
 *  its width is limited to the room between the line's code and the edge (an ellipsis ends what is longer), and one with
 *  no room to say anything is hidden: the code stays readable at any width of the editor. */
const CHIP_EDGE = 8;
const CHIP_GAP = 12;
const CHIP_LEAST = 40;
const fitChips = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      this.fit(view);
    }
    update(u: ViewUpdate) {
      this.fit(u.view);
    }
    fit(view: EditorView) {
      view.requestMeasure({
        read: () => {
          const edge = view.scrollDOM.getBoundingClientRect().right - CHIP_EDGE - view.scrollDOM.scrollLeft;
          return [...view.dom.querySelectorAll<HTMLElement>(".cm-content .res")].map((chip) => {
            const pos = view.posAtDOM(chip);
            const end = view.coordsAtPos(view.state.doc.lineAt(pos).to, -1);
            return { chip, room: end ? edge - end.right - CHIP_GAP : Number.POSITIVE_INFINITY };
          });
        },
        write: (fits) => {
          for (const { chip, room } of fits) {
            chip.style.maxWidth = Number.isFinite(room) ? `${Math.max(0, Math.floor(room))}px` : "";
            chip.style.visibility = room < CHIP_LEAST ? "hidden" : "";
          }
        },
      });
    }
  },
);

class ChipWidget extends WidgetType {
  chip: Chip;
  constructor(chip: Chip) {
    super();
    this.chip = chip;
  }
  eq(o: ChipWidget) {
    return o.chip.key === this.chip.key && o.chip.label === this.chip.label;
  }
  toDOM() {
    const c = this.chip,
      s = document.createElement("span");
    s.className = `res${c.kind === "figure" ? " fig" : ""}`;
    const label = document.createElement("span");
    label.textContent = c.label;
    s.append(label);
    const open = c.open;
    if (open) {
      s.title = "Show the figure";
      s.onmousedown = (ev) => {
        ev.preventDefault();
        open();
      };
    }
    if (c.name && (c.kind === "scalar" || c.kind === "vector" || c.kind === "matrix")) {
      s.title = `${c.name}: ${c.kind === "scalar" ? "its value" : c.kind === "vector" ? "the values" : "the matrix"}`;
      // a short summary of the values, never a plot: a number as Julia shows it, a vector's first values (to six
      // digits), a matrix's size
      const of = elementType(c.type ?? "");
      api.values(c.name).then(
        (v) => {
          if (v?.kind === "scalar" && v.text !== undefined) label.textContent = v.text;
          else if (v?.kind === "vector" && v.values.length > 1)
            label.textContent = `[${v.values
              .slice(0, PREVIEW)
              .map((x) => showNum(x, of, true))
              .join(", ")}${v.values.length > PREVIEW ? ", …" : ""}]`;
          else if (v?.kind === "matrix" && v.rows.length)
            label.textContent = `${v.rows.length} × ${v.rows[0].length} ${of}`;
          s.title = `${s.title}\n${label.textContent}`;
        },
        () => {},
      );
    }
    return s;
  }
  ignoreEvent() {
    return false;
  }
}
function chips(results: Result[], vars: Variable[], onFigure: (run: string, n: number) => void) {
  const byName = new Map(vars.map((v) => [v.name, v]));
  return [
    EditorView.decorations.of((view) => {
      const doc = view.state.doc,
        b = new RangeSetBuilder<Decoration>();
      for (const e of [...results].sort((x, y) => x.r.line - y.r.line)) {
        if (e.r.line > doc.lines || doc.line(e.r.line).text !== e.r.text) continue;
        const chip = chipOf(e, byName, onFigure);
        if (chip)
          b.add(
            doc.line(e.r.line).to,
            doc.line(e.r.line).to,
            Decoration.widget({ widget: new ChipWidget(chip), side: 1 }),
          );
      }
      return b.finish();
    }),
    fitChips,
    EditorView.theme({
      // at the editor's right edge, at its line's height (absolute, no top: it keeps its place in the line)
      ".cm-scroller": { position: "relative" },
      ".res": {
        position: "absolute",
        right: `${CHIP_EDGE}px`,
        marginTop: "1px",
        display: "inline-flex",
        alignItems: "center",
        boxSizing: "border-box",
        gap: "5px",
        height: "18px",
        maxWidth: "60%", // fitChips limits it to what its line leaves
        padding: "0 6px",
        borderRadius: "var(--radius-sm)",
        border: "1px solid var(--line)",
        background: "var(--surface-raised)",
        font: "var(--size-label) var(--font-mono)",
        color: "var(--text-muted)",
        whiteSpace: "nowrap",
        lineHeight: "16px",
      },
      ".res > span": { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }, // a long chip ends in an ellipsis
      ".res.fig": {
        color: "var(--accent-text)",
        borderColor: "color-mix(in srgb, var(--accent) 35%, var(--line))",
        cursor: "pointer",
      },
    }),
  ];
}

// The debugger in the editor: breakpoints in a gutter left of the line numbers (the accent; a condition
// rings it, a disabled one is hollow), toggled by a click or F9, a right click its menu (App); the line a debug run waits at, tinted.
class Dot extends GutterMarker {
  cls: string;
  constructor(cls: string) {
    super();
    this.cls = cls;
  }
  eq(o: Dot) {
    return o.cls === this.cls;
  }
  toDOM() {
    const d = document.createElement("span");
    d.className = this.cls;
    return d;
  }
}
function debugging(
  bps: Breakpoint[],
  stop: number | undefined,
  toggle: (line: number) => void,
  menu: (line: number, x: number, y: number) => void,
) {
  return [
    Prec.high(
      gutter({
        class: "cm-bps",
        markers: (view) => {
          const doc = view.state.doc,
            at = (l: number) => doc.line(l).from; // one marker a line: where it waits, else its breakpoint
          const marks = bps
            .filter((bp) => bp.line <= doc.lines && bp.line !== stop)
            .map((bp) =>
              new Dot(`bp${bp.enabled === false ? " off" : ""}${bp.condition ? " cond" : ""}`).range(at(bp.line)),
            );
          if (stop && stop <= doc.lines) marks.push(new Dot("at").range(at(stop)));
          return RangeSet.of(marks, true);
        },
        initialSpacer: () => new Dot("bp"),
        domEventHandlers: {
          mousedown: (view, line, e) => {
            if ((e as MouseEvent).button === 0) toggle(view.state.doc.lineAt(line.from).number);
            return true;
          },
          contextmenu: (view, line, e) => {
            const m = e as MouseEvent;
            m.preventDefault();
            menu(view.state.doc.lineAt(line.from).number, m.clientX, m.clientY);
            return true;
          },
        },
      }),
    ),
    stop
      ? EditorView.decorations.of((view) =>
          stop <= view.state.doc.lines
            ? RangeSet.of([Decoration.line({ class: "dbg-at" }).range(view.state.doc.line(stop).from)])
            : Decoration.none,
        )
      : [],
    stop
      ? ViewPlugin.define((view) => {
          // the paused line comes into view
          requestAnimationFrame(
            () =>
              stop <= view.state.doc.lines &&
              view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(stop).from, { y: "center" }) }),
          );
          return {};
        })
      : [],
    EditorView.theme({
      ".cm-bps": { width: "16px", cursor: "pointer" },
      ".cm-bps .cm-gutterElement": { display: "flex", alignItems: "center", justifyContent: "center" },
      ".cm-bps .bp": { width: "9px", height: "9px", borderRadius: "50%", background: "var(--accent)" },
      ".cm-bps .bp.cond": { boxShadow: "0 0 0 2px var(--surface-raised), 0 0 0 3px var(--accent)" },
      ".cm-bps .bp.off": { background: "transparent", border: "1.5px solid var(--accent)" },
      ".cm-bps .cm-gutterElement:first-child .bp": { visibility: "hidden" }, // the spacer
      ".cm-bps .at": {
        width: 0,
        height: 0,
        borderTop: "5px solid transparent",
        borderBottom: "5px solid transparent",
        borderLeft: "8px solid var(--accent)",
        marginLeft: "-6px",
      },
      ".cm-line.dbg-at": { background: "color-mix(in srgb, var(--accent) 22%, transparent)" },
    }),
  ];
}

export type Runner = {
  cell: (code: string, line: number) => void;
  line: (code: string, line: number) => void;
  file: () => void;
  save: () => void;
};

/** One file per mount: the caller remounts (`key`) for another file. With `states` (the window's), the file's undo,
 *  cursor and scroll outlive the mount; a change on disk comes in with the kit's `reloadText`. */
export function Code({
  connection,
  onPeople,
  states,
  path,
  text,
  onChange,
  onPos,
  run,
  busy,
  results,
  variables,
  onFigure,
  breakpoints,
  onBreakpoint,
  onBreakpointMenu,
  stopAt,
  session,
  settings,
  appTheme,
  readOnly,
}: {
  onPeople?: (p: Person[]) => void;
  connection?: Connection;
  states?: DocStates;
  path: string;
  text: string;
  onChange: (t: string) => void;
  onPos: (p: EditorPos) => void;
  run: Runner;
  /** The lines a run of this file is running now. */
  busy?: { from: number; to: number };
  /** What this file's lines made when they last ran, and the session's variables to read them from. */
  results?: Result[];
  variables?: Variable[];
  onFigure?: (run: string, n: number) => void;
  /** This file's breakpoints, F9 or a gutter click toggling one, a right click on the gutter, and the line a debug run waits at. */
  breakpoints?: Breakpoint[];
  onBreakpoint?: (line: number) => void;
  onBreakpointMenu?: (line: number, x: number, y: number) => void;
  stopAt?: number;
  session?: Session;
  settings: EditorSettings;
  appTheme: "light" | "dark";
  /** An example opened in place: it runs as it is and takes no edit (the banner's Copy makes one to change). */
  readOnly?: boolean;
}) {
  const link = useScriptLink(connection, onPeople);
  const r = useRef(run);
  r.current = run;
  const helix = useRef(false);
  helix.current = settings.keymap === "helix";
  const keys = useMemo<KeyBinding[]>(
    () => [
      {
        key: "Mod-Enter",
        preventDefault: true,
        run: (v) => {
          const c = cellAt(v.state.doc.toString(), v.state.doc.lineAt(v.state.selection.main.head).number);
          if (c) r.current.cell(c.code, c.cell.from);
          return true;
        },
      },
      {
        key: "Shift-Enter",
        preventDefault: true,
        run: (v) => {
          const s = v.state.selection.main;
          // Helix always selects the character under the cursor: there, one character is the cursor's line
          if (s.to - s.from > (helix.current ? 1 : 0)) {
            r.current.line(v.state.sliceDoc(s.from, s.to), v.state.doc.lineAt(s.from).number);
            return true;
          }
          const l = v.state.doc.lineAt(s.head);
          r.current.line(l.text, l.number);
          if (l.number < v.state.doc.lines) v.dispatch({ selection: { anchor: v.state.doc.line(l.number + 1).from } }); // on to the next line, as a REPL user expects
          return true;
        },
      },
      // Ctrl Shift Enter: the whole script, every cell (Malachite's Run all cells has the same key)
      {
        key: "Mod-Shift-Enter",
        preventDefault: true,
        run: () => {
          r.current.file();
          return true;
        },
      },
      {
        key: "F5",
        preventDefault: true,
        run: () => {
          r.current.file();
          return true;
        },
      },
      {
        key: "F9",
        preventDefault: true,
        run: (v) => {
          bp.current?.(v.state.doc.lineAt(v.state.selection.main.head).number);
          return true;
        },
      },
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          r.current.save();
          return true;
        },
      },
    ],
    [],
  );
  const language = useMemo(() => languageFor(path), [path]);
  const value = useMemo(() => editorText(text), [text]);
  const edited = useRef(onChange);
  edited.current = onChange;
  const fileText = useMemo(
    () => [
      scriptText,
      EditorView.updateListener.of((u) => {
        const format = u.view.plugin(scriptText);
        if (format && u.transactions.some((t) => t.docChanged && !t.isUserEvent("reload"))) {
          edited.current(format.serialize(u.state.doc.toString()));
        }
      }),
    ],
    [],
  );
  const fig = useRef(onFigure),
    bp = useRef(onBreakpoint),
    bpMenu = useRef(onBreakpointMenu);
  fig.current = onFigure;
  bp.current = onBreakpoint;
  bpMenu.current = onBreakpointMenu;
  // biome-ignore lint/correctness/useExhaustiveDependencies: rebuilt when the target of a busy state changes (busy?.to), not on each of its other changes
  const extra = useMemo(
    () => [
      connection ? link.extensions : fileText,
      ...(language.id === "julia"
        ? [
            cells,
            busy ? running(busy) : [],
            results?.length ? chips(results, variables ?? [], (r, n) => fig.current?.(r, n)) : [],
            connection
              ? []
              : debugging(
                  breakpoints ?? [],
                  stopAt,
                  (l) => bp.current?.(l),
                  (l, x, y) => bpMenu.current?.(l, x, y),
                ),
          ]
        : []),
    ],
    [connection, link.extensions, fileText, language, busy?.from, busy?.to, results, variables, breakpoints, stopAt],
  );
  return (
    <Editor
      key={link.generation}
      value={link.session?.state.editor.doc.toString() ?? value}
      onView={(view) => {
        if (connection) link.view.current = view;
        else view?.plugin(scriptText)?.reset(text);
      }}
      onPos={onPos}
      language={language}
      session={language.runtime === "julia" ? session : undefined}
      settings={settings}
      appTheme={appTheme}
      ariaLabel={path}
      path={path}
      states={connection ? undefined : states}
      keys={connection ? keys.filter((k) => ["Mod-s", "Mod-Shift-Enter", "F5"].includes(k.key ?? "")) : keys}
      extra={extra}
      readOnly={readOnly}
    />
  );
}
