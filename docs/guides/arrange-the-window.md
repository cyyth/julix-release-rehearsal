# Arrange the panels

Show the panels you need and give the script the room.

1. Press a panel's key to hide or show it: {kbd}`Ctrl B` **Files**, {kbd}`Ctrl Alt F` the **Figure**, {kbd}`Ctrl J` the **Console**, {kbd}`Ctrl Alt B` the **Workspace**. The **View** menu and the panels key at the right of the bar do the same.
2. Drag the edge between the script and the **Figure** to share the width.

A hidden side panel keeps a slim bar with its name; click it to show the panel again.

## Variations

- **Focus mode** (from 0.2.0): {kbd}`Ctrl Shift F`, or {menu}`View > Focus mode`, folds **Files**, the **Figure**, the **Console** and the **Workspace**, and the script takes the window. The same key opens them again as they were, sizes included; opening each by hand ends it too. The key works in the script as well, with Standard, Vim and Helix keys, and {kbd}`Escape` doesn't leave it.
- **A narrow window** (from 0.3.0): the script keeps at least 320 px. When the window is too narrow for every open panel beside it, the side panels fold to their slim bars, the **Figure** kept longest, then **Files**, then the **Workspace**; a panel you open again counts as the last opened and is kept first. A folded panel opened again takes its place if it fits, folding the others, and otherwise lies over the script; a click in the script or {kbd}`Escape` folds it again. Widen the window and the panels come back as you left them.
- **Show Files and put the focus in it:** {kbd}`Ctrl Shift E`.

Which panels show is kept for the next time Julix opens in this browser.
