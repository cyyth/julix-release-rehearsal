Examples
========

An example is a folder of scripts that comes with Paperboat or with a package. Julix opens it where it is, read-only:
you run it as it is, and copy it to change it.

What it is
----------

Paperboat lists the examples of every app (``paperboat example list --app julix``). Julix's own come with
Paperboat; a package can bring more. Opening one opens its folder where it lies, in a new window, with a line at the
top that says it is read-only and offers to copy it. The examples of packages you don't have yet are listed too, and
opening one offers to install its package first.

In an example the editor keys you chose, Standard, Vim or Helix, still move and select: motions, visual mode, search,
yank (copy) and scrolling all work. A key that would change the text (insert, delete, change, paste, undo, redo)
changes nothing and says so in a short hint, *Read-only: save a copy to edit*.

Why it works this way
---------------------

An example is the same for everyone, and the next update replaces it. Running it in place shows what it does with
nothing to set up; changing it needs a copy that is yours, which an update leaves alone.

What it means for you
---------------------

- **An example takes no change.** The editor takes no typing; New script, New folder, Rename, Duplicate, Move to
  trash, dragging files and Save are off.
- **Running it writes nothing into it.** It runs in a copy Julia makes in its own temporary folder, so what it writes
  (its ``out/`` folder) stays there, and its figures are kept outside the example. Code that writes into the example by
  its whole path fails with an error that says it is read-only.
- **Its figures still save**: Julix writes the file, not your code. The save dialog opens in your Documents folder.
- **Save as…** saves a copy of a script somewhere else.
- **An example isn't remembered.** It is never added to the recent list, and an example hub is not listed with your
  hubs.

Related
-------

- :doc:`../guides/open-an-example`
- :doc:`folder-and-session`
