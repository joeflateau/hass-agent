import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  archiveName,
  assertBuildRuntime,
  getProfile,
  profiles,
  prepareInstaller,
} from "./runtime-profile.mjs";

describe("runtime profile contract", () => {
  it("keeps the default toolchain on current LTS and makes legacy explicit", () => {
    expect(Object.keys(profiles)).toEqual(["standard", "legacy"]);
    expect(getProfile("standard").nodeVersion).toBe("26.14.0");
    expect(getProfile("legacy").nodeVersion).toBe("22.23.5");
    expect(readFileSync(resolve(".tool-versions"), "utf8").trim()).toBe(
      `nodejs ${profiles.standard.nodeVersion}`
    );
    const engines = JSON.parse(readFileSync(resolve("package.json"), "utf8"))
      .engines.node;
    expect(engines).toBe(
      Object.keys(profiles)
        .map((name) => getProfile(name).nodeVersion)
        .sort()
        .join(" || ")
    );
    expect(() => getProfile("unknown")).toThrow(/Unknown build profile/);
    for (const name of Object.keys(profiles)) {
      if (process.versions.node === profiles[name].nodeVersion)
        expect(() => assertBuildRuntime(getProfile(name))).not.toThrow();
      else
        expect(() => assertBuildRuntime(getProfile(name))).toThrow(
          /build requires Node/
        );
    }
  });
  it("retains standard names and keeps legacy names unambiguous", () => {
    expect(archiveName("vtest", getProfile("standard"), "x64")).toBe(
      "hass-agent-vtest-macos-x64.tar.gz"
    );
    expect(archiveName("vtest", getProfile("legacy"), "x64")).toBe(
      "hass-agent-vtest-macos-legacy-x64.tar.gz"
    );
    expect(getProfile("standard").binaryBase).toBe("hass-agent");
    expect(getProfile("legacy").binaryBase).toBe("hass-agent-legacy");
    const installer = prepareInstaller(
      readFileSync(resolve(".github/install.sh"), "utf8"),
      "owner/repo",
      "vtest"
    );
    expect(installer).toContain(
      `STANDARD_MACOS_MIN="${profiles.standard.minimumMacOS}"`
    );
    expect(installer).toContain(
      `LEGACY_MACOS_MIN="${profiles.legacy.minimumMacOS}"`
    );
    expect(installer).toContain(
      `LEGACY_ARCHIVE_SUFFIX="${profiles.legacy.archiveSuffix}"`
    );
    expect(() => prepareInstaller("", "owner/repo", "v$(unsafe)")).toThrow(
      /Unsafe/
    );
    expect(() => prepareInstaller("", 'owner/repo"', "vtest")).toThrow(
      /Unsafe/
    );
  });
  it("packages all six variants with a runnable canonical filename and complete verified checksums", () => {
    const root = mkdtempSync(join(tmpdir(), "hass-profile-packages-"));
    try {
      mkdirSync(join(root, ".github"));
      mkdirSync(join(root, "media"));
      writeFileSync(
        join(root, ".github/install.sh"),
        readFileSync(resolve(".github/install.sh"))
      );
      for (const file of [
        "README.md",
        "CHANGELOG.md",
        "THIRD-PARTY-NOTICES.md",
        ".env.example",
        "com.homeassistant.agent.plist",
        "media/README.md",
      ])
        writeFileSync(join(root, file), `fixture:${file}`);
      for (const name of Object.keys(profiles)) {
        const profile = getProfile(name);
        for (const suffix of ["", "-arm64", "-x64"])
          writeFileSync(
            join(root, profile.binaryBase + suffix),
            `${name}:${suffix || "universal"}`
          );
      }
      execFileSync(
        process.execPath,
        [resolve("scripts/create-release-archives.mjs")],
        {
          cwd: root,
          env: {
            ...process.env,
            VERSION: "vtest",
            GITHUB_REPOSITORY: "owner/repo",
          },
        }
      );
      const checksums = readFileSync(join(root, "checksums.txt"), "utf8")
        .trim()
        .split("\n");
      expect(checksums).toHaveLength(13);
      expect(statSync(join(root, "install.sh")).mode & 0o777).toBe(0o755);
      for (const line of checksums) {
        const [hash, file] = line.split("  ");
        if (!hash || !file) throw new Error("Invalid checksum fixture");
        expect(
          createHash("sha256")
            .update(readFileSync(join(root, file)))
            .digest("hex")
        ).toBe(hash);
      }
      for (const name of Object.keys(profiles))
        for (const arch of ["", "arm64", "x64"]) {
          const archive = join(
            root,
            archiveName("vtest", getProfile(name), arch)
          );
          expect(
            execFileSync("tar", ["-xOf", archive, "./hass-agent"], {
              encoding: "utf8",
            })
          ).toBe(`${name}:${arch ? `-${arch}` : "universal"}`);
          const members = execFileSync("tar", ["-tzf", archive], {
            encoding: "utf8",
          });
          expect(members).toContain("./media/README.md");
          expect(members).toContain("./.env.example");
          if (!arch) expect(members).toContain("./hass-agent-x64");
        }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
