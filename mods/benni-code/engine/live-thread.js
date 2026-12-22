// A conversation: its timeline, the Claude that runs it when this engine drives it, what that Claude
// asks, and what waits to be said. Without a Claude of ours, it follows the transcript.

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { Claude } from "./claude.js";
import { withoutAgentHeading } from "./automatic-messages.js";
import { BackgroundWork } from "./background-work.js";
import { LimitSigns } from "./limit-signs.js";
import { Timeline } from "./timeline.js";
import { StartOrder, StartRevoked, TrustAwaited, TrustRefused, Withdrawn } from "./start-order.js";
import { Untrusted } from "./trust.js";
import { describeTool, diffOf } from "./tool-text.js";
import { grantsOf, inputFields } from "./approval-text.js";
import { EFFORTS, RUNTIME_MODES, namesOnly, oneOf, textAnswers } from "./checked.js";
import { readTranscript } from "./sessions.js";

const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const ITEMS_SHOWN = 200;
const ITEMS_KEPT_SHOWN = 400;
const USAGE_EVERY_MS = 5 * 60 * 1000;
const INTERRUPT_MS = 5000;
const TITLE_READS = 2000;
const WAITS_FOR = { approval: "approval", question: "answer", plan: "plan", trust: "trust" };
const DECISIONS = ["allow", "always", "deny"];
const BUSY = new Set(["starting", "working", "compacting"]);
const now = () => new Date().toISOString();

const attachmentOf = (path) => ({ name: basename(path), path, kind: IMAGE_TYPES[extname(path).toLowerCase()] ? "image" : "file" });
const permissionModeOf = ({ interactionMode, runtimeMode }) => (interactionMode === "plan" ? "plan" : runtimeMode);
export const messageOf = ({ text, attachments = [] }) => ({ id: randomUUID(), text, attachments: attachments.map(attachmentOf), at: now() });
const isSlashCommand = (text) => /^\s*\/[^\s/]+(\s|$)/.test(text);

async function contentOf(text, attachments) {
  const files = attachments.filter(({ kind }) => kind === "file").map(({ path }) => `@${path}`);
  const images = await Promise.all(attachments.filter(({ kind }) => kind === "image").map(async ({ path }) => ({
    type: "image", source: { type: "base64", media_type: IMAGE_TYPES[extname(path).toLowerCase()], data: (await readFile(path)).toString("base64") },
  })));
  return [...images, { type: "text", text: [text, ...files].filter(Boolean).join("\n") }];
}

/**
 * Events: changed; session (answer to initialize); limits (rate_limit_info); usage (get_usage);
 * configured (what Claude now runs with: { model, effort, fast, runtimeMode, interactionMode }, those that
 * changed); queue (`unheard` changed); context; titled (a name for a new thread); resumed (said again from
 * resumeAt); said (Claude has a message); quiet (it works no more);
 * finished (a turn ended, nothing follows; the usage limit that stopped it, or null); problem (error).
 */
export class LiveThread extends EventEmitter {
  turnStatus = { kind: "idle" };
  requests = new Map();
  context = null;
  commands = [];
  mcpServers = [];
  claude = null;
  tasks = new Set();
  idleSince = Date.now();
  usageAt = 0;
  limitSigns = new LimitSigns();
  speaking = Promise.resolve();
  /** What was said and Claude does not have yet: message id → { message, isSteer, order, claude: the one it was written to, heard(), failed(error) }. */
  deliveries = new Map();
  order = new StartOrder();
  isClosed = false;
  stopping = null;
  interrupting = null;
  /** While it goes back to a message or starts again from nothing. */
  rewinding = null;
  /** What the person might say next, by Claude, until something is said. */
  suggestion = null;
  hasReadEarlier = false;
  /** The person said no to its folder, and nothing was said here since. */
  isTrustRefused = false;

