import { test } from "node:test";
import assert from "node:assert/strict";
import { diskLevel, parseDfP, parsePsDrive, formatGo, readDiskSpace, diskRows } from "../../mods/benni-cockpit/disk.js";

test("50 Go free and more is green, from 20 Go to under 50 Go yellow, under 20 Go red, in decimal Go", () => {
  assert.equal(diskLevel(142000000000), "ok");
  assert.equal(diskLevel(50000000000), "ok");
  assert.equal(diskLevel(49999999999), "low");
  assert.equal(diskLevel(20000000000), "low");
  assert.equal(diskLevel(19999999999), "critical");
  assert.equal(diskLevel(0), "critical");
});

const MAC_DF = [
  "Filesystem   1024-blocks      Used Available Capacity  Mounted on",
  "/dev/disk3s5   482797652 409656844  41238944    91%    /System/Volumes/Data",
  "",
].join("\n");

test("a df -kP output gives the disk's total and free bytes, taken from 1024-byte blocks", () => {
  assert.deepEqual(parseDfP(MAC_DF), { totalBytes: 494384795648, freeBytes: 42228678656 });
});

test("a df -kP line whose device and mount point hold spaces still reads", () => {
  const text = "Filesystem 1024-blocks Used Available Capacity Mounted on\nmap auto home  1000 400 500  45% /Volumes/My Disk\n";
  assert.deepEqual(parseDfP(text), { totalBytes: 1024000, freeBytes: 512000 });
});

test("a garbled or empty df output is refused with a reason", () => {
  assert.throws(() => parseDfP(""), { message: "sortie de df illisible" });
  assert.throws(() => parseDfP("df: /nope: No such file or directory\n"), { message: "sortie de df illisible" });
  assert.throws(() => parseDfP("Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 0 0 0 0% /\n"), { message: "sortie de df illisible" });
});

test("PowerShell's Used and Free of drive C give the total and free bytes, BOM and CRLF included", () => {
  const text = "﻿{\r\n    \"Used\":  352000000000,\r\n    \"Free\":  142999999999\r\n}\r\n";
  assert.deepEqual(parsePsDrive(text), { totalBytes: 494999999999, freeBytes: 142999999999 });
});

test("a PowerShell output without numbers for Used and Free is refused with a reason", () => {
  assert.throws(() => parsePsDrive(""), { message: "sortie de PowerShell illisible" });
  assert.throws(() => parsePsDrive("{\"Used\": null, \"Free\": null}"), { message: "sortie de PowerShell illisible" });
  assert.throws(() => parsePsDrive("Get-PSDrive : Cannot find drive."), { message: "sortie de PowerShell illisible" });
});

test("sizes read in decimal Go, rounded down", () => {
  assert.equal(formatGo(142999999999), "142 Go");
  assert.equal(formatGo(142000000000), "142 Go");
  assert.equal(formatGo(999999999), "0 Go");
});

const DF_COMMAND = ["sh", ["-c", 'df -kP "$HOME"']];
const PS_COMMAND = ["powershell", ["-NoProfile", "-Command", "Get-PSDrive C | Select-Object Used,Free | ConvertTo-Json"]];
const PS_OUTPUT = "{\r\n    \"Used\":  352000000000,\r\n    \"Free\":  142000000000\r\n}\r\n";

// A machine that answers only the programs it has; every call is noted with its options.
function machineWith(programs) {
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, options });
    const answer = programs[command];
    if (!answer) throw new Error(`${command}: not found`);
    assert.deepEqual([command, args], command === "sh" ? DF_COMMAND : PS_COMMAND);
    return answer;
  };
  return { run, calls };
}

test("a Unix machine is read with df -kP on its home, on that machine, within 15 s", async () => {
  const { run, calls } = machineWith({ sh: { code: 0, stdout: MAC_DF, stderr: "" } });
  assert.deepEqual(await readDiskSpace(run, "wsl"), { totalBytes: 494384795648, freeBytes: 42228678656 });
  assert.deepEqual(calls.map(({ command, options }) => [command, options]), [["sh", { on: "wsl", timeout: 15000 }]]);
});

test("a machine without sh is read through PowerShell's drive C", async () => {
  const { run, calls } = machineWith({ powershell: { code: 0, stdout: PS_OUTPUT, stderr: "" } });
  assert.deepEqual(await readDiskSpace(run, null), { totalBytes: 494000000000, freeBytes: 142000000000 });
  assert.deepEqual(calls.map(({ command, options }) => [command, options]), [["sh", { on: null, timeout: 15000 }], ["powershell", { on: null, timeout: 15000 }]]);
});

test("when df fails, PowerShell is tried, and df's error is the reason if PowerShell is absent too", async () => {
  const withPowerShell = machineWith({ sh: { code: 127, stdout: "", stderr: "sh: df: not found\n" }, powershell: { code: 0, stdout: PS_OUTPUT, stderr: "" } });
  assert.deepEqual(await readDiskSpace(withPowerShell.run, "pc"), { totalBytes: 494000000000, freeBytes: 142000000000 });
  const without = machineWith({ sh: { code: 127, stdout: "", stderr: "sh: df: not found\n" } });
  await assert.rejects(readDiskSpace(without.run, "box"), { message: "df a échoué : sh: df: not found" });
  const silent = machineWith({ sh: { code: 1, stdout: "", stderr: "" } });
  await assert.rejects(readDiskSpace(silent.run, "box"), { message: "df a échoué (code 1)" });
});

