// The folder's Boards (server/boards.ts): the list, one Board kept (gathered, written a moment later), renamed (its file
// too) and removed. The Board's file is named in the path (`:file`, without `.toml`).
import type { BoardFile, BoardList } from "../../shared/boards.ts";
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
};
