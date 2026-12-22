// Every thread: Claude's sessions, this app's marks on them, the conversations this engine runs or
// shows, and the sessions another program holds open.

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { watch } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Marks } from "./marks.js";
import { LiveThread, messageOf } from "./live-thread.js";
import { EFFORTS, INTERACTION_MODES, RUNTIME_MODES, dateOrNull, ifGiven, oneOf, yesOrNo } from "./checked.js";
import { refOf } from "./pull-rounds.js";
import { addWorktree, currentBranch, slugOf } from "./git.js";
import { addWorktrees, chosenRepositories } from "./repositories.js";
import { SCRATCH_FOLDER } from "./projects.js";
import { checkoutPullRequest } from "./pull-checkout.js";
import { findTranscript, openSessions } from "./sessions.js";
import { SessionProcesses } from "./session-processes.js";
import { searchTranscripts } from "./transcript-search.js";
import { windowsOfEvent, windowsOfUsage } from "./accounts.js";
import { patchOf } from "./turn-patch.js";
import { Groups } from "./groups.js";
import { LimitRecovery } from "./limit-recovery.js";
import { PullWatches } from "./watch/pull-watches.js";
import { SubagentConversations } from "./subagent-conversation.js";
import { IdleCompaction } from "./idle-compaction.js";
import { Claude } from "./claude.js";
import { ownPlace } from "./trust.js";
import { withoutAgentHeading } from "./automatic-messages.js";
import { readJson, statePath, writeJson } from "./files.js";
import { forgeOf } from "./forge/forge.js";

const SHELL_THREADS = 300;
const SEARCH_RESULTS = 60;
const OPEN_SESSIONS_EVERY_MS = 2000;
const TIDY_EVERY_MS = 30000;
const GATHER_FILES_MS = 300;
const IDLE_CLAUDE_MS = Number(process.env.BENNI_ENGINE_IDLE_MS ?? 10 * 60 * 1000);
const DAY_MS = 24 * 3600 * 1000;
const WORKSPACES = ["checkout", "worktree", "folder", "pull-request"];
const DEFAULT_CONTEXT_TOKENS = 200000;
const PULL_REQUESTS_FILE = statePath("pull-requests.json");
const WATCH_EVERY_MS = process.env.BENNI_ENGINE_WATCH_MS ? Number(process.env.BENNI_ENGINE_WATCH_MS) : undefined;
const TITLE_READS = 2000;
const TITLE_PROMPTS = 6;
const CLEARS = /^\s*\/(clear|new|reset)\s*$/;
const topicOf = (id) => `thread:${id}`;
const now = () => new Date().toISOString();
const recentFirst = (a, b) => b.updatedAt.localeCompare(a.updatedAt);
const known = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

const isCheckout = (folder) => stat(join(folder, ".git")).then(() => true, () => false);

export class Threads extends EventEmitter {
  marks = new Marks();
  conversations = new Map();
  opening = new Map();
  processes = new SessionProcesses();
  /** Per thread, the folder being made for it. */
  placing = new Map();
  /** Per thread, the project's own commands at work in the worktree just made for it. */
  preparing = new Map();
  elsewhere = new Map();
  pullRequests = new Map();
  shown = new Map();
  changedFiles = new Set();
  groups = new Groups(this);
  subagentConversations = new SubagentConversations();
  timers = [];
  watchers = [];

  constructor(engine) {
    super();
    this.engine = engine;
    const { promise, resolve, reject } = Promise.withResolvers();
    Object.assign(this, { ready: promise, isReady: resolve, isBroken: reject });
    promise.catch(() => {});
    const { settings, accounts, trust, problem } = engine;
    trust.on("allowed", () => this.goOnWhereTrusted().catch((error) => problem(error, "trust")));
    this.limits = new LimitRecovery({ threads: this, settings, problem, windowsOf: (id) => accounts.list().find(({ configDir }) => configDir === this.configDirOf(id))?.windows ?? [] });
    this.compactions = new IdleCompaction({ threads: this, settings, problem });
    this.watches = new PullWatches({ threads: this, problem, everyMs: WATCH_EVERY_MS, keyOf: ({ project, number }) => `${forgeOf(engine).repositoryOf(project).key}#${number}`, readPull: (which) => this.readPull(which) });
  }

  // ── Life of the engine ──────────────────────────────────────────────────────────────────────

  async start() {
    const { settings, projects, accounts, sessions, trust, problem } = this.engine;
    try {
      await Promise.all([settings.load(), projects.load(), accounts.load(), this.marks.load(problem), this.groups.load(), this.loadPullRequests(), sessions.load(), trust.load()]);
      await this.readElsewhere();
      if (sessions.byId.size === 0) await sessions.refresh();
      await this.placeSessions();
      this.publish();
      this.isReady();
    } catch (error) {
      this.isBroken(error);
      throw error;
    }
    accounts.changed = () => this.engine.topics.moved("shell");
    this.watchTranscripts();
    this.every(OPEN_SESSIONS_EVERY_MS, () => this.readElsewhere());
    this.every(TIDY_EVERY_MS, () => this.tidy());
    // `ready` serves what the last engine knew; this, what was said since.
    this.upToDate = this.refresh();
    await this.upToDate;
  }

  every(ms, work) {
    let working = false;
    const beat = async () => {
      if (working) return;
      working = true;
      await work().catch((error) => this.engine.problem(error, "threads"));
      working = false;
    };
    this.timers.push(setInterval(beat, ms));
  }

  async stop() {
    this.timers.forEach(clearInterval);
    clearTimeout(this.gathering);
    this.watchers.forEach((watcher) => watcher.close());
    await Promise.allSettled([...this.conversations.values()].map((conversation) => conversation.close()));
    await Promise.allSettled([this.engine.sessions.save(), this.marks.settled(), this.savingPullRequests]);
  }

