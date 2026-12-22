// The pull requests page's choices: what it asks the engine, how rows group, sort and say where they stand.
// No host call here.

/** @typedef {import("../engine/protocol/forge.d.ts").PullRequestRow} PullRequestRow */
/** @typedef {import("../engine/protocol/forge.d.ts").PullRequestDetail} PullRequestDetail */

export const PULLS_VIEW = { state: "open", involvement: "all", draft: null, review: null, checks: null, author: null, labels: [], project: null, host: null, sort: "updated", text: "" };

export const PULL_STATES = [
  { id: "open", label: "Ouvertes", icon: "git-pull-request" },
  { id: "merged", label: "Fusionnées", icon: "git-merge" },
  { id: "closed", label: "Fermées", icon: "git-pull-request-closed" },
  { id: "all", label: "Toutes", icon: "layers" },
];
export const PULL_INVOLVEMENTS = [
  { id: "all", label: "Toutes", icon: "layers" },
  { id: "review", label: "À relire", icon: "eye" },
  { id: "mine", label: "Les miennes", icon: "pencil" },
];
export const PULL_DRAFTS = [{ id: null, label: "Peu importe" }, { id: "hide", label: "Sans les brouillons" }, { id: "only", label: "Brouillons seulement" }];
export const PULL_REVIEWS = [{ id: null, label: "Peu importe" }, { id: "required", label: "Relecture requise" }, { id: "approved", label: "Approuvée" }, { id: "changes", label: "Changements demandés" }];
export const PULL_CHECKS = [{ id: null, label: "Peu importe" }, { id: "passing", label: "Réussis" }, { id: "failing", label: "En échec" }];
export const PULL_SORTS = [
  { id: "updated", label: "Modifiées récemment", icon: "clock" },
  { id: "ready", label: "Prêtes à fusionner", icon: "list-checks" },
  { id: "blocked", label: "En attente de moi", icon: "eye" },
  { id: "newest", label: "Plus récentes", icon: "arrow-down" },
  { id: "oldest", label: "Plus anciennes", icon: "arrow-up" },
  { id: "largest", label: "Plus grosses", icon: "maximize-2" },
  { id: "smallest", label: "Plus petites", icon: "minimize-2" },
];
export const HOST_NAMES = { github: "GitHub", azure: "Azure DevOps" };

export const itemKey = ({ host, repository, number }) => `${host}:${repository}#${number}`;
/** « organisation/projet/depot » → « depot »: what tells repositories apart in a narrow row. */
export const repositoryName = (repository) => repository.split("/").at(-1);

/** The params of forge.pulls for the filters shown. The host is left out: the engine has no such filter. */
export function pullsRequest(view, limit) {
  const { state, involvement, draft, review, checks, author, labels, project, text } = view;
  return {
    state, involvement, limit,
    ...(draft ? { draft } : {}), ...(review ? { review } : {}), ...(checks ? { checks } : {}), ...(author ? { author: author.id } : {}),
    ...(labels.length ? { labels } : {}), ...(project ? { projects: [project] } : {}), ...(text.trim() ? { text: text.trim() } : {}),
  };
}

/** Rows of several answers as one list, the first answer that names a row winning. */
export function mergedRows(...answers) {
  const known = new Map();
  for (const row of answers.flat()) if (!known.has(itemKey(row))) known.set(itemKey(row), row);
  return [...known.values()];
}

const isOpen = (row) => row.state === "open" || row.state === "draft";
const sizeOf = (row) => (row.added ?? 0) + (row.removed ?? 0);

/** 0 is ready now; the rest go from what a merge waits for the least to what it waits for the most. */
export function readiness(row) {
  if (!isOpen(row)) return 9;
  if (row.state === "draft") return 7;
  if (row.mergeable === "conflicts") return 6;
  if (row.checks === "failing") return 5;
  if (row.review === "changes") return 4;
  if (row.checks === "pending") return 2;
  return row.review === "required" ? 3 : row.review === "approved" ? 0 : 1;
}

/** 0: this account is the one holding it up. */
export function waitsForMe(row) {
  if (!isOpen(row)) return 3;
  if (row.reviewRequested) return 0;
  return row.mine && (row.mergeable === "conflicts" || row.checks === "failing" || row.review === "changes") ? 0 : row.mine ? 1 : 2;
}

