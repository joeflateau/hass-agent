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
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
function install(failure = "", upgrade = true) {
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
  mock(
    "curl",
    `if [[ "$1" == '-L' ]]; then cp "$TEST_ARCHIVE" "$3"; else printf '%s\\n' '{"tag_name": "vtest", "browser_download_url": "https://example.invalid/hass-agent-vtest-macos-x64.tar.gz"}'; fi`
  );
  mock(
    "codesign",
    `echo codesign >> "$TEST_TRACE"; [[ "$FAILURE" != codesign ]]`
  );
  mock(
    "launchctl",
    `echo "launchctl:$1" >> "$TEST_TRACE"; [[ "$1" != list ]] || echo com.homeassistant.agent`
  );
  mock("uname", "echo x86_64");
  mock("sleep", "exit 0");
  mock("tee", "cat"); // Do not write the installer's global /tmp log in a unit test.
  mock("mktemp", 'exec /usr/bin/mktemp -d "$TEST_ROOT/download.XXXXXX"');
  const source = readFileSync(resolve(".github/install.sh"), "utf8")
    .replace('REPO="__GITHUB_REPOSITORY__"', 'REPO="owner/repo"')
    .replace('RELEASE_VERSION="__VERSION__"', 'RELEASE_VERSION="vtest"');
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
        INSTALLED_VERSION: "vold",
      },
      encoding: "utf8",
      timeout: 10000,
    }
  );
  return {
    result,
    bin,
    config,
    plist,
    candidate,
    events: readFileSync(trace, "utf8").trim().split("\n"),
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
