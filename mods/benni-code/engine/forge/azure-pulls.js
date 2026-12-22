// Pull requests on Azure DevOps.

import { iso, personOf, projectUrl, repositoryApi, repositoryUrl, withNames } from "./azure.js";
import { azureDiff } from "./azure-diff.js";
import { logText } from "./log-text.js";
import { ForgeProblem, unsupported } from "./problem.js";
import { chainOf } from "./stack.js";

const STATUS = { open: "active", merged: "completed", closed: "abandoned", all: "all" };
const STATE = { completed: "merged", abandoned: "closed" };
const MERGEABLE = { succeeded: "yes", conflicts: "conflicts" };
const POLICY_OUTCOME = { approved: "success", rejected: "failure", broken: "failure", running: "pending", queued: "pending", notApplicable: "skipped" };
const STATUS_OUTCOME = { succeeded: "success", failed: "failure", error: "failure", pending: "pending", notApplicable: "skipped" };
const RECORD_OUTCOME = { succeeded: "success", succeededWithIssues: "success", failed: "failure", canceled: "cancelled", abandoned: "cancelled", skipped: "skipped" };
const VOTE = { approve: 10, "approve-with-suggestions": 5, "wait-for-author": -5, "request-changes": -10 };
const VERDICT = { 10: "approve", 5: "approve-with-suggestions", "-5": "wait-for-author", "-10": "request-changes" };
const REVIEWER_VERDICT = { 10: "approved", 5: "approved", "-5": "waiting", "-10": "changes" };
const STRATEGY = { merge: "noFastForward", squash: "squash", rebase: "rebase", "rebase-merge": "rebaseMerge" };
const METHOD = Object.fromEntries(Object.entries(STRATEGY).map(([method, strategy]) => [strategy, method]));
const STRATEGY_SETTING = { merge: "allowNoFastForward", squash: "allowSquash", rebase: "allowRebase", "rebase-merge": "allowRebaseMerge" };
const MERGE_STRATEGY_POLICY = "fa4e907d-c16b-4a4c-9dfa-4916e5d171ab";
const BUILD_POLICY = "0609b952-1397-4640-95ec-e00a01b2c241";
const STATUS_POLICY = "cbdc66da-9728-4af8-aada-9a5a32e4a226";
const RESOLVED = new Set(["fixed", "closed", "wontFix", "byDesign"]);
const COMMITS_MAX = 100;
/** The group of a policy that is no build: a reviewer to find, a work item to link. */
export const BRANCH_RULE = "Règle de la branche";

