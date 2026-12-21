// The window's other dialogs: Switch app, Ctrl K's search, a question (AskDialog), the offer to install an example's
// package, Make a package, a typed folder, Settings, the trash, Help and About. Each shows for its own state in App.
import {
  AskDialog,
  ExampleOffer,
  type ExampleOfferAdapter,
  HelpScope,
  HelpWindow,
  Search,
  type Ask,
  type Command,
  type Example,
  type HelpProvider,
  type SearchItem,
  type useToasts,
} from "@paperboatlab/ui";
import { TrashDialog, type TrashItem } from "@paperboatlab/ui/files";
import {
  AppSwitcher,
  TypedPath,
  openInApp,
  tilde,
  type SwitchItem,
  type useSettings,
} from "@paperboatlab/ui/workspace";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { AboutJulix } from "./AboutJulix.tsx";
import { api, type Workspace } from "./api.ts";
import { HELP } from "./help.ts";
import { MakePackage } from "./MakePackage.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { exampleFooter } from "./state/search.ts";
import type { OfferState } from "./useWorkspace.ts";

type Toasts = ReturnType<typeof useToasts>;
type Settings = ComponentProps<typeof SettingsDialog>;

// Help (F1): Julia's own docs, from the session (the names it can reach, their docstrings); the shortcuts page
// is the kit's, from the keys Julix answers
const help: HelpProvider = {
  items: (q) => api.helpItems(q).catch(() => []),
  page: (id) =>
    api.helpPage(id).then(
      (r) => ({ title: id, kind: "docstring", html: r.html || "<p>No docstring.</p>" }),
      () => null,
    ),
};

