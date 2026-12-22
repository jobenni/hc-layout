// No request leaves this file: gh and mise are fakes, first and nearly alone on PATH.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { methods } from "../../mods/benni-code/engine/rpc/forge.js";
import { Forge } from "../../mods/benni-code/engine/forge/forge.js";

const bin = await mkdtemp(join(tmpdir(), "benni-gh-"));
const [CALLS, ANSWERS] = [join(bin, "calls"), join(bin, "answers")];
// A shell script, since starting Node for each call would make this file ten times slower. A call is
// logged as arguments ␟ … ␞ token ␞ folder ␞ stdin ␝; the first answer whose pattern matches is given.
await writeFile(join(bin, "gh"), `#!/bin/sh
stdin=$(cat)
arguments=$(printf '%s\\037' "$@")
printf '%s\\036%s\\036%s\\036%s\\035' "$arguments" "$GH_TOKEN" "$PWD" "$stdin" >> ${CALLS}
line="$* $stdin"
for answer in ${ANSWERS}/*/; do
  if printf '%s' "$line" | tr '\\n' ' ' | grep -Eq -f "$answer/when"; then
    sleep "$(cat "$answer/delay")"
    cat "$answer/stdout"
    cat "$answer/stderr" >&2
    exit "$(cat "$answer/code")"
  fi
done
printf '{}'
`);
await writeFile(join(bin, "mise"), `#!/bin/sh\ncase "$4" in /perso*) echo '{"GH_TOKEN":"perso"}';; *) echo '{"GH_TOKEN":"travail"}';; esac\n`);
await chmod(join(bin, "gh"), 0o700);
await chmod(join(bin, "mise"), 0o700);
const PATH = `${bin}:/usr/bin:/bin`;
process.env.PATH = PATH;
after(() => rm(bin, { recursive: true, force: true }));

const project = (id, folder, owner, name) => ({ id, folder, repository: { host: "github", owner, name, url: `https://github.com/${owner}/${name}` } });
const PROJECTS = [project("p1", "/perso/un", "moi", "un"), project("p2", "/travail/deux", "boite", "deux"), project("p3", "/travail/trois", "boite", "trois")];
let moved;
let rpc;

async function answerWith(answers) {
  await rm(ANSWERS, { recursive: true, force: true });
  for (const [index, { when, stdout = "{}", stderr = "", code = 0, delay = 0 }] of answers.entries()) {
    const folder = join(ANSWERS, String(index));
    await mkdir(folder, { recursive: true });
    const files = { when, stderr, code, delay, stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout) };
    for (const [name, content] of Object.entries(files)) await writeFile(join(folder, name), String(content));
  }
}

async function calls() {
  return (await readFile(CALLS, "utf8")).split("\u001d").filter(Boolean).map((call) => {
    const [args, token, cwd, stdin] = call.split("\u001e");
    return { args: args.split("\u001f").slice(0, -1), token, cwd, stdin };
  });
}

const engineOf = (projects) => ({ projects: { list: () => projects }, topics: { moved: () => { moved += 1; } }, registerTopic: () => {} });

beforeEach(async () => {
  moved = 0;
  rpc = methods(engineOf(PROJECTS));
  await writeFile(CALLS, "");
  await answerWith([]);
});

const pullNode = (change) => ({
  number: 7, title: "Une PR", url: "https://github.com/moi/un/pull/7", state: "OPEN", isDraft: false, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", additions: 1, deletions: 2, changedFiles: 1,
  headRefName: "b", baseRefName: "main", mergeable: "MERGEABLE", reviewDecision: null, viewerDidAuthor: true, totalCommentsCount: 0, author: { __typename: "User", login: "moi" }, labels: { nodes: [] }, viewerLatestReviewRequest: null,
  statusCheckRollup: { state: "FAILURE" }, stackEntry: null, ...change,
});
const found = (...nodes) => ({ pageInfo: { hasNextPage: false }, nodes });

