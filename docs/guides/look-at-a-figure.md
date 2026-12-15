# Look at a figure

Find a figure your code drew, and move around in it.

1. Run code that draws one: the **Figure** panel opens on the last figure of the run.
2. In a JulixPlot figure with 2D axes: drag to pan, scroll to zoom, {kbd}`Ctrl` drag to zoom to a box, click to pin a reading, double-click to go back. With 3D axes: drag to orbit and scroll to zoom.
3. Click **Reset view** in the panel's head to go back to the view the script drew.

![A JulixPlot figure in the Figure panel: the step response and its fit, the residual, and the cost surface on 3D axes.](../shots/julix-look-at-a-figure-julixplot-light.webp)

## Variations

- **A figure from an earlier run:** the **Workspace**'s **Figures** tab lists every run that drew figures, the newest first, with its script, its time and how many; click a figure to show it. {kbd}`Ctrl K` lists them too.
- **From the script or the console:** **→ figure** at the end of a line, or in the **Console**, shows the figure that line or run drew.
- **Close a run's figures:** the **×** on the run's line in the **Figures** tab.
- **More room:** drag the edge between the script and the **Figure** panel. {kbd}`Ctrl Alt F` hides or shows the panel.
- **An image figure** (SVG or PNG from Plots.jl, CairoMakie or your own type) shows as it came, without panning.

## Related

- [Save a figure](save-a-figure.md)
- [Figures](../concepts/figures.md)
