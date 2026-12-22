#!/usr/bin/env bash

set -euo pipefail

node scripts/runtime-profile.mjs assert
NODE_VERSION=$(node scripts/runtime-profile.mjs nodeVersion)
BINARY_BASE=$(node scripts/runtime-profile.mjs binaryBase)
MINIMUM_MACOS=$(node scripts/runtime-profile.mjs minimumMacOS)

BUILD_DIR=$(mktemp -d)
trap 'rm -rf "$BUILD_DIR"' EXIT

bash scripts/build-native-runtime.sh
bash scripts/prepare-media-runtime.sh

curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" \
  --output "$BUILD_DIR/SHASUMS256.txt"

for ARCH in arm64 x64; do
  ARCHIVE="node-v${NODE_VERSION}-darwin-${ARCH}.tar.gz"
  curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${ARCHIVE}" \
    --output "$BUILD_DIR/$ARCHIVE"

  (
    cd "$BUILD_DIR"
    grep "  ${ARCHIVE}$" SHASUMS256.txt | shasum -a 256 -c -
    tar -xzf "$ARCHIVE"
  )

  MACOS_MAX_DEPLOYMENT="$MINIMUM_MACOS" node scripts/macos-compatibility.mjs "$BUILD_DIR/node-v${NODE_VERSION}-darwin-${ARCH}/bin/node"

  node scripts/build-sea.mjs \
    --executable "$BUILD_DIR/node-v${NODE_VERSION}-darwin-${ARCH}/bin/node" \
    --output "${BINARY_BASE}-${ARCH}"
  chmod +x "${BINARY_BASE}-${ARCH}"
  bash scripts/sign-macos.sh "${BINARY_BASE}-${ARCH}"
done

lipo -create -output "$BINARY_BASE" "${BINARY_BASE}-arm64" "${BINARY_BASE}-x64"
chmod +x "$BINARY_BASE"
bash scripts/sign-macos.sh "$BINARY_BASE"

MACOS_MAX_DEPLOYMENT="$MINIMUM_MACOS" node scripts/macos-compatibility.mjs "$BINARY_BASE" "${BINARY_BASE}-arm64" "${BINARY_BASE}-x64"