  /**
   * options: { id, configDir, model, effort, fast, resumeAt, runtimeMode, interactionMode, queue, firstRev,
   *   place(): the TrustedPlace Claude runs in, a promise; throws Untrusted until the person trusts the folder,
   *   allowFolder(question, servers): notes that they do; → null, or the question as it has become,
   *   transcript(): the path of this session's transcript or null, a promise,
   *   session(): the id of Claude's present session, the thread's own until its context is cleared,
   *   earlier(): the transcripts of the sessions before it, [{ path, clearedAt }], a promise,
   *   habits(): { suggests, fallbackModel }, how the person wants a Claude started,
   *   openTools(): { tools, close() }, what this app gives a Claude about to start, or null; close() once it left,
   *   source(): { path, forkOf, forkAt }, what to show and to fork before the first message, a promise }
   * resumeAt: the transcript line this conversation was taken back to, until something is said from there.
   */
  constructor({ firstRev, queue = [], ...options }) {
    super();
    Object.assign(this, options);
    this.queue = queue;
    this.timeline = new Timeline(firstRev);
    this.shownFrom = 0;
    this.background = new BackgroundWork((toolUseId) => this.timeline.items.get(toolUseId));
  }

  get permissionMode() {
    return permissionModeOf(this);
  }

  /** A sub-agent may wait for the person while the main turn works, or is long over. */
  get status() {
    const [first] = this.requests.values();
    return first ? { kind: "waiting", since: first.at, for: WAITS_FOR[first.shown.kind] } : this.turnStatus;
  }

  /** A turn is under way: what is sent now waits, or steers it. */
  get busy() {
    return BUSY.has(this.turnStatus.kind);
  }

  /** Nothing may be said to it unasked: it works, waits for an answer, or the person's own messages come first. */
  get isOccupied() {
    return this.busy || this.requests.size > 0 || this.queue.length > 0;
  }

  /** What must outlive this engine: said but not delivered, then what waits its turn. */
  get unheard() {
    const said = [...this.deliveries.values()].filter(({ message }) => !message.isKeptBySender).map(({ message }) => ({ ...message, undelivered: true }));
    return [...said, ...this.queue];
  }

  get wasInterrupted() {
    return !this.busy && (this.interrupted === true || this.timeline.endsInterrupted);
  }

  get idleForMs() {
    return this.busy || this.tasks.size > 0 || this.requests.size > 0 ? 0 : Date.now() - this.idleSince;
  }

  changed() {
    this.timeline.rev += 1;
    this.emit("changed");
  }

  setStatus(status) {
    const isQuiet = this.busy && !BUSY.has(status.kind);
    if (isQuiet) this.idleSince = Date.now();
    this.turnStatus = status;
    this.changed();
    if (isQuiet) this.emit("quiet");
  }

  whenQuiet() {
    return this.busy ? new Promise((resolve) => { this.once("quiet", resolve); }) : Promise.resolve();
  }

  // ── The transcript ──────────────────────────────────────────────────────────────────────────

  /** Reads the conversation once, then only what was added to it. */
  follow() {
    this.following = (this.following ?? Promise.resolve()).catch(() => {}).then(() => this.readOn());
    return this.following;
  }

  async readOn() {
    if (this.claude) return;
    await this.readEarlier();
    const { path, forkAt } = await this.source();
    if (path !== this.path) Object.assign(this, { path, offset: 0 });
    if (!path) return;
    const size = (await stat(path)).size;
    if (size === this.offset) return;
    const first = this.offset === 0;
    const { rev } = this.timeline;
    this.offset = await readTranscript(path, this.offset, (message) => { if (!this.claude) this.timeline.apply(message); });
    if (first && (this.resumeAt ?? forkAt)) this.timeline.keepThrough(this.resumeAt ?? forkAt);
    if (first) this.showLast();
    this.forgetHeard();
    if (first || this.timeline.rev !== rev) this.changed();
  }

  async readEarlier() {
    if (this.hasReadEarlier) return;
    this.hasReadEarlier = true;
    for (const { path, clearedAt } of await this.earlier?.() ?? []) {
      if (path) await readTranscript(path, 0, (message) => this.timeline.apply(message));
      this.timeline.startAgain(clearedAt);
      this.showLast();
      this.changed();
    }
  }

  // ── What is shown ───────────────────────────────────────────────────────────────────────────

  showLast() {
    this.shownFrom = Math.max(0, this.timeline.items.size - ITEMS_SHOWN);
  }

  showOlder() {
    const until = this.shownFrom;
    this.shownFrom = Math.max(0, until - ITEMS_SHOWN);
    for (const id of this.timeline.order.slice(this.shownFrom, until)) this.timeline.put(id, {});
    this.changed();
  }

