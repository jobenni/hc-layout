// Which threads the sidebar lists, in which group, and what each row says. No host call here.

import { isOnThisMac } from "../client-state.js";

/** @typedef {import("../engine/protocol.d.ts").ThreadSummary} ThreadSummary */

export const GROUPS = [
  { id: "attention", title: "T'attendent", card: true, folds: false },
  { id: "pinned", title: "Épinglés", card: true, folds: false },
  { id: "working", title: "En cours", card: true, folds: true },
  { id: "recent", title: "Récents", card: true, folds: false },
  { id: "snoozed", title: "En veille", card: false, folds: true },
  { id: "settled", title: "Classés", card: false, folds: true },
];

const RUNNING = new Set(["starting", "working", "compacting", "waiting"]);
/** The agent this app drives is at work: a message sent now is queued. */
export const isRunning = (status) => RUNNING.has(status.kind);
/** At work, here or in another program. An idle session left open elsewhere is not. */
export const isBusy = (status) => isRunning(status) || (status.kind === "elsewhere" && status.activity !== "idle");
const isWaiting = (status) => status.kind === "waiting" || (status.kind === "elsewhere" && status.activity === "waiting");
/** Nothing moves until the person looks: a request, or a failure not seen yet, unless the engine goes on by itself. */
export const needsMe = (thread) => isWaiting(thread.status) || (thread.status.kind === "failed" && thread.unread && !thread.limit?.resumesAt);

/** `workingApart`: those at work have their own group. @param {ThreadSummary} thread */
export function groupOf(thread, now, { workingApart = true } = {}) {
  if (thread.snoozedUntil && Date.parse(thread.snoozedUntil) > now) return "snoozed";
  if (needsMe(thread)) return "attention";
  if (thread.pinnedAt) return "pinned";
  if (workingApart && isBusy(thread.status)) return "working";
  if (thread.settledAt) return "settled";
  return "recent";
}

/**
 * The thread to look at after `current`: those that wait from the oldest request, then the failures, then what
 * finished unseen. Null when nothing is left.
 */
export function nextNeedingMe(threads, current, now) {
  const awake = threads.filter((thread) => thread.id !== current && !thread.archivedAt && !(thread.snoozedUntil && Date.parse(thread.snoozedUntil) > now));
  const oldest = (list, dateOf) => list.sort((a, b) => compare(dateOf(a), dateOf(b)))[0] ?? null;
  return oldest(awake.filter(({ status }) => status.kind === "waiting"), ({ status }) => status.since)
    ?? oldest(awake.filter((thread) => thread.status.kind === "failed" && needsMe(thread)), ({ status }) => status.at)
    ?? oldest(awake.filter((thread) => thread.unread && thread.status.kind === "idle" && !thread.settledAt), (thread) => thread.updatedAt);
}

const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function matchesSearch(thread, projectName, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const target = plain([thread.title, projectName, thread.branch ?? "", thread.pullRequest ? `#${thread.pullRequest.number}` : ""].join(" "));
  return words.every((word) => target.includes(word));
}

/** ISO dates sort as plain text. */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (key) => (a, b) => compare(b[key] ?? "", a[key] ?? "");
const waitsSince = (thread) => thread.status.since ?? thread.status.at ?? thread.updatedAt;
const ORDER = {
  attention: (a, b) => compare(waitsSince(a), waitsSince(b)),
  working: newestFirst("updatedAt"),
  snoozed: (a, b) => compare(a.snoozedUntil, b.snoozedUntil),
  settled: newestFirst("updatedAt"),
};

/** The groups a person can put in order, and the date that ranks a thread nobody moved. */
const RANKED_BY = { pinned: "pinnedAt", recent: "updatedAt" };
export const canReorder = (group) => group in RANKED_BY;
/** The engine dates a mark a little after the drop that asked for it. */
const DROP_SLACK_MS = 5000;

/**
 * Where a thread stands in its group, highest first. `moves` is { [thread]: { group, rank, at } }: a thread put
 * somewhere by hand stays there until something new happens to it, then it comes back on top.
 */
