# Working on Julix's docs

For contributors: how Julix's docs stay right. The map of the code, with what each module owns and where to make a change, is [ARCHITECTURE.md](https://github.com/paperboatlab/julix/blob/main/ARCHITECTURE.md) in the repository.

## The docs are a Malachite hub

`docs/` is a Malachite hub (it has `.malachite/`): each page is a Markdown note, read in Malachite reader. Open the folder in Malachite to write in it, or edit the Markdown in any editor. The page's path is its address on the site: `guides/run-code.md` is `guides/run-code.html`.

- **The contents** come from the `toctree` blocks: `index.md` lists the chapters, and each folder's `index.md` lists its pages in reading order, one `[[link]]` a line. A new page goes into a toctree, or it is listed apart under Other pages, as this one is.
- **Links** between pages are Markdown links to the note, with a heading's id after `#` (`[Console](../reference/interface.md#console)`); a heading's id is its words in lower case, each run of other characters one `-`. A link into another app's docs is a `pb:` link: `[Files](pb:paperboat/reference/interface#files)`.
- **Keys** are the `kbd` role (``{kbd}`Ctrl K` ``), and menu or Settings paths the `menu` role with `>` between levels (``{menu}`File > Settings…` ``).
- **Julia code** is a `julia` fence.

`.malachite/reader.toml` gives the reader's title and icon; set it in Malachite ({menu}`Settings > Hub > Reader`) or with `paperboat hub config`, not by hand.

## Help ids and the docs export

Every panel, page and dialog has a help id (`client/help.ts`), every message an entry in the catalogue (`shared/messages.ts`). `npm run docs:export` writes them, the keys, the commands and the settings to `docs/export/`, which the docs read: [Shortcuts](../reference/shortcuts.md), [Commands](../reference/commands.md), [Settings](../reference/settings.md) and [Messages](../reference/messages.md) each hold a `reference` block (`reference keys`, `commands`, `settings`, `messages`) that the reader draws from it, so they never drift from the code. CI checks the export is current.

A page that documents a help id says so in its front matter: the id alone points at the page, `id#heading` at one of its sections, by the heading's id:

```yaml
---
help: ["julix.panel.figure#figure", "julix.panel.console#console"]
---
```

A message's section, drawn by `reference messages`, has its help id as its heading's id. {kbd}`F1` and a message's **Learn more** open `help/<id>.html`, which the export writes for each id and which goes on to the page and the heading.

## Checking the docs

The docs are checked as the site builds them, with the Malachite release CI pins (`.github/workflows/ci.yml`, the `docs` job):

```sh
malachite hub site docs /tmp/julix-docs --check
scripts/docs-offline.sh /tmp/julix-docs
```

`--check` fails on a link or a picture to nothing, a link to a heading a page hasn't, a help id of `docs/export/help-ids.json` that no page documents, a picture without its twin in the other theme, and a screenshot no page shows. `scripts/docs-offline.sh` fails when the export loads anything from another host: Julix ships the export and shows it with no connection.

## Screenshots

Each screenshot is a scene file in the repository's `shots/` (`<name>.scene.toml`), replayed by Shots against the released Julix on the released Paperboat, in a scratch Paperboat home: `shots/README.md` says how. The images go to `docs/shots/` as `julix-<page>-<what>-light.webp` and `-dark.webp`; a page embeds the `-light` one, and the reader shows its `-dark` twin in the dark theme.

## Docs fixes after a release

The site's default docs come from the `release` branch: the latest release tag, plus docs fixes for it. A fix for the released version is a pull request against `release`, and lands on `main` too. Docs for what is on `main` but not released stay on `main`, and no code goes on `release`. At each release, `release` moves to the new tag. Releases before the docs became a hub keep their reStructuredText docs on the site. The routine is in the site's [Release branches](https://github.com/paperboatlab/paperboatlab.github.io#release-branches-docs-fixes-after-a-release).
