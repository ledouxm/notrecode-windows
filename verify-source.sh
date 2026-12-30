#!/bin/bash
set -euo pipefail
repo=${1:-../maocode}
if [[ ! -d upstream ]]; then
 mkdir upstream
 git -C "$repo" archive 6b8d1fc60f824a4335c23e3410ce640caf8f2562 | tar -xf - -C upstream
 (cd upstream && pnpm install --ignore-scripts --frozen-lockfile)
fi
node --test adapters/test/*.test.mjs checks/codex.test.mjs
node adapters/patch.mjs source --check
(cd source && pnpm exec vitest run plugins/acp/test/client.test.ts --maxWorkers=1)
