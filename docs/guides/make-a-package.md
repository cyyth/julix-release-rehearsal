# Make a package from your scripts

Turn `.jl` files into a Julia package that anyone with Paperboat can load with `using`.

1. Choose the files in **Files**: {kbd}`Ctrl` click adds a file, {kbd}`Shift` click takes every row from the last one pressed.
2. Right-click one of them and choose **Make a package from these…**. {kbd}`Ctrl K` has it too.
3. Check the dialog: each file and what takes it (`.jl`: *Julia package*), the package's **Name**, its **Licence**, and **Where** it goes. Leave **Install it for me now** on.
4. Click **Make package**.

A notification says it was made and installed, for example *mytools 0.1.0 made · in Pump study/packages/mytools · installed for you · 1 add-on*, with **Show in Packages** and **Save as .pbpkg…**. `using Mytools` now works in every folder.

## What it makes

- **A Julia package** named after yours, each part capitalised: `my-tools` is `MyTools`. It includes your files in their names' order and exports their top-level functions. Name files so that one that uses another's function comes after it: `1-types.jl`, `2-fit.jl`.
- **Each** `using` **in your files must be installed already**, or the install is refused, naming it.
- The files are copied, never moved. Folders are left out: choose the files in them.
- **In a hub** it goes into the hub's `packages/<name>`, and travels with the hub; otherwise into a folder you pick.

The dialog, its notifications and **Save as .pbpkg…** are the same in every Paperboat app; see [Make a package](pb:paperboat/user/tasks#make-a-package-from-your-own-files) in Paperboat's docs.

## If it doesn't work

- **Make a package from these…** is greyed in {kbd}`Ctrl K` until files are chosen in **Files**.
- *not installed*: the package was made, but the install refused it; the notification says why in Paperboat's words, and the package stays where it was made.