export function WindowDialogs({
  guest,
  dialog,
  setDialog,
  ws,
  home,
  readOnly,
  show,
  fail,
  switcher,
  setSwitcher,
  appLabels,
  openAny,
  shared,
  set,
  settle,
  search,
  setSearch,
  searchItems,
  examples,
  ask,
  setAsk,
  offer,
  setOffer,
  exampleAdapter,
  making,
  setMaking,
  pickFolder,
  reload,
  askFolder,
  setAskFolder,
  settingsPage,
  editor,
  setEditor,
  hub,
  julia,
  failed,
  commands,
  connect,
  closeWorkspace,
  trashList,
  restoredHere,
  setTrashVersion,
  version,
}: {
  /** The window's dialog open now; these show for their own. */
  dialog: string | null;
  guest?: import("./guest.tsx").Guest;
  setDialog: (d: null) => void;
  ws: Workspace | null;
  home: string | undefined;
  readOnly: boolean;
  show: Toasts["show"];
  fail: Toasts["fail"];
  /** Switch app…: this workspace's running apps and recent files. */
  switcher: SwitchItem[] | null;
  setSwitcher: (s: null) => void;
  appLabels: Record<string, string>;
  openAny: (path: string) => unknown;
  shared: ReturnType<typeof useSettings>[0];
  set: ReturnType<typeof useSettings>[1];
  /** What is typed here saved, before another app takes the window. */
  settle: () => Promise<boolean>;
  search: boolean;
  setSearch: (on: boolean) => void;
  searchItems: SearchItem[];
  examples: Example[];
  ask: Ask | null;
  setAsk: (a: Ask | null) => void;
  offer: OfferState | null;
  setOffer: Dispatch<SetStateAction<OfferState | null>>;
  exampleAdapter: (o: OfferState) => ExampleOfferAdapter;
  /** Make a package from these…: the files, while the dialog is open. */
  making: string[] | null;
  setMaking: (paths: string[] | null) => void;
  pickFolder: (title: string) => Promise<string | null>;
  reload: () => unknown;
  /** A folder asked for by typing it, and what waits on it. */
  askFolder: { title: string; done: (p: string | null) => void } | null;
  setAskFolder: (a: null) => void;
  settingsPage: string | undefined;
  editor: Settings["editor"];
  setEditor: Settings["setEditor"];
  hub: Settings["hub"];
  julia: Settings["julia"];
  /** The last start failed: About says Julia didn't start. */
  failed?: boolean;
  commands: Command[];
  connect: () => void;
  closeWorkspace: () => void;
  trashList: { list: TrashItem[]; keep: number | null } | null;
  restoredHere: (path: string) => void;
  setTrashVersion: Dispatch<SetStateAction<number>>;
  /** Julix's version, for About. */
  version: string;
}) {
  return (
    <>
      {switcher && (
        <HelpScope id={HELP["app-switcher"]}>
          <AppSwitcher
            items={switcher}
            example={readOnly}
            labels={appLabels}
            onClose={() => setSwitcher(null)}
            onFile={(p) => {
              setSwitcher(null);
              void openAny(p);
            }}
            onApp={(it) => {
              setSwitcher(null);
              if (guest) return void guest.navigate(it.url);
              void openInApp(
                { app: it.app, label: appLabels[it.app] ?? it.app, file: it.file },
                async () => ({ url: it.url }),
                { mode: shared.open, before: settle, path: "" },
              ).catch(fail);
            }}
          />
        </HelpScope>
      )}
      {search && (
        <HelpScope id={HELP.search}>
          <Search
            items={searchItems}
            footer={(sel) => exampleFooter(examples, sel)}
            scopes={["All", "Files", "Variables", "Figures", "Commands", "Help"]}
            placeholder={ws ? `Search ${ws.name}, or run a command` : "Run a command"}
            onClose={() => setSearch(false)}
          />
        </HelpScope>
      )}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
      {offer && (
        <HelpScope id={HELP["example-offer"]}>
          <ExampleOffer
            name={offer.name}
            pkg={offer.pkg}
            version={offer.version}
            index={offer.index}
            adds={offer.adds}
            adapter={exampleAdapter(offer)}
            onClose={() => setOffer(null)}
          />
        </HelpScope>
      )}
      {making && ws && (
        <HelpScope id={HELP["make-package"]}>
          <MakePackage
            paths={making}
            root={ws.root}
            hub={ws.kind === "hub" && !readOnly ? ws.name : undefined}
            show={show}
            pickFolder={pickFolder}
            onMade={() => {
              void reload();
            }}
            onClose={() => setMaking(null)}
          />
        </HelpScope>
      )}
      {askFolder && (
        <HelpScope id={HELP["typed-path"]}>
          <TypedPath
            title={askFolder.title}
            onClose={() => {
              askFolder.done(null);
              setAskFolder(null);
            }}
            onOpen={(p) => {
              askFolder.done(p);
              setAskFolder(null);
            }}
          />
        </HelpScope>
      )}
      {dialog === "settings" && (
        <HelpScope id={HELP.settings}>
          <SettingsDialog
            localOnly={!!guest}
            page={settingsPage}
            onClose={() => setDialog(null)}
            shared={shared}
            set={set}
            editor={editor}
            setEditor={setEditor}
            ws={ws}
            hub={hub}
            home={home}
            julia={julia}
            commands={commands}
            onSwitchHub={connect}
            onCloseHub={closeWorkspace}
          />
        </HelpScope>
      )}
      {dialog === "trash" && ws && (
        <HelpScope id={HELP.trash}>
          <TrashDialog
            where={tilde(ws.root, home)}
            keep={trashList?.keep}
            list={trashList?.list ?? null}
            onClose={() => setDialog(null)}
            onRestore={(t) =>
              api.restore(t.id).then((r) => {
                reload();
                restoredHere(r.path);
                setTrashVersion((n) => n + 1);
              }, fail)
            }
            onDelete={(t) => api.purge(t.id).then(() => setTrashVersion((n) => n + 1), fail)}
            onEmpty={() => api.emptyTrash().then(() => setTrashVersion((n) => n + 1), fail)}
          />
        </HelpScope>
      )}
      {dialog === "help" && (
        <HelpScope id={HELP.help}>
          <HelpWindow app="Julix" provider={help} commands={commands} onClose={() => setDialog(null)} />
        </HelpScope>
      )}
      {dialog === "about" && (
        <HelpScope id={HELP.about}>
          <AboutJulix version={version} julia={julia} failed={failed} onClose={() => setDialog(null)} />
        </HelpScope>
      )}
    </>
  );
}
