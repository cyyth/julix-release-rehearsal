#!/usr/bin/env bash
# Check the ESM imports the app and collaboration connector actually use.
set -euo pipefail
cd "$1/shared"
node --input-type=module -e '
  import assert from "node:assert/strict";
  import { ChangeSet } from "@codemirror/state";
  import { code } from "@paperboatlab/collab/code";
  assert.ok(code().decode([1]) instanceof ChangeSet,
    "Julix and @paperboatlab/collab loaded distinct CodeMirror ChangeSet classes");
'
