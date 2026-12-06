import { execFile } from "child_process";
import { realpathSync } from "fs";
import { basename, dirname, join } from "path";
import { promisify } from "util";
import { nativeBridge } from "./native-runtime.ts";

export const LIB_SYSTEM_PATH = "/usr/lib/libSystem.B.dylib";
export const PLUTIL_PATH = "/usr/bin/plutil";
export const LEAGUE_GAME_BUNDLE_ID = "com.riotgames.LeagueofLegends.GameClient";
export const SPOTIFY_BUNDLE_ID = "com.spotify.client";
export const LEAGUE_GAME_TERM_TIMEOUT_MS = 3_000;
export const LEAGUE_GAME_KILL_TIMEOUT_MS = 2_000;
export const LEAGUE_GAME_EXIT_POLL_INTERVAL_MS = 50;

export type ProcessStartTime = {
  seconds: bigint;
  microseconds: bigint;
};

export type MacOSProcessSnapshot = {
  pid: number;
  uid: number;
  executablePath: string;
  startTime: ProcessStartTime;
};

export type LeagueGameProcessIdentity = MacOSProcessSnapshot & {
  bundlePath: string;
};

export type MacOSProcessSource = {
  list: () => MacOSProcessSnapshot[];
  get: (pid: number) => MacOSProcessSnapshot | undefined;
};

export type LeagueProcessDependencies = {
  processSource: MacOSProcessSource;
  currentUid: () => number;
  canonicalizePath: (path: string) => string;
  readBundleValue: (plistPath: string, key: string) => Promise<string>;
  signal: (pid: number, signal: NodeJS.Signals) => void;
};

export type LeagueGameTerminationOptions = {
  termTimeoutMs?: number;
  killTimeoutMs?: number;
  pollIntervalMs?: number;
  wait?: (milliseconds: number) => Promise<void>;
};

const execFileAsync = promisify(execFile);

export function createNativeProcessSource(): MacOSProcessSource {
  return {
    list: () => nativeBridge().listProcesses(),
    get: (pid) => nativeBridge().getProcess(pid),
  };
}

export async function readPlistValue(
  plistPath: string,
  key: string
): Promise<string> {
  const { stdout } = await execFileAsync(
    PLUTIL_PATH,
    ["-extract", key, "raw", "-o", "-", plistPath],
    {
      encoding: "utf8",
      maxBuffer: 16 * 1_024,
    }
  );
  return stdout.trim();
}

export function createDefaultLeagueProcessDependencies(): LeagueProcessDependencies {
  return {
    processSource: createNativeProcessSource(),
    currentUid: () => process.getuid?.() ?? -1,
    canonicalizePath: (path) => realpathSync.native(path),
    readBundleValue: readPlistValue,
    signal: (pid, signal) => process.kill(pid, signal),
  };
}

function sameStartTime(
  left: ProcessStartTime,
  right: ProcessStartTime
): boolean {
  return (
    left.seconds === right.seconds && left.microseconds === right.microseconds
  );
}

function getLeagueBundlePath(
  canonicalExecutablePath: string
): string | undefined {
  const marker = "/Contents/MacOS/";
  const markerIndex = canonicalExecutablePath.lastIndexOf(marker);
  if (markerIndex <= 0) {
    return undefined;
  }

  const bundlePath = canonicalExecutablePath.slice(0, markerIndex);
  const executableName = canonicalExecutablePath.slice(
    markerIndex + marker.length
  );
  if (
    !bundlePath.endsWith(".app") ||
    !executableName ||
    executableName.includes("/")
  ) {
    return undefined;
  }

  const gameDirectory = dirname(bundlePath);
  const lolDirectory = dirname(gameDirectory);
  const contentsDirectory = dirname(lolDirectory);
  if (
    basename(gameDirectory) !== "Game" ||
    basename(lolDirectory) !== "LoL" ||
    basename(contentsDirectory) !== "Contents"
  ) {
    return undefined;
  }
  return bundlePath;
}

async function validateAppSnapshot(
  snapshot: MacOSProcessSnapshot,
  dependencies: LeagueProcessDependencies,
  bundleIdToMatch: string = LEAGUE_GAME_BUNDLE_ID
): Promise<LeagueGameProcessIdentity | undefined> {
  if (snapshot.uid !== dependencies.currentUid()) {
    return undefined;
  }

  let executablePath: string;
  try {
    executablePath = dependencies.canonicalizePath(snapshot.executablePath);
  } catch {
    return undefined;
  }
  const bundlePath =
    bundleIdToMatch === SPOTIFY_BUNDLE_ID
      ? executablePath.endsWith(".app/Contents/MacOS/Spotify")
        ? executablePath.slice(0, -"/Contents/MacOS/Spotify".length)
        : undefined
      : getLeagueBundlePath(executablePath);
  if (!bundlePath) {
    return undefined;
  }

  const plistPath = join(bundlePath, "Contents", "Info.plist");
  let bundleId: string;
  let bundleExecutable: string;
  try {
    [bundleId, bundleExecutable] = await Promise.all([
      dependencies.readBundleValue(plistPath, "CFBundleIdentifier"),
      dependencies.readBundleValue(plistPath, "CFBundleExecutable"),
    ]);
  } catch {
    return undefined;
  }

  if (
    bundleId !== bundleIdToMatch ||
    bundleExecutable !== basename(executablePath)
  ) {
    return undefined;
  }

  let expectedExecutablePath: string;
  try {
    expectedExecutablePath = dependencies.canonicalizePath(
      join(bundlePath, "Contents", "MacOS", bundleExecutable)
    );
  } catch {
    return undefined;
  }
  if (expectedExecutablePath !== executablePath) {
    return undefined;
  }

  return {
    ...snapshot,
    executablePath,
    bundlePath,
  };
}

