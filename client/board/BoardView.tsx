// The Board view (julix#224 stage 5): in place of the script, the Figure pane and the Console, one Board of the
// folder's (.julix/boards/) on the kit's Board (@paperboatlab/ui/board) with removal on. Its head: the Boards as tabs
// when there are several (else its name), Arrange, and its ⋯ (New board, Rename…, Remove board). Every card has its ×
// on hover or focus and in Arrange (and Delete), with a note to Undo; in Arrange it moves, takes a size or its corner
// is dragged to any span. Each change is written to the Board's file.
//
// While a variable or a figure is dragged out of the Workspace panel (useBoardDrag.ts, stage 6), every Board is a tab,
// with "New board" last: passing over one shows it, and letting go on it adds the card there. The Board is the kit's
// drop target, the cells the card will take lit under the pointer; a strip above it cancels.
import { Icon, MenuKey, type MenuEntry, type ToastNews } from "@paperboatlab/ui";
import { ArrangeKey, Board, type BoardDrop, BoardTabs, type Removed } from "@paperboatlab/ui/board";
import { type DragEvent, type KeyboardEvent, memo, type ReactNode, useMemo, useState } from "react";
import type { Figure, Variable } from "../api.ts";
import { HELP, toast } from "../help.ts";
import type { BoardFile } from "../../shared/boards.ts";
import { FigureFace, VariableFace } from "./BoardCards.tsx";
import { DRAG_TYPE, KIT_SIZE, kitCards, layoutOf, withCard, withLayout, withoutCard } from "./model.ts";
import type { BoardDragging } from "./useBoardDrag.ts";
import type { Boards } from "./useBoards.ts";

type Card = ReturnType<typeof kitCards>[string];

/** "New board"'s tab while dragging (no Board's file can be called this). */
const NEW = "/new";
const ours = (e: DragEvent | globalThis.DragEvent) => e.dataTransfer?.types.includes(DRAG_TYPE) ?? false;

/** A drag to the Board, as the Board view takes it. */
export type BoardViewDrag = BoardDragging & {
  /** A Board's tab passed over (null: "New board"). */
  peek: (file: string | null) => void;
  /** Let go on a Board: at a cell, or on its tab. */
  drop: (file: string, at?: { col: number; row: number }) => void;
  /** Let go over the strip. */
  cancel: () => void;
  /** What going back shows, for the strip's words: the script's name. */
  backTo: string;
};

