// The task list of one machine (its benni/tasks.json): creation, status changes, manual order and
// the file's migration. Plain values in and out; the file is read and written elsewhere.
//
// File: { version: 1, tasks: [{ id, title, brief, status, project, machine, branch, folder,
//         sessionId, terminal, order, createdAt, updatedAt, addedBy?, launchSessionId?, worktree?, model?, effort?, skill? }] }
// worktree: whether its launch made a worktree (false: in place); older tasks follow their project.
// model, effort: what its launch gave claude ("" its default); a resume or Relancer gives them again.
// skill: the skill its launch put before Claude's first message, or the one chosen when it was added for later.
// launchSessionId: the session a launch or Relancer started Claude on, until that agent shows.

export const TASKS_VERSION = 1;
export const STATUSES = ["idea", "todo", "running", "paused", "closed"];

export const emptyTasks = () => ({ version: TASKS_VERSION, tasks: [] });

const nextId = (tasks) => tasks.reduce((highest, task) => (Number.isInteger(task.id) && task.id > highest ? task.id : highest), 0) + 1;

/**
 * Adds a task (status "todo" unless "idea" or another is given) with the next id of this file.
 * `order`: where it sits in its group (placeOnTop). Returns { file, task }; `file` is a new object.
 */
export function createTask(file, { title, brief = "", status = "todo", project = "", machine = "", branch = "", folder = "", sessionId = null, terminal = null, order, now, addedBy = null, model = "", effort = "", skill = "" }) {
  const task = {
    id: nextId(file.tasks),
    title,
    brief,
    status,
    project,
    machine,
    branch,
    folder,
    sessionId,
    terminal,
    order,
    createdAt: now,
    updatedAt: now,
    ...(addedBy ? { addedBy } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(skill ? { skill } : {}),
  };
  return { file: { ...file, tasks: [...file.tasks, task] }, task };
}

/** { file, task }: `change(task, file)` applied to task `id`; task is null (and the file unchanged) when the file holds no such task. */
export function changeOneTask(file, id, change) {
  let task = null;
  const tasks = file.tasks.map((candidate) => {
    if (candidate.id !== id) return candidate;
    task = change(candidate, file);
    return task;
  });
  return { file: task ? { ...file, tasks } : file, task };
}

// For each action: the statuses it accepts, the status it gives (null: unchanged), its French verb.
const ACTIONS = {
  toIdea: { from: ["todo", "paused", "closed"], to: "idea", verb: "passer en idée" },
  toTodo: { from: ["idea", "paused", "closed"], to: "todo", verb: "passer à faire" },
  start: { from: ["idea", "todo"], to: "running", verb: "lancer" },
  pause: { from: ["running"], to: "paused", verb: "mettre en pause" },
  resume: { from: ["paused", "running"], to: "running", verb: "reprendre" },
  close: { from: ["idea", "todo", "running", "paused"], to: "closed", verb: "marquer faite" },
  link: { from: ["idea", "todo", "running", "paused"], to: "running", verb: "lier" },
  relink: { from: ["running", "paused"], to: null, verb: "relier" },
};

const STATUS_PHRASES = {
  idea: "une idée",
  todo: "une tâche à faire",
  running: "une tâche en cours",
  paused: "une tâche en pause",
  closed: "une tâche faite",
};

/** Whether `action` applies to `task` now (the menu offers only those). */
export const canApply = (task, action) => Boolean(ACTIONS[action]?.from.includes(task.status));

/**
 * The task after `action`, or throws with the French reason it can't. `link` and `start` take
 * `sessionId` and `terminal`, `relink` a new `sessionId` (and `terminal` if it moved), `start` also
 * `branch` and `folder`. `topOrder` (placeOnTop of the new group) is its order when its group changes.
 */
export function transition(task, action, now, { sessionId, terminal, branch, folder, topOrder } = {}) {
  const rule = ACTIONS[action];
  if (!rule) throw new Error(`Action inconnue : ${action}.`);
  if (!rule.from.includes(task.status)) throw new Error(`Impossible de ${rule.verb} ${STATUS_PHRASES[task.status] ?? "cette tâche"}.`);
  const status = rule.to ?? task.status;
  const next = { ...task, status, updatedAt: now };
  if (action === "link" || action === "start" || action === "relink") {
    if (sessionId !== undefined) next.sessionId = sessionId;
    if (terminal !== undefined) next.terminal = terminal;
  }
  if (action === "start") {
    if (branch !== undefined) next.branch = branch;
    if (folder !== undefined) next.folder = folder;
  }
  if (status !== task.status && typeof topOrder === "number") next.order = topOrder;
  return next;
}

/** The order that puts a task above every row of a group (rows: { order }). */
export function placeOnTop(rows) {
  const orders = rows.map((row) => row.order).filter((order) => typeof order === "number" && Number.isFinite(order));
  return orders.length === 0 ? 0 : Math.min(...orders) - 1;
}

const orderOf = (row) => (typeof row.order === "number" && Number.isFinite(row.order) ? row.order : 0);

/**
 * One group's rows in display order: by `order` (ties by key), except Fait (status "closed"),
 * most recently changed first. Rows carry { key, order, updatedAt, status? }.
 */
export function sortGroup(rows) {
  const closed = rows.length > 0 && rows.every((row) => row.status === "closed");
  return [...rows].sort((a, b) => {
    if (closed) return String(b.updatedAt).localeCompare(String(a.updatedAt)) || String(a.key).localeCompare(String(b.key));
    return orderOf(a) - orderOf(b) || String(a.key).localeCompare(String(b.key));
  });
}

/** An order strictly between two neighbours' (null: no neighbour on that side). */
export function orderBetween(before, after) {
  if (before === null && after === null) return 0;
  if (before === null) return after - 1;
  if (after === null) return before + 1;
  return (before + after) / 2;
}

/**
 * Moving `key` one place "up" or "down" in its group: { key, order } with only that task's new
 * order (between its new neighbours, whichever machine they live on), or null at the group's edge.
 */
export function moveInGroup(rows, key, direction) {
  const sorted = sortGroup(rows);
  const index = sorted.findIndex((row) => row.key === key);
  if (index === -1) return null;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= sorted.length) return null;
  const others = sorted.filter((row) => row.key !== key);
  const before = others[target - 1] ?? null;
  const after = others[target] ?? null;
  return { key, order: orderBetween(before && orderOf(before), after && orderOf(after)) };
}

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * A parsed tasks.json brought to the current version, every unknown field kept. Throws when the JSON
 * is not a task list, so a write never replaces a file someone else made.
 */
