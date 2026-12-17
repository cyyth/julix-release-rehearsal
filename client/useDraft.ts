// The open script's text as the page holds it besides the editor: what is typed and not yet saved (`useDraft`), and a
// change on disk that waits for the user's answer while there is (`useTheirs`). App.tsx's save, autosave and reread
// use both.
import { useCallback, useRef, useState, type RefObject } from "react";

/** A file's text as read or saved, with the hash the server gave it. `notText`: the file isn't UTF-8 text, so it has
 *  neither and no editor shows it. */
export type Doc = { path: string; text: string; hash: string; notText?: true };

/** What is typed and not yet saved: `draftRef` has it as typed; `draft`, what the page draws from it (the tab's dot,
 *  the cell count), follows at once when the script becomes or stops being unsaved, else when typing pauses, so a key
 *  redraws the editor and not the whole window. `current`: the script shown; `onEdit`, after each edit. */
export function useDraft(current: RefObject<string | null>, onEdit: () => void) {
  const draftRef = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  /** When the last key was typed (autosave waits for a pause). */
  const typedAt = useRef(0),
    drawn = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The script the draft was typed in. */
  const draftOf = useRef<string | null>(null);
  const after = useRef(onEdit);
  after.current = onEdit;
  const putDraft = useCallback((t: string | null) => {
    clearTimeout(drawn.current);
    draftRef.current = t;
    setDraft(t);
  }, []);
  const edited = useCallback(
    (t: string) => {
      typedAt.current = Date.now();
      draftOf.current = current.current;
      after.current();
      const was = draftRef.current;
      draftRef.current = t;
      clearTimeout(drawn.current);
      if (was === null) setDraft(t);
      else drawn.current = setTimeout(() => setDraft(draftRef.current), 300);
    },
    [current],
  );
  return { draft, draftRef, putDraft, edited, typedAt, draftOf };
}

/** The open script changed on disk while it has unsaved changes here: what is on disk now, till the page asks which
 *  stays; nothing saves or runs meanwhile. Esc (Not now) leaves the typing unsaved and the question `held`: the next
 *  save or run asks again, and autosave waits for more typing (`askedAt`: when it last asked). */
export function useTheirs() {
  const [theirs, setTheirsHere] = useState<Doc | null>(null);
  const theirsRef = useRef(theirs),
    held = useRef<Doc | null>(null),
    askedAt = useRef(0),
    // per file: how many times it has been asked about, and the text the last question showed
    asked = useRef(new Map<string, { times: number; hash: string }>());
  const setTheirs = useCallback((t: Doc | null) => {
    theirsRef.current = t;
    held.current = null;
    if (t) {
      askedAt.current = Date.now();
      asked.current.set(t.path, { times: (asked.current.get(t.path)?.times ?? 0) + 1, hash: t.hash });
    }
    setTheirsHere(t);
  }, []);
  /** Whether a change on disk waits for an answer (asked again if Esc put it off). */
  const asking = useCallback(() => {
    if (held.current) setTheirs(held.current);
    return !!theirsRef.current;
  }, [setTheirs]);
  return { theirs, theirsRef, setTheirs, asking, held, askedAt, asked };
}
