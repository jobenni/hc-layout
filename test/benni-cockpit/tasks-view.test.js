import { test } from "node:test";
import assert from "node:assert/strict";
import {
  taskRows, taskGroups, DEFAULT_FOLDED, addedStatus, addHint, addPlaceholder, rightSlot, secondLine, menuActions, datesText,
  unreadableNotice, statusWord, openTaskCount, topOfGroup, writeFailureText, finishesThroughClean, groupOf,
} from "../../mods/benni-cockpit/tasks-view.js";

const task = (id, status, fields = {}) => ({ id, title: `T${id}`, status, order: id, updatedAt: `2026-12-${String(id % 28 + 1).padStart(2, "0")}T00:00:00.000Z`, ...fields });
const cacheOf = (tasks, wsl = []) => ({ "": { tasks, state: "ready" }, wsl: { tasks: wsl, state: "ready" } });

const NONE = new Set();

test("three groups in order, Idées folded by default, empty groups hidden except À faire", () => {
  const rows = taskRows(cacheOf([task(2, "idea")], [task(1, "paused")]));
  const groups = taskGroups(rows, { folded: DEFAULT_FOLDED, withSession: NONE });
  assert.deepEqual(groups.map((g) => [g.id, g.label, g.count, g.folded]), [
    ["todo", "À faire", 0, false],
    ["paused", "En pause", 1, false],
    ["idea", "Idées", 1, true],
  ]);
  assert.deepEqual(taskGroups(taskRows(cacheOf([task(1, "todo")])), { folded: DEFAULT_FOLDED, withSession: NONE }).map((g) => g.id), ["todo"]);
});

test("a task in progress leaves the list while its session stands for it, and shows in En pause once it lost it", () => {
  const rows = taskRows(cacheOf([task(1, "running"), task(2, "running")]));
  const withSession = new Set(["|1"]);
  assert.equal(groupOf(rows[0], withSession), null);
  assert.equal(groupOf(rows[1], withSession), "paused");
  const groups = taskGroups(rows, { folded: NONE, withSession });
  assert.deepEqual(groups.map((g) => [g.id, g.rows.map((row) => row.key)]), [["todo", []], ["paused", ["|2"]]]);
  assert.equal(openTaskCount(rows, withSession), 1);
});

test("rows of both machines mix in one group by their order, each keyed by machine and id", () => {
  const rows = taskRows(cacheOf([task(1, "todo", { order: 5 })], [task(1, "todo", { order: 2 })]));
  const [todo] = taskGroups(rows, { folded: NONE, withSession: NONE });
  assert.deepEqual(todo.rows.map((row) => [row.key, row.machine]), [["wsl|1", "wsl"], ["|1", ""]]);
});

test("a status the Cockpit does not know is shown under À faire, not lost", () => {
  const [todo] = taskGroups(taskRows(cacheOf([task(1, "done")])), { folded: NONE, withSession: NONE });
  assert.equal(todo.id, "todo");
  assert.equal(todo.count, 1);
});

test("↵ adds with the chosen status and ⇧↵ with the other; the hint follows the choice", () => {
  assert.equal(addedStatus("todo", false), "todo");
  assert.equal(addedStatus("todo", true), "idea");
  assert.equal(addedStatus("idea", false), "idea");
  assert.equal(addedStatus("idea", true), "todo");
  assert.equal(addHint("todo"), "Entrée : à faire · ⇧ Entrée : idée");
  assert.equal(addHint("idea"), "Entrée : idée · ⇧ Entrée : à faire");
});

test("the add line names the machine it writes to, and says when that machine is away", () => {
  assert.equal(addPlaceholder(null, false), "Noter une tâche…");
  assert.equal(addPlaceholder("wsl", false), "Noter une tâche sur wsl…");
  assert.equal(addPlaceholder("wsl", true), "wsl est hors ligne");
});

test("a row's right slot: « sans agent » for a task in progress, else the project of a task to do", () => {
  assert.deepEqual(rightSlot(task(1, "running")), { kind: "text", text: "sans agent" });
  assert.deepEqual(rightSlot(task(1, "todo", { project: "eve" })), { kind: "project", text: "eve" });
  assert.equal(rightSlot(task(1, "todo", { project: "" })), null);
  assert.equal(rightSlot(task(1, "paused", { project: "eve" })), null);
});