  detail(since) {
    const { timeline } = this;
    const order = timeline.order.slice(this.shownFrom);
    return {
      order,
      items: order.map((id) => timeline.items.get(id)).filter(({ rev }) => rev > since),
      hasOlder: this.shownFrom > 0,
      requests: [...this.requests.values()].map(({ shown }) => shown),
      queue: this.queue,
      tasks: [...timeline.tasks.values()],
      subagents: [...timeline.subagents.values()],
      background: this.background.list(),
      suggestion: this.suggestion,
      context: this.context,
      totals: timeline.totals,
      commands: this.commands,
      mcpServers: this.mcpServers,
    };
  }

  get runningSubagents() {
    return [...this.timeline.subagents.values()].filter(({ state }) => state === "running").length;
  }

  // ── The Claude that runs it ─────────────────────────────────────────────────────────────────

  /**
   * The running Claude, or a new one once the last has left: → { claude, isNew }, isNew for a session's first.
   * order: revoked by a stop or a deletion, whatever this waits for.
   */
  async start(order = this.order) {
    if (this.claude?.stopping) await order.unlessRevoked(this.claude.left);
    if (this.claude) return { claude: this.claude, isNew: false };
    const place = await order.unlessRevoked(this.place()).catch((error) => { throw error instanceof Untrusted ? this.askTrust(error.question) : error; });
    await order.unlessRevoked(this.follow());
    const begun = await this.transcript();
    const { forkOf, forkAt } = await order.unlessRevoked(this.source());
    const given = this.openTools?.() ?? null;
    const claude = new Claude({
      ...this.habits?.(), tools: given?.tools, place, model: this.model, effort: this.effort, fast: this.fast, resumeAt: this.resumeAt ?? forkAt, permissionMode: this.permissionMode,
      sessionId: this.session(), resume: begun ? this.session() : forkOf, fork: !begun && Boolean(forkOf),
    });
    this.claude = claude;
    this.heldBack = place.heldBack;
    this.hasBegun = false;
    claude.left.then(() => given?.close());
    claude.on("message", (message) => this.receive(message));
    claude.on("request", (id, request) => this.asked(id, request));
    claude.on("request-cancelled", (id) => { this.requests.delete(id); this.changed(); });
    claude.on("end", (reason) => this.ended(claude, reason));
    claude.control({ subtype: "initialize", hooks: {} }).then((session) => {
      this.commands = (session.commands ?? []).map(({ name, description, argumentHint }) => ({ name, description: description ?? "", argumentHint: argumentHint ?? "" }));
      this.emit("session", session);
      this.changed();
    }).catch((error) => { if (!claude.stopping) this.emit("problem", error); });
    return { claude, isNew: !begun && !forkOf };
  }

  async nameAfter(claude, text) {
    const { title } = await claude.control({ subtype: "generate_session_title", description: text.slice(0, TITLE_READS), persist: true });
    if (title) this.emit("titled", title);
  }

  ended(claude, reason) {
    if (this.claude !== claude) return;
    const wasBusy = this.busy;
    const unheard = this.deliveriesTo(claude);
    const failure = reason ?? (unheard.length > 0 && !claude.stopping ? "Claude s'est arrêté avant de lire ce message" : null);
    this.claude = null;
    this.requests.clear();
    this.tasks.clear();
    this.background.allOver();
    this.timeline.settle();
    // What it wrote is already shown: the transcript goes on from its present end.
    this.following = Promise.allSettled([this.following, this.transcript().then(async (path) => { if (path) Object.assign(this, { path, offset: (await stat(path)).size }); })]);
    if (unheard.length > 0) this.takeBack(unheard, failure ? new Error(failure) : new StartRevoked());
    else if (failure) this.timeline.put(randomUUID(), { kind: "notice", at: now(), tone: "error", text: failure });
    if (this.deliveriesTo(null).length > 0) this.setStatus({ kind: "starting", since: now() });
    else this.setStatus(failure ? { kind: "failed", at: now(), message: failure } : wasBusy || this.turnStatus.kind !== "failed" ? { kind: "idle" } : this.turnStatus);
  }

  /** Whatever it was doing or about to do: a message not delivered yet goes back to the queue. */
  stop() {
    this.forgetTrustRequest();
    this.revokeStarts();
    this.stopping ??= this.leave().finally(() => { this.stopping = null; });
    return this.stopping;
  }

  /** For good: nothing said after this starts a Claude. */
  close() {
    this.isClosed = true;
    return this.stop();
  }

