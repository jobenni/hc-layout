// The commands on a thread (Rpc in protocol.d.ts).

import { watchedTopic } from "../tools/watched-topic.js";

const DONE = null;

const SUBAGENT_EVERY_MS = 2000;

export const methods = (engine) => {
  const { threads } = engine;
  watchedTopic(engine, "subagent:", { everyMs: SUBAGENT_EVERY_MS, read: (key) => { const [id, subagent] = key.split("/"); return threads.subagentConversation({ id, subagent }); } });
  return {
    "thread.create": (params) => threads.create(params),
    "thread.send": async (params) => { await threads.send(params); return DONE; },
    "thread.interrupt": async ({ id }) => { await (await threads.open(id)).interrupt(); return DONE; },
    "thread.respond": async ({ id, request, ...answer }) => { await (await threads.open(id)).respond(request, answer); return DONE; },
    "thread.configure": async (params) => { await threads.configure(params); return DONE; },
    "thread.queue.edit": async (params) => { await threads.editQueued(params); return DONE; },
    "thread.queue.drop": async (params) => { await threads.dropQueued(params); return DONE; },
    "thread.queue.steer": async (params) => { await threads.steerQueued(params); return DONE; },
    "thread.mark": async (params) => { await threads.markFor(params); return DONE; },
    "thread.fork": (params) => threads.fork(params),
    "thread.move": async (params) => { await threads.move(params); return DONE; },
    "thread.clear": async (params) => { await threads.clear(params); return DONE; },
    "thread.background.output": async ({ id, work }) => (await threads.open(id)).background.outputOf(work, threads.sessionOf(id)),
    "thread.background.stop": async ({ id, work }) => { await (await threads.open(id)).stopBackground(work); return DONE; },
    "thread.compact": async ({ id }) => { await threads.send({ id, text: "/compact" }); return DONE; },
    "thread.stop": async ({ id }) => { await (await threads.open(id)).stop(); return DONE; },
    "thread.stopSubagent": async ({ id, subagent }) => { await (await threads.open(id)).stopSubagent(subagent); return DONE; },
    "thread.rewind": async (params) => { await threads.rewind(params); return DONE; },
    "thread.turnDiff": (params) => threads.turnDiff(params),
    "thread.delete": async (params) => { await threads.delete(params); return DONE; },
    "thread.older": async ({ id }) => { (await threads.open(id)).showOlder(); return DONE; },
    "thread.search": async (params) => ({ threads: await threads.search(params) }),
    "thread.archived": async () => { await threads.ready; return { threads: threads.list({ archived: true }) }; },
    "thread.watch": (params) => threads.watch(params),
    "thread.resumeAtReset": async (params) => { await threads.setResumeAtReset(params); return DONE; },
    "thread.resume": async ({ id }) => { await threads.limits.resume(id); return DONE; },
    "thread.regenerateTitle": (params) => threads.regenerateTitle(params),
    "thread.linkIssue": (params) => threads.link("issues", params),
    "thread.unlinkIssue": async (params) => { await threads.unlink("issues", params); return DONE; },
    "thread.linkPullRequest": (params) => threads.link("linkedPullRequests", params),
    "thread.unlinkPullRequest": async (params) => { await threads.unlink("linkedPullRequests", params); return DONE; },
    "thread.subagent": (params) => threads.subagentConversation(params),
  };
};
