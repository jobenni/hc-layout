// Pull requests watched for a thread. Each is read once for all the threads that watch it; what changed is
// saved with what was seen, in one write, then sent to the thread when it can hear it.

import { randomUUID } from "node:crypto";
import { gatherNews, whatChanged } from "./news.js";
import { newsText } from "./news-text.js";
import { StartRevoked, TrustRefused, Withdrawn } from "../start-order.js";
import { atMost } from "../beats.js";

export const READ_EVERY_MS = 2 * 60 * 1000;
const READ_AT_MOST_EVERY_MS = 30 * 60 * 1000;
const READS_AT_ONCE = 3;
const DELIVERIES_MS = 5000;
const COMMENT_WAKES_MAX = 10;
const LIMIT_WITHOUT_RESET_MS = 3600 * 1000;
const HELD = {
  elsewhere: "Ce thread est ouvert dans un autre programme.",
  bypass: "Ce thread contourne les autorisations : un texte écrit par d'autres ne le réveille pas tout seul.",
  interrupted: "Tu as interrompu ce thread.",
  failed: "Claude n'a pas pu lire ce message : son dernier lancement a échoué.",
  untrusted: "Tu n'as pas fait confiance au dossier de ce thread.",
  comments: `Des commentaires l'ont déjà réveillé ${COMMENT_WAKES_MAX} fois de suite.`,
};

export class PullWatches {
  /** Per thread, the sending under way. */
  delivering = new Map();
  /** Per pull request: { readAt, problem, failures, nextAt }. */
  readings = new Map();

  /**
   * threads: Threads, or what this uses of it. readPull({ project, number }) → { detail, activity };
   * keyOf({ project, number }) → the same key for one pull request seen from two projects.
   */
  constructor({ threads, readPull, keyOf, now = Date.now, everyMs = READ_EVERY_MS, problem = () => {} }) {
    Object.assign(this, { threads, readPull, keyOf, now, everyMs, problem });
  }

  watchOf(id) {
    return this.threads.marks.get(id).watch ?? null;
  }

  watched() {
    return [...this.threads.marks.byId.keys()].filter((id) => this.watchOf(id));
  }

  keyFor({ project, number }) {
    try {
      return this.keyOf({ project, number });
    } catch {
      return `${project}#${number}`;
    }
  }

  readingOf(watch) {
    return this.readings.get(this.keyFor(watch)) ?? { readAt: null, problem: null, failures: 0, nextAt: 0 };
  }

  // ── What the views see ──────────────────────────────────────────────────────────────────────

  shown(id) {
    const watch = this.watchOf(id);
    if (!watch) return null;
    const { project, number, title, url, since, news } = watch;
    const { readAt, problem } = this.readingOf(watch);
    return { project, number, title, url, since, readAt: readAt ?? watch.readAt ?? null, problem, news: news && { message: news.id, at: news.at, ...this.waitFor(id, news) } };
  }

  /** The message that waits, as one of the thread's queue. */
  queued(id) {
    const watch = this.watchOf(id);
    return watch?.news ? [{ id: watch.news.id, text: newsText(watch, watch.news), attachments: [], at: watch.news.at, automatic: "watch" }] : [];
  }

  // ── On and off ──────────────────────────────────────────────────────────────────────────────

  async start(id, { project, number }) {
    const known = this.watchOf(id);
    if (known?.number === number && known.project === project) return this.shown(id);
    const { detail, activity } = await this.readPull({ project, number });
    if (["merged", "closed"].includes(detail.state)) throw new Error(`La pull request n° ${number} est déjà ${detail.state === "merged" ? "fusionnée" : "fermée"}.`);
    const at = new Date(this.now()).toISOString();
    const watch = { project, number, title: detail.title, url: detail.url, since: at, readAt: at, seen: whatChanged(null, detail, activity).seen, news: null, commentWakes: 0 };
    this.noteRead(this.keyFor(watch));
    await this.threads.mark(id, { watch });
    return this.shown(id);
  }

