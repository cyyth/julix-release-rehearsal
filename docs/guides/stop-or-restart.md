# Stop a run or start Julia afresh

Stop code that runs too long, or throw away everything the session holds.

## Stop a run

1. Point at the run controls at the bottom of the script (or press {kbd}`Ctrl .`).
2. Click **Interrupt**.

The run stops with an `InterruptException`, and the run controls say where it stopped. The variables stay. Julia that doesn't answer within 3 seconds is restarted.

{kbd}`Ctrl C` in the **Console**, and {menu}`Kernel > Interrupt`, do the same.

## Start afresh

1. Click **Restart the Julia session** in the run controls, or choose {menu}`Kernel > Restart the Julia session`.

The session stops and a new one starts, with no variables. The runtimes key in the bar restarts it too.

## Variations

- **From a script:** `clear()` on a line of its own, at the start of the line, empties the session in the middle of a run: no variables are left, Julia keeps running, and the rest of the run goes on. `clear(:x)`, which would drop some names only, isn't there. A debug run doesn't stop at `clear()`.
- `clc()` on a line of its own clears the **Console**, earlier runs' output included.
- **After a package update:** the notification's **Restart session** restarts it so the new version loads.
