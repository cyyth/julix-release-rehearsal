// The Files panel: the workspace's tree (the kit's FileTree), the kit's Files head (New script and New folder, and ⋯ with
// Collapse all, undo, redo and the trash), and where the files live at its foot.
import { describe, Icon, type MenuEntry, type usePanelFit } from "@paperboatlab/ui";
import {
  FileTree,
  FilesPanel as Files,
  fileIconFor,
  type FileActions,
  type FileEntry,
  type FileTreeHandle,
} from "@paperboatlab/ui/files";
import { HubMark } from "@paperboatlab/ui/hub";
import { type RefObject, useRef } from "react";
import { tilde } from "@paperboatlab/ui/workspace";
import type { Entry, Workspace } from "./api.ts";
import { files as filesOf, rows } from "./entries.ts";
import { HELP } from "./help.ts";
import { FILES_W, SCRIPT_MIN } from "./panelLayout.ts";
import { usePage } from "./state/page.tsx";

/** A folder's icon, in the file tree's folder colour. */
function FolderGlyph() {
  const { icon, tone } = fileIconFor("", "folder");
  return (
    <span className="fi" style={{ color: `var(--file-${tone})` }}>
      <Icon name={icon} size={14} />
    </span>
  );
}

export function FilesPanel({
  files: tree,
  people,
  readOnly,
  onNewScript,
  onNewFolder,
  more,
  actions,
  menu,
  onChosen,
  ws,
  home,
  reveal,
  treeView,
  width,
  onWidth,
  ...panel
}: ReturnType<ReturnType<typeof usePanelFit>["panel"]> & {
  /** Its width, and the drag of its inner edge that changes it (the kit's Panel). */
  width: number;
  onWidth: (width: number) => void;
  /** The server's tree. */
  files: Entry[];
  readOnly: boolean;
  onNewScript: () => void;
  onNewFolder: () => void;
  /** What goes in the head's ⋯ after Collapse all: undo and redo, the trash. */
  more: MenuEntry[];
  actions: FileActions;
  menu: (e?: FileEntry, chosen?: FileEntry[]) => MenuEntry[];
  /** The files chosen (Shift or Ctrl click), for Make a package. */
  onChosen: (paths: string[]) => void;
  ws: Workspace;
  home: string | undefined;
  /** Reveal in Files (a tab's menu): the tree goes to it. */
  reveal?: { path: string };
  /** The kit's tree, shared with the file actions (a rename keeps its open folders open). */
  people?: import("@paperboatlab/ui/workspace").SharedHub["files"];
  treeView?: RefObject<FileTreeHandle | null>;
}) {
  const { current } = usePage().state.tabs;
  const own = useRef<FileTreeHandle>(null);
  const ref = treeView ?? own;
  return (
    <Files
      help={HELP.files}
      name="Files"
      count={`${filesOf(tree).length}`}
      side="left"
      {...panel}
      icon="folder"
      width={width}
      onWidth={onWidth}
      mainMin={SCRIPT_MIN}
      defaultWidth={FILES_W}
      className="filesp"
      fill
      collapseAll={() => ref.current?.collapseAll()}
      actions={
        readOnly
          ? []
          : [
              { id: "new-file", label: "New script", shortcut: "Ctrl N", run: onNewScript },
              { id: "new-folder", label: "New folder", run: onNewFolder },
              ...more,
            ]
      }
    >
      <FileTree
        ref={ref}
        entries={rows(tree).map((row) => (people?.[row.path] ? { ...row, people: people[row.path] } : row))}
        keep={ws.hub ?? ws.root}
        rootName={ws.name}
        active={current ?? undefined}
        reveal={reveal}
        actions={actions}
        menu={menu}
        ariaLabel="Files"
        onSelect={(c) => onChosen(c.filter((e) => e.kind === "file").map((e) => e.path))}
        labels={{
          newFile: "New script",
          empty: `No files yet: make a script (${describe("Ctrl N")}), or open an example (${describe("Ctrl K")}).`,
        }}
      />
      <div className="sfoot" title={ws.root}>
        {ws.kind === "hub" ? (
          <>
            <HubMark size={14} />
            <code>history kept by Malachite</code>
          </>
        ) : (
          <>
            <FolderGlyph />
            <code>{tilde(ws.root, home)}</code>
          </>
        )}
      </div>
    </Files>
  );
}