  revokeStarts() {
    this.order.revoke();
    if (!this.isClosed) this.order = new StartOrder();
    this.takeBack(this.deliveriesTo(null), new StartRevoked());
  }

  async leave() {
    const { claude } = this;
    if (!claude) return;
    // Its input closed, Claude would still work on what it was just told.
    if (!this.hasBegun) claude.stop({ atOnce: this.deliveriesTo(claude).length > 0 });
    else if (this.busy) await this.interrupt().catch(() => {});
    claude.stop();
    await claude.left;
  }

  // ── Talking to it ───────────────────────────────────────────────────────────────────────────

  /** While it is being stopped or taken back, a conversation takes nothing new. */
  async whenSettled() {
    while (this.rewinding || (this.busy && (this.stopping || this.interrupting))) {
      await Promise.allSettled([this.rewinding, this.busy && this.stopping, this.busy && this.interrupting]);
    }
  }

  /** Answers once the message is written to Claude, or in the queue. */
  async send({ text, attachments, steer = false }) {
    const message = messageOf({ text, attachments });
    await this.whenSettled();
    if (this.isClosed) throw new Error("Ce thread n'est plus ouvert");
    this.isTrustRefused = false;
    if (this.busy && (!steer || isSlashCommand(text))) return this.setQueue([...this.queue, message]);
    if (!this.busy && this.queue[0]?.undelivered) {
      this.setQueue([...this.queue, message]);
      return this.sayNext();
    }
    this.say(message);
    await this.speaking;
  }

  /** What this app says by itself. Answers once Claude has it and throws if it never does: it does not join the queue. */
  async tell({ id, text, steer = false }) {
    await this.whenSettled();
    if (this.busy && !steer) throw new Error("Claude travaille déjà");
    await this.say({ id, text, attachments: [], at: now(), isKeptBySender: true });
  }

  setQueue(queue) {
    this.queue = queue;
    this.emit("queue");
    this.changed();
  }

  /** Shows a message and gives it to Claude, one at a time, so two sent together keep their order and start one Claude. */
  say({ undelivered, ...message }) {
    if (this.isClosed) throw new Error("Ce thread n'est plus ouvert");
    const isSteer = this.busy;
    const { promise, resolve: heard, reject: failed } = Promise.withResolvers();
    promise.catch(() => {});
    const delivery = { message, isSteer, order: this.order, claude: null, heard, failed };
    this.deliveries.set(message.id, delivery);
    this.timeline.prompt({ ...message, steer: isSteer });
    this.interrupted = false;
    this.suggestion = null;
    this.limitSigns.forget();
    this.emit("queue");
    if (!isSteer) this.setStatus({ kind: "starting", since: now() });
    else this.changed();
    this.speaking = this.speaking.then(() => this.give(delivery)).catch((error) => {
      if (this.deliveries.has(message.id)) this.takeBack([...this.deliveries.values()].filter((other) => other === delivery || !other.claude), error);
    });
    return promise;
  }

  sayNext() {
    const [next, ...others] = this.queue;
    this.queue = others;
    this.say(next);
    return this.speaking;
  }

  async give(delivery) {
    const { message, order } = delivery;
    if (!this.deliveries.has(message.id)) return;
    const content = await order.unlessRevoked(contentOf(message.text, message.attachments));
    const { claude, isNew } = await this.start(order);
    order.check();
    claude.say(content, message.id, { steer: delivery.isSteer && this.busy });
    delivery.claude = claude;
    if (!this.busy) this.setStatus({ kind: "starting", since: now() });
    if (isNew && message.text.trim()) this.nameAfter(claude, withoutAgentHeading(message.text)).catch((error) => { if (!claude.stopping) this.emit("problem", error); });
  }

  /** Those written to this Claude, or with null those still waiting for one. */
  deliveriesTo(claude) {
    return [...this.deliveries.values()].filter((delivery) => delivery.claude === claude);
  }

  hear(deliveries) {
    if (deliveries.length === 0) return;
    for (const { message, heard } of deliveries) {
      this.deliveries.delete(message.id);
      heard();
    }
    this.emit("said");
    this.emit("queue");
  }

