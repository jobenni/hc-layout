// When a thread deserves an alert, from two states of the list. No host call here.

import { needsMe } from "./sidebar-model.js";

/** @typedef {import("../engine/protocol.d.ts").ThreadSummary} ThreadSummary */

const isSnoozed = (thread, now) => thread.snoozedUntil !== null && Date.parse(thread.snoozedUntil) > now;
const isDriven = (thread) => thread.status.kind !== "elsewhere";
const wasBusy = (thread) => ["starting", "working", "compacting", "waiting"].includes(thread.status.kind);

/**
 * What happened to one thread: "needs" (it waits for the person), "failed", "done", or null.
 * Silent: a first sighting, an archived thread, one that slept when it happened (the engine wakes it at once, so
 * the state before counts), and a session another program runs, which has its own alerts.
 * @param {ThreadSummary | undefined} before @param {ThreadSummary} after
 */
export function alertOf(before, after, now) {
  if (!before || after.archivedAt || isSnoozed(before, now) || isSnoozed(after, now) || !isDriven(before) || !isDriven(after)) return null;
  if (after.status.kind === "waiting") return before.status.kind === "waiting" && before.status.since === after.status.since ? null : "needs";
  if (after.status.kind === "failed") return before.status.kind === "failed" && before.status.at === after.status.at ? null : "failed";
  if (after.status.kind !== "idle" || !after.unread) return null;
  return !before.unread || wasBusy(before) ? "done" : null;
}

/** Follows the list for the whole window: several copies may show it the same state, or an older one, in any order. */
export class AlertWatch {
  constructor() {
    this.epoch = null;
    this.rev = 0;
    this.seen = new Map();
  }

  /** @returns {{ thread: ThreadSummary, kind: "needs" | "failed" | "done" }[]} */
  observe({ epoch, rev, threads, now }) {
    const isNewRun = epoch !== this.epoch;
    if (!isNewRun && rev <= this.rev) return [];
    const before = isNewRun ? new Map() : this.seen;
    this.epoch = epoch;
    this.rev = rev;
    this.seen = new Map(threads.map((thread) => [thread.id, thread]));
    return threads.map((thread) => ({ thread, kind: alertOf(before.get(thread.id), thread, now) })).filter(({ kind }) => kind !== null);
  }
}

const REASONS = { approval: "attend ton autorisation", answer: "te pose une question", plan: "propose un plan", trust: "attend que tu fasses confiance à son dossier" };

export function alertText({ thread, kind }, projectName) {
  const what = kind === "needs" ? `Claude ${REASONS[thread.status.for]}` : kind === "failed" ? "Le tour a échoué" : "Claude a fini";
  return { title: thread.title, body: `${what} · ${projectName}` };
}

/** The Dock badge: how many threads wait for the person or finished unseen. */
export function badgeCount(threads, now) {
  return threads.filter((thread) => !thread.archivedAt && !isSnoozed(thread, now) && isDriven(thread) && (needsMe(thread) || (thread.unread && !thread.settledAt && thread.status.kind === "idle"))).length;
}
