# Split a script into cells

Cut a long script into pieces you run one at a time.

1. Put the cursor where a new piece should start.
2. Type `##` at the start of a line, a space, and a title: `## Fit the model`.

A thin rule appears above the line, and the cell the cursor is in is tinted. The editor's foot says which cell the cursor is in, *cell 2 of 5*. {kbd}`Ctrl Enter` now runs only that cell.

## Variations

- **Lines before the first** `##` are a cell of their own.
- **A comment that isn't a cell:** `#` or `###`. Only a line that starts with `##` and a space (or `##` alone) opens a cell.

## Related

- [Cells and runs](../concepts/cells-and-runs.md)
- [Run a script, a cell or a line](run-code.md)