test("each repository is asked as its folder's account; one that cannot be seen is named", async () => {
  await answerWith([
    { when: '"name0":"un"', stdout: { data: { viewer: { login: "moi" }, repository0: { id: "1" }, found0: found(pullNode()) } } },
    { when: '"name0":"deux"', code: 1, stderr: "gh: Could not resolve to a Repository", stdout: { data: { viewer: { login: "pro" }, repository0: { id: "2" }, found0: found(pullNode({ number: 9, isDraft: true, updatedAt: "2026-12-05T00:00:00Z", statusCheckRollup: null })), repository1: null, found1: found() }, errors: [{ message: "Could not resolve" }] } },
  ]);
  const list = await rpc["forge.pulls"]({ involvement: "mine", text: "corrige repo:autre/depot", labels: ["à faire"] });
  assert.deepEqual(list.pullRequests.map(({ project: id, number, state, checks }) => [id, number, state, checks]), [["p2", 9, "draft", "none"], ["p1", 7, "open", "failing"]]);
  assert.deepEqual(list.problems.map(({ projects, reason }) => [projects, reason]), [[["p3"], "no-access"]]);
  assert.match(list.problems[0].message, /Le compte GitHub pro ne voit pas boite\/trois/);
  const asked = await calls();
  assert.deepEqual(asked.map(({ token }) => token).sort(), ["perso", "travail"]);
  assert.equal(JSON.parse(asked.find(({ token }) => token === "perso").stdin).variables.search0, 'repo:moi/un is:pr is:open author:@me label:"à faire" corrige sort:updated-desc');
});

test("an answer is kept briefly, and refresh asks again", async () => {
  await answerWith([{ when: "graphql", stdout: { data: { viewer: { login: "moi" }, repository0: { id: "1" }, found0: found() } } }]);
  const only = { projects: ["p1"] };
  await rpc["forge.pulls"](only);
  await rpc["forge.pulls"](only);
  assert.equal((await calls()).length, 1);
  await rpc["forge.pulls"]({ ...only, refresh: true });
  assert.equal((await calls()).length, 2);
});

