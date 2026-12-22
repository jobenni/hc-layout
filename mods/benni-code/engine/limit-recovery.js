// Threads stopped by a usage limit, and going on once it is reset: by itself when the person asked for it,
// once per limit. The stop is kept beside the thread, so a restart changes nothing:
//   limit: { id, at, window, resetsAt }   id: the message that will go on, so that it is never said twice
//   resumedAfter: the reset this app last went on at by itself

import { randomUUID } from "node:crypto";
import { RESUME_TEXT } from "./automatic-messages.js";
import { atMost } from "./beats.js";
import { StartRevoked, Withdrawn } from "./start-order.js";

const AFTER_RESET_MS = 30 * 1000;
const TOO_LATE_MS = 24 * 3600 * 1000;
const RESUMES_MS = 5000;
const FULL_PERCENT = 100;
const CONTINUED_ELSEWHERE_MS = 5000;

export class LimitRecovery {
  resuming = new Set();

  /** threads: Threads, or what this uses of it; settings: { value }; windowsOf(id) → AccountUsage.windows. */
  constructor({ threads, settings, windowsOf, now = Date.now, problem = () => {} }) {
    Object.assign(this, { threads, settings, windowsOf, now, problem });
  }

  limitOf(id) {
    return this.threads.marks.get(id).limit ?? null;
  }

  resumesByItself(id) {
    return this.threads.marks.get(id).resumeAtReset ?? this.settings.value.resumeAtReset;
  }

  /** The same reset refused twice, or one already past, would go round in circles. */
  canResumeByItself(id, { at, resetsAt }) {
    return resetsAt !== null && resetsAt > at && resetsAt !== this.threads.marks.get(id).resumedAfter && this.now() - Date.parse(resetsAt) < TOO_LATE_MS;
  }

  shown(id) {
    const limit = this.limitOf(id);
    if (!limit) return null;
    const { at, window, resetsAt } = limit;
    const resumes = this.resumesByItself(id) && this.canResumeByItself(id, limit);
    return { at, window, resetsAt, resumesAt: resumes ? new Date(Date.parse(resetsAt) + AFTER_RESET_MS).toISOString() : null };
  }

  async stopped(id, { window, resetsAt }) {
    const at = new Date(this.now()).toISOString();
    const full = this.windowsOf(id).filter((known) => known.usedPercent >= FULL_PERCENT && known.resetsAt > at).sort((one, other) => other.resetsAt.localeCompare(one.resetsAt))[0];
    const limit = { id: randomUUID(), at, window: window ?? full?.label ?? null, resetsAt: resetsAt ?? full?.resetsAt ?? null };
    const snoozes = this.settings.value.snoozeUntilReset && limit.resetsAt > at;
    await this.threads.mark(id, { limit, ...(snoozes ? { snoozedUntil: limit.resetsAt } : {}) });
  }

  /** Something was said in the thread: it is no longer stopped. */
  async wentOn(id) {
    if (this.limitOf(id)) await this.threads.mark(id, { limit: null });
  }

  async tick() {
    const looks = [...this.threads.marks.byId.keys()].filter((id) => this.limitOf(id)).map((id) => this.look(id).catch((error) => this.problem(error, `limit ${id}`)));
    await atMost(RESUMES_MS, Promise.all(looks));
  }

  async look(id) {
    const limit = this.limitOf(id);
    if (Date.parse(this.threads.summary(id).updatedAt) - Date.parse(limit.at) > CONTINUED_ELSEWHERE_MS) return this.wentOn(id);
    const { resumesAt } = this.shown(id);
    const isDue = resumesAt !== null && Date.parse(resumesAt) <= this.now();
    const { archivedAt, settledAt, snoozedUntil, status } = this.threads.summary(id);
    if (!isDue || status?.kind === "waiting" || archivedAt || settledAt || snoozedUntil || this.threads.isElsewhere(id)) return;
    await this.resume(id);
  }

  async resume(id) {
    if (this.resuming.has(id)) return;
    this.resuming.add(id);
    try {
      const conversation = await this.threads.driven(id);
      const limit = this.limitOf(id);
      if (!limit) throw new Error("Aucune limite d'usage n'arrête ce thread.");
      const wasSaid = conversation.timeline.items.has(limit.id);
      const { resumedAfter } = this.threads.marks.get(id);
      await this.threads.mark(id, { resumedAfter: limit.resetsAt });
      if (wasSaid) return await this.wentOn(id);
      await conversation.tell({ id: limit.id, text: RESUME_TEXT }).catch(async (error) => {
        // Stopped before Claude had it, this reset has not been used.
        if (error instanceof StartRevoked) await this.threads.mark(id, { resumedAfter, ...(error instanceof Withdrawn ? { limit: { ...limit, id: randomUUID() } } : {}) });
        throw error;
      });
    } finally {
      this.resuming.delete(id);
    }
  }
}
