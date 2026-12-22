# Formats

The files Julix reads and writes.

- **`.jl`, a Julia script**: Plain Julia, UTF-8. A line that starts with `##` and a space, or `##` alone, opens a cell; the text after it is the cell's title. Julix opens other text files in the editor too; an image it doesn't edit. A web page, `.html` or `.htm`, shows its source with a bar above it; **Open in browser** (from 0.4.1) shows the page itself in your browser, served from the folder, so its links and images work.
- **`Project.toml` and `Manifest.toml`**: Julia's own project files, in the folder's top: the folder is the Julia project. Julix reads them before the folder's first session, and may add JulixPlot to `Project.toml` (see [Use a Julia package](../guides/use-a-package.md)).
- **Figures you save**: `.svg` or `.png`, from the **Figure** panel's **Save**, named `<script>-figure-<n>` by default.
- **`.julix/`** (or **`.paperboat/julix/`** in a hub): What Julix keeps in a folder, which you can delete:

  - `boards/`: each Board (`<name>.toml`) and its pinned cards' copies (`<name>/<card>.json`);
  - `figures/<run>/`: each run's figures, `<n>.svg`, `<n>.png`, or `<n>.json` for a JulixPlot figure with its preview `<n>.thumb.png`, and `run.json`, the run's record;
  - `trash/`: what went to the trash, kept 30 days.

  In a hub, Julix keeps its files in `.paperboat/julix/`, and the trash is the hub's, in `.paperboat/trash/`. An example's figures are kept outside it, in a temporary folder.
- **`.pbpkg`**: A package in one file, from **Save as .pbpkg…** after **Make a package from these…**: [the .pbpkg format](pb:paperboat/technical/packages#making-a-package-package-new-and-package-pack).
- **`settings.json` and `recent.json`**: Every app's settings and recent list, in Paperboat's folder: [settings.json and recent.json](pb:paperboat/reference/formats#settings-json).
