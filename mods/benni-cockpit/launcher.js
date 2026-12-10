// The worker's operations on tasks: launch, pause, resume, resume-all, clean-check and clean. Each
// runs from a request the panel or a dialog left in shared("benni.cockpit.requests") and publishes
// its progress in shared("benni.cockpit.launches"), so closing a dialog never stops one.

import { agents, spaces, terminals, machines, shared, setShared, notify, run, exec, readTextFile, appHome } from "herdr";
import { machineOfKey, machineHome } from "./machine-files.js";
import { bareTerminal } from "./cockpit-model.js";
import { tasksCache, changeTasks } from "./tasks-store.js";
import { createTask, transition, canApply, changeOneTask } from "./tasks.js";
import { topOfGroup } from "./tasks-view.js";
import { linkAgents, linkInputs, tasksByMachine, taskKey } from "./task-links.js";
import { repoOn, titleFromBrief, branchFromTitle, uniqueBranch, isValidBranchName, folderIn, adHocProject } from "./projects.js";
import { readProjects, readContext } from "./projects-store.js";
import { worktreeFolder, tabName, newSessionArgv, resumeArgv, primingMessage, randomUuid, claudeChoice } from "./launch-plan.js";
import {
  pendingRequests, startProgress, withStep, finishProgress, pruneProgress, interruptedProgress, stepText, closeTarget, resumeMode,
  cleanOutcome, tasksToResume, sessionTerminal, sessionToFind, launchFailedNotice, resumeAllNotice, cleanedNotice,
} from "./task-operations.js";
import { parsePorcelain, splitIgnored } from "./porcelain.js";
import {
  resolveBaseRef, localBranches, addWorktree, pruneWorktrees, checkout, currentBranch, porcelainWithIgnored, strayCommits, removeWorktree, folderExists,
  branchExists, branchOnlyCommits, defaultBranch, deleteBranch,
} from "./git-ops.js";
import { LEFTOVERS_KEY, folderInUse } from "./leftover-worktrees.js";

export const REQUESTS_KEY = "benni.cockpit.requests";
export const LAUNCHES_KEY = "benni.cockpit.launches";
/** The launch request id the launch dialog shows (written by it); a failure of another one toasts. */
export const LAUNCH_SHOWN_KEY = "benni.cockpit.launchShown";

const AGENT_WAIT_MS = 60000;
const AGENT_POLL_S = "1";
const PUBLISHED_FILES_MAX = 50;

export const machineIsReady = (machine) => {
  const entry = machines().find((m) => (m.name ?? null) === machine);
  return entry ? entry.layout === "ready" : machine === null;
};

const offlineText = (machine) => `${machine ?? "cet ordinateur"} est hors ligne`;
/** Throws transition's French reason when `action` does not apply to the task's status. */
const refuseUnless = (task, action) => {
  if (!canApply(task, action)) transition(task, action, new Date().toISOString());
};
const messageOf = (error) => String(error?.message ?? error);
const nowIso = () => new Date().toISOString();

/** Like the shipped New worktree dialog and routines: Herdr's worktrees.directory, ~ being the machine's home. */
export async function worktreesDirectory(machine) {
  let directory = "~/.herdr/worktrees";
  try { directory = JSON.parse(await readTextFile(`${appHome()}/settings.json`) ?? "{}")?.worktrees?.directory ?? directory; } catch {}
  return directory.replace(/^~(?=$|\/)/, await machineHome(machine)).replace(/\/+$/, "");
}

/** The folder a worktree of this main checkout goes under, in Herdr's worktrees folder. */
export const repoNameOf = (mainPath) => mainPath.replace(/\/+$/, "").split("/").pop();

export class Launcher {
  /**
   * agentsModel(): the worker's shared("benni.cockpit.agents"). onUnseenFailure(requestId): a launch
   * failed while no dialog showed it (its toast is posted). runOther(request): runs a request of a
   * kind that is not about tasks (the recording chains' "record-…").
   */
  constructor({ agentsModel, onUnseenFailure = () => {}, runOther = async () => null }) {
    this.agentsModel = agentsModel;
    this.onUnseenFailure = onUnseenFailure;
    this.runOther = runOther;
    this.busy = new Set(); // task keys with an operation under way
    this.resumingAll = false;
  }

