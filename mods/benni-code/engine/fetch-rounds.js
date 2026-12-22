// `git fetch` for the projects with a thread under way, at the rhythm the person chose: what is ahead, behind
// or merged is then true. One that fails is left alone for a while.

import { run } from "./run.js";

const MINUTE_MS = Number(process.env.BENNI_ENGINE_MINUTE_MS ?? 60000);
const AFTER_FAILURE_MINUTES = 30;
const FETCH_MS = 60000;

export class FetchRounds {
  /** Folder → when it may be asked again. */
  notBefore = new Map();

  constructor({ threads, projects, settings, now = Date.now }) {
    Object.assign(this, { threads, projects, settings, now });
  }

  async tick() {
    const { gitFetchMinutes: minutes } = this.settings.value;
    if (minutes === null) return;
    const active = new Set(this.threads.list().filter(({ settledAt }) => !settledAt).map(({ movedFrom, project }) => movedFrom ?? project));
    const due = this.projects.list().filter(({ id, folder }) => active.has(id) && !(this.notBefore.get(folder) > this.now()));
    for (const { folder } of due) {
      this.notBefore.set(folder, this.now() + minutes * MINUTE_MS);
      await run("git", ["fetch", "--quiet", "origin"], { cwd: folder, timeout: FETCH_MS }).catch(() => this.notBefore.set(folder, this.now() + Math.max(minutes, AFTER_FAILURE_MINUTES) * MINUTE_MS));
    }
  }
}
