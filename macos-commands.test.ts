import { describe, expect, it, vi } from "vitest";
import {
  createMacOSCommands,
  FINDER_BUNDLE_ID,
  lockScreen,
  OPEN_APPLICATION_PATH,
  RETIRED_MACOS_COMMAND_IDS,
  verifyLockScreenSupport,
} from "./macos-commands.ts";
import { releaseCapturedDisplayForLock } from "./macos-display-capture.ts";

describe("createMacOSCommands", () => {
  if (process.platform === "darwin") {
    it("finds the native macOS lock function without invoking it", () => {
      expect(verifyLockScreenSupport).not.toThrow();
    });
  }

  it("defines the safe macOS command allowlist", () => {
    const commands = createMacOSCommands(vi.fn(async () => {}));

    expect(commands.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: "lock_screen", name: "Lock Screen" },
      { id: "sleep_display", name: "Sleep Display" },
    ]);
  });

  it("locks the session without AppleScript", async () => {
    const runner = vi.fn(async () => {});
    const screenLocker = vi.fn(async () => {});
    const command = createMacOSCommands(runner, screenLocker).find(
      ({ id }) => id === "lock_screen"
    );

    await command?.execute();

    expect(screenLocker).toHaveBeenCalledTimes(1);
    expect(runner).not.toHaveBeenCalled();
  });

  it("terminates Spotify and League before releasing capture and locking", async () => {
    const runner = vi.fn(async () => {});
    const releaseDisplayCapture = vi.fn(async (requestRelease) => {
      await requestRelease();
    });
    const nativeScreenLocker = vi.fn(() => {});
    const terminateLeagueProcesses = vi.fn(async () => {});
    const terminateSpotify = vi.fn(async () => {});

    await lockScreen(
      runner,
      releaseDisplayCapture,
      nativeScreenLocker,
      terminateLeagueProcesses,
      terminateSpotify
    );

    expect(terminateLeagueProcesses).toHaveBeenCalledTimes(1);
    expect(terminateSpotify).toHaveBeenCalledTimes(1);
    expect(terminateSpotify.mock.invocationCallOrder[0]).toBeLessThan(
      terminateLeagueProcesses.mock.invocationCallOrder[0]!
    );
    expect(releaseDisplayCapture).toHaveBeenCalledWith(
      expect.any(Function),
      { requestDescription: "activating Finder" }
    );
    expect(runner).toHaveBeenCalledWith(OPEN_APPLICATION_PATH, [
      "-b",
      FINDER_BUNDLE_ID,
    ]);
    expect(nativeScreenLocker).toHaveBeenCalledTimes(1);
    expect(
      terminateLeagueProcesses.mock.invocationCallOrder[0] ?? Infinity
    ).toBeLessThan(
      releaseDisplayCapture.mock.invocationCallOrder[0] ?? -Infinity
    );
    expect(runner.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(
      nativeScreenLocker.mock.invocationCallOrder[0] ?? -Infinity
    );
  });

  it("terminates League even when no display is captured", async () => {
    const runner = vi.fn(async () => {});
    const nativeScreenLocker = vi.fn(() => {});
    const terminateLeagueProcesses = vi.fn(async () => {});

    await lockScreen(
      runner,
      (requestRelease) =>
        releaseCapturedDisplayForLock(
          requestRelease,
          {},
          () => false
        ),
      nativeScreenLocker,
      terminateLeagueProcesses,
      async () => {}
    );

    expect(terminateLeagueProcesses).toHaveBeenCalledTimes(1);
    expect(runner).not.toHaveBeenCalled();
    expect(nativeScreenLocker).toHaveBeenCalledTimes(1);
  });

  it("does not lock when League termination fails", async () => {
    const runner = vi.fn(async () => {});
    const releaseDisplayCapture = vi.fn(async () => {});
    const nativeScreenLocker = vi.fn(() => {});
    const terminateLeagueProcesses = vi.fn(async () => {
      throw new Error("League game process remained alive after SIGKILL");
    });

    await expect(
      lockScreen(
        runner,
        releaseDisplayCapture,
        nativeScreenLocker,
        terminateLeagueProcesses,
        async () => {}
      )
    ).rejects.toThrow("League game process remained alive after SIGKILL");

    expect(releaseDisplayCapture).not.toHaveBeenCalled();
    expect(runner).not.toHaveBeenCalled();
    expect(nativeScreenLocker).not.toHaveBeenCalled();
  });

  it("does not call the native lock function when capture release fails", async () => {
    const runner = vi.fn(async () => {});
    const releaseDisplayCapture = vi.fn(async () => {
      throw new Error("Display remained captured");
    });
    const nativeScreenLocker = vi.fn(() => {});
    const terminateLeagueProcesses = vi.fn(async () => {});

    await expect(
      lockScreen(
        runner,
        releaseDisplayCapture,
        nativeScreenLocker,
        terminateLeagueProcesses,
        async () => {}
      )
    ).rejects.toThrow("Display remained captured");

    expect(terminateLeagueProcesses).toHaveBeenCalledTimes(1);
    expect(runner).not.toHaveBeenCalled();
    expect(nativeScreenLocker).not.toHaveBeenCalled();
  });

  it("does not report a successful lock if Spotify cannot be terminated", async () => {
    const nativeLock = vi.fn();
    const league = vi.fn(async () => {});
    const release = vi.fn(async () => {});
    await expect(lockScreen(vi.fn(), release, nativeLock, league, async () => {
      throw new Error("Spotify remained alive");
    })).rejects.toThrow("Spotify remained alive");
    expect(nativeLock).not.toHaveBeenCalled();
    expect(league).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it("sleeps the display with pmset", async () => {
    const runner = vi.fn(async () => {});
    const command = createMacOSCommands(runner).find(
      ({ id }) => id === "sleep_display"
    );

    await command?.execute();

    expect(runner).toHaveBeenCalledWith("/usr/bin/pmset", ["displaysleepnow"]);
  });

  it("retires the removed command ids", () => {
    expect(RETIRED_MACOS_COMMAND_IDS).toEqual(["start_screensaver"]);
  });
});
