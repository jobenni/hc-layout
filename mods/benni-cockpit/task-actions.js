import { moreText } from "./porcelain.js";
import { stepText } from "./task-operations.js";
import { taskKey } from "./task-links.js";

// What a task row offers and shows around the worker's operations: its status buttons, the busy
// label or failure line of its last operation, the Nettoyer card, and which running tasks have
// had no agent long enough for « Tout reprendre ». Plain values in and out.

export const PAUSE_WHILE_WORKING = "L'agent travaille : la pause coupe son tour en cours. Le worktree et les fichiers restent.";
export const RELAUNCH_TOOLTIP = "Session inconnue : une nouvelle conversation démarre sur la branche";
export const LEFTOVER_TOOLTIP = "Son worktree est encore sur le disque";
export const LOCAL_BRANCH_TOOLTIP = "La branche locale ; celle du remote reste";

function resumeButtons(task) {
  const known = Boolean(task.sessionId);
  return [
    { action: "resume", label: known ? "Reprendre" : "Relancer", tint: "accent", tooltip: known ? null : RELAUNCH_TOOLTIP },
    { action: "clean", label: "Nettoyer", tint: "ansi5", tooltip: null },
  ];
}

/**
 * A task row's status buttons on hover: [{ action, label, tint, tooltip, confirm? }]. `live`: an
 * agent works on it; `agentWorking`: that agent is working now (Pause then asks a confirmation);
 * `leftover`: a done task whose worktree is still on disk.
 */
export function statusButtons(task, { live, agentWorking = false, leftover = false }) {
  if (task.status === "idea" || task.status === "todo") return [{ action: "launch", label: "Lancer", tint: "accent", tooltip: null }];
  if (task.status === "closed") return leftover ? [{ action: "clean", label: "Nettoyer", tint: "ansi5", tooltip: LEFTOVER_TOOLTIP }] : [];
  if (task.status === "running" && live) {
    return [{ action: "pause", label: "Pause", tint: "muted", tooltip: agentWorking ? PAUSE_WHILE_WORKING : null, confirm: agentWorking }];
  }
  if (task.status === "running" || task.status === "paused") return resumeButtons(task);
  return [];
}

// The operations whose state shows on the row itself (Nettoyer's show in its card), with their busy
// label and the start of their failure line.
const ROW_OPERATIONS = {
  launch: { busy: "Lancement…", failed: "Lancement impossible" },
  pause: { busy: "Pause…", failed: "Pause impossible" },
  resume: { busy: "Reprise…", failed: "Reprise impossible" },
};
const WORKTREE_GONE = /^Le worktree a disparu : (.*)\.$/;

const isRowOperation = (entry) => Boolean(entry && ROW_OPERATIONS[entry.kind] && Number.isInteger(entry.taskId));

/**
 * { [taskKey]: { busy, error, worktreeGone } } from shared("benni.cockpit.launches"): for each task,
 * its latest launch, pause or resume (Tout reprendre's included), when it runs or failed; and the
 * requests still waiting in `queue` (shared "benni.cockpit.requests"), busy already. A vanished
 * worktree gives its path, for « Recréer depuis la branche ».
 */
export function taskOperations(launches, queue = {}) {
  const latest = {};
  for (const entry of Object.values(launches ?? {})) {
    if (!isRowOperation(entry)) continue;
    const key = taskKey(entry.machine ?? "", entry.taskId);
    if (!latest[key] || (entry.startedAt ?? 0) >= (latest[key].startedAt ?? 0)) latest[key] = entry;
  }
  for (const request of Object.values(queue ?? {})) {
    if (isRowOperation(request)) latest[taskKey(request.machine ?? "", request.taskId)] = { ...request, state: "running" };
  }
  const operations = {};
  for (const [key, entry] of Object.entries(latest)) {
    const texts = ROW_OPERATIONS[entry.kind];
    if (entry.state === "running") operations[key] = { busy: texts.busy, error: null, worktreeGone: null };
    else if (entry.state === "failed") {
      const gone = WORKTREE_GONE.exec(entry.error ?? "");
      operations[key] = { busy: null, error: gone ? entry.error : `${texts.failed} : ${entry.error}`, worktreeGone: gone ? gone[1] : null };
    }
  }
  return operations;
}

const CARD_FILES_SHOWN = 6;
const CARD_IGNORED_SHOWN = 3;
const CHECKING = stepText("check", "running");

function dirtyTitle(fileCount, strayCommits) {
  const parts = [];
  if (fileCount > 0) parts.push(fileCount === 1 ? "1 fichier non commité" : `${fileCount} fichiers non commités`);
  if (strayCommits > 0) parts.push(strayCommits === 1 ? "1 commit hors branche" : `${strayCommits} commits hors branche`);
  return parts.join(" · ");
}