  /** What Claude never got leaves the conversation: for the head of the queue, or for its sender to keep. */
  takeBack(deliveries, error) {
    if (deliveries.length === 0) return;
    for (const { message } of deliveries) {
      this.deliveries.delete(message.id);
      this.timeline.withdraw(message.id);
    }
    const hasFailed = !(error instanceof StartRevoked);
    if (hasFailed) this.timeline.put(`${deliveries[0].message.id}:error`, { kind: "notice", at: now(), tone: "error", text: error.message });
    // Interrupted, the person changed their mind: it waits like the rest of the queue, and does not go first.
    const own = deliveries.filter(({ message }) => !message.isKeptBySender).map(({ message }) => ({
      ...message, ...(error instanceof Withdrawn ? { id: randomUUID() } : {}), ...(this.interrupted ? {} : { undelivered: true }),
    }));
    this.setQueue([...own, ...this.queue]);
    if (this.turnStatus.kind === "starting" && this.deliveries.size === 0) this.setStatus(hasFailed ? { kind: "failed", at: now(), message: error.message } : { kind: "idle" });
    for (const { failed } of deliveries) failed(error);
  }

  /** An engine that died saved as undelivered what the Claude it left behind may still have read. */
  forgetHeard() {
    const waiting = this.queue.filter(({ id }) => !this.timeline.items.has(id));
    if (waiting.length < this.queue.length) this.setQueue(waiting);
  }

  editQueued(messageId, { text, attachments }) {
    if (!this.queue.some(({ id }) => id === messageId)) throw new Error("Ce message n'est plus en attente");
    this.setQueue(this.queue.map((message) => (message.id === messageId ? { ...message, text, attachments: attachments ? attachments.map(attachmentOf) : message.attachments } : message)));
  }

  dropQueued(messageId) {
    this.setQueue(this.queue.filter(({ id }) => id !== messageId));
  }

  async steerQueued(messageId) {
    const message = this.queue.find(({ id }) => id === messageId);
    if (!message) throw new Error("Ce message n'est plus en attente");
    const others = this.queue.filter(({ id }) => id !== messageId);
    this.isTrustRefused = false;
    if (this.busy && isSlashCommand(message.text)) return this.setQueue([message, ...others]);
    this.queue = others;
    this.say(message);
    await this.speaking;
  }

  /** The queue stays, and waits for the next message or for its first one to be sent. */
  async interrupt() {
    if (!this.busy) return;
    this.interrupting ??= this.halt().finally(() => { this.interrupting = null; });
    await this.interrupting;
  }

  async halt() {
    this.interrupted = true;
    const { claude } = this;
    if (!claude || !this.hasBegun) return this.stop();
    this.revokeStarts();
    const patience = setTimeout(() => claude.stop(), INTERRUPT_MS);
    try {
      // An interruption alone leaves them to Claude, which would answer them next.
      await Promise.all(this.deliveriesTo(claude).map((delivery) => this.withdraw(claude, delivery)));
      if (!this.busy) return;
      await claude.control({ subtype: "interrupt" });
      patience.refresh();
      await this.whenQuiet();
    } finally {
      clearTimeout(patience);
    }
  }

  async withdraw(claude, delivery) {
    const { id } = delivery.message;
    const { cancelled } = await claude.control({ subtype: "cancel_async_message", message_uuid: id }).catch(() => ({ cancelled: false }));
    if (cancelled && this.deliveries.has(id)) this.takeBack([delivery], new Withdrawn());
  }

  async stopSubagent(subagentId) {
    const [taskId] = [...this.timeline.agentOfTask].find(([, agent]) => agent === subagentId) ?? [];
    if (!this.claude || !taskId || this.timeline.subagents.get(subagentId)?.state !== "running") throw new Error("Ce sous-agent ne tourne plus");
    await this.claude.control({ subtype: "stop_task", task_id: taskId });
  }

  async stopBackground(work) {
    if (!this.claude || this.background.get(work).state !== "running") throw new Error("Ce travail de fond ne tourne plus");
    await this.claude.control({ subtype: "stop_task", task_id: work });
  }

  /** A running Claude is asked first, and only what it accepts is kept: what is shown is what runs. */
  async configure({ model, effort, fast, runtimeMode, interactionMode }) {
    if (model !== undefined) await this.accept({ subtype: "set_model", model }, { model });
    if (effort !== undefined) await this.accept({ subtype: "apply_flag_settings", settings: { effortLevel: effort } }, { effort });
    if (model !== undefined || effort !== undefined) await this.readEffort(effort);
    if (fast !== undefined) await this.accept({ subtype: "apply_flag_settings", settings: { fastMode: fast } }, { fast });
    if (runtimeMode === undefined && interactionMode === undefined) return;
    const modes = { runtimeMode: runtimeMode ?? this.runtimeMode, interactionMode: interactionMode ?? this.interactionMode };
    await this.accept({ subtype: "set_permission_mode", mode: permissionModeOf(modes) }, modes);
  }

