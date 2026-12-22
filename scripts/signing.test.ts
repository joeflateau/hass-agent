import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { signingRequirement } from "./signing.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function sign(env: Record<string, string>, codesign = "exit 0") {
  const root = mkdtempSync(join(tmpdir(), "hass-signing-test-"));
  roots.push(root);
  const trace = join(root, "trace");
  writeFileSync(
    join(root, "codesign"),
    `#!/bin/bash\nprintf '%s|' "$@" >> "$TRACE"; echo >> "$TRACE"\n${codesign}\n`,
    { mode: 0o755 }
  );
  const result = spawnSync("bash", ["scripts/sign-macos.sh", "one", "two"], {
    env: {
      PATH: `${root}:${process.env.PATH}`,
      HOME: process.env.HOME ?? "",
      TRACE: trace,
      ...env,
    },
    encoding: "utf8",
  });
  return {
    status: result.status,
    calls: existsSync(trace)
      ? readFileSync(trace, "utf8").trim().split("\n")
      : [],
  };
}

describe("release signing", () => {
  it("names the same program for every release, not one build", () => {
    const requirement = signingRequirement();
    expect(requirement).toContain('identifier "com.joeflateau.hass-agent"');
    expect(requirement).toContain(
      'certificate leaf[subject.OU] = "H35C5773RG"'
    );
    expect(requirement).not.toContain("cdhash");
  });

  it("signs with the certificate and checks every file", () => {
    const { status, calls } = sign({ SIGN_IDENTITY: "Developer ID" });
    expect(status).toBe(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toBe(
      "--force|--timestamp|--identifier|com.joeflateau.hass-agent|--sign|Developer ID|one|two|"
    );
    for (const [index, file] of ["one", "two"].entries())
      expect(calls[index + 1]).toBe(
        `--verify|--strict|-R|=${signingRequirement()}|${file}|`
      );
  });

  it("fails when the result is signed by someone else", () => {
    const { status } = sign(
      { SIGN_IDENTITY: "Wrong team" },
      '[[ "$1" != --verify ]]'
    );
    expect(status).not.toBe(0);
  });

  it("refuses an ad-hoc release", () => {
    const { status, calls } = sign({ REQUIRE_SIGNING: "true" });
    expect(status).not.toBe(0);
    expect(calls).toEqual([]);
  });

  it("keeps local and pull request builds ad-hoc", () => {
    const { status, calls } = sign({});
    expect(status).toBe(0);
    expect(calls).toEqual([
      "--force|--identifier|com.joeflateau.hass-agent|--sign|-|one|two|",
    ]);
    expect(readFileSync(".github/workflows/build.yml", "utf8")).not.toMatch(
      /signed: true|secrets/
    );
    expect(readFileSync(".github/workflows/release.yml", "utf8")).toMatch(
      /signed: true/
    );
  });

  it.each([
    [{ identifier: 'x" or true', teamId: "H35C5773RG" }],
    [{ identifier: "com.example", teamId: "short" }],
  ])("rejects unsafe signing settings %o", (settings) => {
    expect(() => signingRequirement(settings)).toThrow();
  });
});
