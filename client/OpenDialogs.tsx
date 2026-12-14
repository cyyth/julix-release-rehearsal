// The dialogs that open and save: Connect to a hub, Open file… (a local file or a hub), a hub's own picker to open
// from and save to, and a whole path typed (in a browser, where there is no system dialog).
import { HelpScope, formatBytes, shortWhen } from "@paperboatlab/ui";
import { ConnectHub, OpenFile, SaveFile, type Hub } from "@paperboatlab/ui/hub";
import { AskOpen, TypedPath, baseName, type Opening } from "@paperboatlab/ui/workspace";
import type { Entry, HubInfo } from "./api.ts";
import { entryAt, kitHub, rows } from "./entries.ts";
import { HELP } from "./help.ts";

/** What Julix opens: the pickers' types. */
export const TYPES = ["jl", "mx"];

export function OpenDialogs({
  dialog,
  onClose,
  hubs,
  opening,
  wsHub,
  onHub,
  onNewHub,
  onLocal,
  onConnect,
  pickHub,
  files,
  current,
  onOpen,
  onSave,
  onFolder,
  onCopy,
  onFile,
}: {
  /** The window's dialog open now; these show for their own. */
  dialog: string | null;
  onClose: () => void;
  hubs: HubInfo[];
  /** A folder or hub on its way. */
  opening: Opening | null;
  /** The hub the workspace is, if it is one. */
  wsHub?: string;
  /** Connect to a hub: to another one, or a new one. */
  onHub: (id: string) => void;
  onNewHub: () => void;
  /** Open file…: a local file, or connect to a hub. */
  onLocal: () => void;
  onConnect: () => void;
  /** The hub the pickers show, and its files. */
  pickHub: Hub;
  files: Entry[];
  current: string | null;
  onOpen: (path: string) => void;
  /** Save as… into the hub: the path chosen. */
  onSave: (path: string) => void;
  /** A whole path typed: a folder to open, where to copy the example to, a local file to open. */
  onFolder: (path: string) => void;
  onCopy: (path: string) => void;
  onFile: (path: string) => void;
}) {
  return (
    <>
      {dialog === "hub" && (
        <HelpScope id={HELP["connect-hub"]}>
          <ConnectHub
            app="Julix"
            hubs={hubs.map(kitHub)}
            opening={opening}
            onClose={onClose}
            onConnect={(id) => {
              onClose();
              if (id !== wsHub) onHub(id);
            }}
            onNew={() => {
              onClose();
              onNewHub();
            }}
          />
        </HelpScope>
      )}
      {dialog === "ask" && (
        <HelpScope id={HELP["open-file"]}>
          <AskOpen
            what="a script"
            types={TYPES}
            hubs={hubs.length}
            onLocal={onLocal}
            onConnect={onConnect}
            onClose={onClose}
          />
        </HelpScope>
      )}
      {dialog === "open" && (
        <HelpScope id={HELP["open-from-hub"]}>
          <OpenFile
            what="a script"
            types={TYPES}
            kinds="Scripts"
            hub={pickHub}
            list={async () => rows(files)}
            onClose={onClose}
            describe={(e) => {
              const f = entryAt(files, e.path);
              return (
                f && (
                  <dl className="facts">
                    {f.mtime && (
                      <>
                        <dt>changed</dt>
                        <dd>{shortWhen(f.mtime, { word: true, date: "year", time: true })}</dd>
                      </>
                    )}
                    {f.size !== undefined && (
                      <>
                        <dt>size</dt>
                        <dd>{formatBytes(f.size)}</dd>
                      </>
                    )}
                  </dl>
                )
              );
            }}
            onOpen={(p) => {
              onClose();
              onOpen(p);
            }}
          />
        </HelpScope>
      )}
      {dialog === "save" && current && (
        <HelpScope id={HELP["save-to-hub"]}>
          <SaveFile
            what={baseName(current)}
            types={TYPES}
            name={baseName(current).replace(/(\.\w+)?$/, "-v2$1")}
            hub={pickHub}
            list={async () => rows(files)}
            onClose={onClose}
            onSave={(p) => {
              onClose();
              onSave(p);
            }}
          />
        </HelpScope>
      )}
      <HelpScope id={HELP["typed-path"]}>
        {dialog === "folder" && (
          <TypedPath
            title="Open folder"
            onClose={onClose}
            onOpen={(p) => {
              onClose();
              onFolder(p);
            }}
          />
        )}
        {dialog === "copy" && (
          <TypedPath
            title="Copy the example to"
            onClose={onClose}
            onOpen={(p) => {
              onClose();
              onCopy(p);
            }}
          />
        )}
        {dialog === "file" && (
          <TypedPath
            title="Open a local file"
            what="file"
            onClose={onClose}
            onOpen={(p) => {
              onClose();
              onFile(p);
            }}
          />
        )}
      </HelpScope>
    </>
  );
}