  async accept(request, change) {
    const { claude } = this;
    try {
      if (claude && !claude.stopping) await claude.control(request);
    } catch (error) {
      // One that left meanwhile changes nothing: the next one starts with what is asked here.
      if (!claude.ended) throw new Error(`Claude a gardé son réglage : ${error.message}`);
    }
    this.nowRunsWith(change);
  }

  nowRunsWith(change) {
    Object.assign(this, change);
    this.emit("configured", change);
    this.changed();
  }

  /** Claude says yes to any effort, then keeps its own when the model has no such one. */
  async readEffort(asked) {
    const { claude } = this;
    if (!claude || claude.stopping) return;
    // The rest of this answer holds the person's settings, secrets included: only `applied` may be read.
    const applied = await claude.control({ subtype: "get_settings" }).then((settings) => settings?.applied?.effort, () => null);
    if (!EFFORTS.includes(applied) || applied === this.effort) return;
    this.nowRunsWith({ effort: applied });
    if (asked !== undefined) throw new Error(`Claude a gardé son réglage : effort « ${applied} » avec ce modèle`);
  }

  /**
   * Back to before one of the person's messages. Claude's transcript is left as it is: what is said
   * next starts another branch of it.
   */
  async rewind(messageId, options) {
    await this.whenSettled();
    this.rewinding = this.goBackBefore(messageId, options).finally(() => { this.rewinding = null; });
    await this.rewinding;
  }

  async goBackBefore(messageId, { files }) {
    if (this.busy) throw new Error("Claude travaille : interromps-le avant de revenir en arrière.");
    if (this.timeline.items.get(messageId)?.kind !== "user") throw new Error("Ce message n'est pas dans la conversation");
    const line = this.timeline.answerBefore(messageId);
    if (!line) throw new Error("C'est le premier message : commence plutôt un nouveau thread.");
    if (files) await this.rewindFiles(messageId);
    await this.stop();
    await this.following;
    this.timeline.keepThrough(line);
    this.timeline.settle();
    this.showLast();
    this.resumeAt = line;
    this.context = null;
    this.changed();
  }

  /** The conversation stays, and the next Claude knows none of it. startSession(clearedAt): notes the new session. */
  async clear(startSession) {
    await this.whenSettled();
    if (this.busy) throw new Error("Claude travaille : interromps-le avant de vider le contexte.");
    this.rewinding = this.startAgain(startSession).finally(() => { this.rewinding = null; });
    await this.rewinding;
  }

  async startAgain(startSession) {
    if (!await this.transcript()) throw new Error("Le contexte est déjà vide");
    await this.follow();
    await this.stop();
    await this.following;
    const clearedAt = now();
    await startSession(clearedAt);
    this.timeline.startAgain(clearedAt);
    Object.assign(this, { path: null, offset: 0, resumeAt: null, context: null, suggestion: null });
    this.changed();
  }

  async rewindFiles(messageId) {
    const { claude } = await this.start();
    const { canRewind, error } = await claude.control({ subtype: "rewind_files", user_message_id: messageId, dry_run: true });
    if (!canRewind) throw new Error(`Les fichiers ne peuvent pas revenir à ce message : ${error}`);
    await claude.control({ subtype: "rewind_files", user_message_id: messageId });
  }

  // ── What it says ────────────────────────────────────────────────────────────────────────────

  receive(message) {
    // Its acknowledgement of a message, which is already shown.
    if (message.type === "user" && message.isReplay && this.timeline.items.has(message.uuid)) return this.hear([this.deliveries.get(message.uuid)].filter(Boolean));
    if (message.type === "system") this.systemMessage(message);
    if (message.type === "system") this.background.hear(message);
    if (message.type === "prompt_suggestion" && !this.busy && this.queue.length === 0) this.suggestion = message.suggestion;
    if (message.type === "rate_limit_event") this.emit("limits", message.rate_limit_info);
    this.limitSigns.hear(message);
    // A background task that ends wakes Claude without anyone speaking to it.
    if (message.type === "stream_event" && !message.parent_tool_use_id && !this.busy) this.turnStatus = { kind: "working", since: now() };
    this.timeline.apply(message.type === "user" ? { ...message, fromStream: true } : message);
    if (message.type === "result") this.turnOver(message);
    this.changed();
  }

