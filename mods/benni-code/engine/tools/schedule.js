// Scheduled tasks: each run starts a thread, or speaks to one, unless its gate says no. The next time is moved on and saved before the thread
// starts, so neither a crash, a slow start nor a long sleep makes the same task run twice.

import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { EFFORTS, INTERACTION_MODES, RUNTIME_MODES, oneOf } from "../checked.js";
import { readJson, statePath, writeJson } from "../files.js";
import { checkedGate } from "./gate.js";
import { checkedTiming, nextTime, timesPassed } from "./timing.js";

const RUNS_KEPT_PER_TASK = 50;

const iso = (time) => (time === null ? null : new Date(time).toISOString());
const sameTiming = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function required(text, what) {
  const trimmed = typeof text === "string" ? text.trim() : "";
  if (!trimmed) throw new Error(`${what} manque`);
  return trimmed;
}

function checkedWorkspace(workspace) {
  if (workspace?.in === "checkout") return { in: "checkout" };
  if (workspace?.in === "worktree") return { in: "worktree", ...(workspace.base ? { base: workspace.base } : {}) };
  if (workspace?.in === "folder" && isAbsolute(workspace.folder ?? "")) return { in: "folder", folder: workspace.folder };
  throw new Error("Espace de travail inconnu");
}

function checkedTarget(target = { in: "new" }) {
  if (target?.in === "new") return { in: "new" };
  if (target?.in === "thread") return { in: "thread", thread: required(target.thread, "Le thread") };
  throw new Error("Destination inconnue");
}

export function checkedDraft(draft, now = Date.now()) {
  return {
    title: required(draft.title, "Le nom"),
    prompt: required(draft.prompt, "Le message"),
    project: required(draft.project, "Le projet"),
    model: draft.model || null,
    effort: oneOf(draft.effort ?? null, [null, ...EFFORTS], "Effort"),
    runtimeMode: oneOf(draft.runtimeMode, RUNTIME_MODES, "Mode d'autorisation"),
    interactionMode: oneOf(draft.interactionMode ?? "build", INTERACTION_MODES, "Mode"),
    workspace: checkedWorkspace(draft.workspace),
    timing: checkedTiming(draft.timing, { now, mayBeOver: draft.enabled !== true }),
    enabled: draft.enabled === true,
    target: checkedTarget(draft.target),
    gate: checkedGate(draft.gate),
    importedFrom: draft.importedFrom ?? null,
  };
}

export class Schedule {
  /**
   * startThread(task) → { id }; checkProject(id) and checkThread(id) throw when it is unknown;
   * askGate(task) → the exit code of its gate; now() in ms.
   */
  constructor({ startThread, askGate = async () => 0, checkProject = () => {}, checkThread = () => {}, changed = () => {}, now = Date.now, file = statePath("schedule.json") }) {
    Object.assign(this, { startThread, askGate, checkProject, checkThread, changed, now, file });
    this.tasks = [];
    this.runs = [];
    this.writing = Promise.resolve();
  }

  async load() {
    const { tasks, runs } = await readJson(this.file, { tasks: [], runs: [] });
    this.tasks = tasks.map((task) => ({ target: { in: "new" }, gate: null, startedBy: null, ...task }));
    this.runs = runs.map((run) => (run.state.kind === "starting" ? { ...run, state: { kind: "failed", error: "Le moteur s'est arrêté pendant le lancement" } } : run));
  }

  store() {
    const written = this.writing.then(() => writeJson(this.file, { tasks: this.tasks, runs: this.runs }));
    this.writing = written.catch(() => {});
    this.changed();
    return written;
  }

  find(id) {
    const task = this.tasks.find((candidate) => candidate.id === id);
    if (!task) throw new Error("Tâche planifiée inconnue");
    return task;
  }

  shown(task) {
    return { ...task, lastRun: this.runs.find((run) => run.task === task.id) ?? null };
  }

