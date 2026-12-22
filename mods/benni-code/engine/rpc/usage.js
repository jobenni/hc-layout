// Usage: what every Claude Code session on this machine consumed (types in protocol/usage.d.ts).

import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { statePath } from "../files.js";
import { Usage } from "../usage/usage.js";
import { onBeat } from "../beats.js";

const WINDOWS = [1, 7, 30, 90];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR_MAX_DAYS = 400;
const KEEP_CHECKED_EVERY_MS = 3600 * 1000;
const KEEP_AFTER_MS = 12 * 3600 * 1000;

const accountName = (configDir) => basename(configDir).replace(/^\.claude-?/, "") || "principal";

function windowOf({ days, day = null }) {
  if (!WINDOWS.includes(days)) throw new Error("La période est de 1, 7, 30 ou 90 jours");
  if (day !== null && (days !== 1 || !DAY.test(day) || Number.isNaN(Date.parse(day)))) throw new Error("Un jour s'écrit 2026-12-22, avec une période de 1 jour");
  return { days, day };
}

const filterOf = ({ account = null, model = null }) => ({ account, model });

/** Several folders (worktrees, subfolders) make one project; their threads never overlap, so counts add up. */
function addedUp(one, other) {
  const added = (left, right) => Object.fromEntries(Object.keys(left).map((key) => [key, left[key] + right[key]]));
  const { tokens, costByKind, costUsd } = one;
  const counts = ["totalTokens", "messages", "threads", "cacheSavingsUsd", "unpricedMessages", "unpricedTokens"];
  return {
    ...one,
    tokens: added(tokens, other.tokens), costByKind: added(costByKind, other.costByKind),
    costUsd: costUsd === null && other.costUsd === null ? null : (costUsd ?? 0) + (other.costUsd ?? 0),
    ...Object.fromEntries(counts.map((count) => [count, one[count] + other[count]])),
  };
}

export const methods = (engine) => {
  const usageFile = statePath("usage", "messages.json");
  const usage = new Usage({
    dirs: engine.sessions.dirs, usageFile, pricesFile: statePath("usage", "prices.json"), ownPricesFile: statePath("usage", "own-prices.json"),
    onMoved: () => engine.topics.moved("usage"),
  });
  engine.registerTopic("usage", { read: () => null });
  engine.onStop(() => usage.stop());
  // Claude deletes transcripts after a month: they are read twice a day, whether the page is opened or not.
  onBeat(engine, "usage", KEEP_CHECKED_EVERY_MS, async () => {
    const savedAt = (await stat(usageFile).catch(() => null))?.mtimeMs ?? 0;
    if (Date.now() - savedAt > KEEP_AFTER_MS) await usage.ask("keep");
  });

  const projectOf = async (folder) => (folder ? (await engine.projects.folderOf(folder)).project : null);

  async function projectsOf(folders) {
    const byProject = new Map();
    for (const { folder, ...totals } of folders) {
      const project = await projectOf(folder);
      if (!project) continue;
      const known = byProject.get(project.id);
      const own = { project: project.id, name: project.name, folder: project.folder, ...totals };
      byProject.set(project.id, known ? addedUp(known, own) : own);
    }
    return [...byProject.values()].sort((one, other) => other.totalTokens - one.totalTokens);
  }

  /** Sessions a thread went through when its context was cleared make one line. */
  function byThread(sessions) {
    const lines = new Map();
    for (const session of sessions) {
      const thread = engine.threads.threadOf(session.thread);
      const known = lines.get(thread);
      lines.set(thread, { ...(known ? { ...addedUp(known, session), threads: 1, lastAt: [known.lastAt, session.lastAt].sort().at(-1) } : session), thread });
    }
    return [...lines.values()];
  }

  return {
    "usage.summary": async ({ refresh = false, ...asked }) => {
      const { answer: { folders, accounts, ...summary }, reading } = await usage.ask("summary", { ...windowOf(asked), filter: filterOf(asked), refresh });
      return { ...summary, reading, accounts: accounts.map((account) => ({ ...account, name: accountName(account.configDir) })), projects: await projectsOf(folders) };
    },
    "usage.calendar": async ({ days = 365, ...asked } = {}) => {
      const { answer, reading } = await usage.ask("calendar", { days: Math.min(Math.max(1, Math.trunc(days)), CALENDAR_MAX_DAYS), filter: filterOf(asked) });
      return { ...answer, reading };
    },
    "usage.threads": async ({ project = null, limit = 50, ...asked }) => {
      const { answer, reading } = await usage.ask("threads", { ...windowOf(asked), filter: filterOf(asked) });
      const threads = [];
      for (const { folder, ...thread } of byThread(answer)) {
        if (threads.length >= limit) break;
        const own = await projectOf(folder);
        if (project !== null && own?.id !== project) continue;
        threads.push({ ...thread, title: engine.sessions.byId.get(thread.thread)?.title ?? null, project: own?.id ?? null });
      }
      return { threads, reading };
    },
    "usage.setPrice": async ({ model, price }) => (await usage.ask("setPrice", { model, price })).answer,
    "usage.thread": async ({ id }) => {
      const { answer, reading } = await usage.ask("thread", { ids: engine.threads.sessionsOf(id) });
      return { ...answer, reading };
    },
  };
};
