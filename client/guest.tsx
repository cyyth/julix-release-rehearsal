import { editorText } from "./scriptText.ts";
import { useSharedHub } from "@paperboatlab/ui/workspace";
import { useMemo, useEffect, useEffectEvent, useRef, useState } from "react";
import { Key, type Command } from "@paperboatlab/ui";
import { guestBoard } from "./board/guestBoard.tsx";
import { isBoard } from "../shared/live.ts";
import type { Doc } from "./useDraft.ts";
import type { Entry, Workspace } from "./api.ts";
import type { RuntimeView } from "./runtimeView.ts";
import { connect, type Connection } from "./live.ts";
import { usePage } from "./state/page.tsx";
import { lastFigure } from "./state/figures.ts";
import type { Run } from "../shared/types.ts";
import { tabsReducer } from "./state/tabs.ts";

type HubEntry = Omit<Entry, "children"> & { minor?: boolean; children?: HubEntry[] };
export type Access = { files: string[]; actor?: string; name: string };
const fallback: Workspace = { kind: "folder", root: "Shared files", name: "Shared files" };

// Build only the ancestors of granted scripts. Board files are reached through Board.
function sharedFiles(files: string[]): Entry[] {
  const roots: Entry[] = [];
  for (const path of files) {
    if (isBoard(path)) continue;
    const parts = path.split("/");
    let children = roots;
    for (const [i, name] of parts.entries()) {
      if (i === parts.length - 1) {
        children.push({ path, name, kind: "file" });
        break;
      }
      let entry = children.find((e) => e.name === name);
      if (!entry) {
        entry = { path: parts.slice(0, i + 1).join("/"), name, kind: "dir", children: [] };
        children.push(entry);
      }
      children = entry.children ??= [];
    }
  }
  return roots;
}

