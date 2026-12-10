// When to toast an agent's question (asks/<sessionId>.md): once per appearance of the file, keyed
// `<machine>|<sessionId>`. The announced keys are kept by the caller (localStorage), so a restart
// neither announces a question again nor swallows a new one. Questions within burstMs of the last
// question toast collapse into one toast without sound.

export const askKey = (machine, sessionId) => `${machine ?? ""}|${sessionId}`;
const machineOfAskKey = (key) => key.slice(0, key.lastIndexOf("|"));
const sessionOfAskKey = (key) => key.slice(key.lastIndexOf("|") + 1);

export const announcedSessionsOn = (announced, machineKey) =>
  announced.filter((key) => machineOfAskKey(key) === machineKey).map(sessionOfAskKey);

/**
 * asksByMachine: { [machineKey]: session ids with a question, or null when that machine could not
 * be read }. A machine that is null or missing keeps its announced keys as they are.
 * Returns the toasts to post, the announced keys to keep and the new lastToastAt.
 */
export function nextToasts(announced, asksByMachine, now, { lastToastAt = 0, burstMs = 10000 } = {}) {
  const readMachines = new Set(Object.keys(asksByMachine).filter((machine) => Array.isArray(asksByMachine[machine])));
  const present = new Set();
  for (const machine of readMachines) {
    for (const sessionId of asksByMachine[machine]) present.add(askKey(machine, sessionId));
  }
  const kept = announced.filter((key) => !readMachines.has(machineOfAskKey(key)) || present.has(key));
  const keptSet = new Set(kept);
  const fresh = [...present].filter((key) => !keptSet.has(key));
  if (fresh.length === 0) return { toasts: [], announced: kept, lastToastAt };

  const inBurst = now - lastToastAt < burstMs;
  const toast =
    fresh.length === 1 && !inBurst
      ? { kind: "single", keys: fresh, sound: true }
      : { kind: "burst", keys: fresh, sound: !inBurst };
  return { toasts: [toast], announced: [...kept, ...fresh], lastToastAt: now };
}
