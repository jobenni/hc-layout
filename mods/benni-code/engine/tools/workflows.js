// The runs of Claude Code's Workflow tool, from the files each session leaves beside its transcript:
//   <session>/workflows/<run>.json                    written once, when the run ends
//   <session>/workflows/scripts/<name>-<run>.js       the script, unless it was launched from a file elsewhere
//   <session>/subagents/workflows/<run>/              journal.jsonl, then agent-<id>.jsonl per agent

import { createReadStream } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";
import { SessionProcesses } from "../session-processes.js";
import { Timeline } from "../timeline.js";
import { describeTool, resultText } from "../tool-text.js";

const RUN_ID = /^wf_[\w-]+$/;
const AGENT_ID = /^[\w-]+$/;
const TAIL_BYTES = 64 * 1024;
const READ_AT_ONCE = 16;
const ENDED_STATUS = { completed: "completed", failed: "failed", killed: "stopped" };

const iso = (time) => (time ? new Date(time).toISOString() : null);
const namesIn = (folder) => readdir(folder).catch(() => []);
const sessionFolder = ({ path }) => path.replace(/\.jsonl$/, "");
const jsonLines = (text) => text.split("\n").flatMap((line) => {
  try {
    return line ? [JSON.parse(line)] : [];
  } catch {
    return [];
  }
});

async function mapSome(items, action) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, items.length) }, async () => {
    while (next < items.length) { const index = next; next += 1; results[index] = await action(items[index]); }
  }));
  return results;
}

/** Name, description and phase titles, from the literal `meta` that opens every script. */
export function scriptMeta(source) {
  const body = /export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "";
  const quoted = `(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1`;
  const textOf = (key) => new RegExp(`\\b${key}\\s*:\\s*${quoted}`).exec(body)?.[2] ?? null;
  const phases = /\bphases\s*:\s*\[([\s\S]*)\]/.exec(body)?.[1] ?? "";
  return { name: textOf("name"), description: textOf("description"), phases: [...phases.matchAll(new RegExp(`\\btitle\\s*:\\s*${quoted}`, "g"))].map((match) => match[2]) };
}

/** The script a launch names in the conversation, for one launched from a file of its own. */
async function launchedScript(transcript, id) {
  for await (const line of createInterface({ input: createReadStream(transcript), crlfDelay: Infinity })) {
    if (!line.includes(`Run ID: ${id}`)) continue;
    for (const { message } of jsonLines(line)) {
      for (const block of Array.isArray(message?.content) ? message.content : []) {
        const path = block.type === "tool_result" && /Script file: (.+)/.exec(resultText(block.content))?.[1];
        if (path) return path.trim();
      }
    }
  }
  return null;
}

const AGENT_STATES = { done: "done", error: "failed", progress: "running", start: "running" };

function agentOfProgress(entry, runEnded) {
  const state = AGENT_STATES[entry.state] ?? "queued";
  return {
    id: entry.agentId ?? `queued-${entry.index}`, label: entry.label, phase: entry.phaseTitle ?? null, state: runEnded && (state === "running" || state === "queued") ? "stopped" : state,
    model: entry.model ?? null, tokens: entry.tokens ?? null, toolCalls: entry.toolCalls ?? null, startedAt: iso(entry.startedAt), durationMs: entry.durationMs ?? null,
    lastActivity: [entry.lastToolName, entry.lastToolSummary].filter(Boolean).join(" · "), prompt: entry.promptPreview ?? "", result: entry.resultPreview ?? null, error: entry.error ?? null,
  };
}

/** Agents in the order they started, as the journal alone tells them. */
export function agentsOfJournal(entries, runEnded) {
  const agents = new Map();
  for (const { type, agentId, label, phase, result } of entries) {
    if (type === "started") {
      agents.set(agentId, {
        id: agentId, label: label ?? agentId, phase: phase ?? null, state: runEnded ? "stopped" : "running", model: null, tokens: null, toolCalls: null,
        startedAt: null, durationMs: null, lastActivity: "", prompt: "", result: null, error: null,
      });
    } else if (type === "result" && agents.has(agentId)) Object.assign(agents.get(agentId), { state: "done", result });
    else if (type === "failed" && agents.has(agentId)) agents.get(agentId).state = "failed";
  }
  return [...agents.values()];
}

