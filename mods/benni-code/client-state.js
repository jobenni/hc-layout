// What a view holds of the engine's topics, and how an answer of /sync folds into it. No host call here.

/** @typedef {{ epoch: string | null, topics: Record<string, { rev: number, value: any, error?: string }> }} SyncState */

export const emptySyncState = () => ({ epoch: null, topics: {} });

export const threadTopic = (id) => `thread:${id}`;

/** The body of the next /sync: each followed topic at the revision this view already has. */
export function syncRequest(state, topics) {
  return { epoch: state.epoch, topics: Object.fromEntries(topics.map((topic) => [topic, state.topics[topic]?.rev ?? 0])) };
}

/** A thread's detail with `items` in display order; an unchanged item keeps its object, so rows can skip it. */
export function mergeThreadDetail(previous, next, full) {
  const known = new Map(full || !previous ? [] : previous.items.map((item) => [item.id, item]));
  for (const item of next.items) known.set(item.id, item);
  return { ...next, items: next.order.map((id) => known.get(id)).filter(Boolean) };
}

/** The state after an answer. Another engine run (a new epoch) replaces everything the view held. */
export function foldSync(state, response) {
  const sameRun = response.epoch === state.epoch;
  const topics = sameRun ? { ...state.topics } : {};
  for (const [topic, { rev, full, value, error }] of Object.entries(response.topics)) {
    const previous = topics[topic]?.value ?? null;
    if (error) {
      topics[topic] = { rev, value: previous, error };
      continue;
    }
    topics[topic] = { rev, value: topic.startsWith("thread:") ? mergeThreadDetail(previous, value, full || !sameRun) : value };
  }
  return { epoch: response.epoch, topics };
}

/** Forgets the topics nobody follows any more, so an old thread is not kept in memory. */
export function keepTopics(state, topics) {
  return { epoch: state.epoch, topics: Object.fromEntries(Object.entries(state.topics).filter(([topic]) => topics.includes(topic))) };
}

const RETRY_FIRST_MS = 250;
const RETRY_LONGEST_MS = 8000;

/** The wait before try number `failures` (1 for the first retry): doubles, then stays at 8 s. */
export const retryDelay = (failures) => Math.min(RETRY_LONGEST_MS, RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1));

/**
 * What curl's exit code says of the engine: "ready", "silent" (it is there and has not answered in time: a long read,
 * a thread at work), "absent" (nothing listens on the socket) or "lost" (it went while it answered: what it had
 * already done is not known).
 */
export const reachOf = (code) => ({ 0: "ready", 7: "absent", 28: "silent" })[code] ?? "lost";

const RECENT_START_MS = 15000;

/** Herdr's terminals() lists those of its other machines too, their address prefixed with the machine: `mac-mini/t20z`. */
export const isOnThisMac = ({ address }) => !address.includes("/");

/**
 * What to do when nothing listens on the socket, from the terminals labelled as the engine. One that still runs Node
 * is left alone, whatever its age: a thread may be at work in it, and an engine that lost its socket leaves by itself
 * within ten seconds. Only what is no engine any more (a shell recovered after a reboot) is cleared away.
 */
export function startPlan(terminals, now) {
  const engines = terminals.filter((terminal) => isOnThisMac(terminal) && terminal.labels?.["benni.engine"] === "1" && terminal.state === "live");
  const isAlive = (terminal) => !terminal.isShell || (terminal.startedAt !== null && now - terminal.startedAt < RECENT_START_MS);
  if (engines.some(isAlive)) return { act: "wait", clear: [] };
  return { act: "start", clear: engines.map((terminal) => terminal.address) };
}

/** Whether the engine may be replaced by a newer one: it has nothing under way, nor about to be. */
export const isEngineFree = (shell) => shell.threads.every(({ status, queued, runningSubagents }) => !["starting", "working", "compacting", "waiting"].includes(status.kind) && queued === 0 && runningSubagents === 0);
