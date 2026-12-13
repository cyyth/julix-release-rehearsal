Formats
=======

The files Julix reads and writes.

``.jl``, a Julia script
   Plain Julia, UTF-8. A line that starts with ``##`` and a space, or ``##`` alone, opens a cell; the text after it is
   the cell's title. Julix opens other text files in the editor too; an image it doesn't edit.
   A web page, ``.html`` or ``.htm``, shows its source with a bar above it; **Open in browser** (from 0.4.1) shows the
   page itself in your browser, served from the folder, so its links and images work.

``Project.toml`` and ``Manifest.toml``
   Julia's own project files, in the folder's top: the folder is the Julia project. Julix reads them before the
   folder's first session, and may add JulixPlot to ``Project.toml`` (see :doc:`../guides/use-a-package`).

Figures you save
   ``.svg`` or ``.png``, from the **Figure** panel's **Save**, named ``<script>-figure-<n>`` by default.

``.julix/``
   What Julix keeps in a folder, which you can delete:

   - ``figures/<run>/``: each run's figures, ``<n>.svg``, ``<n>.png``, or ``<n>.json`` for a JulixPlot figure with
     its preview ``<n>.thumb.png``, and ``run.json``, the run's record;
   - ``trash/``: what went to the trash, kept 30 days.

   In a hub, the trash is the hub's, in ``.malachite/trash/``. An example's figures are kept outside it, in a
   temporary folder.

``.pbpkg``
   A package in one file, from **Save as .pbpkg…** after **Make a package from these…**:
   :pb:`the .pbpkg format <paperboat/reference/formats#pbpkg>`.

``settings.json`` and ``recent.json``
   Every app's settings and recent list, in Paperboat's folder: :pb:`settings.json and recent.json <paperboat/reference/formats#settings-json>`.
