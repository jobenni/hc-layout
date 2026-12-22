// Revisions per topic, and the requests waiting for one of them to move.

import { randomUUID } from "node:crypto";

const HOLD_MS = 25000;
const GATHER_MS = 40;
const WATCHED_AFTER_MS = 10000;

export class Topics {
  /** open(topic): awaited before the revision is taken. read(topic, since): the value. */
  constructor({ open = async () => {}, read }) {
    this.open = open;
    this.read = read;
    this.epoch = randomUUID();
    this.revisions = new Map();
    this.waiting = new Set();
    this.askedAt = new Map();
  }

  revisionOf(topic) {
    return this.revisions.get(topic) ?? 1;
  }

  moved(topic) {
    this.movedTo(topic, this.revisionOf(topic) + 1);
  }

  /** For a topic whose value numbers its own changes. */
  movedTo(topic, revision) {
    if (revision <= this.revisionOf(topic)) return;
    this.revisions.set(topic, revision);
    for (const waiter of this.waiting) if (waiter.topics.has(topic)) waiter.wake();
  }

  isWatched(topic) {
    return Date.now() - (this.askedAt.get(topic) ?? 0) < WATCHED_AFTER_MS || [...this.waiting].some(({ topics }) => topics.has(topic));
  }

  watch(topics) {
    for (const topic of topics) this.askedAt.set(topic, Date.now());
  }

  async sync({ epoch = null, topics = {} }, signal) {
    const names = Object.keys(topics);
    const known = epoch === this.epoch ? topics : Object.fromEntries(names.map((topic) => [topic, 0]));
    this.watch(names);
    const failures = new Map();
    await Promise.all(names.map((topic) => this.open(topic).catch((error) => failures.set(topic, error))));
    if (!this.anyMoved(known)) await this.waitFor(known, signal);
    this.watch(names);
    const moved = {};
    for (const [topic, since] of Object.entries(known)) {
      const rev = this.revisionOf(topic);
      if (rev !== since) moved[topic] = { rev, full: since === 0, ...await this.valueOf(topic, since, failures.get(topic)) };
    }
    return { epoch: this.epoch, topics: moved };
  }

  async valueOf(topic, since, failure) {
    try {
      if (failure) throw failure;
      return { value: await this.read(topic, since) };
    } catch (error) {
      return { value: null, error: error.message };
    }
  }

  anyMoved(known) {
    return Object.entries(known).some(([topic, since]) => this.revisionOf(topic) !== since);
  }

  waitFor(known, signal) {
    return new Promise((resolve) => {
      const waiter = { topics: new Set(Object.keys(known)), wake: null };
      let gathering = null;
      const finish = () => {
        clearTimeout(hold);
        clearTimeout(gathering);
        this.waiting.delete(waiter);
        resolve();
      };
      waiter.wake = () => { gathering ??= setTimeout(finish, GATHER_MS); };
      const hold = setTimeout(finish, HOLD_MS);
      if (signal?.aborted) return finish();
      signal?.addEventListener("abort", finish, { once: true });
      this.waiting.add(waiter);
    });
  }
}
