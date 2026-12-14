// The Files panel: the workspace's tree (the kit's FileTree), New script, New folder and Files' ⋯ (undo, redo, the
// trash) in its head, and where the files live at its foot.
import { Icon, Key, Panel, type MenuEntry, type usePanelFit } from "@paperboatlab/ui";
import {
  CollapseAllKey,
  FileTree,
  FilesMoreKey,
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
import { FILES_W } from "./panelLayout.ts";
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
  ...panel
}: ReturnType<ReturnType<typeof usePanelFit>["panel"]> & {
  /** The server's tree. */
  files: Entry[];
  readOnly: boolean;
  onNewScript: () => void;
  onNewFolder: () => void;
  /** Files' ⋯ menu: undo and redo, the trash. */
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
  treeView?: RefObject<FileTreeHandle | null>;
}) {
  const { current } = usePage().state.tabs;
  const own = useRef<FileTreeHandle>(null);
  const ref = treeView ?? own;
  const collapse = <CollapseAllKey onClick={() => ref.current?.collapseAll()} />;
  return (
    <Panel
      help={HELP.files}
      name="Files"
      count={`${filesOf(tree).length}`}
      side="left"
      {...panel}
      icon="folder"
      width={FILES_W}
      className="filesp"
      fill
      tools={
        readOnly ? (
          collapse
        ) : (
          <>
            <Key size="sm" kind="quiet" round icon="new-file" label="New script (Ctrl N)" onClick={onNewScript} />
            <Key size="sm" kind="quiet" round icon="new-folder" label="New folder" onClick={onNewFolder} />
            {collapse}
            <FilesMoreKey items={more} />
          </>
        )
      }
    >
      <FileTree
        ref={ref}
        entries={rows(tree)}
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
          empty: "No files yet: make a script (Ctrl N), or open an example (Ctrl K).",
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
    </Panel>
  );
}
