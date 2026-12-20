import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { type ChangeDesc, EditorState, StateEffect, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { DocumentSession } from "@paperboatlab/collab/session";
import type { CodeChange } from "@paperboatlab/collab/code";
import { type Break, formatted, mapBreak, script, type Script } from "../shared/live.ts";

// History maps effects in the edited document. Deleted breaks belong to
// the result of the inverse, which may be much longer than that document.
const restore = StateEffect.define<{ inverse: ChangeDesc; breaks: Break[] }>({
  map({ inverse, breaks }, mapping) {
    if (inverse.length !== mapping.length) return;
    const before = mapping.mapDesc(inverse, true);
    const moved: Break[] = [];
    for (const entry of breaks) {
      const next = mapBreak(entry, before);
      if (next) moved.push(next);
    }
    if (moved.length) return { inverse: inverse.mapDesc(mapping), breaks: moved };
  },
});

export function scriptHistory(session: DocumentSession<Script, CodeChange>) {
  return [
    // Keep an inverse carrying deleted separators separate from typing
    // groups, so its mapping always starts at the same history boundary.
    EditorState.transactionExtender.of((tr) => {
      if (!tr.docChanged || tr.annotation(Transaction.remote)) return null;
      const doc = tr.startState.doc;
      let separate = false;
      tr.changes.iterChangedRanges((from, to) => {
        const first = doc.lineAt(from).number;
        if (first !== doc.lineAt(to).number || (first > 1 && session.state.endings[first - 2] === "\r"))
          separate = true;
      });
      return separate ? { annotations: isolateHistory.of("full") } : null;
    }),
    invertedEffects.of((tr) => {
      const breaks: Break[] = [];
      const doc = tr.startState.doc,
        endings = session.state.endings;
      tr.changes.iterChangedRanges((from, to) => {
        // Include the preceding CR in case removing text joins CR and LF.
        const first = doc.lineAt(from).number;
        if (first > 1 && endings[first - 2] === "\r") breaks.push([doc.line(first - 1).to, "\r"]);
        for (let i = first; i < doc.lineAt(to).number; i++) breaks.push([doc.line(i).to, endings[i - 1]]);
      });
      return breaks.length ? [restore.of({ inverse: tr.changes.invertedDesc, breaks })] : [];
    }),
    EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) {
        if (!tr.docChanged || tr.annotation(Transaction.remote)) continue;
        const breaks: Break[] = [];
        tr.changes.iterChanges((_a, _b, from, _to, text) => {
          for (let n = 1; n < text.lines; n++) breaks.push([from + text.line(n).to, session.state.eol]);
        });
        for (const e of tr.effects) if (e.is(restore)) for (const entry of e.value.breaks) breaks.push(entry);
        session.edit(formatted(tr.changes, breaks));
      }
    }),
  ];
}

// A simultaneous insert can separate a CR and LF which touched only in the
// optimistic edit. Use the host order for separators, retaining the peer delta
// needed to update the visible editor without replacing local history.
export class FormattedSession extends DocumentSession<Script, CodeChange> {
  get pendingChanges() {
    return this.live.unconfirmed.map(({ change }) => (change instanceof Transaction ? change.changes : change));
  }
  get confirmedLength() {
    return this.live.base.editor.doc.length;
  }
  protected receive(steps: unknown[]) {
    const update = super.receive(steps);
    if (update?.tr.unconfirmed.length) {
      const { base, current, unconfirmed } = update.tr;
      const ordered = unconfirmed.reduce((state, { change }) => script.apply(state, change, "peer"), base);
      update.tr.current = { ...current, endings: ordered.endings, eol: ordered.eol };
    }
    return update;
  }
}
