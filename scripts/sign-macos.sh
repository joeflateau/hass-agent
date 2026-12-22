#!/usr/bin/env bash
# Developer ID signature when SIGN_IDENTITY is set, ad-hoc for local and PR builds.
# See docs/signing.md: the identifier must stay the same from release to release.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
IDENTIFIER=$(node "$ROOT/scripts/signing.mjs" identifier)
if [[ -n "${SIGN_IDENTITY:-}" ]]; then
  codesign --force --timestamp --identifier "$IDENTIFIER" --sign "$SIGN_IDENTITY" "$@"
  bash "$ROOT/scripts/verify-signature.sh" "$@"
elif [[ "${REQUIRE_SIGNING:-false}" == true ]]; then
  echo "REQUIRE_SIGNING is set but SIGN_IDENTITY is not; refusing an ad-hoc release" >&2
  exit 1
else
  codesign --force --identifier "$IDENTIFIER" --sign - "$@"
fi
