import { test } from "node:test";
import assert from "node:assert/strict";
import { addRequest, pendingRequests, startProgress, withStep, finishProgress, pruneProgress, interruptedProgress, checkoutOf, closeTarget, resumeMode, cleanOutcome, tasksToResume, sessionTerminal, sessionToFind, stepText, launchFailedNotice, resumeAllNotice, cleanedNotice, taskSharingFolder } from "../../mods/benni-cockpit/task-operations.js";

const NOW = Date.parse("2026-12-10T14:00:00Z");

test("requests queue up by id and are taken oldest first", () => {
  let queue = addRequest(undefined, { id: "b", kind: "pause", machine: "", taskId: 3 }, NOW + 5);
  queue = addRequest(queue, { id: "a", kind: "clean", machine: "wsl", taskId: 9, force: false }, NOW);
  const taken = pendingRequests({ ...queue, broken: "x", empty: null });
  assert.deepEqual(taken.map((request) => [request.id, request.kind]), [["a", "clean"], ["b", "pause"]]);
  assert.equal(taken[0].machine, "wsl");
  assert.equal(taken[0].at, NOW);
});

test("a request left in the queue for an hour is dropped when another is added", () => {
  const old = addRequest({}, { id: "old", kind: "pause", machine: "", taskId: 1 }, NOW - 3600_001);
  const queue = addRequest(old, { id: "new", kind: "pause", machine: "", taskId: 2 }, NOW);
  assert.deepEqual(Object.keys(queue), ["new"]);
});

test("an operation's progress starts running with its steps pending, then each step and the end are recorded", () => {
  let entry = startProgress({ id: "r1", kind: "launch", machine: "", taskId: null, title: "Export CSV" }, ["task", "worktree", "space", "agent"], NOW);
  assert.equal(entry.state, "running");
  assert.deepEqual(entry.steps.map((step) => [step.key, step.state]), [["task", "pending"], ["worktree", "pending"], ["space", "pending"], ["agent", "pending"]]);
  entry = withStep(entry, "task", "done", "Tâche 19 créée");
  entry = withStep(entry, "worktree", "failed", "Création du worktree…", "branche verrouillée");
  assert.deepEqual(entry.steps[0], { key: "task", state: "done", text: "Tâche 19 créée", error: "" });
  assert.deepEqual(entry.steps[1], { key: "worktree", state: "failed", text: "Création du worktree…", error: "branche verrouillée" });
  entry = finishProgress(entry, "failed", "branche verrouillée", NOW + 2000);
  assert.equal(entry.state, "failed");
  assert.equal(entry.error, "branche verrouillée");
  assert.equal(entry.endedAt, NOW + 2000);
});

test("finished operations are forgotten after an hour; running ones stay", () => {
  const done = { ...startProgress({ id: "d", kind: "pause" }, [], NOW), state: "done", endedAt: NOW - 3600_001 };
  const recent = { ...startProgress({ id: "e", kind: "pause" }, [], NOW), state: "failed", endedAt: NOW - 60_000 };
  const running = startProgress({ id: "f", kind: "clean" }, [], NOW - 7200_000);
  assert.deepEqual(Object.keys(pruneProgress({ d: done, e: recent, f: running }, NOW)).sort(), ["e", "f"]);
});

test("operations a previous run of Herdr left running are failed when the worker starts", () => {
  const running = withStep(startProgress({ id: "f", kind: "launch" }, ["task", "agent"], NOW - 5000), "task", "running", "Création de la tâche…");
  const failed = interruptedProgress({ f: running }, NOW);
  assert.equal(failed.f.state, "failed");
  assert.equal(failed.f.error, "Herdr a redémarré pendant l'opération.");
  assert.equal(failed.f.steps[0].state, "failed");
  assert.equal(failed.f.steps[1].state, "pending");
  assert.equal(failed.f.endedAt, NOW);
  assert.equal(interruptedProgress({}, NOW), null, "nothing to change");
});

test("git rev-parse tells a linked worktree, with its root and main checkout, from a main checkout", () => {
  const linked = checkoutOf("/w/hc-layout/feat-x\n/c/hc-layout/.git\n/c/hc-layout/.git/worktrees/feat-x\n");
  assert.deepEqual(linked, { root: "/w/hc-layout/feat-x", main: "/c/hc-layout", linked: true });
  assert.deepEqual(checkoutOf("/c/hc-layout\n/c/hc-layout/.git\n/c/hc-layout/.git\n"), { root: "/c/hc-layout", main: "/c/hc-layout", linked: false });
  assert.deepEqual(checkoutOf("/c/bare-ish\n/c/repo.git\n/c/repo.git/worktrees/x\n"), { root: "/c/bare-ish", main: "/c/repo.git", linked: true });
});

