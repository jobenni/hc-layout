// What the usage page works out from the engine's figures. No host call here.

import { tokenCount } from "../ui/format.js";

/** @typedef {import("../engine/protocol/usage.d.ts").UsageSummary} UsageSummary */
/** @typedef {import("../engine/protocol/usage.d.ts").UsageTotals} UsageTotals */

export const METRICS = [{ id: "cost", label: "Coût" }, { id: "tokens", label: "Jetons" }, { id: "limits", label: "Limites" }];
export const PERIODS = [{ id: 1, label: "Jour" }, { id: 7, label: "7 jours" }, { id: 30, label: "30 jours" }, { id: 90, label: "90 jours" }];
export const BREAKDOWNS = [{ id: "models", label: "Modèle" }, { id: "days", label: "Jour" }, { id: "projects", label: "Projet" }, { id: "accounts", label: "Compte" }, { id: "threads", label: "Thread" }];

export const OTHERS = "autres";
const SLOTS = 8;
const SERIES_SHOWN = 6;

/** Null when no price is known: unknown, not free. */
export const valueOf = (totals, metric) => (metric === "tokens" ? totals.totalTokens : totals.costUsd);

/** A share in words: « 42 % », « 0,4 % ». */
export function percentText(share) {
  const percent = share * 100;
  if (percent === 0) return "0 %";
  if (percent < 0.1) return "< 0,1 %";
  return `${percent < 10 ? String(Math.round(percent * 10) / 10).replace(".", ",") : Math.round(percent)} %`;
}

/** 119990 → « 119 990 ». */
export const grouped = (count) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");

export function money(amount) {
  const [whole, cents] = amount.toFixed(amount >= 1000 ? 0 : 2).split(".");
  return `${grouped(whole)}${cents ? `,${cents}` : ""} $`;
}

const BILLION = 1e9;

/** Tokens with billions, which a month of cache reads reaches: « 16,95 Md », « 440M », « 84,2k ». */
export const tokensText = (count) => (count < BILLION ? tokenCount(count) : `${String(Math.round(count / (BILLION / 100)) / 100).replace(".", ",")} Md`);

export const amountText = (value, metric) => (metric === "tokens" ? tokensText(value) : money(value));

/** A tick of the chart: whole dollars as soon as the steps are. */
export const tickText = (value, metric) => (value === 0 ? "0" : metric === "cost" && Number.isInteger(value) ? `${grouped(value)} $` : amountText(value, metric));

export const counted = (count, one, many = `${one}s`) => `${grouped(count)} ${count > 1 ? many : one}`;

/**
 * Each model's color slot, for good: those already known keep theirs, new ones take the next free slot.
 * Past the last slot a model is drawn among the others.
 */
export function withNewModels(known, models) {
  const missing = models.filter((model) => !known.includes(model));
  return missing.length === 0 || known.length >= SLOTS ? known : [...known, ...missing].slice(0, SLOTS);
}

/** The models drawn on their own, in slot order so neighbors in a stack stay apart, then the rest together. */
export function seriesOf(summary, metric, slots) {
  const ranked = summary.models.filter((model) => (valueOf(model, metric) ?? 0) > 0).sort((a, b) => valueOf(b, metric) - valueOf(a, metric));
  const own = ranked.filter(({ model }) => slots.includes(model)).slice(0, SERIES_SHOWN).map(({ model }) => model);
  const named = slots.flatMap((model, slot) => (own.includes(model) ? [{ id: model, slot }] : []));
  return named.length < ranked.length ? [...named, { id: OTHERS, slot: null }] : named;
}

