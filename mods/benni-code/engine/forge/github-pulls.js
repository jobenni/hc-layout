// Pull requests on GitHub: what the page shows, and the actions it offers.

import { ACTOR, REACTIONS, editComment, labelOf, personOf, quoted, react, reactionsOf, searchEach, searchWords } from "./github.js";
import { PULL_REQUEST_TIMELINE, timelineEntry } from "./github-events.js";
import { logText } from "./log-text.js";
import { ForgeProblem, unsupported } from "./problem.js";
import { chainOf } from "./stack.js";

const FILES_PER_PAGE = 100;
const FILE_PAGES = 30;
const ROW = `number title url state isDraft createdAt updatedAt additions deletions changedFiles headRefName baseRefName mergeable reviewDecision
  viewerDidAuthor totalCommentsCount author { ...Actor } labels(first: 20) { nodes { name color description } } viewerLatestReviewRequest { id }
  statusCheckRollup { state } stackEntry { position stack { size } }`;

const CHECKS_STATE = { SUCCESS: "passing", FAILURE: "failing", ERROR: "failing", PENDING: "pending", EXPECTED: "pending" };
const REVIEW = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: "required" };
const MERGEABLE = { MERGEABLE: "yes", CONFLICTING: "conflicts", UNKNOWN: "unknown" };
const OUTCOME = {
  SUCCESS: "success", FAILURE: "failure", ERROR: "failure", TIMED_OUT: "failure", STARTUP_FAILURE: "failure", CANCELLED: "cancelled",
  SKIPPED: "skipped", STALE: "skipped", NEUTRAL: "neutral", ACTION_REQUIRED: "action-required",
};
const REVIEWER_VERDICT = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented", DISMISSED: "dismissed" };
const BLOCKED_BY = {
  BEHIND: "La branche est en retard sur sa base.", BLOCKED: "Les règles de la branche ne sont pas remplies (revue ou vérification requise).",
  DIRTY: "La branche est en conflit avec sa base.", DRAFT: "La pull request est un brouillon.", UNSTABLE: "Des vérifications non requises ont échoué ou tournent encore.",
};
const REVIEW_EVENT = { comment: "COMMENT", approve: "APPROVE", "request-changes": "REQUEST_CHANGES" };

const stateOf = ({ state, isDraft }) => (state === "OPEN" ? (isDraft ? "draft" : "open") : state.toLowerCase());
const checksOf = (rollup) => (rollup ? CHECKS_STATE[rollup.state] ?? "pending" : "none");
const outcomeOf = (verdict) => OUTCOME[verdict] ?? "pending";

const rowOf = (node, repository) => ({
  project: repository.projects[0], host: "github", repository: repository.repository, number: node.number, title: node.title, url: node.url,
  state: stateOf(node), author: personOf(node.author), headBranch: node.headRefName, baseBranch: node.baseRefName, mergeable: MERGEABLE[node.mergeable] ?? "unknown",
  checks: checksOf(node.statusCheckRollup), review: REVIEW[node.reviewDecision] ?? null, added: node.additions, removed: node.deletions, files: node.changedFiles,
  comments: node.totalCommentsCount, labels: node.labels.nodes.map(labelOf), mine: node.viewerDidAuthor, reviewRequested: Boolean(node.viewerLatestReviewRequest),
  stack: node.stackEntry ? { position: node.stackEntry.position, size: node.stackEntry.stack.size } : null, createdAt: node.createdAt, updatedAt: node.updatedAt,
});

const STATE_WORDS = { open: "is:open", merged: "is:merged", closed: "is:closed is:unmerged", all: "" };
const INVOLVEMENT_WORDS = { all: "", mine: "author:@me", review: "review-requested:@me" };

export function pullRequestQualifiers({ state = "open", involvement = "all", text, draft, review, checks, labels = [], author }) {
  return ["is:pr", STATE_WORDS[state], INVOLVEMENT_WORDS[involvement], draft && `draft:${draft === "only"}`,
    review && `review:${{ approved: "approved", changes: "changes_requested", required: "required" }[review]}`,
    checks && `status:${{ passing: "success", failing: "failure" }[checks]}`,
    ...labels.map((label) => `label:${quoted(label)}`), author && `author:${quoted(author)}`, searchWords(text), "sort:updated-desc"].filter(Boolean).join(" ");
}

