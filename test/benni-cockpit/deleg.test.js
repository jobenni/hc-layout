// The `deleg` tool spawned as an agent runs it (`python3 -I deleg.py ...`), with an environment
// built from scratch: a temp app folder, a temp HOME, a fake terminal id, and a git checkout whose
// upstream is a temp bare repo. Nothing reaches a real terminal or the real app folder.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../mods/benni-cockpit/tools/deleg.py", import.meta.url));
const PYTHON = execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim();
const GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const TERMINAL = "cockpit-test-0000";
const SESSION = "c3debd8a-59fb-459c-a2a4-e3e2390948cc";

function baseEnv(box) {
  return {
    PATH: `${dirname(GIT)}:/usr/bin:/bin`, HOME: box.home, HERDR_APP_HOME: box.appDir,
    GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@exemple.fr", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@exemple.fr",
  };
}

function git(box, cwd, ...args) {
  return execFileSync(GIT, args, { cwd, env: baseEnv(box), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** A checkout on branch feat/x, pushed to a bare origin, in a temp app folder with a bound terminal. */
function sandbox({ pushed = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cockpit-deleg-"));
  const box = { root, appDir: join(root, "herdr-app"), home: join(root, "home"), origin: join(root, "origin.git"), repo: join(root, "hc-layout") };
  mkdirSync(box.home);
  mkdirSync(join(box.appDir, "benni", "cockpit", "terminals"), { recursive: true });
  writeFileSync(join(box.appDir, "benni", "cockpit", "terminals", `${TERMINAL}.json`), JSON.stringify({ sessionId: SESSION, source: "startup" }));
  git(box, root, "init", "-q", "--bare", box.origin);
  git(box, root, "init", "-q", "-b", "main", box.repo);
  writeFileSync(join(box.repo, "README.md"), "x\n");
  mkdirSync(join(box.repo, "mods", "benni-cockpit"), { recursive: true });
  writeFileSync(join(box.repo, "mods", "benni-cockpit", "a.js"), "1\n");
  git(box, box.repo, "add", ".");
  git(box, box.repo, "commit", "-q", "-m", "first");
  git(box, box.repo, "remote", "add", "origin", box.origin);
  git(box, box.repo, "switch", "-q", "-c", "feat/x");
  if (pushed) git(box, box.repo, "push", "-q", "-u", "origin", "feat/x");
  return box;
}

function deleg(box, args, { cwd = box.repo, terminal = TERMINAL, env = {} } = {}) {
  const fullEnv = { ...baseEnv(box), ...env };
  if (terminal !== null) fullEnv.HC_TERMINAL_ID = terminal;
  return spawnSync(PYTHON, ["-I", SCRIPT, ...args], { cwd, env: fullEnv, encoding: "utf8", timeout: 20000 });
}

const requestsDir = (box) => join(box.appDir, "benni", "cockpit", "deleg", "requests");
const writeDelegations = (box, delegations) =>
  writeFileSync(join(box.appDir, "benni", "delegations.json"), JSON.stringify({ version: 1, delegations }));

test("deleg create writes one request file and prints its id", () => {
  const box = sandbox();
  const result = deleg(box, ["create", "--on", "wsl", "--", "npm", "test", "--", "-k", "lent"], { cwd: join(box.repo, "mods") });
  assert.equal(result.status, 0, result.stderr);
  const id = result.stdout.trim();
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.deepEqual(readdirSync(requestsDir(box)), [`${id}.json`]);
  const request = JSON.parse(readFileSync(join(requestsDir(box), `${id}.json`), "utf8"));
  assert.deepEqual(request.from, { session: SESSION, terminal: TERMINAL });
  assert.equal(request.machine, "wsl");
  assert.equal(request.command, "npm test -- -k lent");
  assert.equal(request.branch, "feat/x");
  assert.deepEqual(request.upstream, { remote: "origin", branch: "feat/x" });
  assert.equal(request.repo, execFileSync("realpath", [box.repo], { encoding: "utf8" }).trim());
  assert.equal(request.prefix, "mods/");
  assert.match(request.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
});

test("one quoted argument is taken as the shell line itself", () => {
  const box = sandbox();
  const result = deleg(box, ["create", "--on", "wsl", "npm ci && npm test"]);
  assert.equal(result.status, 0, result.stderr);
  const request = JSON.parse(readFileSync(join(requestsDir(box), `${result.stdout.trim()}.json`), "utf8"));
  assert.equal(request.command, "npm ci && npm test");
});

test("deleg create run inside a delegation refuses and writes nothing", () => {
  const box = sandbox();
  const result = deleg(box, ["create", "--on", "wsl", "--", "npm", "test"], { env: { COCKPIT_DELEGATION: "a1b2c3d4" } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /une délégation ne peut pas en demander une autre/);
  assert.equal(existsSync(requestsDir(box)), false);
});

test("deleg refuses a command whose program is claude, however it is wrapped", () => {
  const box = sandbox();
  for (const command of [
    ["claude", "-p", "lance les tests"], ["/usr/local/bin/claude"], ["claude -p x"], ["npm test && claude -p x"],
    ["env", "FOO=1", "claude"], ["sh", "-c", "cd app; claude -p x"], ["npx", "@anthropic-ai/claude-code"], ["timeout", "60", "claude"],
  ]) {
    const result = deleg(box, ["create", "--on", "wsl", "--", ...command]);
    assert.notEqual(result.status, 0, command.join(" "));
    assert.match(result.stderr, /jamais un agent Claude/, command.join(" "));
  }
  assert.equal(existsSync(requestsDir(box)), false);
  assert.equal(deleg(box, ["create", "--on", "wsl", "--", "npm", "run", "claude-docs"]).status, 0);
});

test("deleg refuses with « Pousse la branche avant de déléguer. » when the branch has unpushed commits or no upstream", () => {
  const ahead = sandbox();
  writeFileSync(join(ahead.repo, "README.md"), "y\n");
  git(ahead, ahead.repo, "commit", "-q", "-am", "second");
  const result = deleg(ahead, ["create", "--on", "wsl", "--", "npm", "test"]);
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.trim(), "Pousse la branche avant de déléguer.");
  const neverPushed = sandbox({ pushed: false });
  assert.equal(deleg(neverPushed, ["create", "--on", "wsl", "--", "npm", "test"]).stderr.trim(), "Pousse la branche avant de déléguer.");
  assert.equal(existsSync(requestsDir(ahead)), false);
});

test("deleg refuses outside a Herdr terminal, outside a git checkout, on a detached HEAD and without a command", () => {
  const box = sandbox();
  assert.match(deleg(box, ["create", "--on", "wsl", "--", "make"], { terminal: null }).stderr, /terminal Herdr/);
  assert.match(deleg(box, ["create", "--on", "wsl", "--", "make"], { cwd: box.home }).stderr, /dépôt git/);
  assert.match(deleg(box, ["create", "--on", "wsl"]).stderr, /commande/);
  git(box, box.repo, "switch", "-q", "--detach");
  assert.match(deleg(box, ["create", "--on", "wsl", "--", "make"]).stderr, /HEAD détaché/);
  assert.equal(existsSync(requestsDir(box)), false);
});

test("status and result read delegations.json; a request not taken yet is still « en file »", () => {
  const box = sandbox();
  const id = deleg(box, ["create", "--on", "wsl", "--", "npm", "test"]).stdout.trim();
  assert.equal(deleg(box, ["status", id]).stdout, `${id} · en file · wsl · npm test\n`);
  writeDelegations(box, [
    { id, status: "failed", machine: "wsl", command: "npm test", exitCode: 2, output: "1 failing\n", error: "", from: { terminal: TERMINAL } },
    { id: "b0000001", status: "running", machine: "wsl", command: "make e2e", exitCode: null, output: "", error: "", from: { terminal: TERMINAL } },
    { id: "b0000002", status: "refused", machine: "wsl", command: "x", exitCode: null, output: "", error: "Une délégation ne peut pas en demander une autre.", from: { terminal: "t9" } },
  ]);
  assert.equal(deleg(box, ["status", id]).stdout, `${id} · échouée (code 2) · wsl · npm test\n`);
  assert.equal(deleg(box, ["status"]).stdout, `${id} · échouée (code 2) · wsl · npm test\nb0000001 · en cours · wsl · make e2e\n`);
  assert.equal(deleg(box, ["status", "b0000002"]).stdout, "b0000002 · refusée : Une délégation ne peut pas en demander une autre. · wsl · x\n");
  const result = deleg(box, ["result", id]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "1 failing\n");
  assert.equal(result.stderr, `${id} · échouée (code 2) · wsl · npm test\n`);
  assert.equal(deleg(box, ["result", "b0000001"]).status, 3);
  assert.equal(deleg(box, ["status", "ffffffff"]).status, 1);
});

test("cancel drops a marker for a queued or running delegation, and none for one that ended", () => {
  const box = sandbox();
  const id = deleg(box, ["create", "--on", "wsl", "--", "npm", "test"]).stdout.trim();
  const cancelDir = join(box.appDir, "benni", "cockpit", "deleg", "cancel");
  assert.equal(deleg(box, ["cancel", id]).status, 0);
  assert.deepEqual(readdirSync(cancelDir), [id]);
  writeDelegations(box, [{ id: "b0000003", status: "done", machine: "wsl", command: "make", exitCode: 0, output: "", error: "", from: { terminal: TERMINAL } }]);
  const ended = deleg(box, ["cancel", "b0000003"]);
  assert.equal(ended.status, 0);
  assert.match(ended.stdout, /déjà terminée/);
  assert.deepEqual(readdirSync(cancelDir), [id]);
  assert.equal(deleg(box, ["cancel", "ffffffff"]).status, 1);
  assert.equal(deleg(box, ["cancel", "../x"]).status, 1);
});