test("line 2 shows project and branch in progress or paused, and « proposée par un agent » for a day", () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  assert.deepEqual(secondLine(task(1, "running", { project: "hc-layout", branch: "feat/x" }), now), { project: "hc-layout", branch: "feat/x", proposed: false });
  assert.equal(secondLine(task(1, "todo", { project: "hc-layout" }), now), null);
  const proposed = task(1, "idea", { addedBy: "s-1", createdAt: "2026-12-10T00:00:00.000Z" });
  assert.deepEqual(secondLine(proposed, now), { project: "", branch: "", proposed: true });
  assert.equal(secondLine({ ...proposed, createdAt: "2026-12-08T00:00:00.000Z" }, now), null);
});

test("the « … » menu offers the moves the task's status allows, and the copies it can make", () => {
  assert.deepEqual(menuActions(task(1, "todo")).map((a) => a.label), ["Passer en idée", "Terminer", "Ouvrir tasks.json"]);
  assert.deepEqual(menuActions(task(1, "paused", { folder: "/w/x", worktree: false })).map((a) => a.label), ["Passer en idée", "Passer à faire", "Terminer", "Copier le chemin du worktree", "Ouvrir tasks.json"]);
  assert.deepEqual(menuActions(task(1, "running")).map((a) => a.action), ["finish", "copyTasksPath"]);
});

test("a task's dates: created, then changed when it was", () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  assert.equal(datesText({ createdAt: "2026-12-08T09:00:00.000Z", updatedAt: "2026-12-10T10:00:00.000Z" }, now), "créée le 8 déc. · modifiée il y a 2 h 00");
  assert.equal(datesText({ createdAt: "2026-02-01T09:00:00.000Z", updatedAt: "2026-02-01T09:00:00.000Z" }, now), "créée le 1er févr.");
});

test("the notice of a file that does not parse names the machine and the JSON message", () => {
  assert.equal(unreadableNotice(null, "Unexpected token } in JSON"), "tasks.json illisible sur cet ordinateur : Unexpected token } in JSON. Corrige le fichier, la liste se recharge seule.");
  assert.equal(unreadableNotice("wsl", "x"), "tasks.json illisible sur wsl : x. Corrige le fichier, la liste se recharge seule.");
});

test("statuses in words, and the section counts the tasks of À faire and En pause", () => {
  assert.deepEqual(["running", "paused", "todo", "idea"].map(statusWord), ["en cours", "en pause", "à faire", "idée"]);
  assert.equal(openTaskCount(taskRows(cacheOf([task(1, "running"), task(2, "todo"), task(3, "idea")], [task(1, "paused")])), NONE), 3);
});

test("a task added or moved to a group goes above that group's rows on every machine, the file read fresh for its own", () => {
  const cache = cacheOf([task(1, "todo", { order: -3 })], [task(1, "todo", { order: -7 }), task(2, "idea", { order: -20 })]);
  const freshFile = { version: 1, tasks: [task(1, "todo", { order: -9 }), task(2, "todo", { order: 4 })] };
  assert.equal(topOfGroup(cache, "", freshFile, "todo"), -10);
  assert.equal(topOfGroup(cache, "wsl", { version: 1, tasks: [] }, "todo"), -4);
  assert.equal(topOfGroup({}, "", { version: 1, tasks: [] }, "running"), 0);
});

test("a write that keeps meeting a changed file says to try again; other failures keep their reason", () => {
  assert.equal(writeFailureText("benni/tasks.json change sans cesse : écriture abandonnée", "Tâche non créée"), "tasks.json change sans cesse : réessaie.");
  assert.equal(writeFailureText("wsl n'est pas connectée", "Tâche non créée"), "Tâche non créée : wsl n'est pas connectée");
  assert.equal(writeFailureText("Impossible de lier une tâche faite."), "Impossible de lier une tâche faite.");
});

test("Terminer goes through Nettoyer when the task has a worktree, and says so with « … »", () => {
  const worktree = task(1, "running", { folder: "/w/eve/test" });
  assert.equal(finishesThroughClean(worktree), true);
  assert.equal(menuActions(worktree).find((a) => a.action === "finish").label, "Terminer…");
  const inPlace = task(1, "paused", { folder: "/w/eve", worktree: false });
  assert.equal(finishesThroughClean(inPlace), false);
  assert.equal(menuActions(inPlace).find((a) => a.action === "finish").label, "Terminer");
  assert.equal(finishesThroughClean(task(1, "todo")), false);
});

test("a finished task a cache kept from before its file was read again shows nowhere", () => {
  assert.deepEqual(taskRows(cacheOf([task(1, "closed"), task(2, "todo")])).map((row) => row.key), ["|2"]);
});