const branchOf = (ref) => ref.replace(/^refs\/heads\//, "");
const stateOf = ({ status, isDraft }) => STATE[status] ?? (isDraft ? "draft" : "open");

function reviewOf(reviewers = []) {
  const votes = reviewers.map(({ vote }) => vote);
  if (votes.some((vote) => vote < 0)) return "changes";
  const isWaiting = reviewers.some(({ isRequired, vote }) => isRequired && vote < 5);
  if (votes.some((vote) => vote >= 5) && !isWaiting) return "approved";
  return reviewers.length > 0 ? "required" : null;
}

const rowOf = (pull, repository, viewer) => ({
  project: repository.projects[0], host: "azure", repository: repository.repository, number: pull.pullRequestId, title: pull.title, url: `${repositoryUrl(repository)}/pullrequest/${pull.pullRequestId}`,
  state: stateOf(pull), author: personOf(pull.createdBy), headBranch: branchOf(pull.sourceRefName), baseBranch: branchOf(pull.targetRefName), mergeable: MERGEABLE[pull.mergeStatus] ?? "unknown",
  checks: null, review: reviewOf(pull.reviewers), added: null, removed: null, files: null, comments: null,
  labels: (pull.labels ?? []).filter(({ active }) => active !== false).map(({ name }) => ({ name, color: null, description: null })),
  mine: pull.createdBy.id === viewer.id, reviewRequested: pull.status === "active" && (pull.reviewers ?? []).some(({ id, vote }) => id === viewer.id && vote === 0),
  stack: null, createdAt: iso(pull.creationDate), updatedAt: iso(pull.closedDate ?? pull.creationDate),
});

function policyCheck(policy, repository, pullUrl) {
  const { configuration, context, status, evaluationId, startedDate, completedDate } = policy;
  const isBuild = configuration.type.id === BUILD_POLICY;
  const outdated = isBuild && context?.isExpired;
  return {
    id: context?.buildId ? `build:${context.buildId}` : `policy:${evaluationId}`, name: configuration.settings?.displayName || context?.buildDefinitionName || configuration.settings?.statusName || configuration.type.displayName,
    group: isBuild ? "Build" : BRANCH_RULE, outcome: outdated ? "skipped" : POLICY_OUTCOME[status] ?? "pending", description: outdated ? "Expirée : la branche a changé depuis" : null,
    required: configuration.isBlocking, url: context?.buildId ? `${projectUrl(repository)}/_build/results?buildId=${context.buildId}` : pullUrl, startedAt: iso(startedDate), endedAt: iso(completedDate), hasLog: Boolean(context?.buildId),
  };
}

/** Azure DevOps keeps every post of a status: only the last one of each counts. */
function lastStatuses(statuses) {
  const last = new Map();
  for (const status of statuses) last.set(statusKey(status.context?.genre, status.context?.name), status);
  return [...last.values()].filter(({ state }) => STATUS_OUTCOME[state]);
}

const statusCheck = ({ id, context, state, description, targetUrl, creationDate }) => ({
  id: `status:${id}`, name: context?.name ?? "Statut", group: context?.genre ?? null, outcome: STATUS_OUTCOME[state], description: description ?? null, required: false, url: targetUrl ?? null, startedAt: iso(creationDate), endedAt: null, hasLog: false,
});

const statusKey = (genre, name) => `${genre ?? ""}/${name ?? ""}`;

/** A policy may only require a status to be posted: the status, which says more, then stands for both. */
function checksOf(policies, statuses, repository, pullUrl) {
  const posted = lastStatuses(statuses);
  const names = new Set(posted.map(({ context }) => statusKey(context?.genre, context?.name)));
  const applied = policies.filter(({ status, configuration }) => configuration.isEnabled !== false && status !== "notApplicable");
  const requires = ({ configuration: { type, settings } }) => (type.id === STATUS_POLICY ? statusKey(settings?.statusGenre, settings?.statusName) : null);
  const required = new Set(applied.filter(({ configuration }) => configuration.isBlocking).map(requires));
  return [
    ...applied.filter((policy) => !names.has(requires(policy))).map((policy) => policyCheck(policy, repository, pullUrl)),
    ...posted.map((status) => ({ ...statusCheck(status), required: required.has(statusKey(status.context?.genre, status.context?.name)) })),
  ];
}

function checksStateOf(checks) {
  const counted = checks.filter(({ group }) => group !== BRANCH_RULE).map(({ outcome }) => outcome);
  if (counted.length === 0) return "none";
  if (counted.includes("failure")) return "failing";
  return counted.includes("pending") ? "pending" : "passing";
}

const VOTED = { 10: "a approuvé", 5: "a approuvé avec des suggestions", 0: "a retiré son avis", "-5": "attend l'auteur", "-10": "a refusé" };
const STATUS_CHANGED = { Completed: "a fusionné la pull request", Abandoned: "a abandonné la pull request", Active: "a rouvert la pull request" };
const EVENT_TEXT = {
  VoteUpdate: (value) => VOTED[value("CodeReviewVoteResult")],
  StatusUpdate: (value) => STATUS_CHANGED[value("CodeReviewStatus")],
  RefUpdate: (value) => { const count = Number(value("CodeReviewRefNewCommitsCount") ?? 0); return count > 0 ? `a poussé ${count} commit${count > 1 ? "s" : ""}` : "a mis à jour la branche"; },
  IsDraftUpdate: (value) => (/^(1|true)$/i.test(String(value("CodeReviewIsDraftNowSet"))) ? "a repassé la pull request en brouillon" : "a marqué la pull request prête pour la revue"),
  AutoCompleteUpdate: (value) => (/^(1|true)$/i.test(String(value("CodeReviewAutoCompleteNowSet"))) ? "a activé la fusion automatique" : "a désactivé la fusion automatique"),
  ReviewersUpdate: (value) => (Number(value("CodeReviewReviewersUpdatedNumRemoved") ?? 0) > 0 ? "a retiré des relecteurs" : "a ajouté des relecteurs"),
  TargetChanged: () => "a changé la branche de base",
  PolicyStatusUpdate: () => "a mis à jour les règles de revue",
};

const identitiesOf = (thread) => Object.values(thread.identities ?? {});

/** The identity a system thread is about: the first its properties point to, else the comment's author. */
function actorOf(thread) {
  const key = Object.entries(thread.properties ?? {}).find(([name]) => /ByIdentity$/.test(name) && !/Initiator/.test(name))?.[1]?.$value;
  return personOf(thread.identities?.[key] ?? thread.comments[0]?.author);
}

function eventOf(thread) {
  const type = thread.properties?.CodeReviewThreadType?.$value;
  const value = (name) => thread.properties[name]?.$value;
  return { id: `thread:${thread.id}`, at: iso(thread.publishedDate), author: actorOf(thread), kind: "event", event: type ?? "system", text: EVENT_TEXT[type]?.(value) ?? withNames(thread.comments[0]?.content ?? "", identitiesOf(thread)) };
}

/** Azure DevOps knows one reaction: the like. */
const likesOf = ({ usersLiked = [] }, viewer) => (usersLiked.length > 0 ? [{ name: "+1", count: usersLiked.length, mine: usersLiked.some(({ id }) => id === viewer.id) }] : []);

function threadOf(thread, pullUrl, viewer) {
  const { threadContext: context } = thread;
  const side = context && !context.rightFileStart && context.leftFileStart ? "old" : "new";
  const [start, end] = side === "old" ? [context.leftFileStart, context.leftFileEnd] : [context?.rightFileStart, context?.rightFileEnd];
  return {
    id: String(thread.id), path: context?.filePath?.replace(/^\//, "") ?? null, line: end?.line ?? start?.line ?? null, startLine: start && end && start.line !== end.line ? start.line : null, side,
    resolved: RESOLVED.has(thread.status), outdated: false, canReply: true, canResolve: Boolean(thread.status), diffHunk: null,
    comments: thread.comments.filter(({ isDeleted, commentType }) => !isDeleted && commentType !== "system").map((comment) => ({
      id: `${thread.id}/${comment.id}`, author: personOf(comment.author), body: withNames(comment.content ?? "", identitiesOf(thread)), at: iso(comment.publishedDate),
      editedAt: comment.lastContentUpdatedDate !== comment.publishedDate ? iso(comment.lastContentUpdatedDate) : null, url: `${pullUrl}?discussionId=${thread.id}`,
      reactions: likesOf(comment, viewer), canEdit: comment.author?.id === viewer.id,
    })),
  };
}

export class AzurePullRequests {
  constructor(azure) { this.azure = azure; }

  list(repositories, filters) {
    return repositories.map((repository) => ({ repositories: [repository], load: () => this.listOne(repository, filters) }));
  }

  async listOne(repository, { state = "open", involvement = "all", text = "", draft, review, checks, labels = [], author, limit }) {
    if (review || checks) throw unsupported("Azure DevOps ne filtre pas les pull requests par avis ou par vérifications.");
    const viewer = await this.azure.viewer(repository.organization);
    const criteria = new URLSearchParams({ "searchCriteria.status": STATUS[state], $top: String(limit + 1) });
    if (involvement === "mine") criteria.set("searchCriteria.creatorId", viewer.id);
    if (involvement === "review") criteria.set("searchCriteria.reviewerId", viewer.id);
    if (author) criteria.set("searchCriteria.creatorId", author);
    if (text.trim()) criteria.set("searchCriteria.title", text.trim());
    for (const [index, label] of labels.entries()) criteria.set(`searchCriteria.labels[${index}]`, label);
    const { value } = await this.azure.request(`${repositoryApi(repository)}/pullrequests?${criteria}`);
    const rows = value.slice(0, limit).map((pull) => rowOf(pull, repository, viewer));
    return {
      rows: rows.filter((row) => (draft === undefined || (row.state === "draft") === (draft === "only")) && (involvement !== "review" || !row.mine)),
      problems: [], hasMore: value.length > limit,
    };
  }

  async policies(repository, pull) {
    const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${pull.repository.project.id}/${pull.pullRequestId}`);
    return (await this.azure.request(`${projectUrl(repository)}/_apis/policy/evaluations?artifactId=${artifact}`, { version: "api-version=7.1-preview.1" })).value;
  }

  async detail(repository, number) {
    const api = repositoryApi(repository);
    const [viewer, pull, { value: statuses }, { value: labels }, { value: open }] = await Promise.all([
      this.azure.viewer(repository.organization), this.azure.request(`${api}/pullrequests/${number}`), this.azure.request(`${api}/pullRequests/${number}/statuses`),
      this.azure.request(`${api}/pullRequests/${number}/labels`), this.azure.request(`${api}/pullrequests?searchCriteria.status=active&$top=100`),
    ]);
    const policies = await this.policies(repository, pull);
    const row = rowOf({ ...pull, labels }, repository, viewer);
    const checkRuns = checksOf(policies, statuses, repository, row.url);
    const isActive = pull.status === "active";
    const defaultBranch = branchOf(pull.repository.defaultBranch ?? "");
    const layers = isActive ? chainOf(row, open.map((other) => rowOf(other, repository, viewer)).filter(({ headBranch }) => headBranch !== defaultBranch)) : null;
    const strategies = policies.find(({ configuration }) => configuration.type.id === MERGE_STRATEGY_POLICY)?.configuration.settings;
    const missing = checkRuns.filter(({ required, outcome }) => required && outcome !== "success" && outcome !== "skipped");
    const plainReason = pull.isDraft ? "La pull request est un brouillon." : row.mergeable === "conflicts" ? "La branche est en conflit avec sa base." : null;
    return {
      ...row, checks: checksStateOf(checkRuns), body: withNames(pull.description ?? "", pull.reviewers ?? []), headSha: pull.lastMergeSourceCommit?.commitId ?? "", baseSha: pull.lastMergeTargetCommit?.commitId ?? null,
      mergedAt: pull.status === "completed" ? iso(pull.closedDate) : null, mergedBy: pull.status === "completed" ? personOf(pull.closedBy) : null, closedAt: iso(pull.closedDate),
      blockedBy: isActive ? plainReason ?? (missing.length > 0 ? `Requis avant la fusion : ${missing.map(({ name }) => name).join(", ")}.` : null) : null,
      reviewers: (pull.reviewers ?? []).map((reviewer) => ({ ...personOf(reviewer), verdict: REVIEWER_VERDICT[reviewer.vote] ?? "requested", required: Boolean(reviewer.isRequired) })),
      reactions: [], fromFork: Boolean(pull.forkSource), canDeleteBranch: pull.status !== "active" && !pull.forkSource && row.headBranch !== defaultBranch, queue: "none",
      checkRuns, autoMerge: pull.autoCompleteSetBy ? { method: METHOD[pull.completionOptions?.mergeStrategy] ?? null } : null,
      stackLayers: layers?.map(({ number: own, title, state, headBranch }) => ({ number: own, title, state, headBranch, current: own === number })) ?? null,
      stack: layers ? { position: layers.findIndex(({ number: own }) => own === number) + 1, size: layers.length } : null,
      actions: [
        ...(isActive ? [!pull.isDraft && row.mergeable !== "conflicts" && "merge", pull.isDraft ? "ready" : "draft", pull.autoCompleteSetBy ? "cancel-auto-merge" : !pull.isDraft && "auto-merge", "close"] : []),
        pull.status === "abandoned" && "reopen",
      ].filter(Boolean),
      mergeMethods: Object.keys(STRATEGY).filter((method) => !strategies || strategies[STRATEGY_SETTING[method]]),
      can: { comment: true, resolve: true, requestReviewers: isActive, label: true, edit: isActive, verdicts: isActive ? ["comment", "approve", "approve-with-suggestions", "wait-for-author", "request-changes"] : [] },
    };
  }

  async activity(repository, number) {
    const api = repositoryApi(repository);
    const pullUrl = `${repositoryUrl(repository)}/pullrequest/${number}`;
    const [viewer, { value: all }, { value: commits }] = await Promise.all([this.azure.viewer(repository.organization), this.azure.request(`${api}/pullRequests/${number}/threads`), this.azure.request(`${api}/pullRequests/${number}/commits?$top=${COMMITS_MAX}`)]);
    const kept = all.filter(({ isDeleted, comments }) => !isDeleted && comments?.length > 0);
    const isSystem = ({ comments }) => comments[0].commentType === "system";
    const threads = kept.filter((thread) => !isSystem(thread)).map((thread) => threadOf(thread, pullUrl, viewer)).filter(({ comments }) => comments.length > 0);
    const urlOf = (sha) => `${repositoryUrl(repository)}/commit/${sha}`;
    return {
      timeline: [
        ...kept.filter(isSystem).map(eventOf),
        // A thread on a line counts as a review of its own; a general one reads as a comment.
        ...threads.map(({ id, path, comments: [first] }) => (path
          ? { id: `thread:${id}`, at: first.at, author: first.author, kind: "review", verdict: "comment", body: "", url: first.url, threads: [id], reactions: [], canEdit: false }
          : { id: `thread:${id}`, at: first.at, author: first.author, kind: "comment", body: first.body, editedAt: first.editedAt, url: first.url, thread: id, reactions: first.reactions, canEdit: first.canEdit })),
        ...commits.map(({ commitId, comment, author }) => ({ id: commitId, at: iso(author.date), author: { id: author.email ?? author.name, login: author.email ?? author.name, name: author.name, avatarUrl: null, kind: "person" }, kind: "commit", sha: commitId, title: comment.split("\n")[0], url: urlOf(commitId) })),
      ].sort((one, other) => one.at.localeCompare(other.at)),
      threads,
      commits: commits.map(({ commitId, comment, author }) => ({ sha: commitId, title: comment.split("\n")[0], body: comment.split("\n").slice(1).join("\n").trim(), author: author.name, at: iso(author.date), url: urlOf(commitId), added: null, removed: null, files: null, checks: null })).reverse(),
      truncated: commits.length === COMMITS_MAX, viewer: viewer.id,
    };
  }

  diff(repository, number, options) {
    return azureDiff(this.azure, repository, number, options);
  }

  async checkLog(repository, _number, check) {
    const build = /^build:(\d+)$/.exec(check)?.[1];
    if (!build) throw unsupported("Seules les vérifications de type build ont un journal.");
    const api = `${projectUrl(repository)}/_apis/build/builds/${build}`;
    const timeline = await this.azure.request(`${api}/timeline`);
    if (!timeline) throw new ForgeProblem("not-found", "Ce build n'a pas encore de journal.");
    const tasks = timeline.records.filter(({ type }) => type === "Task").sort((one, other) => (one.startTime ?? "9").localeCompare(other.startTime ?? "9"));
    const failed = tasks.filter(({ result, log }) => result === "failed" && log);
    const read = failed.length > 0 ? failed : tasks.filter(({ log }) => log);
    const logs = await Promise.all(read.map(async ({ name, log }) => `### ${name}\n${(await this.azure.request(`${api}/logs/${log.id}`))?.value.join("\n") ?? ""}`));
    return {
      steps: tasks.map(({ name, state, result, startTime, finishTime }) => ({ name, outcome: state === "completed" ? RECORD_OUTCOME[result] ?? "neutral" : "pending", durationMs: startTime && finishTime ? Date.parse(finishTime) - Date.parse(startTime) : null })),
      ...logText(logs.join("\n\n")), url: `${projectUrl(repository)}/_build/results?buildId=${build}`,
    };
  }

  thread(repository, number, content, threadContext) {
    return this.azure.request(`${repositoryApi(repository)}/pullRequests/${number}/threads`, { method: "POST", body: { comments: [{ parentCommentId: 0, content, commentType: "text" }], status: "active", ...(threadContext ? { threadContext } : {}) } });
  }

  async comment(repository, number, { body }) {
    await this.thread(repository, number, body);
  }

  async reply(repository, number, { thread, body }) {
    await this.azure.request(`${repositoryApi(repository)}/pullRequests/${number}/threads/${thread}/comments`, { method: "POST", body: { parentCommentId: 1, content: body, commentType: "text" } });
  }

  async create(repository, { title, body = "", headBranch, baseBranch, draft = false }) {
    const target = baseBranch ? `refs/heads/${baseBranch}` : (await this.azure.request(repositoryApi(repository))).defaultBranch;
    const { pullRequestId } = await this.azure.request(`${repositoryApi(repository)}/pullrequests`, { method: "POST", body: { sourceRefName: `refs/heads/${headBranch}`, targetRefName: target, title, description: body, isDraft: draft } });
    return { number: pullRequestId, url: `${repositoryUrl(repository)}/pullrequest/${pullRequestId}` };
  }

  /** comment: "<thread>/<comment>", as `activity` names them. */
  commentPath(repository, number, comment) {
    const [, thread, id] = /^(\d+)\/(\d+)$/.exec(comment ?? "") ?? /^thread:(\d+)()$/.exec(comment ?? "") ?? [];
    if (!thread) throw unsupported("Azure DevOps ne prend de réaction que sur un commentaire.");
    return `${repositoryApi(repository)}/pullRequests/${number}/threads/${thread}/comments/${id || 1}`;
  }

  async react(repository, number, { comment = null, reaction, on }) {
    if (reaction !== "+1") throw unsupported("Azure DevOps ne connaît que le « j'aime ».");
    await this.azure.request(`${this.commentPath(repository, number, comment)}/likes`, { method: on ? "POST" : "DELETE" });
  }

  async editComment(repository, number, { comment, body }) {
    await this.azure.request(this.commentPath(repository, number, comment), { method: "PATCH", body: { content: body } });
  }

  viewedFiles() { throw unsupported("Azure DevOps ne donne pas les fichiers déjà vus."); }

  setViewed() { throw unsupported("Azure DevOps ne donne pas les fichiers déjà vus."); }

  revert() { throw unsupported("L'annulation d'une pull request Azure DevOps se fait sur sa page."); }

  queue() { throw unsupported("Azure DevOps n'a pas de file de fusion."); }

  async deleteBranch(repository, number) {
    const pull = await this.azure.request(`${repositoryApi(repository)}/pullrequests/${number}`);
    if (pull.status === "active") throw new ForgeProblem("failed", "La pull request est encore ouverte : sa branche sert toujours.");
    if (pull.forkSource) throw new ForgeProblem("failed", "Cette branche est dans un autre dépôt : elle n'est pas à toi.");
    if ([pull.targetRefName, pull.repository.defaultBranch].includes(pull.sourceRefName)) throw new ForgeProblem("failed", `${branchOf(pull.sourceRefName)} est une branche principale : elle reste.`);
    // The host itself refuses when the branch is no longer on that commit.
    const { value: [result] } = await this.azure.request(`${repositoryApi(repository)}/refs`, { method: "POST", body: [{ name: pull.sourceRefName, oldObjectId: pull.lastMergeSourceCommit.commitId, newObjectId: "0".repeat(40) }] });
    if (!result.success) throw new ForgeProblem("failed", `La branche ${branchOf(pull.sourceRefName)} n'a pas été supprimée (${result.updateStatus}) : elle a changé depuis, ou une règle la protège.`);
  }

  async resolve(repository, number, { thread, resolved }) {
    await this.azure.request(`${repositoryApi(repository)}/pullRequests/${number}/threads/${thread}`, { method: "PATCH", body: { status: resolved ? "fixed" : "active" } });
  }

  async review(repository, number, { verdict, body = "", comments = [], expectedHead }) {
    if (verdict !== "comment" && VOTE[verdict] === undefined) throw unsupported("Azure DevOps ne connaît pas cet avis.");
    await this.refuseIfMoved(repository, number, expectedHead);
    for (const { path, line, startLine = line, side, body: text } of comments) {
      const [start, end] = side === "old" ? ["leftFileStart", "leftFileEnd"] : ["rightFileStart", "rightFileEnd"];
      await this.thread(repository, number, text, { filePath: `/${path}`, [start]: { line: startLine, offset: 1 }, [end]: { line, offset: 1 } });
    }
    if (body.trim()) await this.thread(repository, number, body);
    if (verdict === "comment") return;
    const viewer = await this.azure.viewer(repository.organization);
    await this.azure.request(`${repositoryApi(repository)}/pullRequests/${number}/reviewers/${viewer.id}`, { method: "PUT", body: { id: viewer.id, vote: VOTE[verdict] } });
  }

  async reviewers(repository, number, { add = [], remove = [] }) {
    const path = `${repositoryApi(repository)}/pullRequests/${number}/reviewers`;
    for (const id of add) await this.azure.request(`${path}/${id}`, { method: "PUT", body: { id, vote: 0 } });
    for (const id of remove) await this.azure.request(`${path}/${id}`, { method: "DELETE" });
  }

  async labels(repository, number, { add = [], remove = [] }) {
    const path = `${repositoryApi(repository)}/pullRequests/${number}/labels`;
    for (const name of add) await this.azure.request(path, { method: "POST", body: { name } });
    for (const name of remove) await this.azure.request(`${path}/${encodeURIComponent(name)}`, { method: "DELETE" });
  }

  change(repository, number, body) {
    return this.azure.request(`${repositoryApi(repository)}/pullrequests/${number}`, { method: "PATCH", body });
  }

  async edit(repository, number, { title, body, baseBranch }) {
    await this.change(repository, number, { title, description: body, targetRefName: baseBranch && `refs/heads/${baseBranch}` });
  }

  async refuseIfMoved(repository, number, expectedHead) {
    const { lastMergeSourceCommit } = await this.azure.request(`${repositoryApi(repository)}/pullrequests/${number}`);
    if (lastMergeSourceCommit?.commitId !== expectedHead) throw new ForgeProblem("failed", "La branche a changé depuis ta lecture : recharge la pull request.");
  }

  async act(repository, number, { action, method, expectedHead, deleteBranch = false }) {
    const completionOptions = { mergeStrategy: STRATEGY[method], deleteSourceBranch: deleteBranch };
    const actions = {
      merge: () => this.change(repository, number, { status: "completed", lastMergeSourceCommit: { commitId: expectedHead }, completionOptions }),
      "auto-merge": async () => {
        await this.refuseIfMoved(repository, number, expectedHead);
        const { id } = await this.azure.viewer(repository.organization);
        await this.change(repository, number, { autoCompleteSetBy: { id }, completionOptions });
      },
      "cancel-auto-merge": () => this.change(repository, number, { autoCompleteSetBy: { id: "00000000-0000-0000-0000-000000000000" } }),
      ready: () => this.change(repository, number, { isDraft: false }),
      draft: () => this.change(repository, number, { isDraft: true }),
      close: () => this.change(repository, number, { status: "abandoned" }),
      reopen: () => this.change(repository, number, { status: "active" }),
      "update-branch": () => { throw unsupported("Azure DevOps ne met pas une branche à jour à distance : fusionne la base dans la branche en local, puis pousse."); },
    };
    await actions[action]();
  }
}
