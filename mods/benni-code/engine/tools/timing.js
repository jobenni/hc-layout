// When a scheduled task runs: five-field crons in this Mac's time, or an interval.
// Crons are matched on a "wall" date, whose UTC fields read the local time: when the clocks change, a
// daily time that is skipped or repeated still runs once.

const MINUTE_MS = 60000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SEARCH_LIMIT_MS = 5 * 366 * DAY_MS;
const COUNT_MAX = 1000;
const FIELDS = [
  { name: "minute", min: 0, max: 59 }, { name: "heure", min: 0, max: 23 }, { name: "jour du mois", min: 1, max: 31 },
  { name: "mois", min: 1, max: 12 }, { name: "jour de la semaine", min: 0, max: 7 },
];
const INTERVAL_MAX_MINUTES = 366 * 24 * 60;

const wallOf = (time) => new Date(time - new Date(time).getTimezoneOffset() * MINUTE_MS);
const timeOf = (wall) => new Date(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes()).getTime();

function parseField(text, { name, min, max }) {
  const values = new Set();
  for (const part of text.split(",")) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!match) throw new Error(`Cron : « ${part} » n'est pas compris (${name})`);
    const step = match[2] ? Number(match[2]) : 1;
    if (step < 1) throw new Error(`Cron : pas invalide dans « ${part} » (${name})`);
    const [from, end] = match[1] === "*" ? [min, max] : match[1].split("-").map(Number);
    const to = end ?? (match[2] ? max : from);
    if (from < min || to > max || from > to) throw new Error(`Cron : « ${part} » sort de ${min}-${max} (${name})`);
    for (let value = from; value <= to; value += step) values.add(value);
  }
  return values;
}

export function parseCron(expression) {
  const fields = String(expression ?? "").trim().split(/\s+/);
  if (fields.length !== 5) throw new Error("Cron : il faut 5 champs, minute heure jour mois jour-de-semaine");
  const [minutes, hours, days, months, weekdays] = fields.map((field, index) => parseField(field, FIELDS[index]));
  if (weekdays.delete(7)) weekdays.add(0);
  return { minutes, hours, days, months, weekdays, anyDay: fields[2].startsWith("*"), anyWeekday: fields[4].startsWith("*") };
}

// As in cron: when both the day of month and the day of week are restricted, either one matches.
function dayMatches(cron, wall) {
  const byDay = cron.days.has(wall.getUTCDate());
  const byWeekday = cron.weekdays.has(wall.getUTCDay());
  return cron.anyDay || cron.anyWeekday ? byDay && byWeekday : byDay || byWeekday;
}

function nextWall(cron, after) {
  const wall = new Date(after.getTime());
  wall.setUTCMinutes(wall.getUTCMinutes() + 1, 0, 0);
  const limit = after.getTime() + SEARCH_LIMIT_MS;
  while (wall.getTime() < limit) {
    if (!cron.months.has(wall.getUTCMonth() + 1)) { wall.setUTCMonth(wall.getUTCMonth() + 1, 1); wall.setUTCHours(0, 0); }
    else if (!dayMatches(cron, wall)) { wall.setUTCDate(wall.getUTCDate() + 1); wall.setUTCHours(0, 0); }
    else if (!cron.hours.has(wall.getUTCHours())) wall.setUTCHours(wall.getUTCHours() + 1, 0);
    else if (!cron.minutes.has(wall.getUTCMinutes())) wall.setUTCMinutes(wall.getUTCMinutes() + 1);
    else return wall;
  }
  return null;
}

function nextCronTime(cron, after) {
  // In the hour that clocks repeat, a wall time can name a moment already gone.
  for (let wall = nextWall(cron, wallOf(after)); wall; wall = nextWall(cron, wall)) {
    if (timeOf(wall) > after) return timeOf(wall);
  }
  return null;
}

const checkers = {
  cron({ expressions }) {
    if (!Array.isArray(expressions) || expressions.length === 0) throw new Error("Ajoute au moins une expression cron");
    return { kind: "cron", expressions: expressions.map((expression) => { parseCron(expression); return expression.trim().replace(/\s+/g, " "); }) };
  },
  interval({ everyMinutes }) {
    if (!Number.isInteger(everyMinutes) || everyMinutes < 1 || everyMinutes > INTERVAL_MAX_MINUTES) throw new Error("L'intervalle est un nombre entier de minutes, 1 au moins");
    return { kind: "interval", everyMinutes };
  },
  once({ at }) {
    if (typeof at !== "string" || Number.isNaN(Date.parse(at))) throw new Error("Choisis une date et une heure");
    return { kind: "once", at: new Date(at).toISOString() };
  },
};

/** The timing as stored, or throws with what is wrong in it. mayBeOver: a single date may be past. */
export function checkedTiming(timing, { now = Date.now(), mayBeOver = false } = {}) {
  if (!Object.hasOwn(checkers, timing?.kind)) throw new Error("Planification inconnue");
  const checked = checkers[timing.kind](timing);
  if (checked.kind === "once") {
    if (!mayBeOver && nextTime(checked, now) === null) throw new Error("Cette date est déjà passée");
  } else if (nextTime(checked, now) === null) throw new Error("Cette planification ne tombe jamais");
  return checked;
}

/** The first run strictly after `after` (ms), or null. An interval counts from `anchor`, a run that was due. */
export function nextTime(timing, after, anchor = after) {
  if (timing.kind === "interval") {
    const step = timing.everyMinutes * MINUTE_MS;
    return anchor + (Math.floor(Math.max(0, after - anchor) / step) + 1) * step;
  }
  if (timing.kind === "once") return Date.parse(timing.at) > after ? Date.parse(timing.at) : null;
  const times = timing.expressions.map((expression) => nextCronTime(parseCron(expression), after)).filter((time) => time !== null);
  return times.length === 0 ? null : Math.min(...times);
}

/** How many more times it should have run between `due`, excluded, and `now`; stops counting at 1,000. */
export function timesPassed(timing, due, now) {
  if (timing.kind === "interval") return Math.min(COUNT_MAX, Math.floor((now - due) / (timing.everyMinutes * MINUTE_MS)));
  let count = 0;
  for (let time = nextTime(timing, due); time !== null && time <= now && count < COUNT_MAX; time = nextTime(timing, time)) count += 1;
  return count;
}

export function upcomingTimes(timing, after, count) {
  const times = [];
  for (let time = nextTime(timing, after); time !== null && times.length < count; time = nextTime(timing, time)) times.push(time);
  return times;
}
