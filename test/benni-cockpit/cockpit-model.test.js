import { test } from "node:test";
import assert from "node:assert/strict";
import { signalOf, machineOfAgent } from "../../mods/benni-cockpit/cockpit-model.js";

const NOW = 1_800_000_000_000;
const agent = (address, extra = {}) => ({ address, pane: `p-${address}`, space: "sp1", status: "working", ...extra });

test("the signal counts the agents Herdr says are blocked", () => {
  const agents = [agent("t1", { status: "blocked" }), agent("t2"), agent("t3", { status: "blocked" }), agent("t5", { status: "idle" })];
  assert.deepEqual(signalOf(agents), { needsYou: 2, others: 0, chains: [] });
  assert.deepEqual(signalOf([]), { needsYou: 0, others: 0, chains: [] });
});

test("the signal's other waits are the launches that failed with no dialog showing them", () => {
  assert.deepEqual(signalOf([], { failedLaunches: 2 }), { needsYou: 0, others: 2, chains: [] });
});

test("a fiche ready to review or not sent counts among the other waits, as a launch failure does", () => {
  const chains = [
    { id: "c1", state: "ready", meeting: "A", startedAt: NOW },
    { id: "c2", state: "failed", meeting: "B", startedAt: NOW },
    { id: "c3", state: "transcribing", meeting: "C", startedAt: NOW },
  ];
  assert.equal(signalOf([], { failedLaunches: 1, chains }).others, 3);
});

test("the signal carries the recording chains it is given, for the tab bar's pipeline pill", () => {
  const chains = [{ id: "c1", state: "recording", meeting: "Point hebdo", startedAt: NOW }];
  assert.deepEqual(signalOf([], { chains }).chains, chains);
});

test("an agent's machine is its space's, else the prefix of its address", () => {
  const spaceMachines = new Map([["sp1", null], ["wsl/sp2", "wsl"]]);
  assert.equal(machineOfAgent({ address: "t7", space: "sp1" }, spaceMachines), null);
  assert.equal(machineOfAgent({ address: "wsl/t3", space: "wsl/sp2" }, spaceMachines), "wsl");
  assert.equal(machineOfAgent({ address: "vps/t9", space: "unknown" }, spaceMachines), "vps");
  assert.equal(machineOfAgent({ address: "t9", space: "unknown" }, spaceMachines), null);
});