const byDate = (field, way) => (one, other) => way * one[field].localeCompare(other[field]);
const latestFirst = byDate("updatedAt", -1);
/** Rows whose size the host does not give come last either way. */
const bySize = (way) => (one, other) => (one.added === null) - (other.added === null) || way * (sizeOf(one) - sizeOf(other)) || latestFirst(one, other);
const ORDERS = {
  updated: latestFirst,
  ready: (one, other) => readiness(one) - readiness(other) || latestFirst(one, other),
  blocked: (one, other) => waitsForMe(one) - waitsForMe(other) || latestFirst(one, other),
  newest: byDate("createdAt", -1),
  oldest: byDate("createdAt", 1),
  largest: bySize(-1),
  smallest: bySize(1),
};

const GROUPS = [
  { id: "mine", title: "Les miennes", icon: "pencil", holds: (row) => row.mine },
  { id: "review", title: "Ma relecture est demandée", icon: "eye", holds: (row) => row.reviewRequested },
  { id: "others", title: "Autres", icon: "users", holds: () => true },
];

/** The rows a sweep covers, from the line it started on to the one under the pointer; group titles do not count. */
export function sweptRows(lines, from, to) {
  const [first, last] = from <= to ? [from, to] : [to, from];
  return lines.slice(first, last + 1).flatMap(({ row }) => (row ? [row] : []));
}
/** The line `y` px down the list falls on, null below the last one. */
export function lineAt(heights, y) {
  let bottom = 0;
  const at = heights.findIndex((height) => { bottom += height; return y < bottom; });
  return y < 0 || at < 0 ? null : at;
}
export const canClose = ({ state }) => state === "open" || state === "draft";

/** The list's groups with their sorted rows; one group without a title once a single involvement is asked. */
export function pullGroups(rows, view) {
  const sorted = rows.filter((row) => view.host === null || row.host === view.host).sort(ORDERS[view.sort]);
  if (view.involvement !== "all") return sorted.length ? [{ id: view.involvement, title: null, icon: null, rows: sorted }] : [];
  return GROUPS.map(({ holds, ...group }, index) => ({ ...group, rows: sorted.filter((row) => GROUPS.findIndex((one) => one.holds(row)) === index) })).filter((group) => group.rows.length > 0);
}

export const STATE_MARKS = {
  open: { icon: "git-pull-request", tone: "success", label: "Ouverte" },
  draft: { icon: "git-pull-request-draft", tone: "muted", label: "Brouillon" },
  merged: { icon: "git-merge", tone: "question", label: "Fusionnée" },
  closed: { icon: "git-pull-request-closed", tone: "error", label: "Fermée" },
};

/** What an open pull request waits for, in words; null when there is nothing to say. */
export function rowStatus(row) {
  if (!isOpen(row)) return null;
  if (row.checks === "failing") return { icon: "circle-x", tone: "error", label: "Checks en échec" };
  if (row.mergeable === "conflicts") return { icon: "triangle-alert", tone: "error", label: "Conflits" };
  if (row.review === "changes") return { icon: "file-pen", tone: "warning", label: "Changements demandés" };
  if (row.state === "draft") return { icon: "git-pull-request-draft", tone: "muted", label: "Brouillon" };
  if (row.reviewRequested) return { icon: "eye", tone: "info", label: "À relire" };
  if (row.checks === "pending") return { icon: "clock", tone: "warning", label: "Checks en cours" };
  if (row.review === "required") return { icon: "eye", tone: "muted", label: "Relecture requise" };
  if (row.review === "approved") return { icon: "circle-check", tone: "success", label: row.checks === "passing" ? "Prête à fusionner" : "Approuvée" };
  return row.checks === "passing" ? { icon: "circle-check", tone: "success", label: "Checks réussis" } : null;
}

export const CHECK_MARKS = {
  failure: { icon: "circle-x", tone: "error", label: "échec" },
  "action-required": { icon: "circle-alert", tone: "warning", label: "action requise" },
  pending: { icon: "clock", tone: "warning", label: "en cours" },
  cancelled: { icon: "circle-stop", tone: "muted", label: "annulé" },
  success: { icon: "circle-check", tone: "success", label: "réussi" },
  neutral: { icon: "minus", tone: "muted", label: "neutre" },
  skipped: { icon: "minus", tone: "muted", label: "ignoré" },
};
const CHECK_ORDER = Object.keys(CHECK_MARKS);

/** Failures first, then what still runs. */
export const sortedChecks = (checks) => [...checks].sort((one, other) => CHECK_ORDER.indexOf(one.outcome) - CHECK_ORDER.indexOf(other.outcome) || one.name.localeCompare(other.name));
export const failedChecks = (checks) => checks.filter(({ outcome }) => outcome === "failure" || outcome === "cancelled");

