import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  profiles,
  getProfile,
  archiveName,
  prepareInstaller,
} from "./runtime-profile.mjs";
const version = process.env.VERSION;
const repository = process.env.GITHUB_REPOSITORY;
if (!version || !repository)
  throw new Error("VERSION and GITHUB_REPOSITORY are required");
writeFileSync(
  "install.sh",
  prepareInstaller(
    readFileSync(".github/install.sh", "utf8"),
    repository,
    version
  ),
  { mode: 0o755 }
);
chmodSync("install.sh", 0o755);
const files = ["install.sh"];
for (const name of Object.keys(profiles)) {
  const profile = getProfile(name);
  for (const arch of ["", "arm64", "x64"]) {
    const binary = `${profile.binaryBase}${arch ? `-${arch}` : ""}`;
    files.push(binary);
    const destination = join(
      "release-packages",
      `${name}-${arch || "universal"}`
    );
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(join(destination, "media"), { recursive: true });
    copyFileSync(binary, join(destination, "hass-agent"));
    chmodSync(join(destination, "hass-agent"), 0o755);
    if (!arch)
      for (const slice of ["arm64", "x64"]) {
        copyFileSync(
          `${profile.binaryBase}-${slice}`,
          join(destination, `hass-agent-${slice}`)
        );
        chmodSync(join(destination, `hass-agent-${slice}`), 0o755);
      }
    for (const file of [
      "README.md",
      "CHANGELOG.md",
      "THIRD-PARTY-NOTICES.md",
      ".env.example",
      "com.homeassistant.agent.plist",
      "install.sh",
    ])
      copyFileSync(file, join(destination, file));
    chmodSync(join(destination, "install.sh"), 0o755);
    copyFileSync("media/README.md", join(destination, "media/README.md"));
    const archive = archiveName(version, profile, arch);
    execFileSync("tar", ["-czf", archive, "-C", destination, "."]);
    files.push(archive);
  }
}
writeFileSync(
  "checksums.txt",
  files
    .map(
      (file) =>
        `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${file}\n`
    )
    .join("")
);
