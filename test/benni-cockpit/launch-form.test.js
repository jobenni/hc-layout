import { test } from "node:test";
import assert from "node:assert/strict";
import { projectChoices, machinesOf, initialChoice, usesWorktree, launchPreview, issueBranch, launchProblems, launchRequest, launchChecklist, retryRequest, initialBrief } from "../../mods/benni-cockpit/launch-form.js";
import { validateProjects } from "../../mods/benni-cockpit/projects.js";

const { projects } = validateProjects({ version: 1, projects: [
  { id: "hc", name: "hc-layout", repo: { "": "/Users/j/Code/hc-layout" }, branchPrefix: "feat/", baseRef: "origin/main" },
  { id: "api-front", name: "synovo-api · front", repo: { "": "/Users/j/Code/api", wsl: "/home/j/api" }, subfolder: "front" },
  { id: "eve", name: "eve", repo: { "": "/Users/j/Code/eve" }, worktree: false },
] });
const issue = (repo, machine = "") => ({ url: "https://github.com/j/x/issues/42", number: 42, title: "Le cast de since", machine, repo, prompt: "Traite l'issue https://github.com/j/x/issues/42" });

test("the dialog offers the declared projects, and an issue's repo that no project declares, named after its folder", () => {
  assert.deepEqual(projectChoices(projects, null).map((p) => p.id), ["hc", "api-front", "eve"]);
  assert.deepEqual(projectChoices(projects, { issue: issue("/Users/j/Code/hc-layout") }).map((p) => p.id), ["hc", "api-front", "eve"]);
  const choices = projectChoices([], { issue: issue("/Users/j/Code/other", "wsl") });
  assert.equal(choices.length, 1);
  assert.deepEqual(choices[0], { id: "", name: "other", repo: { wsl: "/Users/j/Code/other" }, subfolder: "", branchPrefix: "", baseRef: "origin/HEAD", worktree: true, adHoc: true });
});

test("a project's machines are those of its repo map, this computer first", () => {
  assert.deepEqual(machinesOf(projects[1]), ["", "wsl"]);
  assert.deepEqual(machinesOf({ repo: { wsl: "/a", "": "/b" } }), ["", "wsl"]);
});

test("the dialog starts on the focused space's project and machine, else the last one used, else the first", () => {
  const choices = projectChoices(projects, null);
  assert.deepEqual(initialChoice(choices, { focused: { machine: "wsl", folder: "/home/j/api/front/src" }, lastProjectId: "eve" }), { projectId: "api-front", machine: "wsl", machineLocked: false });
  assert.deepEqual(initialChoice(choices, { focused: { machine: "", folder: "/tmp" }, lastProjectId: "eve" }), { projectId: "eve", machine: "", machineLocked: false });
  assert.deepEqual(initialChoice(choices, { focused: { machine: "wsl", folder: "/tmp" }, lastProjectId: "gone" }), { projectId: "hc", machine: "", machineLocked: false });
  assert.deepEqual(initialChoice([], { focused: null, lastProjectId: null }), { projectId: null, machine: "", machineLocked: false });
});

test("an existing task keeps its machine and starts on its project; an issue on its repo's project or the ad hoc one", () => {
  const choices = projectChoices(projects, null);
  const task = { id: 4, project: "eve" };
  assert.deepEqual(initialChoice(choices, { target: { taskId: 4, machine: "wsl" }, task, focused: { machine: "", folder: "/Users/j/Code/hc-layout" } }), { projectId: "eve", machine: "wsl", machineLocked: true });
  assert.equal(initialChoice(choices, { target: { taskId: 4, machine: "" }, task: { id: 4, project: "" }, focused: { machine: "", folder: "/Users/j/Code/hc-layout" } }).projectId, "hc");
  const onHc = { issue: issue("/Users/j/Code/hc-layout") };
  assert.deepEqual(initialChoice(projectChoices(projects, onHc), { target: onHc, focused: null }), { projectId: "hc", machine: "", machineLocked: false });
  const elsewhere = { issue: issue("/home/j/other", "wsl") };
  assert.deepEqual(initialChoice(projectChoices(projects, elsewhere), { target: elsewhere, focused: null, lastProjectId: "hc" }), { projectId: "", machine: "wsl", machineLocked: false });
});