test("a machine where neither sh nor PowerShell starts says so", async () => {
  const { run } = machineWith({});
  await assert.rejects(readDiskSpace(run, "box"), { message: "ni sh ni PowerShell ne répondent" });
});

test("a PowerShell that fails gives its own error when sh could not start", async () => {
  const { run } = machineWith({ powershell: { code: 1, stdout: "", stderr: "Get-PSDrive : Cannot find drive C.\r\nAt line:1\r\n" } });
  await assert.rejects(readDiskSpace(run, "pc"), { message: "PowerShell a échoué : Get-PSDrive : Cannot find drive C." });
});

test("a df that answers garbage is refused without trying PowerShell", async () => {
  const { run, calls } = machineWith({ sh: { code: 0, stdout: "nonsense\n", stderr: "" }, powershell: { code: 0, stdout: PS_OUTPUT, stderr: "" } });
  await assert.rejects(readDiskSpace(run, null), { message: "sortie de df illisible" });
  assert.equal(calls.length, 1);
});

const MINUTE = 60000;
const READ_AT = new Date(2026, 11, 10, 14, 32).getTime();
const here = { name: null, layout: "ready" };

test("one row per machine: this computer first as « Cet ordinateur », then the others by name", () => {
  const machines = [{ name: "wsl", layout: "ready" }, here, { name: "eve", layout: "ready" }];
  assert.deepEqual(diskRows({ machines, disks: {}, now: READ_AT }).rows.map((row) => [row.key, row.name]), [["", "Cet ordinateur"], ["eve", "eve"], ["wsl", "wsl"]]);
  assert.deepEqual(diskRows({ machines: [], disks: {}, now: READ_AT }).rows.map((row) => row.name), ["Cet ordinateur"]);
});

test("a read disk shows its free Go, its used share as the bar and its colour, with the full figures in the tooltip", () => {
  const disks = { "": { totalBytes: 494999999999, freeBytes: 142999999999, at: READ_AT, error: "" } };
  const [row] = diskRows({ machines: [here], disks, now: READ_AT + MINUTE }).rows;
  assert.deepEqual(row, {
    key: "", name: "Cet ordinateur", state: "read", level: "ok", usedPercent: 71, freeText: "142 Go",
    tooltip: "352 Go utilisés sur 494 Go · lu à 14:32",
  });
  const low = diskRows({ machines: [here], disks: { "": { totalBytes: 494384795648, freeBytes: 42228678656, at: new Date(2026, 11, 10, 9, 5).getTime(), error: "" } }, now: READ_AT }).rows[0];
  assert.deepEqual([low.level, low.usedPercent, low.freeText, low.tooltip], ["low", 91, "42 Go", "452 Go utilisés sur 494 Go · lu à 09:05"]);
});

test("a machine not read yet is loading, an offline one is offline whatever was read, a failed read gives its reason", () => {
  const machines = [here, { name: "nas", layout: "loading" }, { name: "vps", layout: "unavailable" }, { name: "pc", layout: "ready" }];
  const disks = {
    vps: { totalBytes: 100e9, freeBytes: 10e9, at: READ_AT, error: "" },
    pc: { totalBytes: null, freeBytes: null, at: null, error: "ni sh ni PowerShell ne répondent" },
  };
  const rows = diskRows({ machines, disks, now: READ_AT }).rows;
  assert.deepEqual(rows.map((row) => [row.name, row.state, row.tooltip]), [
    ["Cet ordinateur", "loading", null],
    ["nas", "loading", null],
    ["pc", "failed", "Lecture impossible : ni sh ni PowerShell ne répondent"],
    ["vps", "offline", null],
  ]);
});

test("the title says how old the reads are only once the oldest shown read is older than two intervals", () => {
  const read = (at) => ({ totalBytes: 100e9, freeBytes: 60e9, at, error: "" });
  const machines = [here, { name: "wsl", layout: "ready" }, { name: "vps", layout: "unavailable" }];
  const disks = { "": read(READ_AT), wsl: read(READ_AT - 2 * MINUTE), vps: read(READ_AT - 60 * MINUTE) };
  assert.equal(diskRows({ machines, disks, now: READ_AT + 8 * MINUTE }).staleText, null);
  assert.equal(diskRows({ machines, disks, now: READ_AT + 10 * MINUTE }).staleText, "il y a 12 min");
  assert.equal(diskRows({ machines: [here], disks: {}, now: READ_AT }).staleText, null);
});

test("a read that fails after a good one keeps the last figures, and the title ages from the good one", () => {
  const disks = { "": { totalBytes: 494999999999, freeBytes: 142999999999, at: READ_AT, error: "df a échoué (code 1)" } };
  const later = diskRows({ machines: [here], disks, now: READ_AT + 15 * MINUTE });
  assert.deepEqual([later.rows[0].state, later.rows[0].freeText, later.rows[0].tooltip], ["read", "142 Go", "352 Go utilisés sur 494 Go · lu à 14:32"]);
  assert.equal(later.staleText, "il y a 15 min");
});
