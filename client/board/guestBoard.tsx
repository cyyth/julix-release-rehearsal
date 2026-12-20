import { useState } from "react";
import { Key, Select } from "@paperboatlab/ui";
import type { DocumentSession } from "@paperboatlab/collab/session";
import { undo, type Canvas, type CanvasEdit, type CanvasOp } from "@paperboatlab/collab/canvas";
import { isBoard, toBoard, vertex } from "../../shared/live.ts";
import type { Board } from "../../shared/boards.ts";
import type { Connection } from "../live.ts";

type Session = DocumentSession<Canvas, CanvasEdit>;
export function guestBoard(
  guest: { onBoard: boolean; visible?: boolean; connection?: Connection; files: string[]; drag: boolean },
  refresh: () => void,
) {
  if (!guest.onBoard || !guest.visible || !guest.connection) return;
  const session = guest.connection.session as Session;
  const file = session.path,
    board = toBoard(session.state);
  function apply(edit: CanvasEdit | null) {
    if (!edit) return;
    session.edit(edit);
    refresh();
  }
  function change(path: string, next: (b: Board) => Board) {
    if (path !== file) return;
    const before = toBoard(session.state);
    const after = next(before);
    const ops: CanvasOp[] = [];
    for (const card of before.cards) {
      const id = `card:${card.id}`;
      const updated = after.cards.find((c) => c.id === card.id);
      if (!updated) {
        ops.push({ kind: "remove", id });
        continue;
      }
      for (const property of ["size", "at", "span"] as const) {
        const value = updated[property];
        if (JSON.stringify(card[property]) !== JSON.stringify(value))
          ops.push(value === undefined ? { kind: "unset", id, property } : { kind: "set", id, property, value });
      }
    }
    const order = -Date.now();
    for (const [i, card] of after.cards.entries()) {
      if (before.cards.some((c) => c.id === card.id)) continue;
      // Desktop drops go first. Independent peers may choose the same cell.
      const id = card.kind === "plot" ? crypto.randomUUID() : card.id;
      ops.push({ kind: "add", ...vertex({ ...card, id: `card:${id}` }, order + i) });
    }
    if (!ops.length) return;
    apply({ op: ops[0], rest: ops.slice(1) });
    const gesture = session.state.history.at(-1);
    // A toast must not undo a later gesture or target a closed Board.
    return () => {
      if (gesture && gesture === session.state.history.at(-1) && session.presenceBase) apply(undo(session.state));
    };
  }
  return {
    shown: { file, board },
    windowId: guest.connection.id,
    change,
    undo: () => apply(undo(session.state)),
    paths: guest.files.filter(isBoard),
    drag: guest.drag,
    tools: guest.drag ? undefined : <BoardTools key={file} files={guest.files} session={session} apply={apply} />,
  };
}
function BoardTools({
  files,
  session,
  apply,
}: {
  files: string[];
  session: Session;
  apply: (op: CanvasEdit | null) => void;
}) {
  const [name, setName] = useState("");
  const scripts = files.filter((f) => !isBoard(f));
  const [source, setSource] = useState(scripts[0]);
  const [figure, setFigure] = useState(1);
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
    <div className="live-tools">
      <Key disabled={!session.state.history.length} onClick={() => apply(undo(session.state))}>
        Undo
      </Key>
      <input aria-label="Variable name" placeholder="Variable" value={name} onChange={(e) => setName(e.target.value)} />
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
      <Key disabled={!source || !Number.isSafeInteger(figure) || figure < 1 || figure > 1e9} onClick={() => add(false)}>
        Add figure
      </Key>
    </div>
  );
}
