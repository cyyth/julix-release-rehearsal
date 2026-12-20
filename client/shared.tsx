import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "./shared.css";
import { createRoot } from "react-dom/client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormattedSession as ScriptSession } from "./scriptHistory.ts";
import { peerLayer, type Person } from "./peers.ts";
import { Key, Select, PersonDisc } from "@paperboatlab/ui";
import { Editor, DEFAULT_EDITOR_SETTINGS, languageFor } from "@paperboatlab/ui/editor";
import { Board } from "@paperboatlab/ui/board";
import { scriptHistory } from "./scriptHistory.ts";
import type { EditorView } from "@codemirror/view";
import { Transaction } from "@codemirror/state";
import type { DocumentSession } from "@paperboatlab/collab/session";

import { undo, type Canvas, type CanvasEdit, type CanvasOp } from "@paperboatlab/collab/canvas";
import { isBoard, toBoard, vertex } from "../shared/live.ts";
import { BoardFigure } from "./board/BoardFigure.tsx";
import { kitCards, layoutChange, layoutOf } from "./board/model.ts";
import type { RuntimeView } from "./runtimeView.ts";
import { connect, type Connection } from "./live.ts";

function ScriptView({ session, connection }: { session: ScriptSession; connection: Connection }) {
  const [people, setPeople] = useState<Person[]>([]);
  const presence = useMemo(() => peerLayer(session, connection.socket, setPeople), [session, connection]);
  const view = useRef<EditorView | null>(null);
  const [generation, reset] = useState(0);
  const [wrap, setWrap] = useState(false);
  const extra = useMemo(() => scriptHistory(session), [session]);
  useEffect(
    () =>
      session.watch(() => {
        const v = view.current,
          delta = session.state.delta;
        if (
          !v ||
          !delta ||
          delta.length !== v.state.doc.length ||
          !delta.apply(v.state.doc).eq(session.state.editor.doc)
        ) {
          reset((n) => n + 1);
          return;
        }
        try {
          v.dispatch({
            changes: delta,
            filter: false,
            annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
          });
        } catch {
          // A failed view update must not leave the previous text labelled Saved.
          reset((n) => n + 1);
        }
      }),
    [session],
  );
  const extensions = useMemo(() => [presence, extra], [presence, extra]);
  return (
    <>
      <div className="live-tools">
        <Key size="sm" aria-pressed={wrap} onClick={() => setWrap((v) => !v)}>
          Wrap lines
        </Key>
        {people.map((p) => (
          <PersonDisc key={p.by} name={p.name} color={p.color} />
        ))}
      </div>
      <Editor
        key={generation}
        language={languageFor(session.path)}
        value={session.state.editor.doc.toString()}
        settings={{ ...DEFAULT_EDITOR_SETTINGS, wrap }}
        appTheme="light"
        ariaLabel={session.path}
        onView={(v) => {
          view.current = v;
        }}
        extra={extensions}
        keys={[
          {
            key: "Mod-s",
            run: () => {
              void session.save();
              return true;
            },
          },
        ]}
      />
    </>
  );
}

