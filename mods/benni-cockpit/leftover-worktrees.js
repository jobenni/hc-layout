// Done tasks whose worktree is still on disk (closed before Nettoyer existed, or by hand): the worker
// looks for them on each machine and publishes their keys, so their row offers Nettoyer again.
// Plain values in and out; the worker runs the script.

import { taskKey } from "./task-links.js";

export const LEFTOVERS_KEY = "benni.cockpit.leftovers";
export const LEFTOVERS_LOOK_AGAIN_MS = 5 * 60000;

// A linked worktree holds a `.git` file; a main checkout (a task worked in place) a `.git` folder.
export const LINKED_WORKTREES_SCRIPT = 'for p in "$@"; do [ -f "$p/.git" ] && printf "%s\\n" "$p"; done; true';

/** Whether a task not done yet works in `folder` (a worktree reused by a later launch): Nettoyer must leave it alone. */
export const folderInUse = (tasks, folder) => (tasks ?? []).some((task) => task.status !== "closed" && task.folder === folder);

const isLeftoverCandidate = (task, tasks) => task.status === "closed" && Boolean(task.folder) && task.worktree !== false && !folderInUse(tasks, task.folder);

/** The folders worth looking at on one machine: those of its done tasks that no other task uses, each once, sorted. */
export function leftoverCandidates(tasks) {
  const folders = (tasks ?? []).filter((task) => isLeftoverCandidate(task, tasks)).map((task) => task.folder);
  return [...new Set(folders)].sort();
}

/** { [taskKey]: true } for the done tasks of `machine` (key) whose folder the script printed. */
export function leftoverKeys(machine, tasks, stdout) {
  const found = new Set(String(stdout).split("\n").filter(Boolean));
  const keys = {};
  for (const task of tasks ?? []) {
    if (isLeftoverCandidate(task, tasks) && found.has(task.folder)) keys[taskKey(machine, task.id)] = true;
  }
  return keys;
}

/** `all` with the keys of `machine` replaced by `keys`. */
export function withMachineLeftovers(all, machine, keys) {
  const prefix = taskKey(machine, "");
  const kept = Object.fromEntries(Object.entries(all ?? {}).filter(([key]) => !key.startsWith(prefix)));
  return { ...kept, ...keys };
}
