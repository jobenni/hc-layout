// The engine: one Node process per state folder, behind HTTP on a private Unix socket (protocol.d.ts).
//
// ── What a group of methods (engine/rpc/<group>.js) codes against ──────────────────────────────
//
//   export const methods = (engine) => ({ "<group>.<name>": async (params) => result });
//     Called once at start. Throw an Error with a French message: the view gets { ok: false, error }.
//
//   engine.registerTopic(name, { read, open })     an extra /sync topic
//     name "usage" is one topic; a name that ends with ":" ("diff:") is a family, "diff:/a/folder".
//     read(key, since) → the value. `key` is what follows the ":" ("" for a plain topic), `since` the
//                        revision the view already has (0: it has nothing).
//     open(key)        → optional, awaited before the revision is taken: load what read() needs.
//   engine.topics.moved("usage")                    its value changed: wakes the views that hold it
//   engine.topics.isWatched("usage")                a view holds it, or did a few seconds ago: poll only then
//
//   engine.projects.list() → Project[]              engine.projects.get(id) → Project, throws if unknown
//   engine.projects.folderOf(folder) → { project: Project, worktree: boolean }   a promise
//   engine.settings.value → Settings                engine.settings.change(partial)
//
//   engine.threads.list({ archived }) → ThreadSummary[]    every known thread, newest first
//   engine.threads.summary(id) → ThreadSummary, throws if unknown
//   engine.threads.create(params) → { id }          params of thread.create; a promise
//   engine.threads.send(params)                     params of thread.send; a promise
//   engine.threads.knowPullRequest({ folder, branch }, ref | null)   shown on that checkout's threads
//   engine.threads.on("finished", (id) => …)        a turn driven from here ended, nothing queued after it
//   engine.sessions.byId → Map<id, { path, configDir, folder, … }>   Claude's transcripts, read only
//   engine.trust.place({ folder, configDir }) → where a Claude may start (claude.js); throws until the person trusts it
//   engine.accounts.list() → AccountUsage[]         last known limits, one per config folder
//
//   engine.pullRounds.readPullRequests([{ project, folder, branch }])   learns the state of these branches' pull requests
//   onBeat(engine, where, everyMs, work) of ./beats.js   a round of yours, once no rival engine can do it too
//
//   engine.problem(error, where)                    logs to engine.log, never throws
//   engine.onStop(async () => …)                    end your own processes and timers
//   Files of your own: statePath("<group>", …), readJson, writeJson from ./files.js.

