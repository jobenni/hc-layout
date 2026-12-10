// What the worker publishes from the live agents and their machines' contracts: the per-agent model
// (shared "benni.cockpit.agents"), the tab bar's signal ("benni.cockpit.signal") and the question
// toasts' texts. Plain values in and out.

import { askKey } from "./ask-notices.js";

const MAX_STEP_ITEMS = 50;
const MAX_ASK_CHARACTERS = 2000;

/** An agent's terminal id on its own machine: the app's address without the `machine/` prefix. */
export const bareTerminal = (machine, address) => (machine && address.startsWith(`${machine}/`) ? address.slice(machine.length + 1) : address);

/** spaceMachines: { space id -> its machine } from spaces(). */
export function machineOfAgent(agent, spaceMachines) {
  if (spaceMachines.has(agent.space)) return spaceMachines.get(agent.space) ?? null;
  const slash = agent.address.indexOf("/");
  return slash === -1 ? null : agent.address.slice(0, slash);
}

const cutAsk = (ask) => (ask === null ? null : [...ask].slice(0, MAX_ASK_CHARACTERS).join(""));
const sameLines = (a, b) => JSON.stringify(a?.lines) === JSON.stringify(b?.lines);

// askAt and reportAt: when the worker first saw that question or that report (files carry no times).
function agentEntry(machineKey, binding, contract, previous, now) {
  const sessionId = binding?.sessionId ?? null;
  const files = sessionId ? contract.files[sessionId] : null;
  const sameSession = previous?.sessionId === sessionId && sessionId !== null;
  const ask = cutAsk(files?.ask ?? null);
  const report = files?.report ?? null;
  return {
    machine: machineKey,
    sessionId,
    bindingSource: binding?.bindingSource ?? null,
    title: files?.title ?? null,
    steps: files?.steps ? { ...files.steps, items: files.steps.items.slice(0, MAX_STEP_ITEMS) } : null,
    report,
    reportAt: report === null ? null : sameSession && sameLines(previous.report, report) ? previous.reportAt ?? now : now,
    ask,
    askAt: ask === null ? null : sameSession && previous.ask ? previous.askAt ?? now : now,
    readError: files?.readError ?? null,
  };
}

const UNREAD_CONTRACT = { sessions: {}, files: {} };

/**
 * agents: agents() entries. machineOf(agent): its machine name, null here. contracts: { [machineKey]:
 * readMachineContract's result, or undefined when that machine has not been read }: its agents then
 * keep their previous entry. previous: the model published before. awayMachines: machine keys not
 * connected now, whose previous entries stay even when agents() does not list their agents, so their
 * question times survive a reconnection. Returns { [address]: entry }.
 */
export function buildAgentsModel(agents, { machineOf, contracts, previous = {}, now, awayMachines = new Set() }) {
  const model = {};
  for (const [address, entry] of Object.entries(previous)) {
    if (awayMachines.has(entry?.machine)) model[address] = entry;
  }
  for (const agent of agents) {
    const machine = machineOf(agent) ?? null;
    const machineKey = machine ?? "";
    const contract = contracts[machineKey];
    const before = previous[agent.address];
    if (!contract && before) model[agent.address] = before;
    else {
      const read = contract ?? UNREAD_CONTRACT;
      model[agent.address] = agentEntry(machineKey, read.sessions[bareTerminal(machine, agent.address)], read, before, now);
    }
  }
  return model;
}

const FICHES_TO_SEE = new Set(["ready", "failed"]);

/**
 * The tab bar's signal: agents waiting on Johan (a question or Herdr's blocked, counted once), and
 * the other things to see: `failedLaunches`, launches that failed with no dialog showing them, and
 * the fiches ready to review or not sent among the recording `chains` (recording.js chainsSignal),
 * which the signal also carries.
 */
export function signalOf(agents, model, { failedLaunches = 0, chains = [] } = {}) {
  const needsYou = agents.filter((agent) => agent.status === "blocked" || Boolean(model[agent.address]?.ask)).length;
  const fiches = chains.filter((chain) => FICHES_TO_SEE.has(chain.state)).length;
  return { needsYou, others: failedLaunches + fiches, chains };
}

/** What a toast calls an agent: its contract title, else its pane's name, its terminal's title, its program. */
const agentName = (agent, entry) => entry?.title || agent.pane_name || agent.title || agent.program?.name || "Agent";

/** { [askKey]: { name, ask, pane } } for the live agents with a question. */
export function askers(agents, model) {
  const byKey = {};
  for (const agent of agents) {
    const entry = model[agent.address];
    if (entry?.ask && entry.sessionId) byKey[askKey(entry.machine, entry.sessionId)] = { name: agentName(agent, entry), ask: entry.ask, pane: agent.pane };
  }
  return byKey;
}

/**
 * The notify() fields (plus `sound`) for one of nextToasts' toasts, or null when none of its
 * agents is still there. One question goes to its pane; several open the Cockpit.
 */
export function questionNotice(toast, byKey) {
  const asking = toast.keys.map((key) => byKey[key]).filter(Boolean);
  if (asking.length === 0) return null;
  if (asking.length === 1) {
    const [{ name, ask, pane }] = asking;
    return { title: `Question · ${name}`, body: ask.split("\n")[0], level: "error", action: { name: "pane.focus", args: { pane } }, sound: toast.sound };
  }
  return {
    title: `${asking.length} agents ont une question`,
    body: asking.map(({ name }) => name).join(" · "),
    level: "error",
    action: { name: "layout.show", args: { id: "cockpit" } },
    sound: toast.sound,
  };
}
