// The folder's Boards (server/boards.ts): the list, one Board kept (gathered, written a moment later), renamed (its file
// too) and removed. The Board's file is named in the path (`:file`, without `.toml`). A pinned card's data beside it
// (`:id`, the card's id): read, kept as the page sends it, copied from a run's figure, forgotten. Save board as… (stage 8):
// the results file the page made (client/board/boardResults.ts) written to a whole path.
import fs from "node:fs";
import path from "node:path";
import type { BoardFile, BoardList, Pinned } from "../../shared/boards.ts";
import { say } from "../../shared/messages.ts";
import { exampleLocked, FolderError } from "../folder.ts";
import { absolute } from "../paths.ts";
import type { FolderCtx, Routes } from "./context.ts";

/** A zip whose first entry is manifest.toml, stored: how every .pbr starts (paperboat docs/pbr/container.md 1.5). */
const isPbr = (b: Buffer) =>
  b.length > 30 &&
  b.readUInt32LE(0) === 0x04034b50 &&
  b.readUInt16LE(8) === 0 &&
  b.subarray(30, 30 + b.readUInt16LE(26)).toString("utf8") === "manifest.toml";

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
  // { path, pbr }: a Board saved as a results file (its zip, base64), written by Julix to a whole path
  "POST /api/boards/save": async ({ body, str, known }) => {
    const abs = absolute(str("path"));
    if (path.extname(abs).toLowerCase() !== ".pbr") throw new FolderError(say("julix.msg.board-pbr-ending"));
    await known.ready;
    if (known.locked(abs)) throw exampleLocked(str("path"));
    const bytes = Buffer.from(typeof body.pbr === "string" ? body.pbr : "", "base64");
    if (!isPbr(bytes)) throw new FolderError(say("julix.msg.bad-request", { why: "not a results file" }));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, abs);
    return { path: abs };
  },
};
