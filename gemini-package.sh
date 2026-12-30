#!/bin/bash
set -euo pipefail
mkdir -p tmp/gemini
cd tmp/gemini
package=google-gemini-cli-0.74.1.tgz
if [[ ! -f $package ]]; then npm pack --ignore-scripts --silent @google/gemini-cli@0.74.1; fi
hash=$(openssl dgst -sha512 -binary "$package" | openssl base64 -A)
[[ $hash == 'QeBEtT+qh/1nqv+MxV6gGlGNzitJ0X5B2cy77vmAz35vlcwxYYGua1H7KsSn38MUsEceL7IqV7Ok/kgoAb/ZJg==' ]] || { echo "Gemini CLI integrity mismatch" >&2; exit 1; }
tar -xzf "$package"
