import { baseName } from "@paperboatlab/ui/workspace";
// The Board view (julix#224 stage 5): in place of the script, the Figure pane and the Console, one Board of the
// folder's (`.julix/boards/`, in a hub `.paperboat/julix/boards/`) on the kit's Board (@paperboatlab/ui/board) with removal on. Its head: the Boards as tabs
// when there are several (else its name), Arrange, and its ⋯ (New board, Rename…, Remove board). Every card has its ×
// on hover or focus and in Arrange (and Delete), with a note to Undo; in Arrange it moves, takes a size or its corner
// is dragged to any span. Each change is written to the Board's file.
//
// While a variable or a figure is dragged out of the Workspace panel (useBoardDrag.ts, stage 6), every Board is a tab,
// with "New board" last: passing over one shows it, and letting go on it adds the card there. The Board is the kit's
// drop target, the cells the card will take lit under the pointer; a strip above it cancels.
//
// Each card's own keys (stage 7), beside its ×: its pin, which keeps the run it shows (a copy kept beside the Board's
// file) until it is unpinned, and its ⋯: Pin or Unpin, and for a figure with several plots Split into separate plots
// (one plot card each, in the figure's place, the pin carried; a note to Undo).
//
// The Board's ⋯ › Save board as… (stage 8) writes every card as it shows now to a results .pbr (saveBoard.ts).
import { commandKey, Icon, Key, MenuKey, type MenuEntry, type ToastNews } from "@paperboatlab/ui";
import { ArrangeKey, Board, type BoardDrop, BoardTabs, type Removed } from "@paperboatlab/ui/board";
import {
  type DragEvent,
  type KeyboardEvent,
  memo,
  useEffect,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, type Figure, type Variable } from "../api.ts";
