import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyTasks, createTask, transition, placeOnTop, sortGroup, moveInGroup, migrateTasks, archiveSplit, ARCHIVE_PAST_CHARS, changeOneTask } from "../../mods/benni-cockpit/tasks.js";

const NOW = "2026-12-10T14:00:00.000Z";

test("a new task takes the highest id plus one, its status and both dates", () => {
  const file = { version: 1, tasks: [{ id: 3, title: "a", status: "todo" }, { id: 7, title: "b", status: "closed" }] };
  const { file: next, task } = createTask(file, { title: "Export CSV", status: "idea", now: NOW, order: -1 });
  assert.equal(task.id, 8);
  assert.equal(task.status, "idea");
  assert.equal(task.title, "Export CSV");
  assert.equal(task.createdAt, NOW);
  assert.equal(task.updatedAt, NOW);
  assert.equal(task.order, -1);
  assert.equal(next.tasks.length, 3);
  assert.deepEqual(next.tasks.at(-1), task);
  assert.equal(file.tasks.length, 2, "the file given is left as it was");
});

test("the first task of an empty file is task 1, à faire by default", () => {
  const { task } = createTask(emptyTasks(), { title: "Lire le mergeStatus ADO", now: NOW, order: 0 });
  assert.equal(task.id, 1);
  assert.equal(task.status, "todo");
});

test("a task added for later keeps Claude's model, effort and skill, and omits them when left to claude's default", () => {
  const { task: chosen } = createTask(emptyTasks(), { title: "Bench", now: NOW, order: 0, model: "opus", effort: "high", skill: "/fix" });
  assert.equal(chosen.model, "opus");
  assert.equal(chosen.skill, "/fix");
  assert.equal(chosen.effort, "high");
  const { task: byDefault } = createTask(emptyTasks(), { title: "Bench", now: NOW, order: 0 });
  assert.equal("model" in byDefault, false);
  assert.equal("effort" in byDefault, false);
  assert.equal("skill" in byDefault, false);
});

const LATER = "2026-12-10T15:30:00.000Z";
const task = (fields) => ({
  id: 12, title: "Refonte du parseur", brief: "", status: "todo", project: "hc-layout", machine: "", branch: "feat/refonte",
  folder: "/w/feat-refonte", sessionId: null, terminal: null, order: 4, createdAt: NOW, updatedAt: NOW, ...fields,
});

test("a paused task resumed is running again with the same session", () => {
  const resumed = transition(task({ status: "paused", sessionId: "s-1", terminal: "t3" }), "resume", LATER);
  assert.equal(resumed.status, "running");
  assert.equal(resumed.sessionId, "s-1");
  assert.equal(resumed.updatedAt, LATER);
});

test("a move that makes no sense is refused with a French reason", () => {
  assert.throws(() => transition(task({ status: "closed" }), "pause", LATER), { message: "Impossible de mettre en pause une tâche faite." });
  assert.throws(() => transition(task({ status: "todo" }), "resume", LATER), { message: "Impossible de reprendre une tâche à faire." });
  assert.throws(() => transition(task({ status: "closed" }), "link", LATER, { sessionId: "s-2", terminal: "t1" }), { message: "Impossible de lier une tâche faite." });
});

test("linking an idea or a task to do puts it in progress with the agent's session and terminal", () => {
  for (const status of ["idea", "todo"]) {
    const linked = transition(task({ status }), "link", LATER, { sessionId: "s-2", terminal: "t5" });
    assert.equal(linked.status, "running");
    assert.equal(linked.sessionId, "s-2");
    assert.equal(linked.terminal, "t5");
  }
});

test("relinking replaces the session and keeps everything else", () => {
  const before = task({ status: "running", sessionId: "s-old", terminal: "t5" });
  const after = transition(before, "relink", LATER, { sessionId: "s-new" });
  assert.deepEqual(after, { ...before, sessionId: "s-new", updatedAt: LATER });
});

test("a task that changes group lands at the top of its new group, one that stays keeps its place", () => {
  const running = [{ order: 3 }, { order: -2 }, { order: 10 }];
  const started = transition(task({ status: "todo", order: 0 }), "link", LATER, { sessionId: "s", terminal: "t", topOrder: placeOnTop(running) });
  assert.ok(started.order < -2);
  const relinked = transition(task({ status: "running", order: 7, sessionId: "a" }), "relink", LATER, { sessionId: "b", topOrder: -50 });
  assert.equal(relinked.order, 7);
  assert.equal(placeOnTop([]), 0);
});

// One group's rows as the panel sees them: tasks of two machines, keyed "<machine>|<id>".
const groupRows = () => [
  { key: "|9", order: 1, updatedAt: NOW },
  { key: "wsl|9", order: 2, updatedAt: NOW },
  { key: "|10", order: 3, updatedAt: NOW },
  { key: "|11", order: 4, updatedAt: NOW },
];