  list() {
    return { tasks: this.tasks.map((task) => this.shown(task)), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }

  history({ task = null, limit = 100 } = {}) {
    return { runs: this.runs.filter((run) => task === null || run.task === task).slice(0, limit) };
  }

  firstRunOf({ enabled, timing }) {
    return enabled ? iso(nextTime(timing, this.now())) : null;
  }

  /** startedBy: the thread whose agent makes a new task; a change by the person keeps it. */
  async save({ id = null, ...draft }, startedBy = null) {
    const checked = checkedDraft(draft, this.now());
    const previous = id === null ? null : this.find(id);
    if (previous?.project !== checked.project) this.checkProject(checked.project);
    if (checked.target.in === "thread" && previous?.target.thread !== checked.target.thread) this.checkThread(checked.target.thread);
    const at = iso(this.now());
    const keepsItsTurn = previous?.enabled && checked.enabled && sameTiming(previous.timing, checked.timing);
    const task = {
      ...checked, startedBy: previous?.startedBy ?? startedBy, id: previous?.id ?? randomUUID(), importedFrom: previous?.importedFrom ?? checked.importedFrom,
      createdAt: previous?.createdAt ?? at, updatedAt: at, nextRunAt: keepsItsTurn ? previous.nextRunAt : this.firstRunOf(checked),
    };
    this.tasks = previous ? this.tasks.map((other) => (other.id === id ? task : other)) : [...this.tasks, task];
    await this.store();
    return this.shown(task);
  }

  async enable({ id, enabled }) {
    const task = this.find(id);
    if (task.enabled !== enabled) {
      if (enabled) checkedTiming(task.timing, { now: this.now() });
      Object.assign(task, { enabled, updatedAt: iso(this.now()) });
      task.nextRunAt = this.firstRunOf(task);
      await this.store();
    }
    return this.shown(task);
  }

  async remove(id) {
    this.find(id);
    this.tasks = this.tasks.filter((task) => task.id !== id);
    this.runs = this.runs.filter((run) => run.task !== id);
    await this.store();
  }

  /** Its gate may take longer than the time between two runs: the next one then waits, and runs late. */
  isStarting(id) {
    return this.runs.some(({ task, state }) => task === id && state.kind === "starting");
  }

  runNow(id) {
    return this.launch(this.find(id), { trigger: "hand", dueAt: null, skipped: 0 });
  }

  /** Starts every task whose time has come, once each however long nobody looked. */
  async tick() {
    const now = this.now();
    const due = this.tasks.filter(({ enabled, nextRunAt }) => enabled && nextRunAt !== null && Date.parse(nextRunAt) <= now).filter(({ id }) => !this.isStarting(id));
    await Promise.all(due.map((task) => {
      const dueAt = task.nextRunAt;
      task.nextRunAt = iso(nextTime(task.timing, now, Date.parse(dueAt)));
      if (task.nextRunAt === null) task.enabled = false;
      return this.launch(task, { trigger: "schedule", dueAt, skipped: timesPassed(task.timing, Date.parse(dueAt), now) });
    }));
  }

  async launch(task, { trigger, dueAt, skipped }) {
    const run = { id: randomUUID(), task: task.id, title: task.title, at: iso(this.now()), trigger, dueAt, skipped, state: { kind: "starting" } };
    const older = this.runs.filter((other) => other.task === task.id).slice(RUNS_KEPT_PER_TASK - 1);
    this.runs = [run, ...this.runs.filter((other) => !older.includes(other))];
    try {
      await this.store();
      const exitCode = task.gate === null ? 0 : await this.askGate(task);
      run.state = exitCode === 0 ? { kind: "started", thread: (await this.startThread(task)).id } : { kind: "skipped", exitCode };
    } catch (error) {
      run.state = { kind: "failed", error: error?.message ?? String(error) };
    }
    await this.store();
    return run;
  }
}
