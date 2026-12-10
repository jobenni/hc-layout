// The Agents section's order, its freeze under the pointer, the « Au repos » fold and the header
// summary. Agents are Herdr's agents() entries; the question times come from the contract files.

const byTime = (timeOf) => (a, b) => (timeOf(a) ?? Infinity) - (timeOf(b) ?? Infinity);

/**
 * Groups: "waiting" (a question, oldest first, then Herdr-blocked agents, longest blocked first),
 * "focused", then "rest" in agents() order. askedAt: { [address]: when its question appeared, ms }.
 */
export function orderAgents(agents, { askedAt = {}, focusedAddress = null } = {}) {
  const asking = agents.filter((agent) => askedAt[agent.address] !== undefined);
  const blocked = agents.filter((agent) => askedAt[agent.address] === undefined && agent.status === "blocked");
  asking.sort(byTime((agent) => askedAt[agent.address]));
  blocked.sort(byTime((agent) => agent.since));
  const waiting = [...asking, ...blocked];
  const isWaiting = new Set(waiting.map((agent) => agent.address));
  const focused = agents.filter((agent) => agent.address === focusedAddress && !isWaiting.has(agent.address));
  const rest = agents.filter((agent) => agent.address !== focusedAddress && !isWaiting.has(agent.address));
  return [
    ...waiting.map((agent) => ({ address: agent.address, group: "waiting" })),
    ...focused.map((agent) => ({ address: agent.address, group: "focused" })),
    ...rest.map((agent) => ({ address: agent.address, group: "rest" })),
  ];
}

/**
 * The order while the pointer is over the list: the snapshot's rows stay where they are (with
 * their current group), new agents append, and vanished ones stay in place as ghosts.
 */
export function freeze(snapshot, current) {
  const currentByAddress = new Map(current.map((row) => [row.address, row]));
  const inSnapshot = new Set(snapshot.map((row) => row.address));
  const ghosts = snapshot.filter((row) => !currentByAddress.has(row.address)).map((row) => row.address);
  const rows = [
    ...snapshot.map((row) => currentByAddress.get(row.address) ?? row),
    ...current.filter((row) => !inSnapshot.has(row.address)),
  ];
  return { rows, ghosts };
}

export const REST_FOLD = { threshold: 6, idleAfterMs: 30 * 60000 };

/**
 * « Au repos »: past `threshold` agents, the idle agents of the "rest" group whose status has not
 * changed for `idleAfterMs` leave the list for one folded line. Rows carry `status` and `changedAt`.
 */
export function foldResting(rows, now, { threshold, idleAfterMs } = REST_FOLD) {
  if (rows.length <= threshold) return { shown: rows, resting: [] };
  const rests = (row) => row.group === "rest" && row.status === "idle" && now - row.changedAt >= idleAfterMs;
  return { shown: rows.filter((row) => !rests(row)), resting: rows.filter(rests) };
}

/** The header's sentence in two parts: « 2 t'attendent » and « 3 au travail » (null when none works). */
export function summaryOf(rows) {
  if (rows.length === 0) return { waitingText: "Aucun agent", workingText: null };
  const waiting = rows.filter((row) => row.group === "waiting").length;
  const working = rows.filter((row) => row.group !== "waiting" && row.status === "working").length;
  const waitingText =
    waiting === 0 ? "Personne ne t'attend" : waiting === 1 ? "1 t'attend" : `${waiting} t'attendent`;
  return { waitingText, workingText: working === 0 ? null : `${working} au travail` };
}

/**
 * The rows the Agents list draws, with the « Au repos » fold. `snapshot` (null: the pointer is
 * elsewhere) freezes both the order and the fold, so nothing moves under the pointer; a vanished
 * agent keeps its last row as a ghost. Returns { shown, resting, ghosts, snapshot } where
 * `snapshot` is what to keep while the pointer stays.
 */
export function listView(current, { snapshot, now, fold = REST_FOLD }) {
  if (!snapshot) {
    const { shown, resting } = foldResting(current, now, fold);
    return { shown, resting, ghosts: [], snapshot: { rows: current, resting: resting.map((row) => row.address) } };
  }
  const { rows, ghosts } = freeze(snapshot.rows, current);
  const folded = new Set(snapshot.resting);
  return {
    shown: rows.filter((row) => !folded.has(row.address)),
    resting: rows.filter((row) => folded.has(row.address)),
    ghosts,
    snapshot,
  };
}
