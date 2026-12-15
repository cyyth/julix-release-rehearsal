# With other apps

What Julix takes from the other Paperboat apps and gives to them. Each app's own side is in its docs.

## Any app's files

A file another app opens, such as a `.mo`, a `.psf` or a `.md`, opens in that app when you open it from **Files**: this window turns into the other app (a morph), or a new window opens, as {menu}`Settings > General > Open other apps' files` says. What you typed in the script is saved first. {kbd}`Alt A` ({menu}`View > Switch app…`) goes to the other apps working on the same folder or hub, and {kbd}`Alt Left` back to the app a morph came from. See [apps and sessions](pb:paperboat/technical/architecture#app-sessions) in Paperboat's docs.

## Malachite

**Julix works in a Malachite hub.** With Malachite installed, {menu}`File > Connect to a hub…` opens a hub, so the scripts sit beside the notes, data and results they belong to. The hub's history keeps the scripts' versions with the notes', and its trash is shared with Malachite. The hub's menu in the bar opens the same hub in Malachite.

**A note runs a script.** In Malachite, a note that embeds a script, `![[models/tank_step.jl]]`, shows it as a run card: it runs in the hub's own Julia session, from the script's folder as Julix runs it, and its output and figures stay under the card. That session is Malachite's, not Julix's: a card has what the script defines, not what Julix's session holds. A link to a `.jl` in a note opens it in Julix. See [Run a script in a note](pb:malachite/cells#run-cards) in Malachite's docs.

## Simplicial

**Julix's variables reach a running flow.** While Julix is open and a Simplicial station runs on this computer, the session's variables go to it after every run: numbers, booleans, one-line text, and real arrays as a matrix by its rows (a vector is a column), up to 4096 values; a larger array goes as its size only, so share a slice. In Simplicial they show under **From Julix** in the **Variables** card, and a block's setting can be bound to one; a variable the flow defines itself wins. They go when Julix closes or its session restarts. See [Use Julix variables](pb:simplicial/user_manual#variables) in Simplicial's docs.

## Articula

**A linear model in, a gain out.** Articula's {menu}`Export > Linear model` writes a model's A, B, C and D at an operating point as a Julia file, `<model folder>/out/<model>-lin.jl`: `include` it in a Julix script and design a controller from the matrices. Write the gain you find, `K`, to a `.toml` file (with Julia's `TOML`), and Articula's {menu}`Import > Linear model` adds it to the model as a block. See [Export a linear model](pb:articula/export#export) in Articula's docs.
