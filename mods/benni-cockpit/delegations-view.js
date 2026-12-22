// What the Cockpit's Délégations section draws (design §13) from the worker's
// shared("benni.cockpit.delegations"): { [machine key of the requesting agent]: { delegations } }.
// Plain values in and out.

import { DELEGATION_LIMIT } from "./delegations.js";
import { elapsedText } from "./agent-rows.js";

const RECENT_MS = 24 * 3600 * 1000;
const TAIL_LINES = 12;

const isActive = (status) => status === "queued" || status === "running";
const timeOf = (iso) => Date.parse(iso ?? "") || 0;

// The output's last lines, then the reason a delegation could not run.
function tailOf(delegation) {
  const output = String(delegation.output ?? "").replace(/\s+$/, "");
  const lines = [...(output ? output.split("\n") : []), ...(delegation.error ? [delegation.error] : [])];
  return lines.slice(-TAIL_LINES).join("\n");
}

function rowOf(requester, delegation, { now, offline }) {
  const away = delegation.status === "running" && offline.includes(delegation.machine);
  const right = delegation.status === "queued" ? "file"
    : away ? `${delegation.machine} hors ligne`
    : elapsedText(now - timeOf(delegation.status === "running" ? delegation.startedAt : delegation.finishedAt));
  return {
    key: `${requester}|${delegation.id}`,
    id: delegation.id,
    requester,
    mark: away ? "offline" : delegation.status,
    command: delegation.command,
    target: `→ ${delegation.machine}`,
    right,
    code: delegation.status === "failed" && Number.isInteger(delegation.exitCode) ? `code ${delegation.exitCode}` : null,
    cancellable: isActive(delegation.status),
    branch: delegation.branch ?? "",
    session: delegation.from?.session ?? null,
    fromAddress: requester ? `${requester}/${delegation.from?.terminal ?? ""}` : delegation.from?.terminal ?? "",
    tail: tailOf(delegation),
  };
}

/**
 * { countText, rows } of the section, or null when it has nothing to show: queued and running
 * delegations (running first, then queued, oldest first), then those that ended in the last 24 h
 * (latest first). Refused requests never show. `offline`: names of the machines away.
 */
export function delegationsView(byMachine, { now, offline }) {
  const all = Object.entries(byMachine ?? {}).flatMap(([requester, entry]) =>
    (Array.isArray(entry?.delegations) ? entry.delegations : []).map((delegation) => ({ requester, delegation })));
  const shown = all.filter(({ delegation }) => isActive(delegation.status)
    || (delegation.status !== "refused" && now - timeOf(delegation.finishedAt) < RECENT_MS));
  if (shown.length === 0) return null;
  const rank = { running: 0, queued: 1 };
  shown.sort((a, b) => {
    const rankA = rank[a.delegation.status] ?? 2;
    const rankB = rank[b.delegation.status] ?? 2;
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 0) return timeOf(a.delegation.startedAt) - timeOf(b.delegation.startedAt);
    if (rankA === 1) return timeOf(a.delegation.createdAt) - timeOf(b.delegation.createdAt);
    return timeOf(b.delegation.finishedAt) - timeOf(a.delegation.finishedAt);
  });
  const running = all.filter(({ delegation }) => delegation.status === "running").length;
  return { countText: `${running}/${DELEGATION_LIMIT}`, rows: shown.map(({ requester, delegation }) => rowOf(requester, delegation, { now, offline })) };
}

/** « De : <titre> · tâche 12 », the agent that asked; its terminal when it has no title. */
export function fromLine({ title, taskId, address }) {
  const who = title || `terminal ${address}`;
  return `De : ${who}${taskId !== null && taskId !== undefined ? ` · tâche ${taskId}` : ""}`;
}