  /** At the worker's start: operations a previous run left running are failed, its requests dropped. */
  startUp() {
    const failed = interruptedProgress(this.launches(), Date.now());
    if (failed) setShared(LAUNCHES_KEY, failed);
    const requests = shared(REQUESTS_KEY);
    if (requests && typeof requests === "object" && Object.keys(requests).length > 0) setShared(REQUESTS_KEY, {});
  }

  /**
   * Starts every request waiting in shared(REQUESTS_KEY) (each removed as it is taken), plus a
   * Tout reprendre when `resumeAll` (the palette's command) and none was asked for.
   */
  takeRequests(spawn, { resumeAll = false } = {}) {
    const pending = pendingRequests(shared(REQUESTS_KEY));
    if (pending.length > 0) {
      const rest = { ...(shared(REQUESTS_KEY) ?? {}) };
      for (const request of pending) delete rest[request.id];
      setShared(REQUESTS_KEY, rest);
    }
    const requests = resumeAll && !pending.some((request) => request.kind === "resume-all")
      ? [...pending, { id: randomUuid(), kind: "resume-all" }]
      : pending;
    for (const request of requests) spawn(() => this.run(request));
  }

  launches() {
    const launches = shared(LAUNCHES_KEY);
    return launches && typeof launches === "object" ? launches : {};
  }

  publish(entry) {
    setShared(LAUNCHES_KEY, pruneProgress({ ...this.launches(), [entry.id]: entry }, Date.now()));
    return entry;
  }

  step(entry, key, state, values, error = "") {
    return this.publish(withStep(entry, key, state, stepText(key, state, values), error));
  }

  /** The running step failed with `reason`, then the whole operation (as last published: a caller's copy may be older). */
  fail(entry, reason) {
    const latest = this.launches()[entry.id] ?? entry;
    const running = latest.steps.find((step) => step.state === "running");
    const failedStep = running ? withStep(latest, running.key, "failed", running.text, reason) : latest;
    return this.publish(finishProgress(failedStep, "failed", reason, Date.now()));
  }

  done(entry, result = null) {
    return this.publish(finishProgress({ ...entry, result }, "done", "", Date.now()));
  }

  /** Runs one request; every failure ends in its progress entry, never in a throw. */
  async run(request) {
    if (request.kind === "launch") return this.launch(request);
    if (request.kind === "pause") return this.pause(request);
    if (request.kind === "resume") return this.resume(request);
    if (request.kind === "resume-all") return this.resumeAll(request);
    if (request.kind === "clean-check") return this.clean(request, { checkOnly: true });
    if (request.kind === "clean") return this.clean(request, { checkOnly: false });
    return this.runOther(request);
  }

  links() {
    const model = this.agentsModel();
    return linkAgents(linkInputs(agents(), model && typeof model === "object" ? model : {}), tasksByMachine(tasksCache()));
  }

  /** The live agent of a task: the one linked to it, else the terminal started with its session (sessionToFind). */
  agentOf(machineKey, task) {
    const session = sessionToFind(task);
    const address = this.links().byTask[taskKey(machineKey, task.id)] ?? (session ? sessionTerminal(terminals(), session) : null);
    return address ? agents().find((agent) => agent.address === address) ?? null : null;
  }

  taskOf(machineKey, taskId) {
    const task = (tasksCache()[machineKey]?.tasks ?? []).find((candidate) => candidate.id === taskId);
    if (!task) throw new Error(`la tâche ${taskId} est introuvable.`);
    return task;
  }

  /**
   * Writes `change(task, file)` to the task's tasks.json read fresh; returns the task as written
   * there, never as changed in the cache first, so a task deleted from the file is introuvable.
   */
  async writeTask(machineKey, taskId, change) {
    let written = null;
    await changeTasks(machineOfKey(machineKey), (file) => {
      const changed = changeOneTask(file, taskId, change);
      written = changed.task;
      return changed.file;
    }, nowIso());
    if (!written) throw new Error(`la tâche ${taskId} est introuvable.`);
    return written;
  }

