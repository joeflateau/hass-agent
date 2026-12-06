# macOS runtime profiles

[`runtime-profiles.json`](../runtime-profiles.json) is the source of runtime pins,
OS deployment floors, binary names and archive suffixes. Standard development and
builds stay on the latest pinned LTS: **Node 26.14.0 Lithium**, released 2026-11-30.
The separate **Node 22.23.5 legacy** profile supports older macOS; compatibility
must not globally downgrade the default runtime.

| Profile  | OS floor                                                     | Raw executables                                                         | Archives                                                                    |
| -------- | ------------------------------------------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| standard | macOS 13.5                                                   | `hass-agent`, `hass-agent-arm64`, `hass-agent-x64`                      | `hass-agent-V-macos.tar.gz`, with optional `-arm64` or `-x64` suffix        |
| legacy   | macOS 11.0 deployment target; Intel 12.7.6 acceptance target | `hass-agent-legacy`, `hass-agent-legacy-arm64`, `hass-agent-legacy-x64` | `hass-agent-V-macos-legacy.tar.gz`, with optional `-arm64` or `-x64` suffix |

`V` is the release tag. Every archive's main executable is named `hass-agent`, so
installation, LaunchAgents, configuration and auto-upgrades keep their paths.
Universal archives also contain both architecture slices. All six executables
and all six archives have entries in the common `checksums.txt`.

Node 26's macOS binary floor is 13.5. Changing deployment flags when wrapping an
already compiled Node 26 binary cannot lower its libc++ requirements. The missing
`std::__1::__libcpp_verbose_abort` failure occurs before JavaScript. Older Macs
therefore require an actual compatible runtime, not a weak-import shim.

Sources: [Node 26 platforms](https://github.com/nodejs/node/blob/v26.14.0/BUILDING.md),
[Node 22 platforms](https://github.com/nodejs/node/blob/v22.23.5/BUILDING.md).
Node 22 reaches end of maintenance on **2027-04-30**; macOS 12 is already outside
Apple's current support window. Compatibility here is not upstream OS support.

## Installer selection

The prepared installer embeds profile floors from the JSON contract and reads
`sw_vers -productVersion` without needing an installed Node. macOS 13.5+ selects
standard; older supported macOS selects legacy. `uname -m` chooses arm64 or x64.
A missing architecture-specific archive may fall back **only to the same
profile's universal archive**. Missing legacy assets never fall back to standard.
Unknown/unsupported OS versions fail closed. Staged code-signature, native and
media runtime checks all run before touching an existing binary/config/service.

## Shared native boundary

`native/hass-native.c` is a C-only N-API v8 bridge, compiled as a signed universal
addon with deployment target 11.0. Stable N-API permits the same narrow interface
on both runtime lines without libc++ or `node:ffi`. Its exports only resolve/call
the existing login-framework lock function, query online-display capture, and
read process snapshots. There is no arbitrary symbol loader, pointer API, shell
or signal export. SDK struct fields replace hardcoded process-info byte offsets.
Existing TypeScript UID/path/bundle/start-time checks and revalidation before
SIGTERM/SIGKILL remain authoritative.

The addon is a SEA asset. `native-runtime.ts` extracts signed bytes to a private,
user-owned content-addressed directory and checks SHA-256, permissions and code
signature before `process.dlopen`. No endpoint compilation or package resolution
is needed. Media inventory, extraction and signature checks are unchanged.
TypeScript uses the shared Node 22 API baseline so both runtimes remain viable.

## Build and regression gates

With the selected profile's pinned Node on PATH:

```sh
# Standard (Node 26.14.0); legacy uses BUILD_PROFILE=legacy throughout.
npm ci
npm run build:native
npm test
npm run typecheck
bash scripts/build-macos-sea.sh
./hass-agent --help
./hass-agent native-runtime-check
./hass-agent media-runtime-check

# In a shell using Node 22.23.5:
BUILD_PROFILE=legacy bash scripts/build-macos-sea.sh
./hass-agent-legacy --help
./hass-agent-legacy native-runtime-check
./hass-agent-legacy media-runtime-check
```

The native build needs macOS/Xcode tools and checksum-verifies downloaded headers.
The macOS build also prepares the pinned universal media runtime (CMake required).
Standard uses Node 26's native `--build-sea`; legacy uses Node 22 SEA blobs plus
pinned `postject`. Snapshots/code caches stay disabled for cross-architecture
packaging. Both architecture-specific and universal executables are signed.
The reusable `.github/workflows/macos-build.yml` builds, tests, typechecks and
probes each profile. Artifacts include the profile in their names. PR and release workflows both wait for the two lanes, then use
`.github/workflows/macos-package.yml` to package all six real archives, prepare
the installer and validate copied archives through `scripts/verify-media-release.sh`.
The `hass-agent-packages-SHA` artifact contains the exact archives, prepared
installer, raw binaries and complete checksums. Release publication downloads
that validated package artifact and repeats archive validation before publishing.

`native-runtime-check` resolves the lock symbol **without calling it**, queries
capture without changing displays, and checks the current process's identity
against enumeration. It never signals or invokes playback. Repeat legacy probes
on actual Intel macOS 12.7.6; current-runner CI alone cannot prove old-OS support.
`media-runtime-check` verifies packaged bytes, not GUI media access. Now Playing
still needs a separate intended-user GUI-session test; another user's SSH session
cannot qualify it. Do not touch a running service or another user's configuration
for isolated runtime probes.

Scoped quality scripts use npm's Biome/Prettier, clang-format 18 (`CLANG_FORMAT`)
and shfmt 3 (`SHFMT`), plus `bash -n`. Native compilation treats warnings as errors.
Mach-O gates enforce the selected runtime's deployment floor and the stricter
shared native/media floor, reject nonportable dependencies, and prohibit libc++
in the C bridge. Static gates supplement, not replace, actual old-OS execution.