export function migrateTasks(json) {
  if (!isPlainObject(json) || !Array.isArray(json.tasks) || !json.tasks.every(isPlainObject)) {
    throw new Error("tasks.json ne contient pas de liste « tasks ».");
  }
  if (typeof json.version === "number" && json.version > TASKS_VERSION) {
    throw new Error(`tasks.json vient d'une version plus récente du Cockpit (${json.version}).`);
  }
  return { ...json, version: TASKS_VERSION };
}

// readTextFile reads 1 MiB at most: past this size, old closed tasks move to benni/tasks-archive.json.
export const ARCHIVE_PAST_CHARS = 800 * 1024;
const ARCHIVE_AFTER_MS = 365 * 24 * 3600 * 1000;
const fileChars = (file) => JSON.stringify(file, null, 2).length + 1;

/**
 * When the file passes ARCHIVE_PAST_CHARS: { kept, archived }, the file without its closed tasks
 * unchanged for a year, and those tasks; else null. `now`: ISO 8601.
 */
export function archiveSplit(file, now) {
  if (fileChars(file) <= ARCHIVE_PAST_CHARS) return null;
  const cutoff = Date.parse(now) - ARCHIVE_AFTER_MS;
  const isOld = (task) => task.status === "closed" && Date.parse(task.updatedAt) < cutoff;
  const archived = file.tasks.filter(isOld);
  if (archived.length === 0) return null;
  return { kept: { ...file, tasks: file.tasks.filter((task) => !isOld(task)) }, archived };
}
