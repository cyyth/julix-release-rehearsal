Interface
=========

Every part of the Julix window, in the order you see it, then every dialog. Press :kbd:`F1` with the focus in a
panel or dialog to open its section here.

F1
--

:kbd:`F1` opens help for where you are:

- **On a panel or a dialog** (the focus in **Files**, the **Console**, **Settings**, the command search…), it opens that
  part's section on this page, in the docs of the Julix version you run (``next`` for a build that isn't a release).
  A notification's **Learn more** opens its entry in :doc:`messages` the same way. This is from 0.4.1: in Julix
  0.3.0, :kbd:`F1` always opens Julia's docs.
- **In the script's text or the Console's line**, or with nothing focused, it opens **Help** with Julia's docs: see
  `Help`_.

**Help › Julia's docs** opens **Help** from anywhere.

The bar
-------

Across the top, left to right:

- **The menu bar**: **File**, **Edit**, **View**, **Kernel** and **Help**. **Kernel** holds the runs and the session:
  run the script or a cell, debug, the run controls, interrupt, restart, and the runtimes. In a narrow window the
  menus fold into one key, and the bar's keys show their icons only (from 0.4.1).
- **The well**: the folder or hub Julix works in. Its **Files** key shows **Files** with the focus in it
  (:kbd:`Ctrl Shift E`); its menu opens another folder or recent one, connects to a hub, or closes the folder.
- **The runtimes key**: the folder's Julia session, its version and what it runs now, with **Interrupt** and
  **Restart**. It says which runtime it is, and that packages are managed in the Launcher.
- **The notifications**: what Julix told you, newest first.
- **The panels key**: shows or hides **Files**, the **Figure**, the **Console** and the **Workspace**.

The bar, the well and the notifications are the same in every Paperboat app; see
:pb:`the bar <paperboat/reference/interface#the-bar>` in Paperboat's docs.

Start
-----

.. help-id:: julix.page.start

What the window shows with no folder open: **Open folder…**, **Open file…**, **New script**, **Connect to a hub…**
(with Malachite installed), and the folders, hubs and scripts you opened lately. Drop a folder or a script on it to
open it. The Start page is the same in every Paperboat app; see :pb:`the Start page <paperboat/reference/interface#start>`.

.. figure:: ../_static/shots/julix-interface-start-light.webp
   :class: only-light
   :alt: The Start page's left column: Open folder…, Open file…, New script, and the place to drop a folder or a file.

.. figure:: ../_static/shots/julix-interface-start-dark.webp
   :class: only-dark
   :alt: The Start page's left column: Open folder…, Open file…, New script, and the place to drop a folder or a file.

Files
-----

.. help-id:: julix.panel.files

The folder's files, as a tree; the count of files beside its name.

- **The head's keys**: **New script** (:kbd:`Ctrl N`), **New folder**, **Collapse all** (closes every folder, from
  0.4.2), **⋯** (undo and redo the last step, and **Trash**), and the key that hides the panel (:kbd:`Ctrl B`).
- **A click** on a script opens it in the preview tab; a double click keeps it open.
- **A row's menu** (right click): for a script, **Open**, **Open to the side**, **Run** (:kbd:`F5`), **Rename…**
  (:kbd:`F2`), **Duplicate**, **Copy path**, **Reveal in file manager**, **Make a package from these…** and **Move to
  trash** (:kbd:`Del`); for a folder, **New script here**, **New folder here**, **Rename…**, **Copy path**, **Reveal
  in file manager** and **Move to trash**. For a file another app opens (a ``.mo``, ``.pst``, ``.psf`` or ``.md``),
  the menu also has **Open in** and that app: it opens the file there, as a click on it does. For a web page (a
  ``.html`` or ``.htm``), the menu also has **Open in browser** (from 0.4.1).
- **Choosing several:** :kbd:`Ctrl` click, :kbd:`Shift` click, :kbd:`Shift Up`, :kbd:`Shift Down`, :kbd:`Ctrl
  Space`, :kbd:`Ctrl A`; :kbd:`Escape` lets them go.
- **The foot**: the folder's path, or *history kept by Malachite* in a hub.

In an example, the tree only opens files and copies paths, and its head has **Collapse all** and the key that hides
the panel. Undo, the trash and choosing several are the same in
every app; see :pb:`Files <paperboat/reference/interface#files>`.

Script
------

.. help-id:: julix.panel.script

The open scripts and the editor.

- **The tabs**: one per open script. A preview tab, its name in italic, shows a script you only looked at; the next
  one takes its place. Typing, a run, a double click, **Pin** or **Keep open** keeps it. Up to twelve kept tabs stay
  open. A running script's tab shows a spinner; an unsaved one, a dot. A tab's menu has **Close**, **Close others**,
  **Close to the right**, **Close saved**, **Close all**, **Pin**, **Keep open**, **Reveal in Files** (from 0.4.1: shows the script in the tree, opening the folders down to it) and
  the file's menu.
