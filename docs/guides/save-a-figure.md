# Save a figure

Save the figure shown as an SVG or PNG file (from 0.3.0).

1. Show the figure in the **Figure** panel.
2. Click the **Save** key at the right of the panel's head.
3. Choose where, and the name. The dialog opens in the folder you opened, with a name such as `main-figure-2.svg`. Give the name `.svg` or `.png` for the format.

A notification says where it was saved, for example *Saved main-figure-2.svg*.

## Variations

- **A JulixPlot figure** saves as SVG or PNG, drawn by JulixPlot as the script drew it, not with your pan or zoom. The session keeps the 20 newest figures for this, up to 512 MB together; a larger one saves as PNG. An older one, or one from before a restart, saves as PNG only, as the panel draws it, and the notification says why. Run the script again to save it as SVG.
- **An image figure** saves as it came: an SVG as SVG, a PNG as PNG.
- **A name with no extension** gets the first format offered.
- **An example's figure** saves too: Julix writes the file, not your code. The dialog opens in your Documents folder.
- **In a browser** (not a Paperboat window), you type the whole path instead of a dialog.
- **From your code:** `save("figure.svg", fig)` writes the file beside the script. See [Write results into your folder](write-files.md).

## If it doesn't work

- [Not saved as SVG](../reference/messages.md#julix.msg.figure-format-refused): the figure doesn't save in that format.
- [Only the newest figures save as SVG](../reference/messages.md#julix.msg.figure-svg-not-kept): the figure is older than the ones the session keeps; run the script again, or save the PNG.