/** Phases in the script's order, then those only the agents name. */
export function phasesOf(titles, agents) {
  const all = [...new Set([...titles, ...agents.map(({ phase }) => phase).filter(Boolean)])];
  const phases = all.map((title) => ({ title, agents: agents.filter(({ phase }) => phase === title) }));
  const loose = agents.filter(({ phase }) => !phase);
  return loose.length > 0 ? [...phases, { title: null, agents: loose }] : phases;
}

const lastToolUse = (entries) => entries.filter(({ type }) => type === "assistant").flatMap(({ message }) => message?.content ?? []).filter(({ type }) => type === "tool_use").at(-1);

async function readTail(path) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const length = Math.min(size, TAIL_BYTES);
    const { buffer } = await file.read(Buffer.alloc(length), 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    await file.close();
  }
}

async function withLiveFacts(agent, folder) {
  const path = join(folder, `agent-${agent.id}.jsonl`);
  const [facts, meta] = await Promise.all([stat(path).catch(() => null), readFile(path.replace(/\.jsonl$/, ".meta.json"), "utf8").then(JSON.parse, () => ({}))]);
  if (!facts) return { ...agent, model: meta.model ?? null };
  const tool = agent.state === "running" ? lastToolUse(jsonLines(await readTail(path))) : null;
  const described = tool ? describeTool(tool.name, tool.input) : null;
  return {
    ...agent, model: meta.model ?? null, startedAt: iso(facts.birthtimeMs),
    durationMs: agent.state === "running" ? null : Math.round(facts.mtimeMs - facts.birthtimeMs),
    lastActivity: described ? [described.title, described.detail].filter(Boolean).join(" · ") : "",
  };
}

export class Workflows {
  /** sessions() → [{ id, path }], Claude's transcripts; configDirs() → the account folders. */
  constructor({ sessions, configDirs }) {
    Object.assign(this, { sessions, configDirs, endedRuns: new Map(), scriptMetas: new Map(), processes: new SessionProcesses() });
  }

  /** Session id → when the process that holds it started, for the sessions open now. */
  async openedSince() {
    return new Map((await this.processes.open(this.configDirs())).map(({ sessionId, startedAt }) => [sessionId, startedAt]));
  }

  sessionOf(thread) {
    const session = this.sessions().find(({ id }) => id === thread);
    if (!session) throw new Error("Thread inconnu");
    return session;
  }

  /** The file of an ended run never changes: it is read once. */
  async ended(folder, id) {
    const path = join(folder, "workflows", `${id}.json`);
    if (this.endedRuns.has(path)) return this.endedRuns.get(path);
    let final;
    try {
      final = JSON.parse(await readFile(path, "utf8"));
    } catch {
      return null;
    }
    const agents = (final.workflowProgress ?? []).filter(({ type }) => type === "workflow_agent").map((entry) => agentOfProgress(entry, true));
    const run = {
      name: final.workflowName ?? id, description: final.summary ?? "", status: ENDED_STATUS[final.status] ?? "failed", startedAt: iso(final.startTime), durationMs: final.durationMs ?? null,
      phases: (final.phases ?? []).map(({ title }) => title), agents, tokens: final.totalTokens ?? null, toolCalls: final.totalToolCalls ?? null,
      error: final.error ? String(final.error) : null,
    };
    this.endedRuns.set(path, run);
    return run;
  }

