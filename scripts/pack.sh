#!/usr/bin/env bash
# usage: scripts/pack.sh <out dir> : packs the built app (npm run build first) as <out dir>/julix-<version>.tar.gz,
# the asset `paperboat app install julix` unpacks (one top folder: bin/, server/, dist/, ...), and prints its path.
# The server imports node: builtins and the kit's node-only trash-server (FolderTrash, julix#121) app-server (serverHello, reveal), write-server (writeWhole) and messages-server (the catalogue's say): the tarball
# ships those kit modules, and a server import of a package it lacks fails here (Malachite 0.2.0's server didn't
# start: malachite#257).
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mkdir -p "$1" && cd "$1" && pwd -P)  # macOS's realpath has no -m
v=$(node -p 'require("./package.json").version')
top=$out/julix-$v
rm -rf "$top" "$top.tar.gz"
mkdir -p "$top"
cp -r bin server shared dist package.json LICENSE README.md "$top/"
# the docs F1 and Learn more open (server/version.ts DOCS_VERSION): this release's, when the commit is its tag; else next (main's docs)
docs=$(node --input-type=module -e 'import { docsVersion } from "@paperboatlab/ui/export/files"; console.log(docsVersion("."))')
node -e 'const f=process.argv[1], p=JSON.parse(require("fs").readFileSync(f,"utf8")); p.docs=process.argv[2]; require("fs").writeFileSync(f, JSON.stringify(p, null, 2) + "\n")' "$top/package.json" "$docs"
cp node_modules/@paperboatlab/ui/src/marks/julix/icon.png "$top/icon.png"  # the desktop entry's icon (paperboat app install)
kit=$top/node_modules/@paperboatlab/ui
mkdir -p "$kit/src"
cp node_modules/@paperboatlab/ui/{package.json,LICENSE} "$kit/"
cp node_modules/@paperboatlab/ui/src/{trash-server,write-server,app-server,messages-server}.{js,d.ts} "$kit/src/"
mkdir -p "$kit/src/annotate"
cp node_modules/@paperboatlab/ui/src/annotate/shotRule.{js,d.ts} "$kit/src/annotate/"  # app-server's screenshot rule (writeShots)
mkdir -p "$top/node_modules/@codemirror"
cp -r node_modules/@codemirror/state "$top/node_modules/@codemirror/"
cp -r node_modules/@paperboatlab/collab "$top/node_modules/@paperboatlab/"
mkdir -p "$top/node_modules/@marijn"
cp -r node_modules/@marijn/find-cluster-break "$top/node_modules/@marijn/"
cp -r node_modules/ws "$top/node_modules/"
for m in $(grep -hE '^(import|export|\}).* from "[^"]+";?$|import\("[^"]+"\)' server/*.ts server/routes/*.ts | grep -oE '"[^"]+"' | tr -d '"' | grep -v -e '^node:' -e '^\.' | sort -u); do
  (cd "$top/server" && node --input-type=module -e "await import('$m')") >&2 || { echo "pack.sh: the server imports $m, which the tarball lacks" >&2; exit 1; }
done
tar -czf "$top.tar.gz" -C "$out" "julix-$v"
rm -rf "$top"
echo "$top.tar.gz"