/** « 2 en échec, 1 en cours, 12 réussis » with the mark of the worst; null without checks. */
export function checksSummary(checks) {
  if (checks.length === 0) return null;
  const count = (...outcomes) => checks.filter(({ outcome }) => outcomes.includes(outcome)).length;
  const [failed, waiting, running, done] = [count("failure", "cancelled"), count("action-required"), count("pending"), count("success")];
  const parts = [[failed, "en échec"], [waiting, "en attente d'une action"], [running, "en cours"], [done, done > 1 ? "réussis" : "réussi"]];
  const worst = failed ? "failure" : waiting ? "action-required" : running ? "pending" : done ? "success" : "neutral";
  return { ...CHECK_MARKS[worst], label: parts.filter(([total]) => total > 0).map(([total, words]) => `${total} ${words}`).join(", ") || "Aucun check n'a compté" };
}

export const VERDICT_MARKS = {
  approve: { icon: "circle-check", tone: "success", label: "Approuver", done: "a approuvé" },
  "approve-with-suggestions": { icon: "circle-check", tone: "success", label: "Approuver avec des suggestions", done: "a approuvé avec des suggestions" },
  comment: { icon: "message-square", tone: "muted", label: "Commenter", done: "a relu" },
  "wait-for-author": { icon: "clock", tone: "warning", label: "Attendre l'auteur", done: "attend l'auteur" },
  "request-changes": { icon: "file-pen", tone: "error", label: "Demander des changements", done: "a demandé des changements" },
  dismissed: { icon: "minus", tone: "muted", label: "Revue écartée", done: "a vu sa revue écartée" },
};
export const REVIEWER_MARKS = {
  requested: { icon: "clock", tone: "muted", label: "relecture demandée" },
  approved: { icon: "circle-check", tone: "success", label: "a approuvé" },
  changes: { icon: "file-pen", tone: "error", label: "demande des changements" },
  waiting: { icon: "clock", tone: "warning", label: "attend l'auteur" },
  commented: { icon: "message-square", tone: "muted", label: "a commenté" },
  dismissed: { icon: "minus", tone: "muted", label: "revue écartée" },
};

export const MERGE_METHODS = {
  squash: { label: "Écraser et fusionner", detail: "Un seul commit sur la base" },
  merge: { label: "Créer un commit de fusion", detail: "Garde tous les commits" },
  rebase: { label: "Rebaser et fusionner", detail: "Rejoue les commits sur la base" },
  "rebase-merge": { label: "Rebaser avec un commit de fusion", detail: "Semi-linéaire" },
};

/** The header's one prominent button: "conflicts", "ready", "merge", "auto-merge", or null. */
export function primaryAction(detail) {
  if (!isOpen(detail)) return null;
  if (detail.mergeable === "conflicts") return "conflicts";
  if (detail.state === "draft") return detail.actions.includes("ready") ? "ready" : null;
  if (detail.autoMerge) return null;
  const canWait = detail.actions.includes("auto-merge") && detail.checks !== "passing" && detail.checks !== "none";
  if (canWait || !detail.actions.includes("merge")) return detail.actions.includes("auto-merge") ? "auto-merge" : null;
  return "merge";
}

/** « gh pr checkout 12 »: how to get the branch in a terminal. */
export const checkoutCommand = ({ host, number }) => (host === "github" ? `gh pr checkout ${number}` : `az repos pr checkout --id ${number}`);

/** The threads that work on a pull request: those the engine tied to it, and those on its branch. */
export const threadsOf = (detail, threads) => threads.filter((thread) => !thread.archivedAt && (thread.pullRequest?.url === detail.url || (thread.project === detail.project && thread.branch === detail.headBranch)));

const CONVERSATION_KINDS = new Set(["comment", "review"]);

/**
 * The summary's conversation, oldest first: general comments, review texts, and the threads on lines
 * under the comment that opened them. A comment that belongs to a thread shows only there.
 */
export function conversation({ timeline, threads }) {
  const said = timeline.filter((entry) => CONVERSATION_KINDS.has(entry.kind) && !entry.thread && (entry.body?.trim() || (entry.kind === "review" && entry.verdict !== "comment")));
  const items = [...said.map((entry) => ({ kind: "entry", id: entry.id, at: entry.at, entry })),
    ...threads.filter((thread) => thread.comments.length > 0).map((thread) => ({ kind: "thread", id: thread.id, at: thread.comments[0].at, thread }))];
  return items.sort((one, other) => one.at.localeCompare(other.at));
}