// One live document owns the visible editor. A tab or Board switch first
// waits for the host to confirm leave, with local downloads still available.
export function useGuest(access: Access | undefined, figureMade: (run: string) => void) {
  const {
    state: { tabs },
    dispatch,
  } = usePage();
  const [target, select] = useState(() => ({
    path: access?.files.find((f) => f === new URLSearchParams(location.search).get("open")) ?? access?.files[0] ?? null,
  }));
  const { path } = target;
  const [revoked, stop] = useState(false);
  const hub = useSharedHub(access ? "julix" : undefined, path);
  const [listed, setListed] = useState<HubEntry[]>([]);
  // Reuse the authenticated hub tree. The Julia grant remains the sole
  // source of scripts and Boards that can enter the editing connection.
  const hubId = hub?.id;
  useEffect(() => {
    if (!hubId || revoked) return;
    const controller = new AbortController();
    async function read() {
      try {
        const r = await fetch("../malachite/api/tree", { signal: controller.signal });
        if (r.ok) setListed(await r.json());
        else setListed([]);
      } catch {
        if (!controller.signal.aborted) setListed([]);
      }
    }
    void read();
    window.addEventListener("focus", read);
    return () => {
      controller.abort();
      window.removeEventListener("focus", read);
    };
  }, [hubId, revoked]);
  const tree = useMemo(() => {
    const paths = new Set(access?.files ?? []);
    function add(entries: HubEntry[]) {
      for (const entry of entries) {
        if (entry.kind === "dir") add(entry.children ?? []);
        else if (
          !entry.minor &&
          !/\.jl$/i.test(entry.path) &&
          !entry.path.split("/").some((part) => part.startsWith("."))
        )
          paths.add(entry.path);
      }
    }
    add(listed);
    return { files: sharedFiles([...paths]) };
  }, [access, listed]);
  const workspace: Workspace = useMemo(
    () => (hubId && hub?.name ? { kind: "hub", root: hub.name, name: hub.name, hub: hubId } : fallback),
    [hubId, hub?.name],
  );
  const [runtime, showRuntime] = useState<RuntimeView>({});
  const [connection, set] = useState<Connection>();
  const [, update] = useState(0);
  const leaving = useRef(false);
  useEffect(() => {
    const { path } = target;
    if (!access || !path || revoked) return;
    if (!isBoard(path)) dispatch({ type: "tabs/open", path, keep: true });
    const c = connect<RuntimeView>(path, () => stop(true), showRuntime, access.actor);
    set(c);
    const refresh = () => update((n) => n + 1);
    const off = c.subscribe(refresh);
    const unwatch = c.session.watch(refresh);
    return () => {
      off();
      unwatch();
      c.close();
    };
  }, [access, target, revoked, dispatch]);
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

  const previousPlot = useRef<string | null | undefined>(undefined);
  const onFigure = useEffectEvent(figureMade);
  useEffect(() => {
    if (!access) return;
    const tickets = runtime.runs ?? [];
    dispatch({ type: "variables", variables: runtime.variables ?? [] });
    const runs = tickets.map<Run>((r) => ({
      id: r.id,
      kind: r.kind ?? (r.variable ? "console" : "file"),
      source: r.path,
      code: "",
      line: r.line ?? 1,
      started: r.started,
      ms: r.ms,
      state:
        r.state === "queued" || r.state === "running" || r.state === "done"
          ? r.state
          : r.state === "cancelling"
            ? "running"
            : "failed",
      outputs: r.outputs,
    }));
    dispatch({ type: "runs", runs });
    dispatch({
      type: "figures/list",
      list: tickets
        .slice()
        .reverse()
        .flatMap((r) =>
          r.outputs
            .filter((f) => f.type === "figure")
            .map((f) => ({
              n: f.n,
              mime: f.mime,
              run: r.id,
              source: r.path,
              kind: r.kind ?? ("file" as const),
              time: r.started ?? "",
            })),
        ),
    });
    // The first snapshot is history. Only a new completed plot should open
    // the pane, even when a reconnect or variable edit resends every run.
    if (runtime.runs) {
      const latest = runs.map(lastFigure).findLast((figure) => figure !== null);
      if (latest && previousPlot.current !== undefined && previousPlot.current !== latest.run) {
        dispatch({ type: "figures/show", shown: latest });
        onFigure(latest.run);
      }
      previousPlot.current = latest?.run ?? null;
    }
  }, [access, runtime, dispatch]);
  const queue = useQueue(connection, runtime);
  if (!access) return;
  const { files, actor } = access;
  const active = connection?.session.path === path ? connection : undefined;
  const session = active?.session;
  const s = session?.status();
  const board = files.find(isBoard);
  const onBoard = !!path && isBoard(path);
  // There is no document to leave when the first join failed. Never bypass
  // checked leave for a Board that has already accepted local changes.
  const refused = onBoard && s?.off && !s.joined;
  const visible = s?.joined && !s.off;
  const doc: Doc | null =
    visible && session && !onBoard ? { path: session.path, hash: "", text: editorText(session.text) } : null;
  async function change(next: string | null, close?: string) {
    if (leaving.current || revoked || (next && !files.includes(next))) return;
    if (path !== next) {
      if (
        path &&
        !refused &&
        (!active ||
          !s?.joined ||
          s.off ||
          s.gone ||
          s.away ||
          s.head === "not saved" ||
          active.session.pending ||
          active.recovery.size)
      )
        return;
      leaving.current = true;
      const root = document.getElementById("root");
      if (root) root.inert = true;
      try {
        if (active && !refused && !(await active.depart())) return;
        set(undefined);
        if (!next) showRuntime({});
        select({ path: next });
      } finally {
        if (root) root.inert = false;
        leaving.current = false;
      }
    }
    if (close) dispatch({ type: "tabs/close", paths: [close] });
    return true;
  }
  async function navigate(url: string) {
    if (await change(null)) location.assign(url);
  }
  function open(p: string) {
    const target = hub?.destination(p);
    if (target) return navigate(target);
    return change(p);
  }
  function close(p: string) {
    const next = tabsReducer(tabs, { type: "tabs/close", paths: [p] }).current;
    void change(path === p ? next : path, p);
  }
  function toggle(on: boolean) {
    if (on === onBoard) return;
    void change(on ? (board ?? null) : (tabs.current ?? files.find((p) => !isBoard(p)) ?? null));
  }
  const missingBoard = onBoard && !visible && (
    <div className="board-view">
      {refused ? (
        <div className="board-bad" role="alert">
          <p>Cannot open {path}. Ask the host to check the file and its Board name, then retry.</p>
          <Key onClick={() => select({ path })}>Retry Board</Key>
        </div>
      ) : (
        <p role="status">
          {s?.off
            ? "Editing stopped. Download any changes and reload Julix."
            : s?.away
              ? "Disconnected. Waiting to reconnect."
              : "Opening Board…"}
        </p>
      )}
      {refused && files.some((f) => !isBoard(f)) && <Key onClick={() => toggle(false)}>Back to script</Key>}
    </div>
  );
  const save = () => {
    if (s?.joined && !s.away && !s.off) void session?.save();
  };
  const tools = (
    <div className="live-tools">
      {actor && <SignOut connection={active} stop={() => stop(true)} />}
      {active && s && !refused && (
        <>
          <span role="status">
            {s.off
              ? "Download a copy and refresh Julix to resume editing."
              : s.away
                ? "Disconnected"
                : (s.why ?? s.head)}
          </span>
          {s.joined && !s.off && s.head === "not saved" && (
            <Key size="sm" onClick={save} disabled={s.away}>
              Retry save
            </Key>
          )}
          <Drafts connection={active} />
        </>
      )}
    </div>
  );
  const ended = revoked && (
    <main className="live-tools">
      <p>Access ended. Sign in again to reopen Julix.</p>
      {connection && <Drafts connection={connection} />}
    </main>
  );
  const guest = {
    workspace,
    hub,
    navigate,
    tree,
    files,
    connection: active,
    visible,
    tools,
    ended,
    doc,
    open,
    close,
    save,
    toggle,
    board,
    onBoard,
    missingBoard,
    drag: !!runtime.runs && !!board && files.some((f) => !isBoard(f)),
    runtime,
    ...queue,
  };
  return { ...guest, canvas: guestBoard(guest, () => update((n) => n + 1)) };
}
export type Guest = NonNullable<ReturnType<typeof useGuest>>;

