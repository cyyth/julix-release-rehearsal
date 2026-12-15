// The script shown, as a document: read from disk (and again as it changes there), saved over the text it was read
// with (a change from elsewhere asks first: useDraft.ts's useTheirs), saved after a pause in typing and before another
// script shows; closing it with unsaved typing asks first, as leaving the page does.
import type { useToasts } from "@paperboatlab/ui";
import { DocStates, reloadText } from "@paperboatlab/ui/editor";
import { baseName } from "@paperboatlab/ui/workspace";
import { EditorView } from "@codemirror/view";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { api, type Workspace } from "./api.ts";
import { toast } from "./help.ts";
import { usePage } from "./state/page.tsx";
import type { Doc, useDraft, useTheirs } from "./useDraft.ts";

type Toasts = ReturnType<typeof useToasts>;
type Draft = ReturnType<typeof useDraft>;
type Theirs = ReturnType<typeof useTheirs>;

/** The editor on the page (CodeMirror's view), for the Edit menu. */
export const editorView = () => {
  const el = document.querySelector<HTMLElement>(".ed .cm-editor");
  return el ? EditorView.findFromDOM(el) : null;
};

/** What the document needs of the window: the script's typing (useDraft), a change on disk waiting (useTheirs),
 *  the Unsaved question, the toasts. */
export type DocumentOf = Pick<Draft, "draft" | "draftRef" | "putDraft" | "typedAt" | "draftOf"> &
  Pick<Theirs, "theirs" | "theirsRef" | "setTheirs" | "asking" | "askedAt"> & {
    ws: Workspace | null;
    readOnly: boolean;
    currentRef: RefObject<string | null>;
    closing: { what?: string; then: () => void } | null;
    setClosing: (c: { what?: string; then: () => void } | null) => void;
    show: Toasts["show"];
    fail: Toasts["fail"];
  };

