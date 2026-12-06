import { createHash } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractNativeRuntime,
  nativeBridge,
  verifyNativeRuntime,
} from "./native-runtime.ts";
const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "hass-native-test-"));
  roots.push(root);
  const data = Buffer.from("signed-addon-fixture");
  const hash = createHash("sha256").update(data).digest("hex");
  return { root, data, hash };
}
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
describe("private immutable native runtime", () => {
  it("extracts exact private bytes and checks signatures on every use", () => {
    const { root, data, hash } = fixture();
    const verify = vi.fn();
    const path = extractNativeRuntime(data, hash, root, verify);
    expect(readFileSync(path)).toEqual(data);
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
    expect(extractNativeRuntime(data, hash, root, verify)).toBe(path);
    expect(verify).toHaveBeenCalledTimes(2);
  });
  it("rejects tampered embedded bytes and unsafe digest names", () => {
    const { root, data, hash } = fixture();
    expect(() =>
      extractNativeRuntime(Buffer.from("tampered"), hash, root, vi.fn())
    ).toThrow(/integrity/);
    expect(() =>
      extractNativeRuntime(data, "../escape", root, vi.fn())
    ).toThrow(/integrity/);
  });
  it("fails closed on cached corruption, unsafe permissions, and signature errors", () => {
    const { root, data, hash } = fixture();
    const path = extractNativeRuntime(data, hash, root, vi.fn());
    writeFileSync(path, "corrupt");
    expect(() => extractNativeRuntime(data, hash, root, vi.fn())).toThrow(
      /integrity/
    );
    writeFileSync(path, data);
    chmodSync(path, 0o644);
    expect(() => extractNativeRuntime(data, hash, root, vi.fn())).toThrow(
      /private/
    );
    chmodSync(path, 0o600);
    expect(() =>
      extractNativeRuntime(data, hash, root, () => {
        throw new Error("bad signature");
      })
    ).toThrow("bad signature");
    chmodSync(root, 0o755);
    expect(() => extractNativeRuntime(data, hash, root, vi.fn())).toThrow(
      /private/
    );
  });
  it("rejects cache-directory and addon symlinks", () => {
    const { root, data, hash } = fixture();
    const path = extractNativeRuntime(data, hash, root, vi.fn());
    rmSync(path);
    symlinkSync("/etc/passwd", path);
    expect(() => extractNativeRuntime(data, hash, root, vi.fn())).toThrow(
      /private/
    );
    rmSync(join(root, `native-${hash}`), { recursive: true });
    symlinkSync(root, join(root, `native-${hash}`));
    expect(() => extractNativeRuntime(data, hash, root, vi.fn())).toThrow(
      /private/
    );
  });
});
if (process.platform === "darwin") {
  it("loads native addon and probes without locking, signaling or changing displays", () => {
    expect(verifyNativeRuntime).not.toThrow();
    expect(nativeBridge().getProcess(0)).toBeUndefined();
    expect(nativeBridge().getProcess(1)).toBeUndefined();
    for (const pid of [-1, 2.5, NaN, Infinity, 4294967298]) {
      expect(nativeBridge().getProcess(pid)).toBeUndefined();
    }
  });
} else {
  it("fails clearly on unsupported native platforms without loading at import time", () => {
    expect(nativeBridge).toThrow("Native runtime requires macOS");
  });
}
