# The docs' screenshots

Each screenshot in Julix's docs is a scene file here, `<name>.scene.toml`, replayed by
[Shots](https://github.com/paperboatlab/shots) (private): it opens Julix headless at 1440 × 900 on a scratch copy of
the scene's folder, does the scene's steps, and takes the light and dark pair, with the marks drawn in Julix's accent.
`take.sh` runs every scene (or those named) and moves the images to the docs hub's `../docs/shots/`, where the pages
show them as `julix-<page>-<what>-light.webp` and `-dark.webp`: a page embeds the `-light` one, and the reader shows its
`-dark` twin in the dark theme. The scenes live here, outside the hub, so that their folders aren't pages of the docs.
The legend under a labelled picture is written by hand in the page.

| Scene | Folder | Shown in |
| --- | --- | --- |
| `getting-started-window` | `02-notebook` | Getting started: the whole window, labelled |
| `run-controls` | `02-notebook` | Guides › Run a script, a cell or a line |
| `debug` | `02-notebook` | Guides › Debug a script |
| `variable` | `02-notebook` | Guides › Look at and change a variable |
| `figure` | `03-julixplot` | Guides › Look at a figure |
| `start` | none | Reference › Interface › Start |

The folders are copies of Julix's examples 02 Notebook and 03 JulixPlot as Paperboat 0.5.0 ships them
(`paperboat example copy`); `03-julixplot` keeps its script only, since the scratch home has JulixPlot from the
`julixplot` package.

## Taking them

Take them from the released Julix on the released Paperboat, in a scratch Paperboat home, never your own: unpack
`paperboat-cli` of the Paperboat release into a scratch folder, point `PAPERBOAT_HOME` and `PAPERBOAT_RUNTIME_DIR`
there (the runtime dir's path must stay short: a socket lives in it), install the Julix release into it, and give
Shots a `julix` that runs with that environment:

```sh
sb=~/scratch/pb-docs                       # anything of your own stays out of it
# paperboat-cli_<version>_amd64.deb from the Paperboat release, unpacked into $sb/pb
cat > $sb/env.sh <<END
export PAPERBOAT_HOME=$sb/home PAPERBOAT_RUNTIME_DIR=/run/user/$(id -u)/pb-docs
export PATH=$sb/pb/usr/bin:\$PATH PAPERBOATD=$sb/pb/usr/bin/paperboatd
END
. $sb/env.sh && mkdir -p $PAPERBOAT_RUNTIME_DIR && paperboat app install julix@0.3.0
# a capture starts with nothing opened before: recent.json goes each launch
printf '#!/bin/sh\n. %s/env.sh\nrm -f "$PAPERBOAT_HOME/recent.json"\nexec %s/home/apps/julix/bin/julix "$@"\n' $sb $sb > $sb/julix && chmod +x $sb/julix
SHOTS_JULIX=$sb/julix shots/take.sh
```

The first capture in a fresh home installs JulixPlot once, which takes a few minutes. Look at every image before you
commit it.
