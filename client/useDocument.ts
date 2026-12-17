// The script shown, as a document: read from disk (and again as it changes there), saved over the text it was read
// with (a change from elsewhere asks first: useDraft.ts's useTheirs), saved after a pause in typing and before another
// script shows; closing it with unsaved typing asks first, as leaving the page does. What a save didn't write is kept
// for its script till one does, whatever shows meanwhile (julix#320). The saves of one file go one after the other
// (julix#324), and one made before a question about the file doesn't answer it or ask it again (julix#339).
import type { useToasts } from "@paperboatlab/ui";
import { DocStates } from "@paperboatlab/ui/editor";
import { baseName } from "@paperboatlab/ui/workspace";
import { EditorView } from "@codemirror/view";
import { type RefObject, useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, type Workspace } from "./api.ts";
import { toast } from "./help.ts";
import { reloadScript } from "./scriptText.ts";
import { usePage } from "./state/page.tsx";
import { moveIn } from "./state/tabs.ts";
import type { Doc, useDraft, useTheirs } from "./useDraft.ts";

type Toasts = ReturnType<typeof useToasts>;
type Draft = ReturnType<typeof useDraft>;
type Theirs = ReturnType<typeof useTheirs>;

/** What closes and what then, asked first about `path`'s unsaved typing. */
export type Closing = { path: string; what?: string; run: () => void };

/** A file the server won't read as text (415): the document that stands for it. */
const notText = (path: string, e: unknown): Doc | null =>
  (e as { status?: number }).status === 415 ? { path, text: "", hash: "", notText: true } : null;

const under = (x: string, p: string) => x === p || x.startsWith(`${p}/`);

/** The editor on the page (CodeMirror's view), for the Edit menu. */
export const editorView = () => {
  const el = document.querySelector<HTMLElement>(".ed .cm-editor");
  return el ? EditorView.findFromDOM(el) : null;
};

/** What the document needs of the window: the script's typing (useDraft), a change on disk waiting (useTheirs),
 *  the Unsaved question, the toasts. */