// The paths git ignores, which `git worktree remove` deletes with the folder, forced or not.
function ignoredLine(result) {
  const ignored = result.ignored ?? [];
  if (ignored.length === 0) return {};
  const more = moreText((result.ignoredCount ?? ignored.length) - Math.min(ignored.length, CARD_IGNORED_SHOWN));
  return { ignored: `Ignorés par git, supprimés aussi : ${ignored.slice(0, CARD_IGNORED_SHOWN).join(", ")}${more ? ` ${more}` : ""}` };
}

function lostCommitsText(count, branch) {
  if (count === 0) return null;
  const commits = count === 1 ? "1 commit n'est" : `${count} commits ne sont`;
  return `${commits} que sur ${branch} : supprimer la branche ${count === 1 ? "le" : "les"} perdrait.`;
}

// « Nettoyer et supprimer la branche », when the check found a branch it may delete.
function branchOption(result) {
  if (!result.deletableBranch) return {};
  const lost = result.branchOnlyCommits ?? 0;
  return { deleteBranch: { branch: result.branch, risky: lost > 0, warning: lostCommitsText(lost, result.branch) } };
}

function resultCard(result) {
  if (result.outcome === "in-place") return { phase: "in-place" };
  if (result.outcome === "gone") return { phase: "gone", worktree: result.worktree };
  if (result.outcome === "dirty") {
    const count = result.fileCount ?? result.files.length;
    const shown = result.files.slice(0, CARD_FILES_SHOWN);
    return {
      phase: "dirty",
      title: dirtyTitle(count, result.strayCommits ?? 0),
      files: shown,
      more: moreText(count - shown.length),
      worktree: result.worktree,
      ...ignoredLine(result),
    };
  }
  return {
    phase: "clean",
    worktree: result.worktree,
    keeps: result.branch ? `La branche ${result.branch} et ses commits restent.` : "La branche et ses commits restent.",
    ...ignoredLine(result),
    ...branchOption(result),
  };
}

const failedCard = (entry) => ({ phase: "error", error: `Nettoyage impossible : ${entry.error}` });

/**
 * What the Nettoyer card under a task shows, from its clean-check and clean progress entries (null
 * until the worker publishes them): { phase: "checking" | "clean" | "dirty" | "in-place" | "gone"
 * | "running" | "error" | "done", ...its texts }. A clean card may carry `deleteBranch`: { branch,
 * risky, warning }, the branch « Nettoyer et supprimer la branche » deletes and the commits it loses.
 */
export function cleanCard({ check, clean }) {
  if (clean) {
    if (clean.state === "failed") return failedCard(clean);
    if (clean.state === "done") return clean.result?.outcome === "removed" ? { phase: "done" } : resultCard(clean.result);
    const running = clean.steps.find((step) => step.state === "running" && step.text);
    return { phase: "running", text: running?.text ?? CHECKING };
  }
  if (!check || check.state === "running") return { phase: "checking", text: CHECKING };
  if (check.state === "failed") return failedCard(check);
  return resultCard(check.result);
}

const CODE_TINTS = { M: "ansi3", R: "ansi3", C: "ansi3", A: "ansi2", D: "ansi1", U: "ansi1", "?": "dim" };

/** The theme colour of a porcelain status code in the Nettoyer card. */
export const codeTint = (code) => CODE_TINTS[String(code).trim()[0]] ?? "muted";

export const RESUMABLE_AFTER_MS = 30000;

/**
 * { [taskKey]: ms } when each running task of `keys` (those Tout reprendre would bring back now)
 * was first seen without an agent; a task no longer in `keys` is forgotten, so its clock restarts.
 */
export function withoutAgentSince(previous, keys, now) {
  return Object.fromEntries(keys.map((key) => [key, previous?.[key] ?? now]));
}

/** The task keys without an agent for RESUMABLE_AFTER_MS at least: what « Tout reprendre (n) » counts. */
export const resumableNow = (since, now) => Object.keys(since ?? {}).filter((key) => now - since[key] >= RESUMABLE_AFTER_MS);

/** The notice over Tâches when Herdr starts with running tasks that lost their agent. */
export const orphansText = (count) => (count === 1 ? "1 tâche en cours n'a plus d'agent." : `${count} tâches en cours n'ont plus d'agent.`);

/** « Tout reprendre (n) », or the step of the reprise under way (`running`: its progress entry). */
export function resumeAllLabel(count, running) {
  if (running?.state !== "running") return `Tout reprendre (${count})`;
  return running.steps.find((step) => step.state === "running" && step.text)?.text ?? "Reprise…";
}
