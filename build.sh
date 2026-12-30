#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
bash prepare-source.sh "${1:-../maocode}"
(cd source && nice -n 15 node apps/cli/build.ts --no-binaries)
mkdir -p stage
cp package.json package-lock.json stage/
(cd stage && npm ci --force --ignore-scripts --no-audit --no-fund)
test -f stage/node_modules/@lydell/node-pty-win32-x64/prebuilds/win32-x64/conpty.node
python3 bundle-notices.py
bash assemble.sh
python3 package.py
