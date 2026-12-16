// Paths the server is given: a whole path the page typed or the shell gave, a path's real form, whether one folder
// holds another, and the user's documents folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { say } from "../shared/messages.ts";
import { FolderError } from "./folder.ts";

/** Whether `p` is `root` or inside it. */
export const within = (root: string, p: string) => p === root || p.startsWith(root + path.sep);
/** `p` with its links resolved; as given (made absolute) when it doesn't exist. */
export const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** How a save to a whole path writes (the kit's `writeWhole`): a link stays a link and its file is saved; a link in the
 *  opened folder (`root`, its real path) may not lead out of it. */
export const throughLink = (root: string | undefined, abs: string) => ({
  followLink: true,
  within: root !== undefined && (within(root, abs) || within(root, real(path.dirname(abs)))) ? root : undefined,
});

/** The user's documents folder (XDG's, else ~/Documents): where an example's figure is saved by default. */
export const documents = () => process.env.XDG_DOCUMENTS_DIR || path.join(os.homedir(), "Documents");

/** A path the page typed or the shell gave: absolute, `~` the home folder. */
export function absolute(p: string): string {
  if (typeof p !== "string" || !p.trim() || p.includes("\0")) throw new FolderError(say("julix.msg.bad-path"));
  const t = p.trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(t)) throw new FolderError(say("julix.msg.whole-path"));
  return path.resolve(t);
}