function checkOf(node) {
  if (node.__typename === "StatusContext") {
    return { id: `status:${node.id}`, name: node.context, group: null, outcome: outcomeOf(node.state), description: node.description, required: node.isRequired, url: node.targetUrl, startedAt: node.createdAt, endedAt: null, hasLog: false };
  }
  const workflow = node.checkSuite?.workflowRun?.workflow.name ?? null;
  return {
    id: `job:${node.databaseId}`, name: node.name, group: workflow, outcome: node.status === "COMPLETED" ? outcomeOf(node.conclusion) : "pending", description: node.title,
    required: node.isRequired, url: node.detailsUrl, startedAt: node.startedAt, endedAt: node.completedAt, hasLog: workflow !== null && node.status === "COMPLETED" && node.conclusion !== "SKIPPED",
  };
}

/** A check run again under the same name replaces the earlier one, as on GitHub's own page. */
function lastRuns(checks) {
  const last = new Map();
  for (const check of checks.toSorted((one, other) => (one.startedAt ?? "").localeCompare(other.startedAt ?? ""))) last.set(`${check.group}/${check.name}`, check);
  return [...last.values()];
}

function reviewersOf({ latestOpinionatedReviews, latestReviews, reviewRequests }) {
  const byId = new Map();
  // An approval outlasts the plain comments that follow it, so opinions are laid over the latest reviews.
  for (const { author, state } of [...latestReviews.nodes, ...latestOpinionatedReviews.nodes]) {
    const person = personOf(author);
    if (person && REVIEWER_VERDICT[state]) byId.set(person.id, { ...person, verdict: REVIEWER_VERDICT[state], required: false });
  }
  for (const { requestedReviewer, asCodeOwner } of reviewRequests.nodes) {
    const person = personOf(requestedReviewer);
    if (person) byId.set(person.id, { ...person, verdict: "requested", required: asCodeOwner });
  }
  return [...byId.values()];
}

const METHODS = { MERGE: "merge", SQUASH: "squash", REBASE: "rebase" };

function mergeMethodsOf({ mergeCommitAllowed, squashMergeAllowed, rebaseMergeAllowed, viewerDefaultMergeMethod }) {
  const allowed = [mergeCommitAllowed && "merge", squashMergeAllowed && "squash", rebaseMergeAllowed && "rebase"].filter(Boolean);
  const usual = METHODS[viewerDefaultMergeMethod];
  return allowed.sort((one, other) => Number(other === usual) - Number(one === usual));
}

function actionsOf(pull, canWrite) {
  const isOpen = pull.state === "OPEN";
  return [
    isOpen && canWrite && !pull.isDraft && pull.mergeable !== "CONFLICTING" && "merge",
    isOpen && pull.viewerCanUpdate && (pull.isDraft ? "ready" : "draft"),
    isOpen && pull.viewerCanUpdateBranch && "update-branch",
    isOpen && pull.viewerCanEnableAutoMerge && "auto-merge",
    isOpen && pull.autoMergeRequest && pull.viewerCanDisableAutoMerge && "cancel-auto-merge",
    isOpen && pull.viewerCanClose && "close",
    pull.state === "CLOSED" && pull.viewerCanReopen && "reopen",
  ].filter(Boolean);
}

const LAYER = "number title state isDraft headRefName baseRefName isCrossRepository";
const layerOf = (node) => ({ number: node.number, title: node.title, state: stateOf(node), headBranch: node.headRefName, baseBranch: node.baseRefName });

function stackOf(pull, repository) {
  const named = pull.stackEntry?.stack.entries.nodes.toSorted((one, other) => one.position - other.position).map(({ pullRequest }) => layerOf(pullRequest));
  const open = repository.pullRequests.nodes.filter(({ isCrossRepository, headRefName }) => !isCrossRepository && headRefName !== repository.defaultBranchRef?.name).map(layerOf);
  const layers = named ?? (pull.state === "OPEN" && !pull.isCrossRepository ? chainOf(layerOf(pull), open) : null);
  return layers?.map(({ number, title, state, headBranch }) => ({ number, title, state, headBranch, current: number === pull.number })) ?? null;
}

