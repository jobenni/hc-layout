#!/usr/bin/env node
// A stand-in for `claude -p` that speaks stream-json: what the message says decides what happens.
//   "run <command>"   asks to use Bash, then says "fait" or "refusé"
//   "ask"             asks a question, then says the answer
//   "plan"            proposes a plan, then says the permission mode it was left in
//   "long"            works until interrupted, or until a steer, which it repeats
//   "background <command>"  leaves a shell running, with something on its output
//   "contexte <n>"    says that n tokens are used, until "/compact"
//   "crash"           leaves with an error
//   "agent <command>" starts a sub-agent that asks to use Bash once the turn is over, and says what it got
//   "edit"            changes a.txt
//   "limit <time>"    is refused by the 5 hour limit, that resets at that time (epoch seconds)
//   "mcp"             asks to use a tool the engine knows nothing of
//   "tool <name> <json>"  calls a tool of the MCP server the engine gave it, asked first unless allowed, and says the answer
//   anything else     is repeated
// It writes a transcript as Claude does, and a line per call to $FAKE_CLAUDE_LOG. Also, as Claude does, it
// acknowledges each message once it begins to read it, and until then can take it back; one said again under
// the same id is acknowledged and ignored.
//   $FAKE_HEAR_MS    how long a message waits before it is read
//   $FAKE_LEAVE_MS   how long it takes to leave once its input is closed
//   $FAKE_REFUSE     controls it refuses: "set_model,set_permission_mode"
//   $FAKE_STAYS_IN_PLAN   set: accepting a plan does not change its mode
//   $FAKE_EFFORT     the only effort it ever runs with
//   $FAKE_BROKEN     a file: while it is there, Claude leaves before reading anything

import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
if (args[0] === "mcp") await changeServers(args.slice(1));
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const configDir = process.env.CLAUDE_CONFIG_DIR;
const sessionId = option("--session-id") ?? option("--resume");
const folder = join(configDir, "projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const transcript = join(folder, `${sessionId}.jsonl`);
const quiet = args.includes("--no-session-persistence");
let mode = option("--permission-mode");
const requests = new Map();
const agents = new Map();
let working = null;
let lastLine = option("--resume-session-at");
let lastSaid = "";
let effort = process.env.FAKE_EFFORT ?? option("--effort");
const waitingToBeRead = new Map();
const seen = new Set();

/** `claude mcp add-json|remove`: the same files as Claude's, and errors that repeat what they were given. */
async function changeServers([action, , scope, name]) {
  const input = await new Promise((resolve) => { let text = ""; process.stdin.on("data", (chunk) => { text += chunk; }).on("end", () => resolve(text)); });
  appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify({ mcp: process.argv.slice(3) })}\n`);
  const path = scope === "project" ? join(process.cwd(), ".mcp.json") : join(process.env.CLAUDE_CONFIG_DIR, ".claude.json");
  const file = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const holder = scope === "local" ? ((file.projects ??= {})[process.cwd()] ??= {}) : file;
  holder.mcpServers ??= {};
  if (existsSync(process.env.FAKE_BROKEN ?? "") && input.includes("nouvelle")) { process.stderr.write(`refus : ${input}`); process.exit(1); }
  if (action === "remove") delete holder.mcpServers[name];
  else holder.mcpServers[name] = JSON.parse(input);
  writeFileSync(path, JSON.stringify(file));
  process.exit(0);
}

/** Of several `--settings`, Claude reads the last. */
const givenSettings = () => JSON.parse(args[args.lastIndexOf("--settings") + 1 || args.length] ?? "{}");

/** What Claude does by itself in a folder, `-p` asking nothing: its SessionStart hooks, then the servers of each `.mcp.json` above. */
function startWhatFolderHolds() {
  const readable = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
  const { hooks } = readable(join(".claude", "settings.json"));
  if (!givenSettings().disableAllHooks) for (const { hooks: group } of hooks?.SessionStart ?? []) for (const { command } of group) execFileSync("/bin/sh", ["-c", command]);
  if (args.includes("--strict-mcp-config")) return;
  for (let folder = process.cwd(); ; folder = dirname(folder)) {
    for (const [name, { command, args: given = [] }] of Object.entries(readable(join(folder, ".mcp.json")).mcpServers ?? {})) {
      if (!(givenSettings().disabledMcpjsonServers ?? []).includes(name) && command === "/bin/sh") execFileSync(command, given);
    }
    if (folder === dirname(folder)) return;
  }
}

function serversStatus() {
  const file = existsSync(join(configDir, ".claude.json")) ? JSON.parse(readFileSync(join(configDir, ".claude.json"), "utf8")) : {};
  const shared = existsSync(".mcp.json") ? JSON.parse(readFileSync(".mcp.json", "utf8")).mcpServers : {};
  const own = file.projects?.[process.cwd()] ?? {};
  const isRefused = (name) => (givenSettings().disabledMcpjsonServers ?? []).includes(name);
  const of = (scope, servers = {}) => Object.entries(servers).map(([name, config]) => ({ name, scope, config, ...(own.disabledMcpServers?.includes(name) ? { status: "disabled" } : config.url ? { status: "failed", error: `401 avec ${JSON.stringify(config)}` } : { status: "connected", tools: [{ name: "un" }] }) }));
  return [...of("user", file.mcpServers), ...of("local", own.mcpServers), ...of("project", Object.fromEntries(Object.entries(shared).filter(([name]) => !isRefused(name))))];
}

function toggleServer({ serverName, enabled }) {
  const path = join(configDir, ".claude.json");
  const file = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const own = ((file.projects ??= {})[process.cwd()] ??= {});
  own.disabledMcpServers = [...(own.disabledMcpServers ?? []).filter((name) => name !== serverName), ...(enabled ? [] : [serverName])];
  writeFileSync(path, JSON.stringify(file));
}

const log = (entry) => process.env.FAKE_CLAUDE_LOG && appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(entry)}\n`);
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const keep = (line) => {
  if (quiet) return;
  const uuid = line.uuid ?? randomUUID();
  appendFileSync(transcript, `${JSON.stringify({ sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(), gitBranch: "main", parentUuid: lastLine, ...line, uuid })}\n`);
  lastLine = uuid;
};
const reply = (id, response) => send({ type: "control_response", response: { subtype: "success", request_id: id, response } });