  watchTranscripts() {
    for (const dir of this.engine.sessions.dirs) {
      const root = join(dir, "projects");
      try {
        const watcher = watch(root, { recursive: true }, (_event, name) => {
          if (!name?.endsWith(".jsonl")) return;
          this.changedFiles.add(join(root, name));
          this.gathering ??= setTimeout(() => this.readChangedFiles().catch((error) => this.engine.problem(error, "transcripts")), GATHER_FILES_MS);
        });
        watcher.on("error", (error) => this.engine.problem(error, `watch ${root}`));
        this.watchers.push(watcher);
      } catch (error) {
        this.engine.problem(error, `watch ${root}`);
      }
    }
  }

  async readChangedFiles() {
    this.gathering = null;
    const paths = [...this.changedFiles];
    this.changedFiles.clear();
    if (!await this.engine.sessions.refreshFiles(paths)) return;
    await this.placeSessions();
    this.publish();
    await this.followConversations();
  }

  async refresh() {
    if (!await this.engine.sessions.refresh()) return;
    await this.placeSessions();
    this.publish();
  }

  followConversations() {
    return Promise.all([...this.conversations.values()].filter(({ claude }) => !claude).map((conversation) => conversation.follow()));
  }

  placeSessions() {
    const started = [...this.marks.byId.values()].filter(({ session }) => session).map(({ session }) => ({ ...session, mtime: Date.parse(session.createdAt) }));
    return this.engine.projects.know([...this.engine.sessions.byId.values(), ...started]);
  }

  /** Every half minute: whole index, idle Claudes, conversations nobody looks at, times that passed. */
  async tidy() {
    const { topics, accounts } = this.engine;
    for (const [id, conversation] of this.conversations) {
      if (conversation.claude) {
        if (conversation.idleForMs > IDLE_CLAUDE_MS) await conversation.stop();
      } else if (!conversation.busy && !conversation.queue[0]?.undelivered && !topics.isWatched(topicOf(id)) && conversation.idleForMs > IDLE_CLAUDE_MS) {
        this.conversations.delete(id);
        topics.moved(topicOf(id));
      }
    }
    await this.goOnWhereTrusted();
    await this.refresh();
    await this.engine.sessions.save();
    this.publish();
    if (topics.isWatched("shell")) accounts.readOld().catch((error) => this.engine.problem(error, "accounts"));
  }

  // ── Sessions open in another program ────────────────────────────────────────────────────────

  async readElsewhere() {
    const ours = new Set([...this.conversations.values()].map(({ claude }) => claude?.pid));
    const open = (await openSessions(this.engine.sessions.dirs, this.processes)).filter(({ pid }) => !ours.has(pid));
    const before = this.elsewhere;
    this.elsewhere = new Map(open.map((session) => [this.threadOf(session.sessionId), session]));
    for (const id of new Set([...before.keys(), ...this.elsewhere.keys()])) {
      const [was, is] = [before.get(id), this.elsewhere.get(id)];
      if (was?.activity === is?.activity && was?.pid === is?.pid) continue;
      const conversation = this.conversations.get(id);
      if (is && conversation?.claude && !conversation.busy) await conversation.stop();
      if (!conversation?.claude) await conversation?.follow();
      if (!is && conversation && !conversation.claude) conversation.timeline.settle();
      if (was?.activity === "working" && is?.activity !== "working") this.finishedUnseen(id);
      conversation?.changed();
      this.publishOne(id);
    }
  }

  /** A Claude of this engine works, alone or through a sub-agent, and waits for nobody. */
  get hasOneAtWork() {
    return [...this.conversations.values()].some(({ busy, requests, runningSubagents }) => (busy || runningSubagents > 0) && requests.size === 0);
  }

  isElsewhere(id) {
    return this.elsewhere.has(id) && !this.conversations.get(id)?.claude;
  }

  async refuseElsewhere(id) {
    await this.readElsewhere();
    if (this.isElsewhere(id)) throw new Error("Cette session est ouverte dans un autre programme : ferme-la là-bas, ou duplique ce thread.");
  }

  // ── What the views see ──────────────────────────────────────────────────────────────────────

  // Claude keeps a session per context: a thread whose context was cleared goes on in another one.

  sessionOf(id) {
    return this.marks.get(id).chapters?.at(-1).session ?? id;
  }

  sessionsOf(id) {
    return [id, ...(this.marks.get(id).chapters ?? []).map(({ session }) => session)];
  }

  threadOf(session) {
    return this.marks.threadOfSession.get(session) ?? session;
  }

  /** What is known of the thread's sessions, the last one's word first; its beginning is the first one's. */
  indexed(id) {
    const { byId } = this.engine.sessions;
    const [first, ...later] = this.sessionsOf(id).map((session) => byId.get(session)).filter(Boolean);
    if (later.length === 0) return first;
    const { id: _session, title, createdAt, ...last } = later.at(-1);
    return { ...first, ...Object.fromEntries(Object.entries(last).filter(([, value]) => value !== null && value !== undefined)) };
  }

  sourceOf(id) {
    const session = this.indexed(id);
    const started = this.marks.get(id).session;
    if ((!session && !started) || this.marks.get(id).deletedAt) throw new Error("Thread inconnu");
    return { session, started };
  }

