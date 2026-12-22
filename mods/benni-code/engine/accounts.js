// Claude logins, one per config folder: who is signed in, what is left of the limits, the models and
// the commands on offer. Each reading comes from a running Claude and is kept for the next start.

import { basename } from "node:path";
import { Claude } from "./claude.js";
import { readJson, statePath, writeJson } from "./files.js";
import { ownPlace } from "./trust.js";

const READING_OLD_MS = 6 * 3600 * 1000;
const TRIED_AGAIN_MS = 3600 * 1000;
export const WINDOW_LABELS = { five_hour: "5 heures", seven_day: "7 jours", seven_day_opus: "7 jours, Opus", seven_day_sonnet: "7 jours, Sonnet" };

export const accountName = (configDir) => basename(configDir).replace(/^\.claude-?/, "") || "claude";
const readingFile = (configDir) => statePath("accounts", `${accountName(configDir)}.json`);
const isoOf = (time) => {
  const date = typeof time === "number" ? new Date(time * 1000) : time ? new Date(time) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
};
const windowOf = (id, label, usedPercent, resetsAt) => ({ id, label, usedPercent: Math.round(usedPercent * 10) / 10, resetsAt: isoOf(resetsAt) });

/** The stream counts from 0 to 1. */
export function windowsOfEvent({ unifiedWindows, rateLimitType, utilization, resetsAt }) {
  const windows = unifiedWindows ?? (rateLimitType && typeof utilization === "number" ? { [rateLimitType]: { utilization, resetsAt } } : {});
  return Object.entries(windows).filter(([, window]) => typeof window?.utilization === "number")
    .map(([id, window]) => windowOf(id, WINDOW_LABELS[id] ?? id, window.utilization * 100, window.resetsAt));
}

/** get_usage counts from 0 to 100, and answers no limits at all when the service refuses to say. */
export function windowsOfUsage({ rate_limits: limits }) {
  if (!limits) return [];
  const named = Object.entries(limits).filter(([id, window]) => WINDOW_LABELS[id] && typeof window?.utilization === "number")
    .map(([id, window]) => windowOf(id, WINDOW_LABELS[id], window.utilization, window.resets_at));
  const scoped = (limits.model_scoped ?? []).filter(({ utilization }) => typeof utilization === "number")
    .map(({ display_name: name, utilization, resets_at: resetsAt }) => windowOf(`model:${name}`, `7 jours, ${name}`, utilization, resetsAt));
  return [...named, ...scoped];
}

const modelOption = ({ value, displayName, description, supportedEffortLevels, supportsFastMode, resolvedModel }) => ({
  id: value, name: displayName, description: description ?? "", efforts: supportedEffortLevels ?? [], supportsFast: supportsFastMode === true, resolvedModel: resolvedModel ?? null,
});

export class Accounts {
  constructor(dirs, { now = Date.now } = {}) {
    this.dirs = dirs;
    this.readings = new Map(dirs.map((dir) => [dir, {}]));
    this.now = now;
    /** Login → when its limits were last asked for unasked, so that one that cannot answer is not asked at every round. */
    this.triedAt = new Map();
    this.asking = new Map();
    this.changed = () => {};
  }

  async load() {
    await Promise.all(this.dirs.map(async (dir) => this.readings.set(dir, await readJson(readingFile(dir), {}).catch(() => ({})))));
  }

  learn(configDir, reading) {
    const known = this.readings.get(configDir) ?? {};
    const next = { ...known, ...reading };
    if (JSON.stringify(next) === JSON.stringify(known)) return Promise.resolve();
    this.readings.set(configDir, next);
    this.changed();
    return writeJson(readingFile(configDir), next);
  }

  /** The answer to `initialize`. */
  learnSession(configDir, { account, models, commands }) {
    return this.learn(configDir, {
      email: account?.email ?? null, plan: account?.subscriptionType ?? null, sessionAt: new Date().toISOString(),
      models: (models ?? []).map(modelOption),
      commands: (commands ?? []).map(({ name, description, argumentHint }) => ({ name, description: description ?? "", argumentHint: argumentHint ?? "" })),
    });
  }

  learnWindows(configDir, windows) {
    if (windows.length === 0) return Promise.resolve();
    const known = this.readings.get(configDir)?.windows ?? [];
    const kept = known.filter(({ id }) => !windows.some((window) => window.id === id));
    return this.learn(configDir, { windows: [...windows, ...kept], readAt: new Date().toISOString() });
  }

  list() {
    return this.dirs.map((configDir) => {
      const { email = null, plan = null, windows = [], readAt = null, problem = null } = this.readings.get(configDir) ?? {};
      return { configDir, name: accountName(configDir), email, plan, windows, readAt, problem, models: this.models(configDir) };
    });
  }

  // A login never read borrows the models of another that is signed in.
  readModels(configDir) {
    const own = this.readings.get(configDir)?.models;
    return own ?? [...this.readings.values()].find(({ email, models }) => email && models?.length > 0)?.models ?? [];
  }

  models(configDir) {
    return this.readModels(configDir).map(({ resolvedModel, ...option }) => option);
  }

  /** The id the model menu uses for the model a transcript names. */
  modelId(configDir, name) {
    if (!name) return null;
    const models = this.readModels(configDir);
    if (models.some(({ id }) => id === name)) return name;
    return models.find(({ id, resolvedModel }) => id !== "default" && resolvedModel === name)?.id ?? name;
  }

  hasFast(configDir, model) {
    return this.readModels(configDir).some(({ id, supportsFast }) => id === model && supportsFast);
  }

  commands(configDir) {
    return this.readings.get(configDir)?.commands ?? [];
  }

  /** Asks a Claude that says nothing, so costs nothing, for each login whose limits were not read lately. */
  async readOld() {
    for (const configDir of this.dirs) {
      const { readAt = 0 } = this.readings.get(configDir) ?? {};
      const isRecent = this.now() - new Date(readAt).getTime() < READING_OLD_MS;
      if (isRecent || this.now() - (this.triedAt.get(configDir) ?? -Infinity) < TRIED_AGAIN_MS) continue;
      this.triedAt.set(configDir, this.now());
      await this.ask(configDir);
    }
  }

  /** Now, for one login or all of them; two at the same time share one question. */
  async refresh(configDir = null) {
    if (configDir !== null && !this.dirs.includes(configDir)) throw new Error("Compte inconnu");
    await Promise.all((configDir === null ? this.dirs : [configDir]).map((dir) => {
      if (!this.asking.has(dir)) this.asking.set(dir, this.askAndNote(dir).finally(() => this.asking.delete(dir)));
      return this.asking.get(dir);
    }));
    return this.list();
  }

  async askAndNote(configDir) {
    const problem = await this.ask(configDir).then(() => null, (error) => error.message);
    await this.learn(configDir, { problem });
  }

  async ask(configDir) {
    const claude = new Claude({ place: ownPlace(configDir), permissionMode: "default", bare: true });
    try {
      await this.learnSession(configDir, await claude.control({ subtype: "initialize", hooks: {} }));
      await this.learnWindows(configDir, windowsOfUsage(await claude.control({ subtype: "get_usage" })));
    } finally {
      claude.stop();
    }
  }
}
