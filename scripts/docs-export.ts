// npm run docs:export [-- --check]: what the docs build reads (paperboat-ui docs/export.md), from the code Julix runs:
// the help ids (client/help.ts and the catalogue), the keys and Ctrl K commands (client/commands.ts, with nothing
// open), the settings Julix shows (the kit's schema) and the messages (shared/messages.ts, then the kit's), written to
// docs/export/ and committed. --check (CI): fails when a file differs from what the code makes now, and writes nothing.
// The kit bundles the page's modules (esbuild), as the browser gets them, and writes or checks the files.
import fs from "node:fs";
import path from "node:path";
import { runDocsExport } from "@paperboatlab/ui/export/files";

const root = path.join(import.meta.dirname, "..");
const entry = `
import { KIT_MESSAGES } from "@paperboatlab/ui";
import { docsExport } from "@paperboatlab/ui/export";
import { EDITOR_KEYS, GROUP_TITLES, MENUS, julixCommands } from "./client/commands.ts";
import { APP, INTERFACE } from "./client/help.ts";
import { MESSAGES } from "./shared/messages.ts";
const version = JSON.parse(${JSON.stringify(fs.readFileSync(path.join(root, "package.json"), "utf8"))}).version;
const none = () => {};
const on = new Proxy({}, { get: () => none });
// a window with nothing open: what each command is called and needs then
const commands = julixCommands({
  ws: null, ro: false, current: null, preview: null, doc: false, hubs: true, recent: [],
  undo: { files: false, undo: "Undo", redo: "Redo", canUndo: false, canRedo: false },
  editor: { keymap: "standard" }, setEditor: none, shown: () => true, focus: { on: false, onToggle: none }, board: { on: false, onToggle: none }, figure: { shown: true, onClear: none }, theme: "system",
  running: false, debugging: false, chosen: 0, examples: [], on,
}); // docsExport adds the kit's own (Screenshot and annotate's), as App.tsx gets them
const made = docsExport({ app: APP, version, commands: [...commands, ...EDITOR_KEYS], menus: MENUS, ids: [...INTERFACE],
  messages: [...MESSAGES], kitMessages: KIT_MESSAGES, pages: { julix: "Julix" } });
// a command under a group's heading has the heading in its menu path, as the bar shows it (View › Theme › Light)
const titled = new Map(commands.filter((c) => GROUP_TITLES[c.group]).map((c) => [c.id, GROUP_TITLES[c.group]]));
const listed = JSON.parse(made["commands.json"]);
for (const c of listed.commands) if (titled.has(c.id) && c.menu.length) c.menu = [...c.menu, titled.get(c.id)];
export const files = { ...made, "commands.json": \`\${JSON.stringify(listed, null, 2)}\\n\` };
`;
process.exit(await runDocsExport({ root, entry }));