  /**
   * Waits up to AGENT_WAIT_MS for the terminal started with `sessionId` to show in agents() (its
   * program reports a status: Claude runs); its address, or null.
   */
  async waitForAgent(sessionId) {
    const until = Date.now() + AGENT_WAIT_MS;
    for (;;) {
      const address = sessionTerminal(terminals(), sessionId);
      if (address && agents().some((agent) => agent.address === address)) return address;
      if (Date.now() > until) return null;
      await exec("sleep", [AGENT_POLL_S]);
    }
  }

  /**
   * Opens the task's space with its agent started on `sessionId` and waits for it. Only once the
   * agent shows are its session and terminal written to the task: a session Claude never started
   * is never recorded, so the row offers Relancer rather than a --resume that cannot work. A new
   * session is kept meanwhile as `launchSessionId`, by which a Claude that shows late is still found.
   */
  async openAgentSpace(entry, { machineKey, task, sessionId, folder, argv, priming, focus }) {
    const machine = machineOfKey(machineKey);
    const tab = tabName(task.id, task.title);
    entry = this.step(entry, "space", "running", { tab });
    run("space.new", { name: tab, folder, machine: machineKey, tab, argv, ...(priming ? { task: priming } : {}), focus });
    entry = this.step(entry, "space", "done", { tab });
    entry = this.step(entry, "agent", "running", {});
    const address = await this.waitForAgent(sessionId);
    if (!address) return { entry: this.step(entry, "agent", "failed", {}, stepText("agent", "failed", {})), appeared: false };
    await this.writeTask(machineKey, task.id, (current) => ({ ...current, sessionId, launchSessionId: null, terminal: bareTerminal(machine, address), updatedAt: nowIso() }));
    return { entry: this.step(entry, "agent", "done", {}), appeared: true };
  }

