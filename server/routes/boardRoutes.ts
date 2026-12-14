// The folder's Boards (server/boards.ts): the list, one Board kept (gathered, written a moment later), renamed (its file
// too) and removed. The Board's file is named in the path (`:file`, without `.toml`). A pinned card's data beside it
// (`:id`, the card's id): read, kept as the page sends it, copied from a run's figure, forgotten.
import type { BoardFile, BoardList, Pinned } from "../../shared/boards.ts";
import type { FolderCtx, Routes } from "./context.ts";

export const boardRoutes: Routes<FolderCtx> = {
  // { boards: [{ file, board }], bad: [{ file, error }] }: a file that isn't a Board is listed in `bad`, and left as it is
  "GET /api/boards": async ({ boards }): Promise<BoardList> => boards.list(),
  // { board }: the Board kept in this file; a new file when there is none
  "PUT /api/boards/:file": async ({ boards, params, body }): Promise<BoardFile> => boards.put(params.file, body.board),
  // { name }: the Board's new name, and its file's with it; answers the file it is in now
  "POST /api/boards/:file/rename": async ({ boards, params, str }): Promise<BoardFile> =>
    boards.rename(params.file, str("name")),
  "DELETE /api/boards/:file": async ({ boards, params }) => {
    boards.remove(params.file);
    return {};
  },
  "GET /api/boards/:file/pins/:id": async ({ boards, params }): Promise<Pinned> => boards.pinOf(params.file, params.id),
  // { pin }: the card's pinned data, kept as it is sent (a variable's, or what a card had before an Undo)
  "PUT /api/boards/:file/pins/:id": async ({ boards, params, body }): Promise<Pinned> =>
    boards.putPin(params.file, params.id, body.pin),
  // { run, n }: figure n of that run copied beside the Board as the card's pinned data
  "POST /api/boards/:file/pins/:id/figure": async ({ boards, params, body, str, session }): Promise<Pinned> =>
    boards.pinFigure(params.file, params.id, session.figures, str("run"), Number(body.n)),
  "DELETE /api/boards/:file/pins/:id": async ({ boards, params }) => {
    boards.keepPinned(params.file, params.id, undefined);
    return {};
  },
};