  systemMessage({ subtype, status, permissionMode, mcp_servers: mcpServers, task_id: taskId }) {
    if (subtype === "init") {
      this.hasBegun = true;
      // A turn begins with what was said last; a steer is acknowledged on its own, once read.
      this.hear(this.deliveriesTo(this.claude).filter(({ isSteer }) => !isSteer));
      this.mcpServers = [...(mcpServers ?? []).map(({ name, status: state }) => ({ name, status: state })), ...this.heldBack.map(({ name, state }) => ({ name, status: state }))];
      if (this.turnStatus.kind === "starting") this.setStatus({ kind: "working", since: this.turnStatus.since });
      if (this.resumeAt) {
        this.resumeAt = null;
        this.emit("resumed");
      }
    }
    if (subtype === "status" && status === "compacting") this.setStatus({ kind: "compacting", since: now() });
    else if (subtype === "status" && this.turnStatus.kind === "compacting") this.setStatus({ kind: "working", since: now() });
    if (subtype === "task_started") this.tasks.add(taskId);
    if (subtype === "task_notification") this.tasks.delete(taskId);
    if (permissionMode) this.permissionModeIs(permissionMode);
  }

  // Claude enters plan mode, or leaves it, on its own too.
  permissionModeIs(mode) {
    if (mode === this.permissionMode) return;
    if (mode === "plan") this.nowRunsWith({ interactionMode: "plan" });
    else if (RUNTIME_MODES.includes(mode)) this.nowRunsWith({ interactionMode: "build", runtimeMode: mode });
  }

  turnOver(result) {
    const failed = result.is_error && !this.interrupted && !/^aborted/.test(result.terminal_reason ?? "");
    for (const [id, { shown }] of this.requests) if (!shown.subagent) this.requests.delete(id);
    if (this.timeline.items.size - this.shownFrom > ITEMS_KEPT_SHOWN) this.showLast();
    this.setStatus(failed ? { kind: "failed", at: now(), message: result.result ?? result.errors?.join("\n") ?? "Le tour a échoué" } : { kind: "idle" });
    this.readContext().catch((error) => this.emit("problem", error));
    if (this.queue.length === 0 || failed || this.interrupted || this.isClosed) return this.emit("finished", failed ? this.limitSigns.stopOf(result) : null);
    this.sayNext();
  }

  async readContext() {
    const { claude } = this;
    if (!claude || claude.stopping) return;
    const { categories, totalTokens, maxTokens, percentage, autoCompactThreshold, isAutoCompactEnabled } = await claude.control({ subtype: "get_context_usage" });
    this.context = {
      usedTokens: totalTokens, maxTokens, percent: percentage, readAt: now(), autoCompactAt: isAutoCompactEnabled ? autoCompactThreshold ?? null : null,
      categories: categories.map(({ name, tokens, kind }) => ({ name, tokens, kind })),
    };
    this.emit("context");
    this.changed();
    if (claude.stopping || Date.now() - this.usageAt < USAGE_EVERY_MS) return;
    this.usageAt = Date.now();
    this.emit("usage", await claude.control({ subtype: "get_usage" }));
  }

  // ── What it asks ────────────────────────────────────────────────────────────────────────────

  asked(id, request) {
    if (request.subtype !== "can_use_tool") return this.claude.refuse(id, `${request.subtype} n'est pas pris en charge`);
    const subagent = request.agent_id ? this.timeline.agentOfTask.get(request.agent_id) ?? request.agent_id : null;
    this.requests.set(id, { at: now(), input: request.input, suggestions: request.permission_suggestions ?? [], shown: { id, subagent, ...shownRequest(request) } });
    this.changed();
  }

  // ── Whether its folder may start one ────────────────────────────────────────────────────────

  get trustRequest() {
    return [...this.requests].map(([id, request]) => ({ id, ...request })).find(({ shown }) => shown.kind === "trust") ?? null;
  }

