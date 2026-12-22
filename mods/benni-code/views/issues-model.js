// The issues page's choices: what it asks the engine, how rows sort and look. No host call here.

export const ISSUES_VIEW = { state: "open", involvement: "all", assignee: null, labels: [], project: null, host: null, sort: "updated", text: "" };

export const ISSUE_STATES = [
  { id: "open", label: "Ouvertes", icon: "circle-dot" },
  { id: "closed", label: "Fermées", icon: "circle-check" },
  { id: "all", label: "Toutes", icon: "layers" },
];
export const ISSUE_INVOLVEMENTS = [
  { id: "all", label: "Toutes", icon: "layers" },
  { id: "assigned", label: "À moi", icon: "users" },
  { id: "authored", label: "Créées par moi", icon: "pencil" },
  { id: "mentioned", label: "Me citant", icon: "message-square" },
];
export const ISSUE_SORTS = [
  { id: "updated", label: "Modifiées récemment", icon: "clock" },
  { id: "created", label: "Plus récentes", icon: "arrow-down" },
];

export function issuesRequest(view, limit) {
  const { state, involvement, assignee, labels, project, sort, text } = view;
  return {
    state, involvement, sort, limit,
    ...(assignee ? { assignee: assignee.id } : {}), ...(labels.length ? { labels } : {}),
    ...(project ? { projects: [project] } : {}), ...(text.trim() ? { text: text.trim() } : {}),
  };
}

export function issueGroups(rows, view) {
  const field = view.sort === "created" ? "createdAt" : "updatedAt";
  const shown = rows.filter((row) => view.host === null || row.host === view.host).sort((one, other) => other[field].localeCompare(one[field]));
  return shown.length ? [{ id: "issues", title: null, icon: null, rows: shown }] : [];
}

const PROGRESS = /progress|active|doing|cours|développ|review|test/i;
const HELD = /block|bloqu|hold|attente/i;
/** The mark of an issue's state: closed, held up, being worked on, or open. */
export function issueMark({ state, stateName }) {
  if (state === "closed") return { icon: "circle-check", tone: "question", label: stateName };
  const tone = HELD.test(stateName) ? "warning" : PROGRESS.test(stateName) ? "info" : "success";
  return { icon: "circle-dot", tone, label: stateName };
}

/** The threads started from an issue: their title says « #12 », or their branch has 12 as a number of its own. */
export function threadsOfIssue(issue, threads) {
  const inTitle = new RegExp(`#${issue.number}(?!\\d)`);
  const inBranch = new RegExp(`(^|\\D)${issue.number}(\\D|$)`);
  return threads.filter((thread) => !thread.archivedAt && thread.project === issue.project && (inTitle.test(thread.title) || inBranch.test(thread.branch ?? "")));
}

/** What forge.issue.edit takes to go from `before` to `after`, both lists of names or ids. */
export const listChange = (before, after) => ({ add: after.filter((one) => !before.includes(one)), remove: before.filter((one) => !after.includes(one)) });
