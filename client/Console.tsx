// The console: what every run printed, returned, drew and threw, on the screen (black in both themes),
// and a REPL line into the same session: Enter runs, ↑ ↓ recall, Tab completes (`\pi` Tab is π, as in
// Julia's REPL), Ctrl C interrupts. The kit's bottom Panel: hidden, it keeps its head.
import { Key, Panel, Spinner, readStored, writeStored } from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { julia, type Completions } from "@paperboatlab/ui/editor";
import { api, session, type Run } from "./api.ts";
import { ours } from "./traceback.ts";
import { completed } from "./complete.ts";
import { HELP } from "./help.ts";

const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

function What({ r }: { r: Run }) {
  if (r.kind === "console")
    return (
      <div>
        {r.code.split("\n").map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a run's code, which never change or reorder
          <div key={i}>
            <span className="pr">{i ? "       " : "julia> "}</span>
            {l}
          </div>
        ))}
      </div>
    );
  const where =
    r.kind === "file"
      ? baseName(r.source)
      : `${baseName(r.source)}, ${r.kind === "cell" ? "cell at line" : "line"} ${r.line}`;
  return <div className="d">run {where}</div>;
}

/** One run in the console: drawn again only when it changes (new output, its state), not when another does.
 *  `waiting`: Julia is still starting (a queued run waits for it). */
const RunLines = memo(function RunLines({
  guest,
  r,
  waiting,
  onFigure,
}: {
  guest?: import("./guest.tsx").Guest;
  r: Run;
  waiting: boolean;
  onFigure: (run: string, n: number) => void;
}) {
  const ticket = guest?.runtime.runs?.find((t) => t.id === r.id);
  const state = ticket?.state === "cancelling" ? "running" : (ticket?.state ?? r.state);
  const starting = waiting && state === "queued";
  return (
    <div className="crun">
      {guest && ticket ? (
        <div className="d">
          <span>
            {ticket.variable ? `Create ${ticket.variable}` : ticket.path} · v{ticket.version} ·{" "}
            {starting ? "starting Julia" : ticket.state}
          </span>{" "}
          {ticket.mine && ticket.cancellable && (
            <Key size="sm" onClick={() => guest.cancel(ticket.id)}>
              Cancel
            </Key>
          )}
        </div>
      ) : (
        <What r={r} />
      )}
      {/* biome-ignore-start lint/suspicious/noArrayIndexKey: a run's outputs only ever grow at the end: an index is the identity */}
      {r.outputs.map((o, i) => {
        if (o.type === "stream")
          return (
            <pre key={i} className={o.name === "stderr" ? "er" : ""}>
              {o.text}
            </pre>
          );
        if (o.type === "result") return <pre key={i}>{o.data["text/plain"]}</pre>;
        if (o.type === "figure")
          return (
            <button key={i} type="button" className="fig" onClick={() => onFigure(r.id, o.n)}>
              → figure {o.n}
            </button>
          );
        return (
          <div key={i}>
            <pre className="er">
              {o.error.type ? `${o.error.type}: ` : ""}
              {o.error.message}
            </pre>
            {o.error.traceback && <pre className="tb">{ours(o.error.traceback)}</pre>}
          </div>
        );
      })}
      {/* biome-ignore-end lint/suspicious/noArrayIndexKey: outputs */}
      {state === "queued" &&
        (starting ? (
          <div className="d run">
            <Spinner size={12} /> waiting for Julia to start…
          </div>
        ) : (
          <div className="d">queued</div>
        ))}
      {state === "running" && (
        <div className="d run">
          <Spinner size={12} /> running…
        </div>
      )}
    </div>
  );
});