  /**
   * request: { id, machine (key), projectsMachine (key, "" by default), projectId, brief, title?,
   * branch?, worktree?, skill?, model?, effort?, taskId?, issueUrl?, focus? }; worktree: the dialog's choice, else the project's; projectId "" with repoPath: an issue's repo that no
   * project declares, launched with every project default. The task first (À faire), then the worktree, then the
   * task En cours with its new session, then the space and its agent.
   */
  async launch(request) {
    const machineKey = request.machine ?? "";
    const machine = machineOfKey(machineKey);
    const existing = Number.isInteger(request.taskId);
    const steps = [...(existing ? [] : ["task"]), "worktree", "space", "agent"];
    let entry = this.publish(startProgress({ id: request.id, kind: "launch", machine: machineKey, taskId: existing ? request.taskId : null, title: request.title ?? "" }, steps, Date.now()));
    let task = null;
    let key = null;
    try {
      if (!machineIsReady(machine)) throw new Error(offlineText(machine));
      const projectsMachine = machineOfKey(request.projectsMachine ?? "");
      const project = request.projectId
        ? (await readProjects(projectsMachine)).projects.find((candidate) => candidate.id === request.projectId)
        : request.repoPath ? adHocProject(request.repoPath, machineKey) : null;
      if (!project) throw new Error(`le projet « ${request.projectId ?? ""} » n'est pas déclaré.`);
      const repo = repoOn(project, machineKey);
      if (repo.error) throw new Error(repo.error);

      if (existing) {
        task = this.taskOf(machineKey, request.taskId);
        refuseUnless(task, "start");
      } else {
        entry = this.step(entry, "task", "running", {});
        const brief = String(request.brief ?? "").trim();
        const title = request.title || titleFromBrief(brief);
        if (!title) throw new Error("la description est vide.");
        await changeTasks(machine, (file) => {
          const created = createTask(file, { title, brief, status: "todo", project: project.id, machine: machineKey, now: nowIso(), order: topOfGroup(tasksCache(), machineKey, file, "todo") });
          task = created.task;
          return created.file;
        }, nowIso());
        entry = this.publish({ ...this.step(entry, "task", "done", { taskId: task.id }), taskId: task.id, title: task.title });
      }
      const candidateKey = taskKey(machineKey, task.id);
      if (this.busy.has(candidateKey)) throw new Error("une autre opération est en cours sur cette tâche.");
      this.busy.add(candidateKey);
      key = candidateKey;

      let folder;
      let branch;
      const worktree = typeof request.worktree === "boolean" ? request.worktree : project.worktree;
      if (worktree) {
        entry = this.step(entry, "worktree", "running", { baseRef: project.baseRef });
        const main = (await checkout(repo.path, machine)).main;
        branch = request.branch || task.branch;
        if (!branch) {
          const existingBranches = await localBranches(main, machine);
          branch = uniqueBranch(branchFromTitle(project.branchPrefix, task.title, `tache-${task.id}`), (name) => existingBranches.has(name));
        }
        if (!isValidBranchName(branch)) throw new Error("Nom de branche invalide.");
        const root = worktreeFolder(await worktreesDirectory(machine), repoNameOf(main), branch);
        if (await folderExists(root, machine)) {
          const reusable = (await checkout(root, machine).catch(() => null))?.linked && (await currentBranch(root, machine)) === branch;
          if (!reusable) throw new Error("Ce dossier existe déjà : choisis un autre nom de branche.");
          entry = this.step(entry, "worktree", "done", { reused: true, branch });
        } else {
          const baseRef = await resolveBaseRef(main, project.baseRef, machine);
          entry = this.step(entry, "worktree", "running", { baseRef });
          await addWorktree(main, root, branch, baseRef, machine);
          entry = this.step(entry, "worktree", "done", { baseRef });
        }
        folder = folderIn(root, project.subfolder);
      } else {
        folder = folderIn(repo.path, project.subfolder);
        branch = await currentBranch(folder, machine);
        entry = this.publish({ ...entry, steps: entry.steps.filter((step) => step.key !== "worktree") });
      }
      const brief = existing && String(request.brief ?? "").trim() ? String(request.brief).trim() : null;
      const choice = claudeChoice(request);
      task = await this.writeTask(machineKey, task.id, (current) => ({
        ...current, project: project.id, ...(brief ? { brief } : {}), branch, folder, worktree, model: choice.model, effort: choice.effort, skill: request.skill ?? "", updatedAt: nowIso(),
      }));

      const sessionId = randomUuid();
      const context = project.id ? await readContext(projectsMachine, project.id) : "";
      task = await this.writeTask(machineKey, task.id, (current, file) => ({
        ...transition(current, "start", nowIso(), { sessionId: null, terminal: null, branch, folder, topOrder: topOfGroup(tasksCache(), machineKey, file, "running") }),
        launchSessionId: sessionId,
      }));
      const tab = tabName(task.id, task.title);
      const opened = await this.openAgentSpace(entry, {
        machineKey, task, sessionId, folder,
        argv: newSessionArgv(sessionId, tab, choice),
        priming: primingMessage({ projectName: project.name, context, brief: task.brief || task.title, issueUrl: request.issueUrl, skill: request.skill }),
        focus: request.focus !== false,
      });
      entry = opened.entry;
      if (!opened.appeared) {
        this.fail(entry, stepText("agent", "failed", {}));
        this.toastLaunchFailure(request.id, task.id, stepText("agent", "failed", {}));
        return;
      }
      this.done(entry);
    } catch (error) {
      this.fail(entry, messageOf(error));
      this.toastLaunchFailure(request.id, task?.id ?? null, messageOf(error));
    } finally {
      if (key) this.busy.delete(key);
    }
  }

  toastLaunchFailure(requestId, taskId, reason) {
    if (shared(LAUNCH_SHOWN_KEY) === requestId) return;
    notify(launchFailedNotice(taskId, reason));
    this.onUnseenFailure(requestId);
  }

