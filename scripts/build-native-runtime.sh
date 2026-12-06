#!/usr/bin/env bash
# C-only universal N-API v8 addon: no libc++ dependency, no npm native build scripts.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
[[ "$(uname -s)" == Darwin ]] || {
  echo 'Native runtime build requires macOS + Xcode Command Line Tools' >&2
  exit 1
}
VERSION=$(node -p 'process.versions.node')
[[ "$VERSION" == 22.23.5 ]] || {
  echo 'Expected Node 22.23.5' >&2
  exit 1
}
TEMP=$(mktemp -d)
trap 'rm -rf "$TEMP"' EXIT
ARCHIVE="node-v$VERSION-headers.tar.gz"
curl -fsSL "https://nodejs.org/dist/v$VERSION/SHASUMS256.txt" -o "$TEMP/SHASUMS256.txt"
curl -fsSL "https://nodejs.org/dist/v$VERSION/$ARCHIVE" -o "$TEMP/$ARCHIVE"
(
  cd "$TEMP"
  grep "  $ARCHIVE$" SHASUMS256.txt | shasum -a 256 -c -
  tar -xzf "$ARCHIVE"
)
mkdir -p dist/native
clang -std=c11 -Wall -Wextra -Werror -Wno-deprecated-declarations \
  -DNAPI_VERSION=8 -arch arm64 -arch x86_64 -mmacosx-version-min=11.0 \
  -I "$TEMP/node-v$VERSION/include/node" -bundle -undefined dynamic_lookup \
  -framework CoreGraphics native/hass-native.c -o dist/native/hass-native.node
codesign --force --sign - dist/native/hass-native.node
codesign --verify --strict dist/native/hass-native.node
lipo dist/native/hass-native.node -verify_arch arm64 x86_64

node scripts/macos-compatibility.mjs dist/native/hass-native.node