import { appendFile, chmod, mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import { createServer, request } from "node:http";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { STATE_FOLDER, statePath } from "./files.js";
import { Topics } from "./topics.js";
import { SessionIndex, configDirs } from "./sessions.js";
import { Projects } from "./projects.js";
import { Accounts } from "./accounts.js";
import { SettingsStore } from "./settings.js";
import { Threads } from "./threads.js";
import { PullRounds } from "./pull-rounds.js";
import { forgeOf } from "./forge/forge.js";
import { onBeat } from "./beats.js";
import { ProjectActions } from "./project-actions.js";
import { KeepAwake } from "./keep-awake.js";
import { FetchRounds } from "./fetch-rounds.js";
import { FolderTrust } from "./trust.js";
import { doorkeeper } from "./socket-key.js";
import { AgentTools } from "./agent-tools/agent-tools.js";

const SOCKET = "engine.sock";
const RPC_FOLDER = join(dirname(fileURLToPath(import.meta.url)), "rpc");
const BODY_MAX = 64 * 1024 * 1024;
const SOCKET_CHECK_MS = 10000;
const RACE_MS = 250;
const LOG_MAX = 2 * 1024 * 1024;
const WAKES_EVERY_MS = Number(process.env.BENNI_ENGINE_BEAT_MS ?? 10000);
const PULL_REQUESTS_EVERY_MS = 5 * 60 * 1000;

async function problem(error, where = "engine") {
  const line = `${new Date().toISOString()} ${where}: ${error?.stack ?? error}\n`;
  process.stderr.write(line);
  try {
    const size = (await stat(statePath("engine.log")).catch(() => null))?.size ?? 0;
    if (size < LOG_MAX) await appendFile(statePath("engine.log"), line, { mode: 0o600 });
  } catch {
    // The log itself is unwritable: stderr has the line.
  }
}

async function createEngine() {
  const dirs = await configDirs();
  const readers = new Map();
  const readerOf = (topic) => {
    if (readers.has(topic)) return { ...readers.get(topic), key: "" };
    const family = topic.slice(0, topic.indexOf(":") + 1);
    if (family && readers.has(family)) return { ...readers.get(family), key: topic.slice(family.length) };
    throw new Error(`Sujet inconnu : ${topic}`);
  };
  const topics = new Topics({
    open: async (topic) => { const { open, key } = readerOf(topic); await open?.(key); },
    read: async (topic, since) => { const { read, key } = readerOf(topic); return read(key, since); },
  });
  const stopping = [];
  const engine = {
    topics,
    problem,
    sessions: new SessionIndex(dirs),
    settings: new SettingsStore(),
    projects: new Projects(),
    accounts: new Accounts(dirs),
    registerTopic: (name, reader) => { readers.set(name, reader); },
    onStop: (stop) => { stopping.push(stop); },
    stop: () => Promise.allSettled(stopping.map(async (stop) => stop())),
  };
  engine.trust = new FolderTrust({ laidOutAs: (folder) => engine.projects.laidOutAs(folder) });
  engine.threads = new Threads(engine);
  engine.agentTools = new AgentTools(engine, { socketPath: statePath(SOCKET) });
  engine.pullRounds = new PullRounds({ threads: engine.threads, projects: engine.projects, forge: () => forgeOf(engine), problem });
  onBeat(engine, "wakes", WAKES_EVERY_MS, async () => { await engine.threads.limits.tick(); await engine.threads.compactions.tick(); await engine.threads.watches.tick(); });
  onBeat(engine, "pull requests", PULL_REQUESTS_EVERY_MS, async () => { await engine.threads.upToDate; await engine.pullRounds.round(); });
  engine.actions = new ProjectActions({
    projects: engine.projects, threads: engine.threads, trust: engine.trust, problem, note: (thread, line) => engine.threads.note(thread, line),
    terminals: { startScript: (which) => engine.terminals.startScript(which), endScripts: (...which) => engine.terminals.endScripts(...which) },
  });
  const awake = new KeepAwake({ problem, isNeeded: () => engine.settings.value.keepAwake && engine.threads.hasOneAtWork });
  const fetches = new FetchRounds({ threads: engine.threads, projects: engine.projects, settings: engine.settings });
  onBeat(engine, "keep awake", WAKES_EVERY_MS, async () => awake.tick());
  onBeat(engine, "git fetch", WAKES_EVERY_MS, () => fetches.tick());
  engine.onStop(() => { awake.stop(); engine.actions.stop(); });
  engine.registerTopic("shell", { open: () => engine.threads.ready, read: () => engine.threads.shell() });
  engine.registerTopic("thread:", { open: (id) => engine.threads.open(id), read: (id, since) => engine.threads.detail(id, since) });
  engine.onStop(() => engine.threads.stop());
  return engine;
}

async function loadMethods(engine) {
  const methods = {
    "engine.about": async () => ({ pid: process.pid, epoch: engine.topics.epoch, node: process.version }),
    "engine.stop": async () => { setTimeout(50).then(() => process.kill(process.pid, "SIGTERM")); return null; },
  };
  const files = (await readdir(RPC_FOLDER)).filter((name) => name.endsWith(".js"));
  for (const name of files) {
    try {
      Object.assign(methods, (await import(pathToFileURL(join(RPC_FOLDER, name)))).methods(engine));
    } catch (error) {
      await problem(error, `rpc/${name}`);
    }
  }
  engine.methods = methods;
  return methods;
}

function readBody(incoming) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    incoming.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_MAX) { incoming.destroy(); return reject(new Error("Requête trop grande")); }
      chunks.push(chunk);
    });
    incoming.on("error", reject);
    incoming.on("end", () => {
      try {
        resolve(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {});
      } catch {
        reject(new Error("Requête illisible : JSON attendu"));
      }
    });
  });
}