export type DocumentOf = Pick<Draft, "draft" | "draftRef" | "putDraft" | "typedAt" | "draftOf"> &
  Pick<Theirs, "theirs" | "setTheirs" | "asking" | "askedAt" | "asked"> & {
    ws: Workspace | null;
    readOnly: boolean;
    currentRef: RefObject<string | null>;
    closing: Closing | null;
    setClosing: (c: Closing | null) => void;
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
    setTheirs,
    asking,
    askedAt,
    asked,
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
  // saves cross, autosave and :w), or the last one through (an outside write of that text loses nothing of theirs).
  // Each file's own: what was saved into one says nothing about another (julix#340)
  const sending = useRef<{ p: string; text: string }[]>([]),
    saved = useRef(new Map<string, string>());
  const ours = (p: string, t: string) =>
    t === saved.current.get(p) || sending.current.some((s) => s.p === p && s.text === t);
  /** How many times `p` has been asked about: a save made before a later question is out of date. */
  const questions = (p: string) => asked.current.get(p)?.times ?? 0;
  const unsaved = useRef(new Map<string, number>()); // a file that failed to save: its toast, till a save goes through
  // the window's kept editor states (paperboat-ui#205): a script's undo, cursor and scroll while another shows
  const [docStates] = useState(() => new DocStates());
  // a file's writes on their way: the next one waits for them, so a request held back can't land over newer text
  const writes = useRef(new Map<string, Promise<unknown>>());
  const inTurn = useCallback(<T>(p: string, write: (waited: boolean) => Promise<T>) => {
    const before = writes.current.get(p);
    const turn = before
      ? before.then(
          () => write(true),
          () => write(true),
        )
      : write(false);
    writes.current.set(p, turn);
    const done = () => void (writes.current.get(p) === turn && writes.current.delete(p));
    turn.then(done, done);
    return turn;
  }, []);
  // typing of the scripts not shown that isn't on disk, with the text it was typed over: a save on its way, or failed
  const left = useRef(new Map<string, { text: string; base: Doc }>());
  const [leftNow, redraw] = useReducer((n: number) => n + 1, 0);
  const keepLeft = useCallback((p: string, k: { text: string; base: Doc } | null) => {
    if (k) left.current.set(p, k);
    else if (!left.current.delete(p)) return;
    redraw();
  }, []);
  // their tabs never go to make room for another
  // biome-ignore lint/correctness/useExhaustiveDependencies: leftNow says `left` changed
  useEffect(() => dispatch({ type: "tabs/held", paths: [...left.current.keys()] }), [leftNow, dispatch]);
  /** Whether the script has typing that isn't on disk, shown or not: its tab's dot. */
  const unsavedAt = (p: string) => left.current.has(p) || (p === currentRef.current && draftRef.current !== null);
  const unsavedPaths = () => {
    const c = currentRef.current;
    return c && draftRef.current !== null ? [c, ...left.current.keys()] : [...left.current.keys()];
  };
  const textOf = (p: string) =>
    (p === currentRef.current ? draftRef.current : null) ?? left.current.get(p)?.text ?? docRef.current?.text ?? "";
  /** The text on disk shown: a new file mounts with it; the one that shows takes it in place
   *  as one step Ctrl Z takes back, and it isn't unsaved typing. */
  const fromDisk = useCallback(
    (d: Doc) => {
      const v = editorView(),
        same = docRef.current?.path === d.path;
      setDoc(d);
      if (same && v) reloadScript(v, d.text);
      putDraft(null);
    },
    [putDraft],
  );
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
            if (docRef.current?.notText || docRef.current?.text !== d.text) fromDisk(d);
            return;
          }
          if (d.text === draftRef.current) {
            putDraft(null);
            setDoc((o) => (o && o.path === p ? { ...o, text: d.text, hash: d.hash } : o));
          } else if (d.text !== docRef.current?.text && !ours(p, d.text)) setTheirs(d); // not our own save coming back
        },
        // it isn't text any more: its tab says so. Unsaved typing stays; a save of it is refused and says why
        (e) => {
          const d = notText(p, e);
          if (d && currentRef.current === p && draftRef.current === null) setDoc(d);
        },
      );
    },
    [putDraft, setTheirs, fromDisk],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const load = useCallback(
    (p: string | null) => {
      setTheirs(null);
      if (!p) {
        setDoc(null);
        return;
      }
      if (!p.startsWith("@")) api.opened(p).catch(() => {}); // first in recent.json
      const k = left.current.get(p);
      if (k) {
        keepLeft(p, null);
        setDoc(k.base);
        draftOf.current = p;
        putDraft(k.text);
      }
      // unsaved typing stays; the disk is only compared with it (a change from elsewhere asks)
      if (draftRef.current !== null && draftOf.current === p) return reread(p);
      api.file(p).then(
        (d) => {
          if (currentRef.current === p) fromDisk(d);
        },
        (e) => {
          const d = notText(p, e);
          setDoc(d);
          if (!d) fail(e);
        },
      );
    },
    [fail, fromDisk, reread, keepLeft, putDraft],
  );
  /** Writes `text` over the text it was typed over (the server checks). `since`: `questions(p)` when it was made. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (setters, dispatch, refs) is stable or read when it runs; the list is what rebuilds it
  const write = useCallback(
    async (p: string, text: string, since: number) => {
      if (readOnly) {
        show(toast("julix.msg.example-no-save", { name: baseName(p) }));
        return false;
      }
      if (p === currentRef.current && asking()) return false; // the page asks which stays first
      const id = unsaved.current.get(p);
      // asked since this save was made: the same text on disk is not asked about again, whatever the answer was
      const ask = (d: Doc) => {
        const again = questions(p) !== since && asked.current.get(p)?.hash === d.hash;
        if (currentRef.current === p && !again) setTheirs(d);
      };
      const sent = { p, text };
      try {
        sending.current.push(sent);
        const d0 = docRef.current,
          put = (base?: string) => api.save(p, text, base);
        const { hash } =
          (await put(d0?.path === p ? d0.hash : left.current.get(p)?.base.hash)
            .catch(async (e) => {
              if ((e as { status?: number }).status !== 409) throw e;
              // the file holds something else than it was read with: one of our own saves got there first, or a change from elsewhere
              const d = await api.file(p);
              if (!ours(p, d.text)) {
                // nothing to ask when the editor already shows that text (a reload that got there first)
                const shown = draftRef.current === null && docRef.current?.text === d.text;
                if (!shown) ask(d);
                return null;
              }
              return put(d.hash);
            })
            .finally(() => sending.current.splice(sending.current.indexOf(sent), 1))) ?? {};
        if (hash === undefined) return false;
        saved.current.set(p, text);
        // asked about since: something else came over this text on disk, so it isn't saved, and the answer decides
        if (questions(p) !== since) return false;
        const k = left.current.get(p);
        if (k) keepLeft(p, k.text === text ? null : { text: k.text, base: { path: p, text, hash } });
        if (p === currentRef.current && draftRef.current === text) putDraft(null);
        // at once, not only when drawn: a save that waited for this one starts before that, typed over this text
        if (docRef.current?.path === p) docRef.current = { ...docRef.current, text, hash };
        setDoc((d) => (d && d.path === p ? { ...d, text, hash } : d));
        if (id !== undefined) {
          unsaved.current.delete(p);
          show({ id, ...toast("julix.msg.saved", { name: baseName(p) }) });
        }
        return true;
      } catch (e) {
        // changed again, from elsewhere, while it retried: ask which stays
        if ((e as { status?: number }).status === 409) {
          api.file(p).then(ask, () => {});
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
    [show, readOnly, putDraft, setTheirs, asking, keepLeft],
  );
  /** Saves `text`, after the saves of this file already on their way. One that had to wait writes what is unsaved
   *  when its turn comes, and nothing when none is (written by then, let go, or replaced by the disk's text), nor when
   *  the file has been asked about since: the answer saves or doesn't. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it reads besides its list (refs) is read when it runs
  const save = useCallback(
    (p: string, text: string) => {
      const since = questions(p);
      return inTurn(p, (waited) => {
        if (!waited) return write(p, text, since);
        const now = (draftOf.current === p ? draftRef.current : null) ?? left.current.get(p)?.text;
        if (now === undefined) return Promise.resolve(true);
        return questions(p) === since ? write(p, now, since) : Promise.resolve(false);
      });
    },
    [inTurn, write],
  );
  /** Keep mine: what is typed was weighed against `theirs`, so it saves over that text and no other (changed once
   *  more meanwhile, it asks again). */
  const keepMine = (theirs: Doc) => {
    const text = draftRef.current;
    if (theirs.path !== currentRef.current || text === null) return;
    docRef.current = theirs;
    setDoc(theirs); // the editor shows the typing as before: only what it saves over changes
    void save(theirs.path, text);
  };
  /** Save as onto another file of the folder: written whatever is there, in that file's turn, and what was unsaved
   *  there goes with it (asked first, App.tsx). Not written, nothing of it goes. */
  const saveOnto = (p: string, text: string) =>
    inTurn(p, async () => {
      await api.save(p, text);
      saved.current.set(p, text);
      keepLeft(p, null);
      const id = unsaved.current.get(p);
      if (id !== undefined) {
        unsaved.current.delete(p);
        show({ id, ...toast("julix.msg.saved", { name: baseName(p) }) });
      }
    });
  // save what is typed after a pause (700 ms after the last key); the file is the record
  const autosave = useRef<ReturnType<typeof setTimeout>>(undefined);
  // another script shown before the one left was saved: its typing is kept apart before the next one loads, and saved
  // now (julix#135, #320)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the script shown changes, not when save does
  useEffect(() => {
    const was = draftOf.current,
      t = draftRef.current,
      base = docRef.current;
    if (was && was !== current && t !== null && base?.path === was) {
      draftOf.current = null;
      clearTimeout(autosave.current);
      keepLeft(was, { text: t, base });
      putDraft(null);
      void save(was, t);
    }
    if (ws) load(current);
  }, [ws, current, load]);
  // before a script with unsaved typing closes, alone or with its folder or hub, Unsaved asks: Save, Don't save,
  // Cancel; one script at a time
  const dirty = unsavedPaths().length > 0;
  // and leaving the page (a reload, a morph, the window closing) asks while one is
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [dirty]);
  const guard = (what: string | undefined, then: () => void) => {
    const path = unsavedPaths()[0];
    if (path) setClosing({ path, what, run: () => guard(what, then) });
    else then();
  };
  const closeTabs = (paths: string[]) => {
    const path = unsavedPaths().find((p) => paths.includes(p));
    if (path) setClosing({ path, run: () => closeTabs(paths) });
    else dispatch({ type: "tabs/close", paths });
  };
  const close = (p: string) => closeTabs([p]);
  /** Don't save: the typing is let go. */
  const discard = (p: string) => {
    keepLeft(p, null);
    if (p === currentRef.current) putDraft(null);
  };
  /** Unsaved's Save: true once it is on disk; else the script shows, with why (or what changed there). */
  const saveOf = async (p: string) => {
    const ok = await save(p, textOf(p));
    if (!ok && p !== currentRef.current) dispatch({ type: "tabs/open", path: p, keep: true });
    return ok;
  };
  /** Every unsaved script that is `p` or in it (all of them, without) saved, before a step moves or trashes it or
   *  the window goes to another app; false if one couldn't be. */
  const settle = async (p?: string) => {
    let all = true;
    for (const x of unsavedPaths()) if (!p || under(x, p)) all = (await saveOf(x)) && all;
    return all;
  };
  /** A file or folder moved: unsaved typing goes with it. */
  const moved = (from: string, to: string) => {
    const at = (p: string) => moveIn(p, from, to);
    for (const [p, k] of [...left.current])
      if (under(p, from)) {
        keepLeft(p, null);
        keepLeft(at(p), { text: k.text, base: { ...k.base, path: at(p) } });
      }
    const was = draftOf.current;
    if (was && draftRef.current !== null && under(was, from)) {
      draftOf.current = at(was);
      setDoc((d) => (d && d.path === was ? { ...d, path: at(was) } : d));
    }
  };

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
    keepMine,
    saveOnto,
    guard,
    closeTabs,
    close,
    discard,
    saveOf,
    settle,
    moved,
    unsavedAt,
    textNow,
    text,
    focusWhenShown,
  };
}