export function rankOf(thread, group, moves) {
  const own = Date.parse(thread[RANKED_BY[group]] ?? thread.updatedAt);
  const move = moves[thread.id];
  return move?.group === group && own <= move.at + DROP_SLACK_MS ? move.rank : own;
}

/** The rank that puts a thread before `index` of `threads` (that group in its order, without the thread moved). */
export function rankBetween(threads, index, group, moves, now) {
  const above = threads[index - 1];
  const below = threads[index];
  if (!above) return below ? Math.max(now, rankOf(below, group, moves) + 1000) : now;
  if (!below) return rankOf(above, group, moves) - 1000;
  return (rankOf(above, group, moves) + rankOf(below, group, moves)) / 2;
}

/** What dropping a thread into another group asks of the engine, null when that group takes no drop. */
export function changeForGroup(thread, group) {
  const wake = thread.snoozedUntil ? { snoozedUntil: null } : {};
  const reopen = thread.settledAt ? { settled: false } : {};
  if (group === "pinned") return { ...wake, ...reopen, pinned: true };
  if (group === "recent") return { ...wake, ...reopen, ...(thread.pinnedAt ? { pinned: false } : {}) };
  if (group === "settled") return { ...wake, ...(thread.pinnedAt ? { pinned: false } : {}), settled: true };
  return null;
}

/** What puts a thread back as it was before `change`. */
export function inverseChange(thread, change) {
  const before = { pinned: thread.pinnedAt !== null, settled: thread.settledAt !== null, archived: thread.archivedAt !== null, snoozedUntil: thread.snoozedUntil, read: !thread.unread, title: thread.title };
  return Object.fromEntries(Object.keys(change).map((name) => [name, before[name]]));
}

/** How the list is cut: by what a thread is up to, or one folder per project. */
export const GROUPINGS = [{ id: "state", label: "Par état", icon: "list-checks" }, { id: "project", label: "Par projet", icon: "folder" }];

const PROJECT_GROUP = "project:";
/** The sections that stay outside the projects' folders. */
const PUT_AWAY = ["snoozed", "settled"];
const STATE_ORDER = ["attention", "pinned", "working", "recent"];

/**
 * One folder per project, pinned projects first, then as the person put them (`order`, project ids) or the last used, or by name;
 * in each, who waits for the person first.
 */
function foldersByProject(groups, projects, order, byName) {
  const folders = new Map();
  for (const group of groups.filter(({ id }) => STATE_ORDER.includes(id))) {
    for (const thread of group.threads) folders.set(thread.project, [...(folders.get(thread.project) ?? []), thread]);
  }
  const latest = (threads) => threads.reduce((date, thread) => (thread.updatedAt > date ? thread.updatedAt : date), "");
  return [...folders].map(([id, threads]) => ({ id: PROJECT_GROUP + id, project: id, title: projects.get(id)?.name ?? "Sans projet", card: true, folds: true, threads }))
    .sort((a, b) => Number(projects.get(b.project)?.pinned ?? false) - Number(projects.get(a.project)?.pinned ?? false) || order.indexOf(a.project) - order.indexOf(b.project) || (byName ? a.title.localeCompare(b.title, "fr") : 0) || compare(latest(b.threads), latest(a.threads)));
}

/** The order of the projects' folders once `id` was dropped beside `target`. `shown`: the ids in their present order. */
export function placedProject(shown, id, target, side) {
  const rest = shown.filter((one) => one !== id);
  rest.splice(rest.indexOf(target) + (side === "below" ? 1 : 0), 0, id);
  return rest;
}

/** What a thread's card may say beyond its title and state, as the person chooses. */
export const ROW_DETAILS = [
  { id: "terminals", label: "Terminaux du worktree", icon: "square-terminal" },
  { id: "model", label: "Modèle", icon: "cpu" },
  { id: "account", label: "Compte Claude", icon: "users" },
];
export const ROW_DETAILS_FIRST = ["terminals"];

