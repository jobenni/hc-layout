// When the panel opens by itself: what the thread shown gained since the last look. No host call here.

/** @typedef {import("../engine/protocol.d.ts").ThreadDetail} ThreadDetail */

const seenIn = ({ summary, items, subagents }) => ({
  thread: summary.id,
  turnsWithFiles: items.filter((item) => item.kind === "turnEnd" && item.files.length > 0).length,
  subagents: new Set(subagents.map(({ id }) => id)),
  pullRequest: summary.pullRequest?.number ?? null,
});

export class PanelWatch {
  before = null;

  /**
   * The thread's own past is no news: the first look at one only remembers.
   * @param {ThreadDetail} detail
   * @returns {("diff" | "subagent" | "pullRequest")[]} what is new, the pull request first
   */
  observe(detail) {
    const { before } = this;
    const now = seenIn(detail);
    this.before = now;
    if (before === null || before.thread !== now.thread) return [];
    return [
      ...(now.pullRequest !== null && now.pullRequest !== before.pullRequest ? ["pullRequest"] : []),
      ...(now.turnsWithFiles > before.turnsWithFiles ? ["diff"] : []),
      ...(detail.subagents.some(({ id, state }) => state === "running" && !before.subagents.has(id)) ? ["subagent"] : []),
    ];
  }
}
