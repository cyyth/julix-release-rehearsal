# Cells and runs

A script is plain Julia, split into cells by lines that start with `##`. A run sends a script, a cell, a line or a console expression to the session.

## What it is

A line that starts with `##` opens a cell; the cell runs to the line before the next `##`, or to the end. The lines before the first `##` are a cell too. The text after `##` is the cell's title. A `.jl` with cells is still an ordinary Julia file: Julia reads `##` as a comment, so it runs anywhere Julia does.

```julia
## Load the data          ← a cell: this line to the next ##
t = collect(range(0, 60; length = 200))

## Fit it                 ← the next cell
K̂, τ̂ = fit(t, h)
```

There are four kinds of run: the **script** (every cell, top to bottom), the **cell** at the cursor, the **line** or the selection, and an expression typed in the **console**. Runs queue: the session takes one at a time, in the order you started them.

## Why it works this way

Working through a problem is running a piece, looking at the result, changing it and running it again. Cells give the pieces names and borders without turning the file into a notebook format: the file stays the record, and the outputs stay in the window.

## What it means for you

- **Each run keeps its line numbers.** A cell run from line 40 reports an error at line 42 of the file, not of the cell, and the run controls take you there.
- **Each line shows what it made.** After a run, a line that assigns a name shows its value at the line's right end: a number, a sparkline for a vector, a small heatmap for a matrix, or **→ figure**. It goes once you change the line.
- **The script is saved before it runs**, and as you pause typing.
- **A run's last value is shown**, in the console, or as a figure when it draws itself as SVG or PNG.
- `clear()` and `clc()`, each on a line of its own at the start of the line, split a run: `clear()` empties the session (no variables) and the rest of the run goes on; `clc()` clears the console.

## Related

- [Split a script into cells](../guides/split-into-cells.md)
- [Run a script, a cell or a line](../guides/run-code.md)
- [Figures](figures.md)