/**
 * The terminals open in a thread's worktree. In a checkout, every thread of the project would show the same ones: 0.
 * @param {{ address: string, cwd?: string, state?: string, labels?: Record<string, string> }[]} terminals
 */
export function terminalsOf(thread, terminals) {
  if (!thread.worktree) return 0;
  const isOpenHere = (terminal) => isOnThisMac(terminal) && terminal.state === "live" && terminal.labels?.["benni.engine"] === undefined;
  return terminals.filter((terminal) => isOpenHere(terminal) && (terminal.cwd === thread.folder || terminal.cwd?.startsWith(`${thread.folder}/`))).length;
}

/** The threads that slept in `before` and that something, not the person nor their hour, woke in `after`. */
export function wokenEarly(before, after, now) {
  return after.filter((thread) => {
    const until = before.get(thread.id)?.snoozedUntil ?? null;
    return until !== null && Date.parse(until) > now && thread.snoozedUntil === null && (needsMe(thread) || thread.unread);
  }).map(({ id }) => id);
}

/** The rows from `from` to `to`, both included, whichever comes first: what a sweep or Shift takes. */
export function rowsBetween(ids, from, to) {
  const [first, last] = [ids.indexOf(from), ids.indexOf(to)].sort((a, b) => a - b);
  return first < 0 ? [] : ids.slice(first, last + 1);
}

/** What a folded folder still says: how many wait, whether one works, whether one finished unseen. */
export function folderState(threads) {
  const waiting = threads.filter(needsMe).length;
  if (waiting > 0) return { kind: "waiting", count: waiting };
  if (threads.some(({ status }) => isBusy(status))) return { kind: "working", count: threads.filter(({ status }) => isBusy(status)).length };
  return threads.some(({ unread }) => unread) ? { kind: "unread", count: threads.filter(({ unread }) => unread).length } : null;
}

/**
 * The sidebar's groups with their threads. `chosen`, project ids, and `accounts`, config folders, narrow them; empty
 * shows every project that is not hidden. `sideChats` stay out until they wait for the person or a search finds them;
 * a session another program runs, until it ends there or a search finds it.
 * @param {{ threads: ThreadSummary[], projects: { id: string, name: string, hidden: boolean, pinned: boolean }[] }} shell
 */
export function sidebarGroups(shell, { chosen = [], query = "", now, moves = {}, foundInside = null, grouping = "state", accounts = [], sideChats = [], projectOrder = [], workingApart = true, byName = false }) {
  const projects = new Map(shell.projects.map((one) => [one.id, one]));
  const members = new Map(GROUPS.map((group) => [group.id, []]));
  const listed = new Set(shell.threads.map((thread) => thread.id));
  for (const thread of [...shell.threads, ...(foundInside ?? []).filter(({ id }) => !listed.has(id))]) {
    const owner = projects.get(thread.project);
    if (thread.archivedAt || (chosen.length > 0 ? !chosen.includes(thread.project) : owner?.hidden)) continue;
    if (accounts.length > 0 && !accounts.includes(owner?.configDir)) continue;
    if (query === "" && thread.status.kind === "elsewhere") continue;
    if (query === "" && sideChats.includes(thread.id) && !needsMe(thread)) continue;
    if (query === "" || matchesSearch(thread, owner?.name ?? "", query) || foundInside?.some(({ id }) => id === thread.id)) members.get(groupOf(thread, now, { workingApart })).push(thread);
  }
  const inOrder = (id) => (canReorder(id) ? (a, b) => rankOf(b, id, moves) - rankOf(a, id, moves) : ORDER[id]);
  const groups = GROUPS.map((group) => ({ ...group, threads: members.get(group.id).sort(inOrder(group.id)) })).filter((group) => group.threads.length > 0);
  return grouping === "project" ? [...foldersByProject(groups, projects, projectOrder, byName), ...groups.filter(({ id }) => PUT_AWAY.includes(id))] : groups;
}

