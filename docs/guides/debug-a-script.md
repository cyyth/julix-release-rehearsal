# Debug a script

Stop a script at a line and look at its variables there.

1. Click just left of a line number, or put the cursor on the line and press {kbd}`F9`. A dot marks the breakpoint.
2. Press {kbd}`Ctrl F5`, or choose {menu}`Kernel > Debug` with the script's name.
3. When the run stops at the breakpoint, an arrow beside the line number marks it, the **Workspace** shows its **Debug** tab and the run controls show the step keys.
4. Step with the keys: {kbd}`F10` steps over, {kbd}`F11` into, {kbd}`Shift F11` out, {kbd}`F5` continues to the next breakpoint, {kbd}`Shift F5` stops.

The **Debug** tab shows the **Call stack**, each frame with its line; click a frame for its **Locals**, double-click it to go to its line. **Watch** reads the expressions you add there in the frame, each time the run stops.

![A debug run paused at a breakpoint in gauss\_newton: an arrow at line 27 of the script, the step keys in the run controls, and the Debug tab with the call stack and the frame's locals.](../shots/julix-debug-a-script-paused-light.webp)

## Variations

- **A condition:** right-click the breakpoint's dot and choose **Add condition…**, or type in its **condition** field in the **Debug** tab. The condition is Julia code, read in the frame each time the line comes; the run stops when it is true. A ring around the dot marks it.
- **Turn one off** without losing it: **Disable breakpoint** in its menu, or its box in the **Debug** tab. A hollow dot marks it.
- **Pause a running debug run:** {kbd}`F6`, or **Pause** in the run controls.
- **Change breakpoints while it runs:** the run takes them at once.
- **Start from the Debug tab:** **Start debugging** there runs the open script.

Breakpoints and watch expressions are kept in this browser, per file, until you remove them.

## If it doesn't work

- **Start debugging is off:** a debug run is already going, or the open file isn't a `.jl` script.
