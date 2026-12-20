// Settings (File › Settings…, Ctrl ,): the kit's window with General, Julix, Editor, the hub's page in a hub, and
// Shortcuts.
import {
  type Command,
  GeneralSettings,
  Key,
  Settings,
  SettingRow,
  SettingsSection,
  ShortcutList,
} from "@paperboatlab/ui";
import { EditorSettingsPane, type EditorSettings } from "@paperboatlab/ui/editor";
import { tilde } from "@paperboatlab/ui/workspace";
import { useEffect, useState, type ComponentProps } from "react";
import { api, type HubInfo, type Run, type Workspace } from "./api.ts";
import { say } from "../shared/messages.ts";
import { EDITOR_KEYS, MENUS, PACKAGES } from "./commands.ts";

type General = ComponentProps<typeof GeneralSettings>;

export function SettingsDialog({
  localOnly,
  page,
  onClose,
  shared,
  set,
  editor,
  setEditor,
  ws,
  hub,
  home,
  julia,
  commands,
  onSwitchHub,
  onCloseHub,
}: {
  /** The page it opens on (Help › Keyboard shortcuts: "shortcuts"). */
  localOnly?: boolean;
  page?: string;
  onClose: () => void;
  shared: General["settings"];
  set: General["set"];
  editor: EditorSettings;
  setEditor: (next: EditorSettings) => void;
  ws: Workspace | null;
  hub?: HubInfo;
  home?: string;
  julia?: Run["runtime"];
  commands: Command[];
  onSwitchHub: () => void;
  onCloseHub: () => void;
}) {
  return (
    <Settings
      app="Julix"
      page={page}
      onClose={onClose}
      pages={[
        {
          id: "general",
          label: "General",
          icon: "a-settings",
          body: <GeneralSettings settings={shared} set={set} preview />,
        },
        ...(localOnly
          ? []
          : [
              {
                id: "julix",
                label: "Julix",
                icon: "mark-julix" as const,
                body: <JuliaSettings ws={ws} home={home} julia={julia} />,
              },
            ]),
        {
          id: "editor",
          label: "Editor",
          icon: "file-code",
          body: <EditorSettingsPane settings={editor} onSettings={setEditor} lintNote="Julia's parser" />,
        },
        ...(!localOnly && ws?.kind === "hub"
          ? [
              {
                id: "hub",
                label: "Hub",
                icon: "mark-malachite" as const,
                body: (
                  <>
                    <SettingsSection title="The hub">
                      <SettingRow label="Name" hint="Julix keeps its scripts, data and figures here">
                        <span className="well">{ws.name}</span>
                        <Key size="sm" onClick={onSwitchHub}>
                          Switch hub…
                        </Key>
                      </SettingRow>
                      <SettingRow
                        label="Folder"
                        hint={
                          hub && hub.place !== "local"
                            ? "In the cloud: its app on this computer keeps it in sync"
                            : "On this computer"
                        }
                      >
                        <span className="well path" title={ws.root}>
                          <span>{`\u200e${hub?.shown ?? tilde(ws.root, home)}`}</span>
                        </span>
                      </SettingRow>
                      <SettingRow
                        label="Close hub"
                        hint="Julix goes back to its Start page; the hub and its files stay"
                      >
                        <Key size="sm" onClick={onCloseHub}>
                          Close hub
                        </Key>
                      </SettingRow>
                    </SettingsSection>
                    <p className="settings-note">
                      The hub's own settings (its author, history, what it leaves out) are set in Malachite.
                    </p>
                  </>
                ),
              },
            ]
          : []),
        {
          id: "shortcuts",
          label: "Shortcuts",
          icon: "keys",
          body: <ShortcutList commands={[...commands, ...EDITOR_KEYS]} menus={MENUS} />,
        },
      ]}
    />
  );
}

/** Settings › Julix: the Julia it runs on and the project it uses. Julix has no Julia settings of its own yet: paperboatd
 *  picks the runtime, and the folder is the project. */
function JuliaSettings({ ws, home, julia }: { ws: Workspace | null; home?: string; julia?: Run["runtime"] }) {
  const [peek, setPeek] = useState<{ version?: string; error?: string; why?: string }>();
  useEffect(() => {
    api.runtimes().then(
      (p) => setPeek({ version: p.julia?.version, why: p.why }),
      (e) => setPeek({ error: e.message }),
    );
  }, []);
  const version = julia?.version ?? peek?.version;
  return (
    <SettingsSection title="Julia">
      <SettingRow
        label="Runtime"
        hint={
          peek?.error
            ? `paperboatd: ${peek.error}`
            : peek?.why
              ? say("julix.msg.julia-cant-run", { why: peek.why }).title
              : "Paperboat's Julia runtime: paperboatd starts a session for each folder"
        }
      >
        <span className="well">
          {version ? `Julia ${version}` : peek ? "no Julia runtime" : "asking paperboatd…"}
          {julia?.backend ? ` · ${julia.backend}` : ""}
        </span>
      </SettingRow>
      <SettingRow
        label="Project"
        hint={`${ws ? "The folder is the Julia project: its Project.toml and Manifest.toml" : "Open a folder: it becomes the Julia project"}. ${PACKAGES}`}
      >
        {ws && (
          <span className="well path" title={ws.root}>
            <span>{`\u200e${tilde(ws.root, home)}`}</span>
          </span>
        )}
      </SettingRow>
    </SettingsSection>
  );
}
