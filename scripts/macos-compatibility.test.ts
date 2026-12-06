import { describe, expect, it } from "vitest";
import { assertCompatibleLoadCommands } from "./macos-compatibility.mjs";
describe("macOS binary deployment regression gate", () => {
  const build = (version: string) =>
    `cmd LC_BUILD_VERSION\n cmdsize 32\n platform 1\n minos ${version}\n sdk 15.0\n`;
  it("accepts compatible old and new Mach-O load command formats", () => {
    expect(() =>
      assertCompatibleLoadCommands(build("11.0") + build("12.0"), "universal")
    ).not.toThrow();
    expect(() =>
      assertCompatibleLoadCommands(
        "cmd LC_VERSION_MIN_MACOSX\n cmdsize 16\n version 11.0\n sdk 14.0",
        "legacy"
      )
    ).not.toThrow();
  });
  it("rejects a newer floor in either universal slice or absent metadata", () => {
    expect(() =>
      assertCompatibleLoadCommands(build("11.0") + build("13.5"), "node26")
    ).toThrow(/13.5/);
    expect(() => assertCompatibleLoadCommands(build("12.1"), "binary")).toThrow(
      /12.1/
    );
    expect(() => assertCompatibleLoadCommands("", "unknown")).toThrow(
      /no macOS deployment/
    );
  });
});

// Exercise the build gate without depending on a macOS host's tools.
import { execFileSync } from "node:child_process";
import { beforeEach, vi } from "vitest";
import { verifyMacOSBinaries } from "./macos-compatibility.mjs";
vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));
beforeEach(() => vi.resetAllMocks());
it("rejects a non-Mach-O executable rather than silently embedding it", () => {
  vi.mocked(execFileSync).mockReturnValue("ELF executable");
  expect(() => verifyMacOSBinaries(["runtime"], true)).toThrow(
    /expected a Mach-O/
  );
});
it("rejects host-local dependencies and libc++ in the C addon", () => {
  const mock = vi.mocked(execFileSync);
  const arrange = (dependency: string) =>
    mock
      .mockReturnValueOnce("Mach-O")
      .mockReturnValueOnce("cmd LC_BUILD_VERSION\n minos 11.0\n")
      .mockReturnValueOnce("")
      .mockReturnValueOnce(
        `binary:\n\t${dependency} (compatibility version 1.0.0, current version 1.0.0)`
      );
  arrange("/opt/homebrew/lib/libextra.dylib");
  expect(() => verifyMacOSBinaries(["helper"], true)).toThrow(/nonportable/);
  arrange("/usr/lib/libc++.1.dylib");
  expect(() => verifyMacOSBinaries(["hass-native.node"], true)).toThrow(
    /must not depend on libc/
  );
  arrange("/usr/lib/libSystem.B.dylib");
  expect(() => verifyMacOSBinaries(["hass-native.node"], true)).not.toThrow();
});

it("applies the selected profile floor rather than weakening the shared native gate", () => {
  const output = "cmd LC_BUILD_VERSION\n minos 13.5\n";
  expect(() =>
    assertCompatibleLoadCommands(output, "standard", "13.5")
  ).not.toThrow();
  expect(() => assertCompatibleLoadCommands(output, "legacy", "11.0")).toThrow(
    /exceeds 11.0/
  );
  expect(() =>
    assertCompatibleLoadCommands(
      "cmd LC_BUILD_VERSION\n minos 14.0\n",
      "standard",
      "13.5"
    )
  ).toThrow(/exceeds 13.5/);
});