  async metaOf(session, id) {
    if (this.scriptMetas.has(id)) return this.scriptMetas.get(id);
    const scripts = join(sessionFolder(session), "workflows/scripts");
    const copied = (await namesIn(scripts)).find((name) => name.endsWith(`-${id}.js`));
    const path = copied ? join(scripts, copied) : await launchedScript(session.path, id);
    // The launch may not be written yet: ask again next time.
    if (!path) return { name: null, description: null, phases: [] };
    const meta = scriptMeta(await readFile(path, "utf8").catch(() => ""));
    this.scriptMetas.set(id, { ...meta, name: meta.name ?? basename(path, ".js") });
    return this.scriptMetas.get(id);
  }

  async unfinished(session, id, opened) {
    const folder = join(sessionFolder(session), "subagents/workflows", id);
    const [journal, facts] = await Promise.all([readFile(join(folder, "journal.jsonl"), "utf8").catch(() => ""), stat(folder)]);
    // A session opened again after the run began has lost it: only the process that started it runs it.
    const running = opened.has(session.id) && opened.get(session.id) <= facts.birthtimeMs;
    const meta = await this.metaOf(session, id);
    return {
      name: meta.name ?? id, description: meta.description ?? "", status: running ? "running" : "interrupted", startedAt: iso(facts.birthtimeMs), durationMs: null,
      phases: meta.phases, agents: agentsOfJournal(jsonLines(journal), !running), tokens: null, toolCalls: null, error: null,
    };
  }

  async read(session, id, opened) {
    return await this.ended(sessionFolder(session), id) ?? this.unfinished(session, id, opened);
  }

  summary(session, id, { agents, phases, ...run }) {
    return {
      id, thread: session.id, ...run, phases: phasesOf(phases, agents).length,
      agents: { total: agents.length, done: agents.filter(({ state }) => state === "done").length, failed: agents.filter(({ state }) => state === "failed").length },
    };
  }

  /** The runs of one thread, or of all of them; newest first. */
  async list({ thread = null, limit = 100 } = {}) {
    const sessions = thread === null ? this.sessions() : this.sessions().filter(({ id }) => id === thread);
    const opened = await this.openedSince();
    const found = (await mapSome(sessions, async (session) => (await namesIn(join(sessionFolder(session), "subagents/workflows"))).filter((name) => RUN_ID.test(name)).map((id) => ({ session, id })))).flat();
    const runs = await mapSome(found, async ({ session, id }) => this.summary(session, id, await this.read(session, id, opened)));
    return { runs: runs.sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? "")).slice(0, limit) };
  }

  runFolder(thread, id) {
    if (!RUN_ID.test(id)) throw new Error("Workflow inconnu");
    return join(sessionFolder(this.sessionOf(thread)), "subagents/workflows", id);
  }

  async run({ thread, id }) {
    const folder = this.runFolder(thread, id);
    if (!(await stat(folder).catch(() => null))) throw new Error("Workflow inconnu");
    const session = this.sessionOf(thread);
    const run = await this.read(session, id, await this.openedSince());
    const final = run.status === "running" || run.status === "interrupted" ? null : JSON.parse(await readFile(join(sessionFolder(session), "workflows", `${id}.json`), "utf8"));
    const agents = final ? run.agents : await mapSome(run.agents, (agent) => withLiveFacts(agent, folder));
    return { ...this.summary(session, id, { ...run, agents }), phases: phasesOf(run.phases, agents), logs: final?.logs ?? [], result: final?.result ?? null };
  }

  /** An agent's conversation, as a thread's items; `items` is null when nothing was written since `revision`. */
  async transcript({ thread, id, agent, revision = null }) {
    if (!AGENT_ID.test(agent)) throw new Error("Agent inconnu");
    const path = join(this.runFolder(thread, id), `agent-${agent}.jsonl`);
    const facts = await stat(path).catch(() => { throw new Error("Cet agent n'a encore rien écrit"); });
    const current = `${facts.size}-${facts.mtimeMs}`;
    if (current === revision) return { revision, items: null };
    const timeline = new Timeline();
    for (const line of jsonLines(await readFile(path, "utf8"))) timeline.apply({ ...line, isSidechain: false });
    return { revision: current, items: [...timeline.items.values()] };
  }
}
