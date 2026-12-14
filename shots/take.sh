#!/usr/bin/env bash
# Retakes the docs' screenshots: each scene (or the ones named) through Shots, then the images into ../docs/shots/.
#   SHOTS=~/Projects/paperboatlab/shots SHOTS_JULIX=<the released julix> shots/take.sh [<scene>...]
# Take them from the released Julix on the released Paperboat, in a scratch Paperboat home (README.md).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
shots=${SHOTS:-$HOME/Projects/paperboatlab/shots}
scenes=("$@")
[ ${#scenes[@]} -gt 0 ] || scenes=("$here"/*.scene.toml)
for s in "${scenes[@]}"; do
  echo "== $s"
  node "$shots/bin/shots.ts" run "$s"
done
mkdir -p "$here/../docs/shots"
mv "$here"/julix-*-light.webp "$here"/julix-*-dark.webp "$here/../docs/shots/"
