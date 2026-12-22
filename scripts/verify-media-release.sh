#!/usr/bin/env bash
set -euo pipefail
: "${RELEASE_VERSION:?RELEASE_VERSION is required}"
ROOT=$(pwd)
STAGING=$(mktemp -d)
trap 'rm -rf "$STAGING"' EXIT
for PROFILE in standard legacy; do
  PROFILE_SUFFIX=$(BUILD_PROFILE="$PROFILE" node scripts/runtime-profile.mjs archiveSuffix)
  MINIMUM_MACOS=$(BUILD_PROFILE="$PROFILE" node scripts/runtime-profile.mjs minimumMacOS)
  for SUFFIX in '' '-arm64' '-x64'; do
    DEST="$STAGING/$PROFILE${SUFFIX:-universal}"
    mkdir "$DEST"
    tar -xzf "$ROOT/hass-agent-$RELEASE_VERSION-macos$PROFILE_SUFFIX$SUFFIX.tar.gz" -C "$DEST"
    test -s "$DEST/THIRD-PARTY-NOTICES.md"
    test -s "$DEST/media/README.md"
    if [[ "${REQUIRE_SIGNING:-false}" == true ]]; then
      bash scripts/verify-signature.sh "$DEST/hass-agent"
    fi
    MACOS_MAX_DEPLOYMENT="$MINIMUM_MACOS" node scripts/macos-compatibility.mjs "$DEST/hass-agent"
    # Both runtime profiles execute on the current runner's native architecture.
    if [[ -z "$SUFFIX" || "$(uname -m)" == "${SUFFIX#-}" || ("$SUFFIX" == '-x64' && "$(uname -m)" == x86_64) ]]; then
      "$DEST/hass-agent" --help
      "$DEST/hass-agent" media-runtime-check
      "$DEST/hass-agent" native-runtime-check
    fi
  done
done
shasum -a 256 -c checksums.txt
