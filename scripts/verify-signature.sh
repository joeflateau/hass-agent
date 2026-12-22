#!/usr/bin/env bash
# Fails unless every file is signed as the program named in signing.json.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
REQUIREMENT=$(node "$ROOT/scripts/signing.mjs" requirement)
for FILE in "$@"; do
  codesign --verify --strict -R "=$REQUIREMENT" "$FILE"
done