export function guestCommand(c: Command, guest: Guest): Command {
  if (c.id === "file.save") {
    const state = guest.connection?.session.status();
    return { ...c, enabled: !!state?.joined && !state.away && !state.off, run: guest.save };
  }
  if (c.id === "file.close" && guest.onBoard) return { ...c, enabled: false, why: "Return to the script first." };
  if (c.id === "edit.undo" && guest.onBoard)
    return {
      ...c,
      label: "Undo Board change",
      enabled: !!guest.canvas?.canUndo,
      why: "No Board change of yours to undo.",
      run: () => guest.canvas?.undo(),
    };
  if (c.id === "kernel.run" || c.id === "kernel.cell") return { ...c, enabled: guest.ready, why: guest.reason };
  if (c.id === "kernel.interrupt")
    return {
      ...c,
      label: "Cancel my run",
      enabled: !!guest.interrupt,
      why: "No run of yours to cancel.",
      run: () => guest.interrupt?.(),
    };
  if (c.id === "hub.switch" && !guest.hub?.targets.length)
    return { ...c, enabled: false, why: "No other shared app available." };
  if (c.id === "view.board" && !guest.board) return { ...c, enabled: false, why: "No Board shared." };
  if (
    [
      "view.search",
      "hub.files",
      "hub.switch",
      "file.settings",
      "file.close",
      "edit.undo",
      "edit.redo",
      "edit.find",
      "view.files",
      "view.figure",
      "view.workspace",
      "view.console",
      "view.focus",
      "view.board",
      "kernel.controls",
    ].includes(c.id) ||
    c.id.startsWith("view.theme.") ||
    c.id.startsWith("editor.keys.")
  )
    return c;
  return { ...c, enabled: false, why: "Available in desktop Julix.", run: () => {} };
}
function SignOut({ connection, stop }: { connection?: Connection; stop: () => void }) {
  const [signOutError, setSignOutError] = useState(false);
  return (
    <form
      method="post"
      action="../auth/sign-out"
      onSubmit={async (e) => {
        // Leave a local download available after signing out with unsent work.
        if (!connection || (connection.session.status().head === "saved" && !connection.recovery.size)) return;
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

function useQueue(connection: Connection | undefined, runtime: RuntimeView) {
  const [message, setMessage] = useState("");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [retry, setRetry] = useState<{ route: string; body: object }>();

  const session = connection?.session;
  const reason = !runtime.runs
    ? "Edit only. Running Julia needs host permission."
    : !session || isBoard(session.path)
      ? "Open a shared script to run."
      : !session.presenceBase || session.status().head !== "saved" || session.status().away
        ? "Save and reconnect to run."
        : "F5 runs the saved file.";
  const ready =
    !!runtime.runs &&
    !!session &&
    !isBoard(session.path) &&
    !!session.presenceBase &&
    session.status().head === "saved" &&
    !session.status().away;
  async function send(route: string, body: object) {
    if (!connection || connection.session.status().away || !runtime.runs) return;
    const id = connection.id;
    setMessage("");
    setRetry(undefined);
    try {
      const r = await fetch(route, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, window: id }),
        signal: AbortSignal.timeout(15000),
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
  function submit(
    variable: boolean,
    segment?: { kind: "cell" | "line"; line: number; offset?: number; length?: number },
  ) {
    if (!ready || !session) return;
    const base = session.presenceBase;
    if (!base || session.status().head !== "saved") return;
    void send(variable ? "variable" : segment ? "segment" : "run", {
      ...segment,
      ...base,
      request: crypto.randomUUID(),
      ...(variable && { name, value: Number(value) }),
    });
  }

  const create = runtime.runs && session && !isBoard(session.path) && (
    <div className="live-tools">
      <input aria-label="New variable name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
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
    </div>
  );
  const notice = (
    <>
      {message && <span role="alert">{message}</span>}
      {retry && (
        <Key
          disabled={!runtime.runs || !session || session.status().away}
          onClick={() => void send(retry.route, retry.body)}
        >
          Retry request
        </Key>
      )}
    </>
  );
  const own = runtime.runs?.find((ticket) => ticket.mine && ticket.cancellable);
  const cancel = (id: string) => void send("cancel", { id });
  return {
    ready,
    reason,
    create,
    notice,
    run: (kind: "cell" | "line" | "file" = "file", code?: string, line = 1, offset?: number) => {
      if (kind === "file") return submit(false);
      if (!session || code === undefined) return;
      if (
        kind === "line" &&
        (offset === undefined || editorText(session.text).slice(offset, offset + code.length) !== code)
      )
        return;
      submit(false, { kind, line, offset, length: code.length });
    },
    cancel,
    interrupt: own ? () => cancel(own.id) : undefined,
  };
}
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
