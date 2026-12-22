import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as processes from "../../mods/benni-code/engine/session-processes.js";

const HOUR_MS = 3600000;
const [SessionProcesses] = Object.values(processes).filter((value) => typeof value === "function" && value.prototype?.open);

test("a session whose check expires while another is being read stays listed", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "benni-sessions-"));
  t.after(() => rm(dir, { recursive: true }));
  await mkdir(join(dir, "sessions"));
  const alive = [process.pid, process.ppid];
  const record = (pid) => writeFile(join(dir, "sessions", `${pid}.json`), JSON.stringify({ sessionId: `s${pid}`, pid }));
  let clock = 0;
  let isSlow = false;
  const sessions = new SessionProcesses({
    now: () => clock,
    readStarts: async (pids) => { if (isSlow) clock += HOUR_MS; return new Map(pids.map((pid) => [pid, "start"])); },
    readTerminal: async (pid) => `t${pid}`,
  });
  await record(alive[0]);
  await sessions.open([dir]);
  await record(alive[1]);
  isSlow = true;
  const open = await sessions.open([dir]);
  assert.deepEqual(open.map(({ sessionId, terminal }) => [sessionId, terminal]).sort(), alive.map((pid) => [`s${pid}`, `t${pid}`]).sort());
});
