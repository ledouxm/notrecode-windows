#!/bin/bash
set -euo pipefail
bash gemini-package.sh
version=portable/versions/win02
mkdir -p "$version"
rsync -a --delete --exclude=codex --exclude=node.exe --exclude=node_modules source/apps/cli/dist/ "$version/"
cp stage/node_modules/node-win-x64/bin/node.exe "$version/"
rsync -a --delete --exclude='*linux*' --exclude='*.pdb' --exclude=.bin --exclude=node-win-x64 --exclude=@openai --exclude=.package-lock.json stage/node_modules/ "$version/node_modules/"
rsync -a --delete --exclude=voice stage/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/ "$version/codex/"
rsync -a --delete tmp/gemini/package/ "$version/gemini/"
cp -r notices boot.mjs source/LICENSE "$version/"
cp -r delivery/dist/. portable/
echo '{"current":"win02","previous":null}' >portable/versions/state.json