/** One column a day, or an hour when the window is a single day: the value of each series, those at zero left out. */
export function usageColumns(summary, metric, series) {
  const named = new Set(series.map(({ id }) => id));
  const slices = summary.hours
    ? summary.hours.map(({ at, ...slice }) => ({ ...slice, id: at, label: hourLabel(at), title: `${fullDayLabel(summary.since)} à ${hourLabel(at)}` }))
    : summary.days.map(({ day, ...slice }) => ({ ...slice, id: day, label: dayLabel(day), title: fullDayLabel(day) }));
  return slices.map(({ id: key, label, title, models, ...totals }) => {
    const values = new Map();
    for (const one of models) {
      const id = named.has(one.model) ? one.model : OTHERS;
      values.set(id, (values.get(id) ?? 0) + (valueOf(one, metric) ?? 0));
    }
    const parts = series.flatMap(({ id, slot }) => (values.get(id) > 0 ? [{ id, slot, value: values.get(id) }] : []));
    return { id: key, label, title, parts, total: parts.reduce((sum, part) => sum + part.value, 0), known: valueOf(totals, metric) !== null || totals.messages === 0 };
  });
}

/** Clean ticks from 0 to just above `peak`. */
export function niceScale(peak, count = 4) {
  if (peak <= 0) return { max: 1, ticks: [0] };
  const raw = peak / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((one) => one * magnitude >= raw) * magnitude;
  const steps = Math.ceil(peak / step - 1e-9);
  return { max: steps * step, ticks: Array.from({ length: steps + 1 }, (_, index) => index * step) };
}

/** Input, cache and output, in tokens or dollars. Thinking counts within the output. */
export function kindParts(totals, metric) {
  const amounts = metric === "tokens" ? totals.tokens : totals.costByKind;
  return [
    { id: "cacheRead", label: "Cache relu", slot: 0 }, { id: "cacheWrite", label: "Cache écrit", slot: 1 },
    { id: "input", label: "Entrée hors cache", slot: 2 }, { id: "output", label: "Sortie", slot: 3 },
  ].map((part) => ({ ...part, value: amounts[part.id] })).filter(({ value }) => value > 0);
}

const LEVELS = 4;

/** 0 for a day without use, then 1 to 4 by quarter of the days that have some. */
export function activityLevels(days) {
  const used = days.map((day) => day.totalTokens).filter((tokens) => tokens > 0).sort((a, b) => a - b);
  const bounds = Array.from({ length: LEVELS - 1 }, (_, index) => used[Math.floor(((index + 1) * used.length) / LEVELS)] ?? Infinity);
  return days.map(({ totalTokens }) => (totalTokens === 0 ? 0 : 1 + bounds.filter((bound) => totalTokens >= bound).length));
}

const localDate = (day) => new Date(`${day}T12:00:00`);
const mondayFirst = (day) => (localDate(day).getDay() + 6) % 7;

