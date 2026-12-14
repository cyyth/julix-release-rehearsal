// The note after a drop on a Board (the round 5 mockup, section 2): one compact line at the bottom right of the work,
// saying where the card went, with Show and Undo. There is only ever one: the next drop's replaces it, it never stacks.
// It sits in the script's column, never over the Workspace panel the next drag starts from (a panel opened over the
// work lies over it). It leaves on its own after a while (its time stops while the pointer or the focus is on it), and
// its × closes it.
import { Icon, Key, RemoveKey } from "@paperboatlab/ui";
import { useEffect, useRef, useState } from "react";

export type DropNews = {
  title: string;
  /** A short second word, after the title: "live", "pinned". */
  detail?: string;
  actions: { label: string; run: () => void; primary?: boolean }[];
};

/** How long the note stays. */
export const DROP_NOTE_MS = 8000;

export function DropNote({ note, onClose }: { note: (DropNews & { key: number }) | null; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  const left = useRef(DROP_NOTE_MS);
  const close = useRef(onClose);
  close.current = onClose;
  // a new note starts its time again
  // biome-ignore lint/correctness/useExhaustiveDependencies: the note's key is the trigger
  useEffect(() => {
    left.current = DROP_NOTE_MS;
  }, [note?.key]);
  useEffect(() => {
    if (!note || held) return;
    const start = Date.now();
    const t = setTimeout(() => close.current(), left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(1000, left.current - (Date.now() - start));
    };
  }, [note, held]);
  if (!note) return null;
  return (
    <div
      key={note.key}
      className="drop-note"
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
      }}
    >
      <Icon name="check" size={14} className="drop-note-mark" />
      <span className="drop-note-text" title={note.title}>
        <b>{note.title}</b>
        {note.detail && <small>{note.detail}</small>}
      </span>
      {note.actions.map((a) => (
        <Key
          key={a.label}
          size="sm"
          kind="quiet"
          className={a.primary ? "primary-word" : undefined}
          onClick={() => {
            a.run();
            onClose();
          }}
        >
          {a.label}
        </Key>
      ))}
      <RemoveKey label="Close the note" onClick={onClose} />
    </div>
  );
}