test("an agent alone in its space closes the space; alone in its tab, only the tab; beside other panes, only its pane", () => {
  const own = { id: "s1", tabs: [{ id: "t1", panes: 1 }] };
  const shared = { id: "s2", tabs: [{ id: "t2", panes: 1 }, { id: "t3", panes: 1 }] };
  const split = { id: "s3", tabs: [{ id: "t4", panes: 3 }] };
  assert.deepEqual(closeTarget(own, { tab: "t1", pane: "p1" }), { command: "space.close", args: { id: "s1", confirmed: true } });
  assert.deepEqual(closeTarget(shared, { tab: "t3", pane: "p3" }), { command: "tab.close", args: { id: "t3", confirmed: true } });
  assert.deepEqual(closeTarget(split, { tab: "t4", pane: "p6" }), { command: "pane.close", args: { pane: "p6" } });
  assert.deepEqual(closeTarget({ id: "s4", tabs: [{ id: "t5", panes: 2 }, { id: "t6", panes: 1 }] }, { tab: "t5", pane: "p8" }), { command: "pane.close", args: { pane: "p8" } });
});

test("a paused task resumes its conversation; without a session it starts a new one; its folder gone, it says where", () => {
  const task = { id: 9, status: "paused", sessionId: "6f1c", folder: "/w/hc/feat-x", branch: "feat/x" };
  assert.deepEqual(resumeMode(task, true), { mode: "resume" });
  assert.deepEqual(resumeMode({ ...task, sessionId: null }, true), { mode: "relaunch" });
  assert.deepEqual(resumeMode(task, false), { mode: "gone", error: "Le worktree a disparu : /w/hc/feat-x." });
  assert.deepEqual(resumeMode({ ...task, folder: "" }, false), { mode: "gone", error: "la tâche n'a pas de dossier." });
});

test("Nettoyer refuses uncommitted files unless forced, and has nothing to remove for a project worked in place", () => {
  const files = [{ code: "M", path: "src/parser.ts" }];
  assert.deepEqual(cleanOutcome({ linked: true, files: [], force: false }), { outcome: "remove", force: false });
  assert.deepEqual(cleanOutcome({ linked: true, files, force: false }), { outcome: "dirty" });
  assert.deepEqual(cleanOutcome({ linked: true, files, force: true }), { outcome: "remove", force: true });
  assert.deepEqual(cleanOutcome({ linked: false, files: [], force: true }), { outcome: "in-place" });
});

test("commits on no branch (a detached HEAD) stop Nettoyer like uncommitted files, unless forced", () => {
  assert.deepEqual(cleanOutcome({ linked: true, files: [], strayCommits: 2, force: false }), { outcome: "dirty" });
  assert.deepEqual(cleanOutcome({ linked: true, files: [], strayCommits: 2, force: true }), { outcome: "remove", force: true });
});

test("a task's agent is looked for by its session, else by the one its launch started Claude on", () => {
  assert.equal(sessionToFind({ sessionId: "s-1", launchSessionId: null }), "s-1");
  assert.equal(sessionToFind({ sessionId: null, launchSessionId: "s-2" }), "s-2");
  assert.equal(sessionToFind({ sessionId: null }), null);
});

test("Tout reprendre takes the running tasks with no live agent and no operation under way, on reachable machines, in list order", () => {
  const byMachine = {
    "": [
      { id: 1, status: "running", order: 2 },
      { id: 2, status: "running", order: 1 },
      { id: 3, status: "paused", order: 0 },
      { id: 4, status: "running", order: 3 },
      { id: 5, status: "running", order: 4 },
    ],
    wsl: [{ id: 1, status: "running", order: 0 }],
    mini: [{ id: 7, status: "running", order: -5 }],
  };
  const keys = tasksToResume(byMachine, { linkedKeys: new Set(["|4"]), busyKeys: new Set(["|5"]), readyMachines: new Set(["", "wsl"]) });
  assert.deepEqual(keys, [{ machine: "wsl", id: 1 }, { machine: "", id: 2 }, { machine: "", id: 1 }]);
});

