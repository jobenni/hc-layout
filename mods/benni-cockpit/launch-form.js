// What the « + Claude » dialog shows and sends: the projects and machines it offers, what it
// derives from the brief (title, branch, folder), what stops a launch, the checklist of a launch
// under way and the request it leaves for the worker. Plain values in and out.

import { projectForFolder, adHocProject, repoOn, titleFromBrief, branchFromTitle, folderIn, isValidBranchName } from "./projects.js";
import { worktreeFolder } from "./launch-plan.js";

/**
 * The projects to choose from: the declared ones, plus, for an issue (target { issue: { repo,
 * machine } }) whose repo no project holds on its machine, that repo as an ad hoc project.
 */
export function projectChoices(projects, target) {
  const issue = target?.issue;
  if (!issue?.repo || projectForFolder(projects, issue.machine ?? "", issue.repo)) return projects;
  return [...projects, adHocProject(issue.repo, issue.machine ?? "")];
}

/** The machine keys a project has a repo on, this computer ("") first. */
export function machinesOf(project) {
  const keys = Object.keys(project?.repo ?? {});
  return [...keys.filter((key) => key === ""), ...keys.filter((key) => key !== "").sort()];
}

function machineFor(project, wanted) {
  const keys = machinesOf(project);
  return keys.includes(wanted) ? wanted : keys[0] ?? "";
}

/**
 * The project (its id, null without any) and machine the dialog starts on. target: { taskId,
 * machine } (Lancer on a task, whose machine is kept), { issue } (Issues' « Lancer Claude »), or
 * none. focused: { machine, folder } of the focused space; lastProjectId: the last one launched.
 */
export function initialChoice(choices, { target = null, task = null, focused = null, lastProjectId = null }) {
  const has = (id) => choices.some((project) => project.id === id);
  const byFolder = (machine, folder) => projectForFolder(choices.filter((project) => !project.adHoc), machine ?? "", folder);
  if (target?.issue) {
    const project = byFolder(target.issue.machine, target.issue.repo) ?? choices.find((choice) => choice.adHoc) ?? null;
    return { projectId: project?.id ?? null, machine: target.issue.machine ?? "", machineLocked: false };
  }
  const fromFocus = focused ? byFolder(focused.machine, focused.folder) : null;
  const project = (task?.project && has(task.project) ? choices.find((choice) => choice.id === task.project) : null)
    ?? fromFocus
    ?? (has(lastProjectId) ? choices.find((choice) => choice.id === lastProjectId) : null)
    ?? choices[0] ?? null;
  if (target && Number.isInteger(target.taskId)) return { projectId: project?.id ?? null, machine: target.machine ?? "", machineLocked: true };
  return { projectId: project?.id ?? null, machine: machineFor(project, focused?.machine ?? ""), machineLocked: false };
}

/** What the dialog calls a machine. */
export const machineLabel = (machineKey) => machineKey || "Cet ordinateur";

/** The branch the Issues panel recognises as an issue's session: issue-<n>-<slug of its title>. */
export const issueBranch = (issue) => branchFromTitle(`issue-${issue.number}-`, issue.title, "").replace(/-$/, "");

/** The skills the dialog offers to put before Claude's first message. */
export const LAUNCH_SKILLS = ["/grill-with-docs", "/ultracode", "/grill-with-ui", "/fix", "/poteto-mode"];

/** Whether the launch makes a worktree: what the dialog chose (`worktreeChoice`), else the project's setting. */
export const usesWorktree = (project, worktreeChoice = null) => (typeof worktreeChoice === "boolean" ? worktreeChoice : project?.worktree !== false);

/**
 * What the dialog shows under the field: { title, branch, folder, from, inPlace, repoError }, plus
 * `taskWorktree` when the branch is the existing task's own (`taskBranch`), whose worktree the
 * worker takes up again. branch: typed by hand (`branchEdit`), else an issue's, else the task's,
 * else the project's prefix plus the title's slug; null in place or before the brief has a line. folder: the worktree Herdr would make
 * (null while `worktreesDirectory` or `repoName` is unknown), or the project's folder in place. worktree: the dialog's choice, else the project's.
 */