const where = { worktreesDirectory: "/Users/j/.herdr/worktrees", repoName: "hc-layout" };

test("the title is the brief's first line, the branch the project's prefix plus its slug, the folder Herdr's worktree place", () => {
  const preview = launchPreview({ project: projects[0], machine: "", brief: "\n  Ajouter l'export CSV des tâches\nDans le menu …", ...where });
  assert.deepEqual(preview, {
    title: "Ajouter l'export CSV des tâches",
    branch: "feat/ajouter-l-export-csv-des-taches",
    folder: "/Users/j/.herdr/worktrees/hc-layout/feat-ajouter-l-export-csv-des-taches",
    from: "depuis origin/main · Cet ordinateur",
    inPlace: false,
    repoError: null,
  });
});

test("a branch typed by hand stops following the title; an existing task keeps its title", () => {
  const preview = launchPreview({ project: projects[0], machine: "", brief: "Autre chose", taskTitle: "Bench du parseur", branchEdit: "fix/bench", ...where });
  assert.equal(preview.title, "Bench du parseur");
  assert.equal(preview.branch, "fix/bench");
  assert.equal(preview.folder, "/Users/j/.herdr/worktrees/hc-layout/fix-bench");
});

test("an issue's branch is issue-<n>-<slug>, as the Issues panel names its sessions", () => {
  assert.equal(issueBranch({ number: 42, title: "Le cast de « since » échoue" }), "issue-42-le-cast-de-since-echoue");
  assert.equal(issueBranch({ number: 7, title: "???" }), "issue-7");
  const preview = launchPreview({ project: projects[0], machine: "", brief: "Le cast\n\nTraite l'issue …", issue: { number: 42, title: "Le cast de since" }, ...where });
  assert.equal(preview.branch, "issue-42-le-cast-de-since");
});

test("an in-place project shows its folder and no branch; a project with no repo on the machine says so", () => {
  const inPlace = launchPreview({ project: projects[2], machine: "", brief: "Corriger", ...where });
  assert.deepEqual([inPlace.inPlace, inPlace.branch, inPlace.folder, inPlace.from], [true, null, "/Users/j/Code/eve", "sur place, sans worktree · Cet ordinateur"]);
  const away = launchPreview({ project: projects[0], machine: "wsl", brief: "Corriger", ...where });
  assert.equal(away.repoError, "hc-layout n'a pas de dépôt déclaré sur wsl.");
  assert.equal(away.from, "depuis origin/main · wsl");
});

test("before the brief has a line, or while the worktrees folder is unknown, nothing is made up", () => {
  const empty = launchPreview({ project: projects[0], machine: "", brief: "  ", ...where });
  assert.deepEqual([empty.title, empty.branch, empty.folder], ["", null, null]);
  const unknown = launchPreview({ project: projects[0], machine: "", brief: "Export", worktreesDirectory: null, repoName: null });
  assert.deepEqual([unknown.branch, unknown.folder], ["feat/export", null]);
});

const preview = (fields = {}) => ({ title: "Export", branch: "feat/export", folder: "/w/hc/feat-export", inPlace: false, repoError: null, ...fields });

test("Lancer waits for a brief, says nothing then", () => {
  assert.deepEqual(launchProblems({ brief: " ", preview: preview({ title: "" }) }), { lines: [], canLaunch: false });
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview() }), { lines: [], canLaunch: true });
});

