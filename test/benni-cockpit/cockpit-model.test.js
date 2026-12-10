import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAgentsModel, signalOf, questionNotice, askers, machineOfAgent } from "../../mods/benni-cockpit/cockpit-model.js";

const NOW = 1_800_000_000_000;
const agent = (address, extra = {}) => ({ address, pane: `p-${address}`, space: "sp1", status: "working", tab_name: "1", named: false, title: "claude", program: { name: "Claude Code" }, ...extra });
const contractOf = (files, sessions) => ({ sessions, files, asking: Object.keys(files).filter((id) => files[id].ask) });
const files = (extra = {}) => ({ title: "Refonte du parseur", steps: null, report: null, ask: null, readError: null, ...extra });

test("each live agent gets its machine, session and contract, read from its machine's contract", () => {
  const model = buildAgentsModel([agent("t7"), agent("wsl/t3")], {
    machineOf: (a) => (a.address.startsWith("wsl/") ? "wsl" : null),
    contracts: {
      "": contractOf({ s1: files() }, { t7: { sessionId: "s1", bindingSource: "startup" } }),
      wsl: contractOf({ s9: files({ title: "Export CSV" }) }, { t3: { sessionId: "s9", bindingSource: null } }),
    },
    previous: {},
    now: NOW,
  });

  assert.equal(model.t7.machine, "");
  assert.equal(model.t7.sessionId, "s1");
  assert.equal(model.t7.bindingSource, "startup");
  assert.equal(model.t7.title, "Refonte du parseur");
  assert.equal(model["wsl/t3"].machine, "wsl");
  assert.equal(model["wsl/t3"].title, "Export CSV");
});

const here = { machineOf: () => null };
const t7In = (contractFiles) => ({ "": contractOf({ s1: files(contractFiles) }, { t7: { sessionId: "s1", bindingSource: null } }) });

test("a question keeps the time it was first seen while it stays, even edited", () => {
  const first = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ ask: "On garde ?" }), previous: {}, now: NOW });
  assert.equal(first.t7.askAt, NOW);

  const edited = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ ask: "On garde l'ancien ?" }), previous: first, now: NOW + 60000 });
  assert.equal(edited.t7.askAt, NOW);

  const answered = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ ask: null }), previous: edited, now: NOW + 120000 });
  assert.equal(answered.t7.askAt, null);

  const askedAgain = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ ask: "Et maintenant ?" }), previous: answered, now: NOW + 180000 });
  assert.equal(askedAgain.t7.askAt, NOW + 180000);
});

test("a report keeps the time it was first seen until its lines change", () => {
  const report = (lines) => ({ report: { lines, truncated: false } });
  const first = buildAgentsModel([agent("t7")], { ...here, contracts: t7In(report(["Lu."])), previous: {}, now: NOW });
  const same = buildAgentsModel([agent("t7")], { ...here, contracts: t7In(report(["Lu."])), previous: first, now: NOW + 60000 });
  const rewritten = buildAgentsModel([agent("t7")], { ...here, contracts: t7In(report(["Lu.", "Écrit."])), previous: same, now: NOW + 120000 });

  assert.equal(first.t7.reportAt, NOW);
  assert.equal(same.t7.reportAt, NOW);
  assert.equal(rewritten.t7.reportAt, NOW + 120000);
});

test("an agent whose machine could not be read keeps what was known of it", () => {
  const known = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ ask: "On garde ?" }), previous: {}, now: NOW });
  const unread = buildAgentsModel([agent("t7"), agent("t8")], { ...here, contracts: {}, previous: known, now: NOW + 60000 });

  assert.deepEqual(unread.t7, known.t7);
  assert.equal(unread.t8.sessionId, null);
  assert.equal(unread.t8.title, null);
  assert.equal(unread.t8.machine, "");
});

test("a published entry stays small: 50 steps at most and a question of 2000 characters at most", () => {
  const items = Array.from({ length: 80 }, (_, index) => ({ text: `étape ${index}`, done: index < 60 }));
  const steps = { done: 60, total: 80, current: "étape 60", currentIndex: 60, items };
  const model = buildAgentsModel([agent("t7")], { ...here, contracts: t7In({ steps, ask: "x".repeat(5000) }), previous: {}, now: NOW });

  assert.equal(model.t7.steps.items.length, 50);
  assert.equal(model.t7.steps.done, 60);
  assert.equal(model.t7.steps.total, 80);
  assert.equal([...model.t7.ask].length, 2000);
});

test("the signal counts once each agent waiting on Johan, by a question or Herdr's blocked", () => {
  const agents = [agent("t1", { status: "blocked" }), agent("t2"), agent("t3", { status: "blocked" }), agent("t4"), agent("t5", { status: "idle" })];
  const model = { t1: { ask: null }, t2: { ask: "On garde ?" }, t3: { ask: "Et ça ?" }, t4: { ask: null } };

  assert.deepEqual(signalOf(agents, model), { needsYou: 3, others: 0, chains: [] });
  assert.deepEqual(signalOf([], {}), { needsYou: 0, others: 0, chains: [] });
});

