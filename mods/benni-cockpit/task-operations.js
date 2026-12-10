// The worker's operations on tasks (launch, pause, resume, resume-all, clean): the queue of
// requests the panel and the dialogs leave in shared(), the progress the worker publishes, and the
// rules each operation follows. Plain values in and out.
//
import { taskKey } from "./task-links.js";
import { sortGroup } from "./tasks.js";

// Requests: shared("benni.cockpit.requests") = { [id]: { id, kind, at, ...arguments } }.

const REQUEST_KEPT_MS = 3600_000;

/** The queue with `request` added (`at` = now); requests older than an hour are dropped. */
export function addRequest(queue, request, now) {
  const kept = Object.fromEntries(Object.entries(queue ?? {}).filter(([, entry]) => now - (entry?.at ?? 0) < REQUEST_KEPT_MS));
  return { ...kept, [request.id]: { ...request, at: now } };
}

/** Every well-formed request of the queue, oldest first (the worker then empties the queue). */
export function pendingRequests(queue) {
  return Object.values(queue ?? {})
    .filter((entry) => entry && typeof entry === "object" && entry.id && entry.kind)
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

// Progress: shared("benni.cockpit.launches") = { [request id]: { id, kind, machine, taskId, title,
//   state: "running" | "done" | "failed", steps: [{ key, state: "pending" | "running" | "done" |
//   "failed", text, error }], error, result, startedAt, endedAt } }.

const FINISHED_KEPT_MS = 3600_000;
export const INTERRUPTED = "Herdr a redémarré pendant l'opération.";

/** A running operation; `fields`: { id, kind, machine, taskId, title }, `stepKeys` in their order. */
export function startProgress(fields, stepKeys, now) {
  return {
    machine: "", taskId: null, title: "", ...fields,
    state: "running",
    steps: stepKeys.map((key) => ({ key, state: "pending", text: "", error: "" })),
    error: "", result: null, startedAt: now, endedAt: null,
  };
}

/** The entry with step `key` in `state`, showing `text` (and `error` when it failed). */
export function withStep(entry, key, state, text, error = "") {
  return { ...entry, steps: entry.steps.map((step) => (step.key === key ? { key, state, text, error } : step)) };
}

/** The entry ended, "done" or "failed" with its French reason. */
export function finishProgress(entry, state, error, now) {
  return { ...entry, state, error: error ?? "", endedAt: now };
}

/** The operations still worth showing: running ones, and those that ended less than an hour ago. */
export function pruneProgress(launches, now) {
  return Object.fromEntries(Object.entries(launches ?? {}).filter(([, entry]) =>
    entry && (entry.state === "running" || now - (entry.endedAt ?? 0) < FINISHED_KEPT_MS)));
}

/** At the worker's start: what a previous run left running, failed with INTERRUPTED; null when none. */
export function interruptedProgress(launches, now) {
  const running = Object.values(launches ?? {}).filter((entry) => entry?.state === "running");
  if (running.length === 0) return null;
  const next = { ...launches };
  for (const entry of running) {
    next[entry.id] = finishProgress({
      ...entry,
      steps: entry.steps.map((step) => (step.state === "running" ? { ...step, state: "failed", error: INTERRUPTED } : step)),
    }, "failed", INTERRUPTED, now);
  }
  return next;
}

/** The lines git rev-parse --path-format=absolute --show-toplevel --git-common-dir --git-dir prints. */
export const REV_PARSE_CHECKOUT = ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--git-dir"];

/**
 * { root, main, linked } from REV_PARSE_CHECKOUT's output: the checkout's root folder, where git
 * commands about all its worktrees run (the main checkout, or a bare repo), and whether the root
 * is a linked worktree (git worktree add) rather than the main checkout.
 */
export function checkoutOf(stdout) {
  const [root, common, gitDir] = stdout.trim().split("\n");
  return { root, main: common.endsWith("/.git") ? common.slice(0, -5) : common, linked: gitDir !== common };
}

/**
 * What closes a task's agent (`agent`: { tab, pane }) and nothing else: its pane when its tab holds
 * other panes, else its tab, or its space when that tab is the space's only one (closing the last
 * pane or tab is left to the commands that say what they do with it).
 */
export function closeTarget(space, agent) {
  const tab = (space.tabs ?? []).find((candidate) => candidate.id === agent.tab);
  if ((tab?.panes ?? 1) > 1) return { command: "pane.close", args: { pane: agent.pane } };
  if ((space.tabs ?? []).length <= 1) return { command: "space.close", args: { id: space.id, confirmed: true } };
  return { command: "tab.close", args: { id: agent.tab, confirmed: true } };
}

/**
 * How Reprendre brings a task back: { mode: "resume" } (claude --resume its session), "relaunch"
 * (no session known yet: a new conversation in its folder), or "gone" with the French reason.
 */
export function resumeMode(task, folderExists) {
  if (!task.folder) return { mode: "gone", error: "la tâche n'a pas de dossier." };
  if (!folderExists) return { mode: "gone", error: `Le worktree a disparu : ${task.folder}.` };
  return { mode: task.sessionId ? "resume" : "relaunch" };
}

/** Another task working in `task`'s folder (a launch can take back an existing worktree), or null. */
export const taskSharingFolder = (tasks, task) =>
  (tasks ?? []).find((other) => other.id !== task.id && Boolean(task.folder) && other.folder === task.folder) ?? null;

/**
 * What Nettoyer does with a task's checkout: "in-place" (the main checkout: nothing to remove),
 * "dirty" (uncommitted files, or `strayCommits` on no branch that the removal would lose, and no
 * « Supprimer quand même »), or "remove", with git's --force only when forced. The branch stays
 * unless the request asked « Nettoyer et supprimer la branche ».
 */
export function cleanOutcome({ linked, files, strayCommits = 0, force }) {
  if (!linked) return { outcome: "in-place" };
  if ((files.length > 0 || strayCommits > 0) && !force) return { outcome: "dirty" };
  return { outcome: "remove", force: Boolean(force) };
}

/**
 * The tasks Tout reprendre brings back, as [{ machine (key), id }] in their order: running, with
 * no live agent (`linkedKeys`, taskKeys), no operation under way (`busyKeys`), on a ready machine.
 */
export function tasksToResume(tasksByMachine, { linkedKeys, busyKeys, readyMachines }) {
  const rows = [];
  for (const [machine, tasks] of Object.entries(tasksByMachine ?? {})) {
    if (!readyMachines.has(machine)) continue;
    for (const task of tasks) {
      const key = taskKey(machine, task.id);
      if (task.status === "running" && !linkedKeys.has(key) && !busyKeys.has(key)) rows.push({ key, order: task.order, machine, id: task.id });
    }
  }
  return sortGroup(rows).map(({ machine, id }) => ({ machine, id }));
}

/**
 * The session a task's Claude runs on: its own, else the one its last launch or Relancer started
 * Claude with (`launchSessionId`, kept until that agent shows), so an agent that shows late is
 * still its task's.
 */
export const sessionToFind = (task) => task.sessionId || task.launchSessionId || null;

const SESSION_FLAGS = new Set(["--session-id", "--resume"]);

/**
 * The address of the live terminal started with `--session-id <id>` or `--resume <id>` (terminals()
 * entries carry their argv), else null. A launch finds its agent this way, whatever its tab is named.
 */
export function sessionTerminal(terminals, sessionId) {
  const found = (terminals ?? []).find((terminal) => terminal.state === "live" && Array.isArray(terminal.argv)
    && terminal.argv.some((arg, index) => SESSION_FLAGS.has(arg) && terminal.argv[index + 1] === sessionId));
  return found?.address ?? null;
}

// Each step's line, by step key then state ("pending" reads as "running"; a missing state as "done").
const STEP_TEXTS = {
  task: { running: () => "Création de la tâche…", done: ({ taskId }) => `Tâche ${taskId} créée` },
  worktree: {
    running: ({ baseRef }) => `Création du worktree depuis ${baseRef}…`,
    done: ({ baseRef, reused, branch }) => (reused ? `Worktree repris sur ${branch}` : `Worktree créé depuis ${baseRef}`),
  },
  space: { running: ({ tab }) => `Space « ${tab} »`, done: ({ tab }) => `Space « ${tab} »` },
  agent: { running: () => "Claude démarre…", done: () => "Claude a démarré", failed: () => "Claude n'est pas apparu." },
  check: { running: () => "Vérification du worktree…" },
  close: { running: () => "Fermeture du space…" },
  remove: { running: () => "Suppression du worktree…" },
  branch: { running: ({ branch }) => `Suppression de la branche ${branch}…` },
  "resume-all": { running: ({ done, total }) => `Reprise ${done + 1}/${total}…` },
};

/** The French line of step `key` in `state`, from its values ({ taskId, baseRef, tab, done, total… }). */
export function stepText(key, state, values) {
  const texts = STEP_TEXTS[key] ?? {};
  const text = texts[state === "pending" ? "running" : state] ?? texts.done ?? texts.running;
  return text ? text(values ?? {}) : "";
}

const SHOW_COCKPIT = { name: "layout.show", args: { id: "cockpit" } };

/** The toast of a launch that failed while its dialog was closed. */
export const launchFailedNotice = (taskId, reason) => ({
  title: "Lancement impossible",
  body: taskId ? `Tâche ${taskId} · ${reason}` : reason,
  level: "error",
  action: SHOW_COCKPIT,
});

/** Tout reprendre's toast, only when a reprise failed (null otherwise). failures: [{ taskId, error }]. */
export function resumeAllNotice(total, failures) {
  if (failures.length === 0) return null;
  const resumed = total - failures.length;
  return {
    title: `${resumed} ${resumed > 1 ? "tâches reprises" : "tâche reprise"} sur ${total}`,
    body: `Tâche ${failures[0].taskId} : ${failures[0].error}`,
    level: "warning",
    action: SHOW_COCKPIT,
  };
}

/**
 * The toast of a task Nettoyer removed the worktree of: `deletedBranch` when its branch went too,
 * `branchError` when deleting it failed (the worktree is gone all the same).
 */
export function cleanedNotice(taskId, { deletedBranch = "", branchError = "", branch = "" } = {}) {
  const title = `Tâche ${taskId} nettoyée`;
  if (branchError) return { title, body: `Worktree supprimé · la branche ${branch} reste : ${branchError}`, level: "warning" };
  if (deletedBranch) return { title, body: `Worktree et branche ${deletedBranch} supprimés`, level: "success" };
  return { title, body: "Worktree supprimé · branche gardée", level: "success" };
}
