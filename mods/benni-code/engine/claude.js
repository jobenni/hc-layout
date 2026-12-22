// One running Claude: `claude -p` speaking stream-json both ways, as the Agent SDK drives it.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { isTrustedPlace } from "./trust.js";

const CONTROL_TIMEOUT_MS = 60000;
const STDERR_KEPT = 4000;
const LEAVE_MS = 3000;
export const CLAUDE_PROGRAM = process.env.BENNI_ENGINE_CLAUDE ?? "claude";
const FROM_ANOTHER_CLAUDE = /^(CLAUDE(CODE|_CODE_|_AGENT_SDK|_PID|_EFFORT)|AI_AGENT$|HC_TERMINAL_ID$)/;

export function claudeEnvironment(configDir, env = process.env) {
  // A Claude started from another Claude's shell would take its session for its own.
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !FROM_ANOTHER_CLAUDE.test(name)));
  return { ...clean, CLAUDE_CONFIG_DIR: configDir, CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: "true" };
}

export function claudeArguments({ sessionId, resume, fork, model, effort, permissionMode, resumeAt, fast, bare, rules, tools, silent, suggests, fallbackModel, heldBack = [] }) {
  const settings = {
    ...(heldBack.length > 0 ? { disabledMcpjsonServers: heldBack.map(({ name }) => name) } : {}), ...(fast ? { fastMode: true } : {}), ...(bare || silent ? { disableAllHooks: true } : {}),
  };
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--include-partial-messages", "--replay-user-messages", "--permission-prompt-tool", "stdio", "--allow-dangerously-skip-permissions",
    "--permission-mode", permissionMode,
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(fallbackModel && fallbackModel !== model ? ["--fallback-model", fallbackModel] : []),
    ...(suggests ? ["--prompt-suggestions", "true"] : []),
    ...(resume ? ["--resume", resume] : []),
    ...(resume && resumeAt ? ["--resume-session-at", resumeAt] : []),
    ...(fork ? ["--fork-session"] : []),
    // Once at most: of two, Claude only reads the last.
    ...(Object.keys(settings).length > 0 ? ["--settings", JSON.stringify(settings)] : []),
    ...(sessionId && (!resume || fork) ? ["--session-id", sessionId] : []),
    ...(tools ? ["--mcp-config", JSON.stringify({ mcpServers: tools.servers }), "--allowedTools", tools.allowed.join(",")] : []),
    ...(bare ? ["--strict-mcp-config", "--no-session-persistence"] : []),
    ...(silent ? ["--no-session-persistence"] : []),
    ...(rules ? ["--tools", "", "--setting-sources", "", "--system-prompt", rules] : []),
  ];
}

/**
 * tools: { servers: { [name]: { command, args } }, allowed: the tools Claude uses without asking }.
 * place: a TrustedPlace (trust.js), without which nothing starts.
 * bare: with none of the person's servers; silent: with them. Neither runs hooks nor leaves a session.
 * Events: message, request (id, request), request-cancelled (id), end (reason, null when it left as asked).
 */
export class Claude extends EventEmitter {
  constructor({ place, ...options }) {
    super();
    if (!isTrustedPlace(place)) throw new Error("Claude ne démarre que dans un dossier de confiance");
    const { folder, configDir, heldBack } = place;
    /** Settled once its process is gone and "end" was heard. */
    this.left = new Promise((resolve) => { this.hasLeft = resolve; });
    this.controls = new Map();
    this.stderr = "";
    this.child = spawn(CLAUDE_PROGRAM, claudeArguments({ ...options, heldBack }), { cwd: folder, env: claudeEnvironment(configDir), stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    let rest = "";
    this.child.stdout.on("data", (chunk) => {
      const lines = (rest + chunk).split("\n");
      rest = lines.pop();
      for (const line of lines) this.receiveLine(line);
    });
    this.child.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk).slice(-STDERR_KEPT); });
    this.child.stdin.on("error", () => {});
    this.child.once("error", (error) => this.end(error.message));
    this.child.once("close", (code) => this.end(code === 0 || this.stopping ? null : this.stderr.trim() || `Claude s'est arrêté (code ${code})`));
  }

  get pid() {
    return this.child.pid;
  }

  end(reason) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.killing);
    for (const { reject } of this.controls.values()) reject(new Error(reason ?? "Claude s'est arrêté"));
    this.controls.clear();
    this.emit("end", reason);
    this.hasLeft();
  }

  write(message) {
    if (this.ended || this.stopping) throw new Error("Claude ne tourne plus");
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  receiveLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      // Something other than Claude's stream (a hook, a shell profile) wrote on its output.
      return;
    }
    this.receive(message);
  }

  receive(message) {
    if (message.type === "control_response") {
      const { request_id: id, subtype, response, error } = message.response;
      const waiting = this.controls.get(id);
      this.controls.delete(id);
      return subtype === "success" ? waiting?.resolve(response) : waiting?.reject(new Error(error));
    }
    if (message.type === "control_request") return this.emit("request", message.request_id, message.request);
    if (message.type === "control_cancel_request") return this.emit("request-cancelled", message.request_id);
    this.emit("message", message);
  }

  control(request) {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      this.write({ type: "control_request", request_id: id, request });
      const timer = setTimeout(() => {
        this.controls.delete(id);
        reject(new Error(`Claude n'a pas répondu à ${request.subtype}`));
      }, CONTROL_TIMEOUT_MS);
      const settled = (settle) => (value) => { clearTimeout(timer); settle(value); };
      this.controls.set(id, { resolve: settled(resolve), reject: settled(reject) });
    });
  }

  answer(requestId, response) {
    this.write({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
  }

  refuse(requestId, error) {
    this.write({ type: "control_response", response: { subtype: "error", request_id: requestId, error } });
  }

  /** steer: read by the running turn at its next step, instead of after it. */
  say(content, uuid, { steer = false } = {}) {
    this.write({ type: "user", uuid, session_id: "", parent_tool_use_id: null, ...(steer ? { priority: "next" } : {}), message: { role: "user", content } });
  }

  /** Lets it finish writing its transcript, then insists. atOnce: before it reads what it was just told. */
  stop({ atOnce = false } = {}) {
    if (this.stopping || this.ended) return;
    this.stopping = true;
    this.child.stdin.end();
    const insist = () => {
      this.child.kill();
      this.killing = setTimeout(() => this.child.kill("SIGKILL"), LEAVE_MS);
    };
    if (atOnce) insist();
    else this.killing = setTimeout(insist, LEAVE_MS);
  }
}
