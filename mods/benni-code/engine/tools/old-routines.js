// The routines of the former layout, offered for import. Read only: nothing here is changed or started.

import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { readJson } from "../files.js";

const HERDR_FOLDER = join(homedir(), ".config/herdr-app");
const SHARED_KEY = "benni.machines.routines";
const DAYS = { daily: "*", weekdays: "1-5" };

function timesOf({ times, time }) {
  const all = Array.isArray(times) && times.length > 0 ? times : [time];
  return all.map((text) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(text ?? "");
    if (!match) throw new Error(`Heure illisible : ${text}`);
    return { hour: Number(match[1]), minute: Number(match[2]) };
  });
}

export function timingOfOldSchedule(schedule) {
  if (schedule.kind === "interval") return { kind: "interval", everyMinutes: Number(schedule.every) };
  if (schedule.kind === "hourly") return { kind: "cron", expressions: [`${Number(schedule.minute)} * * * *`] };
  if (schedule.kind === "cron") return { kind: "cron", expressions: [schedule.cron] };
  const days = schedule.kind === "weekly" ? String(Number(schedule.weekday) || 0) : DAYS[schedule.kind];
  if (!days) throw new Error(`Planification inconnue : ${schedule.kind}`);
  return { kind: "cron", expressions: timesOf(schedule).map(({ hour, minute }) => `${minute} ${hour} * * ${days}`) };
}

async function storedRoutines(herdrFolder) {
  const shared = await readJson(join(herdrFolder, "shared.json"), {});
  const local = shared[SHARED_KEY]?.[""]?.routines ?? [];
  const folder = join(herdrFolder, "data/benni-routines");
  const files = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith(".json"));
  const saved = await Promise.all(files.map((name) => readJson(join(folder, name), {}).catch(() => ({}))));
  const byId = new Map([...saved.flatMap(({ routines }) => routines ?? []), ...local].filter((routine) => routine?.id).map((routine) => [routine.id, routine]));
  return [...byId.values()];
}

/** projectOf(folder) → the id of the project that holds it, or null. */
export async function importableRoutines({ tasks, projectOf, runtimeMode, herdrFolder = HERDR_FOLDER }) {
  const imported = new Set(tasks.map(({ importedFrom }) => importedFrom));
  const waiting = (await storedRoutines(herdrFolder)).filter(({ id }) => !imported.has(id));
  return Promise.all(waiting.map(async (routine) => {
    const folder = String(routine.folder ?? "").replace(/^~(?=\/|$)/, homedir());
    const about = { id: routine.id, title: routine.name ?? routine.id, folder, wasEnabled: routine.enabled === true };
    try {
      const project = await projectOf(folder);
      if (!project) throw new Error("Son dossier n'est dans aucun projet connu");
      return {
        ...about, problem: null,
        draft: {
          title: routine.name, prompt: routine.prompt, project, model: routine.model || null, effort: routine.effort || null,
          runtimeMode, interactionMode: "build", workspace: routine.worktree ? { in: "worktree" } : { in: "folder", folder },
          timing: timingOfOldSchedule(routine.schedule ?? {}), enabled: false, importedFrom: routine.id,
        },
      };
    } catch (error) {
      return { ...about, problem: error.message, draft: null };
    }
  }));
}