export function useDocument(o: DocumentOf) {
  const {
    ws,
    readOnly,
    currentRef,
    draft,
    draftRef,
    putDraft,
    typedAt,
    draftOf,
    theirs,
    theirsRef,
    setTheirs,
    asking,
    askedAt,
    closing,
    setClosing,
    show,
    fail,
  } = o;
  const { state: page, dispatch } = usePage();
  const { current } = page.tabs;
  const [doc, setDoc] = useState<Doc | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  // our own text on disk, not a change from elsewhere: a save's still on its way (its change may come back, or two
  // saves cross, autosave and :w), or the last one through (an outside write of that text loses nothing of theirs)
  const sending = useRef<string[]>([]),
    saved = useRef<string | null>(null);
  const ours = (t: string) => t === saved.current || sending.current.includes(t);
  const unsaved = useRef(new Map<string, number>()); // a file that failed to save: its toast, till a save goes through
  // the window's kept editor states (paperboat-ui#205): a script's undo, cursor and scroll while another shows
  const [docStates] = useState(() => new DocStates());
  /** The text on disk shown: a new file mounts with it; the one that shows takes it in place (the kit's
   *  `reloadText`), as one step Ctrl Z takes back, and it isn't unsaved typing. */
  const fromDisk = useCallback(
    (d: Doc) => {
      const v = editorView(),
        same = docRef.current?.path === d.path;
      setDoc((o) => (o && o.path === d.path ? { ...o, text: d.text, hash: d.hash } : d));
      if (same && v) reloadText(v, d.text);
      putDraft(null);
    },
    [putDraft],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const load = useCallback(
    (p: string | null) => {
      setTheirs(null);
      if (!p) {
        setDoc(null);
        return;
      }
      api.file(p).then(
        (d) => {
          if (currentRef.current === p) fromDisk(d);
        },
        (e) => {
          setDoc(null);
          fail(e);
        },
      );
      if (!p.startsWith("@")) api.opened(p).catch(() => {}); // first in recent.json
    },
    [fail, fromDisk],
  );
  useEffect(() => {
    if (ws) load(current);
  }, [ws, current, load]);
  /** The open script changed on disk: read again, and drawn again only when it differs from what the editor shows
   *  (our own save comes back as a change: the editor stays as it is, its undo and cursor too). With unsaved changes
   *  here, a change from elsewhere (another editor, git, a script) asks first: autosave would write over it. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const reread = useCallback(
    (p: string) => {
      api.file(p).then(
        (d) => {
          if (currentRef.current !== p) return;
          if (draftRef.current === null) {
            if (docRef.current?.text !== d.text) fromDisk(d);
            return;
          }
          if (d.text === draftRef.current) {
            putDraft(null);
            setDoc((o) => (o && o.path === p ? { ...o, text: d.text, hash: d.hash } : o));
          } else if (d.text !== docRef.current?.text && !ours(d.text)) setTheirs(d); // not our own save coming back
        },
        () => {},
      );
    },
    [putDraft, setTheirs, fromDisk],
  );
  /** `over`: Keep mine, written whatever is on disk; else only over the text it was typed over (the server checks). */
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const save = useCallback(
    async (p: string, text: string, over = false) => {
      if (readOnly) {
        show(toast("julix.msg.example-no-save", { name: baseName(p) }));
        return false;
      }
      if (!over && asking()) return false; // the page asks which stays first
      const id = unsaved.current.get(p);
      try {
        sending.current.push(text);
        const d0 = docRef.current,
          put = (base?: string) => api.save(p, text, base);
        const { hash } =
          (await put(over || d0?.path !== p ? undefined : d0.hash)
            .catch(async (e) => {
              if ((e as { status?: number }).status !== 409) throw e;
              // the file holds something else than it was read with: one of our own saves got there first, or a change from elsewhere
              const d = await api.file(p);
              if (!ours(d.text)) {
                if (currentRef.current === p) setTheirs(d);
                return null;
              }
              return put(d.hash);
            })
            .finally(() => sending.current.splice(sending.current.indexOf(text), 1))) ?? {};
        if (hash === undefined) return false;
        saved.current = text;
        if (draftRef.current === text) putDraft(null);
        setDoc((d) => (d && d.path === p ? { ...d, text, hash } : d));
        if (id !== undefined) {
          unsaved.current.delete(p);
          show({ id, ...toast("julix.msg.saved", { name: baseName(p) }) });
        }
        return true;
      } catch (e) {
        // changed again, from elsewhere, while it retried: ask which stays
        if ((e as { status?: number }).status === 409) {
          api.file(p).then(
            (d) => currentRef.current === p && setTheirs(d),
            () => {},
          );
          return false;
        }
        // autosave retries on the next pause; one toast per file, not one per try
        unsaved.current.set(
          p,
          show({
            id,
            ...toast("julix.msg.save-failed", { name: baseName(p), error: String((e as Error).message ?? e) }),
          }),
        );
        return false;
      }
    },
    [show, readOnly, putDraft, setTheirs, asking],
  );
  // only the shown tab can be unsaved (the rest were saved as they were left): before it closes, alone or with
  // its folder or hub, Unsaved asks: Save, Don't save, Cancel
  const dirty = !!current && draft !== null;
  // and leaving the page (a reload, a morph, the window closing) asks while it is
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [dirty]);
  const guard = (what: string | undefined, then: () => void) => (dirty ? setClosing({ what, then }) : then());
  const closeTabs = (paths: string[]) => {
    const go = () => dispatch({ type: "tabs/close", paths });
    if (current && paths.includes(current)) guard(undefined, go);
    else go();
  };
  const close = (p: string) => closeTabs([p]);

  // save what is typed after a pause (700 ms after the last key); the file is the record
  const autosave = useRef<ReturnType<typeof setTimeout>>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it, and the listed value is a trigger
  useEffect(() => {
    if (draft === null || !current || closing || theirs) return; // not while Unsaved, or a change on disk, asks
    const tick = () => {
      const idle = Date.now() - typedAt.current;
      if (idle < 700) {
        autosave.current = setTimeout(tick, 700 - idle);
        return;
      }
      if (draftRef.current !== null && typedAt.current > askedAt.current) save(current, draftRef.current);
    };
    autosave.current = setTimeout(tick, 700);
    return () => clearTimeout(autosave.current);
  }, [draft, current, doc, save, closing, theirs]);

  // another script shown before autosave's pause ran out: what was typed in the one left is saved now, never dropped
  // with the draft when the next one loads (julix#135)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the script shown changes, not when save does
  useEffect(() => {
    const was = draftOf.current,
      t = draftRef.current;
    if (!was || was === current || t === null || theirsRef.current) return;
    draftOf.current = null;
    clearTimeout(autosave.current);
    void save(was, t);
  }, [current]);

  // a script just made (New script › Create): the editor takes the focus once it shows it, so what is typed next goes
  // into it (the dialog that asked for the name is gone by then; the Mac QA, 2026-12-15)
  const focusNext = useRef<string | null>(null);
  const focusWhenShown = useCallback((p: string) => {
    focusNext.current = p;
  }, []);
  useEffect(() => {
    if (!doc || doc.path !== focusNext.current) return;
    focusNext.current = null;
    editorView()?.focus();
  }, [doc]);

  /** The script's text now (what is typed, else what was read). */
  const textNow = () => draftRef.current ?? doc?.text ?? "";
  const text = draft ?? doc?.text ?? ""; // as drawn: it follows typing once it pauses
  return {
    doc,
    docRef,
    docStates,
    fromDisk,
    reread,
    save,
    guard,
    closeTabs,
    close,
    textNow,
    text,
    focusWhenShown,
  };
}