  summary(id) {
    const { session, started } = this.sourceOf(id);
    const mark = this.marks.get(id);
    const conversation = this.conversations.get(id);
    const { accounts, projects } = this.engine;
    const folder = started?.folder ?? session.folder;
    const { project: own, worktree } = projects.placeOf(folder);
    const project = projects.byId.has(mark.project) ? mark.project : own;
    const branch = started?.branch ?? session?.branch ?? null;
    const createdAt = session?.createdAt ?? started?.createdAt ?? now();
    const updatedAt = [session?.updatedAt, started?.createdAt, createdAt].filter(Boolean).sort().at(-1);
    const pullRequest = this.pullRequests.get(`${folder}\n${branch}`) ?? null;
    const status = this.statusOf(id);
    return {
      id, project, title: mark.title ?? mark.autoTitle ?? session?.title ?? started.title, folder, worktree, branch,
      movedFrom: project === own ? null : own, repositories: started?.repositories ?? [],
      model: conversation?.model ?? mark.model ?? accounts.modelId(started?.configDir ?? session.configDir, session?.model),
      effort: conversation?.effort ?? mark.effort ?? (EFFORTS.includes(session?.effort) ? session.effort : null),
      fast: conversation?.fast ?? mark.fast ?? false,
      runtimeMode: this.runtimeModeOf(id),
      interactionMode: conversation?.interactionMode ?? mark.interactionMode ?? (session?.runtimeMode === "plan" ? "plan" : "build"),
      status, unread: mark.unread === true,
      pinnedAt: mark.pinnedAt ?? null,
      settledAt: this.settledAt({ mark, updatedAt, status, pullRequest }),
      snoozedUntil: mark.snoozedUntil > now() ? mark.snoozedUntil : null,
      archivedAt: mark.archivedAt ?? null,
      parent: mark.parent ?? null, startedBy: mark.startedBy ?? null,
      queued: (conversation?.queue ?? mark.queue ?? []).length + (mark.watch?.news ? 1 : 0),
      runningSubagents: conversation?.runningSubagents ?? 0,
      pullRequest: pullRequest?.ref ?? null,
      watch: this.watches.shown(id),
      limit: this.limits.shown(id),
      resumeAtReset: this.limits.resumesByItself(id),
      group: this.groups.of(id),
      issues: mark.issues ?? [],
      linkedPullRequests: mark.linkedPullRequests ?? [],
      createdAt, updatedAt,
    };
  }

  statusOf(id) {
    const elsewhere = this.isElsewhere(id) ? this.elsewhere.get(id) : null;
    if (elsewhere) return { kind: "elsewhere", since: elsewhere.since, terminal: elsewhere.terminal, activity: elsewhere.activity };
    return this.conversations.get(id)?.status ?? { kind: "idle" };
  }

  // Settled by hand, by a pull request that ended, or by days of silence; anything said since reopens it.
  settledAt({ mark, updatedAt, status, pullRequest }) {
    if (mark.settledAt >= updatedAt) return mark.settledAt;
    if (mark.pinnedAt || (status.kind !== "idle" && status.kind !== "failed")) return null;
    const lastMove = [updatedAt, mark.reopenedAt ?? ""].sort().at(-1);
    const { settleAfterDays, settleWhenMerged } = this.engine.settings.value;
    const isWaited = (mark.linkedPullRequests ?? []).some(({ state }) => ["open", "draft"].includes(state));
    if (settleWhenMerged && !isWaited && ["merged", "closed"].includes(pullRequest?.ref.state) && pullRequest.endedAt > lastMove) return pullRequest.endedAt;
    if (settleAfterDays === null || mark.watch) return null;
    const silentAt = new Date(Date.parse(lastMove) + settleAfterDays * DAY_MS).toISOString();
    return silentAt < now() ? silentAt : null;
  }

  ids() {
    const started = [...this.marks.byId].filter(([id, { session, queue }]) => session && (session.forkOf || queue?.length > 0 || this.conversations.has(id))).map(([id]) => id);
    return [...new Set([...this.engine.sessions.byId.keys(), ...started])].filter((id) => !this.marks.get(id).deletedAt && this.threadOf(id) === id);
  }

  list({ archived = false } = {}) {
    return this.ids().map((id) => this.summary(id)).filter(({ archivedAt }) => Boolean(archivedAt) === archived).sort(recentFirst);
  }

  shell() {
    const { projects, accounts, settings } = this.engine;
    const recent = this.list();
    const alwaysThere = ({ pinnedAt, status }) => pinnedAt || status.kind !== "idle";
    const threads = recent.filter((thread, index) => index < SHELL_THREADS || alwaysThere(thread));
    return {
      projects: projects.list(new Set(threads.map(({ project }) => project))),
      threads,
      models: accounts.models(projects.usualConfigDir()),
      accounts: accounts.list(),
      settings: settings.value,
      groups: this.groups.list(),
    };
  }

  /** Tells the views what moved since they were last told. */
  publish() {
    const ids = new Set(this.ids());
    const gone = [...this.shown.keys()].filter((id) => !ids.has(id));
    for (const id of gone) this.shown.delete(id);
    const moved = [...ids].filter((id) => this.notePublished(id));
    if (moved.length + gone.length > 0) this.engine.topics.moved("shell");
  }

  publishOne(id) {
    const { deletedAt, session } = this.marks.get(id);
    if (!deletedAt && (this.engine.sessions.byId.has(id) || session) && this.notePublished(id)) this.engine.topics.moved("shell");
  }

  notePublished(id) {
    const summary = this.summary(id);
    const text = JSON.stringify(summary);
    const before = this.shown.get(id);
    if (before === text) return false;
    if (summary.settledAt && before && JSON.parse(before).settledAt === null && !this.marks.get(id).actionsHeld) this.emit("settled", id);
    this.shown.set(id, text);
    this.emit("moved", id);
    this.conversations.get(id)?.changed();
    return true;
  }

