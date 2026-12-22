// An engine of its own for a test: a home folder, a git repository, a fake Claude.

import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("../../mods/benni-code/engine/server.js", import.meta.url));
const FAKE_CLAUDE = fileURLToPath(new URL("./engine-fake-claude.js", import.meta.url));
const WAIT_MS = 20000;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function until(test, what = String(test)) {
  const from = Date.now();
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() - from > WAIT_MS) throw new Error(`Rien vu venir : ${what}`);
    await pause(15);
  }
}

export class EngineUnderTest {
  constructor() {
    this.root = realpathSync(mkdtempSync(join(tmpdir(), "bn-")));
    this.home = join(this.root, "h");
    this.state = join(this.root, "s");
    this.configDir = join(this.home, ".claude");
    this.repository = join(this.root, "depot");
    this.socket = join(this.state, "engine.sock");
    this.log = join(this.root, "claude.log");
    mkdirSync(join(this.configDir, "projects"), { recursive: true });
    mkdirSync(this.repository);
    writeFileSync(this.log, "");
    this.git("init", "-q", "-b", "main");
    this.git("config", "user.email", "essai@exemple.fr");
    this.git("config", "user.name", "Essai");
    writeFileSync(join(this.repository, "a.txt"), "un\n");
    this.git("add", ".");
    this.git("commit", "-qm", "premier");
    this.trustInClaude(this.repository);
  }

  /** The person said yes to it in Claude Code. */
  trustInClaude(folder, more = {}) {
    const path = join(this.configDir, ".claude.json");
    const file = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    writeFileSync(path, JSON.stringify({ ...file, projects: { ...file.projects, [folder]: { ...file.projects?.[folder], hasTrustDialogAccepted: true, ...more } } }));
  }

  git(...args) {
    return execFileSync("git", args, { cwd: this.repository, encoding: "utf8" });
  }

  spawn(env = {}) {
    chmodSync(FAKE_CLAUDE, 0o755);
    return spawn(process.execPath, [SERVER], { env: { ...process.env, HOME: this.home, BENNI_ENGINE_HOME: this.state, BENNI_ENGINE_CLAUDE: FAKE_CLAUDE, FAKE_CLAUDE_LOG: this.log, ...env }, stdio: ["ignore", "ignore", "pipe"] });
  }

  async start(env) {
    this.process = this.spawn(env);
    this.stderr = "";
    this.process.stderr.on("data", (chunk) => { this.stderr += chunk; });
    await until(() => existsSync(this.socket) && this.rpc("engine.about").catch(() => null), "le moteur répond");
    return this;
  }

  async stop(signal = "SIGTERM") {
    if (!this.process || this.process.exitCode !== null || this.process.signalCode !== null) return;
    const left = new Promise((resolve) => { this.process.once("exit", resolve); });
    this.process.kill(signal);
    await left;
  }

  async end() {
    await this.stop();
    rmSync(this.root, { recursive: true, force: true });
  }

  /** The engine's key, as a view sends it. */
  get key() {
    const [name, value] = readFileSync(join(this.state, "engine-key"), "utf8").trim().split(": ");
    return { [name]: value };
  }

  post(path, body, { raw = false, headers = this.key } = {}) {
    return new Promise((resolve, reject) => {
      const outgoing = request({ socketPath: this.socket, path, method: "POST", headers }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { text += chunk; });
        response.on("end", () => { try { resolve(JSON.parse(text)); } catch (error) { reject(error); } });
      });
      outgoing.on("error", reject);
      outgoing.end(raw ? body : JSON.stringify(body));
    });
  }

  async rpc(method, params = {}) {
    const { ok, result, error } = await this.post(`/rpc/${method}`, params);
    if (!ok) throw new Error(error);
    return result;
  }

  async topic(name) {
    return (await this.post("/sync", { epoch: null, topics: { [name]: 0 } })).topics[name];
  }

  async thread(id) {
    return (await this.topic(`thread:${id}`)).value;
  }

  shell() {
    return this.topic("shell").then(({ value }) => value);
  }

  threadWhere(id, test) {
    return until(async () => { const thread = await this.thread(id); return thread && test(thread) ? thread : null; }, String(test));
  }

  afterTurns(id, turns) {
    return this.threadWhere(id, ({ summary, totals }) => totals.turns >= turns && !["starting", "working", "waiting"].includes(summary.status.kind));
  }

  async create(text, more = {}) {
    const project = await this.rpc("project.add", { folder: this.repository });
    return (await this.rpc("thread.create", { project: project.id, text, workspace: { in: "checkout" }, ...more })).id;
  }

  claudeCalls() {
    return readFileSync(this.log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  }

  /** A session Claude Code left behind, or is still writing. */
  writeSession(id, lines, { folder = this.repository } = {}) {
    const where = join(this.configDir, "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(where, { recursive: true });
    const path = join(where, `${id}.jsonl`);
    appendFileSync(path, lines.map((line) => `${JSON.stringify({ sessionId: id, cwd: folder, timestamp: new Date().toISOString(), ...line })}\n`).join(""));
    return path;
  }
}

export const said = ({ order, items }) => order.map((id) => items.find((item) => item.id === id)).filter(({ kind }) => ["user", "assistant", "notice"].includes(kind)).map((item) => item.markdown ?? item.text);