test("an existing branch is only told; a taken folder, a bad name or a missing repo stop the launch", () => {
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview(), branchExists: true }),
    { lines: [{ row: "branch", text: "La branche existe : le worktree la reprendra.", tone: "muted" }], canLaunch: true });
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview(), folderExists: true }),
    { lines: [{ row: "folder", text: "Ce dossier existe déjà : choisis un autre nom de branche.", tone: "ansi1" }], canLaunch: false });
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview({ branch: "feat/a..b" }), branchExists: true, folderExists: true }),
    { lines: [{ row: "branch", text: "Nom de branche invalide.", tone: "ansi1" }], canLaunch: false });
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview({ repoError: "hc-layout n'a pas de dépôt déclaré sur wsl." }) }),
    { lines: [{ row: "project", text: "hc-layout n'a pas de dépôt déclaré sur wsl.", tone: "ansi1" }], canLaunch: false });
});

test("in place, neither branch nor folder is checked", () => {
  assert.deepEqual(launchProblems({ brief: "Export", preview: preview({ inPlace: true, branch: null }), branchExists: true, folderExists: true }), { lines: [], canLaunch: true });
});

test("the request carries the project, the machine, the brief and the branch shown, so the worker makes no other", () => {
  const shown = launchPreview({ project: projects[0], machine: "", brief: "  Export CSV\n", ...where });
  assert.deepEqual(launchRequest({ id: "r1", project: projects[0], machine: "", brief: "  Export CSV\n", preview: shown }),
    { id: "r1", kind: "launch", machine: "", projectsMachine: "", projectId: "hc", brief: "Export CSV", worktree: true, branch: "feat/export-csv" });
  const onTask = launchRequest({ id: "r2", project: projects[2], machine: "", brief: "Bench", preview: launchPreview({ project: projects[2], machine: "", brief: "Bench", ...where }), taskId: 11 });
  assert.deepEqual(onTask, { id: "r2", kind: "launch", machine: "", projectsMachine: "", projectId: "eve", brief: "Bench", worktree: false, taskId: 11 });
});

test("an issue's request names its link, and its repo when no project holds it", () => {
  const target = { issue: issue("/home/j/other", "wsl") };
  const [adHoc] = projectChoices([], target);
  const shown = launchPreview({ project: adHoc, machine: "wsl", brief: "Le cast", issue: target.issue, ...where });
  assert.deepEqual(launchRequest({ id: "r3", project: adHoc, machine: "wsl", brief: "Le cast", preview: shown, issue: target.issue }),
    { id: "r3", kind: "launch", machine: "wsl", projectsMachine: "", projectId: "", repoPath: "/home/j/other", brief: "Le cast", worktree: true, branch: "issue-42-le-cast-de-since", issueUrl: "https://github.com/j/x/issues/42" });
});

const step = (key, state, text, error = "") => ({ key, state, text, error });

test("the checklist shows the steps reached, under the task's number once it exists", () => {
  const entry = { id: "r1", kind: "launch", taskId: null, state: "running", steps: [step("task", "running", "Création de la tâche…"), step("worktree", "pending", ""), step("space", "pending", ""), step("agent", "pending", "")] };
  assert.deepEqual(launchChecklist(entry), { heading: "Lancement de la tâche…", lines: [{ state: "running", text: "Création de la tâche…", error: "" }], canRetry: false });
  const later = { ...entry, taskId: 19, steps: [step("task", "done", "Tâche 19 créée"), step("worktree", "failed", "Création du worktree depuis origin/main…", "branche verrouillée"), step("space", "pending", ""), step("agent", "pending", "")], state: "failed" };
  const checklist = launchChecklist(later);
  assert.equal(checklist.heading, "Lancement de la tâche 19");
  assert.deepEqual(checklist.lines.map((line) => line.state), ["done", "failed"]);
  assert.equal(checklist.canRetry, true);
});

test("once the task is En cours, a failure offers no retry: Reprendre takes over", () => {
  const entry = { id: "r1", kind: "launch", taskId: 19, state: "failed", steps: [step("task", "done", "Tâche 19 créée"), step("space", "done", "Space « 19 · x »"), step("agent", "failed", "Claude n'est pas apparu.")] };
  assert.equal(launchChecklist(entry).canRetry, false);
});