test("the agent a launch or a resume started is the live terminal whose argv carries its session id", () => {
  const terminals = [
    { address: "t1", state: "live", argv: ["fish", "-lic", "command $argv[2..]", "fish", "sh", "-c", "…", "sh", "--session-id", "aaa", "-n", "1 · x", "Tâche :\nx"] },
    { address: "wsl/t2", state: "live", argv: ["sh", "-c", "…", "sh", "--resume", "bbb"] },
    { address: "t3", state: "finished", argv: ["sh", "--session-id", "ccc"] },
    { address: "t4", state: "live" },
  ];
  assert.equal(sessionTerminal(terminals, "aaa"), "t1");
  assert.equal(sessionTerminal(terminals, "bbb"), "wsl/t2");
  assert.equal(sessionTerminal(terminals, "ccc"), null, "a finished terminal is no agent");
  assert.equal(sessionTerminal(terminals, "Tâche :\nx"), null, "only the value after --session-id or --resume counts");
});

test("each step reads as the design writes it", () => {
  assert.equal(stepText("task", "done", { taskId: 19 }), "Tâche 19 créée");
  assert.equal(stepText("worktree", "done", { baseRef: "origin/main" }), "Worktree créé depuis origin/main");
  assert.equal(stepText("space", "done", { tab: "19 · Export CSV" }), "Space « 19 · Export CSV »");
  assert.equal(stepText("agent", "running", {}), "Claude démarre…");
  assert.equal(stepText("agent", "failed", {}), "Claude n'est pas apparu.");
  assert.equal(stepText("check", "running", {}), "Vérification du worktree…");
  assert.equal(stepText("close", "running", {}), "Fermeture du space…");
  assert.equal(stepText("remove", "running", {}), "Suppression du worktree…");
  assert.equal(stepText("resume-all", "running", { done: 1, total: 3 }), "Reprise 2/3…");
});

const SHOW_COCKPIT = { name: "layout.show", args: { id: "cockpit" } };

test("a launch that fails with its dialog closed toasts « Lancement impossible » and opens the Cockpit", () => {
  assert.deepEqual(launchFailedNotice(19, "branche verrouillée"), { title: "Lancement impossible", body: "Tâche 19 · branche verrouillée", level: "error", action: SHOW_COCKPIT });
  assert.equal(launchFailedNotice(null, "hc-layout n'a pas de dépôt déclaré sur wsl.").body, "hc-layout n'a pas de dépôt déclaré sur wsl.");
});

test("Tout reprendre toasts only when a reprise failed, counting those that worked", () => {
  assert.equal(resumeAllNotice(3, []), null);
  assert.deepEqual(resumeAllNotice(3, [{ taskId: 9, error: "Le worktree a disparu : /w/x." }]), {
    title: "2 tâches reprises sur 3", body: "Tâche 9 : Le worktree a disparu : /w/x.", level: "warning", action: SHOW_COCKPIT,
  });
  assert.equal(resumeAllNotice(2, [{ taskId: 1, error: "x" }]).title, "1 tâche reprise sur 2");
  assert.equal(resumeAllNotice(2, [{ taskId: 1, error: "x" }, { taskId: 2, error: "y" }]).title, "0 tâche reprise sur 2");
});

test("a cleaned task toasts that its worktree is gone and its branch kept", () => {
  assert.deepEqual(cleanedNotice(11), { title: "Tâche 11 nettoyée", body: "Worktree supprimé · branche gardée", level: "success" });
});

test("Nettoyer's toast says whether the branch went too, or why it stayed", () => {
  assert.deepEqual(cleanedNotice(11, { branch: "test", deletedBranch: "test" }), { title: "Tâche 11 nettoyée", body: "Worktree et branche test supprimés", level: "success" });
  assert.deepEqual(cleanedNotice(11, { branch: "test", branchError: "error: branch 'test' is checked out" }),
    { title: "Tâche 11 nettoyée", body: "Worktree supprimé · la branche test reste : error: branch 'test' is checked out", level: "warning" });
  assert.equal(stepText("branch", "running", { branch: "test" }), "Suppression de la branche test…");
});

test("finishing a task leaves alone a worktree another task works in", () => {
  const tasks = [{ id: 1, folder: "/w/1" }, { id: 2, folder: "/w/1" }, { id: 3, folder: "/w/3" }, { id: 4, folder: "" }, { id: 5, folder: "" }];
  assert.equal(taskSharingFolder(tasks, tasks[0]).id, 2);
  assert.equal(taskSharingFolder(tasks, tasks[2]), null);
  assert.equal(taskSharingFolder(tasks, tasks[3]), null);
});
