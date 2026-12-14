// The Board view (julix#224 stage 5): in place of the script, the Figure pane and the Console, one Board of the
// folder's (.julix/boards/) on the kit's Board (@paperboatlab/ui/board) with removal on. Its head: the Boards as tabs
// when there are several (else its name), Arrange, and its ⋯ (New board, Rename…, Remove board). Every card has its ×
// on hover or focus and in Arrange (and Delete), with a note to Undo; in Arrange it moves, takes a size or its corner
// is dragged to any span. Each change is written to the Board's file. The drop target and drag-aware tabs are stage 6.
import { Icon, MenuKey, type MenuEntry, type ToastNews } from "@paperboatlab/ui";
import { ArrangeKey, Board, BoardTabs, type Removed } from "@paperboatlab/ui/board";
import { memo, useMemo, useState, type KeyboardEvent } from "react";
import type { Figure, Variable } from "../api.ts";
import { HELP, toast } from "../help.ts";
import type { BoardFile } from "../../shared/boards.ts";
import { FigureFace, VariableFace } from "./BoardCards.tsx";
import { kitCards, layoutOf, withCard, withLayout, withoutCard } from "./model.ts";
import type { Boards } from "./useBoards.ts";

type Card = ReturnType<typeof kitCards>[string];

export const BoardView = memo(function BoardView({
  boards,
  shown,
  onShow,
  figures,
  variables,
  show,
}: {
  boards: Boards;
  /** The Board on view. */
  shown: BoardFile;
  /** Another Board on view (its tab, a new one, the next after a removal). */
  onShow: (file: string) => void;
  figures: Figure[];
  variables: Variable[];
  show: (t: ToastNews) => void;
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
        ) : list.length > 1 ? (
          <BoardTabs
            label="Boards"
            value={file}
            onChange={onShow}
            tabs={list.map((b) => ({
              value: b.file,
              label: (
                <>
                  <Icon name="a-board" size={13} />
                  {b.board.name}
                </>
              ),
              count: b.board.cards.length,
            }))}
          />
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
