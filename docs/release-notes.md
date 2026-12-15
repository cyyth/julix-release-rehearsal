# Release notes

What changed in each release of Julix, newest first. Every release on [GitHub](https://github.com/paperboatlab/julix/releases) has the full list.

## 0.5.4

Not released yet.

- **First build for Macs with Apple silicon**: keys show and take ⌘ there.
- **The run dock keeps its controls when you switch between the Board and the editor** (julix#277).
- **Clear figure** (Alt Delete) empties the Figure pane, and the × and Delete keys delete figure cards (julix#266).
- **The Files head shows fewer buttons**, with the rest in a ⋯ menu.
- **The console and About say when Julia didn't start**, and New script › Create puts the cursor in the editor.

## 0.5.3

Not released yet.

- **Dragging a figure to a Board always lands** (julix#271): a figure the Board already has, the same figure again, or one with the same name from another script or run each make a card of their own, and cards with one name show apart.
- **The run dock stays in Board view** (julix#273): Run, Interrupt and Restart are there while you look at the Board.

## 0.5.2

Not released yet.

- **A hub on a synced drive always opens as the hub** (julix#267): Julix knows a hub by its own `.malachite/hub.toml`, so a hub on Google Drive, Dropbox or OneDrive never opens as a plain folder while the drive is busy.
- **Open in Julix opens the file in its hub** (julix#268), even after Julix moved to another folder since it opened that hub.

## 0.5.1

Not released yet.

- **A vector's values as Julia shows them**: `NaN`, `Inf` and `-Inf` show as such (they showed as `−∞`), an integer shows exactly (`1234567`, not `1234570`) and a float as Julia prints it (`1.0e20`, `0.1234567891`); selecting a value and copying it gives that text. A BitVector, an Adjoint, a Transpose, a view and a range open as a table in the Workspace panel, as on the Board. The editor's result chips tell a vector's first values and a matrix's size instead of drawing a sparkline or a heatmap. **Save board as .pbr** writes a vector as a plain table, with no time view for a results viewer to graph.
- **A number as Julia shows it, and values that fit**: a number's card and chip show Julia's own text (`0.3333333333333333`, `9007199254740993`, `1.0e20`, `-0.0`, `0x07`), sized to fit its card. A chip stays clear of its line's code: it ends in an ellipsis where the line leaves little room, and is hidden where it leaves none. A small card's vector cuts a long value with an ellipsis, never at the card's edge. The variable editor keeps the values you did not change (`Inf`, `-Inf`, `NaN` and integers past 2^53 stayed as they were; they became `NaN` or failed). Dragging a variable out of the Workspace panel shows the Board over a script you have been editing, and a drop that misses the Board never types its name into the script.
- **The note after a drop is a normal notification** (paperboat-ui#372): the card you dropped on a Board shows as the kit's toast in the corner, with **Show** and **Undo**, like any other; a new drop replaces it, and its time stops while the pointer or the focus is on it.

## 0.5.0

Not released yet.

- **The figure Board** (julix#245 to #254): a Board is a page of figures you arrange yourself. The Figure pane is there only when there is a figure: not on a fresh folder, it opens when a run plots or when you choose a figure, and {kbd}`Ctrl Alt F` brings it back. {kbd}`Alt B` (or {menu}`View > Board`) shows the Board view; drag a figure to a Board to put it there, pin what stays in place, and split a Board's page. **Save board as .pbr** writes the Board as a results `.pbr`. Every change you make to a Board is kept, and a Board you removed stays removed.
- **A vector is shown as a vector** (julix#224): on the Board and in the Workspace panel a Vector, a range or a matrix is a table of its values by index, with its size and element type, not a line plot; a JulixBase time series is the graph. The top bar's keys are one height, and the page no longer scrolls in Board view.
- **Read-only files take Vim and Helix keys** (julix#241): with a file open read-only, the keys of the Vim and Helix editing modes move and select; they don't change the text.
- **The kit is pinned** (julix#252): a split file name keeps its whole name as its label.
- **A folder whose** `Manifest.toml` **doesn't parse** (a merge's conflict markers, say) starts Julia again, as in 0.4.1: `include` then says where the file is wrong, in one line. In 0.4.2 Julia didn't start: Julix reinstalled the packages, which can't mend the file, and stopped. A reinstall that fails now starts Julia anyway.
- **"Julia didn't start"** shows its reason in a few lines, so the notification stays inside the window; it was the package manager's whole stack.
- **A folder that pins JulixPlot 0.2.0 in its own Manifest** keeps it: how to move it to 0.2.1 is in [Use a Julia package](guides/use-a-package.md).

## 0.4.2

14 December 2026. Tested on Paperboat 0.7.0.

- **Figures in Paperboat's faces**: with JulixPlot 0.2.1, a saved figure has its title, axis labels and legend in Schibsted Grotesk and its tick numbers in IBM Plex Mono, both shipped with JulixPlot (julix#239). The Julix examples and the julixplot package's example use it. If you installed the julixplot package before, `paperboat package update julixplot` brings it. A folder whose own `Manifest.toml` pins JulixPlot 0.2.0 keeps it; see [Use a Julia package](guides/use-a-package.md) to move it.
- **The JulixPlot example plots** when you run it whole ({kbd}`F5`), not only its figure cell (paperboat-examples#98).
- **Examples open about 2 s faster** when Paperboat already holds their packages: nothing is installed again (julix#236). A package whose files are incomplete is still installed again before the session starts (julix#239).
- **Files keeps deep folders readable** (julix#238): from the third level a band above the tree names where you are, long names are cut in the middle, folders start closed apart from the open script's, and **Collapse all** closes them. {kbd}`Left` and {kbd}`Backspace` go up, and only {kbd}`Del` deletes. See [Rename, move and undo in Files](guides/manage-files.md).
- **Notifications** queue past four and show failures first; one you hold the pointer over waits, then goes on where it left off, and none stays longer than 10 s (julix#228, julix#231, julix#233).

## 0.4.1

12 December 2026. Tested on Paperboat 0.7.0. (0.4.0 was tagged but never published; 0.4.1 has all of it.)

- **Screenshot and annotate** (julix#183): {kbd}`Alt S`, or {menu}`View > Screenshot and annotate…`, captures the window, a panel or a region, light, dark or both; mark it up, then **Copy** it or **Save…** it into the folder's `screenshots/` with a scene file Shots can take again. See [Take and annotate a screenshot](guides/take-a-screenshot.md).
- **{kbd}`F1` opens these docs** on a panel or a dialog, at the section of what has the focus, and a notification's **Learn more** opens its entry in [Messages](reference/messages.md); in the script's text and the Console's line, {kbd}`F1` still opens Julia's docs (julix#171). See [Interface](reference/interface.md).
- **Reveal in Files** in a tab's menu shows the script in the tree, and **Open in browser** in the menu of a `.html` file shows the page in your browser, with a bar above its source (julix#220). See [Interface](reference/interface.md).
- {menu}`Files > Open in Articula, Simplicial or Malachite` opens the file there, as a click on it does; it was greyed.
- **A narrow window**: the bar's keys show their icons only, and the menus fold into one key (julix#169).
- **A window whose server another took the place of** says so (julix#167); **Julix stopped** has its own section in the docs (julix#178).
- **Opening a Julix example from Malachite** also works when Julix last ran on another folder (julix#184).
- The commands and keys of every app's menus (**File**, **Edit**, **View**…) are in the reference (julix#203).

## 0.3.0

8 December 2026. Tested on Paperboat 0.5.0.

- **Scripts write into the folder you opened** (julix#158): `save("figure.svg", fig)` lands beside the script, also when the session runs in a container. Examples stay read-only. See [Write results into your folder](guides/write-files.md).
- **The Figure panel's Save** (julix#162): SVG or PNG, through the system's save dialog in a Paperboat window. See [Save a figure](guides/save-a-figure.md).
- **Narrow windows** (julix#164, #165): the script keeps 320 px; Files, the Figure and the Workspace fold to their slim bars when they don't fit, and come back as they were. See [Arrange the panels](guides/arrange-the-window.md).
- **How to install JulixPlot yourself**, in {menu}`Settings > Julix` (julix#163).

## 0.2.0

8 December 2026. Needs Paperboat 0.4.0.

- **Packages, as Paperboat installs them**: a Julia package installed anywhere is ready in the open session, with no restart. **Make a package from these…** for `.jl` files chosen in Files, and the examples of packages in {kbd}`Ctrl K`, with the offer to install. See [Use a Julia package](guides/use-a-package.md) and [Make a package from your scripts](guides/make-a-package.md).
- **JulixPlot through Paperboat**: a folder's first session installs it from the `julixplot` package when the indexes have one, else pins JulixPlot at v0.2.0.
- **Undo history and a trash**: scripts keep their own undo, Files' steps undo, and deleted files go to the trash. **Preview tabs**: a click in Files looks, a double click or an edit keeps. See [Rename, move and undo in Files](guides/manage-files.md).
- **Focus mode**, {kbd}`Ctrl Shift F`.
- **Run keys as in the other apps**: {kbd}`Ctrl Enter` runs a cell, {kbd}`Ctrl Shift Enter` or {kbd}`F5` the script, {kbd}`Shift Enter` the line or the selection.
- Fixes: About says Julix's own version; `\pi` {kbd}`Tab` completes; JulixPlot no longer shows an error in every new folder.

## 0.1.1 to 0.1.7

1 to 3 December 2026.

- 0.1.7: the interface in the body face; the Figure panel slides.
- 0.1.6: Schibsted Grotesk for the interface, IBM Plex Mono for code.
- 0.1.5: a press on a Files menu item runs it.
- 0.1.4: **the run controls**: the runner and the debugger's keys in the script's bottom edge (julix#96).
- 0.1.3: the Files key in the well, **Switch app…** ({kbd}`Alt A`), and back through a morph.
- 0.1.2: Settings in every app's `settings.json`, live; `julix.toml` moved once.
- 0.1.1: other apps' files open in their app, in this window (a morph) or a new one.

## 0.1.0

30 November 2026. The first stable release: a Julia workbench.

- **Running**: a file, a cell (`##`) or a line, in a Julia session that starts as the folder opens.
- **Results**: the variables in the Workspace, JulixPlot figures you can turn and export, and a console that stays a REPL.
- **Debugging**: breakpoints, stepping and the call stack.
- `clear()` empties the session mid-script, and `clc()` clears the console.
- **Paperboat**: it opens a hub's `.jl` files from Malachite, and shares its variables with Simplicial.
