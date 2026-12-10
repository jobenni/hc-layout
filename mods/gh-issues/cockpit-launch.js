// How the Issues panel hands its launches to benni-cockpit (which owns them) and finds them again:
// the target its launch dialog reads, and the agent of the Cockpit task on a session's branch.
// Plain values in and out; the task cache is benni-cockpit's shared("benni.machines.tasks").

/** shared("benni.cockpit.launchTarget") for an issue: the Cockpit's dialog opens prefilled with it. */
export function issueLaunchTarget(issue, { machine, repoMain, prompt }) {
  return { issue: { url: issue.url, number: issue.number, title: issue.title, machine: machine ?? "", repo: repoMain, prompt } };
}

const SESSION_FLAGS = new Set(["--session-id", "--resume"]);

const runsSession = (terminal, sessionId) => terminal.state === "live" && Array.isArray(terminal.argv)
  && terminal.argv.some((arg, index) => SESSION_FLAGS.has(arg) && terminal.argv[index + 1] === sessionId);

/**
 * The live agent (an agents() entry) of the Cockpit task, not closed, on `branch` on that machine
 * (null: this computer): the agent of its terminal, else the terminal started with its session.
 * Null when there is none.
 */
export function sessionAgent(tasksCache, machine, branch, agents, terminals) {
  const machineKey = machine ?? "";
  const tasks = tasksCache?.[machineKey]?.tasks ?? [];
  const appAddress = (terminal) => (machine ? `${machine}/${terminal}` : terminal);
  for (const task of tasks.filter((candidate) => candidate.status !== "closed" && candidate.branch === branch)) {
    const byTerminal = task.terminal ? agents.find((agent) => agent.address === appAddress(task.terminal)) : null;
    if (byTerminal) return byTerminal;
    const started = task.sessionId ? (terminals ?? []).find((terminal) => runsSession(terminal, task.sessionId)) : null;
    const bySession = started ? agents.find((agent) => agent.address === started.address) : null;
    if (bySession) return bySession;
  }
  return null;
}
