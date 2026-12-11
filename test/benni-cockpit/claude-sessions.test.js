// The sessions script run with `sh` on a temp HOME, against real processes started with and
// without HC_TERMINAL_ID, then its output parsed.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_SESSIONS_SCRIPT, parseClaudeSessions } from "../../mods/benni-cockpit/claude-sessions.js";

const sleepers = [];
after(() => sleepers.forEach((child) => child.kill()));

function sleeper(env) {
  // node, not sleep: macOS hides the environment of its own binaries from ps.
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { env: { PATH: process.env.PATH, ...env }, stdio: "ignore" });
  sleepers.push(child);
  return child.pid;
}

function sessionsFile(home, configDir, pid, fields) {
  const dir = join(home, configDir, "sessions");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${pid}.json`), JSON.stringify({ pid, cwd: "/w", ...fields }, null, 2));
}

const runScript = (home) => spawnSync("sh", ["-c", CLAUDE_SESSIONS_SCRIPT], { env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" });

test("each live session started in a Herdr terminal is listed with its terminal, from every config dir", async () => {
  const home = mkdtempSync(join(tmpdir(), "cockpit-sessions-"));
  const inHerdr = sleeper({ HC_TERMINAL_ID: "t1w3" });
  const elsewhere = sleeper({ HC_TERMINAL_ID: "t9" });
  const outside = sleeper({});
  await new Promise((resolve) => setTimeout(resolve, 100));
  sessionsFile(home, ".claude", inHerdr, { sessionId: "s-1", name: "Refonte du parseur", nameSource: "user", updatedAt: 2 });
  sessionsFile(home, ".claude-synovo", elsewhere, { sessionId: "s-2", name: "hc-layout-05", nameSource: "derived", updatedAt: 1 });
  sessionsFile(home, ".claude", outside, { sessionId: "s-3", name: "Hors Herdr" });
  sessionsFile(home, ".claude", 999999, { sessionId: "s-gone", name: "Terminée" });
  const result = runScript(home);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parseClaudeSessions(result.stdout), {
    t1w3: { sessionId: "s-1", name: "Refonte du parseur" },
    t9: { sessionId: "s-2", name: null },
  });
});

test("no config dir lists nothing", () => {
  const result = runScript(mkdtempSync(join(tmpdir(), "cockpit-sessions-")));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
});

test("a terminal with two sessions keeps the most recently updated, and bad lines are skipped", () => {
  const line = (terminal, fields) => `${terminal}\t${JSON.stringify(fields)}`;
  const stdout = [
    line("t1", { sessionId: "old", name: "Avant /clear", updatedAt: 1 }),
    line("t1", { sessionId: "new", name: "Après /clear", updatedAt: 5 }),
    line("t2", { sessionId: "s-2", name: "  ", updatedAt: 1 }),
    line("../t3", { sessionId: "s-3" }),
    "t4\tpas du json",
    line("t5", { name: "sans session" }),
    "",
  ].join("\n");
  assert.deepEqual(parseClaudeSessions(stdout), {
    t1: { sessionId: "new", name: "Après /clear" },
    t2: { sessionId: "s-2", name: null },
  });
});
