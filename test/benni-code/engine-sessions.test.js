// Which Claude holds a session, and what is left of the logins' limits, once pids are reused and hours pass.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "bn-sess-"));
process.env.BENNI_ENGINE_HOME = join(root, "etat");
const { SessionProcesses } = await import("../../mods/benni-code/engine/session-processes.js");
const { Accounts } = await import("../../mods/benni-code/engine/accounts.js");
const dir = join(root, ".claude");
const record = (pid, more) => writeFileSync(join(dir, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId: "s", status: "idle", startedAt: 1, ...more }));
let other;

before(() => {
  mkdirSync(join(dir, "sessions"), { recursive: true });
  other = spawn("sleep", ["50"], { stdio: "ignore" });
});
after(() => { other.kill(); rmSync(root, { recursive: true, force: true }); });

test("a session file whose pid now belongs to another program holds nothing open", async () => {
  const start = execFileSync("ps", ["-o", "lstart=", "-p", String(other.pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } }).trim();
  const open = async () => (await new SessionProcesses().open([dir])).map(({ pid }) => pid);
  record(other.pid, { procStart: "Mon Jan  1 00:00:00 2024" });
  assert.deepEqual(await open(), []);
  record(other.pid, { procStart: start });
  assert.deepEqual(await open(), [other.pid]);
  record(other.pid, {});
  assert.deepEqual(await open(), [other.pid], "a Claude that does not say when it started");
});

test("a process's terminal is read once, forgotten with it, and read again for the next one with its pid", async () => {
  let [clock, start, reads] = [0, "Tue Dec 22 10:00:00 2026", 0];
  const processes = new SessionProcesses({ now: () => clock, readStarts: async (pids) => new Map(pids.map((pid) => [pid, start])), readTerminal: async () => { reads += 1; return `t${reads}`; } });
  const terminal = async () => (await processes.open([dir]))[0]?.terminal;
  record(other.pid, { procStart: start });
  assert.deepEqual([await terminal(), await terminal(), reads], ["t1", "t1", 1]);
  clock += 60000;
  assert.deepEqual([await terminal(), reads], ["t1", 1], "the same process");
  start = "Tue Dec 22 11:00:00 2026";
  record(other.pid, { procStart: start });
  assert.equal(await terminal(), "t2");
  rmSync(join(dir, "sessions", `${other.pid}.json`));
  await terminal();
  assert.equal(processes.known.size, 0);
});

test("limits too old are asked again every time they are, and a login that cannot answer once an hour", async () => {
  const HOUR = 3600 * 1000;
  let clock = Date.parse("2026-12-22T10:00:00Z");
  const accounts = new Accounts(["/a/.claude", "/a/.claude-muet"], { now: () => clock });
  const asked = [];
  accounts.ask = async (login) => { asked.push(login); if (login === "/a/.claude") accounts.readings.set(login, { readAt: new Date(clock).toISOString() }); };
  const roundsFor = async (hours) => { asked.length = 0; for (let half = 0; half < hours * 120; half += 1) { await accounts.readOld(); clock += 30000; } return ["/a/.claude", "/a/.claude-muet"].map((login) => asked.filter((one) => one === login).length); };
  assert.deepEqual(await roundsFor(24), [4, 24]);
});
