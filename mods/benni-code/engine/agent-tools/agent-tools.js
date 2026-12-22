// What a thread's Claude may do with other threads, pull requests, issues and scheduled tasks. The rules:
//   - only projects where the person turned `agentTools` on give these tools, and only they are reached;
//   - nothing a thread starts, schedules or speaks to has wider permissions than that thread has now;
//   - a thread starts `agentThreadsEach` others at most, `agentThreadsDepth` steps away from the person's own;
//   - the project's own commands run for it only when it could run them without asking;
//   - in plan mode nothing is written, and no tool answers what a Claude asks the person;
//   - what others wrote comes back marked as outside text.

import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { agentText } from "../automatic-messages.js";
import { RUNTIME_MODES } from "../checked.js";
import { statePath } from "../files.js";
import { currentBranch, defaultBranch } from "../git.js";
import { SERVER_NAME, checkedCall, readingTools } from "./definitions.js";
import { clipped, outsideText } from "./outside-text.js";
import { Passes } from "./passes.js";
import { issueText, listedIssues, listedPulls, pullText } from "./forge-text.js";

const MCP_SERVER = fileURLToPath(new URL("./mcp-server.js", import.meta.url));
const MESSAGE_MAX = 6000;
const THREADS_LISTED = 30;
const MESSAGES_READ = 20;
const WAIT_SECONDS = 300;
const TITLE_MAX = 120;
const FORGE_LISTED = 50;
const WORKING = new Set(["starting", "working", "compacting"]);
const WAITS_FOR = { approval: "une autorisation", answer: "la réponse à une question", plan: "l'accord sur un plan", trust: "sa confiance dans le dossier" };

const widthOf = (runtimeMode) => RUNTIME_MODES.indexOf(runtimeMode);
const isWider = (one, other) => widthOf(one) > widthOf(other);
const isWorking = ({ status: { kind, activity } }) => WORKING.has(kind) || (kind === "elsewhere" && activity === "working");

/** The project's own commands start with a worktree or its end: only for a thread that could run them itself unasked. */
const mayRunAnything = ({ runtimeMode }) => runtimeMode === "bypassPermissions";

function stateText({ status, settledAt }) {
  if (status.kind === "waiting") return `attend une réponse de la personne (${WAITS_FOR[status.for]})`;
  if (status.kind === "failed") return "a échoué";
  if (status.kind === "elsewhere") return "est ouvert dans un autre programme";
  if (isWorking({ status })) return "travaille encore";
  return settledAt ? "est rangé" : "a fini de travailler";
}

export class AgentTools {
  /** Caller → threads being started for it and not saved yet. */
  starting = new Map();

  constructor(engine, { socketPath }) {
    Object.assign(this, { engine, socketPath, passes: new Passes(statePath("agent-passes")) });
  }

  get threads() {
    return this.engine.threads;
  }

  // ── Who may call ────────────────────────────────────────────────────────────────────────────

  /** What a Claude starting for this thread is given: { tools, close() }, null when its project gives none. */
  openFor(thread) {
    if (!this.isOpen(this.threads.summary(thread).project)) return null;
    const pass = this.passes.open(thread);
    return { close: pass.close, tools: { servers: { [SERVER_NAME]: { command: process.execPath, args: [MCP_SERVER, this.socketPath, pass.file] } }, allowed: readingTools } };
  }

  /** → the text the tool answers. signal: aborted when the caller no longer waits for it. */
  async call(authorization, name, input, signal) {
    const thread = this.passes.threadOf(authorization);
    await this.threads.ready;
    const caller = this.threads.summary(thread);
    if (!this.isOpen(caller.project)) throw new Error("La personne a coupé ces outils pour ce projet");
    const { writes } = checkedCall(name, input);
    if (writes && caller.interactionMode === "plan") throw new Error("En mode plan, rien ne s'écrit et rien ne se lance : propose-le dans ton plan");
    return this[name](caller, input, signal);
  }

  isOpen(project) {
    return this.engine.projects.get(project).agentTools;
  }