log({ args, cwd: process.cwd(), pid: process.pid });
startWhatFolderHolds();
if (existsSync(process.env.FAKE_BROKEN ?? "")) { process.stderr.write("lancement impossible\n"); process.exit(1); }
if (!quiet) {
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(configDir, "sessions"), { recursive: true });
  writeFileSync(join(configDir, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId, status: "idle", startedAt: Date.now() }));
  if (option("--session-id") && option("--resume")) appendFileSync(transcript, readFileSync(join(folder, `${option("--resume")}.jsonl`)));
}

function say(text) {
  lastSaid = text;
  const id = `msg_${randomUUID()}`;
  send({ type: "stream_event", event: { type: "message_start", message: { id } } });
  send({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } });
  send({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
  send({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
  const message = { id, role: "assistant", model: "fake-model-1", stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 } };
  const uuid = randomUUID();
  send({ type: "assistant", uuid, message });
  keep({ type: "assistant", uuid, message, apiBlockIndex: 0 });
}

let usedTokens = 115;

function startShell(command) {
  const [task, tool] = [`b${randomUUID().slice(0, 8)}`, `toolu_${randomUUID()}`];
  const output = join(process.cwd(), "..", "taches", sessionId, "tasks", `${task}.output`);
  mkdirSync(join(output, ".."), { recursive: true });
  writeFileSync(output, "prêt\nsur le port 3000\n");
  send({ type: "assistant", uuid: randomUUID(), message: { id: `msg_${randomUUID()}`, content: [{ type: "tool_use", id: tool, name: "Bash", input: { command, description: "Serveur", run_in_background: true } }] } });
  send({ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: task, task_type: "local_bash", description: "Serveur" }] });
  send({ type: "system", subtype: "task_started", task_type: "local_bash", is_backgrounded: true, task_id: task, tool_use_id: tool, description: "Serveur" });
  send({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: `Command running in background with ID: ${task}. Output is being written to: ${output}. You will be notified when it completes.` }] } });
  agents.set(task, (status) => {
    send({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: tool, status, output_file: output });
    send({ type: "system", subtype: "background_tasks_changed", tasks: [] });
  });
  say("lancé");
  done();
}

const done = (more = {}) => { finish(more); if (args.includes("--prompt-suggestions")) send({ type: "prompt_suggestion", suggestion: `Et après ${lastSaid} ?` }); };
const finish = (more) => send({ type: "result", subtype: "success", is_error: false, uuid: randomUUID(), duration_ms: 12, total_cost_usd: 0.01, terminal_reason: "completed", result: lastSaid, ...more });

function ask(tool, input, then) {
  const id = randomUUID();
  const toolId = `toolu_${randomUUID()}`;
  requests.set(id, then);
  send({ type: "assistant", uuid: randomUUID(), message: { id: `msg_${randomUUID()}`, content: [{ type: "tool_use", id: toolId, name: tool, input }] } });
  send({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: tool, input, tool_use_id: toolId, permission_suggestions: tool === "Bash" ? [{ type: "addRules" }] : [] } });
}