  /** Shows the question, the one already there if nothing changed; → the error that keeps the message. */
  askTrust(question) {
    if (this.isTrustRefused) return new TrustRefused();
    const { subject, sheet } = question;
    const asked = this.trustRequest;
    if (asked && JSON.stringify([asked.question.subject, asked.question.sheet]) === JSON.stringify([subject, sheet])) return new TrustAwaited();
    this.forgetTrustRequest();
    const id = randomUUID();
    this.requests.set(id, { at: now(), question, shown: { id, subagent: null, kind: "trust", ...sheet } });
    this.changed();
    return new TrustAwaited();
  }

  forgetTrustRequest() {
    const { trustRequest } = this;
    if (!trustRequest) return;
    this.requests.delete(trustRequest.id);
    this.changed();
  }

  async answerTrust({ id, question }, { decision, servers = [] }) {
    if (decision === "deny") {
      this.isTrustRefused = true;
      this.timeline.put(id, { kind: "notice", at: now(), tone: "info", text: `Pas de confiance pour ${question.subject} : rien n'y a été lancé, et ce que tu as écrit attend.` });
      return this.forgetTrustRequest();
    }
    const newQuestion = await this.allowFolder(question, servers);
    if (newQuestion) {
      this.askTrust(newQuestion);
      throw new Error("Ce dossier a changé depuis la question : relis-la avant d'y répondre");
    }
    this.goOnTrusted();
  }

  /** Its folder is trusted now: what waited for that is said. */
  goOnTrusted() {
    this.forgetTrustRequest();
    if (!this.busy && this.queue[0]?.undelivered) this.sayNext();
  }

  /** answers: { [question]: string } for a question; servers: for a folder, those of `.mcp.json` approved with it. */
  async respond(requestId, { decision, answers, message, runtimeMode, servers }) {
    const request = this.requests.get(requestId);
    if (!request) throw new Error("Cette demande n'attend plus de réponse");
    oneOf(decision, DECISIONS, "Décision");
    if (decision === "always" && !request.shown.canAlways) throw new Error("Claude ne propose rien à autoriser pour la suite : autorise cette fois seulement");
    if (servers !== undefined) namesOnly(servers);
    if (request.shown.kind === "trust") return this.answerTrust({ id: requestId, ...request }, { decision, servers });
    if (runtimeMode !== undefined) oneOf(runtimeMode, RUNTIME_MODES, "Mode");
    if (answers !== undefined) textAnswers(answers);
    if (request.shown.kind === "question" && decision !== "deny" && !answers) throw new Error("La réponse manque");
    if (decision === "deny") this.deny(requestId, request, message?.trim());
    else this.allow(requestId, request, { always: decision === "always", answers, runtimeMode });
    this.requests.delete(requestId);
    this.changed();
  }

  deny(requestId, { shown }, reason) {
    // A plan refused without a word ends the turn: Claude would only propose another one.
    this.claude.answer(requestId, { behavior: "deny", message: reason || "L'utilisateur a refusé.", interrupt: !reason && shown.kind === "plan" });
    if (!reason && shown.kind === "plan") this.interrupted = true;
  }

  allow(requestId, { input, suggestions, shown }, { always, answers, runtimeMode }) {
    const permissions = [...(always ? suggestions : [])];
    // Claude says which mode it left the plan for: `permissionModeIs`.
    if (shown.kind === "plan") permissions.push({ type: "setMode", mode: runtimeMode ?? this.runtimeMode, destination: "session" });
    this.claude.answer(requestId, {
      behavior: "allow", updatedInput: answers ? { ...input, answers } : input,
      ...(permissions.length > 0 ? { updatedPermissions: permissions } : {}),
    });
  }
}

function shownRequest({ tool_name: tool, input, permission_suggestions: suggestions, decision_reason: reason }) {
  if (tool === "AskUserQuestion") {
    return {
      kind: "question",
      questions: (input.questions ?? []).map(({ header, question, multiSelect, options }) => ({
        header: header ?? "", question, multiple: multiSelect === true,
        options: (options ?? []).map(({ label, description, preview }) => ({ label, description: description ?? "", preview: preview ?? null })),
      })),
    };
  }
  if (tool === "ExitPlanMode") return { kind: "plan", markdown: input.plan ?? "" };
  const { title, detail } = describeTool(tool, input);
  const always = grantsOf(suggestions ?? []);
  return { kind: "approval", tool, title, detail: tool === "Bash" ? input.command : reason || detail, diff: diffOf(tool, input, null), canAlways: always.length > 0, always, input: inputFields(input) };
}