function LiveBoard({
  session,
  files,
  runtime,
}: {
  runtime: RuntimeView;
  session: DocumentSession<Canvas, CanvasEdit>;
  files: string[];
}) {
  const [, redraw] = useState(0);
  const [name, setName] = useState("");
  const scripts = files.filter((f) => !isBoard(f));
  const [source, setSource] = useState(scripts[0]);
  const [figure, setFigure] = useState(1);
  const [arrange, setArrange] = useState(false);
  useEffect(() => session.watch(() => redraw((n) => n + 1)), [session]);
  const board = toBoard(session.state);
  function apply(edit: CanvasEdit | null) {
    if (edit) {
      session.edit(edit);
      redraw((n) => n + 1);
    }
  }
  function add(variable: boolean) {
    const card = vertex(
      {
        id: `card:${crypto.randomUUID()}`,
        size: "M",
        ...(variable ? { kind: "variable", name: name.trim() } : { kind: "figure", script: source, figure }),
      },
      Date.now(),
    );
    apply({ op: { kind: "add", ...card } });
  }
  return (
    <>
      <div className="live-tools">
        <strong>{board.name}</strong>
        <Key aria-pressed={arrange} onClick={() => setArrange((x) => !x)}>
          Arrange
        </Key>
        <Key disabled={!session.state.history.length} onClick={() => apply(undo(session.state))}>
          Undo
        </Key>
        <input aria-label="Variable name" value={name} onChange={(e) => setName(e.target.value)} />
        <Key disabled={!name.trim()} onClick={() => add(true)}>
          Add variable card
        </Key>
        <Select
          label="Figure source"
          value={source}
          options={scripts.map((value) => ({ value, label: value }))}
          onChange={setSource}
        />
        <input
          aria-label="Figure number"
          type="number"
          min={1}
          value={figure}
          onChange={(e) => setFigure(e.target.valueAsNumber)}
        />
        <Key
          disabled={!source || !Number.isSafeInteger(figure) || figure < 1 || figure > 1e9}
          onClick={() => add(false)}
        >
          Add figure
        </Key>
      </div>
      <Board
        cards={kitCards(board)}
        layout={layoutOf(board)}
        tab=""
        onTab={() => {}}
        add={[]}
        arrange={arrange}
        removable
        onRemove={({ id }) => apply({ op: { kind: "remove", id: `card:${id}` } })}
        face={(_, { card }) => {
          if (card.kind === "variable") {
            const value = runtime.variables?.find((v) => v.name === card.name);
            return (
              <span>
                {card.name}
                {value && !card.pinned && ` = ${value.summary}`}
              </span>
            );
          }
          const run = runtime.runs?.findLast(
            (r) => r.path === card.script && (!card.run || r.id === card.run) && r.figures.length,
          );
          const f = run?.figures.find((f) => f.n === card.figure);
          return run && f && !card.pinned ? (
            <BoardFigure
              label={card.script ?? "Figure"}
              plot={card.plot}
              source={{ run: run.id, ...f }}
              liveUrl={`figure?run=${encodeURIComponent(run.id)}&n=${f.n}`}
            />
          ) : (
            <span>
              {card.script} · Figure {card.figure}
            </span>
          );
        }}
        onLayout={(layout) => {
          const next = layoutChange(board, layout)(board);
          const ops: CanvasOp[] = [];
          next.cards.forEach((card, i) => {
            for (const property of ["size", "at", "span"] as const) {
              const value = card[property],
                id = `card:${card.id}`;
              if (JSON.stringify(board.cards[i][property]) !== JSON.stringify(value))
                ops.push(value === undefined ? { kind: "unset", id, property } : { kind: "set", id, property, value });
            }
          });
          if (ops.length) apply({ op: ops[0], rest: ops.slice(1) });
        }}
      />
    </>
  );
}