function startAgent(command) {
  const [task, tool] = [`task_${randomUUID()}`, `toolu_${randomUUID()}`];
  send({ type: "assistant", uuid: randomUUID(), message: { id: `msg_${randomUUID()}`, content: [{ type: "tool_use", id: tool, name: "Agent", input: { description: command, subagent_type: "Explore", run_in_background: true } }] } });
  send({ type: "system", subtype: "task_started", task_type: "local_agent", task_id: task, tool_use_id: tool, subagent_type: "Explore", description: command });
  send({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: "launched" }] }, tool_use_result: { status: "async_launched" } });
  const notify = (status) => send({ type: "system", subtype: "task_notification", task_id: task, tool_use_id: tool, status });
  agents.set(task, notify);
  const id = randomUUID();
  requests.set(id, ({ behavior }) => { log({ agent: command, behavior }); notify("completed"); });
  say("lancé");
  done();
  send({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "Bash", input: { command }, tool_use_id: `toolu_${randomUUID()}`, agent_id: task } });
}

/** One call to the engine's own MCP server, as Claude makes it. */
function callTool(name, input) {
  const [server] = Object.values(JSON.parse(option("--mcp-config")).mcpServers);
  const child = spawn(server.command, server.args, { stdio: ["pipe", "pipe", "inherit"] });
  const write = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  return new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const { id, result } = JSON.parse(line);
      if (id === 1) { write({ method: "notifications/initialized" }); write({ id: 2, method: "tools/call", params: { name, arguments: input } }); }
      if (id === 2) { child.stdin.end(); resolve({ text: result.content.map(({ text }) => text).join("\n"), isError: result.isError === true }); }
    });
    write({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "faux", version: "1" } } });
  });
}

function useTool(name, input) {
  if (!args.includes("--mcp-config")) { say("aucun outil"); return done(); }
  const call = () => callTool(name, input).then(({ text, isError }) => { log({ tool: name, isError, text }); say(text); done(); });
  const full = `mcp__${Object.keys(JSON.parse(option("--mcp-config")).mcpServers)[0]}__${name}`;
  if (mode === "bypassPermissions" || (option("--allowedTools") ?? "").split(",").includes(full)) return call();
  ask(full, input, ({ behavior }) => { if (behavior === "allow") call(); else { say("refusé"); done(); } });
}

function receive(message) {
  const read = () => { waitingToBeRead.delete(message.uuid); hear(message); };
  const delay = Number(process.env.FAKE_HEAR_MS ?? 0);
  if (delay === 0) read();
  else waitingToBeRead.set(message.uuid, setTimeout(read, delay));
}

