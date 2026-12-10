// How live agents and tasks go together: which task an agent works on (its session, else its
// terminal after /clear), the tab name and task title that follow the agent's own title, and the
// tasks « Lier » offers. Plain values in and out.

import { bareTerminal } from "./cockpit-model.js";

/** A task across machines: its machine key ("" here) and its id, unique per machine only. */
export const taskKey = (machineKey, id) => `${machineKey}|${id}`;

export function splitTaskKey(key) {
  const bar = key.lastIndexOf("|");
  return { machine: key.slice(0, bar), id: Number(key.slice(bar + 1)) };
}

/** { [machineKey]: tasks } from shared("benni.machines.tasks"). */
export const tasksByMachine = (cache) =>
  Object.fromEntries(Object.entries(cache ?? {}).map(([machine, entry]) => [machine, Array.isArray(entry?.tasks) ? entry.tasks : []]));

/** linkAgents' agents, from agents() entries and the worker's model (shared "benni.cockpit.agents"). */
export function linkInputs(agents, model) {
  return agents.filter((agent) => model[agent.address]).map((agent) => {
    const { machine = "", sessionId = null, bindingSource = null } = model[agent.address];
    return { address: agent.address, machine, sessionId, terminal: bareTerminal(machine || null, agent.address), bindingSource };
  });
}

const CHANGED_SESSION_SOURCES = new Set(["clear", "resume"]);

/**
 * agents: [{ address, machine (key), sessionId, terminal (bare), bindingSource }].
 * tasksByMachine: { [machineKey]: tasks }. A task (not closed) holding the agent's session is its
 * task, and so is one with no session yet whose launch started Claude on it (`launchSessionId`, a
 * Claude that showed after the launch stopped waiting: `adopt`). Failing that, a running task of its terminal is too when the task has no session (`adopt`
 * when the agent has one: the worker writes it; an agent with none, another program than Claude,
 * stays linked by its terminal) or when /clear or a resume started another one there
 * (`sessionChanged`: the « Relier » chip). Returns { byAgent: { [address]: { key, sessionChanged,
 * adopt } }, byTask: { [key]: address } }, each task with one agent at most.
 */
export function linkAgents(agents, tasksByMachine) {
  const byAgent = {};
  const byTask = {};
  const link = (agent, task, fields) => {
    const key = taskKey(agent.machine, task.id);
    byAgent[agent.address] = { key, sessionChanged: false, adopt: false, ...fields };
    byTask[key] = agent.address;
  };
  const free = (agent, task) => !byTask[taskKey(agent.machine, task.id)];
  const waiting = [];
  for (const agent of agents) {
    const tasks = tasksByMachine[agent.machine] ?? [];
    const own = agent.sessionId ? tasks.find((task) => task.status !== "closed" && task.sessionId === agent.sessionId && free(agent, task)) : null;
    const launched = own || !agent.sessionId ? null
      : tasks.find((task) => task.status !== "closed" && !task.sessionId && task.launchSessionId === agent.sessionId && free(agent, task));
    if (own) link(agent, own, {});
    else if (launched) link(agent, launched, { adopt: true });
    else waiting.push(agent);
  }
  for (const agent of waiting) {
    const tasks = tasksByMachine[agent.machine] ?? [];
    const ofTerminal = tasks.find((task) => task.status === "running" && task.terminal && task.terminal === agent.terminal && free(agent, task));
    if (!ofTerminal) continue;
    if (!ofTerminal.sessionId) link(agent, ofTerminal, { adopt: Boolean(agent.sessionId) });
    else if (!agent.sessionId) continue;
    else if (CHANGED_SESSION_SOURCES.has(agent.bindingSource)) link(agent, ofTerminal, { sessionChanged: true });
  }
  return { byAgent, byTask };
}

/** The tab's new name « <id> · <titre> », or null: a tab someone named otherwise keeps its name. */
export function tabNameFor(tab, taskId, title) {
  const prefix = `${taskId} · `;
  if (tab.named && !tab.name.startsWith(prefix)) return null;
  const name = prefix + title;
  return tab.name === name ? null : name;
}

/** The title a linked task takes from its agent's titles file, or null when it already has it. */
export const titleToFollow = (task, contractTitle) => (contractTitle && contractTitle !== task.title ? contractTitle : null);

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
