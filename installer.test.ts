import { spawnSync, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareInstaller } from "./scripts/runtime-profile.mjs";
import { signingRequirement } from "./scripts/signing.mjs";

// Must outlast the 10 s limit on each installer run, or a busy Mac fails first.
vi.setConfig({ testTimeout: 15_000 });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function install(
  failure = "",
  upgrade = true,
  options: {
    osVersion?: string;
    arch?: string;
    assets?: string[];
  } = {}
) {
  const root = mkdtempSync(join(tmpdir(), "hass-installer-test-"));
  roots.push(root);
  const home = join(root, "home");
  const bin = join(home, ".local/bin");
  const config = join(home, ".config/hass-agent/.env");
  const plist = join(
    home,
    "Library/LaunchAgents/com.homeassistant.agent.plist"
  );
  const mocks = join(root, "mocks");
  const release = join(root, "release");
  for (const path of [bin, mocks, release])
    mkdirSync(path, { recursive: true });
  if (upgrade) {
    mkdirSync(join(home, ".config/hass-agent"), { recursive: true });
    mkdirSync(join(home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(join(bin, "hass-agent"), "old executable");
    writeFileSync(config, "DEVICE_ID=preserve-me\n");
    writeFileSync(plist, "original service definition\n");
  }
  const candidate = `#!/bin/bash
printf '%s\\n' "$1" >> "$TEST_TRACE"
[[ "$FAILURE" != "$1" ]] || exit 23
`;
  writeFileSync(join(release, "hass-agent"), candidate, { mode: 0o755 });
  writeFileSync(
    join(release, ".env.example"),
    "must-not-replace-existing-config\n"
  );
  const archive = join(root, "release.tar.gz");
  execFileSync("tar", ["-czf", archive, "-C", release, "."]);
  const mock = (name: string, body: string) =>
    writeFileSync(join(mocks, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  const releaseInfo = join(root, "release.json");
  writeFileSync(
    releaseInfo,
    JSON.stringify(
      {
        tag_name: "vtest",
        assets: (
          options.assets ?? [
            "",
            "-arm64",
            "-x64",
            "-legacy",
            "-legacy-arm64",
            "-legacy-x64",
          ]
        ).map((suffix) => ({
          browser_download_url: `https://example.invalid/hass-agent-vtest-macos${suffix}.tar.gz`,
        })),
      },
      null,
      2
    )
  );
  mock(
    "curl",
    `if [[ "$1" == '-L' ]]; then printf '%s\\n' "$4" >> "$TEST_DOWNLOAD"; cp "$TEST_ARCHIVE" "$3"; else cat "$TEST_RELEASE_INFO"; fi`
  );
  mock(
    "codesign",
    `echo codesign >> "$TEST_TRACE"; printf '%s|' "$@" >> "$TEST_ROOT/codesign-args"; [[ "$FAILURE" != codesign ]]`
  );
  mock(
    "launchctl",
    `echo "launchctl:$1" >> "$TEST_TRACE"; [[ "$1" != list ]] || echo com.homeassistant.agent`
  );
  mock("uname", 'echo "$TEST_ARCH"');
  mock("sw_vers", 'echo "$TEST_MACOS"');
  mock("sleep", "exit 0");
  mock("tee", "cat"); // Do not write the installer's global /tmp log in a unit test.
  mock("mktemp", 'exec /usr/bin/mktemp -d "$TEST_ROOT/download.XXXXXX"');
  const source = prepareInstaller(
    readFileSync(resolve(".github/install.sh"), "utf8"),
    "owner/repo",
    "vtest"
  );
  const script = join(root, "install.sh");
  const trace = join(root, "trace");
  writeFileSync(script, source);
  const result = spawnSync(
    "bash",
    ["-c", 'OSTYPE=darwin; source "$1"', "installer-test", script],
    {
      env: {
        ...process.env,
        HOME: home,
        PATH: `${mocks}:/usr/bin:/bin`,
        FAILURE: failure,
        TEST_ARCHIVE: archive,
        TEST_TRACE: trace,
        TEST_ROOT: root,
        TEST_RELEASE_INFO: releaseInfo,
        TEST_DOWNLOAD: join(root, "downloads"),
        TEST_MACOS: options.osVersion ?? "13.5",
        TEST_ARCH: options.arch ?? "x86_64",
        INSTALLED_VERSION: "vold",
      },
      encoding: "utf8",
      timeout: 10000,
    }
  );
  return {
    codesignArgs: existsSync(join(root, "codesign-args"))
      ? readFileSync(join(root, "codesign-args"), "utf8")
      : "",
    result,
    bin,
    config,
    plist,
    candidate,
    events: existsSync(trace)
      ? readFileSync(trace, "utf8").trim().split("\n")
      : [],
    downloads: existsSync(join(root, "downloads"))
      ? readFileSync(join(root, "downloads"), "utf8").trim().split("\n")
      : [],
  };
}

describe("staged installer runtime preflight", () => {
  it.each(["codesign", "native-runtime-check", "media-runtime-check"])(
    "leaves existing install untouched when %s fails",
    (failure) => {
      const { result, bin, config, plist, events } = install(failure);
      expect(result.status).not.toBe(0);
      expect(result.error).toBeUndefined();
      expect(readFileSync(join(bin, "hass-agent"), "utf8")).toBe(
        "old executable"
      );
      expect(readFileSync(config, "utf8")).toBe("DEVICE_ID=preserve-me\n");
      expect(readFileSync(plist, "utf8")).toBe("original service definition\n");
      expect(existsSync(join(bin, "hass-agent.previous"))).toBe(false);
      expect(readdirSync(bin)).toEqual(["hass-agent"]); // EXIT trap removed staged candidate.
      expect(events.some((event) => event.startsWith("launchctl:"))).toBe(
        false
      );
      if (failure === "native-runtime-check")
        expect(events).toEqual(["codesign", "native-runtime-check"]);
      if (failure === "media-runtime-check")
        expect(events).toEqual([
          "codesign",
          "native-runtime-check",
          "media-runtime-check",
        ]);
    }
  );
  it("does not create configuration, service definition or binary for an incompatible fresh install", () => {
    const { result, bin, config, plist, events } = install(
      "native-runtime-check",
      false
    );
    expect(result.status).toBe(23);
    expect(existsSync(config)).toBe(false);
    expect(existsSync(plist)).toBe(false);
    expect(readdirSync(bin)).toEqual([]);
    expect(events).toEqual(["codesign", "native-runtime-check"]);
  });
  it("only accepts the program and team that every release is signed as", () => {
    const { codesignArgs } = install();
    expect(codesignArgs).toMatch(/^--verify\|--strict\|-R\|=/);
    expect(codesignArgs).toContain(`|=${signingRequirement()}|`);
  });
  it("requires both staged probes before replacing binary/config/service, preserving rollback and .env", () => {
    const { result, bin, config, plist, candidate, events } = install();
    expect(result.error).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(events.slice(0, 3)).toEqual([
      "codesign",
      "native-runtime-check",
      "media-runtime-check",
    ]);
    expect(events.indexOf("launchctl:unload")).toBeGreaterThan(2);
    expect(events.indexOf("launchctl:load")).toBeGreaterThan(2);
    expect(readFileSync(join(bin, "hass-agent"), "utf8")).toBe(candidate);
    expect(readFileSync(join(bin, "hass-agent.previous"), "utf8")).toBe(
      "old executable"
    );
    expect(readFileSync(config, "utf8")).toBe("DEVICE_ID=preserve-me\n");
    expect(readFileSync(plist, "utf8")).toContain(
      "<key>ProgramArguments</key>"
    );
  });
});

describe("installer runtime and architecture selection", () => {
  it.each([
    ["13.5", "x86_64", "-x64"],
    ["13.5.0", "arm64", "-arm64"],
    ["14.0", "x86_64", "-x64"],
    ["26.1", "arm64", "-arm64"],
    ["12.7.6", "x86_64", "-legacy-x64"],
    ["12.7.6", "arm64", "-legacy-arm64"],
    ["13.4.1", "x86_64", "-legacy-x64"],
    ["11.0", "arm64", "-legacy-arm64"],
  ])(
    "selects correct profile/architecture for macOS %s on %s",
    (osVersion, arch, suffix) => {
      const { result, downloads } = install("", true, { osVersion, arch });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(downloads).toEqual([
        `https://example.invalid/hass-agent-vtest-macos${suffix}.tar.gz`,
      ]);
    }
  );
  it.each([
    ["12.7.6", ["", "-x64", "-legacy"], "-legacy"],
    ["13.5", ["", "-legacy-x64"], ""],
  ])(
    "falls back only to same-profile universal on macOS %s",
    (osVersion, assets, suffix) => {
      const { result, downloads } = install("", true, { osVersion, assets });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(downloads).toEqual([
        `https://example.invalid/hass-agent-vtest-macos${suffix}.tar.gz`,
      ]);
    }
  );
  it.each([
    ["12.7.6", ["", "-x64", "-arm64"]],
    ["12.7.6", ["", "-x64", "-legacy-arm64"]],
    ["13.5", ["-legacy", "-legacy-x64"]],
  ])(
    "fails safely rather than crossing runtime profiles on macOS %s",
    (osVersion, assets) => {
      const { result, downloads, events, bin, config, plist } = install(
        "",
        true,
        { osVersion, assets }
      );
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain("refusing another runtime profile");
      expect(downloads).toEqual([]);
      expect(events).toEqual([]);
      expect(readFileSync(join(bin, "hass-agent"), "utf8")).toBe(
        "old executable"
      );
      expect(readFileSync(config, "utf8")).toBe("DEVICE_ID=preserve-me\n");
      expect(readFileSync(plist, "utf8")).toBe("original service definition\n");
    }
  );
  it.each(["10.15.7", "unknown", "", "13"])(
    "fails closed for unsupported/unparseable OS %s",
    (osVersion) => {
      const { result, downloads, events } = install("", true, { osVersion });
      expect(result.status).not.toBe(0);
      expect(downloads).toEqual([]);
      expect(events).toEqual([]);
    }
  );
});