  /** Runs `body(entry, task)` for a task, with its key busy meanwhile; failures end in the entry. */
  async onTask(request, kind, steps, body) {
    const machineKey = request.machine ?? "";
    let entry = this.publish(startProgress({ id: request.id, kind, machine: machineKey, taskId: request.taskId ?? null }, steps, Date.now()));
    const key = taskKey(machineKey, request.taskId);
    if (this.busy.has(key)) {
      this.fail(entry, "une autre opération est en cours sur cette tâche.");
      return false;
    }
    this.busy.add(key);
    try {
      if (!machineIsReady(machineOfKey(machineKey))) throw new Error(offlineText(machineOfKey(machineKey)));
      const task = this.taskOf(machineKey, request.taskId);
      entry = this.publish({ ...entry, title: task.title });
      return await body(entry, task, machineKey);
    } catch (error) {
      this.fail(entry, messageOf(error));
      return false;
    } finally {
      this.busy.delete(key);
    }
  }

  /** Closes the task's agent (its pane, tab or space: closeTarget); false when it has none. */
  closeAgentOf(machineKey, task) {
    const agent = this.agentOf(machineKey, task);
    const space = agent ? spaces().find((candidate) => candidate.id === agent.space) : null;
    if (!space) return false;
    const { command, args } = closeTarget(space, agent);
    run(command, args);
    return true;
  }

  /** request: { id, machine, taskId }. The agent closes; worktree, branch and files stay; the task goes on top of En pause. */
  pause(request) {
    return this.onTask(request, "pause", [], async (entry, task, machineKey) => {
      refuseUnless(task, "pause");
      this.closeAgentOf(machineKey, task);
      await this.writeTask(machineKey, task.id, (current, file) => transition(current, "pause", nowIso(), { topOrder: topOfGroup(tasksCache(), machineKey, file, "paused") }));
      this.done(entry);
      return true;
    });
  }

  /**
   * request: { id, machine, taskId, focus?, recreate?, projectsMachine? }. claude --resume <session>
   * in the task's folder; with no session yet, a new conversation there (Relancer). `recreate`
   * makes a vanished worktree again from its branch.
   */
  resume(request) {
    return this.onTask(request, "resume", ["space", "agent"], async (entry, task, machineKey) => {
      const machine = machineOfKey(machineKey);
      refuseUnless(task, "resume");
      if (this.agentOf(machineKey, task)) throw new Error("son agent tourne déjà.");
      const projectsMachine = machineOfKey(request.projectsMachine ?? "");
      let folder = task.folder;
      let mode = resumeMode(task, Boolean(folder) && await folderExists(folder, machine));
      if (mode.mode === "gone") {
        if (!request.recreate) throw new Error(mode.error);
        folder = await this.recreateWorktree(await this.projectOf(projectsMachine, task, { strict: true }), machineKey, task);
        mode = resumeMode({ ...task, folder }, true);
      }
      const relaunch = mode.mode === "relaunch";
      const sessionId = task.sessionId || randomUuid();
      // A new conversation gets its project's context when the project can be read; without it, the brief alone.
      const project = relaunch ? await this.projectOf(projectsMachine, task, { strict: false }) : null;
      const context = project ? await readContext(projectsMachine, project.id).catch(() => "") : "";
      const written = await this.writeTask(machineKey, task.id, (current, file) => ({
        ...transition(current, "resume", nowIso(), { topOrder: topOfGroup(tasksCache(), machineKey, file, "running") }),
        folder, ...(relaunch ? { launchSessionId: sessionId } : {}),
      }));
      const tab = tabName(written.id, written.title);
      const opened = await this.openAgentSpace(entry, {
        machineKey, task: written, sessionId, folder,
        argv: relaunch ? newSessionArgv(sessionId, tab, written) : resumeArgv(sessionId, written),
        priming: relaunch ? primingMessage({ projectName: project?.name, context, brief: written.brief || written.title }) : null,
        focus: request.focus !== false,
      });
      if (!opened.appeared) {
        this.fail(opened.entry, stepText("agent", "failed", {}));
        return false;
      }
      this.done(opened.entry);
      return true;
    });
  }

  /** The task's project, or null when it has none; unreadable projects throw when `strict`, else give null. */
  async projectOf(projectsMachine, task, { strict }) {
    if (!task.project) return null;
    try {
      return (await readProjects(projectsMachine)).projects.find((candidate) => candidate.id === task.project) ?? null;
    } catch (error) {
      if (strict) throw error;
      return null;
    }
  }