test("the signal's other waits are the launches that failed with no dialog showing them", () => {
  assert.deepEqual(signalOf([], {}, { failedLaunches: 2 }), { needsYou: 0, others: 2, chains: [] });
});

test("a fiche ready to review or not sent counts among the other waits, as a launch failure does", () => {
  const chains = [
    { id: "c1", state: "ready", meeting: "A", startedAt: NOW },
    { id: "c2", state: "failed", meeting: "B", startedAt: NOW },
    { id: "c3", state: "transcribing", meeting: "C", startedAt: NOW },
  ];
  assert.equal(signalOf([], {}, { failedLaunches: 1, chains }).others, 3);
});

test("the signal carries the recording chains it is given, for the tab bar's pipeline pill", () => {
  const chains = [{ id: "c1", state: "recording", meeting: "Point hebdo", startedAt: NOW }];
  assert.deepEqual(signalOf([], {}, { chains }).chains, chains);
});

test("one new question gives a toast titled by the agent, with its first line, that goes to its pane", () => {
  const agents = [agent("t7")];
  const model = { t7: { machine: "", sessionId: "s1", title: "Refonte du parseur", ask: "On garde l'ancien format ?\nSinon je migre." } };
  const notice = questionNotice({ kind: "single", keys: ["|s1"], sound: true }, askers(agents, model));

  assert.deepEqual(notice, {
    title: "Question · Refonte du parseur",
    body: "On garde l'ancien format ?",
    level: "error",
    action: { name: "pane.focus", args: { pane: "p-t7" } },
    sound: true,
  });
});

test("an agent that has not named itself is called by its pane name, else its terminal title, else its program", () => {
  const model = { t1: { machine: "", sessionId: "a", title: null, ask: "?" }, t2: { machine: "", sessionId: "b", title: null, ask: "?" }, t3: { machine: "", sessionId: "c", title: null, ask: "?" } };
  const agents = [agent("t1", { pane_name: "revue" }), agent("t2", { title: "✳ Parser" }), agent("t3", { title: "" })];
  const titleOf = (key) => questionNotice({ kind: "single", keys: [key], sound: true }, askers(agents, model)).title;

  assert.equal(titleOf("|a"), "Question · revue");
  assert.equal(titleOf("|b"), "Question · ✳ Parser");
  assert.equal(titleOf("|c"), "Question · Claude Code");
});

test("several questions at once give one toast naming the agents, that opens the Cockpit", () => {
  const agents = [agent("t7"), agent("wsl/t3")];
  const model = {
    t7: { machine: "", sessionId: "s1", title: "Refonte du parseur", ask: "?" },
    "wsl/t3": { machine: "wsl", sessionId: "s9", title: "Export CSV", ask: "?" },
  };
  const notice = questionNotice({ kind: "burst", keys: ["|s1", "wsl|s9"], sound: false }, askers(agents, model));

  assert.deepEqual(notice, {
    title: "2 agents ont une question",
    body: "Refonte du parseur · Export CSV",
    level: "error",
    action: { name: "layout.show", args: { id: "cockpit" } },
    sound: false,
  });
});

test("a single question inside a burst window reads like a single one, without sound", () => {
  const agents = [agent("t7")];
  const model = { t7: { machine: "", sessionId: "s1", title: "Refonte du parseur", ask: "On garde ?" } };
  const notice = questionNotice({ kind: "burst", keys: ["|s1"], sound: false }, askers(agents, model));

  assert.equal(notice.title, "Question · Refonte du parseur");
  assert.equal(notice.sound, false);
  assert.deepEqual(notice.action, { name: "pane.focus", args: { pane: "p-t7" } });
});

test("a question whose agent is gone gives no toast", () => {
  assert.equal(questionNotice({ kind: "single", keys: ["|gone"], sound: true }, askers([], {})), null);
});

test("an agent's machine is its space's, else the prefix of its address", () => {
  const spaceMachines = new Map([["sp1", null], ["wsl/sp2", "wsl"]]);
  assert.equal(machineOfAgent({ address: "t7", space: "sp1" }, spaceMachines), null);
  assert.equal(machineOfAgent({ address: "wsl/t3", space: "wsl/sp2" }, spaceMachines), "wsl");
  assert.equal(machineOfAgent({ address: "vps/t9", space: "unknown" }, spaceMachines), "vps");
  assert.equal(machineOfAgent({ address: "t9", space: "unknown" }, spaceMachines), null);
});

test("the entries of a machine that is away are kept even when its agents are not listed", () => {
  const previous = {
    "wsl/t3": { machine: "wsl", sessionId: "s9", title: "Export CSV", ask: "?", askAt: NOW - 60000 },
    t9: { machine: "", sessionId: "s5", title: "Fini", ask: null, askAt: null },
  };
  const model = buildAgentsModel([], { ...here, contracts: {}, previous, now: NOW, awayMachines: new Set(["wsl"]) });

  assert.deepEqual(model, { "wsl/t3": previous["wsl/t3"] });
});
