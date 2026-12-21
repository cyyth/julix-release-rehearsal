// The window's bar: the mark, the menu bar, the workspace well (the folder or hub, Open, Connect, the recent list),
// the runtimes key, the notifications, the Panels key and the window keys.
import {
  AppMark,
  Key,
  MenuBar,
  Notifications,
  PanelsKey,
  WindowKeys,
  type Command,
  type MenuEntry,
  type useToasts,
} from "@paperboatlab/ui";
import { HubPeople, WorkspaceWell, type Opening } from "@paperboatlab/ui/workspace";
import type { Ref } from "react";
import type { HubInfo, Workspace } from "./api.ts";
import { BOARD_KEYS, GROUP_TITLES, MENUS, PANELS } from "./commands.ts";
import { kitHub } from "./entries.ts";
import { JuliaRuntimes } from "./JuliaRuntimes.tsx";
import { LAYOUT } from "./panelLayout.ts";
import { usePage } from "./state/page.tsx";

export function TopBar({
  guest,
  barRef,
  running,
  commands,
  ws,
  home,
  recent,
  hubs,
  opening,
  onOpenFolder,
  onConnect,
  onCloseWorkspace,
  onSwitchHub,
  onNewHub,
  onFiles,
  onOpenInMalachite,
  notes,
  shown,
  onToggle,
  board,
}: {
  /** The kit's useBarFit: icons only in a window too narrow for the keys. */
  guest?: import("./guest.tsx").Guest;
  barRef: Ref<HTMLElement>;
  running: boolean;
  commands: Command[];
  ws: Workspace | null;
  home: string | undefined;
  /** The well's recent list. */
  recent: MenuEntry[];
  hubs: HubInfo[];
  opening: Opening | null;
  onOpenFolder: () => void;
  onConnect: () => void;
  onCloseWorkspace: () => void;
  onSwitchHub: (id: string) => void;
  onNewHub: () => void;
  onFiles: () => void;
  onOpenInMalachite: (() => void) | undefined;
  notes: ReturnType<typeof useToasts>;
  /** Whether a panel shows, and show or hide one. */
  shown: (id: string) => boolean;
  onToggle: (id: string, hide?: boolean) => void;
  /** The Board key: the Board used last in place of the script, the Figure pane and the Console; again, back. */
  board?: { on: boolean; onToggle: () => void };
}) {
  const { state: session, peekVersion } = usePage().state.session;
  return (
    <header ref={barRef} className="bar">
      <span className="lk">
        <AppMark app="julix" size={26} idle={!running} label="Julix" />
        <span className="wm">Julix</span>
      </span>
      <MenuBar commands={commands} menus={MENUS} groupTitles={GROUP_TITLES} />
      {ws && (
        <WorkspaceWell
          workspace={ws}
          home={home}
          recent={recent}
          hubs={hubs.map(kitHub)}
          opening={opening}
          onOpenFolder={onOpenFolder}
          onConnect={onConnect}
          onClose={onCloseWorkspace}
          onSwitchHub={onSwitchHub}
          onNewHub={onNewHub}
          onUseFolder={onOpenFolder}
          onHubFiles={guest ? onFiles : undefined}
          onFiles={onFiles}
          onOpenInMalachite={onOpenInMalachite}
        />
      )}
      {guest?.tools}
      <span className="bend">
        {guest?.hub && <HubPeople hub={guest.hub} open={guest.open} />}
        <JuliaRuntimes guest={guest} running={running} starting={session === "starting"} version={peekVersion} />
        <Notifications {...notes} />
        {board && (
          <Key
            size="sm"
            kind="quiet"
            icon="a-board"
            className="board-key"
            aria-pressed={board.on}
            title={board.on ? `Back to the script (${BOARD_KEYS})` : `Board (${BOARD_KEYS})`}
            onClick={board.onToggle}
          >
            <span className="bar-label">Board</span>
          </Key>
        )}
        <PanelsKey
          panels={PANELS.map((p) => ({ id: p.id, label: p.name, keys: p.keys, shown: shown(p.id) }))}
          layout={LAYOUT}
          onToggle={onToggle}
        />
        {!guest && <WindowKeys />}
      </span>
    </header>
  );
}