test("a retry is a new request on the task the failed one created", () => {
  const request = { id: "r1", kind: "launch", machine: "", projectId: "hc", brief: "Export", branch: "feat/export" };
  assert.deepEqual(retryRequest(request, { taskId: 19 }, "r2"), { ...request, id: "r2", taskId: 19 });
  assert.deepEqual(retryRequest(request, { taskId: null }, "r3"), { ...request, id: "r3" });
});

test("the field starts with the task's brief, or an issue's title then what Claude should do with it, or the draft left", () => {
  assert.equal(initialBrief({ task: { title: "Bench", brief: "Mesurer le parseur" } }), "Mesurer le parseur");
  assert.equal(initialBrief({ task: { title: "Bench", brief: "" }, draft: "x" }), "Bench");
  assert.equal(initialBrief({ target: { issue: issue("/r") } }), "Le cast de since\n\nTraite l'issue https://github.com/j/x/issues/42");
  assert.equal(initialBrief({ target: { issue: { ...issue("/r"), prompt: "" } } }), "Le cast de since\n\nTraite l'issue https://github.com/j/x/issues/42");
  assert.equal(initialBrief({ draft: "Idée en cours" }), "Idée en cours");
  assert.equal(initialBrief({}), "");
});

test("an existing task keeps its own branch, and its worktree already there is taken up again, not refused", () => {
  const task = launchPreview({ project: projects[0], machine: "", brief: "Export", taskTitle: "Export renommé", taskBranch: "feat/export", ...where });
  assert.equal(task.branch, "feat/export");
  assert.equal(task.taskWorktree, true);
  assert.deepEqual(launchProblems({ brief: "Export", preview: task, branchExists: true, folderExists: true }),
    { lines: [{ row: "folder", text: "Le worktree de la tâche sera repris.", tone: "muted" }], canLaunch: true });
  const renamed = launchPreview({ project: projects[0], machine: "", brief: "Export", taskBranch: "feat/export", branchEdit: "feat/other", ...where });
  assert.equal(renamed.taskWorktree, undefined);
});

test("the dialog's worktree choice overrides the project's, both ways, and reaches the request", () => {
  assert.equal(usesWorktree(projects[0]), true);
  assert.equal(usesWorktree(projects[2]), false);
  assert.equal(usesWorktree(projects[2], true), true);
  const inPlace = launchPreview({ project: projects[0], machine: "", brief: "Corriger", worktree: false, ...where });
  assert.equal(inPlace.inPlace, true);
  assert.equal(inPlace.branch, null);
  assert.equal(launchRequest({ id: "r4", project: projects[0], machine: "", brief: "Corriger", preview: inPlace }).worktree, false);
  const made = launchPreview({ project: projects[2], machine: "", brief: "Corriger", worktree: true, ...where });
  assert.deepEqual([made.inPlace, made.branch], [false, "corriger"]);
  assert.equal(launchRequest({ id: "r5", project: projects[2], machine: "", brief: "Corriger", preview: made }).branch, "corriger");
});

test("the chosen skill, model and effort travel in the request, apart from the brief, and none adds nothing", () => {
  const shown = launchPreview({ project: projects[0], machine: "", brief: "Export CSV", ...where });
  const request = launchRequest({ id: "r6", project: projects[0], machine: "", brief: "Export CSV", preview: shown, skill: "/fix" });
  assert.deepEqual([request.skill, request.brief], ["/fix", "Export CSV"]);
  assert.equal("skill" in launchRequest({ id: "r7", project: projects[0], machine: "", brief: "Export CSV", preview: shown, skill: "" }), false);
  const chosen = launchRequest({ id: "r8", project: projects[0], machine: "", brief: "Export CSV", preview: shown, model: "opus", effort: "max" });
  assert.equal(chosen.model, "opus");
  assert.equal(chosen.effort, "max");
  const unset = launchRequest({ id: "r9", project: projects[0], machine: "", brief: "Export CSV", preview: shown, model: "", effort: "" });
  assert.equal("model" in unset || "effort" in unset, false);
});
