#!/bin/bash
set -euo pipefail
revision=6b8d1fc60f824a4335c23e3410ce640caf8f2562
repo=${1:-../maocode}
if [[ -e source ]]; then echo "Dossier source deja present. Utiliser un dossier de compilation neuf." >&2; exit 1; fi
mkdir source
git -C "$repo" archive "$revision" | tar -xf - -C source
patch --batch --fuzz=0 -p1 -d source <gemini.patch
node gemini-win.mjs
node runtime-patch.mjs source
node checks/codex.mjs source --apply
# Keep the detection patch. The terminal adapter owns launch-priority and supports additional shells.
git -C "$repo" archive "$revision" packages/host/src/launch-priority.ts | tar -xf - -C source
(cd source && pnpm install --ignore-scripts --frozen-lockfile)
node adapters/patch.mjs source
node adapters/patch.mjs source --check
