import { code, type Code, type CodeChange } from "@paperboatlab/collab/code";
import { createCanvasAdapter, type Canvas, type Vertex } from "@paperboatlab/collab/canvas";
import type { Adapter } from "@paperboatlab/collab/session";
import { type ChangeSet, Transaction, type ChangeDesc, MapMode } from "@codemirror/state";
import { type Board, type BoardCard, readBoard } from "./boards.ts";

export type Script = Code & { endings: string[]; delta?: ChangeSet };
const base = code();
const changes = (op: CodeChange) => (op instanceof Transaction ? op.changes : op);

// Positions refer to line breaks in the result of a change, just like CodeMirror
// history effects. Keep the connector's ChangeSet for mapping text and presence.
export type Break = [number, string];
const formats = new WeakMap<ChangeSet, Break[]>();
export function formatted(delta: ChangeSet, breaks: Break[]) {
  if (breaks.length) formats.set(delta, breaks);
  return delta;
}
export function mapBreak([pos, eol]: Break, mapping: ChangeDesc): Break | undefined {
  const next = mapping.mapPos(pos, 1, MapMode.TrackAfter);
  if (next !== null) return [next, eol];
}
function mapped(op: CodeChange, next: CodeChange, mapping: CodeChange) {
  const breaks: Break[] = [];
  for (const b of formats.get(changes(op)) ?? []) {
    const moved = mapBreak(b, changes(mapping));
    if (moved) breaks.push(moved);
  }
  return formatted(changes(next), breaks);
}
export const script: Adapter<Script, CodeChange> = {
  ...base,
  read(text) {
    return { ...base.read(text), endings: text.match(/\r\n?|\n/g) ?? [] };
  },
  write({ editor, bom, endings, eol }) {
    let i = 0;
    return (bom ? "\ufeff" : "") + editor.doc.toString().replace(/\n/g, () => endings[i++] ?? eol);
  },
  encode(op) {
    const breaks = formats.get(changes(op)),
      delta = base.encode(op);
    return breaks ? { delta, breaks } : delta;
  },
  decode(value) {
    if (Array.isArray(value)) return base.decode(value);
    const { delta, breaks } = value as { delta: unknown; breaks: Break[] };
    // The connector's EditorState uses its own ChangeSet identity when applying steps.
    const change = changes(base.decode(delta));
    if (
      !Array.isArray(breaks) ||
      breaks.some(
        (b) =>
          !Array.isArray(b) ||
          b.length !== 2 ||
          !Number.isSafeInteger(b[0]) ||
          b[0] < 0 ||
          b[0] >= change.newLength ||
          !["\n", "\r", "\r\n"].includes(b[1]),
      )
    )
      throw new RangeError("Invalid line break");
    return formatted(change, breaks);
  },
  rebase(local, peer) {
    const [a, b] = base.rebase(local, peer);
    return [mapped(local, a, b), mapped(peer, b, a)];
  },
  apply(state, op, origin) {
    const delta = changes(op),
      next = base.apply(state, op, origin),
      doc = next.editor.doc,
      endings: string[] = [];
    let i = 0;
    delta.iterChanges((from, to, _a, _b, insert) => {
      const line = state.editor.doc.lineAt(from).number - 1;
      for (; i < line; i++) endings.push(state.endings[i]);
      for (let j = 1; j < insert.lines; j++) endings.push(state.eol);
      i = state.editor.doc.lineAt(to).number - 1;
    });
    for (; i < state.endings.length; i++) endings.push(state.endings[i]);
    for (const [pos, eol] of formats.get(delta) ?? []) {
      const line = doc.lineAt(pos);
      if (line.to === pos && pos < doc.length) endings[line.number - 1] = eol;
    }
    // A lone CR touching an LF would reopen as just one break. Extend the
    // CR to CRLF and retain the LF. A new join infers the same insertion style.
    for (let n = 1; n < endings.length; n++)
      if (endings[n - 1] === "\r" && endings[n] === "\n" && doc.line(n + 1).length === 0) endings[n - 1] = "\r\n";
    return { ...next, endings, eol: endings[0] ?? "\n", delta };
  },
  applyBatch(state, ops, origin) {
    if (!ops.length) return state;
    const next = ops.reduce((s, op) => script.apply(s, op, origin), state);
    return { ...next, delta: ops.map(changes).reduce((a, b) => a.compose(b)) };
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
/** Where a shared Board is, in a hub's folder for Julix's files (a share is always a hub's). */
export const BOARDS = ".paperboat/julix/boards/";
export const isBoard = (file: string) => file.startsWith(BOARDS);
