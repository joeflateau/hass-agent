import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { signingRequirement } from "./signing.mjs";
export const profiles = JSON.parse(
  readFileSync(new URL("../runtime-profiles.json", import.meta.url), "utf8")
);
export function getProfile(name = process.env.BUILD_PROFILE || "standard") {
  if (!Object.hasOwn(profiles, name))
    throw new Error(`Unknown build profile: ${name}`);
  return { name, ...profiles[name] };
}
export function assertBuildRuntime(profile = getProfile()) {
  if (process.versions.node !== profile.nodeVersion)
    throw new Error(
      `${profile.name} build requires Node ${profile.nodeVersion}, found ${process.versions.node}; select BUILD_PROFILE explicitly for legacy builds`
    );
}
export function archiveName(version, profile, arch = "") {
  return `hass-agent-${version}-macos${profile.archiveSuffix}${arch ? `-${arch}` : ""}.tar.gz`;
}
export function prepareInstaller(template, repository, version) {
  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
    !/^[A-Za-z0-9._+-]+$/.test(version)
  )
    throw new Error("Unsafe release repository or version");
  return template
    .replace('REPO="__GITHUB_REPOSITORY__"', `REPO="${repository}"`)
    .replace('RELEASE_VERSION="__VERSION__"', `RELEASE_VERSION="${version}"`)
    .replace(
      'STANDARD_MACOS_MIN="__STANDARD_MACOS_MIN__"',
      `STANDARD_MACOS_MIN="${profiles.standard.minimumMacOS}"`
    )
    .replace(
      'LEGACY_MACOS_MIN="__LEGACY_MACOS_MIN__"',
      `LEGACY_MACOS_MIN="${profiles.legacy.minimumMacOS}"`
    )
    .replace(
      'LEGACY_ARCHIVE_SUFFIX="__LEGACY_ARCHIVE_SUFFIX__"',
      `LEGACY_ARCHIVE_SUFFIX="${profiles.legacy.archiveSuffix}"`
    )
    .replace(
      "SIGNING_REQUIREMENT='__SIGNING_REQUIREMENT__'",
      `SIGNING_REQUIREMENT='${signingRequirement()}'`
    );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const profile = getProfile();
  if (process.argv[2] === "assert") assertBuildRuntime(profile);
  else if (process.argv[2] && Object.hasOwn(profile, process.argv[2]))
    console.log(profile[process.argv[2]]);
  else throw new Error("Specify a profile field or assert");
}
