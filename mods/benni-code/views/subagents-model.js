// What the Sub-agents view says of each one. No host call here.

/** @typedef {import("../engine/protocol.d.ts").Subagent} Subagent */

export const STATES = {
  running: { word: "Au travail", tone: "info" },
  done: { word: "Terminé", tone: "muted" },
  failed: { word: "Échec", tone: "error" },
};

/** Those at work first, then the latest started. */
export const inOrder = (subagents) => subagents.toSorted((a, b) => Number(b.state === "running") - Number(a.state === "running") || b.startedAt.localeCompare(a.startedAt));

export const elapsed = ({ startedAt, endedAt }, now) => Math.max(0, (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt));

/** « 2 au travail · 1 échec · 5 terminés » */
export function stateSummary(subagents) {
  const count = (state) => subagents.filter((one) => one.state === state).length;
  const [running, failed, done] = ["running", "failed", "done"].map(count);
  return [running > 0 && `${running} au travail`, failed > 0 && `${failed} ${failed > 1 ? "échecs" : "échec"}`, done > 0 && `${done} ${done > 1 ? "terminés" : "terminé"}`].filter(Boolean).join(" · ");
}

/** « claude-opus-5-6 » or « opus » as it was asked, null when it took the thread's own. */
export const askedModel = (item) => item?.input?.model ?? null;
