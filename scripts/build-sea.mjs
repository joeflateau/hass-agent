import { createHash } from "node:crypto";
import { inject } from "postject";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { verifyMacOSBinaries } from "./macos-compatibility.mjs";
import { getProfile, assertBuildRuntime } from "./runtime-profile.mjs";
import { inventory } from "./media-manifest.mjs";

function getArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const profile = getProfile();
assertBuildRuntime(profile);
const output = resolve(getArgument("--output", profile.binaryBase));
const executable = getArgument("--executable", undefined);
const version = process.env.VERSION || "development";
const distDirectory = resolve("dist");
const bundlePath = resolve(distDirectory, "index.cjs");
const configPath = resolve(distDirectory, "sea-config.json");

await mkdir(distDirectory, { recursive: true });
let mediaManifest = [];
const assets = {};
let nativeHash = "";
if (process.platform === "darwin") {
  const nativePath = resolve("dist/native/hass-native.node");
  nativeHash = createHash("sha256")
    .update(await readFile(nativePath))
    .digest("hex");
  verifyMacOSBinaries(
    [executable ? resolve(executable) : process.execPath],
    true,
    profile.minimumMacOS
  );
  verifyMacOSBinaries([nativePath], true);
  assets["native/hass-native.node"] = nativePath;
  // Mandatory on macOS: a release cannot silently omit its media runtime.
  mediaManifest = JSON.parse(
    await readFile(resolve("dist/media-manifest.json"), "utf8")
  );
  if (
    JSON.stringify(await inventory(resolve("dist/media-runtime"))) !==
    JSON.stringify(mediaManifest)
  )
    throw new Error("Media build inventory changed");
  for (const entry of mediaManifest)
    if (entry.type === "file")
      assets[`media/${entry.path}`] = resolve("dist/media-runtime", entry.path);
  verifyMacOSBinaries(Object.values(assets));
}

await build({
  entryPoints: [resolve("index.ts")],
  outfile: bundlePath,
  bundle: true,
  format: "cjs",
  platform: "node",
  target: `node${profile.nodeVersion.split(".")[0]}`,
  minify: true,
  sourcemap: false,
  define: {
    VERSION: JSON.stringify(version),
    NATIVE_SHA256: JSON.stringify(nativeHash),
    MEDIA_MANIFEST: JSON.stringify(mediaManifest),
    "import.meta.main": "true",
  },
});

const seaConfig = {
  main: bundlePath,
  output: resolve(distDirectory, "sea-prep.blob"),
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  execArgv: ["--no-warnings"],
  execArgvExtension: "none",
  assets,
};

if (profile.name === "standard") {
  seaConfig.mainFormat = "commonjs";
  seaConfig.output = output;
  if (executable) seaConfig.executable = resolve(executable);
  await writeFile(configPath, `${JSON.stringify(seaConfig, null, 2)}\n`);
  execFileSync(process.execPath, ["--build-sea", configPath], {
    stdio: "inherit",
  });
} else {
  await writeFile(configPath, `${JSON.stringify(seaConfig, null, 2)}\n`);
  execFileSync(process.execPath, ["--experimental-sea-config", configPath], {
    stdio: "inherit",
  });
  await copyFile(executable ? resolve(executable) : process.execPath, output);
  if (process.platform === "darwin")
    execFileSync("codesign", ["--remove-signature", output]);
  await inject(output, "NODE_SEA_BLOB", await readFile(seaConfig.output), {
    sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
    ...(process.platform === "darwin" ? { machoSegmentName: "NODE_SEA" } : {}),
  });
}
if (process.platform === "darwin")
  execFileSync("codesign", ["--force", "--sign", "-", output]);