export function Console({
  guest,
  runs,
  running,
  state,
  failed,
  log,
  hidden,
  onHidden,
  onFigure,
  onRun,
}: {
  guest?: import("./guest.tsx").Guest;
  runs: Run[];
  running: boolean;
  state: "stopped" | "starting" | "running";
  /** The last start failed (its toast says why and offers Retry). */
  failed?: boolean;
  /** What Julia's package manager printed, when it stopped that start: all of it. */
  log?: string;
  hidden: boolean;
  onHidden: (h: boolean) => void;
  onFigure: (run: string, n: number) => void;
  onRun: (code: string) => void;
}) {
  const fig = useRef(onFigure);
  fig.current = onFigure;
  const figure = useCallback((run: string, n: number) => fig.current(run, n), []);
  const [input, setInput] = useState("");
  const [hint, setHint] = useState("");
  const history = useRef<string[]>(guest ? [] : (readStored("julix.console.history", isList) ?? []));
  const at = useRef(-1);
  const end = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls to the end when the runs change: they and the log are the trigger
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [runs, log]);

  const submit = () => {
    const code = input.trim();
    if (!code) return;
    history.current = [code, ...history.current.filter((h) => h !== code)].slice(0, 200);
    if (!guest) writeStored("julix.console.history", history.current);
    at.current = -1;
    setInput("");
    setHint("");
    onRun(code);
  };
  const recall = (d: number) => {
    const h = history.current,
      i = Math.max(-1, Math.min(h.length - 1, at.current + d));
    at.current = i;
    setInput(i < 0 ? "" : h[i]);
  };
  const complete = async () => {
    if (guest) {
      setHint("Shared Console creates numeric scalars only.");
      return;
    }
    const pos = field.current?.selectionStart ?? input.length;
    let r: Completions | null;
    try {
      r = (await julia.complete?.(input, pos, session)) ?? null;
    } catch {
      setHint("completions need the session: run something first");
      return;
    }
    if (!r) {
      setHint("no completions");
      return;
    }
    // one match, or what every match starts with, goes in; the rest are listed under the line
    const labels = r.options.map((o) => o.label);
    const next = completed(input, r.from, r.to, labels);
    if (next !== null) setInput(next);
    setHint(
      labels.length > 1
        ? labels.slice(0, 40).join("  ") + (labels.length > 40 ? `  … ${labels.length - 40} more` : "")
        : "",
    );
  };

  return (
    <Panel
      help={HELP.console}
      name="Console"
      side="bottom"
      hidden={hidden}
      onHidden={onHidden}
      className="cons"
      count={runs.length ? `${runs.length} runs` : "julia"}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a click anywhere in the console focuses its line; the line itself is the keyboard's way in */}
      <div
        className="cbody"
        inert={hidden || undefined}
        onClick={() => getSelection()?.isCollapsed && field.current?.focus()}
      >
        <div className="clines">
          {runs.length === 0 && (
            <div className="d">
              {guest
                ? guest.reason
                : state === "starting"
                  ? "Julia is starting: F5 runs the open script, or type below; runs wait for it."
                  : state === "running"
                    ? "Julia is ready: F5 runs the open script, or type below."
                    : failed
                      ? "Julia didn't start: Retry or F5 tries again (F5 runs the open script), or type below."
                      : "Julia starts with the first run: F5 runs the open script, or type below."}
            </div>
          )}
          {runs.map((r) => (
            <RunLines
              guest={guest}
              key={r.id}
              r={r}
              waiting={state === "starting" && runs.find((run) => run.state === "queued") === r}
              onFigure={figure}
            />
          ))}
          {log && <pre className="er">{log}</pre>}
          {guest?.notice}
          <div ref={end} />
        </div>
        {hint && <div className="hint">{hint}</div>}
        <form
          className="cin"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <span className="pr">julia&gt;</span>
          <input
            disabled={!!guest && !guest.ready}
            ref={field}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setHint("");
            }}
            placeholder={
              guest
                ? guest.ready
                  ? "name = number · numeric scalar only"
                  : guest.reason
                : "an expression · \\pi then Tab · ↑ history"
            }
            aria-label="Julia expression"
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") {
                e.preventDefault();
                recall(1);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                recall(-1);
              } else if (e.key === "Tab") {
                e.preventDefault();
                complete();
              } else if (e.key === "c" && e.ctrlKey && running && !getSelection()?.toString()) {
                e.preventDefault();
                if (guest) guest.interrupt?.();
                else api.interrupt().catch(() => {});
              }
            }}
          />
          {guest ? (
            <span className="ac">
              {guest.runtime.runs
                ? "Shared Console creates numeric scalars only; Julia code runs from saved scripts."
                : "Edit only. Running Julia needs host permission."}
            </span>
          ) : (
            running && (
              <span className="ac">
                <Spinner size={12} /> Ctrl C interrupts
              </span>
            )
          )}
        </form>
      </div>
    </Panel>
  );
}
