Commands
========

The commands of Julix's menus and of the command search, :kbd:`Ctrl K`, and the ``paperboat`` commands for Julix.

.. pb-reference:: commands

**View** also has the screenshot commands, the same in every app: **Screenshot and annotate…** (:kbd:`Alt S`),
**Screenshot the window to the clipboard** and **Retake the last screenshot** (from 0.4.1). See
:doc:`../guides/take-a-screenshot`.

In the command search only
--------------------------

- **Open example:** *name*: opens an example, one per example. Those of packages you don't have are listed under
  **Examples in packages to install**.
- **Keep open**: the shown preview tab becomes a kept one.
- **Show** or **Hide** each panel, and **Theme:** Light, Dark or System.

In a terminal
-------------

.. list-table::
   :header-rows: 1

   * - Command
     - Does
   * - ``paperboat app install julix``
     - Installs Julix and the Julia runtime.
   * - ``paperboat app open julix [<folder>]``
     - Starts Julix if needed and opens its window, on the folder, or on the Start page.
   * - ``paperboat app stop julix``
     - Stops Julix.
   * - ``paperboat example list --app julix``
     - Lists Julix's examples (``--index``: those of packages you don't have too).
   * - ``paperboat example open <example>``
     - Opens an example where it is.
   * - ``paperboat example copy <example> --to <folder>``
     - Copies an example into a folder of yours.

Every ``paperboat`` command is in :pb:`the command line reference <paperboat/reference/command-line>` in Paperboat's docs.