  async stop(id) {
    if (this.watchOf(id)) await this.threads.mark(id, { watch: null });
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────────

  noteRead(key) {
    this.readings.set(key, { readAt: new Date(this.now()).toISOString(), problem: null, failures: 0, nextAt: this.now() + this.everyMs });
  }

  noteFailure(key, error) {
    const { readAt = null, failures = 0 } = this.readings.get(key) ?? {};
    const pause = Math.min(this.everyMs * 2 ** (failures + 1), READ_AT_MOST_EVERY_MS);
    this.readings.set(key, { readAt, problem: error.message, failures: failures + 1, nextAt: this.now() + pause });
  }

  async tick() {
    const watchers = Map.groupBy(this.watched(), (id) => this.keyFor(this.watchOf(id)));
    for (const key of this.readings.keys()) if (!watchers.has(key)) this.readings.delete(key);
    const due = [...watchers].filter(([key]) => (this.readings.get(key)?.nextAt ?? 0) <= this.now());
    await Promise.all(Array.from({ length: READS_AT_ONCE }, async () => {
      for (let next = due.shift(); next; next = due.shift()) await this.readFor(...next);
    }));
    await atMost(DELIVERIES_MS, Promise.all(this.watched().map((id) => this.deliver(id))));
  }

  async readFor(key, ids) {
    let read;
    try {
      const { project, number } = this.watchOf(ids[0]);
      read = await this.readPull({ project, number });
    } catch (error) {
      this.noteFailure(key, error);
      ids.forEach((id) => this.threads.publishOne(id));
      return;
    }
    this.noteRead(key);
    await Promise.all(ids.map((id) => this.learn(id, key, read)));
  }

  /** What was read, against what this thread knew. Its watch may have changed while the forge answered. */
  async learn(id, key, { detail, activity }) {
    const watch = this.watchOf(id);
    // News being sent right now would hide what is added to it: the next read finds it again.
    if (!watch || this.keyFor(watch) !== key || this.delivering.has(id)) return;
    if (["merged", "closed"].includes(detail.state)) {
      this.threads.pullRequestRead(id, detail);
      await this.threads.mark(id, { watch: null });
      return;
    }
    const at = new Date(this.now()).toISOString();
    const { seen, ...changes } = whatChanged(watch.seen, detail, activity);
    const next = { ...watch, title: detail.title, seen, news: gatherNews(watch.news, changes, detail, at), commentWakes: seen.head === watch.seen.head ? watch.commentWakes : 0 };
    if (JSON.stringify(next) === JSON.stringify(watch)) this.threads.publishOne(id);
    else await this.threads.mark(id, { watch: { ...next, readAt: at } });
  }

  // ── Telling the thread ──────────────────────────────────────────────────────────────────────

  whyHeld(id, news) {
    if (news.heldBecause) return news.heldBecause;
    if (this.threads.isElsewhere(id)) return "elsewhere";
    if (this.threads.runtimeModeOf(id) === "bypassPermissions") return "bypass";
    if (this.threads.wasInterrupted(id)) return "interrupted";
    const onlyRemarks = news.checks.length === 0 && !news.conflicting;
    return onlyRemarks && this.watchOf(id).commentWakes >= COMMENT_WAKES_MAX ? "comments" : null;
  }

  waitFor(id, news) {
    const held = this.whyHeld(id, news);
    if (held) return { waitsFor: "person", why: HELD[held] };
    return { waitsFor: this.isLimited(id) ? "limit" : "turn", why: null };
  }

  isLimited(id) {
    const { limit } = this.threads.marks.get(id);
    return Boolean(limit) && this.now() < (limit.resetsAt ? Date.parse(limit.resetsAt) : Date.parse(limit.at) + LIMIT_WITHOUT_RESET_MS);
  }

  /** Sends the news if the thread can hear it now. Called again on every beat and when a turn ends. */
  async deliver(id) {
    if (!this.watchOf(id)?.news || this.delivering.has(id)) return;
    await this.alone(id, () => this.tryToSay(id)).catch((error) => this.problem(error, `watch ${id}`));
  }

  /** One sending at a time per thread; a second one waits for the first. */
  async alone(id, send) {
    while (this.delivering.has(id)) await this.delivering.get(id).catch(() => {});
    const sending = send();
    this.delivering.set(id, sending);
    try {
      await sending;
    } finally {
      this.delivering.delete(id);
    }
  }

  async tryToSay(id) {
    const conversation = await this.threads.open(id);
    await this.threads.readElsewhere();
    const news = this.watchOf(id)?.news;
    if (!news) return;
    // The engine died between saying it and noting so.
    if (conversation.timeline.items.has(news.id)) return await this.told(id, news);
    const held = this.whyHeld(id, news);
    if (held) return await this.hold(id, news, held);
    if (this.isLimited(id) || conversation.isOccupied) return;
    try {
      await this.say(id, conversation, news);
    } catch (error) {
      // Stopped by the person or with this engine, it is said later; a Claude that does not start would be tried for ever.
      if (!(error instanceof StartRevoked)) await this.hold(id, news, error instanceof TrustRefused ? "untrusted" : "failed");
      throw error;
    }
  }

  async say(id, conversation, news, { steer = false } = {}) {
    await conversation.tell({ id: news.id, text: newsText(this.watchOf(id), news), steer }).catch(async (error) => {
      if (error instanceof Withdrawn) await this.renameNews(id, news);
      throw error;
    });
    await this.told(id, news);
  }

  async renameNews(id, { id: former }) {
    const watch = this.watchOf(id);
    if (watch?.news?.id === former) await this.threads.mark(id, { watch: { ...watch, news: { ...watch.news, id: randomUUID() } } });
  }

  async told(id, { checks, conflicting }) {
    const watch = this.watchOf(id);
    if (watch) await this.threads.mark(id, { reopenedAt: new Date(this.now()).toISOString(), watch: { ...watch, news: null, commentWakes: checks.length > 0 || conflicting ? 0 : watch.commentWakes + 1 } });
  }

  /** From here on only the person sends it, whatever becomes of the thread. */
  async hold(id, news, heldBecause) {
    if (news.heldBecause || this.watchOf(id)?.news?.id !== news.id) return;
    await this.threads.mark(id, { unread: true, snoozedUntil: null, watch: { ...this.watchOf(id), news: { ...news, heldBecause } } });
  }

  // ── What the person decides of it, from the queue ───────────────────────────────────────────

  isNews(id, message) {
    return this.watchOf(id)?.news?.id === message;
  }

  async drop(id) {
    await this.threads.mark(id, { watch: { ...this.watchOf(id), news: null, commentWakes: 0 } });
  }

  sendNow(id) {
    return this.alone(id, () => this.sayForPerson(id));
  }

  async sayForPerson(id) {
    const conversation = await this.threads.driven(id);
    const { news } = this.watchOf(id) ?? {};
    if (!news) throw new Error("Ce message n'est plus en attente");
    await this.say(id, conversation, news, { steer: true });
    const watch = this.watchOf(id);
    if (watch) await this.threads.mark(id, { watch: { ...watch, commentWakes: 0 } });
  }
}