const DETAIL = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {
  viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod defaultBranchRef { name }
  pullRequests(states: OPEN, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ${LAYER} } }
  pullRequest(number: $number) { ${ROW.replace("statusCheckRollup { state }", "").replace("stackEntry { position stack { size } }", "")}
    body headRefOid baseRefOid mergedAt mergedBy { ...Actor } closedAt mergeStateStatus isCrossRepository locked viewerCanDeleteHeadRef isInMergeQueue isMergeQueueEnabled ${REACTIONS}
    viewerCanUpdate viewerCanUpdateBranch viewerCanClose viewerCanReopen viewerCanLabel viewerCanEnableAutoMerge viewerCanDisableAutoMerge
    autoMergeRequest { mergeMethod }
    stackEntry { position stack { size entries(first: 50) { nodes { position pullRequest { ${LAYER} } } } } }
    latestOpinionatedReviews(first: 50) { nodes { state author { ...Actor } } } latestReviews(first: 50) { nodes { state author { ...Actor } } }
    reviewRequests(first: 50) { nodes { asCodeOwner requestedReviewer { ...Actor ... on Team { __typename slug name } } } }
    statusCheckRollup { state contexts(first: 100) { nodes { __typename
      ... on CheckRun { databaseId name title status conclusion detailsUrl startedAt completedAt isRequired(pullRequestNumber: $number) checkSuite { workflowRun { workflow { name } } } }
      ... on StatusContext { id context state description targetUrl createdAt isRequired(pullRequestNumber: $number) } } } } } } } ${ACTOR}`;

const ACTIVITY = `query($owner: String!, $name: String!, $number: Int!) { viewer { login } repository(owner: $owner, name: $name) { pullRequest(number: $number) {
  ${PULL_REQUEST_TIMELINE}
  reviewThreads(last: 100) { pageInfo { hasPreviousPage } nodes { id path line startLine originalLine originalStartLine diffSide isResolved isOutdated viewerCanReply viewerCanResolve viewerCanUnresolve
    comments(first: 100) { nodes { id body createdAt lastEditedAt url diffHunk viewerCanUpdate author { ...Actor } ${REACTIONS} } } } }
  commits(last: 100) { pageInfo { hasPreviousPage } nodes { url commit { oid messageHeadline messageBody committedDate additions deletions changedFilesIfAvailable author { name user { login } } statusCheckRollup { state } } } }
} } } ${ACTOR}`;

const CHANGE = { added: "added", removed: "removed", renamed: "renamed" };

/** GitHub gives a file's hunks alone; views read whole unified diffs. */
export function fileOf({ filename, previous_filename: previous = null, status, additions, deletions, patch }) {
  const change = CHANGE[status] ?? "modified";
  const isRename = change === "renamed";
  const header = [
    `diff --git a/${previous ?? filename} b/${filename}`,
    ...(isRename ? [`rename from ${previous}`, `rename to ${filename}`] : []),
    ...(patch === undefined ? [] : [change === "added" ? "--- /dev/null" : `--- a/${previous ?? filename}`, change === "removed" ? "+++ /dev/null" : `+++ b/${filename}`, patch]),
  ];
  const hasChanges = additions + deletions > 0;
  const withheld = patch !== undefined || isRename ? null : hasChanges ? "too-large" : "binary";
  return { path: filename, previousPath: isRename ? previous : null, change, added: additions, removed: deletions, patch: withheld ? null : `${header.join("\n")}\n`, withheld };
}

const splitReviewers = (ids) => ({ reviewers: ids.filter((id) => !id.startsWith("team:")), team_reviewers: ids.filter((id) => id.startsWith("team:")).map((id) => id.slice(5)) });

export class GitHubPullRequests {
  constructor(github) { this.github = github; }

  list(repositories, filters) {
    return searchEach(this.github, repositories, { qualifiers: pullRequestQualifiers(filters), limit: filters.limit, fields: `... on PullRequest { ${ROW} }`, fragments: ACTOR, toRow: rowOf });
  }

  async detail({ folder, owner, name, ...repository }, number) {
    const { repository: host } = await this.github.graphql(folder, DETAIL, { owner, name, number });
    const pull = host.pullRequest;
    const canWrite = ["ADMIN", "MAINTAIN", "WRITE"].includes(host.viewerPermission);
    const isOpen = pull.state === "OPEN";
    return {
      ...rowOf(pull, repository), body: pull.body, headSha: pull.headRefOid, baseSha: pull.baseRefOid, mergedAt: pull.mergedAt, mergedBy: personOf(pull.mergedBy), closedAt: pull.closedAt,
      blockedBy: isOpen ? BLOCKED_BY[pull.isDraft ? "DRAFT" : pull.mergeStateStatus] ?? null : null, reviewers: reviewersOf(pull), checkRuns: lastRuns((pull.statusCheckRollup?.contexts.nodes ?? []).map(checkOf)),
      autoMerge: isOpen && pull.autoMergeRequest ? { method: METHODS[pull.autoMergeRequest.mergeMethod] ?? null } : null, stackLayers: stackOf(pull, host),
      reactions: reactionsOf(pull), fromFork: pull.isCrossRepository === true, canDeleteBranch: pull.state !== "OPEN" && pull.viewerCanDeleteHeadRef === true && !pull.isCrossRepository,
      queue: !isOpen || !pull.isMergeQueueEnabled ? "none" : pull.isInMergeQueue ? "waiting" : "open",
      actions: actionsOf(pull, canWrite), mergeMethods: mergeMethodsOf(host),
      can: {
        comment: !pull.locked || canWrite, resolve: canWrite || pull.viewerDidAuthor, requestReviewers: isOpen && (canWrite || pull.viewerDidAuthor), label: pull.viewerCanLabel, edit: pull.viewerCanUpdate,
        verdicts: !isOpen ? [] : pull.viewerDidAuthor ? ["comment"] : ["comment", "approve", "request-changes"],
      },
    };
  }

  async activity({ folder, owner, name }, number) {
    const { viewer, repository: { pullRequest: { timelineItems, reviewThreads, commits } } } = await this.github.graphql(folder, ACTIVITY, { owner, name, number });
    const threadOfComment = new Map(reviewThreads.nodes.flatMap((thread) => thread.comments.nodes.map(({ id }) => [id, thread.id])));
    const isMerged = timelineItems.nodes.some(({ __typename: type }) => type === "MergedEvent");
    return {
      timeline: timelineItems.nodes.filter(({ __typename: type }) => !(isMerged && type === "ClosedEvent")).map((node) => timelineEntry(node, threadOfComment)).filter(Boolean).sort((one, other) => one.at.localeCompare(other.at)),
      threads: reviewThreads.nodes.map((thread) => ({
        id: thread.id, path: thread.path, line: thread.line ?? thread.originalLine, startLine: thread.startLine ?? thread.originalStartLine, side: thread.diffSide === "LEFT" ? "old" : "new",
        resolved: thread.isResolved, outdated: thread.isOutdated, canReply: thread.viewerCanReply, canResolve: thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve,
        diffHunk: thread.comments.nodes[0]?.diffHunk ?? null,
        comments: thread.comments.nodes.map((comment) => ({ id: comment.id, author: personOf(comment.author), body: comment.body, at: comment.createdAt, editedAt: comment.lastEditedAt, url: comment.url, reactions: reactionsOf(comment), canEdit: comment.viewerCanUpdate === true })),
      })),
      commits: commits.nodes.map(({ url, commit }) => ({
        sha: commit.oid, title: commit.messageHeadline, body: commit.messageBody, author: commit.author?.user?.login ?? commit.author?.name ?? "", at: commit.committedDate, url,
        added: commit.additions, removed: commit.deletions, files: commit.changedFilesIfAvailable, checks: checksOf(commit.statusCheckRollup),
      })),
      truncated: [timelineItems, reviewThreads, commits].some(({ pageInfo }) => pageInfo.hasPreviousPage), viewer: viewer?.login ?? null,
    };
  }

  async diff({ folder, owner, name }, number, { commit = null, path = null }) {
    const base = `repos/${owner}/${name}`;
    const files = [];
    const pagesMax = path ? 30 : 3;
    let hasMoreFiles = true;
    for (let page = 1; hasMoreFiles && page <= pagesMax; page += 1) {
      const query = `per_page=${FILES_PER_PAGE}&page=${page}`;
      const found = commit ? (await this.github.rest(folder, "GET", `${base}/commits/${encodeURIComponent(commit)}?${query}`)).files ?? [] : await this.github.rest(folder, "GET", `${base}/pulls/${number}/files?${query}`);
      files.push(...found);
      hasMoreFiles = found.length === FILES_PER_PAGE;
      if (path && found.some(({ filename }) => filename === path)) break;
    }
    if (!path) return { files: files.map(fileOf), hasMoreFiles };
    return { files: files.filter(({ filename }) => filename === path).map(fileOf), hasMoreFiles: false };
  }

  async checkLog({ folder, owner, name }, _number, check) {
    const job = /^job:(\d+)$/.exec(check)?.[1];
    if (!job) throw unsupported("Cette vérification ne vient pas de GitHub Actions : son journal se lit sur son propre site.");
    const path = `repos/${owner}/${name}/actions/jobs/${job}`;
    const { steps = [], html_url: url } = await this.github.rest(folder, "GET", path);
    const raw = await this.github.run(folder, ["api", "--allow-escape-sequences", `${path}/logs`]).catch((error) => {
      throw error.reason === "not-found" ? new ForgeProblem("not-found", "GitHub n'a pas (ou plus) le journal de cette vérification.") : error;
    });
    return {
      steps: steps.map(({ name: step, status, conclusion, started_at: startedAt, completed_at: endedAt }) => ({
        name: step, outcome: status === "completed" ? outcomeOf(conclusion?.toUpperCase()) : "pending", durationMs: startedAt && endedAt ? Date.parse(endedAt) - Date.parse(startedAt) : null,
      })),
      ...logText(raw), url,
    };
  }

  async comment({ folder, owner, name }, number, { body }) {
    await this.github.rest(folder, "POST", `repos/${owner}/${name}/issues/${number}/comments`, { body });
  }

  async reply({ folder }, _number, { thread, body }) {
    await this.github.graphql(folder, "mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { id } } }", { thread, body });
  }

  async resolve({ folder }, _number, { thread, resolved }) {
    const mutation = resolved ? "resolveReviewThread" : "unresolveReviewThread";
    await this.github.graphql(folder, `mutation($thread: ID!) { ${mutation}(input: { threadId: $thread }) { thread { id } } }`, { thread });
  }

  async review({ folder, owner, name }, number, { verdict, body = "", comments = [], expectedHead }) {
    if (!REVIEW_EVENT[verdict]) throw unsupported("GitHub ne connaît que trois avis : commenter, approuver, demander des changements.");
    const sideOf = (side) => (side === "old" ? "LEFT" : "RIGHT");
    await this.github.rest(folder, "POST", `repos/${owner}/${name}/pulls/${number}/reviews`, {
      commit_id: expectedHead, event: REVIEW_EVENT[verdict], body,
      comments: comments.map(({ path, line, startLine, side, body: text }) => ({ path, line, side: sideOf(side), ...(startLine && startLine !== line ? { start_line: startLine, start_side: sideOf(side) } : {}), body: text })),
    });
  }

  async reviewers({ folder, owner, name }, number, { add = [], remove = [] }) {
    const path = `repos/${owner}/${name}/pulls/${number}/requested_reviewers`;
    if (add.length > 0) await this.github.rest(folder, "POST", path, splitReviewers(add));
    if (remove.length > 0) await this.github.rest(folder, "DELETE", path, splitReviewers(remove));
  }

  async idOf({ folder, owner, name }, number) {
    return (await this.github.graphql(folder, "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { id } } }", { owner, name, number })).repository.pullRequest.id;
  }

  async react(repository, number, { comment = null, ...reaction }) {
    await react(this.github, repository.folder, comment ?? await this.idOf(repository, number), reaction);
  }

  async editComment({ folder }, _number, { comment, body }) {
    await editComment(this.github, folder, comment, body);
  }

  async viewedFiles({ folder, owner, name }, number) {
    const files = [];
    for (let after = null, page = 0; page < FILE_PAGES; page += 1) {
      const { repository } = await this.github.graphql(folder, "query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } } } } }", { owner, name, number, after });
      const { pageInfo, nodes } = repository.pullRequest.files;
      files.push(...nodes.map(({ path, viewerViewedState: state }) => ({ path, viewed: state === "VIEWED", changedSince: state === "DISMISSED" })));
      if (!pageInfo.hasNextPage) break;
      after = pageInfo.endCursor;
    }
    return { files };
  }

  async setViewed(repository, number, { paths, viewed }) {
    const id = await this.idOf(repository, number);
    const mutation = viewed ? "markFileAsViewed" : "unmarkFileAsViewed";
    for (const path of paths) await this.github.graphql(repository.folder, `mutation($id: ID!, $path: String!) { ${mutation}(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`, { id, path });
  }

  /** Only a finished pull request's own branch, still on the commit it ended on. */
  async deleteBranch({ folder, owner, name }, number) {
    const { state, head, base } = await this.github.rest(folder, "GET", `repos/${owner}/${name}/pulls/${number}`);
    if (state === "open") throw new ForgeProblem("failed", "La pull request est encore ouverte : sa branche sert toujours.");
    if (head.repo?.full_name !== `${owner}/${name}`) throw new ForgeProblem("failed", "Cette branche est dans un autre dépôt : elle n'est pas à toi.");
    if ([base.ref, base.repo.default_branch].includes(head.ref)) throw new ForgeProblem("failed", `${head.ref} est une branche principale : elle reste.`);
    const ref = `repos/${owner}/${name}/git/ref/heads/${head.ref.split("/").map(encodeURIComponent).join("/")}`;
    const { object } = await this.github.rest(folder, "GET", ref);
    if (object.sha !== head.sha) throw new ForgeProblem("failed", `La branche ${head.ref} a reçu d'autres commits depuis : elle reste.`);
    await this.github.rest(folder, "DELETE", ref.replace("/git/ref/", "/git/refs/"));
  }

  async revert(repository, number, { title, body, draft = false }) {
    const { revertPullRequest: { revertPullRequest: made } } = await this.github.graphql(repository.folder, "mutation($id: ID!, $title: String, $body: String, $draft: Boolean) { revertPullRequest(input: { pullRequestId: $id, title: $title, body: $body, draft: $draft }) { revertPullRequest { number url } } }", { id: await this.idOf(repository, number), title, body, draft });
    return made;
  }

  async queue(repository, number, { on, expectedHead }) {
    const id = await this.idOf(repository, number);
    if (on) await this.github.graphql(repository.folder, "mutation($id: ID!, $head: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { clientMutationId } }", { id, head: expectedHead });
    else await this.github.graphql(repository.folder, "mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { clientMutationId } }", { id });
  }

  async labels({ folder, owner, name }, number, { add = [], remove = [] }) {
    await changeLabels(this.github, folder, `repos/${owner}/${name}/issues/${number}/labels`, { add, remove });
  }

  async edit({ folder, owner, name }, number, { title, body, baseBranch }) {
    await this.github.rest(folder, "PATCH", `repos/${owner}/${name}/pulls/${number}`, { title, body, base: baseBranch });
  }

  async act({ folder, owner, name }, number, { action, method, expectedHead, deleteBranch = false }) {
    const pull = `repos/${owner}/${name}/pulls/${number}`;
    const cli = (...args) => this.github.run(folder, ["pr", ...args, String(number), "--repo", `${owner}/${name}`]);
    const actions = {
      merge: async () => {
        const { head } = deleteBranch ? await this.github.rest(folder, "GET", pull) : {};
        await this.github.rest(folder, "PUT", `${pull}/merge`, { merge_method: method, sha: expectedHead });
        // The host may delete merged branches by itself, and a fork's branch is not ours to delete.
        if (head?.repo?.full_name === `${owner}/${name}`) {
          await this.github.rest(folder, "DELETE", `repos/${owner}/${name}/git/refs/heads/${head.ref.split("/").map(encodeURIComponent).join("/")}`).catch((error) => {
            if (!/Reference does not exist/.test(error.message)) throw new ForgeProblem("failed", `Fusionnée, mais la branche ${head.ref} n'a pas été supprimée : ${error.message}`);
          });
        }
      },
      "auto-merge": () => cli("merge", "--auto", `--${method}`, "--match-head-commit", expectedHead, ...(deleteBranch ? ["--delete-branch"] : [])),
      "cancel-auto-merge": () => cli("merge", "--disable-auto"),
      ready: () => cli("ready"),
      draft: () => cli("ready", "--undo"),
      close: () => this.github.rest(folder, "PATCH", pull, { state: "closed" }),
      reopen: () => this.github.rest(folder, "PATCH", pull, { state: "open" }),
      "update-branch": () => (method === "rebase" ? this.rebaseOnBase(folder, pull, expectedHead) : this.github.rest(folder, "PUT", `${pull}/update-branch`, { expected_head_sha: expectedHead })),
    };
    await actions[action]();
  }

  async rebaseOnBase(folder, pull, expectedHead) {
    const { node_id: id } = await this.github.rest(folder, "GET", pull);
    await this.github.graphql(folder, "mutation($id: ID!, $head: GitObjectID!) { updatePullRequestBranch(input: { pullRequestId: $id, expectedHeadOid: $head, updateMethod: REBASE }) { pullRequest { id } } }", { id, head: expectedHead });
  }
}

export async function changeLabels(github, folder, path, { add, remove }) {
  if (add.length > 0) await github.rest(folder, "POST", path, { labels: add });
  for (const label of remove) await github.rest(folder, "DELETE", `${path}/${encodeURIComponent(label)}`);
}
