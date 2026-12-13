Take and annotate a screenshot
==============================

Take a screenshot of the Julix window, mark it up, and copy it or save it into your folder (from 0.4.1).

1. Press :kbd:`Alt S` (:kbd:`Option S` on a Mac), or choose **View › Screenshot and annotate…**. :kbd:`Ctrl K` has
   it too.
2. Choose what to capture: **The window**, **A panel** or **A region**; the theme, **Light**, **Dark** or **Light and
   dark**; and the size, the window's own or the docs' 1440 × 900. Click **Capture** (:kbd:`Enter`).
3. Allow the browser to share the tab. It asks at each capture.
4. In the annotate window, pick a tool and click a part of the window: **Select** :kbd:`V`, **Focus** :kbd:`F`,
   **Number** :kbd:`N`, **Letter** :kbd:`L`, **Arrow** :kbd:`A`, **Box** :kbd:`B`, **Text** :kbd:`T`, **Redact**
   :kbd:`R`, **Crop** :kbd:`C`; :kbd:`Ctrl Z` undoes.
5. Click **Copy** (:kbd:`Ctrl C`) to put it on the clipboard, or **Save…** (:kbd:`Ctrl S`), give it a name, and click
   **Save**.

A notification says what was saved, for example *Saved 3 files in screenshots/*. **Files** shows them in the folder's
``screenshots/``: ``<name>-light.webp``, ``<name>-dark.webp`` and ``<name>.scene.toml``.

Variations
----------

- **Straight to the clipboard**: **View › Screenshot the window to the clipboard** takes the window as it is, with no
  dialog and no marks.
- **Again, with the same marks**: **Retake** in the annotate window, or **View › Retake the last screenshot**, captures
  the window again and puts each mark back on its part. :kbd:`Alt S` again captures with the same choices, without
  asking.
- **With Helix keys** (**File › Settings… › Editor › Keys**), :kbd:`Alt S` in the script is Helix's own key: use
  :kbd:`Ctrl K`, or press :kbd:`Alt S` with the focus outside the script.
- **In a Paperboat window** the Launcher opened, there is no browser prompt.
- **Retaken without a window**: the scene file is what ``shots run screenshots/<name>.scene.toml`` reads to take the
  same screenshot again, headless.

The dialog, the annotate window and the scene file are the same in every Paperboat app; see
:pb:`Take and annotate a screenshot <paperboat/user/screenshots>` in Paperboat's docs.

If it doesn't work
------------------

- **Save…** is greyed with no folder open, and in an example, which is read-only: copy the example to a folder of
  yours first. **Copy** still works.
- *The browser didn't share the window*: you didn't allow it. **Try again** asks again.
- **Save…** is greyed after **Retake** while a mark waits for a part it can't find: in the marks list, choose **Put it
  on a part…**, **Keep it where it was** or **Delete**.