function reply(outgoing, status, value) {
  if (outgoing.destroyed) return;
  const body = JSON.stringify(value);
  outgoing.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  outgoing.end(body);
}

/** Whether an engine is there, asked before any key exists. */
const OPEN_TO_ALL = "/rpc/engine.about";

function serve(engine, methods, checkCaller) {
  return createServer(async (incoming, outgoing) => {
    const path = incoming.url.split("?")[0];
    const gone = new AbortController();
    outgoing.on("close", () => gone.abort());
    try {
      if (incoming.method !== "POST") return reply(outgoing, 405, { ok: false, error: "POST attendu" });
      const body = await readBody(incoming);
      // An agent's own server shows its thread's pass instead.
      if (path !== OPEN_TO_ALL && !path.startsWith("/agent/")) checkCaller(incoming.headers);
      if (path === "/sync") return reply(outgoing, 200, await engine.topics.sync(body, gone.signal));
      if (path.startsWith("/agent/")) return reply(outgoing, 200, { ok: true, result: await engine.agentTools.call(incoming.headers.authorization, decodeURIComponent(path.slice(7)), body, gone.signal) });
      const name = path.startsWith("/rpc/") ? path.slice(5) : null;
      if (!name || !Object.hasOwn(methods, name)) return reply(outgoing, 404, { ok: false, error: `Méthode inconnue : ${name ?? path}` });
      reply(outgoing, 200, { ok: true, result: (await methods[name](body)) ?? null });
    } catch (error) {
      reply(outgoing, 200, { ok: false, error: error?.message ?? String(error) });
      if (!(error instanceof Error) || error instanceof TypeError || error instanceof ReferenceError) problem(error, path);
    }
  });
}

/** Whether an engine already answers on the socket. */
function answers() {
  return new Promise((resolve) => {
    const probe = request({ socketPath: SOCKET, path: "/rpc/engine.about", method: "POST", timeout: 3000 }, (response) => { response.resume(); resolve(true); });
    probe.on("error", () => resolve(false));
    probe.on("timeout", () => { probe.destroy(); resolve(true); });
    probe.end("{}");
  });
}

/** Bound under a name of its own, then renamed: of two engines, the last to rename owns the socket and both can tell. */
async function listen(server) {
  const own = `engine-${process.pid}.sock`;
  await unlink(own).catch(() => {});
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(own, resolve); });
  await chmod(own, 0o600);
  const { ino } = await stat(own);
  await rename(own, SOCKET);
  return ino;
}

async function main() {
  await mkdir(STATE_FOLDER, { recursive: true, mode: 0o700 });
  await chmod(STATE_FOLDER, 0o700);
  // A Unix socket's path holds 104 bytes at most: named from its own folder, it always fits.
  process.chdir(STATE_FOLDER);
  if (await answers()) { console.log("Un moteur tourne déjà."); process.exit(0); }
  process.on("uncaughtException", (error) => problem(error, "uncaught"));
  process.on("unhandledRejection", (error) => problem(error, "unhandled"));
  const engine = await createEngine();
  const server = serve(engine, await loadMethods(engine), await doorkeeper());
  const socket = await listen(server);
  // Two engines started together both see no socket: the one whose socket was renamed over leaves.
  const isReplaced = async () => (await stat(SOCKET).catch(() => null))?.ino !== socket;
  await setTimeout(RACE_MS);
  if (await isReplaced()) process.exit(0);
  engine.agentTools.passes.forgetOld();
  const leave = async () => {
    server.close();
    server.closeAllConnections();
    await engine.stop();
    process.exit(0);
  };
  setInterval(async () => {
    if (!await isReplaced()) return;
    await engine.stop();
    process.exit(0);
  }, SOCKET_CHECK_MS).unref();
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(signal, leave);
  console.log(`Moteur prêt : ${statePath(SOCKET)}`);
  engine.threads.start().catch((error) => problem(error, "threads"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