export const BoardView = memo(function BoardView({
  boards,
  shown,
  onShow,
  figures,
  variables,
  show,
  drag,
  landed,
}: {
  boards: Boards;
  /** The Board on view. */
  shown: BoardFile;
  /** Another Board on view (its tab, a new one, the next after a removal). */
  onShow: (file: string) => void;
  figures: Figure[];
  variables: Variable[];
  show: (t: ToastNews) => void;
  /** A drag from the Workspace panel in hand, or null. */
  drag: BoardViewDrag | null;
  /** A card just dropped or shown from its note: it settles in its place. */
  landed: string | null;
}) {
  const { list } = boards;
  const { file, board } = shown;
  const [arrange, setArrange] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const cards = useMemo(() => kitCards(board), [board]);
  const layout = useMemo(() => layoutOf(board), [board]);
  const vars = useMemo(() => new Map(variables.map((v) => [v.name, v])), [variables]);

  const removed = ({ id, card }: Removed<Card>) => {
    const was = card.card;
    let index = -1;
    boards.change(file, (b) => {
      index = b.cards.findIndex((c) => c.id === id);
      return withoutCard(b, id);
    });
    show({
      ...toast("julix.msg.board-card-removed", { card: card.name ?? id, board: board.name }),
      actions: [{ label: "Undo", primary: true, run: () => boards.change(file, (b) => withCard(b, was, index)) }],
    });
  };

  const removeBoard = () => {
    const gone = boards.remove(file);
    if (!gone) return;
    const next = list.find((b) => b.file !== file);
    if (next) onShow(next.file);
    show({
      ...toast("julix.msg.board-removed", { board: gone.board.name }),
      actions: [
        {
          label: "Undo",
          primary: true,
          run: () => {
            boards.restore(gone);
            onShow(gone.file);
          },
        },
      ],
    });
  };

  const there = list.some((b) => b.file === file);
  const more: MenuEntry[] = [
    { id: "board.new", label: "New board", icon: "add", run: () => onShow(boards.create()) },
    { id: "board.rename", label: "Rename…", icon: "rename", run: () => setRenaming(true) },
    "-",
    {
      id: "board.remove",
      label: "Remove board",
      icon: "trash",
      disabled: !there,
      why: "this Board isn't kept yet",
      run: removeBoard,
    },
  ];

  const dropTarget = useMemo<BoardDrop | undefined>(
    () =>
      drag
        ? {
            accepts: (e) => (ours(e) ? KIT_SIZE[drag.size] : null),
            onDrop: (at) => drag.drop(file, { col: at.col, row: at.row }),
          }
        : undefined,
    [drag, file],
  );
  // while dragging, every Board is a tab (the one shown, even if not yet in a file), and "New board" last
  const spare = boards.spare?.file === file;
  const tabbed = drag || list.length > 1;
  const tabs: { value: string; label: ReactNode; count?: number }[] = !tabbed
    ? []
    : [...list, ...(!spare && !list.some((b) => b.file === file) ? [shown] : [])].map((b) => ({
        value: b.file,
        label: (
          <>
            <Icon name="a-board" size={13} />
            {b.board.name}
          </>
        ),
        count: b.board.cards.length,
      }));
  if (drag)
    tabs.push({
      value: NEW,
      label: (
        <>
          <Icon name="add" size={13} />
          {spare ? board.name : "New board"}
        </>
      ),
      ...(spare ? { count: 0 } : {}),
    });

  const finish = (v: string | null) => {
    setRenaming(false);
    if (v !== null) boards.rename(file, v);
  };

  return (
    <section className="panel board-view" data-help={HELP.board} aria-label="Board" tabIndex={-1}>
      <div className="panel-head board-head">
        {renaming ? (
          <input
            className="well board-name"
            aria-label="The Board's name"
            defaultValue={board.name}
            // biome-ignore lint/a11y/noAutofocus: opened by Rename…, to be typed in
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => finish(e.currentTarget.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
              e.stopPropagation();
              if (e.key === "Enter") finish(e.currentTarget.value);
              if (e.key === "Escape") finish(null);
            }}
          />
        ) : tabbed ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: a drop on a tab adds the card to its Board; the keyboard has no drag
          <span
            className="board-tabs-drop"
            onDragOver={
              drag
                ? (e) => {
                    if (!ours(e)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                : undefined
            }
            onDrop={
              drag
                ? (e) => {
                    if (!ours(e)) return;
                    e.preventDefault();
                    drag.drop(file);
                  }
                : undefined
            }
          >
            <BoardTabs
              label="Boards"
              value={spare ? NEW : file}
              onChange={(v) => v !== NEW && onShow(v)}
              onDragOver={drag ? (v) => drag.peek(v === NEW ? null : v) : undefined}
              tabs={tabs}
            />
          </span>
        ) : (
          <span className="board-title">
            <Icon name="a-board" size={13} />
            <b>{board.name}</b>
            <small>{board.cards.length}</small>
          </span>
        )}
        <span className="tools">
          <ArrangeKey on={arrange} onClick={() => setArrange((a) => !a)} />
          <MenuKey
            size="sm"
            kind="quiet"
            round
            icon="kebab-vertical"
            label="More on this Board"
            menu="Board"
            items={more}
            gap={4}
            align="end"
          />
        </span>
      </div>
      {drag && <CancelStrip backTo={drag.backTo} onCancel={drag.cancel} />}
      <Board<Card>
        cards={cards}
        layout={layout}
        onLayout={(next) => boards.change(file, (b) => withLayout(b, next))}
        face={(p, c) =>
          c.card.kind === "variable" ? (
            <VariableFace card={c.card} variable={vars.get(c.card.name ?? "")} place={p} />
          ) : (
            <FigureFace card={c.card} figures={figures} />
          )
        }
        arrange={arrange}
        tab=""
        onTab={() => {}}
        add={[]}
        removable
        onRemove={removed}
        drop={dropTarget}
        landed={landed}
        words={{
          hint: "Drag a card to a cell (or focus it and use the arrow keys); pick its size, or drag its corner.",
          reset: "Back to the automatic order",
          given: "The cards are in the automatic order",
        }}
        empty={
          <>
            <b>Nothing on this Board yet.</b>
            <br />
            Its cards are kept in the folder, in .julix/boards/{file}.toml.
          </>
        }
      />
    </section>
  );
});

/** The strip above the Board while dragging: let go over it to cancel (Esc does the same), lit while the drag is on it. */
function CancelStrip({ backTo, onCancel }: { backTo: string; onCancel: () => void }) {
  const [on, setOn] = useState(false);
  const over = (e: DragEvent) => {
    if (!ours(e)) return;
    e.preventDefault();
    setOn(true);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: let go over it to cancel a drag; Esc does the same
    <div
      className={`board-cancel${on ? " over" : ""}`}
      onDragEnter={over}
      onDragOver={over}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOn(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <Icon name="debug-restart" size={13} />
      <span>
        Release here, or press <kbd>Esc</kbd>, to cancel and go back to {backTo}
      </span>
    </div>
  );
}