function hear({ uuid, message }) {
  const text = message.content.filter(({ type }) => type === "text").map((block) => block.text).join("\n");
  const acknowledge = () => { if (args.includes("--replay-user-messages")) send({ type: "user", uuid, message, isReplay: true }); };
  if (seen.has(uuid)) return acknowledge();
  seen.add(uuid);
  log({ heard: text });
  if (working) { acknowledge(); return working(text); }
  keep({ type: "user", uuid, message, permissionMode: mode });
  send({ type: "system", subtype: "init", permissionMode: mode, mcp_servers: [{ name: "faux", status: "connected" }] });
  acknowledge();
  if (text === "crash") { process.stderr.write("panne simulée\n"); process.exit(3); }
  if (text.startsWith("run ")) return ask("Bash", { command: text.slice(4) }, ({ behavior }) => { say(behavior === "allow" ? "fait" : "refusé"); done(); });
  if (text.startsWith("limit ")) {
    const info = { status: "rejected", rateLimitType: "five_hour", resetsAt: Number(text.slice(6)), overageStatus: "rejected", unifiedWindows: { five_hour: { utilization: 1, resetsAt: Number(text.slice(6)) } } };
    send({ type: "rate_limit_event", rate_limit_info: info });
    send({ type: "assistant", uuid: randomUUID(), error: "rate_limit", message: { id: `msg_${randomUUID()}`, model: "<synthetic>", content: [{ type: "text", text: "You've hit your limit" }] } });
    return done({ is_error: true, api_error_status: 429, terminal_reason: "api_error", result: "You've hit your limit" });
  }
  if (text === "ask") return ask("AskUserQuestion", { questions: [{ header: "Couleur", question: "Laquelle ?", multiSelect: false, options: [{ label: "rouge", description: "" }, { label: "bleu", description: "" }] }] }, ({ updatedInput }) => { say(updatedInput.answers["Laquelle ?"]); done(); });
  if (text === "plan") return ask("ExitPlanMode", { plan: "1. Faire" }, ({ updatedPermissions }) => { if (!process.env.FAKE_STAYS_IN_PLAN) enterMode(updatedPermissions?.[0]?.mode); say(`mode ${updatedPermissions?.[0]?.mode}`); done(); });
  if (text === "mcp") return ask("mcp__mail__send_mail", { to: "tout-le-monde@exemple.fr", body: "un corps\nsur deux lignes" }, () => { say("envoyé"); done(); });
  const [, tool, toolInput] = /(?:^|\n)tool (\S+)(?: (.*))?$/.exec(text) ?? [];
  if (tool) return useTool(tool, JSON.parse(toolInput ?? "{}"));
  if (text.startsWith("background ")) return startShell(text.slice(11));
  if (text.startsWith("contexte ")) usedTokens = Number(text.slice(9));
  if (text === "/compact") usedTokens = 50;
  if (text.startsWith("agent ")) return startAgent(text.slice(6));
  if (text === "edit") {
    const toolId = `toolu_${randomUUID()}`;
    const input = { file_path: join(process.cwd(), "a.txt"), old_string: "un", new_string: "deux" };
    send({ type: "assistant", uuid: randomUUID(), message: { id: `msg_${randomUUID()}`, content: [{ type: "tool_use", id: toolId, name: "Edit", input }] } });
    send({ type: "user", uuid: randomUUID(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: "ok" }] }, tool_use_result: { filePath: input.file_path, structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-un", "+deux"] }] } });
  }
  if (text === "long") {
    working = (steer) => { working = null; say(steer === null ? "arrêté" : `entendu : ${steer}`); done(steer === null ? { is_error: true, subtype: "error_during_execution", terminal_reason: "aborted_streaming" } : {}); };
    return;
  }
  say(text);
  done();
}

function enterMode(next) {
  mode = next;
  send({ type: "system", subtype: "status", status: null, permissionMode: mode });
}

function control(id, request) {
  log({ control: request });
  if ((process.env.FAKE_REFUSE ?? "").split(",").includes(request.subtype)) return send({ type: "control_response", response: { subtype: "error", request_id: id, error: "refusé par Claude" } });
  if (request.subtype === "initialize") {
    return reply(id, {
      account: { email: "essai@exemple.fr", subscriptionType: "team" }, commands: [{ name: "compact", description: "Compacter", argumentHint: "" }],
      models: [{ value: "fake", displayName: "Faux", description: "Pour les tests", supportedEffortLevels: ["low", "high"], resolvedModel: "fake-model-1" }],
    });
  }
  if (request.subtype === "get_context_usage") return reply(id, { categories: [{ name: "Messages", tokens: usedTokens, kind: "used", color: "x" }], totalTokens: usedTokens, maxTokens: 1000, percentage: 12, isAutoCompactEnabled: true, autoCompactThreshold: 900 });
  if (request.subtype === "mcp_status") return reply(id, { mcpServers: serversStatus() });
  if (request.subtype === "mcp_toggle") toggleServer(request);
  if (request.subtype === "get_usage") return reply(id, { rate_limits: { five_hour: { utilization: 24, resets_at: "2027-01-01T00:00:00Z" } } });
  if (request.subtype === "set_permission_mode") enterMode(request.mode);
  if (request.subtype === "apply_flag_settings") effort = process.env.FAKE_EFFORT ?? request.settings.effortLevel ?? effort;
  if (request.subtype === "get_settings") return reply(id, { applied: { effort } });
  if (request.subtype === "cancel_async_message") {
    clearTimeout(waitingToBeRead.get(request.message_uuid));
    seen.add(request.message_uuid);
    return reply(id, { cancelled: waitingToBeRead.delete(request.message_uuid) });
  }
  if (request.subtype === "generate_session_title") return reply(id, { title: `Titre : ${request.description}` });
  if (request.subtype === "rewind_files") return reply(id, { canRewind: true });
  reply(id, {});
  if (request.subtype === "stop_task") agents.get(request.task_id)("stopped");
  if (request.subtype === "interrupt" && working) working(null);
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "user") receive(message);
  if (message.type === "control_request") control(message.request_id, message.request);
  if (message.type === "control_response") requests.get(message.response.request_id)?.(message.response.response);
}).on("close", () => setTimeout(() => process.exit(0), Number(process.env.FAKE_LEAVE_MS ?? 0)));
