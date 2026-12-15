# Try an expression in the console

Ask the session something without changing a script.

1. Click the line at the bottom of the **Console**, after `julia>`. {kbd}`Ctrl J` shows the **Console** when it is hidden.
2. Type an expression, such as `K̂ / τ̂`, and press {kbd}`Enter`.

The expression runs in the folder's session, with every variable your scripts made, and the **Console** shows its value. What it defines is in the session for the next run.

## Variations

- {kbd}`Up` and {kbd}`Down` go through what you typed before (the last 200 lines).
- {kbd}`Tab` completes the name before the cursor and turns a LaTeX name into its symbol: `\pi` then {kbd}`Tab` gives `π`. With several matches, what they all start with goes in, and the rest are listed under the line.
- {kbd}`Ctrl C` on the line stops what is running, when nothing is selected.
- A figure the expression shows opens in the **Figure** panel; **→ figure** in the **Console** shows it again.
- `clc()` clears the **Console**.

## If it doesn't work

- {kbd}`Tab` shows *completions need the session: run something first*: Julia hasn't started yet. Wait for it, or run something.
