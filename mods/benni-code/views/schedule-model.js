// Scheduled tasks between the engine's words (crons, minutes) and the form's. No host call here.

/** @typedef {import("../engine/protocol/schedule.d.ts").TaskTiming} TaskTiming */
/** @typedef {import("../engine/protocol/schedule.d.ts").ScheduledTask} ScheduledTask */

import { parseWakeTime } from "./sidebar-model.js";

// Monday first, by the number a cron gives the day.
export const WEEKDAYS = [
  { id: 1, short: "Lun.", name: "lundi" }, { id: 2, short: "Mar.", name: "mardi" }, { id: 3, short: "Mer.", name: "mercredi" }, { id: 4, short: "Jeu.", name: "jeudi" },
  { id: 5, short: "Ven.", name: "vendredi" }, { id: 6, short: "Sam.", name: "samedi" }, { id: 0, short: "Dim.", name: "dimanche" },
];
export const TIMING_MODES = [{ id: "once", label: "Une fois" }, { id: "daily", label: "Régulièrement" }, { id: "interval", label: "Intervalle" }, { id: "cron", label: "Cron" }];
export const UNITS = [{ id: 1, label: "minutes" }, { id: 60, label: "heures" }, { id: 1440, label: "jours" }];

const EVERY_DAY = WEEKDAYS.map(({ id }) => id);
const WORK_WEEK = [1, 2, 3, 4, 5];
const sameDays = (a, b) => a.length === b.length && a.every((day) => b.includes(day));
const inWeekOrder = (days) => EVERY_DAY.filter((day) => days.includes(day));
const twoDigits = (value) => String(value).padStart(2, "0");

function weekdaysOf(field) {
  if (field === "*") return EVERY_DAY;
  const days = new Set();
  for (const part of field.split(",")) {
    const [, from, to = from] = /^([0-7])(?:-([0-7]))?$/.exec(part) ?? [];
    if (from === undefined || Number(to) < Number(from)) return null;
    for (let day = Number(from); day <= Number(to); day++) days.add(day % 7);
  }
  return inWeekOrder([...days]);
}

/** « 30 9 * * 1-5 » → { time: "09:30", days: [1…5] }; null for a cron that says more than an hour and days. */
export function dailyOfCron(expression) {
  const [, minute, hour, days] = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(expression.trim().replace(/\s+/g, " ")) ?? [];
  const weekdays = days === undefined ? null : weekdaysOf(days);
  return weekdays === null ? null : { time: `${twoDigits(hour)}:${twoDigits(minute)}`, days: weekdays };
}

/** « 9:30 », « 9h30 », « 9h » → { hour, minute }; null when it is no time of day. */
export function parsedTime(text) {
  const [, hour, minute = "0"] = /^\s*(\d{1,2})\s*(?:[:hH]\s*(\d{2})?)?\s*$/.exec(text) ?? [];
  if (hour === undefined || Number(hour) > 23 || Number(minute) > 59) return null;
  return { hour: Number(hour), minute: Number(minute) };
}

