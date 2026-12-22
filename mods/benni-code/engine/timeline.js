// One conversation as timeline items, from Claude's transcript lines and from its live stream alike:
// both name a block by its message and index, so replaying one over the other changes nothing.

import { automaticOf } from "./automatic-messages.js";
import { describeTool, diffOf, resultText } from "./tool-text.js";

const OUTPUT_MAX = 20000;
const BLOCKS_LOOKED_AT = 24;
const SUBAGENT_TOOLS = new Set(["Agent", "Task"]);
const QUIET_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);
const TASK_STATES = { pending: "pending", in_progress: "running", completed: "done" };
// What Claude Code writes into the conversation on its own, under the person's name.
const MACHINE_TEXT = /^\s*<(system-reminder|local-command-|command-(name|message|args)|task-notification|bash-(input|stdout|stderr))/;
const INTERRUPTED = /^\s*\[Request interrupted by user/;
const INTERRUPTION_NOTICE = "Interrompu";
const CLEARED_NOTICE = "Contexte vidé : Claude ne voit plus ce qui précède";
const NOTHING_TO_SAY = /^(Compacted\s*|\(no content\)|)$/;

const clip = (text) => (text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n… (${text.length - OUTPUT_MAX} caractères de plus)` : text);

function slashCommandOf(text) {
  const name = /<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>/.exec(text)?.[1];
  if (!name) return null;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim();
  return args ? `${name} ${args}` : name;
}

export function promptText(message) {
  return textsOf(message?.content).map((text) => slashCommandOf(text) ?? (MACHINE_TEXT.test(text) ? "" : text)).filter((text) => text.trim()).join("\n\n");
}

const textsOf = (content) => (typeof content === "string" ? [content] : (content ?? []).filter((block) => block.type === "text").map((block) => block.text));

const commandOutputOf = (text) => /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text)?.[1].replace(/\u001b\[[0-9;]*m/g, "").trim() ?? "";

function taskNotificationOf(text) {
  const field = (name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(text)?.[1];
  return text.includes("<task-notification>") && field("tool-use-id") ? { toolUseId: field("tool-use-id"), status: field("status") } : null;
}

export class Timeline {
  /** firstRev: where revisions start, for a conversation read again. */
  constructor(firstRev = 0) {
    this.rev = firstRev;
    this.items = new Map();
    this.tasks = new Map();
    this.subagents = new Map();
    this.turn = "";
    this.turnFiles = new Map();
    this.streamMessage = null;
    this.usage = null;
    this.totals = { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0, turns: 0 };
    this.countedMessages = new Map();
    this.runningTools = new Set();
    this.answeredAt = null;
    /** Transcript line → how many items there were once it was applied. */
    this.positions = new Map();
    /** Assistant item → the transcript line that holds it. */
    this.lineOf = new Map();
    this.agentOfTask = new Map();
  }

  put(id, change) {
    this.rev += 1;
    const previous = this.items.get(id);
    const item = { ...previous, ...change, id, rev: this.rev };
    item.turn = previous?.turn ?? this.turn;
    this.items.set(id, item);
    return item;
  }

  itemsSince(rev) {
    return [...this.items.values()].filter((item) => item.rev > rev);
  }

  get order() {
    return [...this.items.keys()];
  }

  apply(message) {
    if (message.isSidechain) return;
    const parent = message.parent_tool_use_id;
    if (parent) return this.subagentActivity(parent, message);
    this.applyMain(message);
    if (message.uuid) this.positions.set(message.uuid, this.items.size);
  }

  applyMain(message) {
    if (message.type === "user") return this.userMessage(message);
    if (message.type === "assistant") return this.assistantMessage(message);
    if (message.type === "stream_event") return this.streamEvent(message.event, message);
    if (message.type === "system") return this.systemMessage(message);
    if (message.type === "result") return this.turnResult(message);
    if (message.type === "attachment") return this.attachment(message);
    if (message.type === "cost-state") this.totals.costUsd = Math.max(this.totals.costUsd, message.totalCostUSD ?? 0);
  }

  /** Forgets what came after a transcript line; false when that line is not in this conversation. */
  keepThrough(line) {
    const kept = this.positions.get(line);
    if (kept === undefined) return false;
    const [next, ...others] = this.order.slice(kept);
    // The end of the turn that line closes is still its end.
    const gone = this.items.get(next)?.kind === "turnEnd" ? others : [next, ...others];
    for (const id of gone) this.items.delete(id);
    const last = [...this.items.values()].at(-1);
    this.turn = last?.turn ?? "";
    this.turnFiles = new Map();
    this.runningTools = new Set([...this.runningTools].filter((id) => this.items.has(id)));
    this.answeredAt = last && last.kind !== "turnEnd" ? last.at : null;
    this.rev += 1;
    return true;
  }

  // A prompt that does not follow the last line goes back to an earlier one: the rest was abandoned.
  leaveAbandonedBranch(parentLine) {
    const kept = this.positions.get(parentLine);
    if (kept === undefined || kept === this.items.size) return;
    const abandoned = this.order.slice(kept).map((id) => this.items.get(id).kind);
    if (abandoned.some((kind) => kind === "user" || kind === "assistant" || kind === "tool")) this.keepThrough(parentLine);
  }

  /** The last thing Claude said before an item: where a conversation taken up again from there restarts. */
  answerBefore(itemId) {
    const { order } = this;
    for (let index = order.indexOf(itemId) - 1; index >= 0; index -= 1) {
      if (this.items.get(order[index]).kind === "assistant") return this.lineOf.get(order[index]) ?? null;
    }
    return null;
  }

  /** What the person says. A steer joins the turn under way. */
  prompt({ id, at, text, attachments, steer = false }) {
    if (!steer || !this.turn) {
      this.closeAnsweredTurn();
      this.turn = id;
      this.turnFiles = new Map();
    }
    this.answeredAt = null;
    const automatic = automaticOf(text);
    this.put(id, { kind: "user", at, text, attachments, ...(automatic ? { automatic } : {}) });
  }

  /** Takes back what the person said: Claude never got it. */
  withdraw(id) {
    const index = this.order.indexOf(id);
    if (index === -1) return;
    this.items.delete(id);
    this.rev += 1;
    for (const [line, count] of this.positions) if (count > index) this.positions.set(line, count - 1);
    if (this.turn === id) this.turn = [...this.items.values()].at(-1)?.turn ?? "";
  }

  // `claude -p` leaves no end of turn in its transcript: Claude's last word is one.
  closeAnsweredTurn() {
    if (!this.answeredAt) return;
    const startedAt = this.items.get(this.turn)?.at ?? this.answeredAt;
    this.endTurn(`${this.turn}:end`, this.answeredAt, Math.max(0, Date.parse(this.answeredAt) - Date.parse(startedAt)), 0);
  }

  /** What follows is said to a Claude that knows nothing of what precedes: nothing goes back beyond this. */
  startAgain(at) {
    this.settle();
    this.turn = "";
    this.put(`cleared:${at}`, { kind: "notice", at, tone: "info", text: CLEARED_NOTICE });
    Object.assign(this, { usage: null, positions: new Map(), lineOf: new Map(), tasks: new Map() });
  }

  /** No Claude runs this conversation any more: nothing in it can still be under way. */
  settle() {
    this.closeAnsweredTurn();
    this.failRunningTools();
    for (const subagent of this.subagents.values()) if (subagent.state === "running") this.endSubagent(subagent.id, "failed", subagent.startedAt);
  }

  /** The person stopped the last turn, and nobody spoke since. */
  get endsInterrupted() {
    const last = [...this.items.values()].findLast(({ kind }) => kind !== "turnEnd");
    return last?.kind === "notice" && last.text === INTERRUPTION_NOTICE;
  }

  failRunningTools() {
    for (const id of this.runningTools) this.put(id, { status: "failed" });
    this.runningTools.clear();
  }

  // Words sent while Claude worked, and the news of its background tasks, reach it as attachments.
  attachment({ attachment, uuid, timestamp }) {
    if (attachment?.type !== "queued_command") return;
    const texts = textsOf(attachment.prompt);
    if (attachment.commandMode === "task-notification") return texts.forEach((text) => this.taskNotification(text, timestamp));
    if (attachment.commandMode !== "prompt") return;
    const id = attachment.source_uuid ?? uuid;
    const text = texts.filter((part) => !MACHINE_TEXT.test(part)).join("\n\n");
    if (text.trim() && !this.items.has(id)) this.prompt({ id, at: timestamp, text, attachments: [], steer: true });
  }

  taskNotification(text, at) {
    const notification = taskNotificationOf(text);
    if (notification) this.endSubagent(notification.toolUseId, notification.status === "completed" ? "done" : "failed", at);
  }

  userMessage(message) {
    const content = message.message?.content;
    const at = message.timestamp ?? new Date().toISOString();
    if (Array.isArray(content)) for (const block of content) if (block.type === "tool_result") this.toolResult(block, message, at);
    const texts = textsOf(content);
    for (const text of texts) this.taskNotification(text, at);
    if (message.isMeta || message.isCompactSummary) return;
    if (texts.some((text) => INTERRUPTED.test(text))) return this.interrupted(message, at);
    const output = texts.map(commandOutputOf).join("\n").trim();
    if (!NOTHING_TO_SAY.test(output)) this.put(message.uuid, { kind: "notice", at, tone: "info", text: clip(output) });
    // Live, the engine has already shown what the person said: the stream only repeats it.
    if (message.fromStream) return;
    const text = promptText(message.message);
    const images = Array.isArray(content) ? content.filter((block) => block.type === "image").length : 0;
    if (!text && !images) return;
    this.leaveAbandonedBranch(message.parentUuid);
    this.prompt({
      id: message.uuid, at, text,
      attachments: this.items.get(message.uuid)?.attachments ?? Array.from({ length: images }, (_, index) => ({ name: `image ${index + 1}`, path: "", kind: "image" })),
    });
  }

  interrupted({ uuid, fromStream }, at) {
    this.failRunningTools();
    this.put(uuid, { kind: "notice", at, tone: "warning", text: INTERRUPTION_NOTICE });
    // Live, a result follows; a transcript says nothing more of that turn.
    this.answeredAt = fromStream ? null : at;
    if (!fromStream) this.closeAnsweredTurn();
  }

  assistantMessage(message) {
    const { id: messageId, content = [], usage } = message.message ?? {};
    const at = message.timestamp ?? new Date().toISOString();
    if (message.isApiErrorMessage || message.error) return this.failure(message.uuid, at, promptText(message.message));
    if (message.message?.stop_reason === "end_turn") this.answeredAt = at;
    content.forEach((block, position) => {
      const index = message.apiBlockIndex ?? (content.length === 1 ? this.blockIndexOf(messageId, block) : position);
      this.block(`${messageId}:${index}`, block, { at, streaming: false, durationMs: message.thinkingDurationMs ?? null });
      if (block.type === "text") this.lineOf.set(`${messageId}:${index}`, message.uuid);
    });
    if (usage) this.countUsage(messageId, usage);
  }

  failure(id, at, text) {
    const last = [...this.items.values()].at(-1);
    if (last?.kind !== "notice" || last.text !== text) this.put(`${id}:error`, { kind: "notice", at, tone: "error", text });
  }

  // The stream's whole messages carry one block and no index: find the one the deltas already filled.
  blockIndexOf(messageId, block) {
    if (block.type === "tool_use") return 0;
    let free = null;
    for (let index = 0; index < BLOCKS_LOOKED_AT; index += 1) {
      const item = this.items.get(`${messageId}:${index}`);
      if (!item) free ??= index;
      else if (block.type === "text" && item.kind === "assistant" && item.markdown.trim() === block.text.trim()) return index;
      else if (block.type === "thinking" && item.kind === "thinking") return index;
    }
    return free ?? BLOCKS_LOOKED_AT;
  }

  countUsage(messageId, usage) {
    this.usage = usage;
    const counted = this.countedMessages.get(messageId) ?? { input: 0, cached: 0, output: 0 };
    const now = {
      input: Math.max(counted.input, (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)),
      cached: Math.max(counted.cached, usage.cache_read_input_tokens ?? 0),
      output: Math.max(counted.output, usage.output_tokens ?? 0),
    };
    this.countedMessages.set(messageId, now);
    this.totals.inputTokens += now.input - counted.input;
    this.totals.cacheReadTokens += now.cached - counted.cached;
    this.totals.outputTokens += now.output - counted.output;
  }

  block(id, block, { at, streaming, durationMs = null }) {
    if (block.type === "text" && (block.text || streaming)) return this.put(id, { kind: "assistant", at: this.items.get(id)?.at ?? at, markdown: block.text, streaming });
    if (block.type === "thinking" && (block.thinking || streaming)) return this.put(id, { kind: "thinking", at: this.items.get(id)?.at ?? at, text: block.thinking, streaming, durationMs: durationMs ?? this.items.get(id)?.durationMs ?? null });
    if (block.type === "tool_use") return this.toolUse(block, at);
  }

  toolUse({ id, name, input }, at) {
    if (name === "ExitPlanMode") return this.put(id, { kind: "plan", at, markdown: input?.plan ?? "", state: this.items.get(id)?.state ?? "proposed" });
    if (name === "TodoWrite" && Array.isArray(input?.todos)) {
      this.tasks = new Map(input.todos.map((todo, index) => [String(index + 1), { id: String(index + 1), text: todo.content, state: TASK_STATES[todo.status] ?? "pending" }]));
    }
    if (name === "TaskUpdate") this.updateTask(input);
    if (QUIET_TOOLS.has(name)) return this.quietTool(id, name, input);
    if (SUBAGENT_TOOLS.has(name)) this.startSubagent(id, input, at);
    const previous = this.items.get(id);
    if (!previous) this.runningTools.add(id);
    this.put(id, {
      kind: "tool", at: previous?.at ?? at, tool: name, ...describeTool(name, input), input,
      status: previous?.status ?? "running", output: previous?.output ?? "", diff: previous?.diff ?? null,
      durationMs: previous?.durationMs ?? null, subagent: SUBAGENT_TOOLS.has(name) ? id : null,
    });
  }

  quietTool(id, name, input) {
    this.quietCalls ??= new Map();
    this.quietCalls.set(id, { name, input });
    this.rev += 1;
  }

  updateTask({ taskId, status, subject } = {}) {
    const task = this.tasks.get(String(taskId));
    if (!task) return;
    if (status === "deleted") return void this.tasks.delete(task.id);
    this.tasks.set(task.id, { ...task, text: subject ?? task.text, state: TASK_STATES[status] ?? task.state });
  }

  toolResult(block, message, at) {
    const output = resultText(block.content);
    const quiet = this.quietCalls?.get(block.tool_use_id);
    if (quiet) {
      const id = message.toolUseResult?.task?.id ?? /#(\d+)/.exec(output)?.[1];
      if (quiet.name === "TaskCreate" && id) this.tasks.set(String(id), { id: String(id), text: quiet.input.subject, state: "pending" });
      this.rev += 1;
      return;
    }
    const item = this.items.get(block.tool_use_id);
    if (item?.kind === "plan") return void this.put(item.id, { state: block.is_error ? "refused" : "accepted" });
    if (item?.kind !== "tool") return;
    const diff = block.is_error ? null : diffOf(item.tool, item.input, message.toolUseResult ?? message.tool_use_result);
    if (diff) this.countFile(diff);
    const refused = block.is_error && /doesn't want to|rejected|denied|a refusé/i.test(output);
    this.runningTools.delete(item.id);
    this.put(item.id, {
      output: clip(output), diff,
      status: refused ? "denied" : block.is_error ? "failed" : "done",
      durationMs: Math.max(0, Date.parse(at) - Date.parse(item.at)) || null,
    });
    if (item.subagent && !this.runsInBackground(item, message)) this.endSubagent(item.id, block.is_error ? "failed" : "done", at);
  }

  runsInBackground(item, message) {
    const status = (message.toolUseResult ?? message.tool_use_result)?.status;
    return status === "async_launched" || item.input?.run_in_background === true;
  }

  countFile({ path, added, removed }) {
    if (path.includes("/.claude/plans/")) return;
    const file = this.turnFiles.get(path) ?? { path, added: 0, removed: 0 };
    this.turnFiles.set(path, { path, added: file.added + added, removed: file.removed + removed });
  }

  startSubagent(id, input, at) {
    if (this.subagents.has(id)) return;
    this.subagents.set(id, {
      id, name: input?.subagent_type ?? "general-purpose", description: input?.description ?? "", state: "running",
      startedAt: at, endedAt: null, tokens: 0, toolUses: 0, lastActivity: "",
    });
  }

  endSubagent(id, state, at, usage) {
    const subagent = this.subagents.get(id);
    if (!subagent) return;
    this.rev += 1;
    this.subagents.set(id, { ...subagent, state, endedAt: at, tokens: usage?.total_tokens ?? subagent.tokens, toolUses: usage?.tool_uses ?? subagent.toolUses });
  }

  subagentActivity(id, message) {
    const subagent = this.subagents.get(id);
    if (!subagent || message.type !== "assistant") return;
    for (const block of message.message?.content ?? []) {
      if (block.type !== "tool_use") continue;
      const { title, detail } = describeTool(block.name, block.input);
      this.rev += 1;
      this.subagents.set(id, { ...this.subagents.get(id), toolUses: this.subagents.get(id).toolUses + 1, lastActivity: `${title} · ${detail}` });
    }
  }

  streamEvent(event, message) {
    const at = message.timestamp ?? new Date().toISOString();
    if (event.type === "message_start") {
      this.streamMessage = event.message.id;
      return;
    }
    const id = `${this.streamMessage}:${event.index}`;
    if (event.type === "content_block_start" && event.content_block.type !== "tool_use") return this.block(id, event.content_block, { at, streaming: true });
    if (event.type === "content_block_delta") {
      const item = this.items.get(id);
      if (event.delta.type === "text_delta" && item) this.put(id, { markdown: item.markdown + event.delta.text });
      if (event.delta.type === "thinking_delta" && item) this.put(id, { text: item.text + event.delta.thinking });
    }
    if (event.type === "message_delta" && event.usage) this.countUsage(this.streamMessage, event.usage);
    const stopped = event.type === "content_block_stop" ? this.items.get(id) : null;
    if (stopped?.streaming) this.put(id, { streaming: false, ...(stopped.kind === "thinking" ? { durationMs: Math.max(0, Date.parse(at) - Date.parse(stopped.at)) } : {}) });
  }

  systemMessage(message) {
    const at = message.timestamp ?? new Date().toISOString();
    if (message.subtype === "turn_duration") return this.endTurn(message.uuid, at, message.durationMs, 0);
    if (message.subtype === "compact_boundary") return void this.put(message.uuid, { kind: "notice", at, tone: "info", text: "Conversation compactée" });
    if (message.subtype === "task_started" && message.task_type === "local_agent") {
      this.agentOfTask.set(message.task_id, message.tool_use_id);
      return this.startSubagent(message.tool_use_id, message, at);
    }
    if (message.subtype === "task_notification" && message.tool_use_id) {
      return this.endSubagent(message.tool_use_id, message.status === "completed" ? "done" : "failed", at, message.usage);
    }
    if (message.subtype === "task_progress" && this.subagents.has(message.tool_use_id)) {
      const subagent = this.subagents.get(message.tool_use_id);
      this.rev += 1;
      this.subagents.set(subagent.id, { ...subagent, tokens: message.usage?.total_tokens ?? subagent.tokens, toolUses: message.usage?.tool_uses ?? subagent.toolUses });
    }
  }

  turnResult(message) {
    const at = new Date().toISOString();
    if (message.is_error && message.subtype !== "error_during_execution") this.failure(message.uuid, at, message.result ?? message.errors?.join("\n") ?? "Le tour a échoué");
    this.endTurn(message.uuid, at, message.duration_ms, message.total_cost_usd ?? 0);
    for (const item of this.items.values()) if (item.streaming) this.put(item.id, { streaming: false });
  }

  /** sessionCostUsd: what the whole session has cost so far, 0 when unknown. */
  endTurn(id, at, durationMs, sessionCostUsd) {
    this.failRunningTools();
    this.answeredAt = null;
    const costUsd = Math.max(0, sessionCostUsd - this.totals.costUsd);
    this.totals.turns += 1;
    this.totals.durationMs += durationMs ?? 0;
    this.totals.costUsd += costUsd;
    this.put(id, { kind: "turnEnd", at, durationMs: durationMs ?? 0, costUsd, files: [...this.turnFiles.values()] });
  }
}
