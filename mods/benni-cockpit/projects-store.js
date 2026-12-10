// Each machine's declared projects (its benni/projects.json) and their context files
// (benni/context-<id>.md). The Cockpit only reads them: Johan writes them by hand.
//
// Cache: shared("benni.machines.projects") = { [machineKey]: { projects, errors, state, error } }
//        with state "ready", "invalid" (`error` says why; `projects` are the last good ones),
//        "offline" (the last read failed) or "unknown" (never read). An absent file is no project.

import { shared, setShared, checking } from "herdr";
import { machineKey, readMachineFiles } from "./machine-files.js";
import { validateProjects } from "./projects.js";

export const PROJECTS_CACHE_KEY = "benni.machines.projects";
export const PROJECTS_FILE = "benni/projects.json";
export const contextFile = (projectId) => `benni/context-${projectId}.md`;

export function projectsCache() {
  const cache = shared(PROJECTS_CACHE_KEY);
  return cache && typeof cache === "object" ? cache : {};
}

function publish(machine, entry) {
  const cache = { ...projectsCache() };
  const key = machineKey(machine);
  if (JSON.stringify(cache[key]) === JSON.stringify(entry)) return;
  cache[key] = entry;
  setShared(PROJECTS_CACHE_KEY, cache);
}

const messageOf = (error) => String(error?.message ?? error);

/** { projects, errors } of a projects.json text (null: absent); throws with the JSON's own message. */
function projectsOfText(text) {
  if (text === null) return { projects: [], errors: [] };
  return validateProjects(JSON.parse(text));
}

/** A machine's projects read fresh: { projects, errors }; throws when the file can't be read or used. */
export async function readProjects(machine) {
  const text = (await readMachineFiles(machine, [PROJECTS_FILE]))[PROJECTS_FILE];
  try {
    return projectsOfText(text);
  } catch (error) {
    throw new Error(`projects.json illisible : ${messageOf(error)}`);
  }
}

/** Reads a machine's projects.json and publishes it; a failure keeps the last projects known. */
export async function syncProjects(machine) {
  if (checking()) return;
  const known = projectsCache()[machineKey(machine)];
  let text;
  try {
    text = (await readMachineFiles(machine, [PROJECTS_FILE]))[PROJECTS_FILE];
  } catch (error) {
    publish(machine, { projects: known?.projects ?? [], errors: known?.errors ?? [], state: known ? "offline" : "unknown", error: messageOf(error) });
    return;
  }
  try {
    publish(machine, { ...projectsOfText(text), state: "ready", error: "" });
  } catch (error) {
    publish(machine, { projects: known?.projects ?? [], errors: known?.errors ?? [], state: "invalid", error: messageOf(error) });
  }
}

/** A project's context file on the machine whose projects.json declares it, "" when it has none. */
export async function readContext(machine, projectId) {
  const name = contextFile(projectId);
  return (await readMachineFiles(machine, [name]))[name] ?? "";
}
