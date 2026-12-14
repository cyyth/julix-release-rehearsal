# Write results into your folder

Have a script save a figure, a CSV or any file into the folder you opened (from 0.3.0, with Paperboat 0.5.0).

1. In the script, write the file by a plain name, or a path relative to the script:

   ```julia
   using JulixPlot
   save("figure.svg", fig)
   write("results.csv", csv)
   ```

2. Run the script.

The file appears beside the script, in **Files**, and it is yours: written as you, not as the container. Code runs in its file's folder, so a plain name means that folder.

## Variations

- **A subfolder:** `mkpath("out")` first, then `"out/results.csv"`.
- **In an example** nothing is written into the example: the run goes on in a copy Julia makes in its own temporary folder, and a write into the example by its whole path fails. Copy the example first: [Open an example](open-an-example.md).
