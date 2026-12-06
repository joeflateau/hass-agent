import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Read every architecture's deployment command; absence is not proof of compatibility. */
export function assertCompatibleLoadCommands(output, label, maximum = "12.0") {
  const versions = [
    ...output.matchAll(
      /cmd LC_BUILD_VERSION[\s\S]*?\n\s*minos ([\d.]+)|cmd LC_VERSION_MIN_MACOSX[\s\S]*?\n\s*version ([\d.]+)/g
    ),
  ].map((match) => match[1] ?? match[2]);
  if (!versions.length)
    throw new Error(`${label}: no macOS deployment command`);
  for (const version of versions) {
    const [major, minor = 0] = version.split(".").map(Number);
    const [maxMajor, maxMinor = 0] = maximum.split(".").map(Number);
    if (major > maxMajor || (major === maxMajor && minor > maxMinor))
      throw new Error(`${label}: minimum macOS ${version} exceeds ${maximum}`);
  }
}
export function verifyMacOSBinaries(
  paths,
  requireMachO = false,
  maximum = "12.0"
) {
  for (const path of paths) {
    const macho = execFileSync("file", ["-b", path], {
      encoding: "utf8",
    }).includes("Mach-O");
    if (!macho) {
      if (requireMachO) throw new Error(`${path}: expected a Mach-O binary`);
      continue;
    }
    assertCompatibleLoadCommands(
      execFileSync("otool", ["-l", path], { encoding: "utf8" }),
      path,
      maximum
    );
    execFileSync("codesign", ["--verify", "--strict", path], { stdio: "pipe" });
    const dependencies = execFileSync("otool", ["-L", path], {
      encoding: "utf8",
    });
    if (path.endsWith("hass-native.node") && dependencies.includes("libc++"))
      throw new Error("C native bridge must not depend on libc++");
    for (const match of dependencies.matchAll(
      /^\s+(\S+) \(compatibility version/gm
    )) {
      if (
        !/^(\/System\/Library\/|\/usr\/lib\/|@rpath\/|@loader_path\/|@executable_path\/)/.test(
          match[1]
        )
      )
        throw new Error(`${path}: nonportable dependency ${match[1]}`);
    }
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  if (process.platform !== "darwin")
    throw new Error("Mach-O verification requires macOS");
  if (!process.argv.slice(2).length) throw new Error("Supply binary paths");
  verifyMacOSBinaries(
    process.argv.slice(2),
    true,
    process.env.MACOS_MAX_DEPLOYMENT || "12.0"
  );
}