/**
 * A section's threads with those of one group together, where the first of them stands.
 * @returns {({ thread: ThreadSummary } | { heading: { id: string, name: string }, count: number, isFolded: boolean })[]}
 */
export function clustered(threads, groups, foldedGroups) {
  const names = new Map(groups.map((group) => [group.id, group]));
  const placed = new Set();
  return threads.flatMap((thread) => {
    const group = names.get(thread.group);
    if (!group) return [{ thread }];
    if (placed.has(group.id)) return [];
    placed.add(group.id);
    const members = threads.filter((one) => one.group === group.id);
    const isFolded = foldedGroups.has(group.id);
    return [{ heading: group, count: members.length, isFolded }, ...(isFolded ? [] : members.map((one) => ({ thread: one })))];
  });
}

const WAITING = {
  approval: { label: "Autorisation", icon: "shield", tone: "warning" },
  answer: { label: "Question", icon: "message-circle", tone: "question" },
  plan: { label: "Plan prêt", icon: "list-checks", tone: "question" },
  trust: { label: "Confiance", icon: "shield", tone: "warning" },
};

const ELSEWHERE = {
  waiting: { label: "Attend ailleurs", icon: "square-terminal", tone: "warning", since: null },
  working: { label: "Ailleurs", icon: "spinner", tone: "muted", since: null },
  idle: { label: "Ailleurs", icon: "square-terminal", tone: "muted", since: null },
};

/** The word, icon and color of a thread's state, or null when its age says enough. */
export function statusMark(thread) {
  const { status } = thread;
  switch (status.kind) {
    case "starting": return { label: "Préparation", icon: "spinner", tone: "info", since: status.since };
    case "working": return { label: "En cours", icon: "spinner", tone: "info", since: status.since };
    case "compacting": return { label: "Compaction", icon: "spinner", tone: "info", since: status.since };
    case "waiting": return { ...WAITING[status.for], since: null };
    case "failed": return thread.limit ? { label: "Limite atteinte", icon: "gauge", tone: "warning", since: null } : { label: "Échec", icon: "circle-alert", tone: "error", since: null };
    case "elsewhere": return ELSEWHERE[status.activity];
    default: return thread.unread ? { label: "Terminé", icon: "circle-check", tone: "success", since: null } : null;
  }
}

const PULL_REQUEST_LOOKS = {
  open: { icon: "git-pull-request", tone: "success", word: "ouverte" },
  draft: { icon: "git-pull-request-draft", tone: "muted", word: "en brouillon" },
  merged: { icon: "git-merge", tone: "question", word: "fusionnée" },
  closed: { icon: "git-pull-request-closed", tone: "error", word: "fermée" },
};
const CHECK_WORDS = { passing: "vérifications réussies", failing: "vérifications en échec", pending: "vérifications en cours", none: null };

/** An open pull request takes the color of its checks. */
export function pullRequestMark(pullRequest) {
  const look = PULL_REQUEST_LOOKS[pullRequest.state];
  const live = pullRequest.state === "open" || pullRequest.state === "draft";
  const tone = live && pullRequest.checks === "failing" ? "error" : live && pullRequest.checks === "pending" ? "warning" : look.tone;
  const checks = live ? CHECK_WORDS[pullRequest.checks] : null;
  return { icon: look.icon, tone, text: `#${pullRequest.number}`, hint: [`${pullRequest.title} (PR ${look.word}${checks ? `, ${checks}` : ""})`].join("") };
}