for (const [name, answer, reason] of [
  ["signed out", { code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login" }, /aucun compte connecté.*gh auth login/],
  ["with a revoked token", { code: 1, stderr: "gh: Bad credentials (HTTP 401)" }, /aucun compte connecté/],
  ["rate limited", { code: 1, stderr: "gh: API rate limit exceeded" }, /limite les requêtes/],
  ["offline", { code: 1, stderr: "error connecting to api.github.com" }, /injoignable/],
]) {
  test(`gh ${name} is a reason, never an empty list`, async () => {
    await answerWith([{ when: ".", stdout: "", ...answer }]);
    await assert.rejects(rpc["forge.pulls"]({}), reason);
    await assert.rejects(rpc["forge.issues"]({}), reason);
    await assert.rejects(rpc["forge.pull"]({ project: "p1", number: 1 }), reason);
  });
}

test("a missing gh says how to install it", async () => {
  process.env.PATH = "/nulle-part";
  try {
    await assert.rejects(rpc["forge.pulls"]({}), /gh n'est pas installé.*brew install gh/);
  } finally {
    process.env.PATH = PATH;
  }
});

test("projects without a supported host say so", async () => {
  const gitlab = { id: "g", folder: "/g", repository: { host: "gitlab", owner: "a", name: "b", url: "" } };
  await assert.rejects(methods(engineOf([gitlab]))["forge.pulls"]({}), /GitLab n'est pas pris en charge/);
  await assert.rejects(methods(engineOf([{ id: "x", folder: "/x", repository: null }]))["forge.issues"]({}), /Aucun projet/);
});

test("a slow repository does not hold the others back, and its arrival is announced", async () => {
  await answerWith([
    { when: '"name0":"un"', stdout: { data: { viewer: { login: "moi" }, repository0: { id: "1" }, found0: found(pullNode()) } } },
    { when: "graphql", delay: 0.9, stdout: { data: { viewer: { login: "pro" }, repository0: { id: "2" }, found0: found(), repository1: { id: "3" }, found1: found(pullNode({ number: 11 })) } } },
  ]);
  let announce;
  const arrival = new Promise((resolve) => { announce = resolve; });
  const forge = new Forge({ projects: () => PROJECTS, onMoved: () => announce(), patienceMs: 600 });
  const early = await forge.list("pulls", {});
  assert.deepEqual([early.rows.length, early.waitingFor], [1, ["boite/deux", "boite/trois"]]);
  await arrival;
  const whole = await forge.list("pulls", {});
  assert.deepEqual([whole.rows.length, whole.waitingFor], [2, []]);
});

test("the detail names the stack, the reviewers and what this account may do", async () => {
  const layer = (number, headRefName, baseRefName, change) => ({ number, title: `#${number}`, state: "OPEN", isDraft: false, headRefName, baseRefName, isCrossRepository: false, ...change });
  const check = (change) => ({ __typename: "CheckRun", databaseId: 1, name: "tests", title: null, status: "COMPLETED", conclusion: "FAILURE", detailsUrl: null, startedAt: "2026-12-01T00:00:00Z", completedAt: null, isRequired: true, checkSuite: { workflowRun: { workflow: { name: "CI" } } }, ...change });
  const pullRequest = pullNode({
    number: 2, headRefName: "deux", baseRefName: "un", viewerDidAuthor: false, body: "Texte", headRefOid: "abc", baseRefOid: "def", mergedAt: null, mergedBy: null, closedAt: null, mergeStateStatus: "BLOCKED", isCrossRepository: false, locked: false,
    viewerCanUpdate: true, viewerCanUpdateBranch: true, viewerCanClose: true, viewerCanReopen: false, viewerCanLabel: true, viewerCanEnableAutoMerge: true, viewerCanDisableAutoMerge: false, autoMergeRequest: null,
    latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { __typename: "User", login: "ana" } }] }, latestReviews: { nodes: [{ state: "COMMENTED", author: { __typename: "User", login: "ana" } }] },
    reviewRequests: { nodes: [{ asCodeOwner: true, requestedReviewer: { __typename: "Team", slug: "cœur", name: "Cœur" } }] },
    statusCheckRollup: { state: "FAILURE", contexts: { nodes: [check({}), check({ databaseId: 2, conclusion: "SUCCESS", startedAt: "2026-12-01T01:00:00Z" })] } },
  });
  const open = [layer(3, "trois", "deux"), layer(1, "un", "main"), layer(8, "main", "production"), layer(9, "ailleurs", "main")];
  await answerWith([{ when: "graphql", stdout: { data: { repository: { viewerPermission: "WRITE", mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH", defaultBranchRef: { name: "main" }, pullRequests: { nodes: open }, pullRequest } } } }]);
  const pull = await rpc["forge.pull"]({ project: "p1", number: 2 });
  assert.deepEqual(pull.stackLayers.map(({ number, current }) => [number, current]), [[1, false], [2, true], [3, false]]);
  assert.deepEqual(pull.reviewers.map(({ id, kind, verdict, required }) => [id, kind, verdict, required]), [["ana", "person", "approved", false], ["team:cœur", "team", "requested", true]]);
  assert.deepEqual(pull.actions, ["merge", "draft", "update-branch", "auto-merge", "close"]);
  assert.deepEqual(pull.mergeMethods, ["squash", "merge"]);
  assert.deepEqual(pull.checkRuns.map(({ id, outcome }) => [id, outcome]), [["job:2", "success"]], "a new run replaces the failed one");
  assert.match(pull.blockedBy, /règles de la branche/);
});

test("a check's log comes without timestamps and colours", async () => {
  await answerWith([
    { when: "jobs/42/logs", stdout: "\uFEFF2026-12-01T10:00:00.1234567Z \u001b[31mrouge\u001b[0m\n2026-12-01T10:00:01.1234567Z fin\n" },
    { when: "jobs/42", stdout: { html_url: "https://x", steps: [{ name: "Tester", status: "completed", conclusion: "failure", started_at: "2026-12-01T10:00:00Z", completed_at: "2026-12-01T10:00:02Z" }] } },
  ]);
  const log = await rpc["forge.pull.checkLog"]({ project: "p1", number: 7, check: "job:42" });
  assert.deepEqual(log, { steps: [{ name: "Tester", outcome: "failure", durationMs: 2000 }], text: "rouge\nfin\n", truncated: false, url: "https://x" });
  await assert.rejects(rpc["forge.pull.checkLog"]({ project: "p1", number: 7, check: "status:1" }), /ne vient pas de GitHub Actions/);
});

test("each changed file has its own unified diff", async () => {
  await answerWith([{ when: "pulls/7/files", stdout: [
    { filename: "b.txt", previous_filename: "a.txt", status: "renamed", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-a\n+b" },
    { filename: "neuf.txt", status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+x" },
    { filename: "image.png", status: "modified", additions: 0, deletions: 0 }, { filename: "gros.json", status: "modified", additions: 90000, deletions: 0 },
  ] }]);
  const { files } = await rpc["forge.pull.diff"]({ project: "p1", number: 7 });
  assert.equal(files[0].patch, "diff --git a/a.txt b/b.txt\nrename from a.txt\nrename to b.txt\n--- a/a.txt\n+++ b/b.txt\n@@ -1 +1 @@\n-a\n+b\n");
  assert.match(files[1].patch, /^--- \/dev\/null$/m);
  assert.deepEqual(files.map(({ withheld }) => withheld), [null, null, "binary", "too-large"]);
});

const P = { project: "p1", number: 7 };
const api = (method, path) => ["api", "--method", method, path, "--input", "-"];
const PULL = "repos/moi/un/pulls/7";
const ISSUE = "repos/moi/un/issues/7";
const WRITES = [
  ["forge.pull.comment", { ...P, body: "Bonjour\n$(rm)" }, [[api("POST", `${ISSUE}/comments`), { body: "Bonjour\n$(rm)" }]]],
  ["forge.pull.review", { ...P, verdict: "request-changes", body: "À revoir", expectedHead: "abc", comments: [{ path: "a.js", line: 4, startLine: 2, side: "old", body: "ici" }, { path: "a.js", line: 9, side: "new", body: "là" }] },
    [[api("POST", `${PULL}/reviews`), { commit_id: "abc", event: "REQUEST_CHANGES", body: "À revoir", comments: [{ path: "a.js", line: 4, side: "LEFT", start_line: 2, start_side: "LEFT", body: "ici" }, { path: "a.js", line: 9, side: "RIGHT", body: "là" }] }]]],
  ["forge.pull.reviewers", { ...P, add: ["ana", "team:coeur"], remove: ["bob"] }, [[api("POST", `${PULL}/requested_reviewers`), { reviewers: ["ana"], team_reviewers: ["coeur"] }], [api("DELETE", `${PULL}/requested_reviewers`), { reviewers: ["bob"], team_reviewers: [] }]]],
  ["forge.pull.labels", { ...P, add: ["bug"], remove: ["à faire"] }, [[api("POST", `${ISSUE}/labels`), { labels: ["bug"] }], [["api", "--method", "DELETE", `${ISSUE}/labels/%C3%A0%20faire`], null]]],
  ["forge.pull.edit", { ...P, title: "Titre", baseBranch: "dev" }, [[api("PATCH", PULL), { title: "Titre", base: "dev" }]]],
  ["forge.pull.act", { ...P, action: "merge", method: "squash", expectedHead: "abc" }, [[api("PUT", `${PULL}/merge`), { merge_method: "squash", sha: "abc" }]]],
  ["forge.pull.act", { ...P, action: "merge", method: "merge", expectedHead: "abc", deleteBranch: true }, [[["api", "--method", "GET", PULL], null], [api("PUT", `${PULL}/merge`), { merge_method: "merge", sha: "abc" }], [["api", "--method", "DELETE", "repos/moi/un/git/refs/heads/feat/x"], null]]],
  ["forge.pull.act", { ...P, action: "auto-merge", method: "squash", expectedHead: "abc" }, [[["pr", "merge", "--auto", "--squash", "--match-head-commit", "abc", "7", "--repo", "moi/un"], null]]],
  ["forge.pull.act", { ...P, action: "cancel-auto-merge" }, [[["pr", "merge", "--disable-auto", "7", "--repo", "moi/un"], null]]],
  ["forge.pull.act", { ...P, action: "ready" }, [[["pr", "ready", "7", "--repo", "moi/un"], null]]],
  ["forge.pull.act", { ...P, action: "draft" }, [[["pr", "ready", "--undo", "7", "--repo", "moi/un"], null]]],
  ["forge.pull.act", { ...P, action: "close" }, [[api("PATCH", PULL), { state: "closed" }]]],
  ["forge.pull.act", { ...P, action: "reopen" }, [[api("PATCH", PULL), { state: "open" }]]],
  ["forge.pull.act", { ...P, action: "update-branch", expectedHead: "abc" }, [[api("PUT", `${PULL}/update-branch`), { expected_head_sha: "abc" }]]],
  ["forge.issue.create", { project: "p1", title: "Titre", body: "Corps", labels: ["bug"], assignees: ["moi"] }, [[api("POST", "repos/moi/un/issues"), { title: "Titre", body: "Corps", labels: ["bug"], assignees: ["moi"] }]]],
  ["forge.issue.comment", { ...P, body: "Oui" }, [[api("POST", `${ISSUE}/comments`), { body: "Oui" }]]],
  ["forge.issue.edit", { ...P, body: "Neuf", addAssignees: ["ana"], removeAssignees: ["bob"], removeLabels: ["x"] }, [[api("PATCH", ISSUE), { body: "Neuf" }], [["api", "--method", "DELETE", `${ISSUE}/labels/x`], null], [api("POST", `${ISSUE}/assignees`), { assignees: ["ana"] }], [api("DELETE", `${ISSUE}/assignees`), { assignees: ["bob"] }]]],
  ["forge.issue.setState", { ...P, state: "not_planned" }, [[api("PATCH", ISSUE), { state: "closed", state_reason: "not_planned" }]]],
  ["forge.issue.setState", { ...P, state: "open" }, [[api("PATCH", ISSUE), { state: "open" }]]],
];

test("each write runs one exact command, as the project's account, away from any checkout", async () => {
  await answerWith([{ when: `GET ${PULL}`, stdout: { head: { ref: "feat/x", repo: { full_name: "moi/un" } } } }, { when: "POST repos/moi/un/issues --", stdout: { number: 12, html_url: "https://github.com/moi/un/issues/12" } }]);
  for (const [method, params, expected] of WRITES) {
    await writeFile(CALLS, "");
    await rpc[method](params);
    const made = await calls();
    assert.deepEqual(made.map(({ args, stdin }) => [args, stdin ? JSON.parse(stdin) : null]), expected, `${method} ${params.action ?? ""}`);
    assert.ok(made.every(({ token, cwd }) => token === "perso" && cwd !== process.cwd()));
  }
  assert.ok(moved >= WRITES.length, "every write tells the views");
});

test("replies and resolutions name the thread", async () => {
  await answerWith([{ when: "graphql", stdout: { data: {} } }]);
  await rpc["forge.pull.reply"]({ ...P, thread: "T1", body: "Fait" });
  await rpc["forge.pull.resolve"]({ ...P, thread: "T1", resolved: true });
  await rpc["forge.pull.resolve"]({ ...P, thread: "T1", resolved: false });
  const sent = (await calls()).map(({ stdin }) => JSON.parse(stdin));
  assert.deepEqual(sent.map(({ query }) => /\{ (\w+)\(input/.exec(query)[1]), ["addPullRequestReviewThreadReply", "resolveReviewThread", "unresolveReviewThread"]);
  assert.deepEqual(sent.map(({ variables }) => variables), [{ thread: "T1", body: "Fait" }, { thread: "T1" }, { thread: "T1" }]);
});

test("an incomplete write never reaches GitHub", async () => {
  const refused = [["forge.pull.act", { ...P, action: "merge", method: "squash" }], ["forge.pull.act", { ...P, action: "merge", expectedHead: "abc" }], ["forge.pull.act", { ...P, action: "effacer" }], ["forge.pull.comment", { ...P, body: "  " }],
    ["forge.pull.review", { ...P, verdict: "request-changes", expectedHead: "abc" }], ["forge.pull.review", { ...P, verdict: "approve" }], ["forge.issue.create", { project: "p1", title: "" }], ["forge.pull.comment", { project: "p1", number: "7", body: "x" }], ["forge.issue.setState", { ...P, state: "cassée" }]];
  for (const [method, params] of refused) await assert.rejects(rpc[method](params), undefined, `${method} ${JSON.stringify(params)}`);
  assert.deepEqual(await calls(), []);
});

test("GitHub's refusal is shown, and the next read is a fresh one", async () => {
  await answerWith([{ when: "/merge", code: 1, stdout: { message: "Head branch was modified. Review and try the merge again." }, stderr: "gh: Head branch was modified. Review and try the merge again. (HTTP 409)" }, { when: "pulls/7/files", stdout: [] }]);
  await rpc["forge.pull.diff"](P);
  await assert.rejects(rpc["forge.pull.act"]({ ...P, action: "merge", method: "squash", expectedHead: "vieux" }), /GitHub a refusé : Head branch was modified/);
  await rpc["forge.pull.diff"](P);
  assert.equal((await calls()).filter(({ args }) => args.join(" ").includes("/files")).length, 2);
});

test("reactions, edits, seen files, reverts and the merge queue each run one mutation on the right node", async () => {
  await answerWith([
    { when: "node\\(id", stdout: { data: { node: { __typename: "PullRequestReviewComment" } } } },
    { when: "mutation.*revertPullRequest", stdout: { data: { revertPullRequest: { revertPullRequest: { number: 9, url: "u9" } } } } },
    { when: "mutation", stdout: { data: {} } }, { when: "issue\\(number", stdout: { data: { repository: { issue: { id: "I7" } } } } }, { when: "graphql", stdout: { data: { repository: { pullRequest: { id: "PR7" } } } } },
  ]);
  await rpc["forge.pull.react"]({ ...P, comment: "C1", reaction: "heart", on: true });
  await rpc["forge.pull.react"]({ ...P, comment: null, reaction: "+1", on: false });
  await rpc["forge.issue.react"]({ ...P, comment: null, reaction: "eyes", on: true });
  await rpc["forge.pull.editComment"]({ ...P, comment: "C1", body: "mieux" });
  await rpc["forge.pull.setViewed"]({ ...P, paths: ["a.js"], viewed: true });
  await rpc["forge.pull.queue"]({ ...P, on: true, expectedHead: "abc" });
  assert.deepEqual(await rpc["forge.pull.revert"]({ ...P, title: "Annule" }), { number: 9, url: "u9" });
  const mutations = (await calls()).map(({ stdin }) => JSON.parse(stdin)).filter(({ query }) => query.startsWith("mutation"));
  assert.deepEqual(mutations.map(({ query, variables }) => [/\{ (\w+)\(input/.exec(query)[1], variables]), [
    ["addReaction", { subject: "C1", content: "HEART" }], ["removeReaction", { subject: "PR7", content: "THUMBS_UP" }], ["addReaction", { subject: "I7", content: "EYES" }],
    ["updatePullRequestReviewComment", { id: "C1", body: "mieux" }], ["markFileAsViewed", { id: "PR7", path: "a.js" }], ["enqueuePullRequest", { id: "PR7", head: "abc" }], ["revertPullRequest", { id: "PR7", title: "Annule", draft: false }],
  ]);
  await assert.rejects(rpc["forge.pull.react"]({ ...P, comment: "C1", reaction: "cassé", on: true }), /réaction/);
});

test("the files already seen come page by page", async () => {
  const page = (nodes, endCursor) => ({ data: { repository: { pullRequest: { files: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } } } });
  await answerWith([{ when: '"after":"X"', stdout: page([{ path: "b", viewerViewedState: "DISMISSED" }], null) }, { when: "graphql", stdout: page([{ path: "a", viewerViewedState: "VIEWED" }], "X") }]);
  assert.deepEqual((await rpc["forge.pull.viewedFiles"](P)).files, [{ path: "a", viewed: true, changedSince: false }, { path: "b", viewed: false, changedSince: true }]);
});

test("a branch is deleted only once its pull request is over and it has not moved", async () => {
  const over = (change) => ({ state: "closed", head: { ref: "feat/x", sha: "abc", repo: { full_name: "moi/un" } }, base: { ref: "main", repo: { default_branch: "main" } }, ...change });
  const attempt = async (pull, sha = "abc") => {
    await writeFile(CALLS, "");
    await answerWith([{ when: `GET ${PULL}`, stdout: pull }, { when: "GET repos/moi/un/git/ref/", stdout: { object: { sha } } }]);
    const error = await rpc["forge.pull.deleteBranch"](P).then(() => null, ({ message }) => message);
    return [error, (await calls()).filter(({ args }) => args[2] === "DELETE").map(({ args }) => args[3])];
  };
  assert.deepEqual(await attempt(over()), [null, ["repos/moi/un/git/refs/heads/feat/x"]]);
  for (const [pull, sha, why] of [[over({ state: "open" }), "abc", /encore ouverte/], [over(), "neuf", /d'autres commits/], [over({ head: { ref: "main", sha: "abc", repo: { full_name: "moi/un" } } }), "abc", /principale/], [over({ head: { ref: "x", sha: "abc", repo: { full_name: "ana/un" } } }), "abc", /autre dépôt/]]) {
    const [error, deleted] = await attempt(pull, sha);
    assert.match(error, why);
    assert.deepEqual(deleted, []);
  }
});