test("moving up or down gives only the moved task a new order, between its new neighbours, across machines", () => {
  const rows = groupRows();
  const up = moveInGroup(rows, "|10", "up");
  assert.equal(up.key, "|10");
  assert.ok(up.order > 1 && up.order < 2, "between |9 and wsl|9");
  const down = moveInGroup(rows, "|9", "down");
  assert.ok(down.order > 2 && down.order < 3, "between wsl|9 and |10");
  const moved = sortGroup(rows.map((row) => (row.key === up.key ? { ...row, order: up.order } : row))).map((row) => row.key);
  assert.deepEqual(moved, ["|9", "|10", "wsl|9", "|11"]);
  assert.deepEqual(rows, groupRows(), "the rows given are left as they were");
});

test("the first row cannot go up nor the last go down", () => {
  assert.equal(moveInGroup(groupRows(), "|9", "up"), null);
  assert.equal(moveInGroup(groupRows(), "|11", "down"), null);
});

test("to the very top or bottom, a task gets an order past the end", () => {
  assert.ok(moveInGroup(groupRows(), "wsl|9", "up").order < 1);
  assert.ok(moveInGroup(groupRows(), "|10", "down").order > 4);
});

test("Fait lists the most recently closed first; other groups follow their order", () => {
  const closed = [
    { key: "|1", status: "closed", order: 1, updatedAt: "2026-12-01T10:00:00.000Z" },
    { key: "|2", status: "closed", order: 2, updatedAt: "2026-12-09T10:00:00.000Z" },
  ];
  assert.deepEqual(sortGroup(closed).map((row) => row.key), ["|2", "|1"]);
  assert.deepEqual(sortGroup([{ key: "a", order: 5 }, { key: "b", order: -1 }]).map((row) => row.key), ["b", "a"]);
});

test("a file without version but with a tasks list becomes version 1, unknown fields kept", () => {
  const migrated = migrateTasks({ tasks: [{ id: 1, title: "a", status: "todo", color: "red" }], note: "à moi" });
  assert.equal(migrated.version, 1);
  assert.equal(migrated.note, "à moi");
  assert.equal(migrated.tasks[0].color, "red");
});

test("JSON that is not a task list is refused, so it is never written over", () => {
  for (const json of [null, [], { tasks: "x" }, { version: 1 }, { tasks: [1] }]) {
    assert.throws(() => migrateTasks(json), { message: "tasks.json ne contient pas de liste « tasks »." });
  }
});

test("a file from a newer Cockpit is refused rather than rewritten as version 1", () => {
  assert.throws(() => migrateTasks({ version: 2, tasks: [] }), { message: "tasks.json vient d'une version plus récente du Cockpit (2)." });
});

test("past 800 KiB, closed tasks older than a year leave for the archive; the rest stays", () => {
  const today = "2026-12-10T12:00:00.000Z";
  const old = { id: 1, status: "closed", updatedAt: "2025-11-01T00:00:00.000Z", brief: "x".repeat(500 * 1024) };
  const recentClosed = { id: 2, status: "closed", updatedAt: "2026-06-01T00:00:00.000Z", brief: "" };
  const oldOpen = { id: 3, status: "todo", updatedAt: "2024-01-01T00:00:00.000Z", brief: "y".repeat(400 * 1024) };
  const split = archiveSplit({ version: 1, tasks: [old, recentClosed, oldOpen] }, today);
  assert.deepEqual(split.archived.map((task) => task.id), [1]);
  assert.deepEqual(split.kept.tasks.map((task) => task.id), [2, 3]);
  assert.equal(ARCHIVE_PAST_CHARS, 800 * 1024);
});

test("under 800 KiB nothing is archived", () => {
  const file = { version: 1, tasks: [{ id: 1, status: "closed", updatedAt: "2020-01-01T00:00:00.000Z" }] };
  assert.equal(archiveSplit(file, "2026-12-10T12:00:00.000Z"), null);
});

test("changing one task gives it back as written, or no task when the file no longer holds it", () => {
  const { file } = createTask(emptyTasks(), { title: "Bench", order: 0, now: "2026-12-10T10:00:00Z" });
  const changed = changeOneTask(file, 1, (task) => ({ ...task, title: "Bench du parseur" }));
  assert.equal(changed.task.title, "Bench du parseur");
  assert.equal(changed.file.tasks[0].title, "Bench du parseur");
  const gone = changeOneTask(emptyTasks(), 1, (task) => ({ ...task, title: "x" }));
  assert.equal(gone.task, null);
  assert.deepEqual(gone.file, emptyTasks());
});
