# Settings

{menu}`File > Settings…` ({kbd}`Ctrl ,`) opens one window: **General**, **Julix**, **Editor**, **Hub** (while Julix works in a hub) and **Shortcuts**. A change applies at once; there is no Save.

```reference settings
```

## Julix

The **Julix** page says what Julix runs on; nothing on it changes.

- ****Runtime****: Paperboat's Julia runtime and its version, and where it runs (the backend). Paperboat starts a session for each folder.
- ****Project****: The folder: it is the Julia project, its `Project.toml` and `Manifest.toml`. Packages are managed in the Paperboat Launcher's {menu}`Runtimes > julia`.

## Hub

Shown while Julix works in a hub.

- ****Name****: The hub's name, with **Switch hub…**.
- ****Folder****: Where the hub is: on this computer, or in the cloud and kept in sync by its app.
- ****Close hub****: Julix goes back to its Start page; the hub and its files stay.

The hub's own settings (its author, history, what it leaves out) are set in Malachite.

## Where they are kept

The settings are kept in `settings.json` in Paperboat's folder, with every app's: a change in any app, the Launcher or by hand shows in Julix at once. Julix 0.1.1 and earlier kept the editor's in `julix.toml`; Julix moves them once and doesn't read it again.

Kept in the browser, per Julix window's address: the open tabs, which panels show, the Figure's width, the breakpoints, the watch expressions and the console's history.
