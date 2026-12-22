// Free disk space of a machine, read by the worker and drawn in the Cockpit's Disques footer.
// Sizes are decimal Go (10^9 bytes), as Finder counts them. Plain values in and out; the program
// runner is given by the caller.

import { agoText } from "./agent-rows.js";

const GO = 1e9;
const GREEN_FROM = 50 * GO;
const YELLOW_FROM = 20 * GO;
export const DISK_READ_EVERY_MS = 5 * 60000;
const STALE_AFTER_MS = 2 * DISK_READ_EVERY_MS;

/** "ok" (green) from 50 Go free, "low" (yellow) from 20 Go, "critical" (red) under. */
export function diskLevel(freeBytes) {
  if (freeBytes >= GREEN_FROM) return "ok";
  if (freeBytes >= YELLOW_FROM) return "low";
  return "critical";
}

// A df -kP data line: device, 1024-byte blocks, used, available, capacity, mount. Device and
// mount may hold spaces, so the numbers are found by their shape.
const DF_LINE = /\s(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s/;

/** { totalBytes, freeBytes } from `df -kP <path>`; throws "sortie de df illisible". */
export function parseDfP(stdout) {
  const line = String(stdout ?? "").split("\n").slice(1).find((candidate) => DF_LINE.test(candidate));
  const [, blocks, , available] = line?.match(DF_LINE) ?? [];
  const totalBytes = Number(blocks) * 1024;
  const freeBytes = Number(available) * 1024;
  if (!(totalBytes > 0) || freeBytes > totalBytes) throw new Error("sortie de df illisible");
  return { totalBytes, freeBytes };
}

/** { totalBytes, freeBytes } from PowerShell's `Get-PSDrive C | Select-Object Used,Free | ConvertTo-Json`. */
export function parsePsDrive(stdout) {
  let drive;
  try {
    drive = JSON.parse(String(stdout ?? "").replace(/^﻿/, ""));
  } catch {
    drive = null;
  }
  const used = drive?.Used;
  const free = drive?.Free;
  if (!Number.isFinite(used) || !Number.isFinite(free) || used < 0 || free < 0 || used + free <= 0) throw new Error("sortie de PowerShell illisible");
  return { totalBytes: used + free, freeBytes: free };
}

/** "142 Go": decimal Go, rounded down. */
export const formatGo = (bytes) => `${Math.floor(bytes / GO)} Go`;

const READ_TIMEOUT_MS = 15000;
const DF_ON_HOME = ["sh", ["-c", 'df -kP "$HOME"']];
const POWERSHELL_DRIVE_C = ["powershell", ["-NoProfile", "-Command", "Get-PSDrive C | Select-Object Used,Free | ConvertTo-Json"]];

const firstLine = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
const failureText = (program, result) => {
  const detail = firstLine(result.stderr) || firstLine(result.stdout);
  return detail ? `${program} a échoué : ${detail}` : `${program} a échoué (code ${result.code})`;
};

/**
 * { totalBytes, freeBytes } of `machine`'s home disk (null: this computer): `df -kP "$HOME"` through
 * sh, else PowerShell's drive C when sh cannot start or df fails. `run` is herdr's exec. Throws with
 * a French reason.
 */
export async function readDiskSpace(run, machine) {
  const options = { on: machine, timeout: READ_TIMEOUT_MS };
  const df = await run(...DF_ON_HOME, options).catch(() => null);
  if (df?.code === 0) return parseDfP(df.stdout);
  const dfFailure = df ? failureText("df", df) : null;
  let result;
  try {
    result = await run(...POWERSHELL_DRIVE_C, options);
  } catch {
    throw new Error(dfFailure ?? "ni sh ni PowerShell ne répondent");
  }
  if (result.code !== 0) throw new Error(dfFailure ?? failureText("PowerShell", result));
  return parsePsDrive(result.stdout);
}

const clockText = (at) => {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

function rowOf(key, layout, disk) {
  const row = { key, name: key || "Cet ordinateur" };
  if (layout === "unavailable") return { ...row, state: "offline", tooltip: null };
  if (!(disk?.totalBytes > 0)) {
    return disk?.error ? { ...row, state: "failed", tooltip: `Lecture impossible : ${disk.error}` } : { ...row, state: "loading", tooltip: null };
  }
  const usedBytes = disk.totalBytes - disk.freeBytes;
  return {
    ...row, state: "read", level: diskLevel(disk.freeBytes), usedPercent: Math.round((usedBytes / disk.totalBytes) * 100),
    freeText: formatGo(disk.freeBytes), tooltip: `${formatGo(usedBytes)} utilisés sur ${formatGo(disk.totalBytes)} · lu à ${clockText(disk.at)}`,
  };
}

/**
 * The Disques footer: one row per machine of `machines` (herdr's machines()), this computer first,
 * from `disks` (shared "benni.cockpit.disks": { [machineKey]: { totalBytes, freeBytes, at, error } }).
 * A row's state is "read", "loading", "offline" or "failed" (no figures yet); a read that fails
 * after a good one keeps its figures, and `staleText` (« il y a 12 min ») says how old the oldest
 * shown read is once it is older than two read intervals.
 */
export function diskRows({ machines, disks, now }) {
  const layouts = new Map(machines.map((machine) => [machine.name ?? "", machine.layout]));
  const keys = ["", ...[...layouts.keys()].filter(Boolean).sort()];
  const rows = keys.map((key) => rowOf(key, layouts.get(key), disks?.[key]));
  const oldest = Math.min(...rows.filter((row) => row.state === "read").map((row) => disks[row.key].at));
  return { rows, staleText: now - oldest > STALE_AFTER_MS ? agoText(now - oldest) : null };
}