/** Weeks of seven places, Monday first; null outside the days asked for. */
export function calendarWeeks(days) {
  if (days.length === 0) return [];
  const levels = activityLevels(days);
  const places = [...Array(mondayFirst(days[0].day)).fill(null), ...days.map((day, index) => ({ ...day, level: levels[index] }))];
  while (places.length % 7 !== 0) places.push(null);
  return Array.from({ length: places.length / 7 }, (_, week) => places.slice(week * 7, week * 7 + 7));
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const WEEKDAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

export const dayLabel = (day) => { const date = localDate(day); return `${date.getDate()} ${MONTHS[date.getMonth()]}`; };
export const fullDayLabel = (day) => `${WEEKDAYS[localDate(day).getDay()]} ${dayLabel(day)}`;

const hourLabel = (at) => `${new Date(at).getHours()} h`;

/** The day before (-1) or after (1), as the engine names them. */
export function dayBeside(day, by) {
  const date = localDate(day);
  date.setDate(date.getDate() + by);
  return localDay(date);
}
export const localDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** A price per million tokens as a person writes it: « 5 », « 0,25 ». Null when it is no price. */
export function parsedPrice(text) {
  const price = /^\d+(?:[.,]\d+)?$/.test(text.trim()) ? Number(text.trim().replace(",", ".")) : NaN;
  return Number.isFinite(price) ? price : null;
}

/** The month to write above a week: when a month begins in it, and not right after another. */
export function monthLabels(weeks) {
  let last = -Infinity;
  return weeks.map((week, index) => {
    const first = week.find((day) => day !== null && localDate(day.day).getDate() <= 7 && mondayFirst(day.day) === 0);
    if (!first || index - last < 3) return null;
    last = index;
    return MONTHS[localDate(first.day).getMonth()];
  });
}

/** How far the read of the transcripts is, 0 to 100, or null when it is done. */
export const readingPercent = (reading) => (reading === null || reading === undefined ? null : reading.totalBytes === 0 ? 0 : Math.min(100, Math.floor((reading.readBytes / reading.totalBytes) * 100)));

const HOUR = 3600 * 1000;
const windowLength = (id) => (id === "five_hour" ? 5 * HOUR : id.startsWith("seven_day") || id.startsWith("model:") ? 7 * 24 * HOUR : null);
const PACE_SLACK = 5;

/**
 * A limit as it stands now. `elapsed` is the share of its window gone by, null when unknown; `pace` compares
 * it with the use. `over`: its reset has passed since it was read, so its figure no longer holds.
 */
export function limitState({ id, usedPercent, resetsAt }, now) {
  const length = windowLength(id);
  if (resetsAt === null) return { over: false, elapsed: null, pace: null };
  const left = Date.parse(resetsAt) - now;
  if (left <= 0) return { over: true, elapsed: null, pace: null };
  if (length === null || left > length) return { over: false, elapsed: null, pace: null };
  const elapsed = (1 - left / length) * 100;
  const ahead = usedPercent - elapsed;
  return { over: false, elapsed, pace: ahead > PACE_SLACK ? "fast" : ahead < -PACE_SLACK ? "slow" : "even" };
}

/** ab•••@•••.fr: enough to tell two logins apart. */
export function maskedEmail(email) {
  const [name, host = ""] = email.split("@");
  return `${name.slice(0, 1)}•••@•••${host.slice(host.lastIndexOf("."))}`;
}

/** Folders signed in to the same login share its limits: one card, all their names, the latest reading. */
export function distinctLogins(accounts) {
  const logins = new Map();
  for (const account of accounts) {
    const key = account.email ?? account.configDir;
    const known = logins.get(key);
    const latest = !known || (account.readAt ?? "") > (known.readAt ?? "") ? account : known;
    logins.set(key, { ...latest, name: known ? `${known.name}, ${account.name}` : account.name });
  }
  return [...logins.values()].sort((a, b) => (b.windows.length > 0) - (a.windows.length > 0));
}

/** « claude-opus-5-6-20261101 » → « Opus »: what the versions of a model share. */
export function familyOf(model) {
  const [, word] = /^claude-(?:\d[\d-]*-)?([a-z]+)/.exec(model) ?? [];
  return word ? word[0].toUpperCase() + word.slice(1) : model;
}

const addedAll = (all, read) => all.reduce((sum, one) => sum + read(one), 0);
const addedCost = (all) => (all.every(({ costUsd }) => costUsd === null) ? null : addedAll(all, ({ costUsd }) => costUsd ?? 0));
const addedFields = (all, read) => Object.fromEntries(Object.keys(read(all[0])).map((name) => [name, addedAll(all, (one) => read(one)[name])]));

function byFamily(models, merged) {
  const families = new Map();
  for (const one of models) families.set(familyOf(one.model), [...(families.get(familyOf(one.model)) ?? []), one]);
  return [...families].map(([model, all]) => ({ model, totalTokens: addedAll(all, ({ totalTokens }) => totalTokens), costUsd: addedCost(all), ...merged(all) })).sort((a, b) => b.totalTokens - a.totalTokens);
}

/** The same figures with a model's versions together. `threads` is null: one that used two versions would count twice. */
export function groupedByFamily(summary) {
  const slices = (list) => list?.map((slice) => ({ ...slice, models: byFamily(slice.models, () => ({})) })) ?? null;
  const models = byFamily(summary.models, (all) => ({
    threads: null, tokens: addedFields(all, ({ tokens }) => tokens), costByKind: addedFields(all, ({ costByKind }) => costByKind),
    ...addedFields(all, ({ messages, cacheSavingsUsd, unpricedMessages, unpricedTokens }) => ({ messages, cacheSavingsUsd, unpricedMessages, unpricedTokens })),
  }));
  return { ...summary, days: slices(summary.days), hours: slices(summary.hours), models };
}
