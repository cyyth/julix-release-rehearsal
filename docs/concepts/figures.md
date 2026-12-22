# Figures

A figure is anything your code shows as a picture. Julix keeps each one under the run that drew it, and shows it in the **Figure** panel.

## What it is

Julix turns every display your code makes into a figure, from `display(x)`, from a run's last value, or from a plotting package:

- a **JulixPlot figure** (Julix's own plotting package, which comes with Julix): drawn in the window, live, with 2D axes you pan and zoom and 3D axes you orbit;
- an **image figure**, anything shown as SVG or PNG: Plots.jl, CairoMakie, or a type of your own that draws itself as SVG.

Figures are numbered within their run. Nothing opens in a window of its own: the **Figure** panel shows one figure, the newest of the last run by default, and the **Workspace**'s **Figures** tab lists every run's figures, the newest run first.

## Why it works this way

A script that draws twenty plots would fill the screen with twenty windows. Keeping figures by run lets you compare the last run with the one before, and close a run's figures in one go. JulixPlot sends a description of the figure, not a picture, so the window draws it sharp at any size and you can move around in it.

## What it means for you

- **Pan, zoom or orbit changes only the view.** **Reset view** goes back to the view the script drew.
- **Figures are kept on disk**, in the folder's `.julix/figures/` (in a hub, `.paperboat/julix/figures/`), and come back when the folder opens again.
- **Saving keeps the script's view.** A JulixPlot figure saves as SVG or PNG drawn by JulixPlot as the script drew it, while the session still holds it: the 20 newest, up to 512 MB together. An older one, or one from before a restart, saves as PNG, as the panel draws it. An image figure saves as it came. See [Save a figure](../guides/save-a-figure.md).
- **Your code can save figures too**, with `save("figure.svg", fig)`: the file lands in your folder.

## Related

- [Look at a figure](../guides/look-at-a-figure.md)
- [Save a figure](../guides/save-a-figure.md)
