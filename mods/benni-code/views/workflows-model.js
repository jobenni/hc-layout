// What the workflows tab shows of the engine's runs. No host call here.

/** @typedef {import("../engine/protocol/workflow.d.ts").WorkflowRun} WorkflowRun */
/** @typedef {import("../engine/protocol/workflow.d.ts").WorkflowAgent} WorkflowAgent */

import { duration, plural, tokenCount } from "../ui/format.js";

export const RUN_STATES = {
  running: { label: "En cours", icon: null, tone: "info" },
  completed: { label: "Terminé", icon: "circle-check", tone: "success" },
  failed: { label: "Échoué", icon: "circle-x", tone: "error" },
  stopped: { label: "Arrêté", icon: "circle-stop", tone: "warning" },
  interrupted: { label: "Interrompu", icon: "circle-alert", tone: "warning" },
};
export const AGENT_STATES = {
  queued: { label: "En attente", icon: "circle", tone: "faint" },
  running: { label: "En cours", icon: null, tone: "info" },
  done: { label: "Terminé", icon: "circle-check", tone: "success" },
  failed: { label: "Échoué", icon: "circle-x", tone: "error" },
  stopped: { label: "Arrêté", icon: "circle-stop", tone: "warning" },
};
export const FILTERS = [{ id: "all", label: "Tous" }, { id: "running", label: "En cours" }, { id: "ended", label: "Finis" }, { id: "wrong", label: "Échoués" }];

const WRONG = new Set(["failed", "stopped", "interrupted"]);
const KEPT = { all: () => true, running: ({ status }) => status === "running", ended: ({ status }) => status !== "running", wrong: ({ status }) => WRONG.has(status) };
/** `name`: only the runs of that workflow, null for all. */
export const filteredRuns = (runs, filter, name = null) => runs.filter((run) => KEPT[filter](run) && (name === null || run.name === name));

/** The workflows that ran, by name, with how many times. */
export function workflowNames(runs) {
  const counts = new Map();
  for (const { name } of runs) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

const WAITS = { approval: "demande une autorisation", answer: "pose une question", plan: "propose un plan" };
/** The threads whose workflow is held up until the person answers: { thread, title, text }. */
export function waitingRuns(runs, threads) {
  const running = new Set(runs.filter(({ status }) => status === "running").map(({ thread }) => thread));
  return threads.filter(({ id, status }) => running.has(id) && status.kind === "waiting").map(({ id, title, status }) => ({ thread: id, title, text: WAITS[status.for] }));
}

/** The message that asks Claude to go on with a run that ended too early: its finished agents are not run again. */
export const resumePrompt = ({ id, name }) => `Reprends le workflow « ${name} » là où il s'est arrêté : relance l'outil Workflow avec resumeFromRunId "${id}" et le même script.`;
export const canResume = ({ status }) => WRONG.has(status);

/** How long a run or an agent took, or has been going; null when nobody knows. */
export function elapsed({ status, state, startedAt, durationMs }, now) {
  if (durationMs !== null) return durationMs;
  return (status ?? state) === "running" && startedAt !== null ? Math.max(0, now - Date.parse(startedAt)) : null;
}

/** « 6/8 agents · 2 échecs · 12 min 04 s · 3,2M jetons » */
export function runFacts(run, now) {
  const { total, done, failed } = run.agents;
  const time = elapsed(run, now);
  return [
    `${done}/${plural(total, "agent")}`,
    ...(failed > 0 ? [plural(failed, "échec")] : []),
    ...(time === null ? [] : [duration(time)]),
    ...(run.tokens === null ? [] : [`${tokenCount(run.tokens)} jetons`]),
    ...(run.toolCalls === null ? [] : [plural(run.toolCalls, "outil")]),
  ].join(" · ");
}

/** A phase's place in the run: its counts, its state, and the time from its first agent to its last. */
export function phaseSummary({ agents }, now) {
  const count = (state) => agents.filter((agent) => agent.state === state).length;
  const [running, failed, done, stopped] = [count("running"), count("failed"), count("done"), count("stopped")];
  const state = running > 0 ? "running" : failed > 0 ? "failed" : stopped > 0 ? "stopped" : agents.length > 0 && done === agents.length ? "done" : "queued";
  const spans = agents.flatMap((agent) => {
    const time = elapsed(agent, now);
    return agent.startedAt === null || time === null ? [] : [[Date.parse(agent.startedAt), Date.parse(agent.startedAt) + time]];
  });
  const took = spans.length === 0 ? null : Math.max(...spans.map(([, end]) => end)) - Math.min(...spans.map(([start]) => start));
  return { state, total: agents.length, done, running, took };
}

/** A result, any JSON, as the text of a code frame. */
export const resultText = (result) => (result === null || result === undefined ? "" : typeof result === "string" ? result : JSON.stringify(result, null, 2));
