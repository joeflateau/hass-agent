import { describe, expect, it, vi } from "vitest";
import {
  SPOTIFY_BUNDLE_ID,
  terminateSpotifyProcesses,
  type LeagueProcessDependencies,
  type MacOSProcessSnapshot,
} from "./macos-league-process.ts";

const spotify: MacOSProcessSnapshot = {
  pid: 4242,
  uid: 501,
  executablePath: "/Applications/Spotify.app/Contents/MacOS/Spotify",
  startTime: { seconds: 100n, microseconds: 200n },
};

function fixture(snapshots: MacOSProcessSnapshot[] = [spotify]) {
  const current = new Map(snapshots.map((snapshot) => [snapshot.pid, snapshot]));
  const dependencies: LeagueProcessDependencies = {
    processSource: { list: () => snapshots, get: (pid) => current.get(pid) },
    currentUid: () => 501,
    canonicalizePath: (path) => path,
    readBundleValue: async (_path, key) =>
      key === "CFBundleIdentifier" ? SPOTIFY_BUNDLE_ID : "Spotify",
    signal: vi.fn((pid) => { current.delete(pid); }),
  };
  return { dependencies, current };
}

const immediate = { termTimeoutMs: 0, killTimeoutMs: 0, pollIntervalMs: 1 };

describe("Lock Screen Spotify cleanup", () => {
  it("terminates Spotify without signaling other apps or users", async () => {
    const { dependencies, current } = fixture([
      spotify,
      { ...spotify, pid: 4243, uid: 502 },
      { ...spotify, pid: 4244, executablePath: "/Applications/Riot Client.app/Contents/MacOS/RiotClientServices" },
      { ...spotify, pid: 4245, executablePath: "/Applications/Spotify.app/Contents/Frameworks/Spotify Helper.app/Contents/MacOS/Spotify Helper" },
    ]);
    await terminateSpotifyProcesses(dependencies);
    expect(dependencies.signal).toHaveBeenCalledExactlyOnceWith(spotify.pid, "SIGTERM");
    expect([...current.keys()]).toEqual([4243, 4244, 4245]);
  });

  it("accepts a verified Spotify app installed in the user's Applications", async () => {
    const { dependencies } = fixture([{ ...spotify,
      executablePath: "/Users/jotham/Applications/Spotify.app/Contents/MacOS/Spotify",
    }]);
    await terminateSpotifyProcesses(dependencies);
    expect(dependencies.signal).toHaveBeenCalledExactlyOnceWith(spotify.pid, "SIGTERM");
  });

  it("is a no-op if Spotify is not running", async () => {
    const { dependencies } = fixture([]);
    await terminateSpotifyProcesses(dependencies);
    expect(dependencies.signal).not.toHaveBeenCalled();
  });

  it.each([
    ["com.example.fake", "Spotify"],
    [SPOTIFY_BUNDLE_ID, "OtherExecutable"],
  ])("rejects mismatched bundle metadata %s / %s", async (id, executable) => {
    const { dependencies } = fixture();
    dependencies.readBundleValue = async (_path, key) =>
      key === "CFBundleIdentifier" ? id : executable;
    await terminateSpotifyProcesses(dependencies);
    expect(dependencies.signal).not.toHaveBeenCalled();
  });

  it("ignores name-only matches and unreadable bundle metadata", async () => {
    const { dependencies } = fixture([
      spotify, { ...spotify, pid: 4243, executablePath: "/usr/local/bin/Spotify" },
    ]);
    dependencies.readBundleValue = async () => { throw new Error("missing plist"); };
    await terminateSpotifyProcesses(dependencies);
    expect(dependencies.signal).not.toHaveBeenCalled();
  });

  it("escalates only the still-matching Spotify PID", async () => {
    const { dependencies, current } = fixture();
    dependencies.signal = vi.fn((pid, signal) => {
      if (signal === "SIGKILL") current.delete(pid);
    });
    await terminateSpotifyProcesses(dependencies, immediate);
    expect(vi.mocked(dependencies.signal).mock.calls).toEqual([
      [spotify.pid, "SIGTERM"], [spotify.pid, "SIGKILL"],
    ]);
  });

  it("does not signal a reused PID after async metadata reads", async () => {
    const { dependencies, current } = fixture();
    dependencies.readBundleValue = async (_path, key) => {
      current.set(spotify.pid, { ...spotify, startTime: { seconds: 101n, microseconds: 0n } });
      return key === "CFBundleIdentifier" ? SPOTIFY_BUNDLE_ID : "Spotify";
    };
    await terminateSpotifyProcesses(dependencies, immediate);
    expect(dependencies.signal).not.toHaveBeenCalled();
  });

  it("never force-kills a replacement process", async () => {
    const { dependencies, current } = fixture();
    dependencies.signal = vi.fn(() => {
      current.set(spotify.pid, { ...spotify, startTime: { seconds: 101n, microseconds: 0n } });
    });
    await terminateSpotifyProcesses(dependencies, immediate);
    expect(dependencies.signal).toHaveBeenCalledExactlyOnceWith(spotify.pid, "SIGTERM");
  });

  it("reports Spotify that remains alive even after SIGKILL", async () => {
    const { dependencies } = fixture();
    dependencies.signal = vi.fn();
    await expect(terminateSpotifyProcesses(dependencies, immediate)).rejects.toThrow(
      "Spotify process 4242 remained alive after SIGKILL"
    );
  });

  it("treats an exit racing the signal as already stopped", async () => {
    const { dependencies } = fixture();
    dependencies.signal = vi.fn(() => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    });
    await expect(terminateSpotifyProcesses(dependencies, immediate)).resolves.toBeUndefined();
  });

  it("propagates a real signaling failure", async () => {
    const { dependencies } = fixture();
    dependencies.signal = vi.fn(() => {
      throw Object.assign(new Error("permission denied"), { code: "EPERM" });
    });
    await expect(terminateSpotifyProcesses(dependencies, immediate)).rejects.toThrow("permission denied");
  });
});
