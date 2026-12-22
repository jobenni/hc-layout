// How live agents and tasks go together: which task an agent works on (its session, else its
// terminal), and the tasks « Lier » offers. Plain values in and out.

import { bareTerminal, machineOfAgent } from "./cockpit-model.js";

/** A task across machines: its machine key ("" here) and its id, unique per machine only. */
export const taskKey = (machineKey, id) => `${machineKey}|${id}`;

export function splitTaskKey(key) {
  const bar = key.lastIndexOf("|");
  return { machine: key.slice(0, bar), id: Number(key.slice(bar + 1)) };
}

/** { [machineKey]: tasks } from shared("benni.machines.tasks"). */
export const tasksByMachine = (cache) =>
  Object.fromEntries(Object.entries(cache ?? {}).map(([machine, entry]) => [machine, Array.isArray(entry?.tasks) ? entry.tasks : []]));

const SESSION_FLAGS = new Set(["--session-id", "--resume"]);

/** The session id after `--session-id` or `--resume` in a terminal's argv, else null (as when another option follows the flag). */
export function sessionOfArgv(argv) {
  if (!Array.isArray(argv)) return null;
  const flag = argv.findIndex((arg) => SESSION_FLAGS.has(arg));
  const sessionId = flag === -1 ? null : argv[flag + 1];
  return typeof sessionId === "string" && sessionId !== "" && !sessionId.startsWith("-") ? sessionId : null;
}

/**
 * linkAgents' agents, from agents() entries: each one's machine (from spaces()), its Claude session
 * and that session's name. The session is the one its terminal was started on (`--session-id` or
 * `--resume` in terminals()' argv), which /clear leaves its task's; else the one Claude Code says
 * runs there (`sessions`: shared(SESSIONS_KEY), claude-sessions.js), which also gives the name.
 */
export function linkInputs(agents, { spaces, terminals, sessions = {} }) {
  const spaceMachines = new Map(spaces.map((space) => [space.id, space.machine ?? null]));
  const argvOf = new Map(terminals.map((terminal) => [terminal.address, terminal.argv]));
  return agents.map((agent) => {
    const machine = machineOfAgent(agent, spaceMachines);
    const terminal = bareTerminal(machine, agent.address);
    const running = sessions[machine ?? ""]?.[terminal] ?? null;
    const sessionId = sessionOfArgv(argvOf.get(agent.address)) ?? running?.sessionId ?? null;
    return { address: agent.address, machine: machine ?? "", sessionId, sessionName: running?.name ?? null, terminal };
  });
}

/**
 * agents: [{ address, machine (key), sessionId, terminal (bare) }]. tasksByMachine: { [machineKey]:
 * tasks }. A task holding the agent's session is its task, and so is one with no session yet whose
 * launch started Claude on it (`launchSessionId`, a Claude that showed after the launch stopped
 * waiting: `adopt`). Failing that, a running task of its terminal is too when the task has no
 * session (`adopt` when the agent has one: the worker writes it; an agent with none, another
 * program than Claude, stays linked by its terminal). Returns { byAgent: { [address]: { key, adopt } },
 * byTask: { [key]: address } }, each task with one agent at most.
 */
export function linkAgents(agents, tasksByMachine) {
  const byAgent = {};
  const byTask = {};
  const link = (agent, task, adopt) => {
    const key = taskKey(agent.machine, task.id);
    byAgent[agent.address] = { key, adopt };
    byTask[key] = agent.address;
  };
  const free = (agent, task) => !byTask[taskKey(agent.machine, task.id)];
  const waiting = [];
  for (const agent of agents) {
    const tasks = tasksByMachine[agent.machine] ?? [];
    const own = agent.sessionId ? tasks.find((task) => task.sessionId === agent.sessionId && free(agent, task)) : null;
    const launched = own || !agent.sessionId ? null
      : tasks.find((task) => !task.sessionId && task.launchSessionId === agent.sessionId && free(agent, task));
    if (own) link(agent, own, false);
    else if (launched) link(agent, launched, true);
    else waiting.push(agent);
  }
  for (const agent of waiting) {
    const tasks = tasksByMachine[agent.machine] ?? [];
    const ofTerminal = tasks.find((task) => task.status === "running" && !task.sessionId && task.terminal && task.terminal === agent.terminal && free(agent, task));
    if (ofTerminal) link(agent, ofTerminal, Boolean(agent.sessionId));
  }
  return { byAgent, byTask };
}

const LINKABLE = new Set(["running", "paused", "todo", "idea"]);
const plain = (text) => String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * What « Lier » offers on one machine: its tasks in progress without a live agent, paused, to do or
 * ideas, most recently changed first, keeping those whose id or title holds every word of `query`.
 * linkedKeys: taskKeys that have a live agent.
 */
export function linkCandidates(machineKey, tasks, linkedKeys, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return tasks
    .filter((task) => LINKABLE.has(task.status) && !linkedKeys.has(taskKey(machineKey, task.id)))
    .filter((task) => words.every((word) => plain(`${task.id} ${task.title}`).includes(word)))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
