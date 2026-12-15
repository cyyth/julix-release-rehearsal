// The question before a figure on a Board is deleted (julix#266): which Boards it is on, and that Delete takes it off
// them too. Cancel is the default: the focus starts on it, so Enter and Space keep the figure, as Esc does.
import { Dialog, Key } from "@paperboatlab/ui";
import { HELP } from "../help.ts";

export type Deleting = {
  title: string;
  note: string;
  /** Delete: the figure and its cards go. */
  run: () => void;
};

export function DeleteFigures({ ask, onClose }: { ask: Deleting; onClose: () => void }) {
  return (
    <Dialog
      help={HELP.figure}
      title={ask.title}
      onClose={onClose}
      actions={
        <>
          <Key
            kind="danger"
            onClick={() => {
              onClose();
              ask.run();
            }}
          >
            Delete
          </Key>
          {/* focused, not the kit's first key: Enter or Space must lose nothing */}
          <Key autoFocus shortcut="Esc" onClick={onClose}>
            Cancel
          </Key>
        </>
      }
    >
      <p>{ask.note}</p>
    </Dialog>
  );
}
