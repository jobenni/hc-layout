// How busy this Mac is: CPU between two readings, memory as macOS can still give it, the data disk.

import { cpus, homedir, loadavg, totalmem } from "node:os";
import { statfs } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { run } from "../run.js";

const FIRST_READING_MS = 400;
const READING_TOO_CLOSE_MS = 300;
const READING_TOO_OLD_MS = 30000;
const GIB = 1024 ** 3;
const BUSY_CPU_PERCENT = 90;

function cpuTimes() {
  const all = cpus().map(({ times }) => times);
  const sum = (pick) => all.reduce((total, times) => total + pick(times), 0);
  return { at: Date.now(), idle: sum(({ idle }) => idle), total: sum(({ user, nice, sys, idle, irq }) => user + nice + sys + idle + irq) };
}

let earlier = null;

async function cpuPercent() {
  const age = earlier === null ? Infinity : Date.now() - earlier.at;
  if (age > READING_TOO_OLD_MS || age < READING_TOO_CLOSE_MS) {
    earlier = cpuTimes();
    await pause(FIRST_READING_MS);
  }
  const before = earlier;
  const after = cpuTimes();
  earlier = after;
  return after.total > before.total ? (1 - (after.idle - before.idle) / (after.total - before.total)) * 100 : 0;
}

export function availableMemory(vmStat) {
  const number = (pattern) => Number(pattern.exec(vmStat)?.[1]);
  const pages = number(/^Pages free:\s+(\d+)/m) + number(/^Pages inactive:\s+(\d+)/m) + number(/^Pages speculative:\s+(\d+)/m);
  const bytes = pages * number(/page size of (\d+) bytes/);
  if (!Number.isFinite(bytes)) throw new Error("vm_stat illisible");
  return bytes;
}

export const cpuLevel = (percent, loadPerCore) => (percent < BUSY_CPU_PERCENT || loadPerCore < 1.5 ? "none" : loadPerCore < 3 ? "elevated" : "severe");
export const memoryLevel = (kernelLevel) => (kernelLevel >= 4 ? "severe" : kernelLevel >= 2 ? "elevated" : "none");
export function diskLevel(free, total) {
  if (free < Math.min(5 * GIB, total * 0.05)) return "severe";
  return free < Math.min(20 * GIB, total * 0.15) ? "elevated" : "none";
}

export async function machineLoad() {
  const [percent, vmStat, kernelLevel, disk] = await Promise.all([
    cpuPercent(), run("vm_stat", []), run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]), statfs(homedir()),
  ]);
  const totalMemory = totalmem();
  const totalDisk = disk.blocks * disk.bsize;
  const freeDisk = disk.bavail * disk.bsize;
  const loadPerCore = loadavg()[0] / cpus().length;
  return {
    cpu: { usedPercent: Math.round(percent), cores: cpus().length, loadPerCore: Number(loadPerCore.toFixed(2)), level: cpuLevel(percent, loadPerCore) },
    memory: { usedBytes: totalMemory - availableMemory(vmStat), totalBytes: totalMemory, level: memoryLevel(Number(kernelLevel)) },
    disk: { usedBytes: totalDisk - freeDisk, freeBytes: freeDisk, totalBytes: totalDisk, level: diskLevel(freeDisk, totalDisk) },
  };
}
