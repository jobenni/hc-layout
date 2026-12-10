// What the Tâches section shows: its five groups and their folds, each row's right-hand slot and
// second line, the add line's texts and keys, the « … » menu. Plain values in and out; the rows
// come from shared("benni.machines.tasks").

import { sortGroup, canApply, placeOnTop, STATUSES } from "./tasks.js";
import { taskKey } from "./task-links.js";
import { agoText } from "./agent-rows.js";

export const GROUPS = [
  { id: "running", label: "En cours" },
  { id: "todo", label: "À faire" },
  { id: "paused", label: "En pause" },
  { id: "idea", label: "Idées" },
  { id: "closed", label: "Fait" },
];
export const DEFAULT_FOLDED = new Set(["idea", "closed"]);
export const CLOSED_SHOWN = 20;

/**
 * Every machine's tasks as rows: { key, machine (key), task, order, status, updatedAt }.
 * cache: shared("benni.machines.tasks"), { [machineKey]: { tasks, state, error } }.
 */
export function taskRows(cache) {
  const rows = [];
  for (const [machine, entry] of Object.entries(cache ?? {})) {
    for (const task of Array.isArray(entry?.tasks) ? entry.tasks : []) {
      const status = STATUSES.includes(task.status) ? task.status : "todo";
      rows.push({ key: taskKey(machine, task.id), machine, task, order: task.order, status, updatedAt: task.updatedAt });
    }
  }
  return rows;
}

/**
 * The groups in their order with their sorted rows: { id, label, count, folded, rows, olderCount }.
 * An empty group is left out, except À faire. Fait shows its CLOSED_SHOWN most recent rows unless
 * `allClosed`; `olderCount` says how many it leaves out. folded: the ids folded now.
 */
export function taskGroups(rows, { folded, allClosed = false }) {
  const groups = [];
  for (const { id, label } of GROUPS) {
    const sorted = sortGroup(rows.filter((row) => row.status === id));
    if (sorted.length === 0 && id !== "todo") continue;
    const shown = id === "closed" && !allClosed ? sorted.slice(0, CLOSED_SHOWN) : sorted;
    groups.push({ id, label, count: sorted.length, folded: folded.has(id), rows: shown, olderCount: sorted.length - shown.length });
  }
  return groups;
}

/** The tasks the section title counts: in progress, to do and paused. */
export const openTaskCount = (rows) => rows.filter((row) => ["running", "todo", "paused"].includes(row.status)).length;

const otherStatus = (status) => (status === "idea" ? "todo" : "idea");

/** The status ↵ gives (the chosen segment), or ⇧↵ (the other one). */
export const addedStatus = (chosen, shift) => (shift ? otherStatus(chosen) : chosen);

const ADD_WORDS = { todo: "à faire", idea: "idée" };

/** The hint under the focused add line. */
export const addHint = (chosen) => `Entrée : ${ADD_WORDS[chosen]} · ⇧ Entrée : ${ADD_WORDS[otherStatus(chosen)]}`;

/** The add line's placeholder for the machine it writes to (null: this computer). */
export function addPlaceholder(machine, offline) {
  if (!machine) return "Noter une tâche…";
  return offline ? `${machine} est hors ligne` : `Noter une tâche sur ${machine}…`;
}

/**
 * What a row shows at its right when the pointer is elsewhere. agentMark: the status mark of its
 * live agent (markOf), or null when none; leftover: a done task whose worktree is still on disk.
 */
export function rightSlot(task, agentMark, { leftover = false } = {}) {
  if (agentMark) return { kind: "mark", mark: agentMark };
  if (task.status === "running") return { kind: "text", text: "sans agent" };
  if (task.status === "closed" && leftover) return { kind: "text", text: "worktree restant" };
  if ((task.status === "todo" || task.status === "idea") && task.project) return { kind: "project", text: task.project };
  return null;
}

const PROPOSAL_SHOWN_MS = 24 * 3600 * 1000;

/**
 * Line 2 of a row, or null when it has none: project and branch for a task in progress or paused,
 * and `proposed` for a day after an agent proposed it.
 */
export function secondLine(task, now) {
  const placed = task.status === "running" || task.status === "paused";
  const proposed = Boolean(task.addedBy) && now - Date.parse(task.createdAt) < PROPOSAL_SHOWN_MS;
  if (!placed && !proposed) return null;
  return { project: placed ? task.project ?? "" : "", branch: placed ? task.branch ?? "" : "", proposed };
}

const MOVES = [
  { action: "toIdea", label: "Passer en idée" },
  { action: "toTodo", label: "Passer à faire" },
  { action: "close", label: "Marquer fait" },
];

/**
 * Whether « Marquer fait » goes through the Nettoyer card: the task has a folder that is not its
 * project's own checkout, so closing it must not leave a worktree behind.
 */
export const closesThroughClean = (task) => canApply(task, "close") && Boolean(task.folder) && task.worktree !== false;

/** The « … » menu of a task: [{ action, label }]. */
export function menuActions(task) {
  const label = (move) => (move.action === "close" && closesThroughClean(task) ? "Marquer fait…" : move.label);
  return [
    ...MOVES.filter(({ action }) => canApply(task, action)).map((move) => ({ ...move, label: label(move) })),
    ...(task.folder ? [{ action: "copyWorktree", label: "Copier le chemin du worktree" }] : []),
    { action: "copyTasksPath", label: "Ouvrir tasks.json" },
  ];
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « créée le 8 déc. · modifiée il y a 2 h 00 », the second part only when it changed since. */
export function datesText(task, now) {
  const created = new Date(task.createdAt);
  const day = created.getDate();
  const parts = [`créée le ${day === 1 ? "1er" : day} ${MONTHS[created.getMonth()]}`];
  if (task.updatedAt && task.updatedAt !== task.createdAt) parts.push(`modifiée ${agoText(now - Date.parse(task.updatedAt))}`);
  return parts.join(" · ");
}

/** The notice over the list when a machine's tasks.json does not parse. */
export const unreadableNotice = (machine, message) =>
  `tasks.json illisible sur ${machine ?? "cet ordinateur"} : ${message}. Corrige le fichier, la liste se recharge seule.`;

const STATUS_WORDS = { running: "en cours", paused: "en pause", todo: "à faire", idea: "idée", closed: "fait" };

/** A status in « Lier »'s list. */
export const statusWord = (status) => STATUS_WORDS[status] ?? status;

/**
 * The order that puts a task at the top of `status`'s group: above that group's rows of the other
 * machines (from the cache) and of `file`, this machine's tasks.json as just read.
 */
export function topOfGroup(cache, machineKey, file, status) {
  const others = taskRows(cache).filter((row) => row.machine !== machineKey && row.status === status);
  return placeOnTop([...others, ...file.tasks.filter((task) => task.status === status)]);
}

/** The line shown when a write of tasks.json failed: `prefix : reason`, or the retry hint of a file that kept changing. */
export function writeFailureText(message, prefix = null) {
  if (/change sans cesse/.test(message)) return "tasks.json change sans cesse : réessaie.";
  return prefix ? `${prefix} : ${message}` : message;
}
