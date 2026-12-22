// Durations, dates, sizes and counts as the interface writes them, in French. No host call here.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const twoDigits = (value) => String(value).padStart(2, "0");
const oneDecimal = (value) => (value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10)).replace(".", ",");

/** 850 → « 0,9 s », 65000 → « 1 min 05 s », 7500000 → « 2 h 05 ». */
export function duration(ms) {
  if (ms < 10 * SECOND) return `${oneDecimal(ms / SECOND)} s`;
  if (ms < MINUTE) return `${Math.round(ms / SECOND)} s`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ${twoDigits(Math.floor((ms % MINUTE) / SECOND))} s`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ${twoDigits(Math.floor((ms % HOUR) / MINUTE))}`;
  return `${Math.floor(ms / DAY)} j ${Math.floor((ms % DAY) / HOUR)} h`;
}

/** The time a turn has been running, in whole seconds so it can tick: « 42s », « 3m 07s », « 1h 02m ». */
export function ticking(ms) {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${twoDigits(seconds % 60)}s`;
  return `${Math.floor(seconds / 3600)}h ${twoDigits(Math.floor((seconds % 3600) / 60))}m`;
}

/** How long ago, short: « à l'instant », « 5 min », « 3 h », « 2 j », « 4 sem. », « 7 mois ». */
export function ago(iso, now) {
  const elapsed = now - Date.parse(iso);
  if (elapsed < MINUTE) return "à l'instant";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} j`;
  if (elapsed < 60 * DAY) return `${Math.floor(elapsed / (7 * DAY))} sem.`;
  return `${Math.floor(elapsed / (30 * DAY))} mois`;
}

/** How long until, short: « 25 min », « 3 h », « 2 j ». */
export function until(iso, now) {
  const left = Date.parse(iso) - now;
  if (left <= 0) return "maintenant";
  if (left > 5 * 365 * DAY) return "sans date";
  if (left < HOUR) return `${Math.ceil(left / MINUTE)} min`;
  if (left < DAY) return `${Math.floor(left / HOUR)} h ${twoDigits(Math.floor((left % HOUR) / MINUTE))}`;
  return `${Math.floor(left / DAY)} j ${Math.floor((left % DAY) / HOUR)} h`;
}

/** Reads "24" or "12", the person's choice; the window gives its own (main.js). */
let timeFormat = () => "24";
export const followTimeFormat = (read) => { timeFormat = read; };

/** « 14:05 », or « 2:05 PM ». */
function timeOf(date) {
  const minutes = twoDigits(date.getMinutes());
  if (timeFormat() === "24") return `${twoDigits(date.getHours())}:${minutes}`;
  return `${date.getHours() % 12 || 12}:${minutes} ${date.getHours() < 12 ? "AM" : "PM"}`;
}

/** « 14:05 » today, « 21/12 14:05 » another day. */
export function clock(iso, now) {
  const date = new Date(iso);
  const time = timeOf(date);
  return date.toDateString() === new Date(now).toDateString() ? time : `${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)} ${time}`;
}

const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

/** A moment to come, with its day: « mar. 23/12 à 09:00 »; another year is written too. */
export function dateTime(iso, now) {
  const date = new Date(iso);
  const year = date.getFullYear() === new Date(now).getFullYear() ? "" : `/${date.getFullYear()}`;
  return `${DAYS[date.getDay()]} ${twoDigits(date.getDate())}/${twoDigits(date.getMonth() + 1)}${year} à ${timeOf(date)}`;
}

/** 950 → « 950 », 84200 → « 84,2k », 1000000 → « 1M ». */
export function tokenCount(count) {
  if (count < 1000) return String(count);
  if (count < 999950) return `${oneDecimal(count / 1000)}k`;
  return `${oneDecimal(count / 1000000)}M`;
}

export const dollars = (amount) => `${amount.toFixed(2).replace(".", ",")} $`;

/** « 1 fichier », « 3 fichiers »: `many` when the plural is not the singular plus « s ». */
export const plural = (count, one, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;

/** /Users/x/Code/app → ~/Code/app. */
export const tildePath = (path, home) => (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/** A path as short as it reads: from `folder` when inside it, else from ~. */
export const shortPath = (path, folder, home) => (folder && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : tildePath(path, home));

export const baseName = (path) => path.split("/").filter(Boolean).at(-1) ?? path;

/** The last model name part people read: claude-opus-5-6 → « Opus 5.6 » when the engine has no better name. */
export function modelName(id, models) {
  if (!id) return "Modèle par défaut";
  const known = models.find((model) => model.id === id);
  if (known) return known.name;
  const [, family, major, minor] = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?/) ?? [];
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}` : id;
}
