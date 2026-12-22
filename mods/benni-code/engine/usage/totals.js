// Sums of messages: per window, day, model, folder, account and thread.

import { costOf } from "./prices.js";
import { sameMessage } from "./transcript.js";

const HOUR_MS = 60 * 60 * 1000;
const KINDS = ["input", "cacheRead", "cacheWrite", "output"];
const zeroKinds = () => ({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });

const pad = (number) => String(number).padStart(2, "0");
export const dayOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The last `count` local days, oldest first, today included. */
export function lastDays(count, now = Date.now()) {
  const today = new Date(now);
  return Array.from({ length: count }, (_, index) => dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - index))));
}

// Half-hour time zones still start their hours on a half hour, never inside one: the day is asked once per half hour.
function dayReader() {
  const known = new Map();
  return (at) => {
    const slot = Math.floor(at / (HOUR_MS / 4));
    if (!known.has(slot)) known.set(slot, dayOf(new Date(at)));
    return known.get(slot);
  };
}

export class Totals {
  constructor() {
    Object.assign(this, { tokens: { ...zeroKinds(), thinking: 0 }, messages: 0, threadIds: new Set(), cost: zeroKinds(), cacheSavings: 0, unpricedMessages: 0, unpricedTokens: 0, lastAt: 0 });
  }

  add(message, cost, thread) {
    for (const kind of KINDS) this.tokens[kind] += message[kind];
    this.tokens.thinking += message.thinking;
    this.messages += 1;
    this.threadIds.add(thread);
    this.lastAt = Math.max(this.lastAt, message.at);
    if (cost) {
      for (const kind of KINDS) this.cost[kind] += cost[kind];
      this.cacheSavings += cost.cacheSavings;
    } else {
      this.unpricedMessages += 1;
      this.unpricedTokens += message.input + message.cacheRead + message.cacheWrite + message.output;
    }
  }

  value() {
    const sum = (kinds) => KINDS.reduce((total, kind) => total + kinds[kind], 0);
    const isUnknown = this.messages > 0 && this.unpricedMessages === this.messages;
    return {
      tokens: this.tokens, totalTokens: sum(this.tokens), messages: this.messages, threads: this.threadIds.size,
      costUsd: isUnknown ? null : sum(this.cost), costByKind: this.cost, cacheSavingsUsd: this.cacheSavings,
      unpricedMessages: this.unpricedMessages, unpricedTokens: this.unpricedTokens,
    };
  }
}

export class Groups {
  constructor() { this.byKey = new Map(); }

  of(key) {
    if (!this.byKey.has(key)) this.byKey.set(key, new Totals());
    return this.byKey.get(key);
  }

  list(name) {
    return [...this.byKey].map(([key, totals]) => ({ [name]: key, ...totals.value() })).sort((one, other) => other.totalTokens - one.totalTokens);
  }
}

/**
 * Each message once, with the thread, account and folder that first wrote it. A resumed, forked or
 * copied session repeats earlier messages in its own transcript: the oldest file keeps them.
 */
export function distinctMessages(files) {
  const folderByThread = new Map();
  for (const file of files) if (file.folder && (file.isMain || !folderByThread.has(file.thread))) folderByThread.set(file.thread, file.folder);
  const byId = new Map();
  for (const file of [...files].sort((one, other) => one.born - other.born)) {
    for (const message of file.messages.values()) {
      const known = byId.get(message.id);
      if (known) known.message = sameMessage(known.message, message);
      else byId.set(message.id, { message, thread: file.thread, configDir: file.configDir, folder: folderByThread.get(file.thread) ?? null });
    }
  }
  return [...byId.values()];
}

/** Only what one login, one model, or one model of one login used. */
export function narrowed(entries, { account = null, model = null } = {}) {
  if (account === null && model === null) return entries;
  return entries.filter(({ message, configDir }) => (account === null || configDir === account) && (model === null || message.model === model));
}

const modelsOf = (groups) => groups.list("model").map(({ model, totalTokens, costUsd }) => ({ model, totalTokens, costUsd }));

