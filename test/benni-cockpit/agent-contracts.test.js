import { test } from "node:test";
import assert from "node:assert/strict";
import { readMachineContract, sessionLabel, isBatchRelevant } from "../../mods/benni-cockpit/agent-contracts.js";

const D = "/home/j/.config/herdr-app/benni/cockpit";

/** A machine's files as a reader would give them, recording each call's paths. */
function fakeMachine(files) {
  const calls = [];
  const readFiles = async (paths) => {
    calls.push(paths);
    return Object.fromEntries(paths.map((path) => [path, files[path] ?? null]));
  };
  return { readFiles, calls };
}

test("a terminal labelled with its session gets that session's title, steps, report and question", async () => {
  const machine = fakeMachine({
    [`${D}/titles/s1.md`]: "# Refonte du parseur\n",
    [`${D}/steps/s1.md`]: "- [x] lire\n- [ ] écrire\n",
    [`${D}/reports/s1.md`]: "Lu le parseur.\n",
    [`${D}/asks/s1.md`]: "On garde l'ancien format ?\n",
  });
  const contract = await readMachineContract(machine.readFiles, { folder: D, terminals: [{ terminal: "t7", labelSession: "s1" }] });

  assert.equal(machine.calls.length, 1);
  assert.deepEqual(contract.sessions, { t7: { sessionId: "s1", bindingSource: null } });
  const s1 = contract.files.s1;
  assert.equal(s1.title, "Refonte du parseur");
  assert.equal(s1.steps.done, 1);
  assert.equal(s1.steps.total, 2);
  assert.equal(s1.steps.current, "écrire");
  assert.deepEqual(s1.report, { lines: ["Lu le parseur."], truncated: false });
  assert.equal(s1.ask, "On garde l'ancien format ?");
  assert.equal(s1.readError, null);
});

test("a terminal without a label is bound by the hook's file, then its contract is read in a second pass", async () => {
  const machine = fakeMachine({
    [`${D}/terminals/t7.json`]: JSON.stringify({ sessionId: "s2", source: "clear", cwd: "/r", at: "2026-12-10T10:00:00Z" }),
    [`${D}/titles/s2.md`]: "Export CSV\n",
  });
  const contract = await readMachineContract(machine.readFiles, { folder: D, terminals: [{ terminal: "t7", labelSession: null }] });

  assert.equal(machine.calls.length, 2);
  assert.deepEqual(contract.sessions, { t7: { sessionId: "s2", bindingSource: "clear" } });
  assert.equal(contract.files.s2.title, "Export CSV");
  assert.equal(contract.files.s2.steps, null);
  assert.equal(contract.files.s2.report, null);
  assert.equal(contract.files.s2.ask, null);
});

test("a session known from the previous read is read in one pass", async () => {
  const machine = fakeMachine({
    [`${D}/terminals/t7.json`]: JSON.stringify({ sessionId: "s2", source: "startup" }),
    [`${D}/titles/s2.md`]: "Export CSV\n",
  });
  const contract = await readMachineContract(machine.readFiles, {
    folder: D,
    terminals: [{ terminal: "t7", labelSession: null }],
    knownSessions: { t7: "s2" },
  });

  assert.equal(machine.calls.length, 1);
  assert.equal(contract.files.s2.title, "Export CSV");
});

test("a label wins over a binding file naming another session, whose source then does not apply", async () => {
  const machine = fakeMachine({ [`${D}/terminals/t7.json`]: JSON.stringify({ sessionId: "old", source: "clear" }) });
  const contract = await readMachineContract(machine.readFiles, { folder: D, terminals: [{ terminal: "t7", labelSession: "new" }] });

  assert.deepEqual(contract.sessions.t7, { sessionId: "new", bindingSource: null });
  assert.equal(contract.files.old, undefined);
});

test("a terminal with neither label nor binding has no session", async () => {
  const machine = fakeMachine({});
  const contract = await readMachineContract(machine.readFiles, { folder: D, terminals: [{ terminal: "t9", labelSession: null }] });

  assert.deepEqual(contract.sessions.t9, { sessionId: null, bindingSource: null });
  assert.deepEqual(contract.files, {});
  assert.equal(machine.calls.length, 1);
});

test("an unreadable contract file says why and leaves the other files read", async () => {
  const readFiles = async (paths) =>
    Object.fromEntries(paths.map((path) => [path, path.endsWith("/steps/s1.md") ? new Error("fichier de plus de 1 Mio") : path.endsWith("/titles/s1.md") ? "Titre\n" : null]));
  const contract = await readMachineContract(readFiles, { folder: D, terminals: [{ terminal: "t7", labelSession: "s1" }] });

  assert.equal(contract.files.s1.readError, "fichier de plus de 1 Mio");
  assert.equal(contract.files.s1.steps, null);
  assert.equal(contract.files.s1.title, "Titre");
});

test("the questions of sessions already announced are looked up even when their terminal is gone", async () => {
  const machine = fakeMachine({
    [`${D}/asks/s1.md`]: "Question en cours\n",
    [`${D}/asks/gone.md`]: "Toujours là\n",
    [`${D}/asks/answered.md`]: "  \n",
  });
  const contract = await readMachineContract(machine.readFiles, {
    folder: D,
    terminals: [{ terminal: "t7", labelSession: "s1" }],
    announcedSessions: ["gone", "answered"],
  });

  assert.deepEqual(contract.asking.sort(), ["gone", "s1"]);
  assert.equal(contract.files.gone, undefined);
  assert.equal(machine.calls.length, 1);
});

test("a terminal's session label is read from its labels, and only when it is a safe id", () => {
  assert.equal(sessionLabel({ address: "t7", labels: { "herdr.space": "sp1", session: "c3debd8a-59fb" } }), "c3debd8a-59fb");
  assert.equal(sessionLabel({ address: "t7", labels: ["where=x", "session=s1"] }), "s1");
  assert.equal(sessionLabel({ address: "t7", labels: { session: "../etc/passwd" } }), null);
  assert.equal(sessionLabel({ address: "t7" }), null);
  assert.equal(sessionLabel(undefined), null);
});

test("a watch batch reloads only when it names the watched root, a file read or a folder holding one", () => {
  const root = "/home/j/.config/herdr-app/benni";
  const read = [`${D}/terminals/t7.json`, `${D}/asks/s1.md`];
  assert.equal(isBatchRelevant([`${root}/runs.json`], root, read), false);
  assert.equal(isBatchRelevant([`${root}/bin/cockpit-session-start.py`], root, read), false);
  assert.equal(isBatchRelevant([`${D}/asks/s2.md`], root, read), false);
  assert.equal(isBatchRelevant([`${root}/runs.json`, `${D}/asks/s1.md`], root, read), true);
  assert.equal(isBatchRelevant([`${D}/asks`], root, read), true);
  assert.equal(isBatchRelevant([root], root, read), true);
  assert.equal(isBatchRelevant([], root, read), false);
});
