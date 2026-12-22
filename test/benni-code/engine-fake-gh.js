#!/usr/bin/env node
// A stand-in for gh: answers GitHub's GraphQL from the JSON file $FAKE_GH_WORLD, and logs each question's
// kind to $FAKE_GH_WORLD.log. The world: { viewer, pull, checks, comments, reviews, issue }.
// It refuses every write.

import { appendFileSync, readFileSync } from "node:fs";

const path = process.env.FAKE_GH_WORLD;
const world = JSON.parse(readFileSync(path, "utf8"));
const isQuestion = process.argv[2] === "api" && process.argv[3] === "graphql";
// Any other command has nothing on its input, which nobody closes.
const { query = "" } = isQuestion ? JSON.parse(readFileSync(0, "utf8") || "{}") : {};
const answer = (kind, data) => {
  appendFileSync(`${path}.log`, `${kind}\n`);
  process.stdout.write(JSON.stringify({ data }));
  process.exit(0);
};
const refuse = (why) => { appendFileSync(`${path}.log`, `refused ${why}\n`); process.stderr.write(`gh: ${why}\n`); process.exit(1); };
const actor = (login) => ({ __typename: "User", login, name: login, avatarUrl: null });
const list = (nodes) => ({ pageInfo: { hasNextPage: false, hasPreviousPage: false }, nodes });
const day = "2026-12-01T00:00:00Z";

const pull = {
  number: 7, title: "Une PR", url: "https://github.com/moi/depot/pull/7", state: "OPEN", isDraft: false, createdAt: day, updatedAt: day, additions: 1, deletions: 2, changedFiles: 1,
  headRefName: "sujet", baseRefName: "main", mergeable: "MERGEABLE", reviewDecision: null, viewerDidAuthor: true, totalCommentsCount: 0, author: actor("moi"), labels: { nodes: [] }, viewerLatestReviewRequest: null, stackEntry: null,
  body: "", headRefOid: "a".repeat(40), baseRefOid: "b".repeat(40), mergedAt: null, mergedBy: null, closedAt: null, mergeStateStatus: "CLEAN", isCrossRepository: false, locked: false, autoMergeRequest: null,
  latestOpinionatedReviews: { nodes: [] }, latestReviews: { nodes: [] }, reviewRequests: { nodes: [] }, ...world.pull,
};
const check = ({ id, name, conclusion = null }) => ({ __typename: "CheckRun", databaseId: id, name, title: null, status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, detailsUrl: `https://github.com/moi/depot/runs/${id}`, startedAt: day, completedAt: null, isRequired: true, checkSuite: { workflowRun: { workflow: { name: "CI" } } } });
const checks = (world.checks ?? []).map(check);
const rollup = checks.length === 0 ? null : { state: checks.some(({ conclusion }) => conclusion === "FAILURE") ? "FAILURE" : "SUCCESS", contexts: { nodes: checks } };

if (!isQuestion) refuse(process.argv.slice(2, 5).join(" "));
if (world.fails) refuse(world.fails);
if (/^\s*mutation/.test(query)) refuse("mutation");
if (query.includes("reviewThreads(last")) {
  const comments = (world.comments ?? []).map(({ id, author, body, at }) => ({ __typename: "IssueComment", id, databaseId: 1, body, createdAt: at ?? day, lastEditedAt: null, url: `${pull.url}#${id}`, author: actor(author) }));
  const reviews = (world.reviews ?? []).map(({ id, author, state, body = "", at }) => ({ __typename: "PullRequestReview", id, body, state, submittedAt: at ?? day, url: `${pull.url}#${id}`, author: actor(author), comments: { nodes: [] } }));
  answer("activity", { viewer: { login: world.viewer ?? "moi" }, repository: { pullRequest: { timelineItems: list([...comments, ...reviews]), reviewThreads: list([]), commits: list([]) } } });
}
if (query.includes("search(type: ISSUE")) answer("list", { viewer: { login: "moi" }, repository0: { id: "R" }, found0: list([{ ...pull, statusCheckRollup: rollup && { state: rollup.state } }]) });
if (query.includes("issue(number") && world.issue) {
  answer("issue", { repository: { viewerPermission: "WRITE", issue: {
    number: 12, title: "Une issue", url: "https://github.com/moi/depot/issues/12", state: "OPEN", stateReason: null, createdAt: day, updatedAt: day, closedAt: null, author: actor("ana"), assignees: { nodes: [] }, labels: { nodes: [] },
    comments: { totalCount: 0 }, body: "", locked: false, viewerCanUpdate: true, viewerCanClose: true, viewerCanReopen: true, viewerCanLabel: true, closedByPullRequestsReferences: { nodes: [] }, timelineItems: list([]), ...world.issue,
  } } });
}
if (query.includes("pullRequest(number")) answer("detail", { repository: { viewerPermission: "WRITE", mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, viewerDefaultMergeMethod: "SQUASH", defaultBranchRef: { name: "main" }, pullRequests: { nodes: [] }, pullRequest: { ...pull, statusCheckRollup: rollup } } });
refuse(`question inconnue : ${query.slice(0, 60)}`);