/** « 24/12/2026 09:30 », which parseWakeTime reads back. */
export function writtenMoment(iso) {
  const date = new Date(iso);
  return `${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)}/${date.getFullYear()} ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
}

/** What the timing fields hold for a task: all three modes filled, one chosen. */
export function timingFields(timing) {
  const blank = { mode: "daily", time: "09:00", days: EVERY_DAY, every: "30", unit: 1, crons: "0 9 * * *", once: "" };
  if (!timing) return blank;
  if (timing.kind === "once") return { ...blank, mode: "once", once: writtenMoment(timing.at) };
  if (timing.kind === "interval") {
    const unit = [...UNITS].reverse().find(({ id }) => timing.everyMinutes % id === 0).id;
    return { ...blank, mode: "interval", every: String(timing.everyMinutes / unit), unit };
  }
  const daily = timing.expressions.length === 1 ? dailyOfCron(timing.expressions[0]) : null;
  const crons = timing.expressions.join("\n");
  return daily ? { ...blank, mode: "daily", ...daily, crons } : { ...blank, mode: "cron", crons };
}

/** The timing the fields say, or { problem } with what to put right. @returns {{ timing: TaskTiming, problem: null } | { timing: null, problem: string }} */
export function timingOfFields({ mode, time, days, every, unit, crons, once = "" }, now = Date.now()) {
  const wrong = (problem) => ({ timing: null, problem });
  if (mode === "once") {
    if (once.trim() === "") return wrong("Écris quand : demain 14h30, lundi, 25/12 9:00.");
    const at = parseWakeTime(once.trim(), now);
    return at ? { timing: { kind: "once", at }, problem: null } : wrong("Je ne comprends pas cette date, ou elle est passée.");
  }
  if (mode === "interval") {
    const count = Number(every.trim());
    return Number.isInteger(count) && count > 0 ? { timing: { kind: "interval", everyMinutes: count * unit }, problem: null } : wrong("Écris un nombre entier, 1 au moins.");
  }
  if (mode === "cron") {
    const expressions = crons.split("\n").map((line) => line.trim()).filter(Boolean);
    return expressions.length > 0 ? { timing: { kind: "cron", expressions }, problem: null } : wrong("Écris au moins une expression cron.");
  }
  const parsed = parsedTime(time);
  if (!parsed) return wrong("Écris une heure, comme 09:30.");
  if (days.length === 0) return wrong("Choisis au moins un jour.");
  const weekdays = days.length === EVERY_DAY.length ? "*" : [...days].sort((a, b) => a - b).join(",");
  return { timing: { kind: "cron", expressions: [`${parsed.minute} ${parsed.hour} * * ${weekdays}`] }, problem: null };
}

/** « Tous les jours à 09:00 », « En semaine à 08:30 », « Toutes les 2 heures ». */
export function timingLabel(timing) {
  if (timing.kind === "once") return `Une fois, le ${writtenMoment(timing.at)}`;
  if (timing.kind === "interval") {
    const { every, unit } = timingFields(timing);
    const [one, many] = { 1: ["Toutes les minutes", "Toutes les %n minutes"], 60: ["Toutes les heures", "Toutes les %n heures"], 1440: ["Tous les jours", "Tous les %n jours"] }[unit];
    return every === "1" ? one : many.replace("%n", every);
  }
  const daily = timing.expressions.length === 1 ? dailyOfCron(timing.expressions[0]) : null;
  if (!daily) return `Cron ${timing.expressions.join(" ; ")}`;
  const { days, time } = daily;
  const when = days.length === EVERY_DAY.length ? "Tous les jours" : sameDays(days, WORK_WEEK) ? "En semaine" : sameDays(days, [6, 0]) ? "Le week-end"
    : days.length === 1 ? `Chaque ${WEEKDAYS.find(({ id }) => id === days[0]).name}` : WEEKDAYS.filter(({ id }) => days.includes(id)).map(({ short }) => short.toLowerCase()).join(", ").replace(/^./, (first) => first.toUpperCase());
  return `${when} à ${time}`;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** « Demain à 09:00 », « Lun. 28 déc. à 09:00 » */
export function momentLabel(iso, now) {
  const date = new Date(iso);
  const time = `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = date.toDateString() === new Date(now).toDateString() ? "Aujourd'hui" : date.toDateString() === tomorrow.toDateString() ? "Demain" : date.toDateString() === yesterday.toDateString() ? "Hier"
    : `${WEEKDAYS.find(({ id }) => id === date.getDay()).short} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return `${day} à ${time}`;
}

/** A run in words: its state, and for one started late, what it stood for. */
export function runLabel(run) {
  const state = { starting: "Démarre", started: "Thread lancé", failed: "Échec", skipped: "Passé son tour" }[run.state.kind];
  const how = run.trigger === "hand" ? "à la main" : null;
  const gate = run.state.kind === "skipped" ? `la commande préalable a répondu ${run.state.exitCode}` : null;
  const late = run.skipped > 0 ? `${run.skipped} passage${run.skipped > 1 ? "s" : ""} manqué${run.skipped > 1 ? "s" : ""}` : null;
  return [state, gate, how, late].filter(Boolean).join(" · ");
}

/** The first thing missing from a draft, in the form's words; null when it can be saved. */
export function draftProblem({ title, prompt, project, workspace, target, gate }) {
  if (title.trim() === "") return "Donne un nom à la tâche.";
  if (!project) return "Choisis un projet.";
  if (workspace.in === "folder" && !workspace.folder.startsWith("/")) return "Écris le chemin complet du dossier.";
  if (target?.in === "thread" && !target.thread) return "Choisis le thread qui recevra le message.";
  if (gate && !(gate.timeoutSeconds >= 1 && gate.timeoutSeconds <= 600)) return "Donne à la commande préalable de 1 à 600 secondes.";
  if (prompt.trim() === "") return "Écris le message à envoyer.";
  return null;
}
