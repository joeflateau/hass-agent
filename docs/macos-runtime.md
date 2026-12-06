# macOS runtime compatibility

The release build uses official **Node 22.23.5**, whose macOS binary deployment
floor is 11.0, rather than Node 26 (floor 13.5). This restores a viable runtime
path for Intel macOS 12.7.6. Setting `MACOSX_DEPLOYMENT_TARGET` when wrapping an
already compiled Node 26 binary cannot lower that binary's libc++ requirements.
The missing `std::__1::__libcpp_verbose_abort` failure occurs before JavaScript.

Sources: [Node 22 build platforms](https://github.com/nodejs/node/blob/v22.23.5/BUILDING.md),
[Node 26 build platforms](https://github.com/nodejs/node/blob/v26.7.0/BUILDING.md).
Node 22 reaches end of maintenance on **2027-04-30**; macOS 12 is already outside
Apple's current support window. Compatibility here is not upstream OS support.

## Native boundary

`native/hass-native.c` is a C-only N-API v8 bridge, compiled as a signed universal
addon with deployment target 11.0. It avoids libc++ and the Node-26-only
`node:ffi`. Its exports only resolve/call the existing login-framework lock
function, query online-display capture, and read native process snapshots.
There is no generic symbol loader, arbitrary pointer API, shell or signal export.
Process snapshots use SDK struct fields, not hardcoded byte offsets. The existing
TypeScript allowlist, UID/path/bundle/start-time checks and revalidation before
SIGTERM/SIGKILL remain authoritative.

The addon is embedded as a SEA asset. `native-runtime.ts` extracts it to a private,
user-owned content-addressed directory, checks its SHA-256 and code signature,
then calls `process.dlopen`. No package resolution or endpoint compilation is
needed. Media inventory/extraction/signature verification is unchanged.

## Build and regression gates

```sh
npm ci
npm run build:native            # macOS + clang; fetches checksum-verified headers
npm test
npm run typecheck
NODE_VERSION=22.23.5 bash scripts/build-macos-sea.sh
./hass-agent --help
./hass-agent native-runtime-check
./hass-agent media-runtime-check
```

The build produces Node22 SEA preparation blobs and injects them with pinned
`postject`, then signs architecture-specific and universal executables. Snapshots
and code caches stay disabled to support cross-architecture packaging.

`native-runtime-check` resolves the lock symbol **without calling it**, queries
capture state without changing displays, and checks the current process's UID,
path and start timestamp against the enumerated snapshot. It never signals a
process or invokes media playback. Run it on both an actual Intel macOS 12.7.6
machine and a current macOS runner: a new runner alone cannot establish old-OS
compatibility. Verify extracted release archives, not just the build directory.

`media-runtime-check` verifies extraction/integrity but does not qualify GUI media
access. Now Playing still requires a separate test in the intended user's GUI
login; another account's SSH session cannot qualify it. Do not touch the running
service, its environment or another user's private configuration during probes.

Scoped file quality scripts use Biome/Prettier from npm. C formatting/checking
uses clang-format 18 (`CLANG_FORMAT` may select its path); shell formatting uses
shfmt 3 (`SHFMT` may select its path), with `bash -n` for shell syntax. The native
build separately compiles with warnings treated as errors. The Mach-O gate also
rejects newer deployment targets in either universal slice, nonportable absolute
dependencies and a libc++ dependency in the C addon; these static checks do not
replace execution on the old OS.
