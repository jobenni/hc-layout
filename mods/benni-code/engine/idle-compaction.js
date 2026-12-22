// Compacting a long conversation some time after its last turn, while Claude's cache still holds it. Only for
// turns this engine saw end: turning the setting on compacts none of the old threads.

const MINUTE_MS = Number(process.env.BENNI_ENGINE_MINUTE_MS ?? 60000);
const LONG_TOKENS = 200000;

export class IdleCompaction {
  /** Thread → when its last turn ended, until it is compacted or speaks again. */
  endedAt = new Map();
  compacting = new Set();

  constructor({ threads, settings, now = Date.now, problem = () => {} }) {
    Object.assign(this, { threads, settings, now, problem });
    threads.on("finished", (id) => this.finished(id));
  }

  /** A compaction ends a turn too: it is not followed by another, and tells the person nothing new. */
  finished(id) {
    if (this.compacting.delete(id)) this.endedAt.delete(id);
    else this.endedAt.set(id, this.now());
  }

  async tick() {
    const { compactIdleAfterMinutes: minutes } = this.settings.value;
    if (minutes === null) return;
    const due = [...this.endedAt].filter(([, at]) => this.now() - at >= minutes * MINUTE_MS).map(([id]) => id);
    for (const id of due) await this.compact(id).catch((error) => this.problem(error, `compact ${id}`));
  }

  async compact(id) {
    this.endedAt.delete(id);
    const { deletedAt, context, unread } = this.threads.marks.get(id);
    if (deletedAt || !(context?.usedTokens >= LONG_TOKENS)) return;
    const { status, archivedAt, settledAt, queued } = this.threads.summary(id);
    if (status.kind !== "idle" || archivedAt || settledAt || queued > 0) return;
    const conversation = await this.threads.driven(id);
    this.compacting.add(id);
    const quiet = new Promise((resolve) => { conversation.once("finished", resolve); });
    try {
      await conversation.send({ text: "/compact" });
    } catch (error) {
      this.compacting.delete(id);
      throw error;
    }
    quiet.then(() => this.threads.mark(id, { unread: unread === true })).catch((error) => this.problem(error, `compact ${id}`));
  }
}