  openProject(caller, id = caller.project) {
    if (!this.engine.projects.byId.has(id)) throw new Error("Projet introuvable : prends son id dans list_projects");
    if (!this.isOpen(id)) throw new Error("Ce projet n'est pas ouvert aux outils des agents : seule la personne peut l'ouvrir");
    return this.engine.projects.get(id);
  }

  reachable(id) {
    const thread = this.threads.list().find((candidate) => candidate.id === id);
    if (!thread || !this.isOpen(thread.project)) throw new Error("Thread introuvable : prends son id dans list_threads");
    return thread;
  }

  other(caller, id) {
    if (id === caller.id) throw new Error("Ce thread, c'est toi-même");
    return this.reachable(id);
  }

  permissionsWithin(caller, asked, usual) {
    if (asked && isWider(asked, caller.runtimeMode)) throw new Error(`« ${asked} » est plus large que tes propres permissions (${caller.runtimeMode})`);
    if (asked) return asked;
    return isWider(usual, caller.runtimeMode) ? caller.runtimeMode : usual;
  }

  usualPermissions({ defaults }) {
    return defaults.runtimeMode ?? this.engine.settings.value.defaultRuntimeMode;
  }

  // ── How many ────────────────────────────────────────────────────────────────────────────────

  startedBy(caller) {
    const threads = [...this.threads.marks.byId.values()].filter(({ startedBy, scheduled }) => startedBy === caller && !scheduled).length;
    return threads + this.engine.schedule.tasks().filter(({ startedBy }) => startedBy === caller).length + (this.starting.get(caller) ?? 0);
  }

  /** Does `work` as one more thing this thread starts, counted from now on. */
  async startingOne({ id }, work) {
    const { agentThreadsEach: each, agentThreadsDepth: deepest } = this.engine.settings.value;
    const depth = (this.threads.marks.get(id).depth ?? 0) + 1;
    if (depth > deepest) throw new Error("Tu es déjà trop loin du thread de la personne pour en lancer un autre");
    if (this.startedBy(id) >= each) throw new Error(`Tu as déjà lancé ${each} threads ou tâches, le maximum : écris à l'un d'eux, ou fais le travail ici`);
    this.starting.set(id, (this.starting.get(id) ?? 0) + 1);
    try {
      return await work(depth);
    } finally {
      this.starting.set(id, this.starting.get(id) - 1);
    }
  }

  // ── Threads ─────────────────────────────────────────────────────────────────────────────────

  async list_projects(caller) {
    const open = this.engine.projects.list().filter(({ agentTools }) => agentTools);
    const lines = open.map(({ id, name, configDir }) => `- ${name}${id === caller.project ? " (le tien)" : ""}, id ${id}, modèles : ${this.engine.accounts.models(configDir).map((model) => model.id).join(", ") || "celui par défaut"}`);
    return lines.join("\n");
  }

  async list_threads(caller, { project, text = "", settled = false, limit = THREADS_LISTED }) {
    if (project) this.openProject(caller, project);
    const words = text.toLowerCase();
    const says = ({ title, branch }) => [title, branch].some((value) => value?.toLowerCase().includes(words));
    const threads = this.threads.list().filter((thread) => (project ? thread.project === project : this.isOpen(thread.project)) && (settled || !thread.settledAt) && says(thread));
    if (threads.length === 0) return "Aucun thread.";
    const lineOf = (thread) => [
      `- ${thread.id}${thread.id === caller.id ? " (toi)" : thread.startedBy === caller.id ? " (lancé par toi)" : ""} : ${JSON.stringify(thread.title)}, ${stateText(thread)}`,
      `projet ${this.engine.projects.get(thread.project).name}`, `permissions ${thread.runtimeMode}`, thread.model && `modèle ${thread.model}`, thread.branch && `branche ${thread.branch}`,
      thread.pullRequest && `pull request nº ${thread.pullRequest.number}`, `dernier mot ${thread.updatedAt}`,
    ].filter(Boolean).join(", ");
    return outsideText("titres et branches des threads", threads.slice(0, limit).map(lineOf).join("\n"));
  }

