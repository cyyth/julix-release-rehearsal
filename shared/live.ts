import { code, type Code, type CodeChange } from "@paperboatlab/collab/code";
import { createCanvasAdapter, type Canvas, type Vertex } from "@paperboatlab/collab/canvas";
import type { Adapter } from "@paperboatlab/collab/session";
import { type ChangeSet, Transaction } from "@codemirror/state";
import { type Board, type BoardCard, readBoard } from "./boards.ts";

export type Script = Code & { endings: string[]; delta?: ChangeSet };
const base = code();
const changes = (op: CodeChange) => (op instanceof Transaction ? op.changes : op);

// The code connector carries a single preferred separator. Keep the original breaks
// alongside it, moving only the ones touched by the same ordered CodeMirror changes.
export const script: Adapter<Script, CodeChange> = {
  ...base,
  read(text) {
    return { ...base.read(text), endings: text.match(/\r\n?|\n/g) ?? [] };
  },
  write({ editor, bom, endings, eol }) {
    let i = 0;
    return (bom ? "\ufeff" : "") + editor.doc.toString().replace(/\n/g, () => endings[i++] ?? eol);
  },
  apply(state, op, origin) {
    const delta = changes(op),
      endings: string[] = [];
    let i = 0;
    delta.iterChanges((from, to, _a, _b, insert) => {
      const line = state.editor.doc.lineAt(from).number - 1;
      for (; i < line; i++) endings.push(state.endings[i]);
      for (let j = 1; j < insert.lines; j++) endings.push(state.eol);
      i = state.editor.doc.lineAt(to).number - 1;
    });
    for (; i < state.endings.length; i++) endings.push(state.endings[i]);
    return { ...base.apply(state, op, origin), endings, delta };
  },
  applyBatch(state, ops, origin) {
    if (!ops.length) return state;
    return script.apply(
      state,
      ops.map(changes).reduce((a, b) => a.compose(b)),
      origin,
    );
  },
};

export function vertex({ id, ...properties }: BoardCard, order: number): Vertex {
  return { id, x: 0, y: 0, name: id, properties: { ...properties, order } };
}
export function boardText(board: Board) {
  return JSON.stringify({
    nodes: [
      { id: "board", name: board.name, x: 0, y: 0, properties: { columns: board.columns } },
      ...board.cards.map((card, i) => vertex({ ...card, id: `card:${card.id}` }, i)),
    ],
    edges: [],
  });
}
export function toBoard(state: Canvas): Board {
  const meta = state.nodes.get("board");
  if (!meta || state.edges.size) throw new RangeError("Invalid Board");
  const cards = [...state.nodes.values()]
    .filter((n) => n !== meta)
    .map((n) => {
      if (!n.id.startsWith("card:") || !Number.isSafeInteger(n.properties?.order)) throw new RangeError("Invalid card");
      return { ...n.properties, id: n.id.slice(5), order: Number(n.properties?.order) };
    })
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  return readBoard({ cards, name: meta.name, columns: meta.properties?.columns });
}
export const boardAdapter = createCanvasAdapter((state) => {
  try {
    toBoard(state);
    return true;
  } catch {
    return false;
  }
});
export const isBoard = (file: string) => file.startsWith(".julix/boards/");
