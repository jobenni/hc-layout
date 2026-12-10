import { test } from "node:test";
import assert from "node:assert/strict";
import { delegationsView, fromLine } from "../../mods/benni-cockpit/delegations-view.js";

const NOW = Date.parse("2026-12-10T15:00:00Z");
const MINUTE = 60000;
const at = (minutesAgo) => new Date(NOW - minutesAgo * MINUTE).toISOString();

const delegation = (id, status, fields = {}) => ({
  id, status, machine: "wsl", command: `cmd ${id}`, branch: "feat/x", from: { session: "s1", terminal: "t7" },
  exitCode: null, output: "", error: "", createdAt: at(200), startedAt: null, finishedAt: null, ...fields,
});

test("the section lists what is queued or running, then what ended in the last 24 h, and counts the running against the limit", () => {
  const view = delegationsView({
    "": {
      delegations: [
        delegation("old", "done", { exitCode: 0, startedAt: at(1500), finishedAt: at(25 * 60) }),
        delegation("ok", "done", { exitCode: 0, startedAt: at(20), finishedAt: at(12) }),
        delegation("ko", "failed", { exitCode: 2, startedAt: at(70), finishedAt: at(60) }),
        delegation("waiting", "queued", { createdAt: at(4) }),
        delegation("busy", "running", { startedAt: at(3) }),
        delegation("stopped", "cancelled", { finishedAt: at(120) }),
        delegation("chain", "refused", { finishedAt: at(1) }),
      ],
    },
  }, { now: NOW, offline: [] });
  assert.equal(view.countText, "1/2");
  assert.deepEqual(view.rows.map((row) => [row.id, row.mark, row.right, row.code]), [
    ["busy", "running", "3m", null],
    ["waiting", "queued", "file", null],
    ["ok", "done", "12m", null],
    ["ko", "failed", "1h", "code 2"],
    ["stopped", "cancelled", "2h", null],
  ]);
  assert.equal(view.rows[0].target, "→ wsl");
  assert.deepEqual(view.rows.map((row) => row.cancellable), [true, true, false, false, false]);
});

test("with nothing queued, running or recent, the section is not shown", () => {
  assert.equal(delegationsView({}, { now: NOW, offline: [] }), null);
  assert.equal(delegationsView({ "": { delegations: [delegation("chain", "refused", { finishedAt: at(1) })] } }, { now: NOW, offline: [] }), null);
});

test("a running delegation whose machine is away shows the dashed mark and « wsl hors ligne »", () => {
  const view = delegationsView({ "": { delegations: [delegation("busy", "running", { startedAt: at(3) })] } }, { now: NOW, offline: ["wsl"] });
  assert.deepEqual([view.rows[0].mark, view.rows[0].right], ["offline", "wsl hors ligne"]);
});

test("the expanded card shows at most the last 12 lines of output, the branch and who asked", () => {
  const output = Array.from({ length: 30 }, (_, index) => `ligne ${index + 1}`).join("\n");
  const [row] = delegationsView({ wsl: { delegations: [delegation("ko", "failed", { exitCode: 1, output, finishedAt: at(1) })] } }, { now: NOW, offline: [] }).rows;
  assert.equal(row.tail, Array.from({ length: 12 }, (_, index) => `ligne ${index + 19}`).join("\n"));
  assert.equal(row.branch, "feat/x");
  assert.equal(row.requester, "wsl");
  assert.equal(row.fromAddress, "wsl/t7");
  assert.equal(fromLine({ title: "Refonte du parseur", taskId: 12, address: "t7" }), "De : Refonte du parseur · tâche 12");
  assert.equal(fromLine({ title: "", taskId: null, address: "wsl/t7" }), "De : terminal wsl/t7");
});

test("a delegation that failed before running says why instead of an exit code", () => {
  const [row] = delegationsView({ "": { delegations: [delegation("x", "failed", { error: "« nulle » n'est pas une machine de Herdr.", finishedAt: at(1) })] } }, { now: NOW, offline: [] }).rows;
  assert.equal(row.code, null);
  assert.equal(row.tail, "« nulle » n'est pas une machine de Herdr.");
});