export async function resolveLeagueGameProcesses(
  dependencies: LeagueProcessDependencies = createDefaultLeagueProcessDependencies()
): Promise<LeagueGameProcessIdentity[]> {
  return (
    await Promise.all(
      dependencies.processSource
        .list()
        .map((snapshot) => validateAppSnapshot(snapshot, dependencies))
    )
  ).filter(
    (candidate): candidate is LeagueGameProcessIdentity =>
      candidate !== undefined
  );
}

export function signalLeagueGameProcess(
  identity: LeagueGameProcessIdentity,
  signal: NodeJS.Signals,
  dependencies: LeagueProcessDependencies = createDefaultLeagueProcessDependencies()
): boolean {
  const current = dependencies.processSource.get(identity.pid);
  let currentExecutablePath: string | undefined;
  try {
    currentExecutablePath = current
      ? dependencies.canonicalizePath(current.executablePath)
      : undefined;
  } catch {
    currentExecutablePath = undefined;
  }
  if (
    !current ||
    current.uid !== identity.uid ||
    currentExecutablePath !== identity.executablePath ||
    !sameStartTime(current.startTime, identity.startTime)
  ) {
    return false;
  }
  try {
    dependencies.signal(identity.pid, signal);
  } catch (error) {
    // The app can exit between identity revalidation and kill(2).
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return false;
    }
    throw error;
  }
  return true;
}

function isLeagueGameProcessRunning(
  identity: LeagueGameProcessIdentity,
  dependencies: LeagueProcessDependencies
): boolean {
  const current = dependencies.processSource.get(identity.pid);
  let currentExecutablePath: string | undefined;
  try {
    currentExecutablePath = current
      ? dependencies.canonicalizePath(current.executablePath)
      : undefined;
  } catch {
    currentExecutablePath = undefined;
  }
  return Boolean(
    current &&
    current.uid === identity.uid &&
    currentExecutablePath === identity.executablePath &&
    sameStartTime(current.startTime, identity.startTime)
  );
}

async function waitForLeagueGameProcessExit(
  identity: LeagueGameProcessIdentity,
  timeoutMs: number,
  pollIntervalMs: number,
  dependencies: LeagueProcessDependencies,
  wait: (milliseconds: number) => Promise<void>
): Promise<boolean> {
  const pollCount = Math.ceil(timeoutMs / pollIntervalMs);
  for (let poll = 0; poll <= pollCount; poll += 1) {
    if (!isLeagueGameProcessRunning(identity, dependencies)) {
      return true;
    }
    if (poll < pollCount) {
      await wait(pollIntervalMs);
    }
  }
  return false;
}

export async function terminateLeagueGameProcesses(
  dependencies: LeagueProcessDependencies = createDefaultLeagueProcessDependencies(),
  options: LeagueGameTerminationOptions = {}
): Promise<void> {
  await terminateVerifiedProcesses(
    await resolveLeagueGameProcesses(dependencies),
    dependencies,
    options,
    "League game"
  );
}

/** Same-user native termination; no AppleScript/TCC or name-only pkill. */
export async function terminateSpotifyProcesses(
  dependencies: LeagueProcessDependencies = createDefaultLeagueProcessDependencies(),
  options: LeagueGameTerminationOptions = {}
): Promise<void> {
  const candidates = await Promise.all(
    dependencies.processSource
      .list()
      .map((snapshot) =>
        validateAppSnapshot(snapshot, dependencies, SPOTIFY_BUNDLE_ID)
      )
  );
  await terminateVerifiedProcesses(
    candidates.filter(
      (candidate): candidate is LeagueGameProcessIdentity =>
        candidate !== undefined
    ),
    dependencies,
    options,
    "Spotify"
  );
}

async function terminateVerifiedProcesses(
  identities: LeagueGameProcessIdentity[],
  dependencies: LeagueProcessDependencies,
  options: LeagueGameTerminationOptions,
  description: string
): Promise<void> {
  const {
    termTimeoutMs = LEAGUE_GAME_TERM_TIMEOUT_MS,
    killTimeoutMs = LEAGUE_GAME_KILL_TIMEOUT_MS,
    pollIntervalMs = LEAGUE_GAME_EXIT_POLL_INTERVAL_MS,
    wait = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)),
  } = options;
  for (const identity of identities) {
    if (!signalLeagueGameProcess(identity, "SIGTERM", dependencies)) {
      continue;
    }
    if (
      await waitForLeagueGameProcessExit(
        identity,
        termTimeoutMs,
        pollIntervalMs,
        dependencies,
        wait
      )
    ) {
      continue;
    }
    if (!signalLeagueGameProcess(identity, "SIGKILL", dependencies)) {
      continue;
    }
    if (
      !(await waitForLeagueGameProcessExit(
        identity,
        killTimeoutMs,
        pollIntervalMs,
        dependencies,
        wait
      ))
    ) {
      throw new Error(
        `${description} process ${identity.pid} remained alive after SIGKILL`
      );
    }
  }
}
