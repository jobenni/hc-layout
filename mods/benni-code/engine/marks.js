// What this app alone knows of a thread, one file per thread:
//   { title, autoTitle, pinnedAt, settledAt, reopenedAt, snoozedUntil, archivedAt, unread, parent,
//     model, effort, fast, runtimeMode, interactionMode, context, queue,
//     chapters: [{ session, clearedAt }]: Claude's sessions after the thread's own, one more each time its context
//       was cleared; clearedAt: when the one before it ended,
//     project: the one it is filed under, when not its folder's own,
//     actionsHeld: the project's own commands do not run for it: an agent without the right to run them made it or put it away,
//     startedBy, depth, scheduled: the thread that started it with its tools, how far it is from one the person
//       started, and whether a scheduled task of that thread did it,
//     queue: what waits to be said, and first what was said but Claude does not have yet,
//     deletedAt: gone from this app, whatever Claude still keeps of it,
//     resumeAt: the transcript line the conversation was taken back to,
//     session: { folder, branch, configDir, createdAt, title, forkOf, forkAt, worktree } }   for a thread started here.

import { readdir } from "node:fs/promises";
import { readJson, statePath, writeJson } from "./files.js";

const FOLDER = statePath("threads");
const MARK_FILE = /^([0-9a-f-]{36})\.json$/;

export class Marks {
  byId = new Map();
  writing = new Map();
  /** Claude session → the thread it goes on with, for those that are not a thread's first. */
  threadOfSession = new Map();

  async load(problem) {
    const names = await readdir(FOLDER).catch(() => []);
    await Promise.all(names.map(async (name) => {
      const id = MARK_FILE.exec(name)?.[1];
      if (!id) return;
      try {
        this.know(id, await readJson(statePath("threads", name), {}));
      } catch (error) {
        problem(error, `threads/${name}`);
      }
    }));
  }

  know(id, mark) {
    this.byId.set(id, mark);
    for (const { session } of mark.chapters ?? []) this.threadOfSession.set(session, id);
  }

  get(id) {
    return this.byId.get(id) ?? {};
  }

  /** Everything known of a thread gives way to `mark`. */
  replace(id, mark) {
    this.byId.set(id, {});
    return this.change(id, mark);
  }

  /** Saves after any write already under way for the same thread, so the last change wins. */
  change(id, change) {
    this.know(id, { ...this.get(id), ...change });
    const write = (this.writing.get(id) ?? Promise.resolve()).catch(() => {}).then(() => writeJson(statePath("threads", `${id}.json`), this.get(id)));
    this.writing.set(id, write);
    return write.finally(() => { if (this.writing.get(id) === write) this.writing.delete(id); });
  }

  async settled() {
    await Promise.allSettled(this.writing.values());
  }
}
