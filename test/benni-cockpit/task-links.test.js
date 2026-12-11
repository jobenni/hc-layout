import { test } from "node:test";
import assert from "node:assert/strict";
import { linkAgents, linkCandidates, taskKey, linkInputs, tasksByMachine, splitTaskKey, sessionOfArgv } from "../../mods/benni-cockpit/task-links.js";

const task = (fields) => ({ id: 12, title: "Refonte", status: "running", sessionId: null, terminal: null, updatedAt: "2026-12-10T10:00:00.000Z", ...fields });
const agent = (fields) => ({ address: "t1", machine: "", sessionId: "s-1", terminal: "t1", ...fields });

test("an agent is linked to the task holding its session, on its own machine only", () => {
  const tasks = { "": [task({ id: 12, sessionId: "s-1" })], wsl: [task({ id: 12, sessionId: "s-2" })] };
  const links = linkAgents([agent({}), agent({ address: "wsl/t1", machine: "wsl", sessionId: "s-9" })], tasks);
  assert.deepEqual(links.byAgent.t1, { key: taskKey("", 12), adopt: false });
  assert.equal(links.byAgent["wsl/t1"], undefined);
  assert.deepEqual(links.byTask, { "|12": "t1" });
});

test("a Claude that shows late, on the session its launch started it with, is its task's agent and gives it that session", () => {
  const tasks = { "": [task({ sessionId: null, launchSessionId: "s-1" })] };
  const links = linkAgents([agent({ sessionId: "s-1" })], tasks);
  assert.deepEqual(links.byAgent.t1, { key: taskKey("", 12), adopt: true });
  assert.equal(links.byTask["|12"], "t1");
});

test("a new conversation started in the same terminal is another agent: no link", () => {
  const tasks = { "": [task({ sessionId: "s-old", terminal: "t1" })] };
  assert.equal(linkAgents([agent({ sessionId: "s-new" })], tasks).byAgent.t1, undefined);
});

test("a task made before its agent's session was known takes it from the terminal", () => {
  const tasks = { "": [task({ sessionId: null, terminal: "t1" })] };
  assert.deepEqual(linkAgents([agent({})], tasks).byAgent.t1, { key: "|12", adopt: true });
});

test("an agent without a Claude session (another program) is linked by its terminal alone, with nothing to adopt", () => {
  const tasks = { "": [task({ sessionId: null, terminal: "t1" })] };
  assert.deepEqual(linkAgents([agent({ sessionId: null })], tasks).byAgent.t1, { key: "|12", adopt: false });
  assert.equal(linkAgents([agent({ sessionId: null })], { "": [task({ sessionId: "s-1", terminal: "t1" })] }).byAgent.t1, undefined);
});

test("Lier offers this machine's tasks without a live agent, most recently changed first, filtered by the search", () => {
  const tasks = [
    task({ id: 9, status: "running", updatedAt: "2026-12-01T00:00:00.000Z" }),
    task({ id: 10, status: "running", updatedAt: "2026-12-09T00:00:00.000Z" }),
    task({ id: 11, status: "paused", updatedAt: "2026-12-05T00:00:00.000Z" }),
    task({ id: 16, status: "todo", title: "Ajouter le mode sombre", updatedAt: "2026-12-08T00:00:00.000Z" }),
    task({ id: 21, status: "idea", title: "Badge Dock", updatedAt: "2026-12-02T00:00:00.000Z" }),
  ];
  const linked = new Set(["|10"]);
  assert.deepEqual(linkCandidates("", tasks, linked, "").map((t) => t.id), [16, 11, 21, 9]);
  assert.deepEqual(linkCandidates("", tasks, linked, "SOMBRE").map((t) => t.id), [16]);
  assert.deepEqual(linkCandidates("", tasks, linked, "21").map((t) => t.id), [21]);
  assert.deepEqual(linkCandidates("", tasks, linked, "dock zz").map((t) => t.id), []);
});

test("what linking needs of each agent: its machine, the session its terminal was started on, the terminal without its machine prefix", () => {
  const spaces = [{ id: "sp1", machine: null }, { id: "wsl/sp2", machine: "wsl" }];
  const terminals = [
    { address: "wsl/t3", argv: ["sh", "-c", "…", "sh", "--resume", "s-3"] },
    { address: "t1", argv: ["claude"] },
  ];
  assert.deepEqual(linkInputs([{ address: "wsl/t3", space: "wsl/sp2" }, { address: "t1", space: "sp1" }, { address: "t9", space: "sp1" }], { spaces, terminals }), [
    { address: "wsl/t3", machine: "wsl", sessionId: "s-3", sessionName: null, terminal: "t3" },
    { address: "t1", machine: "", sessionId: null, sessionName: null, terminal: "t1" },
    { address: "t9", machine: "", sessionId: null, sessionName: null, terminal: "t9" },
  ]);
});

test("a terminal's running Claude session gives the agent its name, and its session when the argv has none", () => {
  const spaces = [{ id: "sp1", machine: null }, { id: "wsl/sp2", machine: "wsl" }];
  const terminals = [{ address: "t1", argv: ["sh", "--session-id", "s-launch"] }, { address: "t2", argv: ["claude"] }];
  const sessions = {
    "": { t1: { sessionId: "s-after-clear", name: "Refonte" }, t2: { sessionId: "s-hand", name: null } },
    wsl: { t3: { sessionId: "s-wsl", name: "Export CSV" } },
  };
  const agents = [{ address: "t1", space: "sp1" }, { address: "t2", space: "sp1" }, { address: "wsl/t3", space: "wsl/sp2" }];
  assert.deepEqual(linkInputs(agents, { spaces, terminals, sessions }), [
    { address: "t1", machine: "", sessionId: "s-launch", sessionName: "Refonte", terminal: "t1" },
    { address: "t2", machine: "", sessionId: "s-hand", sessionName: null, terminal: "t2" },
    { address: "wsl/t3", machine: "wsl", sessionId: "s-wsl", sessionName: "Export CSV", terminal: "t3" },
  ]);
});

test("a terminal's session is the value after --session-id or --resume, and nothing without one", () => {
  assert.equal(sessionOfArgv(["sh", "--session-id", "aaa", "-n", "1 · x"]), "aaa");
  assert.equal(sessionOfArgv(["sh", "--resume", "bbb"]), "bbb");
  assert.equal(sessionOfArgv(["claude", "--resume"]), null);
  assert.equal(sessionOfArgv(["claude", "--resume", "--model", "opus"]), null);
  assert.equal(sessionOfArgv(["claude"]), null);
  assert.equal(sessionOfArgv(undefined), null);
});

test("the cache gives each machine's tasks, and a task key gives back its machine and id", () => {
  assert.deepEqual(tasksByMachine({ "": { tasks: [{ id: 1 }] }, wsl: { tasks: null } }), { "": [{ id: 1 }], wsl: [] });
  assert.deepEqual(splitTaskKey(taskKey("wsl", 12)), { machine: "wsl", id: 12 });
  assert.deepEqual(splitTaskKey(taskKey("", 3)), { machine: "", id: 3 });
});
