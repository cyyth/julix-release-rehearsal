# Getting started

In this tutorial you install Julix, copy one of its examples into a folder of yours, run it, and change one cell. It takes about fifteen minutes, most of it Julia starting the first time.

You need Paperboat 0.5.0 or later, installed with podman or docker (Julia runs in a container), and a folder of your own to work in, such as `~/work`. In this guide, {kbd}`Ctrl` is {kbd}`Cmd` on a Mac.

## What you make

The 02 Notebook example measures a tank's level after a step, fits a gain and a time constant to it, and draws the fit. At the end you have your own copy of it, run, with one figure you changed.

![The Julix window after a run of main.jl: Files at the left, the script in the middle with the Figure beside it, the Console below, the Workspace at the right with the variables.](shots/julix-getting-started-window-light.webp)

1. **The menu bar**: File, Edit, View, Kernel and Help.
2. **The folder's well**: the folder Julix works in. Its menu opens another folder or closes this one.
3. **Files**: the scripts and files of the folder.
4. **The script**: the open scripts as tabs, **Run cell**, and the code. A line that starts with `##` opens a cell; the cell the cursor is in is tinted.
5. **The Figure**: the figure shown, with its **Save** key.
6. **The run controls**: Run, Run cell, Interrupt and Restart, and how the last run went. They open when you point at them, or with {kbd}`Ctrl .`.
7. **The Console**: what each run printed, and a line for Julia expressions.
8. **The Workspace**: the session's variables, the debugger and every figure, by run.
9. **The runtimes key, the notifications and the panels key**: the Julia session, what Julix told you, and which panels show.

[Interface](reference/interface.md) describes every part.

## 1. Install Julix

Install it from the Launcher's **Apps** page, or in a terminal:

```sh
paperboat app install julix
```

Installing Julix pulls the Julia runtime too.

## 2. Open Julix

Open it from the Launcher's **Apps** page, or with `paperboat app open julix`. With no folder, the window opens on the **Start** page.

## 3. Open the example

Press {kbd}`Ctrl K`, type `example`, and choose **Open example: 02 Notebook**.

The example opens where it is, in a new window. A line at the top says *This example is read-only. Copy it to make changes.*

## 4. Copy it into your folder

Click **Copy to a folder…** on that line and choose your folder, `~/work`.

The copy, `~/work/02-notebook`, opens in its own window. It is yours: you can change it, and what it writes lands in it. The **Console** says *Julia is starting*. The first time, Julia gets the folder's packages ready and loads JulixPlot, Julix's figures, which takes a few minutes; later starts take seconds. A run you start meanwhile waits.

## 5. Run the script

Click `main.jl` in **Files**, then press {kbd}`F5`.

The script runs from top to bottom. The **Console** shows what it prints, the **Workspace** lists the variables it made (`K̂` and `τ̂`, the fitted gain and time constant, among them), and a value appears at the right end of each line that assigned one. The two figures the script draws with `display` appear in the **Figure** panel; the last one shows.

## 6. Run one cell

Scroll to the cell that starts with `## The fit, as a figure`, click in it, and press {kbd}`Ctrl Enter`.

Only that cell runs. Its last value, a line that draws itself as SVG, becomes a figure, and the **Figure** panel shows the fit with `K` and `τ` in its title.

## 7. Change it and run it again

In the next cell, `## display() makes a figure too`, change `20.0` to `40.0`, then press {kbd}`Ctrl Enter` with the cursor in that cell.

Julix saves the script as you pause typing. The cell runs with your change and draws two new figures; the last, titled τ = 40.0 s, shows. The figures of every run stay in the **Workspace**'s **Figures** tab.

## What you made

You have a copy of the example in your own folder, a session that holds its variables, and figures from three runs.

- [Cells and runs](concepts/cells-and-runs.md): what a cell is, and what each run keeps.
- [Look at a figure](guides/look-at-a-figure.md): pan, zoom and save the figures your code draws.
