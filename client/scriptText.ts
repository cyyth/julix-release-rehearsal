import { reloadText } from "@paperboatlab/ui/editor";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const breaks = /\r\n|\r|\n/g;
export const editorText = (text: string) => text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");

// CodeMirror counts each line break as one position. Keep the disk's separators beside the document, so a change
// replaces just the breaks in its range. A new break uses the file's first style (LF in a file without breaks).
export const scriptText = ViewPlugin.fromClass(
  class {
    private bom = "";
    private endings: string[] = [];
    private preferred = "\n";

    reset(text: string) {
      this.bom = text.startsWith("\ufeff") ? "\ufeff" : "";
      this.endings = text.match(breaks) ?? [];
      this.preferred = this.endings[0] ?? "\n";
    }

    update(update: ViewUpdate) {
      if (!update.docChanged) return;
      const old = update.startState.doc;
      const next: string[] = [];
      let copied = 0;
      update.changes.iterChanges((from, to, _fromNew, _toNew, insert) => {
        const first = old.lineAt(from).number - 1;
        const after = old.lineAt(to).number - 1;
        for (; copied < first; copied++) next.push(this.endings[copied]);
        for (let i = 1; i < insert.lines; i++) next.push(this.preferred);
        copied = after;
      });
      for (; copied < this.endings.length; copied++) next.push(this.endings[copied]);
      this.endings = next;
    }

    serialize(text: string) {
      let i = 0;
      return this.bom + text.replace(/\n/g, () => this.endings[i++] ?? this.preferred);
    }
  },
);

export function reloadScript(view: EditorView, text: string) {
  reloadText(view, editorText(text));
  // A change of BOM or separators alone leaves the editor document untouched.
  view.plugin(scriptText)?.reset(text);
}
