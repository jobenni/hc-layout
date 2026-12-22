// Where an agent runs and what the worker publishes for the tab bar ("benni.cockpit.signal").
// Plain values in and out.

/** An agent's terminal id on its own machine: the app's address without the `machine/` prefix. */
export const bareTerminal = (machine, address) => (machine && address.startsWith(`${machine}/`) ? address.slice(machine.length + 1) : address);

/** spaceMachines: { space id -> its machine } from spaces(). */
export function machineOfAgent(agent, spaceMachines) {
  if (spaceMachines.has(agent.space)) return spaceMachines.get(agent.space) ?? null;
  const slash = agent.address.indexOf("/");
  return slash === -1 ? null : agent.address.slice(0, slash);
}

const FICHES_TO_SEE = new Set(["ready", "failed"]);

/**
 * The tab bar's signal: agents waiting on Johan (Herdr's blocked), and the other things to see:
 * `failedLaunches`, launches that failed with no dialog showing them, and the fiches ready to
 * review or not sent among the recording `chains` (recording.js chainsSignal), which the signal
 * also carries.
 */
export function signalOf(agents, { failedLaunches = 0, chains = [] } = {}) {
  const needsYou = agents.filter((agent) => agent.status === "blocked").length;
  const fiches = chains.filter((chain) => FICHES_TO_SEE.has(chain.state)).length;
  return { needsYou, others: failedLaunches + fiches, chains };
}