  /** « Recréer depuis la branche »: the task's worktree again, at the place its project gives it. */
  async recreateWorktree(project, machineKey, task) {
    const machine = machineOfKey(machineKey);
    if (!project || !(task.worktree ?? project.worktree) || !task.branch) throw new Error("la tâche n'a ni projet à worktree ni branche : impossible de recréer son worktree.");
    const repo = repoOn(project, machineKey);
    if (repo.error) throw new Error(repo.error);
    const main = (await checkout(repo.path, machine)).main;
    // A folder deleted by hand is still a worktree in git's eyes until pruned.
    await pruneWorktrees(main, machine);
    const root = worktreeFolder(await worktreesDirectory(machine), repoNameOf(main), task.branch);
    await addWorktree(main, root, task.branch, await resolveBaseRef(main, project.baseRef, machine), machine);
    return folderIn(root, project.subfolder);
  }

  /** request: { id }. Every running task without an agent, one after the other, without focus. */
  async resumeAll(request) {
    if (this.resumingAll) {
      this.publish(finishProgress(startProgress({ id: request.id, kind: "resume-all" }, [], Date.now()), "failed", "Tout reprendre est déjà en cours.", Date.now()));
      return;
    }
    this.resumingAll = true;
    try {
      await this.resumeEach(request);
    } finally {
      this.resumingAll = false;
    }
  }

  async resumeEach(request) {
    const readyMachines = new Set(Object.keys(tasksCache()).filter((key) => machineIsReady(machineOfKey(key))));
    // Linked agents, and agents not linked yet whose terminal runs the task's session.
    const liveTerminals = terminals();
    const linkedKeys = new Set(Object.keys(this.links().byTask));
    for (const [machine, tasks] of Object.entries(tasksByMachine(tasksCache()))) {
      for (const task of tasks) if (sessionToFind(task) && sessionTerminal(liveTerminals, sessionToFind(task))) linkedKeys.add(taskKey(machine, task.id));
    }
    const list = tasksToResume(tasksByMachine(tasksCache()), { linkedKeys, busyKeys: this.busy, readyMachines });
    let entry = this.publish(startProgress({ id: request.id, kind: "resume-all" }, ["resume-all"], Date.now()));
    const failures = [];
    for (const [index, { machine, id }] of list.entries()) {
      entry = this.step(entry, "resume-all", "running", { done: index, total: list.length });
      const subId = `${request.id}:${taskKey(machine, id)}`;
      const resumed = await this.resume({ id: subId, kind: "resume", machine, taskId: id, focus: false, projectsMachine: request.projectsMachine });
      if (!resumed) failures.push({ taskId: id, machine, error: this.launches()[subId]?.error || "raison inconnue" });
    }
    this.done(withStep(entry, "resume-all", "done", ""), { total: list.length, failures });
    const notice = resumeAllNotice(list.length, failures);
    if (notice) notify(notice);
  }

