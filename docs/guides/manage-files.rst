Rename, move and undo in Files
==============================

Tidy the folder from **Files**, and take a step back when you need to.

1. Right-click a file or folder in **Files** for its menu, or select it and use a key: :kbd:`F2` renames,
   :kbd:`Del` moves it to the trash. Drag a row onto a folder to move it.
2. To undo, press :kbd:`Ctrl Z` while **Files** has the focus, or click **Undo** in the notification.

Each step says what it did in a notification, with **Undo**. A script open in a tab follows its rename, and what you
typed in it is saved first.

Variations
----------

- **Redo:** :kbd:`Ctrl Shift Z` in **Files**. **Edit › Undo** names the step (*Undo rename of fit.jl*) while **Files**
  has the focus; in the script, it is the script's own undo.
- **Duplicate**, **Copy path** and **Reveal in file manager** are in a row's menu.
- **Find your way in deep folders** (from 0.4.2): :kbd:`Left` and :kbd:`Backspace` go up to the folder above (only
  :kbd:`Del` deletes; :kbd:`Backspace` no longer does). Folders start closed but the open script's, the ones you open
  are kept for this folder or hub, and **Collapse all** at the top of **Files** closes them. Deep down, a band over
  the tree names the folders above; click one to go up to it. From 0.4.3, a script you open any other way (a recent
  file, the search, an error's line) is shown in the tree too, and a renamed folder stays open.
- **Bring back a file from the trash:** **⋯ › Trash** at the top of **Files** lists what went there; **Restore** puts
  it back. In a folder, the trash keeps things 30 days, in ``.julix/trash/``; in a hub, it is the hub's own trash,
  shared with Malachite.
- **A folder of more than 100 files** asks before a drag moves it.

Undo in Files, the trash and choosing several files are the same in every Paperboat app; see
:pb:`Files <paperboat/reference/interface#files>` in Paperboat's docs.

If it doesn't work
------------------

- An undo that would overwrite something says why and changes nothing, for example *d.jl is there now · nothing
  changed*.
- In an example, Files takes no change: copy it first.
