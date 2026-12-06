import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { getAsset, isSea } from "node:sea";
import type { MacOSProcessSnapshot } from "./macos-league-process.ts";

declare const NATIVE_SHA256: string;
export type NativeBridge = {
  verifySupport(): void;
  lockScreen(): void;
  onlineDisplays(): number[];
  isDisplayCaptured(display: number): boolean;
  getProcess(pid: number): MacOSProcessSnapshot | undefined;
  listProcesses(): MacOSProcessSnapshot[];
};
const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
function assertPrivate(path: string, directory: boolean): void {
  const stat = lstatSync(path);
  if (
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0 ||
    (directory ? !stat.isDirectory() : !stat.isFile())
  )
    throw new Error("Native runtime must be private and user-owned");
}

/** SEA cannot dlopen an in-memory addon. Extract immutable signed bytes privately. */
export function nativeRuntimePath(): string {
  if (process.platform !== "darwin")
    throw new Error("Native runtime requires macOS");
  if (!isSea()) return resolve("dist/native/hass-native.node");
  return extractNativeRuntime(
    Buffer.from(getAsset("native/hass-native.node")),
    NATIVE_SHA256,
    join(homedir(), "Library", "Caches", "hass-agent")
  );
}

export function extractNativeRuntime(
  data: Buffer,
  expected: string,
  root: string,
  verifySignature: (path: string) => void = (path) => {
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", path], {
      stdio: "pipe",
    });
  }
): string {
  if (!/^[a-f0-9]{64}$/.test(expected) || digest(data) !== expected)
    throw new Error("Embedded native runtime integrity check failed");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  assertPrivate(root, true);
  const destination = join(root, `native-${expected}`);
  try {
    lstatSync(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const staging = mkdtempSync(join(root, ".native-"));
    try {
      writeFileSync(join(staging, "hass-native.node"), data, {
        mode: 0o600,
        flag: "wx",
      });
      try {
        renameSync(staging, destination);
      } catch (error) {
        if (
          !["EEXIST", "ENOTEMPTY"].includes(
            (error as NodeJS.ErrnoException).code ?? ""
          )
        )
          throw error;
      }
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  assertPrivate(destination, true);
  const path = join(destination, "hass-native.node");
  assertPrivate(path, false);
  if (digest(readFileSync(path)) !== expected)
    throw new Error("Native runtime integrity check failed");
  verifySignature(path);
  return path;
}
let bridge: NativeBridge | undefined;
export function nativeBridge(): NativeBridge {
  if (!bridge) {
    const addon = { exports: {} };
    process.dlopen(addon, nativeRuntimePath());
    bridge = addon.exports as NativeBridge;
  }
  return bridge;
}

/** No locking, killing, playback, GUI activation, or permission prompts. */
export function verifyNativeRuntime(): void {
  const native = nativeBridge();
  native.verifySupport();
  for (const display of native.onlineDisplays())
    native.isDisplayCaptured(display);
  const self = native.getProcess(process.pid);
  if (
    !self ||
    self.pid !== process.pid ||
    self.uid !== process.getuid?.() ||
    !self.executablePath ||
    self.startTime.seconds <= 0n ||
    self.startTime.microseconds < 0n ||
    self.startTime.microseconds >= 1000000n ||
    !native
      .listProcesses()
      .some(
        (p) =>
          p.pid === process.pid &&
          p.startTime.seconds === self.startTime.seconds &&
          p.startTime.microseconds === self.startTime.microseconds
      )
  ) {
    throw new Error("Native process identity probe failed");
  }
}
