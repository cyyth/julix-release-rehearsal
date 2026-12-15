# Run a script, a cell or a line

Send code to the folder's Julia session.

1. Open the script and put the cursor where you want to run.

2. Press the key for what to run:

   - {kbd}`F5`, or {kbd}`Ctrl Shift Enter`: the whole script, every cell.
   - {kbd}`Ctrl Enter`: the cell the cursor is in. **Run cell** above the script does the same.
   - {kbd}`Shift Enter`: the line, or the selection. The cursor moves on to the next line, as in a REPL.

The lines that run are outlined, with a spinner at the first. The **Console** shows what the run prints and its last value; each line that assigned a value shows it at its right end. When the run ends, the run controls at the bottom of the script say how long it took.

![The Console after a run of main.jl, and the run controls open below it: Run main.jl, Run cell, Interrupt, Restart, the Julia runtime and the last run's time.](../shots/julix-run-code-controls-light.webp)

## Variations

- **From Files:** right-click a `.jl` and choose **Run**.
- **From the menu:** {menu}`Kernel > Run the script`, {menu}`Kernel > Run cell`.
- **While Julia starts:** the run waits; the **Console** says *waiting for Julia to start*.
- **Several runs:** they queue and run one after the other.

## If it doesn't work

- **The run failed:** the run controls show the error in red with the line it came from; click it to go to the line. The **Console** shows the error and the trace in your files.
- **Run is off:** the open file isn't a `.jl` script.
- **Julia doesn't start:** the notification says why; see [Julia didn't start](../reference/messages.md#julix.msg.julia-not-started).