- **Run cell**, at the right of the tabs: runs the cell at the cursor (:kbd:`Ctrl Enter`).
- **The editor**: Julia with its colours, completion and lint from the session. A rule marks each ``##`` line; the
  cell at the cursor is tinted. The lines a run takes are outlined, with a spinner. After a run, a line that assigned
  a value shows it at its right end; **→ figure** shows the figure it drew. Left of the line numbers, the breakpoints;
  an arrow marks the line a debug run waits at.
- **The foot**: the line, the column and the cell (*cell 3 of 10*), and the run keys.

Each script keeps its own undo, cursor and scroll while another shows. What you type is saved once you pause. A
script changed on disk while it is open comes in as one more step that :kbd:`Ctrl Z` takes back. Preview tabs are
the same in every app; see :pb:`preview tabs <paperboat/reference/interface#preview-tabs>`.

Figure
------

.. help-id:: julix.panel.figure

The figure shown, beside the script; its head names the figure and its script.

- **Reset view** (a JulixPlot figure): back to the view the script drew.
- **Save the figure…**: as SVG or PNG (from 0.3.0). See :doc:`../guides/save-a-figure`.
- **The figure**: a JulixPlot figure drawn live (2D axes: drag pans, scroll zooms, :kbd:`Ctrl` drag zooms to a box,
  double-click goes back; 3D axes: drag orbits); an SVG or PNG as an image.

Drag the edge beside the script to resize it. :kbd:`Ctrl Alt F` hides or shows it.

Board
-----

.. help-id:: julix.panel.board

The Board used last in place of the script, the Figure pane and the Console: the **Board** key at the top right, or
:kbd:`Alt B`; again, back to them as they were.

Run controls
------------

.. help-id:: julix.panel.run-notch

The notch at the bottom edge of the script. At rest it shows the session: **Run**, a run's time while it goes,
*starting* or *precompiling* while Julia starts, the last run's time with ✓, where a stopped run stopped, or the
line of an error in red. It opens when you point at it, when a script's run starts, with :kbd:`Ctrl .` or
**Kernel › Run controls**:

- **Run** and the script's name (:kbd:`F5`), **Run cell** (:kbd:`Ctrl Enter`);
- **Interrupt**, **Restart the Julia session**;
- the runtime, ``julia`` and its version: a click opens the Launcher's **Runtimes**;
- the last run's time, or its error: a click goes to the line.

While a debug run goes: **Continue** (or **Pause**), **Step over**, **Step in**, **Step out**, **Stop debugging**, and
the line it waits at with its function.

Console
-------

.. help-id:: julix.panel.console

What every run printed, returned, drew and threw, in order, with a line for Julia at the bottom.

- Each run starts with what ran: ``run main.jl``, ``run main.jl, cell at line 15``, or the expression after
  ``julia>``. Errors show in red, with the trace in your files. **→ figure** shows a figure.
- **The line**: :kbd:`Enter` runs, :kbd:`Up` and :kbd:`Down` recall, :kbd:`Tab` completes (``\pi`` :kbd:`Tab` is
  ``π``), :kbd:`Ctrl C` interrupts, :kbd:`F1` opens Julia's docs (`Help`_), as in the script.

The head counts the runs. :kbd:`Ctrl J` hides or shows it; hidden, it keeps its head.

Workspace
---------

.. help-id:: julix.panel.workspace

The session, at the right: its head names the runtime, ``julia 1.11.9``. Three tabs:

- **Variables**: every variable of the session with its type and value, **Filter variables** above. A row opens to
  its value, a plot of a vector or a heatmap of a matrix, **Open…** and **Copy value**; a double click opens the
  editor, which changes numbers in the session.
- **Debug**: **Start debugging**; while a run waits, the **Call stack**, the frame's **Locals**, **Watch** and every
  **Breakpoint** (on or off, its condition, remove).
- **Figures**: every run's figures, newest run first, with the script, the time and the count; **×** closes a run's
  figures.

:kbd:`Ctrl Alt B` hides or shows it.

Search (Ctrl K)
---------------

.. help-id:: julix.dialog.search

:kbd:`Ctrl K` searches the folder's files, the session's variables, the figures and every command, and runs the one
you choose. Its scopes are **All**, **Files**, **Variables**, **Figures**, **Commands** and **Help**. The examples
are here as **Open example:** commands. See :doc:`commands`, and the shared
:pb:`search <paperboat/reference/interface#search>`.

Settings
--------

.. help-id:: julix.dialog.settings

**File › Settings…** (:kbd:`Ctrl ,`): one window with its pages on the left, **General**, **Julix**, **Editor**,
**Hub** (in a hub) and **Shortcuts**. A change applies at once. See :doc:`settings`.

Help
----

.. help-id:: julix.dialog.help

Julia's docs, from the running session: type a name to find what the session can reach, and read its docstring.
It lists the keys Julix answers too. :kbd:`F1` in the script's text or the Console's line, or **Help › Julia's docs**,
opens it.

About Julix
-----------

.. help-id:: julix.dialog.about

**Help › About Julix**: Julix's version, Paperboat's, the Julia it runs, and the licences of what it includes.

Julix stopped
-------------

.. help-id:: julix.dialog.server-gone