export function launchPreview({ project, machine, brief, taskTitle = "", taskBranch = "", issue = null, branchEdit = null, worktree = null, worktreesDirectory, repoName }) {
  const title = taskTitle || titleFromBrief(brief);
  const repo = repoOn(project, machine);
  const place = machineLabel(machine);
  if (!usesWorktree(project, worktree)) {
    return { title, branch: null, folder: repo.path ? folderIn(repo.path, project.subfolder) : null, from: `sur place, sans worktree · ${place}`, inPlace: true, repoError: repo.error ?? null };
  }
  const derived = issue ? issueBranch(issue) : taskBranch || (title ? branchFromTitle(project.branchPrefix, title, "") : null);
  const branch = branchEdit ?? derived;
  const folder = branch && worktreesDirectory && repoName ? worktreeFolder(worktreesDirectory, repoName, branch) : null;
  return {
    title, branch, folder, from: `depuis ${project.baseRef} · ${place}`, inPlace: false, repoError: repo.error ?? null,
    ...(taskBranch && branch === taskBranch ? { taskWorktree: true } : {}),
  };
}

/**
 * The lines under the rows ({ row: "project" | "branch" | "folder", text, tone: "muted" | "ansi1" })
 * and whether Lancer may run. branchExists, folderExists: what git and the machine said of the
 * branch and the folder shown (undefined while unknown: the worker checks again anyway).
 */
export function launchProblems({ brief, preview, branchExists = false, folderExists = false }) {
  const lines = [];
  const add = (row, text, tone) => lines.push({ row, text, tone });
  if (preview.repoError) add("project", preview.repoError, "ansi1");
  else if (!preview.inPlace && preview.branch) {
    if (!isValidBranchName(preview.branch)) add("branch", "Nom de branche invalide.", "ansi1");
    else if (folderExists && preview.taskWorktree) add("folder", "Le worktree de la tâche sera repris.", "muted");
    else if (folderExists) add("folder", "Ce dossier existe déjà : choisis un autre nom de branche.", "ansi1");
    else if (branchExists) add("branch", "La branche existe : le worktree la reprendra.", "muted");
  }
  const blocked = lines.some((line) => line.tone === "ansi1");
  return { lines, canLaunch: Boolean(String(brief ?? "").trim() && preview.title) && !blocked };
}

/**
 * The worker's launch request (task-operations' queue): the project (or, ad hoc, its repo's path),
 * the machine, the brief, the branch the dialog showed, whether it makes a worktree, the skill put
 * before Claude's first message, Claude's model and effort, the existing task and the issue's link.
 */
export function launchRequest({ id, project, machine, brief, preview, skill = "", model = "", effort = "", taskId = null, issue = null }) {
  return {
    id, kind: "launch", machine, projectsMachine: "",
    projectId: project.adHoc ? "" : project.id,
    ...(project.adHoc ? { repoPath: project.repo[machine] } : {}),
    brief: String(brief ?? "").trim(),
    worktree: !preview.inPlace,
    ...(preview.inPlace || !preview.branch ? {} : { branch: preview.branch }),
    ...(skill ? { skill } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(Number.isInteger(taskId) ? { taskId } : {}),
    ...(issue?.url ? { issueUrl: issue.url } : {}),
  };
}

// Past these steps the task is in progress: launching it again is refused, Reprendre takes over.
const RUNNING_STEPS = new Set(["space", "agent"]);

/**
 * The dialog's checklist from a launch's progress entry: { heading, lines: [{ state, text, error }]
 * (the steps reached), canRetry }.
 */
export function launchChecklist(entry) {
  return {
    heading: entry.taskId ? `Lancement de la tâche ${entry.taskId}` : "Lancement de la tâche…",
    lines: entry.steps.filter((step) => step.state !== "pending" && step.text).map(({ state, text, error }) => ({ state, text, error })),
    canRetry: entry.state === "failed" && !entry.steps.some((step) => RUNNING_STEPS.has(step.key) && step.state !== "pending"),
  };
}

/** Réessayer: the same request under a new id, on the task the failed one already created. */
export function retryRequest(request, entry, id) {
  return { ...request, id, ...(Number.isInteger(entry.taskId) ? { taskId: entry.taskId } : {}) };
}

/**
 * The field's first text: an existing task's brief (else its title), an issue's title then what
 * Claude must do (the Issues panel's words: « Traite l'issue <url> »), else the draft left at the
 * last close.
 */
export function initialBrief({ target = null, task = null, draft = "" }) {
  if (task) return task.brief || task.title || "";
  const issue = target?.issue;
  if (issue) return `${issue.title}\n\n${issue.prompt || `Traite l'issue ${issue.url}`}`;
  return draft ?? "";
}
