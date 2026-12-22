// The project's own commands, run when a worktree is made for a thread and when that thread is put away. They
// are what the person typed or approved in this app (Project.scripts); a repository only offers some, in its
// `t3.json`, and nothing of it runs before the person approved that very text.

import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { oneOf, yesOrNo } from "./checked.js";
import { readJson } from "./files.js";

const SHARED_FILE = "t3.json";
const SHARED_BYTES_MAX = 256 * 1024;
const SHARED_ACTIONS_MAX = 50;
const COMMAND_MAX = 4000;
const RUN_MS = 10 * 60 * 1000;
const KILL_AFTER_MS = 3000;
const OUTPUT_KEPT = 2000;
const MOMENTS = [null, "worktree", "settle"];

/** An action as Project.scripts keeps it; throws with what is wrong in it. */
export function checkedAction({ id, name, command, icon = "play", runAt = null, waits = true, stopAtSettle = false }) {
  if (typeof id !== "string" || !id) throw new Error("Action sans identifiant");
  if (typeof name !== "string" || !name.trim()) throw new Error("Donne un nom à l'action");
  if (typeof command !== "string" || !command.trim()) throw new Error("La commande de l'action manque");
  if (command.length > COMMAND_MAX || command.includes("\0")) throw new Error("La commande de l'action est trop longue ou illisible");
  oneOf(runAt, MOMENTS, "Moment de l'action");
  yesOrNo(waits, "Attendre la fin");
  yesOrNo(stopAtSettle, "Arrêter au rangement");
  return { id, name: name.trim(), command, icon: typeof icon === "string" ? icon : "play", runAt, waits, stopAtSettle };
}

const withoutId = ({ id, ...action }) => action;
const isSame = (one, other) => JSON.stringify(withoutId(one)) === JSON.stringify(withoutId(other));

function sharedAction({ name, command, icon, runOnWorktreeCreate, runOnSettle, async: goesOn, stopOnSettle }) {
  return withoutId(checkedAction({ id: "offered", name, command, icon, runAt: runOnWorktreeCreate === true ? "worktree" : runOnSettle === true ? "settle" : null, waits: goesOn === false, stopAtSettle: stopOnSettle === true }));
}

/** What the repository offers, each with whether the person approved it as it is now. */
export async function offeredActions({ folder, scripts }) {
  const path = join(folder, SHARED_FILE);
  if ((await stat(path).catch(() => ({ size: 0 }))).size > SHARED_BYTES_MAX) throw new Error(`${SHARED_FILE} est trop gros`);
  const shared = await readJson(path, {}).catch(() => { throw new Error(`${SHARED_FILE} est illisible`); });
  const actions = (Array.isArray(shared.scripts) ? shared.scripts : []).slice(0, SHARED_ACTIONS_MAX).flatMap((script) => { try { return [sharedAction(script)]; } catch { return []; } });
  return actions.map((action) => ({ ...action, approved: scripts.some((script) => isSame(script, action)) }));
}

/** The project's actions with this one, which must be what the repository offers now, to the letter. */
export async function withApproved(project, action) {
  const { approved: _, ...asked } = action ?? {};
  const offered = (await offeredActions(project)).find((candidate) => { const { approved, ...text } = candidate; return JSON.stringify(text) === JSON.stringify(asked); });
  if (!offered) throw new Error("Le dépôt a changé cette action depuis : relis-la avant de l'approuver");
  if (offered.approved) return project.scripts;
  return [...project.scripts, { id: randomUUID(), ...asked }];
}

export class ProjectActions {
  running = new Set();
  settling = Promise.resolve();

  /**
   * projects: Projects; threads: Threads; trust: FolderTrust; note(thread, { id, tone, text }): shows a line in its conversation;
   * terminals: { startScript({ project, script, folder }), endScripts(project, scripts, folder) }.
   */
  constructor({ projects, threads, trust, note, terminals, problem }) {
    Object.assign(this, { projects, threads, trust, note, terminals, problem });
    threads.on("settled", (id) => { this.settling = this.settling.then(() => this.atSettle(id)).catch((error) => problem(error, `settle ${id}`)); });
  }

  of(project, moment) {
    return this.projects.get(project).scripts.filter(({ runAt }) => runAt === moment);
  }

  /** A worktree was just made: answers when Claude may start in it. What fails is told, and holds nothing back. */
  async atWorktree(thread, { project, folder }) {
    for (const action of this.of(project, "worktree")) {
      if (action.waits) await this.runToTheEnd(thread, action, folder);
      else await this.terminals.startScript({ project, script: action.id, folder }).catch((error) => this.note(thread, { id: `action:${action.id}`, tone: "warning", text: `« ${action.name} » n'a pas pu démarrer : ${error.message}` }));
    }
  }

  async atSettle(thread) {
    const { project, folder, worktree } = this.threads.summary(thread);
    const isShared = this.threads.list().some((other) => other.id !== thread && other.folder === folder && !other.settledAt);
    if (isShared) return;
    const stopping = this.projects.get(project).scripts.filter(({ stopAtSettle }) => stopAtSettle);
    if (stopping.length > 0) await this.terminals.endScripts(project, stopping, folder).catch((error) => this.problem(error, "settle"));
    if (!worktree || !await stat(folder).catch(() => null)) return;
    const actions = this.of(project, "settle");
    // They run what the folder holds, as its hooks would.
    if (actions.length > 0 && !await this.trust.isTrusted({ folder, configDir: this.threads.configDirOf(thread) })) return;
    for (const action of actions) await this.runToTheEnd(thread, action, folder);
  }

  async runToTheEnd(thread, { id, name, command }, folder) {
    const line = { id: `action:${id}:${randomUUID()}` };
    this.note(thread, { ...line, tone: "info", text: `« ${name} » en cours…` });
    const { code, output } = await this.shell(command, folder);
    if (code === 0) return this.note(thread, { ...line, tone: "info", text: `« ${name} » terminé` });
    this.note(thread, { ...line, tone: "warning", text: `« ${name} » a échoué (${code === null ? "arrêté" : `code ${code}`})\n${output}`.trim() });
  }

  shell(command, folder) {
    return new Promise((resolve) => {
      // A group of its own: what the shell started ends with it.
      const child = spawn("/bin/sh", ["-c", command], { cwd: folder, stdio: ["ignore", "pipe", "pipe"], detached: true });
      const signal = (name) => { try { process.kill(-child.pid, name); } catch { /* already gone */ } };
      const end = () => { signal("SIGTERM"); setTimeout(() => signal("SIGKILL"), KILL_AFTER_MS).unref(); };
      const late = setTimeout(end, RUN_MS);
      let output = "";
      const over = (code) => { clearTimeout(late); this.running.delete(end); resolve({ code, output }); };
      this.running.add(end);
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output = (output + chunk).slice(-OUTPUT_KEPT); });
      child.once("error", (error) => { output = error.message; over(null); });
      child.once("exit", over);
    });
  }

  stop() {
    for (const end of this.running) end();
  }
}