  // ── Conversations ───────────────────────────────────────────────────────────────────────────

  /** The conversation, read from its transcript the first time. */
  async open(id) {
    await this.ready;
    if (this.conversations.has(id)) return this.conversations.get(id);
    if (!this.opening.has(id)) {
      const opened = this.read(id).finally(() => this.opening.delete(id));
      this.opening.set(id, opened);
    }
    return this.opening.get(id);
  }

  async read(id) {
    const conversation = this.conversationOf(id);
    await conversation.follow();
    if (!this.isElsewhere(id)) conversation.timeline.settle();
    conversation.context = this.marks.get(id).context ?? this.guessContext(conversation);
    conversation.commands = this.engine.accounts.commands(conversation.configDir);
    this.conversations.set(id, conversation);
    conversation.changed();
    return conversation;
  }

  conversationOf(id) {
    const { model, effort, fast, runtimeMode, interactionMode } = this.summary(id);
    const { session, started } = this.sourceOf(id);
    const configDir = started?.configDir ?? session.configDir;
    const { sessions, accounts, topics, settings, trust, problem } = this.engine;
    const pathOf = async (sessionId) => sessions.byId.get(sessionId)?.path ?? await findTranscript(configDir, sessionId);
    const conversation = new LiveThread({
      id, configDir, model, effort: effort ?? settings.value.defaultEffort, fast, runtimeMode, interactionMode,
      queue: this.marks.get(id).queue, resumeAt: this.marks.get(id).resumeAt ?? null, firstRev: topics.revisionOf(topicOf(id)) + 1,
      session: () => this.sessionOf(id),
      earlier: () => Promise.all((this.marks.get(id).chapters ?? []).map(async ({ clearedAt }, index) => ({ path: await pathOf(this.sessionsOf(id)[index]), clearedAt }))),
      habits: () => ({ suggests: settings.value.suggestNextMessage, fallbackModel: settings.value.fallbackModel }),
      place: () => this.placeOf(id, configDir), allowFolder: (question, servers) => trust.allow(question, servers), openTools: () => this.engine.agentTools?.openFor(id) ?? null,
      transcript: () => pathOf(this.sessionOf(id)),
      source: async () => {
        const path = await pathOf(this.sessionOf(id));
        const { chapters, session: started } = this.marks.get(id);
        const { forkOf = null, forkAt = null } = (!path && !chapters && started) || {};
        return { path: path ?? (forkOf && await pathOf(forkOf)), forkOf, forkAt };
      },
    });
    conversation.on("changed", () => {
      topics.movedTo(topicOf(id), conversation.timeline.rev);
      const inTheList = JSON.stringify([conversation.status, conversation.queue.length, conversation.runningSubagents]);
      if (inTheList === conversation.inTheList) return;
      conversation.inTheList = inTheList;
      this.statusChanged(id, conversation);
    });
    conversation.on("session", (answer) => accounts.learnSession(configDir, answer).catch((error) => problem(error, "accounts")));
    conversation.on("limits", (info) => accounts.learnWindows(configDir, windowsOfEvent(info)).catch((error) => problem(error, "accounts")));
    conversation.on("usage", (usage) => accounts.learnWindows(configDir, windowsOfUsage(usage)).catch((error) => problem(error, "accounts")));
    conversation.on("configured", (change) => this.mark(id, change));
    conversation.on("titled", (autoTitle) => this.mark(id, { autoTitle }));
    conversation.on("resumed", () => this.mark(id, { resumeAt: null }));
    conversation.on("queue", () => this.mark(id, { queue: conversation.unheard }));
    conversation.on("context", () => this.mark(id, { context: conversation.context }));
    conversation.on("problem", (error) => problem(error, topicOf(id)));
    conversation.on("said", () => this.limits.wentOn(id).catch((error) => problem(error, topicOf(id))));
    conversation.on("finished", (limit) => {
      this.finishedUnseen(id);
      this.noteBranch(id);
      this.pullRequestEndedInTurn(id, conversation);
      if (limit) this.limits.stopped(id, limit).catch((error) => problem(error, topicOf(id)));
      this.emit("finished", id);
      this.watches.deliver(id);
    });
    return conversation;
  }

  statusChanged(id, { status }) {
    const wakes = status.kind === "waiting" || status.kind === "failed";
    if (wakes && this.marks.get(id).snoozedUntil) this.mark(id, { snoozedUntil: null });
    this.publishOne(id);
  }

  async detail(id, since) {
    const conversation = await this.open(id);
    const detail = conversation.detail(since);
    return { summary: this.summary(id), ...detail, queue: [...detail.queue, ...this.watches.queued(id)] };
  }