  /**
   * request: { id, machine, taskId, force?, deleteBranch? }. Checks the task's checkout; checkOnly
   * stops there with result { outcome: "remove" | "dirty" | "in-place" | "gone", worktree, branch,
   * files, fileCount, deletableBranch, branchOnlyCommits }. Else, when it may: closes the agent,
   * removes the worktree, deletes the branch when asked, and closes the task (a done task stays so).
   */
  clean(request, { checkOnly }) {
    const steps = checkOnly ? ["check"] : ["check", "close", "remove", ...(request.deleteBranch ? ["branch"] : [])];
    return this.onTask(request, checkOnly ? "clean-check" : "clean", steps, async (entry, task, machineKey) => {
      const machine = machineOfKey(machineKey);
      const alreadyClosed = task.status === "closed";
      if (!alreadyClosed) refuseUnless(task, "close");
      if (alreadyClosed && folderInUse(tasksCache()[machineKey]?.tasks, task.folder)) throw new Error("une autre tâche travaille dans ce worktree.");
      entry = this.step(entry, "check", "running", {});
      if (!task.folder || !(await folderExists(task.folder, machine))) {
        this.done(this.step(entry, "check", "done", {}), { outcome: "gone", worktree: task.folder, branch: task.branch, files: [], fileCount: 0 });
        if (alreadyClosed) this.forgetLeftover(machineKey, task);
        return true;
      }
      const project = await this.projectOf(machineOfKey(request.projectsMachine ?? ""), task, { strict: false });
      const found = await checkout(task.folder, machine).catch(() => null);
      // Not a git checkout, or a task worked in place (older tasks: their project's setting): nothing to remove.
      if (!found || (task.worktree ?? project?.worktree) === false) {
        this.done(this.step(entry, "check", "done", {}), { outcome: "in-place", worktree: task.folder, branch: task.branch, files: [], fileCount: 0 });
        return true;
      }
      const { files, ignored } = splitIgnored(parsePorcelain(await porcelainWithIgnored(found.root, machine)));
      const stray = found.linked ? await strayCommits(found.root, machine) : 0;
      const { outcome, force } = cleanOutcome({ linked: found.linked, files, strayCommits: stray, force: !checkOnly && Boolean(request.force) });
      const branch = task.branch || await currentBranch(found.root, machine);
      const result = {
        outcome, worktree: found.root, branch,
        files: files.slice(0, PUBLISHED_FILES_MAX), fileCount: files.length, strayCommits: stray,
        ignored: ignored.slice(0, PUBLISHED_FILES_MAX), ignoredCount: ignored.length,
        ...(outcome === "remove" ? await this.branchDeletion(found.main, branch, machine) : {}),
      };
      entry = this.step(entry, "check", "done", {});
      if (checkOnly || outcome !== "remove") {
        this.done(entry, result);
        return true;
      }
      entry = this.step(entry, "close", "running", {});
      this.closeAgentOf(machineKey, task);
      entry = this.step(entry, "close", "done", {});
      entry = this.step(entry, "remove", "running", {});
      await removeWorktree(found.main, found.root, { force }, machine);
      entry = this.step(entry, "remove", "done", {});
      let branchOutcome = {};
      if (request.deleteBranch && result.deletableBranch) ({ entry, branchOutcome } = await this.deleteTaskBranch(entry, found.main, branch, machine));
      if (alreadyClosed) this.forgetLeftover(machineKey, task);
      else await this.writeTask(machineKey, task.id, (current) => transition(current, "close", nowIso()));
      this.done(entry, { ...result, outcome: "removed" });
      notify(cleanedNotice(task.id, { branch, ...branchOutcome }));
      return true;
    });
  }

  /**
   * { deletableBranch, branchOnlyCommits }: whether « Nettoyer et supprimer la branche » may delete
   * `branch` (a local branch that is not the remote's default one) and the commits that would lose.
   */
  async branchDeletion(mainPath, branch, machine) {
    if (!branch || !(await branchExists(mainPath, branch, machine)) || branch === await defaultBranch(mainPath, machine)) {
      return { deletableBranch: false, branchOnlyCommits: 0 };
    }
    return { deletableBranch: true, branchOnlyCommits: await branchOnlyCommits(mainPath, branch, machine) };
  }

  /**
   * Deletes the task's branch once its worktree is gone, never throwing: { entry, branchOutcome }
   * with { deletedBranch } or { branchError }, the task being closed either way.
   */
  async deleteTaskBranch(entry, mainPath, branch, machine) {
    entry = this.step(entry, "branch", "running", { branch });
    try {
      await deleteBranch(mainPath, branch, machine);
      return { entry: this.step(entry, "branch", "done", { branch }), branchOutcome: { deletedBranch: branch } };
    } catch (error) {
      return { entry: this.step(entry, "branch", "failed", { branch }, messageOf(error)), branchOutcome: { branchError: messageOf(error) } };
    }
  }

  /** A done task's worktree is gone: its row stops offering Nettoyer before the next look. */
  forgetLeftover(machineKey, task) {
    const leftovers = { ...(shared(LEFTOVERS_KEY) ?? {}) };
    if (!leftovers[taskKey(machineKey, task.id)]) return;
    delete leftovers[taskKey(machineKey, task.id)];
    setShared(LEFTOVERS_KEY, leftovers);
  }
}
