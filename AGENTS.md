# Repository guide

Read [README.md](README.md) for setup, environment and service behavior, and
[media/README.md](media/README.md) before changing Now Playing, GUI-session
qualification or media packaging. [docs/macos-runtime.md](docs/macos-runtime.md)
explains runtime compatibility, the native boundary and release verification.
[.github/copilot-instructions.md](.github/copilot-instructions.md) holds additional
project conventions.

- Preserve the allowlisted MQTT command surface and native process identity
  revalidation before every signal. Never test actual lock or termination on a
  user's desktop without explicit authorization.
- [docs/signing.md](docs/signing.md) owns release signing. Changing the identifier or
  team in `signing.json` makes every user grant macOS permissions again.
- Use the latest-LTS standard Node pin in `.tool-versions`.
  [`runtime-profiles.json`](runtime-profiles.json) owns runtime versions, OS floors
  and names; `BUILD_PROFILE=legacy` selects the additional compatibility build,
  never a global downgrade. CI tests/builds both via
  [macos-build.yml](.github/workflows/macos-build.yml). `npm run build:native` requires macOS
  and Xcode Command Line Tools; Linux can run dependency-injected unit tests.
- Run `npm test`, `npm run typecheck`, then scoped `npm run lint:fix -- FILES`,
  `npm run format:fix -- FILES`, and their `:check` counterparts. The lint and
  format scripts require explicit filenames; do not invoke them unscoped.
- Release entry points are `scripts/build-macos-sea.sh` and
  `.github/workflows/release.yml`; archive validation belongs to
  `scripts/verify-media-release.sh`. No push/tag/release is implied by local work.
- Home Assistant overlay changes have separate instructions and tests described
  in [custom_components/hass_agent_overlay/README.md](custom_components/hass_agent_overlay/README.md).
