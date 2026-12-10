// Each machine's tasks, kept in its own benni/tasks.json (the workspaces-store.js pattern of
// benni-spaces: a cache every copy draws from, writes that always start from the file).
//
// Cache: shared("benni.machines.tasks") = { [machineKey]: { tasks, state, error, everRead } } with
//        state "ready" (read), "invalid" (the file does not parse or is no task list: `error` says
//        why and `tasks` are the last good ones), "offline" (the last read failed) or "unknown"
//        (never read). An absent file reads as no task; it is only made by the first write.
// Ids are per machine; `terminal` is the task's terminal as its own machine names it (no prefix).

import { shared, setShared, checking } from "herdr";
import { machineKey, readMachineFiles, changeMachineJson } from "./machine-files.js";
import { emptyTasks, migrateTasks, archiveSplit } from "./tasks.js";

export const TASKS_CACHE_KEY = "benni.machines.tasks";
export const TASKS_FILE = "benni/tasks.json";
export const TASKS_ARCHIVE_FILE = "benni/tasks-archive.json";

/** Every machine's cache entry, as last published. */
export function tasksCache() {
  const cache = shared(TASKS_CACHE_KEY);
  return cache && typeof cache === "object" ? cache : {};
}

function publish(machine, tasks, state, error = "") {
  const cache = { ...tasksCache() };
  const key = machineKey(machine);
  const everRead = state === "ready" || Boolean(cache[key]?.everRead);
  const entry = { tasks, state, error, everRead };
  if (JSON.stringify(cache[key]) === JSON.stringify(entry)) return;
  cache[key] = entry;
  setShared(TASKS_CACHE_KEY, cache);
}

const knownTasks = (machine) => tasksCache()[machineKey(machine)]?.tasks ?? [];
const messageOf = (error) => String(error?.message ?? error);

// The file's text as a task list, or throws { invalid: true } with the JSON's own message.
function parseTasksText(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw Object.assign(new Error(messageOf(error)), { invalid: true });
  }
  try {
    return migrateTasks(json);
  } catch (error) {
    throw Object.assign(new Error(messageOf(error)), { invalid: true });
  }
}

/** Reads a machine's tasks.json and publishes it; a failure keeps the last tasks known. */
export async function syncTasks(machine) {
  if (checking()) return;
  let text;
  try {
    text = (await readMachineFiles(machine, [TASKS_FILE]))[TASKS_FILE];
  } catch (error) {
    const known = tasksCache()[machineKey(machine)];
    publish(machine, knownTasks(machine), known?.everRead ? "offline" : "unknown", messageOf(error));
    return;
  }
  if (text === null) {
    publish(machine, [], "ready");
    return;
  }
  try {
    publish(machine, parseTasksText(text).tasks, "ready");
  } catch (error) {
    publish(machine, knownTasks(machine), "invalid", messageOf(error));
  }
}

// Archive first, then drop from tasks.json what the archive now holds: a crash in between leaves a
// task in both files, never in neither.
async function archiveOldTasks(machine, written, now) {
  const split = archiveSplit(written, now);
  if (!split) return written;
  await changeMachineJson(machine, TASKS_ARCHIVE_FILE, {
    initial: () => emptyTasks(),
    change: (data) => {
      const archive = migrateTasks(data);
      const archivedIds = new Set(archive.tasks.map((task) => task.id));
      return { ...archive, tasks: [...archive.tasks, ...split.archived.filter((task) => !archivedIds.has(task.id))] };
    },
  });
  const archived = new Set(split.archived.map((task) => task.id));
  return changeMachineJson(machine, TASKS_FILE, {
    initial: () => emptyTasks(),
    change: (data) => {
      const file = migrateTasks(data);
      return { ...file, tasks: file.tasks.filter((task) => !archived.has(task.id)) };
    },
  });
}

/**
 * Applies `change(file)` (it returns the new file, { version, tasks }) to the cache at once, then to
 * the machine's file read fresh, and publishes what was written. A file that does not parse is
 * never written: this throws, as does a machine that can't be written (the cache is then read
 * again). `now`: ISO 8601, for the archive rule. Returns the file written.
 */
export async function changeTasks(machine, change, now) {
  const entry = tasksCache()[machineKey(machine)];
  if (entry?.state === "invalid") throw new Error(`tasks.json illisible : ${entry.error}`);
  try {
    publish(machine, change({ ...emptyTasks(), tasks: knownTasks(machine) }).tasks, entry?.state ?? "unknown", entry?.error ?? "");
  } catch {
    // The real write below says what is wrong.
  }
  if (checking()) return null;
  try {
    const written = await changeMachineJson(machine, TASKS_FILE, {
      initial: () => emptyTasks(),
      change: (data) => change(migrateTasks(data)),
    });
    const kept = await archiveOldTasks(machine, written, now);
    publish(machine, kept.tasks, "ready");
    return kept;
  } catch (error) {
    await syncTasks(machine);
    throw error;
  }
}

/** changeTasks for one task: `update(task)` gives it back changed, or unchanged when nothing is to do. */
export function changeTask(machine, id, update, now) {
  return changeTasks(machine, (file) => ({ ...file, tasks: file.tasks.map((task) => (task.id === id ? update(task) : task)) }), now);
}