const at = (now, days, hour) => {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

export const tomorrowMorning = (now) => at(now, 1, 9);

/** Far enough to mean « until I wake it ». */
export const NEVER = "9999-12-31T00:00:00.000Z";

/** The wake times offered for « Mettre en veille ». */
export function snoozeChoices(now) {
  const day = new Date(now).getDay();
  const toMonday = ((8 - day) % 7) || 7;
  return [
    { label: "Dans 1 heure", until: new Date(now + 3600000).toISOString() },
    { label: "Dans 3 heures", until: new Date(now + 3 * 3600000).toISOString() },
    { label: "Demain à 9 h", until: tomorrowMorning(now) },
    { label: "Lundi à 9 h", until: at(now, toMonday, 9) },
    { label: "Sans date", until: NEVER },
  ];
}

const DAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const UNIT_MS = { m: 60000, min: 60000, minute: 60000, h: 3600000, heure: 3600000, j: 86400000, jour: 86400000, semaine: 604800000 };

/**
 * A wake time as a person writes it: « 2h », « 45 min », « 3 jours », « à 18h », « demain 14h30 », « vendredi »,
 * « 25/12 9:00 ». Without an hour, 9 h. Null when it is not understood or already past.
 */
export function parseWakeTime(text, now) {
  const words = plain(text).replace(/^(dans|le|a)\s+/, "").trim();
  const span = words.match(/^(\d+(?:[.,]\d+)?)\s*(min|minute|m|h|heure|j|jour|semaine)s?$/);
  if (span && !text.trim().startsWith("à")) return new Date(now + Number(span[1].replace(",", ".")) * UNIT_MS[span[2]]).toISOString();
  const clockTime = words.match(/(?:^|\s)(?:a\s+)?(\d{1,2})\s*[h:]\s*(\d{2})?$/);
  const dayWords = clockTime ? words.slice(0, clockTime.index).trim() : words;
  const hour = clockTime ? Number(clockTime[1]) : 9;
  const minute = clockTime?.[2] ? Number(clockTime[2]) : 0;
  if (hour > 23 || minute > 59) return null;
  const date = new Date(now);
  const named = dayWords.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  const weekday = DAY_NAMES.indexOf(dayWords);
  if (named) {
    date.setFullYear(named[3] ? Number(named[3]) : date.getFullYear(), Number(named[2]) - 1, Number(named[1]));
    if (date.getDate() !== Number(named[1]) || date.getMonth() !== Number(named[2]) - 1) return null;
  } else if (dayWords === "demain") date.setDate(date.getDate() + 1);
  else if (weekday >= 0) date.setDate(date.getDate() + (((weekday - date.getDay() + 7) % 7) || 7));
  else if (dayWords !== "" || !clockTime) return null;
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= now && dayWords === "") date.setDate(date.getDate() + 1);
  if (date.getTime() <= now && named && !named[3]) date.setFullYear(date.getFullYear() + 1);
  return date.getTime() > now ? date.toISOString() : null;
}

/** The color of a group of threads, always the same for its name. */
export const groupColor = (name) => monogram(name).color;

const MONOGRAM_HUES = ["#5b8def", "#b06ef3", "#e0638f", "#e58a3c", "#3fae7a", "#2fa7b8", "#c2a13a", "#8a8f98"];

/** A project's mark when it has no icon: its first letter on a color that stays the same. */
export function monogram(name) {
  const sum = [...name].reduce((total, letter) => (total * 31 + letter.codePointAt(0)) >>> 0, 7);
  return { letter: (name.match(/\p{L}|\p{N}/u)?.[0] ?? "?").toUpperCase(), color: MONOGRAM_HUES[sum % MONOGRAM_HUES.length] };
}

/** The projects of a picker: pinned ones, then those used last, or by name. */
export const projectsByName = (projects) => projects.filter((one) => !one.hidden).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name, "fr"));
export const projectsByUse = (projects) => projects.filter((one) => !one.hidden).sort((a, b) => Number(b.pinned) - Number(a.pinned) || newestFirst("updatedAt")(a, b));

const FACTS = ["title", "branch", "worktree", "unread", "pinnedAt", "settledAt", "snoozedUntil", "queued", "runningSubagents", "updatedAt", "folder", "group", "resumeAtReset", "model"];
const FACT_OBJECTS = ["status", "pullRequest", "watch", "limit", "issues", "linkedPullRequests"];

/** Whether two states of a thread draw the same row, so it can be left alone. */
export function sameThreadRow(a, b) {
  return a === b || (FACTS.every((key) => a[key] === b[key]) && FACT_OBJECTS.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key])));
}