  /** Until a Claude says better: the size of the last request it was sent. */
  guessContext({ timeline: { usage } }) {
    if (!usage) return null;
    const usedTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.output_tokens ?? 0);
    const maxTokens = usedTokens > DEFAULT_CONTEXT_TOKENS ? 1000000 : DEFAULT_CONTEXT_TOKENS;
    return { usedTokens, maxTokens, percent: Math.round((usedTokens / maxTokens) * 100), categories: [], autoCompactAt: null, readAt: now() };
  }

  // ── Marks ───────────────────────────────────────────────────────────────────────────────────

  async mark(id, change) {
    // What still ends for a deleted thread brings nothing of it back.
    if (this.marks.get(id).deletedAt) return;
    const saved = this.marks.change(id, change);
    this.publishOne(id);
    await saved;
  }

  finishedUnseen(id) {
    this.mark(id, { unread: true, snoozedUntil: null }).catch((error) => this.engine.problem(error, "marks"));
  }

  async noteBranch(id) {
    const { started } = this.sourceOf(id);
    if (!started || started.repositories) return;
    const branch = await currentBranch(started.folder);
    if (branch !== started.branch) await this.mark(id, { session: { ...started, branch } });
  }

  pullRequestOf({ folder, branch }) {
    return this.pullRequests.get(`${folder}\n${branch}`)?.ref ?? null;
  }

  knowPullRequest({ folder, branch }, ref) {
    const key = `${folder}\n${branch}`;
    const before = this.pullRequests.get(key);
    if (JSON.stringify(before?.ref ?? null) === JSON.stringify(ref)) return;
    const ended = ref && ["merged", "closed"].includes(ref.state);
    // An end nobody saw happen is not news: only a pull request seen open settles its threads.
    const endedAt = !ended ? null : before && ["open", "draft"].includes(before.ref?.state) ? now() : before?.endedAt ?? null;
    if (ref) this.pullRequests.set(key, { ref, endedAt });
    else this.pullRequests.delete(key);
    this.savePullRequests();
    this.publish();
  }

  async loadPullRequests() {
    this.pullRequests = new Map(await readJson(PULL_REQUESTS_FILE, []));
  }

  /** Kept, so that a pull request merged while no engine ran still settles its thread. */
  savePullRequests() {
    this.savingPullRequests = (this.savingPullRequests ?? Promise.resolve()).then(() => writeJson(PULL_REQUESTS_FILE, [...this.pullRequests])).catch((error) => this.engine.problem(error, "pull-requests.json"));
  }

  /** What Claude says after merging its own pull request does not reopen the thread. */
  pullRequestEndedInTurn(id, { timeline }) {
    const { folder, branch } = this.summary(id);
    const known = this.pullRequests.get(`${folder}\n${branch}`);
    if (!known?.endedAt || !(known.endedAt >= (timeline.items.get(timeline.turn)?.at ?? now()))) return;
    this.pullRequests.set(`${folder}\n${branch}`, { ...known, endedAt: now() });
    this.savePullRequests();
  }

  /** The end of a watched pull request, for the checkout it comes from. */
  pullRequestRead(id, { headBranch, ...detail }) {
    const { folder, branch } = this.summary(id);
    if (branch === headBranch) this.knowPullRequest({ folder, branch }, refOf(detail));
  }

  async readPull({ project, number }) {
    const forge = forgeOf(this.engine);
    const [detail, activity] = await Promise.all(["detail", "activity"].map((part) => forge.read("pulls", part, { project, number, refresh: true })));
    return { detail, activity };
  }

  async watch({ id, on, number }) {
    await this.ready;
    yesOrNo(on, "Surveillance");
    const { movedFrom, project: listed, folder, branch, archivedAt } = this.summary(id);
    const project = movedFrom ?? listed;
    if (!on) await this.watches.stop(id);
    else if (archivedAt) throw new Error("Ce thread est archivé : désarchive-le pour surveiller sa pull request.");
    else return this.watches.start(id, { project, number: number ?? await this.engine.pullRounds.numberFor({ project, folder, branch }) });
    return null;
  }

  configDirOf(id) {
    const { session, started } = this.sourceOf(id);
    return started?.configDir ?? session.configDir;
  }

  runtimeModeOf(id) {
    const { session } = this.sourceOf(id);
    return this.conversations.get(id)?.runtimeMode ?? this.marks.get(id).runtimeMode ?? (RUNTIME_MODES.includes(session?.runtimeMode) ? session.runtimeMode : this.engine.settings.value.defaultRuntimeMode);
  }

  wasInterrupted(id) {
    return this.conversations.get(id)?.wasInterrupted ?? false;
  }

  /** holdsActions: put away without the project's own commands. */
  async markFor({ id, title, pinned, settled, archived, snoozedUntil, read }, { holdsActions = false } = {}) {
    this.sourceOf(id);
    for (const [name, flag] of Object.entries({ pinned, settled, archived, read })) ifGiven(flag, yesOrNo, name);
    ifGiven(snoozedUntil, dateOrNull, "snoozedUntil");
    const at = now();
    const when = (flag, name) => (flag === undefined ? {} : { [name]: flag ? at : null });
    await this.mark(id, {
      ...(title === undefined ? {} : { title: title.trim() || undefined }),
      ...when(pinned, "pinnedAt"), ...when(archived, "archivedAt"),
      ...(settled === undefined ? {} : { settledAt: settled ? at : null, reopenedAt: settled ? null : at, ...(settled ? { actionsHeld: holdsActions } : {}) }),
      ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
      ...(read === undefined ? {} : { unread: !read }),
    });
    if (archived || settled) await Promise.all([this.stopIfIdle(id), this.watches.stop(id)]);
  }

  /** So that their next Claude starts with the project's present settings. */
  async stopIdleOf(project) {
    const idle = [...this.conversations].filter(([id, conversation]) => conversation.idleForMs > 0 && this.summary(id).project === project);
    await Promise.all(idle.map(([id]) => this.stopIfIdle(id)));
  }

  /** The Claudes this engine runs in a project for a login. */
  runningIn(project, configDir) {
    return [...this.conversations].filter(([id, { claude, configDir: login }]) => claude && !claude.stopping && login === configDir && this.summary(id).project === project).map(([, { claude }]) => claude);
  }

  async stopIfIdle(id) {
    const conversation = this.conversations.get(id);
    if ((conversation?.claude || conversation?.trustRequest) && !conversation.busy) await conversation.stop();
  }

  // ── Starting and talking ────────────────────────────────────────────────────────────────────

  /** by: for a thread another one started, { startedBy, depth, scheduled }: that thread, how far it is from the person's own, and whether a scheduled task did it. */
  async create({ project: projectId, text, attachments = [], model, effort, runtimeMode, interactionMode, workspace }, by = {}) {
    await this.ready;
    if (!text?.trim() && attachments.length === 0) throw new Error("Le message est vide");
    ifGiven(effort, oneOf, EFFORTS, "Effort");
    ifGiven(runtimeMode, oneOf, RUNTIME_MODES, "Mode");
    ifGiven(interactionMode, oneOf, INTERACTION_MODES, "Mode");
    if (workspace) oneOf(workspace.in, WORKSPACES, "Espace de travail");
    const { projects, settings, accounts } = this.engine;
    const project = projectId ? projects.get(projectId) : await this.scratchFor(text);
    const [preset, { defaults }] = [settings.value, project];
    const place = projectId ? workspace ?? { in: defaults.newThreadIn ?? preset.newThreadIn } : { in: "folder", folder: project.scratchFolder };
    const folder = place.in === "folder" ? place.folder : project.folder;
    if (place.in === "pull-request" && (!Number.isInteger(place.number) || place.number < 1)) throw new Error("Numéro invalide");
    const isElsewhere = place.in === "worktree" || place.in === "pull-request";
    if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(`Ce dossier n'existe pas : ${folder}`);
    await projects.folderOf(folder);
    const id = randomUUID();
    const first = messageOf({ text, attachments });
    await this.marks.change(id, {
      // On disk until Claude has it: a start that fails, or an engine that dies, loses nothing of it.
      queue: [first], ...by,
      ...known({ model: model ?? defaults.model ?? preset.defaultModel ?? undefined }),
      effort: effort ?? defaults.effort ?? preset.defaultEffort, runtimeMode: runtimeMode ?? defaults.runtimeMode ?? preset.defaultRuntimeMode,
      interactionMode: interactionMode ?? defaults.interactionMode ?? "build",
      session: {
        folder, configDir: project.configDir ?? projects.usualConfigDir(folder) ?? accounts.dirs[0], createdAt: now(),
        title: withoutAgentHeading(text).replace(/\s+/g, " ").trim().slice(0, 90) || "Nouveau thread", forkOf: null,
        branch: isElsewhere ? null : await currentBranch(folder),
        pullRequest: place.in === "pull-request" ? place.number : null,
        worktree: place.in === "worktree" ? { branch: place.branch || slugOf(withoutAgentHeading(text)), base: place.base ?? null, repositories: place.repositories } : null,
      },
    });
    const conversation = await this.read(id);
    conversation.steerQueued(first.id).catch((error) => this.engine.problem(error, topicOf(id)));
    this.publishOne(id);
    return { id };
  }

  /** For a thread without a project: a new folder of its own, among the others. */
  async scratchFor(text) {
    const scratchFolder = join(SCRATCH_FOLDER, `${now().slice(0, 10)}-${slugOf(text ?? "")}-${randomUUID().slice(0, 6)}`);
    await mkdir(scratchFolder, { recursive: true, mode: 0o700 });
    return { ...(await this.engine.projects.folderOf(scratchFolder)).project, scratchFolder };
  }

  /** Filed under another project, its folder left where it is; project null: back under its folder's own. */
  async move({ id, project = null }) {
    this.sourceOf(id);
    if (project !== null) this.engine.projects.get(project);
    await this.mark(id, { project: project ?? undefined });
    await this.stopIfIdle(id);
    this.publish();
  }

  /** Where its Claude may run; throws Untrusted. The project's own commands run what a new worktree holds: not before either. */
  async placeOf(id, configDir) {
    const folder = await this.folderFor(id);
    if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(`Le dossier de ce thread n'existe plus : ${folder}`);
    const { trust } = this.engine;
    const place = await trust.place({ folder, configDir });
    if (!this.preparing.has(id) && !this.sourceOf(id).started?.isToPrepare) return place;
    if (!this.preparing.has(id)) this.preparing.set(id, this.prepare(id, folder).finally(() => this.preparing.delete(id)));
    await this.preparing.get(id);
    return trust.place({ folder, configDir });
  }

  /** The person trusted a folder, here or in Claude Code: the threads that waited for it go on. */
  async goOnWhereTrusted() {
    const waiting = [...this.conversations.values()].filter(({ trustRequest }) => trustRequest);
    await Promise.all(waiting.map(async (conversation) => {
      if (await this.engine.trust.isTrusted(conversation.trustRequest.question.asked)) conversation.goOnTrusted();
    }));
  }

  /** The folder Claude runs in: a new thread's worktree is made here, once, however often it is tried. */
  folderFor(id) {
    if (!this.placing.has(id)) this.placing.set(id, this.placeFor(id).finally(() => this.placing.delete(id)));
    return this.placing.get(id);
  }

  async placeFor(id) {
    const { session, started } = this.sourceOf(id);
    if (started?.pullRequest) return this.folderOfPullRequest(id, started);
    if (!started?.worktree) return started?.folder ?? session.folder;
    const { projects, settings } = this.engine;
    const { project } = await projects.folderOf(started.folder);
    const { branch, base } = started.worktree;
    const isOne = project.repository || await isCheckout(started.folder);
    const made = isOne
      ? await addWorktree({ folder: started.folder, repository: project.name, branch, base, worktreesFolder: settings.value.worktreesFolder })
      : await this.worktreesOf(project, started.worktree);
    await projects.folderOf(made.folder);
    await this.mark(id, { session: { ...started, ...made, worktree: null, isToPrepare: true } });
    return made.folder;
  }

  async worktreesOf(project, { branch, base, repositories: paths }) {
    const repositories = await chosenRepositories(project.folder, paths);
    const made = await addWorktrees({ root: project.folder, name: project.name, repositories, branch, base, worktreesFolder: this.engine.settings.value.worktreesFolder });
    await this.engine.projects.checkouts.place(made.folder, { root: project.folder, worktree: true });
    return { ...made, repositories: repositories.map(({ path }) => path) };
  }

  /** The project's own commands in a worktree just made: once, even if this engine dies meanwhile. */
  async prepare(id, folder) {
    await this.mark(id, { session: { ...this.marks.get(id).session, isToPrepare: undefined } });
    const { project } = this.engine.projects.placeOf(folder);
    if (!this.marks.get(id).actionsHeld) await this.engine.actions.atWorktree(id, { project, folder });
  }

  /** A line of this app in the conversation; the same id again replaces it. */
  note(id, { id: item, tone, text }) {
    const conversation = this.conversations.get(id);
    if (!conversation) return;
    conversation.timeline.put(item, { kind: "notice", at: now(), tone, text });
    conversation.changed();
  }

  async folderOfPullRequest(id, started) {
    const { projects, settings } = this.engine;
    const { project } = await projects.folderOf(started.folder);
    const pull = await forgeOf(this.engine).read("pulls", "detail", { project: project.id, number: started.pullRequest });
    const made = await checkoutPullRequest({ folder: started.folder, repository: project.name, host: project.repository.host, pull, worktreesFolder: settings.value.worktreesFolder });
    await projects.folderOf(made.folder);
    await this.mark(id, { session: { ...started, ...made, pullRequest: null, isToPrepare: true } });
    this.knowPullRequest(made, refOf(pull));
    return made.folder;
  }

  async send({ id, text, attachments = [], steer = false }, { byPerson = true } = {}) {
    if (!text?.trim() && attachments.length === 0) throw new Error("Le message est vide");
    yesOrNo(steer, "steer");
    // Claude would go on in a session of another name, and the thread would lose it.
    if (CLEARS.test(text) && attachments.length === 0) return this.clear({ id });
    const conversation = await this.driven(id);
    await conversation.send({ text, attachments, steer });
    await this.mark(id, { snoozedUntil: null, settledAt: null, reopenedAt: now(), ...(byPerson ? { unread: false } : {}) });
  }

  /** The conversation, once sure that nothing forbids this engine to run it. */
  async driven(id) {
    const conversation = await this.open(id);
    if (this.marks.get(id).archivedAt) throw new Error("Ce thread est archivé : désarchive-le pour lui écrire.");
    if (!conversation.claude) await this.refuseElsewhere(id);
    return conversation;
  }

  async configure({ id, ...change }) {
    const { model, effort, runtimeMode, interactionMode } = change;
    ifGiven(change.fast, yesOrNo, "Mode rapide");
    ifGiven(runtimeMode, oneOf, RUNTIME_MODES, "Mode");
    ifGiven(interactionMode, oneOf, INTERACTION_MODES, "Mode");
    ifGiven(effort, oneOf, EFFORTS, "Effort");
    const conversation = await this.open(id);
    const hasFast = this.engine.accounts.hasFast(conversation.configDir, model ?? this.summary(id).model);
    if (change.fast && !hasFast) throw new Error("Ce modèle n'a pas de mode rapide.");
    const fast = !hasFast && this.summary(id).fast ? false : change.fast;
    await conversation.configure(known({ model, effort, fast, runtimeMode, interactionMode }));
    await this.marks.settled();
  }

  async fork({ id, text, at }) {
    const parent = await this.open(id);
    const { title, folder, branch, model, effort, runtimeMode, interactionMode } = this.summary(id);
    const { path } = await parent.source();
    if (!path) throw new Error("Ce thread n'a encore rien à dupliquer");
    const forkAt = at === undefined ? null : parent.timeline.lineOf.get(at);
    if (forkAt === undefined) throw new Error("Un thread ne se duplique qu'à partir d'une réponse de Claude");
    const fork = randomUUID();
    const origin = await parent.transcript() ? this.sessionOf(id) : this.marks.get(id).session.forkOf;
    await this.marks.change(fork, {
      ...known({ model: model ?? undefined, effort: effort ?? undefined }), runtimeMode, interactionMode, parent: id, depth: this.marks.get(id).depth, group: this.groups.of(id), autoTitle: title,
      session: { folder, configDir: parent.configDir, createdAt: now(), title, forkOf: origin, forkAt: forkAt ?? this.marks.get(id).resumeAt ?? null, branch, worktree: null },
    });
    await this.read(fork);
    this.publishOne(fork);
    if (text?.trim()) await this.send({ id: fork, text });
    return { id: fork };
  }

  /** Files go back only where nobody else works: in the thread's own worktree. */
  async rewind({ id, message, files = false }) {
    yesOrNo(files, "Fichiers");
    const conversation = await this.driven(id);
    const { worktree, folder } = this.summary(id);
    if (files && !worktree) throw new Error("Les fichiers ne reviennent en arrière que dans un worktree : ce dossier est partagé.");
    const neighbour = files && this.list().find((thread) => thread.id !== id && thread.folder === folder && this.isAtWork(thread));
    if (neighbour) throw new Error(`« ${neighbour.title} » travaille dans ce dossier : ses fichiers changeraient sous lui.`);
    await conversation.rewind(message, { files });
    await this.mark(id, { resumeAt: conversation.resumeAt, context: undefined });
  }

  async clear({ id }) {
    const conversation = await this.driven(id);
    const chapters = (clearedAt) => [...(this.marks.get(id).chapters ?? []), { session: randomUUID(), clearedAt }];
    await conversation.clear((clearedAt) => this.mark(id, { chapters: chapters(clearedAt), resumeAt: null, context: undefined }));
    this.publishOne(id);
  }

  isAtWork({ status }) {
    return ["starting", "working", "compacting", "waiting", "elsewhere"].includes(status.kind);
  }

  async turnDiff({ id, turn }) {
    const { timeline } = await this.open(id);
    const { folder } = this.summary(id);
    const diffs = [...timeline.items.values()].filter((item) => item.turn === turn && item.diff && item.status === "done").map(({ diff }) => diff);
    return { patch: patchOf(diffs, folder) };
  }

  // A message of the queue may be the person's, or the news of a watched pull request.
  async editQueued({ id, message, ...change }) {
    if (this.watches.isNews(id, message)) throw new Error("Ce message vient de la surveillance : envoie-le ou retire-le.");
    (await this.open(id)).editQueued(message, change);
  }

  async dropQueued({ id, message }) {
    if (this.watches.isNews(id, message)) await this.watches.drop(id);
    else (await this.open(id)).dropQueued(message);
  }

  async steerQueued({ id, message }) {
    if (this.watches.isNews(id, message)) await this.watches.sendNow(id);
    else await (await this.driven(id)).steerQueued(message);
  }

  async setResumeAtReset({ id, on }) {
    this.sourceOf(id);
    oneOf(on, [true, false, null], "Reprise");
    await this.mark(id, { resumeAtReset: on ?? undefined });
  }

  /** Asked of a Claude of its own, that leaves nothing behind: the thread's may work, or run elsewhere. */
  async regenerateTitle({ id }) {
    const { timeline, configDir } = await this.open(id);
    const prompts = [...timeline.items.values()].filter(({ kind, automatic }) => kind === "user" && !automatic).map(({ text }) => text.trim()).filter(Boolean);
    if (prompts.length === 0) throw new Error("Ce thread n'a encore rien à résumer");
    const [first, ...others] = prompts;
    const said = [first.slice(0, TITLE_READS / 2), ...others.slice(1 - TITLE_PROMPTS)].join("\n\n").slice(0, TITLE_READS);
    const claude = new Claude({ place: ownPlace(configDir), permissionMode: "default", bare: true });
    try {
      await claude.control({ subtype: "initialize", hooks: {} });
      const { title } = await claude.control({ subtype: "generate_session_title", description: said, persist: false });
      if (!title?.trim()) throw new Error("Claude n'a pas trouvé de titre");
      await this.mark(id, { title: undefined, autoTitle: title.trim() });
      return { title: title.trim() };
    } finally {
      claude.stop();
    }
  }

  /** field: "issues" or "linkedPullRequests", what the forge last said of each item linked. */
  async link(field, { id, number, project = this.summary(id).project }) {
    if (!Number.isInteger(number) || number < 1) throw new Error("Numéro invalide");
    const item = await this.engine.pullRounds.linked(field, { project, number });
    await this.mark(id, { [field]: [...this.linksWithout(field, id, item), item] });
    return item;
  }

  async unlink(field, { id, number, project = this.summary(id).project }) {
    await this.mark(id, { [field]: this.linksWithout(field, id, { project, number }) });
  }

  linksWithout(field, id, { project, number }) {
    this.sourceOf(id);
    return (this.marks.get(id)[field] ?? []).filter((item) => item.project !== project || item.number !== number);
  }

  /** A linked item as the forge now tells it, for every thread that links it. */
  async linkRead(field, read) {
    const isSame = ({ project, number }) => project === read.project && number === read.number;
    const changed = [...this.marks.byId].filter(([, { [field]: links = [] }]) => links.some((item) => isSame(item) && JSON.stringify(item) !== JSON.stringify(read)));
    await Promise.all(changed.map(([id, mark]) => this.mark(id, { [field]: mark[field].map((item) => (isSame(item) ? read : item)) })));
  }

  async subagentConversation({ id, subagent }) {
    const conversation = await this.open(id);
    const known = conversation.timeline.subagents.get(subagent);
    if (!known) throw new Error("Sous-agent inconnu");
    return { subagent: known, items: await this.subagentConversations.read(await conversation.transcript(), subagent) };
  }

  /** Out of this app only: Claude's transcript, the worktree and its branch are the person's. */
  async delete({ id }) {
    const conversation = await this.open(id);
    await conversation.close();
    this.conversations.delete(id);
    await this.marks.replace(id, { deletedAt: now(), chapters: this.marks.get(id).chapters });
    await this.groups.forgetEmpty();
    this.publish();
    this.engine.topics.moved(topicOf(id));
  }

  // ── Finding ─────────────────────────────────────────────────────────────────────────────────

  async search({ query, project }) {
    await this.ready;
    const words = query?.trim().toLowerCase();
    if (!words) return [];
    const { projects, sessions } = this.engine;
    const nameOf = new Map(projects.list().map(({ id, name }) => [id, name]));
    const candidates = this.list().filter((thread) => !project || thread.project === project);
    const says = ({ title, branch, project: owner, pullRequest }) => [title, branch, nameOf.get(owner), pullRequest?.title, pullRequest && `#${pullRequest.number}`].some((text) => text?.toLowerCase().includes(words));
    const named = candidates.filter(says).slice(0, SEARCH_RESULTS);
    const others = candidates.filter((thread) => !named.includes(thread) && sessions.byId.has(thread.id));
    const inside = await searchTranscripts(others.flatMap(({ id }) => this.sessionsOf(id).filter((session) => sessions.byId.has(session)).map((session) => ({ id, path: sessions.byId.get(session).path }))), query.trim(), SEARCH_RESULTS - named.length);
    return [...named, ...others.filter(({ id }) => inside.has(id))];
  }
}