function SignOut({ connection, stop }: { connection: Connection; stop: () => void }) {
  const [signOutError, setSignOutError] = useState(false);
  return (
    <form
      method="post"
      action="../auth/sign-out"
      onSubmit={async (e) => {
        // Leave a local download available after signing out with unsent work.
        if (connection.session.status().head === "saved" && !connection.recovery.size) return;
        e.preventDefault();
        try {
          const reply = await fetch(e.currentTarget.action, { method: "POST", redirect: "manual" });
          if (reply.type === "opaqueredirect" || reply.status === 401) stop();
          else setSignOutError(true);
        } catch {
          setSignOutError(true);
        }
      }}
    >
      {signOutError && <span role="alert">Could not confirm sign-out. Check the connection and try again.</span>}
      <Key type="submit">Sign out</Key>
    </form>
  );
}
function Queue({ connection, runtime }: { connection: Connection; runtime: RuntimeView }) {
  const [message, setMessage] = useState("");
  const { session, id } = connection;
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [retry, setRetry] = useState<{ route: string; body: object }>();
  const ready = !!session.presenceBase && session.status().head === "saved" && !session.status().away;
  async function send(route: string, body: object) {
    setMessage("");
    setRetry(undefined);
    try {
      const r = await fetch(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, window: id }),
      });
      if (r.status >= 500) throw new Error("Missing receipt");
      if (!r.ok)
        setMessage(
          r.status === 403 ? "Run permission unavailable." : "Request declined. Check the latest revision and queue.",
        );
    } catch {
      setRetry({ route, body });
      setMessage("Reply unavailable. Retry the same request or check the queue.");
    }
  }
  function submit(variable: boolean) {
    const base = session.presenceBase;
    if (!base || session.status().head !== "saved") return;
    void send(variable ? "variable" : "run", {
      ...base,
      request: crypto.randomUUID(),
      ...(variable && { name, value: Number(value) }),
    });
  }
  return (
    <aside className="live-queue">
      <div className="live-tools">
        {!isBoard(session.path) && (
          <>
            <Key kind="primary" disabled={!ready} onClick={() => submit(false)}>
              Run file
            </Key>
            <input
              aria-label="New variable name"
              placeholder="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              aria-label="Initial number"
              placeholder="Value"
              type="number"
              step="any"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <Key
              disabled={
                !ready ||
                name === "ans" ||
                !/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(name) ||
                !value ||
                !Number.isFinite(Number(value))
              }
              onClick={() => submit(true)}
            >
              Create variable
            </Key>
          </>
        )}
        <span>{message}</span>
        {retry && (
          <Key disabled={session.status().away} onClick={() => void send(retry.route, retry.body)}>
            Retry request
          </Key>
        )}
        <span>Workspace</span>
        {runtime.variables?.map((v) => (
          <code key={v.name}>
            {v.name} = {v.summary}
          </code>
        ))}
      </div>
      {runtime.runs
        ?.slice()
        .reverse()
        .map((r) => (
          <div className="live-tools" key={r.id}>
            <span>
              {r.variable ? `Create ${r.variable}` : r.path} · v{r.version} · {r.state}
            </span>
            {r.mine && r.cancellable && <Key onClick={() => void send("cancel", { id: r.id })}>Cancel</Key>}
            {r.output && <pre>{r.output}</pre>}
          </div>
        ))}
    </aside>
  );
}
function Shared({ files, actor: initialActor }: { files: string[]; actor?: string }) {
  const actor = useRef(initialActor);
  const [path, select] = useState(
    files.find((f) => f === new URLSearchParams(location.search).get("open")) ?? files[0],
  );
  const [runtime, showRuntime] = useState<RuntimeView>({});
  const [connection, set] = useState<Connection>();
  const [leaving, leave] = useState(false);
  const [revoked, stop] = useState(false);
  const [, update] = useState(0);
  useEffect(() => {
    if (!path || revoked) return;
    const refresh = () => update((n) => n + 1);
    const c = connect(path, () => stop(true), refresh, showRuntime, actor.current);
    set(c);
    const off = c.session.subscribe(refresh);
    return () => {
      off();
      c.close();
    };
  }, [path, revoked]);
  useEffect(() => {
    if (!connection) return;
    const c = connection;
    function unload(e: BeforeUnloadEvent) {
      if (c.recovery.size || (c.session.status().joined && c.session.status().head !== "saved")) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [connection]);
  if (revoked)
    return (
      <>
        <p>Access ended. Sign in again to reopen Julix.</p>
        {connection && <Drafts connection={connection} />}
      </>
    );
  if (!path) return <p>No shared files available.</p>;
  if (!connection || connection.session.path !== path) return null;
  const { session } = connection,
    s = session.status();
  return (
    <>
      <header className="live-tools">
        <strong>Julix</strong>
        {actor.current && <SignOut connection={connection} stop={() => stop(true)} />}
        <Select
          label="Shared file"
          disabled={!s.joined || session.pending || s.head === "not saved" || s.off || s.gone || s.away || leaving}
          value={path}
          options={files.map((value) => ({ value, label: value }))}
          onChange={async (next) => {
            if (leaving || next === path) return;
            leave(true);
            const root = document.getElementById("root");
            if (root) root.inert = true;
            try {
              if (await connection.depart()) select(next);
            } finally {
              if (root) root.inert = false;
              leave(false);
            }
          }}
        />
        <span role="status">
          {s.off ? "Download a copy and refresh Julix to resume editing." : s.away ? "Disconnected" : (s.why ?? s.head)}
        </span>
        <Key onClick={() => void session.save()} disabled={leaving || !s.joined || s.away || s.off}>
          Save
        </Key>
        <Drafts connection={connection} />
      </header>
      {runtime.runs && <Queue key={connection.id} connection={connection} runtime={runtime} />}
      {s.joined &&
        !s.off &&
        (isBoard(path) ? (
          <LiveBoard
            runtime={runtime}
            key={path}
            session={session as DocumentSession<Canvas, CanvasEdit>}
            files={files}
          />
        ) : (
          <ScriptView key={path} connection={connection} session={session as ScriptSession} />
        ))}
    </>
  );
}
const mount = document.getElementById("root");
if (!mount) throw new Error("Missing root");
const root = createRoot(mount);
void fetch("access")
  .then(async (r) => {
    if (!r.ok) throw new Error();
    const { files, actor } = await r.json();
    root.render(<Shared files={files} actor={actor} />);
  })
  .catch(() => root.render(<p>Shared workspace unavailable.</p>));

function Drafts({ connection }: { connection: Connection }) {
  const { session, recovery } = connection;
  const status = session.status();
  function download(text: string) {
    const url = URL.createObjectURL(new Blob([text]));
    const link = document.createElement("a");
    link.download = isBoard(session.path) ? "board.json" : (session.path.split("/").pop() ?? "draft.jl");
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // Local edits can change the document without changing its status.
  return (
    <>
      {status.joined && status.head !== "saved" && <Key onClick={() => download(session.text)}>Download copy</Key>}
      {[...recovery].map((snapshot, index) => (
        <Key key={snapshot} onClick={() => download(snapshot)}>
          Download recovery {index + 1}
        </Key>
      ))}
    </>
  );
}