  async read_thread(_caller, { thread: id, messages = MESSAGES_READ }) {
    const thread = this.reachable(id);
    const { timeline } = await this.threads.open(id);
    const said = [...timeline.items.values()].filter(({ kind }) => kind === "user" || kind === "assistant").slice(-messages);
    const lines = said.map((item) => `[${item.kind === "assistant" ? "Claude" : item.automatic ? "message automatique" : "la personne"}, ${item.at}]\n${clipped(item.markdown ?? item.text, MESSAGE_MAX)}`);
    return `Ce thread ${stateText(thread)}.\n${outsideText("un autre thread", [`Titre : ${thread.title}`, ...lines].join("\n\n"))}`;
  }

  async wait_for_thread(caller, { thread: id, timeoutSeconds = WAIT_SECONDS }, signal) {
    this.other(caller, id);
    const patience = AbortSignal.any([signal, AbortSignal.timeout(timeoutSeconds * 1000)]);
    // One that waits for the person goes on once they answer: a caller told at once would only ask again.
    const isUnderWay = (thread) => isWorking(thread) || thread.status.kind === "waiting";
    while (isUnderWay(this.reachable(id)) && !patience.aborted) await once(this.threads, "moved", { signal: patience }).catch(() => {});
    const thread = this.reachable(id);
    if (isUnderWay(thread)) return `Ce thread ${stateText(thread)} après ${timeoutSeconds} s. Attends encore, ou reviens plus tard.`;
    const { timeline } = await this.threads.open(id);
    const answer = [...timeline.items.values()].findLast(({ kind }) => kind === "assistant")?.markdown;
    const why = thread.status.kind === "failed" ? thread.status.message : null;
    const words = [why, answer && clipped(answer, MESSAGE_MAX)].filter(Boolean).join("\n\n");
    return `Ce thread ${stateText(thread)}.${words ? `\n${outsideText("sa dernière réponse", words)}` : ""}`;
  }