import { HELP, toast } from "../help.ts";
import { usePage } from "../state/page.tsx";
import { say } from "../../shared/messages.ts";
import { tilde } from "@paperboatlab/ui/workspace";
import { type Board as BoardData, type BoardCard, type BoardFile, boardFile } from "../../shared/boards.ts";
import { FigureFace, figureSource, VariableFace } from "./BoardCards.tsx";
import {
  cardName,
  DRAG_TYPE,
  figureOf,
  KIT_SIZE,
  kitCards,
  layoutOf,
  runTime,
  variablePin,
  withCard,
  layoutChange,
  withoutCard,
  withPin,
  withSplit,
  withUnsplit,
} from "./model.ts";
import type { BoardDragging } from "./useBoardDrag.ts";
import type { SaveContext, saveBoard } from "./saveBoard.ts";
import type { Boards } from "./useBoards.ts";
import { usePins } from "./usePins.ts";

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
  shared,
  boards,
  shown,
  onShow,
  figures,
  variables,
  show,
  fail,
  drag,
  landed,
  onSave,
  onUndoChange,
  home,
}: {
  shared?: ReturnType<typeof import("./guestBoard.tsx").guestBoard>;
  boards: Boards;
  /** The Board on view. */
  shown: BoardFile;
  /** Another Board on view (its tab, a new one, the next after a removal). */
  onShow: (file: string) => void;
  figures: Figure[];
  variables: Variable[];
  show: (t: ToastNews) => void;
  fail: (e: unknown) => void;
  /** A drag from the Workspace panel in hand, or null. */
  drag: BoardViewDrag | null;
  /** A card just dropped or shown from its note: it settles in its place. */
  landed: string | null;
  /** Save board as…: the Board's cards as they show now, as a results file (saveBoard.ts). */
  onSave: (shown: BoardFile, cards: Omit<Parameters<typeof saveBoard>[1], keyof SaveContext>) => void;
  /** The Edit menu follows the Board's local card removal undo while this Board is shown. */
  onUndoChange?: (file: string, enabled: boolean, undo: () => void) => void;
  /** The home folder, said as ~. */
  home?: string;
}) {
  const { list } = boards;
  const { file, board } = shown;
  const [arrange, setArrange] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const cards = useMemo(() => kitCards(board), [board]);
  // where this Board's file is, said when it isn't in the folder opened (a read-only example's scratch folder)
  const where = tilde(`${boards.where.dir ?? ""}/${file}.toml`, home);
  const inHub = boards.where.dir?.replace(/\\/g, "/").endsWith("/.paperboat/julix/boards") ?? false;
  const layout = useMemo(() => layoutOf(board), [board]);
  const vars = useMemo(() => new Map(variables.map((v) => [v.name, v])), [variables]);
  const pins = usePins(file, shared ? [] : board.cards, fail);
  // the plots' titles of each figure the cards have read, by the figure's key (BoardCards.tsx figureSource)
  const [plots, setPlots] = useState<Record<string, string[]>>({});
  const onPlots = useCallback(
    (key: string, titles: string[]) =>
      setPlots((p) => (p[key] && p[key].join("\n") === titles.join("\n") ? p : { ...p, [key]: titles })),
    [],
  );
  // the run a variable pinned now keeps: the latest run's (when it started)
  const { runs } = usePage().state.session;
  const lastRun = runs.findLast((r) => r.started)?.started;

  // what Ctrl Z on the Board takes back, newest last: the cards removed, by Board
  const steps = useRef(new Map<string, (() => void)[]>());
  const undoLast = useCallback(() => steps.current.get(file)?.at(-1)?.(), [file]);
  useEffect(() => {
    if (!shared) onUndoChange?.(file, !!steps.current.get(file)?.length, undoLast);
    return () => onUndoChange?.(file, false, undoLast);
  }, [file, shared, undoLast, onUndoChange]);
  /** A card taken off the Board (its ×, Delete, its ⋯ › Remove): a note to Undo, and Ctrl Z does the same. */
  const removeCard = (was: BoardCard, name: string) => {
    const id = was.id;
    const removed = (undo: () => void) =>
      show({
        ...toast("julix.msg.board-card-removed", { card: name, board: board.name }),
        actions: [{ label: "Undo", primary: true, run: undo }],
      });
    if (shared) {
      const undo = shared.change(file, (b) => withoutCard(b, id));
      if (undo) removed(undo);
      return;
    }
    const kept = pins.of(was);
    let index = -1;
    boards.change(file, (b) => {
      index = b.cards.findIndex((c) => c.id === id);
      return withoutCard(b, id);
    });
    if (kept) pins.forget(id);
    const mine = steps.current.get(file) ?? [];
    steps.current.set(file, mine);
    let done = false;
    const undo = () => {
      if (done) return;
      done = true;
      mine.splice(mine.indexOf(undo) >>> 0, 1);
      boards.change(file, (b) => withCard(b, was, index));
      if (kept && was.pinned) pins.keep(id, was.pinned, kept);
      onUndoChange?.(file, !!mine.length, undoLast);
    };
    mine.push(undo);
    onUndoChange?.(file, true, undoLast);
    removed(undo);
  };
  const removed = ({ id, card }: Removed<Card>) => removeCard(card.card, card.name ?? id);
  /** Ctrl Z (Cmd Z) on the Board: the last card removed from it comes back. */
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key.toLowerCase() !== "z" || !commandKey(e) || e.shiftKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable='true'], [data-own-keys]")) return;
    const last = shared?.undo ?? steps.current.get(file)?.at(-1);
    if (!last) return;
    e.preventDefault();
    last();
  };

  /** The card pinned to the run it shows (its copy kept beside the Board), or unpinned to follow the script again. */
  const pin = async (c: BoardCard) => {
    if (c.pinned) {
      boards.change(file, (b) => withPin(b, c.id, undefined));
      pins.forget(c.id);
      return;
    }
    if (c.kind === "variable") {
      const v = vars.get(c.name ?? "");
      if (!v) return;
      const values = await api.values(v.name, true).catch(() => null);
      if (v.series && values?.kind !== "series") return fail(new Error(`Could not read the samples of ${v.name}.`));
      const time = lastRun ?? new Date().toISOString();
      pins.keep(c.id, time, variablePin(v, values, time));
      boards.change(file, (b) => withPin(b, c.id, time));
      return;
    }
    const of = figureOf(c, figures);
    if ("why" in of) return;
    try {
      const kept = await api.pinFigure(file, c.id, of.figure.run, of.figure.n);
      pins.took(c.id, kept.time, kept);
      boards.change(file, (b) => withPin(b, c.id, kept.time));
    } catch (e) {
      fail(e);
    }
  };

  /** A figure's card split into one card per plot, in its place; the pin carried; a note to Undo. */
  const split = async (c: BoardCard, count: number) => {
    const kept = c.pinned ? await pins.load(c) : null;
    let before: BoardData | undefined, after: BoardData | undefined;
    let made: BoardCard[] = [];
    const undo = (shared ?? boards).change(file, (b) => {
      const r = withSplit(b, c.id, count);
      before = b;
      after = r.board;
      made = r.plots;
      return r.board;
    });
    if (!made.length || !before || !after) return;
    const was = before,
      now = after,
      plotCards = made;
    if (kept && c.pinned) {
      for (const p of plotCards) pins.keep(p.id, c.pinned, kept);
      pins.forget(c.id);
    }
    show({
      ...toast("julix.msg.board-card-split", { card: cardName(c), count: String(count) }),
      actions: [
        {
          label: "Undo",
          primary: true,
          run: () => {
            if (shared) {
              if (typeof undo === "function") undo();
              return;
            }
            boards.change(file, (b) => withUnsplit(b, was, now, c, plotCards));
            if (kept && c.pinned) {
              pins.keep(c.id, c.pinned, kept);
              for (const p of plotCards) pins.forget(p.id);
            }
          },
        },
      ],
    });
  };

  const removeBoard = () => {
    const keptPins = board.cards.flatMap((c) => {
      const p = pins.of(c);
      return p && c.pinned ? [{ id: c.id, time: c.pinned, pin: p }] : [];
    });
    boards.remove(file, (gone) =>
      show({
        ...toast("julix.msg.board-removed", { board: gone.board.name }),
        actions: [
          {
            label: "Undo",
            primary: true,
            run: () => {
              boards.restore(gone);
              for (const k of keptPins) pins.keep(k.id, k.time, k.pin, gone.file);
              onShow(gone.file);
            },
          },
        ],
      }),
    );
    const next = list.find((b) => b.file !== file);
    if (next) onShow(next.file);
  };

  const saving = { figures, variables: vars, pinned: pins.load, lastRun };
  /** A card's ⋯ › Export…: the card alone as a results file, as Save board as… writes a Board. */
  const exportCard = (c: BoardCard, name: string) => {
    const { at: _at, span: _span, ...alone } = c;
    onSave(
      { file, board: { ...board, name: `${board.name} · ${name}`, cards: [alone] } },
      { ...saving, name: `${file}-${boardFile(name)}` },
    );
  };
  const there = list.some((b) => b.file === file);
  const more: MenuEntry[] = [
    { id: "board.new", label: "New board", icon: "add", run: () => onShow(boards.create()) },
    { id: "board.rename", label: "Rename…", icon: "rename", run: () => setRenaming(true) },
    {
      id: "board.save",
      label: "Save board as…",
      icon: "file-results",
      disabled: !board.cards.length,
      why: "there is nothing on this Board yet",
      run: () => onSave(shown, saving),
    },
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
  const tabbed = drag || (shared?.paths.length ?? list.length) > 1;
  const tabs: { value: string; label: ReactNode; count?: number }[] = shared
    ? shared.paths.map((value) => ({
        value,
        label: value === file ? board.name : baseName(value).replace(/\.toml$/, ""),
      }))
    : !tabbed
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
    <section className="panel board-view" data-help={HELP.board} aria-label="Board" tabIndex={-1} onKeyDown={onKey}>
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
          {!shared && (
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
          )}
        </span>
      </div>
      {drag && <CancelStrip backTo={drag.backTo} onCancel={drag.cancel} />}
      {shared?.tools}
      {boards.where.scratch && (
        <p className="board-where">
          <Icon name="info" size={13} />
          <span>
            This example is read-only, so its Boards are kept in a scratch folder outside it: <code>{where}</code>. The
            system may clear it; Save board as… keeps a copy.
          </span>
        </p>
      )}
      {boards.unsaved.has(file) && (
        // the write's note leaves after a while; this says it for as long as the Board isn't written
        <p className="board-unsaved" role="status">
          <Icon name="warning" size={13} />
          <span>
            <b>
              {say("julix.msg.board-write-failed", { board: board.name, why: boards.unsaved.get(file) ?? "" }).title}
            </b>{" "}
            Julix keeps the change and tries again until it is written.
          </span>
        </p>
      )}
      {boards.bad.length > 0 && (
        <ul className="board-bad" aria-label="Files that aren't Boards">
          {boards.bad.map((b) => (
            <li key={b.file} role="alert">
              <Icon name="warning" size={13} />
              <span>{say("julix.msg.board-file-bad", { file: b.file, why: b.error }).title}</span>
            </li>
          ))}
        </ul>
      )}
      <Board<Card>
        touch
        cards={cards}
        layout={layout}
        onLayout={(next) => (shared ?? boards).change(file, layoutChange(board, next))}
        face={(p, c) =>
          c.card.kind === "variable" ? (
            <VariableFace
              windowId={shared?.windowId}
              card={c.card}
              variable={vars.get(c.card.name ?? "")}
              pin={pins.of(c.card)}
              file={file}
              hub={inHub}
              place={p}
            />
          ) : (
            <FigureFace
              card={c.card}
              shownName={c.name ?? c.card.id}
              figures={figures}
              pin={pins.of(c.card)}
              file={file}
              hub={inHub}
              plots={plots}
              onPlots={onPlots}
            />
          )
        }
        tools={(_p, c) => {
          const card = c.card;
          const at = card.kind === "figure" ? figureSource(card, figures, pins.of(card), file, inHub) : undefined;
          const count = at && "key" in at ? (plots[at.key]?.length ?? 0) : 0;
          const can =
            card.pinned || (card.kind === "variable" ? vars.has(card.name ?? "") : !("why" in figureOf(card, figures)));
          return (
            <CardKeys
              card={card}
              name={c.name ?? card.id}
              shared={!!shared}
              canPin={!shared && !!can}
              plots={shared && card.pinned ? 0 : count}
              onPin={() => !shared && pin(card)}
              onSplit={() => split(card, count)}
              onExport={() => !shared && exportCard(card, c.name ?? card.id)}
              onRemove={() => removeCard(card, c.name ?? card.id)}
            />
          );
        }}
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
            {shared ? (
              shared.drag ? (
                "Drag a variable or a figure out of Workspace to add it here."
              ) : (
                "Add a variable card or a figure."
              )
            ) : boards.where.scratch ? (
              <>Its cards are kept in a scratch folder, in {where}.</>
            ) : (
              <>
                Its cards are kept in the folder, in {inHub ? ".paperboat/julix" : ".julix"}/boards/{file}.toml.
              </>
            )}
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

/** A card's own keys, shown with its × on hover or focus: its pin, and its ⋯. */
function CardKeys({
  shared,
  card,
  name,
  canPin,
  plots,
  onPin,
  onSplit,
  onExport,
  onRemove,
}: {
  shared: boolean;
  card: BoardCard;
  name: string;
  /** There is a run to keep (its variable or figure is there now), or the card is pinned. */
  canPin: boolean;
  /** How many plots a figure's card has (0 until it is read, or a picture). */
  plots: number;
  onPin: () => void;
  onSplit: () => void;
  /** Export…: the card as a results file. */
  onExport: () => void;
  /** Remove: as its ×. */
  onRemove: () => void;
}) {
  const pinned = !!card.pinned;
  const pinWords = shared
    ? "Pinning requires desktop Julix."
    : pinned
      ? `Pinned to the run of ${runTime(card.pinned ?? "")}: unpin ${name} to follow the script again`
      : canPin
        ? `Pin ${name}: keep this run when the script runs again`
        : `Nothing to pin: ${name} isn't there now`;
  const items: MenuEntry[] = [
    ...(card.kind === "figure" && plots > 1
      ? [
          {
            id: "card.split",
            label: "Split into separate plots",
            icon: "split-horizontal" as const,
            meta: `${plots} cards`,
            run: onSplit,
          },
        ]
      : []),
    {
      id: "card.pin",
      label: pinned ? "Unpin" : "Pin this run",
      icon: "pin",
      disabled: !canPin,
      why: shared ? pinWords : "it has nothing to show now",
      run: onPin,
    },
    {
      id: "card.export",
      label: "Export…",
      icon: "desktop-download",
      disabled: shared,
      why: "Export requires desktop Julix.",
      run: onExport,
    },
    "-",
    { id: "card.remove", label: "Remove", icon: "trash", meta: "Delete", run: onRemove },
  ];
  return (
    <>
      <Key
        size="sm"
        kind="quiet"
        round
        icon="pin"
        className={`board-pin${pinned ? " on" : ""}`}
        label={pinWords}
        aria-pressed={pinned}
        disabled={!canPin}
        onClick={onPin}
      />
      <MenuKey
        size="sm"
        kind="quiet"
        round
        icon="kebab-vertical"
        label={`More on ${name}`}
        menu={name}
        items={items}
        gap={4}
        align="end"
      />
    </>
  );
}
