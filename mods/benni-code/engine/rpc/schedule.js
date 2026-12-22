// Scheduled tasks: the one clock that starts them, and what the views ask of it (protocol/schedule.d.ts).

import { onBeat } from "../beats.js";
import { yesOrNo } from "../checked.js";
import { Schedule } from "../tools/schedule.js";
import { checkedTiming, upcomingTimes } from "../tools/timing.js";
import { gateAnswer } from "../tools/gate.js";
import { importableRoutines } from "../tools/old-routines.js";

const TICK_MS = Number(process.env.BENNI_ENGINE_BEAT_MS ?? 10000);
const PREVIEWED_TIMES = 5;

const threadParams = ({ project, prompt, model, effort, runtimeMode, interactionMode, workspace }) => ({
  project, text: prompt, runtimeMode, interactionMode, workspace, ...(model ? { model } : {}), ...(effort ? { effort } : {}),
});

/** The person's own message, queued when the thread works; refused when it is open elsewhere or archived. */
async function speakTo(engine, { target: { thread }, prompt }) {
  await engine.threads.send({ id: thread, text: prompt });
  return { id: thread };
}

/** A task an agent made starts threads as that agent would: only while the project lets agents do so. */
function startFrom(engine, task) {
  if (!task.startedBy) return engine.threads.create(threadParams(task));
  return engine.agentTools.startScheduled(task, threadParams(task));
}

function folderOf(engine, { target, workspace, project }) {
  if (target.in === "thread") return engine.threads.summary(target.thread).folder;
  return workspace.in === "folder" ? workspace.folder : engine.projects.get(project).folder;
}

export function methods(engine) {
  const schedule = new Schedule({
    startThread: (task) => (task.target.in === "thread" ? speakTo(engine, task) : startFrom(engine, task)),
    askGate: (task) => gateAnswer(task.gate, folderOf(engine, task)),
    checkThread: (id) => engine.threads.summary(id),
    checkProject: (id) => engine.projects.get(id),
    changed: () => engine.topics.moved("schedule"),
  });
  const loaded = schedule.load();
  engine.schedule = { tasks: () => schedule.tasks, save: async (draft, by) => { await loaded; return schedule.save(draft, by); } };
  loaded.catch((error) => engine.problem(error, "schedule"));
  onBeat(engine, "schedule", TICK_MS, async () => {
    await loaded;
    // Not awaited: one task's slow gate would hold back every other task.
    schedule.tick().catch((error) => engine.problem(error, "schedule"));
  });
  engine.registerTopic("schedule", { open: () => loaded, read: () => schedule.list() });
  const once = (action) => async (params) => { await loaded; return action(params); };
  const projectOf = async (folder) => (await engine.projects.folderOf(folder))?.project?.id ?? null;
  return {
    "schedule.list": once(() => schedule.list()),
    "schedule.save": once((draft) => schedule.save(draft)),
    "schedule.enable": once((change) => { yesOrNo(change.enabled, "Tâche active"); return schedule.enable(change); }),
    "schedule.remove": once(async ({ id }) => { await schedule.remove(id); return null; }),
    "schedule.run": once(({ id }) => schedule.runNow(id)),
    "schedule.history": once((which) => schedule.history(which)),
    "schedule.preview": async ({ timing }) => ({ times: upcomingTimes(checkedTiming(timing), Date.now(), PREVIEWED_TIMES).map((time) => new Date(time).toISOString()) }),
    "schedule.importable": once(async () => ({
      routines: await importableRoutines({ tasks: schedule.tasks, projectOf, runtimeMode: engine.settings.value.defaultRuntimeMode }),
    })),
  };
}