The window's Julix stopped: nothing answers at its address now, or another server does, which knows nothing of what
the window shows. The window can't carry on, so it takes nothing else until you choose: **Reload** opens Julix again
there once it runs, and in a Paperboat window **Close window** closes it (from 0.4.1).

New script
----------

.. help-id:: julix.dialog.new-script

The name of the new script, in the folder or the folder chosen; ``.jl`` is added when you leave it out. With no folder
open, the whole path. See :doc:`../guides/new-script`.

New folder
----------

.. help-id:: julix.dialog.new-folder

The name of the new folder.

Rename
------

.. help-id:: julix.dialog.rename

The file's or folder's new path in the folder: change the name, or the path to move it.

Move a large folder
-------------------

.. help-id:: julix.dialog.move-folder

A drag of a folder that holds more than 100 files asks first, with how many it holds. **Move** moves it; undo brings
it back.

Trash
-----

.. help-id:: julix.dialog.trash

**Files › ⋯ › Trash**: what went to the trash, newest first, with where it was, when and which app. **Restore** puts
it back, as *name (restored)* when the name was taken since. **Delete forever** and **Empty trash** ask first. In a
folder it keeps things 30 days; in a hub, as long as the hub says. The trash is the same in every app; see
:pb:`the trash <paperboat/reference/interface#trash>`.

Save changes?
-------------

.. help-id:: julix.dialog.unsaved

Closing a script, its folder or its hub with typing not yet saved asks: **Save**, **Don't save** or **Cancel**.

Changed on disk
---------------

.. help-id:: julix.dialog.changed-on-disk

The open script was changed outside Julix (another editor, git, a script) while it has typing not yet saved.
**Load from disk** drops yours; **Keep mine** saves yours over it; **Not now** saves neither, and Julix asks again
when you save or run.

Open a file
-----------

.. help-id:: julix.dialog.open-file

**File › Open file…** in a folder, when you have hubs: a script on this computer, or one in a hub.

Open from the hub
-----------------

.. help-id:: julix.dialog.open-from-hub

**File › Open file…** in a hub: the hub's scripts, with when each changed and its size.

Save as, in the hub
-------------------

.. help-id:: julix.dialog.save-to-hub

**File › Save as…** in a hub: where in the hub, and the name (``-v2`` added by default).

Type a path
-----------

.. help-id:: julix.dialog.typed-path

In a browser, which has no file dialogs, Julix asks for the whole path instead: from ``/``, or ``~`` for your home
folder.

Connect to a hub
----------------

.. help-id:: julix.dialog.connect-hub

**File › Connect to a hub…**: the hubs on this computer, with how many scripts each holds, and **New hub**. Shown
with Malachite installed. See :pb:`hubs <paperboat/concepts/hubs>`.

New hub
-------

.. help-id:: julix.dialog.new-hub

The name of a new hub, which Julix then opens.

Switch app
----------

.. help-id:: julix.dialog.app-switcher

**View › Switch app…** (:kbd:`Alt A`): the apps running on this folder or hub, and its recent files. Choose one to
go there. See :pb:`Switch app <paperboat/reference/interface#switch-app>`.

Open an example of a package you don't have
-------------------------------------------

.. help-id:: julix.dialog.example-offer

Opening an example whose package you don't have: what the package adds, and **Install and open**.

Make a package from these
-------------------------

.. help-id:: julix.dialog.make-package

The files chosen, what each becomes, the package's **Name**, **Licence** and **Where**, and **Install it for me now**.
See :doc:`../guides/make-a-package`.

Breakpoint condition
--------------------

.. help-id:: julix.dialog.breakpoint-condition

**Stop when (Julia)**: Julia code, read in the frame each time the line comes; the debug run stops when it is true.

Screenshot
----------

**View › Screenshot and annotate…** (:kbd:`Alt S`): what to capture (**The window**, **A panel**, **A region**), the
**Theme** (**Light**, **Dark**, **Light and dark**), the **Size** (the window's, or the docs' 1440 × 900) and what to
**Leave out**; **Capture** (:kbd:`Enter`). Then the browser asks to share the tab. From 0.4.1. See
:doc:`../guides/take-a-screenshot`.

Screenshot and annotate
-----------------------

The capture over the dimmed window: the tools (**Select**, **Focus**, **Number**, **Letter**, **Arrow**, **Box**,
**Text**, **Redact**, **Crop**, **Undo**), the **Marks** list, and **New…**, **Retake**, **Copy**, **Save…** and
**Close**. **Save…** asks the **Name**, the **Format** (**WebP** or **PNG**) and whether to save the scene beside the
images, and writes them into the folder's ``screenshots/``. See :doc:`../guides/take-a-screenshot`, and
:pb:`Take and annotate a screenshot <paperboat/user/screenshots>` in Paperboat's docs for every tool.

Save the figure
---------------

.. help-id:: julix.dialog.save-figure

In a browser, the whole path to save the figure to; in a Paperboat window, the system's dialog. ``.svg`` or ``.png``
chooses the format. See :doc:`../guides/save-a-figure`.
