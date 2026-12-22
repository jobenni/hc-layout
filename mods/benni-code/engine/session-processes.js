// The Claude Code processes that hold a session open, from the file each one keeps in its config folder.
// A file may outlive its process, whose pid then goes to another program: both starts must agree.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./run.js";

const CHECKED_AGAIN_MS = 30000;

/** `ps` prints the start as Claude Code records it: in English, in UTC. */
const startsOf = async (pids) => {
  const lines = (await run("/usr/bin/env", ["LC_ALL=C", "TZ=UTC", "ps", "-o", "pid=,lstart=", "-p", pids.join(",")], { okCodes: [0, 1] })).split("\n");
  return new Map(lines.map((line) => /^\s*(\d+)\s+(.+?)\s*$/.exec(line)).filter(Boolean).map(([, pid, start]) => [Number(pid), oneSpaced(start)]));
};
const oneSpaced = (text) => text.trim().replace(/\s+/g, " ");

/** The Herdr terminal a process runs in. Its environment may hold secrets: only this one name is kept. */
async function terminalOf(pid) {
  const command = await run("ps", ["eww", "-p", String(pid), "-o", "command="]).catch(() => "");
  return / HC_TERMINAL_ID=(\S+)/.exec(command)?.[1] ?? null;
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function recordsOf(dir) {
  const folder = join(dir, "sessions");
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^\d+\.json$/.test(name));
  const records = await Promise.all(names.map((name) => readFile(join(folder, name), "utf8").then(JSON.parse, () => null)));
  return records.filter((record) => record?.sessionId && Number.isInteger(record.pid) && isAlive(record.pid));
}

export class SessionProcesses {
  /** pid → { recordedStart, start, terminal, checkedAt }, for the processes of the last reading only. */
  known = new Map();

  constructor({ now = Date.now, readStarts = startsOf, readTerminal = terminalOf } = {}) {
    Object.assign(this, { now, readStarts, readTerminal });
  }

  /** → Claude's records of the sessions open now, each with its `terminal`. */
  async open(dirs) {
    const records = (await Promise.all(dirs.map(recordsOf))).flat();
    const isFresh = ({ pid, procStart }) => { const known = this.known.get(pid); return known && known.recordedStart === procStart && this.now() - known.checkedAt < CHECKED_AGAIN_MS; };
    // Settled once: a check may expire while the others are being read.
    const fresh = records.filter(isFresh);
    const stale = records.filter((record) => !fresh.includes(record));
    const starts = stale.length > 0 ? await this.readStarts(stale.map(({ pid }) => pid)) : new Map();
    const checked = await Promise.all(stale.map(async ({ pid, procStart }) => {
      const start = starts.get(pid) ?? null;
      const last = this.known.get(pid);
      return [pid, { recordedStart: procStart, start, terminal: last && last.start === start ? last.terminal : await this.readTerminal(pid), checkedAt: this.now() }];
    }));
    this.known = new Map([...fresh.map(({ pid }) => [pid, this.known.get(pid)]), ...checked]);
    // Without a recorded start, or when ps does not answer, nothing says that it is another program.
    const isSame = ({ pid, procStart }) => { const { start } = this.known.get(pid); return !procStart || start === null || oneSpaced(procStart) === start; };
    return records.filter(isSame).map((record) => ({ ...record, terminal: this.known.get(record.pid).terminal }));
  }
}