  async start_thread(caller, { prompt, project: projectId, model, permissions, title, ...place }) {
    const project = this.openProject(caller, projectId);
    const runtimeMode = this.permissionsWithin(caller, permissions, this.usualPermissions(project));
    const workspace = this.workspaceFor(caller, project, place);
    const id = await this.startingOne(caller, async (depth) => {
      const { id: started } = await this.threads.create({ project: project.id, text: agentText(caller, prompt), model, runtimeMode, workspace }, { startedBy: caller.id, depth, actionsHeld: !mayRunAnything(caller) });
      if (title) await this.threads.mark(started, { title: title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) });
      return started;
    });
    return `Thread lancé : ${id}, permissions ${runtimeMode}. Attends-le avec wait_for_thread.`;
  }

  workspaceFor(caller, project, { workspace, branch, base, number }) {
    const isOwn = project.id === caller.project;
    if (workspace === "same" && !isOwn) throw new Error("Ton dossier n'est pas dans ce projet : prends checkout ou worktree");
    if (workspace === "same" || (!workspace && isOwn)) return { in: "folder", folder: caller.folder };
    if (workspace === "pull-request") {
      if (!number) throw new Error("Il manque number, celui de la pull request");
      return { in: "pull-request", number };
    }
    return workspace === "worktree" ? { in: "worktree", branch, base } : workspace && { in: workspace };
  }

  /** What a scheduled task of an agent starts, checked again: the person may have closed the project since. */
  async startScheduled({ project, startedBy }, params) {
    if (!this.isOpen(project)) throw new Error("La personne a coupé les outils des agents pour ce projet");
    const isGone = this.threads.marks.get(startedBy).deletedAt;
    const author = { id: startedBy, title: isGone ? "supprimé depuis" : this.threads.summary(startedBy).title };
    return this.threads.create({ ...params, text: agentText(author, params.text) }, { startedBy, scheduled: true, actionsHeld: params.runtimeMode !== "bypassPermissions", depth: (this.threads.marks.get(startedBy).depth ?? 0) + 1 });
  }

  async send_to_thread(caller, { thread: id, message }) {
    const thread = this.other(caller, id);
    if (isWider(thread.runtimeMode, caller.runtimeMode)) throw new Error(`Ce thread a des permissions plus larges que les tiennes (${thread.runtimeMode}) : seule la personne peut lui parler`);
    await this.threads.send({ id, text: agentText(caller, message) }, { byPerson: false });
    return isWorking(thread) || thread.status.kind === "waiting" ? "Message mis en attente : ce thread le lira à la fin de son tour." : "Message envoyé.";
  }

  async settle_thread(caller, { thread: id }) {
    const thread = this.other(caller, id);
    if (isWorking(thread) || thread.status.kind === "waiting") throw new Error(`Ce thread ${stateText(thread)} : il ne se range pas maintenant`);
    await this.threads.markFor({ id, settled: true }, { holdsActions: !mayRunAnything(caller) });
    return "Thread rangé.";
  }

  async schedule_task(caller, { title, prompt, project: projectId, model, permissions, timing, workspace = "checkout" }) {
    const project = this.openProject(caller, projectId);
    const runtimeMode = this.permissionsWithin(caller, permissions, this.usualPermissions(project));
    const task = await this.startingOne(caller, () => this.engine.schedule.save({
      title, prompt, project: project.id, model: model ?? null, effort: null, runtimeMode, interactionMode: "build", workspace: { in: workspace }, timing, enabled: true,
    }, caller.id));
    return `Tâche planifiée, permissions ${runtimeMode}. Prochain lancement : ${task.nextRunAt}.`;
  }

  // ── Pull requests and issues ────────────────────────────────────────────────────────────────

  ask(method, params) {
    return this.engine.methods[method](params);
  }

  async list_pull_requests(caller, { project }) {
    const { pullRequests } = await this.ask("forge.pulls", { projects: [this.openProject(caller, project).id], limit: FORGE_LISTED });
    return pullRequests.length === 0 ? "Aucune pull request ouverte." : outsideText("les pull requests du projet", listedPulls(pullRequests));
  }

  async read_pull_request(caller, { project: projectId, number, diff = false }) {
    const which = { project: this.openProject(caller, projectId).id, number };
    const [detail, activity, changes] = await Promise.all([this.ask("forge.pull", which), this.ask("forge.pull.activity", which), diff ? this.ask("forge.pull.diff", which) : null]);
    return outsideText(`la pull request nº ${number}`, pullText(detail, activity, changes));
  }

  async open_pull_request(caller, { title, body, draft = false, base }) {
    this.openProject(caller);
    const { folder } = caller;
    const [branch, usual] = await Promise.all([currentBranch(folder), defaultBranch(folder)]);
    const target = base ?? usual.replace(/^origin\//, "");
    if (!branch || branch === target || branch === usual.replace(/^origin\//, "")) throw new Error("Cette branche est celle où la pull request serait fusionnée : crée d'abord une branche");
    const { url } = await this.ask("git.createPullRequest", { folder, title, body, draft, base });
    return `Pull request ouverte : ${url}`;
  }

  async comment_pull_request(caller, { project, number, body }) {
    await this.ask("forge.pull.comment", { project: this.openProject(caller, project).id, number, body });
    return "Commentaire écrit.";
  }

  async list_issues(caller, { project }) {
    const { issues } = await this.ask("forge.issues", { projects: [this.openProject(caller, project).id], limit: FORGE_LISTED });
    return issues.length === 0 ? "Aucune issue ouverte." : outsideText("les issues du projet", listedIssues(issues));
  }

  async read_issue(caller, { project, number }) {
    return outsideText(`l'issue nº ${number}`, issueText(await this.ask("forge.issue", { project: this.openProject(caller, project).id, number })));
  }

  async create_issue(caller, { project, title, body = "" }) {
    const { number, url } = await this.ask("forge.issue.create", { project: this.openProject(caller, project).id, title, body });
    return `Issue nº ${number} créée : ${url}`;
  }
}
