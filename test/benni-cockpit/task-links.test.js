import { test } from "node:test";
import assert from "node:assert/strict";
import { linkAgents, tabNameFor, titleToFollow, linkCandidates, taskKey, linkInputs, tasksByMachine, splitTaskKey } from "../../mods/benni-cockpit/task-links.js";

const task = (fields) => ({ id: 12, title: "Refonte", status: "running", sessionId: null, terminal: null, updatedAt: "2026-12-10T10:00:00.000Z", ...fields });
const agent = (fields) => ({ address: "t1", machine: "", sessionId: "s-1", terminal: "t1", bindingSource: "startup", ...fields });

test("an agent is linked to the task holding its session, on its own machine only", () => {
  const tasks = { "": [task({ id: 12, sessionId: "s-1" })], wsl: [task({ id: 12, sessionId: "s-2" })] };
  const links = linkAgents([agent({}), agent({ address: "wsl/t1", machine: "wsl", sessionId: "s-9" })], tasks);
  assert.deepEqual(links.byAgent.t1, { key: taskKey("", 12), sessionChanged: false, adopt: false });
  assert.equal(links.byAgent["wsl/t1"], undefined);
  assert.deepEqual(links.byTask, { "|12": "t1" });
});

test("a Claude that shows late, on the session its launch started it with, is its task's agent and gives it that session", () => {
  const tasks = { "": [task({ sessionId: null, launchSessionId: "s-1" })] };
  const links = linkAgents([agent({ sessionId: "s-1" })], tasks);
  assert.deepEqual(links.byAgent.t1, { key: taskKey("", 12), sessionChanged: false, adopt: true });
  assert.equal(links.byTask["|12"], "t1");
});

test("a closed task never links", () => {
  const links = linkAgents([agent({})], { "": [task({ status: "closed", sessionId: "s-1" })] });
  assert.equal(links.byAgent.t1, undefined);
});

test("after /clear the terminal's task stays linked and says its session changed", () => {
  const tasks = { "": [task({ sessionId: "s-old", terminal: "t1" })] };
  const links = linkAgents([agent({ sessionId: "s-new", bindingSource: "clear" })], tasks);
  assert.equal(links.byAgent.t1.sessionChanged, true);
  assert.equal(links.byTask["|12"], "t1");
});

test("a new conversation started in the same terminal is another agent: no link", () => {
  const tasks = { "": [task({ sessionId: "s-old", terminal: "t1" })] };
  assert.equal(linkAgents([agent({ sessionId: "s-new", bindingSource: "startup" })], tasks).byAgent.t1, undefined);
});

test("a task made before its agent's session was known takes it from the terminal", () => {
  const tasks = { "": [task({ sessionId: null, terminal: "t1" })] };
  assert.deepEqual(linkAgents([agent({})], tasks).byAgent.t1, { key: "|12", sessionChanged: false, adopt: true });
});

test("an agent without a Claude session (another program) is linked by its terminal alone, with nothing to adopt", () => {
  const tasks = { "": [task({ sessionId: null, terminal: "t1" })] };
  assert.deepEqual(linkAgents([agent({ sessionId: null })], tasks).byAgent.t1, { key: "|12", sessionChanged: false, adopt: false });
  assert.equal(linkAgents([agent({ sessionId: null })], { "": [task({ sessionId: "s-1", terminal: "t1" })] }).byAgent.t1, undefined);
});

test("the tab is renamed only when nobody named it or it already carries the task's id", () => {
  assert.equal(tabNameFor({ name: "2", named: false }, 12, "Refonte du parseur"), "12 · Refonte du parseur");
  assert.equal(tabNameFor({ name: "12 · Ancien titre", named: true }, 12, "Refonte du parseur"), "12 · Refonte du parseur");
  assert.equal(tabNameFor({ name: "Mon onglet", named: true }, 12, "Refonte du parseur"), null);
  assert.equal(tabNameFor({ name: "12 · Refonte du parseur", named: true }, 12, "Refonte du parseur"), null, "already right");
  assert.equal(tabNameFor({ name: "125 · x", named: true }, 12, "y"), null, "another task's id");
});

test("the task takes the title its agent wrote, once linked by session", () => {
  assert.equal(titleToFollow(task({ title: "Idée floue" }), "Refonte du parseur"), "Refonte du parseur");
  assert.equal(titleToFollow(task({ title: "Refonte du parseur" }), "Refonte du parseur"), null);
  assert.equal(titleToFollow(task({ title: "x" }), null), null);
});

test("Lier offers this machine's tasks without a live agent, most recently changed first, filtered by the search", () => {
  const tasks = [
    task({ id: 9, status: "running", updatedAt: "2026-12-01T00:00:00.000Z" }),
    task({ id: 10, status: "running", updatedAt: "2026-12-09T00:00:00.000Z" }),
    task({ id: 11, status: "paused", updatedAt: "2026-12-05T00:00:00.000Z" }),
    task({ id: 16, status: "todo", title: "Ajouter le mode sombre", updatedAt: "2026-12-08T00:00:00.000Z" }),
    task({ id: 21, status: "idea", title: "Badge Dock", updatedAt: "2026-12-02T00:00:00.000Z" }),
    task({ id: 22, status: "closed", updatedAt: "2026-12-10T00:00:00.000Z" }),
  ];
  const linked = new Set(["|10"]);
  assert.deepEqual(linkCandidates("", tasks, linked, "").map((t) => t.id), [16, 11, 21, 9]);
  assert.deepEqual(linkCandidates("", tasks, linked, "SOMBRE").map((t) => t.id), [16]);
  assert.deepEqual(linkCandidates("", tasks, linked, "21").map((t) => t.id), [21]);
  assert.deepEqual(linkCandidates("", tasks, linked, "dock zz").map((t) => t.id), []);
});

test("what linking needs of each agent comes from the worker's model, the terminal without its machine prefix", () => {
  const model = { "wsl/t3": { machine: "wsl", sessionId: "s-3", bindingSource: "clear" }, t1: { machine: "", sessionId: null, bindingSource: null } };
  assert.deepEqual(linkInputs([{ address: "wsl/t3" }, { address: "t1" }, { address: "t9" }], model), [
    { address: "wsl/t3", machine: "wsl", sessionId: "s-3", terminal: "t3", bindingSource: "clear" },
    { address: "t1", machine: "", sessionId: null, terminal: "t1", bindingSource: null },
  ]);
});

test("the cache gives each machine's tasks, and a task key gives back its machine and id", () => {
  assert.deepEqual(tasksByMachine({ "": { tasks: [{ id: 1 }] }, wsl: { tasks: null } }), { "": [{ id: 1 }], wsl: [] });
  assert.deepEqual(splitTaskKey(taskKey("wsl", 12)), { machine: "wsl", id: 12 });
  assert.deepEqual(splitTaskKey(taskKey("", 3)), { machine: "", id: 3 });
});
