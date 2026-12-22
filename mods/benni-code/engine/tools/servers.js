// The programs that listen on this Mac from a project's folder: its dev servers.

import { basename } from "node:path";
import { homedir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { run } from "../run.js";

const LOCAL_HOSTS = new Set(["*", "127.0.0.1", "localhost", "[::1]", "[::]", "0.0.0.0"]);
const AGENT_PROGRAM = /(^|\/)(claude|codex|opencode|cursor-agent|gemini)$|\/\.?claude\/(versions|remote)\//;
const STOP_WAIT_MS = 3000;
const STOP_CHECK_MS = 100;
// lsof closes every descriptor up to the limit it inherits, which Node raises: seconds of nothing.
export const lsof = (args) => run("/bin/sh", ["-c", 'ulimit -n 256; exec lsof "$@"', "lsof", ...args], { okCodes: [0, 1], timeout: 10000 });

/** `lsof -F pcn` output → one listener per process and port. */
export function parseListeners(output) {
  const listeners = new Map();
  let pid = null;
  let program = "";
  for (const line of output.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") pid = Number(value);
    if (line[0] === "c") program = value;
    if (line[0] !== "n") continue;
    const colon = value.lastIndexOf(":");
    const port = Number(value.slice(colon + 1));
    if (LOCAL_HOSTS.has(value.slice(0, colon)) && port > 0) listeners.set(`${pid}:${port}`, { pid, port, program });
  }
  return [...listeners.values()];
}

export function parseFolders(output) {
  const folders = new Map();
  let pid = null;
  for (const line of output.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    if (line[0] === "n") folders.set(pid, line.slice(1));
  }
  return folders;
}

/** Only two variables are kept of an environment that may hold secrets. */
export function parseOrigins(output) {
  const origins = new Map();
  for (const line of output.split("\n")) {
    const pid = Number(/^\s*(\d+)/.exec(line)?.[1]);
    if (!pid) continue;
    origins.set(pid, {
      thread: /\sCLAUDE_CODE_SESSION_ID=([0-9a-f-]{36})(?=\s|$)/.exec(line)?.[1] ?? null,
      terminal: /\sHC_TERMINAL_ID=(\S+)/.exec(line)?.[1] ?? null,
    });
  }
  return origins;
}

const parseExecutables = (output) => new Map(output.split("\n").map((line) => /^\s*(\d+)\s+(.+)$/.exec(line)).filter(Boolean).map(([, pid, path]) => [Number(pid), path.trim()]));

export const holds = (folder, path) => path === folder || path.startsWith(`${folder}/`);

/** The deepest known folder that holds `path`. The home folder holds everything: it names no project. */
export function placeOf(path, places) {
  const holding = places.filter(({ folder }) => folder !== homedir() && folder !== "/" && holds(folder, path));
  return holding.sort((a, b) => b.folder.length - a.folder.length)[0] ?? null;
}

/** places: [{ folder, project }], project checkouts and thread worktrees. `folder` narrows to one of them. */
export async function devServers({ places, folder = null }) {
  const listeners = parseListeners(await lsof(["-iTCP", "-sTCP:LISTEN", "-P", "-n", "-F", "pcn"])).filter(({ pid }) => pid !== process.pid);
  if (listeners.length === 0) return [];
  const pids = [...new Set(listeners.map(({ pid }) => pid))].join(",");
  const [folders, origins, executables] = await Promise.all([
    lsof(["-a", "-d", "cwd", "-p", pids, "-F", "pn"]).then(parseFolders),
    run("ps", ["-Eww", "-o", "pid=,command=", "-p", pids], { okCodes: [0, 1] }).then(parseOrigins),
    run("ps", ["-ww", "-o", "pid=,comm=", "-p", pids], { okCodes: [0, 1] }).then(parseExecutables),
  ]);
  return listeners.flatMap(({ pid, port, program }) => {
    const executable = executables.get(pid) ?? program;
    const runsIn = folders.get(pid);
    const place = runsIn && placeOf(runsIn, places);
    if (!place || AGENT_PROGRAM.test(executable) || (folder && !holds(folder, runsIn))) return [];
    return [{ port, pid, url: `http://localhost:${port}`, program: basename(executable), folder: runsIn, project: place.project, ...(origins.get(pid) ?? { thread: null, terminal: null }) }];
  }).sort((a, b) => a.port - b.port);
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/** Asks a listed server to end. `stopped` is false when it is still there after three seconds. */
export async function stopServer({ pid, port, places }) {
  if (!(await devServers({ places })).some((server) => server.pid === pid && server.port === port)) throw new Error(`Plus aucun serveur de projet sur le port ${port}`);
  process.kill(pid, "SIGTERM");
  for (let waited = 0; waited < STOP_WAIT_MS && isAlive(pid); waited += STOP_CHECK_MS) await pause(STOP_CHECK_MS);
  return { stopped: !isAlive(pid) };
}
