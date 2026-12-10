import { test } from "node:test";
import assert from "node:assert/strict";
import { foldResting, freeze, listView, orderAgents, summaryOf } from "../../mods/benni-cockpit/agent-order.js";

const agent = (address, status = "working", since = 0) => ({ address, status, since });

test("questions come first oldest first, then Herdr-blocked agents, then the focused one, then the rest in agents() order", () => {
  const agents = [
    agent("t1"),
    agent("t2", "blocked", 500),
    agent("t3", "idle"),
    agent("t4", "done"),
    agent("t5", "blocked", 100),
    agent("t6"),
    agent("t7", "done"),
  ];
  const rows = orderAgents(agents, { askedAt: { t7: 2000, t4: 1000 }, focusedAddress: "t6" });
  assert.deepEqual(rows, [
    { address: "t4", group: "waiting" },
    { address: "t7", group: "waiting" },
    { address: "t5", group: "waiting" },
    { address: "t2", group: "waiting" },
    { address: "t6", group: "focused" },
    { address: "t1", group: "rest" },
    { address: "t3", group: "rest" },
  ]);
});

test("a focused agent that also waits stays in the first group", () => {
  const rows = orderAgents([agent("t1"), agent("t2", "blocked", 10), agent("t3", "done")], {
    askedAt: { t3: 50 },
    focusedAddress: "t2",
  });
  assert.deepEqual(rows, [
    { address: "t3", group: "waiting" },
    { address: "t2", group: "waiting" },
    { address: "t1", group: "rest" },
  ]);
});

test("while frozen a new agent appends at the end and a vanished one stays as a ghost", () => {
  const snapshot = [
    { address: "t1", group: "waiting" },
    { address: "t2", group: "focused" },
    { address: "t3", group: "rest" },
  ];
  const now = [
    { address: "t3", group: "waiting" },
    { address: "t9", group: "rest" },
    { address: "t1", group: "rest" },
  ];
  assert.deepEqual(freeze(snapshot, now), {
    rows: [
      { address: "t1", group: "rest" },
      { address: "t2", group: "focused" },
      { address: "t3", group: "waiting" },
      { address: "t9", group: "rest" },
    ],
    ghosts: ["t2"],
  });
});

test("a ghost that comes back is a row again", () => {
  const frozen = freeze([{ address: "t1", group: "rest" }, { address: "t2", group: "rest" }], [{ address: "t2", group: "rest" }]);
  const again = freeze(frozen.rows, [{ address: "t1", group: "rest" }, { address: "t2", group: "rest" }]);
  assert.deepEqual(again.ghosts, []);
  assert.deepEqual(again.rows.map((row) => row.address), ["t1", "t2"]);
});

const MINUTE = 60000;
const NOW = 1_800_000_000_000;
const row = (address, group, status, minutesSinceChange) => ({ address, group, status, changedAt: NOW - minutesSinceChange * MINUTE });

test("with more than 6 agents, idle agents unchanged for 30 min fold, never a waiting or focused one", () => {
  const rows = [
    row("t1", "waiting", "idle", 90),
    row("t2", "focused", "idle", 90),
    row("t3", "rest", "idle", 31),
    row("t4", "rest", "idle", 10),
    row("t5", "rest", "done", 90),
    row("t6", "rest", "working", 90),
    row("t7", "rest", "idle", 30),
  ];
  const { shown, resting } = foldResting(rows, NOW, { threshold: 6, idleAfterMs: 30 * MINUTE });
  assert.deepEqual(shown.map((r) => r.address), ["t1", "t2", "t4", "t5", "t6"]);
  assert.deepEqual(resting.map((r) => r.address), ["t3", "t7"]);
});

test("with 6 agents or fewer nothing folds", () => {
  const rows = ["t1", "t2", "t3", "t4", "t5", "t6"].map((address) => row(address, "rest", "idle", 120));
  const { shown, resting } = foldResting(rows, NOW, { threshold: 6, idleAfterMs: 30 * MINUTE });
  assert.equal(shown.length, 6);
  assert.deepEqual(resting, []);
});

const summaryRow = (group, status) => ({ address: "t", group, status });

test("the summary says who waits and who works, in French", () => {
  assert.deepEqual(summaryOf([summaryRow("waiting", "done"), summaryRow("rest", "working"), summaryRow("rest", "working"), summaryRow("focused", "working")]), {
    waitingText: "1 t'attend",
    workingText: "3 au travail",
  });
  assert.deepEqual(summaryOf([summaryRow("waiting", "blocked"), summaryRow("waiting", "done"), summaryRow("rest", "idle")]), {
    waitingText: "2 t'attendent",
    workingText: null,
  });
  assert.deepEqual(summaryOf([summaryRow("rest", "working"), summaryRow("rest", "working"), summaryRow("focused", "working"), summaryRow("rest", "idle")]), {
    waitingText: "Personne ne t'attend",
    workingText: "3 au travail",
  });
  assert.deepEqual(summaryOf([]), { waitingText: "Aucun agent", workingText: null });
});

test("under the pointer the list keeps its rows and its fold: nothing folds or leaves, a vanished row stays as a ghost with what it showed, a new one appends", () => {
  const before = [
    { ...row("t1", "rest", "working", 0), title: "Refonte" },
    row("t2", "rest", "working", 0),
    row("t3", "rest", "idle", 90),
    row("t4", "rest", "working", 0),
    row("t5", "rest", "working", 0),
    row("t6", "rest", "working", 0),
    row("t7", "rest", "working", 0),
  ];
  const open = listView(before, { snapshot: null, now: NOW });
  assert.deepEqual(open.resting.map((r) => r.address), ["t3"]);
  const after = [row("t2", "rest", "idle", 45), row("t3", "rest", "working", 0), ...before.slice(3), row("t8", "rest", "working", 0)];
  const frozen = listView(after, { snapshot: open.snapshot, now: NOW });
  assert.deepEqual(frozen.shown.map((r) => r.address), ["t1", "t2", "t4", "t5", "t6", "t7", "t8"]);
  assert.deepEqual(frozen.resting.map((r) => r.address), ["t3"]);
  assert.deepEqual(frozen.ghosts, ["t1"]);
  assert.equal(frozen.shown[0].title, "Refonte");
  assert.deepEqual(listView(after, { snapshot: null, now: NOW }).ghosts, []);
});
