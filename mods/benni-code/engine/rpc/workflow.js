// The runs of Claude Code's Workflow tool, read only (protocol/workflow.d.ts).

import { Workflows } from "../tools/workflows.js";
import { watchedTopic } from "../tools/watched-topic.js";

export function methods(engine) {
  const sessions = () => [...engine.sessions.byId].map(([id, { path, configDir }]) => ({ id, path, configDir }));
  const workflows = new Workflows({ sessions, configDirs: () => [...new Set(sessions().map(({ configDir }) => configDir))] });
  const onceIndexed = (action) => async (which) => { await engine.threads.ready; return action(which); };
  const list = onceIndexed((which) => workflows.list(which));
  const run = onceIndexed((which) => workflows.run(which));
  watchedTopic(engine, "workflows:", { everyMs: 3000, read: (thread) => list({ thread: thread || null }) });
  watchedTopic(engine, "workflow:", { everyMs: 2000, read: (key) => { const [thread, id] = key.split("/"); return run({ thread, id }); } });
  return { "workflow.list": list, "workflow.run": run, "workflow.transcript": onceIndexed((which) => workflows.transcript(which)) };
}