/** Every hour of a local day, empty ones included: 23 or 25 of them when the clocks change. */
export function hoursOf(entries, prices, day) {
  const [year, month, date] = day.split("-").map(Number);
  const [start, end] = [new Date(year, month - 1, date).getTime(), new Date(year, month - 1, date + 1).getTime()];
  const hours = Array.from({ length: Math.round((end - start) / HOUR_MS) }, (_, index) => ({ at: new Date(start + index * HOUR_MS).toISOString(), totals: new Totals(), models: new Groups() }));
  for (const { message, thread } of entries) {
    const hour = message.at >= start ? hours[Math.floor((message.at - start) / HOUR_MS)] : null;
    if (!hour) continue;
    const cost = costOf(prices, message);
    hour.totals.add(message, cost, thread);
    hour.models.of(message.model).add(message, cost, thread);
  }
  return hours.map(({ at, totals, models }) => ({ at, ...totals.value(), models: modelsOf(models) }));
}

export function summaryOf(entries, prices, dayNames) {
  const readDay = dayReader();
  const wanted = new Set(dayNames);
  const totals = new Totals();
  const [days, models, folders, accounts] = [new Groups(), new Groups(), new Groups(), new Groups()];
  const modelsByDay = new Map(dayNames.map((day) => [day, new Groups()]));
  for (const { message, thread, configDir, folder } of entries) {
    const day = readDay(message.at);
    if (!wanted.has(day)) continue;
    const cost = costOf(prices, message);
    for (const group of [totals, days.of(day), models.of(message.model), folders.of(folder), accounts.of(configDir), modelsByDay.get(day).of(message.model)]) group.add(message, cost, thread);
  }
  return {
    totals: totals.value(),
    days: dayNames.map((day) => ({ day, ...days.of(day).value(), models: modelsOf(modelsByDay.get(day)) })),
    models: models.list("model"), folders: folders.list("folder"), accounts: accounts.list("configDir"),
  };
}

export function calendarOf(entries, prices, dayNames) {
  const readDay = dayReader();
  const days = new Groups();
  for (const { message, thread } of entries) days.of(readDay(message.at)).add(message, costOf(prices, message), thread);
  const list = dayNames.map((day) => {
    const { totalTokens, costUsd, messages, threads } = days.of(day).value();
    return { day, totalTokens, costUsd, messages, threads };
  });
  let run = 0;
  let longestStreak = 0;
  for (const { messages } of list) { run = messages > 0 ? run + 1 : 0; longestStreak = Math.max(longestStreak, run); }
  // Today may simply not have started yet: it does not break the streak.
  const settled = list.at(-1)?.messages === 0 ? list.slice(0, -1) : list;
  const lastEmpty = settled.findLastIndex(({ messages }) => messages === 0);
  return { days: list, activeDays: list.filter(({ messages }) => messages > 0).length, currentStreak: settled.length - 1 - lastEmpty, longestStreak };
}

export function threadsOf(entries, prices, dayNames) {
  const readDay = dayReader();
  const wanted = new Set(dayNames);
  const threads = new Groups();
  const folderByThread = new Map();
  for (const { message, thread, folder } of entries) {
    if (!wanted.has(readDay(message.at))) continue;
    threads.of(thread).add(message, costOf(prices, message), thread);
    folderByThread.set(thread, folder);
  }
  return threads.list("thread").map((thread) => ({ ...thread, folder: folderByThread.get(thread.thread), lastAt: new Date(threads.of(thread.thread).lastAt).toISOString() }));
}

/** ids: its Claude sessions. */
export function threadOf(entries, prices, ids) {
  const totals = new Totals();
  const models = new Groups();
  for (const { message, thread } of entries) {
    if (!ids.includes(thread)) continue;
    const cost = costOf(prices, message);
    totals.add(message, cost, thread);
    models.of(message.model).add(message, cost, thread);
  }
  return { totals: totals.value(), models: models.list("model") };
}
